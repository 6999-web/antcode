package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type SystemRelease struct {
	ID          string
	Version     string
	ReleaseType string
	FilePath    string
	SHA256      string
	SizeBytes   int64
	Manifest    json.RawMessage
	Status      string
	CreatedBy   sql.NullString
	CreatedAt   time.Time
}

type NodeUpdateJob struct {
	ID           string
	ReleaseID    string
	Status       string
	Strategy     json.RawMessage
	TargetCount  int
	SuccessCount int
	FailedCount  int
	SkippedCount int
	Force        bool
	CreatedBy    sql.NullString
	CreatedAt    time.Time
	StartedAt    sql.NullTime
	CompletedAt  sql.NullTime
	LastError    string
}

type NodeUpdateJobItem struct {
	ID              string
	JobID           string
	NodeID          string
	BatchIndex      int
	Status          string
	PreviousVersion string
	TargetVersion   string
	LogText         string
	Error           string
	StartedAt       sql.NullTime
	CompletedAt     sql.NullTime
	UpdatedAt       time.Time
}

const systemReleaseColumns = `id, version, release_type, file_path, sha256, size_bytes, manifest, status, created_by, created_at`
const nodeUpdateJobColumns = `id, release_id, status, strategy, target_count, success_count, failed_count, skipped_count, force, created_by, created_at, started_at, completed_at, last_error`
const nodeUpdateJobItemColumns = `id, job_id, node_id, batch_index, status, previous_version, target_version, log_text, error, started_at, completed_at, updated_at`

func scanSystemRelease(scanner interface{ Scan(...interface{}) error }) (*SystemRelease, error) {
	r := &SystemRelease{}
	err := scanner.Scan(&r.ID, &r.Version, &r.ReleaseType, &r.FilePath, &r.SHA256, &r.SizeBytes, &r.Manifest, &r.Status, &r.CreatedBy, &r.CreatedAt)
	return r, err
}

