CREATE TYPE user_role AS ENUM ('intern', 'mentor', 'lead', 'hr_bp');

CREATE TABLE users (
    id          VARCHAR(50) PRIMARY KEY,
    name        VARCHAR(200) NOT NULL,
    role        user_role NOT NULL,
    team        VARCHAR(100) NOT NULL,
    track       VARCHAR(100) NOT NULL DEFAULT 'all',
    mentor_id   VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    lead_id     VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    hr_bp_id    VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    start_date  DATE
);

CREATE TABLE tracks (
    id          VARCHAR(50) PRIMARY KEY,
    name        VARCHAR(200) NOT NULL,
    family      VARCHAR(100),
    duration    VARCHAR(50),
    stack       JSONB,
    access      JSONB,
    goals       JSONB,
    equator     TEXT
);

CREATE TABLE task_templates (
    id          VARCHAR(50) PRIMARY KEY,
    role        VARCHAR(20) NOT NULL,
    title       TEXT NOT NULL,
    subtasks    JSONB DEFAULT '[]',
    when_stage  VARCHAR(20) NOT NULL,
    "order"     INT NOT NULL DEFAULT 1,
    category    VARCHAR(50) NOT NULL
);

CREATE TYPE task_status AS ENUM ('pending', 'done_by_intern', 'confirmed', 'returned');

CREATE TABLE tasks (
    id           VARCHAR(50) PRIMARY KEY,
    user_id      VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    intern_id    VARCHAR(50) REFERENCES users(id) ON DELETE CASCADE,
    title        TEXT NOT NULL,
    subtasks     JSONB DEFAULT '[]',
    when_stage   VARCHAR(20) NOT NULL,
    "order"      INT NOT NULL DEFAULT 1,
    status       task_status NOT NULL DEFAULT 'pending',
    category     VARCHAR(50) NOT NULL DEFAULT 'learning',
    assigned_by  VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    confirmed_by VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_tasks_user ON tasks(user_id);
CREATE INDEX idx_tasks_intern ON tasks(intern_id);

CREATE TYPE request_status AS ENUM (
    'draft', 'submitted', 'mentor_confirmed', 'returned',
    'approved', 'rejected', 'issued'
);

CREATE TABLE absence_requests (
    id              VARCHAR(50) PRIMARY KEY,
    user_id         VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind            VARCHAR(20) NOT NULL,
    date_from       DATE NOT NULL,
    date_to         DATE NOT NULL,
    comment         TEXT,
    status          request_status NOT NULL DEFAULT 'draft',
    mentor_id       VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    approver_id     VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    approver_role   VARCHAR(50) NOT NULL DEFAULT 'lead',
    ticket          VARCHAR(50),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_absence_user ON absence_requests(user_id);

CREATE TABLE access_requests (
    id              VARCHAR(50) PRIMARY KEY,
    user_id         VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    system          VARCHAR(50) NOT NULL,
    level           VARCHAR(20) NOT NULL,
    reason          TEXT,
    status          request_status NOT NULL DEFAULT 'draft',
    mentor_id       VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    approver_id     VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    approver_role   VARCHAR(50) NOT NULL DEFAULT 'lead',
    ticket          VARCHAR(50),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_access_user ON access_requests(user_id);

CREATE TABLE request_history (
    id              BIGSERIAL PRIMARY KEY,
    request_id      VARCHAR(50) NOT NULL,
    request_kind    VARCHAR(20) NOT NULL,
    at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    by_user         VARCHAR(50),
    from_status     request_status,
    to_status       request_status NOT NULL,
    comment         TEXT
);

CREATE TABLE questions (
    id          VARCHAR(50) PRIMARY KEY,
    intern_id   VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mentor_id   VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text        TEXT NOT NULL,
    context     TEXT,
    answer      TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE meetings (
    id              VARCHAR(50) PRIMARY KEY,
    title           VARCHAR(300) NOT NULL,
    type            VARCHAR(50) NOT NULL,
    organizer_id    VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    participant_id  VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    starts_at       TIMESTAMPTZ NOT NULL
);

CREATE TABLE meeting_notes (
    id          VARCHAR(50) PRIMARY KEY,
    meeting_id  VARCHAR(50) NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    author_id   VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content     TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE goals (
    id          VARCHAR(50) PRIMARY KEY,
    intern_id   VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    lead_id     VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    description TEXT,
    deadline    DATE,
    status      VARCHAR(20) NOT NULL DEFAULT 'on_track',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
    id          VARCHAR(50) PRIMARY KEY,
    user_id     VARCHAR(50) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type        VARCHAR(50) NOT NULL,
    text        TEXT NOT NULL,
    read        BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE events (
    id          BIGSERIAL PRIMARY KEY,
    at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    type        VARCHAR(50) NOT NULL,
    user_id     VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    text        TEXT
);

CREATE TABLE audit_log (
    id          BIGSERIAL PRIMARY KEY,
    at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_id    VARCHAR(50) REFERENCES users(id) ON DELETE SET NULL,
    action      VARCHAR(50) NOT NULL,
    entity_type VARCHAR(50),
    entity_id   VARCHAR(50),
    old_value   JSONB,
    new_value   JSONB
);

INSERT INTO users (id, name, role, team, track, mentor_id, lead_id, hr_bp_id, start_date) VALUES
('lead-1',   'Елена Волкова',     'lead',   'Payments', 'all',        NULL,       NULL,     NULL,     NULL),
('hr-1',     'Ольга Миронова',    'hr_bp',  'HR',       'all',        NULL,       NULL,     NULL,     NULL),
('mentor-1', 'Мария Кузнецова',   'mentor', 'Payments', 'all',        NULL,       'lead-1', NULL,     NULL),
('intern-1', 'Александр Смирнов', 'intern', 'Payments', 'backend-go', 'mentor-1', 'lead-1', 'hr-1',   '2026-11-04'),
('intern-2', 'Дарья Романова',    'intern', 'Payments', 'frontend',   'mentor-1', 'lead-1', 'hr-1',   '2026-11-06'),
('intern-3', 'Илья Беляев',       'intern', 'Payments', 'qa',         'mentor-1', 'lead-1', 'hr-1',   '2026-11-09');