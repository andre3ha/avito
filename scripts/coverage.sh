#!/usr/bin/env bash
# Воспроизводимый отчёт покрытия и проверка SDD-спецификаций.
# Нужны: Go 1.22+, Python 3.12, Node 20+ и запущенный postgres из docker compose:
#   docker compose up -d postgres
#   ./scripts/coverage.sh
# База для тестов — buddy_test (создаётся из initdb/). Адрес можно переопределить:
#   TEST_DATABASE_URL=postgresql://buddy:buddy@localhost:15432/buddy_test?sslmode=disable ./scripts/coverage.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export TEST_DATABASE_URL="${TEST_DATABASE_URL:-postgresql://buddy:buddy@localhost:5432/buddy_test?sslmode=disable}"
PYTHON="${PYTHON:-python3}"
mkdir -p coverage

echo "== 1/4 Бэкенд (Go)"
go test ./... -count=1 -coverprofile=coverage/backend.out
go tool cover -html=coverage/backend.out -o coverage/backend.html
GO_TOTAL=$(go tool cover -func=coverage/backend.out | awk '/^total:/ {print $3}')

echo "== 2/4 Агент, RAG, ИИ-крон, MCP (Python)"
( cd ai && LLM_API_KEY= "$PYTHON" -m pytest -q -p no:cacheprovider \
    --cov=app --cov-report=term --cov-report=html:../coverage/ai --cov-report=json:../coverage/ai.json )
AI_TOTAL=$("$PYTHON" -c "import json;print(f\"{json.load(open('coverage/ai.json'))['totals']['percent_covered']:.1f}%\")")

echo "== 3/4 Интерфейс (JavaScript)"
( cd frontend && npm ci --no-audit --no-fund --silent && \
  npx vitest run --coverage --coverage.reportsDirectory=../coverage/frontend )
FE_TOTAL=$("$PYTHON" -c "import json;print(f\"{json.load(open('coverage/frontend/coverage-summary.json'))['total']['lines']['pct']:.1f}%\")")
# в сводке vitest — абсолютные пути машины; оставляем пути от корня репозитория
"$PYTHON" - <<'PY'
import json
p = 'coverage/frontend/coverage-summary.json'
d = json.load(open(p, encoding='utf-8'))
json.dump({('frontend/' + k.split('/frontend/')[-1] if '/frontend/' in k else k): v for k, v in d.items()}, open(p, 'w', encoding='utf-8'), ensure_ascii=False)
PY

echo "== 4/4 SDD-спецификации"
"$PYTHON" scripts/check_spec_traceability.py
npx -y @fission-ai/openspec@1.17.0 validate --specs --strict --no-interactive

cat > coverage/SUMMARY.md <<SUMMARY
# Покрытие кода тестами

Сгенерировано \`scripts/coverage.sh\` $(date '+%d.%m.%Y %H:%M').

| Часть | Код | Покрытие | Отчёт |
|---|---|---|---|
| Бэкенд (Go) | \`main.go\` | **${GO_TOTAL}** | \`coverage/backend.html\` |
| Агент, RAG, ИИ-крон, MCP (Python) | \`ai/app/\` | **${AI_TOTAL}** | \`coverage/ai/index.html\` |
| Интерфейс (JavaScript) | \`frontend/app.js\` | **${FE_TOTAL}** | \`coverage/frontend/index.html\` |

Go считает покрытие по инструкциям (statements), Python и JavaScript — по строкам.
В расчёт входит только код команды: без зависимостей, сгенерированного кода и самих тестов.
Интеграционные тесты агента и бэкенда идут на настоящем PostgreSQL + pgvector (\`TEST_DATABASE_URL\`).
SDD-спецификации (\`openspec/specs/\`) проверены \`openspec validate --strict\`; все ссылки на тесты существуют.
SUMMARY
echo
cat coverage/SUMMARY.md
