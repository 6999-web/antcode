package server

import (
	"context"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/nodeclient"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/agentserver/agentserver/internal/scheduler"
	"github.com/agentserver/agentserver/internal/sbxstore"
)

const (
	sandboxRuntimeErrorKey      = "last_runtime_error"
	sandboxPackHealthKey        = "pack_health"
	sandboxRuntimeProfileKey    = "runtime_profile"
	sandboxDepsPackIDsKey       = "deps_pack_ids"
	sandboxOptionalToolsKey     = "optional_tools"
	sandboxRecoveryAtKey        = "last_recovery_at"
	sandboxRecoveryReasonKey    = "last_recovery_reason"
	sandboxRecoveryGenerationKey = "recovery_generation"
	sandboxStartupFailureAtKey  = "last_start_failure_at"
	sandboxStartupFailureNodeKey = "last_start_failure_node"
)

type sandboxRecoveryRequest struct {
	SandboxID   string
	Reason      string
	RequestedAt time.Time
}

type sandboxNodeProbeResult struct {
	HealthState         string
	ConsecutiveFailures int
	CheckedAt           time.Time
	ProxyOK             bool
	RuntimeOK           bool
	Info                *nodeclient.NodeInfoResponse
	Err                 error
}

type NodeHealthSweeper struct {
	server   *Server
	interval time.Duration
	timeout  time.Duration
}

func NewNodeHealthSweeper(server *Server) *NodeHealthSweeper {
	return &NodeHealthSweeper{
		server:   server,
		interval: 20 * time.Second,
		timeout:  5 * time.Second,
	}
}

func (w *NodeHealthSweeper) Run(ctx context.Context) {
	ticker := time.NewTicker(w.interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			w.sweep(ctx)
		}
	}
}

func (w *NodeHealthSweeper) sweep(ctx context.Context) {
	nodes, err := w.server.DB.ListSandboxNodes()
	if err != nil {
		log.Printf("node-health: list nodes failed: %v", err)
		return
	}
	for _, node := range nodes {
		w.inspectNode(ctx, node)
	}
}

func (w *NodeHealthSweeper) inspectNode(ctx context.Context, node *db.SandboxNode) {
	if node == nil {
		return
	}

	probe := w.server.probeSandboxNodeHealth(ctx, node, w.timeout)
	if err := w.server.DB.UpdateSandboxNodeHealth(node.ID, probe.HealthState, probe.ConsecutiveFailures, probe.CheckedAt, probe.ProxyOK, probe.RuntimeOK); err != nil {
		log.Printf("node-health: update health for node %s failed: %v", node.ID, err)
	}

	if probe.HealthState == "unreachable" || probe.HealthState == "offline" {
		w.server.markNodeSandboxesDegraded(node.ID, "node_"+probe.HealthState)
	}
}

func (s *Server) probeSandboxNodeHealth(ctx context.Context, node *db.SandboxNode, timeout time.Duration) sandboxNodeProbeResult {
	result := sandboxNodeProbeResult{
		HealthState:         "online",
		ConsecutiveFailures: 0,
		CheckedAt:           time.Now().UTC(),
	}
	if node == nil {
		result.HealthState = "unreachable"
		result.Err = fmt.Errorf("sandbox node is nil")
		return result
	}

	status := normalizeSandboxNodeStatus(node.Status)
	currentHealth := normalizeSandboxNodeHealthState(node.HealthState)
	if status == "offline" || status == "draining" || status == "recovering" {
		result.HealthState = status
		return result
	}

	nextFailures := node.ConsecutiveFailures + 1
	staleHeartbeat := node.InternalURL.Valid && (!node.LastHeartbeatAt.Valid || time.Since(node.LastHeartbeatAt.Time) > scheduler.RemoteNodeHeartbeatMaxAge)

	client, err := nodeclient.NewFromSandboxNode(node)
	if err != nil {
		result.ConsecutiveFailures = nextFailures
		result.Err = err
		if staleHeartbeat || nextFailures >= 3 {
			result.HealthState = "unreachable"
		} else if currentHealth != "" {
			result.HealthState = currentHealth
			if result.HealthState == "online" {
				result.HealthState = "degraded"
			}
		} else {
			result.HealthState = "degraded"
		}
		return result
	}

	probeCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	info, probeErr := client.GetNode(probeCtx)
	if probeErr != nil {
		result.ConsecutiveFailures = nextFailures
		result.Err = probeErr
		if staleHeartbeat || nextFailures >= 3 {
			result.HealthState = "unreachable"
		} else {
			result.HealthState = "degraded"
		}
		return result
	}

	result.ProxyOK = true
	result.RuntimeOK = info != nil && info.DockerOK
	result.Info = info
	switch {
	case staleHeartbeat:
		result.HealthState = "degraded"
	case !result.RuntimeOK:
		result.HealthState = "degraded"
	default:
		result.HealthState = "online"
	}
	return result
}

