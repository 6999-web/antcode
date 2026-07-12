package server

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/nodeclient"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

func (s *Server) handleAdminUploadRelease(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(512 << 20); err != nil {
		http.Error(w, "bad multipart form", http.StatusBadRequest)
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		http.Error(w, "file is required", http.StatusBadRequest)
		return
	}
	defer file.Close()

	releaseType := strings.TrimSpace(r.FormValue("type"))
	if releaseType == "" {
		releaseType = "node"
	}
	if releaseType != "node" {
		http.Error(w, "only node releases are supported", http.StatusBadRequest)
		return
	}
	releaseID := "rel_" + uuid.New().String()
	dir := systemReleaseDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		http.Error(w, "failed to prepare release directory", http.StatusInternalServerError)
		return
	}
	dest := filepath.Join(dir, releaseID+"-"+filepath.Base(header.Filename))
	out, err := os.Create(dest)
	if err != nil {
		http.Error(w, "failed to store release", http.StatusInternalServerError)
		return
	}
	hasher := sha256.New()
	size, copyErr := io.Copy(io.MultiWriter(out, hasher), file)
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(dest)
		http.Error(w, "failed to store release", http.StatusInternalServerError)
		return
	}
	sum := hex.EncodeToString(hasher.Sum(nil))
	manifest, version, err := inspectNodeReleasePackage(dest)
	if err != nil {
		_ = os.Remove(dest)
		http.Error(w, "invalid release package: "+err.Error(), http.StatusBadRequest)
		return
	}
	if v := strings.TrimSpace(r.FormValue("version")); v != "" {
		version = v
	}
	if version == "" {
		version = time.Now().UTC().Format("20060102-150405")
	}
	manifestJSON, _ := json.Marshal(manifest)
	record := &db.SystemRelease{
		ID:          releaseID,
		Version:     version,
		ReleaseType: releaseType,
		FilePath:    dest,
		SHA256:      sum,
		SizeBytes:   size,
		Manifest:    manifestJSON,
		Status:      "ready",
		CreatedBy:   nullableString(currentUserID(r)),
	}
	if err := s.DB.CreateSystemRelease(record); err != nil {
		_ = os.Remove(dest)
		log.Printf("admin: create system release failed: %v", err)
		http.Error(w, "failed to create release", http.StatusInternalServerError)
		return
	}
	s.recordAuditLog(r, auditLogRequest{
		Action:       "system_release_uploaded",
		ResourceType: "system_release",
		ResourceID:   releaseID,
		Detail: map[string]interface{}{
			"version": version,
			"type":    releaseType,
			"sha256":  sum,
			"size":    size,
		},
	})
	writeJSON(w, systemReleaseResponse(record))
}

func (s *Server) handleAdminListReleases(w http.ResponseWriter, r *http.Request) {
	items, err := s.DB.ListSystemReleases(parseAdminListLimit(r))
	if err != nil {
		http.Error(w, "failed to list releases", http.StatusInternalServerError)
		return
	}
	resp := make([]map[string]interface{}, 0, len(items))
	for _, item := range items {
		resp = append(resp, systemReleaseResponse(item))
	}
	writeJSON(w, resp)
}

