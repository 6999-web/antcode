ALTER TABLE sandbox_nodes
    ADD COLUMN IF NOT EXISTS health_state TEXT NOT NULL DEFAULT 'online',
    ADD COLUMN IF NOT EXISTS last_probe_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_proxy_ok_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS last_runtime_ok_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0;

UPDATE sandbox_nodes
SET health_state = CASE
    WHEN status IN ('offline', 'draining') THEN status
    WHEN status = 'unknown' THEN 'degraded'
    ELSE 'online'
END
WHERE health_state IS NULL OR health_state = '';

CREATE INDEX IF NOT EXISTS idx_sandbox_nodes_health_state ON sandbox_nodes(health_state);
CREATE INDEX IF NOT EXISTS idx_sandbox_nodes_last_probe_at ON sandbox_nodes(last_probe_at);

