package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func testDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	pool, err := pgxpool.New(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	return pool
}

func setup(t *testing.T) (*Store, http.Handler) {
	t.Helper()
	pool := testDB(t)
	ctx := context.Background()

	// 1. DROP — удалить всё (таблицы + типы)
	_, err := pool.Exec(ctx, `
		DROP TABLE IF EXISTS
			events, audit_log, notifications, goals, meeting_notes, meetings,
			questions, request_history, access_requests, absence_requests,
			tasks, task_templates, tracks, users CASCADE;
		DROP TYPE IF EXISTS
			user_role, task_status, task_category, task_when, task_role,
			request_status, request_type CASCADE;
	`)
	if err != nil {
		t.Fatalf("drop: %v", err)
	}

	// 2. Миграция — создать с нуля
	sql, err := os.ReadFile("migrations/001_init.sql")
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}
	if _, err := pool.Exec(ctx, string(sql)); err != nil {
		t.Fatalf("migration: %v", err)
	}
	kbSQL, err := os.ReadFile("migrations/002_kb_answers.sql")
	if err != nil {
		t.Fatalf("read migration 002: %v", err)
	}
	if _, err := pool.Exec(ctx, string(kbSQL)); err != nil {
		t.Fatalf("migration 002: %v", err)
	}

	// 3. Store
	s, err := NewStore(ctx, pool, "avito_checklist.json", "avito_tracks.json")
	if err != nil {
		t.Fatal(err)
	}
	s.issueAfter = 10 * time.Millisecond
	return s, (&API{s: s}).Routes()
}

