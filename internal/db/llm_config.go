package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type LLMModelLimit struct {
	Context int `json:"context,omitempty"`
	Output  int `json:"output,omitempty"`
}

type LLMModelModalities struct {
	Input  []string `json:"input,omitempty"`
	Output []string `json:"output,omitempty"`
}

type LLMModelInterleaved struct {
	Field string `json:"field,omitempty"`
}

type LLMModel struct {
	ID          string                `json:"id"`
	Name        string                `json:"name"`
	Type        string                `json:"type,omitempty"`
	Category    string                `json:"category,omitempty"`
	ToolCall    *bool                 `json:"tool_call,omitempty"`
	Temperature *bool                 `json:"temperature,omitempty"`
	Reasoning   *bool                 `json:"reasoning,omitempty"`
	Interleaved *LLMModelInterleaved  `json:"interleaved,omitempty"`
	Attachment  *bool                 `json:"attachment,omitempty"`
	Modalities  *LLMModelModalities   `json:"modalities,omitempty"`
	Limit       *LLMModelLimit        `json:"limit,omitempty"`
}

type LLMSource struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"`
	BaseURL   string     `json:"base_url"`
	APIKey    string     `json:"api_key"`
	Enabled   *bool      `json:"enabled,omitempty"`
	Collapsed *bool      `json:"collapsed,omitempty"`
	Models    []LLMModel `json:"models"`
}

type WorkspaceLLMConfig struct {
	WorkspaceID string
	BaseURL     string
	APIKey      string
	Models      []LLMModel
	Sources     []LLMSource
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

func DefaultLLMSource(baseURL, apiKey string, models []LLMModel) LLMSource {
	return LLMSource{
		ID:      "default",
		Name:    "默认模型源",
		BaseURL: baseURL,
		APIKey:  apiKey,
		Models:  models,
	}
}

func (db *DB) GetWorkspaceLLMConfig(workspaceID string) (*WorkspaceLLMConfig, error) {
	c := &WorkspaceLLMConfig{}
	var modelsJSON []byte
	var sourcesJSON []byte
	err := db.QueryRow(
		`SELECT workspace_id, base_url, api_key, models, sources, created_at, updated_at
		 FROM workspace_llm_config WHERE workspace_id = $1`,
		workspaceID,
	).Scan(&c.WorkspaceID, &c.BaseURL, &c.APIKey, &modelsJSON, &sourcesJSON, &c.CreatedAt, &c.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get workspace llm config: %w", err)
	}
	if err := json.Unmarshal(modelsJSON, &c.Models); err != nil {
		return nil, fmt.Errorf("get workspace llm config: unmarshal models: %w", err)
	}
	if len(sourcesJSON) > 0 {
		if err := json.Unmarshal(sourcesJSON, &c.Sources); err != nil {
			return nil, fmt.Errorf("get workspace llm config: unmarshal sources: %w", err)
		}
	}
	if len(c.Sources) == 0 && c.BaseURL != "" {
		c.Sources = []LLMSource{DefaultLLMSource(c.BaseURL, c.APIKey, c.Models)}
	}
	return c, nil
}

func (db *DB) SetWorkspaceLLMConfig(workspaceID, baseURL, apiKey string, models []LLMModel, sources []LLMSource) error {
	modelsJSON, err := json.Marshal(models)
	if err != nil {
		return fmt.Errorf("set workspace llm config: marshal models: %w", err)
	}
	sourcesJSON, err := json.Marshal(sources)
	if err != nil {
		return fmt.Errorf("set workspace llm config: marshal sources: %w", err)
	}
	_, err = db.Exec(
		`INSERT INTO workspace_llm_config (workspace_id, base_url, api_key, models, sources, updated_at)
		 VALUES ($1, $2, $3, $4, $5, NOW())
		 ON CONFLICT (workspace_id) DO UPDATE SET
		   base_url = EXCLUDED.base_url,
		   api_key = EXCLUDED.api_key,
		   models = EXCLUDED.models,
		   sources = EXCLUDED.sources,
		   updated_at = NOW()`,
		workspaceID, baseURL, apiKey, modelsJSON, sourcesJSON,
	)
	if err != nil {
		return fmt.Errorf("set workspace llm config: %w", err)
	}
	return nil
}

func (db *DB) DeleteWorkspaceLLMConfig(workspaceID string) error {
	_, err := db.Exec("DELETE FROM workspace_llm_config WHERE workspace_id = $1", workspaceID)
	if err != nil {
		return fmt.Errorf("delete workspace llm config: %w", err)
	}
	return nil
}
