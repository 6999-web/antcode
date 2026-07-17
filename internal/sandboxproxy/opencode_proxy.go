package sandboxproxy

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/nodeclient"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/agentserver/agentserver/internal/sbxstore"
)

const (
	opencodePort                    = "4096"
	pkOpencodeUIPort                = "3000"
	opencodeCookieKeyPrefix         = "oc-token"
	previewPathPrefix               = "/preview/"
	dockerSandboxContainerPrefix    = "cli-sandbox-"
	defaultOpencodeProjectDirectory = process.WorkspaceStudentProjectsDir
)

func defaultOpencodeProjectPath() string {
	slug := base64.RawURLEncoding.EncodeToString([]byte(defaultOpencodeProjectDirectory))
	return "/" + slug + "/session"
}

func sandboxInternalHost(sbx *sbxstore.Sandbox) string {
	if sbx == nil || sbx.IsLocal {
		return ""
	}
	if host := strings.TrimSpace(sbx.PodIP); host != "" {
		return host
	}
	if id := strings.TrimSpace(sbx.ID); id != "" {
		return dockerSandboxContainerPrefix + id
	}
	return ""
}

func (s *Server) usePkOpencodeWebUI() bool {
	switch strings.ToLower(strings.TrimSpace(s.OpencodeWebUI)) {
	case "pk", "prefixable", "pk-opencode":
		return true
	default:
		return false
	}
}

func (s *Server) opencodeRuntimePort() string {
	if s.usePkOpencodeWebUI() {
		return pkOpencodeUIPort
	}
	return opencodePort
}

func (s *Server) handleOpencodeAuth(w http.ResponseWriter, r *http.Request, sandboxID string) {
	s.handleOpencodeAuthRedirect(w, r, sandboxID, sandboxPathPrefix+sandboxID+defaultOpencodeProjectPath())
}

func (s *Server) handleOpencodeAuthRedirect(w http.ResponseWriter, r *http.Request, sandboxID, redirectPath string) {
	token := r.URL.Query().Get("token")
	if token == "" {
		http.Error(w, "missing token", http.StatusBadRequest)
		return
	}
	userID, ok := s.Auth.ValidateToken(token)
	if !ok {
		http.Error(w, "invalid token", http.StatusUnauthorized)
		return
	}

	sbx, found := s.Sandboxes.Resolve(sandboxID)
	if !found {
		writeErrorPage(w, errPageSandboxNotFound)
		return
	}
	isMember, err := s.DB.IsWorkspaceMember(sbx.WorkspaceID, userID)
	if err != nil || !isMember {
		writeErrorPage(w, errPageSandboxNotFound)
		return
	}

	cookie := &http.Cookie{
		Name:     opencodeCookieNameForRequest(r, sandboxID),
		Value:    token,
		Path:     opencodeCookiePathForRequest(r, sandboxID),
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int((7 * 24 * time.Hour).Seconds()),
	}
	http.SetCookie(w, cookie)
	if redirectPath == "" {
		redirectPath = sandboxPathPrefix + sandboxID + defaultOpencodeProjectPath()
	}
	http.Redirect(w, r, redirectPath, http.StatusFound)
}

func opencodeCookieNameForRequest(r *http.Request, sandboxID string) string {
	return sandboxScopedCookieName(opencodeCookieKeyPrefix, sandboxID)
}

func opencodeCookiePathForRequest(r *http.Request, sandboxID string) string {
	return sandboxScopedCookiePath(sandboxID, sandboxRouteOpencode)
}

func opencodeLoginURL(r *http.Request) string {
	host := matchedBaseDomainOrHost(r)
	if host == "" {
		return "/"
	}
	return requestOriginForRedirect(r, host)
}

func respondOpencodeAuthRequired(w http.ResponseWriter, r *http.Request) {
	if shouldRedirectOpencodeAuth(r) {
		http.Redirect(w, r, opencodeLoginURL(r), http.StatusFound)
		return
	}
	http.Error(w, "opencode authentication required", http.StatusUnauthorized)
}

func shouldRedirectOpencodeAuth(r *http.Request) bool {
	if r == nil {
		return false
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}
	accept := strings.ToLower(r.Header.Get("Accept"))
	return strings.Contains(accept, "text/html")
}

func matchedBaseDomainOrHost(r *http.Request) string {
	if r == nil {
		return ""
	}
	host := strings.TrimSpace(r.Host)
	if host != "" {
		return host
	}
	return ""
}

func requestOriginForRedirect(r *http.Request, host string) string {
	scheme := forwardedProtoForRequest(r)
	if r == nil {
		if host == "" {
			return "/"
		}
		return scheme + "://" + host + "/"
	}
	if host == "" {
		host = strings.TrimSpace(r.Host)
	}
	if host == "" {
		return "/"
	}
	return scheme + "://" + host + "/"
}

func forwardedProtoForRequest(r *http.Request) string {
	if r == nil {
		return "https"
	}
	if proto := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Proto"), ",")[0]); proto != "" {
		return proto
	}
	if r.TLS != nil {
		return "https"
	}
	return "http"
}

func isLocalPreviewHost(host string) bool {
	switch strings.ToLower(strings.TrimSpace(host)) {
	case "localhost", "127.0.0.1", "0.0.0.0":
		return true
	default:
		return false
	}
}

func rewritePreviewLocationHeader(location string, r *http.Request, sandboxID, defaultPort string) string {
	location = strings.TrimSpace(location)
	if location == "" {
		return location
	}

	host := matchedBaseDomainOrHost(r)
	origin := strings.TrimRight(requestOriginForRedirect(r, host), "/")
	if origin == "" || strings.TrimSpace(sandboxID) == "" {
		return location
	}

	previewRoot := origin + "/sandbox/" + url.PathEscape(sandboxID) + "/preview/"
	defaultPreviewBase := previewRoot + defaultPort

	if strings.HasPrefix(location, "/") {
		switch {
		case strings.HasPrefix(location, "/sandbox/"), strings.HasPrefix(location, "/api/"):
			return origin + location
		default:
			return defaultPreviewBase + location
		}
	}

	parsed, err := url.Parse(location)
	if err != nil {
		return location
	}
	if !parsed.IsAbs() {
		return location
	}

	pathValue := parsed.EscapedPath()
	if pathValue == "" {
		pathValue = "/"
	}

	if isLocalPreviewHost(parsed.Hostname()) {
		port := parsed.Port()
		if port == "" {
			port = defaultPort
		}
		return previewRoot + port + pathValue + rawQueryAndHash(parsed)
	}

	if strings.EqualFold(parsed.Host, host) || strings.EqualFold(parsed.Hostname(), strings.TrimSpace(strings.Split(host, ":")[0])) {
		switch {
		case strings.HasPrefix(pathValue, "/sandbox/"), strings.HasPrefix(pathValue, "/api/"):
			return origin + pathValue + rawQueryAndHash(parsed)
		default:
			return defaultPreviewBase + pathValue + rawQueryAndHash(parsed)
		}
	}

	return location
}

func rawQueryAndHash(u *url.URL) string {
	if u == nil {
		return ""
	}
	var suffix strings.Builder
	if u.RawQuery != "" {
		suffix.WriteByte('?')
		suffix.WriteString(u.RawQuery)
	}
	if u.Fragment != "" {
		suffix.WriteByte('#')
		suffix.WriteString(u.Fragment)
	}
	return suffix.String()
}

