# knowledge-base Specification

## Purpose
База знаний AI-buddy (RAG): документы, треки и чек-лист Авито, нарезанные на фрагменты с метками направления, роли, команды и источника; гибридный поиск с фильтром прав в SQL.

## Requirements

### Requirement: Фильтр прав до поиска
Поиск ДОЛЖЕН (MUST) брать роль, направление и команду из бэкенда (GET /me), а не из запроса, и применять фильтр прав в SQL до векторного и полнотекстового поиска.

#### Scenario: Подделанная роль
- **WHEN** клиент передаёт role=lead от имени стажёра
- **THEN** поиск всё равно идёт с правами стажёра
- Проверяется: `ai/tests/test_search.py::test_backend_profile_used_and_forged_role_ignored`
- Проверяется: `ai/tests/test_search.py::test_sql_permissions`

#### Scenario: Закрытые документы
- **WHEN** стажёр ищет по словам из документа для наставников
- **THEN** документ не находится; наставник его находит
- Проверяется: `ai/tests/test_pg_integration.py::test_real_pgvector_role_and_track_filtering`

### Requirement: Гибридный поиск
Поиск ДОЛЖЕН (MUST) объединять векторный (pgvector) и полнотекстовый (русский словарь) топ-10 через RRF и возвращать топ-5 с источником.

#### Scenario: Пустой результат и смена модели
- **WHEN** ничего не найдено или модель эмбеддингов сменилась
- **THEN** возвращается пустой список либо ошибка с требованием переиндексации
- Проверяется: `ai/tests/test_search.py::test_not_found_empty_and_mismatched_model`
- Проверяется: `ai/tests/test_indexer.py::test_changed_embeddings_require_rebuild`

### Requirement: Индексация без дублей
Переиндексация ДОЛЖНА (MUST) заменять фрагменты атомарно и не создавать дублей.

#### Scenario: Два прогона подряд
- **WHEN** индексатор запускается дважды
- **THEN** число фрагментов не меняется
- Проверяется: `ai/tests/test_indexer.py::test_reindex_twice_has_no_duplicates`
- Проверяется: `ai/tests/test_indexer.py::test_real_corpus_no_duplicate_ids`

### Requirement: Качество поиска
На контрольных вопросах нужный документ ДОЛЖЕН (MUST) находиться в топ-5 не менее чем в 13 случаях из 15.

#### Scenario: Оценка recall@5
- **WHEN** запускается python -m app.rag.eval на 15 вопросах
- **THEN** считается recall@5 и признак выполнения порога
- Проверяется: `ai/tests/test_eval.py::test_eval_accepts_15_cases_and_scoring`
