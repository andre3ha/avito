# AI-buddy — backend (Go)

Backend для AI-buddy: пользователи, права, задачи, заявки, вопросы, встречи,
цели, статистика, уведомления, ответы наставников для базы знаний. Агент (Python) ходит сюда с `X-User-ID`.

Схема БД — `migrations/001_init.sql` (применяется к пустой базе) и `migrations/002_kb_answers.sql` (идемпотентна, применяется при каждом старте, в том числе к уже созданной базе).

## Стек

- Go 1.22, стандартная библиотека
- PostgreSQL 16
- Docker + docker-compose

## Запуск

```bash
cp ai/.env.example ai/.env   # вписать LLM_API_KEY
docker compose up --build -d
curl http://localhost:8080/api/v1/health
# {"status":"ok"}
```

Или локально:

```bash
go mod tidy
go run .
```

## Тестовые пользователи (X-User-ID)

| ID | Роль | Имя | Трек | Наставник | Руководитель | HR BP |
|---|---|---|---|---|---|---|
| `intern-1` | intern | Александр Смирнов | backend-go | mentor-1 | lead-1 | hr-1 |
| `intern-2` | intern | Дарья Романова | frontend | mentor-1 | lead-1 | hr-1 |
| `intern-3` | intern | Илья Беляев | qa | mentor-1 | lead-1 | hr-1 |
| `mentor-1` | mentor | Мария Кузнецова | all | — | lead-1 | — |
| `lead-1` | lead | Елена Волкова | all | — | — | — |
| `hr-1` | hr_bp | Ольга Миронова | all | — | — | — |

---

## API

**Базовый URL:** `http://localhost:8080/api/v1`
**Аутентификация:** заголовок `X-User-ID: <id>` (в продакшене — JWT от Авито).
**Без заголовка** → `401 Unauthorized`.
**Нет прав** → `403 Forbidden`.
**Ошибки:** `{"error": "<code>", "message": "<текст>"}`.

### Обозначения

- **intern** — стажёр
- **mentor** — наставник
- **lead** — руководитель
- **hr_bp** — HR BP
- **all** — все роли

---

## Служебные

### `GET /health`
Health check. Без авторизации.

```bash
curl http://localhost:8080/api/v1/health
# {"status":"ok"}
```

---

## Все роли

### `GET /me`
Профиль текущего пользователя.

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/me
```

**Ответ:**
```json
{
  "id": "intern-1",
  "name": "Александр Смирнов",
  "role": "intern",
  "team": "Payments",
  "track": "backend-go",
  "mentor_id": "mentor-1",
  "lead_id": "lead-1",
  "hr_bp_id": "hr-1",
  "start_date": "2026-11-04"
}
```

### `GET /users/{id}/context`
Контекст стажёра для агента: профиль, трек, наставник, руководитель, HR, задачи, прогресс, следующий шаг, заявки.

**Кто:** стажёр (себя), наставник (своих), руководитель (команду), HR (всех).

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/users/intern-1/context
```

**Ответ:**
```json
{
  "user": {...},
  "track": {"id": "backend-go", "name": "Backend (Go)", "access": [...], ...},
  "mentor": {...},
  "lead": {...},
  "hr_bp": {...},
  "tasks_total": 16,
  "tasks_done": 2,
  "next_task": {...},
  "requests": [...]
}
```

### `GET /calendar`
Календарь по роли. HR видит только `equator`/`graduation`/`feedback`.

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/calendar
```

**Ответ:**
```json
[
  {
    "id": "MEET-xxx",
    "title": "Экватор",
    "type": "equator",
    "organizer_id": "mentor-1",
    "participant_id": "intern-1",
    "starts_at": "2027-02-10T12:00:00Z"
  }
]
```

### `GET /notifications`
Уведомления текущего пользователя (последние 100).

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/notifications
```

