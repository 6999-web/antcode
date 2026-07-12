package server

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

func parseAdminListLimit(r *http.Request) int {
	if raw := r.URL.Query().Get("limit"); raw != "" {
		if value, err := strconv.Atoi(raw); err == nil {
			return value
		}
	}
	return 50
}

func (s *Server) handleAdminListSessionArchives(w http.ResponseWriter, r *http.Request) {
	records, err := s.DB.ListSessionArchivesAdmin(
		r.URL.Query().Get("user_id"),
		r.URL.Query().Get("workspace_id"),
		r.URL.Query().Get("status"),
		parseAdminListLimit(r),
	)
	if err != nil {
		http.Error(w, "failed to list session archives", http.StatusInternalServerError)
		return
	}

	type response struct {
		ID              string          `json:"id"`
		UserID          string          `json:"user_id"`
		WorkspaceID     *string         `json:"workspace_id,omitempty"`
		SandboxID       *string         `json:"sandbox_id,omitempty"`
		SourceSessionID *string         `json:"source_session_id,omitempty"`
		ArchiveType     string          `json:"archive_type"`
		Title           string          `json:"title"`
		Summary         string          `json:"summary"`
		StoragePath     string          `json:"storage_path"`
		ContentMarkdown string          `json:"content_markdown"`
		Metadata        json.RawMessage `json:"metadata"`
		Status          string          `json:"status"`
		StartedAt       *string         `json:"started_at,omitempty"`
		CompletedAt     *string         `json:"completed_at,omitempty"`
		ErrorMessage    string          `json:"error_message"`
		CreatedAt       string          `json:"created_at"`
		UpdatedAt       string          `json:"updated_at"`
	}

	resp := make([]response, len(records))
	for i, record := range records {
		resp[i] = response{
			ID:              record.ID,
			UserID:          record.UserID,
			WorkspaceID:     nullStringPtr(record.WorkspaceID),
			SandboxID:       nullStringPtr(record.SandboxID),
			SourceSessionID: nullStringPtr(record.SourceSessionID),
			ArchiveType:     record.ArchiveType,
			Title:           record.Title,
			Summary:         record.Summary,
			StoragePath:     record.StoragePath,
			ContentMarkdown: record.ContentMarkdown,
			Metadata:        record.Metadata,
			Status:          record.Status,
			StartedAt:       nullTimePtr(record.StartedAt),
			CompletedAt:     nullTimePtr(record.CompletedAt),
			ErrorMessage:    record.ErrorMessage,
			CreatedAt:       record.CreatedAt.Format(time.RFC3339),
			UpdatedAt:       record.UpdatedAt.Format(time.RFC3339),
		}
	}

	writeJSON(w, resp)
}

func (s *Server) handleAdminGetSessionArchive(w http.ResponseWriter, r *http.Request) {
	archive, err := s.DB.GetSessionArchive(chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "failed to get session archive", http.StatusInternalServerError)
		return
	}
	if archive == nil {
		http.Error(w, "session archive not found", http.StatusNotFound)
		return
	}
	resp := sessionArchiveResponseFromRecord(archive)
	resp["raw_available"] = archiveRawTranscriptPath(archive) != ""
	writeJSON(w, resp)
}

func (s *Server) handleAdminGetSessionArchiveRaw(w http.ResponseWriter, r *http.Request) {
	archive, err := s.DB.GetSessionArchive(chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "failed to get session archive", http.StatusInternalServerError)
		return
	}
	if archive == nil {
		http.Error(w, "session archive not found", http.StatusNotFound)
		return
	}
	rawPath := archiveRawTranscriptPath(archive)
	if rawPath == "" {
		http.Error(w, "raw transcript path not found", http.StatusNotFound)
		return
	}
	if !archive.SandboxID.Valid || strings.TrimSpace(archive.SandboxID.String) == "" {
		http.Error(w, "source sandbox unavailable for raw transcript", http.StatusConflict)
		return
	}
	content, err := s.readSandboxFile(archive.SandboxID.String, rawPath)
	if err != nil {
		http.Error(w, "failed to read raw transcript: "+err.Error(), http.StatusConflict)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write([]byte(strings.TrimSpace(content)))
}