func (s *Server) authorizeOpencodeSandboxRequest(w http.ResponseWriter, r *http.Request, sandboxID string) (*sbxstore.Sandbox, string, bool) {
	if r.URL.Path == "/auth" {
		s.handleOpencodeAuth(w, r, sandboxID)
		return nil, "", false
	}

	cookie, err := r.Cookie(opencodeCookieNameForRequest(r, sandboxID))
	if err != nil {
		respondOpencodeAuthRequired(w, r)
		return nil, "", false
	}
	userID, ok := s.Auth.ValidateToken(cookie.Value)
	if !ok {
		respondOpencodeAuthRequired(w, r)
		return nil, "", false
	}

	sbx, found := s.Sandboxes.Resolve(sandboxID)
	if !found {
		log.Printf("opencode proxy: sandbox %s not found in store", sandboxID)
		writeErrorPage(w, errPageSandboxNotFound)
		return nil, "", false
	}
	isMember, err := s.DB.IsWorkspaceMember(sbx.WorkspaceID, userID)
	if err != nil || !isMember {
		log.Printf("opencode proxy: user %s not a member of workspace %s for sandbox %s", userID, sbx.WorkspaceID, sandboxID)
		writeErrorPage(w, errPageSandboxNotFound)
		return nil, "", false
	}

	return sbx, userID, true
}

func (s *Server) authorizePortPreviewSubdomainRequest(w http.ResponseWriter, r *http.Request, sandboxID string) (*sbxstore.Sandbox, string, bool) {
	if token := strings.TrimSpace(r.URL.Query().Get("token")); token != "" {
		userID, ok := s.Auth.ValidateToken(token)
		if !ok {
			http.Error(w, "invalid token", http.StatusUnauthorized)
			return nil, "", false
		}
		sbx, found := s.Sandboxes.Resolve(sandboxID)
		if !found {
			writeErrorPage(w, errPageSandboxNotFound)
			return nil, "", false
		}
		isMember, err := s.DB.IsWorkspaceMember(sbx.WorkspaceID, userID)
		if err != nil || !isMember {
			writeErrorPage(w, errPageSandboxNotFound)
			return nil, "", false
		}
		http.SetCookie(w, &http.Cookie{
			Name:     opencodeCookieNameForRequest(r, sandboxID),
			Value:    token,
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			MaxAge:   int((7 * 24 * time.Hour).Seconds()),
		})
		clean := *r.URL
		query := clean.Query()
		query.Del("token")
		clean.RawQuery = query.Encode()
		if clean.Path == "" {
			clean.Path = "/"
		}
		http.Redirect(w, r, clean.String(), http.StatusFound)
		return nil, "", false
	}

	cookie, err := r.Cookie(opencodeCookieNameForRequest(r, sandboxID))
	if err != nil {
		respondOpencodeAuthRequired(w, r)
		return nil, "", false
	}
	userID, ok := s.Auth.ValidateToken(cookie.Value)
	if !ok {
		respondOpencodeAuthRequired(w, r)
		return nil, "", false
	}
	sbx, found := s.Sandboxes.Resolve(sandboxID)
	if !found {
		writeErrorPage(w, errPageSandboxNotFound)
		return nil, "", false
	}
	isMember, err := s.DB.IsWorkspaceMember(sbx.WorkspaceID, userID)
	if err != nil || !isMember {
		writeErrorPage(w, errPageSandboxNotFound)
		return nil, "", false
	}
	return sbx, userID, true
}

func (s *Server) ensureSandboxReadyForProxy(r *http.Request, sbx *sbxstore.Sandbox, sandboxID string) (*sbxstore.Sandbox, bool) {
	if sbx == nil {
		return nil, false
	}
	switch sbx.Status {
	case sbxstore.StatusRunning:
		return sbx, true
	case sbxstore.StatusDegraded, sbxstore.StatusRecovering:
		return s.waitSandboxRunning(r.Context(), sbx.ID, 45*time.Second)
	case sbxstore.StatusPaused:
		if !isRemoteSandboxNode(sbx) {
			return sbx, false
		}
		if err := s.Sandboxes.UpdateStatus(sbx.ID, sbxstore.StatusResuming); err != nil {
			log.Printf("opencode proxy: mark sandbox %s resuming failed: %v", sandboxID, err)
			return s.waitSandboxRunning(r.Context(), sbx.ID, 15*time.Second)
		}
		go s.resumeRemoteSandboxForProxy(sbx)
		return s.waitSandboxRunning(r.Context(), sbx.ID, 45*time.Second)
	case sbxstore.StatusResuming, sbxstore.StatusCreating:
		return s.waitSandboxRunning(r.Context(), sbx.ID, 45*time.Second)
	default:
		return sbx, false
	}
}

func (s *Server) waitSandboxRunning(ctx context.Context, sandboxID string, timeout time.Duration) (*sbxstore.Sandbox, bool) {
	if timeout <= 0 {
		timeout = 15 * time.Second
	}
	deadline := time.Now().Add(timeout)
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()

	for {
		sbx, ok := s.Sandboxes.Get(sandboxID)
		if ok && sbx.Status == sbxstore.StatusRunning {
			return sbx, true
		}
		if !ok || time.Now().After(deadline) {
			if ok {
				return sbx, false
			}
			return nil, false
		}
		select {
		case <-ctx.Done():
			if ok {
				return sbx, false
			}
			return nil, false
		case <-ticker.C:
		}
	}
}