**Ответ:**
```json
[
  {
    "id": "N-xxx",
    "user_id": "intern-1",
    "type": "request.approved",
    "text": "Заявка ABS-xxx согласована",
    "read": false,
    "created_at": "2026-11-12T17:19:41Z"
  }
]
```

### `POST /notifications/{id}/read`
Отметить уведомление прочитанным.

```bash
curl -X POST -H "X-User-ID: intern-1" http://localhost:8080/api/v1/notifications/N-xxx/read
# {"status":"ok"}
```

### `GET /events`
Лента событий (последние 200, с фильтром по правам).

```bash
curl -H "X-User-ID: lead-1" http://localhost:8080/api/v1/events
```

### `GET /kb/mentor-answers`
Ответы наставников, отмеченные «добавить в базу знаний», в пределах команды пользователя (HR BP — все команды). Агент вызывает его перед поиском от имени стажёра и индексирует ответы в RAG. Контекст вопроса не отдаётся: в нём могут быть личные подробности стажёра.

```bash
curl -H "X-User-ID: intern-2" http://localhost:8080/api/v1/kb/mentor-answers
```

**Ответ:**
```json
[
  {
    "id": "Q-2e82a2da",
    "question": "Как поднять сервис catalog-api локально с моками платёжного шлюза?",
    "answer": "Склонируй catalog-api, скопируй .env.example в .env и запусти make up-mocks…",
    "team": "Payments",
    "track": "backend-go",
    "mentor_id": "mentor-1",
    "mentor_name": "Мария Кузнецова",
    "answered_at": "2026-11-14T08:09:41Z"
  }
]
```

### `POST /me/notifications`
AI-уведомление самому себе. Так ИИ-крон (сервис `ai`) кладёт пользователю утренний дайджест, напоминание о просрочке или повестку к 1:1: он действует от имени пользователя, поэтому записать можно только себе.

**Body:** `{"type": "ai.digest" | "ai.overdue" | "ai.agenda", "text": "Markdown до 6000 символов", "once_per_day": true}`. С `once_per_day` второе уведомление того же типа за день не создаётся — повторный запуск крона ничего не дублирует. Пишется событие `<type>.sent`.

```bash
curl -X POST -H "X-User-ID: intern-1" -H "Content-Type: application/json" \
  -d '{"type":"ai.digest","text":"**Сегодня в фокусе:** шаг 3","once_per_day":true}' \
  http://localhost:8080/api/v1/me/notifications
# {"created":true,"id":"N-xxx"}   повтор за день: {"created":false}
```

Другой тип или пустой текст → `400`.

### `POST /events`
Записать событие. Агент (Python) пишет `chat.question`, `chat.answered_without_mentor`, `kb.mentor_answer_found` (ответ нашёлся среди ответов наставника).

```bash
curl -X POST -H "X-User-ID: intern-1" -H "Content-Type: application/json" \
  -d '{"type":"chat.question","text":"Как оформить отгул?"}' \
  http://localhost:8080/api/v1/events
# {"status":"ok"}
```

---

## Стажёр (intern)

### `GET /tasks`
Все задачи стажёра (чек-лист + трек).

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/tasks
```

**Ответ:** массив задач. Поля: `id`, `title`, `subtasks`, `when`, `order`, `status`, `category`, `assigned_by`, `confirmed_by`.

### `GET /tasks/next`
Следующая задача (первая со статусом ≠ `confirmed`).

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/tasks/next
```

**Ответ:** объект задачи или `{"message": "все задачи выполнены"}`.

### `PUT /tasks/{id}`
Действие с задачей.

**Body:** `{"action": "complete" | "confirm" | "return"}`.

**Правила:**
- `learning`, `organization`, `team` (и не назначенные наставником) — стажёр сам `complete → confirmed`.
- Остальные (`equator`, `mentor`, `access`, `goals`, `graduation`, назначенные наставником) — стажёр `complete → done_by_intern`, наставник `confirm → confirmed` или `return → returned`.

