ALTER TABLE workspace_llm_config
    ADD COLUMN IF NOT EXISTS sources JSONB NOT NULL DEFAULT '[]';

UPDATE workspace_llm_config
SET sources = jsonb_build_array(
    jsonb_build_object(
        'id', 'default',
        'name', '默认模型源',
        'base_url', base_url,
        'api_key', api_key,
        'models', COALESCE(models, '[]'::jsonb)
    )
)
WHERE (sources IS NULL OR sources = '[]'::jsonb)
  AND COALESCE(TRIM(base_url), '') <> '';
