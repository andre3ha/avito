# AI-buddy — как соединить бэкенд, фронтенд и ML

Документ для того, кто собирает проект целиком: из чего состоит система, как её запустить, как фронтенд общается с бэкендом и чатом и как проверить, что всё работает.

---

## 1. Из чего состоит система

| Сервис | Язык | Порт | Что делает |
|---|---|---|---|
| `postgres` | PostgreSQL 16 + pgvector | 5432 | Общая база: данные бэкенда и база знаний RAG |
| `api` | Go | 8080 | Пользователи, права, задачи, заявки, вопросы, встречи, цели, статистика, ответы для базы знаний |
| `ai` | Python (FastAPI) | 8000 | Чат стажёра: агент на LLM + RAG + петля знаний; ИИ-крон (`/proactive`); MCP-сервер (`/mcp/`) |
| `frontend` | HTML (nginx) | 3000 | Интерфейс для 3 ролей; проксирует `/api` → `api` и `/ai` → `ai`. Открыть: http://localhost:3000 |
| `ollama`, `ollama-pull` | — | внутри сети | **Необязательно** (профиль `ollama`): локальная модель эмбеддингов `bge-m3` вместо OpenRouter |
| `test` | Go | — | Профиль `test`: тесты бэкенда с покрытием |

```
Браузер → frontend (nginx :3000)
            ├── /api/* ─────────────► api (Go) :8080 ──► postgres
            └── /ai/*  ─────────────► ai (Python) :8000
                                         ├── LLM и эмбеддинги (OpenRouter, через интернет)
                                         ├── инструменты агента ──► api (Go) :8080
                                         ├── ответы наставников ──► api: GET /kb/mentor-answers
                                         ├── RAG: поиск ──► postgres (pgvector)
                                         ├── ИИ-крон ──► api: факты → POST /me/notifications
                                         └── MCP /mcp/ ◄── платформа агентов Авито, MCP-клиенты
```

Главные правила:
- **Права проверяет только Go-бэкенд.** Сервис `ai` ходит в бэкенд от имени стажёра (`X-User-ID`), поэтому агент не может сделать то, что стажёру нельзя. Ответы наставников для базы знаний тоже отдаёт бэкенд — с фильтром по команде.
- **Фронтенд не ходит в LLM и в базу напрямую** и не знает адресов сервисов: только относительные `/api/v1` и `/ai` на своём же хосте.
- **Чат только у стажёра.** Наставник и руководитель работают через обычные экраны и API бэкенда; у HR BP в прототипе только API.

---

## 2. Структура репозитория

```
/                               ← корень репозитория
├── docker-compose.yml          ← postgres, api, ai, frontend; профили ollama и test
├── initdb/01_test_db.sql       ← создаёт базу buddy_test для тестов
├── Dockerfile                  ← Go-бэкенд
├── main.go, main_test.go, go.mod, go.sum
├── migrations/
│   ├── 001_init.sql            ← таблицы и тестовые пользователи (к пустой базе)
│   └── 002_kb_answers.sql      ← петля знаний; идемпотентна, применяется при каждом старте
├── avito_checklist.json        ← общий чек-лист (читает бэкенд)
├── avito_tracks.json           ← треки и доступы (читает бэкенд)
├── BACKEND_API.md              ← API бэкенда
├── INTEGRATION.md              ← этот документ
├── ai/                         ← сервис ai (агент + RAG), см. ai/README.md
│   ├── Dockerfile, requirements.txt, rag-entrypoint.sh, .env.example
│   ├── app/ (main.py, config.py, api_client.py, agent/, llm/, chat/, rag/)
│   │   └── rag/mentor_answers.py ← ответы наставников → фрагменты базы знаний
│   │   └── rag/sources/        ← база знаний (md + json)
│   └── tests/
├── frontend/                   ← index.html, app.js (ES-модуль), tests/, nginx.conf, Dockerfile
├── openspec/                   ← SDD-спецификации
└── scripts/                    ← coverage.sh, check_spec_traceability.py
```

**Важно:** `avito_tracks.json` должен быть одинаковым в корне (для бэкенда) и в `ai/app/rag/sources/` (для RAG). Иначе агент будет предлагать доступы, которые бэкенд отклонит. Поменяли один — скопируйте во второй.

---

## 3. Переменные окружения

### Сервис `ai` — файл `ai/.env` (создать: `cp ai/.env.example ai/.env`)

