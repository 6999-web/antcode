CREATE TABLE IF NOT EXISTS user_activity_logs (
    id             BIGSERIAL PRIMARY KEY,
    user_id        TEXT REFERENCES users(id) ON DELETE SET NULL,
    action         TEXT NOT NULL,
    resource_type  TEXT NOT NULL DEFAULT '',
    resource_id    TEXT NOT NULL DEFAULT '',
    workspace_id   TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
    sandbox_id     TEXT REFERENCES sandboxes(id) ON DELETE SET NULL,
    source_ip      TEXT NOT NULL DEFAULT '',
    user_agent     TEXT NOT NULL DEFAULT '',
    summary        TEXT NOT NULL DEFAULT '',
    detail_json    JSONB NOT NULL DEFAULT '{}',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_activity_logs_created
    ON user_activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_activity_logs_user
    ON user_activity_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_activity_logs_workspace
    ON user_activity_logs(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_activity_logs_sandbox
    ON user_activity_logs(sandbox_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_activity_logs_action
    ON user_activity_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_activity_logs_resource
    ON user_activity_logs(resource_type, resource_id, created_at DESC);
