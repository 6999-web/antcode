package server

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	"github.com/agentserver/agentserver/internal/db"
	"github.com/go-chi/chi/v5"
)

const platformLLMConfigKey = "platform_llm_config"

type platformLLMConfig struct {
	BaseURL string         `json:"base_url"`
	APIKey  string         `json:"api_key"`
	Models  []db.LLMModel  `json:"models"`
	Sources []db.LLMSource `json:"sources"`
}

// requireAdmin is a middleware that checks if the authenticated user has the admin role.
func (s *Server) requireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		userID := auth.UserIDFromContext(r.Context())
		user, err := s.Auth.GetUserByID(userID)
		if err != nil || user == nil {
			http.Error(w, "user not found", http.StatusNotFound)
			return
		}
		if user.Role != "admin" {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleAdminListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := s.DB.ListAllUsers()
	if err != nil {
		log.Printf("admin: failed to list users: %v", err)
		http.Error(w, "failed to list users", http.StatusInternalServerError)
		return
	}

	type adminUserResponse struct {
		ID        string  `json:"id"`
		Email     string  `json:"email"`
		Name      *string `json:"name"`
		Role      string  `json:"role"`
		Status    string  `json:"status"`
		CreatedAt string  `json:"created_at"`
	}

	resp := make([]adminUserResponse, len(users))
	for i, u := range users {
		status := u.Status
		if status == "" {
			status = "active"
		}
		resp[i] = adminUserResponse{
			ID:        u.ID,
			Email:     u.Email,
			Name:      u.Name,
			Role:      u.Role,
			Status:    status,
			CreatedAt: u.CreatedAt.Format(time.RFC3339),
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleAdminListWorkspaces(w http.ResponseWriter, r *http.Request) {
	workspaces, err := s.DB.ListAllWorkspacesAdmin()
	if err != nil {
		log.Printf("admin: failed to list workspaces: %v", err)
		http.Error(w, "failed to list workspaces", http.StatusInternalServerError)
		return
	}

	rd := s.getResourceDefaults()

	type ownerInfo struct {
		ID      string  `json:"id"`
		Email   string  `json:"email"`
		Name    *string `json:"name"`
		Picture *string `json:"picture"`
	}
	type adminWorkspaceResponse struct {
		ID           string     `json:"id"`
		Name         string     `json:"name"`
		CreatedAt    string     `json:"created_at"`
		UpdatedAt    string     `json:"updated_at"`
		Owner        *ownerInfo `json:"owner"`
		SandboxCount int        `json:"sandbox_count"`
		MaxSandboxes int        `json:"max_sandboxes"`
	}

	resp := make([]adminWorkspaceResponse, len(workspaces))
	for i, ws := range workspaces {
		r := adminWorkspaceResponse{
			ID:           ws.ID,
			Name:         ws.Name,
			CreatedAt:    ws.CreatedAt.Format(time.RFC3339),
			UpdatedAt:    ws.UpdatedAt.Format(time.RFC3339),
			SandboxCount: ws.SandboxCount,
			MaxSandboxes: rd.MaxSandboxesPerWorkspace,
		}
		if ws.OwnerID != nil {
			ownerEmail := ""
			if ws.OwnerEmail != nil {
				ownerEmail = *ws.OwnerEmail
			}
			r.Owner = &ownerInfo{
				ID:      *ws.OwnerID,
				Email:   ownerEmail,
				Name:    ws.OwnerName,
				Picture: ws.OwnerPicture,
			}
		}
		// Check for workspace-level quota override.
		if wq, err := s.DB.GetWorkspaceQuota(ws.ID); err == nil && wq != nil && wq.MaxSandboxes != nil {
			r.MaxSandboxes = *wq.MaxSandboxes
		}
		resp[i] = r
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleAdminListSandboxes(w http.ResponseWriter, r *http.Request) {
	sandboxes, err := s.DB.ListAllSandboxes()
	if err != nil {
		log.Printf("admin: failed to list sandboxes: %v", err)
		http.Error(w, "failed to list sandboxes", http.StatusInternalServerError)
		return
	}

	type adminSandboxResponse struct {
		ID             string  `json:"id"`
		Name           string  `json:"name"`
		WorkspaceID    string  `json:"workspace_id"`
		NodeID         string  `json:"node_id,omitempty"`
		RuntimeHost    string  `json:"runtime_host,omitempty"`
		RuntimePort    int     `json:"runtime_port,omitempty"`
		Type           string  `json:"type"`
		Status         string  `json:"status"`
		CreatedAt      string  `json:"created_at"`
		LastActivityAt *string `json:"last_activity_at"`
		IsLocal        bool    `json:"is_local"`
	}

	resp := make([]adminSandboxResponse, len(sandboxes))
	for i, sbx := range sandboxes {
		r := adminSandboxResponse{
			ID:          sbx.ID,
			Name:        sbx.Name,
			WorkspaceID: sbx.WorkspaceID,
			NodeID:      sbx.NodeID.String,
			RuntimeHost: sbx.RuntimeHost.String,
			RuntimePort: int(sbx.RuntimePort.Int64),
			Type:        sbx.Type,
			Status:      sbx.Status,
			CreatedAt:   sbx.CreatedAt.Format(time.RFC3339),
			IsLocal:     sbx.IsLocal,
		}
		if sbx.LastActivityAt.Valid {
			s := sbx.LastActivityAt.Time.Format(time.RFC3339)
			r.LastActivityAt = &s
		}
		resp[i] = r
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleAdminUpdateUserRole(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "id")

	var req struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Role == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if req.Role != "user" && req.Role != "admin" {
		http.Error(w, "invalid role: must be 'user' or 'admin'", http.StatusBadRequest)
		return
	}

	if err := s.DB.UpdateUserRole(targetID, req.Role); err != nil {
		log.Printf("admin: failed to update user role: %v", err)
		http.Error(w, "failed to update user role", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "admin_user_role_updated",
		ResourceType: "user",
		ResourceID:   targetID,
		TargetUserID: targetID,
		Detail: map[string]interface{}{
			"role": req.Role,
		},
	})

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminUpdateUserStatus(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "id")

	var req struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Status == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if req.Status != "active" && req.Status != "disabled" {
		http.Error(w, "invalid status: must be 'active' or 'disabled'", http.StatusBadRequest)
		return
	}
	if req.Status == "disabled" && targetID == auth.UserIDFromContext(r.Context()) {
		http.Error(w, "cannot disable current user", http.StatusBadRequest)
		return
	}
	user, err := s.DB.GetUserByID(targetID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if user == nil {
		http.Error(w, "user not found", http.StatusNotFound)
		return
	}

	if err := s.DB.UpdateUserStatus(targetID, req.Status); err != nil {
		log.Printf("admin: failed to update user status: %v", err)
		http.Error(w, "failed to update user status", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "admin_user_status_updated",
		ResourceType: "user",
		ResourceID:   targetID,
		TargetUserID: targetID,
		Detail: map[string]interface{}{
			"status": req.Status,
		},
	})

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminGetQuotaDefaults(w http.ResponseWriter, r *http.Request) {
	rd := s.getResourceDefaults()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"max_workspaces_per_user":     rd.MaxWorkspacesPerUser,
		"max_sandboxes_per_workspace": rd.MaxSandboxesPerWorkspace,
		"max_workspace_drive_size":    rd.MaxWorkspaceDriveSize,
		"max_sandbox_cpu":             rd.MaxSandboxCPU,
		"max_sandbox_memory":          rd.MaxSandboxMemory,
		"max_idle_timeout":            rd.MaxIdleTimeout,
		"ws_max_total_cpu":            rd.WsMaxTotalCPU,
		"ws_max_total_memory":         rd.WsMaxTotalMemory,
		"ws_max_idle_timeout":         rd.WsMaxIdleTimeout,
	})
}

func (s *Server) handleAdminSetQuotaDefaults(w http.ResponseWriter, r *http.Request) {
	var req struct {
		MaxWorkspacesPerUser     *int   `json:"max_workspaces_per_user"`
		MaxSandboxesPerWorkspace *int   `json:"max_sandboxes_per_workspace"`
		MaxWorkspaceDriveSize    *int64 `json:"max_workspace_drive_size"`
		MaxSandboxCPU            *int   `json:"max_sandbox_cpu"`
		MaxSandboxMemory         *int64 `json:"max_sandbox_memory"`
		MaxIdleTimeout           *int   `json:"max_idle_timeout"`
		WsMaxTotalCPU            *int   `json:"ws_max_total_cpu"`
		WsMaxTotalMemory         *int64 `json:"ws_max_total_memory"`
		WsMaxIdleTimeout         *int   `json:"ws_max_idle_timeout"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	if req.MaxWorkspacesPerUser != nil {
		if *req.MaxWorkspacesPerUser < 0 {
			http.Error(w, "max_workspaces_per_user must be >= 0", http.StatusBadRequest)
			return
		}
		if err := s.DB.SetSystemSetting(settingKeyMaxWorkspaces, strconv.Itoa(*req.MaxWorkspacesPerUser)); err != nil {
			log.Printf("admin: failed to set quota default: %v", err)
			http.Error(w, "failed to save setting", http.StatusInternalServerError)
			return
		}
	}
	if req.MaxSandboxesPerWorkspace != nil {
		if *req.MaxSandboxesPerWorkspace < 0 {
			http.Error(w, "max_sandboxes_per_workspace must be >= 0", http.StatusBadRequest)
			return
		}
		if err := s.DB.SetSystemSetting(settingKeyMaxSandboxes, strconv.Itoa(*req.MaxSandboxesPerWorkspace)); err != nil {
			log.Printf("admin: failed to set quota default: %v", err)
			http.Error(w, "failed to save setting", http.StatusInternalServerError)
			return
		}
	}
	if req.MaxWorkspaceDriveSize != nil {
		if err := s.DB.SetSystemSetting(settingKeyMaxWorkspaceDriveSize, strconv.FormatInt(*req.MaxWorkspaceDriveSize, 10)); err != nil {
			log.Printf("admin: failed to set quota default: %v", err)
			http.Error(w, "failed to save setting", http.StatusInternalServerError)
			return
		}
	}
	if req.MaxSandboxCPU != nil {
		if err := s.DB.SetSystemSetting(settingKeyMaxSandboxCPU, strconv.Itoa(*req.MaxSandboxCPU)); err != nil {
			log.Printf("admin: failed to set quota default: %v", err)
			http.Error(w, "failed to save setting", http.StatusInternalServerError)
			return
		}
	}
	if req.MaxSandboxMemory != nil {
		if err := s.DB.SetSystemSetting(settingKeyMaxSandboxMemory, strconv.FormatInt(*req.MaxSandboxMemory, 10)); err != nil {
			log.Printf("admin: failed to set quota default: %v", err)
			http.Error(w, "failed to save setting", http.StatusInternalServerError)
			return
		}
	}
	if req.MaxIdleTimeout != nil {
		if err := s.DB.SetSystemSetting(settingKeyMaxIdleTimeout, strconv.Itoa(*req.MaxIdleTimeout)); err != nil {
			log.Printf("admin: failed to set quota default: %v", err)
			http.Error(w, "failed to save setting", http.StatusInternalServerError)
			return
		}
	}
	if req.WsMaxTotalCPU != nil {
		if err := s.DB.SetSystemSetting(settingKeyWsMaxTotalCPU, strconv.Itoa(*req.WsMaxTotalCPU)); err != nil {
			log.Printf("admin: failed to set quota default: %v", err)
			http.Error(w, "failed to save setting", http.StatusInternalServerError)
			return
		}
	}
	if req.WsMaxTotalMemory != nil {
		if err := s.DB.SetSystemSetting(settingKeyWsMaxTotalMemory, strconv.FormatInt(*req.WsMaxTotalMemory, 10)); err != nil {
			log.Printf("admin: failed to set quota default: %v", err)
			http.Error(w, "failed to save setting", http.StatusInternalServerError)
			return
		}
	}
	if req.WsMaxIdleTimeout != nil {
		if err := s.DB.SetSystemSetting(settingKeyWsMaxIdleTimeout, strconv.Itoa(*req.WsMaxIdleTimeout)); err != nil {
			log.Printf("admin: failed to set quota default: %v", err)
			http.Error(w, "failed to save setting", http.StatusInternalServerError)
			return
		}
	}

	rd := s.getResourceDefaults()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"max_workspaces_per_user":     rd.MaxWorkspacesPerUser,
		"max_sandboxes_per_workspace": rd.MaxSandboxesPerWorkspace,
		"max_workspace_drive_size":    rd.MaxWorkspaceDriveSize,
		"max_sandbox_cpu":             rd.MaxSandboxCPU,
		"max_sandbox_memory":          rd.MaxSandboxMemory,
		"max_idle_timeout":            rd.MaxIdleTimeout,
		"ws_max_total_cpu":            rd.WsMaxTotalCPU,
		"ws_max_total_memory":         rd.WsMaxTotalMemory,
		"ws_max_idle_timeout":         rd.WsMaxIdleTimeout,
	})
}

func (s *Server) getPlatformLLMConfig() (*db.WorkspaceLLMConfig, error) {
	raw, err := s.DB.GetSystemSetting(platformLLMConfigKey)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}
	var cfg platformLLMConfig
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return nil, fmt.Errorf("parse platform llm config: %w", err)
	}
	return &db.WorkspaceLLMConfig{
		WorkspaceID: "__platform__",
		BaseURL:     cfg.BaseURL,
		APIKey:      cfg.APIKey,
		Models:      cfg.Models,
		Sources:     normalizeDBLLMSources(cfg.Sources, cfg.BaseURL, cfg.APIKey, cfg.Models),
	}, nil
}

func normalizeDBLLMSources(sources []db.LLMSource, baseURL, apiKey string, models []db.LLMModel) []db.LLMSource {
	if len(sources) == 0 && strings.TrimSpace(baseURL) != "" {
		sources = []db.LLMSource{db.DefaultLLMSource(baseURL, apiKey, models)}
	}
	out := make([]db.LLMSource, 0, len(sources))
	for i, source := range sources {
		source.ID = strings.TrimSpace(source.ID)
		source.Name = strings.TrimSpace(source.Name)
		source.BaseURL = strings.TrimSpace(source.BaseURL)
		source.APIKey = strings.TrimSpace(source.APIKey)
		if source.ID == "" {
			source.ID = fmt.Sprintf("source-%d", i+1)
		}
		if source.Name == "" {
			source.Name = source.ID
		}
		for j := range source.Models {
			source.Models[j].ID = strings.TrimSpace(source.Models[j].ID)
			source.Models[j].Name = strings.TrimSpace(source.Models[j].Name)
		}
		out = append(out, source)
	}
	return out
}

func firstLLMSourceFields(sources []db.LLMSource) (string, string, []db.LLMModel) {
	if len(sources) == 0 {
		return "", "", nil
	}
	return sources[0].BaseURL, sources[0].APIKey, sources[0].Models
}

func mergeLLMSourcesWithExisting(existing []db.LLMSource, incoming []db.LLMSource) []db.LLMSource {
	existingByID := make(map[string]db.LLMSource, len(existing))
	for _, source := range existing {
		if source.ID != "" {
			existingByID[source.ID] = source
		}
	}
	for i := range incoming {
		if strings.TrimSpace(incoming[i].APIKey) != "" {
			continue
		}
		if old, ok := existingByID[incoming[i].ID]; ok {
			incoming[i].APIKey = old.APIKey
		}
	}
	return incoming
}

func validateSingleLLMConfigInput(baseURL string, apiKey string, models []db.LLMModel, requireAPIKey bool) error {
	if strings.TrimSpace(baseURL) == "" {
		return fmt.Errorf("base_url is required")
	}
	u, err := url.Parse(baseURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("base_url must be a valid http or https URL")
	}
	if requireAPIKey && strings.TrimSpace(apiKey) == "" {
		return fmt.Errorf("api_key is required")
	}
	if len(models) == 0 {
		return fmt.Errorf("at least one model is required")
	}
	if len(models) > 100 {
		return fmt.Errorf("too many models (max 100)")
	}
	seenIDs := map[string]struct{}{}
	for _, m := range models {
		id := strings.TrimSpace(m.ID)
		name := strings.TrimSpace(m.Name)
		if id == "" || name == "" {
			return fmt.Errorf("each model must have a non-empty upstream model id and display name")
		}
		if strings.ContainsAny(id, " \t\r\n") {
			return fmt.Errorf("model id %q is invalid: use the upstream model id exactly as returned by /models, without spaces", id)
		}
		if _, ok := seenIDs[id]; ok {
			return fmt.Errorf("duplicate model id %q", id)
		}
		seenIDs[id] = struct{}{}
	}
	return nil
}

func validateLLMSourcesInput(sources []db.LLMSource, requireAPIKey bool) error {
	if len(sources) == 0 {
		return fmt.Errorf("至少需要配置一个模型源")
	}
	if len(sources) > 20 {
		return fmt.Errorf("模型源数量过多（最多 20 个）")
	}
	seen := map[string]struct{}{}
	for _, source := range sources {
		id := strings.TrimSpace(source.ID)
		if id == "" {
			return fmt.Errorf("每个模型源都需要唯一标识")
		}
		if _, ok := seen[id]; ok {
			return fmt.Errorf("模型源标识 %q 重复", id)
		}
		seen[id] = struct{}{}
		if err := validateSingleLLMConfigInput(source.BaseURL, source.APIKey, source.Models, requireAPIKey); err != nil {
			return fmt.Errorf("模型源 %q 配置无效：%w", strings.TrimSpace(source.Name), err)
		}
	}
	return nil
}

func validateLLMModelsReachable(baseURL, apiKey string, models []db.LLMModel) error {
	client := &http.Client{Timeout: 10 * time.Second}
	modelsURL := strings.TrimRight(strings.TrimSpace(baseURL), "/") + "/models"

	req, err := http.NewRequest(http.MethodGet, modelsURL, nil)
	if err != nil {
		return fmt.Errorf("create upstream models request: %w", err)
	}
	if key := strings.TrimSpace(apiKey); key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
		req.Header.Set("x-api-key", key)
	}

	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("request upstream /models failed: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("read upstream /models failed: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("upstream /models returned %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	ids, err := decodeUpstreamModelIDs(body)
	if err != nil {
		return fmt.Errorf("decode upstream /models failed: %w", err)
	}
	if len(ids) == 0 {
		return fmt.Errorf("upstream /models returned no model ids")
	}

	for _, model := range models {
		id := strings.TrimSpace(model.ID)
		if _, ok := ids[id]; !ok {
			return fmt.Errorf("model id %q was not found in upstream /models; please use the exact model id returned by the provider", id)
		}
	}
	return nil
}

func validateLLMSourcesReachable(sources []db.LLMSource) error {
	for _, source := range sources {
		if err := validateLLMModelsReachable(source.BaseURL, source.APIKey, source.Models); err != nil {
			return fmt.Errorf("模型源 %q 无法通过校验：%w", strings.TrimSpace(source.Name), err)
		}
	}
	return nil
}

func mergeLLMSourceWithExistingKey(existing []db.LLMSource, incoming db.LLMSource) db.LLMSource {
	if strings.TrimSpace(incoming.APIKey) != "" {
		return incoming
	}
	for _, source := range existing {
		if source.ID != "" && source.ID == incoming.ID {
			incoming.APIKey = source.APIKey
			return incoming
		}
	}
	return incoming
}

func decodeUpstreamModelIDs(body []byte) (map[string]struct{}, error) {
	var payload struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, err
	}

	ids := map[string]struct{}{}

	var stringList []string
	if err := json.Unmarshal(payload.Data, &stringList); err == nil {
		for _, id := range stringList {
			id = strings.TrimSpace(id)
			if id != "" {
				ids[id] = struct{}{}
			}
		}
		return ids, nil
	}

	var objectList []struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(payload.Data, &objectList); err == nil {
		for _, item := range objectList {
			id := strings.TrimSpace(item.ID)
			if id != "" {
				ids[id] = struct{}{}
			}
		}
		return ids, nil
	}

	return nil, fmt.Errorf("unsupported data format")
}

func (s *Server) handleAdminGetPlatformLLMConfig(w http.ResponseWriter, r *http.Request) {
	cfg, err := s.getPlatformLLMConfig()
	if err != nil {
		log.Printf("admin: failed to get platform llm config: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if cfg == nil {
		json.NewEncoder(w).Encode(map[string]interface{}{"configured": false})
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{
		"configured": true,
		"base_url":   cfg.BaseURL,
		"api_key":    maskAPIKey(cfg.APIKey),
		"models":     cfg.Models,
		"sources":    maskLLMSources(cfg.Sources),
	})
}

func (s *Server) handleAdminSetPlatformLLMConfig(w http.ResponseWriter, r *http.Request) {
	var req platformLLMConfig
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	existing, _ := s.getPlatformLLMConfig()
	req.Sources = normalizeDBLLMSources(req.Sources, req.BaseURL, req.APIKey, req.Models)
	if existing != nil {
		req.Sources = mergeLLMSourcesWithExisting(existing.Sources, req.Sources)
	}
	if err := validateLLMSourcesInput(req.Sources, false); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	req.BaseURL, req.APIKey, req.Models = firstLLMSourceFields(req.Sources)
	body, err := json.Marshal(req)
	if err != nil {
		http.Error(w, "invalid llm config", http.StatusBadRequest)
		return
	}
	if err := s.DB.SetSystemSetting(platformLLMConfigKey, string(body)); err != nil {
		log.Printf("admin: failed to set platform llm config: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	s.handleAdminGetPlatformLLMConfig(w, r)
}

func (s *Server) handleAdminTestPlatformLLMConfig(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Source db.LLMSource `json:"source"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}

	existing, _ := s.getPlatformLLMConfig()
	if existing != nil {
		req.Source = mergeLLMSourceWithExistingKey(existing.Sources, req.Source)
	}
	req.Source = normalizeDBLLMSources([]db.LLMSource{req.Source}, "", "", nil)[0]
	if strings.TrimSpace(req.Source.APIKey) == "" {
		http.Error(w, "请先填写 API Key，或保存一次后再测试已保存密钥。", http.StatusBadRequest)
		return
	}
	if err := validateSingleLLMConfigInput(req.Source.BaseURL, req.Source.APIKey, req.Source.Models, true); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := validateLLMModelsReachable(req.Source.BaseURL, req.Source.APIKey, req.Source.Models); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"ok":      true,
		"message": "连接成功，模型 ID 已通过上游 /models 校验。",
	})
}

func (s *Server) handleAdminDeletePlatformLLMConfig(w http.ResponseWriter, r *http.Request) {
	if err := s.DB.SetSystemSetting(platformLLMConfigKey, ""); err != nil {
		log.Printf("admin: failed to delete platform llm config: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{"ok": true})
}

func (s *Server) handleAdminGetUserQuota(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "id")

	rd := s.getResourceDefaults()
	defaults := map[string]interface{}{
		"max_workspaces_per_user": rd.MaxWorkspacesPerUser,
	}

	uq, err := s.DB.GetUserQuota(targetID)
	if err != nil {
		log.Printf("admin: failed to get user quota: %v", err)
		http.Error(w, "failed to get user quota", http.StatusInternalServerError)
		return
	}

	var overrides interface{}
	if uq != nil {
		overrides = map[string]interface{}{
			"max_workspaces": uq.MaxWorkspaces,
			"updated_at":     uq.UpdatedAt.Format(time.RFC3339),
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"defaults":  defaults,
		"overrides": overrides,
	})
}

func (s *Server) handleAdminSetUserQuota(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "id")

	var req struct {
		MaxWorkspaces *int `json:"max_workspaces"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	if req.MaxWorkspaces != nil && *req.MaxWorkspaces < 0 {
		http.Error(w, "max_workspaces must be >= 0", http.StatusBadRequest)
		return
	}

	if err := s.DB.SetUserQuota(targetID, req.MaxWorkspaces); err != nil {
		log.Printf("admin: failed to set user quota: %v", err)
		http.Error(w, fmt.Sprintf("failed to set user quota: %v", err), http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminDeleteUserQuota(w http.ResponseWriter, r *http.Request) {
	targetID := chi.URLParam(r, "id")

	if err := s.DB.DeleteUserQuota(targetID); err != nil {
		log.Printf("admin: failed to delete user quota: %v", err)
		http.Error(w, "failed to delete user quota", http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminGetWorkspaceQuota(w http.ResponseWriter, r *http.Request) {
	workspaceID := chi.URLParam(r, "id")

	rd := s.getResourceDefaults()
	defaults := map[string]interface{}{
		"max_sandboxes":      rd.MaxSandboxesPerWorkspace,
		"max_sandbox_cpu":    rd.MaxSandboxCPU,
		"max_sandbox_memory": rd.MaxSandboxMemory,
		"max_idle_timeout":   rd.MaxIdleTimeout,
		"max_total_cpu":      rd.WsMaxTotalCPU,
		"max_total_memory":   rd.WsMaxTotalMemory,
		"max_drive_size":     rd.MaxWorkspaceDriveSize,
		"runtime_profile":    s.getRuntimeDefaults().RuntimeProfile,
		"deps_pack_ids":      s.getRuntimeDefaults().DepsPackIDs,
		"optional_tools":     s.getRuntimeDefaults().OptionalTools,
	}

	wq, err := s.DB.GetWorkspaceQuota(workspaceID)
	if err != nil {
		log.Printf("admin: failed to get workspace quota: %v", err)
		http.Error(w, "failed to get workspace quota", http.StatusInternalServerError)
		return
	}

	var overrides interface{}
	if wq != nil {
		overrides = map[string]interface{}{
			"max_sandboxes":      wq.MaxSandboxes,
			"max_sandbox_cpu":    wq.MaxSandboxCPU,
			"max_sandbox_memory": wq.MaxSandboxMemory,
			"max_idle_timeout":   wq.MaxIdleTimeout,
			"max_total_cpu":      wq.MaxTotalCPU,
			"max_total_memory":   wq.MaxTotalMemory,
			"max_drive_size":     wq.MaxDriveSize,
			"runtime_profile":    wq.RuntimeProfile,
			"deps_pack_ids":      wq.DepsPackIDs,
			"optional_tools":     wq.OptionalTools,
			"updated_at":         wq.UpdatedAt.Format(time.RFC3339),
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"defaults":  defaults,
		"overrides": overrides,
	})
}

func (s *Server) handleAdminSetWorkspaceQuota(w http.ResponseWriter, r *http.Request) {
	workspaceID := chi.URLParam(r, "id")

	var req struct {
		MaxSandboxes     *int   `json:"max_sandboxes"`
		MaxSandboxCPU    *int   `json:"max_sandbox_cpu"`
		MaxSandboxMemory *int64 `json:"max_sandbox_memory"`
		MaxIdleTimeout   *int   `json:"max_idle_timeout"`
		MaxTotalCPU      *int   `json:"max_total_cpu"`
		MaxTotalMemory   *int64 `json:"max_total_memory"`
		MaxDriveSize     *int64 `json:"max_drive_size"`
		RuntimeProfile   *string `json:"runtime_profile"`
		DepsPackIDs      *[]string `json:"deps_pack_ids"`
		OptionalTools    *[]string `json:"optional_tools"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	if req.MaxSandboxes != nil && *req.MaxSandboxes < 0 {
		http.Error(w, "max_sandboxes must be >= 0", http.StatusBadRequest)
		return
	}

	// Fetch existing to merge partial updates.
	existing, err := s.DB.GetWorkspaceQuota(workspaceID)
	if err != nil {
		log.Printf("admin: failed to get workspace quota: %v", err)
		http.Error(w, "failed to get workspace quota", http.StatusInternalServerError)
		return
	}

	mergedSbx := req.MaxSandboxes
	mergedCPU := req.MaxSandboxCPU
	mergedMemory := req.MaxSandboxMemory
	mergedIdle := req.MaxIdleTimeout
	mergedMaxCPU := req.MaxTotalCPU
	mergedMaxMemory := req.MaxTotalMemory
	mergedDrive := req.MaxDriveSize
	mergedRuntimeProfile := req.RuntimeProfile
	var mergedDepsPackIDs []string
	var mergedOptionalTools []string
	if req.DepsPackIDs != nil {
		mergedDepsPackIDs = normalizedStringSlice(*req.DepsPackIDs)
	}
	if req.OptionalTools != nil {
		mergedOptionalTools = normalizedStringSlice(*req.OptionalTools)
	}

	if existing != nil {
		if mergedSbx == nil {
			mergedSbx = existing.MaxSandboxes
		}
		if mergedCPU == nil {
			mergedCPU = existing.MaxSandboxCPU
		}
		if mergedMemory == nil {
			mergedMemory = existing.MaxSandboxMemory
		}
		if mergedIdle == nil {
			mergedIdle = existing.MaxIdleTimeout
		}
		if mergedMaxCPU == nil {
			mergedMaxCPU = existing.MaxTotalCPU
		}
		if mergedMaxMemory == nil {
			mergedMaxMemory = existing.MaxTotalMemory
		}
		if mergedDrive == nil {
			mergedDrive = existing.MaxDriveSize
		}
		if mergedRuntimeProfile == nil {
			mergedRuntimeProfile = existing.RuntimeProfile
		}
		if req.DepsPackIDs == nil {
			mergedDepsPackIDs = existing.DepsPackIDs
		}
		if req.OptionalTools == nil {
			mergedOptionalTools = existing.OptionalTools
		}
	}
	if mergedRuntimeProfile != nil {
		trimmed := strings.TrimSpace(*mergedRuntimeProfile)
		mergedRuntimeProfile = &trimmed
		if trimmed == "" {
			mergedRuntimeProfile = nil
		}
	}

	if err := s.DB.SetWorkspaceQuota(workspaceID, mergedSbx,
		mergedCPU, mergedMemory, mergedIdle,
		mergedMaxCPU, mergedMaxMemory, mergedDrive,
		mergedRuntimeProfile, mergedDepsPackIDs, mergedOptionalTools); err != nil {
		log.Printf("admin: failed to set workspace quota: %v", err)
		http.Error(w, fmt.Sprintf("failed to set workspace quota: %v", err), http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminDeleteWorkspaceQuota(w http.ResponseWriter, r *http.Request) {
	workspaceID := chi.URLParam(r, "id")

	if err := s.DB.DeleteWorkspaceQuota(workspaceID); err != nil {
		log.Printf("admin: failed to delete workspace quota: %v", err)
		http.Error(w, "failed to delete workspace quota", http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// proxyLLMProxyRequest forwards an HTTP request to the llmproxy internal API.
func (s *Server) proxyLLMProxyRequest(w http.ResponseWriter, method, path string, body []byte) {
	if s.LLMProxyURL == "" {
		http.Error(w, "llmproxy not configured", http.StatusServiceUnavailable)
		return
	}
	url := s.LLMProxyURL + path
	req, err := http.NewRequest(method, url, nil)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if body != nil {
		req.Body = io.NopCloser(bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		log.Printf("llmproxy proxy error: %v", err)
		http.Error(w, "llmproxy unavailable", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(resp.StatusCode)
	io.Copy(w, resp.Body)
}

func (s *Server) handleAdminGetWorkspaceLLMQuota(w http.ResponseWriter, r *http.Request) {
	workspaceID := chi.URLParam(r, "id")
	s.proxyLLMProxyRequest(w, http.MethodGet, "/internal/quotas/"+workspaceID, nil)
}

func (s *Server) handleAdminSetWorkspaceLLMQuota(w http.ResponseWriter, r *http.Request) {
	workspaceID := chi.URLParam(r, "id")
	body, err := io.ReadAll(r.Body)
	if err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	s.proxyLLMProxyRequest(w, http.MethodPut, "/internal/quotas/"+workspaceID, body)
}

func (s *Server) handleAdminDeleteWorkspaceLLMQuota(w http.ResponseWriter, r *http.Request) {
	workspaceID := chi.URLParam(r, "id")
	s.proxyLLMProxyRequest(w, http.MethodDelete, "/internal/quotas/"+workspaceID, nil)
}
