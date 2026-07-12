-- Multi-server sandbox runtime nodes.

CREATE TABLE sandbox_nodes (
    id                 TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    base_url           TEXT,
    internal_url       TEXT,
    status             TEXT NOT NULL DEFAULT 'unknown',
    capacity_cpu       INTEGER,
    capacity_memory    BIGINT,
    used_cpu           INTEGER NOT NULL DEFAULT 0,
    used_memory        BIGINT NOT NULL DEFAULT 0,
    last_heartbeat_at  TIMESTAMPTZ,
    metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sandbox_nodes_status ON sandbox_nodes(status);
CREATE INDEX idx_sandbox_nodes_last_heartbeat_at ON sandbox_nodes(last_heartbeat_at);

INSERT INTO sandbox_nodes (id, name, status, last_heartbeat_at)
VALUES ('local', 'Local Docker', 'online', NOW())
ON CONFLICT (id) DO NOTHING;

ALTER TABLE sandboxes ADD COLUMN node_id TEXT REFERENCES sandbox_nodes(id) ON DELETE SET NULL;
ALTER TABLE sandboxes ADD COLUMN runtime_host TEXT;
ALTER TABLE sandboxes ADD COLUMN runtime_port INTEGER;
CREATE INDEX idx_sandboxes_node_id ON sandboxes(node_id);
