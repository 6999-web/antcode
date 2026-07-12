package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/agentserver/agentserver/internal/sbxstore"
	"github.com/google/uuid"
)

type MultiAgentRunWorker struct {
	server   *Server
	interval time.Duration
	stop     chan struct{}
}

func NewMultiAgentRunWorker(server *Server, interval time.Duration) *MultiAgentRunWorker {
	if interval <= 0 {
		interval = 3 * time.Second
	}
	return &MultiAgentRunWorker{server: server, interval: interval, stop: make(chan struct{})}
}

func (w *MultiAgentRunWorker) Start() {
	go w.loop()
}

func (w *MultiAgentRunWorker) Stop() {
	close(w.stop)
}

func (w *MultiAgentRunWorker) loop() {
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

func (w *MultiAgentRunWorker) runOnce() {
	if w == nil || w.server == nil || w.server.DB == nil {
		return
	}
	run, err := w.server.DB.ClaimNextMultiAgentRun()
	if err != nil {
		log.Printf("multi-agent worker: failed to claim run: %v", err)
		return
	}
	if run == nil {
		return
	}
	if err := w.server.processMultiAgentRun(run); err != nil {
		_ = w.server.DB.UpdateMultiAgentRun(run.ID, "failed", "failed", "", err.Error())
		log.Printf("multi-agent worker: run %s failed: %v", run.ID, err)
	}
}

func (s *Server) processMultiAgentRun(run *dbpkg.MultiAgentRun) error {
	if s == nil || s.DB == nil || run == nil {
		return nil
	}
	sbx, ok := s.Sandboxes.Get(run.SandboxID)
	if !ok || sbx == nil {
		return fmt.Errorf("sandbox %s not found", run.SandboxID)
	}
	if sbx.Type != "opencode" || sbx.IsLocal {
		return fmt.Errorf("multi-agent requires a running opencode sandbox")
	}
	if strings.TrimSpace(sbx.OpencodeToken) == "" || len(opencodeRuntimeBaseURLCandidates(sbx)) == 0 {
		return fmt.Errorf("sandbox %s has no opencode runtime", sbx.ID)
	}

	tasks, err := s.DB.ListMultiAgentTasks(run.ID)
	if err != nil {
		return err
	}
	if len(tasks) == 0 {
		if err := s.createDefaultMultiAgentTasks(run); err != nil {
			return err
		}
		tasks, err = s.DB.ListMultiAgentTasks(run.ID)
		if err != nil {
			return err
		}
	}

	client := &http.Client{Timeout: 12 * time.Minute}
	pathInfo, model := s.resolveMultiAgentContext(client, sbx, run)
	if strings.TrimSpace(run.Directory) != "" {
		pathInfo.Directory = run.Directory
	}
	if strings.TrimSpace(pathInfo.Directory) == "" {
		pathInfo.Directory = process.WorkspaceStudentProjectsDir
	}

	phases := []struct {
		name  string
		roles []string
	}{
		{name: "parallel-analysis", roles: []string{"planner", "reviewer", "tester"}},
		{name: "single-writer-coding", roles: []string{"coder"}},
		{name: "parallel-verification", roles: []string{"reviewer-final", "tester-final"}},
		{name: "delivery", roles: []string{"runner"}},
	}

	var completed []*dbpkg.MultiAgentTask
	for _, phase := range phases {
		if s.multiAgentCancelRequested(run.ID) {
			_ = s.DB.CancelPendingMultiAgentTasks(run.ID)
			_ = s.DB.UpdateMultiAgentRun(run.ID, "cancelled", phase.name, buildMultiAgentRunSummary(completed), "cancel requested")
			return nil
		}
		if err := s.DB.UpdateMultiAgentRun(run.ID, "running", phase.name, buildMultiAgentRunSummary(completed), ""); err != nil {
			log.Printf("multi-agent worker: failed to update phase for run %s: %v", run.ID, err)
		}
		phaseTasks := selectMultiAgentTasks(tasks, phase.roles)
		if len(phaseTasks) == 0 {
			continue
		}
		results := s.runMultiAgentPhase(sbx, run, pathInfo, model, phaseTasks, completed)
		completed = append(completed, results...)
		for _, task := range results {
			if task.Status == "failed" {
				_ = s.DB.UpdateMultiAgentRun(run.ID, "failed", phase.name, buildMultiAgentRunSummary(completed), task.LastError)
				return fmt.Errorf("task %s/%s failed: %s", task.Role, task.ID, task.LastError)
			}
			if task.Status == "cancelled" {
				_ = s.DB.UpdateMultiAgentRun(run.ID, "cancelled", phase.name, buildMultiAgentRunSummary(completed), "cancel requested")
				return nil
			}
		}
	}
	return s.DB.UpdateMultiAgentRun(run.ID, "completed", "completed", buildMultiAgentRunSummary(completed), "")
}

func (s *Server) createDefaultMultiAgentTasks(run *dbpkg.MultiAgentRun) error {
	for _, spec := range defaultMultiAgentTaskSpecs() {
		if err := s.DB.CreateMultiAgentTask(&dbpkg.MultiAgentTask{
			ID:     "mat_" + uuid.New().String(),
			RunID:  run.ID,
			Role:   spec.Role,
			Phase:  spec.Phase,
			Status: "pending",
			Prompt: spec.Prompt,
		}); err != nil {
			return err
		}
	}
	return nil
}

type multiAgentTaskSpec struct {
	Role   string
	Phase  int
	Prompt string
}

func defaultMultiAgentTaskSpecs() []multiAgentTaskSpec {
	return []multiAgentTaskSpec{
		{
			Role:   "planner",
			Phase:  1,
			Prompt: "Read the repository and produce an implementation plan. Do not edit files. Identify success criteria, risky files, commands to run, and a short ordered plan for the coder.",
		},
		{
			Role:   "reviewer",
			Phase:  1,
			Prompt: "Perform a read-only code review before implementation. Do not edit files. Identify existing defects, integration risks, security risks, and places where the requested feature should connect.",
		},
		{
			Role:   "tester",
			Phase:  1,
			Prompt: "Perform a read-only test discovery pass. Do not edit files. Identify package managers, build/test commands, smoke-test paths, and likely verification gaps.",
		},
		{
			Role:   "coder",
			Phase:  2,
			Prompt: "Implement the requested change using the planner, reviewer, and tester reports. You are the only writer. Keep the change scoped, preserve unrelated edits, and run the most relevant checks you can.",
		},
		{
			Role:   "reviewer-final",
			Phase:  3,
			Prompt: "Review the implemented diff and runtime behavior. Do not edit files. Report blocking issues, regressions, missing tests, and whether the implementation is ready.",
		},
		{
			Role:   "tester-final",
			Phase:  3,
			Prompt: "Run or inspect the relevant verification commands after implementation. Do not edit files. Report exact commands, pass/fail status, logs summary, and remaining risks.",
		},
		{
			Role:   "runner",
			Phase:  4,
			Prompt: "Prepare the final delivery summary. If service commands are known, make sure they are started or explain why not. Report URLs, checks, changed areas, and unresolved issues.",
		},
	}
}

func (s *Server) runMultiAgentPhase(sbx *sbxstore.Sandbox, run *dbpkg.MultiAgentRun, pathInfo opencodePathInfo, model opencodeModelRef, tasks []*dbpkg.MultiAgentTask, previous []*dbpkg.MultiAgentTask) []*dbpkg.MultiAgentTask {
	results := make([]*dbpkg.MultiAgentTask, len(tasks))
	var wg sync.WaitGroup
	for i, task := range tasks {
		wg.Add(1)
		go func(i int, task *dbpkg.MultiAgentTask) {
			defer wg.Done()
			results[i] = s.executeMultiAgentTask(sbx, run, pathInfo, model, task, previous)
		}(i, task)
	}
	wg.Wait()
	return results
}

func (s *Server) executeMultiAgentTask(sbx *sbxstore.Sandbox, run *dbpkg.MultiAgentRun, pathInfo opencodePathInfo, model opencodeModelRef, task *dbpkg.MultiAgentTask, previous []*dbpkg.MultiAgentTask) *dbpkg.MultiAgentTask {
	copyTask := *task
	if s.multiAgentCancelRequested(run.ID) {
		copyTask.Status = "cancelled"
		copyTask.LastError = "cancel requested"
		_ = s.DB.FinishMultiAgentTask(task.ID, copyTask.Status, copyTask.Result, copyTask.LastError)
		return &copyTask
	}
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Minute)
	defer cancel()

	client := &http.Client{Timeout: 12 * time.Minute}
	baseURL, err := s.resolveOpencodeBaseURL(ctx, client, sbx)
	if err != nil {
		copyTask.Status = "failed"
		copyTask.LastError = err.Error()
		_ = s.DB.FinishMultiAgentTask(task.ID, copyTask.Status, copyTask.Result, copyTask.LastError)
		return &copyTask
	}
	title := fmt.Sprintf("AntCode %s", task.Role)
	sessionID, err := s.createMultiAgentOpencodeSession(ctx, client, baseURL, sbx.OpencodeToken, pathInfo.Directory, run.ParentSessionID, title)
	if err != nil {
		copyTask.Status = "failed"
		copyTask.LastError = err.Error()
		_ = s.DB.FinishMultiAgentTask(task.ID, copyTask.Status, copyTask.Result, copyTask.LastError)
		return &copyTask
	}
	copyTask.SessionID = sessionID
	if err := s.DB.StartMultiAgentTask(task.ID, sessionID); err != nil {
		log.Printf("multi-agent worker: failed to start task %s: %v", task.ID, err)
	}

	prompt := buildMultiAgentTaskPrompt(run, task, previous)
	output, err := s.requestMultiAgentSessionMarkdown(ctx, client, baseURL, sbx.OpencodeToken, pathInfo.Directory, sessionID, model, multiAgentSystemPrompt(task.Role), prompt)
	if err != nil {
		copyTask.Status = "failed"
		copyTask.LastError = err.Error()
		_ = s.DB.FinishMultiAgentTask(task.ID, copyTask.Status, copyTask.Result, copyTask.LastError)
		return &copyTask
	}
	copyTask.Status = "completed"
	copyTask.Result = clampText(strings.TrimSpace(output), 6000)
	_ = s.DB.FinishMultiAgentTask(task.ID, copyTask.Status, copyTask.Result, "")
	return &copyTask
}

