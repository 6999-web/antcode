CREATE TABLE IF NOT EXISTS session_archives (
    id                 TEXT PRIMARY KEY,
    user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id       TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
    sandbox_id         TEXT REFERENCES sandboxes(id) ON DELETE SET NULL,
    source_session_id  TEXT,
    archive_type       TEXT NOT NULL,
    title              TEXT NOT NULL DEFAULT '',
    summary            TEXT NOT NULL DEFAULT '',
    storage_path       TEXT NOT NULL DEFAULT '',
    content_markdown   TEXT NOT NULL DEFAULT '',
    metadata           JSONB NOT NULL DEFAULT '{}',
    status             TEXT NOT NULL DEFAULT 'pending',
    started_at         TIMESTAMPTZ,
    completed_at       TIMESTAMPTZ,
    error_message      TEXT NOT NULL DEFAULT '',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_session_archives_user_created
    ON session_archives(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_session_archives_workspace_created
    ON session_archives(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_session_archives_sandbox_created
    ON session_archives(sandbox_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_session_archives_status
    ON session_archives(status);

CREATE TABLE IF NOT EXISTS student_memories (
    id                 TEXT PRIMARY KEY,
    user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id       TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
    scope_key          TEXT NOT NULL DEFAULT '',
    memory_kind        TEXT NOT NULL,
    content_markdown   TEXT NOT NULL DEFAULT '',
    source_archive_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    version            INTEGER NOT NULL DEFAULT 1,
    metadata           JSONB NOT NULL DEFAULT '{}',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, scope_key, memory_kind)
);

CREATE INDEX IF NOT EXISTS idx_student_memories_user_kind
    ON student_memories(user_id, memory_kind, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_student_memories_workspace_kind
    ON student_memories(workspace_id, memory_kind, updated_at DESC);

CREATE TABLE IF NOT EXISTS skill_candidates (
    id                 TEXT PRIMARY KEY,
    user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id       TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
    title              TEXT NOT NULL,
    summary            TEXT NOT NULL DEFAULT '',
    content_markdown   TEXT NOT NULL DEFAULT '',
    source_archive_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    confidence_score   DOUBLE PRECISION NOT NULL DEFAULT 0,
    status             TEXT NOT NULL DEFAULT 'candidate',
    metadata           JSONB NOT NULL DEFAULT '{}',
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_skill_candidates_user_status
    ON skill_candidates(user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_skill_candidates_workspace_status
    ON skill_candidates(workspace_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS archive_jobs (
    id             TEXT PRIMARY KEY,
    sandbox_id     TEXT REFERENCES sandboxes(id) ON DELETE CASCADE,
    user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id   TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
    job_type       TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'pending',
    attempt_count  INTEGER NOT NULL DEFAULT 0,
    priority       INTEGER NOT NULL DEFAULT 0,
    payload        JSONB NOT NULL DEFAULT '{}',
    result         JSONB NOT NULL DEFAULT '{}',
    last_error     TEXT NOT NULL DEFAULT '',
    available_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at     TIMESTAMPTZ,
    completed_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_archive_jobs_status_available
    ON archive_jobs(status, available_at ASC, priority DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_archive_jobs_sandbox
    ON archive_jobs(sandbox_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_archive_jobs_user
    ON archive_jobs(user_id, created_at DESC);