func (s *Server) handleAdminExtractSkillFromArchive(w http.ResponseWriter, r *http.Request) {
	archive, err := s.DB.GetSessionArchive(chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "failed to get session archive", http.StatusInternalServerError)
		return
	}
	if archive == nil {
		http.Error(w, "session archive not found", http.StatusNotFound)
		return
	}
	model, directory := extractOpencodeContextFromArchive(archive)
	if model == nil {
		http.Error(w, "archive has no model context for skill extraction", http.StatusBadRequest)
		return
	}
	sourceSandboxID := ""
	if archive.SandboxID.Valid {
		sourceSandboxID = archive.SandboxID.String
	}
	jobID, err := s.enqueueSkillExtractJob(
		archive.UserID,
		stringFromNull(archive.WorkspaceID),
		"manual-archive-extract",
		archive.ID,
		sourceSandboxID,
		directory,
		model,
	)
	if err != nil {
		http.Error(w, "failed to enqueue skill extraction", http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]interface{}{"job_id": jobID, "status": "queued"})
}

func (s *Server) handleAdminRegenerateStudentMemory(w http.ResponseWriter, r *http.Request) {
	memory, err := s.DB.GetStudentMemoryByID(chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "failed to get student memory", http.StatusInternalServerError)
		return
	}
	if memory == nil {
		http.Error(w, "student memory not found", http.StatusNotFound)
		return
	}
	archives, err := s.DB.ListSessionArchivesByUser(memory.UserID, 8)
	if err != nil {
		http.Error(w, "failed to load archives", http.StatusInternalServerError)
		return
	}
	var sourceIDs []string
	var latestHandoff string
	var latestSummary string
	for _, archive := range archives {
		if archive == nil || archive.Status != "completed" {
			continue
		}
		if memory.WorkspaceID.Valid && (!archive.WorkspaceID.Valid || archive.WorkspaceID.String != memory.WorkspaceID.String) {
			continue
		}
		if archive.ArchiveType == "last_class_handoff" && latestHandoff == "" {
			latestHandoff = archive.ContentMarkdown
			sourceIDs = append(sourceIDs, archive.ID)
		}
		if archive.ArchiveType == "session_archive" && latestSummary == "" {
			latestSummary = archive.ContentMarkdown
			sourceIDs = append(sourceIDs, archive.ID)
		}
		if latestHandoff != "" && latestSummary != "" {
			break
		}
	}
	meta, _ := json.Marshal(map[string]interface{}{
		"source":         "manual_regenerate",
		"regenerated_by": auth.UserIDFromContext(r.Context()),
		"regenerated_at": time.Now().UTC().Format(time.RFC3339),
	})
	if err := s.DB.UpsertStudentMemory(&dbpkg.StudentMemory{
		ID:               "mem_" + uuid.New().String(),
		UserID:           memory.UserID,
		WorkspaceID:      memory.WorkspaceID,
		MemoryKind:       memory.MemoryKind,
		ContentMarkdown:  renderTeachingMemoryFallback(latestHandoff, latestSummary),
		SourceArchiveIDs: sourceIDs,
		Version:          memory.Version + 1,
		Metadata:         meta,
	}); err != nil {
		http.Error(w, "failed to regenerate memory", http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]interface{}{"status": "regenerated", "source_archive_ids": sourceIDs})
}

func (s *Server) handleAdminListStudentMemories(w http.ResponseWriter, r *http.Request) {
	records, err := s.DB.ListStudentMemoriesAdmin(
		r.URL.Query().Get("user_id"),
		r.URL.Query().Get("workspace_id"),
		r.URL.Query().Get("memory_kind"),
		parseAdminListLimit(r),
	)
	if err != nil {
		http.Error(w, "failed to list student memories", http.StatusInternalServerError)
		return
	}

	type response struct {
		ID               string          `json:"id"`
		UserID           string          `json:"user_id"`
		WorkspaceID      *string         `json:"workspace_id,omitempty"`
		MemoryKind       string          `json:"memory_kind"`
		ContentMarkdown  string          `json:"content_markdown"`
		SourceArchiveIDs []string        `json:"source_archive_ids"`
		Version          int             `json:"version"`
		Metadata         json.RawMessage `json:"metadata"`
		CreatedAt        string          `json:"created_at"`
		UpdatedAt        string          `json:"updated_at"`
	}

	resp := make([]response, len(records))
	for i, record := range records {
		resp[i] = response{
			ID:               record.ID,
			UserID:           record.UserID,
			WorkspaceID:      nullStringPtr(record.WorkspaceID),
			MemoryKind:       record.MemoryKind,
			ContentMarkdown:  record.ContentMarkdown,
			SourceArchiveIDs: record.SourceArchiveIDs,
			Version:          record.Version,
			Metadata:         record.Metadata,
			CreatedAt:        record.CreatedAt.Format(time.RFC3339),
			UpdatedAt:        record.UpdatedAt.Format(time.RFC3339),
		}
	}

	writeJSON(w, resp)
}