func (db *DB) CreateSystemRelease(r *SystemRelease) error {
	if r == nil {
		return fmt.Errorf("create system release: nil release")
	}
	if len(r.Manifest) == 0 {
		r.Manifest = json.RawMessage("{}")
	}
	_, err := db.Exec(
		`INSERT INTO system_releases (id, version, release_type, file_path, sha256, size_bytes, manifest, status, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		r.ID, r.Version, r.ReleaseType, r.FilePath, r.SHA256, r.SizeBytes, r.Manifest, r.Status, nullStringValue(r.CreatedBy),
	)
	if err != nil {
		return fmt.Errorf("create system release: %w", err)
	}
	return nil
}

func (db *DB) GetSystemRelease(id string) (*SystemRelease, error) {
	r, err := scanSystemRelease(db.QueryRow(`SELECT `+systemReleaseColumns+` FROM system_releases WHERE id = $1`, id))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get system release: %w", err)
	}
	return r, nil
}

func (db *DB) ListSystemReleases(limit int) ([]*SystemRelease, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := db.Query(`SELECT `+systemReleaseColumns+` FROM system_releases ORDER BY created_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, fmt.Errorf("list system releases: %w", err)
	}
	defer rows.Close()
	var items []*SystemRelease
	for rows.Next() {
		item, err := scanSystemRelease(rows)
		if err != nil {
			return nil, fmt.Errorf("scan system release: %w", err)
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (db *DB) DeleteSystemRelease(id string) error {
	_, err := db.Exec(`DELETE FROM system_releases WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete system release: %w", err)
	}
	return nil
}

func scanNodeUpdateJob(scanner interface{ Scan(...interface{}) error }) (*NodeUpdateJob, error) {
	j := &NodeUpdateJob{}
	err := scanner.Scan(&j.ID, &j.ReleaseID, &j.Status, &j.Strategy, &j.TargetCount, &j.SuccessCount, &j.FailedCount, &j.SkippedCount, &j.Force, &j.CreatedBy, &j.CreatedAt, &j.StartedAt, &j.CompletedAt, &j.LastError)
	return j, err
}

func (db *DB) CreateNodeUpdateJob(job *NodeUpdateJob) error {
	if job == nil {
		return fmt.Errorf("create node update job: nil job")
	}
	if len(job.Strategy) == 0 {
		job.Strategy = json.RawMessage("{}")
	}
	_, err := db.Exec(
		`INSERT INTO node_update_jobs (id, release_id, status, strategy, target_count, force, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		job.ID, job.ReleaseID, job.Status, job.Strategy, job.TargetCount, job.Force, nullStringValue(job.CreatedBy),
	)
	if err != nil {
		return fmt.Errorf("create node update job: %w", err)
	}
	return nil
}

func (db *DB) GetNodeUpdateJob(id string) (*NodeUpdateJob, error) {
	j, err := scanNodeUpdateJob(db.QueryRow(`SELECT `+nodeUpdateJobColumns+` FROM node_update_jobs WHERE id = $1`, id))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get node update job: %w", err)
	}
	return j, nil
}

func (db *DB) ListNodeUpdateJobs(limit int) ([]*NodeUpdateJob, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := db.Query(`SELECT `+nodeUpdateJobColumns+` FROM node_update_jobs ORDER BY created_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, fmt.Errorf("list node update jobs: %w", err)
	}
	defer rows.Close()
	var jobs []*NodeUpdateJob
	for rows.Next() {
		job, err := scanNodeUpdateJob(rows)
		if err != nil {
			return nil, fmt.Errorf("scan node update job: %w", err)
		}
		jobs = append(jobs, job)
	}
	return jobs, rows.Err()
}

func (db *DB) DeleteNodeUpdateJob(id string) error {
	_, err := db.Exec(`DELETE FROM node_update_jobs WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete node update job: %w", err)
	}
	return nil
}

func (db *DB) UpdateNodeUpdateJobStatus(id, status, lastError string, successCount, failedCount, skippedCount int, completed bool) error {
	completedExpr := "completed_at"
	if completed {
		completedExpr = "NOW()"
	}
	_, err := db.Exec(
		`UPDATE node_update_jobs
		 SET status = $2,
		     success_count = $3,
		     failed_count = $4,
		     skipped_count = $5,
		     last_error = $6,
		     started_at = COALESCE(started_at, NOW()),
		     completed_at = `+completedExpr+`
		 WHERE id = $1`,
		id, status, successCount, failedCount, skippedCount, lastError,
	)
	if err != nil {
		return fmt.Errorf("update node update job status: %w", err)
	}
	return nil
}

func (db *DB) CreateNodeUpdateJobItem(item *NodeUpdateJobItem) error {
	if item == nil {
		return fmt.Errorf("create node update job item: nil item")
	}
	_, err := db.Exec(
		`INSERT INTO node_update_job_items (id, job_id, node_id, batch_index, status, previous_version, target_version)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		item.ID, item.JobID, item.NodeID, item.BatchIndex, item.Status, item.PreviousVersion, item.TargetVersion,
	)
	if err != nil {
		return fmt.Errorf("create node update job item: %w", err)
	}
	return nil
}

func scanNodeUpdateJobItem(scanner interface{ Scan(...interface{}) error }) (*NodeUpdateJobItem, error) {
	i := &NodeUpdateJobItem{}
	err := scanner.Scan(&i.ID, &i.JobID, &i.NodeID, &i.BatchIndex, &i.Status, &i.PreviousVersion, &i.TargetVersion, &i.LogText, &i.Error, &i.StartedAt, &i.CompletedAt, &i.UpdatedAt)
	return i, err
}

func (db *DB) ListNodeUpdateJobItems(jobID string) ([]*NodeUpdateJobItem, error) {
	rows, err := db.Query(`SELECT `+nodeUpdateJobItemColumns+` FROM node_update_job_items WHERE job_id = $1 ORDER BY batch_index ASC, node_id ASC`, jobID)
	if err != nil {
		return nil, fmt.Errorf("list node update job items: %w", err)
	}
	defer rows.Close()
	var items []*NodeUpdateJobItem
	for rows.Next() {
		item, err := scanNodeUpdateJobItem(rows)
		if err != nil {
			return nil, fmt.Errorf("scan node update job item: %w", err)
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (db *DB) UpdateNodeUpdateJobItem(id, status, logText, errText string, completed bool) error {
	completedExpr := "completed_at"
	if completed {
		completedExpr = "NOW()"
	}
	_, err := db.Exec(
		`UPDATE node_update_job_items
		 SET status = $2,
		     log_text = $3,
		     error = $4,
		     started_at = COALESCE(started_at, NOW()),
		     completed_at = `+completedExpr+`,
		     updated_at = NOW()
		 WHERE id = $1`,
		id, status, logText, errText,
	)
	if err != nil {
		return fmt.Errorf("update node update job item: %w", err)
	}
	return nil
}