| Переменная | Обязательна | Значение | Зачем |
|---|---|---|---|
| `LLM_API_KEY` | да* | ключ OpenRouter `sk-or-...` | Модель агента и (по умолчанию) эмбеддинги. Без ключа — демо-режим на заглушке |
| `LLM_MODEL` | нет | `deepseek/deepseek-v4-flash` | Основная модель |
| `LLM_FALLBACK_MODELS` | нет | `anthropic/claude-haiku-5.5,google/gemini-3-flash-preview` | Запасные модели |
| `LLM_BASE_URL` | нет | `https://openrouter.ai/api/v1` | Адрес провайдера (формат OpenAI) |
| `LLM_TIMEOUT` | нет | `45` | Таймаут запроса к LLM, сек |
| `AGENT_MAX_STEPS` | нет | `5` | Максимум шагов агента на сообщение |
| `EMBEDDING_PROVIDER` | нет | `openrouter` | Источник эмбеддингов: `openrouter` или `ollama` |
| `OPENROUTER_EMBEDDING_MODEL` | нет | `baai/bge-m3` | Модель эмбеддингов в OpenRouter |
| `OPENROUTER_API_KEY` | нет | `sk-or-...` | Отдельный ключ для эмбеддингов; если пусто — берётся `LLM_API_KEY` |
| `OLLAMA_EMBEDDING_MODEL` | нет | `bge-m3` | Модель эмбеддингов в Ollama (профиль `ollama`) |
| `EMBEDDING_DIM` | нет | `1024` | Размерность векторов |
| `RAG_MIN_VECTOR_SIMILARITY` | нет | `0.35` | Порог похожести |
| `RAG_MIN_RRF_SCORE` | нет | `0.015` | Порог итоговой оценки |
| `PROACTIVE_LLM_MODEL` | нет | `google/gemini-3-flash-preview` | Модель для дайджестов и повесток; пусто — модель чата |
| `CRON_ENABLED` | нет | `true` | Встроенный планировщик ИИ-крона |
| `CRON_TZ` | нет | `Europe/Moscow` | Часовой пояс расписания |
| `CRON_DIGEST_AT` / `CRON_OVERDUE_AT` / `CRON_AGENDA_AT` | нет | `09:00` / `10:00` / `09:30` | Время заданий |
| `CRON_AGENDA_WEEKDAYS` | нет | `1,2,3,4,5` | Дни повестки 1:1 (1 — понедельник) |
| `CRON_HR_USER` | нет | `hr-1` | От чьего имени перечислять стажёров |
| `CRON_TOKEN` | нет | — | Токен для `POST /proactive/run/{job}`; пусто — внешний запуск выключен |
| `CORS_ORIGINS` | нет | `*` | Откуда можно ходить в `ai` напрямую (через прокси фронтенда не нужно) |

\* Жюри может подставить свой ключ.

В `docker-compose.yml` задаются автоматически: `API_URL=http://api:8080/api/v1`, `DATABASE_URL=postgresql://buddy:buddy@postgres:5432/buddy`, `OLLAMA_URL=http://ollama:11434`.

### Сервис `api` (Go)
`PORT`, `DATABASE_URL`, `CHECKLIST_PATH`, `TRACKS_PATH` — в `docker-compose.yml`, менять не нужно.

---

## 4. Запуск

```bash
cp ai/.env.example ai/.env        # вписать LLM_API_KEY; без ключа — демо-режим
docker compose up --build -d
```
Первый запуск — пара минут: сборка образов, затем `ai` индексирует базу знаний через OpenRouter.

Проверка:
```bash
docker compose ps                                              # postgres, api, ai, frontend — Up
curl http://localhost:8080/api/v1/health                       # {"status":"ok"}
curl -H "X-User-ID: intern-1" http://localhost:8080/api/v1/me  # профиль Александра
curl http://localhost:8000/health                              # "llm": модель или "demo"
docker compose logs ai | grep Indexed                          # Indexed 146 chunks
docker compose logs api | grep migration                       # 001 и 002 применены
```
Swagger чата: http://localhost:8000/docs
**Интерфейс целиком: http://localhost:3000.**

Все экраны интерфейса работают с настоящим API: чат стажёра (поток, статусы агента, источники, карточки черновиков, Markdown), заявки, маршрут, вопросы, цели, встречи, уведомления, лента событий. Если бэкенд недоступен, экраны показывают предупреждение; если недоступен `ai`, чат показывает локальный ответ и кнопку «Повторить».

