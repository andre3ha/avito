# agent-tools Specification

## Purpose
Инструменты агента — вызовы API корпоративных сервисов (в прототипе — имитаций) от имени стажёра. Те же функции используются чатом и MCP-сервером.

## Requirements

### Requirement: Вызов от имени пользователя
Каждый инструмент ДОЛЖЕН (MUST) вызывать бэкенд с X-User-ID пользователя, а ошибки бэкенда возвращать модели данными, а не исключением.

#### Scenario: Ошибка прав в инструменте
- **WHEN** бэкенд отвечает 403 на вызов инструмента
- **THEN** инструмент возвращает {error, status, message}, чат не падает
- Проверяется: `ai/tests/test_chat_flow.py::test_backend_unavailable`
- Проверяется: `ai/tests/test_mcp.py::test_confirm_question_and_proactive_tools`

### Requirement: Набор инструментов
Агенту ДОЛЖНЫ (MUST) быть доступны get_my_context, get_next_step, search_knowledge, get_required_access, create_absence_draft, create_access_draft, get_my_requests, ask_mentor; неизвестный инструмент возвращает ошибку.

#### Scenario: Сценарии доступов, шага и заявок
- **WHEN** стажёр спрашивает о доступах, следующем шаге и статусе заявок
- **THEN** агент вызывает соответствующие инструменты и отвечает по их данным
- Проверяется: `ai/tests/test_chat_flow.py::test_other_scenarios`

#### Scenario: Модель вызывает несуществующий инструмент
- **WHEN** модель просит инструмент, которого нет
- **THEN** агент получает ошибку unknown_tool и упирается в лимит шагов
- Проверяется: `ai/tests/test_chat_flow.py::test_llm_failure_and_step_limit`

### Requirement: Поиск не ломает чат
search_knowledge ДОЛЖЕН (MUST) при недоступности базы знаний возвращать found=false с пояснением вместо исключения.

#### Scenario: База знаний недоступна
- **WHEN** RAG выбрасывает ошибку или не установлен
- **THEN** инструмент возвращает found=false и error=rag_unavailable
- Проверяется: `ai/tests/test_agent_rag.py::test_rag_failure_does_not_break_chat`
- Проверяется: `ai/tests/test_agent_rag.py::test_rag_not_installed`