type SandboxReconciler struct {
	server   *Server
	interval time.Duration
}

func NewSandboxReconciler(server *Server) *SandboxReconciler {
	return &SandboxReconciler{
		server:   server,
		interval: 15 * time.Second,
	}
}

func (r *SandboxReconciler) Run(ctx context.Context) {
	ticker := time.NewTicker(r.interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			r.reconcile()
		}
	}
}

func (r *SandboxReconciler) reconcile() {
	statuses := []string{
		sbxstore.StatusCreating,
		sbxstore.StatusRunning,
		sbxstore.StatusResuming,
		sbxstore.StatusDegraded,
		sbxstore.StatusRecovering,
	}
	sandboxes, err := r.server.DB.ListSandboxesByStatuses(statuses...)
	if err != nil {
		log.Printf("sandbox-reconciler: list sandboxes failed: %v", err)
		return
	}
	for _, raw := range sandboxes {
		if raw == nil {
			continue
		}
		sbx, ok := r.server.Sandboxes.Get(raw.ID)
		if !ok || sbx == nil || sbx.IsLocal {
			continue
		}
		r.reconcileSandbox(sbx)
	}
}

func (r *SandboxReconciler) reconcileSandbox(sbx *sbxstore.Sandbox) {
	if sbx == nil {
		return
	}

	switch sbx.Status {
	case sbxstore.StatusCreating:
		if time.Since(sbx.CreatedAt) > 2*time.Minute {
			r.server.markSandboxDegraded(sbx.ID, "creation_timeout")
			if r.server.canAutoRecoverSandbox(sbx) {
				r.server.EnqueueSandboxRecovery(sbx.ID, "creation_timeout")
			}
		}
		return
	case sbxstore.StatusResuming:
		if time.Since(sbx.CreatedAt) > 2*time.Minute {
			r.server.markSandboxDegraded(sbx.ID, "resume_timeout")
			if r.server.canAutoRecoverSandbox(sbx) {
				r.server.EnqueueSandboxRecovery(sbx.ID, "resume_timeout")
			}
		}
		return
	}

	if r.server.sandboxRuntimeEndpointMissing(sbx) {
		r.server.markSandboxDegraded(sbx.ID, "runtime_endpoint_missing")
		if r.server.canAutoRecoverSandbox(sbx) {
			r.server.EnqueueSandboxRecovery(sbx.ID, "runtime_endpoint_missing")
		}
		return
	}

	if r.server.sandboxNodeRequiresRecovery(sbx) {
		r.server.markSandboxDegraded(sbx.ID, "node_unhealthy")
		if r.server.canAutoRecoverSandbox(sbx) {
			r.server.EnqueueSandboxRecovery(sbx.ID, "node_unhealthy")
		}
		return
	}

	if sbx.Status == sbxstore.StatusDegraded || sbx.Status == sbxstore.StatusRecovering {
		if r.server.canAutoRecoverSandbox(sbx) {
			r.server.EnqueueSandboxRecovery(sbx.ID, "background_reconcile")
		}
	}
}

type SandboxRecoveryQueueWorker struct {
	server *Server
}

func NewSandboxRecoveryQueueWorker(server *Server) *SandboxRecoveryQueueWorker {
	return &SandboxRecoveryQueueWorker{server: server}
}

func (w *SandboxRecoveryQueueWorker) Run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case req := <-w.server.recoveryQueue:
			w.process(ctx, req)
		}
	}
}

func (w *SandboxRecoveryQueueWorker) process(ctx context.Context, req sandboxRecoveryRequest) {
	defer w.server.completeSandboxRecovery(req.SandboxID)
	if err := w.server.recoverSandbox(ctx, req.SandboxID, req.Reason); err != nil {
		log.Printf("sandbox-recovery: sandbox %s failed: %v", req.SandboxID, err)
		w.server.markSandboxDegraded(req.SandboxID, err.Error())
	}
}

