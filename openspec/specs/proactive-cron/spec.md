# proactive-cron Specification

## Purpose
Проактивность через ИИ-крон: утренний дайджест стажёру, напоминание о просроченных шагах и повестка к 1:1 для наставника.

## Requirements

### Requirement: Факты из бэкенда, текст от модели
Факты ДОЛЖЕН (MUST) собирать код из бэкенда; модель только переписывает их в сообщение, а при сбое, пустом или слишком длинном ответе ДОЛЖЕН (MUST) уходить шаблон из тех же фактов.

#### Scenario: Модель недоступна
- **WHEN** модель падает, отвечает пустотой или слишком длинно
- **THEN** отправляется шаблон
- Проверяется: `ai/tests/test_proactive.py::test_compose_demo_llm_success_failure_and_empty`

#### Scenario: Дайджест со всеми фактами
- **WHEN** собирается дайджест стажёра
- **THEN** в нём шаг в фокусе, просрочки, свежие заявки, встречи на сегодня и завтра, свежие ответы наставника
- Проверяется: `ai/tests/test_proactive.py::test_morning_digest_collects_facts_and_sends`
- Проверяется: `ai/tests/test_proactive.py::test_digest_template_has_every_fact`

### Requirement: Сроки шагов
Просрочка ДОЛЖНА (MUST) считаться от даты начала стажировки по этапу шага (неделя 1 — 7 дней, неделя 2 — 14, месяц 1 — 30…) и только для невыполненных шагов.

#### Scenario: Просроченные шаги
- **WHEN** срок этапа прошёл, а шаг не выполнен
- **THEN** шаг попадает в напоминание, самые просроченные — первыми; без просрочек напоминания нет
- Проверяется: `ai/tests/test_proactive.py::test_due_dates_and_overdue_order`
- Проверяется: `ai/tests/test_proactive.py::test_digest_without_send_and_overdue_reminder`

### Requirement: Повестка 1:1
Повестка ДОЛЖНА (MUST) содержать по каждому стажёру вопросы за неделю, шаги на подтверждение, просрочки, открытые заявки и что обсудить.

#### Scenario: Повестка наставника
- **WHEN** наставник собирает повестку
- **THEN** в ней разделы по стажёрам; старые вопросы не попадают
- Проверяется: `ai/tests/test_proactive.py::test_mentor_agenda`
- Проверяется: `ai/tests/test_proactive.py::test_overdue_and_agenda_templates`
- Проверяется: `frontend/tests/mentor.test.js — «повестка по кнопке»`

### Requirement: Без дублей и только себе
Уведомление ИИ-крона ДОЛЖНО (MUST) записываться только самому пользователю, только типов ai.*, и с once_per_day не дублироваться за день.

#### Scenario: Повторный запуск крона
- **WHEN** задание запускается второй раз в тот же день
- **THEN** второе уведомление не создаётся; чужой тип или пустой текст — 400
- Проверяется: `main_test.go::TestAINotifications`
- Проверяется: `ai/tests/test_proactive.py::test_run_job_counts_and_targets`

### Requirement: Расписание и внешний запуск
Задания ДОЛЖНЫ (MUST) запускаться по расписанию (дайджест по будням, просрочки ежедневно, повестка в заданные дни) и по POST /proactive/run/{job} только с верным X-Cron-Token.

#### Scenario: Расписание
- **WHEN** наступило время задания
- **THEN** запускаются только задания, которым пора и которые сегодня не запускались; сбой задания не останавливает планировщик
- Проверяется: `ai/tests/test_proactive.py::test_schedule_due_jobs`
- Проверяется: `ai/tests/test_proactive.py::test_scheduler_loop_runs_due_job_once`

#### Scenario: Запуск без токена
- **WHEN** нет токена или он неверный
- **THEN** сервис отвечает 403
- Проверяется: `ai/tests/test_proactive.py::test_run_endpoint_requires_token`

#### Scenario: Кнопки в интерфейсе
- **WHEN** стажёр обновляет дайджест, наставник собирает повестку
- **THEN** запрос идёт от их имени, другой роли — 403
- Проверяется: `ai/tests/test_proactive.py::test_digest_and_agenda_endpoints`
- Проверяется: `frontend/tests/intern.test.js — «обновить дайджест…»`
