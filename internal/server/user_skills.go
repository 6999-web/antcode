package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/go-chi/chi/v5"
)

func (s *Server) withAgentSkillAuth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sbx := s.extractProxyTokenSandbox(w, r)
		if sbx == nil {
			return
		}
		userID := strings.TrimSpace(dbSandboxMetadataString(sbx, "user_id"))
		if userID == "" {
			http.Error(w, "sandbox missing user", http.StatusForbidden)
			return
		}
		q := r.URL.Query()
		// Agent-facing routes must trust the Bearer token over browser-supplied
		// query params. The OpenCode URL contains a short sandbox id, while the
		// platform APIs need the canonical UUID.
		q.Set("sandbox_id", sbx.ID)
		q.Set("workspace_id", sbx.WorkspaceID)
		r.URL.RawQuery = q.Encode()
		if r.Body != nil && (r.Method == http.MethodPost || r.Method == http.MethodPut || r.Method == http.MethodPatch) {
			body, _ := io.ReadAll(r.Body)
			_ = r.Body.Close()
			if len(bytes.TrimSpace(body)) > 0 && strings.Contains(r.Header.Get("Content-Type"), "application/json") {
				var payload map[string]interface{}
				if err := json.Unmarshal(body, &payload); err == nil && payload != nil {
					if strings.TrimSpace(asString(payload["sandbox_id"])) == "" {
						payload["sandbox_id"] = sbx.ID
					}
					if strings.TrimSpace(asString(payload["workspace_id"])) == "" {
						payload["workspace_id"] = sbx.WorkspaceID
					}
					if nextBody, err := json.Marshal(payload); err == nil {
						body = nextBody
					}
				}
			}
			r.Body = io.NopCloser(bytes.NewReader(body))
			r.ContentLength = int64(len(body))
		}
		r = r.WithContext(auth.WithUserID(r.Context(), userID))
		next.ServeHTTP(w, r)
	})
}

type marketplaceSkillResponse struct {
	ID              string                 `json:"id"`
	SkillKey        string                 `json:"skill_key"`
	Title           string                 `json:"title"`
	Summary         string                 `json:"summary"`
	ContentMarkdown string                 `json:"content_markdown,omitempty"`
	Status          string                 `json:"status"`
	ScopeType       string                 `json:"scope_type"`
	ScopeID         string                 `json:"scope_id"`
	WorkspaceID     string                 `json:"workspace_id,omitempty"`
	TargetType      string                 `json:"target_type"`
	TargetID        string                 `json:"target_id"`
	InjectionMode   string                 `json:"injection_mode"`
	Enabled         bool                   `json:"enabled"`
	Metadata        map[string]interface{} `json:"metadata,omitempty"`
	UpdatedAt       string                 `json:"updated_at"`
	PublishedAt     string                 `json:"published_at"`
}

func (s *Server) handleListSkillMarketplace(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	workspaceID, ok := s.skillRequestWorkspaceID(w, r, userID)
	if !ok {
		return
	}

	limit := parseSkillLimit(r.URL.Query().Get("limit"))
	records, err := s.DB.ListMarketplaceSkills(userID, workspaceID, r.URL.Query().Get("q"), limit)
	if err != nil {
		http.Error(w, "failed to list skills", http.StatusInternalServerError)
		return
	}
	writeJSON(w, marketplaceSkillResponses(records, true))
}

func (s *Server) handleListEnabledSkills(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	workspaceID, ok := s.skillRequestWorkspaceID(w, r, userID)
	if !ok {
		return
	}

	records, err := s.DB.ListMarketplaceSkills(userID, workspaceID, r.URL.Query().Get("q"), parseSkillLimit(r.URL.Query().Get("limit")))
	if err != nil {
		http.Error(w, "failed to list enabled skills", http.StatusInternalServerError)
		return
	}
	enabled := records[:0]
	for _, record := range records {
		if record != nil && record.Enabled {
			enabled = append(enabled, record)
		}
	}
	writeJSON(w, marketplaceSkillResponses(enabled, true))
}

