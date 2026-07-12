package llmproxy

import (
	"database/sql"
	"fmt"
	"strings"
)

// RecordUsage inserts a single API request usage record.
func (s *Store) RecordUsage(u TokenUsage) error {
	_, err := s.db.Exec(
		`INSERT INTO usage (id, sandbox_id, workspace_id, provider, model, message_id,
			input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens,
			streaming, duration, ttft, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
		u.ID, u.SandboxID, u.WorkspaceID, u.Provider, u.Model,
		nullIfEmpty(u.MessageID), u.InputTokens, u.OutputTokens,
		u.CacheCreationInputTokens, u.CacheReadInputTokens,
		u.Streaming, u.Duration, u.TTFT, u.CreatedAt,
	)
	if err != nil {
		return fmt.Errorf("record usage: %w", err)
	}
	return nil
}

// QueryUsage returns aggregated usage grouped by provider and model.
func (s *Store) QueryUsage(opts QueryOpts) ([]UsageSummary, error) {
	var conditions []string
	var args []interface{}
	argN := 1

	if opts.WorkspaceID != "" {
		conditions = append(conditions, fmt.Sprintf("workspace_id = $%d", argN))
		args = append(args, opts.WorkspaceID)
		argN++
	}
	if opts.SandboxID != "" {
		conditions = append(conditions, fmt.Sprintf("sandbox_id = $%d", argN))
		args = append(args, opts.SandboxID)
		argN++
	}
	if !opts.Since.IsZero() {
		conditions = append(conditions, fmt.Sprintf("created_at >= $%d", argN))
		args = append(args, opts.Since)
		argN++
	}

	where := ""
	if len(conditions) > 0 {
		where = "WHERE " + strings.Join(conditions, " AND ")
	}

	query := fmt.Sprintf(`
		SELECT provider, model,
			COALESCE(SUM(input_tokens), 0),
			COALESCE(SUM(output_tokens), 0),
			COALESCE(SUM(cache_creation_input_tokens), 0),
			COALESCE(SUM(cache_read_input_tokens), 0),
			COUNT(*)
		FROM usage %s
		GROUP BY provider, model
		ORDER BY provider, model`, where)

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("query usage: %w", err)
	}
	defer rows.Close()

	var results []UsageSummary
	for rows.Next() {
		var u UsageSummary
		if err := rows.Scan(&u.Provider, &u.Model, &u.InputTokens, &u.OutputTokens,
			&u.CacheCreationInputTokens, &u.CacheReadInputTokens, &u.RequestCount); err != nil {
			return nil, fmt.Errorf("scan usage: %w", err)
		}
		results = append(results, u)
	}
	return results, rows.Err()
}

func nullIfEmpty(s string) interface{} {
	if s == "" {
		return nil
	}
	return s
}

// GetWorkspaceQuota returns the quota override for a workspace, or nil if none exists.
func (s *Store) GetWorkspaceQuota(workspaceID string) (*WorkspaceQuota, error) {
	q := &WorkspaceQuota{}
	err := s.db.QueryRow(
		`SELECT workspace_id, max_rpd, updated_at FROM workspace_quotas WHERE workspace_id = $1`,
		workspaceID,
	).Scan(&q.WorkspaceID, &q.MaxRPD, &q.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get workspace quota: %w", err)
	}
	return q, nil
}

// SetWorkspaceQuota upserts the quota override for a workspace.
func (s *Store) SetWorkspaceQuota(workspaceID string, maxRPD *int) error {
	_, err := s.db.Exec(
		`INSERT INTO workspace_quotas (workspace_id, max_rpd, updated_at)
		 VALUES ($1, $2, NOW())
		 ON CONFLICT (workspace_id) DO UPDATE SET
		   max_rpd = EXCLUDED.max_rpd,
		   updated_at = NOW()`,
		workspaceID, maxRPD,
	)
	if err != nil {
		return fmt.Errorf("set workspace quota: %w", err)
	}
	return nil
}

// DeleteWorkspaceQuota removes the quota override for a workspace.
func (s *Store) DeleteWorkspaceQuota(workspaceID string) error {
	_, err := s.db.Exec(`DELETE FROM workspace_quotas WHERE workspace_id = $1`, workspaceID)
	if err != nil {
		return fmt.Errorf("delete workspace quota: %w", err)
	}
	return nil
}

// CountTodayRequests returns the number of LLM API requests for a workspace since the start of today (UTC).
func (s *Store) CountTodayRequests(workspaceID string) (int64, error) {
	var count int64
	err := s.db.QueryRow(
		`SELECT COUNT(*) FROM usage WHERE workspace_id = $1 AND created_at >= date_trunc('day', NOW())`,
		workspaceID,
	).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("count today requests: %w", err)
	}
	return count, nil
}