func call(t *testing.T, h http.Handler, user, method, path string, body any) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	if user != "" {
		req.Header.Set("X-User-ID", user)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func tomorrow() string { return time.Now().AddDate(0, 0, 1).Format("2006-01-02") }

func absenceDraft(t *testing.T, h http.Handler, user string) string {
	code, r := call(t, h, user, "POST", "/api/v1/absences/draft",
		map[string]string{"kind": "day_off", "date_from": tomorrow(), "date_to": tomorrow()})
	if code != 200 {
		t.Fatalf("draft: %d %v", code, r)
	}
	return r["id"].(string)
}

func TestNoUser(t *testing.T) {
	_, h := setup(t)
	if code, _ := call(t, h, "", "GET", "/api/v1/me", nil); code != 401 {
		t.Fatal(code)
	}
	if code, _ := call(t, h, "", "GET", "/api/v1/health", nil); code != 200 {
		t.Fatal(code)
	}
}

func TestAbsenceFullFlow(t *testing.T) {
	_, h := setup(t)
	id := absenceDraft(t, h, "intern-1")
	steps := []struct{ path, user string }{
		{"/api/v1/absences/" + id + "/submit", "intern-1"},
		{"/api/v1/requests/absences/" + id + "/confirm", "mentor-1"},
		{"/api/v1/requests/absences/" + id + "/approve", "lead-1"},
	}
	for _, s := range steps {
		if code, r := call(t, h, s.user, "POST", s.path, nil); code != 200 {
			t.Fatalf("%s: %d %v", s.path, code, r)
		}
	}
	time.Sleep(50 * time.Millisecond)
	code, r := call(t, h, "intern-1", "GET", "/api/v1/absences", nil)
	if code != 200 {
		t.Fatal(code, r)
	}
}

func TestAccessFlowWithReturnAndReject(t *testing.T) {
	_, h := setup(t)
	code, r := call(t, h, "intern-2", "POST", "/api/v1/access-requests/draft",
		map[string]string{"system": "gitlab", "level": "edit", "reason": "первая задача"})
	if code != 200 {
		t.Fatal(code, r)
	}
	id := r["id"].(string)
	call(t, h, "intern-2", "POST", "/api/v1/access-requests/"+id+"/submit", nil)
	if code, _ := call(t, h, "mentor-1", "POST", "/api/v1/requests/access-requests/"+id+"/return", nil); code != 400 {
		t.Fatal("return без комментария", code)
	}
	call(t, h, "mentor-1", "POST", "/api/v1/requests/access-requests/"+id+"/return", map[string]string{"comment": "укажи проект"})
	call(t, h, "intern-2", "POST", "/api/v1/access-requests/"+id+"/submit", nil)
	call(t, h, "mentor-1", "POST", "/api/v1/requests/access-requests/"+id+"/confirm", nil)
	if code, _ := call(t, h, "lead-1", "POST", "/api/v1/requests/access-requests/"+id+"/reject", nil); code != 400 {
		t.Fatal("reject без причины", code)
	}
	if code, r := call(t, h, "lead-1", "POST", "/api/v1/requests/access-requests/"+id+"/reject", map[string]string{"comment": "не нужно"}); code != 200 || r["status"] != "rejected" {
		t.Fatal(code, r)
	}
}

func TestBadDrafts(t *testing.T) {
	_, h := setup(t)
	cases := []map[string]string{
		{"kind": "day_off", "date_from": "2020-01-01", "date_to": "2020-01-01"},
		{"kind": "day_off", "date_from": tomorrow(), "date_to": "2020-01-01"},
		{"kind": "day_off"},
	}
	for _, c := range cases {
		if code, _ := call(t, h, "intern-1", "POST", "/api/v1/absences/draft", c); code != 400 {
			t.Fatal(c, code)
		}
	}
	if code, _ := call(t, h, "intern-1", "POST", "/api/v1/access-requests/draft", map[string]string{"system": "gitlab", "level": "admin"}); code != 400 {
		t.Fatal("admin", code)
	}
}

func TestForbidden(t *testing.T) {
	_, h := setup(t)
	id := absenceDraft(t, h, "intern-1")

	if code, _ := call(t, h, "intern-2", "GET", "/api/v1/users/intern-1/context", nil); code != 403 {
		t.Fatal(1, code)
	}
	call(t, h, "intern-1", "POST", "/api/v1/absences/"+id+"/submit", nil)
	for _, a := range []string{"confirm", "approve"} {
		if code, _ := call(t, h, "intern-1", "POST", "/api/v1/requests/absences/"+id+"/"+a, nil); code != 403 {
			t.Fatal(2, a, code)
		}
	}
	if code, _ := call(t, h, "mentor-1", "POST", "/api/v1/requests/absences/"+id+"/approve", nil); code != 403 {
		t.Fatal(4, code)
	}
	if code, _ := call(t, h, "lead-1", "POST", "/api/v1/requests/absences/"+id+"/approve", nil); code != 409 {
		t.Fatal(5, code)
	}
	if code, _ := call(t, h, "hr-1", "POST", "/api/v1/requests/absences/"+id+"/approve", nil); code != 403 {
		t.Fatal(9, code)
	}
}

func TestVisibility(t *testing.T) {
	_, h := setup(t)
	if code, _ := call(t, h, "intern-1", "GET", "/api/v1/mentor/trainees", nil); code != 403 {
		t.Fatal("intern trainees", code)
	}
	if code, _ := call(t, h, "hr-1", "GET", "/api/v1/hr/trainees", nil); code != 200 {
		t.Fatal("hr trainees", code)
	}
}

func TestTasksAndNext(t *testing.T) {
	_, h := setup(t)
	code, r := call(t, h, "intern-1", "GET", "/api/v1/tasks/next", nil)
	if code != 200 || r["id"] == nil {
		t.Fatal(code, r)
	}
	firstID := r["id"].(string)
	if code, _ := call(t, h, "intern-1", "PUT", "/api/v1/tasks/"+firstID, map[string]string{"action": "complete"}); code != 200 {
		t.Fatal(code)
	}
}

// Шаг, который подтверждает наставник: стажёр отмечает → наставник возвращает →
// стажёр отмечает снова → наставник подтверждает. Раньше переходы не в confirmed
// падали с 500 из-за пустой строки в confirmed_by (внешний ключ на users).
func TestMentorTaskCompleteReturnConfirm(t *testing.T) {
	_, h := setup(t)
	code, r := call(t, h, "mentor-1", "POST", "/api/v1/mentor/trainees/intern-1/tasks",
		map[string]string{"title": "Разобрать код-ревью первого MR", "when": "W2"})
	if code != 200 {
		t.Fatal("assign", code, r)
	}
	id := r["id"].(string)
	steps := []struct{ user, action, want string }{
		{"intern-1", "complete", "done_by_intern"},
		{"mentor-1", "return", "returned"},
		{"intern-1", "complete", "done_by_intern"},
		{"mentor-1", "confirm", "confirmed"},
	}
	for _, s := range steps {
		code, r := call(t, h, s.user, "PUT", "/api/v1/tasks/"+id, map[string]string{"action": s.action})
		if code != 200 || r["status"] != s.want {
			t.Fatalf("%s %s: %d %v", s.user, s.action, code, r)
		}
		wantBy := ""
		if s.want == "confirmed" {
			wantBy = "mentor-1"
		}
		if got, _ := r["confirmed_by"].(string); got != wantBy {
			t.Fatalf("%s %s: confirmed_by = %q, want %q", s.user, s.action, got, wantBy)
		}
	}
}

func TestQuestions(t *testing.T) {
	_, h := setup(t)
	code, q := call(t, h, "intern-1", "POST", "/api/v1/questions", map[string]string{"text": "Как меня будут оценивать?"})
	if code != 200 {
		t.Fatal(code)
	}
	id := q["id"].(string)
	if code, _ := call(t, h, "intern-2", "POST", "/api/v1/mentor/questions/"+id+"/answer", map[string]string{"answer": "x"}); code != 403 {
		t.Fatal(code)
	}
	if code, r := call(t, h, "mentor-1", "POST", "/api/v1/mentor/questions/"+id+"/answer", map[string]string{"answer": "Обсудим на 1:1"}); code != 200 || r["answer"] == "" {
		t.Fatal(code, r)
	}
}

func TestGoalsAndStats(t *testing.T) {
	_, h := setup(t)
	code, g := call(t, h, "lead-1", "POST", "/api/v1/goals", map[string]string{
		"intern_id": "intern-1", "title": "Выйти на первую задачу", "deadline": tomorrow(),
	})
	if code != 200 {
		t.Fatal("create goal", code, g)
	}
	if code, _ := call(t, h, "mentor-1", "POST", "/api/v1/goals", map[string]string{"intern_id": "intern-1", "title": "x"}); code != 403 {
		t.Fatal("mentor create goal", code)
	}
	if code, _ := call(t, h, "intern-1", "GET", "/api/v1/stats/me", nil); code != 200 {
		t.Fatal("stats me", code)
	}
	if code, _ := call(t, h, "mentor-1", "GET", "/api/v1/stats/mentor", nil); code != 200 {
		t.Fatal("stats mentor", code)
	}
}

func TestTracksAccess(t *testing.T) {
	_, h := setup(t)
	code, r := call(t, h, "intern-1", "GET", "/api/v1/tracks/me/access", nil)
	if code != 200 {
		t.Fatal("track access", code)
	}
	if r["accesses"] == nil {
		t.Fatal("no accesses")
	}
}

func TestMeetings(t *testing.T) {
	_, h := setup(t)
	m := map[string]string{"title": "Экватор", "type": "equator", "participant_id": "intern-1", "starts_at": "2027-02-10T12:00:00Z"}
	if code, r := call(t, h, "mentor-1", "POST", "/api/v1/meetings", m); code != 200 {
		t.Fatal(code, r)
	}
	m["type"] = "one_on_one"
	if code, _ := call(t, h, "hr-1", "POST", "/api/v1/meetings", m); code != 400 {
		t.Fatal("HR 1:1", code)
	}
}

// Петля знаний: ответ с галочкой «в базу знаний» отдаётся агенту для RAG всем в команде,
// ответ без галочки — нет. Контекст вопроса наружу не уходит.
func TestMentorAnswerToKnowledgeBase(t *testing.T) {
	_, h := setup(t)
	ask := func(text string) string {
		code, q := call(t, h, "intern-1", "POST", "/api/v1/questions",
			map[string]string{"text": text, "context": "личные подробности"})
		if code != 200 {
			t.Fatal("ask", code, q)
		}
		return q["id"].(string)
	}
	shared, private := ask("Как запустить интеграционные тесты?"), ask("Можно перенести 1:1?")

	if code, _ := call(t, h, "intern-1", "POST", "/api/v1/mentor/questions/"+shared+"/answer",
		map[string]any{"answer": "x", "add_to_kb": true}); code != 403 {
		t.Fatal("стажёр не может отвечать", code)
	}
	code, r := call(t, h, "mentor-1", "POST", "/api/v1/mentor/questions/"+shared+"/answer",
		map[string]any{"answer": "make env-up, затем make test-integration", "add_to_kb": true})
	if code != 200 || r["add_to_kb"] != true || r["answered_at"] == nil {
		t.Fatal("answer kb", code, r)
	}
	if code, r := call(t, h, "mentor-1", "POST", "/api/v1/mentor/questions/"+private+"/answer",
		map[string]any{"answer": "Да, давай в пятницу"}); code != 200 || r["add_to_kb"] != false {
		t.Fatal("answer private", code, r)
	}

	// Другой стажёр той же команды получает только ответ с галочкой, без контекста.
	req := httptest.NewRequest("GET", "/api/v1/kb/mentor-answers", nil)
	req.Header.Set("X-User-ID", "intern-2")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var list []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil || rec.Code != 200 {
		t.Fatal(rec.Code, rec.Body.String())
	}
	if len(list) != 1 || list[0]["id"] != shared || list[0]["mentor_name"] != "Мария Кузнецова" || list[0]["team"] != "Payments" {
		t.Fatal("kb answers", list)
	}
	if strings.Contains(rec.Body.String(), "личные подробности") {
		t.Fatal("контекст вопроса не должен попадать в базу знаний")
	}
	if code, _ := call(t, h, "", "GET", "/api/v1/kb/mentor-answers", nil); code != 401 {
		t.Fatal("без пользователя", code)
	}
}

// ИИ-крон пишет дайджест только себе, только типы ai.*, и не дублирует его за день.
func TestAINotifications(t *testing.T) {
	_, h := setup(t)
	post := func(user string, body map[string]any) (int, map[string]any) {
		return call(t, h, user, "POST", "/api/v1/me/notifications", body)
	}
	code, r := post("intern-1", map[string]any{"type": "ai.digest", "text": "**Сегодня:** шаг 1", "once_per_day": true})
	if code != 200 || r["created"] != true {
		t.Fatal("first digest", code, r)
	}
	if code, r := post("intern-1", map[string]any{"type": "ai.digest", "text": "повтор", "once_per_day": true}); code != 200 || r["created"] != false {
		t.Fatal("dedup", code, r)
	}
	if code, r := post("intern-1", map[string]any{"type": "ai.digest", "text": "обновил вручную"}); code != 200 || r["created"] != true {
		t.Fatal("manual refresh", code, r)
	}
	for _, bad := range []map[string]any{
		{"type": "request.approved", "text": "подделка"},
		{"type": "ai.digest", "text": "   "},
		{"type": "ai.agenda", "text": strings.Repeat("я", 6001)},
	} {
		if code, _ := post("mentor-1", bad); code != 400 {
			t.Fatal("bad input", bad["type"], code)
		}
	}
	if code, _ := post("", map[string]any{"type": "ai.digest", "text": "x"}); code != 401 {
		t.Fatal("no user", code)
	}
	req := httptest.NewRequest("GET", "/api/v1/notifications", nil)
	req.Header.Set("X-User-ID", "intern-1")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var list []map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &list)
	digests := 0
	for _, n := range list {
		if n["type"] == "ai.digest" {
			digests++
		}
	}
	if digests != 2 {
		t.Fatal("digests stored", digests, rec.Body.String())
	}
	// уведомление пишется только себе: у наставника дайджестов стажёра нет
	req = httptest.NewRequest("GET", "/api/v1/notifications", nil)
	req.Header.Set("X-User-ID", "mentor-1")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if strings.Contains(rec.Body.String(), "ai.digest") {
		t.Fatal("digest leaked to mentor")
	}
}

