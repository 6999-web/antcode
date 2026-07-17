package server

import (
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	"github.com/agentserver/agentserver/internal/bridge"
	"github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/namespace"
	"github.com/agentserver/agentserver/internal/nodeclient"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/agentserver/agentserver/internal/sbxstore"
	"github.com/agentserver/agentserver/internal/scheduler"
	"github.com/agentserver/agentserver/internal/shortid"
	"github.com/agentserver/agentserver/internal/storage"
	"github.com/agentserver/agentserver/internal/tunnel"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"
)

type Server struct {
	Auth                  *auth.Auth
	OIDC                  *auth.OIDCManager
	DB                    *db.DB
	Sandboxes             *sbxstore.Store
	ProcessManager        process.Manager
	DriveManager          storage.DriveManager
	NamespaceManager      *namespace.Manager
	TunnelRegistry        *tunnel.Registry
	StaticFS              fs.FS
	PasswordAuthEnabled   bool   // when false, /api/auth/login and /api/auth/register are not registered
	PublicRegistration    bool   // when false, only the first bootstrap user may self-register
	LLMProxyURL           string // base URL for the llmproxy service (e.g. "http://agentserver-llmproxy:8081")
	ManualSkillsSourceDir string // host-side manual skills repository (e.g. "/manual-skills")
	UserSkillsPackageDir  string // shared user-owned skill package repository mounted into sandboxes

	// IMBridgeURL is the base URL of the standalone imbridge service
	// (e.g. "http://agentserver-imbridge:8083"). When set, IM API routes
	// are reverse-proxied to the imbridge service.
	IMBridgeURL string

	// ModelServer OAuth
	ModelserverOAuthClientID      string
	ModelserverOAuthClientSecret  string
	ModelserverOAuthAuthURL       string
	ModelserverOAuthTokenURL      string
	ModelserverOAuthIntrospectURL string
	ModelserverOAuthRedirectURI   string
	ModelserverProxyURL           string
	DatabaseURL                   string // PostgreSQL connection URL (needed for Matrix E2EE crypto DB)

	// Hydra OAuth2 (for agent Device Flow)
	HydraClient    *auth.HydraClient
	HydraPublicURL string // internal URL for reverse proxy (e.g. "http://hydra-public:4444")

	// BridgeHandler provides CCR V2-compatible bridge API for agent sessions.
	BridgeHandler *bridge.Handler

	recoveryQueue   chan sandboxRecoveryRequest
	recoveryQueueMu sync.Mutex
	recoveryPending map[string]sandboxRecoveryRequest
}

const (
	localSandboxNodeID       = "local"
	sandboxArchiveWaitBefore = 2 * time.Minute
)

func New(a *auth.Auth, oidcMgr *auth.OIDCManager, database *db.DB, sandboxStore *sbxstore.Store, processManager process.Manager, driveManager storage.DriveManager, nsMgr *namespace.Manager, tunnelReg *tunnel.Registry, staticFS fs.FS, passwordAuthEnabled bool) *Server {
	s := &Server{
		Auth:                  a,
		OIDC:                  oidcMgr,
		DB:                    database,
		Sandboxes:             sandboxStore,
		ProcessManager:        processManager,
		DriveManager:          driveManager,
		NamespaceManager:      nsMgr,
		TunnelRegistry:        tunnelReg,
		StaticFS:              staticFS,
		PasswordAuthEnabled:   passwordAuthEnabled,
		ManualSkillsSourceDir: strings.TrimSpace(os.Getenv("MANUAL_SKILLS_DIR")),
		UserSkillsPackageDir:  strings.TrimSpace(os.Getenv("USER_SKILLS_PACKAGE_DIR")),
		recoveryQueue:         make(chan sandboxRecoveryRequest, 256),
		recoveryPending:       make(map[string]sandboxRecoveryRequest),
	}
	if s.OIDC != nil {
		s.OIDC.OnUserCreated = s.createDefaultWorkspace
	}
	s.refreshManualSkillsOnStartup()
	return s
}

func (s *Server) selectSandboxNode(ctx context.Context, sandboxType string, cpuMillis int, memBytes int64) (string, error) {
	selection, err := scheduler.SelectNode(ctx, s.DB, scheduler.Request{
		SandboxType: sandboxType,
		CPU:         cpuMillis,
		Memory:      memBytes,
	})
	if err != nil {
		return "", err
	}
	return selection.NodeID, nil
}

func isLocalSandboxNode(nodeID string) bool {
	nodeID = strings.TrimSpace(nodeID)
	return nodeID == "" || nodeID == localSandboxNodeID
}

func (s *Server) sandboxNodeClient(nodeID string) (*nodeclient.Client, error) {
	node, err := s.DB.GetSandboxNode(nodeID)
	if err != nil {
		return nil, err
	}
	if node == nil {
		return nil, fmt.Errorf("sandbox node %s not found", nodeID)
	}
	return nodeclient.NewFromSandboxNode(node)
}