func (s *Server) createMultiAgentOpencodeSession(ctx context.Context, client *http.Client, baseURL, token, directory, parentID, title string) (string, error) {
	body := map[string]string{"title": title}
	if strings.TrimSpace(parentID) != "" {
		body["parentID"] = strings.TrimSpace(parentID)
	}
	payload, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/session?directory="+url.QueryEscape(directory), bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.SetBasicAuth("opencode", token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("create child session failed: %s: %s", resp.Status, strings.TrimSpace(string(respBody)))
	}
	var created opencodeCreateSessionResponse
	if err := json.Unmarshal(respBody, &created); err != nil {
		return "", err
	}
	if strings.TrimSpace(created.ID) == "" {
		return "", fmt.Errorf("create child session returned empty id")
	}
	return created.ID, nil
}

func (s *Server) requestMultiAgentSessionMarkdown(ctx context.Context, client *http.Client, baseURL, token, directory, sessionID string, model opencodeModelRef, systemPrompt, userPrompt string) (string, error) {
	body := map[string]interface{}{
		"system": strings.TrimSpace(systemPrompt),
		"parts":  []map[string]string{{"type": "text", "text": userPrompt}},
	}
	if strings.TrimSpace(model.ProviderID) != "" && strings.TrimSpace(model.ModelID) != "" {
		body["model"] = map[string]string{"providerID": model.ProviderID, "modelID": model.ModelID}
	}
	payload, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, baseURL+"/session/"+sessionID+"/message?directory="+url.QueryEscape(directory), bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.SetBasicAuth("opencode", token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("opencode task prompt failed: %s: %s", resp.Status, strings.TrimSpace(string(respBody)))
	}
	var decoded opencodePromptResponse
	if err := json.Unmarshal(respBody, &decoded); err != nil {
		return "", err
	}
	var out strings.Builder
	for _, part := range decoded.Parts {
		if part.Type == "text" && strings.TrimSpace(part.Text) != "" {
			if out.Len() > 0 {
				out.WriteString("\n")
			}
			out.WriteString(strings.TrimSpace(part.Text))
		}
	}
	return out.String(), nil
}

