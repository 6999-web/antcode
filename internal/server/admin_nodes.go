package server

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/nodeclient"
	"github.com/agentserver/agentserver/internal/scheduler"
	"github.com/go-chi/chi/v5"
)

type adminSandboxNodeResponse struct {
	ID              string                 `json:"id"`
	Name            string                 `json:"name"`
	BaseURL         string                 `json:"base_url,omitempty"`
	InternalURL     string                 `json:"internal_url,omitempty"`
	Status          string                 `json:"status"`
	HealthState     string                 `json:"health_state"`
	CapacityCPU     *int                   `json:"capacity_cpu,omitempty"`
	CapacityMemory  *int64                 `json:"capacity_memory,omitempty"`
	CapacityLocked  bool                   `json:"capacity_locked"`
	UsedCPU         int                    `json:"used_cpu"`
	UsedMemory      int64                  `json:"used_memory"`
	LastHeartbeatAt *string                `json:"last_heartbeat_at,omitempty"`
	HeartbeatAgeSec *int64                 `json:"heartbeat_age_seconds,omitempty"`
	HeartbeatStale  bool                   `json:"heartbeat_stale"`
	LastProbeAt     *string                `json:"last_probe_at,omitempty"`
	LastProxyOKAt   *string                `json:"last_proxy_ok_at,omitempty"`
	LastRuntimeOKAt *string                `json:"last_runtime_ok_at,omitempty"`
	ConsecutiveFailures int                `json:"consecutive_failures"`
	Schedulable     bool                   `json:"schedulable"`
	ScheduleReason  string                 `json:"schedule_reason,omitempty"`
	Metadata        map[string]interface{} `json:"metadata,omitempty"`
	CurrentVersion  string                 `json:"current_version"`
	PreviousVersion string                 `json:"previous_version"`
	UpdateStatus    string                 `json:"update_status"`
	LastUpdateAt    *string                `json:"last_update_at,omitempty"`
	LastUpdateError string                 `json:"last_update_error"`
	ImageManifest   map[string]interface{} `json:"image_manifest,omitempty"`
	CreatedAt       string                 `json:"created_at"`
	UpdatedAt       string                 `json:"updated_at"`
}

type adminSandboxNodeHealthResponse struct {
	ID             string                 `json:"id"`
	InternalURL    string                 `json:"internal_url,omitempty"`
	Reachable      bool                   `json:"reachable"`
	StatusCode     int                    `json:"status_code,omitempty"`
	Error          string                 `json:"error,omitempty"`
	Response       map[string]interface{} `json:"response,omitempty"`
	HealthState    string                 `json:"health_state,omitempty"`
	ProxyOK        bool                   `json:"proxy_ok"`
	RuntimeOK      bool                   `json:"runtime_ok"`
	ConsecutiveFailures int               `json:"consecutive_failures"`
	CheckedAt      string                 `json:"checked_at"`
	DurationMillis int64                  `json:"duration_millis"`
}

type adminSandboxNodeWriteRequest struct {
	ID             string                 `json:"id"`
	Name           string                 `json:"name"`
	BaseURL        string                 `json:"base_url"`
	InternalURL    string                 `json:"internal_url"`
	Status         string                 `json:"status"`
	CapacityCPU    *int                   `json:"capacity_cpu"`
	CapacityMemory *int64                 `json:"capacity_memory"`
	Metadata       map[string]interface{} `json:"metadata"`
}

type adminBatchSandboxNodeResponse struct {
	CreatedCount int                           `json:"created_count"`
	SkippedCount int                           `json:"skipped_count"`
	Results      []adminBatchSandboxNodeResult `json:"results"`
}

type adminBatchSandboxNodeResult struct {
	Action string                   `json:"action"`
	Node   adminSandboxNodeResponse `json:"node"`
}

