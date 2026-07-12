ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ;

UPDATE users
SET status = 'active'
WHERE status IS NULL OR status = '';

CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
