package nodeagent

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/agentserver/agentserver/internal/container"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

type Config struct {
	NodeID         string
	Token          string
	CapacityCPU    int
	CapacityMemory int64
	Version        string
	BuildCommit    string
	NodeImage      string
	AgentImage     string
}

type Server struct {
	cfg          Config
	manager      *container.Manager
	updateMu     sync.Mutex
	updateStatus nodeUpdateState
}

type sandboxRequest struct {
	ID                   string                `json:"id"`
	SandboxType          string                `json:"sandbox_type"`
	UserID               string                `json:"user_id"`
	WorkspaceID          string                `json:"workspace_id"`
	WorkspaceVolumes     []process.VolumeMount `json:"workspace_volumes"`
	RuntimeProfile       string                `json:"runtime_profile"`
	DepsPackIDs          []string              `json:"deps_pack_ids"`
	OptionalTools        []string              `json:"optional_tools"`
	OpencodeToken        string                `json:"opencode_token"`
	ProxyToken           string                `json:"proxy_token"`
	OpenclawToken        string                `json:"openclaw_token"`
	NanoclawBridgeSecret string                `json:"nanoclaw_bridge_secret"`
	AssistantName        string                `json:"assistant_name"`
	CPU                  int                   `json:"cpu"`
	Memory               int64                 `json:"memory"`
	BYOKBaseURL          string                `json:"byok_base_url"`
	BYOKAPIKey           string                `json:"byok_api_key"`
	BYOKModels           []process.LLMModel    `json:"byok_models"`
	BYOKSources          []process.LLMSource   `json:"byok_sources"`
	CustomModels         []process.LLMModel    `json:"custom_models"`
}

type sandboxResponse struct {
	ID          string `json:"id"`
	NodeID      string `json:"node_id"`
	Status      string `json:"status"`
	RuntimeHost string `json:"runtime_host,omitempty"`
	RuntimePort int    `json:"runtime_port,omitempty"`
	ContainerID string `json:"container_id,omitempty"`
	Container   string `json:"container,omitempty"`
}

type sandboxExecRequest struct {
	Command []string `json:"command"`
}

type sandboxExecResponse struct {
	Output string `json:"output"`
}

type apiErrorResponse struct {
	Error   string                 `json:"error"`
	Code    string                 `json:"code,omitempty"`
	Details map[string]interface{} `json:"details,omitempty"`
}

type nodeUpdateRequest struct {
	Version    string `json:"version"`
	PackageURL string `json:"package_url"`
	SHA256     string `json:"sha256"`
	Force      bool   `json:"force"`
}

type nodeUpdateState struct {
	Status          string                 `json:"status"`
	Version         string                 `json:"version,omitempty"`
	PreviousVersion string                 `json:"previous_version,omitempty"`
	Log             string                 `json:"log,omitempty"`
	Error           string                 `json:"error,omitempty"`
	Manifest        map[string]interface{} `json:"manifest,omitempty"`
	UpdatedAt       string                 `json:"updated_at,omitempty"`
}

func New(cfg Config, manager *container.Manager) *Server {
	return &Server{
		cfg:     cfg,
		manager: manager,
	}
}

func (s *Server) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.Recoverer)
	r.Get("/healthz", s.handleHealth)
	r.Route("/v1", func(r chi.Router) {
		r.Use(s.authMiddleware)
		r.Get("/node", s.handleNode)
		r.Post("/node/update/prepare", s.handlePrepareUpdate)
		r.Post("/node/update/apply", s.handleApplyUpdate)
		r.Post("/node/update/rollback", s.handleRollbackUpdate)
		r.Get("/node/update/status", s.handleUpdateStatus)
		r.Post("/sandboxes", s.handleCreateSandbox)
		r.Get("/sandboxes/{id}", s.handleGetSandbox)
		r.Delete("/sandboxes/{id}", s.handleDeleteSandbox)
		r.Post("/sandboxes/{id}/start", s.handleStartSandbox)
		r.Post("/sandboxes/{id}/stop", s.handleStopSandbox)
		r.Post("/sandboxes/{id}/exec", s.handleExecSandbox)
		r.Get("/sandboxes/{id}/workspace-export", s.handleExportSandboxWorkspace)
		r.HandleFunc("/sandboxes/{id}/proxy/{port}", s.handleSandboxProxy)
		r.HandleFunc("/sandboxes/{id}/proxy/{port}/*", s.handleSandboxProxy)
	})
	return r
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	writeJSON(w, map[string]interface{}{
		"ok":                true,
		"node_id":           s.cfg.NodeID,
		"capacity_cpu":      s.cfg.CapacityCPU,
		"capacity_memory":   s.cfg.CapacityMemory,
		"version":           s.cfg.Version,
		"build_commit":      s.cfg.BuildCommit,
		"node_image":        s.cfg.NodeImage,
		"agent_image":       s.cfg.AgentImage,
		"docker_ok":         s.manager.DockerOK(ctx),
		"disk_free":         diskFreeBytes("/"),
		"running_sandboxes": s.manager.RunningManagedCount(ctx),
		"time":              time.Now().UTC().Format(time.RFC3339),
	})
}