func (s *Server) resumeRemoteSandboxForProxy(sbx *sbxstore.Sandbox) {
	if sbx == nil {
		return
	}
	client, err := s.remoteSandboxNodeClient(sbx)
	if err != nil {
		log.Printf("opencode proxy: create node client for sandbox %s failed: %v", sbx.ID, err)
		_ = s.Sandboxes.UpdateStatus(sbx.ID, sbxstore.StatusPaused)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	resp, err := client.StartSandbox(ctx, sbx.ID, sandboxNodeStartRequestForProxy(sbx))
	if err != nil {
		log.Printf("opencode proxy: auto resume sandbox %s failed: %v", sbx.ID, err)
		_ = s.Sandboxes.UpdateStatus(sbx.ID, sbxstore.StatusPaused)
		return
	}
	runtimeHost := ""
	runtimePort := sbx.RuntimePort
	if resp != nil {
		runtimeHost = strings.TrimSpace(resp.RuntimeHost)
		if resp.RuntimePort != 0 {
			runtimePort = resp.RuntimePort
		}
	}
	if runtimePort == 0 {
		runtimePort = 4096
	}
	if err := s.DB.UpdateSandboxRuntime(sbx.ID, sbx.NodeID, runtimeHost, runtimePort); err != nil {
		log.Printf("opencode proxy: update runtime for sandbox %s failed: %v", sbx.ID, err)
	}
	_ = s.Sandboxes.UpdateStatus(sbx.ID, sbxstore.StatusRunning)
	s.Sandboxes.UpdateActivity(sbx.ID)
}

func sandboxNodeStartRequestForProxy(sbx *sbxstore.Sandbox) nodeclient.SandboxRequest {
	req := nodeclient.SandboxRequest{
		ID:                   sbx.ID,
		SandboxType:          sbx.Type,
		UserID:               sbx.MetadataString("user_id"),
		WorkspaceID:          sbx.WorkspaceID,
		OpencodeToken:        sbx.OpencodeToken,
		ProxyToken:           sbx.ProxyToken,
		OpenclawToken:        sbx.OpenclawToken,
		NanoclawBridgeSecret: sbx.NanoclawBridgeSecret,
		CPU:                  sbx.CPU,
		Memory:               sbx.Memory,
	}
	if sbx.Type == "nanoclaw" {
		req.AssistantName = sbx.MetadataString("assistant_name")
	}
	return req
}

// handleOpencodePathProxy handles all requests on /sandbox/{sandboxID}/...
//
// Auth flow:
//  1. GET /auth?token=xxx validates the main-site token, sets a sandbox-scoped
//     cookie, and redirects to the default OpenCode session path.
//  2. All other requests are validated via the sandbox-scoped cookie, then
//     proxied to the sandbox pod.
func (s *Server) handleOpencodePathProxy(w http.ResponseWriter, r *http.Request, sandboxID string) {
	if r.Method == http.MethodGet && (r.URL.Path == "" || r.URL.Path == "/") {
		redirectPath := defaultOpencodeProjectPath()
		if isSandboxPathRequest(r) {
			redirectPath = sandboxPathPrefix + sandboxID + redirectPath
		}
		http.Redirect(w, r, redirectPath, http.StatusFound)
		return
	}

	// Step 0: serve real static files from embedded FS without requiring auth.
	// These are public frontend assets (JS, CSS, images, manifest, etc.) that
	// browsers may fetch without cookies (e.g. site.webmanifest, favicons).
	// Only exact file matches are served 鈥?SPA fallback still requires auth.
	if !s.usePkOpencodeWebUI() && s.OpencodeStaticFS != nil {
		upath := path.Clean(r.URL.Path)
		if upath == "/" {
			upath = "/index.html"
		}
		filePath := upath[1:] // strip leading "/"
		if f, err := fs.Stat(s.OpencodeStaticFS, filePath); err == nil && !f.IsDir() {
			s.serveOpencodeFile(w, r, filePath)
			return
		}
	}

	sbx, userID, ok := s.authorizeOpencodeSandboxRequest(w, r, sandboxID)
	if !ok {
		return
	}

	var ready bool
	sbx, ready = s.ensureSandboxReadyForProxy(r, sbx, sandboxID)
	if !ready || sbx == nil {
		writeErrorPage(w, errPageSandboxRecovering)
		return
	}
	if sbx.Status == sbxstore.StatusDegraded || sbx.Status == sbxstore.StatusRecovering {
		writeErrorPage(w, errPageSandboxRecovering)
		return
	}
	if sbx.Status != "running" {
		writeErrorPage(w, errPageSandboxNotRunning)
		return
	}

	// Preview path: proxy /preview/{port}/... to a sandbox-internal dev server.
	if port, proxiedPath, ok := parsePreviewPath(r.URL.Path); ok {
		s.throttledUserActivity(r, sbx, userID, "sandbox_preview_accessed", "访问容器端口预览", map[string]interface{}{
			"port": port,
			"path": proxiedPath,
			"host": r.Host,
		})
		s.handlePreviewProxy(w, r, sbx, sandboxID, port, proxiedPath)
		return
	}

	if !s.usePkOpencodeWebUI() && strings.HasPrefix(path.Clean(r.URL.Path), "/api/ext/") {
		s.handleOpencodeExtendedAPI(w, r)
		return
	}

	// Try SPA fallback from embedded opencode frontend before proxying to pod.
	// Real static files were already served above (before auth); here we only
	// handle SPA client-side routes that need index.html.
	if !s.usePkOpencodeWebUI() && s.OpencodeStaticFS != nil {
		if s.tryServeOpencodeSPAFallback(w, r) {
			return
		}
	}

	// Local agent: proxy via WebSocket tunnel.
	if sbx.IsLocal {
		tunnel, ok := s.TunnelRegistry.Get(sbx.ID)
		if !ok {
			writeErrorPage(w, errPageAgentOffline)
			return
		}
		s.proxyViaTunnel(w, r, sbx, tunnel)
		return
	}

	proxy, _, err := s.newSandboxRuntimeProxy(sbx, s.opencodeRuntimePort())
	if err != nil {
		log.Printf("opencode proxy: failed to build runtime proxy for sandbox %s: %v", sandboxID, err)
		s.markSandboxRuntimeProblem(sbx, err)
		writeErrorPage(w, errPageSandboxRecovering)
		return
	}

	// Inject Basic Auth header for opencode server authentication.
	if sbx.OpencodeToken != "" {
		cred := base64.StdEncoding.EncodeToString([]byte("opencode:" + sbx.OpencodeToken))
		r.Header.Set("Authorization", "Basic "+cred)
	}

	// Track activity for idle watcher.
	s.throttledActivity(sbx.ID)
	s.throttledUserActivity(r, sbx, userID, "opencode_accessed", "访问 OpenCode 工作台", map[string]interface{}{
		"path":   r.URL.Path,
		"method": r.Method,
		"host":   r.Host,
	})

	proxy.FlushInterval = -1 // Enable SSE streaming.
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		log.Printf("opencode proxy error for sandbox %s: %v", sandboxID, err)
		s.markSandboxRuntimeProblem(sbx, err)
		writeErrorPage(w, errPageSandboxRecovering)
	}
	if s.usePkOpencodeWebUI() {
		opencodeBasePath := sandboxPathPrefix + sandboxID
		proxy.ModifyResponse = func(resp *http.Response) error {
			if resp == nil {
				return nil
			}
			setPkOpencodeCacheHeaders(resp)
			if resp.Body == nil {
				return nil
			}
			contentType := strings.ToLower(resp.Header.Get("Content-Type"))
			if !strings.Contains(contentType, "text/html") {
				return nil
			}
			body, err := io.ReadAll(resp.Body)
			if err != nil {
				return err
			}
			_ = resp.Body.Close()
			rewritten := rewritePkOpencodeHTMLForBasePath(body, opencodeBasePath)
			resp.Body = io.NopCloser(bytes.NewReader(rewritten))
			resp.ContentLength = int64(len(rewritten))
			resp.Header.Set("Content-Length", strconv.Itoa(len(rewritten)))
			resp.Header.Set("Cache-Control", "no-store")
			return nil
		}
	}
	proxy.ServeHTTP(w, r)
}

func (s *Server) markSandboxRuntimeProblem(sbx *sbxstore.Sandbox, err error) {
	if sbx == nil {
		return
	}
	message := ""
	if err != nil {
		message = strings.TrimSpace(err.Error())
	}
	_ = s.Sandboxes.UpdateStatus(sbx.ID, sbxstore.StatusDegraded)
	_ = s.DB.MergeSandboxMetadata(sbx.ID, map[string]interface{}{
		"last_runtime_error": message,
		"pack_health":        sandboxRuntimeProblemHealth(sbx.Metadata, message),
	})
}

func sandboxRuntimeProblemHealth(metadata map[string]interface{}, reason string) map[string]interface{} {
	entry := map[string]interface{}{
		"status":     "runtime_unavailable",
		"checked_at": time.Now().UTC().Format(time.RFC3339),
	}
	if value := sandboxMetadataStringValue(metadata, "runtime_profile"); value != "" {
		entry["runtime_profile"] = value
	}
	if values := sandboxMetadataStringSlice(metadata, "deps_pack_ids"); len(values) > 0 {
		entry["deps_pack_ids"] = values
	}
	if values := sandboxMetadataStringSlice(metadata, "optional_tools"); len(values) > 0 {
		entry["optional_tools"] = values
	}
	if strings.TrimSpace(reason) != "" {
		entry["last_error"] = strings.TrimSpace(reason)
	}
	return entry
}

func sandboxMetadataStringValue(metadata map[string]interface{}, key string) string {
	if len(metadata) == 0 {
		return ""
	}
	raw, ok := metadata[key]
	if !ok || raw == nil {
		return ""
	}
	value, ok := raw.(string)
	if !ok {
		return ""
	}
	return strings.TrimSpace(value)
}

func sandboxMetadataStringSlice(metadata map[string]interface{}, key string) []string {
	if len(metadata) == 0 {
		return nil
	}
	raw, ok := metadata[key]
	if !ok || raw == nil {
		return nil
	}
	switch value := raw.(type) {
	case []string:
		return normalizedSandboxMetadataStrings(value)
	case []interface{}:
		items := make([]string, 0, len(value))
		for _, item := range value {
			if text, ok := item.(string); ok {
				items = append(items, text)
			}
		}
		return normalizedSandboxMetadataStrings(items)
	case string:
		if strings.TrimSpace(value) == "" {
			return nil
		}
		return normalizedSandboxMetadataStrings(strings.Split(value, ","))
	default:
		return nil
	}
}