```bash
# Стажёр отмечает выполненной
curl -X PUT -H "X-User-ID: intern-1" -H "Content-Type: application/json" \
  -d '{"action":"complete"}' \
  http://localhost:8080/api/v1/tasks/task-xxx

# Наставник подтверждает
curl -X PUT -H "X-User-ID: mentor-1" -H "Content-Type: application/json" \
  -d '{"action":"confirm"}' \
  http://localhost:8080/api/v1/tasks/task-xxx
```

### `GET /tracks/me/access`
Нужные доступы по треку стажёра (из `avito_tracks.json`), с отметкой, какие уже запрошены.

**Нужно агенту.**

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/tracks/me/access
```

**Ответ:**
```json
{
  "track": "backend-go",
  "name": "Backend (Go)",
  "accesses": [
    {"system": "jira", "level": "read", "approver": "lead", "requested": true},
    {"system": "gitlab", "level": "edit", "approver": "lead", "requested": false},
    {"system": "grafana", "level": "read", "approver": "devops", "requested": false}
  ]
}
```

### `POST /absences/draft`
Создать черновик отгула.

**Body:** `{"kind": "day_off" | "vacation" | "sick", "date_from": "YYYY-MM-DD", "date_to": "YYYY-MM-DD", "comment": "..."}`.

```bash
curl -X POST -H "X-User-ID: intern-1" -H "Content-Type: application/json" \
  -d '{"kind":"day_off","date_from":"2026-12-01","date_to":"2026-12-01"}' \
  http://localhost:8080/api/v1/absences/draft
```

**Ответ:** объект заявки с `status: "draft"`, `approver_role: "lead"`.

### `POST /absences/{id}/submit`
Стажёр отправляет отгул наставнику (`draft → submitted`).

```bash
curl -X POST -H "X-User-ID: intern-1" http://localhost:8080/api/v1/absences/ABS-xxx/submit
```

### `GET /absences`
Список отгулов стажёра.

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/absences
```

### `POST /access-requests/draft`
Создать черновик заявки на доступ.

**Body:** `{"system": "<из трека>", "level": "read" | "edit", "reason": "..."}`.

**Валидация:** `system+level` должны быть в `track.access`; `admin` — запрещён; `approver_role` берётся из трека.

```bash
curl -X POST -H "X-User-ID: intern-1" -H "Content-Type: application/json" \
  -d '{"system":"jira","level":"read","reason":"первая задача"}' \
  http://localhost:8080/api/v1/access-requests/draft
```

**Ответ:** объект заявки с `approver_role` из трека (например, `"lead"`, `"devops"`, `"project_owner"`).

### `POST /access-requests/{id}/submit`
Стажёр отправляет заявку на доступ (`draft → submitted`).

```bash
curl -X POST -H "X-User-ID: intern-1" http://localhost:8080/api/v1/access-requests/ACC-xxx/submit
```

### `GET /access-requests`
Список заявок на доступ стажёра.

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/access-requests
```

### `POST /questions`
Задать вопрос наставнику.

**Body:** `{"text": "...", "context": "..."}`.

**Нужно агенту.**

```bash
curl -X POST -H "X-User-ID: intern-1" -H "Content-Type: application/json" \
  -d '{"text":"Как меня будут оценивать?","context":"в базе знаний нет"}' \
  http://localhost:8080/api/v1/questions
```

**Ответ:** объект вопроса с `id`, `text`, `context`, `add_to_kb: false` (поля `answer` ещё нет).

### `GET /questions`
Свои вопросы (стажёр) или адресованные (наставник).

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/questions
```

### `GET /stats/me`
Статистика стажёра для личного кабинета.

```bash
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/stats/me
```

**Ответ:**
```json
{
  "user_id": "intern-1",
  "tasks_total": 16,
  "tasks_done": 2,
  "progress_pct": 12,
  "requests": {"absences/issued": 1, "access-requests/issued": 1},
  "questions": {"asked": 1, "answered": 1}
}
```

