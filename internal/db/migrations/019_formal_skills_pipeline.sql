CREATE TABLE IF NOT EXISTS skills (
    id                  TEXT PRIMARY KEY,
    user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id        TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
    scope_type          TEXT NOT NULL DEFAULT 'user',
    scope_id            TEXT NOT NULL DEFAULT '',
    skill_key           TEXT NOT NULL,
    title               TEXT NOT NULL,
    summary             TEXT NOT NULL DEFAULT '',
    content_markdown    TEXT NOT NULL DEFAULT '',
    status              TEXT NOT NULL DEFAULT 'draft',
    source_candidate_id TEXT REFERENCES skill_candidates(id) ON DELETE SET NULL,
    current_revision    INTEGER NOT NULL DEFAULT 1,
    metadata            JSONB NOT NULL DEFAULT '{}',
    created_by          TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at        TIMESTAMPTZ,
    UNIQUE (scope_type, scope_id, skill_key)
);

CREATE INDEX IF NOT EXISTS idx_skills_user_status
    ON skills(user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_skills_workspace_status
    ON skills(workspace_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_skills_source_candidate
    ON skills(source_candidate_id);

CREATE TABLE IF NOT EXISTS skill_revisions (
    id               TEXT PRIMARY KEY,
    skill_id         TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    revision_no      INTEGER NOT NULL,
    title            TEXT NOT NULL,
    summary          TEXT NOT NULL DEFAULT '',
    content_markdown TEXT NOT NULL DEFAULT '',
    change_reason    TEXT NOT NULL DEFAULT '',
    editor_user_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
    metadata         JSONB NOT NULL DEFAULT '{}',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (skill_id, revision_no)
);

CREATE INDEX IF NOT EXISTS idx_skill_revisions_skill_created
    ON skill_revisions(skill_id, created_at DESC);

CREATE TABLE IF NOT EXISTS skill_publications (
    id             TEXT PRIMARY KEY,
    skill_id       TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
    target_type    TEXT NOT NULL,
    target_id      TEXT NOT NULL DEFAULT '',
    injection_mode TEXT NOT NULL DEFAULT 'auto',
    status         TEXT NOT NULL DEFAULT 'active',
    published_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
    published_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    disabled_at    TIMESTAMPTZ,
    metadata       JSONB NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_skill_publications_skill_status
    ON skill_publications(skill_id, status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_skill_publications_target
    ON skill_publications(target_type, target_id, published_at DESC);

ALTER TABLE skill_candidates
    ADD COLUMN IF NOT EXISTS promoted_skill_id TEXT REFERENCES skills(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_skill_candidates_promoted_skill
    ON skill_candidates(promoted_skill_id);
