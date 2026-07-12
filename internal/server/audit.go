package server

import (
	"encoding/json"
	"log"
	"net"
	"net/http"
	"strings"

	"github.com/agentserver/agentserver/internal/auth"
	"github.com/agentserver/agentserver/internal/db"
	"github.com/go-chi/chi/v5/middleware"
)

type auditLogRequest struct {
	Action       string
	ResourceType string
	ResourceID   string
	WorkspaceID  string
	SandboxID    string
	TargetUserID string
	Detail       interface{}
}

func (s *Server) recordAuditLog(r *http.Request, req auditLogRequest) {
	if s == nil || s.DB == nil || r == nil || req.Action == "" {
		return
	}

	actorUserID := auth.UserIDFromContext(r.Context())
	var actorRole string
	if actorUserID != "" {
		user, err := s.Auth.GetUserByID(actorUserID)
		if err != nil {
			log.Printf("audit: load actor %s: %v", actorUserID, err)
		} else if user != nil {
			actorRole = user.Role
		}
	}

	detailJSON := json.RawMessage("{}")
	if req.Detail != nil {
		payload, err := json.Marshal(req.Detail)
		if err != nil {
			log.Printf("audit: marshal detail for %s: %v", req.Action, err)
		} else {
			detailJSON = payload
		}
	}

	entry := &db.UserAuditLog{
		ActorUserID:  nullableString(actorUserID),
		ActorRole:    actorRole,
		Action:       req.Action,
		ResourceType: req.ResourceType,
		ResourceID:   req.ResourceID,
		WorkspaceID:  nullableString(req.WorkspaceID),
		SandboxID:    nullableString(req.SandboxID),
		TargetUserID: nullableString(req.TargetUserID),
		RequestID:    middleware.GetReqID(r.Context()),
		SourceIP:     requestSourceIP(r),
		UserAgent:    r.UserAgent(),
		DetailJSON:   detailJSON,
	}
	if err := s.DB.CreateUserAuditLog(entry); err != nil {
		log.Printf("audit: write %s failed: %v", req.Action, err)
	}
}

func requestSourceIP(r *http.Request) string {
	if r == nil {
		return ""
	}
	if forwarded := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); forwarded != "" {
		parts := strings.Split(forwarded, ",")
		if len(parts) > 0 {
			return strings.TrimSpace(parts[0])
		}
	}
	if realIP := strings.TrimSpace(r.Header.Get("X-Real-Ip")); realIP != "" {
		return realIP
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}
