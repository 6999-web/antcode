CREATE TABLE IF NOT EXISTS external_skill_sources (
    id               TEXT PRIMARY KEY,
    scope_type       TEXT NOT NULL,
    scope_id         TEXT NOT NULL DEFAULT '',
    name             TEXT NOT NULL,
    source_type      TEXT NOT NULL,
    source_ref       TEXT NOT NULL DEFAULT '',
    branch_or_tag    TEXT NOT NULL DEFAULT '',
    trust_level      TEXT NOT NULL DEFAULT 'untrusted',
    sync_mode        TEXT NOT NULL DEFAULT 'manual',
    last_synced_at   TIMESTAMPTZ,
    last_sync_status TEXT NOT NULL DEFAULT '',
    last_error       TEXT NOT NULL DEFAULT '',
    metadata         JSONB NOT NULL DEFAULT '{}',
    created_by       TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_external_skill_sources_scope
    ON external_skill_sources(scope_type, scope_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_external_skill_sources_source_type
    ON external_skill_sources(source_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_external_skill_sources_trust_level
    ON external_skill_sources(trust_level, created_at DESC);

CREATE TABLE IF NOT EXISTS user_audit_logs (
    id             BIGSERIAL PRIMARY KEY,
    actor_user_id  TEXT REFERENCES users(id) ON DELETE SET NULL,
    actor_role     TEXT NOT NULL DEFAULT '',
    action         TEXT NOT NULL,
    resource_type  TEXT NOT NULL DEFAULT '',
    resource_id    TEXT NOT NULL DEFAULT '',
    workspace_id   TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
    sandbox_id     TEXT REFERENCES sandboxes(id) ON DELETE SET NULL,
    target_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    request_id     TEXT NOT NULL DEFAULT '',
    source_ip      TEXT NOT NULL DEFAULT '',
    user_agent     TEXT NOT NULL DEFAULT '',
    detail_json    JSONB NOT NULL DEFAULT '{}',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_audit_logs_created
    ON user_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_audit_logs_actor
    ON user_audit_logs(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_audit_logs_resource
    ON user_audit_logs(resource_type, resource_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_audit_logs_workspace
    ON user_audit_logs(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_audit_logs_sandbox
    ON user_audit_logs(sandbox_id, created_at DESC);