func normalizedSandboxMetadataStrings(values []string) []string {
	if len(values) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		result = append(result, value)
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

func setPkOpencodeCacheHeaders(resp *http.Response) {
	if resp == nil || resp.Request == nil || resp.Request.URL == nil {
		return
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return
	}
	upath := strings.ToLower(path.Clean(resp.Request.URL.Path))
	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	switch {
	case strings.Contains(contentType, "text/html"):
		resp.Header.Set("Cache-Control", "no-cache")
	case strings.HasPrefix(upath, "/event"),
		strings.HasPrefix(upath, "/session"),
		strings.HasPrefix(upath, "/api/"),
		strings.HasPrefix(upath, "/config"),
		strings.HasPrefix(upath, "/provider"),
		strings.HasPrefix(upath, "/permission"),
		strings.HasPrefix(upath, "/question"),
		strings.HasPrefix(upath, "/mcp"):
		resp.Header.Set("Cache-Control", "no-store")
	case strings.HasSuffix(upath, ".js"),
		strings.HasSuffix(upath, ".css"),
		strings.HasSuffix(upath, ".woff"),
		strings.HasSuffix(upath, ".woff2"),
		strings.HasSuffix(upath, ".ttf"),
		strings.HasSuffix(upath, ".svg"),
		strings.HasSuffix(upath, ".png"),
		strings.HasSuffix(upath, ".jpg"),
		strings.HasSuffix(upath, ".jpeg"),
		strings.HasSuffix(upath, ".webp"),
		strings.HasSuffix(upath, ".ico"):
		resp.Header.Set("Cache-Control", "public, max-age=604800")
	}
}

func (s *Server) handleOpencodeExtendedAPI(w http.ResponseWriter, r *http.Request) {
	upath := path.Clean(r.URL.Path)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")

	switch {
	case upath == "/api/ext/saved-prompts":
		switch r.Method {
		case http.MethodGet:
			_, _ = w.Write([]byte(`{"global":[],"project":[]}`))
		case http.MethodPut:
			_, _ = w.Write([]byte(`{"ok":true}`))
		default:
			w.Header().Set("Allow", "GET, PUT")
			http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
		}
	case upath == "/api/ext/telegram/settings":
		if r.Method != http.MethodGet && r.Method != http.MethodPut {
			w.Header().Set("Allow", "GET, PUT")
			http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
			return
		}
		_, _ = w.Write([]byte(`{"settings":{"enabled":false,"mode":"polling","tokenConfigured":false,"webhookSecretConfigured":false,"openCodeUrl":"","sessionStorePath":"","directory":"","sources":[]},"runtime":{"enabled":false},"fingerprint":""}`))
	case upath == "/api/ext/telegram/health":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
			return
		}
		_, _ = w.Write([]byte(`{"status":"degraded","checkedAt":"","process":{"status":"down"},"config":{"status":"ok","tokenConfigured":false,"webhookSecretConfigured":false,"openCodeUrlConfigured":false,"sessionStorePathConfigured":false,"directoryConfigured":false,"mode":"polling"},"dependencies":{"telegramApi":{"status":"unknown","message":"disabled"},"openCodeApi":{"status":"unknown","message":"disabled"},"openCodeSources":[]}}`))
	case upath == "/api/ext/telegram/session-alarm":
		if r.Method != http.MethodGet && r.Method != http.MethodPut {
			w.Header().Set("Allow", "GET, PUT")
			http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
			return
		}
		sessionID := r.URL.Query().Get("sessionId")
		if sessionID == "" {
			sessionID = "unknown"
		}
		_, _ = w.Write([]byte(`{"sessionId":` + strconv.Quote(sessionID) + `,"sourceId":"default","enabled":false}`))
	case upath == "/api/ext/mkdir":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
			return
		}
		_, _ = w.Write([]byte(`true`))
	case upath == "/api/ext/list-dirs":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
			return
		}
		_, _ = w.Write([]byte(`[]`))
	case upath == "/api/ext/file":
		if r.Method != http.MethodPut {
			w.Header().Set("Allow", "PUT")
			http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	case strings.HasPrefix(upath, "/api/ext/mcp/"):
		if r.Method != http.MethodDelete {
			w.Header().Set("Allow", "DELETE")
			http.Error(w, `{"error":"method not allowed"}`, http.StatusMethodNotAllowed)
			return
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	default:
		http.Error(w, `{"error":"extended endpoint not found"}`, http.StatusNotFound)
	}
}

func (s *Server) handlePreviewProxy(w http.ResponseWriter, r *http.Request, sbx *sbxstore.Sandbox, sandboxID, port, proxiedPath string) {
	if sbx.IsLocal {
		writeErrorPage(w, errPagePreviewUnsupported)
		return
	}
	targetPort := resolvePreviewTargetPort(sbx, port)
	proxy, target, err := s.newSandboxRuntimeProxy(sbx, targetPort)
	if err != nil {
		log.Printf("preview proxy: failed to build runtime proxy for sandbox %s port %s: %v", sandboxID, port, err)
		s.markSandboxRuntimeProblem(sbx, err)
		writeErrorPage(w, errPageSandboxRecovering)
		return
	}

	s.throttledActivity(sbx.ID)
	if targetPort == opencodePort && sbx.OpencodeToken != "" {
		cred := base64.StdEncoding.EncodeToString([]byte("opencode:" + sbx.OpencodeToken))
		r.Header.Set("Authorization", "Basic "+cred)
	}

	proxy.FlushInterval = -1
	previewBasePath := "/sandbox/" + sandboxID + "/preview/" + port

	originalDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		originalHost := req.Host
		req.URL.Path = proxiedPath
		req.URL.RawPath = ""
		originalDirector(req)
		req.Header.Set("X-Forwarded-Prefix", previewPathPrefix+port)
		req.Header.Set("X-Forwarded-Host", originalHost)
		req.Header.Set("X-Forwarded-Proto", forwardedProtoForRequest(r))
		req.Host = target.Host
	}
	proxy.ModifyResponse = func(resp *http.Response) error {
		if resp != nil {
			if location := rewritePreviewLocationHeader(resp.Header.Get("Location"), r, sandboxID, port); location != "" {
				resp.Header.Set("Location", location)
			}
		}
		if resp == nil || resp.Body == nil {
			return nil
		}
		contentType := strings.ToLower(resp.Header.Get("Content-Type"))
		if !strings.Contains(contentType, "text/html") &&
			!strings.Contains(contentType, "javascript") &&
			!strings.Contains(contentType, "ecmascript") &&
			!strings.Contains(contentType, "text/css") {
			return nil
		}
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			return err
		}
		_ = resp.Body.Close()
		rewritten := body
		switch {
		case strings.Contains(contentType, "text/html"):
			rewritten = rewritePreviewHTMLForBasePath(body, previewBasePath)
		case strings.Contains(contentType, "javascript"), strings.Contains(contentType, "ecmascript"):
			rewritten = rewritePreviewJavaScriptForBasePath(body, previewBasePath)
		case strings.Contains(contentType, "text/css"):
			rewritten = rewritePreviewCSSForBasePath(body, previewBasePath)
		}
		resp.Body = io.NopCloser(bytes.NewReader(rewritten))
		resp.ContentLength = int64(len(rewritten))
		resp.Header.Set("Content-Length", strconv.Itoa(len(rewritten)))
		return nil
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		log.Printf("preview proxy error for sandbox %s port %s: %v", sandboxID, port, err)
		writeErrorPage(w, errPagePreviewPortUnavailable)
	}
	proxy.ServeHTTP(w, r)
}

