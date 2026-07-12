package server

import (
	"encoding/json"
	"log"
	"net/http"

	"github.com/agentserver/agentserver/internal/auth"
	"github.com/agentserver/agentserver/internal/db"
)

type activityLogRequest struct {
	UserID       string
	Action       string
	ResourceType string
	ResourceID   string
	WorkspaceID  string
	SandboxID    string
	Summary      string
	Detail       interface{}
}

func (s *Server) recordUserActivity(r *http.Request, req activityLogRequest) {
	if s == nil || s.DB == nil || req.Action == "" {
		return
	}
	userID := req.UserID
	if userID == "" && r != nil {
		userID = auth.UserIDFromContext(r.Context())
	}
	detailJSON := json.RawMessage("{}")
	if req.Detail != nil {
		payload, err := json.Marshal(req.Detail)
		if err != nil {
			log.Printf("activity: marshal detail for %s: %v", req.Action, err)
		} else {
			detailJSON = payload
		}
	}
	entry := &db.UserActivityLog{
		UserID:       nullableString(userID),
		Action:       req.Action,
		ResourceType: req.ResourceType,
		ResourceID:   req.ResourceID,
		WorkspaceID:  nullableString(req.WorkspaceID),
		SandboxID:    nullableString(req.SandboxID),
		Summary:      req.Summary,
		DetailJSON:   detailJSON,
	}
	if r != nil {
		entry.SourceIP = requestSourceIP(r)
		entry.UserAgent = r.UserAgent()
	}
	if err := s.DB.CreateUserActivityLog(entry); err != nil {
		log.Printf("activity: write %s failed: %v", req.Action, err)
	}
}
