# mcp-server Specification

## Purpose
MCP-сервер AI-buddy: те же инструменты, что у агента чата, доступны любому MCP-клиенту по Streamable HTTP на /mcp/.

## Requirements

### Requirement: Список инструментов со схемами
Сервер ДОЛЖЕН (MUST) отдавать 11 инструментов с JSON-схемами аргументов и описаниями.

#### Scenario: tools/list
- **WHEN** клиент запрашивает список
- **THEN** приходят все инструменты, у create_absence_draft — перечисление видов и обязательные поля
- Проверяется: `ai/tests/test_mcp.py::test_lists_all_tools_with_schemas`

### Requirement: Вызов от имени пользователя
Каждый вызов ДОЛЖЕН (MUST) выполняться от имени пользователя из заголовка X-User-ID; без заголовка — ошибка инструмента.

#### Scenario: Вызовы разных пользователей
- **WHEN** инструменты вызываются с X-User-ID intern-1 и intern-2
- **THEN** бэкенд получает соответствующих пользователей
- Проверяется: `ai/tests/test_mcp.py::test_tool_calls_run_as_header_user`

#### Scenario: Без X-User-ID
- **WHEN** заголовка нет
- **THEN** результат isError с пояснением
- Проверяется: `ai/tests/test_mcp.py::test_without_user_header_is_an_error`

### Requirement: Проверка аргументов и черновики
Аргументы ДОЛЖНЫ (MUST) проверяться по схеме до вызова бэкенда; отправка заявки — только отдельным confirm_draft.

#### Scenario: Неверный вид отсутствия
- **WHEN** клиент передаёт kind=sick
- **THEN** вызов отклоняется, бэкенд не вызывается
- Проверяется: `ai/tests/test_mcp.py::test_bad_arguments_are_rejected_before_backend`

#### Scenario: Подтверждение и ошибки бэкенда
- **WHEN** клиент подтверждает черновик или бэкенд отвечает 403
- **THEN** заявка отправляется; ошибка возвращается данными
- Проверяется: `ai/tests/test_mcp.py::test_confirm_question_and_proactive_tools`

### Requirement: Жизненный цикл
MCP-сессии и встроенный планировщик ДОЛЖНЫ (MUST) запускаться и останавливаться вместе с приложением.

#### Scenario: Старт приложения
- **WHEN** приложение поднимается
- **THEN** /health сообщает о MCP и кроне, MCP отвечает, при остановке закрывается клиент бэкенда
- Проверяется: `ai/tests/test_mcp.py::test_main_app_mounts_mcp_and_runs_cron_in_lifespan`
