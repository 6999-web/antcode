package sandboxproxy

import (
	"database/sql"
	"encoding/json"
	"log"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/sbxstore"
)

func (s *Server) throttledUserActivity(r *http.Request, sbx *sbxstore.Sandbox, userID string, action string, summary string, detail map[string]interface{}) {
	if s == nil || s.DB == nil || sbx == nil || action == "" {
		return
	}
	key := "activity:" + action + ":" + sbx.ID
	if value, ok := detail["port"].(string); ok && value != "" {
		key += ":" + value
	}

	s.activityMu.Lock()
	last, ok := s.activityLast[key]
	now := time.Now()
	if ok && now.Sub(last) < time.Minute {
		s.activityMu.Unlock()
		return
	}
	s.activityLast[key] = now
	s.activityMu.Unlock()

	payload := json.RawMessage("{}")
	if len(detail) > 0 {
		if data, err := json.Marshal(detail); err == nil {
			payload = data
		}
	}
	entry := &db.UserActivityLog{
		UserID:       nullString(userID),
		Action:       action,
		ResourceType: "sandbox",
		ResourceID:   sbx.ID,
		WorkspaceID:  nullString(sbx.WorkspaceID),
		SandboxID:    nullString(sbx.ID),
		SourceIP:     requestSourceIP(r),
		UserAgent:    r.UserAgent(),
		Summary:      summary,
		DetailJSON:   payload,
	}
	if err := s.DB.CreateUserActivityLog(entry); err != nil {
		log.Printf("sandboxproxy activity: write %s failed: %v", action, err)
	}
}

func nullString(value string) sql.NullString {
	if strings.TrimSpace(value) == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: value, Valid: true}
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
