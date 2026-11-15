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
)

// raw — запрос без разбора ответа: для эндпоинтов, которые отдают массивы.
func raw(t *testing.T, h http.Handler, user, method, path string, body any) (int, []byte) {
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
	return rec.Code, rec.Body.Bytes()
}

func list(t *testing.T, h http.Handler, user, path string) []map[string]any {
	t.Helper()
	code, body := raw(t, h, user, "GET", path, nil)
	if code != 200 {
		t.Fatalf("GET %s as %s: %d %s", path, user, code, body)
	}
	var out []map[string]any
	if err := json.Unmarshal(body, &out); err != nil && string(bytes.TrimSpace(body)) != "null" {
		t.Fatalf("GET %s: not a list: %s", path, body)
	}
	return out
}

func soon() string { return time.Now().Add(48 * time.Hour).UTC().Format(time.RFC3339) }

// Каждый GET-эндпоинт для каждой роли: кому можно — 200, кому нельзя — 403.
func TestReadEndpointsByRole(t *testing.T) {
	_, h := setup(t)
	cases := []struct {
		path string
		ok   []string
		deny []string
	}{
		{"/api/v1/me", []string{"intern-1", "mentor-1", "lead-1", "hr-1"}, nil},
		{"/api/v1/notifications", []string{"intern-1", "mentor-1", "lead-1", "hr-1"}, nil},
		{"/api/v1/events", []string{"intern-1", "mentor-1", "lead-1", "hr-1"}, nil},
		{"/api/v1/calendar", []string{"intern-1", "mentor-1", "lead-1", "hr-1"}, nil},
		{"/api/v1/meetings", []string{"intern-1", "mentor-1", "lead-1", "hr-1"}, nil},
		{"/api/v1/goals", []string{"intern-1", "mentor-1", "lead-1", "hr-1"}, nil},
		{"/api/v1/questions", []string{"intern-1", "mentor-1", "lead-1", "hr-1"}, nil},
		{"/api/v1/kb/mentor-answers", []string{"intern-1", "mentor-1", "lead-1", "hr-1"}, nil},
		{"/api/v1/users/intern-1/context", []string{"intern-1", "mentor-1", "lead-1", "hr-1"}, []string{"intern-2"}},
		{"/api/v1/tasks", []string{"intern-1"}, []string{"mentor-1", "lead-1", "hr-1"}},
		{"/api/v1/tasks/next", []string{"intern-1"}, []string{"mentor-1"}},
		{"/api/v1/tracks/me/access", []string{"intern-1", "intern-2", "intern-3"}, []string{"lead-1"}},
		{"/api/v1/absences", []string{"intern-1"}, []string{"mentor-1"}},
		{"/api/v1/access-requests", []string{"intern-1"}, []string{"hr-1"}},
		{"/api/v1/stats/me", []string{"intern-1"}, []string{"mentor-1"}},
		{"/api/v1/mentor/trainees", []string{"mentor-1"}, []string{"intern-1", "lead-1"}},
		{"/api/v1/mentor/trainees/intern-2", []string{"mentor-1"}, []string{"hr-1"}},
		{"/api/v1/mentor/requests", []string{"mentor-1"}, []string{"intern-1"}},
		{"/api/v1/mentor/questions", []string{"mentor-1"}, []string{"intern-1"}},
		{"/api/v1/stats/mentor", []string{"mentor-1"}, []string{"lead-1"}},
		{"/api/v1/lead/team", []string{"lead-1"}, []string{"mentor-1"}},
		{"/api/v1/lead/requests", []string{"lead-1"}, []string{"intern-1"}},
		{"/api/v1/stats/team", []string{"lead-1"}, []string{"hr-1"}},
		{"/api/v1/hr/trainees", []string{"hr-1"}, []string{"lead-1"}},
		{"/api/v1/hr/trainees/intern-3", []string{"hr-1"}, []string{"mentor-1"}},
		{"/api/v1/hr/requests", []string{"hr-1"}, []string{"intern-1"}},
		{"/api/v1/hr/goals", []string{"hr-1"}, []string{"lead-1"}},
		{"/api/v1/stats/all", []string{"hr-1"}, []string{"intern-1"}},
	}
	for _, c := range cases {
		for _, u := range c.ok {
			if code, body := raw(t, h, u, "GET", c.path, nil); code != 200 {
				t.Errorf("GET %s as %s: want 200, got %d %s", c.path, u, code, body)
			}
		}
		for _, u := range c.deny {
			if code, _ := raw(t, h, u, "GET", c.path, nil); code != 403 {
				t.Errorf("GET %s as %s: want 403, got %d", c.path, u, code)
			}
		}
	}
	for _, c := range []struct{ user, path string }{
		{"mentor-1", "/api/v1/mentor/trainees/ghost"},
		{"hr-1", "/api/v1/hr/trainees/mentor-1"},
		{"intern-1", "/api/v1/users/ghost/context"},
	} {
		if code, _ := raw(t, h, c.user, "GET", c.path, nil); code != 404 && code != 403 {
			t.Errorf("GET %s: want 404/403, got %d", c.path, code)
		}
	}
	if code, _ := raw(t, h, "ghost", "GET", "/api/v1/me", nil); code != 401 {
		t.Error("unknown user must be 401", code)
	}
}