func (s *Server) handlePortPreviewSubdomainProxy(w http.ResponseWriter, r *http.Request, sandboxID, port string) {
	if !isValidPreviewPort(port) {
		http.NotFound(w, r)
		return
	}
	sbx, userID, ok := s.authorizePortPreviewSubdomainRequest(w, r, sandboxID)
	if !ok {
		return
	}
	var ready bool
	sbx, ready = s.ensureSandboxReadyForProxy(r, sbx, sandboxID)
	if !ready || sbx == nil {
		writeErrorPage(w, errPageSandboxRecovering)
		return
	}
	if sbx.Status != sbxstore.StatusRunning {
		writeErrorPage(w, errPageSandboxNotRunning)
		return
	}
	if sbx.IsLocal {
		writeErrorPage(w, errPagePreviewUnsupported)
		return
	}

	targetPort := resolvePreviewTargetPort(sbx, port)
	proxy, target, err := s.newSandboxRuntimeProxy(sbx, targetPort)
	if err != nil {
		log.Printf("preview subdomain proxy: failed to build runtime proxy for sandbox %s port %s: %v", sandboxID, port, err)
		s.markSandboxRuntimeProblem(sbx, err)
		writeErrorPage(w, errPageSandboxRecovering)
		return
	}

	s.throttledActivity(sbx.ID)
	if targetPort == opencodePort && sbx.OpencodeToken != "" {
		cred := base64.StdEncoding.EncodeToString([]byte("opencode:" + sbx.OpencodeToken))
		r.Header.Set("Authorization", "Basic "+cred)
	}
	s.throttledUserActivity(r, sbx, userID, "sandbox_preview_subdomain_accessed", "访问容器端口子域名预览", map[string]interface{}{
		"port": port,
		"path": r.URL.Path,
		"host": r.Host,
	})

	originalDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		originalHost := req.Host
		originalDirector(req)
		req.Header.Set("X-Forwarded-Host", originalHost)
		req.Header.Set("X-Forwarded-Port", port)
		req.Header.Set("X-Forwarded-Proto", forwardedProtoForRequest(r))
		req.Host = target.Host
	}
	proxy.ModifyResponse = func(resp *http.Response) error {
		if resp != nil {
			if location := rewritePortPreviewSubdomainLocationHeader(resp.Header.Get("Location"), r, port); location != "" {
				resp.Header.Set("Location", location)
			}
		}
		return nil
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		log.Printf("preview subdomain proxy error for sandbox %s port %s: %v", sandboxID, port, err)
		writeErrorPage(w, errPagePreviewPortUnavailable)
	}
	proxy.ServeHTTP(w, r)
}

func resolvePreviewTargetPort(sbx *sbxstore.Sandbox, publicPort string) string {
	if sbx == nil || sbx.Metadata == nil {
		return publicPort
	}
	raw, ok := sbx.Metadata["declared_services"]
	if !ok || raw == nil {
		return publicPort
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return publicPort
	}
	var services []struct {
		Port         int `json:"port"`
		OriginalPort int `json:"original_port"`
	}
	if err := json.Unmarshal(data, &services); err != nil {
		return publicPort
	}
	public, err := strconv.Atoi(publicPort)
	if err != nil {
		return publicPort
	}
	for _, service := range services {
		if service.Port == public && service.OriginalPort > 0 {
			return strconv.Itoa(service.OriginalPort)
		}
	}
	return publicPort
}

func rewritePortPreviewSubdomainLocationHeader(location string, r *http.Request, defaultPort string) string {
	location = strings.TrimSpace(location)
	if location == "" || r == nil {
		return location
	}
	origin := strings.TrimRight(requestOriginForRedirect(r, strings.TrimSpace(r.Host)), "/")
	if origin == "" {
		return location
	}
	if strings.HasPrefix(location, "/") {
		return origin + location
	}
	parsed, err := url.Parse(location)
	if err != nil || !parsed.IsAbs() {
		return location
	}
	if !isLocalPreviewHost(parsed.Hostname()) {
		return location
	}
	port := parsed.Port()
	if port == "" {
		port = defaultPort
	}
	host := strings.TrimSpace(r.Host)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	route, ok := parseOpencodePortPreviewSubdomain(host)
	if !ok {
		return location
	}
	hostParts := strings.Split(host, ".")
	if len(hostParts) < 3 {
		return location
	}
	newHost := "p" + port + "-code-" + route.SandboxID + "." + strings.Join(hostParts[1:], ".")
	scheme := forwardedProtoForRequest(r)
	pathValue := parsed.EscapedPath()
	if pathValue == "" {
		pathValue = "/"
	}
	return scheme + "://" + newHost + pathValue + rawQueryAndHash(parsed)
}

func parsePreviewPath(requestPath string) (port string, proxiedPath string, ok bool) {
	if !strings.HasPrefix(requestPath, previewPathPrefix) {
		return "", "", false
	}

	trimmed := strings.TrimPrefix(requestPath, previewPathPrefix)
	if trimmed == "" {
		return "", "", false
	}

	parts := strings.SplitN(trimmed, "/", 2)
	port = parts[0]
	if !isValidPreviewPort(port) {
		return "", "", false
	}

	proxiedPath = "/"
	if len(parts) == 2 && parts[1] != "" {
		proxiedPath = "/" + parts[1]
	}
	return port, proxiedPath, true
}

func isValidPreviewPort(port string) bool {
	if port == "" || len(port) > 5 {
		return false
	}
	value := 0
	for _, ch := range port {
		if ch < '0' || ch > '9' {
			return false
		}
		value = value*10 + int(ch-'0')
	}
	return value >= 1 && value <= 65535
}

// opencodeAPIPrefixes lists path segments that should always be proxied to
// the opencode pod rather than served from the embedded frontend. A request
// matches if its path equals the prefix exactly (e.g. "/project") or starts
// with the prefix followed by "/" (e.g. "/project/current").
var opencodeAPIPrefixes = []string{
	"/global", "/auth", "/project", "/session", "/pty",
	"/file", "/find", "/config", "/mcp", "/provider",
	"/question", "/permission", "/tui", "/experimental",
	"/doc", "/path", "/vcs", "/command", "/log",
	"/agent", "/skill", "/lsp", "/formatter", "/event",
	"/instance",
}

// tryServeOpencodeSPAFallback handles SPA client-side routes by serving
// index.html. Real static files are already served before auth (step 0 in
// handleSubdomainProxy). This only handles the fallback case: paths that are
// neither real files nor known API routes.
//
// Returns true if index.html was served, false if the request should be proxied.
func (s *Server) tryServeOpencodeSPAFallback(w http.ResponseWriter, r *http.Request) bool {
	upath := path.Clean(r.URL.Path)

	// If the path starts with a known API prefix, let the proxy handle it.
	for _, prefix := range opencodeAPIPrefixes {
		if upath == prefix || strings.HasPrefix(upath, prefix+"/") {
			return false
		}
	}

	// If the path has a file extension but didn't match a real file, proxy it.
	if ext := path.Ext(upath); ext != "" {
		return false
	}

	// No extension and not an API route 鈥?serve index.html as SPA fallback.
	if _, err := fs.Stat(s.OpencodeStaticFS, "index.html"); err != nil {
		return false
	}
	s.serveOpencodeFile(w, r, "index.html")
	return true
}

