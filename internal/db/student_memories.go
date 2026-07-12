package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"github.com/lib/pq"
)

type StudentMemory struct {
	ID               string
	UserID           string
	WorkspaceID      sql.NullString
	MemoryKind       string
	ContentMarkdown  string
	SourceArchiveIDs []string
	Version          int
	Metadata         json.RawMessage
	CreatedAt        time.Time
	UpdatedAt        time.Time
}

const studentMemoryColumns = `id, user_id, workspace_id, memory_kind, content_markdown, source_archive_ids, version, metadata, created_at, updated_at`

func scanStudentMemory(scanner interface{ Scan(...interface{}) error }) (*StudentMemory, error) {
	record := &StudentMemory{}
	var archiveIDs pq.StringArray
	err := scanner.Scan(
		&record.ID,
		&record.UserID,
		&record.WorkspaceID,
		&record.MemoryKind,
		&record.ContentMarkdown,
		&archiveIDs,
		&record.Version,
		&record.Metadata,
		&record.CreatedAt,
		&record.UpdatedAt,
	)
	record.SourceArchiveIDs = []string(archiveIDs)
	return record, err
}

func (db *DB) UpsertStudentMemory(memory *StudentMemory) error {
	if memory == nil {
		return fmt.Errorf("upsert student memory: memory is nil")
	}
	if memory.SourceArchiveIDs == nil {
		memory.SourceArchiveIDs = []string{}
	}
	memory.MemoryKind = sanitizeUTF8String(memory.MemoryKind)
	memory.ContentMarkdown = sanitizeUTF8String(memory.ContentMarkdown)
	memory.Metadata = sanitizeJSONRawMessage(memory.Metadata)
	if memory.Version <= 0 {
		memory.Version = 1
	}
	_, err := db.Exec(
		`INSERT INTO student_memories
		 (id, user_id, workspace_id, scope_key, memory_kind, content_markdown, source_archive_ids, version, metadata)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		 ON CONFLICT (user_id, scope_key, memory_kind) DO UPDATE SET
		   id = EXCLUDED.id,
		   workspace_id = EXCLUDED.workspace_id,
		   content_markdown = EXCLUDED.content_markdown,
		   source_archive_ids = EXCLUDED.source_archive_ids,
		   version = student_memories.version + 1,
		   metadata = EXCLUDED.metadata,
		   updated_at = NOW()`,
		memory.ID,
		memory.UserID,
		nullStringValue(memory.WorkspaceID),
		studentMemoryScopeKey(memory.WorkspaceID),
		memory.MemoryKind,
		memory.ContentMarkdown,
		pq.Array(memory.SourceArchiveIDs),
		memory.Version,
		memory.Metadata,
	)
	if err != nil {
		return fmt.Errorf("upsert student memory: %w", err)
	}
	return nil
}

func studentMemoryScopeKey(workspaceID sql.NullString) string {
	if workspaceID.Valid && workspaceID.String != "" {
		return workspaceID.String
	}
	return "__global__"
}

func (db *DB) GetStudentMemory(userID string, workspaceID *string, kind string) (*StudentMemory, error) {
	var row *sql.Row
	if workspaceID == nil || *workspaceID == "" {
		row = db.QueryRow(
			`SELECT `+studentMemoryColumns+`
			 FROM student_memories
			 WHERE user_id = $1 AND workspace_id IS NULL AND memory_kind = $2`,
			userID, kind,
		)
	} else {
		row = db.QueryRow(
			`SELECT `+studentMemoryColumns+`
			 FROM student_memories
			 WHERE user_id = $1 AND workspace_id = $2 AND memory_kind = $3`,
			userID, *workspaceID, kind,
		)
	}
	record, err := scanStudentMemory(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get student memory: %w", err)
	}
	return record, nil
}

func (db *DB) GetStudentMemoryByID(id string) (*StudentMemory, error) {
	record, err := scanStudentMemory(db.QueryRow(
		`SELECT `+studentMemoryColumns+` FROM student_memories WHERE id = $1`,
		id,
	))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get student memory by id: %w", err)
	}
	return record, nil
}

func (db *DB) ListStudentMemoriesByUser(userID string) ([]*StudentMemory, error) {
	rows, err := db.Query(
		`SELECT `+studentMemoryColumns+`
		 FROM student_memories
		 WHERE user_id = $1
		 ORDER BY updated_at DESC`,
		userID,
	)
	if err != nil {
		return nil, fmt.Errorf("list student memories: %w", err)
	}
	defer rows.Close()

	var out []*StudentMemory
	for rows.Next() {
		record, err := scanStudentMemory(rows)
		if err != nil {
			return nil, fmt.Errorf("scan student memory: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}
