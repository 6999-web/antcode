package sandboxproxy

import (
	"log"
	"net/http"
	"net/url"
	"time"

	"github.com/agentserver/agentserver/internal/sbxstore"
)

const (
	openclawPort  = "18789"
	clawCookieKey = "claw-token"
)

func openclawCookieNameForRequest(r *http.Request, sandboxID string) string {
	return sandboxScopedCookieName(clawCookieKey, sandboxID)
}

func openclawCookiePathForRequest(r *http.Request, sandboxID string) string {
	return sandboxScopedCookiePath(sandboxID, sandboxRouteOpenclaw)
}

func openclawRedirectPath(r *http.Request, sandboxID, gatewayToken string) string {
	redirectPath := sandboxRouteBasePath(sandboxID, sandboxRouteOpenclaw) + "/"
	if gatewayToken != "" {
		redirectPath += "#token=" + url.QueryEscape(gatewayToken)
	}
	return redirectPath
}

func sandboxProxyLoginURL(r *http.Request) string {
	host := matchedBaseDomainOrHost(r)
	if host == "" {
		return "/"
	}
	return requestOriginForRedirect(r, host)
}

// handleOpenclawPathProxy handles OpenClaw requests normalized from
// /sandbox/{sandboxID}/openclaw/...
func (s *Server) handleOpenclawPathProxy(w http.ResponseWriter, r *http.Request, sandboxID string) {
	if r.URL.Path == "/auth" {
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

		http.SetCookie(w, &http.Cookie{
			Name:     openclawCookieNameForRequest(r, sandboxID),
			Value:    token,
			Path:     openclawCookiePathForRequest(r, sandboxID),
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			MaxAge:   int((7 * 24 * time.Hour).Seconds()),
		})
		http.Redirect(w, r, openclawRedirectPath(r, sandboxID, sbx.OpenclawToken), http.StatusFound)
		return
	}

	cookie, err := r.Cookie(openclawCookieNameForRequest(r, sandboxID))
	if err != nil {
		http.Redirect(w, r, sandboxProxyLoginURL(r), http.StatusFound)
		return
	}
	userID, ok := s.Auth.ValidateToken(cookie.Value)
	if !ok {
		http.Redirect(w, r, sandboxProxyLoginURL(r), http.StatusFound)
		return
	}

	sbx, found := s.Sandboxes.Resolve(sandboxID)
	if !found {
		log.Printf("openclaw proxy: sandbox %s not found in store", sandboxID)
		writeErrorPage(w, errPageSandboxNotFound)
		return
	}
	isMember, err := s.DB.IsWorkspaceMember(sbx.WorkspaceID, userID)
	if err != nil || !isMember {
		log.Printf("openclaw proxy: user %s not a member of workspace %s for sandbox %s", userID, sbx.WorkspaceID, sandboxID)
		writeErrorPage(w, errPageSandboxNotFound)
		return
	}

	var ready bool
	sbx, ready = s.ensureSandboxReadyForProxy(r, sbx, sandboxID)
	if !ready || sbx == nil {
		writeErrorPage(w, errPageSandboxRecovering)
		return
	}
	if sbx.Status != "running" {
		if sbx.Status == sbxstore.StatusDegraded || sbx.Status == sbxstore.StatusRecovering {
			writeErrorPage(w, errPageSandboxRecovering)
			return
		}
		writeErrorPage(w, errPageSandboxNotRunning)
		return
	}

	proxy, _, err := s.newSandboxRuntimeProxy(sbx, openclawPort)
	if err != nil {
		log.Printf("openclaw proxy: failed to build runtime proxy for sandbox %s: %v", sandboxID, err)
		s.markSandboxRuntimeProblem(sbx, err)
		writeErrorPage(w, errPageSandboxRecovering)
		return
	}

	if sbx.OpenclawToken != "" {
		r.Header.Set("Authorization", "Bearer "+sbx.OpenclawToken)
	}

	s.throttledActivity(sandboxID)

	proxy.FlushInterval = -1
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		log.Printf("openclaw proxy error for sandbox %s: %v", sandboxID, err)
		s.markSandboxRuntimeProblem(sbx, err)
		writeErrorPage(w, errPageSandboxRecovering)
	}
	proxy.ServeHTTP(w, r)
}