func (s *Server) handleNode(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	writeJSON(w, map[string]interface{}{
		"id":                s.cfg.NodeID,
		"status":            "online",
		"capacity_cpu":      s.cfg.CapacityCPU,
		"capacity_memory":   s.cfg.CapacityMemory,
		"version":           s.cfg.Version,
		"build_commit":      s.cfg.BuildCommit,
		"node_image":        s.cfg.NodeImage,
		"agent_image":       s.cfg.AgentImage,
		"docker_ok":         s.manager.DockerOK(ctx),
		"disk_free":         diskFreeBytes("/"),
		"running_sandboxes": s.manager.RunningManagedCount(ctx),
	})
}

func (s *Server) handlePrepareUpdate(w http.ResponseWriter, r *http.Request) {
	var req nodeUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	req.Version = strings.TrimSpace(req.Version)
	if req.Version == "" {
		http.Error(w, "version required", http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	running := s.manager.RunningManagedCount(ctx)
	if running > 0 && !req.Force {
		resp := s.setUpdateState("blocked", req.Version, fmt.Sprintf("%d running sandbox(es); force required", running), "")
		writeJSON(w, resp)
		return
	}
	resp := s.setUpdateState("prepared", req.Version, "", fmt.Sprintf("ready to update; running_sandboxes=%d", running))
	writeJSON(w, resp)
}

func (s *Server) handleApplyUpdate(w http.ResponseWriter, r *http.Request) {
	var req nodeUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	req.Version = strings.TrimSpace(req.Version)
	req.PackageURL = strings.TrimSpace(req.PackageURL)
	if req.Version == "" || req.PackageURL == "" {
		http.Error(w, "version and package_url required", http.StatusBadRequest)
		return
	}
	resp, err := s.applyNodeUpdate(r.Context(), req)
	if err != nil {
		state := s.setUpdateState("failed", req.Version, err.Error(), "")
		writeJSON(w, state)
		return
	}
	writeJSON(w, resp)
}

func (s *Server) handleRollbackUpdate(w http.ResponseWriter, r *http.Request) {
	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	prev := s.updateStatus.PreviousVersion
	if prev == "" {
		prev = s.cfg.Version
	}
	s.updateStatus.Status = "rollback_recorded"
	s.updateStatus.Version = prev
	s.updateStatus.Error = ""
	s.updateStatus.Log = "rollback requested; restart the node container with the previous image if needed"
	s.updateStatus.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	writeJSON(w, s.updateStatus)
}

func (s *Server) handleUpdateStatus(w http.ResponseWriter, r *http.Request) {
	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	if s.updateStatus.Status == "" {
		s.updateStatus.Status = "idle"
		s.updateStatus.Version = s.cfg.Version
		s.updateStatus.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	writeJSON(w, s.updateStatus)
}

func (s *Server) applyNodeUpdate(ctx context.Context, req nodeUpdateRequest) (nodeUpdateState, error) {
	s.setUpdateState("downloading", req.Version, "", "downloading update package")
	tmpDir, err := os.MkdirTemp("", "agentserver-node-update-*")
	if err != nil {
		return nodeUpdateState{}, err
	}
	defer os.RemoveAll(tmpDir)
	pkgPath := filepath.Join(tmpDir, "node-update.tar.gz")
	if err := downloadFile(ctx, req.PackageURL, pkgPath); err != nil {
		return nodeUpdateState{}, err
	}
	if req.SHA256 != "" {
		sum, err := fileSHA256(pkgPath)
		if err != nil {
			return nodeUpdateState{}, err
		}
		if !strings.EqualFold(sum, req.SHA256) {
			return nodeUpdateState{}, fmt.Errorf("sha256 mismatch")
		}
	}
	manifest, imageArchive, err := extractNodeUpdatePackage(tmpDir, pkgPath)
	if err != nil {
		return nodeUpdateState{}, err
	}
	s.setUpdateState("loading_images", req.Version, "", "loading docker images")
	f, err := os.Open(imageArchive)
	if err != nil {
		return nodeUpdateState{}, err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return nodeUpdateState{}, err
	}
	defer gz.Close()
	loadLog, err := s.manager.LoadImage(ctx, gz)
	if err != nil {
		return nodeUpdateState{}, err
	}
	s.updateMu.Lock()
	previous := s.updateStatus.Version
	if previous == "" {
		previous = s.cfg.Version
	}
	s.updateStatus = nodeUpdateState{
		Status:          "recreating",
		Version:         req.Version,
		PreviousVersion: previous,
		Log:             strings.TrimSpace(loadLog + "\nimages loaded; recreating sandboxnode container"),
		Manifest:        manifest,
		UpdatedAt:       time.Now().UTC().Format(time.RFC3339),
	}
	state := s.updateStatus
	s.updateMu.Unlock()
	s.recreateSelfAsync(req.Version)
	return state, nil
}

func (s *Server) recreateSelfAsync(version string) {
	ref := currentContainerRef()
	if ref == "" {
		s.setUpdateState("loaded_recreate_required", version, "current sandboxnode container could not be identified", "images loaded; recreate sandboxnode manually")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := s.manager.StartNodeReloader(ctx, ref, s.cfg.NodeImage, version); err != nil {
		log.Printf("node %s: start sandboxnode reloader for %s failed: %v", s.cfg.NodeID, ref, err)
		s.setUpdateState("recreate_failed", version, err.Error(), "images loaded; recreate sandboxnode manually")
	}
}

func currentContainerRef() string {
	for _, key := range []string{"SANDBOX_NODE_CONTAINER_NAME", "SERVICE_NAME"} {
		if value := strings.TrimSpace(os.Getenv(key)); value != "" {
			return value
		}
	}
	host, err := os.Hostname()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(host)
}

func (s *Server) setUpdateState(status, version, errText, logText string) nodeUpdateState {
	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	prev := s.updateStatus.Version
	if prev == "" {
		prev = s.cfg.Version
	}
	s.updateStatus = nodeUpdateState{
		Status:          status,
		Version:         version,
		PreviousVersion: prev,
		Error:           errText,
		Log:             logText,
		UpdatedAt:       time.Now().UTC().Format(time.RFC3339),
	}
	return s.updateStatus
}

func (s *Server) handleCreateSandbox(w http.ResponseWriter, r *http.Request) {
	var req sandboxRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeAPIError(w, http.StatusBadRequest, "bad_request", "bad request", nil)
		return
	}
	req.ID = strings.TrimSpace(req.ID)
	if req.ID == "" {
		writeAPIError(w, http.StatusBadRequest, "id_required", "id required", nil)
		return
	}
	opts := startOptionsFromRequest(req)
	ip, err := s.manager.StartContainerWithIP(req.ID, opts)
	if err != nil {
		log.Printf("node %s: create sandbox %s failed: %v", s.cfg.NodeID, req.ID, err)
		writeSandboxStartError(w, req.ID, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(sandboxResponse{
		ID:          req.ID,
		NodeID:      s.cfg.NodeID,
		Status:      "running",
		RuntimeHost: ip,
		RuntimePort: runtimePort(req.SandboxType),
	})
}

func (s *Server) handleGetSandbox(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	info, err := s.manager.ContainerInfo(id)
	if err != nil {
		writeAPIError(w, http.StatusNotFound, "sandbox_not_found", "sandbox not found", map[string]interface{}{"sandbox_id": id})
		return
	}
	writeJSON(w, sandboxResponse{
		ID:          id,
		NodeID:      s.cfg.NodeID,
		Status:      info.State,
		RuntimeHost: info.IP,
		ContainerID: info.ID,
		Container:   info.Name,
	})
}

func (s *Server) handleDeleteSandbox(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "id_required", "id required", nil)
		return
	}
	if err := s.manager.DeleteContainer(id); err != nil {
		log.Printf("node %s: delete sandbox %s failed: %v", s.cfg.NodeID, id, err)
		writeAPIError(w, http.StatusInternalServerError, "sandbox_delete_failed", err.Error(), map[string]interface{}{"sandbox_id": id})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleStartSandbox(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	var req sandboxRequest
	_ = json.NewDecoder(r.Body).Decode(&req)
	if req.ID == "" {
		req.ID = id
	}
	ip, err := s.manager.StartContainerWithIP(id, startOptionsFromRequest(req))
	if err != nil {
		log.Printf("node %s: start sandbox %s failed: %v", s.cfg.NodeID, id, err)
		writeSandboxStartError(w, id, err)
		return
	}
	writeJSON(w, sandboxResponse{
		ID:          id,
		NodeID:      s.cfg.NodeID,
		Status:      "running",
		RuntimeHost: ip,
		RuntimePort: runtimePort(req.SandboxType),
	})
}

func (s *Server) handleStopSandbox(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "id_required", "id required", nil)
		return
	}
	if err := s.manager.Pause(id); err != nil {
		log.Printf("node %s: stop sandbox %s failed: %v", s.cfg.NodeID, id, err)
		writeAPIError(w, http.StatusInternalServerError, "sandbox_stop_failed", err.Error(), map[string]interface{}{"sandbox_id": id})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleExecSandbox(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "id_required", "id required", nil)
		return
	}
	var req sandboxExecRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeAPIError(w, http.StatusBadRequest, "bad_request", "bad request", nil)
		return
	}
	if len(req.Command) == 0 {
		writeAPIError(w, http.StatusBadRequest, "command_required", "command required", nil)
		return
	}
	for _, arg := range req.Command {
		if strings.TrimSpace(arg) == "" {
			writeAPIError(w, http.StatusBadRequest, "command_invalid", "command contains empty argument", nil)
			return
		}
	}
	output, err := s.manager.ExecSimple(r.Context(), id, req.Command)
	if err != nil {
		log.Printf("node %s: exec sandbox %s failed: %v", s.cfg.NodeID, id, err)
		writeAPIError(w, http.StatusInternalServerError, "sandbox_exec_failed", err.Error(), map[string]interface{}{"sandbox_id": id})
		return
	}
	writeJSON(w, sandboxExecResponse{Output: output})
}

func (s *Server) handleExportSandboxWorkspace(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if id == "" {
		writeAPIError(w, http.StatusBadRequest, "id_required", "id required", nil)
		return
	}
	reader, err := s.manager.ExportWorkspaceArchive(r.Context(), id)
	if err != nil {
		log.Printf("node %s: export sandbox %s workspace failed: %v", s.cfg.NodeID, id, err)
		writeAPIError(w, http.StatusInternalServerError, "workspace_export_failed", err.Error(), map[string]interface{}{"sandbox_id": id})
		return
	}
	defer reader.Close()

	w.Header().Set("Content-Type", "application/gzip")
	w.Header().Set("Content-Disposition", `attachment; filename="workspace-`+id+`.tar.gz"`)
	gzipWriter := gzip.NewWriter(w)
	defer gzipWriter.Close()

	if _, err := io.Copy(gzipWriter, reader); err != nil {
		log.Printf("node %s: stream sandbox %s workspace export failed: %v", s.cfg.NodeID, id, err)
	}
}

func (s *Server) handleSandboxProxy(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	port := strings.TrimSpace(chi.URLParam(r, "port"))
	if id == "" || !validProxyPort(port) {
		writeAPIError(w, http.StatusBadRequest, "bad_request", "bad request", nil)
		return
	}
	info, err := s.manager.ContainerInfo(id)
	if err != nil || info == nil || strings.TrimSpace(info.IP) == "" {
		writeAPIError(w, http.StatusBadGateway, "sandbox_not_ready", "sandbox not ready", map[string]interface{}{"sandbox_id": id, "port": port})
		return
	}

	target := &url.URL{
		Scheme: "http",
		Host:   info.IP + ":" + port,
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.FlushInterval = -1
	originalDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		originalDirector(req)
		remainder := chi.URLParam(r, "*")
		if remainder == "" {
			remainder = "/"
		} else if !strings.HasPrefix(remainder, "/") {
			remainder = "/" + remainder
		}
		req.URL.Path = remainder
		req.URL.RawPath = ""
		req.Host = target.Host
		req.Header.Del("X-Sandbox-Node-Token")
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		log.Printf("node %s: proxy sandbox %s port %s failed: %v", s.cfg.NodeID, id, port, err)
		if wantsHTML(r) {
			writePreviewUnavailablePage(w, id, port)
			return
		}
		writeAPIError(w, http.StatusBadGateway, "sandbox_proxy_failed", err.Error(), map[string]interface{}{"sandbox_id": id, "port": port})
	}
	proxy.ServeHTTP(w, r)
}

func wantsHTML(r *http.Request) bool {
	if r == nil {
		return false
	}
	accept := strings.ToLower(r.Header.Get("Accept"))
	return strings.Contains(accept, "text/html") || strings.Contains(accept, "application/xhtml+xml")
}

func writePreviewUnavailablePage(w http.ResponseWriter, sandboxID, port string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusBadGateway)
	_, _ = fmt.Fprintf(w, `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>预览服务未启动</title>
  <style>
    :root { color-scheme: light; --bg:#f6fbfb; --card:#ffffff; --fg:#102126; --muted:#60747b; --border:#cfe2e5; --accent:#087f83; }
    * { box-sizing: border-box; }
    body { margin:0; min-height:100vh; display:grid; place-items:center; padding:32px; background:radial-gradient(circle at 25%% 10%%,#e2f7f4,transparent 32%%),var(--bg); color:var(--fg); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
    main { width:min(680px,100%%); border:1px solid var(--border); border-radius:28px; background:rgba(255,255,255,.9); box-shadow:0 24px 70px rgba(31,74,82,.12); padding:34px; }
    .eyebrow { display:inline-flex; border:1px solid var(--border); border-radius:999px; padding:6px 12px; color:var(--accent); font-size:12px; font-weight:700; letter-spacing:.12em; text-transform:uppercase; background:#eefafa; }
    h1 { margin:18px 0 10px; font-size:28px; line-height:1.2; }
    p { color:var(--muted); line-height:1.75; margin:0 0 16px; }
    code { display:block; margin:14px 0; padding:14px 16px; border-radius:16px; border:1px solid var(--border); background:#f8fcfc; color:#0f2529; overflow:auto; }
    .meta { margin-top:18px; font-size:13px; color:var(--muted); }
    a { color:var(--accent); font-weight:700; text-decoration:none; }
  </style>
</head>
<body>
  <main>
    <span class="eyebrow">AntCode Preview</span>
    <h1>容器端口 %s 还没有服务在监听</h1>
    <p>浏览器访问的是 AntCode 统一预览代理，不需要把容器端口固定映射到服务器公网端口。请先在容器终端启动你的前端或后端服务，并确保监听地址是 <strong>0.0.0.0</strong>，不能只监听 127.0.0.1。</p>
    <code>npm run dev -- --host 0.0.0.0 --port %s</code>
    <p>如果是后端服务，可使用类似：</p>
    <code>uvicorn main:app --host 0.0.0.0 --port %s</code>
    <p>服务启动后刷新当前页面即可。</p>
    <div class="meta">sandbox: %s · port: %s · <a href="javascript:location.reload()">刷新重试</a></div>
  </main>
</body>
</html>`, port, port, port, sandboxID, port)
}

func diskFreeBytes(path string) uint64 {
	var stat syscall.Statfs_t
	if err := syscall.Statfs(path, &stat); err != nil {
		return 0
	}
	return stat.Bavail * uint64(stat.Bsize)
}

func downloadFile(ctx context.Context, rawURL, dest string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("download returned %s", resp.Status)
	}
	out, err := os.Create(dest)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, resp.Body)
	return err
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func extractNodeUpdatePackage(tmpDir, pkgPath string) (map[string]interface{}, string, error) {
	f, err := os.Open(pkgPath)
	if err != nil {
		return nil, "", err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return nil, "", err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	manifest := map[string]interface{}{}
	var imageArchive string
	for {
		header, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, "", err
		}
		if header.Typeflag != tar.TypeReg {
			continue
		}
		name := filepath.Clean(header.Name)
		base := filepath.Base(name)
		switch {
		case base == "manifest.json":
			var payload map[string]interface{}
			if err := json.NewDecoder(io.LimitReader(tr, 1<<20)).Decode(&payload); err == nil {
				manifest = payload
			}
		case strings.HasSuffix(name, "agentserver-node-images.tar.gz"):
			imageArchive = filepath.Join(tmpDir, "agentserver-node-images.tar.gz")
			out, err := os.Create(imageArchive)
			if err != nil {
				return nil, "", err
			}
			if _, err := io.Copy(out, tr); err != nil {
				out.Close()
				return nil, "", err
			}
			out.Close()
		}
	}
	if imageArchive == "" {
		return nil, "", fmt.Errorf("node image archive not found in package")
	}
	return manifest, imageArchive, nil
}

