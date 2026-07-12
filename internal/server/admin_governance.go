package server

import (
	"archive/zip"
	"bytes"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	"github.com/agentserver/agentserver/internal/db"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

var (
	allowedSkillSourceScopes = map[string]bool{
		"global":    true,
		"course":    true,
		"workspace": true,
		"user":      true,
	}
	allowedSkillSourceTypes = map[string]bool{
		"git":    true,
		"url":    true,
		"upload": true,
		"local":  true,
	}
	allowedSkillTrustLevels = map[string]bool{
		"untrusted": true,
		"reviewed":  true,
		"trusted":   true,
	}
	allowedSkillSyncModes = map[string]bool{
		"manual":    true,
		"scheduled": true,
	}
)

func (s *Server) handleAdminListSkillSources(w http.ResponseWriter, r *http.Request) {
	records, err := s.DB.ListExternalSkillSourcesAdmin(
		r.URL.Query().Get("scope_type"),
		r.URL.Query().Get("scope_id"),
		r.URL.Query().Get("source_type"),
		r.URL.Query().Get("trust_level"),
		parseAdminListLimit(r),
	)
	if err != nil {
		http.Error(w, "failed to list skill sources", http.StatusInternalServerError)
		return
	}
	writeJSON(w, skillSourceResponses(records))
}

func (s *Server) handleAdminGetSkillSource(w http.ResponseWriter, r *http.Request) {
	record, err := s.DB.GetExternalSkillSource(chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "failed to get skill source", http.StatusInternalServerError)
		return
	}
	if record == nil {
		http.Error(w, "skill source not found", http.StatusNotFound)
		return
	}
	writeJSON(w, skillSourceResponse(record))
}