Локальные эмбеддинги вместо OpenRouter:
```bash
# в ai/.env: EMBEDDING_PROVIDER=ollama
docker compose --profile ollama up --build -d     # скачает bge-m3 (~1,2 ГБ)
docker compose exec ai python -m app.rag.indexer --rebuild
```

Локально без Docker:
```bash
docker compose up -d postgres
go run .
cd ai && pip install -r requirements.txt
# в ai/.env: API_URL=http://localhost:8080/api/v1, DATABASE_URL=postgresql://buddy:buddy@localhost:5432/buddy
python -m app.rag.indexer --rebuild
uvicorn app.main:app --port 8000 --reload
```
Фронтенд без nginx: открыть `frontend/index.html` через любой статический сервер и задать адреса до загрузки скрипта: `window.API_URL='http://localhost:8080/api/v1'`, `window.AI_URL='http://localhost:8000'`.

---

## 5. Тестовые пользователи

Пользователь передаётся заголовком `X-User-ID` (своей авторизации нет — по условиям кейса). Фронтенд берёт его из переключателя ролей.

| X-User-ID | Роль | Имя | Трек |
|---|---|---|---|
| `intern-1` | intern | Александр Смирнов | backend-go |
| `intern-2` | intern | Дарья Романова | frontend |
| `intern-3` | intern | Илья Беляев | qa |
| `mentor-1` | mentor | Мария Кузнецова | — |
| `lead-1` | lead | Елена Волкова | — |
| `hr-1` | hr_bp | Ольга Миронова | — |

У всех стажёров наставник `mentor-1`, руководитель `lead-1`, HR BP `hr-1`, команда Payments. Имена фронтенд берёт из `GET /me` и `GET /users/{id}/context`, а не хранит в коде.

---

## 6. Чат стажёра (сервис `ai`)

Адрес из браузера — `/ai` на хосте фронтенда (nginx проксирует в `ai:8000` без буферизации, чтобы поток шёл сразу). Напрямую — `http://localhost:8000`.

Чат только для стажёра. Для других ролей `ai` вернёт 403 — вкладку «Помощник» им не показывать.

### 6.1. `POST /chat` — отправить сообщение
```
Headers: Content-Type: application/json, X-User-ID: intern-1
Body:    {"message": "Хочу отгул в пятницу", "conversation_id": "<id или не передавать>"}
```
В первом сообщении `conversation_id` не передаём — сервер вернёт его первым событием. Дальше передаём его, чтобы агент помнил историю.

Ответ — поток SSE: блоки `event: <тип>\ndata: <JSON>\n\n`.

| Событие | data | Что делать фронтенду |
|---|---|---|
| `conversation` | `{"conversation_id": "..."}` | Сохранить id диалога |
| `status` | `{"text": "Ищу в инструкциях…", "tool": "..."}` | Индикатор «агент думает» с этим текстом |
| `token` | `{"text": "часть ответа"}` | Дописать текст в пузырь ответа (это Markdown) |
| `sources` | `[{"title": "...", "section": "..."}]` | Источники под ответом |
| `action_draft` | см. ниже | Карточка с кнопками «Подтвердить» / «Отменить» |
| `error` | `{"code", "message", "retry": true}` | Ошибка и кнопка «Повторить» |
| `done` | `{"answer": "...", "steps": 2}` | Убрать индикатор, разблокировать ввод |

```json
{"action_id": "ABS-1a2b3c4d", "type": "absence", "summary": "Отгул: 2026-11-20",
 "fields": {"Вид": "Отгул", "Даты": "2026-11-20", "Комментарий": "—"}}
```
`type`: `absence` (отгул), `access` (доступ), `mentor_question` (вопрос наставнику).

Ответ модели — Markdown. Во фронтенде он сначала экранируется, затем размечается (таблицы, списки, код, ссылки только `http(s)`), поэтому HTML из ответа модели не исполняется.

Чтение потока (`EventSource` не умеет POST, поэтому `fetch`):
```js
const res = await fetch("/ai/chat", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-User-ID": userId },
  body: JSON.stringify({ message, conversation_id: conversationId }),
});
const reader = res.body.getReader();
const decoder = new TextDecoder();
let buffer = "";
while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  const parts = buffer.split("\n\n");
  buffer = parts.pop();
  for (const part of parts) {
    const event = part.match(/^event: (.*)$/m)?.[1];
    const data = JSON.parse(part.match(/^data: (.*)$/m)?.[1] ?? "{}");
    handleEvent(event, data);
  }
}
```

