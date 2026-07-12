package db

import (
	"fmt"
	"strings"
)

func normalizeAdminListLimit(limit int) int {
	if limit <= 0 {
		return 50
	}
	if limit > 200 {
		return 200
	}
	return limit
}

func buildAdminFilters(base string, filters []struct {
	enabled bool
	clause  string
	value   interface{}
}, orderAndLimit string, limit int) (string, []interface{}) {
	var (
		args  []interface{}
		parts []string
	)
	for _, filter := range filters {
		if !filter.enabled {
			continue
		}
		args = append(args, filter.value)
		parts = append(parts, fmt.Sprintf(filter.clause, len(args)))
	}
	if len(parts) > 0 {
		base += " WHERE " + strings.Join(parts, " AND ")
	}
	args = append(args, normalizeAdminListLimit(limit))
	base += fmt.Sprintf(orderAndLimit, len(args))
	return base, args
}

func (db *DB) ListSessionArchivesAdmin(userID, workspaceID, status string, limit int) ([]*SessionArchive, error) {
	query, args := buildAdminFilters(
		`SELECT `+sessionArchiveColumns+` FROM session_archives`,
		[]struct {
			enabled bool
			clause  string
			value   interface{}
		}{
			{enabled: userID != "", clause: "user_id = $%d", value: userID},
			{enabled: workspaceID != "", clause: "workspace_id = $%d", value: workspaceID},
			{enabled: status != "", clause: "status = $%d", value: status},
		},
		` ORDER BY created_at DESC LIMIT $%d`,
		limit,
	)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list session archives admin: %w", err)
	}
	defer rows.Close()

	var out []*SessionArchive
	for rows.Next() {
		record, err := scanSessionArchive(rows)
		if err != nil {
			return nil, fmt.Errorf("scan session archive admin: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) ListStudentMemoriesAdmin(userID, workspaceID, kind string, limit int) ([]*StudentMemory, error) {
	query, args := buildAdminFilters(
		`SELECT `+studentMemoryColumns+` FROM student_memories`,
		[]struct {
			enabled bool
			clause  string
			value   interface{}
		}{
			{enabled: userID != "", clause: "user_id = $%d", value: userID},
			{enabled: workspaceID != "", clause: "workspace_id = $%d", value: workspaceID},
			{enabled: kind != "", clause: "memory_kind = $%d", value: kind},
		},
		` ORDER BY updated_at DESC LIMIT $%d`,
		limit,
	)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list student memories admin: %w", err)
	}
	defer rows.Close()

	var out []*StudentMemory
	for rows.Next() {
		record, err := scanStudentMemory(rows)
		if err != nil {
			return nil, fmt.Errorf("scan student memory admin: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) ListSkillCandidatesAdmin(userID, workspaceID, status string, limit int) ([]*SkillCandidate, error) {
	query, args := buildAdminFilters(
		`SELECT `+skillCandidateColumns+` FROM skill_candidates`,
		[]struct {
			enabled bool
			clause  string
			value   interface{}
		}{
			{enabled: userID != "", clause: "user_id = $%d", value: userID},
			{enabled: workspaceID != "", clause: "workspace_id = $%d", value: workspaceID},
			{enabled: status != "", clause: "status = $%d", value: status},
		},
		` ORDER BY updated_at DESC LIMIT $%d`,
		limit,
	)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list skill candidates admin: %w", err)
	}
	defer rows.Close()

	var out []*SkillCandidate
	for rows.Next() {
		record, err := scanSkillCandidate(rows)
		if err != nil {
			return nil, fmt.Errorf("scan skill candidate admin: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) ListArchiveJobsAdmin(userID, workspaceID, status, jobType string, limit int) ([]*ArchiveJob, error) {
	query, args := buildAdminFilters(
		`SELECT `+archiveJobColumns+` FROM archive_jobs`,
		[]struct {
			enabled bool
			clause  string
			value   interface{}
		}{
			{enabled: userID != "", clause: "user_id = $%d", value: userID},
			{enabled: workspaceID != "", clause: "workspace_id = $%d", value: workspaceID},
			{enabled: status != "", clause: "status = $%d", value: status},
			{enabled: jobType != "", clause: "job_type = $%d", value: jobType},
		},
		` ORDER BY created_at DESC LIMIT $%d`,
		limit,
	)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list archive jobs admin: %w", err)
	}
	defer rows.Close()

	var out []*ArchiveJob
	for rows.Next() {
		record, err := scanArchiveJob(rows)
		if err != nil {
			return nil, fmt.Errorf("scan archive job admin: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}