func (s *Server) handleAdminCreateSkillSource(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ScopeType   string          `json:"scope_type"`
		ScopeID     string          `json:"scope_id"`
		Name        string          `json:"name"`
		SourceType  string          `json:"source_type"`
		SourceRef   string          `json:"source_ref"`
		BranchOrTag string          `json:"branch_or_tag"`
		TrustLevel  string          `json:"trust_level"`
		SyncMode    string          `json:"sync_mode"`
		Metadata    json.RawMessage `json:"metadata"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	scopeType, scopeID, ok := normalizeSkillSourceScope(req.ScopeType, req.ScopeID)
	if !ok {
		http.Error(w, "invalid scope", http.StatusBadRequest)
		return
	}
	sourceType, ok := normalizeEnumValue(req.SourceType, allowedSkillSourceTypes)
	if !ok {
		http.Error(w, "invalid source_type", http.StatusBadRequest)
		return
	}
	trustLevel, ok := normalizeEnumValue(defaultIfEmpty(req.TrustLevel, "untrusted"), allowedSkillTrustLevels)
	if !ok {
		http.Error(w, "invalid trust_level", http.StatusBadRequest)
		return
	}
	syncMode, ok := normalizeEnumValue(defaultIfEmpty(req.SyncMode, "manual"), allowedSkillSyncModes)
	if !ok {
		http.Error(w, "invalid sync_mode", http.StatusBadRequest)
		return
	}
	name := strings.TrimSpace(req.Name)
	sourceRef := strings.TrimSpace(req.SourceRef)
	if name == "" || sourceRef == "" {
		http.Error(w, "name and source_ref required", http.StatusBadRequest)
		return
	}

	record := &db.ExternalSkillSource{
		ID:             "ssrc_" + uuid.New().String(),
		ScopeType:      scopeType,
		ScopeID:        scopeID,
		Name:           name,
		SourceType:     sourceType,
		SourceRef:      sourceRef,
		BranchOrTag:    strings.TrimSpace(req.BranchOrTag),
		TrustLevel:     trustLevel,
		SyncMode:       syncMode,
		LastSyncStatus: "created",
		Metadata:       req.Metadata,
		CreatedBy:      nullableString(currentUserID(r)),
	}
	if err := s.DB.CreateExternalSkillSource(record); err != nil {
		http.Error(w, "failed to create skill source", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "skill_source_created",
		ResourceType: "skill_source",
		ResourceID:   record.ID,
		Detail: map[string]interface{}{
			"scope_type":    record.ScopeType,
			"scope_id":      record.ScopeID,
			"source_type":   record.SourceType,
			"source_ref":    record.SourceRef,
			"trust_level":   record.TrustLevel,
			"sync_mode":     record.SyncMode,
			"branch_or_tag": record.BranchOrTag,
		},
	})

	created, err := s.DB.GetExternalSkillSource(record.ID)
	if err != nil || created == nil {
		http.Error(w, "failed to load created skill source", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(skillSourceResponse(created))
}

func (s *Server) handleAdminImportSkill(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Mode          string `json:"mode"`
		Name          string `json:"name"`
		SkillMarkdown string `json:"skill_markdown"`
		LicenseText   string `json:"license_text"`
		ZipBase64     string `json:"zip_base64"`
		ZipName       string `json:"zip_name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	mode := strings.TrimSpace(strings.ToLower(req.Mode))
	name := strings.TrimSpace(req.Name)
	skillMarkdown := strings.TrimSpace(req.SkillMarkdown)
	licenseText := strings.TrimSpace(req.LicenseText)
	if mode != "manual_repo" && mode != "candidate" {
		http.Error(w, "invalid mode", http.StatusBadRequest)
		return
	}
	zipBase64 := strings.TrimSpace(req.ZipBase64)
	var extractedPackage *extractedSkillPackage
	var extractedPackages []*extractedSkillPackage
	if zipBase64 != "" {
		if mode == "manual_repo" {
			packages, err := extractSkillPackagesFromZip(zipBase64, strings.TrimSpace(req.ZipName))
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			extractedPackages = packages
			if len(packages) == 1 {
				extractedPackage = packages[0]
				if skillMarkdown == "" {
					skillMarkdown = strings.TrimSpace(extractedPackage.ContentMarkdown)
				}
			}
		} else {
			pkg, err := extractSkillPackageFromZip(zipBase64, strings.TrimSpace(req.ZipName))
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			extractedPackage = pkg
			if skillMarkdown == "" {
				skillMarkdown = strings.TrimSpace(pkg.ContentMarkdown)
			}
		}
	}
	if skillMarkdown == "" && len(extractedPackages) == 0 {
		http.Error(w, "skill_markdown or zip_base64 required", http.StatusBadRequest)
		return
	}

	title, summary := extractSkillTitleAndSummary(name, skillMarkdown)
	if title == "" {
		title = "Imported Skill"
	}

	if mode == "manual_repo" {
		sourceDir := strings.TrimSpace(s.ManualSkillsSourceDir)
		if sourceDir == "" {
			http.Error(w, "manual skills directory not configured", http.StatusBadRequest)
			return
		}
		if len(extractedPackages) > 1 {
			stored := make([]map[string]interface{}, 0, len(extractedPackages))
			for _, pkg := range extractedPackages {
				if pkg == nil {
					continue
				}
				folderName := safeSkillPathSegment(pkg.SkillKey, pkg.Title)
				if folderName == "" {
					folderName = "imported-skill"
				}
				targetDir := uniqueSkillPackageDir(filepath.Join(sourceDir, folderName))
				if err := writeSkillPackageFiles(targetDir, pkg.Files); err != nil {
					_ = os.RemoveAll(targetDir)
					http.Error(w, "failed to write full skill package", http.StatusInternalServerError)
					return
				}
				stored = append(stored, map[string]interface{}{
					"name":        pkg.Title,
					"summary":     pkg.Summary,
					"folder":      filepath.Base(targetDir),
					"target_path": filepath.ToSlash(targetDir),
					"skill_key":   pkg.SkillKey,
				})
			}
			refreshResult, refreshErr := s.refreshManualSkillsRegistry()
			if refreshErr != nil {
				http.Error(w, "skill packages stored, but failed to refresh global index: "+refreshErr.Error(), http.StatusInternalServerError)
				return
			}
			s.recordAuditLog(r, auditLogRequest{
				Action:       "skill_manual_bulk_uploaded",
				ResourceType: "manual_skill",
				ResourceID:   strings.TrimSpace(req.ZipName),
				Detail: map[string]interface{}{
					"zip_name": strings.TrimSpace(req.ZipName),
					"count":    len(stored),
					"folders":  stored,
				},
			})
			go s.syncPublishedSkillsToMatchingRunningSandboxes("global", "")
			writeJSON(w, map[string]interface{}{
				"mode":         mode,
				"name":         firstNonEmpty(name, strings.TrimSpace(req.ZipName)),
				"status":       "stored",
				"count":        len(stored),
				"folders":      stored,
				"refresh":      refreshResult,
				"package_full": true,
			})
			return
		}
		folderName := safeSkillPathSegment(title, name)
		if extractedPackage != nil && strings.TrimSpace(extractedPackage.SkillKey) != "" {
			folderName = safeSkillPathSegment(extractedPackage.SkillKey, folderName)
		}
		if folderName == "" {
			folderName = "imported-skill"
		}
		targetDir := filepath.Join(sourceDir, folderName)
		if extractedPackage != nil {
			targetDir = uniqueSkillPackageDir(targetDir)
			if err := writeSkillPackageFiles(targetDir, extractedPackage.Files); err != nil {
				_ = os.RemoveAll(targetDir)
				http.Error(w, "failed to write full skill package", http.StatusInternalServerError)
				return
			}
		} else {
			targetDir = uniqueSkillPackageDir(targetDir)
			if err := os.MkdirAll(targetDir, 0o755); err != nil {
				http.Error(w, "failed to create manual skill directory", http.StatusInternalServerError)
				return
			}
			if err := os.WriteFile(filepath.Join(targetDir, "SKILL.md"), []byte(skillMarkdown+"\n"), 0o644); err != nil {
				_ = os.RemoveAll(targetDir)
				http.Error(w, "failed to write SKILL.md", http.StatusInternalServerError)
				return
			}
			if licenseText != "" {
				if err := os.WriteFile(filepath.Join(targetDir, "LICENSE.txt"), []byte(licenseText+"\n"), 0o644); err != nil {
					_ = os.RemoveAll(targetDir)
					http.Error(w, "failed to write LICENSE.txt", http.StatusInternalServerError)
					return
				}
			}
		}
		folderName = filepath.Base(targetDir)

		refreshResult, refreshErr := s.refreshManualSkillsRegistry()
		if refreshErr != nil {
			http.Error(w, "skill package stored, but failed to refresh global index: "+refreshErr.Error(), http.StatusInternalServerError)
			return
		}

		s.recordAuditLog(r, auditLogRequest{
			Action:       "skill_manual_uploaded",
			ResourceType: "manual_skill",
			ResourceID:   folderName,
			Detail: map[string]interface{}{
				"name":         title,
				"folder":       folderName,
				"target_path":  filepath.ToSlash(targetDir),
				"has_license":  licenseText != "",
				"zip_name":     strings.TrimSpace(req.ZipName),
				"package_full": extractedPackage != nil,
			},
		})
		go s.syncPublishedSkillsToMatchingRunningSandboxes("global", "")

		writeJSON(w, map[string]interface{}{
			"mode":         mode,
			"name":         title,
			"summary":      summary,
			"folder":       folderName,
			"target_path":  filepath.ToSlash(targetDir),
			"status":       "stored",
			"refresh":      refreshResult,
			"package_full": extractedPackage != nil,
		})
		return
	}

	userID := currentUserID(r)
	if userID == "" {
		http.Error(w, "user not found", http.StatusUnauthorized)
		return
	}
	candidate := &db.SkillCandidate{
		ID:              "skill_" + uuid.New().String(),
		UserID:          userID,
		Title:           title,
		Summary:         summary,
		ContentMarkdown: skillMarkdown,
		ConfidenceScore: 1,
		Status:          "candidate",
		Metadata: mustMarshalJSON(map[string]interface{}{
			"import_mode":  "admin_upload",
			"has_license":  licenseText != "",
			"license_text": licenseText,
			"zip_name":     strings.TrimSpace(req.ZipName),
		}),
	}
	if err := s.DB.CreateSkillCandidate(candidate); err != nil {
		http.Error(w, "failed to create skill candidate", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "skill_candidate_uploaded",
		ResourceType: "skill_candidate",
		ResourceID:   candidate.ID,
		TargetUserID: userID,
		Detail: map[string]interface{}{
			"title":       candidate.Title,
			"has_license": licenseText != "",
			"status":      candidate.Status,
			"zip_name":    strings.TrimSpace(req.ZipName),
		},
	})

	writeJSON(w, map[string]interface{}{
		"mode":         mode,
		"candidate_id": candidate.ID,
		"title":        candidate.Title,
		"summary":      candidate.Summary,
		"status":       candidate.Status,
	})
}

