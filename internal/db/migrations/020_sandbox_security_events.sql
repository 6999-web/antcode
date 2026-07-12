CREATE TABLE IF NOT EXISTS sandbox_security_events (
    id               BIGSERIAL PRIMARY KEY,
    workspace_id     TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
    sandbox_id       TEXT REFERENCES sandboxes(id) ON DELETE SET NULL,
    user_id          TEXT REFERENCES users(id) ON DELETE SET NULL,
    event_type       TEXT NOT NULL,
    severity         TEXT NOT NULL DEFAULT 'info',
    status           TEXT NOT NULL DEFAULT 'open',
    detector         TEXT NOT NULL DEFAULT '',
    dest_host        TEXT NOT NULL DEFAULT '',
    dest_ip          TEXT NOT NULL DEFAULT '',
    dest_port        INTEGER,
    protocol         TEXT NOT NULL DEFAULT '',
    connection_count INTEGER NOT NULL DEFAULT 0,
    bytes_sent       BIGINT NOT NULL DEFAULT 0,
    bytes_received   BIGINT NOT NULL DEFAULT 0,
    rule_name        TEXT NOT NULL DEFAULT '',
    detail_json      JSONB NOT NULL DEFAULT '{}',
    first_seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sandbox_security_events_created
    ON sandbox_security_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sandbox_security_events_sandbox
    ON sandbox_security_events(sandbox_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sandbox_security_events_workspace
    ON sandbox_security_events(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sandbox_security_events_user
    ON sandbox_security_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sandbox_security_events_type
    ON sandbox_security_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sandbox_security_events_severity
    ON sandbox_security_events(severity, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sandbox_security_events_status
    ON sandbox_security_events(status, created_at DESC);
