package server

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/agentserver/agentserver/internal/sbxstore"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

const sandboxDeclaredServicesKey = "declared_services"

type sandboxDeclaredService struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Kind         string `json:"kind"`
	Port         int    `json:"port"`                    // externally exposed preview port
	OriginalPort int    `json:"original_port,omitempty"` // container port to reach
	Path         string `json:"path,omitempty"`
	Command      string `json:"command,omitempty"`
	Visibility   string `json:"visibility,omitempty"`
	AutoStart    bool   `json:"auto_start"`
}

type sandboxPortsResponse struct {
	PreviewBasePattern string                       `json:"preview_base_pattern,omitempty"`
	DeclaredServices   []sandboxDeclaredService     `json:"declared_services"`
	Ports              []sandboxPreviewLinkResponse `json:"ports"`
	DevHints           []string                     `json:"dev_hints"`
}

type sandboxAutostartResponse struct {
	Started []sandboxServiceStartResult  `json:"started"`
	Skipped []sandboxServiceStartResult  `json:"skipped"`
	Ports   []sandboxPreviewLinkResponse `json:"ports,omitempty"`
}

type sandboxServiceStartResult struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Port    int    `json:"port"`
	Command string `json:"command,omitempty"`
	Status  string `json:"status"`
	Message string `json:"message,omitempty"`
	LogPath string `json:"log_path,omitempty"`
	PID     string `json:"pid,omitempty"`
	URL     string `json:"url,omitempty"`
}

type multiAgentSettingsResponse struct {
	Enabled       bool     `json:"enabled"`
	Roles         []string `json:"roles"`
	MaxAgents     int      `json:"max_agents"`
	MaxRuntimeSec int      `json:"max_runtime_sec"`
	Policy        string   `json:"policy"`
}

type multiAgentRunResponse struct {
	ID              string                       `json:"id"`
	SandboxID       string                       `json:"sandbox_id"`
	ParentSessionID string                       `json:"parent_session_id,omitempty"`
	Directory       string                       `json:"directory,omitempty"`
	Status          string                       `json:"status"`
	Phase           string                       `json:"phase"`
	Goal            string                       `json:"goal"`
	Roles           []string                     `json:"roles"`
	Stages          []multiAgentStageResponse    `json:"stages"`
	ServiceURLs     []sandboxPreviewLinkResponse `json:"service_urls,omitempty"`
	StartedAt       string                       `json:"started_at"`
	UpdatedAt       string                       `json:"updated_at,omitempty"`
	CompletedAt     string                       `json:"completed_at,omitempty"`
	CancelRequested bool                         `json:"cancel_requested"`
	Result          string                       `json:"result,omitempty"`
	LastError       string                       `json:"last_error,omitempty"`
	Message         string                       `json:"message"`
}

type multiAgentStageResponse struct {
	ID        string `json:"id,omitempty"`
	Name      string `json:"name"`
	Role      string `json:"role"`
	Phase     int    `json:"phase"`
	SessionID string `json:"session_id,omitempty"`
	Status    string `json:"status"`
	Output    string `json:"output"`
	Error     string `json:"error,omitempty"`
}

func defaultMultiAgentSettings() *multiAgentSettingsResponse {
	return &multiAgentSettingsResponse{
		Enabled:       true,
		Roles:         []string{"planner", "coder", "reviewer", "tester", "runner"},
		MaxAgents:     5,
		MaxRuntimeSec: 1800,
		Policy:        "plan-code-review-test-run-fix",
	}
}

