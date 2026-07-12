package db

import (
	"database/sql"
	"fmt"
	"time"
)

type ExpiredRawTranscript struct {
	ArchiveID string
	UserID    string
	SandboxID sql.NullString
	RawPath   string
}

func (db *DB) ListExpiredRawTranscripts(retention time.Duration, limit int) ([]ExpiredRawTranscript, error) {
	if retention <= 0 {
		retention = 5 * 24 * time.Hour
	}
	if limit <= 0 {
		limit = 100
	}
	rows, err := db.Query(
		`SELECT id, user_id, sandbox_id, metadata->>'raw_transcript_path'
		 FROM session_archives
		 WHERE metadata ? 'raw_transcript_path'
		   AND COALESCE(completed_at, created_at) < NOW() - ($1 * INTERVAL '1 second')
		 ORDER BY COALESCE(completed_at, created_at) ASC
		 LIMIT $2`,
		int64(retention.Seconds()),
		limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list expired raw transcripts: %w", err)
	}
	defer rows.Close()

	out := []ExpiredRawTranscript{}
	for rows.Next() {
		var item ExpiredRawTranscript
		if err := rows.Scan(&item.ArchiveID, &item.UserID, &item.SandboxID, &item.RawPath); err != nil {
			return nil, fmt.Errorf("scan expired raw transcript: %w", err)
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (db *DB) MarkRawTranscriptPurged(archiveID string, retentionDays int, note string) error {
	_, err := db.Exec(
		`UPDATE session_archives
		 SET metadata = (metadata - 'raw_transcript_path') || jsonb_build_object(
		       'raw_transcript_deleted_at', NOW(),
		       'raw_transcript_retention_days', $2::int,
		       'raw_transcript_retention_note', $3::text
		     ),
		     updated_at = NOW()
		 WHERE id = $1`,
		archiveID,
		retentionDays,
		sanitizeUTF8String(note),
	)
	if err != nil {
		return fmt.Errorf("mark raw transcript purged: %w", err)
	}
	return nil
}
