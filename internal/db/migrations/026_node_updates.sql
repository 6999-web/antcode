ALTER TABLE sandbox_nodes ADD COLUMN IF NOT EXISTS current_version TEXT NOT NULL DEFAULT '';
ALTER TABLE sandbox_nodes ADD COLUMN IF NOT EXISTS previous_version TEXT NOT NULL DEFAULT '';
ALTER TABLE sandbox_nodes ADD COLUMN IF NOT EXISTS update_status TEXT NOT NULL DEFAULT '';
ALTER TABLE sandbox_nodes ADD COLUMN IF NOT EXISTS last_update_at TIMESTAMPTZ;
ALTER TABLE sandbox_nodes ADD COLUMN IF NOT EXISTS last_update_error TEXT NOT NULL DEFAULT '';
ALTER TABLE sandbox_nodes ADD COLUMN IF NOT EXISTS image_manifest JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS system_releases (
    id             TEXT PRIMARY KEY,
    version        TEXT NOT NULL,
    release_type   TEXT NOT NULL DEFAULT 'node',
    file_path      TEXT NOT NULL,
    sha256         TEXT NOT NULL,
    size_bytes     BIGINT NOT NULL DEFAULT 0,
    manifest       JSONB NOT NULL DEFAULT '{}'::jsonb,
    status         TEXT NOT NULL DEFAULT 'ready',
    created_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_system_releases_type_created
    ON system_releases(release_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_releases_status
    ON system_releases(status);

CREATE TABLE IF NOT EXISTS node_update_jobs (
    id              TEXT PRIMARY KEY,
    release_id      TEXT NOT NULL REFERENCES system_releases(id) ON DELETE CASCADE,
    status          TEXT NOT NULL DEFAULT 'pending',
    strategy        JSONB NOT NULL DEFAULT '{}'::jsonb,
    target_count    INTEGER NOT NULL DEFAULT 0,
    success_count   INTEGER NOT NULL DEFAULT 0,
    failed_count    INTEGER NOT NULL DEFAULT 0,
    skipped_count   INTEGER NOT NULL DEFAULT 0,
    force           BOOLEAN NOT NULL DEFAULT FALSE,
    created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at      TIMESTAMPTZ,
    completed_at    TIMESTAMPTZ,
    last_error      TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_node_update_jobs_status_created
    ON node_update_jobs(status, created_at DESC);

CREATE TABLE IF NOT EXISTS node_update_job_items (
    id                TEXT PRIMARY KEY,
    job_id            TEXT NOT NULL REFERENCES node_update_jobs(id) ON DELETE CASCADE,
    node_id           TEXT NOT NULL REFERENCES sandbox_nodes(id) ON DELETE CASCADE,
    batch_index       INTEGER NOT NULL DEFAULT 0,
    status            TEXT NOT NULL DEFAULT 'pending',
    previous_version  TEXT NOT NULL DEFAULT '',
    target_version    TEXT NOT NULL DEFAULT '',
    log_text          TEXT NOT NULL DEFAULT '',
    error             TEXT NOT NULL DEFAULT '',
    started_at        TIMESTAMPTZ,
    completed_at      TIMESTAMPTZ,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_node_update_job_items_job
    ON node_update_job_items(job_id, batch_index, node_id);
CREATE INDEX IF NOT EXISTS idx_node_update_job_items_node
    ON node_update_job_items(node_id, updated_at DESC);