---

## Наставник (mentor)

### `GET /mentor/trainees`
Список своих стажёров с прогрессом.

```bash
curl -H "X-User-ID: mentor-1" http://localhost:8080/api/v1/mentor/trainees
```

**Ответ:** массив с `User`, `Done`, `Total`.

### `GET /mentor/trainees/{id}`
Прогресс стажёра: задачи и заявки.

```bash
curl -H "X-User-ID: mentor-1" http://localhost:8080/api/v1/mentor/trainees/intern-1
```

### `POST /mentor/trainees/{id}/tasks`
Назначить задачу стажёру.

**Body:** `{"title": "...", "when": "W1"}`.

```bash
curl -X POST -H "X-User-ID: mentor-1" -H "Content-Type: application/json" \
  -d '{"title":"Разобрать первую задачу","when":"W1"}' \
  http://localhost:8080/api/v1/mentor/trainees/intern-1/tasks
```

### `PUT /tasks/{id}`
Наставник подтверждает (`confirm`) или возвращает (`return`) задачу своего стажёра (для `done_by_intern`).

```bash
curl -X PUT -H "X-User-ID: mentor-1" -H "Content-Type: application/json" \
  -d '{"action":"confirm"}' \
  http://localhost:8080/api/v1/tasks/task-xxx
```

### `GET /mentor/requests`
Заявки (отгулы + доступы) своих стажёров.

```bash
curl -H "X-User-ID: mentor-1" http://localhost:8080/api/v1/mentor/requests
```

### `POST /requests/{type}/{id}/confirm`
Наставник подтверждает заявку (`submitted → mentor_confirmed`).

`{type}` = `absences` | `access-requests`.

```bash
curl -X POST -H "X-User-ID: mentor-1" http://localhost:8080/api/v1/requests/absences/ABS-xxx/confirm
```

### `POST /requests/{type}/{id}/return`
Наставник возвращает заявку стажёру (`submitted → returned`). **Комментарий обязателен.**

```bash
curl -X POST -H "X-User-ID: mentor-1" -H "Content-Type: application/json" \
  -d '{"comment":"Укажи причину"}' \
  http://localhost:8080/api/v1/requests/absences/ABS-xxx/return
```

**Без комментария** → `400`.

### `GET /mentor/questions`
Вопросы от своих стажёров.

```bash
curl -H "X-User-ID: mentor-1" http://localhost:8080/api/v1/mentor/questions
```

### `POST /mentor/questions/{id}/answer`
Ответить на вопрос.

**Body:** `{"answer": "...", "add_to_kb": true}`. `add_to_kb` — добавить ответ в базу знаний команды (по умолчанию `false`; в интерфейсе галочка включена). Ответ с `add_to_kb` отдаётся через `GET /kb/mentor-answers`, пишется событие `question.added_to_kb`.

```bash
curl -X POST -H "X-User-ID: mentor-1" -H "Content-Type: application/json" \
  -d '{"answer":"Склонируй catalog-api и запусти make up-mocks","add_to_kb":true}' \
  http://localhost:8080/api/v1/mentor/questions/Q-xxx/answer
```

**Ответ:** объект вопроса с `answer`, `add_to_kb`, `answered_at`.

### `POST /meetings`
Создать встречу (наставник → свой стажёр).

**Body:** `{"title": "...", "type": "one_on_one" | "team" | "equator" | "graduation" | "feedback", "participant_id": "intern-1", "starts_at": "RFC3339"}`.

```bash
curl -X POST -H "X-User-ID: mentor-1" -H "Content-Type: application/json" \
  -d '{"title":"1:1","type":"one_on_one","participant_id":"intern-1","starts_at":"2027-02-10T12:00:00Z"}' \
  http://localhost:8080/api/v1/meetings
```

### `GET /meetings`
Свои встречи (как организатор или участник).

```bash
curl -H "X-User-ID: mentor-1" http://localhost:8080/api/v1/meetings
```

