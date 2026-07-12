CREATE TABLE IF NOT EXISTS multi_agent_runs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    sandbox_id TEXT NOT NULL,
    parent_session_id TEXT NOT NULL,
    directory TEXT NOT NULL,
    goal TEXT NOT NULL,
    model JSONB NOT NULL DEFAULT '{}'::jsonb,
    agent TEXT NOT NULL DEFAULT 'build',
    status TEXT NOT NULL DEFAULT 'queued',
    phase TEXT NOT NULL DEFAULT 'queued',
    low_token_remaining_threshold INTEGER NOT NULL DEFAULT 12000,
    cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
    result TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_multi_agent_runs_sandbox_created
    ON multi_agent_runs(sandbox_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_multi_agent_runs_active
    ON multi_agent_runs(status, updated_at ASC)
    WHERE status IN ('queued', 'running');

CREATE TABLE IF NOT EXISTS multi_agent_tasks (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES multi_agent_runs(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    phase INTEGER NOT NULL,
    session_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    prompt TEXT NOT NULL,
    result TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    UNIQUE(run_id, role, phase)
);

CREATE INDEX IF NOT EXISTS idx_multi_agent_tasks_run_phase
    ON multi_agent_tasks(run_id, phase, created_at ASC);
