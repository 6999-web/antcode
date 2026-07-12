package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"github.com/lib/pq"
)

type SkillCandidate struct {
	ID               string
	UserID           string
	WorkspaceID      sql.NullString
	Title            string
	Summary          string
	ContentMarkdown  string
	SourceArchiveIDs []string
	ConfidenceScore  float64
	Status           string
	PromotedSkillID  sql.NullString
	Metadata         json.RawMessage
	CreatedAt        time.Time
	UpdatedAt        time.Time
}

const skillCandidateColumns = `id, user_id, workspace_id, title, summary, content_markdown, source_archive_ids, confidence_score, status, promoted_skill_id, metadata, created_at, updated_at`

func scanSkillCandidate(scanner interface{ Scan(...interface{}) error }) (*SkillCandidate, error) {
	record := &SkillCandidate{}
	var archiveIDs pq.StringArray
	err := scanner.Scan(
		&record.ID,
		&record.UserID,
		&record.WorkspaceID,
		&record.Title,
		&record.Summary,
		&record.ContentMarkdown,
		&archiveIDs,
		&record.ConfidenceScore,
		&record.Status,
		&record.PromotedSkillID,
		&record.Metadata,
		&record.CreatedAt,
		&record.UpdatedAt,
	)
	record.SourceArchiveIDs = []string(archiveIDs)
	return record, err
}

func (db *DB) CreateSkillCandidate(candidate *SkillCandidate) error {
	if candidate == nil {
		return fmt.Errorf("create skill candidate: candidate is nil")
	}
	if candidate.SourceArchiveIDs == nil {
		candidate.SourceArchiveIDs = []string{}
	}
	candidate.Title = sanitizeUTF8String(candidate.Title)
	candidate.Summary = sanitizeUTF8String(candidate.Summary)
	candidate.ContentMarkdown = sanitizeUTF8String(candidate.ContentMarkdown)
	candidate.Status = sanitizeUTF8String(candidate.Status)
	candidate.Metadata = sanitizeJSONRawMessage(candidate.Metadata)
	_, err := db.Exec(
		`INSERT INTO skill_candidates
		 (id, user_id, workspace_id, title, summary, content_markdown, source_archive_ids, confidence_score, status, metadata)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
		candidate.ID,
		candidate.UserID,
		nullStringValue(candidate.WorkspaceID),
		candidate.Title,
		candidate.Summary,
		candidate.ContentMarkdown,
		pq.Array(candidate.SourceArchiveIDs),
		candidate.ConfidenceScore,
		defaultString(candidate.Status, "candidate"),
		candidate.Metadata,
	)
	if err != nil {
		return fmt.Errorf("create skill candidate: %w", err)
	}
	return nil
}

func (db *DB) GetSkillCandidate(id string) (*SkillCandidate, error) {
	record, err := scanSkillCandidate(db.QueryRow(
		`SELECT `+skillCandidateColumns+` FROM skill_candidates WHERE id = $1`,
		id,
	))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get skill candidate: %w", err)
	}
	return record, nil
}

func (db *DB) ListSkillCandidatesByUser(userID string, status string, limit int) ([]*SkillCandidate, error) {
	if limit <= 0 {
		limit = 50
	}
	var (
		rows *sql.Rows
		err  error
	)
	if status == "" {
		rows, err = db.Query(
			`SELECT `+skillCandidateColumns+`
			 FROM skill_candidates
			 WHERE user_id = $1
			 ORDER BY updated_at DESC
			 LIMIT $2`,
			userID, limit,
		)
	} else {
		rows, err = db.Query(
			`SELECT `+skillCandidateColumns+`
			 FROM skill_candidates
			 WHERE user_id = $1 AND status = $2
			 ORDER BY updated_at DESC
			 LIMIT $3`,
			userID, status, limit,
		)
	}
	if err != nil {
		return nil, fmt.Errorf("list skill candidates: %w", err)
	}
	defer rows.Close()

	var out []*SkillCandidate
	for rows.Next() {
		record, err := scanSkillCandidate(rows)
		if err != nil {
			return nil, fmt.Errorf("scan skill candidate: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) MarkSkillCandidatePromoted(id, skillID string) error {
	_, err := db.Exec(
		`UPDATE skill_candidates
		 SET status = 'promoted', promoted_skill_id = $2, updated_at = NOW()
		 WHERE id = $1`,
		id,
		skillID,
	)
	if err != nil {
		return fmt.Errorf("mark skill candidate promoted: %w", err)
	}
	return nil
}

func (db *DB) UpdateSkillCandidateStatus(id, status string) error {
	_, err := db.Exec(
		`UPDATE skill_candidates
		 SET status = $2, updated_at = NOW()
		 WHERE id = $1`,
		id, status,
	)
	if err != nil {
		return fmt.Errorf("update skill candidate status: %w", err)
	}
	return nil
}