func (s *Server) handleAdminListSandboxNodes(w http.ResponseWriter, r *http.Request) {
	nodes, err := s.DB.ListSandboxNodes()
	if err != nil {
		log.Printf("admin: failed to list sandbox nodes: %v", err)
		http.Error(w, "failed to list sandbox nodes", http.StatusInternalServerError)
		return
	}

	resp := make([]adminSandboxNodeResponse, 0, len(nodes))
	for _, node := range nodes {
		resp = append(resp, adminSandboxNodeToResponse(node))
	}
	writeJSON(w, resp)
}

func (s *Server) handleAdminCreateSandboxNode(w http.ResponseWriter, r *http.Request) {
	var req adminSandboxNodeWriteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	node, err := buildAdminSandboxNodeWrite(&req)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	existing, err := s.DB.GetSandboxNode(req.ID)
	if err != nil {
		log.Printf("admin: failed to load sandbox node %s: %v", req.ID, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return
	}
	if existing != nil {
		http.Error(w, "sandbox node already exists", http.StatusConflict)
		return
	}
	if err := s.DB.UpsertSandboxNode(node); err != nil {
		log.Printf("admin: failed to create sandbox node %s: %v", req.ID, err)
		http.Error(w, "failed to create sandbox node", http.StatusInternalServerError)
		return
	}
	created, err := s.DB.GetSandboxNode(req.ID)
	if err != nil || created == nil {
		log.Printf("admin: failed to load created sandbox node %s: %v", req.ID, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "sandbox_node_created",
		ResourceType: "sandbox_node",
		ResourceID:   req.ID,
		Detail: map[string]interface{}{
			"status":          req.Status,
			"capacity_cpu":    req.CapacityCPU,
			"capacity_memory": req.CapacityMemory,
		},
	})

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(adminSandboxNodeToResponse(created))
}

func (s *Server) handleAdminBatchCreateSandboxNodes(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Nodes        []adminSandboxNodeWriteRequest `json:"nodes"`
		SkipExisting bool                           `json:"skip_existing"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if len(req.Nodes) == 0 {
		http.Error(w, "nodes is required", http.StatusBadRequest)
		return
	}
	if len(req.Nodes) > 500 {
		http.Error(w, "too many nodes", http.StatusBadRequest)
		return
	}

	seen := map[string]struct{}{}
	prepared := make([]*db.SandboxNode, 0, len(req.Nodes))
	existingMap := map[string]*db.SandboxNode{}
	for i := range req.Nodes {
		node, err := buildAdminSandboxNodeWrite(&req.Nodes[i])
		if err != nil {
			http.Error(w, fmt.Sprintf("row %d: %s", i+1, err.Error()), http.StatusBadRequest)
			return
		}
		if _, ok := seen[node.ID]; ok {
			http.Error(w, "duplicate node id in request: "+node.ID, http.StatusBadRequest)
			return
		}
		seen[node.ID] = struct{}{}
		existing, err := s.DB.GetSandboxNode(node.ID)
		if err != nil {
			log.Printf("admin: failed to load sandbox node %s: %v", node.ID, err)
			http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
			return
		}
		if existing != nil {
			existingMap[node.ID] = existing
			if !req.SkipExisting {
				http.Error(w, "sandbox node already exists: "+node.ID, http.StatusConflict)
				return
			}
		}
		prepared = append(prepared, node)
	}

	results := make([]adminBatchSandboxNodeResult, 0, len(prepared))
	createdCount := 0
	skippedCount := 0
	for _, node := range prepared {
		if existing := existingMap[node.ID]; existing != nil {
			results = append(results, adminBatchSandboxNodeResult{
				Action: "skipped",
				Node:   adminSandboxNodeToResponse(existing),
			})
			skippedCount++
			continue
		}
		if err := s.DB.UpsertSandboxNode(node); err != nil {
			log.Printf("admin: failed to create sandbox node %s in batch: %v", node.ID, err)
			http.Error(w, "failed to create sandbox nodes", http.StatusInternalServerError)
			return
		}
		created, err := s.DB.GetSandboxNode(node.ID)
		if err != nil || created == nil {
			log.Printf("admin: failed to load sandbox node %s after batch create: %v", node.ID, err)
			http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
			return
		}
		results = append(results, adminBatchSandboxNodeResult{
			Action: "created",
			Node:   adminSandboxNodeToResponse(created),
		})
		createdCount++
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "sandbox_nodes_batch_imported",
		ResourceType: "sandbox_node",
		ResourceID:   "batch",
		Detail: map[string]interface{}{
			"created_count": createdCount,
			"skipped_count": skippedCount,
			"node_ids":      batchSandboxNodeIDs(prepared),
		},
	})

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(adminBatchSandboxNodeResponse{
		CreatedCount: createdCount,
		SkippedCount: skippedCount,
		Results:      results,
	})
}

func buildAdminSandboxNodeWrite(req *adminSandboxNodeWriteRequest) (*db.SandboxNode, error) {
	if req == nil {
		return nil, fmt.Errorf("missing request")
	}
	req.ID = strings.TrimSpace(req.ID)
	req.Name = strings.TrimSpace(req.Name)
	req.Status = normalizeSandboxNodeStatus(req.Status)
	req.BaseURL = strings.TrimSpace(req.BaseURL)
	req.InternalURL = strings.TrimSpace(req.InternalURL)
	if !validSandboxNodeID(req.ID) {
		return nil, fmt.Errorf("invalid node id")
	}
	if req.Name == "" {
		req.Name = req.ID
	}
	if !validSandboxNodeStatus(req.Status) {
		return nil, fmt.Errorf("invalid status")
	}
	if req.CapacityCPU != nil && *req.CapacityCPU < 0 {
		return nil, fmt.Errorf("capacity_cpu must be >= 0")
	}
	if req.CapacityMemory != nil && *req.CapacityMemory < 0 {
		return nil, fmt.Errorf("capacity_memory must be >= 0")
	}
	metadata := make(map[string]interface{}, len(req.Metadata)+1)
	for key, value := range req.Metadata {
		metadata[key] = value
	}
	ensureSandboxNodeMetadataToken(metadata)
	payload, err := json.Marshal(metadata)
	if err != nil {
		return nil, fmt.Errorf("invalid metadata")
	}
	return &db.SandboxNode{
		ID:             req.ID,
		Name:           req.Name,
		BaseURL:        nullString(req.BaseURL),
		InternalURL:    nullString(req.InternalURL),
		Status:         req.Status,
		CapacityCPU:    req.CapacityCPU,
		CapacityMemory: req.CapacityMemory,
		Metadata:       payload,
	}, nil
}

func ensureSandboxNodeMetadataToken(metadata map[string]interface{}) {
	for _, key := range []string{"token", "node_token", "sandbox_node_token"} {
		if value, ok := metadata[key].(string); ok {
			if trimmed := strings.TrimSpace(value); trimmed != "" {
				metadata["token"] = trimmed
				return
			}
		}
	}
	metadata["token"] = generateSandboxNodeToken()
}

func generateSandboxNodeToken() string {
	var buf [18]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return strings.ReplaceAll(time.Now().UTC().Format("20060102150405.000000000"), ".", "")
	}
	return hex.EncodeToString(buf[:])
}

func batchSandboxNodeIDs(nodes []*db.SandboxNode) []string {
	ids := make([]string, 0, len(nodes))
	for _, node := range nodes {
		if node != nil && node.ID != "" {
			ids = append(ids, node.ID)
		}
	}
	return ids
}

func (s *Server) handleAdminUpdateSandboxNodeStatus(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	var req struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	status := normalizeSandboxNodeStatus(req.Status)
	if !validSandboxNodeStatus(status) {
		http.Error(w, "invalid status", http.StatusBadRequest)
		return
	}
	if !s.ensureSandboxNodeExists(w, id) {
		return
	}
	if err := s.DB.UpdateSandboxNodeStatus(id, status); err != nil {
		log.Printf("admin: failed to update sandbox node %s status: %v", id, err)
		http.Error(w, "failed to update sandbox node status", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "sandbox_node_status_updated",
		ResourceType: "sandbox_node",
		ResourceID:   id,
		Detail: map[string]interface{}{
			"status": status,
		},
	})

	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminUpdateSandboxNode(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	var req struct {
		Name           string                 `json:"name"`
		BaseURL        string                 `json:"base_url"`
		InternalURL    string                 `json:"internal_url"`
		Status         string                 `json:"status"`
		CapacityCPU    *int                   `json:"capacity_cpu"`
		CapacityMemory *int64                 `json:"capacity_memory"`
		Metadata       map[string]interface{} `json:"metadata"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}

	node, err := s.loadSandboxNodeForAdmin(w, id)
	if err != nil || node == nil {
		return
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = id
	}
	status := normalizeSandboxNodeStatus(req.Status)
	if !validSandboxNodeStatus(status) {
		http.Error(w, "invalid status", http.StatusBadRequest)
		return
	}
	if req.CapacityCPU != nil && *req.CapacityCPU < 0 {
		http.Error(w, "capacity_cpu must be >= 0", http.StatusBadRequest)
		return
	}
	if req.CapacityMemory != nil && *req.CapacityMemory < 0 {
		http.Error(w, "capacity_memory must be >= 0", http.StatusBadRequest)
		return
	}

	metadata := map[string]interface{}{}
	if len(node.Metadata) > 0 {
		_ = json.Unmarshal(node.Metadata, &metadata)
	}
	for key, value := range req.Metadata {
		if value == nil {
			delete(metadata, key)
			continue
		}
		metadata[key] = value
	}
	payload, err := json.Marshal(metadata)
	if err != nil {
		log.Printf("admin: failed to marshal sandbox node %s metadata: %v", id, err)
		http.Error(w, "failed to update sandbox node", http.StatusInternalServerError)
		return
	}

	updatedNode := &db.SandboxNode{
		ID:             id,
		Name:           name,
		BaseURL:        nullString(req.BaseURL),
		InternalURL:    nullString(req.InternalURL),
		Status:         status,
		CapacityCPU:    req.CapacityCPU,
		CapacityMemory: req.CapacityMemory,
		Metadata:       payload,
	}
	if err := s.DB.UpdateSandboxNodeConfig(updatedNode); err != nil {
		log.Printf("admin: failed to update sandbox node %s: %v", id, err)
		http.Error(w, "failed to update sandbox node", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "sandbox_node_updated",
		ResourceType: "sandbox_node",
		ResourceID:   id,
		Detail: map[string]interface{}{
			"status":          status,
			"capacity_cpu":    req.CapacityCPU,
			"capacity_memory": req.CapacityMemory,
			"internal_url":    strings.TrimSpace(req.InternalURL),
		},
	})

	updated, err := s.DB.GetSandboxNode(id)
	if err != nil || updated == nil {
		log.Printf("admin: failed to load sandbox node %s after update: %v", id, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return
	}
	writeJSON(w, adminSandboxNodeToResponse(updated))
}

func (s *Server) handleAdminDeleteSandboxNode(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !s.ensureSandboxNodeExists(w, id) {
		return
	}
	count, err := s.DB.CountSandboxesByNode(id)
	if err != nil {
		log.Printf("admin: failed to count sandboxes for node %s: %v", id, err)
		http.Error(w, "failed to delete sandbox node", http.StatusInternalServerError)
		return
	}
	if count > 0 {
		http.Error(w, "sandbox node still has assigned sandboxes", http.StatusConflict)
		return
	}
	if err := s.DB.DeleteSandboxNode(id); err != nil {
		log.Printf("admin: failed to delete sandbox node %s: %v", id, err)
		http.Error(w, "failed to delete sandbox node", http.StatusInternalServerError)
		return
	}
	s.recordAuditLog(r, auditLogRequest{
		Action:       "sandbox_node_deleted",
		ResourceType: "sandbox_node",
		ResourceID:   id,
	})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminHeartbeatSandboxNode(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	var req struct {
		Status string `json:"status"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	status := "online"
	if strings.TrimSpace(req.Status) != "" {
		status = normalizeSandboxNodeStatus(req.Status)
	}
	if !validSandboxNodeStatus(status) {
		http.Error(w, "invalid status", http.StatusBadRequest)
		return
	}
	if !s.ensureSandboxNodeExists(w, id) {
		return
	}
	if err := s.DB.UpdateSandboxNodeHeartbeat(id, status); err != nil {
		log.Printf("admin: failed to update sandbox node %s heartbeat: %v", id, err)
		http.Error(w, "failed to update sandbox node heartbeat", http.StatusInternalServerError)
		return
	}
	node, err := s.DB.GetSandboxNode(id)
	if err != nil || node == nil {
		log.Printf("admin: failed to load sandbox node %s after heartbeat: %v", id, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return
	}
	writeJSON(w, adminSandboxNodeToResponse(node))
}

func (s *Server) handleAdminUpdateSandboxNodeUsage(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	var req struct {
		UsedCPU    int   `json:"used_cpu"`
		UsedMemory int64 `json:"used_memory"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if req.UsedCPU < 0 || req.UsedMemory < 0 {
		http.Error(w, "used_cpu and used_memory must be >= 0", http.StatusBadRequest)
		return
	}
	if !s.ensureSandboxNodeExists(w, id) {
		return
	}
	if err := s.DB.UpdateSandboxNodeUsage(id, req.UsedCPU, req.UsedMemory); err != nil {
		log.Printf("admin: failed to update sandbox node %s usage: %v", id, err)
		http.Error(w, "failed to update sandbox node usage", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminUpdateSandboxNodeCapacity(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	var req struct {
		CapacityCPU    *int   `json:"capacity_cpu"`
		CapacityMemory *int64 `json:"capacity_memory"`
		Locked         *bool  `json:"capacity_locked"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	if req.CapacityCPU != nil && *req.CapacityCPU < 0 {
		http.Error(w, "capacity_cpu must be >= 0", http.StatusBadRequest)
		return
	}
	if req.CapacityMemory != nil && *req.CapacityMemory < 0 {
		http.Error(w, "capacity_memory must be >= 0", http.StatusBadRequest)
		return
	}
	node, err := s.loadSandboxNodeForAdmin(w, id)
	if err != nil || node == nil {
		return
	}

	metadata := map[string]interface{}{}
	if len(node.Metadata) > 0 {
		_ = json.Unmarshal(node.Metadata, &metadata)
	}
	locked := true
	if req.Locked != nil {
		locked = *req.Locked
	}
	metadata["capacity_locked"] = locked
	if locked {
		metadata["capacity_source"] = "admin"
		metadata["capacity_updated_at"] = time.Now().UTC().Format(time.RFC3339)
	} else {
		delete(metadata, "capacity_source")
		delete(metadata, "capacity_updated_at")
	}
	payload, err := json.Marshal(metadata)
	if err != nil {
		log.Printf("admin: failed to marshal sandbox node %s metadata: %v", id, err)
		http.Error(w, "failed to update sandbox node capacity", http.StatusInternalServerError)
		return
	}

	if err := s.DB.UpdateSandboxNodeCapacity(id, req.CapacityCPU, req.CapacityMemory, payload); err != nil {
		log.Printf("admin: failed to update sandbox node %s capacity: %v", id, err)
		http.Error(w, "failed to update sandbox node capacity", http.StatusInternalServerError)
		return
	}

	s.recordAuditLog(r, auditLogRequest{
		Action:       "sandbox_node_capacity_updated",
		ResourceType: "sandbox_node",
		ResourceID:   id,
		Detail: map[string]interface{}{
			"capacity_cpu":    req.CapacityCPU,
			"capacity_memory": req.CapacityMemory,
			"capacity_locked": locked,
		},
	})

	updated, err := s.DB.GetSandboxNode(id)
	if err != nil || updated == nil {
		log.Printf("admin: failed to load sandbox node %s after capacity update: %v", id, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return
	}
	writeJSON(w, adminSandboxNodeToResponse(updated))
}

func (s *Server) handleAdminCheckSandboxNodeHealth(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	if !validSandboxNodeID(id) {
		http.Error(w, "invalid node id", http.StatusBadRequest)
		return
	}
	node, err := s.DB.GetSandboxNode(id)
	if err != nil {
		log.Printf("admin: failed to load sandbox node %s: %v", id, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return
	}
	if node == nil {
		http.Error(w, "sandbox node not found", http.StatusNotFound)
		return
	}

	resp := adminSandboxNodeHealthResponse{
		ID:        id,
		CheckedAt: time.Now().UTC().Format(time.RFC3339),
	}
	if !node.InternalURL.Valid || strings.TrimSpace(node.InternalURL.String) == "" {
		resp.Error = "internal_url is empty"
		resp.HealthState = normalizeSandboxNodeHealthState(node.HealthState)
		resp.ConsecutiveFailures = node.ConsecutiveFailures
		writeJSON(w, resp)
		return
	}
	resp.InternalURL = strings.TrimRight(strings.TrimSpace(node.InternalURL.String), "/")

	started := time.Now()
	probe := s.probeSandboxNodeHealth(r.Context(), node, 5*time.Second)
	resp.DurationMillis = time.Since(started).Milliseconds()
	resp.CheckedAt = probe.CheckedAt.Format(time.RFC3339)
	resp.Reachable = probe.ProxyOK
	resp.HealthState = probe.HealthState
	resp.ProxyOK = probe.ProxyOK
	resp.RuntimeOK = probe.RuntimeOK
	resp.ConsecutiveFailures = probe.ConsecutiveFailures
	if probe.Info != nil {
		resp.Response = map[string]interface{}{
			"id":                probe.Info.ID,
			"status":            probe.Info.Status,
			"capacity_cpu":      probe.Info.CapacityCPU,
			"capacity_memory":   probe.Info.CapacityMemory,
			"docker_ok":         probe.Info.DockerOK,
			"disk_free":         probe.Info.DiskFree,
			"running_sandboxes": probe.Info.RunningSandboxes,
		}
	}
	if probe.Err != nil {
		resp.Error = probe.Err.Error()
		var apiErr *nodeclient.APIError
		if errors.As(probe.Err, &apiErr) {
			resp.StatusCode = apiErr.StatusCode
		}
	}
	if err := s.DB.UpdateSandboxNodeHealth(node.ID, probe.HealthState, probe.ConsecutiveFailures, probe.CheckedAt, probe.ProxyOK, probe.RuntimeOK); err != nil {
		log.Printf("admin: failed to persist sandbox node %s health check: %v", id, err)
	}
	if probe.HealthState == "unreachable" || probe.HealthState == "offline" {
		s.markNodeSandboxesDegraded(node.ID, "node_"+probe.HealthState)
	}
	writeJSON(w, resp)
}

func (s *Server) loadSandboxNodeForAdmin(w http.ResponseWriter, id string) (*db.SandboxNode, error) {
	if !validSandboxNodeID(id) {
		http.Error(w, "invalid node id", http.StatusBadRequest)
		return nil, nil
	}
	node, err := s.DB.GetSandboxNode(id)
	if err != nil {
		log.Printf("admin: failed to load sandbox node %s: %v", id, err)
		http.Error(w, "failed to load sandbox node", http.StatusInternalServerError)
		return nil, err
	}
	if node == nil {
		http.Error(w, "sandbox node not found", http.StatusNotFound)
		return nil, nil
	}
	return node, nil
}

func (s *Server) ensureSandboxNodeExists(w http.ResponseWriter, id string) bool {
	node, err := s.loadSandboxNodeForAdmin(w, id)
	return err == nil && node != nil
}

func adminSandboxNodeToResponse(node *db.SandboxNode) adminSandboxNodeResponse {
	resp := adminSandboxNodeResponse{
		ID:              node.ID,
		Name:            node.Name,
		Status:          node.Status,
		HealthState:     node.HealthState,
		CapacityCPU:     node.CapacityCPU,
		CapacityMemory:  node.CapacityMemory,
		CapacityLocked:  sandboxNodeCapacityLocked(node.Metadata),
		UsedCPU:         node.UsedCPU,
		UsedMemory:      node.UsedMemory,
		ConsecutiveFailures: node.ConsecutiveFailures,
		CurrentVersion:  node.CurrentVersion,
		PreviousVersion: node.PreviousVersion,
		UpdateStatus:    node.UpdateStatus,
		LastUpdateError: node.LastUpdateError,
		CreatedAt:       node.CreatedAt.Format(time.RFC3339),
		UpdatedAt:       node.UpdatedAt.Format(time.RFC3339),
	}
	if node.BaseURL.Valid {
		resp.BaseURL = node.BaseURL.String
	}
	if node.InternalURL.Valid {
		resp.InternalURL = node.InternalURL.String
	}
	if node.LastHeartbeatAt.Valid {
		s := node.LastHeartbeatAt.Time.Format(time.RFC3339)
		resp.LastHeartbeatAt = &s
		age := int64(time.Since(node.LastHeartbeatAt.Time).Seconds())
		if age < 0 {
			age = 0
		}
		resp.HeartbeatAgeSec = &age
	}
	if node.LastUpdateAt.Valid {
		s := node.LastUpdateAt.Time.Format(time.RFC3339)
		resp.LastUpdateAt = &s
	}
	if node.LastProbeAt.Valid {
		s := node.LastProbeAt.Time.Format(time.RFC3339)
		resp.LastProbeAt = &s
	}
	if node.LastProxyOKAt.Valid {
		s := node.LastProxyOKAt.Time.Format(time.RFC3339)
		resp.LastProxyOKAt = &s
	}
	if node.LastRuntimeOKAt.Valid {
		s := node.LastRuntimeOKAt.Time.Format(time.RFC3339)
		resp.LastRuntimeOKAt = &s
	}
	resp.Schedulable, resp.HeartbeatStale, resp.ScheduleReason = sandboxNodeSchedulingState(node)
	if len(node.Metadata) > 0 {
		_ = json.Unmarshal(node.Metadata, &resp.Metadata)
	}
	if len(node.ImageManifest) > 0 {
		_ = json.Unmarshal(node.ImageManifest, &resp.ImageManifest)
	}
	return resp
}

func sandboxNodeSchedulingState(node *db.SandboxNode) (bool, bool, string) {
	if node == nil {
		return false, false, "missing_node"
	}
	status := strings.ToLower(strings.TrimSpace(node.Status))
	if status != "online" {
		if status == "" {
			status = "unknown"
		}
		return false, false, "status_" + status
	}
	healthState := strings.ToLower(strings.TrimSpace(node.HealthState))
	if healthState == "" {
		healthState = "online"
	}
	if healthState != "online" {
		return false, false, "health_" + healthState
	}
	if node.InternalURL.Valid {
		if !node.LastHeartbeatAt.Valid {
			return false, true, "missing_heartbeat"
		}
		if time.Since(node.LastHeartbeatAt.Time) > scheduler.RemoteNodeHeartbeatMaxAge {
			return false, true, "heartbeat_stale"
		}
	}
	return true, false, ""
}

func normalizeSandboxNodeStatus(status string) string {
	status = strings.ToLower(strings.TrimSpace(status))
	if status == "" {
		return "unknown"
	}
	return status
}

func normalizeSandboxNodeHealthState(state string) string {
	state = strings.ToLower(strings.TrimSpace(state))
	if state == "" {
		return "online"
	}
	return state
}

func validSandboxNodeHealthState(state string) bool {
	switch normalizeSandboxNodeHealthState(state) {
	case "online", "degraded", "draining", "offline", "unreachable", "recovering":
		return true
	default:
		return false
	}
}

func validSandboxNodeStatus(status string) bool {
	switch status {
	case "online", "offline", "draining", "degraded", "unreachable", "recovering", "unknown":
		return true
	default:
		return false
	}
}

func validSandboxNodeID(id string) bool {
	if id == "" || len(id) > 80 {
		return false
	}
	for _, r := range id {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' || r == '.' {
			continue
		}
		return false
	}
	return true
}

func nullString(value string) sql.NullString {
	value = strings.TrimSpace(value)
	if value == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: value, Valid: true}
}