### `POST /meetings/{id}/notes`
Заметка к встрече. Только наставник своего стажёра.

**Body:** `{"content": "..."}`.

```bash
curl -X POST -H "X-User-ID: mentor-1" -H "Content-Type: application/json" \
  -d '{"content":"Обсудили прогресс"}' \
  http://localhost:8080/api/v1/meetings/MEET-xxx/notes
```

### `GET /stats/mentor`
Статистика по своим стажёрам.

```bash
curl -H "X-User-ID: mentor-1" http://localhost:8080/api/v1/stats/mentor
```

---

## Руководитель (lead)

### `GET /lead/team`
Команда руководителя (как `mentor/trainees`, со списком наставников).

```bash
curl -H "X-User-ID: lead-1" http://localhost:8080/api/v1/lead/team
```

### `GET /lead/requests`
Заявки команды.

```bash
curl -H "X-User-ID: lead-1" http://localhost:8080/api/v1/lead/requests
```

### `POST /requests/{type}/{id}/approve`
Руководитель согласует (`mentor_confirmed → approved`). **Только после confirm наставника.**

```bash
curl -X POST -H "X-User-ID: lead-1" http://localhost:8080/api/v1/requests/absences/ABS-xxx/approve
```

**Если не `mentor_confirmed`** → `409 Conflict`.

### `POST /requests/{type}/{id}/reject`
Руководитель отклоняет (`mentor_confirmed → rejected`). **Причина обязательна.**

```bash
curl -X POST -H "X-User-ID: lead-1" -H "Content-Type: application/json" \
  -d '{"comment":"Не согласовано"}' \
  http://localhost:8080/api/v1/requests/absences/ABS-xxx/reject
```

**Без причины** → `400`.

### `GET /goals`
Цели (свои/команды).

```bash
curl -H "X-User-ID: lead-1" http://localhost:8080/api/v1/goals
```

### `POST /goals`
Создать цель стажёру.

**Body:** `{"intern_id": "intern-1", "title": "...", "description": "...", "deadline": "YYYY-MM-DD"}`.

```bash
curl -X POST -H "X-User-ID: lead-1" -H "Content-Type: application/json" \
  -d '{"intern_id":"intern-1","title":"Выйти на первую задачу","deadline":"2026-12-31"}' \
  http://localhost:8080/api/v1/goals
```

### `PUT /goals/{id}`
Обновить цель (только свою).

**Body:** `{"title": "...", "description": "...", "deadline": "...", "status": "on_track" | "at_risk" | "achieved"}`.

```bash
curl -X PUT -H "X-User-ID: lead-1" -H "Content-Type: application/json" \
  -d '{"status":"at_risk"}' \
  http://localhost:8080/api/v1/goals/GOAL-xxx
```

### `POST /meetings`
Создать встречу команде.

```bash
curl -X POST -H "X-User-ID: lead-1" -H "Content-Type: application/json" \
  -d '{"title":"Team sync","type":"team","participant_id":"intern-1","starts_at":"2027-02-10T12:00:00Z"}' \
  http://localhost:8080/api/v1/meetings
```

### `GET /meetings`
Свои встречи.

```bash
curl -H "X-User-ID: lead-1" http://localhost:8080/api/v1/meetings
```

### `GET /stats/team`
Статистика команды.

```bash
curl -H "X-User-ID: lead-1" http://localhost:8080/api/v1/stats/team
```

---

## HR BP (hr_bp)

### `GET /hr/trainees`
Все стажёры (только просмотр).

```bash
curl -H "X-User-ID: hr-1" http://localhost:8080/api/v1/hr/trainees
```

### `GET /hr/trainees/{id}`
Прогресс стажёра (только просмотр).

```bash
curl -H "X-User-ID: hr-1" http://localhost:8080/api/v1/hr/trainees/intern-1
```

### `GET /hr/requests`
Все заявки (только чтение).

