package sandboxproxy

import (
	"context"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/sbxstore"
	"github.com/agentserver/agentserver/internal/tunnel"
	"nhooyr.io/websocket"
)

const claudecodeCookieKey = "claude-token"
const claudecodePort = "7681"

func claudecodeCookieNameForRequest(r *http.Request, sandboxID string) string {
	return sandboxScopedCookieName(claudecodeCookieKey, sandboxID)
}

func claudecodeCookiePathForRequest(r *http.Request, sandboxID string) string {
	return sandboxScopedCookiePath(sandboxID, sandboxRouteClaudeCode)
}

func claudecodeRedirectPath(r *http.Request, sandboxID string) string {
	return sandboxRouteBasePath(sandboxID, sandboxRouteClaudeCode) + "/"
}

// handleClaudeCodePathProxy handles Claude Code requests normalized from
// /sandbox/{sandboxID}/claudecode/...
func (s *Server) handleClaudeCodePathProxy(w http.ResponseWriter, r *http.Request, sandboxID string) {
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
			Name:     claudecodeCookieNameForRequest(r, sandboxID),
			Value:    token,
			Path:     claudecodeCookiePathForRequest(r, sandboxID),
			HttpOnly: true,
			Secure:   r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"),
			SameSite: http.SameSiteLaxMode,
			MaxAge:   int((7 * 24 * time.Hour).Seconds()),
		})
		http.Redirect(w, r, claudecodeRedirectPath(r, sandboxID), http.StatusFound)
		return
	}

	cookie, err := r.Cookie(claudecodeCookieNameForRequest(r, sandboxID))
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
		writeErrorPage(w, errPageSandboxNotFound)
		return
	}
	isMember, err := s.DB.IsWorkspaceMember(sbx.WorkspaceID, userID)
	if err != nil || !isMember {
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

	s.throttledActivity(sbx.ID)

	if !sbx.IsLocal {
		if r.Header.Get("Upgrade") != "" {
			done := make(chan struct{})
			go func() {
				ticker := time.NewTicker(30 * time.Second)
				defer ticker.Stop()
				for {
					select {
					case <-done:
						return
					case <-ticker.C:
						s.throttledActivity(sbx.ID)
					}
				}
			}()
			defer close(done)
		}

		proxy, _, err := s.newSandboxRuntimeProxy(sbx, claudecodePort)
		if err != nil {
			log.Printf("claudecode proxy: failed to build runtime proxy for sandbox %s: %v", sandboxID, err)
			s.markSandboxRuntimeProblem(sbx, err)
			writeErrorPage(w, errPageSandboxRecovering)
			return
		}
		proxy.FlushInterval = -1
		proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
			log.Printf("claudecode proxy error for sandbox %s: %v", sandboxID, err)
			s.markSandboxRuntimeProblem(sbx, err)
			writeErrorPage(w, errPageSandboxRecovering)
		}
		proxy.ServeHTTP(w, r)
		return
	}

	if r.URL.Path == "/ws/terminal" {
		s.handleTerminalWS(w, r, sbx)
		return
	}

	serveClaudeCodeTerminalPage(w, r)
}

// handleTerminalWS proxies a browser WebSocket to a terminal stream via the tunnel.
func (s *Server) handleTerminalWS(w http.ResponseWriter, r *http.Request, sbx *sbxstore.Sandbox) {
	t, ok := s.TunnelRegistry.Get(sbx.ID)
	if !ok {
		writeErrorPage(w, errPageAgentOffline)
		return
	}

	browserWS, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
	})
	if err != nil {
		log.Printf("claudecode terminal ws accept error for %s: %v", sbx.ID, err)
		return
	}
	browserWS.SetReadLimit(-1)

	s.throttledActivity(sbx.ID)

	termStream, err := t.OpenTerminalStream()
	if err != nil {
		log.Printf("claudecode terminal stream open error for %s: %v", sbx.ID, err)
		browserWS.Close(websocket.StatusInternalError, "tunnel error")
		return
	}

	wsCtx, wsCancel := context.WithCancel(context.Background())
	defer wsCancel()
	browserConn := tunnel.NewWSConn(wsCtx, browserWS)

	done := make(chan struct{})
	go func() {
		io.Copy(termStream, browserConn)
		termStream.Close()
		close(done)
	}()
	io.Copy(browserConn, termStream)
	browserConn.Close()
	<-done
}
