package server

import (
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	"github.com/go-chi/chi/v5"
)

func (s *Server) handleAdminListSkills(w http.ResponseWriter, r *http.Request) {
	records, err := s.DB.ListSkillsAdmin(
		r.URL.Query().Get("user_id"),
		r.URL.Query().Get("workspace_id"),
		r.URL.Query().Get("status"),
		parseAdminListLimit(r),
	)
	if err != nil {
		http.Error(w, "failed to list skills", http.StatusInternalServerError)
		return
	}

	type response struct {
		ID                string          `json:"id"`
		UserID            string          `json:"user_id"`
		WorkspaceID       *string         `json:"workspace_id,omitempty"`
		ScopeType         string          `json:"scope_type"`
		ScopeID           string          `json:"scope_id"`
		SkillKey          string          `json:"skill_key"`
		Title             string          `json:"title"`
		Summary           string          `json:"summary"`
		ContentMarkdown   string          `json:"content_markdown"`
		Status            string          `json:"status"`
		SourceCandidateID *string         `json:"source_candidate_id,omitempty"`
		CurrentRevision   int             `json:"current_revision"`
		Metadata          json.RawMessage `json:"metadata"`
		CreatedBy         *string         `json:"created_by,omitempty"`
		CreatedAt         string          `json:"created_at"`
		UpdatedAt         string          `json:"updated_at"`
		PublishedAt       *string         `json:"published_at,omitempty"`
	}

	resp := make([]response, len(records))
	for i, record := range records {
		resp[i] = response{
			ID:                record.ID,
			UserID:            record.UserID,
			WorkspaceID:       nullStringPtr(record.WorkspaceID),
			ScopeType:         record.ScopeType,
			ScopeID:           record.ScopeID,
			SkillKey:          record.SkillKey,
			Title:             record.Title,
			Summary:           record.Summary,
			ContentMarkdown:   record.ContentMarkdown,
			Status:            record.Status,
			SourceCandidateID: nullStringPtr(record.SourceCandidateID),
			CurrentRevision:   record.CurrentRevision,
			Metadata:          record.Metadata,
			CreatedBy:         nullStringPtr(record.CreatedBy),
			CreatedAt:         record.CreatedAt.Format(time.RFC3339),
			UpdatedAt:         record.UpdatedAt.Format(time.RFC3339),
			PublishedAt:       nullTimePtr(record.PublishedAt),
		}
	}

	writeJSON(w, resp)
}

func (s *Server) handleAdminPromoteSkillCandidate(w http.ResponseWriter, r *http.Request) {
	candidateID := chi.URLParam(r, "id")
	userID := auth.UserIDFromContext(r.Context())
	created, err := s.DB.PromoteSkillCandidate(candidateID, userID)
	if err != nil {
		http.Error(w, "failed to promote skill candidate", http.StatusInternalServerError)
		return
	}
	if created == nil {
		http.Error(w, "skill candidate not found", http.StatusNotFound)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "skill_candidate_promoted",
		ResourceType: "skill",
		ResourceID:   created.ID,
		WorkspaceID:  stringFromNull(created.WorkspaceID),
		TargetUserID: created.UserID,
		Detail: map[string]interface{}{
			"source_candidate_id": stringFromNull(created.SourceCandidateID),
			"skill_key":           created.SkillKey,
			"scope_type":          created.ScopeType,
			"scope_id":            created.ScopeID,
			"status":              created.Status,
		},
	})

	writeJSON(w, map[string]interface{}{
		"skill_id":     created.ID,
		"skill_key":    created.SkillKey,
		"status":       created.Status,
		"scope_type":   created.ScopeType,
		"scope_id":     created.ScopeID,
		"published_at": nullTimePtr(created.PublishedAt),
		"revision_no":  created.CurrentRevision,
		"candidate_id": candidateID,
	})
}

func (s *Server) handleAdminPublishSkill(w http.ResponseWriter, r *http.Request) {
	skillID := chi.URLParam(r, "id")
	var req struct {
		TargetType    string          `json:"target_type"`
		TargetID      string          `json:"target_id"`
		InjectionMode string          `json:"injection_mode"`
		Metadata      json.RawMessage `json:"metadata"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && err != io.EOF {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	userID := auth.UserIDFromContext(r.Context())
	skill, publication, err := s.DB.PublishSkill(
		skillID,
		userID,
		strings.TrimSpace(req.TargetType),
		strings.TrimSpace(req.TargetID),
		strings.TrimSpace(req.InjectionMode),
		req.Metadata,
	)
	if err != nil {
		http.Error(w, "failed to publish skill", http.StatusInternalServerError)
		return
	}
	if skill == nil || publication == nil {
		http.Error(w, "skill not found", http.StatusNotFound)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "skill_published",
		ResourceType: "skill",
		ResourceID:   skill.ID,
		WorkspaceID:  stringFromNull(skill.WorkspaceID),
		TargetUserID: skill.UserID,
		Detail: map[string]interface{}{
			"skill_key":          skill.SkillKey,
			"target_type":        publication.TargetType,
			"target_id":          publication.TargetID,
			"injection_mode":     publication.InjectionMode,
			"publication_id":     publication.ID,
			"publication_status": publication.Status,
		},
	})
	go s.syncPublishedSkillsToMatchingRunningSandboxes(publication.TargetType, publication.TargetID)

	writeJSON(w, map[string]interface{}{
		"skill_id":         skill.ID,
		"status":           skill.Status,
		"published_at":     nullTimePtr(skill.PublishedAt),
		"publication_id":   publication.ID,
		"target_type":      publication.TargetType,
		"target_id":        publication.TargetID,
		"injection_mode":   publication.InjectionMode,
		"publication_time": publication.PublishedAt.Format(time.RFC3339),
	})
}

func stringFromNull(value sql.NullString) string {
	if !value.Valid {
		return ""
	}
	return strings.TrimSpace(value.String)
}
