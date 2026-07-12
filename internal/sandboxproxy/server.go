package sandboxproxy

import (
	"io/fs"
	"net/http"
	"sync"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	"github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/sbxstore"
	"github.com/agentserver/agentserver/internal/tunnel"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

type contextKey string

// Server is the sandbox-proxy HTTP server that handles sandbox path routing
// and WebSocket tunnel connections.
type Server struct {
	Auth                *auth.Auth
	DB                  *db.DB
	Sandboxes           *sbxstore.Store
	TunnelRegistry      *tunnel.Registry
	OpencodeStaticFS    fs.FS
	OpencodeAssetDomain string
	OpencodeWebUI       string

	activityMu   sync.Mutex
	activityLast map[string]time.Time
}

// New creates a new sandbox-proxy server.
func New(cfg Config, authSvc *auth.Auth, database *db.DB, sandboxStore *sbxstore.Store, tunnelReg *tunnel.Registry, opcodeStaticFS fs.FS) *Server {
	s := &Server{
		Auth:                authSvc,
		DB:                  database,
		Sandboxes:           sandboxStore,
		TunnelRegistry:      tunnelReg,
		OpencodeStaticFS:    opcodeStaticFS,
		OpencodeAssetDomain: cfg.OpencodeAssetDomain,
		OpencodeWebUI:       cfg.OpencodeWebUI,
		activityLast:        make(map[string]time.Time),
	}
	s.initOpencodeAssetIndex()
	return s
}

// throttledActivity updates activity at most once per 30 seconds per sandbox.
func (s *Server) throttledActivity(sandboxID string) {
	s.activityMu.Lock()
	last, ok := s.activityLast[sandboxID]
	now := time.Now()
	if ok && now.Sub(last) < 30*time.Second {
		s.activityMu.Unlock()
		return
	}
	s.activityLast[sandboxID] = now
	s.activityMu.Unlock()
	s.Sandboxes.UpdateActivity(sandboxID)
}

// Router returns the HTTP handler for the sandbox-proxy service.
func (s *Server) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)

	// Health check.
	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	// Path-based sandbox routes.
	r.HandleFunc("/sandbox/*", s.handleSandboxPathRoute)
	r.HandleFunc("/sandbox", s.handleSandboxPathRoute)

	// Tunnel endpoint (auth via tunnel token, no cookie auth needed).
	r.HandleFunc("/api/tunnel/{sandboxId}", s.handleTunnel)

	// Host-based port preview routes, e.g. p5173-code-abc.example.com/.
	r.HandleFunc("/*", s.handleSandboxHostRoute)
	r.HandleFunc("/", s.handleSandboxHostRoute)

	return r
}

func (s *Server) handleSandboxPathRoute(w http.ResponseWriter, r *http.Request) {
	route, ok := parseSandboxRoutePath(r.URL.Path)
	if !ok {
		http.NotFound(w, r)
		return
	}
	r = withSandboxRouteContext(r, route)

	switch route.Kind {
	case sandboxRoutePreview:
		if route.Remainder == "/auth" {
			redirectPath := sandboxPathPrefix + route.SandboxID + "/preview/" + route.Port + "/"
			s.handleOpencodeAuthRedirect(w, r, route.SandboxID, redirectPath)
			return
		}
		normalized := withSandboxBasePath(withSandboxPath(r, previewPathPrefix+route.Port+route.Remainder), sandboxRouteBasePath(route.SandboxID, sandboxRouteOpencode))
		s.handleOpencodePathProxy(w, normalized, route.SandboxID)
	case sandboxRouteOpenclaw:
		normalized := withSandboxBasePath(withSandboxPath(r, route.Remainder), sandboxRouteBasePath(route.SandboxID, route.Kind))
		s.handleOpenclawPathProxy(w, normalized, route.SandboxID)
	case sandboxRouteClaudeCode:
		normalized := withSandboxBasePath(withSandboxPath(r, route.Remainder), sandboxRouteBasePath(route.SandboxID, route.Kind))
		s.handleClaudeCodePathProxy(w, normalized, route.SandboxID)
	default:
		normalized := withSandboxBasePath(withSandboxPath(r, route.Remainder), sandboxRouteBasePath(route.SandboxID, route.Kind))
		s.handleOpencodePathProxy(w, normalized, route.SandboxID)
	}
}

func (s *Server) handleSandboxHostRoute(w http.ResponseWriter, r *http.Request) {
	route, ok := parseOpencodePortPreviewSubdomain(r.Host)
	if !ok {
		http.NotFound(w, r)
		return
	}
	if r.URL != nil {
		route.Remainder = r.URL.Path
		if route.Remainder == "" {
			route.Remainder = "/"
		}
	}
	r = withSandboxRouteContext(r, route)
	s.handlePortPreviewSubdomainProxy(w, r, route.SandboxID, route.Port)
}