func sandboxRuntimePort(sandboxType string) int {
	switch sandboxType {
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

func sandboxNodeRequest(id string, opts process.StartOptions) nodeclient.SandboxRequest {
	return nodeclient.SandboxRequest{
		ID:                   id,
		SandboxType:          opts.SandboxType,
		UserID:               opts.UserID,
		WorkspaceID:          opts.WorkspaceID,
		WorkspaceVolumes:     opts.WorkspaceVolumes,
		RuntimeProfile:       opts.RuntimeProfile,
		DepsPackIDs:          opts.DepsPackIDs,
		OptionalTools:        opts.OptionalTools,
		OpencodeToken:        opts.OpencodeToken,
		ProxyToken:           opts.ProxyToken,
		OpenclawToken:        opts.OpenclawToken,
		NanoclawBridgeSecret: opts.NanoclawBridgeSecret,
		AssistantName:        opts.AssistantName,
		CPU:                  opts.CPU,
		Memory:               opts.Memory,
		BYOKBaseURL:          opts.BYOKBaseURL,
		BYOKAPIKey:           opts.BYOKAPIKey,
		BYOKModels:           opts.BYOKModels,
		BYOKSources:          opts.BYOKSources,
		CustomModels:         opts.CustomModels,
	}
}

// createDefaultWorkspace creates a "Default workspace" for a newly registered user.
func (s *Server) createDefaultWorkspace(userID string) {
	id := uuid.New().String()
	if err := s.DB.CreateWorkspace(id, "Default workspace"); err != nil {
		log.Printf("failed to create default workspace for user %s: %v", userID, err)
		return
	}
	if err := s.DB.AddWorkspaceMember(id, userID, "owner"); err != nil {
		log.Printf("failed to add owner to default workspace for user %s: %v", userID, err)
		s.DB.DeleteWorkspace(id)
		return
	}
	if s.NamespaceManager != nil {
		ns, err := s.NamespaceManager.EnsureNamespace(context.Background(), id)
		if err != nil {
			log.Printf("failed to create namespace for default workspace %s: %v", id, err)
			return
		}
		if err := s.DB.SetWorkspaceNamespace(id, ns); err != nil {
			log.Printf("failed to set namespace for default workspace %s: %v", id, err)
		}
	}
}

func (s *Server) Router() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)

	// Health endpoint (no auth required, for K8s probes)
	r.Get("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	})

	// Internal API for LLM proxy token validation (no cookie auth).
	r.Post("/internal/validate-proxy-token", s.handleValidateProxyToken)

	// Internal API for ModelServer token retrieval (no cookie auth).
	r.Get("/internal/workspaces/{id}/modelserver-token", s.handleInternalModelserverToken)

	// IM bridge routes: proxy to standalone imbridge service when configured.
	if s.IMBridgeURL != "" {
		imbridgeProxy := newReverseProxy(s.IMBridgeURL)
		// Internal API for NanoClaw pods to send IM replies (auth via bridge secret).
		r.Post("/api/internal/nanoclaw/{id}/im/send", imbridgeProxy)
		r.Post("/api/internal/nanoclaw/{id}/weixin/send", imbridgeProxy) // legacy alias
	}

	// Agent registration (auth via OAuth Bearer token).
	r.Post("/api/agent/register", s.handleAgentRegister)

	// Hydra login/consent provider endpoints (no auth required; Hydra redirects here).
	if s.HydraClient != nil {
		r.Get("/api/oauth2/login", s.handleOAuthLogin)
		r.Post("/api/oauth2/login", s.handleOAuthLoginSubmit)
		r.Get("/api/oauth2/consent", s.handleOAuthConsent)
		r.Post("/api/oauth2/consent", s.handleOAuthConsentSubmit)
		r.Post("/api/oauth2/device/accept", s.handleOAuthDeviceAccept)
	}

	// Reverse proxy Hydra public endpoints so CLI only needs the agentserver URL.
	// Rewrites /api/oauth2/* to /oauth2/* on the Hydra side.
	if s.HydraPublicURL != "" {
		hydraPassthrough := newReverseProxy(s.HydraPublicURL)
		r.Post("/api/oauth2/device/auth", s.hydraProxyRewrite("/oauth2/device/auth"))
		r.Post("/api/oauth2/token", s.hydraProxyRewrite("/oauth2/token"))
		// Hydra's verification_uri is always issuer + /oauth2/device/verify (hardcoded
		// in fosite/config.go:240). This is the browser entry point; Hydra
		// processes user_code and then redirects to URLS_DEVICE_VERIFICATION.
		r.Get("/oauth2/device/verify", hydraPassthrough)
		r.Post("/oauth2/device/verify", hydraPassthrough)
	}

	// Agent card registration (auth via proxy_token).
	r.Post("/api/agent/discovery/cards", s.handleRegisterAgentCard)

	// Task polling and status updates for workers (auth via proxy_token).
	r.Get("/api/agent/tasks/poll", s.handlePollTasks)
	r.Put("/api/agent/tasks/{id}/status", s.handleUpdateTaskStatus)

	// Agent mailbox (auth via proxy_token).
	r.Post("/api/agent/mailbox/send", s.handleSendMessage)
	r.Get("/api/agent/mailbox/inbox", s.handleReadInbox)

	// Agent-facing discovery and task routes (auth via proxy_token).
	// These mirror the cookie-auth routes below but accept Bearer token
	// so MCP bridge inside sandbox pods can call them.
	r.Get("/api/agent/discovery/agents", s.handleAgentDiscoverAgents)
	r.Post("/api/agent/tasks", s.handleAgentCreateTask)
	r.Get("/api/agent/tasks/{id}", s.handleAgentGetTask)
	r.Route("/api/agent/skills", func(r chi.Router) {
		r.Use(s.withAgentSkillAuth)
		r.Get("/marketplace", s.handleListSkillMarketplace)
		r.Get("/enabled", s.handleListEnabledSkills)
		r.Get("/effective", s.handleListEffectiveSkills)
		r.Get("/search", s.handleSearchSkills)
		r.Post("/personal", s.handleCreatePersonalSkill)
		r.Post("/import-workspace", s.handleImportWorkspaceSkills)
		r.Post("/import-package", s.handleImportSkillPackage)
		r.Post("/distill", s.handleDistillSkillDraft)
		r.Get("/{id}/package", s.handleGetSkillPackage)
		r.Get("/{id}", s.handleGetMarketplaceSkill)
		r.Put("/{id}", s.handleUpdatePersonalSkill)
		r.Delete("/{id}", s.handleDeletePersonalSkill)
		r.Put("/{id}/enabled", s.handleSetMarketplaceSkillEnabled)
	})
	r.With(s.withAgentSkillAuth).Get("/api/agent/port-forwards", s.handleAgentListPortForwards)
	r.With(s.withAgentSkillAuth).Post("/api/agent/port-forwards", s.handleAgentCreatePortForward)

	// Auth endpoints (no auth required)
	if s.PasswordAuthEnabled {
		r.Post("/api/auth/login", s.handleLogin)
		r.Post("/api/auth/register", s.handleRegister)
	}
	r.Get("/api/auth/check", s.handleAuthCheck)
	r.Post("/api/auth/logout", s.handleLogout)

	// OIDC endpoints (no auth required)
	if s.OIDC != nil {
		r.Get("/api/auth/oidc/providers", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(map[string]interface{}{
				"providers":     s.OIDC.ProviderNamesForHost(r.Host),
				"password_auth": s.PasswordAuthEnabled,
				"registration":  s.registrationState(),
			})
		})
		r.Get("/api/auth/oidc/{provider}/login", s.handleOIDCLogin)
		r.Get("/api/auth/oidc/{provider}/callback", s.handleOIDCCallback)
	} else {
		r.Get("/api/auth/oidc/providers", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(map[string]interface{}{
				"providers":     []string{},
				"password_auth": s.PasswordAuthEnabled,
				"registration":  s.registrationState(),
			})
		})
	}

	// Sandbox node internal control plane
	r.Post("/api/internal/sandbox-nodes/{id}/register", s.handleSandboxNodeRegister)
	r.Post("/api/internal/sandbox-nodes/{id}/heartbeat", s.handleSandboxNodeHeartbeat)
	r.Get("/api/internal/releases/{id}/download", s.handleInternalDownloadRelease)

	// Protected API routes
	r.Group(func(r chi.Router) {
		r.Use(s.Auth.Middleware)

		r.Get("/api/auth/me", s.handleMe)
		r.Get("/api/account/overview", s.handleAccountOverview)
		r.Get("/api/account/sandboxes", s.handleListAccountSandboxes)
		r.Post("/api/account/opencode-sandboxes", s.handleCreateAccountOpencodeSandbox)

		// Workspace routes
		r.Get("/api/workspaces", s.handleListWorkspaces)
		r.Post("/api/workspaces", s.handleCreateWorkspace)
		r.Get("/api/workspaces/quota", s.handleGetWorkspacesQuota)
		r.Get("/api/workspaces/{id}", s.handleGetWorkspace)
		r.Patch("/api/workspaces/{id}", s.handleRenameWorkspace)
		r.Delete("/api/workspaces/{id}", s.handleDeleteWorkspace)

		// Workspace member routes
		r.Get("/api/workspaces/{id}/members", s.handleListMembers)
		r.Post("/api/workspaces/{id}/members", s.handleAddMember)
		r.Put("/api/workspaces/{id}/members/{userId}", s.handleUpdateMemberRole)
		r.Delete("/api/workspaces/{id}/members/{userId}", s.handleRemoveMember)

		// Workspace LLM quota (read-only for members)
		r.Get("/api/workspaces/{id}/llm-quota", s.handleGetWorkspaceLLMQuota)

		// Workspace BYOK LLM config (owner/maintainer only)
		r.Get("/api/workspaces/{id}/llm-config", s.handleGetWorkspaceLLMConfig)
		r.Put("/api/workspaces/{id}/llm-config", s.handleSetWorkspaceLLMConfig)
		r.Delete("/api/workspaces/{id}/llm-config", s.handleDeleteWorkspaceLLMConfig)

		// ModelServer OAuth
		r.Get("/api/workspaces/{id}/modelserver/connect", s.handleModelserverConnect)
		r.Delete("/api/workspaces/{id}/modelserver/disconnect", s.handleModelserverDisconnect)
		r.Get("/api/workspaces/{id}/modelserver/status", s.handleModelserverStatus)
		r.Get("/api/auth/modelserver/callback", s.handleModelserverCallback)

		// Sandbox routes
		r.Get("/api/workspaces/{wid}/sandboxes", s.handleListSandboxes)
		r.Post("/api/workspaces/{wid}/sandboxes", s.handleCreateSandbox)
		r.Get("/api/workspaces/{wid}/defaults", s.handleGetWorkspaceDefaults)
		r.Get("/api/sandboxes/{id}", s.handleGetSandbox)
		r.Get("/api/sandboxes/{id}/ports", s.handleListSandboxPorts)
		r.Post("/api/sandboxes/{id}/services", s.handleDeclareSandboxServices)
		r.Post("/api/sandboxes/{id}/services/autostart", s.handleAutostartSandboxServices)
		r.Get("/api/sandboxes/{id}/multi-agent-runs", s.handleListMultiAgentRuns)
		r.Post("/api/sandboxes/{id}/multi-agent-runs", s.handleCreateMultiAgentRun)
		r.Get("/api/sandboxes/{id}/multi-agent-runs/{runID}", s.handleGetMultiAgentRun)
		r.Post("/api/sandboxes/{id}/multi-agent-runs/{runID}/cancel", s.handleCancelMultiAgentRun)
		r.Patch("/api/sandboxes/{id}", s.handleRenameSandbox)
		r.Delete("/api/sandboxes/{id}", s.handleDeleteSandbox)
		r.Get("/api/sandboxes/{id}/workspace-export", s.handleExportSandboxWorkspace)
		r.Post("/api/sandboxes/{id}/pause", s.handlePauseSandbox)
		r.Post("/api/sandboxes/{id}/resume", s.handleResumeSandbox)
		r.Get("/api/sandboxes/{id}/usage", s.handleSandboxUsage)

		// IM routes: proxy to standalone imbridge service.
		if s.IMBridgeURL != "" {
			imbridgeProxy := newReverseProxy(s.IMBridgeURL)
			// Workspace IM channel management
			r.Get("/api/workspaces/{id}/im/channels", imbridgeProxy)
			r.Delete("/api/workspaces/{id}/im/channels/{channelId}", imbridgeProxy)
			r.Patch("/api/workspaces/{id}/im/channels/{channelId}", imbridgeProxy)
			r.Post("/api/workspaces/{id}/im/weixin/qr-start", imbridgeProxy)
			r.Post("/api/workspaces/{id}/im/weixin/qr-wait", imbridgeProxy)
			r.Post("/api/workspaces/{id}/im/telegram/configure", imbridgeProxy)
			r.Post("/api/workspaces/{id}/im/matrix/configure", imbridgeProxy)
			// Sandbox IM channel binding
			r.Post("/api/sandboxes/{id}/im/bind", imbridgeProxy)
			r.Delete("/api/sandboxes/{id}/im/bind", imbridgeProxy)
			// Legacy sandbox-level IM routes
			r.Post("/api/sandboxes/{id}/im/weixin/qr-start", imbridgeProxy)
			r.Post("/api/sandboxes/{id}/im/weixin/qr-wait", imbridgeProxy)
			r.Post("/api/sandboxes/{id}/im/telegram/configure", imbridgeProxy)
			r.Delete("/api/sandboxes/{id}/im/telegram", imbridgeProxy)
			r.Post("/api/sandboxes/{id}/im/matrix/configure", imbridgeProxy)
			r.Delete("/api/sandboxes/{id}/im/matrix", imbridgeProxy)
			r.Get("/api/sandboxes/{id}/im/bindings", imbridgeProxy)
			r.Post("/api/sandboxes/{id}/weixin/qr-start", imbridgeProxy)
			r.Post("/api/sandboxes/{id}/weixin/qr-wait", imbridgeProxy)
		}

		// Agent discovery
		r.Get("/api/workspaces/{wid}/agents", s.handleListAgentCards)
		r.Get("/api/agents/{sandboxId}", s.handleGetAgentCard)

		// Agent tasks
		r.Post("/api/workspaces/{wid}/tasks", s.handleCreateTask)
		r.Get("/api/workspaces/{wid}/tasks", s.handleListTasks)
		r.Get("/api/tasks/{id}", s.handleGetTask)
		r.Post("/api/tasks/{id}/cancel", s.handleCancelTask)
		r.Get("/api/tasks/{id}/stream", s.handleTaskStream)

		// Agent interaction audit trail
		r.Get("/api/workspaces/{wid}/agent-interactions", s.handleListInteractions)

		// User-facing Skills marketplace and enablement.
		r.Get("/api/skills/marketplace", s.handleListSkillMarketplace)
		r.Get("/api/skills/enabled", s.handleListEnabledSkills)
		r.Get("/api/skills/effective", s.handleListEffectiveSkills)
		r.Get("/api/skills/search", s.handleSearchSkills)
		r.Post("/api/skills/personal", s.handleCreatePersonalSkill)
		r.Post("/api/skills/import-workspace", s.handleImportWorkspaceSkills)
		r.Post("/api/skills/import-package", s.handleImportSkillPackage)
		r.Post("/api/skills/distill", s.handleDistillSkillDraft)
		r.Get("/api/skills/{id}/package", s.handleGetSkillPackage)
		r.Get("/api/skills/{id}", s.handleGetMarketplaceSkill)
		r.Put("/api/skills/{id}", s.handleUpdatePersonalSkill)
		r.Delete("/api/skills/{id}", s.handleDeletePersonalSkill)
		r.Put("/api/skills/{id}/enabled", s.handleSetMarketplaceSkillEnabled)
		r.Post("/api/sandboxes/{id}/skills/sync", s.handleSyncSandboxSkills)

		// Admin routes
		r.Route("/api/admin", func(r chi.Router) {
			r.Use(s.requireAdmin)
			r.Get("/users", s.handleAdminListUsers)
			r.Post("/users", s.handleAdminCreateUser)
			r.Post("/users/batch-generate", s.handleAdminBatchGenerateUsers)
			r.Delete("/users/{id}", s.handleAdminDeleteUser)
			r.Get("/workspaces", s.handleAdminListWorkspaces)
			r.Get("/sandboxes", s.handleAdminListSandboxes)
			r.Get("/sandbox-nodes", s.handleAdminListSandboxNodes)
			r.Post("/sandbox-nodes", s.handleAdminCreateSandboxNode)
			r.Post("/sandbox-nodes/batch-import", s.handleAdminBatchCreateSandboxNodes)
			r.Patch("/sandbox-nodes/{id}", s.handleAdminUpdateSandboxNode)
			r.Delete("/sandbox-nodes/{id}", s.handleAdminDeleteSandboxNode)
			r.Get("/sandbox-nodes/{id}/health", s.handleAdminCheckSandboxNodeHealth)
			r.Patch("/sandbox-nodes/{id}/status", s.handleAdminUpdateSandboxNodeStatus)
			r.Patch("/sandbox-nodes/{id}/capacity", s.handleAdminUpdateSandboxNodeCapacity)
			r.Post("/sandbox-nodes/{id}/rollback", s.handleAdminRollbackSandboxNode)
			r.Post("/sandbox-nodes/{id}/heartbeat", s.handleAdminHeartbeatSandboxNode)
			r.Patch("/sandbox-nodes/{id}/usage", s.handleAdminUpdateSandboxNodeUsage)
			r.Post("/releases/upload", s.handleAdminUploadRelease)
			r.Get("/releases", s.handleAdminListReleases)
			r.Delete("/releases/{id}", s.handleAdminDeleteRelease)
			r.Post("/node-updates", s.handleAdminCreateNodeUpdateJob)
			r.Get("/node-updates", s.handleAdminListNodeUpdateJobs)
			r.Get("/node-updates/{id}", s.handleAdminGetNodeUpdateJob)
			r.Delete("/node-updates/{id}", s.handleAdminDeleteNodeUpdateJob)
			r.Post("/node-updates/{id}/pause", s.handleAdminPauseNodeUpdateJob)
			r.Post("/node-updates/{id}/resume", s.handleAdminResumeNodeUpdateJob)
			r.Put("/users/{id}/role", s.handleAdminUpdateUserRole)
			r.Put("/users/{id}/status", s.handleAdminUpdateUserStatus)
			r.Put("/users/{id}/password", s.handleAdminResetUserPassword)

			// Quota management
			r.Get("/quotas/defaults", s.handleAdminGetQuotaDefaults)
			r.Put("/quotas/defaults", s.handleAdminSetQuotaDefaults)
			r.Get("/llm-config", s.handleAdminGetPlatformLLMConfig)
			r.Post("/llm-config/test", s.handleAdminTestPlatformLLMConfig)
			r.Put("/llm-config", s.handleAdminSetPlatformLLMConfig)
			r.Delete("/llm-config", s.handleAdminDeletePlatformLLMConfig)
			r.Get("/users/{id}/quota", s.handleAdminGetUserQuota)
			r.Put("/users/{id}/quota", s.handleAdminSetUserQuota)
			r.Delete("/users/{id}/quota", s.handleAdminDeleteUserQuota)

			// Workspace quota management
			r.Get("/workspaces/{id}/quota", s.handleAdminGetWorkspaceQuota)
			r.Put("/workspaces/{id}/quota", s.handleAdminSetWorkspaceQuota)
			r.Delete("/workspaces/{id}/quota", s.handleAdminDeleteWorkspaceQuota)

			// Workspace LLM quota management (proxied to llmproxy)
			r.Get("/workspaces/{id}/llm-quota", s.handleAdminGetWorkspaceLLMQuota)
			r.Put("/workspaces/{id}/llm-quota", s.handleAdminSetWorkspaceLLMQuota)
			r.Delete("/workspaces/{id}/llm-quota", s.handleAdminDeleteWorkspaceLLMQuota)

			// Knowledge management
			r.Get("/session-archives", s.handleAdminListSessionArchives)
			r.Get("/session-archives/{id}", s.handleAdminGetSessionArchive)
			r.Get("/session-archives/{id}/raw", s.handleAdminGetSessionArchiveRaw)
			r.Post("/session-archives/{id}/extract-skill", s.handleAdminExtractSkillFromArchive)
			r.Get("/student-memories", s.handleAdminListStudentMemories)
			r.Post("/student-memories/{id}/regenerate", s.handleAdminRegenerateStudentMemory)
			r.Get("/skill-candidates", s.handleAdminListSkillCandidates)
			r.Post("/skill-candidates/{id}/promote", s.handleAdminPromoteSkillCandidate)
			r.Post("/skill-candidates/{id}/reject", s.handleAdminRejectSkillCandidate)
			r.Post("/skill-candidates/{id}/merge", s.handleAdminMergeSkillCandidate)
			r.Get("/skills", s.handleAdminListSkills)
			r.Post("/skills/{id}/publish", s.handleAdminPublishSkill)
			r.Get("/archive-jobs", s.handleAdminListArchiveJobs)
			r.Get("/skill-sources", s.handleAdminListSkillSources)
			r.Post("/skill-sources", s.handleAdminCreateSkillSource)
			r.Post("/skill-imports", s.handleAdminImportSkill)
			r.Get("/skill-sources/{id}", s.handleAdminGetSkillSource)
			r.Patch("/skill-sources/{id}", s.handleAdminUpdateSkillSource)
			r.Delete("/skill-sources/{id}", s.handleAdminDeleteSkillSource)
			r.Post("/skill-sources/{id}/sync", s.handleAdminSyncSkillSource)
			r.Get("/manual-skills", s.handleAdminListManualSkills)
			r.Get("/skills/manual", s.handleAdminListManualSkillRegistry)
			r.Post("/skills/manual/refresh", s.handleAdminRefreshManualSkills)
			r.Get("/audit-logs", s.handleAdminListAuditLogs)
			r.Get("/activity-logs", s.handleAdminListUserActivityLogs)
			r.Get("/security/events", s.handleAdminListSandboxSecurityEvents)
		})
	})

	// Bridge API (CCR V2 compatible)
	if s.BridgeHandler != nil {
		r.Route("/v1/agent", func(r chi.Router) {
			// Session lifecycle: proxy_token or cookie auth
			r.Group(func(r chi.Router) {
				r.Use(s.BridgeHandler.AgentOrUserAuthMiddleware(s.Auth.Middleware))
				r.Post("/sessions", s.BridgeHandler.HandleCreateSession)
				r.Post("/sessions/{sessionId}/bridge", s.BridgeHandler.HandleBridge)
				r.Post("/sessions/{sessionId}/archive", s.BridgeHandler.HandleArchive)
			})
			// Worker endpoints: JWT auth
			r.Route("/sessions/{sessionId}", func(r chi.Router) {
				r.Use(s.BridgeHandler.WorkerAuthMiddleware)
				r.Get("/worker/events/stream", s.BridgeHandler.HandleWorkerEventStream)
				r.Post("/worker/events", s.BridgeHandler.HandleWorkerEvents)
				r.Post("/worker/internal-events", s.BridgeHandler.HandleWorkerInternalEvents)
				r.Post("/worker/events/delivery", s.BridgeHandler.HandleWorkerDelivery)
				r.Put("/worker", s.BridgeHandler.HandleWorkerState)
				r.Post("/worker/heartbeat", s.BridgeHandler.HandleWorkerHeartbeat)
				r.Get("/worker", s.BridgeHandler.HandleGetWorker)
				r.Get("/worker/internal-events", s.BridgeHandler.HandleGetInternalEvents)
			})
		})
	}

	// Static files
	if s.StaticFS != nil {
		fileServer := http.FileServer(http.FS(s.StaticFS))
		r.Get("/*", func(w http.ResponseWriter, r *http.Request) {
			upath := r.URL.Path
			if redirected := directPublicEntryRedirectTarget(r); redirected != "" {
				http.Redirect(w, r, redirected, http.StatusTemporaryRedirect)
				return
			}
			if redirected := directSandboxProxyRedirectTarget(r); redirected != "" {
				http.Redirect(w, r, redirected, http.StatusTemporaryRedirect)
				return
			}
			if redirected := sandboxRefererRedirectTarget(r); redirected != "" {
				http.Redirect(w, r, redirected, http.StatusTemporaryRedirect)
				return
			}
			if upath == "/" {
				upath = "/index.html"
			}
			if _, err := fs.Stat(s.StaticFS, upath[1:]); err != nil {
				// SPA fallback: serve index.html for client-side routes.
				r.URL.Path = "/"
			}
			setStaticCacheHeaders(w, r.URL.Path)
			fileServer.ServeHTTP(w, r)
		})
	}

	return r
}

func directPublicEntryRedirectTarget(r *http.Request) string {
	if r == nil || r.URL == nil {
		return ""
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return ""
	}
	upath := strings.TrimSpace(r.URL.Path)
	if upath == "" {
		upath = "/"
	}
	if strings.HasPrefix(upath, "/api/") || strings.HasPrefix(upath, "/healthz") {
		return ""
	}
	publicOrigin := requestOrigin(r)
	if publicOrigin == "" {
		return ""
	}
	publicURL, err := url.Parse(publicOrigin)
	if err != nil || publicURL.Host == "" {
		return ""
	}
	if sameHostname(r.Host, publicURL.Host) {
		return ""
	}
	target := strings.TrimRight(publicOrigin, "/") + upath
	if rawQuery := strings.TrimSpace(r.URL.RawQuery); rawQuery != "" {
		target += "?" + rawQuery
	}
	return target
}

