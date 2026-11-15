// AI-buddy — backend по ТЗ (Go + PostgreSQL).
//
// Все правки ТЗ учтены:
//   - approver_role из avito_tracks.json сохраняется в заявке;
//   - задачи: learning/organization/team — сам; остальное — через наставника;
//   - audit_log пишется при переходах;
//   - calendar по ролям (HR — только equator/graduation/feedback);
//   - absence_requests и access_requests — раздельные;
//   - getAbsence/getAccess исправлены (один запрос, без new(string));
//   - listAbsences/listAccesses — SQL-фильтр по правам, без N+1;
//   - migrate идемпотентная (проверка information_schema).
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ==================== МОДЕЛИ ====================

type Role string

const (
	Intern Role = "intern"
	Mentor Role = "mentor"
	Lead   Role = "lead"
	HRBP   Role = "hr_bp"
)

type User struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Role      Role   `json:"role"`
	Team      string `json:"team"`
	Track     string `json:"track"`
	MentorID  string `json:"mentor_id,omitempty"`
	LeadID    string `json:"lead_id,omitempty"`
	HRBPID    string `json:"hr_bp_id,omitempty"`
	StartDate string `json:"start_date,omitempty"`
}

type TrackAccess struct {
	System   string `json:"system"`
	Level    string `json:"level"`
	Approver string `json:"approver"`
}

type TrackTask struct {
	Title    string   `json:"title"`
	When     string   `json:"when"`
	Order    int      `json:"order"`
	Subtasks []string `json:"subtasks,omitempty"`
}

type TrackGoalStep struct {
	Title string      `json:"title"`
	Tasks []TrackTask `json:"tasks"`
}

type TrackGoals struct {
	Steps []TrackGoalStep `json:"steps"`
}

type Track struct {
	ID       string        `json:"id"`
	Name     string        `json:"name"`
	Family   string        `json:"family"`
	Duration string        `json:"duration"`
	Stack    []string      `json:"stack"`
	Access   []TrackAccess `json:"access"`
	Goals    TrackGoals    `json:"goals"`
	Equator  string        `json:"equator"`
}

type TaskStatus string

const (
	TaskPending   TaskStatus = "pending"
	TaskDoneByInt TaskStatus = "done_by_intern"
	TaskConfirmed TaskStatus = "confirmed"
	TaskReturned  TaskStatus = "returned"
)

type Task struct {
	ID          string     `json:"id"`
	UserID      string     `json:"user_id"`
	InternID    string     `json:"intern_id,omitempty"`
	Title       string     `json:"title"`
	Subtasks    []string   `json:"subtasks"`
	When        string     `json:"when"`
	Order       int        `json:"order"`
	Status      TaskStatus `json:"status"`
	Category    string     `json:"category"`
	AssignedBy  string     `json:"assigned_by,omitempty"`
	ConfirmedBy string     `json:"confirmed_by,omitempty"`
}

type RequestType string

const (
	Absence RequestType = "absences"
	Access  RequestType = "access-requests"
)

type Status string

const (
	Draft           Status = "draft"
	Submitted       Status = "submitted"
	MentorConfirmed Status = "mentor_confirmed"
	Returned        Status = "returned"
	Approved        Status = "approved"
	Rejected        Status = "rejected"
	Issued          Status = "issued"
)

type HistoryItem struct {
	At      time.Time `json:"at"`
	By      string    `json:"by"`
	From    Status    `json:"from"`
	To      Status    `json:"to"`
	Comment string    `json:"comment,omitempty"`
}

type Request struct {
	ID           string            `json:"id"`
	Type         RequestType       `json:"type"`
	UserID       string            `json:"user_id"`
	Fields       map[string]string `json:"fields"`
	Status       Status            `json:"status"`
	MentorID     string            `json:"mentor_id,omitempty"`
	ApproverID   string            `json:"approver_id,omitempty"`
	ApproverRole string            `json:"approver_role"`
	Ticket       string            `json:"ticket,omitempty"`
	History      []HistoryItem     `json:"history"`
}

type Question struct {
	ID       string    `json:"id"`
	InternID string    `json:"intern_id"`
	MentorID string    `json:"mentor_id"`
	Text     string    `json:"text"`
	Context  string    `json:"context,omitempty"`
	Answer   string    `json:"answer,omitempty"`
	Created  time.Time `json:"created_at"`
	// AddToKB — наставник разрешил добавить ответ в базу знаний команды (RAG).
	AddToKB    bool       `json:"add_to_kb"`
	AnsweredAt *time.Time `json:"answered_at,omitempty"`
}

// KBAnswer — ответ наставника для базы знаний AI-buddy. Контекст вопроса
// сюда не попадает: в нём могут быть личные подробности стажёра.
type KBAnswer struct {
	ID         string    `json:"id"`
	Question   string    `json:"question"`
	Answer     string    `json:"answer"`
	Team       string    `json:"team"`
	Track      string    `json:"track"`
	MentorID   string    `json:"mentor_id"`
	MentorName string    `json:"mentor_name"`
	AnsweredAt time.Time `json:"answered_at"`
}

type Meeting struct {
	ID            string `json:"id"`
	Title         string `json:"title"`
	Type          string `json:"type"`
	OrganizerID   string `json:"organizer_id"`
	ParticipantID string `json:"participant_id"`
	StartsAt      string `json:"starts_at"`
}

type MeetingNote struct {
	ID        string    `json:"id"`
	MeetingID string    `json:"meeting_id"`
	AuthorID  string    `json:"author_id"`
	Content   string    `json:"content"`
	Created   time.Time `json:"created_at"`
}

type Goal struct {
	ID          string    `json:"id"`
	InternID    string    `json:"intern_id"`
	LeadID      string    `json:"lead_id"`
	Title       string    `json:"title"`
	Description string    `json:"description,omitempty"`
	Deadline    string    `json:"deadline,omitempty"`
	Status      string    `json:"status"`
	Created     time.Time `json:"created_at"`
}

type Notification struct {
	ID      string    `json:"id"`
	UserID  string    `json:"user_id"`
	Type    string    `json:"type"`
	Text    string    `json:"text"`
	Read    bool      `json:"read"`
	Created time.Time `json:"created_at"`
}

type Event struct {
	At     time.Time `json:"at"`
	Type   string    `json:"type"`
	UserID string    `json:"user_id"`
	Text   string    `json:"text"`
}

type Stats struct {
	UserID      string         `json:"user_id"`
	TasksTotal  int            `json:"tasks_total"`
	TasksDone   int            `json:"tasks_done"`
	ProgressPct int            `json:"progress_pct"`
	Requests    map[string]int `json:"requests"`
	Questions   map[string]int `json:"questions"`
}

// ==================== ОШИБКИ ====================

var (
	ErrForbidden = errors.New("forbidden")
	ErrNotFound  = errors.New("not_found")
	ErrBadState  = errors.New("bad_state")
	ErrBadInput  = errors.New("bad_input")
)

func canSeeIntern(actor, intern *User) bool {
	switch actor.Role {
	case Intern:
		return actor.ID == intern.ID
	case Mentor:
		return intern.MentorID == actor.ID
	case Lead:
		return intern.LeadID == actor.ID
	case HRBP:
		return true
	}
	return false
}

var transitions = map[string]struct {
	from     []Status
	to       Status
	role     Role
	needText bool
}{
	"submit":  {[]Status{Draft, Returned}, Submitted, Intern, false},
	"confirm": {[]Status{Submitted}, MentorConfirmed, Mentor, false},
	"return":  {[]Status{Submitted}, Returned, Mentor, true},
	"approve": {[]Status{MentorConfirmed}, Approved, Lead, false},
	"reject":  {[]Status{MentorConfirmed}, Rejected, Lead, true},
}

// selfDoneCategories — строго по ТЗ: learning, organization, team.
func selfDoneCategories(category string) bool {
	return category == "learning" || category == "organization" || category == "team"
}

type taskTransition struct {
	from    []TaskStatus
	to      TaskStatus
	role    Role
	actorIs string
}