// serveOpencodeFile serves a single file from the embedded opencode frontend FS
// with appropriate cache headers.
func (s *Server) serveOpencodeFile(w http.ResponseWriter, r *http.Request, filePath string) {
	f, err := s.OpencodeStaticFS.Open(filePath)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	// Set cache headers: long cache for hashed assets, no-cache for index.html.
	if filePath == "index.html" {
		w.Header().Set("Cache-Control", "no-cache")
	} else if strings.HasPrefix(filePath, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}

	if filePath == "index.html" {
		if basePath := sandboxBasePathForRequest(r); basePath != "" {
			data, err := io.ReadAll(f)
			if err != nil {
				http.Error(w, "internal error", http.StatusInternalServerError)
				return
			}
			rewritten := rewriteIndexAssetPathsForBasePath(data, basePath)
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write(rewritten)
			return
		}
	}

	// http.ServeContent handles Content-Type detection, range requests, and If-Modified-Since.
	rs, ok := f.(readSeeker)
	if !ok {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	http.ServeContent(w, r, filePath, stat.ModTime(), rs)
}

func rewriteIndexAssetPathsForBasePath(data []byte, basePath string) []byte {
	if strings.TrimSpace(basePath) == "" {
		return data
	}
	replacements := []struct {
		old []byte
		new []byte
	}{
		{old: []byte(`href="/`), new: []byte(`href="` + basePath + `/`)},
		{old: []byte(`src="/`), new: []byte(`src="` + basePath + `/`)},
		{old: []byte(`content="/`), new: []byte(`content="` + basePath + `/`)},
	}

	rewritten := data
	for _, replacement := range replacements {
		rewritten = bytes.ReplaceAll(rewritten, replacement.old, replacement.new)
	}
	initScript := opencodeRuntimeConfigScript(basePath)
	if idx := bytes.Index(rewritten, []byte(`<script type="module"`)); idx >= 0 {
		withInit := make([]byte, 0, len(rewritten)+len(initScript))
		withInit = append(withInit, rewritten[:idx]...)
		withInit = append(withInit, initScript...)
		withInit = append(withInit, rewritten[idx:]...)
		rewritten = withInit
	}
	return rewritten
}

func opencodeRuntimeConfigScript(basePath string) []byte {
	prefixableBasePath := basePath
	if !strings.HasSuffix(prefixableBasePath, "/") {
		prefixableBasePath += "/"
	}
	return []byte(`<script>(function(){var basePath=` + strconv.Quote(basePath) + `;var prefixableBasePath=` + strconv.Quote(prefixableBasePath) + `;try{localStorage.setItem("opencode.settings.dat:defaultServerUrl",window.location.origin+basePath)}catch(e){}window.__OPENCODE__=Object.assign(window.__OPENCODE__||{},{basePath:prefixableBasePath});})();</script>`)
}

func rewritePkOpencodeHTMLForBasePath(data []byte, basePath string) []byte {
	if strings.TrimSpace(basePath) == "" {
		return data
	}
	basePath = strings.TrimRight(basePath, "/") + "/"
	rewritten := data
	replacements := []struct {
		old []byte
		new []byte
	}{
		{old: []byte(`<base href="/" />`), new: []byte(`<base href="` + basePath + `" />`)},
		{old: []byte(`<base href="/">`), new: []byte(`<base href="` + basePath + `">`)},
		{old: []byte(`"basePath":"/"`), new: []byte(`"basePath":"` + basePath + `"`)},
	}
	for _, replacement := range replacements {
		rewritten = bytes.ReplaceAll(rewritten, replacement.old, replacement.new)
	}
	if !bytes.Contains(rewritten, opencodePreviewRewriteScript) {
		if idx := bytes.LastIndex(rewritten, []byte("</body>")); idx >= 0 {
			out := make([]byte, 0, len(rewritten)+len(opencodePreviewRewriteScript))
			out = append(out, rewritten[:idx]...)
			out = append(out, opencodePreviewRewriteScript...)
			out = append(out, rewritten[idx:]...)
			rewritten = out
		} else {
			rewritten = append(rewritten, opencodePreviewRewriteScript...)
		}
	}
	return rewritten
}

func rewritePreviewHTMLForBasePath(data []byte, basePath string) []byte {
	if strings.TrimSpace(basePath) == "" {
		return data
	}
	replacements := []struct {
		old []byte
		new []byte
	}{
		{old: []byte(`href="/`), new: []byte(`href="` + basePath + `/`)},
		{old: []byte(`src="/`), new: []byte(`src="` + basePath + `/`)},
		{old: []byte(`action="/`), new: []byte(`action="` + basePath + `/`)},
		{old: []byte(`content="/`), new: []byte(`content="` + basePath + `/`)},
		{old: []byte(`href='/`), new: []byte(`href='` + basePath + `/`)},
		{old: []byte(`src='/`), new: []byte(`src='` + basePath + `/`)},
		{old: []byte(`action='/`), new: []byte(`action='` + basePath + `/`)},
		{old: []byte(`from "/@`), new: []byte(`from "` + basePath + `/@`)},
		{old: []byte(`from '/@`), new: []byte(`from '` + basePath + `/@`)},
		{old: []byte(`import("/@`), new: []byte(`import("` + basePath + `/@`)},
		{old: []byte(`import('/@`), new: []byte(`import('` + basePath + `/@`)},
		{old: []byte(`import "/@`), new: []byte(`import "` + basePath + `/@`)},
		{old: []byte(`import '/@`), new: []byte(`import '` + basePath + `/@`)},
	}

	rewritten := data
	for _, replacement := range replacements {
		rewritten = bytes.ReplaceAll(rewritten, replacement.old, replacement.new)
	}
	baseTag := []byte(`<base href="` + basePath + `/">`)
	if bytes.Contains(rewritten, []byte(`<head>`)) && !bytes.Contains(rewritten, []byte(`<base `)) {
		rewritten = bytes.Replace(rewritten, []byte(`<head>`), append([]byte(`<head>`), baseTag...), 1)
	}

	initScript := []byte(`<script>(function(){var basePath=` + "`" + basePath + "`" + `;try{localStorage.setItem("opencode.settings.dat:defaultServerUrl",window.location.origin+basePath)}catch(e){}window.__OPENCODE__=Object.assign(window.__OPENCODE__||{},{basePath:basePath+"/"});function rewrite(raw){if(!raw)return null;var parsed;try{parsed=new URL(raw,window.location.href)}catch(e){return null}if(parsed.origin!==window.location.origin)return null;if(parsed.pathname.indexOf(basePath+"/")===0||parsed.pathname===basePath)return null;if(parsed.pathname.indexOf("/sandbox/")===0)return null;if(parsed.pathname==="/")return null;return window.location.origin+basePath+parsed.pathname+parsed.search+parsed.hash}var originalFetch=window.fetch;if(typeof originalFetch==="function"){window.fetch=function(input,init){if(typeof input==="string"){input=rewrite(input)||input}else if(input&&typeof input.url==="string"){var next=rewrite(input.url);if(next){input=new Request(next,input)}}return originalFetch.call(this,input,init)}}var xhrOpen=window.XMLHttpRequest&&window.XMLHttpRequest.prototype&&window.XMLHttpRequest.prototype.open;if(typeof xhrOpen==="function"){window.XMLHttpRequest.prototype.open=function(method,url){var args=Array.prototype.slice.call(arguments);if(typeof args[1]==="string"){args[1]=rewrite(args[1])||args[1]}return xhrOpen.apply(this,args)}}var originalWindowOpen=window.open;if(typeof originalWindowOpen==="function"){window.open=function(url,target,features){var nextUrl=typeof url==="string"?(rewrite(url)||url):url;return originalWindowOpen.call(window,nextUrl,target,features)}}var originalPushState=window.history&&window.history.pushState;if(typeof originalPushState==="function"){window.history.pushState=function(state,unused,url){var nextUrl=typeof url==="string"?(rewrite(url)||url):url;return originalPushState.call(window.history,state,unused,nextUrl)}}var originalReplaceState=window.history&&window.history.replaceState;if(typeof originalReplaceState==="function"){window.history.replaceState=function(state,unused,url){var nextUrl=typeof url==="string"?(rewrite(url)||url):url;return originalReplaceState.call(window.history,state,unused,nextUrl)}}})();</script>`)
	if idx := bytes.Index(rewritten, []byte(`<script type="module"`)); idx >= 0 {
		withInit := make([]byte, 0, len(rewritten)+len(initScript))
		withInit = append(withInit, rewritten[:idx]...)
		withInit = append(withInit, initScript...)
		withInit = append(withInit, rewritten[idx:]...)
		return withInit
	}
	if idx := bytes.Index(rewritten, []byte(`</head>`)); idx >= 0 {
		withInit := make([]byte, 0, len(rewritten)+len(initScript))
		withInit = append(withInit, rewritten[:idx]...)
		withInit = append(withInit, initScript...)
		withInit = append(withInit, rewritten[idx:]...)
		return withInit
	}
	return append(rewritten, initScript...)
}

func rewritePreviewJavaScriptForBasePath(data []byte, basePath string) []byte {
	if strings.TrimSpace(basePath) == "" {
		return data
	}
	rewritten := data
	replacements := []struct {
		old []byte
		new []byte
	}{
		{old: []byte(`from "/node_modules/`), new: []byte(`from "` + basePath + `/node_modules/`)},
		{old: []byte(`from "/src/`), new: []byte(`from "` + basePath + `/src/`)},
		{old: []byte(`from "/@vite/`), new: []byte(`from "` + basePath + `/@vite/`)},
		{old: []byte(`from "/@id/`), new: []byte(`from "` + basePath + `/@id/`)},
		{old: []byte(`from "/@fs/`), new: []byte(`from "` + basePath + `/@fs/`)},
		{old: []byte(`from "/@`), new: []byte(`from "` + basePath + `/@`)},
		{old: []byte(`from '/node_modules/`), new: []byte(`from '` + basePath + `/node_modules/`)},
		{old: []byte(`from '/src/`), new: []byte(`from '` + basePath + `/src/`)},
		{old: []byte(`from '/@vite/`), new: []byte(`from '` + basePath + `/@vite/`)},
		{old: []byte(`from '/@id/`), new: []byte(`from '` + basePath + `/@id/`)},
		{old: []byte(`from '/@fs/`), new: []byte(`from '` + basePath + `/@fs/`)},
		{old: []byte(`from '/@`), new: []byte(`from '` + basePath + `/@`)},
		{old: []byte(`import("/node_modules/`), new: []byte(`import("` + basePath + `/node_modules/`)},
		{old: []byte(`import("/src/`), new: []byte(`import("` + basePath + `/src/`)},
		{old: []byte(`import("/@vite/`), new: []byte(`import("` + basePath + `/@vite/`)},
		{old: []byte(`import("/@id/`), new: []byte(`import("` + basePath + `/@id/`)},
		{old: []byte(`import("/@`), new: []byte(`import("` + basePath + `/@`)},
		{old: []byte(`import('/node_modules/`), new: []byte(`import('` + basePath + `/node_modules/`)},
		{old: []byte(`import('/src/`), new: []byte(`import('` + basePath + `/src/`)},
		{old: []byte(`import('/@vite/`), new: []byte(`import('` + basePath + `/@vite/`)},
		{old: []byte(`import('/@id/`), new: []byte(`import('` + basePath + `/@id/`)},
		{old: []byte(`import('/@`), new: []byte(`import('` + basePath + `/@`)},
		{old: []byte(`import "/node_modules/`), new: []byte(`import "` + basePath + `/node_modules/`)},
		{old: []byte(`import "/src/`), new: []byte(`import "` + basePath + `/src/`)},
		{old: []byte(`import "/@vite/`), new: []byte(`import "` + basePath + `/@vite/`)},
		{old: []byte(`import "/@id/`), new: []byte(`import "` + basePath + `/@id/`)},
		{old: []byte(`import "/@fs/`), new: []byte(`import "` + basePath + `/@fs/`)},
		{old: []byte(`import "/@`), new: []byte(`import "` + basePath + `/@`)},
		{old: []byte(`import '/node_modules/`), new: []byte(`import '` + basePath + `/node_modules/`)},
		{old: []byte(`import '/src/`), new: []byte(`import '` + basePath + `/src/`)},
		{old: []byte(`import '/@vite/`), new: []byte(`import '` + basePath + `/@vite/`)},
		{old: []byte(`import '/@id/`), new: []byte(`import '` + basePath + `/@id/`)},
		{old: []byte(`import '/@fs/`), new: []byte(`import '` + basePath + `/@fs/`)},
		{old: []byte(`import '/@`), new: []byte(`import '` + basePath + `/@`)},
	}
	for _, replacement := range replacements {
		rewritten = bytes.ReplaceAll(rewritten, replacement.old, replacement.new)
	}

	historyBase := []byte(`createWebHistory("` + basePath + `/")`)
	rewritten = bytes.ReplaceAll(rewritten, []byte(`createWebHistory()`), historyBase)
	return rewritten
}

func rewritePreviewCSSForBasePath(data []byte, basePath string) []byte {
	if strings.TrimSpace(basePath) == "" {
		return data
	}
	rewritten := data
	replacements := []struct {
		old []byte
		new []byte
	}{
		{old: []byte(`url("/`), new: []byte(`url("` + basePath + `/`)},
		{old: []byte(`url('/`), new: []byte(`url('` + basePath + `/`)},
		{old: []byte(`@import "/`), new: []byte(`@import "` + basePath + `/`)},
		{old: []byte(`@import '/`), new: []byte(`@import '` + basePath + `/`)},
	}
	for _, replacement := range replacements {
		rewritten = bytes.ReplaceAll(rewritten, replacement.old, replacement.new)
	}
	return rewritten
}

func sandboxBasePathForRequest(r *http.Request) string {
	if route, ok := currentSandboxRoute(r); ok {
		return sandboxRouteBasePath(route.SandboxID, sandboxRouteOpencode)
	}
	if r != nil {
		return strings.TrimSpace(r.Header.Get(sandboxBasePathHeader))
	}
	return ""
}

// readSeeker combines io.Reader and io.Seeker (fs.File may implement this).
type readSeeker interface {
	Read([]byte) (int, error)
	Seek(int64, int) (int64, error)
}

// handleAssetDomainRequest serves static assets from the shared asset domain so
// browsers can reuse cached JS/CSS/images across sandbox sessions.
//
// index.html is blocked here; it must be served from each sandbox path so that
// sandbox-scoped auth cookies and SPA routing work correctly.
func (s *Server) handleAssetDomainRequest(w http.ResponseWriter, r *http.Request) {
	// Handle CORS preflight.
	if r.Method == http.MethodOptions {
		s.setAssetCORSHeaders(w, r)
		w.WriteHeader(http.StatusNoContent)
		return
	}

	if s.OpencodeStaticFS == nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}

	upath := path.Clean(r.URL.Path)
	if upath == "/" {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}

	filePath := upath[1:] // strip leading "/"

	// Block index.html; it must be served from the sandbox path handler.
	if filePath == "index.html" {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}

	// Check file exists in embedded FS.
	fi, err := fs.Stat(s.OpencodeStaticFS, filePath)
	if err != nil || fi.IsDir() {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}

	s.setAssetCORSHeaders(w, r)
	s.serveOpencodeFile(w, r, filePath)
}