func (s *Server) EnqueueSandboxRecovery(sandboxID, reason string) bool {
	sandboxID = strings.TrimSpace(sandboxID)
	if sandboxID == "" {
		return false
	}
	req := sandboxRecoveryRequest{
		SandboxID:   sandboxID,
		Reason:      strings.TrimSpace(reason),
		RequestedAt: time.Now().UTC(),
	}

	s.recoveryQueueMu.Lock()
	if _, exists := s.recoveryPending[sandboxID]; exists {
		s.recoveryQueueMu.Unlock()
		return false
	}
	s.recoveryPending[sandboxID] = req
	s.recoveryQueueMu.Unlock()

	select {
	case s.recoveryQueue <- req:
		return true
	default:
		s.completeSandboxRecovery(sandboxID)
		log.Printf("sandbox-recovery: queue full, dropping sandbox %s", sandboxID)
		return false
	}
}

func (s *Server) completeSandboxRecovery(sandboxID string) {
	s.recoveryQueueMu.Lock()
	delete(s.recoveryPending, sandboxID)
	s.recoveryQueueMu.Unlock()
}

func (s *Server) canAutoRecoverSandbox(sbx *sbxstore.Sandbox) bool {
	if sbx == nil || sbx.IsLocal {
		return false
	}
	if sandboxHasUnrecoverableRuntimeError(sbx) {
		return false
	}
	switch sbx.Status {
	case sbxstore.StatusPaused, sbxstore.StatusDeleting, sbxstore.StatusOffline:
		return false
	}
	if s.NamespaceManager != nil {
		return true
	}
	return isLocalSandboxNode(sbx.NodeID)
}

func (s *Server) sandboxRuntimeEndpointMissing(sbx *sbxstore.Sandbox) bool {
	if sbx == nil || sbx.IsLocal {
		return false
	}
	if sbx.RuntimePort == 0 {
		return true
	}
	if strings.TrimSpace(sbx.RuntimeHost) != "" || strings.TrimSpace(sbx.PodIP) != "" {
		return false
	}
	return isLocalSandboxNode(sbx.NodeID)
}

func (s *Server) sandboxNodeRequiresRecovery(sbx *sbxstore.Sandbox) bool {
	if sbx == nil || sbx.IsLocal || strings.TrimSpace(sbx.NodeID) == "" {
		return false
	}
	node, err := s.DB.GetSandboxNode(sbx.NodeID)
	if err != nil || node == nil {
		return false
	}
	switch normalizeSandboxNodeHealthState(node.HealthState) {
	case "offline", "draining", "unreachable":
		return true
	default:
		return false
	}
}

func (s *Server) markNodeSandboxesDegraded(nodeID, reason string) {
	sandboxes, err := s.DB.ListSandboxesByNodeAndStatuses(nodeID, sbxstore.StatusRunning, sbxstore.StatusResuming, sbxstore.StatusRecovering)
	if err != nil {
		log.Printf("sandbox-recovery: list node sandboxes for %s failed: %v", nodeID, err)
		return
	}
	for _, raw := range sandboxes {
		if raw == nil || raw.IsLocal {
			continue
		}
		s.markSandboxDegraded(raw.ID, reason)
		if current, ok := s.Sandboxes.Get(raw.ID); ok && s.canAutoRecoverSandbox(current) {
			s.EnqueueSandboxRecovery(raw.ID, reason)
		}
	}
}

func (s *Server) markSandboxDegraded(sandboxID, reason string) {
	sbx, ok := s.Sandboxes.Get(sandboxID)
	if !ok || sbx == nil {
		return
	}
	switch sbx.Status {
	case sbxstore.StatusDeleting, sbxstore.StatusPaused, sbxstore.StatusOffline:
		return
	}
	if sbx.Status != sbxstore.StatusDegraded {
		if sbxstore.ValidTransition(sbx.Status, sbxstore.StatusDegraded) {
			_ = s.Sandboxes.UpdateStatus(sandboxID, sbxstore.StatusDegraded)
		}
	}
	_ = s.DB.MergeSandboxMetadata(sandboxID, map[string]interface{}{
		sandboxRuntimeErrorKey: strings.TrimSpace(reason),
		sandboxPackHealthKey:   buildPackHealthMetadata(sbx.Metadata, "runtime_degraded", reason),
	})
}