func (s *Server) handleListEffectiveSkills(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	workspaceID, ok := s.skillRequestWorkspaceID(w, r, userID)
	if !ok {
		return
	}

	limit := parseSkillLimit(r.URL.Query().Get("limit"))
	records, err := s.DB.ListMarketplaceSkills(userID, workspaceID, r.URL.Query().Get("q"), limit)
	if err != nil {
		http.Error(w, "failed to list effective skills", http.StatusInternalServerError)
		return
	}
	effective := records[:0]
	for _, record := range records {
		if record != nil && record.Enabled {
			effective = append(effective, record)
		}
	}
	effective = dedupeMarketplaceSkillsByKey(effective)
	writeJSON(w, marketplaceSkillResponses(effective, true))
}

func (s *Server) handleSearchSkills(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	workspaceID, ok := s.skillRequestWorkspaceID(w, r, userID)
	if !ok {
		return
	}

	records, err := s.DB.ListMarketplaceSkills(userID, workspaceID, r.URL.Query().Get("q"), parseSkillLimit(r.URL.Query().Get("limit")))
	if err != nil {
		http.Error(w, "failed to search skills", http.StatusInternalServerError)
		return
	}
	writeJSON(w, marketplaceSkillResponses(records, true))
}

func (s *Server) handleGetMarketplaceSkill(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	workspaceID, ok := s.skillRequestWorkspaceID(w, r, userID)
	if !ok {
		return
	}

	record, err := s.DB.GetMarketplaceSkill(userID, workspaceID, chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "failed to get skill", http.StatusInternalServerError)
		return
	}
	if record == nil {
		http.Error(w, "skill not found", http.StatusNotFound)
		return
	}
	writeJSON(w, marketplaceSkillResponseFromRecord(record, true))
}