func (s *Server) handleAdminListSkillCandidates(w http.ResponseWriter, r *http.Request) {
	records, err := s.DB.ListSkillCandidatesAdmin(
		r.URL.Query().Get("user_id"),
		r.URL.Query().Get("workspace_id"),
		r.URL.Query().Get("status"),
		parseAdminListLimit(r),
	)
	if err != nil {
		http.Error(w, "failed to list skill candidates", http.StatusInternalServerError)
		return
	}

	type response struct {
		ID               string          `json:"id"`
		UserID           string          `json:"user_id"`
		WorkspaceID      *string         `json:"workspace_id,omitempty"`
		Title            string          `json:"title"`
		Summary          string          `json:"summary"`
		ContentMarkdown  string          `json:"content_markdown"`
		SourceArchiveIDs []string        `json:"source_archive_ids"`
		ConfidenceScore  float64         `json:"confidence_score"`
		Status           string          `json:"status"`
		PromotedSkillID  *string         `json:"promoted_skill_id,omitempty"`
		Metadata         json.RawMessage `json:"metadata"`
		CreatedAt        string          `json:"created_at"`
		UpdatedAt        string          `json:"updated_at"`
	}

	resp := make([]response, len(records))
	for i, record := range records {
		resp[i] = response{
			ID:               record.ID,
			UserID:           record.UserID,
			WorkspaceID:      nullStringPtr(record.WorkspaceID),
			Title:            record.Title,
			Summary:          record.Summary,
			ContentMarkdown:  record.ContentMarkdown,
			SourceArchiveIDs: record.SourceArchiveIDs,
			ConfidenceScore:  record.ConfidenceScore,
			Status:           record.Status,
			PromotedSkillID:  nullStringPtr(record.PromotedSkillID),
			Metadata:         record.Metadata,
			CreatedAt:        record.CreatedAt.Format(time.RFC3339),
			UpdatedAt:        record.UpdatedAt.Format(time.RFC3339),
		}
	}

	writeJSON(w, resp)
}

func (s *Server) handleAdminRejectSkillCandidate(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.DB.UpdateSkillCandidateStatus(id, "rejected"); err != nil {
		http.Error(w, "failed to reject skill candidate", http.StatusInternalServerError)
		return
	}
	s.recordAuditLog(r, auditLogRequest{
		Action:       "skill_candidate_rejected",
		ResourceType: "skill_candidate",
		ResourceID:   id,
	})
	writeJSON(w, map[string]interface{}{"candidate_id": id, "status": "rejected"})
}