func (s *Server) markSandboxStartFailure(sandboxID, nodeID, reason string) {
	sbx, ok := s.Sandboxes.Get(sandboxID)
	if !ok || sbx == nil {
		return
	}
	reason = strings.TrimSpace(reason)
	if reason == "" {
		reason = "sandbox start failed"
	}
	if sbxstore.ValidTransition(sbx.Status, sbxstore.StatusDegraded) || sbx.Status == sbxstore.StatusDegraded {
		_ = s.Sandboxes.UpdateStatus(sandboxID, sbxstore.StatusDegraded)
	}
	_ = s.DB.MergeSandboxMetadata(sandboxID, map[string]interface{}{
		sandboxRuntimeErrorKey:      reason,
		sandboxPackHealthKey:        buildPackHealthMetadata(sbx.Metadata, classifyPackHealthStatus(reason), reason),
		sandboxStartupFailureAtKey:  time.Now().UTC().Format(time.RFC3339),
		sandboxStartupFailureNodeKey: strings.TrimSpace(nodeID),
	})
}

func (s *Server) recoverSandbox(parent context.Context, sandboxID, reason string) error {
	sbx, ok := s.Sandboxes.Get(sandboxID)
	if !ok || sbx == nil {
		return nil
	}
	if !s.canAutoRecoverSandbox(sbx) {
		return fmt.Errorf("sandbox %s is not eligible for auto recovery", sandboxID)
	}
	if sbxstore.ValidTransition(sbx.Status, sbxstore.StatusRecovering) {
		if err := s.Sandboxes.UpdateStatus(sandboxID, sbxstore.StatusRecovering); err != nil {
			return err
		}
	}

	metadataPatch := map[string]interface{}{
		sandboxRecoveryAtKey:     time.Now().UTC().Format(time.RFC3339),
		sandboxRecoveryReasonKey: strings.TrimSpace(reason),
	}
	if current := recoveryGenerationFromMetadata(sbx.Metadata); current >= 0 {
		metadataPatch[sandboxRecoveryGenerationKey] = current + 1
	}
	_ = s.DB.MergeSandboxMetadata(sandboxID, metadataPatch)

	startOpts, err := s.buildStartOptionsForSandbox(sbx)
	if err != nil {
		return err
	}

	ctx, cancel := context.WithTimeout(parent, 90*time.Second)
	defer cancel()

	originalNodeID := sbx.NodeID
	targetNodeID := sbx.NodeID
	var runtimeHost string
	runtimePort := sbx.RuntimePort
	if runtimePort == 0 {
		runtimePort = sandboxRuntimePort(sbx.Type)
	}

	if !isLocalSandboxNode(targetNodeID) && s.sandboxNodeRequiresRecovery(sbx) {
		fallbackNodeID, err := s.selectRecoverySandboxNode(ctx, sbx, targetNodeID)
		if err != nil {
			return err
		}
		targetNodeID = fallbackNodeID
	}

	switch {
	case !isLocalSandboxNode(targetNodeID):
		node, err := s.DB.GetSandboxNode(targetNodeID)
		if err != nil {
			return err
		}
		if node == nil {
			return fmt.Errorf("sandbox node %s not found", targetNodeID)
		}
		switch normalizeSandboxNodeHealthState(node.HealthState) {
		case "offline", "draining", "unreachable":
			return fmt.Errorf("sandbox node %s is %s", targetNodeID, node.HealthState)
		}
		client, err := s.sandboxNodeClient(targetNodeID)
		if err != nil {
			return err
		}
		resp, err := client.StartSandbox(ctx, sbx.ID, sandboxNodeRequest(sbx.ID, startOpts))
		if err != nil {
			return err
		}
		if resp != nil {
			runtimeHost = strings.TrimSpace(resp.RuntimeHost)
			if resp.RuntimePort != 0 {
				runtimePort = resp.RuntimePort
			}
		}
	case sbx.Status == sbxstore.StatusPaused || sbx.Status == sbxstore.StatusResuming:
		if rc, ok := s.ProcessManager.(interface {
			ResumeContainerWithIP(string) (string, error)
		}); ok {
			runtimeHost, err = rc.ResumeContainerWithIP(sbx.ID)
		} else {
			err = s.ProcessManager.StartContainer(sbx.ID, startOpts)
		}
		if err != nil {
			return err
		}
	default:
		if s.NamespaceManager != nil {
			_ = s.ProcessManager.Stop(sbx.ID)
			if sc, ok := s.ProcessManager.(interface {
				StartContainerWithIP(string, process.StartOptions) (string, error)
			}); ok {
				runtimeHost, err = sc.StartContainerWithIP(sbx.ID, startOpts)
			} else {
				err = s.ProcessManager.StartContainer(sbx.ID, startOpts)
			}
		} else {
			runtimeHost, err = s.restartSandboxContainer(sbx)
		}
		if err != nil {
			return err
		}
	}

	if runtimeHost != "" {
		if err := s.DB.UpdateSandboxPodIP(sbx.ID, runtimeHost); err != nil {
			log.Printf("sandbox-recovery: update pod IP for %s failed: %v", sbx.ID, err)
		}
	}
	if err := s.DB.UpdateSandboxRuntime(sbx.ID, targetNodeID, runtimeHost, runtimePort); err != nil {
		return err
	}
	if latest, ok := s.Sandboxes.Get(sbx.ID); ok {
		if err := s.syncPublishedSkillsToSandbox(latest); err != nil {
			log.Printf("sandbox-recovery: sync published skills to sandbox %s failed: %v", sbx.ID, err)
		}
	}
	s.Sandboxes.UpdateActivity(sbx.ID)
	if err := s.Sandboxes.UpdateStatus(sbx.ID, sbxstore.StatusRunning); err != nil {
		return err
	}
	if err := s.DB.MergeSandboxMetadata(sbx.ID, map[string]interface{}{
		sandboxRuntimeErrorKey:       nil,
		sandboxPackHealthKey:         buildPackHealthMetadata(sbx.Metadata, "runtime_started", ""),
		sandboxRecoveryReasonKey:     nil,
		sandboxStartupFailureAtKey:   nil,
		sandboxStartupFailureNodeKey: nil,
	}); err != nil {
		log.Printf("sandbox-recovery: clear metadata for sandbox %s failed: %v", sbx.ID, err)
	}
	if originalNodeID != "" {
		if err := s.DB.RefreshSandboxNodeUsage(originalNodeID); err != nil {
			log.Printf("sandbox-recovery: refresh node usage for %s failed: %v", originalNodeID, err)
		}
	}
	if targetNodeID != "" && targetNodeID != originalNodeID {
		if err := s.DB.RefreshSandboxNodeUsage(targetNodeID); err != nil {
			log.Printf("sandbox-recovery: refresh node usage for %s failed: %v", targetNodeID, err)
		}
	}
	return nil
}

