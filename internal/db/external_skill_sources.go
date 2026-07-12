package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type ExternalSkillSource struct {
	ID             string
	ScopeType      string
	ScopeID        string
	Name           string
	SourceType     string
	SourceRef      string
	BranchOrTag    string
	TrustLevel     string
	SyncMode       string
	LastSyncedAt   sql.NullTime
	LastSyncStatus string
	LastError      string
	Metadata       json.RawMessage
	CreatedBy      sql.NullString
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

const externalSkillSourceColumns = `id, scope_type, scope_id, name, source_type, source_ref, branch_or_tag, trust_level, sync_mode, last_synced_at, last_sync_status, last_error, metadata, created_by, created_at, updated_at`

func scanExternalSkillSource(scanner interface{ Scan(...interface{}) error }) (*ExternalSkillSource, error) {
	record := &ExternalSkillSource{}
	err := scanner.Scan(
		&record.ID,
		&record.ScopeType,
		&record.ScopeID,
		&record.Name,
		&record.SourceType,
		&record.SourceRef,
		&record.BranchOrTag,
		&record.TrustLevel,
		&record.SyncMode,
		&record.LastSyncedAt,
		&record.LastSyncStatus,
		&record.LastError,
		&record.Metadata,
		&record.CreatedBy,
		&record.CreatedAt,
		&record.UpdatedAt,
	)
	return record, err
}

func (db *DB) CreateExternalSkillSource(source *ExternalSkillSource) error {
	if source == nil {
		return fmt.Errorf("create external skill source: source is nil")
	}
	source.ScopeType = sanitizeUTF8String(source.ScopeType)
	source.ScopeID = sanitizeUTF8String(source.ScopeID)
	source.Name = sanitizeUTF8String(source.Name)
	source.SourceType = sanitizeUTF8String(source.SourceType)
	source.SourceRef = sanitizeUTF8String(source.SourceRef)
	source.BranchOrTag = sanitizeUTF8String(source.BranchOrTag)
	source.TrustLevel = sanitizeUTF8String(source.TrustLevel)
	source.SyncMode = sanitizeUTF8String(source.SyncMode)
	source.LastSyncStatus = sanitizeUTF8String(source.LastSyncStatus)
	source.LastError = sanitizeUTF8String(source.LastError)
	source.Metadata = sanitizeJSONRawMessage(source.Metadata)

	_, err := db.Exec(
		`INSERT INTO external_skill_sources
		 (id, scope_type, scope_id, name, source_type, source_ref, branch_or_tag, trust_level, sync_mode, last_synced_at, last_sync_status, last_error, metadata, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
		source.ID,
		source.ScopeType,
		defaultString(source.ScopeID, ""),
		source.Name,
		source.SourceType,
		source.SourceRef,
		source.BranchOrTag,
		defaultString(source.TrustLevel, "untrusted"),
		defaultString(source.SyncMode, "manual"),
		nullTimeValue(source.LastSyncedAt),
		source.LastSyncStatus,
		source.LastError,
		source.Metadata,
		nullStringValue(source.CreatedBy),
	)
	if err != nil {
		return fmt.Errorf("create external skill source: %w", err)
	}
	return nil
}

func (db *DB) GetExternalSkillSource(id string) (*ExternalSkillSource, error) {
	record, err := scanExternalSkillSource(db.QueryRow(
		`SELECT `+externalSkillSourceColumns+` FROM external_skill_sources WHERE id = $1`,
		id,
	))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get external skill source: %w", err)
	}
	return record, nil
}

func (db *DB) UpdateExternalSkillSource(source *ExternalSkillSource) error {
	if source == nil {
		return fmt.Errorf("update external skill source: source is nil")
	}
	source.ScopeType = sanitizeUTF8String(source.ScopeType)
	source.ScopeID = sanitizeUTF8String(source.ScopeID)
	source.Name = sanitizeUTF8String(source.Name)
	source.SourceType = sanitizeUTF8String(source.SourceType)
	source.SourceRef = sanitizeUTF8String(source.SourceRef)
	source.BranchOrTag = sanitizeUTF8String(source.BranchOrTag)
	source.TrustLevel = sanitizeUTF8String(source.TrustLevel)
	source.SyncMode = sanitizeUTF8String(source.SyncMode)
	source.LastSyncStatus = sanitizeUTF8String(source.LastSyncStatus)
	source.LastError = sanitizeUTF8String(source.LastError)
	source.Metadata = sanitizeJSONRawMessage(source.Metadata)

	_, err := db.Exec(
		`UPDATE external_skill_sources
		 SET scope_type = $2,
		     scope_id = $3,
		     name = $4,
		     source_type = $5,
		     source_ref = $6,
		     branch_or_tag = $7,
		     trust_level = $8,
		     sync_mode = $9,
		     last_synced_at = $10,
		     last_sync_status = $11,
		     last_error = $12,
		     metadata = $13,
		     updated_at = NOW()
		 WHERE id = $1`,
		source.ID,
		source.ScopeType,
		defaultString(source.ScopeID, ""),
		source.Name,
		source.SourceType,
		source.SourceRef,
		source.BranchOrTag,
		defaultString(source.TrustLevel, "untrusted"),
		defaultString(source.SyncMode, "manual"),
		nullTimeValue(source.LastSyncedAt),
		source.LastSyncStatus,
		source.LastError,
		source.Metadata,
	)
	if err != nil {
		return fmt.Errorf("update external skill source: %w", err)
	}
	return nil
}

func (db *DB) DeleteExternalSkillSource(id string) error {
	_, err := db.Exec(`DELETE FROM external_skill_sources WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete external skill source: %w", err)
	}
	return nil
}

func (db *DB) ListExternalSkillSourcesAdmin(scopeType, scopeID, sourceType, trustLevel string, limit int) ([]*ExternalSkillSource, error) {
	query, args := buildAdminFilters(
		`SELECT `+externalSkillSourceColumns+` FROM external_skill_sources`,
		[]struct {
			enabled bool
			clause  string
			value   interface{}
		}{
			{enabled: scopeType != "", clause: "scope_type = $%d", value: scopeType},
			{enabled: scopeID != "", clause: "scope_id = $%d", value: scopeID},
			{enabled: sourceType != "", clause: "source_type = $%d", value: sourceType},
			{enabled: trustLevel != "", clause: "trust_level = $%d", value: trustLevel},
		},
		` ORDER BY created_at DESC LIMIT $%d`,
		limit,
	)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list external skill sources admin: %w", err)
	}
	defer rows.Close()

	var out []*ExternalSkillSource
	for rows.Next() {
		record, err := scanExternalSkillSource(rows)
		if err != nil {
			return nil, fmt.Errorf("scan external skill source admin: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}
