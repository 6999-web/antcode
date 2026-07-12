package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/google/uuid"

	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/sbxstore"
)

const archiveJobType = "archive"

const (
	maxArchiveJobAttempts = 3
	maxSkillJobAttempts   = 4
)

type archiveJobPayload struct {
	Trigger string `json:"trigger"`
}

type ArchiveJobWorker struct {
	server   *Server
	interval time.Duration
	stop     chan struct{}
}

func NewArchiveJobWorker(server *Server, interval time.Duration) *ArchiveJobWorker {
	if interval <= 0 {
		interval = 2 * time.Second
	}
	return &ArchiveJobWorker{
		server:   server,
		interval: interval,
		stop:     make(chan struct{}),
	}
}

func (w *ArchiveJobWorker) Start() {
	go w.loop()
}

func (w *ArchiveJobWorker) Stop() {
	close(w.stop)
}

func (w *ArchiveJobWorker) loop() {
	ticker := time.NewTicker(w.interval)
	defer ticker.Stop()

	for {
		select {
		case <-w.stop:
			return
		case <-ticker.C:
			w.runOnce()
		}
	}
}

func (w *ArchiveJobWorker) runOnce() {
	if w == nil || w.server == nil || w.server.DB == nil {
		return
	}

	job, err := w.server.DB.ClaimNextArchiveJob(archiveJobType)
	if err != nil {
		log.Printf("archive worker: failed to claim job: %v", err)
		return
	}
	if job == nil {
		return
	}

	result, err := w.server.processArchiveJob(job)
	if err != nil {
		if w.server.retryArchiveJob(job, err, result, maxArchiveJobAttempts) {
			return
		}
		_ = w.server.DB.UpdateArchiveJobStatus(job.ID, "failed", err.Error(), result)
		log.Printf("archive worker: job %s failed permanently: %v", job.ID, err)
		return
	}
	if err := w.server.DB.UpdateArchiveJobStatus(job.ID, "completed", "", result); err != nil {
		log.Printf("archive worker: failed to mark job %s completed: %v", job.ID, err)
	}
}

func (s *Server) EnqueueArchiveJob(sbx *sbxstore.Sandbox, trigger string) (*dbpkg.ArchiveJob, error) {
	if s == nil || s.DB == nil || sbx == nil {
		return nil, nil
	}
	if sbx.IsLocal || sbx.Type != "opencode" {
		return nil, nil
	}

	userID := strings.TrimSpace(sbx.MetadataString("user_id"))
	if userID == "" {
		return nil, fmt.Errorf("enqueue archive job: sandbox %s missing user_id metadata", sbx.ID)
	}
	if strings.TrimSpace(sbx.PodIP) == "" || strings.TrimSpace(sbx.OpencodeToken) == "" {
		return nil, nil
	}

	payload, err := json.Marshal(archiveJobPayload{Trigger: trigger})
	if err != nil {
		return nil, fmt.Errorf("enqueue archive job: marshal payload: %w", err)
	}

	job := &dbpkg.ArchiveJob{
		ID:          "ajob_" + uuid.New().String(),
		SandboxID:   nullableString(sbx.ID),
		UserID:      userID,
		WorkspaceID: nullableString(sbx.WorkspaceID),
		JobType:     archiveJobType,
		Status:      "pending",
		Priority:    10,
		Payload:     payload,
	}
	if err := s.DB.CreateArchiveJob(job); err != nil {
		return nil, err
	}
	return job, nil
}

func (s *Server) WaitForArchiveJob(jobID string, timeout time.Duration) error {
	if s == nil || s.DB == nil || strings.TrimSpace(jobID) == "" {
		return nil
	}
	if timeout <= 0 {
		timeout = 45 * time.Second
	}

	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		job, err := s.DB.GetArchiveJob(jobID)
		if err != nil {
			return err
		}
		if job == nil {
			return fmt.Errorf("archive job %s not found", jobID)
		}
		switch job.Status {
		case "completed":
			return nil
		case "failed":
			if strings.TrimSpace(job.LastError) != "" {
				return errors.New(job.LastError)
			}
			return fmt.Errorf("archive job %s failed", job.ID)
		}
		time.Sleep(500 * time.Millisecond)
	}
	return fmt.Errorf("archive job %s timed out after %s", jobID, timeout)
}

func (s *Server) EnqueueArchiveJobAndWait(sbx *sbxstore.Sandbox, trigger string, timeout time.Duration) error {
	job, err := s.EnqueueArchiveJob(sbx, trigger)
	if err != nil {
		return err
	}
	if job == nil {
		return nil
	}
	return s.WaitForArchiveJob(job.ID, timeout)
}