// setAssetCORSHeaders sets CORS headers for the shared asset domain.
// Uses wildcard origin since these are public, cacheable static assets.
func (s *Server) setAssetCORSHeaders(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Origin, Accept, Content-Type")
	w.Header().Set("Access-Control-Max-Age", "86400")
}

// crossoriginTagRe matches <script src="..."> and <link ... href="..."> tags
// that don't already have a crossorigin attribute.
var crossoriginTagRe = regexp.MustCompile(`(<(?:script|link)\b[^>]*?)(/?>)`)

var opencodePreviewRewriteScript = []byte(`<script>
(function () {
  function getSandboxBaseInfo() {
    var pathname = window.location.pathname || "";
    var pathMatch = pathname.match(/^\/sandbox\/([^/]+)(?:\/|$)/);
    if (pathMatch && pathMatch[1]) {
      return { sandboxId: decodeURIComponent(pathMatch[1]), mode: "path" };
    }

    return null;
  }

  function rewritePreviewURL(raw) {
    if (!raw) return null;
    var parsed;
    try {
      parsed = new URL(raw, window.location.href);
    } catch (err) {
      return null;
    }
    if (!parsed.port) return null;
    if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1" && parsed.hostname !== "0.0.0.0") {
      return null;
    }
    var info = getSandboxBaseInfo();
    if (!info) return null;
    return window.location.origin + "/sandbox/" + encodeURIComponent(info.sandboxId) + "/preview/" + parsed.port + parsed.pathname + parsed.search + parsed.hash;
  }

  function rewriteSandboxAppURL(raw) {
    if (!raw) return null;
    var info = getSandboxBaseInfo();
    if (!info) return null;
    var parsed;
    try {
      parsed = new URL(raw, window.location.href);
    } catch (err) {
      return null;
    }
    if (parsed.origin !== window.location.origin) return null;
    var basePath = "/sandbox/" + encodeURIComponent(info.sandboxId);
    if (parsed.pathname === basePath || parsed.pathname.indexOf(basePath + "/") === 0) {
      return null;
    }
    if (parsed.pathname.indexOf("/sandbox/") === 0) return null;
    if (parsed.pathname.indexOf("/api/") === 0) return null;
    if (parsed.pathname === "/") return null;
    return window.location.origin + basePath + parsed.pathname + parsed.search + parsed.hash;
  }

  function rewriteAnchor(anchor) {
    if (!anchor) return;
    var href = anchor.getAttribute("href");
    if (!href) return;
    var rewritten = rewritePreviewURL(href) || rewriteSandboxAppURL(href);
    if (!rewritten) return;
    anchor.setAttribute("href", rewritten);
    if (anchor.textContent && anchor.textContent.trim() === href.trim()) {
      anchor.textContent = rewritten;
    }
  }

  function rewriteAnchors(root) {
    if (!root) return;
    if (root.nodeType === Node.ELEMENT_NODE && root.tagName === "A") {
      rewriteAnchor(root);
      return;
    }
    if (root.querySelectorAll) {
      root.querySelectorAll("a[href]").forEach(rewriteAnchor);
    }
  }

  function rewriteAnyURL(raw) {
    return rewritePreviewURL(raw) || rewriteSandboxAppURL(raw) || raw;
  }

  var originalWindowOpen = window.open;
  if (typeof originalWindowOpen === "function") {
    window.open = function (url, target, features) {
      var nextUrl = typeof url === "string" ? rewriteAnyURL(url) : url;
      return originalWindowOpen.call(window, nextUrl, target, features);
    };
  }

  var originalPushState = window.history && window.history.pushState;
  if (typeof originalPushState === "function") {
    window.history.pushState = function (state, unused, url) {
      var nextUrl = typeof url === "string" ? rewriteAnyURL(url) : url;
      return originalPushState.call(window.history, state, unused, nextUrl);
    };
  }

  var originalReplaceState = window.history && window.history.replaceState;
  if (typeof originalReplaceState === "function") {
    window.history.replaceState = function (state, unused, url) {
      var nextUrl = typeof url === "string" ? rewriteAnyURL(url) : url;
      return originalReplaceState.call(window.history, state, unused, nextUrl);
    };
  }

  try {
    if (window.location && typeof window.location.assign === "function") {
      var originalLocationAssign = window.location.assign.bind(window.location);
      window.location.assign = function (url) {
        var nextUrl = typeof url === "string" ? rewriteAnyURL(url) : url;
        return originalLocationAssign(nextUrl);
      };
    }
  } catch (err) {}

  try {
    if (window.location && typeof window.location.replace === "function") {
      var originalLocationReplace = window.location.replace.bind(window.location);
      window.location.replace = function (url) {
        var nextUrl = typeof url === "string" ? rewriteAnyURL(url) : url;
        return originalLocationReplace(nextUrl);
      };
    }
  } catch (err) {}

  function removeLegacyHints() {
    [
      "agentserver-host-expose-hint",
      "agentserver-shell-timeout-hint",
      "agentserver-preview-hint"
    ].forEach(function (id) {
      var node = document.getElementById(id);
      if (node) node.remove();
    });
  }

  function install() {
    removeLegacyHints();
    rewriteAnchors(document.body);
    var observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        if (mutation.type === "childList") {
          mutation.addedNodes.forEach(rewriteAnchors);
        } else if (mutation.type === "attributes" && mutation.target && mutation.target.tagName === "A") {
          rewriteAnchor(mutation.target);
        }
      });
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["href"]
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", install, { once: true });
  } else {
    install();
  }
})();
</script>`)

