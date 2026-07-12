CREATE TABLE IF NOT EXISTS user_skill_enrollments (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    skill_id     TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
    enabled      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_skill_enrollments_global
    ON user_skill_enrollments(user_id, skill_id)
    WHERE workspace_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_skill_enrollments_workspace
    ON user_skill_enrollments(user_id, skill_id, workspace_id)
    WHERE workspace_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_skill_enrollments_user_enabled
    ON user_skill_enrollments(user_id, enabled, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_skill_enrollments_skill
    ON user_skill_enrollments(skill_id, enabled);
