ALTER TABLE workspace_quotas
    ADD COLUMN IF NOT EXISTS runtime_profile TEXT,
    ADD COLUMN IF NOT EXISTS deps_pack_ids TEXT[],
    ADD COLUMN IF NOT EXISTS optional_tools TEXT[];
