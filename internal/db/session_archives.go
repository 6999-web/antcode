package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type SessionArchive struct {
	ID              string
	UserID          string
	WorkspaceID     sql.NullString
	SandboxID       sql.NullString
	SourceSessionID sql.NullString
	ArchiveType     string
	Title           string
	Summary         string
	StoragePath     string
	ContentMarkdown string
	Metadata        json.RawMessage
	Status          string
	StartedAt       sql.NullTime
	CompletedAt     sql.NullTime
	ErrorMessage    string
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

const sessionArchiveColumns = `id, user_id, workspace_id, sandbox_id, source_session_id, archive_type, title, summary, storage_path, content_markdown, metadata, status, started_at, completed_at, error_message, created_at, updated_at`

func scanSessionArchive(scanner interface{ Scan(...interface{}) error }) (*SessionArchive, error) {
	record := &SessionArchive{}
	err := scanner.Scan(
		&record.ID,
		&record.UserID,
		&record.WorkspaceID,
		&record.SandboxID,
		&record.SourceSessionID,
		&record.ArchiveType,
		&record.Title,
		&record.Summary,
		&record.StoragePath,
		&record.ContentMarkdown,
		&record.Metadata,
		&record.Status,
		&record.StartedAt,
		&record.CompletedAt,
		&record.ErrorMessage,
		&record.CreatedAt,
		&record.UpdatedAt,
	)
	return record, err
}

func (db *DB) CreateSessionArchive(archive *SessionArchive) error {
	if archive == nil {
		return fmt.Errorf("create session archive: archive is nil")
	}
	archive.Title = sanitizeUTF8String(archive.Title)
	archive.Summary = sanitizeUTF8String(archive.Summary)
	archive.StoragePath = sanitizeUTF8String(archive.StoragePath)
	archive.ContentMarkdown = sanitizeUTF8String(archive.ContentMarkdown)
	archive.ErrorMessage = sanitizeUTF8String(archive.ErrorMessage)
	archive.Metadata = sanitizeJSONRawMessage(archive.Metadata)
	_, err := db.Exec(
		`INSERT INTO session_archives
		 (id, user_id, workspace_id, sandbox_id, source_session_id, archive_type, title, summary, storage_path, content_markdown, metadata, status, started_at, completed_at, error_message)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
		archive.ID,
		archive.UserID,
		nullStringValue(archive.WorkspaceID),
		nullStringValue(archive.SandboxID),
		nullStringValue(archive.SourceSessionID),
		archive.ArchiveType,
		archive.Title,
		archive.Summary,
		archive.StoragePath,
		archive.ContentMarkdown,
		archive.Metadata,
		defaultString(archive.Status, "pending"),
		nullTimeValue(archive.StartedAt),
		nullTimeValue(archive.CompletedAt),
		archive.ErrorMessage,
	)
	if err != nil {
		return fmt.Errorf("create session archive: %w", err)
	}
	return nil
}

func (db *DB) GetSessionArchive(id string) (*SessionArchive, error) {
	record, err := scanSessionArchive(db.QueryRow(
		`SELECT `+sessionArchiveColumns+` FROM session_archives WHERE id = $1`,
		id,
	))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get session archive: %w", err)
	}
	return record, nil
}

func (db *DB) ListSessionArchivesByUser(userID string, limit int) ([]*SessionArchive, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := db.Query(
		`SELECT `+sessionArchiveColumns+`
		 FROM session_archives
		 WHERE user_id = $1
		 ORDER BY created_at DESC
		 LIMIT $2`,
		userID, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list session archives by user: %w", err)
	}
	defer rows.Close()

	var out []*SessionArchive
	for rows.Next() {
		record, err := scanSessionArchive(rows)
		if err != nil {
			return nil, fmt.Errorf("scan session archive: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) ListSessionArchivesByWorkspace(workspaceID string, limit int) ([]*SessionArchive, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := db.Query(
		`SELECT `+sessionArchiveColumns+`
		 FROM session_archives
		 WHERE workspace_id = $1
		 ORDER BY created_at DESC
		 LIMIT $2`,
		workspaceID, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list session archives by workspace: %w", err)
	}
	defer rows.Close()

	var out []*SessionArchive
	for rows.Next() {
		record, err := scanSessionArchive(rows)
		if err != nil {
			return nil, fmt.Errorf("scan session archive: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) UpdateSessionArchiveStatus(id, status, errorMessage string) error {
	errorMessage = sanitizeUTF8String(errorMessage)
	var startedAtExpr interface{}
	var completedAtExpr interface{}
	switch status {
	case "running":
		startedAtExpr = time.Now().UTC()
		completedAtExpr = nil
	case "completed", "failed":
		completedAtExpr = time.Now().UTC()
	default:
		startedAtExpr = nil
		completedAtExpr = nil
	}
	_, err := db.Exec(
		`UPDATE session_archives
		 SET status = $2,
		     error_message = $3,
		     started_at = COALESCE($4, started_at),
		     completed_at = COALESCE($5, completed_at),
		     updated_at = NOW()
		 WHERE id = $1`,
		id, status, errorMessage, startedAtExpr, completedAtExpr,
	)
	if err != nil {
		return fmt.Errorf("update session archive status: %w", err)
	}
	return nil
}