func (s *Server) handleAdminDeleteRelease(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	release, err := s.DB.GetSystemRelease(id)
	if err != nil || release == nil {
		http.Error(w, "release not found", http.StatusNotFound)
		return
	}
	if err := s.DB.DeleteSystemRelease(id); err != nil {
		http.Error(w, "failed to delete release", http.StatusInternalServerError)
		return
	}
	if release.FilePath != "" {
		if err := os.Remove(release.FilePath); err != nil && !os.IsNotExist(err) {
			log.Printf("admin: failed to remove release file %s: %v", release.FilePath, err)
		}
	}
	s.recordAuditLog(r, auditLogRequest{
		Action:       "system_release_deleted",
		ResourceType: "system_release",
		ResourceID:   id,
		Detail:       map[string]interface{}{"version": release.Version, "sha256": release.SHA256},
	})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleInternalDownloadRelease(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	release, err := s.DB.GetSystemRelease(id)
	if err != nil || release == nil {
		http.NotFound(w, r)
		return
	}
	if q := strings.TrimSpace(r.URL.Query().Get("sha256")); q == "" || !strings.EqualFold(q, release.SHA256) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	http.ServeFile(w, r, release.FilePath)
}

func (s *Server) handleAdminCreateNodeUpdateJob(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ReleaseID string   `json:"release_id"`
		NodeIDs   []string `json:"node_ids"`
		Force     bool     `json:"force"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	release, err := s.DB.GetSystemRelease(strings.TrimSpace(req.ReleaseID))
	if err != nil || release == nil {
		http.Error(w, "release not found", http.StatusNotFound)
		return
	}
	nodes, err := s.resolveNodeUpdateTargets(req.NodeIDs)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	strategy := map[string]interface{}{"batches": []interface{}{1, "20%", "30%"}, "mode": "rolling"}
	strategyJSON, _ := json.Marshal(strategy)
	jobID := "nupd_" + uuid.New().String()
	job := &db.NodeUpdateJob{
		ID:          jobID,
		ReleaseID:   release.ID,
		Status:      "pending",
		Strategy:    strategyJSON,
		TargetCount: len(nodes),
		Force:       req.Force,
		CreatedBy:   nullableString(currentUserID(r)),
	}
	if err := s.DB.CreateNodeUpdateJob(job); err != nil {
		http.Error(w, "failed to create update job", http.StatusInternalServerError)
		return
	}
	batches := assignNodeUpdateBatches(len(nodes))
	for idx, node := range nodes {
		item := &db.NodeUpdateJobItem{
			ID:              "nupdi_" + uuid.New().String(),
			JobID:           jobID,
			NodeID:          node.ID,
			BatchIndex:      batches[idx],
			Status:          "pending",
			PreviousVersion: node.CurrentVersion,
			TargetVersion:   release.Version,
		}
		if err := s.DB.CreateNodeUpdateJobItem(item); err != nil {
			http.Error(w, "failed to create update job item", http.StatusInternalServerError)
			return
		}
	}
	s.recordAuditLog(r, auditLogRequest{
		Action:       "node_update_job_created",
		ResourceType: "node_update_job",
		ResourceID:   jobID,
		Detail:       map[string]interface{}{"release_id": release.ID, "nodes": len(nodes), "force": req.Force},
	})
	go s.runNodeUpdateJob(jobID, absoluteReleaseDownloadURL(r, release))
	created, _ := s.DB.GetNodeUpdateJob(jobID)
	writeJSON(w, nodeUpdateJobResponse(created, nil))
}

func (s *Server) handleAdminListNodeUpdateJobs(w http.ResponseWriter, r *http.Request) {
	jobs, err := s.DB.ListNodeUpdateJobs(parseAdminListLimit(r))
	if err != nil {
		http.Error(w, "failed to list node update jobs", http.StatusInternalServerError)
		return
	}
	resp := make([]map[string]interface{}, 0, len(jobs))
	for _, job := range jobs {
		resp = append(resp, nodeUpdateJobResponse(job, nil))
	}
	writeJSON(w, resp)
}

func (s *Server) handleAdminGetNodeUpdateJob(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	job, err := s.DB.GetNodeUpdateJob(id)
	if err != nil || job == nil {
		http.Error(w, "job not found", http.StatusNotFound)
		return
	}
	items, _ := s.DB.ListNodeUpdateJobItems(id)
	writeJSON(w, nodeUpdateJobResponse(job, items))
}

func (s *Server) handleAdminDeleteNodeUpdateJob(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(chi.URLParam(r, "id"))
	job, err := s.DB.GetNodeUpdateJob(id)
	if err != nil || job == nil {
		http.Error(w, "job not found", http.StatusNotFound)
		return
	}
	if job.Status == "running" {
		http.Error(w, "running update jobs cannot be deleted; pause it first", http.StatusConflict)
		return
	}
	if err := s.DB.DeleteNodeUpdateJob(id); err != nil {
		http.Error(w, "failed to delete node update job", http.StatusInternalServerError)
		return
	}
	s.recordAuditLog(r, auditLogRequest{Action: "node_update_job_deleted", ResourceType: "node_update_job", ResourceID: id})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminPauseNodeUpdateJob(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if err := s.DB.UpdateNodeUpdateJobStatus(id, "paused", "paused by admin", 0, 0, 0, false); err != nil {
		http.Error(w, "failed to pause job", http.StatusInternalServerError)
		return
	}
	s.recordAuditLog(r, auditLogRequest{Action: "node_update_job_paused", ResourceType: "node_update_job", ResourceID: id})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminResumeNodeUpdateJob(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	job, _ := s.DB.GetNodeUpdateJob(id)
	if job == nil {
		http.Error(w, "job not found", http.StatusNotFound)
		return
	}
	release, _ := s.DB.GetSystemRelease(job.ReleaseID)
	if release == nil {
		http.Error(w, "release not found", http.StatusNotFound)
		return
	}
	s.recordAuditLog(r, auditLogRequest{Action: "node_update_job_resumed", ResourceType: "node_update_job", ResourceID: id})
	go s.runNodeUpdateJob(id, absoluteReleaseDownloadURL(r, release))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminRollbackSandboxNode(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	node, err := s.DB.GetSandboxNode(id)
	if err != nil || node == nil {
		http.Error(w, "sandbox node not found", http.StatusNotFound)
		return
	}
	client, err := nodeclient.NewFromSandboxNode(node)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
	defer cancel()
	resp, err := client.RollbackUpdate(ctx)
	if err != nil {
		_ = s.DB.UpdateSandboxNodeVersion(id, node.CurrentVersion, node.PreviousVersion, "rollback_failed", err.Error(), node.ImageManifest)
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	version := resp.Version
	if version == "" {
		version = node.PreviousVersion
	}
	manifest, _ := json.Marshal(resp.Manifest)
	_ = s.DB.UpdateSandboxNodeVersion(id, version, node.CurrentVersion, resp.Status, resp.Error, manifest)
	s.recordAuditLog(r, auditLogRequest{Action: "sandbox_node_rollback_requested", ResourceType: "sandbox_node", ResourceID: id})
	updated, _ := s.DB.GetSandboxNode(id)
	writeJSON(w, adminSandboxNodeToResponse(updated))
}

func (s *Server) runNodeUpdateJob(jobID, packageURL string) {
	job, err := s.DB.GetNodeUpdateJob(jobID)
	if err != nil || job == nil {
		return
	}
	release, err := s.DB.GetSystemRelease(job.ReleaseID)
	if err != nil || release == nil {
		_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "failed", "release not found", 0, 1, 0, true)
		return
	}
	items, err := s.DB.ListNodeUpdateJobItems(jobID)
	if err != nil {
		_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "failed", err.Error(), 0, 1, 0, true)
		return
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].BatchIndex == items[j].BatchIndex {
			return items[i].NodeID < items[j].NodeID
		}
		return items[i].BatchIndex < items[j].BatchIndex
	})
	success, failed, skipped := 0, 0, 0
	_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "running", "", success, failed, skipped, false)
	for _, item := range items {
		currentJob, _ := s.DB.GetNodeUpdateJob(jobID)
		if currentJob != nil && currentJob.Status == "paused" {
			return
		}
		if item.Status == "success" || item.Status == "skipped" {
			continue
		}
		node, err := s.DB.GetSandboxNode(item.NodeID)
		if err != nil || node == nil {
			failed++
			_ = s.DB.UpdateNodeUpdateJobItem(item.ID, "failed", "", "node not found", true)
			_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "paused", "node not found", success, failed, skipped, false)
			return
		}
		if !job.Force {
			running, _ := s.DB.CountRunningSandboxesByNode(node.ID)
			if running > 0 {
				skipped++
				_ = s.DB.UpdateNodeUpdateJobItem(item.ID, "skipped", "", fmt.Sprintf("%d running sandbox(es)", running), true)
				_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "paused", "running sandbox found", success, failed, skipped, false)
				return
			}
		}
		if err := s.DB.UpdateSandboxNodeStatus(node.ID, "draining"); err != nil {
			failed++
			_ = s.DB.UpdateNodeUpdateJobItem(item.ID, "failed", "", err.Error(), true)
			_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "paused", err.Error(), success, failed, skipped, false)
			return
		}
		logText, updateStatus, errText := s.runSingleNodeUpdate(node, release, packageURL, job.Force)
		if errText != "" {
			failed++
			_ = s.DB.UpdateNodeUpdateJobItem(item.ID, "failed", logText, errText, true)
			_ = s.DB.UpdateSandboxNodeVersion(node.ID, node.CurrentVersion, node.PreviousVersion, "failed", errText, node.ImageManifest)
			_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "paused", errText, success, failed, skipped, false)
			return
		}
		if updateStatus == "loaded_restart_required" || updateStatus == "restart_failed" ||
			updateStatus == "loaded_recreate_required" || updateStatus == "recreate_failed" {
			message := "node package loaded; recreate sandboxnode container to activate the update"
			if updateStatus == "restart_failed" || updateStatus == "recreate_failed" {
				message = "node package loaded, but sandboxnode recreate failed; recreate the node container manually"
			}
			_ = s.DB.UpdateNodeUpdateJobItem(item.ID, updateStatus, logText, message, true)
			_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "paused", message, success, failed, skipped, false)
			return
		}
		success++
		_ = s.DB.UpdateNodeUpdateJobItem(item.ID, "success", logText, "", true)
		_ = s.DB.UpdateSandboxNodeStatus(node.ID, "online")
		_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "running", "", success, failed, skipped, false)
	}
	_ = s.DB.UpdateNodeUpdateJobStatus(jobID, "completed", "", success, failed, skipped, true)
}

func (s *Server) runSingleNodeUpdate(node *db.SandboxNode, release *db.SystemRelease, packageURL string, force bool) (string, string, string) {
	client, err := nodeclient.NewFromSandboxNode(node)
	if err != nil {
		return "", "", err.Error()
	}
	client.HTTPClient.Timeout = 90 * time.Minute
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Minute)
	defer cancel()
	prep, err := client.PrepareUpdate(ctx, nodeclient.NodeUpdateRequest{Version: release.Version, Force: force})
	if err != nil {
		return "", "", err.Error()
	}
	if prep.Status == "blocked" {
		return prep.Log, prep.Status, prep.Error
	}
	resp, err := client.ApplyUpdate(ctx, nodeclient.NodeUpdateRequest{
		Version:    release.Version,
		PackageURL: packageURL,
		SHA256:     release.SHA256,
		Force:      force,
	})
	if err != nil {
		_, _ = client.RollbackUpdate(ctx)
		return prep.Log, "", err.Error()
	}
	manifest, _ := json.Marshal(resp.Manifest)
	if len(manifest) == 0 || string(manifest) == "null" {
		manifest = release.Manifest
	}
	_ = s.DB.UpdateSandboxNodeVersion(node.ID, release.Version, node.CurrentVersion, resp.Status, resp.Error, manifest)
	return strings.TrimSpace(prep.Log + "\n" + resp.Log), resp.Status, resp.Error
}

func (s *Server) resolveNodeUpdateTargets(ids []string) ([]*db.SandboxNode, error) {
	if len(ids) == 0 {
		nodes, err := s.DB.ListSandboxNodes()
		if err != nil {
			return nil, err
		}
		targets := make([]*db.SandboxNode, 0, len(nodes))
		for _, node := range nodes {
			if nodeUpdateURL(node) == "" {
				continue
			}
			targets = append(targets, node)
		}
		if len(targets) == 0 {
			return nil, fmt.Errorf("no updatable remote nodes found")
		}
		return targets, nil
	}
	var nodes []*db.SandboxNode
	seen := map[string]bool{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		node, err := s.DB.GetSandboxNode(id)
		if err != nil {
			return nil, err
		}
		if node == nil {
			return nil, fmt.Errorf("node not found: %s", id)
		}
		if nodeUpdateURL(node) == "" {
			return nil, fmt.Errorf("node %s has no reachable update URL; local Docker nodes cannot be updated with node packages", id)
		}
		nodes = append(nodes, node)
	}
	if len(nodes) == 0 {
		return nil, fmt.Errorf("no nodes selected")
	}
	return nodes, nil
}

func nodeUpdateURL(node *db.SandboxNode) string {
	if node == nil {
		return ""
	}
	if node.InternalURL.Valid && strings.TrimSpace(node.InternalURL.String) != "" {
		return strings.TrimSpace(node.InternalURL.String)
	}
	if node.BaseURL.Valid && strings.TrimSpace(node.BaseURL.String) != "" {
		return strings.TrimSpace(node.BaseURL.String)
	}
	return ""
}

func assignNodeUpdateBatches(n int) []int {
	batches := make([]int, n)
	if n == 0 {
		return batches
	}
	idx, batch := 0, 0
	sizes := []int{1, maxInt(1, (n+4)/5)}
	for idx < n {
		size := maxInt(1, (n+2)/3)
		if batch < len(sizes) {
			size = sizes[batch]
		}
		for i := 0; i < size && idx < n; i++ {
			batches[idx] = batch
			idx++
		}
		batch++
	}
	return batches
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func systemReleaseDir() string {
	if dir := strings.TrimSpace(os.Getenv("AGENTSERVER_RELEASE_DIR")); dir != "" {
		return dir
	}
	return "/tmp/agentserver-releases"
}

func absoluteReleaseDownloadURL(r *http.Request, release *db.SystemRelease) string {
	proto := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto"))
	if proto == "" {
		proto = "http"
	}
	host := r.Host
	return fmt.Sprintf("%s://%s/api/internal/releases/%s/download?sha256=%s", proto, host, release.ID, release.SHA256)
}

func inspectNodeReleasePackage(path string) (map[string]interface{}, string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, "", err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return nil, "", err
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	manifest := map[string]interface{}{}
	version := ""
	hasImages := false
	for {
		header, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, "", err
		}
		if header.Typeflag != tar.TypeReg {
			continue
		}
		name := filepath.Clean(header.Name)
		base := filepath.Base(name)
		switch {
		case base == "VERSION":
			data, _ := io.ReadAll(io.LimitReader(tr, 1024))
			version = strings.TrimSpace(string(data))
		case base == "manifest.json":
			_ = json.NewDecoder(io.LimitReader(tr, 1<<20)).Decode(&manifest)
		case strings.HasSuffix(name, "agentserver-node-images.tar.gz"):
			hasImages = true
		}
	}
	if !hasImages {
		return nil, "", fmt.Errorf("missing agentserver-node-images.tar.gz")
	}
	if v, ok := manifest["version"].(string); ok && version == "" {
		version = strings.TrimSpace(v)
	}
	return manifest, version, nil
}

func systemReleaseResponse(item *db.SystemRelease) map[string]interface{} {
	if item == nil {
		return map[string]interface{}{}
	}
	var manifest map[string]interface{}
	_ = json.Unmarshal(item.Manifest, &manifest)
	return map[string]interface{}{
		"id":           item.ID,
		"version":      item.Version,
		"release_type": item.ReleaseType,
		"sha256":       item.SHA256,
		"size_bytes":   item.SizeBytes,
		"manifest":     manifest,
		"status":       item.Status,
		"created_at":   item.CreatedAt.Format(time.RFC3339),
	}
}

func nodeUpdateJobResponse(job *db.NodeUpdateJob, items []*db.NodeUpdateJobItem) map[string]interface{} {
	if job == nil {
		return map[string]interface{}{}
	}
	var strategy map[string]interface{}
	_ = json.Unmarshal(job.Strategy, &strategy)
	resp := map[string]interface{}{
		"id":            job.ID,
		"release_id":    job.ReleaseID,
		"status":        job.Status,
		"strategy":      strategy,
		"target_count":  job.TargetCount,
		"success_count": job.SuccessCount,
		"failed_count":  job.FailedCount,
		"skipped_count": job.SkippedCount,
		"force":         job.Force,
		"created_at":    job.CreatedAt.Format(time.RFC3339),
		"last_error":    job.LastError,
	}
	if job.StartedAt.Valid {
		resp["started_at"] = job.StartedAt.Time.Format(time.RFC3339)
	}
	if job.CompletedAt.Valid {
		resp["completed_at"] = job.CompletedAt.Time.Format(time.RFC3339)
	}
	if items != nil {
		out := make([]map[string]interface{}, 0, len(items))
		for _, item := range items {
			row := map[string]interface{}{
				"id":               item.ID,
				"job_id":           item.JobID,
				"node_id":          item.NodeID,
				"batch_index":      item.BatchIndex,
				"status":           item.Status,
				"previous_version": item.PreviousVersion,
				"target_version":   item.TargetVersion,
				"log_text":         item.LogText,
				"error":            item.Error,
				"updated_at":       item.UpdatedAt.Format(time.RFC3339),
			}
			if item.StartedAt.Valid {
				row["started_at"] = item.StartedAt.Time.Format(time.RFC3339)
			}
			if item.CompletedAt.Valid {
				row["completed_at"] = item.CompletedAt.Time.Format(time.RFC3339)
			}
			out = append(out, row)
		}
		resp["items"] = out
	}
	return resp
}