### 6.2. `POST /chat/actions/{action_id}/confirm` — подтвердить черновик
Ответ: `{"action_id", "type", "status": "submitted" | "sent", ...}`. Заявка уходит наставнику, вопрос — наставнику. Повтор — `409`, кнопку после нажатия блокировать. После подтверждения обновить «Мои заявки».

### 6.3. `POST /chat/actions/{action_id}/cancel` — отменить черновик
### 6.4. `GET /chat/history?conversation_id=...` — история (восстановить чат после перезагрузки)

### 6.5. Проактивность (ИИ-крон)
| Метод | Путь | Кто | Что делает |
|---|---|---|---|
| `POST` | `/proactive/digest` | стажёр | Свежий дайджест; кладётся уведомлением `ai.digest`, возвращается `{text, source, sent}` |
| `POST` | `/proactive/agenda` | наставник | Повестка 1:1 по его стажёрам; уведомление `ai.agenda` |
| `POST` | `/proactive/run/{digest\|overdue\|agenda}` | ИИ-крон (`X-Cron-Token`) | Задание для всех; `{job, users, sent, skipped, errors}` |

Фронтенд показывает последнее `ai.digest`/`ai.overdue` в карточке «Сегодня от AI-buddy» и `ai.agenda` в «Повестке к 1:1» (текст — Markdown).

### 6.6. MCP-сервер
`POST /mcp/` — Streamable HTTP (JSON-RPC 2.0), заголовки `Accept: application/json, text/event-stream`, `X-User-ID`. 11 инструментов: `get_my_context`, `get_next_step`, `search_knowledge`, `get_required_access`, `get_my_requests`, `create_absence_draft`, `create_access_draft`, `confirm_draft`, `send_question_to_mentor`, `get_morning_digest`, `get_one_on_one_agenda`. Без `Accept` — 406, без `X-User-ID` — ошибка инструмента.

### 6.7. Ошибки чата
| Код | Когда | Что показать |
|---|---|---|
| 401 | Нет `X-User-ID` или такого пользователя | «Выберите пользователя» |
| 403 | Не стажёр или чужой диалог | Скрыть чат |
| 404 | Черновик/диалог не найден | «Не найдено» |
| 409 | Черновик уже обработан | Обновить карточку |
| 502 | Бэкенд недоступен | «Сервис недоступен» |

Ошибка LLM приходит событием `error` в потоке, а не HTTP-кодом.

---

## 7. Экраны и API бэкенда

База из браузера: `/api/v1` (прокси nginx), напрямую — `http://localhost:8080/api/v1`. Заголовок `X-User-ID`. Ошибки: `{"error", "message"}`. Подробно — в `BACKEND_API.md`. Экраны перечитывают данные после каждого действия и раз в 15 секунд.

**Все роли:** `GET /me`, `GET /calendar`, `GET /notifications`, `POST /notifications/{id}/read`, `POST /me/notifications` (AI-уведомление себе), `GET /events`, `GET /kb/mentor-answers`.

**Стажёр:**
| Экран | Запрос |
|---|---|
| Главная: наставник, прогресс, уведомления, цели | `GET /users/{id}/context`, `GET /notifications`, `GET /goals` |
| Маршрут адаптации (группировать по `when`: W1, W2, W3, M1, M2, AFTER_M3) | `GET /tasks` |
| Отметить задачу | `PUT /tasks/{id}` `{"action": "complete"}` |
| Мои заявки и форма заявки | `GET /absences`, `GET /access-requests`, `GET /tracks/me/access`, `POST …/draft` + `POST …/{id}/submit` |
| Вопросы наставнику | `GET /questions` |
| Чат | сервис `ai` |

**Наставник:**
| Экран | Запрос |
|---|---|
| Стажёры с прогрессом / задачи стажёра | `GET /mentor/trainees`, `GET /mentor/trainees/{id}` |
| Назначить шаг | `POST /mentor/trainees/{id}/tasks` `{"title", "when"}` |
| Подтвердить / вернуть задачу | `PUT /tasks/{id}` `{"action": "confirm" | "return"}` |
| Заявки стажёров | `GET /mentor/requests` |
| Подтвердить и передать руководителю | `POST /requests/{type}/{id}/confirm` |
| Вернуть (комментарий обязателен) | `POST /requests/{type}/{id}/return` `{"comment"}` |
| Вопросы и ответ | `GET /mentor/questions`, `POST /mentor/questions/{id}/answer` `{"answer", "add_to_kb"}` |
| Блок «База знаний команды» | `GET /mentor/questions` (`add_to_kb`), `GET /events` (`kb.mentor_answer_found`) |
| Встречи и заметки 1:1 | `GET /meetings`, `POST /meetings`, `POST /meetings/{id}/notes` |
| Статистика | `GET /stats/mentor` |