func (s *Server) handleDeclareSandboxServices(w http.ResponseWriter, r *http.Request) {
	sbx, ok := s.requireSandboxMemberFromRoute(w, r)
	if !ok {
		return
	}
	var req struct {
		Services []sandboxDeclaredService `json:"services"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	services := normalizeSandboxDeclaredServices(req.Services)
	if err := s.DB.MergeSandboxMetadata(sbx.ID, map[string]interface{}{sandboxDeclaredServicesKey: services}); err != nil {
		log.Printf("failed to update declared services for sandbox %s: %v", sbx.ID, err)
		http.Error(w, "failed to update services", http.StatusInternalServerError)
		return
	}
	resp := s.toSandboxResponse(r, mustReloadSandbox(s, sbx), authTokenFromRequest(r))
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleListSandboxPorts(w http.ResponseWriter, r *http.Request) {
	sbx, ok := s.requireSandboxMemberFromRoute(w, r)
	if !ok {
		return
	}
	origin := requestOrigin(r)
	subID := sandboxPublicID(sbx)
	declared := declaredSandboxServices(sbx.Metadata)
	ports := buildDeclaredPreviewLinks(origin, subID, declared, authTokenFromRequest(r))
	detected, err := s.detectSandboxListeningPorts(r.Context(), sbx)
	if err == nil && len(detected) > 0 {
		ports = mergePreviewLinks(ports, buildDetectedPreviewLinks(origin, subID, detected, authTokenFromRequest(r)))
	} else if err != nil {
		log.Printf("list sandbox ports: detect ports for %s failed: %v", sbx.ID, err)
	}
	resp := sandboxPortsResponse{
		PreviewBasePattern: buildPreviewBasePattern(origin, subID),
		DeclaredServices:   declared,
		Ports:              ports,
		DevHints:           buildSandboxDevHintsFromPorts(sbx.Type, detected),
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleAgentListPortForwards(w http.ResponseWriter, r *http.Request) {
	sbx := s.proxyTokenSandboxStore(w, r)
	if sbx == nil {
		return
	}
	s.writeAgentPortForwards(w, r, sbx, r.URL.Query().Get("mode") == "detected")
}

func (s *Server) handleAgentCreatePortForward(w http.ResponseWriter, r *http.Request) {
	sbx := s.proxyTokenSandboxStore(w, r)
	if sbx == nil {
		return
	}
	var req struct {
		Port         int    `json:"port"`
		OriginalPort int    `json:"original_port"`
		Name         string `json:"name"`
		Path         string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if req.Port <= 0 || req.Port > 65535 || req.OriginalPort <= 0 || req.OriginalPort > 65535 {
		http.Error(w, "port and original_port must be between 1 and 65535", http.StatusBadRequest)
		return
	}

	services := declaredSandboxServices(sbx.Metadata)
	filtered := services[:0]
	for _, svc := range services {
		if svc.Port != req.Port {
			filtered = append(filtered, svc)
		}
	}
	filtered = append(filtered, sandboxDeclaredService{
		ID:           fmt.Sprintf("manual-%d", req.Port),
		Name:         strings.TrimSpace(req.Name),
		Kind:         classifySandboxPortKind(req.OriginalPort),
		Port:         req.Port,
		OriginalPort: req.OriginalPort,
		Path:         normalizedPreviewPath(req.Path),
		Visibility:   "workspace",
	})
	services = normalizeSandboxDeclaredServices(filtered)
	if err := s.DB.MergeSandboxMetadata(sbx.ID, map[string]interface{}{sandboxDeclaredServicesKey: services}); err != nil {
		log.Printf("failed to create port forward for sandbox %s: %v", sbx.ID, err)
		http.Error(w, "failed to save port forward", http.StatusInternalServerError)
		return
	}
	s.writeAgentPortForwards(w, r, mustReloadSandbox(s, sbx), false)
}

func (s *Server) proxyTokenSandboxStore(w http.ResponseWriter, r *http.Request) *sbxstore.Sandbox {
	dbSandbox := s.extractProxyTokenSandbox(w, r)
	if dbSandbox == nil {
		return nil
	}
	sbx, ok := s.Sandboxes.Get(dbSandbox.ID)
	if !ok || sbx == nil {
		http.Error(w, "sandbox runtime not found", http.StatusNotFound)
		return nil
	}
	return sbx
}

func (s *Server) writeAgentPortForwards(w http.ResponseWriter, r *http.Request, sbx *sbxstore.Sandbox, detectedOnly bool) {
	origin := agentPortForwardOrigin(r)
	subID := sandboxPublicID(sbx)
	detected, err := s.detectSandboxListeningPorts(r.Context(), sbx)
	if err != nil {
		log.Printf("agent port forwards: detect ports for %s failed: %v", sbx.ID, err)
	}
	declared := declaredSandboxServices(sbx.Metadata)
	detectedForLinks := detected
	if !detectedOnly {
		detectedForLinks = filterMappedDetectedPorts(detected, declared)
	}
	ports := buildDetectedPreviewLinks(origin, subID, detectedForLinks, "")
	if !detectedOnly {
		declaredPorts := markDeclaredPortReachability(buildDeclaredPreviewLinks(origin, subID, declared, ""), detected)
		ports = mergePreviewLinks(declaredPorts, ports)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(sandboxPortsResponse{
		PreviewBasePattern: buildPreviewBasePattern(origin, subID),
		DeclaredServices:   declared,
		Ports:              ports,
		DevHints:           buildSandboxDevHintsFromPorts(sbx.Type, detected),
	})
}

func filterMappedDetectedPorts(detected []detectedSandboxPort, declared []sandboxDeclaredService) []detectedSandboxPort {
	mapped := make(map[int]struct{})
	for _, service := range declared {
		if service.OriginalPort > 0 && service.OriginalPort != service.Port {
			mapped[service.OriginalPort] = struct{}{}
		}
	}
	if len(mapped) == 0 {
		return detected
	}
	out := make([]detectedSandboxPort, 0, len(detected))
	for _, port := range detected {
		if _, ok := mapped[port.Port]; !ok {
			out = append(out, port)
		}
	}
	return out
}

func markDeclaredPortReachability(links []sandboxPreviewLinkResponse, detected []detectedSandboxPort) []sandboxPreviewLinkResponse {
	listeners := make(map[int]detectedSandboxPort, len(detected))
	for _, port := range detected {
		listeners[port.Port] = port
	}
	for i := range links {
		links[i].Accessible = false
		links[i].BindHost = ""
		portNumber := links[i].Port
		if links[i].OriginalPort > 0 {
			portNumber = links[i].OriginalPort
		}
		if port, ok := listeners[portNumber]; ok {
			links[i].Accessible = port.Accessible
			links[i].BindHost = port.BindHost
		}
	}
	return links
}

func agentPortForwardOrigin(r *http.Request) string {
	scheme := "http"
	if r != nil {
		if proto := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Proto"), ",")[0]); proto != "" {
			scheme = proto
		} else if r.TLS != nil {
			scheme = "https"
		}
	}
	if origin := fallbackOriginFromEnv(scheme); origin != "" {
		return origin
	}
	return requestOrigin(r)
}

func (s *Server) handleAutostartSandboxServices(w http.ResponseWriter, r *http.Request) {
	sbx, ok := s.requireSandboxMemberFromRoute(w, r)
	if !ok {
		return
	}
	if sbx.Status != sbxstore.StatusRunning {
		http.Error(w, "sandbox is not running", http.StatusConflict)
		return
	}
	var req struct {
		Services []sandboxDeclaredService `json:"services"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	services := normalizeSandboxDeclaredServices(req.Services)
	if len(services) == 0 {
		services = declaredSandboxServices(sbx.Metadata)
	}
	if len(services) == 0 {
		services = defaultSandboxDeclaredServices()
	}

	resp := sandboxAutostartResponse{}
	for _, svc := range services {
		if !svc.AutoStart {
			resp.Skipped = append(resp.Skipped, serviceStartResult(svc, "skipped", "auto_start is disabled", ""))
			continue
		}
		command := strings.TrimSpace(svc.Command)
		if command == "" {
			command = inferServiceStartCommand(svc)
		}
		if command == "" {
			resp.Skipped = append(resp.Skipped, serviceStartResult(svc, "skipped", "missing start command", ""))
			continue
		}
		result := serviceStartResult(svc, "starting", "", command)
		pid, logPath, err := s.startSandboxServiceProcess(r.Context(), sbx, svc, command)
		if err != nil {
			result.Status = "failed"
			result.Message = err.Error()
			resp.Skipped = append(resp.Skipped, result)
			continue
		}
		result.Status = "started"
		result.PID = pid
		result.LogPath = logPath
		result.URL = buildSandboxPathURL(requestOrigin(r), sandboxPublicID(sbx), fmt.Sprintf("/preview/%d%s", svc.Port, normalizedPreviewPath(svc.Path)), "")
		resp.Started = append(resp.Started, result)
	}

	if err := s.DB.MergeSandboxMetadata(sbx.ID, map[string]interface{}{
		sandboxDeclaredServicesKey: services,
		"services_last_started_at": time.Now().UTC().Format(time.RFC3339),
	}); err != nil {
		log.Printf("failed to persist autostart metadata for sandbox %s: %v", sbx.ID, err)
	}
	detected, _ := s.detectSandboxListeningPorts(r.Context(), sbx)
	resp.Ports = mergePreviewLinks(
		buildDeclaredPreviewLinks(requestOrigin(r), sandboxPublicID(sbx), services, authTokenFromRequest(r)),
		buildDetectedPreviewLinks(requestOrigin(r), sandboxPublicID(sbx), detected, authTokenFromRequest(r)),
	)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleCreateMultiAgentRun(w http.ResponseWriter, r *http.Request) {
	sbx, ok := s.requireSandboxMemberFromRoute(w, r)
	if !ok {
		return
	}
	if sbx.Status != sbxstore.StatusRunning || sbx.Type != "opencode" || strings.TrimSpace(sbx.OpencodeToken) == "" || len(opencodeRuntimeBaseURLCandidates(sbx)) == 0 {
		http.Error(w, "multi-agent requires a running opencode sandbox", http.StatusConflict)
		return
	}
	var req struct {
		Goal                       string          `json:"goal"`
		AutoStart                  bool            `json:"auto_start"`
		ParentSessionID            string          `json:"parent_session_id"`
		Directory                  string          `json:"directory"`
		Model                      json.RawMessage `json:"model"`
		Agent                      string          `json:"agent"`
		LowTokenRemainingThreshold int             `json:"low_token_remaining_threshold"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	goal := strings.TrimSpace(req.Goal)
	if goal == "" {
		goal = "Improve this project with the AntCode multi-agent coding pipeline."
	}
	userID := auth.UserIDFromContext(r.Context())
	if strings.TrimSpace(userID) == "" {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	directory := strings.TrimSpace(req.Directory)
	if directory == "" {
		directory = process.WorkspaceStudentProjectsDir
	}
	model := req.Model
	if len(model) == 0 {
		model = json.RawMessage(`{}`)
	}
	threshold := req.LowTokenRemainingThreshold
	if threshold <= 0 {
		threshold = 12000
	}
	agent := strings.TrimSpace(req.Agent)
	if agent == "" {
		agent = "build"
	}
	run := &dbpkg.MultiAgentRun{
		ID:                         "mar_" + uuid.New().String(),
		UserID:                     userID,
		WorkspaceID:                sbx.WorkspaceID,
		SandboxID:                  sbx.ID,
		ParentSessionID:            strings.TrimSpace(req.ParentSessionID),
		Directory:                  directory,
		Goal:                       goal,
		Model:                      model,
		Agent:                      agent,
		Status:                     "queued",
		Phase:                      "queued",
		LowTokenRemainingThreshold: threshold,
	}
	if err := s.DB.CreateMultiAgentRun(run); err != nil {
		log.Printf("failed to create multi-agent run for sandbox %s: %v", sbx.ID, err)
		http.Error(w, "failed to create multi-agent run", http.StatusInternalServerError)
		return
	}
	for _, spec := range defaultMultiAgentTaskSpecs() {
		if err := s.DB.CreateMultiAgentTask(&dbpkg.MultiAgentTask{
			ID:     "mat_" + uuid.New().String(),
			RunID:  run.ID,
			Role:   spec.Role,
			Phase:  spec.Phase,
			Status: "pending",
			Prompt: spec.Prompt,
		}); err != nil {
			log.Printf("failed to create multi-agent task for run %s: %v", run.ID, err)
			http.Error(w, "failed to create multi-agent tasks", http.StatusInternalServerError)
			return
		}
	}
	resp, err := s.buildMultiAgentRunResponse(r, run)
	if err != nil {
		http.Error(w, "failed to load multi-agent run", http.StatusInternalServerError)
		return
	}
	if req.AutoStart {
		detected, _ := s.detectSandboxListeningPorts(r.Context(), sbx)
		resp.ServiceURLs = mergePreviewLinks(
			buildDeclaredPreviewLinks(requestOrigin(r), sandboxPublicID(sbx), declaredSandboxServices(sbx.Metadata), authTokenFromRequest(r)),
			buildDetectedPreviewLinks(requestOrigin(r), sandboxPublicID(sbx), detected, authTokenFromRequest(r)),
		)
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleListMultiAgentRuns(w http.ResponseWriter, r *http.Request) {
	sbx, ok := s.requireSandboxMemberFromRoute(w, r)
	if !ok {
		return
	}
	runs, err := s.DB.ListMultiAgentRunsBySandbox(sbx.ID, 12)
	if err != nil {
		http.Error(w, "failed to list multi-agent runs", http.StatusInternalServerError)
		return
	}
	resp := make([]multiAgentRunResponse, 0, len(runs))
	for _, run := range runs {
		item, err := s.buildMultiAgentRunResponse(r, run)
		if err != nil {
			http.Error(w, "failed to load multi-agent run", http.StatusInternalServerError)
			return
		}
		resp = append(resp, item)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleGetMultiAgentRun(w http.ResponseWriter, r *http.Request) {
	sbx, ok := s.requireSandboxMemberFromRoute(w, r)
	if !ok {
		return
	}
	run, ok := s.requireMultiAgentRunForSandbox(w, chi.URLParam(r, "runID"), sbx.ID)
	if !ok {
		return
	}
	resp, err := s.buildMultiAgentRunResponse(r, run)
	if err != nil {
		http.Error(w, "failed to load multi-agent run", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleCancelMultiAgentRun(w http.ResponseWriter, r *http.Request) {
	sbx, ok := s.requireSandboxMemberFromRoute(w, r)
	if !ok {
		return
	}
	run, ok := s.requireMultiAgentRunForSandbox(w, chi.URLParam(r, "runID"), sbx.ID)
	if !ok {
		return
	}
	if err := s.DB.RequestMultiAgentRunCancel(run.ID); err != nil {
		http.Error(w, "failed to cancel multi-agent run", http.StatusInternalServerError)
		return
	}
	if refreshed, err := s.DB.GetMultiAgentRun(run.ID); err == nil && refreshed != nil {
		run = refreshed
	}
	resp, err := s.buildMultiAgentRunResponse(r, run)
	if err != nil {
		http.Error(w, "failed to load multi-agent run", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) requireMultiAgentRunForSandbox(w http.ResponseWriter, runID string, sandboxID string) (*dbpkg.MultiAgentRun, bool) {
	run, err := s.DB.GetMultiAgentRun(strings.TrimSpace(runID))
	if err != nil {
		http.Error(w, "failed to load multi-agent run", http.StatusInternalServerError)
		return nil, false
	}
	if run == nil || run.SandboxID != sandboxID {
		http.Error(w, "multi-agent run not found", http.StatusNotFound)
		return nil, false
	}
	return run, true
}

func (s *Server) buildMultiAgentRunResponse(r *http.Request, run *dbpkg.MultiAgentRun) (multiAgentRunResponse, error) {
	tasks, err := s.DB.ListMultiAgentTasks(run.ID)
	if err != nil {
		return multiAgentRunResponse{}, err
	}
	stages := make([]multiAgentStageResponse, 0, len(tasks))
	roles := make([]string, 0, len(tasks))
	for _, task := range tasks {
		roles = append(roles, task.Role)
		stages = append(stages, multiAgentStageResponse{
			ID:        task.ID,
			Name:      multiAgentStageName(task.Role, task.Phase),
			Role:      task.Role,
			Phase:     task.Phase,
			SessionID: task.SessionID,
			Status:    task.Status,
			Output:    task.Result,
			Error:     task.LastError,
		})
	}
	completedAt := ""
	if run.CompletedAt.Valid {
		completedAt = run.CompletedAt.Time.UTC().Format(time.RFC3339)
	}
	return multiAgentRunResponse{
		ID:              run.ID,
		SandboxID:       run.SandboxID,
		ParentSessionID: run.ParentSessionID,
		Directory:       run.Directory,
		Status:          run.Status,
		Phase:           run.Phase,
		Goal:            run.Goal,
		Roles:           roles,
		Stages:          stages,
		StartedAt:       run.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt:       run.UpdatedAt.UTC().Format(time.RFC3339),
		CompletedAt:     completedAt,
		CancelRequested: run.CancelRequested,
		Result:          run.Result,
		LastError:       run.LastError,
		Message:         multiAgentRunMessage(run),
	}, nil
}

func multiAgentStageName(role string, phase int) string {
	switch role {
	case "planner":
		return "需求拆解"
	case "reviewer":
		return "并行评审"
	case "tester":
		return "并行测试规划"
	case "coder":
		return "单写者编码"
	case "reviewer-final":
		return "并行复审"
	case "tester-final":
		return "并行验证"
	case "runner":
		return "交付汇总"
	default:
		return fmt.Sprintf("阶段 %d", phase)
	}
}

func multiAgentRunMessage(run *dbpkg.MultiAgentRun) string {
	switch run.Status {
	case "queued":
		return "多 Agent 协同任务已进入后端队列，Worker 会自动创建独立子会话执行。"
	case "running":
		return "多 Agent 协同正在运行：只读 Agent 可并行，编码阶段由单一 Coder 写入。"
	case "completed":
		return "多 Agent 协同已完成。"
	case "cancelled":
		return "多 Agent 协同已取消。"
	case "failed":
		return "多 Agent 协同执行失败，请查看阶段错误。"
	default:
		return "多 Agent 协同任务已创建。"
	}
}

func (s *Server) requireSandboxMemberFromRoute(w http.ResponseWriter, r *http.Request) (*sbxstore.Sandbox, bool) {
	id := chi.URLParam(r, "id")
	sbx, ok := s.Sandboxes.Get(id)
	if !ok {
		http.Error(w, "sandbox not found", http.StatusNotFound)
		return nil, false
	}
	if _, ok := s.requireWorkspaceMember(w, r, sbx.WorkspaceID); !ok {
		return nil, false
	}
	return sbx, true
}

func mustReloadSandbox(s *Server, fallback *sbxstore.Sandbox) *sbxstore.Sandbox {
	if s == nil || fallback == nil {
		return fallback
	}
	if fresh, ok := s.Sandboxes.Get(fallback.ID); ok && fresh != nil {
		return fresh
	}
	return fallback
}

func declaredSandboxServices(metadata map[string]interface{}) []sandboxDeclaredService {
	raw, ok := metadata[sandboxDeclaredServicesKey]
	if !ok || raw == nil {
		return defaultSandboxDeclaredServices()
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return defaultSandboxDeclaredServices()
	}
	var services []sandboxDeclaredService
	if err := json.Unmarshal(data, &services); err != nil {
		return defaultSandboxDeclaredServices()
	}
	return normalizeSandboxDeclaredServices(services)
}

func defaultSandboxDeclaredServices() []sandboxDeclaredService {
	return []sandboxDeclaredService{
		{ID: "frontend", Name: "前端", Kind: "frontend", Port: 5173, Path: "/", Command: "npm run dev -- --host 0.0.0.0 --port 5173", Visibility: "workspace", AutoStart: true},
		{ID: "backend", Name: "后端", Kind: "backend", Port: 8000, Path: "/", Command: "", Visibility: "workspace", AutoStart: false},
	}
}

func normalizeSandboxDeclaredServices(services []sandboxDeclaredService) []sandboxDeclaredService {
	if len(services) == 0 {
		return nil
	}
	out := make([]sandboxDeclaredService, 0, len(services))
	seen := map[int]struct{}{}
	for i, svc := range services {
		if svc.Port <= 0 || svc.Port > 65535 {
			continue
		}
		if _, exists := seen[svc.Port]; exists {
			continue
		}
		seen[svc.Port] = struct{}{}
		svc.ID = strings.TrimSpace(svc.ID)
		if svc.ID == "" {
			svc.ID = fmt.Sprintf("service-%d", svc.Port)
		}
		svc.Name = strings.TrimSpace(svc.Name)
		if svc.Name == "" {
			svc.Name = fmt.Sprintf("服务 %d", svc.Port)
		}
		svc.Kind = strings.ToLower(strings.TrimSpace(svc.Kind))
		if svc.Kind == "" {
			svc.Kind = classifySandboxPortKind(svc.Port)
		}
		svc.Path = normalizedPreviewPath(svc.Path)
		svc.Command = strings.TrimSpace(svc.Command)
		svc.Visibility = strings.ToLower(strings.TrimSpace(svc.Visibility))
		if svc.Visibility == "" {
			svc.Visibility = "workspace"
		}
		if i == 0 && !svc.AutoStart && strings.TrimSpace(svc.Command) != "" {
			svc.AutoStart = true
		}
		out = append(out, svc)
	}
	return out
}

func buildDeclaredPreviewLinks(origin, subID string, services []sandboxDeclaredService, authToken string) []sandboxPreviewLinkResponse {
	if strings.TrimSpace(origin) == "" || strings.TrimSpace(subID) == "" {
		return nil
	}
	if len(services) == 0 {
		services = defaultSandboxDeclaredServices()
	}
	out := make([]sandboxPreviewLinkResponse, 0, len(services))
	for _, svc := range normalizeSandboxDeclaredServices(services) {
		path := normalizedPreviewPath(svc.Path)
		out = append(out, sandboxPreviewLinkResponse{
			Label:        svc.Name,
			Port:         svc.Port,
			OriginalPort: svc.OriginalPort,
			URL:          buildSandboxPathURL(origin, subID, fmt.Sprintf("/preview/%d%s", svc.Port, path), ""),
			SubdomainURL: buildPreviewSubdomainURL(origin, subID, svc.Port, path, authToken),
			Accessible:   true,
			Kind:         svc.Kind,
			Path:         path,
			Command:      svc.Command,
			Source:       "declared",
		})
	}
	return out
}

func mergePreviewLinks(primary, secondary []sandboxPreviewLinkResponse) []sandboxPreviewLinkResponse {
	out := make([]sandboxPreviewLinkResponse, 0, len(primary)+len(secondary))
	seen := map[int]int{}
	for _, link := range primary {
		out = append(out, link)
		seen[link.Port] = len(out) - 1
	}
	for _, link := range secondary {
		if idx, ok := seen[link.Port]; ok {
			if !out[idx].Accessible && link.Accessible {
				out[idx].Accessible = true
				out[idx].BindHost = link.BindHost
			}
			if out[idx].URL == "" {
				out[idx].URL = link.URL
			}
			if out[idx].SubdomainURL == "" {
				out[idx].SubdomainURL = link.SubdomainURL
			}
			continue
		}
		out = append(out, link)
		seen[link.Port] = len(out) - 1
	}
	return out
}

func sandboxPublicID(sbx *sbxstore.Sandbox) string {
	if sbx == nil {
		return ""
	}
	if strings.TrimSpace(sbx.ShortID) != "" {
		return strings.TrimSpace(sbx.ShortID)
	}
	return strings.TrimSpace(sbx.ID)
}

func buildPreviewBasePattern(origin, subID string) string {
	if canUsePreviewSubdomain(origin) {
		u, _ := url.Parse(origin)
		if u != nil && u.Host != "" {
			return u.Scheme + "://p{port}-code-" + subID + "." + u.Host + "/"
		}
	}
	return strings.TrimRight(origin, "/") + "/sandbox/" + url.PathEscape(subID) + "/preview/{port}/"
}

func buildPreviewSubdomainURL(origin, subID string, port int, previewPath, authToken string) string {
	if !canUsePreviewSubdomain(origin) || strings.TrimSpace(subID) == "" || port <= 0 {
		return ""
	}
	u, err := url.Parse(origin)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return ""
	}
	path := normalizedPreviewPath(previewPath)
	out := u.Scheme + "://p" + strconv.Itoa(port) + "-code-" + subID + "." + u.Host + path
	if strings.TrimSpace(authToken) != "" {
		out += "?token=" + url.QueryEscape(authToken)
	}
	return out
}

func canUsePreviewSubdomain(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	host := u.Hostname()
	if host == "" || net.ParseIP(host) != nil || strings.EqualFold(host, "localhost") {
		return false
	}
	return strings.Contains(host, ".")
}

func normalizedPreviewPath(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return "/"
	}
	if !strings.HasPrefix(value, "/") {
		value = "/" + value
	}
	return value
}

func (s *Server) execSandboxCommand(ctx context.Context, sbx *sbxstore.Sandbox, command []string) (string, error) {
	if sbx == nil {
		return "", fmt.Errorf("sandbox is nil")
	}
	if !isLocalSandboxNode(sbx.NodeID) {
		client, err := s.sandboxNodeClient(sbx.NodeID)
		if err != nil {
			return "", err
		}
		return client.ExecSandbox(ctx, sbx.ID, command)
	}
	execer, ok := s.ProcessManager.(interface {
		ExecSimple(context.Context, string, []string) (string, error)
	})
	if !ok {
		return "", fmt.Errorf("sandbox exec is not available")
	}
	return execer.ExecSimple(ctx, sbx.ID, command)
}

func (s *Server) startSandboxServiceProcess(ctx context.Context, sbx *sbxstore.Sandbox, svc sandboxDeclaredService, command string) (string, string, error) {
	logPath := fmt.Sprintf(".antcode/services/%s.log", safeServiceID(svc))
	script := fmt.Sprintf(
		"cd /home/agent/projects/workspace 2>/dev/null || cd /workspace 2>/dev/null || cd /; mkdir -p .antcode/services; nohup sh -lc %s > %s 2>&1 & echo $!",
		devServiceShellQuote(command),
		devServiceShellQuote(logPath),
	)
	output, err := s.execSandboxCommand(ctx, sbx, []string{"sh", "-lc", script})
	if err != nil {
		return "", logPath, err
	}
	return strings.TrimSpace(output), logPath, nil
}

func serviceStartResult(svc sandboxDeclaredService, status, message, command string) sandboxServiceStartResult {
	if command == "" {
		command = svc.Command
	}
	return sandboxServiceStartResult{
		ID:      safeServiceID(svc),
		Name:    svc.Name,
		Port:    svc.Port,
		Command: command,
		Status:  status,
		Message: message,
	}
}

func inferServiceStartCommand(svc sandboxDeclaredService) string {
	switch svc.Kind {
	case "frontend":
		return fmt.Sprintf("npm run dev -- --host 0.0.0.0 --port %d", svc.Port)
	case "backend":
		return fmt.Sprintf("python -m uvicorn main:app --host 0.0.0.0 --port %d", svc.Port)
	default:
		return ""
	}
}

func safeServiceID(svc sandboxDeclaredService) string {
	id := strings.TrimSpace(svc.ID)
	if id == "" {
		id = fmt.Sprintf("service-%d", svc.Port)
	}
	id = strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '-'
	}, id)
	return id
}

func devServiceShellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'"
}