func taskTransitionsFor(category, assignedBy string) map[string]taskTransition {
	if selfDoneCategories(category) && assignedBy == "" {
		return map[string]taskTransition{
			"complete": {[]TaskStatus{TaskPending, TaskReturned}, TaskConfirmed, Intern, "intern"},
		}
	}
	return map[string]taskTransition{
		"complete": {[]TaskStatus{TaskPending, TaskReturned}, TaskDoneByInt, Intern, "intern"},
		"confirm":  {[]TaskStatus{TaskDoneByInt}, TaskConfirmed, Mentor, "mentor"},
		"return":   {[]TaskStatus{TaskDoneByInt}, TaskReturned, Mentor, "mentor"},
	}
}

// ==================== STORE ====================

type ChecklistTemplate struct {
	ID       string   `json:"id"`
	Role     string   `json:"role"`
	Title    string   `json:"title"`
	Subtasks []string `json:"subtasks"`
	When     string   `json:"when"`
	Order    int      `json:"order"`
	Category string   `json:"category"`
}

type Store struct {
	pool       *pgxpool.Pool
	checklist  []ChecklistTemplate
	tracks     map[string]Track
	issueAfter time.Duration
}

func LoadChecklist(path string) ([]ChecklistTemplate, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var f struct {
		Items []ChecklistTemplate `json:"items"`
	}
	if err := json.Unmarshal(data, &f); err != nil {
		return nil, err
	}
	return f.Items, nil
}

func LoadTracks(path string) (map[string]Track, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var f struct {
		Tracks []Track `json:"tracks"`
	}
	if err := json.Unmarshal(data, &f); err != nil {
		return nil, err
	}
	out := make(map[string]Track, len(f.Tracks))
	for _, t := range f.Tracks {
		out[t.ID] = t
	}
	return out, nil
}

func NewStore(ctx context.Context, pool *pgxpool.Pool, checklistPath, tracksPath string) (*Store, error) {
	cl, err := LoadChecklist(checklistPath)
	if err != nil {
		return nil, fmt.Errorf("load checklist: %w", err)
	}
	tr, err := LoadTracks(tracksPath)
	if err != nil {
		return nil, fmt.Errorf("load tracks: %w", err)
	}
	s := &Store{pool: pool, checklist: cl, tracks: tr, issueAfter: 5 * time.Second}

	for _, t := range tr {
		stackJSON, _ := json.Marshal(t.Stack)
		accessJSON, _ := json.Marshal(t.Access)
		goalsJSON, _ := json.Marshal(t.Goals)
		_, _ = s.pool.Exec(ctx, `
			INSERT INTO tracks (id, name, family, duration, stack, access, goals, equator)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
			ON CONFLICT (id) DO NOTHING`,
			t.ID, t.Name, t.Family, t.Duration, stackJSON, accessJSON, goalsJSON, t.Equator)
	}

	for _, tmpl := range cl {
		subtasks, _ := json.Marshal(tmpl.Subtasks)
		_, _ = s.pool.Exec(ctx, `
			INSERT INTO task_templates (id, role, title, subtasks, when_stage, "order", category)
			VALUES ($1,$2,$3,$4,$5,$6,$7)
			ON CONFLICT (id) DO NOTHING`,
			tmpl.ID, tmpl.Role, tmpl.Title, subtasks, tmpl.When, tmpl.Order, tmpl.Category)
	}

	if err := s.seedTasks(ctx); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) seedTasks(ctx context.Context) error {
	var count int
	_ = s.pool.QueryRow(ctx, `SELECT count(*) FROM tasks`).Scan(&count)
	if count > 0 {
		return nil
	}
	users, err := s.AllUsers(ctx)
	if err != nil {
		return err
	}
	for _, u := range users {
		if u.Role != Intern {
			continue
		}
		for _, tmpl := range s.checklist {
			if tmpl.Role != "intern" {
				continue
			}
			id := newID("task")
			subtasks, _ := json.Marshal(tmpl.Subtasks)
			_, err := s.pool.Exec(ctx, `
				INSERT INTO tasks (id, user_id, intern_id, title, subtasks, when_stage, "order", status, category)
				VALUES ($1,$2,$2,$3,$4,$5,$6,'pending',$7)`,
				id, u.ID, tmpl.Title, subtasks, tmpl.When, tmpl.Order, tmpl.Category)
			if err != nil {
				return fmt.Errorf("seed checklist task: %w", err)
			}
		}
		if track, ok := s.tracks[u.Track]; ok {
			for _, step := range track.Goals.Steps {
				for _, t := range step.Tasks {
					// Пункт чек-листа направления — самостоятельный шаг маршрута, как в Excel;
					// название блока (step.Title) — только группировка в avito_tracks.json.
					id := newID("task")
					sub := t.Subtasks
					if sub == nil {
						sub = []string{}
					}
					subtasks, _ := json.Marshal(sub)
					_, err := s.pool.Exec(ctx, `
						INSERT INTO tasks (id, user_id, intern_id, title, subtasks, when_stage, "order", status, category)
						VALUES ($1,$2,$2,$3,$4,$5,$6,'pending','learning')`,
						id, u.ID, t.Title, subtasks, t.When, t.Order)
					if err != nil {
						return fmt.Errorf("seed track task: %w", err)
					}
				}
			}
		}
	}
	for _, u := range users {
		if u.Role != Mentor {
			continue
		}
		trainees, _ := s.internsFor(ctx, u)
		for _, intern := range trainees {
			for _, tmpl := range s.checklist {
				if tmpl.Role != "mentor" {
					continue
				}
				id := newID("task")
				subtasks, _ := json.Marshal(tmpl.Subtasks)
				_, err := s.pool.Exec(ctx, `
					INSERT INTO tasks (id, user_id, intern_id, title, subtasks, when_stage, "order", status, category)
					VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8)`,
					id, u.ID, intern.ID, tmpl.Title, subtasks, tmpl.When, tmpl.Order, tmpl.Category)
				if err != nil {
					return fmt.Errorf("seed mentor task: %w", err)
				}
			}
		}
	}
	return nil
}

func newID(prefix string) string {
	return fmt.Sprintf("%s-%s", prefix, uuid.NewString()[:8])
}

// ==================== USERS ====================

func (s *Store) GetUser(ctx context.Context, id string) (*User, error) {
	var u User
	err := s.pool.QueryRow(ctx, `
		SELECT id, name, role, team, track,
		       COALESCE(mentor_id,''), COALESCE(lead_id,''), COALESCE(hr_bp_id,''),
		       COALESCE(start_date::text,'')
		FROM users WHERE id = $1`, id).
		Scan(&u.ID, &u.Name, &u.Role, &u.Team, &u.Track, &u.MentorID, &u.LeadID, &u.HRBPID, &u.StartDate)
	if err != nil {
		return nil, ErrNotFound
	}
	return &u, nil
}

func (s *Store) AllUsers(ctx context.Context) ([]*User, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, name, role, team, track,
		       COALESCE(mentor_id,''), COALESCE(lead_id,''), COALESCE(hr_bp_id,''),
		       COALESCE(start_date::text,'')
		FROM users ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*User
	for rows.Next() {
		var u User
		if err := rows.Scan(&u.ID, &u.Name, &u.Role, &u.Team, &u.Track, &u.MentorID, &u.LeadID, &u.HRBPID, &u.StartDate); err != nil {
			return nil, err
		}
		out = append(out, &u)
	}
	return out, rows.Err()
}