func (s *Server) authMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.TrimSpace(s.cfg.Token) == "" {
			next.ServeHTTP(w, r)
			return
		}
		token := strings.TrimSpace(r.Header.Get("X-Sandbox-Node-Token"))
		if token == "" {
			auth := strings.TrimSpace(r.Header.Get("Authorization"))
			if strings.HasPrefix(auth, "Bearer ") {
				token = strings.TrimSpace(strings.TrimPrefix(auth, "Bearer "))
			}
		}
		if token == "" || token != s.cfg.Token {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func validProxyPort(port string) bool {
	if port == "" || len(port) > 5 {
		return false
	}
	var n int
	for _, r := range port {
		if r < '0' || r > '9' {
			return false
		}
		n = n*10 + int(r-'0')
	}
	return n > 0 && n <= 65535
}

func startOptionsFromRequest(req sandboxRequest) process.StartOptions {
	return process.StartOptions{
		WorkspaceVolumes:     req.WorkspaceVolumes,
		RuntimeProfile:       req.RuntimeProfile,
		DepsPackIDs:          req.DepsPackIDs,
		OptionalTools:        req.OptionalTools,
		OpencodeToken:        req.OpencodeToken,
		ProxyToken:           req.ProxyToken,
		SandboxType:          defaultSandboxType(req.SandboxType),
		OpenclawToken:        req.OpenclawToken,
		UserID:               req.UserID,
		CPU:                  req.CPU,
		Memory:               req.Memory,
		BYOKBaseURL:          req.BYOKBaseURL,
		BYOKAPIKey:           req.BYOKAPIKey,
		BYOKModels:           req.BYOKModels,
		BYOKSources:          req.BYOKSources,
		CustomModels:         req.CustomModels,
		NanoclawBridgeSecret: req.NanoclawBridgeSecret,
		SandboxID:            req.ID,
		WorkspaceID:          req.WorkspaceID,
		AssistantName:        req.AssistantName,
	}
}

func defaultSandboxType(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return "opencode"
	}
	return value
}