func patchOpencodeIndexHTML(data []byte, assetDomain string) []byte {
	modified := data

	if assetDomain != "" {
		modified = crossoriginTagRe.ReplaceAllFunc(modified, func(match []byte) []byte {
			if bytes.Contains(match, []byte("crossorigin")) {
				return match
			}
			if !bytes.Contains(match, []byte("src=")) && !bytes.Contains(match, []byte("href=")) {
				return match
			}
			parts := crossoriginTagRe.FindSubmatch(match)
			if len(parts) < 3 {
				return match
			}
			return append(append(parts[1], []byte(` crossorigin="anonymous"`)...), parts[2]...)
		})
	}

	if !bytes.Contains(modified, opencodePreviewRewriteScript) {
		if idx := bytes.LastIndex(modified, []byte("</body>")); idx >= 0 {
			out := make([]byte, 0, len(modified)+len(opencodePreviewRewriteScript))
			out = append(out, modified[:idx]...)
			out = append(out, opencodePreviewRewriteScript...)
			out = append(out, modified[idx:]...)
			modified = out
		} else {
			modified = append(modified, opencodePreviewRewriteScript...)
		}
	}

	return modified
}

// initOpencodeAssetIndex processes the embedded index.html at startup to add
// crossorigin attributes to <script> and <link> tags and inject localhost
// preview-link rewriting for sandbox path routing.
func (s *Server) initOpencodeAssetIndex() {
	if s.OpencodeStaticFS == nil {
		return
	}

	f, err := s.OpencodeStaticFS.Open("index.html")
	if err != nil {
		return
	}
	defer f.Close()

	data, err := io.ReadAll(f)
	if err != nil {
		return
	}

	modified := patchOpencodeIndexHTML(data, s.OpencodeAssetDomain)

	if bytes.Equal(data, modified) {
		return
	}

	if s.OpencodeAssetDomain != "" {
		log.Printf("opencode: patched index.html with crossorigin attributes and preview-link rewriting for asset domain %s", s.OpencodeAssetDomain)
	} else {
		log.Printf("opencode: patched index.html with preview-link rewriting")
	}

	// Replace the embedded FS with a patched version that overlays index.html.
	s.OpencodeStaticFS = &patchedFS{
		base:         s.OpencodeStaticFS,
		patchedIndex: modified,
	}
}

// patchedFS wraps an fs.FS and overrides index.html with patched content.
type patchedFS struct {
	base         fs.FS
	patchedIndex []byte
}

func (p *patchedFS) Open(name string) (fs.File, error) {
	if name == "index.html" {
		return &memFile{
			Reader: bytes.NewReader(p.patchedIndex),
			name:   "index.html",
			size:   int64(len(p.patchedIndex)),
		}, nil
	}
	return p.base.Open(name)
}

// memFile implements fs.File for in-memory content.
type memFile struct {
	*bytes.Reader
	name string
	size int64
}

func (f *memFile) Stat() (fs.FileInfo, error) {
	return &memFileInfo{name: f.name, size: f.size}, nil
}

func (f *memFile) Close() error { return nil }

// memFileInfo implements fs.FileInfo for in-memory files.
type memFileInfo struct {
	name string
	size int64
}

func (fi *memFileInfo) Name() string       { return fi.name }
func (fi *memFileInfo) Size() int64        { return fi.size }
func (fi *memFileInfo) Mode() fs.FileMode  { return 0444 }
func (fi *memFileInfo) ModTime() time.Time { return time.Time{} }
func (fi *memFileInfo) IsDir() bool        { return false }
func (fi *memFileInfo) Sys() interface{}   { return nil }