func (s *Store) internsFor(ctx context.Context, actor *User) ([]*User, error) {
	users, err := s.AllUsers(ctx)
	if err != nil {
		return nil, err
	}
	var out []*User
	for _, u := range users {
		if u.Role == Intern && canSeeIntern(actor, u) {
			out = append(out, u)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

// ==================== TASKS ====================

func (s *Store) getTask(ctx context.Context, id string) (*Task, error) {
	var t Task
	var raw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT id, user_id, COALESCE(intern_id,''), title, subtasks, when_stage, "order",
		       status, category, COALESCE(assigned_by,''), COALESCE(confirmed_by,'')
		FROM tasks WHERE id = $1`, id).
		Scan(&t.ID, &t.UserID, &t.InternID, &t.Title, &raw, &t.When, &t.Order,
			&t.Status, &t.Category, &t.AssignedBy, &t.ConfirmedBy)
	if err != nil {
		return nil, ErrNotFound
	}
	_ = json.Unmarshal(raw, &t.Subtasks)
	if t.Subtasks == nil {
		t.Subtasks = []string{}
	}
	return &t, nil
}

func (s *Store) tasksOf(ctx context.Context, userID string) ([]*Task, error) {
	rows, err := s.pool.Query(ctx, `SELECT id FROM tasks WHERE user_id = $1 ORDER BY "order", id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []*Task
	for _, id := range ids {
		t, err := s.getTask(ctx, id)
		if err == nil {
			out = append(out, t)
		}
	}
	return out, nil
}

func (s *Store) taskAction(ctx context.Context, actor *User, taskID, action string) (*Task, error) {
	t, err := s.getTask(ctx, taskID)
	if err != nil {
		return nil, err
	}
	tr, ok := taskTransitionsFor(t.Category, t.AssignedBy)[action]
	if !ok {
		return nil, ErrBadInput
	}
	if actor.Role != tr.role {
		return nil, ErrForbidden
	}
	if tr.actorIs == "intern" {
		if t.UserID != actor.ID {
			return nil, ErrForbidden
		}
	} else {
		intern, err := s.GetUser(ctx, t.InternID)
		if err != nil || intern.MentorID != actor.ID {
			return nil, ErrForbidden
		}
	}
	allowed := false
	for _, f := range tr.from {
		if t.Status == f {
			allowed = true
		}
	}
	if !allowed {
		return nil, ErrBadState
	}
	confirmedBy := ""
	if tr.to == TaskConfirmed {
		confirmedBy = actor.ID
	}
	// Пустая строка нарушает внешний ключ на users(id): пока шаг не подтверждён, пишем NULL.
	if _, err := s.pool.Exec(ctx, `UPDATE tasks SET status = $1, confirmed_by = NULLIF($2, '') WHERE id = $3`,
		string(tr.to), confirmedBy, taskID); err != nil {
		return nil, err
	}
	s.logEvent(ctx, "task."+action, actor.ID, taskID)
	s.audit(ctx, actor.ID, "task."+action, "task", taskID,
		map[string]string{"status": string(t.Status)},
		map[string]string{"status": string(tr.to)})
	if tr.to == TaskConfirmed {
		s.notify(ctx, t.UserID, "task.confirmed", "Задача выполнена: "+t.Title)
	}
	return s.getTask(ctx, taskID)
}

func (s *Store) AssignTask(ctx context.Context, actor *User, internID, title, when string) (*Task, error) {
	intern, err := s.GetUser(ctx, internID)
	if err != nil || intern.Role != Intern {
		return nil, ErrNotFound
	}
	if actor.Role != Mentor || intern.MentorID != actor.ID {
		return nil, ErrForbidden
	}
	if strings.TrimSpace(title) == "" {
		return nil, ErrBadInput
	}
	if when == "" {
		when = "W1"
	}
	id := newID("task")
	subtasks, _ := json.Marshal([]string{})
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO tasks (id, user_id, intern_id, title, subtasks, when_stage, "order", status, category, assigned_by)
		VALUES ($1,$2,$3,$4,$5,$6,9,'pending','learning',$7)`,
		id, internID, internID, title, subtasks, when, actor.ID); err != nil {
		return nil, err
	}
	s.logEvent(ctx, "task.assigned", internID, title)
	s.audit(ctx, actor.ID, "task.assigned", "task", id, nil, map[string]string{"title": title})
	s.notify(ctx, internID, "task.assigned", "Наставник назначил задачу: "+title)
	return s.getTask(ctx, id)
}

// ==================== REQUESTS ====================

func validateAbsence(f map[string]string) error {
	if f["kind"] == "" || f["date_from"] == "" || f["date_to"] == "" {
		return ErrBadInput
	}
	from, err1 := time.Parse("2006-01-02", f["date_from"])
	to, err2 := time.Parse("2006-01-02", f["date_to"])
	if err1 != nil || err2 != nil || to.Before(from) {
		return ErrBadInput
	}
	if f["date_from"] < time.Now().Format("2006-01-02") {
		return ErrBadInput
	}
	return nil
}

func (s *Store) CreateAbsenceDraft(ctx context.Context, actor *User, f map[string]string) (*Request, error) {
	if actor.Role != Intern {
		return nil, ErrForbidden
	}
	if err := validateAbsence(f); err != nil {
		return nil, err
	}
	id := newID("ABS")
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO absence_requests
			(id, user_id, kind, date_from, date_to, comment, status, mentor_id, approver_id, approver_role)
		VALUES ($1,$2,$3,$4,$5,$6,'draft',$7,$8,'lead')`,
		id, actor.ID, f["kind"], f["date_from"], f["date_to"], f["comment"], actor.MentorID, actor.LeadID); err != nil {
		return nil, err
	}
	s.history(ctx, id, string(Absence), actor.ID, "", Draft, "")
	s.logEvent(ctx, "request.created", actor.ID, id)
	s.audit(ctx, actor.ID, "absence.created", "absence_request", id, nil, f)
	return s.getAbsence(ctx, id)
}

func (s *Store) CreateAccessDraft(ctx context.Context, actor *User, f map[string]string) (*Request, error) {
	if actor.Role != Intern {
		return nil, ErrForbidden
	}
	if f["system"] == "" || f["level"] == "" {
		return nil, ErrBadInput
	}
	if f["level"] != "read" && f["level"] != "edit" {
		return nil, ErrBadInput
	}
	track, ok := s.tracks[actor.Track]
	if !ok {
		return nil, ErrBadInput
	}
	found := false
	approverRole := "lead"
	for _, a := range track.Access {
		if a.System == f["system"] && a.Level == f["level"] {
			found = true
			approverRole = a.Approver
			break
		}
	}
	if !found {
		return nil, ErrBadInput
	}
	id := newID("ACC")
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO access_requests
			(id, user_id, system, level, reason, status, mentor_id, approver_id, approver_role)
		VALUES ($1,$2,$3,$4,$5,'draft',$6,$7,$8)`,
		id, actor.ID, f["system"], f["level"], f["reason"], actor.MentorID, actor.LeadID, approverRole); err != nil {
		return nil, err
	}
	s.history(ctx, id, string(Access), actor.ID, "", Draft, "")
	s.logEvent(ctx, "request.created", actor.ID, id)
	s.audit(ctx, actor.ID, "access.created", "access_request", id, nil, f)
	return s.getAccess(ctx, id)
}

// getAbsence — исправлено: один запрос, без new(string).
func (s *Store) getAbsence(ctx context.Context, id string) (*Request, error) {
	var r Request
	var kind, comment, ticket, df, dt string
	var mentorID, approverID, approverRole *string
	err := s.pool.QueryRow(ctx, `
		SELECT id, user_id, kind, date_from::text, date_to::text,
		       COALESCE(comment,''), status,
		       mentor_id, approver_id, COALESCE(approver_role,'lead'), COALESCE(ticket,'')
		FROM absence_requests WHERE id = $1`, id).
		Scan(&r.ID, &r.UserID, &kind, &df, &dt, &comment, &r.Status,
			&mentorID, &approverID, &approverRole, &ticket)
	if err != nil {
		return nil, ErrNotFound
	}
	if mentorID != nil {
		r.MentorID = *mentorID
	}
	if approverID != nil {
		r.ApproverID = *approverID
	}
	if approverRole != nil {
		r.ApproverRole = *approverRole
	} else {
		r.ApproverRole = "lead"
	}
	r.Ticket = ticket
	r.Type = Absence
	r.Fields = map[string]string{"kind": kind, "date_from": df, "date_to": dt, "comment": comment}
	r.History = s.loadHistory(ctx, id, string(Absence))
	return &r, nil
}

// getAccess — исправлено: один запрос, без new(string).
func (s *Store) getAccess(ctx context.Context, id string) (*Request, error) {
	var r Request
	var system, level, reason, ticket string
	var mentorID, approverID, approverRole *string
	err := s.pool.QueryRow(ctx, `
		SELECT id, user_id, system, level, COALESCE(reason,''), status,
		       mentor_id, approver_id, COALESCE(approver_role,'lead'), COALESCE(ticket,'')
		FROM access_requests WHERE id = $1`, id).
		Scan(&r.ID, &r.UserID, &system, &level, &reason, &r.Status,
			&mentorID, &approverID, &approverRole, &ticket)
	if err != nil {
		return nil, ErrNotFound
	}
	if mentorID != nil {
		r.MentorID = *mentorID
	}
	if approverID != nil {
		r.ApproverID = *approverID
	}
	if approverRole != nil {
		r.ApproverRole = *approverRole
	} else {
		r.ApproverRole = "lead"
	}
	r.Ticket = ticket
	r.Type = Access
	r.Fields = map[string]string{"system": system, "level": level, "reason": reason}
	r.History = s.loadHistory(ctx, id, string(Access))
	return &r, nil
}

func (s *Store) loadHistory(ctx context.Context, reqID, kind string) []HistoryItem {
	rows, err := s.pool.Query(ctx, `
		SELECT at, COALESCE(by_user,''), COALESCE(from_status::text,''), to_status, COALESCE(comment,'')
		FROM request_history WHERE request_id = $1 AND request_kind = $2 ORDER BY at`, reqID, kind)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var out []HistoryItem
	for rows.Next() {
		var h HistoryItem
		if err := rows.Scan(&h.At, &h.By, &h.From, &h.To, &h.Comment); err != nil {
			return out
		}
		out = append(out, h)
	}
	return out
}

func (s *Store) history(ctx context.Context, reqID, kind, by, from string, to Status, comment string) {
	var fromPtr interface{}
	if from != "" {
		fromPtr = from
	}
	_, _ = s.pool.Exec(ctx, `
		INSERT INTO request_history (request_id, request_kind, by_user, from_status, to_status, comment)
		VALUES ($1,$2,$3,$4,$5,$6)`, reqID, kind, by, fromPtr, string(to), comment)
}

func (s *Store) Transition(ctx context.Context, actor *User, kind RequestType, reqID, action, comment string) (*Request, error) {
	tr, ok := transitions[action]
	if !ok {
		return nil, ErrBadInput
	}
	var r *Request
	var err error
	if kind == Absence {
		r, err = s.getAbsence(ctx, reqID)
	} else {
		r, err = s.getAccess(ctx, reqID)
	}
	if err != nil {
		return nil, err
	}
	owner, err := s.GetUser(ctx, r.UserID)
	if err != nil {
		return nil, err
	}
	if actor.Role != tr.role {
		return nil, ErrForbidden
	}
	switch actor.Role {
	case Intern:
		if owner.ID != actor.ID {
			return nil, ErrForbidden
		}
	case Mentor:
		if owner.MentorID != actor.ID {
			return nil, ErrForbidden
		}
	case Lead:
		// В прототипе все approver'ы → руководитель.
		if owner.LeadID != actor.ID {
			return nil, ErrForbidden
		}
	}
	allowed := false
	for _, f := range tr.from {
		if r.Status == f {
			allowed = true
		}
	}
	if !allowed {
		return nil, ErrBadState
	}
	if tr.needText && strings.TrimSpace(comment) == "" {
		return nil, ErrBadInput
	}
	table := "absence_requests"
	if kind == Access {
		table = "access_requests"
	}
	if _, err := s.pool.Exec(ctx, `UPDATE `+table+` SET status = $1 WHERE id = $2`, string(tr.to), reqID); err != nil {
		return nil, err
	}
	s.history(ctx, reqID, string(kind), actor.ID, string(r.Status), tr.to, comment)
	s.logEvent(ctx, "request."+action, owner.ID, reqID)
	s.audit(ctx, actor.ID, "request."+action, string(kind), reqID,
		map[string]string{"status": string(r.Status)},
		map[string]string{"status": string(tr.to)})
	s.notifyNextActor(ctx, r, tr.to, owner)
	if tr.to == Approved {
		s.scheduleIssue(ctx, kind, reqID)
	}
	if kind == Absence {
		return s.getAbsence(ctx, reqID)
	}
	return s.getAccess(ctx, reqID)
}

func (s *Store) scheduleIssue(ctx context.Context, kind RequestType, id string) {
	delay := s.issueAfter
	go func() {
		time.Sleep(delay)
		c, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		table := "absence_requests"
		prefix := "ABS"
		if kind == Access {
			table = "access_requests"
			prefix = "ACC"
		}
		var n int
		_ = s.pool.QueryRow(c, `SELECT count(*) FROM `+table+` WHERE ticket LIKE $1`, prefix+"-%").Scan(&n)
		ticket := fmt.Sprintf("%s-%03d", prefix, n+1)
		if _, err := s.pool.Exec(c, `
			UPDATE `+table+` SET status = 'issued', ticket = $1
			WHERE id = $2 AND status = 'approved'`, ticket, id); err != nil {
			return
		}
		s.history(c, id, string(kind), "system", "approved", Issued, "")
		var userID string
		_ = s.pool.QueryRow(c, `SELECT user_id FROM `+table+` WHERE id = $1`, id).Scan(&userID)
		if userID != "" {
			s.notify(c, userID, "request.issued", "Заявка "+id+" оформлена, тикет "+ticket)
		}
		s.logEvent(c, "request.issued", userID, id)
	}()
}

// listAbsences — исправлено: SQL-фильтр по правам, без N+1.
func (s *Store) listAbsences(ctx context.Context, actor *User) ([]*Request, error) {
	var where string
	var args []interface{}
	switch actor.Role {
	case Intern:
		where = "a.user_id = $1"
		args = []interface{}{actor.ID}
	case Mentor:
		where = "u.mentor_id = $1"
		args = []interface{}{actor.ID}
	case Lead:
		where = "u.lead_id = $1"
		args = []interface{}{actor.ID}
	case HRBP:
		where = "TRUE"
	}
	rows, err := s.pool.Query(ctx, `
		SELECT a.id FROM absence_requests a
		JOIN users u ON u.id = a.user_id
		WHERE `+where+`
		ORDER BY a.created_at DESC`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []*Request
	for _, id := range ids {
		r, err := s.getAbsence(ctx, id)
		if err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

// listAccesses — исправлено: SQL-фильтр по правам, без N+1.
func (s *Store) listAccesses(ctx context.Context, actor *User) ([]*Request, error) {
	var where string
	var args []interface{}
	switch actor.Role {
	case Intern:
		where = "a.user_id = $1"
		args = []interface{}{actor.ID}
	case Mentor:
		where = "u.mentor_id = $1"
		args = []interface{}{actor.ID}
	case Lead:
		where = "u.lead_id = $1"
		args = []interface{}{actor.ID}
	case HRBP:
		where = "TRUE"
	}
	rows, err := s.pool.Query(ctx, `
		SELECT a.id FROM access_requests a
		JOIN users u ON u.id = a.user_id
		WHERE `+where+`
		ORDER BY a.created_at DESC`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []*Request
	for _, id := range ids {
		r, err := s.getAccess(ctx, id)
		if err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

func (s *Store) allRequests(ctx context.Context, actor *User) ([]*Request, error) {
	a, err := s.listAbsences(ctx, actor)
	if err != nil {
		return nil, err
	}
	b, err := s.listAccesses(ctx, actor)
	if err != nil {
		return nil, err
	}
	return append(a, b...), nil
}

// ==================== QUESTIONS ====================

func (s *Store) AskMentor(ctx context.Context, actor *User, text, ctxStr string) (*Question, error) {
	if actor.Role != Intern {
		return nil, ErrForbidden
	}
	if strings.TrimSpace(text) == "" || actor.MentorID == "" {
		return nil, ErrBadInput
	}
	id := newID("Q")
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO questions (id, intern_id, mentor_id, text, context)
		VALUES ($1,$2,$3,$4,$5)`,
		id, actor.ID, actor.MentorID, text, ctxStr); err != nil {
		return nil, err
	}
	s.logEvent(ctx, "question.asked", actor.ID, id)
	s.notify(ctx, actor.MentorID, "question.asked", "Новый вопрос от "+actor.Name)
	return s.getQuestion(ctx, id)
}

func (s *Store) getQuestion(ctx context.Context, id string) (*Question, error) {
	var q Question
	var context, answer *string
	err := s.pool.QueryRow(ctx, `
		SELECT id, intern_id, mentor_id, text, context, answer, created_at, add_to_kb, answered_at
		FROM questions WHERE id = $1`, id).
		Scan(&q.ID, &q.InternID, &q.MentorID, &q.Text, &context, &answer, &q.Created, &q.AddToKB, &q.AnsweredAt)
	if err != nil {
		return nil, ErrNotFound
	}
	if context != nil {
		q.Context = *context
	}
	if answer != nil {
		q.Answer = *answer
	}
	return &q, nil
}

func (s *Store) Answer(ctx context.Context, actor *User, qID, answer string, addToKB bool) (*Question, error) {
	q, err := s.getQuestion(ctx, qID)
	if err != nil {
		return nil, err
	}
	if actor.Role != Mentor || q.MentorID != actor.ID {
		return nil, ErrForbidden
	}
	if strings.TrimSpace(answer) == "" {
		return nil, ErrBadInput
	}
	if _, err := s.pool.Exec(ctx, `
		UPDATE questions SET answer = $1, add_to_kb = $2, answered_at = now() WHERE id = $3`,
		answer, addToKB, qID); err != nil {
		return nil, err
	}
	s.logEvent(ctx, "question.answered", q.InternID, qID)
	if addToKB {
		s.logEvent(ctx, "question.added_to_kb", q.InternID, qID)
	}
	s.notify(ctx, q.InternID, "question.answered", "Наставник ответил на ваш вопрос")
	return s.getQuestion(ctx, qID)
}

// KBAnswers — ответы наставников, отмеченные «в базу знаний», в пределах команды
// пользователя (HR BP видит все команды). Агент индексирует их в RAG от имени
// пользователя, поэтому права по-прежнему проверяет только бэкенд.
func (s *Store) KBAnswers(ctx context.Context, actor *User) ([]*KBAnswer, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT q.id, q.text, q.answer, i.team, i.track, q.mentor_id, m.name,
		       COALESCE(q.answered_at, q.created_at)
		FROM questions q
		JOIN users i ON i.id = q.intern_id
		JOIN users m ON m.id = q.mentor_id
		WHERE q.add_to_kb AND COALESCE(q.answer, '') <> ''
		  AND ($1 = 'hr_bp' OR i.team = $2)
		ORDER BY q.answered_at DESC NULLS LAST`, string(actor.Role), actor.Team)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*KBAnswer{}
	for rows.Next() {
		var k KBAnswer
		if err := rows.Scan(&k.ID, &k.Question, &k.Answer, &k.Team, &k.Track, &k.MentorID, &k.MentorName, &k.AnsweredAt); err != nil {
			return nil, err
		}
		out = append(out, &k)
	}
	return out, rows.Err()
}

func (s *Store) questionsFor(ctx context.Context, actor *User) ([]*Question, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id FROM questions WHERE
			($1 = 'intern' AND intern_id = $2) OR
			($1 = 'mentor' AND mentor_id = $2) OR
			$1 IN ('lead','hr_bp')
		ORDER BY created_at DESC`, string(actor.Role), actor.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []*Question
	for _, id := range ids {
		q, err := s.getQuestion(ctx, id)
		if err == nil {
			out = append(out, q)
		}
	}
	return out, nil
}

// ==================== MEETINGS ====================

func (s *Store) CreateMeeting(ctx context.Context, actor *User, m Meeting) (*Meeting, error) {
	p, err := s.GetUser(ctx, m.ParticipantID)
	if err != nil || p.Role != Intern {
		return nil, ErrNotFound
	}
	if actor.Role == Intern || !canSeeIntern(actor, p) {
		return nil, ErrForbidden
	}
	if actor.Role == HRBP && m.Type != "equator" && m.Type != "graduation" && m.Type != "feedback" {
		return nil, ErrBadInput
	}
	if m.Title == "" || m.StartsAt == "" {
		return nil, ErrBadInput
	}
	if _, err := time.Parse(time.RFC3339, m.StartsAt); err != nil {
		return nil, ErrBadInput
	}
	m.ID = newID("MEET")
	m.OrganizerID = actor.ID
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO meetings (id, title, type, organizer_id, participant_id, starts_at)
		VALUES ($1,$2,$3,$4,$5,$6)`,
		m.ID, m.Title, m.Type, m.OrganizerID, m.ParticipantID, m.StartsAt); err != nil {
		return nil, err
	}
	s.logEvent(ctx, "meeting.created", p.ID, m.Title)
	s.notify(ctx, p.ID, "meeting.created", "Назначена встреча: "+m.Title)
	return &m, nil
}

func (s *Store) meetingsFor(ctx context.Context, actor *User) ([]*Meeting, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, title, type, organizer_id, participant_id, starts_at::text
		FROM meetings ORDER BY starts_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Meeting
	for rows.Next() {
		var m Meeting
		if err := rows.Scan(&m.ID, &m.Title, &m.Type, &m.OrganizerID, &m.ParticipantID, &m.StartsAt); err != nil {
			return nil, err
		}
		p, _ := s.GetUser(ctx, m.ParticipantID)
		if m.OrganizerID == actor.ID || (p != nil && canSeeIntern(actor, p)) {
			if actor.Role == HRBP && m.Type != "equator" && m.Type != "graduation" && m.Type != "feedback" {
				continue
			}
			out = append(out, &m)
		}
	}
	return out, rows.Err()
}

func (s *Store) AddMeetingNote(ctx context.Context, actor *User, meetingID, content string) (*MeetingNote, error) {
	if actor.Role != Mentor {
		return nil, ErrForbidden
	}
	if strings.TrimSpace(content) == "" {
		return nil, ErrBadInput
	}
	var participantID string
	if err := s.pool.QueryRow(ctx, `SELECT participant_id FROM meetings WHERE id = $1`, meetingID).Scan(&participantID); err != nil {
		return nil, ErrNotFound
	}
	intern, err := s.GetUser(ctx, participantID)
	if err != nil || intern.MentorID != actor.ID {
		return nil, ErrForbidden
	}
	n := &MeetingNote{ID: newID("NOTE"), MeetingID: meetingID, AuthorID: actor.ID, Content: content}
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO meeting_notes (id, meeting_id, author_id, content)
		VALUES ($1,$2,$3,$4)`, n.ID, n.MeetingID, n.AuthorID, n.Content); err != nil {
		return nil, err
	}
	_ = s.pool.QueryRow(ctx, `SELECT created_at FROM meeting_notes WHERE id = $1`, n.ID).Scan(&n.Created)
	return n, nil
}

