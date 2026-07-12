package llmproxy

import "time"

// SandboxInfo is returned by the agentserver token validation API.
type SandboxInfo struct {
	ID                     string `json:"sandbox_id"`
	WorkspaceID            string `json:"workspace_id"`
	Status                 string `json:"status"`
	ModelserverUpstreamURL string `json:"modelserver_upstream_url,omitempty"`
}

// TokenUsage records a single LLM API request's token usage.
type TokenUsage struct {
	ID                       string    `json:"id"`
	SandboxID                string    `json:"sandbox_id"`
	WorkspaceID              string    `json:"workspace_id"`
	Provider                 string    `json:"provider"`
	Model                    string    `json:"model"`
	MessageID                string    `json:"message_id,omitempty"`
	InputTokens              int64     `json:"input_tokens"`
	OutputTokens             int64     `json:"output_tokens"`
	CacheCreationInputTokens int64     `json:"cache_creation_input_tokens"`
	CacheReadInputTokens     int64     `json:"cache_read_input_tokens"`
	Streaming                bool      `json:"streaming"`
	Duration                 int64     `json:"duration"`
	TTFT                     int64     `json:"ttft"`
	CreatedAt                time.Time `json:"created_at"`
}

// UsageSummary is an aggregated usage row grouped by provider+model.
type UsageSummary struct {
	Provider                 string `json:"provider"`
	Model                    string `json:"model"`
	InputTokens              int64  `json:"input_tokens"`
	OutputTokens             int64  `json:"output_tokens"`
	CacheCreationInputTokens int64  `json:"cache_creation_input_tokens"`
	CacheReadInputTokens     int64  `json:"cache_read_input_tokens"`
	RequestCount             int64  `json:"request_count"`
}

// QueryOpts filters for usage queries.
type QueryOpts struct {
	WorkspaceID string
	SandboxID   string
	Since       time.Time
	Limit       int
	Offset      int
}

// WorkspaceQuota holds per-workspace quota overrides stored in the llmproxy DB.
type WorkspaceQuota struct {
	WorkspaceID string    `json:"workspace_id"`
	MaxRPD      *int      `json:"max_rpd"`
	UpdatedAt   time.Time `json:"updated_at"`
}