```bash
curl -H "X-User-ID: hr-1" http://localhost:8080/api/v1/hr/requests
```

### `GET /hr/goals`
Все цели (только чтение).

```bash
curl -H "X-User-ID: hr-1" http://localhost:8080/api/v1/hr/goals
```

### `POST /meetings`
Создать встречу типов `equator`, `graduation`, `feedback`. Для `one_on_one`/`team` → `400`.

```bash
curl -X POST -H "X-User-ID: hr-1" -H "Content-Type: application/json" \
  -d '{"title":"Экватор","type":"equator","participant_id":"intern-1","starts_at":"2027-02-10T12:00:00Z"}' \
  http://localhost:8080/api/v1/meetings
```

### `GET /meetings`
Свои встречи (только типов `equator`/`graduation`/`feedback`).

```bash
curl -H "X-User-ID: hr-1" http://localhost:8080/api/v1/meetings
```

### `GET /stats/all`
Статистика по всем стажёрам.

```bash
curl -H "X-User-ID: hr-1" http://localhost:8080/api/v1/stats/all
```

---

## Статусы заявок

```
draft → submitted → mentor_confirmed → approved → issued
                 ↘ returned (наставник)      ↘ rejected (руководитель)
```

| Переход | Кто | Условие |
|---|---|---|
| `draft → submitted` | стажёр | только своя заявка |
| `submitted → mentor_confirmed` | наставник | только своих стажёров |
| `submitted → returned` | наставник | комментарий обязателен |
| `returned → submitted` | стажёр | после правки |
| `mentor_confirmed → approved` | руководитель | только команда |
| `mentor_confirmed → rejected` | руководитель | причина обязательна |
| `approved → issued` | система (5 сек) | автоматически, генерируется `ticket` |

## Статусы задач

```
pending → done_by_intern → confirmed
                       ↘ returned (наставник)
```

| Тип задачи | Кто подтверждает |
|---|---|
| `learning`, `organization`, `team` (и не назначенные наставником) | стажёр сам (`pending → confirmed`) |
| `equator`, `mentor`, `access`, `goals`, `graduation`, назначенные наставником | стажёр (`done_by_intern`) → наставник (`confirmed` / `returned`) |

---

## Права (матрица)

| Что | intern | mentor | lead | hr_bp |
|---|---|---|---|---|
| Свои задачи | ✅ | ✅ (свои стажёры) | — | — |
| Чужой контекст | ❌ 403 | ✅ (свои стажёры) | ✅ (команда) | ✅ (все) |
| Чат с AI | ✅ | ❌ | ❌ | ❌ |
| Создать заявку | ✅ | ❌ | ❌ | ❌ |
| Confirm заявку | ❌ | ✅ (свои стажёры) | ❌ | ❌ |
| Return заявку | ❌ | ✅ (свои стажёры) | ❌ | ❌ |
| Approve заявку | ❌ | ❌ | ✅ (команда, после confirm) | ❌ |
| Reject заявку | ❌ | ❌ | ✅ (с причиной) | ❌ |
| Создать цель | ❌ | ❌ | ✅ (команда) | ❌ |
| Ответить на вопрос, добавить ответ в базу знаний | ❌ | ✅ (свои стажёры) | ❌ | ❌ |
| Ответы наставников для базы знаний | ✅ (своя команда) | ✅ (своя команда) | ✅ (своя команда) | ✅ (все) |
| Встречи | ❌ | ✅ (свои стажёры) | ✅ (команда) | ✅ (equator/graduation/feedback) |
| Менять задачи | ✅ (свои) | ✅ (свои стажёры) | ❌ | ❌ |

---

## Упрощения для прототипа

- **Согласующий доступ:** берётся из `approver` в `avito_tracks.json` (`lead`, `devops`, `project_owner`). В прототипе всех согласующих играет руководитель (`approver_id = lead_id`). В проде — реальный согласующий.
- **Отгул:** согласует руководитель.
- **Авторизация:** `X-User-ID` (в продаде — JWT от Авито).
- **Ключи жюри не передаём.** Для ai — переменные окружения (см. ниже).