func directSandboxProxyRedirectTarget(r *http.Request) string {
	if r == nil || r.URL == nil {
		return ""
	}
	upath := strings.TrimSpace(r.URL.Path)
	if !(upath == "/sandbox" || strings.HasPrefix(upath, "/sandbox/") || upath == "/api/tunnel" || strings.HasPrefix(upath, "/api/tunnel/")) {
		return ""
	}
	publicOrigin := requestOrigin(r)
	if publicOrigin == "" {
		return ""
	}
	publicURL, err := url.Parse(publicOrigin)
	if err != nil || publicURL.Host == "" {
		return ""
	}
	if sameHostname(r.Host, publicURL.Host) {
		return ""
	}
	target := strings.TrimRight(publicOrigin, "/") + upath
	if rawQuery := strings.TrimSpace(r.URL.RawQuery); rawQuery != "" {
		target += "?" + rawQuery
	}
	return target
}

func sandboxRefererRedirectTarget(r *http.Request) string {
	if r == nil || r.URL == nil {
		return ""
	}
	upath := strings.TrimSpace(r.URL.Path)
	if upath == "" || upath == "/" || strings.HasPrefix(upath, "/api/") || strings.HasPrefix(upath, "/w/") || strings.HasPrefix(upath, "/sandbox/") {
		return ""
	}

	ref := strings.TrimSpace(r.Referer())
	if ref == "" {
		return ""
	}
	refURL, err := url.Parse(ref)
	if err != nil {
		return ""
	}
	refPath := strings.TrimSpace(refURL.Path)
	if !strings.HasPrefix(refPath, "/sandbox/") {
		return ""
	}

	trimmed := strings.TrimPrefix(refPath, "/sandbox/")
	parts := strings.Split(strings.Trim(trimmed, "/"), "/")
	if len(parts) < 1 || strings.TrimSpace(parts[0]) == "" {
		return ""
	}
	sandboxID := parts[0]
	targetPath := ""
	if len(parts) >= 3 && parts[1] == "preview" && shouldRedirectPreviewRootPath(upath) {
		targetPath = "/sandbox/" + sandboxID + "/preview/" + parts[2] + upath
	} else if shouldRedirectSandboxRootPath(upath) {
		targetPath = "/sandbox/" + sandboxID + upath
	}
	if targetPath == "" {
		return ""
	}
	if rawQuery := strings.TrimSpace(r.URL.RawQuery); rawQuery != "" {
		targetPath += "?" + rawQuery
	}
	return targetPath
}

func shouldRedirectPreviewRootPath(path string) bool {
	return strings.HasPrefix(path, "/src/") ||
		strings.HasPrefix(path, "/assets/") ||
		strings.HasPrefix(path, "/node_modules/") ||
		strings.HasPrefix(path, "/@vite/") ||
		strings.HasPrefix(path, "/@id/") ||
		strings.HasPrefix(path, "/@fs/") ||
		strings.HasPrefix(path, "/vite.svg") ||
		path == "/favicon.ico"
}

func shouldRedirectSandboxRootPath(path string) bool {
	return strings.HasPrefix(path, "/assets/") ||
		strings.HasPrefix(path, "/icons/") ||
		strings.HasPrefix(path, "/images/") ||
		strings.HasPrefix(path, "/favicon") ||
		strings.HasPrefix(path, "/site.webmanifest") ||
		strings.HasPrefix(path, "/manifest")
}

func setStaticCacheHeaders(w http.ResponseWriter, requestPath string) {
	if w == nil {
		return
	}
	path := strings.TrimSpace(requestPath)
	switch {
	case path == "/" || path == "/index.html":
		w.Header().Set("Cache-Control", "no-cache")
	case strings.HasPrefix(path, "/assets/"),
		strings.HasPrefix(path, "/icons/"),
		strings.HasPrefix(path, "/images/"),
		strings.HasPrefix(path, "/favicon"),
		path == "/site.webmanifest",
		path == "/manifest.webmanifest":
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	}
}

func sameHostname(a, b string) bool {
	return strings.EqualFold(hostnameOnly(a), hostnameOnly(b))
}

func hostnameOnly(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	if host, _, err := net.SplitHostPort(value); err == nil {
		return host
	}
	return value
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	token, _, ok := s.Auth.Login(req.Email, req.Password)
	if !ok {
		http.Error(w, "invalid credentials", http.StatusUnauthorized)
		return
	}
	auth.SetTokenCookie(w, r, token)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
		Name     string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	req.Name = strings.TrimSpace(req.Name)
	if req.Email == "" || req.Password == "" || req.Name == "" {
		http.Error(w, "name, email and password required", http.StatusBadRequest)
		return
	}

	count, err := s.DB.CountUsers()
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if count > 0 && !s.PublicRegistration {
		http.Error(w, "public registration is disabled", http.StatusForbidden)
		return
	}

	// Check if user already exists.
	existing, err := s.Auth.GetUserByEmail(req.Email)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if existing != nil {
		http.Error(w, "email already taken", http.StatusConflict)
		return
	}

	id := uuid.New().String()
	if err := s.Auth.Register(id, req.Email, req.Password); err != nil {
		log.Printf("register error: %v", err)
		http.Error(w, "failed to create user", http.StatusInternalServerError)
		return
	}
	if err := s.DB.UpdateUserName(id, req.Name); err != nil {
		log.Printf("failed to set registered user name: %v", err)
	}

	// First registered user becomes admin.
	if count == 0 {
		if err := s.DB.UpdateUserRole(id, "admin"); err != nil {
			log.Printf("failed to set first user as admin: %v", err)
		}
	}

	s.createDefaultWorkspace(id)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]string{"id": id, "email": req.Email, "name": req.Name})
}

func (s *Server) registrationState() map[string]interface{} {
	count, err := s.DB.CountUsers()
	needsSetup := err == nil && count == 0
	return map[string]interface{}{
		"enabled":     s.PublicRegistration || needsSetup,
		"public":      s.PublicRegistration,
		"needs_setup": needsSetup,
	}
}

func (s *Server) handleAuthCheck(w http.ResponseWriter, r *http.Request) {
	_, authenticated := s.Auth.ValidateRequest(r)
	w.Header().Set("Content-Type", "application/json")
	status := "unauthorized"
	if authenticated {
		status = "ok"
	}
	json.NewEncoder(w).Encode(map[string]interface{}{
		"authenticated": authenticated,
		"status":        status,
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     "agentserver-token",
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   auth.IsSecureRequest(r),
		SameSite: http.SameSiteLaxMode,
	})
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	user, err := s.Auth.GetUserByID(userID)
	if err != nil || user == nil {
		http.Error(w, "user not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"id":      user.ID,
		"email":   user.Email,
		"name":    user.Name,
		"picture": user.Picture,
		"role":    user.Role,
	})
}

// --- Response types ---

type workspaceResponse struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

type workspaceMemberResponse struct {
	UserID  string  `json:"user_id"`
	Email   string  `json:"email"`
	Role    string  `json:"role"`
	Picture *string `json:"picture,omitempty"`
}

type agentInfoResponse struct {
	Hostname        string `json:"hostname"`
	OS              string `json:"os"`
	Platform        string `json:"platform"`
	PlatformVersion string `json:"platform_version"`
	KernelArch      string `json:"kernel_arch"`
	CPUModelName    string `json:"cpu_model_name"`
	CPUCountLogical int    `json:"cpu_count_logical"`
	MemoryTotal     int64  `json:"memory_total"`
	DiskTotal       int64  `json:"disk_total"`
	DiskFree        int64  `json:"disk_free"`
	AgentVersion    string `json:"agent_version"`
	OpencodeVersion string `json:"opencode_version"`
	Workdir         string `json:"workdir"`
	UpdatedAt       string `json:"updated_at"`
}

type imBindingResponse struct {
	Provider string `json:"provider"`
	BotID    string `json:"bot_id"`
	UserID   string `json:"user_id,omitempty"`
	BoundAt  string `json:"bound_at"`
}

type sandboxPreviewLinkResponse struct {
	Label        string `json:"label"`
	Port         int    `json:"port"`
	OriginalPort int    `json:"original_port,omitempty"`
	URL          string `json:"url,omitempty"`
	SubdomainURL string `json:"subdomain_url,omitempty"`
	BindHost     string `json:"bind_host,omitempty"`
	Accessible   bool   `json:"accessible"`
	Kind         string `json:"kind,omitempty"`
	Path         string `json:"path,omitempty"`
	Command      string `json:"command,omitempty"`
	Source       string `json:"source,omitempty"`
}

type sandboxResponse struct {
	ID                 string                       `json:"id"`
	ShortID            string                       `json:"short_id,omitempty"`
	WorkspaceID        string                       `json:"workspace_id"`
	Name               string                       `json:"name"`
	Type               string                       `json:"type"`
	Status             string                       `json:"status"`
	OpencodeURL        string                       `json:"opencode_url,omitempty"`
	OpenclawURL        string                       `json:"openclaw_url,omitempty"`
	ClaudeCodeURL      string                       `json:"claudecode_url,omitempty"`
	NodeID             string                       `json:"node_id,omitempty"`
	RuntimeHost        string                       `json:"runtime_host,omitempty"`
	RuntimePort        int                          `json:"runtime_port,omitempty"`
	PreviewBasePattern string                       `json:"preview_base_pattern,omitempty"`
	DeclaredServices   []sandboxDeclaredService     `json:"declared_services,omitempty"`
	MultiAgent         *multiAgentSettingsResponse  `json:"multi_agent,omitempty"`
	CreatedAt          string                       `json:"created_at"`
	LastActivityAt     *string                      `json:"last_activity_at"`
	PausedAt           *string                      `json:"paused_at"`
	IsLocal            bool                         `json:"is_local"`
	LastHeartbeatAt    *string                      `json:"last_heartbeat_at,omitempty"`
	CPU                int                          `json:"cpu,omitempty"`
	Memory             int64                        `json:"memory,omitempty"`
	IdleTimeout        *int                         `json:"idle_timeout,omitempty"`
	AgentInfo          *agentInfoResponse           `json:"agent_info,omitempty"`
	WeixinBindings     []imBindingResponse          `json:"weixin_bindings,omitempty"`
	IMBindings         []imBindingResponse          `json:"im_bindings,omitempty"`
	PreviewURLs        []sandboxPreviewLinkResponse `json:"preview_urls,omitempty"`
	DevHints           []string                     `json:"dev_hints,omitempty"`
	RuntimeProfile     string                       `json:"runtime_profile,omitempty"`
	DepsPackIDs        []string                     `json:"deps_pack_ids,omitempty"`
	OptionalTools      []string                     `json:"optional_tools,omitempty"`
	LastRuntimeError   string                       `json:"last_runtime_error,omitempty"`
	PackHealth         map[string]interface{}       `json:"pack_health,omitempty"`
	RecoveryGeneration int                          `json:"recovery_generation,omitempty"`
	LastRecoveryAt     *string                      `json:"last_recovery_at,omitempty"`
	LastRecoveryReason string                       `json:"last_recovery_reason,omitempty"`
	Metadata           map[string]interface{}       `json:"metadata,omitempty"`
}

func (s *Server) toWorkspaceResponse(ws *db.Workspace) workspaceResponse {
	return workspaceResponse{
		ID:        ws.ID,
		Name:      ws.Name,
		CreatedAt: ws.CreatedAt.Format(time.RFC3339),
		UpdatedAt: ws.UpdatedAt.Format(time.RFC3339),
	}
}

func requestOrigin(r *http.Request) string {
	if r == nil {
		return fallbackOriginFromEnv("")
	}
	scheme := "https"
	if proto := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")); proto != "" {
		scheme = proto
	} else if r.TLS == nil {
		scheme = "http"
	}
	host := strings.TrimSpace(r.Host)
	if host == "" {
		return fallbackOriginFromEnv(scheme)
	}
	return scheme + "://" + host
}

func fallbackOriginFromEnv(scheme string) string {
	raw := strings.TrimSpace(os.Getenv("BASE_DOMAIN"))
	if raw == "" {
		return ""
	}
	baseHost := strings.TrimSpace(strings.Split(raw, ",")[0])
	if baseHost == "" {
		return ""
	}
	if strings.HasPrefix(baseHost, "http://") || strings.HasPrefix(baseHost, "https://") {
		return strings.TrimRight(baseHost, "/")
	}
	if scheme == "" {
		scheme = "https"
	}
	return scheme + "://" + baseHost
}

func buildSandboxPathURL(origin, sandboxID, suffix, authToken string) string {
	if strings.TrimSpace(origin) == "" || strings.TrimSpace(sandboxID) == "" {
		return ""
	}
	linkURL := strings.TrimRight(origin, "/") + "/sandbox/" + url.PathEscape(sandboxID)
	if strings.TrimSpace(suffix) != "" {
		if !strings.HasPrefix(suffix, "/") {
			linkURL += "/"
		}
		linkURL += suffix
	}
	if strings.TrimSpace(authToken) == "" {
		return linkURL
	}
	sep := "?"
	if strings.Contains(linkURL, "?") {
		sep = "&"
	}
	return linkURL + sep + "token=" + url.QueryEscape(authToken)
}