**Руководитель:** `GET /lead/team`, `GET /lead/requests`, `POST /requests/{type}/{id}/approve` (только после наставника), `POST /requests/{type}/{id}/reject` `{"comment"}` (причина обязательна), `GET/POST /goals`, `PUT /goals/{id}` (передавать `title`, `description`, `deadline` вместе со `status` — иначе они перезапишутся пустыми), `GET/POST /meetings`, `GET /stats/team`.

**HR BP** (в интерфейсе нет): `GET /hr/trainees`, `GET /hr/trainees/{id}`, `GET /hr/requests`, `GET /hr/goals` (только просмотр), `POST /meetings` (`equator`, `graduation`, `feedback`), `GET /stats/all`.

`{type}` = `absences` или `access-requests`.

Путь заявки:
```
draft ─(стажёр подтвердил)─► submitted ─(наставник)─► mentor_confirmed ─(руководитель)─► approved ─(5 сек)─► issued
                                 └─► returned (с комментарием)              └─► rejected (с причиной)
```

---

## 8. Как агент работает с бэкендом и RAG

1. `ai` проверяет `GET /me` (это стажёр).
2. Берёт `GET /users/{id}/context` в промпт.
3. LLM сама выбирает инструменты (не больше 5 шагов):

| Инструмент | Вызывает |
|---|---|
| `get_my_context` | `GET /users/{id}/context` |
| `get_next_step` | `GET /tasks/next` |
| `get_required_access` | `GET /tracks/me/access` |
| `create_absence_draft` | `POST /absences/draft` |
| `create_access_draft` | `POST /access-requests/draft` |
| `get_my_requests` | `GET /absences` + `GET /access-requests` |
| `ask_mentor` | черновик → после подтверждения `POST /questions` |
| `search_knowledge` | `GET /me` → `GET /kb/mentor-answers` → синхронизация ответов → pgvector с фильтром прав в SQL |

Подтверждение черновика → `POST /absences/{id}/submit`, `POST /access-requests/{id}/submit` или `POST /questions`.

**RAG.** 146 фрагментов из `ai/app/rag/sources/` плюс ответы наставников. У фрагментов есть направление, роль, команда и метка источника. Стажёр видит общие документы, свой трек и ответы своей команды; наставник — ещё документы для наставников. После изменения файлов базы знаний: `docker compose exec ai python -m app.rag.indexer --rebuild`.

**Петля знаний.** Перед каждым поиском агент запрашивает `GET /kb/mentor-answers` от имени пользователя и досчитывает эмбеддинги только новых или изменённых ответов (`ai/app/rag/mentor_answers.py`, метка `M`, `team` = команда стажёра). Найдя такой фрагмент, агент цитирует «ответ наставника, имя, дата» и пишет событие `kb.mentor_answer_found`. Если бэкенд или эмбеддинги недоступны, поиск идёт по основной базе. Схема `kb_chunks` (колонка `team`, метка `M`) обновляется сама при старте `ai`.

---

## 9. Проверка сценариев

В интерфейсе http://localhost:3000 (роль переключается слева внизу):

1. **Отгул:** стажёр в чате «Хочу отгул 27 ноября по личным делам, оформи заявку» → черновик → «Подтвердить» → наставник «Заявки» → «Подтвердить и передать руководителю» → руководитель «Согласования» → «Согласовать» → через 5 сек «Оформлена» с тикетом → у стажёра статус, история и уведомление.
2. **Доступы:** «Какие доступы мне нужны?» → таблица из трека с согласующим → «Оформи доступ к jira на чтение» → черновик → подтвердить → дальше как отгул.
3. **Что дальше:** «Что мне делать дальше?» → следующий шаг → отметить его в маршруте → (рабочий шаг) наставник подтверждает в «Контроле этапов» → спросить снова → шаг сменился.
4. **Вопрос наставнику:** «Как меня будут оценивать на экваторе?» → черновик вопроса с контекстом → подтвердить → наставник «Вопросы» отвечает → стажёр видит ответ.
5. **Петля знаний:** вопрос, которого нет в базе → наставник отвечает с галочкой «в базу знаний» → другой стажёр команды спрашивает своими словами (через API, `X-User-ID: intern-2`) → ответ наставника со ссылкой на него → у наставника растёт счётчик «раз AI-buddy нашёл их».
6. **ИИ-крон:** стажёр «Главная» → «Обновить дайджест»; наставник «Главная» → «Собрать повестку сейчас»; для всех — `POST /proactive/run/digest` с `X-Cron-Token`.
7. **Спросить о шаге:** «Маршрут адаптации» → «Спросить AI, что тут сделать» → чат с вопросом по шагу.

