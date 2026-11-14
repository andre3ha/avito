#!/bin/sh
set -eu
# Индексируем базу знаний при первом запуске. Если Ollama или БД недоступны —
# чат всё равно стартует, поиск вернёт «база знаний недоступна».
python -m app.rag.indexer --if-empty || echo "WARNING: RAG indexing skipped"
exec "$@"
