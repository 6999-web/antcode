package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type UserActivityLog struct {
	ID           int64
	UserID       sql.NullString
	Action       string
	ResourceType string
	ResourceID   string
	WorkspaceID  sql.NullString
	SandboxID    sql.NullString
	SourceIP     string
	UserAgent    string
	Summary      string
	DetailJSON   json.RawMessage
	CreatedAt    time.Time
}

const userActivityLogColumns = `id, user_id, action, resource_type, resource_id, workspace_id, sandbox_id, source_ip, user_agent, summary, detail_json, created_at`

func scanUserActivityLog(scanner interface{ Scan(...interface{}) error }) (*UserActivityLog, error) {
	record := &UserActivityLog{}
	err := scanner.Scan(
		&record.ID,
		&record.UserID,
		&record.Action,
		&record.ResourceType,
		&record.ResourceID,
		&record.WorkspaceID,
		&record.SandboxID,
		&record.SourceIP,
		&record.UserAgent,
		&record.Summary,
		&record.DetailJSON,
		&record.CreatedAt,
	)
	return record, err
}

func (db *DB) CreateUserActivityLog(logEntry *UserActivityLog) error {
	if logEntry == nil {
		return fmt.Errorf("create user activity log: log entry is nil")
	}
	logEntry.Action = sanitizeUTF8String(logEntry.Action)
	logEntry.ResourceType = sanitizeUTF8String(logEntry.ResourceType)
	logEntry.ResourceID = sanitizeUTF8String(logEntry.ResourceID)
	logEntry.SourceIP = sanitizeUTF8String(logEntry.SourceIP)
	logEntry.UserAgent = sanitizeUTF8String(logEntry.UserAgent)
	logEntry.Summary = sanitizeUTF8String(logEntry.Summary)
	logEntry.DetailJSON = sanitizeJSONRawMessage(logEntry.DetailJSON)

	err := db.QueryRow(
		`INSERT INTO user_activity_logs
		 (user_id, action, resource_type, resource_id, workspace_id, sandbox_id, source_ip, user_agent, summary, detail_json)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		 RETURNING id, created_at`,
		nullStringValue(logEntry.UserID),
		logEntry.Action,
		logEntry.ResourceType,
		logEntry.ResourceID,
		nullStringValue(logEntry.WorkspaceID),
		nullStringValue(logEntry.SandboxID),
		logEntry.SourceIP,
		logEntry.UserAgent,
		logEntry.Summary,
		logEntry.DetailJSON,
	).Scan(&logEntry.ID, &logEntry.CreatedAt)
	if err != nil {
		return fmt.Errorf("create user activity log: %w", err)
	}
	return nil
}

func (db *DB) ListUserActivityLogsAdmin(userID, action, resourceType, workspaceID, sandboxID string, limit int) ([]*UserActivityLog, error) {
	query, args := buildAdminFilters(
		`SELECT `+userActivityLogColumns+` FROM user_activity_logs`,
		[]struct {
			enabled bool
			clause  string
			value   interface{}
		}{
			{enabled: userID != "", clause: "user_id = $%d", value: userID},
			{enabled: action != "", clause: "action = $%d", value: action},
			{enabled: resourceType != "", clause: "resource_type = $%d", value: resourceType},
			{enabled: workspaceID != "", clause: "workspace_id = $%d", value: workspaceID},
			{enabled: sandboxID != "", clause: "sandbox_id = $%d", value: sandboxID},
		},
		` ORDER BY created_at DESC LIMIT $%d`,
		limit,
	)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list user activity logs admin: %w", err)
	}
	defer rows.Close()

	var out []*UserActivityLog
	for rows.Next() {
		record, err := scanUserActivityLog(rows)
		if err != nil {
			return nil, fmt.Errorf("scan user activity log admin: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}