Права: `intern-2` не видит заявки `intern-1`; наставник не может согласовать; руководитель не согласует без наставника (409); чат для `mentor-1` — 403; ответы наставников другой команды не находятся.

---

## 10. Тесты

```bash
cd ai && pip install -r requirements.txt && LLM_API_KEY= python -m pytest --cov=app --cov-report=term   # 83 passed, 2 skipped, 93%
# интеграционные тесты агента на настоящем pgvector (отдельная база!):
TEST_DATABASE_URL=postgresql://buddy:buddy@localhost:5432/buddy_test LLM_API_KEY= python -m pytest        # 85 passed, 94%
docker compose --profile test up test                                                               # Go, покрытие 88%
cd frontend && npm ci && npm run test:coverage                                                      # интерфейс, 39 тестов, 99,4%
```
Всё сразу с HTML-отчётами и проверкой спецификаций: `docker compose up -d postgres && ./scripts/coverage.sh` → `coverage/SUMMARY.md`. Требование кейса (больше 80% по коду команды) выполнено во всех трёх частях.

---

## 11. Частые проблемы

| Симптом | Причина | Что сделать |
|---|---|---|
| `/health` ai: `"demo"` | Нет `LLM_API_KEY` | Вписать в `ai/.env`, `docker compose up -d ai` |
| `WARNING: RAG indexing skipped` в логах ai | Эмбеддинги недоступны: нет ключа или интернета | Проверить ключ; или `EMBEDDING_PROVIDER=ollama` и `--profile ollama` |
| Ответ без источника, «из головы» | RAG пустой/недоступен | `docker compose logs ai`; `docker compose exec ai python -m app.rag.indexer --rebuild` |
| `Embedding model changed` | Сменили модель эмбеддингов | `--rebuild` |
| Ответ наставника не находится | Ответ без галочки или у стажёра другая команда | Проверить `GET /kb/mentor-answers` от имени стажёра; `docker compose logs ai \| grep "Mentor answers"` |
| Агент не создаёт черновик | Модель уточняет детали | Полная фраза с датой или «да, оформи»; при необходимости сменить `LLM_MODEL` |
| «Модель сейчас не отвечает» | Перегрузка или лимит | Подождать, сменить модель; для разработки — демо-режим |
| Заявка на доступ — 400 | `system`/`level` не из трека | `avito_tracks.json` одинаковый у бэкенда и RAG? |
| `GET /me` — 401 для `intern-1` | Не применилась миграция | `docker compose down -v && docker compose up --build -d` |
| Старый интерфейс после пересборки | Браузер закэшировал страницу | Один раз Cmd+Shift+R / Ctrl+F5 (дальше nginx отдаёт `no-cache`) |
| `port is already allocated` | Порт занят другим сервисом | Остановить его или поменять левую часть `ports` в `docker-compose.yml` |
| Тесты Go не подключаются к БД | Нет `buddy_test` | Есть ли `initdb/`; `docker compose down -v` и заново |

---

## 12. Что осталось сделать

- [x] Фронтенд: подключить чат (раздел 6).
- [x] Фронтенд: подключить экраны ролей к API (раздел 7).
- [x] Петля знаний: ответ наставника → база знаний команды.
- [x] Прогнать сценарии на реальной модели и с реальным RAG.
- [x] Прогнать 15 контрольных вопросов: 14 из 15 в топ-5.
- [x] Проактивность: дайджест, просрочки, повестка 1:1 (ИИ-крон).
- [x] Настоящий MCP-сервер с инструментами агента.
- [x] Покрытие > 80%: бэкенд 88%, агент 94%, интерфейс 99,5%; отчёт — `scripts/coverage.sh`.
- [x] Фронтенд: автотесты (vitest + jsdom).
- [x] SDD-спецификации в `openspec/specs/` (OpenSpec, `validate --strict`), сценарии связаны с тестами.
- [ ] Проверить, что `ai/.env` не попал в git.
- [ ] Открыть доступ к репозиторию для `hack-and-change-2026`.
