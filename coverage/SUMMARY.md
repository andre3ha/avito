# Покрытие кода тестами

Сгенерировано `scripts/coverage.sh` 14.11.2026 12:00.

| Часть | Код | Покрытие | Отчёт |
|---|---|---|---|
| Бэкенд (Go) | `main.go` | **88.4%** | `coverage/backend.html` |
| Агент, RAG, ИИ-крон, MCP (Python) | `ai/app/` | **93.7%** | `coverage/ai/index.html` |
| Интерфейс (JavaScript) | `frontend/app.js` | **99.5%** | `coverage/frontend/index.html` |

Go считает покрытие по инструкциям (statements), Python и JavaScript — по строкам.
В расчёт входит только код команды: без зависимостей, сгенерированного кода и самих тестов.
Интеграционные тесты агента и бэкенда идут на настоящем PostgreSQL + pgvector (`TEST_DATABASE_URL`).
SDD-спецификации (`openspec/specs/`) проверены `openspec validate --strict`; все ссылки на тесты существуют.