func extractSkillMarkdownFromZip(encoded string) (string, string, error) {
	body, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", "", fmt.Errorf("zip_base64 is not valid base64")
	}
	reader, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		return "", "", fmt.Errorf("failed to read zip archive")
	}
	var skillMarkdown string
	var licenseText string
	for _, file := range reader.File {
		if file.FileInfo().IsDir() {
			continue
		}
		name := strings.ToLower(strings.TrimPrefix(filepath.ToSlash(file.Name), "/"))
		if strings.HasSuffix(name, "/skill.md") || name == "skill.md" {
			content, err := readSmallZipFile(file, 2<<20)
			if err != nil {
				return "", "", err
			}
			skillMarkdown = string(content)
			continue
		}
		if strings.HasSuffix(name, "/license.txt") || name == "license.txt" {
			content, err := readSmallZipFile(file, 1<<20)
			if err == nil {
				licenseText = string(content)
			}
		}
	}
	if strings.TrimSpace(skillMarkdown) == "" {
		return "", "", fmt.Errorf("zip archive does not contain SKILL.md")
	}
	return skillMarkdown, licenseText, nil
}

func readSmallZipFile(file *zip.File, maxBytes int64) ([]byte, error) {
	if file.FileInfo().Size() > maxBytes {
		return nil, fmt.Errorf("%s is too large", file.Name)
	}
	rc, err := file.Open()
	if err != nil {
		return nil, fmt.Errorf("failed to open %s", file.Name)
	}
	defer rc.Close()
	var buf bytes.Buffer
	if _, err := buf.ReadFrom(rc); err != nil {
		return nil, fmt.Errorf("failed to read %s", file.Name)
	}
	return buf.Bytes(), nil
}

