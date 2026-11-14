-- Петля знаний: ответ наставника, отмеченный «в базу знаний», попадает в RAG AI-buddy.
-- Миграция идемпотентна и применяется при каждом старте, в том числе к уже созданной базе.
ALTER TABLE questions ADD COLUMN IF NOT EXISTS add_to_kb BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS answered_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS questions_kb ON questions (add_to_kb) WHERE add_to_kb;