func (s *Server) handleSetMarketplaceSkillEnabled(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	skillID := chi.URLParam(r, "id")
	var req struct {
		WorkspaceID string `json:"workspace_id"`
		Enabled     bool   `json:"enabled"`
		SandboxID   string `json:"sandbox_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	workspaceID := strings.TrimSpace(req.WorkspaceID)
	if workspaceID == "" && strings.TrimSpace(req.SandboxID) != "" && s.Sandboxes != nil {
		if sbx, ok := s.Sandboxes.Get(strings.TrimSpace(req.SandboxID)); ok && sbx != nil {
			if sbx.MetadataString("user_id") != userID {
				http.Error(w, "sandbox not found", http.StatusNotFound)
				return
			}
			workspaceID = sbx.WorkspaceID
		}
	}
	if workspaceID != "" {
		if _, ok := s.requireWorkspaceMember(w, r, workspaceID); !ok {
			return
		}
	}

	record, err := s.DB.GetMarketplaceSkill(userID, workspaceID, skillID)
	if err != nil {
		http.Error(w, "failed to get skill", http.StatusInternalServerError)
		return
	}
	if record == nil {
		http.Error(w, "skill not found", http.StatusNotFound)
		return
	}
	if err := s.DB.SetUserSkillEnabled(userID, workspaceID, skillID, req.Enabled); err != nil {
		http.Error(w, "failed to update skill enabled state", http.StatusInternalServerError)
		return
	}

	synced := false
	if sandboxID := strings.TrimSpace(req.SandboxID); sandboxID != "" && s.Sandboxes != nil {
		if sbx, ok := s.Sandboxes.Get(sandboxID); ok && sbx != nil && sbx.MetadataString("user_id") == userID {
			if workspaceID == "" || sbx.WorkspaceID == workspaceID {
				if err := s.syncPublishedSkillsToSandbox(sbx); err == nil {
					synced = true
				}
			}
		}
	} else {
		go s.syncPublishedSkillsToMatchingRunningSandboxes("user", userID)
	}

	record.Enabled = req.Enabled
	writeJSON(w, map[string]interface{}{
		"skill":  marketplaceSkillResponseFromRecord(record, true),
		"synced": synced,
	})
}

func (s *Server) handleCreatePersonalSkill(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	var req struct {
		WorkspaceID     string                 `json:"workspace_id"`
		SandboxID       string                 `json:"sandbox_id"`
		SkillKey        string                 `json:"skill_key"`
		Title           string                 `json:"title"`
		Summary         string                 `json:"summary"`
		ContentMarkdown string                 `json:"content_markdown"`
		Source          string                 `json:"source"`
		Tags            []string               `json:"tags"`
		Metadata        map[string]interface{} `json:"metadata"`
		Enabled         *bool                  `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	workspaceID, ok := s.resolveSkillWorkspace(w, r, userID, req.WorkspaceID, req.SandboxID)
	if !ok {
		return
	}
	title, summary := extractSkillTitleAndSummary(req.Title, req.ContentMarkdown)
	if strings.TrimSpace(req.Summary) != "" {
		summary = strings.TrimSpace(req.Summary)
	}
	if strings.TrimSpace(title) == "" {
		http.Error(w, "title required", http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(req.ContentMarkdown) == "" {
		http.Error(w, "content_markdown required", http.StatusBadRequest)
		return
	}
	enabled := true
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	metadata := req.Metadata
	if metadata == nil {
		metadata = map[string]interface{}{}
	}
	metadata["source"] = fallback(strings.TrimSpace(req.Source), "manual_create")
	metadata["tags"] = req.Tags
	metadata["created_by_user_at"] = time.Now().UTC().Format(time.RFC3339)
	metaJSON, _ := json.Marshal(metadata)
	skill, publication, err := s.DB.CreatePersonalSkill(dbpkg.PersonalSkillInput{
		UserID:          userID,
		WorkspaceID:     workspaceID,
		SkillKey:        req.SkillKey,
		Title:           title,
		Summary:         summary,
		ContentMarkdown: req.ContentMarkdown,
		Metadata:        metaJSON,
		Enabled:         enabled,
	})
	if err != nil {
		log.Printf("skills: failed to create personal skill for user %s workspace %s: %v", userID, workspaceID, err)
		http.Error(w, "failed to create skill: "+err.Error(), http.StatusInternalServerError)
		return
	}
	s.syncSkillsAfterUserMutation(req.SandboxID, userID, workspaceID)
	writeJSON(w, map[string]interface{}{
		"skill":  marketplaceSkillResponseFromRecord(&dbpkg.MarketplaceSkill{Skill: skill, Publication: publication, Enabled: enabled}, true),
		"synced": strings.TrimSpace(req.SandboxID) != "",
	})
}

func (s *Server) handleUpdatePersonalSkill(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	skillID := chi.URLParam(r, "id")
	var req struct {
		WorkspaceID     string                 `json:"workspace_id"`
		SandboxID       string                 `json:"sandbox_id"`
		Title           string                 `json:"title"`
		Summary         string                 `json:"summary"`
		ContentMarkdown string                 `json:"content_markdown"`
		Tags            []string               `json:"tags"`
		Metadata        map[string]interface{} `json:"metadata"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	workspaceID, ok := s.resolveSkillWorkspace(w, r, userID, req.WorkspaceID, req.SandboxID)
	if !ok {
		return
	}
	if strings.TrimSpace(req.Title) == "" || strings.TrimSpace(req.ContentMarkdown) == "" {
		http.Error(w, "title and content_markdown required", http.StatusBadRequest)
		return
	}
	existingRecord, err := s.DB.GetMarketplaceSkill(userID, workspaceID, skillID)
	if err != nil {
		http.Error(w, "failed to get skill", http.StatusInternalServerError)
		return
	}
	metadata := mergeSkillMetadataForUserEdit(nil, req.Metadata)
	if existingRecord != nil && existingRecord.Skill != nil && existingRecord.Skill.UserID == userID {
		metadata = mergeSkillMetadataForUserEdit(existingRecord.Skill.Metadata, req.Metadata)
	}
	metadata["tags"] = req.Tags
	metadata["updated_by_user_at"] = time.Now().UTC().Format(time.RFC3339)
	metaJSON, _ := json.Marshal(metadata)
	skill, err := s.DB.UpdateOwnedPersonalSkill(userID, skillID, dbpkg.PersonalSkillInput{
		Title:           req.Title,
		Summary:         req.Summary,
		ContentMarkdown: req.ContentMarkdown,
		Metadata:        metaJSON,
	})
	if err != nil {
		log.Printf("skills: failed to update personal skill %s for user %s workspace %s: %v", skillID, userID, workspaceID, err)
		http.Error(w, "failed to update skill: "+err.Error(), http.StatusInternalServerError)
		return
	}
	if skill == nil {
		http.Error(w, "skill not found", http.StatusNotFound)
		return
	}
	s.syncSkillsAfterUserMutation(req.SandboxID, userID, workspaceID)
	record, _ := s.DB.GetMarketplaceSkill(userID, workspaceID, skillID)
	writeJSON(w, map[string]interface{}{
		"skill":  marketplaceSkillResponseFromRecord(record, true),
		"synced": strings.TrimSpace(req.SandboxID) != "",
	})
}

func (s *Server) handleDeletePersonalSkill(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	workspaceID, ok := s.resolveSkillWorkspace(w, r, userID, r.URL.Query().Get("workspace_id"), r.URL.Query().Get("sandbox_id"))
	if !ok {
		return
	}
	deleted, err := s.DB.DeleteOwnedPersonalSkill(userID, chi.URLParam(r, "id"))
	if err != nil {
		log.Printf("skills: failed to delete personal skill %s for user %s workspace %s: %v", chi.URLParam(r, "id"), userID, workspaceID, err)
		http.Error(w, "failed to delete skill: "+err.Error(), http.StatusInternalServerError)
		return
	}
	if !deleted {
		http.Error(w, "skill not found", http.StatusNotFound)
		return
	}
	s.syncSkillsAfterUserMutation(r.URL.Query().Get("sandbox_id"), userID, workspaceID)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleImportWorkspaceSkills(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	var req struct {
		WorkspaceID string `json:"workspace_id"`
		SandboxID   string `json:"sandbox_id"`
		Skills      []struct {
			SkillKey        string `json:"skill_key"`
			Title           string `json:"title"`
			Summary         string `json:"summary"`
			ContentMarkdown string `json:"content_markdown"`
			SourcePath      string `json:"source_path"`
		} `json:"skills"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	workspaceID, ok := s.resolveSkillWorkspace(w, r, userID, req.WorkspaceID, req.SandboxID)
	if !ok {
		return
	}
	var created []marketplaceSkillResponse
	for _, item := range req.Skills {
		content := strings.TrimSpace(item.ContentMarkdown)
		if content == "" {
			continue
		}
		title, summary := extractSkillTitleAndSummary(item.Title, content)
		if strings.TrimSpace(item.Summary) != "" {
			summary = strings.TrimSpace(item.Summary)
		}
		if strings.TrimSpace(title) == "" {
			title = item.SkillKey
		}
		metaJSON, _ := json.Marshal(map[string]interface{}{
			"source":      "workspace_file",
			"source_path": strings.TrimSpace(item.SourcePath),
			"imported_at": time.Now().UTC().Format(time.RFC3339),
		})
		skill, pub, err := s.DB.CreatePersonalSkill(dbpkg.PersonalSkillInput{
			UserID:          userID,
			WorkspaceID:     workspaceID,
			SkillKey:        item.SkillKey,
			Title:           title,
			Summary:         summary,
			ContentMarkdown: content,
			Metadata:        metaJSON,
			Enabled:         true,
		})
		if err != nil {
			log.Printf("skills: failed to import workspace skill %s for user %s workspace %s: %v", item.SkillKey, userID, workspaceID, err)
			http.Error(w, "failed to import workspace skills: "+err.Error(), http.StatusInternalServerError)
			return
		}
		created = append(created, marketplaceSkillResponseFromRecord(&dbpkg.MarketplaceSkill{Skill: skill, Publication: pub, Enabled: true}, true))
	}
	s.syncSkillsAfterUserMutation(req.SandboxID, userID, workspaceID)
	writeJSON(w, map[string]interface{}{"skills": created, "count": len(created)})
}

func (s *Server) handleDistillSkillDraft(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	var req struct {
		WorkspaceID string `json:"workspace_id"`
		SandboxID   string `json:"sandbox_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid json", http.StatusBadRequest)
		return
	}
	workspaceID, ok := s.resolveSkillWorkspace(w, r, userID, req.WorkspaceID, req.SandboxID)
	if !ok {
		return
	}
	archives, err := s.DB.ListSessionArchivesByUser(userID, 12)
	if err != nil {
		http.Error(w, "failed to load session archives", http.StatusInternalServerError)
		return
	}
	recent := recentSessionArchivesForSkill(archives, nullableString(workspaceID))
	var memory *dbpkg.StudentMemory
	if workspaceID != "" {
		memory, _ = s.DB.GetStudentMemory(userID, &workspaceID, "teaching_memory")
	} else {
		memory, _ = s.DB.GetStudentMemory(userID, nil, "teaching_memory")
	}
	title := "会话复用 Skill"
	summary := "从最近会话和项目记忆提炼的可复用操作经验。"
	content := renderManualSkillDraft(title, summary, memory, recent)
	if len(recent) > 0 {
		title = strings.TrimPrefix(buildSkillCandidateTitle(recent), "Skill Candidate: ")
		summary = buildSkillCandidateSummary(recent, memory)
		content = renderManualSkillDraft(title, summary, memory, recent)
	}
	writeJSON(w, map[string]interface{}{
		"title":            title,
		"summary":          summary,
		"skill_key":        strings.ToLower(strings.ReplaceAll(title, " ", "-")),
		"content_markdown": content,
	})
}

func (s *Server) handleSyncSandboxSkills(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	if s.Sandboxes == nil {
		http.Error(w, "sandbox store unavailable", http.StatusInternalServerError)
		return
	}
	sbx, ok := s.Sandboxes.Get(chi.URLParam(r, "id"))
	if !ok || sbx == nil || sbx.MetadataString("user_id") != userID {
		http.Error(w, "sandbox not found", http.StatusNotFound)
		return
	}
	if err := s.syncPublishedSkillsToSandbox(sbx); err != nil {
		log.Printf("failed to sync skills for sandbox %s: %v", sbx.ID, err)
		http.Error(w, "failed to sync skills", http.StatusInternalServerError)
		return
	}
	writeJSON(w, map[string]interface{}{"ok": true, "synced": true})
}

func parseSkillLimit(raw string) int {
	limit, _ := strconv.Atoi(strings.TrimSpace(raw))
	if limit <= 0 {
		return 100
	}
	if limit > 200 {
		return 200
	}
	return limit
}

func (s *Server) skillRequestWorkspaceID(w http.ResponseWriter, r *http.Request, userID string) (string, bool) {
	workspaceID := strings.TrimSpace(r.URL.Query().Get("workspace_id"))
	if workspaceID == "" {
		workspaceID = strings.TrimSpace(r.URL.Query().Get("workspaceId"))
	}
	if workspaceID == "" {
		sandboxID := strings.TrimSpace(r.URL.Query().Get("sandbox_id"))
		if sandboxID == "" {
			sandboxID = strings.TrimSpace(r.URL.Query().Get("sandboxId"))
		}
		if sandboxID != "" && s.Sandboxes != nil {
			if sbx, ok := s.Sandboxes.Get(sandboxID); ok && sbx != nil {
				if sbx.MetadataString("user_id") != userID {
					http.Error(w, "sandbox not found", http.StatusNotFound)
					return "", false
				}
				workspaceID = sbx.WorkspaceID
			}
		}
	}
	if workspaceID != "" {
		if _, ok := s.requireWorkspaceMember(w, r, workspaceID); !ok {
			return "", false
		}
	}
	return workspaceID, true
}

func (s *Server) resolveSkillWorkspace(w http.ResponseWriter, r *http.Request, userID, workspaceID, sandboxID string) (string, bool) {
	workspaceID = strings.TrimSpace(workspaceID)
	sandboxID = strings.TrimSpace(sandboxID)
	if workspaceID == "" && sandboxID != "" && s.Sandboxes != nil {
		if sbx, ok := s.Sandboxes.Get(sandboxID); ok && sbx != nil {
			if sbx.MetadataString("user_id") != userID {
				http.Error(w, "sandbox not found", http.StatusNotFound)
				return "", false
			}
			workspaceID = sbx.WorkspaceID
		}
	}
	if workspaceID != "" {
		if _, ok := s.requireWorkspaceMember(w, r, workspaceID); !ok {
			return "", false
		}
	}
	return workspaceID, true
}

func (s *Server) syncSkillsAfterUserMutation(sandboxID, userID, workspaceID string) {
	sandboxID = strings.TrimSpace(sandboxID)
	if sandboxID != "" && s.Sandboxes != nil {
		if sbx, ok := s.Sandboxes.Get(sandboxID); ok && sbx != nil && sbx.MetadataString("user_id") == userID {
			if err := s.syncPublishedSkillsToSandbox(sbx); err != nil {
				log.Printf("failed to sync skills after mutation to sandbox %s: %v", sandboxID, err)
			}
			return
		}
	}
	go s.syncPublishedSkillsToMatchingRunningSandboxes("user", userID)
}

func mergeSkillMetadataForUserEdit(existingRaw json.RawMessage, next map[string]interface{}) map[string]interface{} {
	merged := map[string]interface{}{}
	for key, value := range next {
		merged[key] = value
	}
	if merged == nil {
		merged = map[string]interface{}{}
	}

	existing := map[string]interface{}{}
	if len(existingRaw) > 0 {
		_ = json.Unmarshal(existingRaw, &existing)
	}
	packagePath := strings.TrimSpace(asString(existing["package_path"]))
	if packagePath == "" {
		merged["source"] = fallback(asString(merged["source"]), "manual_edit")
		return merged
	}

	preserveKeys := []string{
		"source",
		"package_path",
		"package_root",
		"entrypoint",
		"original_filename",
		"asset_count",
		"script_count",
		"template_count",
		"package_size",
		"file_count",
		"files",
		"manifest",
		"imported_at",
	}
	for _, key := range preserveKeys {
		if value, ok := existing[key]; ok {
			merged[key] = value
		}
	}
	if strings.TrimSpace(asString(merged["source"])) == "" {
		merged["source"] = "upload_zip"
	}
	return merged
}

func asString(value interface{}) string {
	if text, ok := value.(string); ok {
		return text
	}
	return ""
}

func dbSandboxMetadataString(sbx *dbpkg.Sandbox, key string) string {
	if sbx == nil || len(sbx.Metadata) == 0 || strings.TrimSpace(key) == "" {
		return ""
	}
	var metadata map[string]interface{}
	if err := json.Unmarshal(sbx.Metadata, &metadata); err != nil {
		return ""
	}
	return asString(metadata[key])
}

func renderManualSkillDraft(title, summary string, memory *dbpkg.StudentMemory, archives []*dbpkg.SessionArchive) string {
	var b strings.Builder
	b.WriteString("---\n")
	b.WriteString("name: " + fallback(strings.TrimSpace(title), "session-skill") + "\n")
	if strings.TrimSpace(summary) != "" {
		b.WriteString("description: " + strings.TrimSpace(summary) + "\n")
	}
	b.WriteString("---\n\n")
	b.WriteString("# " + fallback(strings.TrimSpace(title), "会话复用 Skill") + "\n\n")
	b.WriteString("## 适用场景\n\n")
	b.WriteString("- 当后续会话需要延续类似任务、代码结构或排障经验时使用。\n")
	b.WriteString("- 当用户提到继续完善最近项目时，先读取项目文件和最近交接摘要。\n\n")
	b.WriteString("## 使用步骤\n\n")
	b.WriteString("- 先确认当前工作区、关键入口文件和最近一次任务目标。\n")
	b.WriteString("- 复用下面的项目记忆和会话证据，避免重复询问已经明确的信息。\n")
	b.WriteString("- 如果上下文过旧，优先用文件树中的真实代码校准结论。\n\n")
	if memory != nil && strings.TrimSpace(memory.ContentMarkdown) != "" {
		b.WriteString("## 项目记忆\n\n")
		b.WriteString(clampText(strings.TrimSpace(memory.ContentMarkdown), 1600))
		b.WriteString("\n\n")
	}
	if len(archives) > 0 {
		b.WriteString("## 最近会话证据\n\n")
		for _, archive := range archives {
			if archive == nil {
				continue
			}
			b.WriteString("- " + fallback(strings.TrimSpace(archive.Title), archive.ID))
			if strings.TrimSpace(archive.Summary) != "" {
				b.WriteString("：" + clampText(strings.TrimSpace(archive.Summary), 220))
			}
			b.WriteString("\n")
		}
		b.WriteString("\n")
	}
	b.WriteString("## 注意事项\n\n")
	b.WriteString("- 不要把本 Skill 当成唯一事实来源；涉及代码实现时必须读取当前文件。\n")
	b.WriteString("- 只在用户当前任务和本 Skill 明显相关时启用。\n")
	return b.String()
}

func marketplaceSkillResponses(records []*dbpkg.MarketplaceSkill, includeContent bool) []marketplaceSkillResponse {
	out := make([]marketplaceSkillResponse, 0, len(records))
	for _, record := range records {
		out = append(out, marketplaceSkillResponseFromRecord(record, includeContent))
	}
	return out
}

func dedupeMarketplaceSkillsByKey(records []*dbpkg.MarketplaceSkill) []*dbpkg.MarketplaceSkill {
	if len(records) <= 1 {
		return records
	}
	seen := map[string]bool{}
	out := make([]*dbpkg.MarketplaceSkill, 0, len(records))
	for _, record := range records {
		if record == nil || record.Skill == nil {
			continue
		}
		key := strings.TrimSpace(record.Skill.SkillKey)
		if key == "" {
			key = record.Skill.ID
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, record)
	}
	return out
}

func marketplaceSkillResponseFromRecord(record *dbpkg.MarketplaceSkill, includeContent bool) marketplaceSkillResponse {
	if record == nil || record.Skill == nil || record.Publication == nil {
		return marketplaceSkillResponse{}
	}
	skill := record.Skill
	publication := record.Publication
	metadata := map[string]interface{}{}
	if len(skill.Metadata) > 0 {
		_ = json.Unmarshal(skill.Metadata, &metadata)
	}
	resp := marketplaceSkillResponse{
		ID:            skill.ID,
		SkillKey:      skill.SkillKey,
		Title:         skill.Title,
		Summary:       skill.Summary,
		Status:        skill.Status,
		ScopeType:     skill.ScopeType,
		ScopeID:       skill.ScopeID,
		TargetType:    publication.TargetType,
		TargetID:      publication.TargetID,
		InjectionMode: publication.InjectionMode,
		Enabled:       record.Enabled,
		Metadata:      metadata,
		UpdatedAt:     skill.UpdatedAt.Format("2006-01-02T15:04:05Z07:00"),
		PublishedAt:   publication.PublishedAt.Format("2006-01-02T15:04:05Z07:00"),
	}
	if skill.WorkspaceID.Valid {
		resp.WorkspaceID = skill.WorkspaceID.String
	}
	if includeContent {
		resp.ContentMarkdown = skill.ContentMarkdown
	}
	return resp
}