func (s *Server) resolveMultiAgentContext(client *http.Client, sbx *sbxstore.Sandbox, run *dbpkg.MultiAgentRun) (opencodePathInfo, opencodeModelRef) {
	var pathInfo opencodePathInfo
	_ = s.fetchOpencodeJSON(client, sbx, "/path", &pathInfo)
	model := parseMultiAgentModel(run.Model)
	if model.ProviderID != "" && model.ModelID != "" {
		return pathInfo, model
	}
	var sessions []opencodeSessionInfo
	if err := s.fetchOpencodeJSON(client, sbx, "/session?roots=true&limit=8", &sessions); err != nil {
		return pathInfo, model
	}
	sort.SliceStable(sessions, func(i, j int) bool { return sessions[i].Time.Updated > sessions[j].Time.Updated })
	sessionMessages := make(map[string][]opencodeMessage, len(sessions))
	for i, session := range sessions {
		if i >= 5 {
			break
		}
		var messages []opencodeMessage
		if err := s.fetchOpencodeJSON(client, sbx, "/session/"+session.ID+"/message?limit=80", &messages); err == nil {
			sessionMessages[session.ID] = messages
		}
	}
	if detected := detectLatestSessionModel(sessions, sessionMessages); detected != nil {
		model = *detected
	}
	return pathInfo, model
}