func (s *Server) processArchiveJob(job *dbpkg.ArchiveJob) (json.RawMessage, error) {
	if s == nil || s.DB == nil || job == nil {
		return json.RawMessage(`{}`), nil
	}
	if !job.SandboxID.Valid || strings.TrimSpace(job.SandboxID.String) == "" {
		return json.RawMessage(`{}`), fmt.Errorf("archive job %s missing sandbox id", job.ID)
	}

	var payload archiveJobPayload
	if len(job.Payload) > 0 {
		if err := json.Unmarshal(job.Payload, &payload); err != nil {
			return json.RawMessage(`{}`), fmt.Errorf("decode archive job payload: %w", err)
		}
	}

	sbx, ok := s.Sandboxes.Get(job.SandboxID.String)
	if !ok || sbx == nil {
		return json.RawMessage(`{}`), fmt.Errorf("archive job %s sandbox %s not found", job.ID, job.SandboxID.String)
	}
	if sbx.PodIP == "" || sbx.OpencodeToken == "" {
		return json.RawMessage(`{}`), fmt.Errorf("archive job %s sandbox %s is not in an archivable state", job.ID, sbx.ID)
	}

	if err := s.ArchiveSandboxMemory(sbx, payload.Trigger); err != nil {
		return json.RawMessage(`{}`), err
	}

	model, directory := s.latestArchivedOpencodeContext(job.UserID, stringFromNull(job.WorkspaceID), sbx.ID)
	skillExtractState := "skipped"
	skillExtractJobID := ""
	if model != nil {
		if id, err := s.enqueueSkillExtractJob(job.UserID, stringFromNull(job.WorkspaceID), payload.Trigger, job.ID, sbx.ID, directory, model); err != nil {
			log.Printf("archive worker: failed to enqueue skill extract for archive job %s: %v", job.ID, err)
			skillExtractState = "enqueue_failed"
		} else if strings.TrimSpace(id) != "" {
			skillExtractState = "queued"
			skillExtractJobID = id
		}
	}

	result, err := json.Marshal(map[string]interface{}{
		"sandbox_id":           sbx.ID,
		"workspace_id":         sbx.WorkspaceID,
		"trigger":              payload.Trigger,
		"processed_at":         time.Now().UTC().Format(time.RFC3339),
		"skill_extract_state":  skillExtractState,
		"skill_extract_job_id": skillExtractJobID,
	})
	if err != nil {
		return json.RawMessage(`{}`), nil
	}
	return result, nil
}

func (s *Server) latestArchivedOpencodeContext(userID, workspaceID, sandboxID string) (*opencodeModelRef, string) {
	if s == nil || s.DB == nil || strings.TrimSpace(userID) == "" {
		return nil, ""
	}
	archives, err := s.DB.ListSessionArchivesByUser(userID, 12)
	if err != nil {
		return nil, ""
	}
	for _, archive := range archives {
		if archive == nil || archive.ArchiveType != "session_archive" || archive.Status != "completed" {
			continue
		}
		if archive.SandboxID.Valid && strings.TrimSpace(sandboxID) != "" && archive.SandboxID.String != sandboxID {
			continue
		}
		if archive.WorkspaceID.Valid && strings.TrimSpace(workspaceID) != "" && archive.WorkspaceID.String != workspaceID {
			continue
		}
		return extractOpencodeContextFromArchive(archive)
	}
	return nil, ""
}

func (s *Server) runSkillExtractJobImmediately(jobID string) error {
	if s == nil || s.DB == nil || strings.TrimSpace(jobID) == "" {
		return nil
	}
	job, err := s.DB.GetArchiveJob(jobID)
	if err != nil {
		return err
	}
	if job == nil {
		return fmt.Errorf("skill extract job %s not found", jobID)
	}
	if job.Status != "pending" {
		return nil
	}
	if err := s.DB.UpdateArchiveJobStatus(job.ID, "running", "", nil); err != nil {
		return err
	}
	result, err := s.processSkillExtractJob(job)
	if err != nil {
		if s.retryArchiveJob(job, err, result, maxSkillJobAttempts) {
			return err
		}
		_ = s.DB.UpdateArchiveJobStatus(job.ID, "failed", err.Error(), result)
		return err
	}
	return s.DB.UpdateArchiveJobStatus(job.ID, "completed", "", result)
}

func (s *Server) retryArchiveJob(job *dbpkg.ArchiveJob, err error, result json.RawMessage, maxAttempts int) bool {
	if s == nil || s.DB == nil || job == nil || err == nil {
		return false
	}
	if !shouldRetryArchiveJob(job, err, maxAttempts) {
		return false
	}

	nextAvailableAt := archiveJobRetryAt(job.AttemptCount)
	if dbErr := s.DB.RescheduleArchiveJob(job.ID, nextAvailableAt, err.Error(), result); dbErr != nil {
		log.Printf("archive worker: failed to reschedule job %s after error %v: %v", job.ID, err, dbErr)
		return false
	}
	log.Printf("archive worker: job %s will retry at %s after attempt %d/%d: %v", job.ID, nextAvailableAt.Format(time.RFC3339), job.AttemptCount, maxAttempts, err)
	return true
}

func shouldRetryArchiveJob(job *dbpkg.ArchiveJob, err error, maxAttempts int) bool {
	if job == nil || err == nil {
		return false
	}
	if maxAttempts <= 0 {
		maxAttempts = 1
	}
	if job.AttemptCount >= maxAttempts {
		return false
	}

	message := strings.ToLower(strings.TrimSpace(err.Error()))
	if message == "" {
		return true
	}

	nonRetryableSnippets := []string{
		"missing user_id metadata",
		"missing sandbox id",
		"sandbox ",
		"not found",
		"missing user_id",
		"missing source sandbox id",
		"decode archive job payload",
		"marshal payload",
		"no archived opencode model available",
	}
	for _, snippet := range nonRetryableSnippets {
		if strings.Contains(message, snippet) {
			if snippet == "sandbox " && !(strings.Contains(message, "not ready") || strings.Contains(message, "not in an archivable state")) {
				return false
			}
			if snippet != "sandbox " {
				return false
			}
		}
	}
	return true
}

func archiveJobRetryAt(attemptCount int) time.Time {
	if attemptCount < 1 {
		attemptCount = 1
	}
	backoff := 5 * time.Second
	for i := 1; i < attemptCount; i++ {
		backoff *= 2
		if backoff > 2*time.Minute {
			backoff = 2 * time.Minute
			break
		}
	}
	return time.Now().UTC().Add(backoff)
}