---

## Ключи для ai (Python)

- **Сервис:** OpenRouter — https://openrouter.ai (формат OpenAI API)
- **Модель:** `deepseek/deepseek-v4-flash`
- **Запасные модели:** `anthropic/claude-haiku-5.5`, `google/gemini-3-flash-preview`
- **Эмбеддинги для RAG:** `baai/bge-m3` через OpenRouter (тот же ключ); локально — Ollama, `docker compose --profile ollama`
- **Переменные окружения** (файл `ai/.env`, пример — `ai/.env.example`):

| Переменная | Обязательна | Пример |
|---|---|---|
| `LLM_API_KEY` | да (без неё — демо-режим) | `sk-or-...` |
| `LLM_MODEL` | нет | `deepseek/deepseek-v4-flash` |
| `LLM_FALLBACK_MODELS` | нет | `anthropic/claude-haiku-5.5,google/gemini-3-flash-preview` |
| `EMBEDDING_PROVIDER` | нет | `openrouter` (или `ollama`) |
| `OPENROUTER_EMBEDDING_MODEL` | нет | `baai/bge-m3` |
| `LLM_BASE_URL` | нет | `https://openrouter.ai/api/v1` |
| `API_URL` | задаётся в docker-compose | `http://api:8080/api/v1` |

**Подключение ключа:**
1. Получить ключ: https://openrouter.ai/keys
2. `cp ai/.env.example ai/.env` и вписать `LLM_API_KEY=...`
3. `docker compose up --build -d`
4. Проверка: `curl http://localhost:8000/health` → `"llm": "deepseek/deepseek-v4-flash"` (без ключа — `"demo"`).

**Другой провайдер или локальная модель:** формат OpenAI, меняются только `LLM_BASE_URL` и `LLM_MODEL` (например, Ollama: `http://localhost:11434/v1`, `qwen3:8b`).

**Ключи в коде и репозитории не хранятся.**

---

## Покрытие

Требование кейса — больше 80% по коду команды. Бэкенд — **88,4%** инструкций (23 теста на настоящем PostgreSQL). Отчёт по всем частям сразу — `./scripts/coverage.sh`.

```bash
# В Docker: поднимает postgres с базой buddy_test и печатает покрытие по функциям
docker compose --profile test up test

# Локально (нужен запущенный postgres из docker compose)
TEST_DATABASE_URL="postgres://buddy:buddy@localhost:5432/buddy_test?sslmode=disable" \
  go test ./... -count=1 -coverprofile=coverage.out
go tool cover -func=coverage.out | tail -1
go tool cover -html=coverage.out -o coverage.html
```

Без `TEST_DATABASE_URL` тесты пропускаются: им нужна настоящая база, они пересоздают в ней все таблицы.

---

## Порядок проверки 4 сценариев

1. **Чек-лист** — `GET /tasks`, `GET /tasks/next`, `PUT /tasks/{id}`
2. **Отгул** — `POST /absences/draft` → `submit` → `confirm` → `approve` → `issued`
3. **Доступ** — `GET /tracks/me/access`, `POST /access-requests/draft` → `submit` → `confirm` → `approve` → `issued`
4. **Вопрос** — `POST /questions` → `POST /mentor/questions/{id}/answer`
5. **Петля знаний** — `POST /mentor/questions/{id}/answer` с `"add_to_kb": true` → `GET /kb/mentor-answers` от другого стажёра той же команды

---

## Тесты

```bash
docker compose --profile test up test
```

Покрыты: права по каждой строке матрицы, путь заявки со всеми запретами, шаги маршрута (отметка → возврат → подтверждение), петля знаний (ответ с галочкой виден команде, без галочки — нет, контекст не утекает), AI-уведомления (только себе, только типы `ai.*`, без дублей за день).