func (s *Server) toSandboxResponse(r *http.Request, sbx *sbxstore.Sandbox, authToken string) sandboxResponse {
	resp := sandboxResponse{
		ID:          sbx.ID,
		ShortID:     sbx.ShortID,
		WorkspaceID: sbx.WorkspaceID,
		Name:        sbx.Name,
		Type:        sbx.Type,
		Status:      sbx.Status,
		NodeID:      sbx.NodeID,
		RuntimeHost: sbx.RuntimeHost,
		RuntimePort: sbx.RuntimePort,
		CreatedAt:   sbx.CreatedAt.Format(time.RFC3339),
		IsLocal:     sbx.IsLocal,
		CPU:         sbx.CPU,
		Memory:      sbx.Memory,
		IdleTimeout: sbx.IdleTimeout,
	}
	if strings.TrimSpace(r.Host) != "" {
		origin := requestOrigin(r)
		subID := sbx.ShortID
		if subID == "" {
			subID = sbx.ID
		}
		switch sbx.Type {
		case "openclaw":
			resp.OpenclawURL = buildSandboxPathURL(origin, subID, "/openclaw/auth", authToken)
		case "nanoclaw":
			// NanoClaw has no web UI.
		case "claudecode":
			resp.ClaudeCodeURL = buildSandboxPathURL(origin, subID, "/claudecode/auth", authToken)
		default: // "opencode"
			resp.OpencodeURL = buildSandboxPathURL(origin, subID, "/auth", authToken)
		}
		resp.PreviewBasePattern = buildPreviewBasePattern(origin, subID)
		resp.DeclaredServices = declaredSandboxServices(sbx.Metadata)
		resp.PreviewURLs = s.buildSandboxPreviewLinks(origin, subID, resp.DeclaredServices, authToken)
	}
	if sbx.LastActivityAt != nil {
		s := sbx.LastActivityAt.Format(time.RFC3339)
		resp.LastActivityAt = &s
	}
	if sbx.PausedAt != nil {
		s := sbx.PausedAt.Format(time.RFC3339)
		resp.PausedAt = &s
	}
	if sbx.LastHeartbeatAt != nil {
		s := sbx.LastHeartbeatAt.Format(time.RFC3339)
		resp.LastHeartbeatAt = &s
	}
	if sbx.IsLocal {
		if ai, err := s.DB.GetAgentInfo(sbx.ID); err == nil && ai != nil {
			resp.AgentInfo = &agentInfoResponse{
				Hostname:        ai.Hostname,
				OS:              ai.OS,
				Platform:        ai.Platform,
				PlatformVersion: ai.PlatformVersion,
				KernelArch:      ai.KernelArch,
				CPUModelName:    ai.CPUModelName,
				CPUCountLogical: ai.CPUCountLogical,
				MemoryTotal:     ai.MemoryTotal,
				DiskTotal:       ai.DiskTotal,
				DiskFree:        ai.DiskFree,
				AgentVersion:    ai.AgentVersion,
				OpencodeVersion: ai.OpencodeVersion,
				Workdir:         ai.Workdir,
				UpdatedAt:       ai.UpdatedAt.Format(time.RFC3339),
			}
		}
	}
	if len(sbx.Metadata) > 0 {
		resp.RuntimeProfile = metadataStringValue(sbx.Metadata, sandboxRuntimeProfileKey)
		resp.DepsPackIDs = metadataStringSlice(sbx.Metadata, sandboxDepsPackIDsKey)
		resp.OptionalTools = metadataStringSlice(sbx.Metadata, sandboxOptionalToolsKey)
		resp.LastRuntimeError = metadataStringValue(sbx.Metadata, sandboxRuntimeErrorKey)
		resp.PackHealth = metadataMapValue(sbx.Metadata, sandboxPackHealthKey)
		resp.RecoveryGeneration = metadataIntValue(sbx.Metadata, sandboxRecoveryGenerationKey)
		resp.LastRecoveryAt = sandboxMetadataTimestampValue(sbx.Metadata, sandboxRecoveryAtKey)
		resp.LastRecoveryReason = metadataStringValue(sbx.Metadata, sandboxRecoveryReasonKey)
		resp.Metadata = sbx.Metadata
	}
	resp.MultiAgent = defaultMultiAgentSettings()
	resp.DevHints = defaultSandboxDevHints(sbx.Type)
	return resp
}

func (s *Server) buildSandboxPreviewLinks(origin, subID string, services []sandboxDeclaredService, authToken string) []sandboxPreviewLinkResponse {
	return buildDeclaredPreviewLinks(origin, subID, services, authToken)
}

func defaultSandboxDevHints(sandboxType string) []string {
	hints := []string{
		"启动预览服务时，请监听 0.0.0.0；只监听 127.0.0.1 的服务无法被外部预览代理访问。",
		"前后端联调建议使用相对路径，例如 /api；这样在容器、预览代理和最终部署环境里更稳定。",
		"页面只展示检测到的服务端口，不再自动生成跳转入口；请在 OpenCode 文件树或终端里完成下载、预览和调试操作。",
	}
	if sandboxType == "opencode" {
		hints = append(hints, "Python 项目如需启动接口服务，请优先使用项目虚拟环境中的命令，例如 ../venv/bin/uvicorn。")
	}
	return hints
}

type detectedSandboxPort struct {
	Port       int
	BindHost   string
	Accessible bool
	Kind       string
}

func (s *Server) enrichSandboxDevExperience(r *http.Request, sbx *sbxstore.Sandbox, resp *sandboxResponse, authToken string) {
	if s == nil || sbx == nil || resp == nil {
		return
	}
	if sbx.IsLocal || sbx.Status != sbxstore.StatusRunning {
		return
	}

	ports, err := s.detectSandboxListeningPorts(r.Context(), sbx)
	if err != nil || len(ports) == 0 {
		return
	}

	subID := sbx.ShortID
	if subID == "" {
		subID = sbx.ID
	}

	resp.PreviewURLs = buildDetectedPreviewLinks(requestOrigin(r), subID, ports, authToken)
	resp.DevHints = buildSandboxDevHintsFromPorts(sbx.Type, ports)
}

func (s *Server) detectSandboxListeningPorts(ctx context.Context, sbx *sbxstore.Sandbox) ([]detectedSandboxPort, error) {
	if sbx == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()

	output, err := s.execSandboxCommand(ctx, sbx, []string{"sh", "-lc", "ss -ltnpH 2>/dev/null || ss -ltnH 2>/dev/null || netstat -ltnp 2>/dev/null || netstat -ltn 2>/dev/null || cat /proc/net/tcp /proc/net/tcp6 2>/dev/null"})
	if err != nil {
		return nil, err
	}
	return parseListeningPorts(output), nil
}

func parseListeningPorts(output string) []detectedSandboxPort {
	lines := strings.Split(output, "\n")
	seen := map[int]detectedSandboxPort{}

	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}

		stateToken := strings.ToUpper(fields[0])
		lastToken := strings.ToUpper(fields[len(fields)-1])
		if stateToken != "LISTEN" && lastToken != "LISTEN" {
			if detected, ok := parseProcNetTCPListenLine(fields); ok {
				existing, exists := seen[detected.Port]
				if !exists || (!existing.Accessible && detected.Accessible) {
					seen[detected.Port] = detected
				}
			}
			continue
		}

		endpoint := fields[3]
		host, port, ok := parseListenEndpoint(endpoint)
		if !ok {
			continue
		}

		detected := detectedSandboxPort{
			Port:       port,
			BindHost:   host,
			Accessible: isExternallyReachableBindHost(host),
			Kind:       classifySandboxPortKind(port),
		}

		existing, exists := seen[port]
		if !exists || (!existing.Accessible && detected.Accessible) {
			seen[port] = detected
		}
	}

	out := make([]detectedSandboxPort, 0, len(seen))
	for _, port := range seen {
		out = append(out, port)
	}

	for i := 0; i < len(out); i++ {
		for j := i + 1; j < len(out); j++ {
			if out[j].Port < out[i].Port {
				out[i], out[j] = out[j], out[i]
			}
		}
	}

	return out
}

func parseProcNetTCPListenLine(fields []string) (detectedSandboxPort, bool) {
	if len(fields) < 4 || strings.ToUpper(fields[3]) != "0A" {
		return detectedSandboxPort{}, false
	}

	parts := strings.Split(fields[1], ":")
	if len(parts) != 2 {
		return detectedSandboxPort{}, false
	}
	portValue, err := strconv.ParseInt(parts[1], 16, 32)
	if err != nil || portValue <= 0 || portValue > 65535 {
		return detectedSandboxPort{}, false
	}
	host := procNetHexHost(parts[0])
	port := int(portValue)
	return detectedSandboxPort{
		Port:       port,
		BindHost:   host,
		Accessible: isExternallyReachableBindHost(host),
		Kind:       classifySandboxPortKind(port),
	}, true
}

func procNetHexHost(hostHex string) string {
	hostHex = strings.ToUpper(strings.TrimSpace(hostHex))
	switch hostHex {
	case "", "00000000", "00000000000000000000000000000000":
		return "0.0.0.0"
	case "0100007F", "00000000000000000000000001000000":
		return "127.0.0.1"
	}
	if len(hostHex) == 8 {
		parts := make([]string, 0, 4)
		for i := 6; i >= 0; i -= 2 {
			value, err := strconv.ParseInt(hostHex[i:i+2], 16, 16)
			if err != nil {
				return hostHex
			}
			parts = append(parts, strconv.Itoa(int(value)))
		}
		return strings.Join(parts, ".")
	}
	return hostHex
}

func parseListenEndpoint(endpoint string) (string, int, bool) {
	endpoint = strings.TrimSpace(endpoint)
	if endpoint == "" {
		return "", 0, false
	}

	if strings.HasPrefix(endpoint, "[") {
		end := strings.LastIndex(endpoint, "]")
		if end == -1 || end+2 > len(endpoint) || endpoint[end+1] != ':' {
			return "", 0, false
		}
		port, err := strconv.Atoi(endpoint[end+2:])
		if err != nil {
			return "", 0, false
		}
		return endpoint[1:end], port, true
	}

	idx := strings.LastIndex(endpoint, ":")
	if idx <= 0 || idx+1 >= len(endpoint) {
		return "", 0, false
	}
	port, err := strconv.Atoi(endpoint[idx+1:])
	if err != nil {
		return "", 0, false
	}
	return endpoint[:idx], port, true
}

func isExternallyReachableBindHost(host string) bool {
	host = strings.TrimSpace(strings.ToLower(host))
	switch host {
	case "", "*", "0.0.0.0", "::", "[::]", ":::":
		return true
	case "127.0.0.1", "localhost", "::1":
		return false
	default:
		return true
	}
}

func classifySandboxPortKind(port int) string {
	switch {
	case port == 3000 || (port >= 5173 && port <= 5176):
		return "frontend"
	case port >= 8000 && port <= 8003:
		return "backend"
	case port == 8080:
		return "service"
	default:
		return "service"
	}
}

func buildDetectedPreviewLinks(origin, subID string, ports []detectedSandboxPort, authToken string) []sandboxPreviewLinkResponse {
	if strings.TrimSpace(origin) == "" || strings.TrimSpace(subID) == "" || len(ports) == 0 {
		return nil
	}

	out := make([]sandboxPreviewLinkResponse, 0, len(ports))
	for _, port := range ports {
		if port.Port == 8010 {
			continue
		}
		link := sandboxPreviewLinkResponse{
			Label:        previewLabelForDetectedPort(port),
			Port:         port.Port,
			URL:          buildSandboxPathURL(origin, subID, fmt.Sprintf("/preview/%d/", port.Port), ""),
			SubdomainURL: buildPreviewSubdomainURL(origin, subID, port.Port, "/", authToken),
			BindHost:     port.BindHost,
			Accessible:   port.Accessible,
			Kind:         port.Kind,
			Path:         "/",
			Source:       "detected",
		}
		out = append(out, link)
	}
	return out
}

func previewLabelForDetectedPort(port detectedSandboxPort) string {
	switch port.Kind {
	case "frontend":
		return fmt.Sprintf("前端 %d", port.Port)
	case "backend":
		return fmt.Sprintf("后端 %d", port.Port)
	default:
		return fmt.Sprintf("服务 %d", port.Port)
	}
}

func buildSandboxDevHintsFromPorts(sandboxType string, ports []detectedSandboxPort) []string {
	if len(ports) == 0 {
		return defaultSandboxDevHints(sandboxType)
	}

	hints := make([]string, 0, 8)
	var frontendPort int
	var backendPort int

	for _, port := range ports {
		if !port.Accessible {
			hints = append(hints, fmt.Sprintf("端口 %d 当前绑定在 %s；如需通过预览代理访问，请改为监听 0.0.0.0。", port.Port, port.BindHost))
		}
		if frontendPort == 0 && port.Kind == "frontend" {
			frontendPort = port.Port
		}
		if backendPort == 0 && port.Kind == "backend" {
			backendPort = port.Port
		}
	}

	if frontendPort != 0 && backendPort != 0 {
		hints = append(hints, fmt.Sprintf("已检测到前端端口 %d 和后端端口 %d。前端请求建议使用相对路径 /api，由项目内代理配置转发到后端。", frontendPort, backendPort))
	}

	hints = append(hints, "浏览器里的 localhost 指向你的电脑，不是容器内部；需要外部访问时请使用系统提供的预览代理。")
	if sandboxType == "opencode" {
		hints = append(hints, "Python 项目如需启动接口服务，请优先使用项目虚拟环境中的命令，例如 ../venv/bin/uvicorn。")
	}

	return dedupeStrings(hints)
}

func dedupeStrings(values []string) []string {
	seen := make(map[string]struct{}, len(values))
	out := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		if _, ok := seen[value]; ok {
			continue
		}
		seen[value] = struct{}{}
		out = append(out, value)
	}
	return out
}

// attachIMBindings fetches and attaches IM channel records to a sandbox response.
func (s *Server) attachIMBindings(resp *sandboxResponse) {
	if resp.Type != "openclaw" && resp.Type != "nanoclaw" {
		return
	}
	// Return only the channel bound to THIS sandbox.
	ch, err := s.DB.GetIMChannelForSandbox(resp.ID)
	if err != nil {
		return
	}
	entry := imBindingResponse{
		Provider: ch.Provider,
		BotID:    ch.BotID,
		UserID:   ch.UserID,
		BoundAt:  ch.BoundAt.Format(time.RFC3339),
	}
	resp.IMBindings = append(resp.IMBindings, entry)
	if ch.Provider == "weixin" {
		resp.WeixinBindings = append(resp.WeixinBindings, entry)
	}
}

// authTokenFromRequest extracts the raw auth token from the request cookie.
func authTokenFromRequest(r *http.Request) string {
	c, err := r.Cookie("agentserver-token")
	if err != nil {
		return ""
	}
	return c.Value
}

// --- Authorization helpers ---

func (s *Server) requireWorkspaceMember(w http.ResponseWriter, r *http.Request, workspaceID string) (string, bool) {
	userID := auth.UserIDFromContext(r.Context())
	role, err := s.DB.GetWorkspaceMemberRole(workspaceID, userID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return "", false
	}
	if role == "" {
		http.Error(w, "not a workspace member", http.StatusForbidden)
		return "", false
	}
	return role, true
}

func (s *Server) requireWorkspaceRole(w http.ResponseWriter, r *http.Request, workspaceID string, allowedRoles ...string) bool {
	role, ok := s.requireWorkspaceMember(w, r, workspaceID)
	if !ok {
		return false
	}
	for _, allowed := range allowedRoles {
		if role == allowed {
			return true
		}
	}
	http.Error(w, "insufficient permissions", http.StatusForbidden)
	return false
}

// --- Workspace handlers ---

