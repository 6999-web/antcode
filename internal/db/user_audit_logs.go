package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type UserAuditLog struct {
	ID           int64
	ActorUserID  sql.NullString
	ActorRole    string
	Action       string
	ResourceType string
	ResourceID   string
	WorkspaceID  sql.NullString
	SandboxID    sql.NullString
	TargetUserID sql.NullString
	RequestID    string
	SourceIP     string
	UserAgent    string
	DetailJSON   json.RawMessage
	CreatedAt    time.Time
}

const userAuditLogColumns = `id, actor_user_id, actor_role, action, resource_type, resource_id, workspace_id, sandbox_id, target_user_id, request_id, source_ip, user_agent, detail_json, created_at`

func scanUserAuditLog(scanner interface{ Scan(...interface{}) error }) (*UserAuditLog, error) {
	record := &UserAuditLog{}
	err := scanner.Scan(
		&record.ID,
		&record.ActorUserID,
		&record.ActorRole,
		&record.Action,
		&record.ResourceType,
		&record.ResourceID,
		&record.WorkspaceID,
		&record.SandboxID,
		&record.TargetUserID,
		&record.RequestID,
		&record.SourceIP,
		&record.UserAgent,
		&record.DetailJSON,
		&record.CreatedAt,
	)
	return record, err
}

func (db *DB) CreateUserAuditLog(logEntry *UserAuditLog) error {
	if logEntry == nil {
		return fmt.Errorf("create user audit log: log entry is nil")
	}
	logEntry.ActorRole = sanitizeUTF8String(logEntry.ActorRole)
	logEntry.Action = sanitizeUTF8String(logEntry.Action)
	logEntry.ResourceType = sanitizeUTF8String(logEntry.ResourceType)
	logEntry.ResourceID = sanitizeUTF8String(logEntry.ResourceID)
	logEntry.RequestID = sanitizeUTF8String(logEntry.RequestID)
	logEntry.SourceIP = sanitizeUTF8String(logEntry.SourceIP)
	logEntry.UserAgent = sanitizeUTF8String(logEntry.UserAgent)
	logEntry.DetailJSON = sanitizeJSONRawMessage(logEntry.DetailJSON)

	err := db.QueryRow(
		`INSERT INTO user_audit_logs
		 (actor_user_id, actor_role, action, resource_type, resource_id, workspace_id, sandbox_id, target_user_id, request_id, source_ip, user_agent, detail_json)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		 RETURNING id, created_at`,
		nullStringValue(logEntry.ActorUserID),
		logEntry.ActorRole,
		logEntry.Action,
		logEntry.ResourceType,
		logEntry.ResourceID,
		nullStringValue(logEntry.WorkspaceID),
		nullStringValue(logEntry.SandboxID),
		nullStringValue(logEntry.TargetUserID),
		logEntry.RequestID,
		logEntry.SourceIP,
		logEntry.UserAgent,
		logEntry.DetailJSON,
	).Scan(&logEntry.ID, &logEntry.CreatedAt)
	if err != nil {
		return fmt.Errorf("create user audit log: %w", err)
	}
	return nil
}

func (db *DB) ListUserAuditLogsAdmin(actorUserID, action, resourceType, workspaceID, sandboxID string, limit int) ([]*UserAuditLog, error) {
	query, args := buildAdminFilters(
		`SELECT `+userAuditLogColumns+` FROM user_audit_logs`,
		[]struct {
			enabled bool
			clause  string
			value   interface{}
		}{
			{enabled: actorUserID != "", clause: "actor_user_id = $%d", value: actorUserID},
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
		return nil, fmt.Errorf("list user audit logs admin: %w", err)
	}
	defer rows.Close()

	var out []*UserAuditLog
	for rows.Next() {
		record, err := scanUserAuditLog(rows)
		if err != nil {
			return nil, fmt.Errorf("scan user audit log admin: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}
