package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type ArchiveJob struct {
	ID           string
	SandboxID    sql.NullString
	UserID       string
	WorkspaceID  sql.NullString
	JobType      string
	Status       string
	AttemptCount int
	Priority     int
	Payload      json.RawMessage
	Result       json.RawMessage
	LastError    string
	AvailableAt  time.Time
	StartedAt    sql.NullTime
	CompletedAt  sql.NullTime
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

const archiveJobColumns = `id, sandbox_id, user_id, workspace_id, job_type, status, attempt_count, priority, payload, result, last_error, available_at, started_at, completed_at, created_at, updated_at`
const archiveJobColumnsQualified = `j.id, j.sandbox_id, j.user_id, j.workspace_id, j.job_type, j.status, j.attempt_count, j.priority, j.payload, j.result, j.last_error, j.available_at, j.started_at, j.completed_at, j.created_at, j.updated_at`

func scanArchiveJob(scanner interface{ Scan(...interface{}) error }) (*ArchiveJob, error) {
	record := &ArchiveJob{}
	err := scanner.Scan(
		&record.ID,
		&record.SandboxID,
		&record.UserID,
		&record.WorkspaceID,
		&record.JobType,
		&record.Status,
		&record.AttemptCount,
		&record.Priority,
		&record.Payload,
		&record.Result,
		&record.LastError,
		&record.AvailableAt,
		&record.StartedAt,
		&record.CompletedAt,
		&record.CreatedAt,
		&record.UpdatedAt,
	)
	return record, err
}

func (db *DB) CreateArchiveJob(job *ArchiveJob) error {
	if job == nil {
		return fmt.Errorf("create archive job: job is nil")
	}
	job.JobType = sanitizeUTF8String(job.JobType)
	job.Status = sanitizeUTF8String(job.Status)
	job.LastError = sanitizeUTF8String(job.LastError)
	job.Payload = sanitizeJSONRawMessage(job.Payload)
	job.Result = sanitizeJSONRawMessage(job.Result)
	if job.AvailableAt.IsZero() {
		job.AvailableAt = time.Now().UTC()
	}
	_, err := db.Exec(
		`INSERT INTO archive_jobs
		 (id, sandbox_id, user_id, workspace_id, job_type, status, attempt_count, priority, payload, result, last_error, available_at, started_at, completed_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
		job.ID,
		nullStringValue(job.SandboxID),
		job.UserID,
		nullStringValue(job.WorkspaceID),
		job.JobType,
		defaultString(job.Status, "pending"),
		job.AttemptCount,
		job.Priority,
		job.Payload,
		job.Result,
		job.LastError,
		job.AvailableAt,
		nullTimeValue(job.StartedAt),
		nullTimeValue(job.CompletedAt),
	)
	if err != nil {
		return fmt.Errorf("create archive job: %w", err)
	}
	return nil
}

func (db *DB) GetArchiveJob(id string) (*ArchiveJob, error) {
	record, err := scanArchiveJob(db.QueryRow(
		`SELECT `+archiveJobColumns+` FROM archive_jobs WHERE id = $1`,
		id,
	))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get archive job: %w", err)
	}
	return record, nil
}

func (db *DB) ClaimNextArchiveJob(jobType string) (*ArchiveJob, error) {
	record, err := scanArchiveJob(db.QueryRow(
		`WITH next_job AS (
		     SELECT id
		     FROM archive_jobs
		     WHERE status = 'pending' AND job_type = $1 AND available_at <= NOW()
		     ORDER BY priority DESC, created_at ASC
		     LIMIT 1
		     FOR UPDATE SKIP LOCKED
		 )
		 UPDATE archive_jobs AS j
		 SET status = 'running',
		     attempt_count = j.attempt_count + 1,
		     started_at = COALESCE(j.started_at, NOW()),
		     updated_at = NOW()
		 FROM next_job
		 WHERE j.id = next_job.id
		 RETURNING `+archiveJobColumnsQualified,
		jobType,
	))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("claim next archive job: %w", err)
	}
	return record, nil
}

func (db *DB) ListArchiveJobsByStatus(status string, limit int) ([]*ArchiveJob, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := db.Query(
		`SELECT `+archiveJobColumns+`
		 FROM archive_jobs
		 WHERE status = $1 AND available_at <= NOW()
		 ORDER BY priority DESC, created_at ASC
		 LIMIT $2`,
		status, limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list archive jobs by status: %w", err)
	}
	defer rows.Close()

	var out []*ArchiveJob
	for rows.Next() {
		record, err := scanArchiveJob(rows)
		if err != nil {
			return nil, fmt.Errorf("scan archive job: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) UpdateArchiveJobStatus(id, status, lastError string, result json.RawMessage) error {
	status = sanitizeUTF8String(status)
	lastError = sanitizeUTF8String(lastError)
	result = sanitizeJSONRawMessage(result)
	var startedAt interface{}
	var completedAt interface{}
	switch status {
	case "running":
		startedAt = time.Now().UTC()
	case "completed", "failed", "needs_retry":
		completedAt = time.Now().UTC()
	}
	_, err := db.Exec(
		`UPDATE archive_jobs
		 SET status = $2,
		     last_error = $3,
		     result = $4,
		     started_at = COALESCE($5, started_at),
		     completed_at = CASE
		         WHEN $2 IN ('completed', 'failed', 'needs_retry') THEN COALESCE($6, completed_at)
		         ELSE completed_at
		     END,
		     updated_at = NOW()
		 WHERE id = $1`,
		id, status, lastError, result, startedAt, completedAt,
	)
	if err != nil {
		return fmt.Errorf("update archive job status: %w", err)
	}
	return nil
}

func (db *DB) RescheduleArchiveJob(id string, nextAvailableAt time.Time, lastError string, result json.RawMessage) error {
	if nextAvailableAt.IsZero() {
		nextAvailableAt = time.Now().UTC()
	}
	lastError = sanitizeUTF8String(lastError)
	result = sanitizeJSONRawMessage(result)
	_, err := db.Exec(
		`UPDATE archive_jobs
		 SET status = 'pending',
		     last_error = $3,
		     result = $4,
		     available_at = $2,
		     completed_at = NULL,
		     updated_at = NOW()
		 WHERE id = $1`,
		id, nextAvailableAt, lastError, result,
	)
	if err != nil {
		return fmt.Errorf("reschedule archive job: %w", err)
	}
	return nil
}

func (db *DB) IncrementArchiveJobAttempt(id string, nextAvailableAt time.Time, lastError string) error {
	if nextAvailableAt.IsZero() {
		nextAvailableAt = time.Now().UTC()
	}
	_, err := db.Exec(
		`UPDATE archive_jobs
		 SET attempt_count = attempt_count + 1,
		     available_at = $2,
		     last_error = $3,
		     updated_at = NOW()
		 WHERE id = $1`,
		id, nextAvailableAt, lastError,
	)
	if err != nil {
		return fmt.Errorf("increment archive job attempt: %w", err)
	}
	return nil
}