func TestCORSPreflight(t *testing.T) {
	_, h := setup(t)
	req := httptest.NewRequest("OPTIONS", "/api/v1/me", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 204 || rec.Header().Get("Access-Control-Allow-Headers") != "Content-Type, X-User-ID" {
		t.Fatal(rec.Code, rec.Header())
	}
}

// Цели: ставит и меняет только руководитель; видят стажёр (свои), наставник (стажёров), HR (все).
func TestGoals(t *testing.T) {
	_, h := setup(t)
	if code, _ := call(t, h, "mentor-1", "POST", "/api/v1/goals", map[string]string{"intern_id": "intern-1", "title": "x"}); code != 403 {
		t.Fatal("mentor creates goal", code)
	}
	if code, _ := call(t, h, "lead-1", "POST", "/api/v1/goals", map[string]string{"intern_id": "intern-1"}); code != 400 {
		t.Fatal("goal without title", code)
	}
	if code, _ := call(t, h, "lead-1", "POST", "/api/v1/goals", map[string]string{"intern_id": "ghost", "title": "x"}); code != 404 && code != 400 {
		t.Fatal("goal for ghost", code)
	}
	code, g := call(t, h, "lead-1", "POST", "/api/v1/goals",
		map[string]string{"intern_id": "intern-1", "title": "Выйти на первую задачу", "description": "MR в catalog-api", "deadline": "2026-12-31"})
	if code != 200 || g["status"] != "on_track" {
		t.Fatal("create goal", code, g)
	}
	id := g["id"].(string)
	code, g = call(t, h, "lead-1", "PUT", "/api/v1/goals/"+id, map[string]string{"status": "at_risk"})
	if code != 200 || g["status"] != "at_risk" || g["title"] != "Выйти на первую задачу" {
		t.Fatal("update keeps title, changes status", code, g)
	}
	if code, _ := call(t, h, "lead-1", "PUT", "/api/v1/goals/GOAL-ghost", map[string]string{"status": "achieved"}); code != 404 {
		t.Fatal("update ghost goal", code)
	}
	if code, _ := call(t, h, "mentor-1", "PUT", "/api/v1/goals/"+id, map[string]string{"status": "achieved"}); code != 403 {
		t.Fatal("mentor updates goal", code)
	}
	if n := len(list(t, h, "intern-1", "/api/v1/goals")); n != 1 {
		t.Fatal("intern-1 sees own goal", n)
	}
	if n := len(list(t, h, "intern-2", "/api/v1/goals")); n != 0 {
		t.Fatal("intern-2 must not see intern-1 goal", n)
	}
	for _, u := range []string{"mentor-1", "hr-1"} {
		if n := len(list(t, h, u, "/api/v1/goals")); n != 1 {
			t.Fatal(u, "sees goal", n)
		}
	}
	if n := len(list(t, h, "hr-1", "/api/v1/hr/goals")); n != 1 {
		t.Fatal("hr goals", n)
	}
}

// Встречи: наставник — своим стажёрам, HR — только экватор/выпускной/обратная связь, заметки — наставник.
func TestMeetingsAndNotes(t *testing.T) {
	_, h := setup(t)
	mk := func(user, typ, participant, starts string) (int, map[string]any) {
		return call(t, h, user, "POST", "/api/v1/meetings",
			map[string]string{"title": "Встреча", "type": typ, "participant_id": participant, "starts_at": starts})
	}
	code, m := mk("mentor-1", "one_on_one", "intern-1", soon())
	if code != 200 || m["organizer_id"] != "mentor-1" {
		t.Fatal("mentor 1:1", code, m)
	}
	meetingID := m["id"].(string)
	if code, _ := mk("lead-1", "team", "intern-2", soon()); code != 200 {
		t.Fatal("lead team meeting", code)
	}
	if code, _ := mk("hr-1", "equator", "intern-3", soon()); code != 200 {
		t.Fatal("hr equator", code)
	}
	for _, bad := range []struct {
		user, typ, participant, starts string
		want                           int
	}{
		{"intern-1", "one_on_one", "intern-1", soon(), 403},
		{"hr-1", "one_on_one", "intern-1", soon(), 400},
		{"mentor-1", "one_on_one", "intern-1", "завтра", 400},
		{"mentor-1", "one_on_one", "intern-1", "", 400},
		{"mentor-1", "one_on_one", "mentor-1", soon(), 404},
	} {
		if code, _ := mk(bad.user, bad.typ, bad.participant, bad.starts); code != bad.want {
			t.Errorf("meeting %+v: want %d, got %d", bad, bad.want, code)
		}
	}
	if n := len(list(t, h, "mentor-1", "/api/v1/meetings")); n < 2 {
		t.Fatal("mentor sees own and trainees' meetings", n)
	}
	hrMeetings := list(t, h, "hr-1", "/api/v1/meetings")
	for _, x := range hrMeetings {
		if x["type"] != "equator" && x["type"] != "graduation" && x["type"] != "feedback" {
			t.Fatal("hr sees only program meetings", x)
		}
	}
	if n := len(list(t, h, "intern-1", "/api/v1/calendar")); n != 1 {
		t.Fatal("intern-1 calendar", n)
	}

	if code, n := call(t, h, "mentor-1", "POST", "/api/v1/meetings/"+meetingID+"/notes", map[string]string{"content": "Обсудили доступы"}); code != 200 || n["content"] != "Обсудили доступы" {
		t.Fatal("note", code, n)
	}
	for _, bad := range []struct {
		user, id, content string
		want              int
	}{
		{"mentor-1", meetingID, "  ", 400},
		{"mentor-1", "MEET-ghost", "x", 404},
		{"lead-1", meetingID, "x", 403},
	} {
		if code, _ := call(t, h, bad.user, "POST", "/api/v1/meetings/"+bad.id+"/notes", map[string]string{"content": bad.content}); code != bad.want {
			t.Errorf("note %+v: want %d, got %d", bad, bad.want, code)
		}
	}
}

// Уведомления, события, статистика, вопросы, заявки по ролям.
func TestNotificationsEventsStatsAndLists(t *testing.T) {
	_, h := setup(t)
	id := absenceDraft(t, h, "intern-1")
	call(t, h, "intern-1", "POST", "/api/v1/absences/"+id+"/submit", nil)
	call(t, h, "intern-1", "POST", "/api/v1/questions", map[string]string{"text": "Где логи?"})
	if code, _ := call(t, h, "intern-1", "POST", "/api/v1/questions", map[string]string{"text": " "}); code != 400 {
		t.Fatal("empty question", code)
	}

	notes := list(t, h, "mentor-1", "/api/v1/notifications")
	if len(notes) == 0 {
		t.Fatal("mentor gets notifications about request and question")
	}
	nid := notes[0]["id"].(string)
	if code, r := call(t, h, "mentor-1", "POST", "/api/v1/notifications/"+nid+"/read", nil); code != 200 || r["status"] != "ok" {
		t.Fatal("read", code, r)
	}
	if code, _ := call(t, h, "intern-1", "POST", "/api/v1/notifications/"+nid+"/read", nil); code != 404 {
		t.Fatal("cannot read someone else's notification", code)
	}
	if code, r := call(t, h, "intern-1", "POST", "/api/v1/events", map[string]string{"type": "chat.question", "text": "как?"}); code != 200 || r["status"] != "ok" {
		t.Fatal("post event", code, r)
	}
	if n := len(list(t, h, "intern-2", "/api/v1/events")); n != 0 {
		t.Fatal("intern-2 must not see intern-1 events", n)
	}
	if n := len(list(t, h, "lead-1", "/api/v1/events")); n == 0 {
		t.Fatal("lead sees team events")
	}

	_, st := call(t, h, "intern-1", "GET", "/api/v1/stats/me", nil)
	if st["user_id"] != "intern-1" || st["tasks_total"].(float64) == 0 {
		t.Fatal("stats/me", st)
	}
	for _, c := range []struct{ user, path string }{
		{"mentor-1", "/api/v1/stats/mentor"}, {"lead-1", "/api/v1/stats/team"}, {"hr-1", "/api/v1/stats/all"},
	} {
		if n := len(list(t, h, c.user, c.path)); n != 3 {
			t.Fatal(c.path, n)
		}
	}
	for _, c := range []struct {
		user, path string
		want       int
	}{
		{"intern-1", "/api/v1/questions", 1}, {"intern-2", "/api/v1/questions", 0},
		{"mentor-1", "/api/v1/questions", 1}, {"mentor-1", "/api/v1/mentor/questions", 1},
		{"lead-1", "/api/v1/questions", 1}, {"hr-1", "/api/v1/questions", 1},
		{"hr-1", "/api/v1/hr/requests", 1}, {"lead-1", "/api/v1/lead/requests", 1},
		{"mentor-1", "/api/v1/mentor/requests", 1}, {"intern-1", "/api/v1/absences", 1},
		{"intern-2", "/api/v1/absences", 0}, {"intern-1", "/api/v1/access-requests", 0},
	} {
		if n := len(list(t, h, c.user, c.path)); n != c.want {
			t.Errorf("%s as %s: want %d, got %d", c.path, c.user, c.want, n)
		}
	}
	_, ctx := call(t, h, "mentor-1", "GET", "/api/v1/mentor/trainees/intern-1", nil)
	if len(ctx["requests"].([]any)) != 1 || len(ctx["tasks"].([]any)) == 0 {
		t.Fatal("trainee detail", ctx)
	}
	_, hr := call(t, h, "hr-1", "GET", "/api/v1/hr/trainees/intern-1", nil)
	if hr["user"].(map[string]any)["id"] != "intern-1" || len(hr["requests"].([]any)) != 1 {
		t.Fatal("hr trainee detail", hr)
	}
}

// Маршрут целиком: стажёр закрывает все шаги (рабочие подтверждает наставник) → «все задачи выполнены».
func TestWholeRouteAndAssignment(t *testing.T) {
	_, h := setup(t)
	if code, _ := call(t, h, "mentor-1", "POST", "/api/v1/mentor/trainees/intern-3/tasks", map[string]string{"title": "", "when": "W1"}); code != 400 {
		t.Fatal("assign without title", code)
	}
	if code, _ := call(t, h, "mentor-1", "POST", "/api/v1/mentor/trainees/ghost/tasks", map[string]string{"title": "x", "when": "W1"}); code != 404 && code != 403 {
		t.Fatal("assign to ghost", code)
	}
	if code, _ := call(t, h, "mentor-1", "POST", "/api/v1/mentor/trainees/intern-3/tasks", map[string]string{"title": "Разобрать тест-кейсы", "when": "W1"}); code != 200 {
		t.Fatal("assign", code)
	}
	tasks := list(t, h, "intern-3", "/api/v1/tasks")
	for _, task := range tasks {
		id := task["id"].(string)
		code, r := call(t, h, "intern-3", "PUT", "/api/v1/tasks/"+id, map[string]string{})
		if code != 200 {
			t.Fatal("complete (default action)", id, code, r)
		}
		if r["status"] == "done_by_intern" {
			if code, _ := call(t, h, "intern-3", "PUT", "/api/v1/tasks/"+id, map[string]string{"action": "confirm"}); code != 403 {
				t.Fatal("intern cannot confirm", code)
			}
			if code, _ := call(t, h, "mentor-1", "PUT", "/api/v1/tasks/"+id, map[string]string{"action": "confirm"}); code != 200 {
				t.Fatal("mentor confirm", code)
			}
		}
		if code, _ := call(t, h, "intern-3", "PUT", "/api/v1/tasks/"+id, map[string]string{"action": "complete"}); code != 409 {
			t.Fatal("complete twice must be 409", code)
		}
	}
	_, next := call(t, h, "intern-3", "GET", "/api/v1/tasks/next", nil)
	if next["message"] != "все задачи выполнены" {
		t.Fatal("next after all done", next)
	}
	_, st := call(t, h, "intern-3", "GET", "/api/v1/stats/me", nil)
	if st["progress_pct"].(float64) != 100 {
		t.Fatal("progress 100%", st)
	}
	if code, _ := call(t, h, "intern-3", "PUT", "/api/v1/tasks/task-ghost", map[string]string{"action": "complete"}); code != 404 {
		t.Fatal("ghost task", code)
	}
	if code, _ := call(t, h, "intern-1", "PUT", "/api/v1/tasks/"+tasks[0]["id"].(string), map[string]string{"action": "complete"}); code != 403 {
		t.Fatal("someone else's task", code)
	}
	if code, _ := call(t, h, "intern-3", "PUT", "/api/v1/tasks/"+tasks[0]["id"].(string), map[string]string{"action": "fly"}); code != 400 {
		t.Fatal("unknown action", code)
	}
}

func TestBadJSONAndAnswerValidation(t *testing.T) {
	_, h := setup(t)
	req := httptest.NewRequest("POST", "/api/v1/absences/draft", strings.NewReader("{не json"))
	req.Header.Set("X-User-ID", "intern-1")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != 400 {
		t.Fatal("bad json", rec.Code)
	}
	_, q := call(t, h, "intern-1", "POST", "/api/v1/questions", map[string]string{"text": "Вопрос"})
	if code, _ := call(t, h, "mentor-1", "POST", "/api/v1/mentor/questions/"+q["id"].(string)+"/answer", map[string]string{"answer": " "}); code != 400 {
		t.Fatal("empty answer", code)
	}
	if code, _ := call(t, h, "mentor-1", "POST", "/api/v1/mentor/questions/Q-ghost/answer", map[string]string{"answer": "x"}); code != 404 {
		t.Fatal("ghost question", code)
	}
}

// Запуск сервера целиком: подключение, миграции (в том числе на пустую базу), обработчик.
func TestNewServerAndMigrations(t *testing.T) {
	pool := testDB(t)
	ctx := context.Background()
	_, _ = pool.Exec(ctx, `
		DROP TABLE IF EXISTS events, audit_log, notifications, goals, meeting_notes, meetings,
			questions, request_history, access_requests, absence_requests,
			tasks, task_templates, tracks, users CASCADE;
		DROP TYPE IF EXISTS user_role, task_status, task_category, task_when, task_role,
			request_status, request_type CASCADE;`)
	pool.Close()

	t.Setenv("DATABASE_URL", os.Getenv("TEST_DATABASE_URL"))
	t.Setenv("PORT", "18099")
	h, p, port, err := newServer(ctx) // пустая база: применятся 001 и 002
	if err != nil {
		t.Fatal(err)
	}
	if port != "18099" {
		t.Fatal("port from env", port)
	}
	if code, _ := raw(t, h, "", "GET", "/api/v1/health", nil); code != 200 {
		t.Fatal("health", code)
	}
	if code, me := call(t, h, "intern-1", "GET", "/api/v1/me", nil); code != 200 || me["name"] != "Александр Смирнов" {
		t.Fatal("seeded users", code, me)
	}
	migrate(ctx, p) // повторно: 001 уже есть, 002 идемпотентна
	var col bool
	if err := p.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM information_schema.columns
		WHERE table_name = 'questions' AND column_name = 'add_to_kb')`).Scan(&col); err != nil || !col {
		t.Fatal("migration 002 applied", err)
	}
	p.Close()

	t.Setenv("DATABASE_URL", "postgres://buddy:buddy@127.0.0.1:1/none?sslmode=disable")
	if _, _, _, err := newServer(ctx); err == nil || !strings.Contains(err.Error(), "ping db") {
		t.Fatal("unreachable db must fail", err)
	}
	t.Setenv("DATABASE_URL", "::not a dsn::")
	if _, _, _, err := newServer(ctx); err == nil {
		t.Fatal("bad dsn must fail")
	}
	t.Setenv("DATABASE_URL", os.Getenv("TEST_DATABASE_URL"))
	t.Setenv("CHECKLIST_PATH", "no-such-checklist.json")
	if _, _, _, err := newServer(ctx); err == nil || !strings.Contains(err.Error(), "store") {
		t.Fatal("missing checklist must fail", err)
	}
}

func TestStoreRejectsBadData(t *testing.T) {
	pool := testDB(t)
	defer pool.Close()
	ctx := context.Background()
	dir := t.TempDir()
	bad := dir + "/bad.json"
	_ = os.WriteFile(bad, []byte("{"), 0o600)
	if _, err := NewStore(ctx, pool, bad, "avito_tracks.json"); err == nil {
		t.Fatal("broken checklist")
	}
	if _, err := NewStore(ctx, pool, "avito_checklist.json", bad); err == nil {
		t.Fatal("broken tracks")
	}
	if _, err := NewStore(ctx, pool, "avito_checklist.json", dir+"/missing.json"); err == nil {
		t.Fatal("missing tracks")
	}
}

// Маршрут стажёра Backend собран из Excel-чек-листа: пункты направления — самостоятельные
// шаги с подпунктами; руководитель видит шаги стажёра в контексте (экран «Команда»).
func TestTrackChecklistAndContextTasks(t *testing.T) {
	_, h := setup(t)
	_, c := call(t, h, "lead-1", "GET", "/api/v1/users/intern-1/context", nil)
	tasks, ok := c["tasks"].([]any)
	if !ok || len(tasks) != int(c["tasks_total"].(float64)) || len(tasks) < 40 {
		t.Fatal("context tasks", len(tasks), c["tasks_total"])
	}
	var avitoCli, agile bool
	for _, x := range tasks {
		task := x.(map[string]any)
		switch task["title"] {
		case "Настрой avito-cli":
			avitoCli = task["when"] == "W1"
		case "Курс про Agile-инструменты":
			agile = len(task["subtasks"].([]any)) == 2 && task["when"] == "M1"
		}
	}
	if !avitoCli || !agile {
		t.Fatal("checklist items from Excel", avitoCli, agile)
	}
}