func runtimePort(sandboxType string) int {
	switch defaultSandboxType(sandboxType) {
	case "opencode":
		return 4096
	case "openclaw":
		return 18789
	case "claudecode":
		return 7681
	case "nanoclaw":
		return 3002
	default:
		return 0
	}
}

func writeJSON(w http.ResponseWriter, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func writeAPIError(w http.ResponseWriter, status int, code, message string, details map[string]interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(apiErrorResponse{
		Error:   strings.TrimSpace(message),
		Code:    strings.TrimSpace(code),
		Details: details,
	})
}

func writeSandboxStartError(w http.ResponseWriter, sandboxID string, err error) {
	message := "sandbox start failed"
	if err != nil {
		message = strings.TrimSpace(err.Error())
	}
	writeAPIError(w, http.StatusInternalServerError, classifySandboxStartErrorCode(message), message, map[string]interface{}{
		"sandbox_id": sandboxID,
	})
}

func classifySandboxStartErrorCode(message string) string {
	message = strings.ToLower(strings.TrimSpace(message))
	switch {
	case strings.Contains(message, "no course dependency pack found"),
		strings.Contains(message, "course workspace environment missing"),
		strings.Contains(message, "workspace link source missing"),
		strings.Contains(message, "pack init hook missing"),
		strings.Contains(message, "tool not found in course python environment"),
		strings.Contains(message, "no course python environment found"):
		return "runtime_pack_missing"
	case strings.Contains(message, "image pull"),
		strings.Contains(message, "pull sandbox image"):
		return "runtime_image_unavailable"
	case strings.Contains(message, "timed out waiting for sandbox"),
		strings.Contains(message, "sandbox not ready"):
		return "runtime_not_ready"
	default:
		return "sandbox_start_failed"
	}
}
