package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type SandboxSecurityEvent struct {
	ID              int64
	WorkspaceID     sql.NullString
	SandboxID       sql.NullString
	UserID          sql.NullString
	EventType       string
	Severity        string
	Status          string
	Detector        string
	DestHost        string
	DestIP          string
	DestPort        sql.NullInt64
	Protocol        string
	ConnectionCount int
	BytesSent       int64
	BytesReceived   int64
	RuleName        string
	DetailJSON      json.RawMessage
	FirstSeenAt     time.Time
	LastSeenAt      time.Time
	CreatedAt       time.Time
}

const sandboxSecurityEventColumns = `id, workspace_id, sandbox_id, user_id, event_type, severity, status, detector, dest_host, dest_ip, dest_port, protocol, connection_count, bytes_sent, bytes_received, rule_name, detail_json, first_seen_at, last_seen_at, created_at`

func scanSandboxSecurityEvent(scanner interface{ Scan(...interface{}) error }) (*SandboxSecurityEvent, error) {
	record := &SandboxSecurityEvent{}
	err := scanner.Scan(
		&record.ID,
		&record.WorkspaceID,
		&record.SandboxID,
		&record.UserID,
		&record.EventType,
		&record.Severity,
		&record.Status,
		&record.Detector,
		&record.DestHost,
		&record.DestIP,
		&record.DestPort,
		&record.Protocol,
		&record.ConnectionCount,
		&record.BytesSent,
		&record.BytesReceived,
		&record.RuleName,
		&record.DetailJSON,
		&record.FirstSeenAt,
		&record.LastSeenAt,
		&record.CreatedAt,
	)
	return record, err
}

func (db *DB) CreateSandboxSecurityEvent(event *SandboxSecurityEvent) error {
	if event == nil {
		return fmt.Errorf("create sandbox security event: event is nil")
	}
	event.EventType = sanitizeUTF8String(event.EventType)
	event.Severity = sanitizeUTF8String(defaultString(event.Severity, "info"))
	event.Status = sanitizeUTF8String(defaultString(event.Status, "open"))
	event.Detector = sanitizeUTF8String(event.Detector)
	event.DestHost = sanitizeUTF8String(event.DestHost)
	event.DestIP = sanitizeUTF8String(event.DestIP)
	event.Protocol = sanitizeUTF8String(event.Protocol)
	event.RuleName = sanitizeUTF8String(event.RuleName)
	event.DetailJSON = sanitizeJSONRawMessage(event.DetailJSON)

	err := db.QueryRow(
		`INSERT INTO sandbox_security_events
		 (workspace_id, sandbox_id, user_id, event_type, severity, status, detector, dest_host, dest_ip, dest_port, protocol, connection_count, bytes_sent, bytes_received, rule_name, detail_json, first_seen_at, last_seen_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, COALESCE($17, NOW()), COALESCE($18, NOW()))
		 RETURNING id, created_at`,
		nullStringValue(event.WorkspaceID),
		nullStringValue(event.SandboxID),
		nullStringValue(event.UserID),
		event.EventType,
		event.Severity,
		event.Status,
		event.Detector,
		event.DestHost,
		event.DestIP,
		nullInt64Value(event.DestPort),
		event.Protocol,
		event.ConnectionCount,
		event.BytesSent,
		event.BytesReceived,
		event.RuleName,
		event.DetailJSON,
		nullTimeValue(nullTimeFromTime(event.FirstSeenAt)),
		nullTimeValue(nullTimeFromTime(event.LastSeenAt)),
	).Scan(&event.ID, &event.CreatedAt)
	if err != nil {
		return fmt.Errorf("create sandbox security event: %w", err)
	}
	return nil
}

func (db *DB) ListSandboxSecurityEventsAdmin(userID, workspaceID, sandboxID, eventType, severity, status string, limit int) ([]*SandboxSecurityEvent, error) {
	query, args := buildAdminFilters(
		`SELECT `+sandboxSecurityEventColumns+` FROM sandbox_security_events`,
		[]struct {
			enabled bool
			clause  string
			value   interface{}
		}{
			{enabled: userID != "", clause: "user_id = $%d", value: userID},
			{enabled: workspaceID != "", clause: "workspace_id = $%d", value: workspaceID},
			{enabled: sandboxID != "", clause: "sandbox_id = $%d", value: sandboxID},
			{enabled: eventType != "", clause: "event_type = $%d", value: eventType},
			{enabled: severity != "", clause: "severity = $%d", value: severity},
			{enabled: status != "", clause: "status = $%d", value: status},
		},
		` ORDER BY created_at DESC LIMIT $%d`,
		limit,
	)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list sandbox security events admin: %w", err)
	}
	defer rows.Close()

	var out []*SandboxSecurityEvent
	for rows.Next() {
		record, err := scanSandboxSecurityEvent(rows)
		if err != nil {
			return nil, fmt.Errorf("scan sandbox security event admin: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func nullInt64Value(value sql.NullInt64) interface{} {
	if !value.Valid {
		return nil
	}
	return value.Int64
}