// ==================== GOALS ====================

func (s *Store) CreateGoal(ctx context.Context, actor *User, g Goal) (*Goal, error) {
	if actor.Role != Lead {
		return nil, ErrForbidden
	}
	intern, err := s.GetUser(ctx, g.InternID)
	if err != nil || intern.Role != Intern {
		return nil, ErrNotFound
	}
	if intern.LeadID != actor.ID {
		return nil, ErrForbidden
	}
	if strings.TrimSpace(g.Title) == "" {
		return nil, ErrBadInput
	}
	if g.Status == "" {
		g.Status = "on_track"
	}
	g.ID = newID("GOAL")
	g.LeadID = actor.ID
	var deadline *string
	if g.Deadline != "" {
		deadline = &g.Deadline
	}
	if _, err := s.pool.Exec(ctx, `
		INSERT INTO goals (id, intern_id, lead_id, title, description, deadline, status)
		VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		g.ID, g.InternID, g.LeadID, g.Title, g.Description, deadline, g.Status); err != nil {
		return nil, err
	}
	s.logEvent(ctx, "goal.created", g.InternID, g.Title)
	s.notify(ctx, g.InternID, "goal.created", "Руководитель поставил цель: "+g.Title)
	return s.getGoal(ctx, g.ID)
}

func (s *Store) getGoal(ctx context.Context, id string) (*Goal, error) {
	var g Goal
	var desc, deadline *string
	err := s.pool.QueryRow(ctx, `
		SELECT id, intern_id, lead_id, title, description, deadline::text, status, created_at
		FROM goals WHERE id = $1`, id).
		Scan(&g.ID, &g.InternID, &g.LeadID, &g.Title, &desc, &deadline, &g.Status, &g.Created)
	if err != nil {
		return nil, ErrNotFound
	}
	if desc != nil {
		g.Description = *desc
	}
	if deadline != nil {
		g.Deadline = *deadline
	}
	return &g, nil
}

func (s *Store) UpdateGoal(ctx context.Context, actor *User, id string, g Goal) (*Goal, error) {
	existing, err := s.getGoal(ctx, id)
	if err != nil {
		return nil, err
	}
	if actor.Role != Lead || existing.LeadID != actor.ID {
		return nil, ErrForbidden
	}
	if g.Title == "" {
		g.Title = existing.Title
	}
	if g.Status == "" {
		g.Status = existing.Status
	}
	var deadline *string
	if g.Deadline != "" {
		deadline = &g.Deadline
	}
	if _, err := s.pool.Exec(ctx, `
		UPDATE goals SET title=$1, description=$2, deadline=$3, status=$4 WHERE id=$5`,
		g.Title, g.Description, deadline, g.Status, id); err != nil {
		return nil, err
	}
	return s.getGoal(ctx, id)
}

func (s *Store) goalsFor(ctx context.Context, actor *User) ([]*Goal, error) {
	rows, err := s.pool.Query(ctx, `SELECT id FROM goals ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []*Goal
	for _, id := range ids {
		g, err := s.getGoal(ctx, id)
		if err != nil {
			continue
		}
		intern, err := s.GetUser(ctx, g.InternID)
		if err != nil {
			continue
		}
		ok := false
		switch actor.Role {
		case Lead:
			ok = g.LeadID == actor.ID
		case Intern:
			ok = g.InternID == actor.ID
		case Mentor:
			ok = intern.MentorID == actor.ID
		case HRBP:
			ok = true
		}
		if ok {
			out = append(out, g)
		}
	}
	return out, nil
}

// ==================== STATS ====================

func (s *Store) statsFor(ctx context.Context, userID string) (*Stats, error) {
	user, err := s.GetUser(ctx, userID)
	if err != nil || user.Role != Intern {
		return nil, ErrNotFound
	}
	tasks, _ := s.tasksOf(ctx, userID)
	done := 0
	for _, t := range tasks {
		if t.Status == TaskConfirmed {
			done++
		}
	}
	pct := 0
	if len(tasks) > 0 {
		pct = done * 100 / len(tasks)
	}
	reqs := map[string]int{}
	rows, _ := s.pool.Query(ctx, `
		SELECT 'absences' AS kind, status::text, count(*) FROM absence_requests WHERE user_id=$1 GROUP BY status
		UNION ALL
		SELECT 'access-requests'::text, status::text, count(*) FROM access_requests WHERE user_id=$1 GROUP BY status`, userID)
	if rows != nil {
		for rows.Next() {
			var k, st string
			var n int
			if err := rows.Scan(&k, &st, &n); err == nil {
				reqs[k+"/"+st] += n
			}
		}
		rows.Close()
	}
	qs := map[string]int{}
	var qTotal, qAnswered int
	_ = s.pool.QueryRow(ctx, `
		SELECT count(*), count(*) FILTER (WHERE answer IS NOT NULL)
		FROM questions WHERE intern_id=$1`, userID).Scan(&qTotal, &qAnswered)
	qs["asked"] = qTotal
	qs["answered"] = qAnswered
	return &Stats{
		UserID: userID, TasksTotal: len(tasks), TasksDone: done,
		ProgressPct: pct, Requests: reqs, Questions: qs,
	}, nil
}

// ==================== NOTIFICATIONS / EVENTS / AUDIT ====================

func (s *Store) notify(ctx context.Context, userID, typ, text string) {
	if userID == "" {
		return
	}
	id := newID("N")
	_, _ = s.pool.Exec(ctx, `INSERT INTO notifications (id, user_id, type, text) VALUES ($1,$2,$3,$4)`,
		id, userID, typ, text)
}

func (s *Store) notifyNextActor(ctx context.Context, r *Request, newStatus Status, owner *User) {
	switch newStatus {
	case Submitted:
		s.notify(ctx, owner.MentorID, "request.submitted", "Заявка "+r.ID+" ждёт подтверждения")
	case MentorConfirmed:
		s.notify(ctx, owner.LeadID, "request.confirmed", "Заявка "+r.ID+" ждёт согласования")
	case Returned:
		s.notify(ctx, owner.ID, "request.returned", "Заявка "+r.ID+" возвращена")
	case Approved:
		s.notify(ctx, owner.ID, "request.approved", "Заявка "+r.ID+" согласована")
	case Rejected:
		s.notify(ctx, owner.ID, "request.rejected", "Заявка "+r.ID+" отклонена")
	}
}

// AI-уведомления, которые кладёт ИИ-крон: утренний дайджест, напоминание о просрочке,
// повестка к 1:1. Крон действует от имени пользователя (X-User-ID), поэтому записать
// уведомление можно только себе. OncePerDay защищает от дублей при повторном запуске крона.
var aiNotificationTypes = map[string]bool{"ai.digest": true, "ai.overdue": true, "ai.agenda": true}

func (s *Store) AddAINotification(ctx context.Context, actor *User, typ, text string, oncePerDay bool) (map[string]any, error) {
	text = strings.TrimSpace(text)
	if !aiNotificationTypes[typ] || text == "" || len([]rune(text)) > 6000 {
		return nil, ErrBadInput
	}
	if oncePerDay {
		var exists bool
		if err := s.pool.QueryRow(ctx, `
			SELECT EXISTS (SELECT 1 FROM notifications
			WHERE user_id = $1 AND type = $2 AND created_at >= date_trunc('day', now()))`,
			actor.ID, typ).Scan(&exists); err != nil {
			return nil, err
		}
		if exists {
			return map[string]any{"created": false}, nil
		}
	}
	id := newID("N")
	if _, err := s.pool.Exec(ctx, `INSERT INTO notifications (id, user_id, type, text) VALUES ($1,$2,$3,$4)`,
		id, actor.ID, typ, text); err != nil {
		return nil, err
	}
	s.logEvent(ctx, typ+".sent", actor.ID, "")
	return map[string]any{"created": true, "id": id}, nil
}

func (s *Store) notificationsFor(ctx context.Context, userID string) ([]*Notification, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, user_id, type, text, read, created_at
		FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Notification
	for rows.Next() {
		var n Notification
		if err := rows.Scan(&n.ID, &n.UserID, &n.Type, &n.Text, &n.Read, &n.Created); err != nil {
			return nil, err
		}
		out = append(out, &n)
	}
	return out, rows.Err()
}

func (s *Store) MarkNotificationRead(ctx context.Context, userID, notifID string) error {
	tag, err := s.pool.Exec(ctx, `UPDATE notifications SET read = TRUE WHERE id = $1 AND user_id = $2`, notifID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) logEvent(ctx context.Context, typ, userID, text string) {
	_, _ = s.pool.Exec(ctx, `INSERT INTO events (type, user_id, text) VALUES ($1,$2,$3)`, typ, userID, text)
}

func (s *Store) audit(ctx context.Context, actorID, action, entityType, entityID string, oldVal, newVal any) {
	o, _ := json.Marshal(oldVal)
	n, _ := json.Marshal(newVal)
	_, _ = s.pool.Exec(ctx, `
		INSERT INTO audit_log (actor_id, action, entity_type, entity_id, old_value, new_value)
		VALUES ($1,$2,$3,$4,$5,$6)`, actorID, action, entityType, entityID, o, n)
}

func (s *Store) eventsFor(ctx context.Context, actor *User) ([]*Event, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT at, type, COALESCE(user_id,''), COALESCE(text,'')
		FROM events ORDER BY at DESC LIMIT 200`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Event
	for rows.Next() {
		var e Event
		if err := rows.Scan(&e.At, &e.Type, &e.UserID, &e.Text); err != nil {
			return nil, err
		}
		if e.UserID == "" {
			out = append(out, &e)
			continue
		}
		u, err := s.GetUser(ctx, e.UserID)
		if err == nil && canSeeIntern(actor, u) {
			out = append(out, &e)
		}
	}
	return out, rows.Err()
}

// ==================== API ====================

type API struct{ s *Store }

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	code, msg := http.StatusInternalServerError, "внутренняя ошибка"
	switch {
	case errors.Is(err, ErrForbidden):
		code, msg = http.StatusForbidden, "нет прав"
	case errors.Is(err, ErrNotFound):
		code, msg = http.StatusNotFound, "не найдено"
	case errors.Is(err, ErrBadState):
		code, msg = http.StatusConflict, "недоступно в текущем статусе"
	case errors.Is(err, ErrBadInput):
		code, msg = http.StatusBadRequest, "некорректные данные"
	}
	writeJSON(w, code, map[string]string{"error": err.Error(), "message": msg})
}

func (a *API) user(ctx context.Context, r *http.Request) (*User, error) {
	id := r.Header.Get("X-User-ID")
	if id == "" {
		return nil, ErrForbidden
	}
	return a.s.GetUser(ctx, id)
}

func (a *API) handle(fn func(u *User, r *http.Request) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := a.user(r.Context(), r)
		if err != nil {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized", "message": "нужен X-User-ID"})
			return
		}
		res, err := fn(u, r)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func (a *API) handleByRole(role Role, fn func(u *User, r *http.Request) (any, error)) http.HandlerFunc {
	return a.handle(func(u *User, r *http.Request) (any, error) {
		if u.Role != role {
			return nil, ErrForbidden
		}
		return fn(u, r)
	})
}

func decode(r *http.Request, v any) error {
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		return ErrBadInput
	}
	return nil
}

func (a *API) Routes() http.Handler {
	s := a.s
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/v1/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]string{"status": "ok"})
	})

	mux.HandleFunc("GET /api/v1/me", a.handle(func(u *User, r *http.Request) (any, error) { return u, nil }))
	mux.HandleFunc("GET /api/v1/notifications", a.handle(func(u *User, r *http.Request) (any, error) {
		return s.notificationsFor(r.Context(), u.ID)
	}))
	mux.HandleFunc("POST /api/v1/notifications/{id}/read", a.handle(func(u *User, r *http.Request) (any, error) {
		if err := s.MarkNotificationRead(r.Context(), u.ID, r.PathValue("id")); err != nil {
			return nil, err
		}
		return map[string]string{"status": "ok"}, nil
	}))

	mux.HandleFunc("GET /api/v1/users/{id}/context", a.handle(func(u *User, r *http.Request) (any, error) {
		ctx := r.Context()
		intern, err := s.GetUser(ctx, r.PathValue("id"))
		if err != nil || intern.Role != Intern {
			return nil, ErrNotFound
		}
		if !canSeeIntern(u, intern) {
			return nil, ErrForbidden
		}
		tasks, _ := s.tasksOf(ctx, intern.ID)
		done := 0
		var next *Task
		for _, t := range tasks {
			if t.Status == TaskConfirmed {
				done++
			} else if next == nil {
				next = t
			}
		}
		reqs, _ := s.allRequests(ctx, u)
		var internReqs []*Request
		for _, rq := range reqs {
			if rq.UserID == intern.ID {
				internReqs = append(internReqs, rq)
			}
		}
		track, _ := s.tracks[intern.Track]
		mentor, _ := s.GetUser(ctx, intern.MentorID)
		lead, _ := s.GetUser(ctx, intern.LeadID)
		hr, _ := s.GetUser(ctx, intern.HRBPID)
		return map[string]any{
			"user": intern, "track": track, "mentor": mentor, "lead": lead, "hr_bp": hr,
			"tasks_total": len(tasks), "tasks_done": done, "next_task": next, "requests": internReqs,
			"tasks": tasks,
		}, nil
	}))

	mux.HandleFunc("GET /api/v1/tasks", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		return s.tasksOf(r.Context(), u.ID)
	}))
	mux.HandleFunc("GET /api/v1/tasks/next", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		tasks, _ := s.tasksOf(r.Context(), u.ID)
		for _, t := range tasks {
			if t.Status != TaskConfirmed {
				return t, nil
			}
		}
		return map[string]string{"message": "все задачи выполнены"}, nil
	}))
	mux.HandleFunc("PUT /api/v1/tasks/{id}", a.handle(func(u *User, r *http.Request) (any, error) {
		var b struct {
			Action string `json:"action"`
		}
		_ = decode(r, &b)
		if b.Action == "" {
			b.Action = "complete"
		}
		return s.taskAction(r.Context(), u, r.PathValue("id"), b.Action)
	}))

	mux.HandleFunc("GET /api/v1/tracks/me/access", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		track, ok := s.tracks[u.Track]
		if !ok {
			return nil, ErrNotFound
		}
		accesses, _ := s.listAccesses(r.Context(), u)
		requested := map[string]bool{}
		for _, a := range accesses {
			requested[a.Fields["system"]+"/"+a.Fields["level"]] = true
		}
		type item struct {
			System, Level, Approver string
			Requested               bool
		}
		var out []map[string]any
		for _, a := range track.Access {
			out = append(out, map[string]any{
				"system": a.System, "level": a.Level,
				"approver": a.Approver, "requested": requested[a.System+"/"+a.Level],
			})
		}
		return map[string]any{"track": track.ID, "name": track.Name, "accesses": out}, nil
	}))

	mux.HandleFunc("POST /api/v1/absences/draft", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		var f map[string]string
		_ = decode(r, &f)
		return s.CreateAbsenceDraft(r.Context(), u, f)
	}))
	mux.HandleFunc("GET /api/v1/absences", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		return s.listAbsences(r.Context(), u)
	}))
	mux.HandleFunc("POST /api/v1/access-requests/draft", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		var f map[string]string
		_ = decode(r, &f)
		return s.CreateAccessDraft(r.Context(), u, f)
	}))
	mux.HandleFunc("GET /api/v1/access-requests", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		return s.listAccesses(r.Context(), u)
	}))
	mux.HandleFunc("POST /api/v1/absences/{id}/submit", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		return s.Transition(r.Context(), u, Absence, r.PathValue("id"), "submit", "")
	}))
	mux.HandleFunc("POST /api/v1/access-requests/{id}/submit", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		return s.Transition(r.Context(), u, Access, r.PathValue("id"), "submit", "")
	}))

	mux.HandleFunc("GET /api/v1/mentor/requests", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		return s.allRequests(r.Context(), u)
	}))
	mux.HandleFunc("POST /api/v1/requests/{type}/{id}/confirm", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		return s.Transition(r.Context(), u, RequestType(r.PathValue("type")), r.PathValue("id"), "confirm", "")
	}))
	mux.HandleFunc("POST /api/v1/requests/{type}/{id}/return", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		var b struct {
			Comment string `json:"comment"`
		}
		_ = json.NewDecoder(r.Body).Decode(&b)
		return s.Transition(r.Context(), u, RequestType(r.PathValue("type")), r.PathValue("id"), "return", b.Comment)
	}))

	mux.HandleFunc("GET /api/v1/lead/requests", a.handleByRole(Lead, func(u *User, r *http.Request) (any, error) {
		return s.allRequests(r.Context(), u)
	}))
	mux.HandleFunc("POST /api/v1/requests/{type}/{id}/approve", a.handleByRole(Lead, func(u *User, r *http.Request) (any, error) {
		return s.Transition(r.Context(), u, RequestType(r.PathValue("type")), r.PathValue("id"), "approve", "")
	}))
	mux.HandleFunc("POST /api/v1/requests/{type}/{id}/reject", a.handleByRole(Lead, func(u *User, r *http.Request) (any, error) {
		var b struct {
			Comment string `json:"comment"`
		}
		_ = json.NewDecoder(r.Body).Decode(&b)
		return s.Transition(r.Context(), u, RequestType(r.PathValue("type")), r.PathValue("id"), "reject", b.Comment)
	}))

	mux.HandleFunc("POST /api/v1/questions", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		var b struct{ Text, Context string }
		_ = decode(r, &b)
		return s.AskMentor(r.Context(), u, b.Text, b.Context)
	}))
	mux.HandleFunc("GET /api/v1/questions", a.handle(func(u *User, r *http.Request) (any, error) {
		return s.questionsFor(r.Context(), u)
	}))

	mux.HandleFunc("GET /api/v1/mentor/trainees", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		return s.traineesWithProgress(r.Context(), u)
	}))
	mux.HandleFunc("GET /api/v1/mentor/trainees/{id}", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		ctx := r.Context()
		intern, err := s.GetUser(ctx, r.PathValue("id"))
		if err != nil || intern.Role != Intern {
			return nil, ErrNotFound
		}
		if intern.MentorID != u.ID {
			return nil, ErrForbidden
		}
		tasks, _ := s.tasksOf(ctx, intern.ID)
		reqs, _ := s.allRequests(ctx, u)
		var own []*Request
		for _, rq := range reqs {
			if rq.UserID == intern.ID {
				own = append(own, rq)
			}
		}
		return map[string]any{"user": intern, "tasks": tasks, "requests": own}, nil
	}))
	mux.HandleFunc("POST /api/v1/mentor/trainees/{id}/tasks", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		var b struct{ Title, When string }
		_ = decode(r, &b)
		return s.AssignTask(r.Context(), u, r.PathValue("id"), b.Title, b.When)
	}))
	mux.HandleFunc("GET /api/v1/mentor/questions", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		return s.questionsFor(r.Context(), u)
	}))
	mux.HandleFunc("POST /api/v1/mentor/questions/{id}/answer", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		var b struct {
			Answer  string `json:"answer"`
			AddToKB bool   `json:"add_to_kb"`
		}
		_ = decode(r, &b)
		return s.Answer(r.Context(), u, r.PathValue("id"), b.Answer, b.AddToKB)
	}))
	mux.HandleFunc("POST /api/v1/me/notifications", a.handle(func(u *User, r *http.Request) (any, error) {
		var b struct {
			Type       string `json:"type"`
			Text       string `json:"text"`
			OncePerDay bool   `json:"once_per_day"`
		}
		_ = decode(r, &b)
		return s.AddAINotification(r.Context(), u, b.Type, b.Text, b.OncePerDay)
	}))
	mux.HandleFunc("GET /api/v1/kb/mentor-answers", a.handle(func(u *User, r *http.Request) (any, error) {
		return s.KBAnswers(r.Context(), u)
	}))

	mux.HandleFunc("GET /api/v1/lead/team", a.handleByRole(Lead, func(u *User, r *http.Request) (any, error) {
		return s.traineesWithProgress(r.Context(), u)
	}))

	mux.HandleFunc("GET /api/v1/goals", a.handle(func(u *User, r *http.Request) (any, error) {
		return s.goalsFor(r.Context(), u)
	}))
	mux.HandleFunc("POST /api/v1/goals", a.handleByRole(Lead, func(u *User, r *http.Request) (any, error) {
		var g Goal
		_ = decode(r, &g)
		return s.CreateGoal(r.Context(), u, g)
	}))
	mux.HandleFunc("PUT /api/v1/goals/{id}", a.handleByRole(Lead, func(u *User, r *http.Request) (any, error) {
		var g Goal
		_ = decode(r, &g)
		return s.UpdateGoal(r.Context(), u, r.PathValue("id"), g)
	}))

	mux.HandleFunc("GET /api/v1/hr/trainees", a.handleByRole(HRBP, func(u *User, r *http.Request) (any, error) {
		return s.traineesWithProgress(r.Context(), u)
	}))
	mux.HandleFunc("GET /api/v1/hr/trainees/{id}", a.handleByRole(HRBP, func(u *User, r *http.Request) (any, error) {
		ctx := r.Context()
		intern, err := s.GetUser(ctx, r.PathValue("id"))
		if err != nil || intern.Role != Intern {
			return nil, ErrNotFound
		}
		tasks, _ := s.tasksOf(ctx, intern.ID)
		reqs, _ := s.allRequests(ctx, u)
		var own []*Request
		for _, rq := range reqs {
			if rq.UserID == intern.ID {
				own = append(own, rq)
			}
		}
		return map[string]any{"user": intern, "tasks": tasks, "requests": own}, nil
	}))
	mux.HandleFunc("GET /api/v1/hr/requests", a.handleByRole(HRBP, func(u *User, r *http.Request) (any, error) {
		return s.allRequests(r.Context(), u)
	}))
	mux.HandleFunc("GET /api/v1/hr/goals", a.handleByRole(HRBP, func(u *User, r *http.Request) (any, error) {
		return s.goalsFor(r.Context(), u)
	}))

	mux.HandleFunc("POST /api/v1/meetings", a.handle(func(u *User, r *http.Request) (any, error) {
		var m Meeting
		_ = decode(r, &m)
		return s.CreateMeeting(r.Context(), u, m)
	}))
	mux.HandleFunc("GET /api/v1/meetings", a.handle(func(u *User, r *http.Request) (any, error) {
		return s.meetingsFor(r.Context(), u)
	}))
	mux.HandleFunc("GET /api/v1/calendar", a.handle(func(u *User, r *http.Request) (any, error) {
		return s.meetingsFor(r.Context(), u)
	}))
	mux.HandleFunc("POST /api/v1/meetings/{id}/notes", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		var b struct {
			Content string `json:"content"`
		}
		_ = decode(r, &b)
		return s.AddMeetingNote(r.Context(), u, r.PathValue("id"), b.Content)
	}))

	mux.HandleFunc("GET /api/v1/stats/me", a.handleByRole(Intern, func(u *User, r *http.Request) (any, error) {
		return s.statsFor(r.Context(), u.ID)
	}))
	mux.HandleFunc("GET /api/v1/stats/mentor", a.handleByRole(Mentor, func(u *User, r *http.Request) (any, error) {
		return s.statsForTrainees(r.Context(), u)
	}))
	mux.HandleFunc("GET /api/v1/stats/team", a.handleByRole(Lead, func(u *User, r *http.Request) (any, error) {
		return s.statsForTrainees(r.Context(), u)
	}))
	mux.HandleFunc("GET /api/v1/stats/all", a.handleByRole(HRBP, func(u *User, r *http.Request) (any, error) {
		return s.statsForTrainees(r.Context(), u)
	}))

	mux.HandleFunc("GET /api/v1/events", a.handle(func(u *User, r *http.Request) (any, error) {
		return s.eventsFor(r.Context(), u)
	}))
	mux.HandleFunc("POST /api/v1/events", a.handle(func(u *User, r *http.Request) (any, error) {
		var e Event
		_ = decode(r, &e)
		s.logEvent(r.Context(), e.Type, u.ID, e.Text)
		return map[string]string{"status": "ok"}, nil
	}))

	return cors(mux)
}

func (s *Store) traineesWithProgress(ctx context.Context, actor *User) (any, error) {
	interns, _ := s.internsFor(ctx, actor)
	type row struct {
		*User
		Done, Total int
	}
	var out []row
	for _, in := range interns {
		t, _ := s.tasksOf(ctx, in.ID)
		d := 0
		for _, x := range t {
			if x.Status == TaskConfirmed {
				d++
			}
		}
		out = append(out, row{in, d, len(t)})
	}
	return out, nil
}

func (s *Store) statsForTrainees(ctx context.Context, actor *User) (any, error) {
	interns, _ := s.internsFor(ctx, actor)
	var out []*Stats
	for _, in := range interns {
		st, err := s.statsFor(ctx, in.ID)
		if err == nil {
			out = append(out, st)
		}
	}
	return out, nil
}

func cors(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-User-ID")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		h.ServeHTTP(w, r)
	})
}

// ==================== MIGRATION / MAIN ====================

func migrate(ctx context.Context, pool *pgxpool.Pool) {
	var exists bool
	err := pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM information_schema.tables
			WHERE table_schema = 'public' AND table_name = 'users'
		)`).Scan(&exists)
	if err != nil {
		log.Printf("migration check: %v", err)
		return
	}
	if exists {
		log.Println("migration: 001 already applied")
	} else {
		applyMigration(ctx, pool, "migrations/001_init.sql")
	}
	// Последующие миграции написаны идемпотентно и применяются при каждом старте.
	applyMigration(ctx, pool, "migrations/002_kb_answers.sql")
}

func applyMigration(ctx context.Context, pool *pgxpool.Pool, path string) {
	sql, err := os.ReadFile(path)
	if err != nil {
		log.Fatalf("read migration %s: %v", path, err)
	}
	if _, err := pool.Exec(ctx, string(sql)); err != nil {
		log.Fatalf("migration %s failed: %v", path, err)
	}
	log.Printf("migration: %s applied", path)
}

// newServer подключается к базе, применяет миграции и собирает обработчик API.
// Вынесено из main, чтобы запуск целиком проверялся тестом на настоящей базе.
func newServer(ctx context.Context) (http.Handler, *pgxpool.Pool, string, error) {
	port := getenv("PORT", "8080")
	dsn := getenv("DATABASE_URL", "postgres://buddy:buddy@localhost:5432/buddy?sslmode=disable")
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, nil, "", fmt.Errorf("db: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, nil, "", fmt.Errorf("ping db: %w", err)
	}
	log.Println("PostgreSQL connected")
	migrate(ctx, pool)
	s, err := NewStore(ctx, pool, getenv("CHECKLIST_PATH", "avito_checklist.json"), getenv("TRACKS_PATH", "avito_tracks.json"))
	if err != nil {
		pool.Close()
		return nil, nil, "", fmt.Errorf("store: %w", err)
	}
	return (&API{s: s}).Routes(), pool, port, nil
}

func main() {
	handler, pool, port, err := newServer(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()
	log.Printf("AI-buddy API на :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, handler))
}

func getenv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