func (s *Server) selectRecoverySandboxNode(ctx context.Context, sbx *sbxstore.Sandbox, excludeNodeID string) (string, error) {
	if sbx == nil {
		return "", fmt.Errorf("sandbox is nil")
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	nodes, err := s.DB.ListSandboxNodes()
	if err != nil {
		return "", err
	}
	candidates := make([]*db.SandboxNode, 0, len(nodes))
	for _, node := range nodes {
		if node == nil || strings.TrimSpace(node.ID) == "" {
			continue
		}
		if node.ID == excludeNodeID {
			continue
		}
		if isLocalSandboxNode(node.ID) {
			continue
		}
		candidates = append(candidates, node)
	}
	selected := scheduler.SelectFromNodes(candidates, scheduler.Request{
		SandboxType: sbx.Type,
		CPU:         sbx.CPU,
		Memory:      sbx.Memory,
	})
	if selected == nil {
		return "", fmt.Errorf("no healthy replacement sandbox node available for sandbox %s", sbx.ID)
	}
	return selected.ID, nil
}

func recoveryGenerationFromMetadata(metadata map[string]interface{}) int {
	if len(metadata) == 0 {
		return 0
	}
	value, ok := metadata[sandboxRecoveryGenerationKey]
	if !ok {
		return 0
	}
	switch typed := value.(type) {
	case int:
		return typed
	case int32:
		return int(typed)
	case int64:
		return int(typed)
	case float64:
		return int(typed)
	default:
		return 0
	}
}

func sandboxHasUnrecoverableRuntimeError(sbx *sbxstore.Sandbox) bool {
	if sbx == nil || len(sbx.Metadata) == 0 {
		return false
	}
	raw, ok := sbx.Metadata[sandboxRuntimeErrorKey]
	if !ok {
		return false
	}
	message, ok := raw.(string)
	if !ok {
		return false
	}
	message = strings.ToLower(strings.TrimSpace(message))
	if message == "" {
		return false
	}
	for _, marker := range []string{
		"no course dependency pack found",
		"course workspace environment missing",
		"workspace link source missing",
		"pack init hook missing",
		"tool not found in course python environment",
		"no course python environment found",
	} {
		if strings.Contains(message, marker) {
			return true
		}
	}
	return false
}