func parseMultiAgentModel(raw json.RawMessage) opencodeModelRef {
	var model opencodeModelRef
	if len(raw) == 0 {
		return model
	}
	var direct opencodeModelRef
	if err := json.Unmarshal(raw, &direct); err == nil && direct.ProviderID != "" && direct.ModelID != "" {
		return direct
	}
	var wrapped struct {
		Model opencodeModelRef `json:"model"`
	}
	if err := json.Unmarshal(raw, &wrapped); err == nil {
		return wrapped.Model
	}
	return model
}

func (s *Server) multiAgentCancelRequested(runID string) bool {
	run, err := s.DB.GetMultiAgentRun(runID)
	return err == nil && run != nil && run.CancelRequested
}

func selectMultiAgentTasks(tasks []*dbpkg.MultiAgentTask, roles []string) []*dbpkg.MultiAgentTask {
	roleSet := map[string]bool{}
	for _, role := range roles {
		roleSet[role] = true
	}
	var out []*dbpkg.MultiAgentTask
	for _, task := range tasks {
		if task != nil && roleSet[task.Role] {
			out = append(out, task)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt.Before(out[j].CreatedAt) })
	return out
}

func multiAgentSystemPrompt(role string) string {
	if role == "coder" {
		return "You are an AntCode coding agent. You may edit files, but keep changes focused, preserve unrelated work, and verify what you changed."
	}
	return "You are an AntCode multi-agent collaborator. Work in your own session, be concise, and do not modify files unless explicitly assigned as coder."
}

func buildMultiAgentTaskPrompt(run *dbpkg.MultiAgentRun, task *dbpkg.MultiAgentTask, previous []*dbpkg.MultiAgentTask) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Goal:\n%s\n\n", strings.TrimSpace(run.Goal))
	if len(previous) > 0 {
		b.WriteString("Previous agent outputs:\n")
		for _, item := range previous {
			fmt.Fprintf(&b, "\n[%s]\n%s\n", item.Role, clampText(strings.TrimSpace(item.Result), 1800))
		}
		b.WriteString("\n")
	}
	b.WriteString("Your assignment:\n")
	b.WriteString(strings.TrimSpace(task.Prompt))
	b.WriteString("\n\nReturn a short markdown report with: findings, actions taken, verification, and remaining risks.")
	return b.String()
}

func buildMultiAgentRunSummary(tasks []*dbpkg.MultiAgentTask) string {
	if len(tasks) == 0 {
		return ""
	}
	var b strings.Builder
	for _, task := range tasks {
		if task == nil {
			continue
		}
		fmt.Fprintf(&b, "## %s\nStatus: %s\nSession: %s\n\n%s\n\n", task.Role, task.Status, task.SessionID, clampText(strings.TrimSpace(task.Result), 2000))
		if task.LastError != "" {
			fmt.Fprintf(&b, "Error: %s\n\n", task.LastError)
		}
	}
	return clampText(b.String(), 12000)
}