func (s *Server) handleAdminUpdateSkillSource(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	record, err := s.DB.GetExternalSkillSource(id)
	if err != nil {
		http.Error(w, "failed to get skill source", http.StatusInternalServerError)
		return
	}
	if record == nil {
		http.Error(w, "skill source not found", http.StatusNotFound)
		return
	}

	var req struct {
		ScopeType   *string          `json:"scope_type"`
		ScopeID     *string          `json:"scope_id"`
		Name        *string          `json:"name"`
		SourceType  *string          `json:"source_type"`
		SourceRef   *string          `json:"source_ref"`
		BranchOrTag *string          `json:"branch_or_tag"`
		TrustLevel  *string          `json:"trust_level"`
		SyncMode    *string          `json:"sync_mode"`
		Metadata    *json.RawMessage `json:"metadata"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	if req.ScopeType != nil || req.ScopeID != nil {
		scopeType := record.ScopeType
		scopeID := record.ScopeID
		if req.ScopeType != nil {
			scopeType = *req.ScopeType
		}
		if req.ScopeID != nil {
			scopeID = *req.ScopeID
		}
		var ok bool
		record.ScopeType, record.ScopeID, ok = normalizeSkillSourceScope(scopeType, scopeID)
		if !ok {
			http.Error(w, "invalid scope", http.StatusBadRequest)
			return
		}
	}
	if req.Name != nil {
		record.Name = strings.TrimSpace(*req.Name)
	}
	if req.SourceType != nil {
		value, ok := normalizeEnumValue(*req.SourceType, allowedSkillSourceTypes)
		if !ok {
			http.Error(w, "invalid source_type", http.StatusBadRequest)
			return
		}
		record.SourceType = value
	}
	if req.SourceRef != nil {
		record.SourceRef = strings.TrimSpace(*req.SourceRef)
	}
	if req.BranchOrTag != nil {
		record.BranchOrTag = strings.TrimSpace(*req.BranchOrTag)
	}
	if req.TrustLevel != nil {
		value, ok := normalizeEnumValue(*req.TrustLevel, allowedSkillTrustLevels)
		if !ok {
			http.Error(w, "invalid trust_level", http.StatusBadRequest)
			return
		}
		record.TrustLevel = value
	}
	if req.SyncMode != nil {
		value, ok := normalizeEnumValue(*req.SyncMode, allowedSkillSyncModes)
		if !ok {
			http.Error(w, "invalid sync_mode", http.StatusBadRequest)
			return
		}
		record.SyncMode = value
	}
	if req.Metadata != nil {
		record.Metadata = *req.Metadata
	}
	if strings.TrimSpace(record.Name) == "" || strings.TrimSpace(record.SourceRef) == "" {
		http.Error(w, "name and source_ref required", http.StatusBadRequest)
		return
	}

	if err := s.DB.UpdateExternalSkillSource(record); err != nil {
		http.Error(w, "failed to update skill source", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "skill_source_updated",
		ResourceType: "skill_source",
		ResourceID:   record.ID,
		Detail: map[string]interface{}{
			"scope_type":    record.ScopeType,
			"scope_id":      record.ScopeID,
			"source_type":   record.SourceType,
			"source_ref":    record.SourceRef,
			"trust_level":   record.TrustLevel,
			"sync_mode":     record.SyncMode,
			"branch_or_tag": record.BranchOrTag,
		},
	})

	updated, err := s.DB.GetExternalSkillSource(record.ID)
	if err != nil || updated == nil {
		http.Error(w, "failed to load updated skill source", http.StatusInternalServerError)
		return
	}
	writeJSON(w, skillSourceResponse(updated))
}

func (s *Server) handleAdminDeleteSkillSource(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	record, err := s.DB.GetExternalSkillSource(id)
	if err != nil {
		http.Error(w, "failed to get skill source", http.StatusInternalServerError)
		return
	}
	if record == nil {
		http.Error(w, "skill source not found", http.StatusNotFound)
		return
	}
	if err := s.DB.DeleteExternalSkillSource(id); err != nil {
		http.Error(w, "failed to delete skill source", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "skill_source_deleted",
		ResourceType: "skill_source",
		ResourceID:   id,
		Detail: map[string]interface{}{
			"name":        record.Name,
			"scope_type":  record.ScopeType,
			"scope_id":    record.ScopeID,
			"source_type": record.SourceType,
			"source_ref":  record.SourceRef,
		},
	})

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminSyncSkillSource(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	record, err := s.DB.GetExternalSkillSource(id)
	if err != nil {
		http.Error(w, "failed to get skill source", http.StatusInternalServerError)
		return
	}
	if record == nil {
		http.Error(w, "skill source not found", http.StatusNotFound)
		return
	}

	record.LastSyncedAt = sql.NullTime{Time: time.Now(), Valid: true}
	record.LastSyncStatus = "queued"
	record.LastError = ""
	if err := s.DB.UpdateExternalSkillSource(record); err != nil {
		http.Error(w, "failed to queue skill source sync", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "skill_source_sync_queued",
		ResourceType: "skill_source",
		ResourceID:   id,
		Detail: map[string]interface{}{
			"name":        record.Name,
			"scope_type":  record.ScopeType,
			"scope_id":    record.ScopeID,
			"source_type": record.SourceType,
		},
	})

	updated, err := s.DB.GetExternalSkillSource(id)
	if err != nil || updated == nil {
		http.Error(w, "failed to load skill source", http.StatusInternalServerError)
		return
	}
	writeJSON(w, skillSourceResponse(updated))
}

func (s *Server) handleAdminListAuditLogs(w http.ResponseWriter, r *http.Request) {
	records, err := s.DB.ListUserAuditLogsAdmin(
		r.URL.Query().Get("actor_user_id"),
		r.URL.Query().Get("action"),
		r.URL.Query().Get("resource_type"),
		r.URL.Query().Get("workspace_id"),
		r.URL.Query().Get("sandbox_id"),
		parseAdminListLimit(r),
	)
	if err != nil {
		http.Error(w, "failed to list audit logs", http.StatusInternalServerError)
		return
	}

	type response struct {
		ID           int64           `json:"id"`
		ActorUserID  *string         `json:"actor_user_id,omitempty"`
		ActorRole    string          `json:"actor_role"`
		Action       string          `json:"action"`
		ResourceType string          `json:"resource_type"`
		ResourceID   string          `json:"resource_id"`
		WorkspaceID  *string         `json:"workspace_id,omitempty"`
		SandboxID    *string         `json:"sandbox_id,omitempty"`
		TargetUserID *string         `json:"target_user_id,omitempty"`
		RequestID    string          `json:"request_id"`
		SourceIP     string          `json:"source_ip"`
		UserAgent    string          `json:"user_agent"`
		DetailJSON   json.RawMessage `json:"detail_json"`
		CreatedAt    string          `json:"created_at"`
	}

	resp := make([]response, len(records))
	for i, record := range records {
		resp[i] = response{
			ID:           record.ID,
			ActorUserID:  nullStringPtr(record.ActorUserID),
			ActorRole:    record.ActorRole,
			Action:       record.Action,
			ResourceType: record.ResourceType,
			ResourceID:   record.ResourceID,
			WorkspaceID:  nullStringPtr(record.WorkspaceID),
			SandboxID:    nullStringPtr(record.SandboxID),
			TargetUserID: nullStringPtr(record.TargetUserID),
			RequestID:    record.RequestID,
			SourceIP:     record.SourceIP,
			UserAgent:    record.UserAgent,
			DetailJSON:   record.DetailJSON,
			CreatedAt:    record.CreatedAt.Format(time.RFC3339),
		}
	}

	writeJSON(w, resp)
}

func (s *Server) handleAdminListUserActivityLogs(w http.ResponseWriter, r *http.Request) {
	records, err := s.DB.ListUserActivityLogsAdmin(
		r.URL.Query().Get("user_id"),
		r.URL.Query().Get("action"),
		r.URL.Query().Get("resource_type"),
		r.URL.Query().Get("workspace_id"),
		r.URL.Query().Get("sandbox_id"),
		parseAdminListLimit(r),
	)
	if err != nil {
		http.Error(w, "failed to list activity logs", http.StatusInternalServerError)
		return
	}

	type response struct {
		ID           int64           `json:"id"`
		UserID       *string         `json:"user_id,omitempty"`
		Action       string          `json:"action"`
		ResourceType string          `json:"resource_type"`
		ResourceID   string          `json:"resource_id"`
		WorkspaceID  *string         `json:"workspace_id,omitempty"`
		SandboxID    *string         `json:"sandbox_id,omitempty"`
		SourceIP     string          `json:"source_ip"`
		UserAgent    string          `json:"user_agent"`
		Summary      string          `json:"summary"`
		DetailJSON   json.RawMessage `json:"detail_json"`
		CreatedAt    string          `json:"created_at"`
	}

	resp := make([]response, len(records))
	for i, record := range records {
		resp[i] = response{
			ID:           record.ID,
			UserID:       nullStringPtr(record.UserID),
			Action:       record.Action,
			ResourceType: record.ResourceType,
			ResourceID:   record.ResourceID,
			WorkspaceID:  nullStringPtr(record.WorkspaceID),
			SandboxID:    nullStringPtr(record.SandboxID),
			SourceIP:     record.SourceIP,
			UserAgent:    record.UserAgent,
			Summary:      record.Summary,
			DetailJSON:   record.DetailJSON,
			CreatedAt:    record.CreatedAt.Format(time.RFC3339),
		}
	}

	writeJSON(w, resp)
}

func (s *Server) handleAdminListSandboxSecurityEvents(w http.ResponseWriter, r *http.Request) {
	records, err := s.DB.ListSandboxSecurityEventsAdmin(
		r.URL.Query().Get("user_id"),
		r.URL.Query().Get("workspace_id"),
		r.URL.Query().Get("sandbox_id"),
		r.URL.Query().Get("event_type"),
		r.URL.Query().Get("severity"),
		r.URL.Query().Get("status"),
		parseAdminListLimit(r),
	)
	if err != nil {
		http.Error(w, "failed to list security events", http.StatusInternalServerError)
		return
	}

	type response struct {
		ID              int64           `json:"id"`
		WorkspaceID     *string         `json:"workspace_id,omitempty"`
		SandboxID       *string         `json:"sandbox_id,omitempty"`
		UserID          *string         `json:"user_id,omitempty"`
		EventType       string          `json:"event_type"`
		Severity        string          `json:"severity"`
		Status          string          `json:"status"`
		Detector        string          `json:"detector"`
		DestHost        string          `json:"dest_host"`
		DestIP          string          `json:"dest_ip"`
		DestPort        *int64          `json:"dest_port,omitempty"`
		Protocol        string          `json:"protocol"`
		ConnectionCount int             `json:"connection_count"`
		BytesSent       int64           `json:"bytes_sent"`
		BytesReceived   int64           `json:"bytes_received"`
		RuleName        string          `json:"rule_name"`
		DetailJSON      json.RawMessage `json:"detail_json"`
		FirstSeenAt     string          `json:"first_seen_at"`
		LastSeenAt      string          `json:"last_seen_at"`
		CreatedAt       string          `json:"created_at"`
	}

	resp := make([]response, len(records))
	for i, record := range records {
		resp[i] = response{
			ID:              record.ID,
			WorkspaceID:     nullStringPtr(record.WorkspaceID),
			SandboxID:       nullStringPtr(record.SandboxID),
			UserID:          nullStringPtr(record.UserID),
			EventType:       record.EventType,
			Severity:        record.Severity,
			Status:          record.Status,
			Detector:        record.Detector,
			DestHost:        record.DestHost,
			DestIP:          record.DestIP,
			DestPort:        nullInt64Ptr(record.DestPort),
			Protocol:        record.Protocol,
			ConnectionCount: record.ConnectionCount,
			BytesSent:       record.BytesSent,
			BytesReceived:   record.BytesReceived,
			RuleName:        record.RuleName,
			DetailJSON:      record.DetailJSON,
			FirstSeenAt:     record.FirstSeenAt.Format(time.RFC3339),
			LastSeenAt:      record.LastSeenAt.Format(time.RFC3339),
			CreatedAt:       record.CreatedAt.Format(time.RFC3339),
		}
	}

	writeJSON(w, resp)
}

func (s *Server) handleAdminListManualSkills(w http.ResponseWriter, r *http.Request) {
	items, err := s.scanManualSkillRegistry()
	if err != nil {
		http.Error(w, "failed to list manual skills", http.StatusInternalServerError)
		return
	}
	writeJSON(w, items)
}

type skillSourceResponseJSON struct {
	ID             string          `json:"id"`
	ScopeType      string          `json:"scope_type"`
	ScopeID        string          `json:"scope_id"`
	Name           string          `json:"name"`
	SourceType     string          `json:"source_type"`
	SourceRef      string          `json:"source_ref"`
	BranchOrTag    string          `json:"branch_or_tag"`
	TrustLevel     string          `json:"trust_level"`
	SyncMode       string          `json:"sync_mode"`
	LastSyncedAt   *string         `json:"last_synced_at,omitempty"`
	LastSyncStatus string          `json:"last_sync_status"`
	LastError      string          `json:"last_error"`
	Metadata       json.RawMessage `json:"metadata"`
	CreatedBy      *string         `json:"created_by,omitempty"`
	CreatedAt      string          `json:"created_at"`
	UpdatedAt      string          `json:"updated_at"`
}

func skillSourceResponse(record *db.ExternalSkillSource) skillSourceResponseJSON {
	return skillSourceResponseJSON{
		ID:             record.ID,
		ScopeType:      record.ScopeType,
		ScopeID:        record.ScopeID,
		Name:           record.Name,
		SourceType:     record.SourceType,
		SourceRef:      record.SourceRef,
		BranchOrTag:    record.BranchOrTag,
		TrustLevel:     record.TrustLevel,
		SyncMode:       record.SyncMode,
		LastSyncedAt:   nullTimePtr(record.LastSyncedAt),
		LastSyncStatus: record.LastSyncStatus,
		LastError:      record.LastError,
		Metadata:       record.Metadata,
		CreatedBy:      nullStringPtr(record.CreatedBy),
		CreatedAt:      record.CreatedAt.Format(time.RFC3339),
		UpdatedAt:      record.UpdatedAt.Format(time.RFC3339),
	}
}

func skillSourceResponses(records []*db.ExternalSkillSource) []skillSourceResponseJSON {
	resp := make([]skillSourceResponseJSON, len(records))
	for i, record := range records {
		resp[i] = skillSourceResponse(record)
	}
	return resp
}

func normalizeSkillSourceScope(scopeType, scopeID string) (string, string, bool) {
	scopeType = strings.TrimSpace(strings.ToLower(scopeType))
	scopeID = strings.TrimSpace(scopeID)
	if !allowedSkillSourceScopes[scopeType] {
		return "", "", false
	}
	if scopeType == "global" {
		return scopeType, "", true
	}
	if scopeID == "" {
		return "", "", false
	}
	return scopeType, scopeID, true
}

func normalizeEnumValue(value string, allowed map[string]bool) (string, bool) {
	value = strings.TrimSpace(strings.ToLower(value))
	if !allowed[value] {
		return "", false
	}
	return value, true
}

func defaultIfEmpty(value, fallback string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return fallback
	}
	return value
}

func currentUserID(r *http.Request) string {
	if r == nil {
		return ""
	}
	return auth.UserIDFromContext(r.Context())
}

func extractSkillTitleAndSummary(name, markdown string) (string, string) {
	text := strings.ReplaceAll(markdown, "\r\n", "\n")
	title := strings.TrimSpace(name)
	if strings.HasPrefix(text, "---\n") {
		parts := strings.SplitN(text, "\n---\n", 2)
		if len(parts) == 2 {
			for _, line := range strings.Split(parts[0], "\n") {
				line = strings.TrimSpace(line)
				if strings.HasPrefix(strings.ToLower(line), "name:") && title == "" {
					title = strings.TrimSpace(strings.Trim(strings.TrimPrefix(line, "name:"), `"'`))
				}
				if strings.HasPrefix(strings.ToLower(line), "description:") {
					summary := strings.TrimSpace(strings.Trim(strings.TrimPrefix(line, "description:"), `"'`))
					if summary != "" {
						return title, summary
					}
				}
			}
		}
	}
	lines := strings.Split(text, "\n")
	if title == "" {
		for _, line := range lines {
			line = strings.TrimSpace(line)
			if strings.HasPrefix(line, "# ") {
				title = strings.TrimSpace(strings.TrimPrefix(line, "# "))
				break
			}
		}
	}
	var summary string
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "---") || strings.HasPrefix(line, "#") || strings.HasPrefix(line, "name:") {
			continue
		}
		summary = line
		break
	}
	return title, summary
}

func mustMarshalJSON(value interface{}) json.RawMessage {
	data, err := json.Marshal(value)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return data
}
