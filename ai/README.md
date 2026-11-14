# AI-buddy — сервис ai (агент + RAG, Python)

Чат стажёра: агент на LLM вызывает инструменты (Go-бэкенд) и ищет ответы в базе знаний (RAG), включая ответы наставников своей команды.

## Состав
- `app/agent` — цикл агента, промпт, инструменты
- `app/llm` — клиент OpenRouter и заглушка (демо-режим без ключа)
- `app/chat` — API чата: `POST /chat` (SSE), подтверждение черновиков, история
- `app/rag` — индексация и гибридный поиск (pgvector + полнотекстовый, фильтр прав и команды в SQL)
- `app/rag/mentor_answers.py` — петля знаний: ответы наставников из `GET /kb/mentor-answers` → фрагменты базы знаний (метка `M`)
- `app/rag/sources` — база знаний: `ai_buddy_knowledge_base.md`, `avito_tracks.json`, `avito_checklist.json`
- `app/proactive` — ИИ-крон: дайджест стажёру, напоминание о просрочке, повестка 1:1; планировщик и ручки `/proactive`
- `app/mcp_server.py` — MCP-сервер `/mcp/` (Streamable HTTP): те же инструменты для любого MCP-клиента

## LLM
- Сервис: OpenRouter (формат OpenAI API)
- Модель: `deepseek/deepseek-v4-flash`, запасные: `anthropic/claude-haiku-5.5`, `google/gemini-3-flash-preview`
- Обязательная переменная: `LLM_API_KEY`. Без неё — демо-режим на заглушке.
- Другой провайдер или локальная модель: поменять `LLM_BASE_URL` и `LLM_MODEL` (формат OpenAI).

## RAG
- Эмбеддинги: `baai/bge-m3` через OpenRouter (`EMBEDDING_PROVIDER=openrouter`, ключ — `LLM_API_KEY` или отдельный `OPENROUTER_API_KEY`). Локально без интернета: `EMBEDDING_PROVIDER=ollama` и `docker compose --profile ollama up --build -d`.
- Индексация файлов при старте контейнера (`--if-empty`), вручную: `python -m app.rag.indexer --rebuild`
- Ответы наставников досчитываются перед каждым поиском: только новые или изменённые, только своей команды.
- Проверка нарезки без БД: `python -m app.rag.indexer --dry-run` (146 фрагментов)

## ИИ-крон
- Задания `digest`, `overdue`, `agenda`: факты из бэкенда собирает код, модель (`PROACTIVE_LLM_MODEL`, по умолчанию `google/gemini-3-flash-preview`) только переписывает их; без модели — шаблон.
- Расписание — встроенный планировщик (`CRON_*`), внешний запуск — `POST /proactive/run/{job}` с `X-Cron-Token`.
- По запросу: `POST /proactive/digest` (стажёр), `POST /proactive/agenda` (наставник).

## MCP
```bash
curl -s http://localhost:8000/mcp/ -H 'Accept: application/json, text/event-stream' \
  -H 'Content-Type: application/json' -H 'X-User-ID: intern-1' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## Запуск
```bash
cp ai/.env.example ai/.env
docker compose up --build -d
curl http://localhost:8000/health
```
Swagger: http://localhost:8000/docs. Из браузера чат доступен через прокси фронтенда: http://localhost:3000/ai.

## Тесты
```bash
cd ai && pip install -r requirements.txt
LLM_API_KEY= python -m pytest --cov=app --cov-report=term
```
Результат: 83 passed, 2 skipped, покрытие 93%. Пропущенные — интеграционные тесты на настоящем pgvector (фильтры прав и изоляция ответов наставников по командам); для них нужна отдельная база: `TEST_DATABASE_URL=postgresql://buddy:buddy@localhost:5432/buddy_test` → 85 passed, 94%.
