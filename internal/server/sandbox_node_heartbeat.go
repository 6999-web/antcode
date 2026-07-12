package server

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"

	"github.com/agentserver/agentserver/internal/db"
	"github.com/go-chi/chi/v5"
)

func (s *Server) handleSandboxNodeHeartbeat(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if id == "" {
		http.Error(w, "missing node id", http.StatusBadRequest)
		return
	}

	if !s.requireSandboxNodeToken(w, r, id) {
		return
	}

	var req struct {
		Status string `json:"status"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	status := "online"
	if trimmed := strings.TrimSpace(req.Status); trimmed != "" {
		status = normalizeSandboxNodeStatus(trimmed)
	}
	if !validSandboxNodeStatus(status) {
		http.Error(w, "invalid status", http.StatusBadRequest)
		return
	}

	existing, err := s.DB.GetSandboxNode(id)
	if err != nil || existing == nil {
		log.Printf("node heartbeat: failed to load sandbox node %s before heartbeat: %v", id, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return
	}
	status = sandboxNodeReportedStatus(existing, status)
	if err := s.DB.UpdateSandboxNodeHeartbeat(id, status); err != nil {
		log.Printf("node heartbeat: failed to update sandbox node %s: %v", id, err)
		http.Error(w, "failed to update sandbox node heartbeat", http.StatusInternalServerError)
		return
	}

	node, err := s.DB.GetSandboxNode(id)
	if err != nil || node == nil {
		log.Printf("node heartbeat: failed to load sandbox node %s after heartbeat: %v", id, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return
	}
	writeJSON(w, adminSandboxNodeToResponse(node))
}

func (s *Server) handleSandboxNodeRegister(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if id == "" {
		http.Error(w, "missing node id", http.StatusBadRequest)
		return
	}
	if !s.requireSandboxNodeToken(w, r, id) {
		return
	}

	var req struct {
		Name           string                 `json:"name"`
		BaseURL        string                 `json:"base_url"`
		InternalURL    string                 `json:"internal_url"`
		Status         string                 `json:"status"`
		CapacityCPU    *int                   `json:"capacity_cpu"`
		CapacityMemory *int64                 `json:"capacity_memory"`
		Metadata       map[string]interface{} `json:"metadata"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	status := normalizeSandboxNodeStatus(strings.TrimSpace(req.Status))
	if status == "" {
		status = "online"
	}
	if !validSandboxNodeStatus(status) {
		http.Error(w, "invalid status", http.StatusBadRequest)
		return
	}

	existing, err := s.DB.GetSandboxNode(id)
	if err != nil {
		log.Printf("node register: load existing sandbox node %s failed: %v", id, err)
		http.Error(w, "failed to register sandbox node", http.StatusInternalServerError)
		return
	}
	status = sandboxNodeReportedStatus(existing, status)
	metadata := map[string]interface{}{}
	if existing != nil && len(existing.Metadata) > 0 {
		_ = json.Unmarshal(existing.Metadata, &metadata)
	}
	for key, value := range req.Metadata {
		metadata[key] = value
	}

	payload, err := json.Marshal(metadata)
	if err != nil {
		log.Printf("node register: marshal metadata for %s failed: %v", id, err)
		http.Error(w, "failed to register sandbox node", http.StatusInternalServerError)
		return
	}
	if len(payload) == 0 {
		payload = []byte("{}")
	}

	node := &db.SandboxNode{
		ID:             id,
		Name:           strings.TrimSpace(req.Name),
		BaseURL:        nullString(req.BaseURL),
		InternalURL:    nullString(req.InternalURL),
		Status:         status,
		CapacityCPU:    req.CapacityCPU,
		CapacityMemory: req.CapacityMemory,
		Metadata:       payload,
	}
	if node.Name == "" {
		if existing != nil && strings.TrimSpace(existing.Name) != "" {
			node.Name = existing.Name
		} else {
			node.Name = id
		}
	}
	if existing != nil {
		if !node.BaseURL.Valid {
			node.BaseURL = existing.BaseURL
		}
		if !node.InternalURL.Valid {
			node.InternalURL = existing.InternalURL
		}
		if sandboxNodeCapacityLocked(existing.Metadata) {
			node.CapacityCPU = existing.CapacityCPU
			node.CapacityMemory = existing.CapacityMemory
		}
		if node.CapacityCPU == nil {
			node.CapacityCPU = existing.CapacityCPU
		}
		if node.CapacityMemory == nil {
			node.CapacityMemory = existing.CapacityMemory
		}
		node.UsedCPU = existing.UsedCPU
		node.UsedMemory = existing.UsedMemory
	} else if node.UsedCPU == 0 && node.UsedMemory == 0 {
		node.UsedCPU = 0
		node.UsedMemory = 0
	}
	if err := s.DB.UpsertSandboxNode(node); err != nil {
		log.Printf("node register: upsert sandbox node %s failed: %v", id, err)
		http.Error(w, "failed to register sandbox node", http.StatusInternalServerError)
		return
	}
	if err := s.DB.UpdateSandboxNodeHeartbeat(id, status); err != nil {
		log.Printf("node register: heartbeat update for sandbox node %s failed: %v", id, err)
		http.Error(w, "failed to register sandbox node", http.StatusInternalServerError)
		return
	}
	created, err := s.DB.GetSandboxNode(id)
	if err != nil || created == nil {
		log.Printf("node register: reload sandbox node %s failed: %v", id, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return
	}
	writeJSON(w, adminSandboxNodeToResponse(created))
}

func sandboxNodeReportedStatus(existing *db.SandboxNode, reported string) string {
	reported = normalizeSandboxNodeStatus(reported)
	if reported == "" || reported == "unknown" {
		reported = "online"
	}
	if existing == nil {
		return reported
	}
	switch normalizeSandboxNodeStatus(existing.Status) {
	case "draining", "offline":
		return normalizeSandboxNodeStatus(existing.Status)
	default:
		return reported
	}
}

func sandboxNodeCapacityLocked(metadata json.RawMessage) bool {
	if len(metadata) == 0 {
		return false
	}
	var payload map[string]interface{}
	if err := json.Unmarshal(metadata, &payload); err != nil {
		return false
	}
	value, ok := payload["capacity_locked"]
	if !ok {
		return false
	}
	switch v := value.(type) {
	case bool:
		return v
	case string:
		return strings.EqualFold(strings.TrimSpace(v), "true")
	default:
		return false
	}
}

func (s *Server) requireSandboxNodeToken(w http.ResponseWriter, r *http.Request, nodeID string) bool {
	nodeID = strings.TrimSpace(nodeID)
	if nodeID == "" {
		http.Error(w, "missing node id", http.StatusBadRequest)
		return false
	}

	node, err := s.DB.GetSandboxNode(nodeID)
	if err != nil {
		log.Printf("node auth: failed to load sandbox node %s: %v", nodeID, err)
		http.Error(w, "internal error", http.StatusInternalServerError)
		return false
	}
	if node == nil {
		if sandboxNodeBootstrapTokenMatches(nodeID, r) {
			return true
		}
		http.Error(w, "node not found", http.StatusNotFound)
		return false
	}

	expected := sandboxNodeTokenFromMetadata(node.Metadata)
	if expected == "" {
		http.Error(w, "node token not configured", http.StatusUnauthorized)
		return false
	}

	got := sandboxNodeTokenFromRequest(r)
	if got == "" || got != expected {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return false
	}
	return true
}

func sandboxNodeBootstrapTokenMatches(nodeID string, r *http.Request) bool {
	got := sandboxNodeTokenFromRequest(r)
	if got == "" {
		return false
	}
	for _, suffix := range []string{"", "_2"} {
		if strings.TrimSpace(os.Getenv("SANDBOX_NODE_ID"+suffix)) != nodeID {
			continue
		}
		if expected := strings.TrimSpace(os.Getenv("SANDBOX_NODE_TOKEN" + suffix)); expected != "" && got == expected {
			return true
		}
	}
	return false
}

func sandboxNodeTokenFromRequest(r *http.Request) string {
	if r == nil {
		return ""
	}
	got := strings.TrimSpace(r.Header.Get("Authorization"))
	got = strings.TrimSpace(strings.TrimPrefix(got, "Bearer "))
	if got == "" {
		got = strings.TrimSpace(r.Header.Get("X-Sandbox-Node-Token"))
	}
	return got
}

func sandboxNodeTokenFromMetadata(metadata json.RawMessage) string {
	if len(metadata) == 0 {
		return ""
	}
	var payload map[string]interface{}
	if err := json.Unmarshal(metadata, &payload); err != nil {
		return ""
	}
	for _, key := range []string{"token", "node_token", "sandbox_node_token"} {
		if value, ok := payload[key].(string); ok {
			if trimmed := strings.TrimSpace(value); trimmed != "" {
				return trimmed
			}
		}
	}
	return ""
}