func (s *Server) handleAdminMergeSkillCandidate(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	var req struct {
		TargetSkillID string `json:"target_skill_id"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if strings.TrimSpace(req.TargetSkillID) == "" {
		http.Error(w, "target_skill_id required", http.StatusBadRequest)
		return
	}
	if err := s.DB.UpdateSkillCandidateStatus(id, "merged"); err != nil {
		http.Error(w, "failed to merge skill candidate", http.StatusInternalServerError)
		return
	}
	s.recordAuditLog(r, auditLogRequest{
		Action:       "skill_candidate_merged",
		ResourceType: "skill_candidate",
		ResourceID:   id,
		Detail: map[string]interface{}{
			"target_skill_id": strings.TrimSpace(req.TargetSkillID),
		},
	})
	writeJSON(w, map[string]interface{}{"candidate_id": id, "status": "merged", "target_skill_id": strings.TrimSpace(req.TargetSkillID)})
}

func (s *Server) handleAdminListArchiveJobs(w http.ResponseWriter, r *http.Request) {
	records, err := s.DB.ListArchiveJobsAdmin(
		r.URL.Query().Get("user_id"),
		r.URL.Query().Get("workspace_id"),
		r.URL.Query().Get("status"),
		r.URL.Query().Get("job_type"),
		parseAdminListLimit(r),
	)
	if err != nil {
		http.Error(w, "failed to list archive jobs", http.StatusInternalServerError)
		return
	}

	type response struct {
		ID           string          `json:"id"`
		SandboxID    *string         `json:"sandbox_id,omitempty"`
		UserID       string          `json:"user_id"`
		WorkspaceID  *string         `json:"workspace_id,omitempty"`
		JobType      string          `json:"job_type"`
		Status       string          `json:"status"`
		AttemptCount int             `json:"attempt_count"`
		Priority     int             `json:"priority"`
		Payload      json.RawMessage `json:"payload"`
		Result       json.RawMessage `json:"result"`
		LastError    string          `json:"last_error"`
		AvailableAt  string          `json:"available_at"`
		StartedAt    *string         `json:"started_at,omitempty"`
		CompletedAt  *string         `json:"completed_at,omitempty"`
		CreatedAt    string          `json:"created_at"`
		UpdatedAt    string          `json:"updated_at"`
	}

	resp := make([]response, len(records))
	for i, record := range records {
		resp[i] = response{
			ID:           record.ID,
			SandboxID:    nullStringPtr(record.SandboxID),
			UserID:       record.UserID,
			WorkspaceID:  nullStringPtr(record.WorkspaceID),
			JobType:      record.JobType,
			Status:       record.Status,
			AttemptCount: record.AttemptCount,
			Priority:     record.Priority,
			Payload:      record.Payload,
			Result:       record.Result,
			LastError:    record.LastError,
			AvailableAt:  record.AvailableAt.Format(time.RFC3339),
			StartedAt:    nullTimePtr(record.StartedAt),
			CompletedAt:  nullTimePtr(record.CompletedAt),
			CreatedAt:    record.CreatedAt.Format(time.RFC3339),
			UpdatedAt:    record.UpdatedAt.Format(time.RFC3339),
		}
	}

	writeJSON(w, resp)
}

func nullStringPtr(value sql.NullString) *string {
	if !value.Valid {
		return nil
	}
	s := value.String
	return &s
}

func nullTimePtr(value sql.NullTime) *string {
	if !value.Valid {
		return nil
	}
	s := value.Time.Format(time.RFC3339)
	return &s
}

func nullInt64Ptr(value sql.NullInt64) *int64 {
	if !value.Valid {
		return nil
	}
	i := value.Int64
	return &i
}

func sessionArchiveResponseFromRecord(record *dbpkg.SessionArchive) map[string]interface{} {
	return map[string]interface{}{
		"id":                record.ID,
		"user_id":           record.UserID,
		"workspace_id":      nullStringPtr(record.WorkspaceID),
		"sandbox_id":        nullStringPtr(record.SandboxID),
		"source_session_id": nullStringPtr(record.SourceSessionID),
		"archive_type":      record.ArchiveType,
		"title":             record.Title,
		"summary":           record.Summary,
		"storage_path":      record.StoragePath,
		"content_markdown":  record.ContentMarkdown,
		"metadata":          record.Metadata,
		"status":            record.Status,
		"started_at":        nullTimePtr(record.StartedAt),
		"completed_at":      nullTimePtr(record.CompletedAt),
		"error_message":     record.ErrorMessage,
		"created_at":        record.CreatedAt.Format(time.RFC3339),
		"updated_at":        record.UpdatedAt.Format(time.RFC3339),
	}
}

func archiveRawTranscriptPath(archive *dbpkg.SessionArchive) string {
	if archive == nil || len(archive.Metadata) == 0 {
		return ""
	}
	var meta struct {
		RawTranscriptPath string `json:"raw_transcript_path"`
	}
	if err := json.Unmarshal(archive.Metadata, &meta); err != nil {
		return ""
	}
	return strings.TrimSpace(meta.RawTranscriptPath)
}

func writeJSON(w http.ResponseWriter, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
