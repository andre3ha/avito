# knowledge-loop Specification

## Purpose
Петля знаний: ответ наставника с отметкой «в базу знаний» становится фрагментом RAG, и следующий стажёр команды получает его сразу, со ссылкой на наставника.

## Requirements

### Requirement: Явное согласие наставника
Ответ ДОЛЖЕН (MUST) попадать в базу знаний только с отметкой add_to_kb; без отметки он виден только спросившему стажёру.

#### Scenario: С галочкой и без
- **WHEN** наставник отвечает на два вопроса — с отметкой и без
- **THEN** через GET /kb/mentor-answers команде отдаётся только первый
- Проверяется: `main_test.go::TestMentorAnswerToKnowledgeBase`
- Проверяется: `frontend/tests/mentor.test.js — «вопросы: ответ в базу знаний по умолчанию, без галочки — только стажёру»`

### Requirement: Без личных подробностей
В базу знаний НЕ ДОЛЖЕН (MUST NOT) попадать контекст вопроса — только текст вопроса и ответ.

#### Scenario: Контекст с личными данными
- **WHEN** у вопроса есть контекст
- **THEN** ответ для базы знаний его не содержит
- Проверяется: `main_test.go::TestMentorAnswerToKnowledgeBase`

### Requirement: Видимость в пределах команды
Ответ ДОЛЖЕН (MUST) находиться только стажёрами и наставниками своей команды (руководитель и HR BP видят все).

#### Scenario: Ответ чужой команды
- **WHEN** стажёр Payments ищет по словам из ответа другой команды
- **THEN** ответ не находится; стажёр той команды и руководитель его находят
- Проверяется: `ai/tests/test_mentor_answers.py::test_real_pgvector_mentor_answers_are_team_scoped`
- Проверяется: `ai/tests/test_mentor_answers.py::test_team_filter_in_access_sql`

### Requirement: Ленивая синхронизация
Перед поиском агент ДОЛЖЕН (MUST) досчитывать эмбеддинги только новых или изменённых ответов; сбой бэкенда или базы НЕ ДОЛЖЕН (MUST NOT) ломать поиск.

#### Scenario: Новые и неизменённые ответы
- **WHEN** в индексе уже есть часть ответов
- **THEN** эмбеддинги считаются только для новых и изменённых
- Проверяется: `ai/tests/test_mentor_answers.py::test_sync_embeds_only_new_or_changed_answers`
- Проверяется: `ai/tests/test_mentor_answers.py::test_search_syncs_mentor_answers_before_searching`

#### Scenario: Сбой синхронизации
- **WHEN** бэкенд или база недоступны
- **THEN** поиск идёт по основной базе знаний
- Проверяется: `ai/tests/test_mentor_answers.py::test_search_survives_backend_and_sync_failures`

### Requirement: Ссылка на наставника и метрика
Фрагмент ДОЛЖЕН (MUST) подписываться «ответ наставника, имя, дата»; когда он найден, пишется событие kb.mentor_answer_found для счётчика на главной наставника.

#### Scenario: Ответ найден другим стажёром
- **WHEN** поиск вернул фрагмент с меткой M
- **THEN** агент пишет событие, а наставник видит счётчик «раз AI-buddy нашёл их»
- Проверяется: `ai/tests/test_mentor_answers.py::test_answer_chunk_is_visible_to_whole_team_and_cites_mentor`
- Проверяется: `ai/tests/test_mentor_answers.py::test_agent_logs_metric_when_mentor_answer_found`
- Проверяется: `frontend/tests/mentor.test.js — «главная: стажёры, счётчики, повестка 1:1, база знаний команды, лента событий»`