func (s *Server) handleGetWorkspacesQuota(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	maxWs, err := s.effectiveQuota(userID)
	if err != nil {
		log.Printf("failed to get effective quota: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	current, err := s.DB.CountWorkspacesOwnedByUser(userID)
	if err != nil {
		log.Printf("failed to count workspaces: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]int{"current": current, "max": maxWs})
}

func (s *Server) handleListWorkspaces(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	workspaces, err := s.DB.ListWorkspacesByUser(userID)
	if err != nil {
		log.Printf("failed to list workspaces: %v", err)
		http.Error(w, "failed to list workspaces", http.StatusInternalServerError)
		return
	}
	resp := make([]workspaceResponse, len(workspaces))
	for i, ws := range workspaces {
		resp[i] = s.toWorkspaceResponse(ws)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleCreateWorkspace(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())

	// Quota check.
	allowed, current, max, err := s.checkWorkspaceQuota(userID)
	if err != nil {
		log.Printf("failed to check workspace quota: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if !allowed {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		json.NewEncoder(w).Encode(map[string]interface{}{
			"error":   "quota_exceeded",
			"message": fmt.Sprintf("Workspace limit reached (%d/%d). Contact an admin to increase your quota.", current, max),
			"quota":   map[string]int{"current": current, "max": max},
		})
		return
	}

	var req struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		req.Name = "New Workspace"
	}
	if req.Name == "" {
		req.Name = "New Workspace"
	}

	id := uuid.New().String()
	if err := s.DB.CreateWorkspace(id, req.Name); err != nil {
		log.Printf("failed to create workspace: %v", err)
		http.Error(w, "failed to create workspace", http.StatusInternalServerError)
		return
	}

	// Add creator as owner.
	if err := s.DB.AddWorkspaceMember(id, userID, "owner"); err != nil {
		log.Printf("failed to add workspace owner: %v", err)
		s.DB.DeleteWorkspace(id)
		http.Error(w, "failed to create workspace", http.StatusInternalServerError)
		return
	}

	// Create per-workspace K8s namespace if namespace manager is configured.
	if s.NamespaceManager != nil {
		ns, err := s.NamespaceManager.EnsureNamespace(r.Context(), id)
		if err != nil {
			log.Printf("failed to create namespace for workspace %s: %v", id, err)
			s.DB.DeleteWorkspace(id)
			http.Error(w, "failed to create workspace namespace", http.StatusInternalServerError)
			return
		}
		if err := s.DB.SetWorkspaceNamespace(id, ns); err != nil {
			log.Printf("failed to set namespace for workspace %s: %v", id, err)
			s.NamespaceManager.DeleteNamespace(r.Context(), ns)
			s.DB.DeleteWorkspace(id)
			http.Error(w, "failed to create workspace", http.StatusInternalServerError)
			return
		}
	}

	ws, err := s.DB.GetWorkspace(id)
	if err != nil || ws == nil {
		http.Error(w, "failed to get workspace", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(s.toWorkspaceResponse(ws))
}

func (s *Server) handleGetWorkspace(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if _, ok := s.requireWorkspaceMember(w, r, id); !ok {
		return
	}

	ws, err := s.DB.GetWorkspace(id)
	if err != nil || ws == nil {
		http.Error(w, "workspace not found", http.StatusNotFound)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(s.toWorkspaceResponse(ws))
}

func (s *Server) handleRenameWorkspace(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if !s.requireWorkspaceRole(w, r, id, "owner", "maintainer") {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Name == "" {
		http.Error(w, "name is required", http.StatusBadRequest)
		return
	}
	if err := s.DB.UpdateWorkspaceName(id, req.Name); err != nil {
		log.Printf("failed to rename workspace %s: %v", id, err)
		http.Error(w, "failed to rename workspace", http.StatusInternalServerError)
		return
	}
	ws, err := s.DB.GetWorkspace(id)
	if err != nil || ws == nil {
		http.Error(w, "failed to get workspace", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(s.toWorkspaceResponse(ws))
}

func (s *Server) handleDeleteWorkspace(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if !s.requireWorkspaceRole(w, r, id, "owner") {
		return
	}

	// Look up workspace for namespace info.
	ws, err := s.DB.GetWorkspace(id)
	if err != nil {
		log.Printf("failed to get workspace %s: %v", id, err)
		http.Error(w, "failed to delete workspace", http.StatusInternalServerError)
		return
	}

	// Resolve namespace for StopBySandboxName calls.
	var wsNamespace string
	if ws != nil && ws.K8sNamespace.Valid {
		wsNamespace = ws.K8sNamespace.String
	}

	// Stop all sandboxes in the workspace.
	sandboxes := s.Sandboxes.ListByWorkspace(id)
	for _, sbx := range sandboxes {
		if sbx.IsLocal {
			// TODO: tunnel close is now a no-op here; sandbox-proxy owns tunnel connections.
			// Tunnel will terminate when the agent's next heartbeat finds the sandbox deleted.
			if t, ok := s.TunnelRegistry.Get(sbx.ID); ok {
				t.Close()
			}
			continue
		}
		switch sbx.Status {
		case sbxstore.StatusRunning, sbxstore.StatusPaused, sbxstore.StatusPausing, sbxstore.StatusResuming:
			s.stopSandboxRuntime(sbx, wsNamespace)
		}
	}

	// Delete the K8s namespace (cascades all resources).
	if s.NamespaceManager != nil && wsNamespace != "" {
		if err := s.NamespaceManager.DeleteNamespace(r.Context(), wsNamespace); err != nil {
			log.Printf("failed to delete namespace %s for workspace %s: %v", wsNamespace, id, err)
		}
	}

	if err := s.DB.DeleteWorkspace(id); err != nil {
		log.Printf("failed to delete workspace %s: %v", id, err)
		http.Error(w, "failed to delete workspace", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- Member handlers ---

func (s *Server) handleListMembers(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "id")
	if _, ok := s.requireWorkspaceMember(w, r, wsID); !ok {
		return
	}

	members, err := s.DB.ListWorkspaceMembers(wsID)
	if err != nil {
		log.Printf("failed to list members: %v", err)
		http.Error(w, "failed to list members", http.StatusInternalServerError)
		return
	}

	resp := make([]workspaceMemberResponse, 0, len(members))
	for _, m := range members {
		user, err := s.Auth.GetUserByID(m.UserID)
		email := m.UserID
		var picture *string
		if err == nil && user != nil {
			email = user.Email
			picture = user.Picture
		}
		resp = append(resp, workspaceMemberResponse{
			UserID:  m.UserID,
			Email:   email,
			Role:    m.Role,
			Picture: picture,
		})
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleAddMember(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "id")
	if !s.requireWorkspaceRole(w, r, wsID, "owner", "maintainer") {
		return
	}

	var req struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if req.Role == "" {
		req.Role = "developer"
	}

	user, err := s.Auth.GetUserByEmail(req.Email)
	if err != nil || user == nil {
		http.Error(w, "user not found", http.StatusNotFound)
		return
	}

	if err := s.DB.AddWorkspaceMember(wsID, user.ID, req.Role); err != nil {
		log.Printf("failed to add member: %v", err)
		http.Error(w, "failed to add member", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(workspaceMemberResponse{
		UserID:  user.ID,
		Email:   user.Email,
		Role:    req.Role,
		Picture: user.Picture,
	})
}

func (s *Server) handleUpdateMemberRole(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "id")
	if !s.requireWorkspaceRole(w, r, wsID, "owner") {
		return
	}

	targetUserID := chi.URLParam(r, "userId")
	var req struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Role == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	if err := s.DB.UpdateWorkspaceMemberRole(wsID, targetUserID, req.Role); err != nil {
		log.Printf("failed to update member role: %v", err)
		http.Error(w, "failed to update member role", http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleRemoveMember(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "id")
	if !s.requireWorkspaceRole(w, r, wsID, "owner") {
		return
	}

	targetUserID := chi.URLParam(r, "userId")
	if err := s.DB.RemoveWorkspaceMember(wsID, targetUserID); err != nil {
		log.Printf("failed to remove member: %v", err)
		http.Error(w, "failed to remove member", http.StatusInternalServerError)
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// handleGetWorkspaceLLMQuota returns the LLM RPD quota for a workspace (read-only for members).
func (s *Server) handleGetWorkspaceLLMQuota(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "id")
	if !s.requireWorkspaceRole(w, r, wsID, "owner", "maintainer", "developer") {
		return
	}
	s.proxyLLMProxyRequest(w, http.MethodGet, "/internal/quotas/"+wsID, nil)
}

// --- Workspace BYOK LLM config handlers ---

func maskAPIKey(key string) string {
	if len(key) <= 8 {
		return "****"
	}
	return key[:3] + "..." + key[len(key)-4:]
}

func maskLLMSources(sources []db.LLMSource) []map[string]interface{} {
	masked := make([]map[string]interface{}, 0, len(sources))
	for _, source := range sources {
		masked = append(masked, map[string]interface{}{
			"id":       source.ID,
			"name":     source.Name,
			"base_url": source.BaseURL,
			"api_key":  maskAPIKey(source.APIKey),
			"models":   source.Models,
		})
	}
	return masked
}

func (s *Server) handleGetWorkspaceLLMConfig(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "id")
	if !s.requireWorkspaceRole(w, r, wsID, "owner", "maintainer") {
		return
	}
	cfg, err := s.DB.GetWorkspaceLLMConfig(wsID)
	if err != nil {
		log.Printf("failed to get workspace llm config: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if cfg == nil {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]interface{}{"configured": false})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"configured": true,
		"base_url":   cfg.BaseURL,
		"api_key":    maskAPIKey(cfg.APIKey),
		"models":     cfg.Models,
		"sources":    maskLLMSources(cfg.Sources),
		"updated_at": cfg.UpdatedAt.Format(time.RFC3339),
	})
}

func (s *Server) handleSetWorkspaceLLMConfig(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "id")
	if !s.requireWorkspaceRole(w, r, wsID, "owner", "maintainer") {
		return
	}
	var req struct {
		BaseURL string         `json:"base_url"`
		APIKey  string         `json:"api_key"`
		Models  []db.LLMModel  `json:"models"`
		Sources []db.LLMSource `json:"sources"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	existing, _ := s.DB.GetWorkspaceLLMConfig(wsID)
	req.Sources = normalizeDBLLMSources(req.Sources, req.BaseURL, req.APIKey, req.Models)
	if existing != nil {
		req.Sources = mergeLLMSourcesWithExisting(existing.Sources, req.Sources)
	}
	if err := validateLLMSourcesInput(req.Sources, false); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	baseURL, apiKey, models := firstLLMSourceFields(req.Sources)
	if err := s.DB.SetWorkspaceLLMConfig(wsID, baseURL, apiKey, models, req.Sources); err != nil {
		log.Printf("failed to set workspace llm config: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{"ok": true})
}

func (s *Server) handleDeleteWorkspaceLLMConfig(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "id")
	if !s.requireWorkspaceRole(w, r, wsID, "owner", "maintainer") {
		return
	}
	if err := s.DB.DeleteWorkspaceLLMConfig(wsID); err != nil {
		log.Printf("failed to delete workspace llm config: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// --- Sandbox handlers ---

func (s *Server) handleGetWorkspaceDefaults(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "wid")
	if !s.requireWorkspaceRole(w, r, wsID, "owner", "maintainer", "developer") {
		return
	}

	wd, err := s.effectiveWorkspaceDefaults(wsID)
	if err != nil {
		log.Printf("failed to get workspace defaults: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	currentSandboxes, err := s.DB.CountSandboxesByWorkspace(wsID)
	if err != nil {
		log.Printf("failed to count sandboxes: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"max_sandbox_cpu":    wd.MaxSandboxCPU,
		"max_sandbox_memory": wd.MaxSandboxMemory,
		"max_idle_timeout":   wd.MaxIdleTimeout,
		"max_sandboxes":      wd.MaxSandboxes,
		"current_sandboxes":  currentSandboxes,
		"runtime_profile":    wd.RuntimeProfile,
		"deps_pack_ids":      wd.DepsPackIDs,
		"optional_tools":     wd.OptionalTools,
	})
}

func (s *Server) handleListSandboxes(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "wid")
	if _, ok := s.requireWorkspaceMember(w, r, wsID); !ok {
		return
	}

	sandboxes := s.Sandboxes.ListByWorkspace(wsID)
	token := authTokenFromRequest(r)
	resp := make([]sandboxResponse, len(sandboxes))
	for i, sbx := range sandboxes {
		resp[i] = s.toSandboxResponse(r, sbx, token)
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleCreateSandbox(w http.ResponseWriter, r *http.Request) {
	wsID := chi.URLParam(r, "wid")
	if !s.requireWorkspaceRole(w, r, wsID, "owner", "maintainer", "developer") {
		return
	}
	s.handleCreateSandboxForWorkspace(w, r, wsID, "")
}

func (s *Server) handleCreateAccountOpencodeSandbox(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	if userID == "" {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	ws, err := s.ensureStudentWorkspace(userID)
	if err != nil {
		log.Printf("failed to ensure default workspace for user %s: %v", userID, err)
		http.Error(w, "failed to resolve account workspace", http.StatusInternalServerError)
		return
	}
	if ws == nil {
		http.Error(w, "no workspace available for account", http.StatusInternalServerError)
		return
	}
	s.handleCreateSandboxForWorkspace(w, r, ws.ID, "opencode")
}

func (s *Server) handleCreateSandboxForWorkspace(w http.ResponseWriter, r *http.Request, wsID string, forcedType string) {
	userID := auth.UserIDFromContext(r.Context())

	// Quota check.
	allowed, current, max, err := s.checkSandboxQuota(wsID)
	if err != nil {
		log.Printf("failed to check sandbox quota: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if !allowed {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		json.NewEncoder(w).Encode(map[string]interface{}{
			"error":   "quota_exceeded",
			"message": fmt.Sprintf("Sandbox limit reached (%d/%d). Contact an admin to increase your quota.", current, max),
			"quota":   map[string]int{"current": current, "max": max},
		})
		return
	}

	// Resolve effective workspace defaults.
	wd, err := s.effectiveWorkspaceDefaults(wsID)
	if err != nil {
		log.Printf("failed to get workspace defaults: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	cpuMillis := wd.MaxSandboxCPU   // already int millicores
	memBytes := wd.MaxSandboxMemory // already int64 bytes

	var req struct {
		Name        string                   `json:"name"`
		Type        string                   `json:"type"`
		CPU         *int                     `json:"cpu"`
		Memory      *int64                   `json:"memory"`
		IdleTimeout *int                     `json:"idle_timeout"`
		Services    []sandboxDeclaredService `json:"services"`
		Metadata    map[string]interface{}   `json:"metadata"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		req.Name = "New Sandbox"
	}
	if req.Name == "" {
		req.Name = "New Sandbox"
	}
	if req.Metadata == nil {
		req.Metadata = make(map[string]interface{})
	}
	if len(req.Services) > 0 {
		req.Metadata[sandboxDeclaredServicesKey] = normalizeSandboxDeclaredServices(req.Services)
	}
	if userID != "" {
		req.Metadata["user_id"] = userID
	}
	if _, ok := req.Metadata[sandboxRuntimeProfileKey]; !ok {
		req.Metadata[sandboxRuntimeProfileKey] = wd.RuntimeProfile
	}
	if _, ok := req.Metadata[sandboxDepsPackIDsKey]; !ok {
		req.Metadata[sandboxDepsPackIDsKey] = wd.DepsPackIDs
	}
	if _, ok := req.Metadata[sandboxOptionalToolsKey]; !ok {
		req.Metadata[sandboxOptionalToolsKey] = wd.OptionalTools
	}
	sandboxType := req.Type
	if forcedType != "" {
		sandboxType = forcedType
	}
	if sandboxType == "" {
		sandboxType = "opencode"
	}
	if sandboxType != "opencode" && sandboxType != "openclaw" && sandboxType != "nanoclaw" && sandboxType != "claudecode" {
		http.Error(w, "invalid sandbox type: must be opencode, openclaw, nanoclaw, or claudecode", http.StatusBadRequest)
		return
	}
	// Override resource values if user provided them, with validation.
	if req.CPU != nil {
		if *req.CPU <= 0 || *req.CPU > wd.MaxSandboxCPU {
			http.Error(w, fmt.Sprintf("cpu must be between 1 and %d millicores", wd.MaxSandboxCPU), http.StatusBadRequest)
			return
		}
		cpuMillis = *req.CPU
	}
	if req.Memory != nil {
		if *req.Memory <= 0 || *req.Memory > wd.MaxSandboxMemory {
			http.Error(w, fmt.Sprintf("memory must be between 1 and %d bytes", wd.MaxSandboxMemory), http.StatusBadRequest)
			return
		}
		memBytes = *req.Memory
	}
	var idleTimeout *int
	if req.IdleTimeout != nil {
		if *req.IdleTimeout < 0 || (wd.MaxIdleTimeout > 0 && (*req.IdleTimeout == 0 || *req.IdleTimeout > wd.MaxIdleTimeout)) {
			http.Error(w, fmt.Sprintf("idle_timeout must be between 1 and %d seconds", wd.MaxIdleTimeout), http.StatusBadRequest)
			return
		}
		idleTimeout = req.IdleTimeout
	}

	// Check workspace resource budget.
	budgetOk, err := s.checkWorkspaceResourceBudget(wsID, cpuMillis, memBytes)
	if err != nil {
		log.Printf("failed to check workspace resource budget: %v", err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if !budgetOk {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		json.NewEncoder(w).Encode(map[string]interface{}{
			"error":   "resource_budget_exceeded",
			"message": "Workspace resource budget exceeded. Delete or pause existing sandboxes to free resources.",
		})
		return
	}

	// Look up workspace namespace.
	ws, err := s.DB.GetWorkspace(wsID)
	if err != nil || ws == nil {
		log.Printf("failed to get workspace %s: %v", wsID, err)
		http.Error(w, "workspace not found", http.StatusNotFound)
		return
	}
	var wsNamespace string
	if ws.K8sNamespace.Valid {
		wsNamespace = ws.K8sNamespace.String
	}

	// Ensure workspace drive exists.
	workspaceVolumes, err := s.DriveManager.EnsureDrive(r.Context(), wsID, wsNamespace)
	if err != nil {
		log.Printf("failed to ensure workspace drive for %s: %v", wsID, err)
		// Non-fatal: sandbox can still work without workspace drive.
	}

	id := uuid.New().String()
	sandboxName := "agent-sandbox-" + shortID(id)

	// Look up modelserver connection and BYOK config for this workspace.
	msConn, _ := s.DB.GetModelserverConnection(wsID)
	byokCfg, err := s.DB.GetWorkspaceLLMConfig(wsID)
	if err != nil {
		log.Printf("failed to get BYOK config for workspace %s: %v", wsID, err)
		byokCfg = nil
	}
	if byokCfg == nil {
		platformCfg, platformErr := s.getPlatformLLMConfig()
		if platformErr != nil {
			log.Printf("failed to get platform LLM config: %v", platformErr)
		} else {
			byokCfg = platformCfg
		}
	}

	// Generate auth credentials based on sandbox type.
	var opencodeToken, openclawToken string
	proxyToken := generatePassword()
	switch sandboxType {
	case "openclaw":
		openclawToken = generatePassword()
	case "nanoclaw":
		// NanoClaw uses a bridge secret instead of openclaw/opencode tokens.
		// The bridge secret is stored separately after sandbox creation.
	case "claudecode":
		// Claude Code only uses proxyToken (as ANTHROPIC_API_KEY).
	default: // "opencode"
		opencodeToken = generatePassword()
	}

	selectedNodeID, err := s.selectSandboxNode(r.Context(), sandboxType, cpuMillis, memBytes)
	if err != nil {
		log.Printf("failed to select sandbox node for workspace %s: %v", wsID, err)
		http.Error(w, "no available sandbox node", http.StatusServiceUnavailable)
		return
	}
	runtimePort := sandboxRuntimePort(sandboxType)

	// Generate a short ID for sandbox URLs (retry on collision).
	sid := shortid.Generate()
	var sbx *sbxstore.Sandbox
	var createErr error
	for attempts := 0; attempts < 3; attempts++ {
		sbx, createErr = s.Sandboxes.Create(id, wsID, req.Name, sandboxType, sandboxName, opencodeToken, proxyToken, openclawToken, sid, cpuMillis, memBytes, idleTimeout, req.Metadata)
		if createErr == nil {
			break
		}
		sid = shortid.Generate()
	}
	if createErr != nil {
		log.Printf("failed to create sandbox: %v", createErr)
		http.Error(w, "failed to create sandbox", http.StatusInternalServerError)
		return
	}
	if selectedNodeID != "" {
		if err := s.DB.UpdateSandboxRuntime(id, selectedNodeID, "", runtimePort); err != nil {
			log.Printf("failed to record selected node for sandbox %s: %v", id, err)
		} else {
			sbx.NodeID = selectedNodeID
			sbx.RuntimePort = runtimePort
			if err := s.DB.RefreshSandboxNodeUsage(selectedNodeID); err != nil {
				log.Printf("failed to refresh sandbox node %s usage: %v", selectedNodeID, err)
			}
		}
	}

	// Generate and store bridge secret for nanoclaw sandboxes.
	if sandboxType == "nanoclaw" {
		bridgeSecret := generatePassword()
		if err := s.DB.UpdateSandboxNanoclawBridgeSecret(id, bridgeSecret); err != nil {
			log.Printf("failed to store nanoclaw bridge secret: %v", err)
		}
		sbx.NanoclawBridgeSecret = bridgeSecret
	}

	// Build start options.
	startOpts := process.StartOptions{
		Namespace:        wsNamespace,
		WorkspaceVolumes: workspaceVolumes,
		OpencodeToken:    opencodeToken,
		ProxyToken:       proxyToken,
		SandboxType:      sandboxType,
		UserID:           userID,
		OpenclawToken:    openclawToken,
		CPU:              cpuMillis,
		Memory:           memBytes,
	}
	applySandboxRuntimeMetadata(&startOpts, req.Metadata)
	if sandboxType == "nanoclaw" {
		startOpts.NanoclawBridgeSecret = sbx.NanoclawBridgeSecret
		startOpts.SandboxID = id
		startOpts.AssistantName = sbx.MetadataString("assistant_name")
	}
	if sandboxType == "claudecode" {
		startOpts.SandboxID = id
		startOpts.WorkspaceID = wsID
	}
	// Priority: modelserver > BYOK > platform default
	if msConn != nil {
		// Modelserver connection: sandbox routes through llmproxy (no BYOK injection)
		startOpts.CustomModels = make([]process.LLMModel, len(msConn.Models))
		for i, m := range msConn.Models {
			startOpts.CustomModels[i] = process.LLMModel{ID: m.ID, Name: m.Name}
		}
	} else if byokCfg != nil {
		startOpts.BYOKBaseURL = byokCfg.BaseURL
		startOpts.BYOKAPIKey = byokCfg.APIKey
		startOpts.BYOKModels = make([]process.LLMModel, len(byokCfg.Models))
		for i, m := range byokCfg.Models {
			startOpts.BYOKModels[i] = dbLLMModelToProcess(m)
		}
		startOpts.BYOKSources = make([]process.LLMSource, 0, len(byokCfg.Sources))
		for _, source := range byokCfg.Sources {
			src := process.LLMSource{
				ID:      source.ID,
				Name:    source.Name,
				BaseURL: source.BaseURL,
				APIKey:  source.APIKey,
				Enabled: source.Enabled,
				Models:  make([]process.LLMModel, len(source.Models)),
			}
			for i, model := range source.Models {
				src.Models[i] = dbLLMModelToProcess(model)
			}
			startOpts.BYOKSources = append(startOpts.BYOKSources, src)
		}
	}

	// Start container asynchronously.
	go func() {
		var podIP string
		startedRuntimePort := runtimePort
		if !isLocalSandboxNode(selectedNodeID) {
			client, err := s.sandboxNodeClient(selectedNodeID)
			if err != nil {
				log.Printf("failed to create sandbox node client for sandbox %s on node %s: %v", id, selectedNodeID, err)
				s.markSandboxStartFailure(id, selectedNodeID, err.Error())
				s.recordUserActivity(nil, activityLogRequest{
					UserID:       userID,
					Action:       "sandbox_start_failed",
					ResourceType: "sandbox",
					ResourceID:   id,
					WorkspaceID:  wsID,
					SandboxID:    id,
					Summary:      "Sandbox start failed",
					Detail: map[string]interface{}{
						"sandbox_type": sandboxType,
						"node_id":      selectedNodeID,
						"error":        err.Error(),
					},
				})
				if selectedNodeID != "" {
					if err := s.DB.RefreshSandboxNodeUsage(selectedNodeID); err != nil {
						log.Printf("failed to refresh sandbox node %s usage after remote client failure: %v", selectedNodeID, err)
					}
				}
				return
			}
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			defer cancel()
			resp, err := client.CreateSandbox(ctx, sandboxNodeRequest(id, startOpts))
			if err != nil {
				log.Printf("failed to start remote sandbox %s on node %s: %v", id, selectedNodeID, err)
				s.markSandboxStartFailure(id, selectedNodeID, err.Error())
				s.recordUserActivity(nil, activityLogRequest{
					UserID:       userID,
					Action:       "sandbox_start_failed",
					ResourceType: "sandbox",
					ResourceID:   id,
					WorkspaceID:  wsID,
					SandboxID:    id,
					Summary:      "Sandbox start failed",
					Detail: map[string]interface{}{
						"sandbox_type": sandboxType,
						"node_id":      selectedNodeID,
						"error":        err.Error(),
					},
				})
				if err := s.DB.RefreshSandboxNodeUsage(selectedNodeID); err != nil {
					log.Printf("failed to refresh sandbox node %s usage after remote start failure: %v", selectedNodeID, err)
				}
				return
			}
			if resp != nil {
				podIP = resp.RuntimeHost
				if resp.RuntimePort != 0 {
					startedRuntimePort = resp.RuntimePort
				}
			}
		} else {
			// Use StartContainerWithIP if available (K8s/Docker backend) to get the runtime IP.
			if sc, ok := s.ProcessManager.(interface {
				StartContainerWithIP(string, process.StartOptions) (string, error)
			}); ok {
				var err error
				podIP, err = sc.StartContainerWithIP(id, startOpts)
				if err != nil {
					log.Printf("failed to start container for sandbox %s: %v", id, err)
					s.markSandboxStartFailure(id, selectedNodeID, err.Error())
					s.recordUserActivity(nil, activityLogRequest{
						UserID:       userID,
						Action:       "sandbox_start_failed",
						ResourceType: "sandbox",
						ResourceID:   id,
						WorkspaceID:  wsID,
						SandboxID:    id,
						Summary:      "Sandbox start failed",
						Detail: map[string]interface{}{
							"sandbox_type": sandboxType,
							"node_id":      selectedNodeID,
							"error":        err.Error(),
						},
					})
					if selectedNodeID != "" {
						if err := s.DB.RefreshSandboxNodeUsage(selectedNodeID); err != nil {
							log.Printf("failed to refresh sandbox node %s usage after start failure: %v", selectedNodeID, err)
						}
					}
					return
				}
			} else {
				if err := s.ProcessManager.StartContainer(id, startOpts); err != nil {
					log.Printf("failed to start container for sandbox %s: %v", id, err)
					s.markSandboxStartFailure(id, selectedNodeID, err.Error())
					s.recordUserActivity(nil, activityLogRequest{
						UserID:       userID,
						Action:       "sandbox_start_failed",
						ResourceType: "sandbox",
						ResourceID:   id,
						WorkspaceID:  wsID,
						SandboxID:    id,
						Summary:      "Sandbox start failed",
						Detail: map[string]interface{}{
							"sandbox_type": sandboxType,
							"node_id":      selectedNodeID,
							"error":        err.Error(),
						},
					})
					if selectedNodeID != "" {
						if err := s.DB.RefreshSandboxNodeUsage(selectedNodeID); err != nil {
							log.Printf("failed to refresh sandbox node %s usage after start failure: %v", selectedNodeID, err)
						}
					}
					return
				}
			}
		}
		if podIP != "" {
			if err := s.DB.UpdateSandboxPodIP(id, podIP); err != nil {
				log.Printf("failed to update pod IP for sandbox %s: %v", id, err)
			}
		}
		if err := s.DB.UpdateSandboxRuntime(id, selectedNodeID, podIP, startedRuntimePort); err != nil {
			log.Printf("failed to update runtime endpoint for sandbox %s: %v", id, err)
		} else {
			sbx.NodeID = selectedNodeID
			sbx.RuntimeHost = podIP
			sbx.RuntimePort = startedRuntimePort
		}
		if err := s.DB.MergeSandboxMetadata(id, map[string]interface{}{
			sandboxRuntimeErrorKey:       nil,
			sandboxPackHealthKey:         buildPackHealthMetadata(sbx.Metadata, "runtime_started", ""),
			sandboxStartupFailureAtKey:   nil,
			sandboxStartupFailureNodeKey: nil,
		}); err != nil {
			log.Printf("failed to clear sandbox start failure metadata for %s: %v", id, err)
		}
		if err := s.syncPublishedSkillsToSandbox(sbx); err != nil {
			log.Printf("failed to sync published skills to sandbox %s: %v", id, err)
		}
		s.Sandboxes.UpdateStatus(id, sbxstore.StatusRunning)
		s.recordUserActivity(nil, activityLogRequest{
			UserID:       userID,
			Action:       "sandbox_started",
			ResourceType: "sandbox",
			ResourceID:   id,
			WorkspaceID:  wsID,
			SandboxID:    id,
			Summary:      "Sandbox started",
			Detail: map[string]interface{}{
				"sandbox_type": sandboxType,
				"node_id":      selectedNodeID,
				"pod_ip":       podIP,
				"runtime_port": startedRuntimePort,
			},
		})
	}()

	s.recordUserActivity(r, activityLogRequest{
		Action:       "sandbox_created",
		ResourceType: "sandbox",
		ResourceID:   id,
		WorkspaceID:  wsID,
		SandboxID:    id,
		Summary:      "Sandbox created",
		Detail: map[string]interface{}{
			"name":         req.Name,
			"sandbox_type": sandboxType,
			"node_id":      selectedNodeID,
			"cpu":          cpuMillis,
			"memory":       memBytes,
			"runtime_port": runtimePort,
		},
	})

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(s.toSandboxResponse(r, sbx, authTokenFromRequest(r)))
}

func (s *Server) ensureStudentWorkspace(userID string) (*db.Workspace, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, nil
	}
	ws, err := s.DB.GetDefaultWorkspaceForUser(userID)
	if err != nil {
		return nil, err
	}
	if ws != nil {
		return ws, nil
	}
	s.createDefaultWorkspace(userID)
	return s.DB.GetDefaultWorkspaceForUser(userID)
}

func (s *Server) handleAccountOverview(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	if userID == "" {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	user, err := s.Auth.GetUserByID(userID)
	if err != nil || user == nil {
		http.Error(w, "user not found", http.StatusNotFound)
		return
	}
	workspaces, err := s.DB.ListWorkspacesByUser(userID)
	if err != nil {
		http.Error(w, "failed to list workspaces", http.StatusInternalServerError)
		return
	}
	defaultWorkspace, err := s.ensureStudentWorkspace(userID)
	if err != nil {
		http.Error(w, "failed to resolve default workspace", http.StatusInternalServerError)
		return
	}
	sandboxes, err := s.DB.ListSandboxesByUser(userID)
	if err != nil {
		http.Error(w, "failed to list account sandboxes", http.StatusInternalServerError)
		return
	}

	resp := map[string]interface{}{
		"user": map[string]interface{}{
			"id":      user.ID,
			"email":   user.Email,
			"name":    user.Name,
			"picture": user.Picture,
			"role":    user.Role,
		},
		"workspace_count": len(workspaces),
		"sandbox_count":   len(sandboxes),
	}
	if defaultWorkspace != nil {
		resp["default_workspace"] = map[string]interface{}{
			"id":         defaultWorkspace.ID,
			"name":       defaultWorkspace.Name,
			"created_at": defaultWorkspace.CreatedAt,
			"updated_at": defaultWorkspace.UpdatedAt,
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleListAccountSandboxes(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	if userID == "" {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	sandboxes, err := s.DB.ListSandboxesByUser(userID)
	if err != nil {
		http.Error(w, "failed to list account sandboxes", http.StatusInternalServerError)
		return
	}

	token := authTokenFromRequest(r)
	resp := make([]sandboxResponse, 0, len(sandboxes))
	for _, sbx := range sandboxes {
		current, ok := s.Sandboxes.Get(sbx.ID)
		if ok && current != nil {
			resp = append(resp, s.toSandboxResponse(r, current, token))
		}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleGetSandbox(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	sbx, ok := s.Sandboxes.Get(id)
	if !ok {
		http.Error(w, "sandbox not found", http.StatusNotFound)
		return
	}
	if _, ok := s.requireWorkspaceMember(w, r, sbx.WorkspaceID); !ok {
		return
	}
	resp := s.toSandboxResponse(r, sbx, authTokenFromRequest(r))
	s.attachIMBindings(&resp)
	s.enrichSandboxDevExperience(r, sbx, &resp, authTokenFromRequest(r))
	s.recordUserActivity(r, activityLogRequest{
		Action:       "sandbox_viewed",
		ResourceType: "sandbox",
		ResourceID:   id,
		WorkspaceID:  sbx.WorkspaceID,
		SandboxID:    id,
		Summary:      "Viewed sandbox details",
		Detail: map[string]interface{}{
			"name":         sbx.Name,
			"sandbox_type": sbx.Type,
			"status":       sbx.Status,
		},
	})
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (s *Server) handleRenameSandbox(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	sbx, ok := s.Sandboxes.Get(id)
	if !ok {
		http.Error(w, "sandbox not found", http.StatusNotFound)
		return
	}
	if _, ok := s.requireWorkspaceMember(w, r, sbx.WorkspaceID); !ok {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Name == "" {
		http.Error(w, "name is required", http.StatusBadRequest)
		return
	}
	if err := s.DB.UpdateSandboxName(id, req.Name); err != nil {
		log.Printf("failed to rename sandbox %s: %v", id, err)
		http.Error(w, "failed to rename sandbox", http.StatusInternalServerError)
		return
	}
	oldName := sbx.Name
	sbx.Name = req.Name
	s.recordUserActivity(r, activityLogRequest{
		Action:       "sandbox_renamed",
		ResourceType: "sandbox",
		ResourceID:   id,
		WorkspaceID:  sbx.WorkspaceID,
		SandboxID:    id,
		Summary:      "Sandbox renamed",
		Detail: map[string]interface{}{
			"old_name": oldName,
			"new_name": req.Name,
		},
	})
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(s.toSandboxResponse(r, sbx, authTokenFromRequest(r)))
}

func sandboxExportFilename(sbx *sbxstore.Sandbox) string {
	if sbx == nil {
		return "workspace-export.tar.gz"
	}
	name := strings.TrimSpace(sbx.Name)
	if name == "" {
		name = "workspace"
	}
	var b strings.Builder
	for _, r := range name {
		switch {
		case r >= 'a' && r <= 'z':
			b.WriteRune(r)
		case r >= 'A' && r <= 'Z':
			b.WriteRune(r)
		case r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == '-', r == '_':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	clean := strings.Trim(strings.ReplaceAll(b.String(), "--", "-"), "-")
	if clean == "" {
		clean = "workspace"
	}
	shortID := strings.TrimSpace(sbx.ShortID)
	if shortID == "" {
		shortID = sbx.ID
	}
	if shortID != "" {
		clean += "-" + shortID
	}
	return clean + ".tar.gz"
}

func (s *Server) handleExportSandboxWorkspace(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	sbx, ok := s.Sandboxes.Get(id)
	if !ok {
		http.Error(w, "sandbox not found", http.StatusNotFound)
		return
	}
	if _, ok := s.requireWorkspaceMember(w, r, sbx.WorkspaceID); !ok {
		return
	}
	if sbx.IsLocal {
		http.Error(w, "local sandboxes do not support workspace export", http.StatusBadRequest)
		return
	}
	if sbx.Type != "opencode" {
		http.Error(w, "workspace export is only supported for OpenCode sandboxes", http.StatusBadRequest)
		return
	}

	filename := sandboxExportFilename(sbx)
	w.Header().Set("Content-Type", "application/gzip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))

	if !isLocalSandboxNode(sbx.NodeID) {
		client, err := s.sandboxNodeClient(sbx.NodeID)
		if err != nil {
			log.Printf("failed to create sandbox node client for export %s on node %s: %v", sbx.ID, sbx.NodeID, err)
			http.Error(w, "failed to export workspace", http.StatusBadGateway)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
		defer cancel()
		resp, err := client.ExportSandboxWorkspace(ctx, sbx.ID)
		if err != nil {
			log.Printf("failed to export remote sandbox workspace %s on node %s: %v", sbx.ID, sbx.NodeID, err)
			http.Error(w, "failed to export workspace", http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		if _, err := io.Copy(w, resp.Body); err != nil {
			log.Printf("failed to stream remote sandbox workspace export %s: %v", sbx.ID, err)
		}
		return
	}

	exporter, ok := s.ProcessManager.(interface {
		ExportWorkspaceArchive(context.Context, string) (io.ReadCloser, error)
	})
	if !ok {
		http.Error(w, "workspace export is not supported by this runtime", http.StatusNotImplemented)
		return
	}
	reader, err := exporter.ExportWorkspaceArchive(r.Context(), sbx.ID)
	if err != nil {
		log.Printf("failed to export local sandbox workspace %s: %v", sbx.ID, err)
		http.Error(w, "failed to export workspace", http.StatusInternalServerError)
		return
	}
	defer reader.Close()
	gzipWriter := gzip.NewWriter(w)
	defer gzipWriter.Close()
	if _, err := io.Copy(gzipWriter, reader); err != nil {
		log.Printf("failed to stream local sandbox workspace export %s: %v", sbx.ID, err)
	}
}

func (s *Server) stopSandboxRuntime(sbx *sbxstore.Sandbox, namespace string) {
	if sbx == nil {
		return
	}
	if !isLocalSandboxNode(sbx.NodeID) {
		client, err := s.sandboxNodeClient(sbx.NodeID)
		if err != nil {
			log.Printf("failed to create sandbox node client for runtime %s on node %s: %v", sbx.ID, sbx.NodeID, err)
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		if err := client.DeleteSandbox(ctx, sbx.ID); err != nil {
			log.Printf("failed to delete remote sandbox runtime %s on node %s: %v", sbx.ID, sbx.NodeID, err)
		}
		return
	}

	switch mgr := s.ProcessManager.(type) {
	case interface{ StopBySandboxName(string, string) error }:
		if sbx.SandboxName != "" {
			if err := mgr.StopBySandboxName(namespace, sbx.SandboxName); err != nil {
				log.Printf("failed to stop sandbox runtime %s by sandbox name %s: %v", sbx.ID, sbx.SandboxName, err)
			}
			return
		}
	case interface{ StopByContainerName(string) error }:
		if err := s.ProcessManager.Stop(sbx.ID); err != nil {
			log.Printf("failed to stop sandbox runtime %s by id: %v", sbx.ID, err)
		}
		containerName := "cli-sandbox-" + sbx.ID
		if err := mgr.StopByContainerName(containerName); err != nil {
			log.Printf("failed to stop sandbox runtime %s by container name %s: %v", sbx.ID, containerName, err)
		}
		if sbx.SandboxName != "" && sbx.SandboxName != containerName {
			if err := mgr.StopByContainerName(sbx.SandboxName); err != nil {
				log.Printf("failed to stop sandbox runtime %s by stored name %s: %v", sbx.ID, sbx.SandboxName, err)
			}
		}
		return
	}

	if err := s.ProcessManager.Stop(sbx.ID); err != nil {
		log.Printf("failed to stop sandbox runtime %s by id: %v", sbx.ID, err)
	}
}

func (s *Server) handleDeleteSandbox(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	sbx, ok := s.Sandboxes.Get(id)
	if !ok {
		http.Error(w, "sandbox not found", http.StatusNotFound)
		return
	}
	if _, ok := s.requireWorkspaceMember(w, r, sbx.WorkspaceID); !ok {
		return
	}

	// Handle based on sandbox status.
	if sbx.IsLocal {
		// TODO: tunnel close is now a no-op here; sandbox-proxy owns tunnel connections.
		// Tunnel will terminate when the agent's next heartbeat finds the sandbox deleted.
		if t, ok := s.TunnelRegistry.Get(id); ok {
			t.Close()
		}
	} else {
		switch sbx.Status {
		case sbxstore.StatusCreating,
			sbxstore.StatusRunning,
			sbxstore.StatusDegraded,
			sbxstore.StatusPausing,
			sbxstore.StatusResuming,
			sbxstore.StatusRecovering,
			sbxstore.StatusOffline:
			if err := s.EnqueueArchiveJobAndWait(sbx, "manual-delete", sandboxArchiveWaitBefore); err != nil {
				log.Printf("failed to process archive job for sandbox %s before delete; continuing delete: %v", id, err)
			}
			var sbxNs string
			if ws, err := s.DB.GetWorkspace(sbx.WorkspaceID); err == nil && ws != nil && ws.K8sNamespace.Valid {
				sbxNs = ws.K8sNamespace.String
			}
			s.stopSandboxRuntime(sbx, sbxNs)
		case sbxstore.StatusPaused:
			var sbxNs string
			if ws, err := s.DB.GetWorkspace(sbx.WorkspaceID); err == nil && ws != nil && ws.K8sNamespace.Valid {
				sbxNs = ws.K8sNamespace.String
			}
			s.stopSandboxRuntime(sbx, sbxNs)
		}
	}

	// Unbind sandbox from its IM channel (poller keeps running at channel level).
	if sbx.Type == "nanoclaw" {
		if err := s.DB.UnbindSandboxFromChannel(id); err != nil {
			log.Printf("failed to unbind sandbox %s from IM channel: %v", id, err)
		}
	}

	if err := s.Sandboxes.Delete(id); err != nil {
		log.Printf("failed to delete sandbox %s: %v", id, err)
		http.Error(w, "failed to delete sandbox", http.StatusInternalServerError)
		return
	}
	if sbx.NodeID != "" {
		if err := s.DB.RefreshSandboxNodeUsage(sbx.NodeID); err != nil {
			log.Printf("failed to refresh sandbox node %s usage after delete: %v", sbx.NodeID, err)
		}
	}
	s.recordUserActivity(r, activityLogRequest{
		Action:       "sandbox_deleted",
		ResourceType: "sandbox",
		ResourceID:   id,
		WorkspaceID:  sbx.WorkspaceID,
		Summary:      "Sandbox deleted",
		Detail: map[string]interface{}{
			"name":         sbx.Name,
			"sandbox_type": sbx.Type,
			"status":       sbx.Status,
		},
	})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handlePauseSandbox(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	sbx, ok := s.Sandboxes.Get(id)
	if !ok {
		http.Error(w, "sandbox not found", http.StatusNotFound)
		return
	}
	if _, ok := s.requireWorkspaceMember(w, r, sbx.WorkspaceID); !ok {
		return
	}

	if sbx.IsLocal {
		http.Error(w, "local sandboxes cannot be paused", http.StatusBadRequest)
		return
	}

	if !sbxstore.ValidTransition(sbx.Status, sbxstore.StatusPausing) {
		http.Error(w, "sandbox cannot be paused in current state: "+sbx.Status, http.StatusConflict)
		return
	}

	// Transition to pausing.
	if err := s.Sandboxes.UpdateStatus(id, sbxstore.StatusPausing); err != nil {
		http.Error(w, "failed to update status", http.StatusInternalServerError)
		return
	}
	s.recordUserActivity(r, activityLogRequest{
		Action:       "sandbox_pause_requested",
		ResourceType: "sandbox",
		ResourceID:   id,
		WorkspaceID:  sbx.WorkspaceID,
		SandboxID:    id,
		Summary:      "Pause requested",
		Detail: map[string]interface{}{
			"name":         sbx.Name,
			"sandbox_type": sbx.Type,
			"from_status":  sbx.Status,
		},
	})

	// Note: we do NOT unbind the sandbox from its IM channel on pause.
	// The poller skips forwarding when the sandbox is not running (checks status='running' and pod_ip != '').
	// The binding is preserved so messages resume flowing when the sandbox is resumed.

	// Pause asynchronously.
	go func() {
		if err := s.EnqueueArchiveJobAndWait(sbx, "manual-pause", sandboxArchiveWaitBefore); err != nil {
			log.Printf("failed to process archive job for sandbox %s before pause; continuing pause: %v", id, err)
		}
		if !isLocalSandboxNode(sbx.NodeID) {
			client, err := s.sandboxNodeClient(sbx.NodeID)
			if err != nil {
				log.Printf("failed to create sandbox node client for pause %s on node %s: %v", id, sbx.NodeID, err)
				s.Sandboxes.UpdateStatus(id, sbxstore.StatusRunning)
				return
			}
			ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
			err = client.StopSandbox(ctx, id)
			cancel()
			if err != nil {
				log.Printf("failed to pause remote sandbox %s on node %s: %v", id, sbx.NodeID, err)
				s.Sandboxes.UpdateStatus(id, sbxstore.StatusRunning)
				return
			}
		} else {
			if err := s.ProcessManager.Pause(id); err != nil {
				log.Printf("failed to pause sandbox %s: %v", id, err)
				s.Sandboxes.UpdateStatus(id, sbxstore.StatusRunning)
				return
			}
		}
		// Clear pod IP so the proxy won't connect to a stale address.
		if err := s.DB.UpdateSandboxPodIP(id, ""); err != nil {
			log.Printf("failed to clear pod IP for sandbox %s: %v", id, err)
		}
		if err := s.DB.UpdateSandboxRuntime(id, sbx.NodeID, "", sbx.RuntimePort); err != nil {
			log.Printf("failed to clear runtime host for sandbox %s: %v", id, err)
		}
		s.Sandboxes.UpdateStatus(id, sbxstore.StatusPaused)
		if sbx.NodeID != "" {
			if err := s.DB.RefreshSandboxNodeUsage(sbx.NodeID); err != nil {
				log.Printf("failed to refresh sandbox node %s usage after pause: %v", sbx.NodeID, err)
			}
		}
		s.recordUserActivity(nil, activityLogRequest{
			UserID:       sbx.MetadataString("user_id"),
			Action:       "sandbox_paused",
			ResourceType: "sandbox",
			ResourceID:   id,
			WorkspaceID:  sbx.WorkspaceID,
			SandboxID:    id,
			Summary:      "Sandbox paused",
			Detail: map[string]interface{}{
				"name":         sbx.Name,
				"sandbox_type": sbx.Type,
			},
		})
	}()

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "pausing"})
}

func (s *Server) handleResumeSandbox(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	sbx, ok := s.Sandboxes.Get(id)
	if !ok {
		http.Error(w, "sandbox not found", http.StatusNotFound)
		return
	}
	if _, ok := s.requireWorkspaceMember(w, r, sbx.WorkspaceID); !ok {
		return
	}

	if sbx.IsLocal {
		http.Error(w, "local sandboxes cannot be resumed from server", http.StatusBadRequest)
		return
	}

	if !sbxstore.ValidTransition(sbx.Status, sbxstore.StatusResuming) {
		http.Error(w, "sandbox cannot be resumed in current state: "+sbx.Status, http.StatusConflict)
		return
	}

	// Transition to resuming.
	if err := s.Sandboxes.UpdateStatus(id, sbxstore.StatusResuming); err != nil {
		http.Error(w, "failed to update status", http.StatusInternalServerError)
		return
	}
	s.recordUserActivity(r, activityLogRequest{
		Action:       "sandbox_resume_requested",
		ResourceType: "sandbox",
		ResourceID:   id,
		WorkspaceID:  sbx.WorkspaceID,
		SandboxID:    id,
		Summary:      "Resume requested",
		Detail: map[string]interface{}{
			"name":         sbx.Name,
			"sandbox_type": sbx.Type,
			"from_status":  sbx.Status,
		},
	})

	// Resume asynchronously.
	go func() {
		var err error
		var podIP string
		runtimePort := sbx.RuntimePort
		if runtimePort == 0 {
			runtimePort = sandboxRuntimePort(sbx.Type)
		}
		if !isLocalSandboxNode(sbx.NodeID) {
			client, clientErr := s.sandboxNodeClient(sbx.NodeID)
			if clientErr != nil {
				err = clientErr
			} else {
				startOpts, optsErr := s.buildStartOptionsForSandbox(sbx)
				if optsErr != nil {
					err = optsErr
				} else {
					ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
					resp, startErr := client.StartSandbox(ctx, id, sandboxNodeRequest(id, startOpts))
					cancel()
					err = startErr
					if resp != nil {
						podIP = resp.RuntimeHost
						if resp.RuntimePort != 0 {
							runtimePort = resp.RuntimePort
						}
					}
				}
			}
		} else {
			// Use ResumeContainerWithIP if available (K8s/Docker backend).
			if rc, ok := s.ProcessManager.(interface {
				ResumeContainerWithIP(string) (string, error)
			}); ok {
				podIP, err = rc.ResumeContainerWithIP(id)
			} else if rc, ok := s.ProcessManager.(interface{ ResumeContainer(string) error }); ok {
				err = rc.ResumeContainer(id)
			} else {
				err = s.ProcessManager.StartContainer(id, process.StartOptions{})
			}
			if err != nil && shouldRecreateSandboxContainer(err) {
				podIP, err = s.restartSandboxContainer(sbx)
			}
		}
		if err != nil {
			log.Printf("failed to resume sandbox %s: %v", id, err)
			s.Sandboxes.UpdateStatus(id, sbxstore.StatusPaused)
			return
		}
		if podIP != "" {
			if err := s.DB.UpdateSandboxPodIP(id, podIP); err != nil {
				log.Printf("failed to update pod IP for sandbox %s: %v", id, err)
			}
		}
		if err := s.DB.UpdateSandboxRuntime(id, sbx.NodeID, podIP, runtimePort); err != nil {
			log.Printf("failed to update runtime endpoint for sandbox %s: %v", id, err)
		}
		if sbxNow, ok := s.Sandboxes.Get(id); ok {
			if err := s.syncPublishedSkillsToSandbox(sbxNow); err != nil {
				log.Printf("failed to sync published skills to sandbox %s: %v", id, err)
			}
		}
		s.Sandboxes.UpdateActivity(id)
		s.Sandboxes.UpdateStatus(id, sbxstore.StatusRunning)
		if sbx.NodeID != "" {
			if err := s.DB.RefreshSandboxNodeUsage(sbx.NodeID); err != nil {
				log.Printf("failed to refresh sandbox node %s usage after resume: %v", sbx.NodeID, err)
			}
		}
		s.recordUserActivity(nil, activityLogRequest{
			UserID:       sbx.MetadataString("user_id"),
			Action:       "sandbox_resumed",
			ResourceType: "sandbox",
			ResourceID:   id,
			WorkspaceID:  sbx.WorkspaceID,
			SandboxID:    id,
			Summary:      "Sandbox resumed",
			Detail: map[string]interface{}{
				"name":         sbx.Name,
				"sandbox_type": sbx.Type,
				"pod_ip":       podIP,
			},
		})

		// Restart IM bridge pollers for nanoclaw sandboxes after resume.
		// The Pod has a new IP; notify imbridge to restart pollers.
		sbxNow, ok := s.Sandboxes.Get(id)
		if ok && sbxNow.Type == "nanoclaw" && s.IMBridgeURL != "" {
			go s.notifyIMBridgePollerRestore(id)
		}

		// WeChat credentials for openclaw sandboxes persist on PVC across
		// pause/resume, and the config merge preserves plugin metadata.
		// No re-injection needed.
	}()

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "resuming"})
}

func shouldRecreateSandboxContainer(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return (strings.Contains(msg, "container") && strings.Contains(msg, "not found")) ||
		(strings.Contains(msg, "network") && strings.Contains(msg, "not found")) ||
		strings.Contains(msg, "failed to set up container networking")
}

func (s *Server) restartSandboxContainer(sbx *sbxstore.Sandbox) (string, error) {
	startOpts, err := s.buildStartOptionsForSandbox(sbx)
	if err != nil {
		return "", err
	}

	if remover, ok := s.ProcessManager.(interface{ RemoveContainerKeepVolume(string) error }); ok {
		if err := remover.RemoveContainerKeepVolume(sbx.ID); err != nil {
			return "", fmt.Errorf("remove stale sandbox container before recreate: %w", err)
		}
	}

	if sc, ok := s.ProcessManager.(interface {
		StartContainerWithIP(string, process.StartOptions) (string, error)
	}); ok {
		return sc.StartContainerWithIP(sbx.ID, startOpts)
	}

	if err := s.ProcessManager.StartContainer(sbx.ID, startOpts); err != nil {
		return "", err
	}
	return "", nil
}

func (s *Server) buildStartOptionsForSandbox(sbx *sbxstore.Sandbox) (process.StartOptions, error) {
	ws, err := s.DB.GetWorkspace(sbx.WorkspaceID)
	if err != nil {
		return process.StartOptions{}, fmt.Errorf("get workspace %s: %w", sbx.WorkspaceID, err)
	}
	if ws == nil {
		return process.StartOptions{}, fmt.Errorf("workspace %s not found", sbx.WorkspaceID)
	}

	wsNamespace := ""
	if ws.K8sNamespace.Valid {
		wsNamespace = ws.K8sNamespace.String
	}

	workspaceVolumes, err := storage.EnsureDriveWithTimeout(s.DriveManager, sbx.WorkspaceID, wsNamespace)
	if err != nil {
		return process.StartOptions{}, fmt.Errorf("ensure workspace drive for %s: %w", sbx.WorkspaceID, err)
	}

	msConn, _ := s.DB.GetModelserverConnection(sbx.WorkspaceID)
	byokCfg, err := s.DB.GetWorkspaceLLMConfig(sbx.WorkspaceID)
	if err != nil {
		log.Printf("failed to get BYOK config for workspace %s: %v", sbx.WorkspaceID, err)
		byokCfg = nil
	}
	if byokCfg == nil {
		platformCfg, platformErr := s.getPlatformLLMConfig()
		if platformErr != nil {
			log.Printf("failed to get platform LLM config: %v", platformErr)
		} else {
			byokCfg = platformCfg
		}
	}

	startOpts := process.StartOptions{
		Namespace:            wsNamespace,
		WorkspaceVolumes:     workspaceVolumes,
		RuntimeProfile:       "",
		DepsPackIDs:          nil,
		OptionalTools:        nil,
		OpencodeToken:        sbx.OpencodeToken,
		ProxyToken:           sbx.ProxyToken,
		SandboxType:          sbx.Type,
		UserID:               sbx.MetadataString("user_id"),
		OpenclawToken:        sbx.OpenclawToken,
		CPU:                  sbx.CPU,
		Memory:               sbx.Memory,
		NanoclawBridgeSecret: sbx.NanoclawBridgeSecret,
		SandboxID:            sbx.ID,
		WorkspaceID:          sbx.WorkspaceID,
	}
	applySandboxRuntimeMetadata(&startOpts, sbx.Metadata)
	if sbx.Type == "nanoclaw" {
		startOpts.AssistantName = sbx.MetadataString("assistant_name")
	}
	if msConn != nil {
		startOpts.CustomModels = make([]process.LLMModel, len(msConn.Models))
		for i, m := range msConn.Models {
			startOpts.CustomModels[i] = process.LLMModel{ID: m.ID, Name: m.Name}
		}
	} else if byokCfg != nil {
		startOpts.BYOKBaseURL = byokCfg.BaseURL
		startOpts.BYOKAPIKey = byokCfg.APIKey
		startOpts.BYOKModels = make([]process.LLMModel, len(byokCfg.Models))
		for i, m := range byokCfg.Models {
			startOpts.BYOKModels[i] = dbLLMModelToProcess(m)
		}
		startOpts.BYOKSources = make([]process.LLMSource, 0, len(byokCfg.Sources))
		for _, source := range byokCfg.Sources {
			src := process.LLMSource{
				ID:      source.ID,
				Name:    source.Name,
				BaseURL: source.BaseURL,
				APIKey:  source.APIKey,
				Enabled: source.Enabled,
				Models:  make([]process.LLMModel, len(source.Models)),
			}
			for i, model := range source.Models {
				src.Models[i] = dbLLMModelToProcess(model)
			}
			startOpts.BYOKSources = append(startOpts.BYOKSources, src)
		}
	}

	return startOpts, nil
}

func dbLLMModelToProcess(model db.LLMModel) process.LLMModel {
	out := process.LLMModel{
		ID:          model.ID,
		Name:        model.Name,
		Type:        model.Type,
		Category:    model.Category,
		ToolCall:    model.ToolCall,
		Temperature: model.Temperature,
		Reasoning:   model.Reasoning,
		Attachment:  model.Attachment,
	}
	if model.Interleaved != nil && strings.TrimSpace(model.Interleaved.Field) != "" {
		out.Interleaved = map[string]string{"field": model.Interleaved.Field}
	}
	if model.Modalities != nil {
		out.Modalities = map[string][]string{
			"input":  model.Modalities.Input,
			"output": model.Modalities.Output,
		}
	}
	if model.Limit != nil {
		out.Limit = map[string]int{
			"context": model.Limit.Context,
			"output":  model.Limit.Output,
		}
	}
	return out
}

func (s *Server) handleSandboxUsage(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	sbx, ok := s.Sandboxes.Get(id)
	if !ok {
		http.Error(w, "sandbox not found", http.StatusNotFound)
		return
	}
	if _, ok := s.requireWorkspaceMember(w, r, sbx.WorkspaceID); !ok {
		return
	}
	if s.LLMProxyURL == "" {
		http.Error(w, "llmproxy not configured", http.StatusServiceUnavailable)
		return
	}
	proxyURL := s.LLMProxyURL + "/internal/usage?sandbox_id=" + id
	s.proxyLLMRequest(w, proxyURL)
}

func (s *Server) proxyLLMRequest(w http.ResponseWriter, url string) {
	resp, err := http.Get(url)
	if err != nil {
		log.Printf("llmproxy request failed: %v", err)
		http.Error(w, "llmproxy unavailable", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(resp.StatusCode)
	io.Copy(w, resp.Body)
}

func (s *Server) handleOIDCLogin(w http.ResponseWriter, r *http.Request) {
	provider := chi.URLParam(r, "provider")
	s.OIDC.HandleLogin(w, r, provider)
}

func (s *Server) handleOIDCCallback(w http.ResponseWriter, r *http.Request) {
	provider := chi.URLParam(r, "provider")
	s.OIDC.HandleCallback(w, r, provider)
}

func shortID(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}

// generatePassword creates a random 32-character hex password for opencode server auth.
func generatePassword() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		// Fallback: use UUID if crypto/rand fails (should not happen).
		return uuid.New().String()
	}
	return hex.EncodeToString(b)
}

// notifyIMBridgePollerRestore sends a fire-and-forget notification to the
// imbridge service to restart pollers for a sandbox (e.g. after resume).
func (s *Server) notifyIMBridgePollerRestore(sandboxID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	reqURL := s.IMBridgeURL + "/api/internal/imbridge/pollers/" + sandboxID + "/restore"
	req, err := http.NewRequestWithContext(ctx, "POST", reqURL, nil)
	if err != nil {
		log.Printf("imbridge: failed to build restore request for %s: %v", sandboxID, err)
		return
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		log.Printf("imbridge: failed to notify poller restore for %s: %v", sandboxID, err)
		return
	}
	resp.Body.Close()
}

// newReverseProxy creates an HTTP handler that proxies requests to the given base URL.
func newReverseProxy(baseURL string) http.HandlerFunc {
	target, err := url.Parse(baseURL)
	if err != nil {
		log.Fatalf("invalid proxy target URL %q: %v", baseURL, err)
	}
	proxy := &httputil.ReverseProxy{
		Director: func(req *http.Request) {
			req.URL.Scheme = target.Scheme
			req.URL.Host = target.Host
			req.Host = target.Host
		},
	}
	return func(w http.ResponseWriter, r *http.Request) {
		proxy.ServeHTTP(w, r)
	}
}

// hydraProxyRewrite returns a handler that proxies to Hydra with a rewritten path.
// URL is parsed once at init time; invalid URL causes a fatal startup error.
func (s *Server) hydraProxyRewrite(targetPath string) http.HandlerFunc {
	target, err := url.Parse(s.HydraPublicURL)
	if err != nil {
		log.Fatalf("invalid Hydra public URL %q: %v", s.HydraPublicURL, err)
	}
	proxy := &httputil.ReverseProxy{
		Director: func(req *http.Request) {
			req.URL.Scheme = target.Scheme
			req.URL.Host = target.Host
			req.URL.Path = targetPath
			req.Host = target.Host
		},
	}
	return func(w http.ResponseWriter, r *http.Request) {
		proxy.ServeHTTP(w, r)
	}
}
