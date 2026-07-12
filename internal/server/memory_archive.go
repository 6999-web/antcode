package server

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"sort"
	"strings"
	"time"

	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/agentserver/agentserver/internal/sbxstore"
	"github.com/google/uuid"
)

const (
	opencodeInternalPort                 = "4096"
	opencodeDockerSandboxContainerPrefix = "cli-sandbox-"
)

type opencodePathInfo struct {
	Home      string `json:"home"`
	State     string `json:"state"`
	Config    string `json:"config"`
	Worktree  string `json:"worktree"`
	Directory string `json:"directory"`
}

type opencodeProjectInfo struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Worktree string `json:"worktree"`
}

type opencodeSessionInfo struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Directory string `json:"directory"`
	Time      struct {
		Created int64 `json:"created"`
		Updated int64 `json:"updated"`
	} `json:"time"`
}

type opencodeMessageInfo struct {
	ID    string `json:"id"`
	Role  string `json:"role"`
	Agent string `json:"agent"`
	Model struct {
		ProviderID string `json:"providerID"`
		ModelID    string `json:"modelID"`
	} `json:"model"`
	ProviderID string `json:"providerID"`
	ModelID    string `json:"modelID"`
	Time       struct {
		Created int64 `json:"created"`
	} `json:"time"`
}

type opencodeMessagePart struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type opencodeMessage struct {
	Info  opencodeMessageInfo   `json:"info"`
	Parts []opencodeMessagePart `json:"parts"`
}

type opencodeModelRef struct {
	ProviderID string `json:"providerID"`
	ModelID    string `json:"modelID"`
}

type archivedSessionTranscript struct {
	ID        string            `json:"id"`
	Title     string            `json:"title"`
	Directory string            `json:"directory,omitempty"`
	CreatedAt string            `json:"created_at,omitempty"`
	UpdatedAt string            `json:"updated_at,omitempty"`
	Messages  []opencodeMessage `json:"messages"`
}

type rawTranscriptArchive struct {
	ArchivedAt  string                      `json:"archived_at"`
	Trigger     string                      `json:"trigger"`
	SandboxID   string                      `json:"sandbox_id"`
	WorkspaceID string                      `json:"workspace_id"`
	UserID      string                      `json:"user_id"`
	Path        opencodePathInfo            `json:"path"`
	Project     opencodeProjectInfo         `json:"project"`
	Sessions    []archivedSessionTranscript `json:"sessions"`
}

type opencodeCreateSessionResponse struct {
	ID string `json:"id"`
}

type opencodePromptResponse struct {
	Info struct {
		Role string `json:"role"`
	} `json:"info"`
	Parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"parts"`
}

type sandboxExecSimple interface {
	ExecSimple(ctx context.Context, sandboxID string, command []string) (string, error)
}

// ArchiveSandboxMemory fetches recent OpenCode session history from a running
// sandbox and writes a lightweight handoff plus an archive note into the
// student's persistent workspace directory. This is intended as the first step
// of the longer-term archive/summarize/skill pipeline.
func (s *Server) ArchiveSandboxMemory(sbx *sbxstore.Sandbox, trigger string) error {
	if sbx == nil || sbx.Type != "opencode" || sbx.IsLocal {
		return nil
	}
	if sbx.PodIP == "" || sbx.OpencodeToken == "" {
		return nil
	}

	userID := sbx.MetadataString("user_id")
	root := process.OpencodePersistentRoot(userID)
	if root == "" {
		return nil
	}

	client := &http.Client{Timeout: 5 * time.Second}

	var pathInfo opencodePathInfo
	if err := s.fetchOpencodeJSON(client, sbx, "/path", &pathInfo); err != nil {
		return err
	}

	var projectInfo opencodeProjectInfo
	_ = s.fetchOpencodeJSON(client, sbx, "/project/current", &projectInfo)

	var sessions []opencodeSessionInfo
	if err := s.fetchOpencodeJSON(client, sbx, "/session?roots=true&limit=8", &sessions); err != nil {
		return err
	}
	sort.SliceStable(sessions, func(i, j int) bool {
		return sessions[i].Time.Updated > sessions[j].Time.Updated
	})

	sessionMessages := make(map[string][]opencodeMessage, len(sessions))
	for i, session := range sessions {
		if i >= 5 {
			break
		}
		var messages []opencodeMessage
		if err := s.fetchOpencodeJSON(client, sbx, "/session/"+session.ID+"/message?limit=80", &messages); err != nil {
			continue
		}
		sessionMessages[session.ID] = messages
	}
	currentModel := detectLatestSessionModel(sessions, sessionMessages)

	now := time.Now().UTC()
	archiveDir := path.Join(root, "archive", now.Format("20060102-150405")+"-"+fallback(sbx.ShortID, sbx.ID))
	rawTranscriptPath := path.Join(archiveDir, "raw_transcript.json")
	summaryPath := path.Join(archiveDir, "SESSION_SUMMARY.md")
	lastClassPath := path.Join(root, "course", "LAST_CLASS.md")
	contextPath := path.Join(root, "course", "AGENTSERVER_CONTEXT.md")

	rawTranscriptJSON := renderRawTranscriptJSON(sbx, userID, trigger, now, pathInfo, projectInfo, sessions, sessionMessages)
	summaryMarkdown := renderSessionArchiveMarkdown(sbx, trigger, now, pathInfo, projectInfo, sessions, sessionMessages)
	lastClassMarkdown := renderLastClassMarkdown(sbx, trigger, now, pathInfo, projectInfo, sessions, sessionMessages)
	contextMarkdown := renderAgentserverContextMarkdown(lastClassMarkdown, "")

	if err := s.writeSandboxFiles(sbx.ID, map[string]string{
		rawTranscriptPath: rawTranscriptJSON,
		summaryPath:       summaryMarkdown,
		lastClassPath:     lastClassMarkdown,
		contextPath:       contextMarkdown,
	}); err != nil {
		return err
	}
	sourceArchiveIDs, err := s.persistArchiveArtifacts(sbx, userID, trigger, rawTranscriptPath, summaryPath, summaryMarkdown, lastClassPath, lastClassMarkdown, pathInfo, projectInfo, sessions, sessionMessages, currentModel)
	if err != nil {
		return fmt.Errorf("archive written but archive record persistence failed: %w", err)
	}

	if err := s.persistStudentMemoryArtifacts(sbx, userID, root, lastClassMarkdown, summaryMarkdown, sourceArchiveIDs); err != nil {
		return fmt.Errorf("archive written but memory record persistence failed: %w", err)
	}
	return nil
}

func (s *Server) persistArchiveArtifacts(
	sbx *sbxstore.Sandbox,
	userID string,
	trigger string,
	rawTranscriptPath string,
	summaryPath string,
	summaryMarkdown string,
	lastClassPath string,
	lastClassMarkdown string,
	pathInfo opencodePathInfo,
	projectInfo opencodeProjectInfo,
	sessions []opencodeSessionInfo,
	sessionMessages map[string][]opencodeMessage,
	currentModel *opencodeModelRef,
) ([]string, error) {
	if s == nil || s.DB == nil || sbx == nil || userID == "" {
		return nil, nil
	}

	workspaceID := nullableString(sbx.WorkspaceID)
	sandboxID := nullableString(sbx.ID)
	latestSessionID := sql.NullString{}
	latestSessionTitle := "Session Archive"
	if len(sessions) > 0 {
		latestSessionID = nullableString(sessions[0].ID)
		if strings.TrimSpace(sessions[0].Title) != "" {
			latestSessionTitle = sessions[0].Title
		}
	}

	archiveMetaMap := map[string]interface{}{
		"trigger":             trigger,
		"current_directory":   pathInfo.Directory,
		"worktree":            pathInfo.Worktree,
		"project_id":          projectInfo.ID,
		"project_name":        projectInfo.Name,
		"session_count":       len(sessions),
		"message_count":       countArchivedMessages(sessions, sessionMessages),
		"token_estimate":      estimateArchiveTokens(sessions, sessionMessages),
		"files_touched":       extractArchiveFileRefs(sessions, sessionMessages, 40),
		"raw_transcript_path": rawTranscriptPath,
		"summary_path":        summaryPath,
		"archive_file_path":   summaryPath,
		"handoff_file_path":   lastClassPath,
		"sandbox_short_id":    sbx.ShortID,
		"source_sandbox_id":   sbx.ID,
		"source_workspace_id": sbx.WorkspaceID,
	}
	if currentModel != nil {
		archiveMetaMap["latest_model"] = currentModel
	}
	archiveMeta, err := json.Marshal(archiveMetaMap)
	if err != nil {
		return nil, err
	}

	summaryArchiveID := "arc_" + uuid.New().String()
	if err := s.DB.CreateSessionArchive(&dbpkg.SessionArchive{
		ID:              summaryArchiveID,
		UserID:          userID,
		WorkspaceID:     workspaceID,
		SandboxID:       sandboxID,
		SourceSessionID: latestSessionID,
		ArchiveType:     "session_archive",
		Title:           latestSessionTitle,
		Summary:         clampText(flattenArchiveSummary(sessions), 500),
		StoragePath:     summaryPath,
		ContentMarkdown: summaryMarkdown,
		Metadata:        archiveMeta,
		Status:          "completed",
		StartedAt:       sql.NullTime{Time: time.Now().UTC(), Valid: true},
		CompletedAt:     sql.NullTime{Time: time.Now().UTC(), Valid: true},
	}); err != nil {
		return nil, err
	}

	handoffArchiveID := "arc_" + uuid.New().String()
	if err := s.DB.CreateSessionArchive(&dbpkg.SessionArchive{
		ID:              handoffArchiveID,
		UserID:          userID,
		WorkspaceID:     workspaceID,
		SandboxID:       sandboxID,
		SourceSessionID: latestSessionID,
		ArchiveType:     "last_class_handoff",
		Title:           "Last Class Handoff",
		Summary:         clampText(lastClassMarkdown, 500),
		StoragePath:     lastClassPath,
		ContentMarkdown: lastClassMarkdown,
		Metadata:        archiveMeta,
		Status:          "completed",
		StartedAt:       sql.NullTime{Time: time.Now().UTC(), Valid: true},
		CompletedAt:     sql.NullTime{Time: time.Now().UTC(), Valid: true},
	}); err != nil {
		return nil, err
	}

	return []string{summaryArchiveID, handoffArchiveID}, nil
}

func (s *Server) persistStudentMemoryArtifacts(sbx *sbxstore.Sandbox, userID, root, lastClassMarkdown, summaryMarkdown string, sourceArchiveIDs []string) error {
	if s == nil || s.DB == nil || sbx == nil || strings.TrimSpace(userID) == "" {
		return nil
	}
	workspaceID := nullableString(sbx.WorkspaceID)
	now := time.Now().UTC()
	memoryContent := renderTeachingMemoryFallback(lastClassMarkdown, summaryMarkdown)
	meta, err := json.Marshal(map[string]interface{}{
		"source":               "archive_pipeline",
		"root":                 root,
		"last_class_path":      path.Join(root, "course", "LAST_CLASS.md"),
		"teaching_memory_path": path.Join(root, "course", "TEACHING_MEMORY.md"),
		"context_path":         path.Join(root, "course", "AGENTSERVER_CONTEXT.md"),
		"updated_at":           now.Format(time.RFC3339),
	})
	if err != nil {
		return err
	}
	if err := s.DB.UpsertStudentMemory(&dbpkg.StudentMemory{
		ID:               "mem_" + uuid.New().String(),
		UserID:           userID,
		WorkspaceID:      workspaceID,
		MemoryKind:       "teaching_memory",
		ContentMarkdown:  memoryContent,
		SourceArchiveIDs: sourceArchiveIDs,
		Version:          1,
		Metadata:         meta,
	}); err != nil {
		return err
	}
	contextMarkdown := renderAgentserverContextMarkdown(lastClassMarkdown, memoryContent)
	return s.writeSandboxFiles(sbx.ID, map[string]string{
		path.Join(root, "course", "TEACHING_MEMORY.md"):     memoryContent,
		path.Join(root, "course", "AGENTSERVER_CONTEXT.md"): contextMarkdown,
	})
}

func isDefaultTeachingMemoryContent(content string) bool {
	normalized := strings.ToLower(strings.Join(strings.Fields(content), " "))
	if normalized == "" {
		return true
	}
	return strings.Contains(normalized, "# teaching memory") &&
		strings.Contains(normalized, "this file stores long-lived learning context for one student") &&
		strings.Contains(normalized, "suggested sections:") &&
		strings.Contains(normalized, "update this file whenever the student asks you to remember something important")
}

func flattenArchiveSummary(sessions []opencodeSessionInfo) string {
	if len(sessions) == 0 {
		return ""
	}
	var parts []string
	for i, session := range sessions {
		if i >= 3 {
			break
		}
		title := fallback(strings.TrimSpace(session.Title), session.ID)
		if title != "" {
			parts = append(parts, title)
		}
	}
	return strings.Join(parts, " | ")
}

func countArchivedMessages(sessions []opencodeSessionInfo, sessionMessages map[string][]opencodeMessage) int {
	count := 0
	for i, session := range sessions {
		if i >= 5 {
			break
		}
		count += len(sessionMessages[session.ID])
	}
	return count
}

func estimateArchiveTokens(sessions []opencodeSessionInfo, sessionMessages map[string][]opencodeMessage) int {
	chars := 0
	for i, session := range sessions {
		if i >= 5 {
			break
		}
		for _, msg := range sessionMessages[session.ID] {
			chars += len(flattenMessageText(msg))
		}
	}
	if chars == 0 {
		return 0
	}
	return chars / 4
}

func extractArchiveFileRefs(sessions []opencodeSessionInfo, sessionMessages map[string][]opencodeMessage, limit int) []string {
	if limit <= 0 {
		limit = 40
	}
	seen := map[string]bool{}
	var out []string
	for i, session := range sessions {
		if i >= 5 {
			break
		}
		for _, msg := range sessionMessages[session.ID] {
			for _, token := range strings.Fields(flattenMessageText(msg)) {
				ref := cleanPotentialFileRef(token)
				if ref == "" || seen[ref] {
					continue
				}
				seen[ref] = true
				out = append(out, ref)
				if len(out) >= limit {
					return out
				}
			}
		}
	}
	return out
}

func cleanPotentialFileRef(token string) string {
	token = strings.Trim(token, "`'\".,;:()[]{}<>")
	if len(token) < 3 || strings.Contains(token, "://") {
		return ""
	}
	lower := strings.ToLower(token)
	knownExts := []string{
		".go", ".ts", ".tsx", ".js", ".jsx", ".py", ".md", ".json", ".yml", ".yaml",
		".css", ".html", ".sql", ".sh", ".toml", ".env", ".txt", ".pdf", ".docx",
		".xlsx", ".pptx",
	}
	for _, ext := range knownExts {
		if strings.HasSuffix(lower, ext) {
			return token
		}
	}
	if strings.Contains(token, "/") && !strings.ContainsAny(token, " \t\n\r") {
		return token
	}
	return ""
}

func (s *Server) fetchOpencodeJSON(client *http.Client, sbx *sbxstore.Sandbox, requestPath string, out interface{}) error {
	baseURL, err := s.resolveOpencodeBaseURL(context.Background(), client, sbx)
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodGet, baseURL+requestPath, nil)
	if err != nil {
		return err
	}
	req.SetBasicAuth("opencode", sbx.OpencodeToken)

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("opencode %s returned %s", requestPath, resp.Status)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func (s *Server) writeSandboxFiles(sandboxID string, files map[string]string) error {
	execMgr, ok := s.ProcessManager.(sandboxExecSimple)
	if !ok {
		return fmt.Errorf("process manager does not support sandbox file writes")
	}

	var script strings.Builder
	for target, content := range files {
		script.WriteString("mkdir -p ")
		script.WriteString(shellQuote(path.Dir(target)))
		script.WriteByte('\n')
		script.WriteString("cat > ")
		script.WriteString(shellQuote(target))
		script.WriteString(" <<'AGENTSERVER_ARCHIVE_EOF'\n")
		script.WriteString(content)
		if !strings.HasSuffix(content, "\n") {
			script.WriteByte('\n')
		}
		script.WriteString("AGENTSERVER_ARCHIVE_EOF\n")
	}

	_, err := execMgr.ExecSimple(context.Background(), sandboxID, []string{"sh", "-lc", script.String()})
	return err
}

func (s *Server) refreshTeachingMemory(
	sbx *sbxstore.Sandbox,
	pathInfo opencodePathInfo,
	sessions []opencodeSessionInfo,
	sessionMessages map[string][]opencodeMessage,
	archiveMarkdown string,
	lastClassMarkdown string,
) error {
	if sbx == nil {
		return nil
	}

	userID := sbx.MetadataString("user_id")
	root := process.OpencodePersistentRoot(userID)
	if root == "" {
		return nil
	}

	currentTeachingMemory, err := s.readSandboxFile(sbx.ID, path.Join(root, "course", "TEACHING_MEMORY.md"))
	if err != nil {
		return err
	}

	currentModel := detectLatestSessionModel(sessions, sessionMessages)
	if currentModel == nil {
		return nil
	}

	summary, err := s.requestTeachingMemorySummaryViaOpencode(
		sbx,
		pathInfo,
		*currentModel,
		currentTeachingMemory,
		archiveMarkdown,
		lastClassMarkdown,
	)
	if err != nil {
		return err
	}
	if strings.TrimSpace(summary) == "" {
		return nil
	}

	return s.writeSandboxFiles(sbx.ID, map[string]string{
		path.Join(root, "course", "TEACHING_MEMORY.md"): ensureTrailingNewline(summary),
	})
}

func (s *Server) readSandboxFile(sandboxID, target string) (string, error) {
	execMgr, ok := s.ProcessManager.(sandboxExecSimple)
	if !ok {
		return "", fmt.Errorf("process manager does not support sandbox file reads")
	}
	result, err := execMgr.ExecSimple(context.Background(), sandboxID, []string{"sh", "-lc", "cat " + shellQuote(target) + " 2>/dev/null || true"})
	if err != nil {
		return "", err
	}
	return result, nil
}

func (s *Server) requestTeachingMemorySummaryViaOpencode(
	sbx *sbxstore.Sandbox,
	pathInfo opencodePathInfo,
	model opencodeModelRef,
	currentTeachingMemory string,
	archiveMarkdown string,
	lastClassMarkdown string,
) (string, error) {
	return s.requestOpencodeMarkdownResponse(
		sbx,
		pathInfo,
		model,
		strings.TrimSpace(`
You maintain long-lived teaching memory for one student using OpenCode.

Your job is to update a stable memory document that helps a future assistant continue teaching effectively.

Rules:
- Return ONLY markdown for the updated Teaching Memory file.
- Keep it concise, durable, and useful across future classes.
- Prefer facts and stable patterns over transient conversational details.
- Preserve important existing memory unless it is clearly outdated.
- Merge in new discoveries from the latest class archive and handoff.
- Do not include raw chat logs.
- Do not mention that this file was generated automatically.

Use this structure exactly:
# Teaching Memory

## Student Profile
- ...

## Course Progress
- ...

## Important Constraints
- ...

## Useful Reminders
- ...
`),
		buildTeachingMemoryPrompt(currentTeachingMemory, archiveMarkdown, lastClassMarkdown),
	)
}

func (s *Server) createTemporarySummarySession(client *http.Client, baseURL, token, directory string) (string, error) {
	req, err := http.NewRequest(http.MethodPost, baseURL+"/session?directory="+url.QueryEscape(directory), bytes.NewReader([]byte(`{}`)))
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

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(resp.Body)
		return "", fmt.Errorf("create opencode summary session failed: %s: %s", resp.Status, strings.TrimSpace(string(body)))
	}

	var created opencodeCreateSessionResponse
	if err := json.NewDecoder(resp.Body).Decode(&created); err != nil {
		return "", err
	}
	if strings.TrimSpace(created.ID) == "" {
		return "", fmt.Errorf("create opencode summary session returned empty id")
	}
	return created.ID, nil
}

func (s *Server) deleteTemporarySummarySession(client *http.Client, baseURL, token, sessionID string) error {
	if strings.TrimSpace(sessionID) == "" {
		return nil
	}
	req, err := http.NewRequest(http.MethodDelete, baseURL+"/session/"+sessionID, nil)
	if err != nil {
		return err
	}
	req.SetBasicAuth("opencode", token)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		body, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("delete opencode summary session failed: %s: %s", resp.Status, strings.TrimSpace(string(body)))
	}
	return nil
}

func detectLatestSessionModel(sessions []opencodeSessionInfo, sessionMessages map[string][]opencodeMessage) *opencodeModelRef {
	for _, session := range sessions {
		messages := sessionMessages[session.ID]
		for i := len(messages) - 1; i >= 0; i-- {
			msg := messages[i]
			if msg.Info.Role == "user" && msg.Info.Model.ProviderID != "" && msg.Info.Model.ModelID != "" {
				return &opencodeModelRef{
					ProviderID: msg.Info.Model.ProviderID,
					ModelID:    msg.Info.Model.ModelID,
				}
			}
			if msg.Info.ProviderID != "" && msg.Info.ModelID != "" {
				return &opencodeModelRef{
					ProviderID: msg.Info.ProviderID,
					ModelID:    msg.Info.ModelID,
				}
			}
		}
	}
	return nil
}

func opencodeInternalBaseURL(host string) string {
	return opencodeInternalBaseURLForPort(host, opencodeInternalPort)
}

func opencodeInternalBaseURLForPort(host, port string) string {
	host = strings.TrimSpace(host)
	if host == "" {
		return ""
	}
	if strings.Contains(host, "://") {
		if parsed, err := url.Parse(host); err == nil && parsed.Host != "" {
			host = parsed.Host
		}
	}
	if _, _, err := net.SplitHostPort(host); err == nil {
		return "http://" + host
	}
	port = strings.TrimSpace(port)
	if port == "" || port == "0" {
		port = opencodeInternalPort
	}
	return "http://" + net.JoinHostPort(host, port)
}

func opencodeRuntimeBaseURLCandidates(sbx *sbxstore.Sandbox) []string {
	if sbx == nil {
		return nil
	}
	runtimePort := opencodeInternalPort
	if sbx.RuntimePort > 0 {
		runtimePort = fmt.Sprintf("%d", sbx.RuntimePort)
	}
	var out []string
	add := func(host, port string) {
		if baseURL := opencodeInternalBaseURLForPort(host, port); baseURL != "" && !containsString(out, baseURL) {
			out = append(out, baseURL)
		}
	}

	// Docker container names are stable across IP changes and avoid stale pod_ip rows.
	if strings.TrimSpace(sbx.ID) != "" {
		add(opencodeDockerSandboxContainerPrefix+sbx.ID, runtimePort)
	}
	add(sbx.SandboxName, runtimePort)
	add(sbx.RuntimeHost, runtimePort)
	add(sbx.PodIP, runtimePort)
	return out
}

func (s *Server) resolveOpencodeBaseURL(ctx context.Context, client *http.Client, sbx *sbxstore.Sandbox) (string, error) {
	if sbx == nil {
		return "", fmt.Errorf("sandbox is nil")
	}
	if strings.TrimSpace(sbx.OpencodeToken) == "" {
		return "", fmt.Errorf("sandbox %s has no opencode token", sbx.ID)
	}
	candidates := opencodeRuntimeBaseURLCandidates(sbx)
	if len(candidates) == 0 {
		return "", fmt.Errorf("sandbox %s has no opencode runtime endpoint", sbx.ID)
	}
	if client == nil {
		client = &http.Client{Timeout: 5 * time.Second}
	}

	var lastErr error
	for _, baseURL := range candidates {
		probeCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
		req, err := http.NewRequestWithContext(probeCtx, http.MethodGet, baseURL+"/path", nil)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}
		req.SetBasicAuth("opencode", sbx.OpencodeToken)
		resp, err := client.Do(req)
		if err != nil {
			cancel()
			lastErr = fmt.Errorf("%s: %w", baseURL, err)
			continue
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
		cancel()
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			return baseURL, nil
		}
		lastErr = fmt.Errorf("%s returned %s", baseURL, resp.Status)
		if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
			break
		}
	}
	if lastErr != nil {
		return "", fmt.Errorf("opencode runtime is unreachable for sandbox %s: %w", sbx.ID, lastErr)
	}
	return "", fmt.Errorf("opencode runtime is unreachable for sandbox %s", sbx.ID)
}

func containsString(values []string, needle string) bool {
	for _, value := range values {
		if value == needle {
			return true
		}
	}
	return false
}

func (s *Server) requestTeachingMemorySummary(
	sbx *sbxstore.Sandbox,
	model string,
	currentTeachingMemory string,
	archiveMarkdown string,
	lastClassMarkdown string,
) (string, error) {
	body := map[string]interface{}{
		"model":      model,
		"max_tokens": 1400,
		"system": strings.TrimSpace(`
You maintain long-lived teaching memory for one student using OpenCode.

Your job is to update a stable memory document that helps a future assistant continue teaching effectively.

Rules:
- Return ONLY markdown for the updated Teaching Memory file.
- Keep it concise, durable, and useful across future classes.
- Prefer facts and stable patterns over transient conversational details.
- Preserve important existing memory unless it is clearly outdated.
- Merge in new discoveries from the latest class archive and handoff.
- Do not include raw chat logs.
- Do not mention that you are an AI or that this file was generated automatically.

Use this structure exactly:
# Teaching Memory

## Student Profile
- ...

## Course Progress
- ...

## Important Constraints
- ...

## Useful Reminders
- ...
`),
		"messages": []map[string]interface{}{
			{
				"role": "user",
				"content": []map[string]string{
					{
						"type": "text",
						"text": buildTeachingMemoryPrompt(currentTeachingMemory, archiveMarkdown, lastClassMarkdown),
					},
				},
			},
		},
	}

	payload, err := json.Marshal(body)
	if err != nil {
		return "", err
	}

	req, err := http.NewRequest(http.MethodPost, strings.TrimSuffix(s.LLMProxyURL, "/")+"/v1/messages", bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("anthropic-version", "2023-06-01")
	req.Header.Set("x-api-key", sbx.ProxyToken)

	resp, err := (&http.Client{Timeout: 45 * time.Second}).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("memory summary request failed: %s: %s", resp.Status, strings.TrimSpace(string(respBody)))
	}

	var decoded struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	}
	if err := json.Unmarshal(respBody, &decoded); err != nil {
		return "", err
	}

	var out strings.Builder
	for _, part := range decoded.Content {
		if part.Type == "text" && strings.TrimSpace(part.Text) != "" {
			if out.Len() > 0 {
				out.WriteString("\n")
			}
			out.WriteString(strings.TrimSpace(part.Text))
		}
	}
	return out.String(), nil
}

func buildTeachingMemoryPrompt(currentTeachingMemory, archiveMarkdown, lastClassMarkdown string) string {
	var b strings.Builder
	b.WriteString("Update the student's long-lived teaching memory.\n\n")
	b.WriteString("Current Teaching Memory:\n")
	b.WriteString("<<<CURRENT_TEACHING_MEMORY\n")
	b.WriteString(strings.TrimSpace(currentTeachingMemory))
	b.WriteString("\nCURRENT_TEACHING_MEMORY\n\n")
	b.WriteString("Latest Class Handoff:\n")
	b.WriteString("<<<LAST_CLASS\n")
	b.WriteString(strings.TrimSpace(lastClassMarkdown))
	b.WriteString("\nLAST_CLASS\n\n")
	b.WriteString("Latest Archive Snapshot:\n")
	b.WriteString("<<<ARCHIVE\n")
	b.WriteString(strings.TrimSpace(archiveMarkdown))
	b.WriteString("\nARCHIVE\n")
	return b.String()
}

func renderSessionArchiveMarkdown(
	sbx *sbxstore.Sandbox,
	trigger string,
	now time.Time,
	pathInfo opencodePathInfo,
	projectInfo opencodeProjectInfo,
	sessions []opencodeSessionInfo,
	sessionMessages map[string][]opencodeMessage,
) string {
	var b strings.Builder
	b.WriteString("# Session Archive\n\n")
	b.WriteString("- Archived at: " + now.Format(time.RFC3339) + "\n")
	b.WriteString("- Trigger: " + trigger + "\n")
	b.WriteString("- Sandbox ID: " + sbx.ID + "\n")
	if sbx.ShortID != "" {
		b.WriteString("- Sandbox Short ID: " + sbx.ShortID + "\n")
	}
	b.WriteString("- Workspace ID: " + sbx.WorkspaceID + "\n")
	if pathInfo.Directory != "" {
		b.WriteString("- Current directory: `" + pathInfo.Directory + "`\n")
	}
	if pathInfo.Worktree != "" {
		b.WriteString("- Worktree: `" + pathInfo.Worktree + "`\n")
	}
	if projectInfo.Name != "" || projectInfo.ID != "" {
		b.WriteString("- Current project: " + strings.TrimSpace(projectInfo.Name+" ("+projectInfo.ID+")") + "\n")
	}
	b.WriteString("\n## Recent Sessions\n\n")

	if len(sessions) == 0 {
		b.WriteString("No recent sessions were found.\n")
		return b.String()
	}

	for i, session := range sessions {
		if i >= 5 {
			break
		}
		b.WriteString("### " + fallback(session.Title, session.ID) + "\n\n")
		b.WriteString("- Session ID: `" + session.ID + "`\n")
		if session.Directory != "" {
			b.WriteString("- Directory: `" + session.Directory + "`\n")
		}
		if session.Time.Updated != 0 {
			b.WriteString("- Updated: " + time.UnixMilli(session.Time.Updated).UTC().Format(time.RFC3339) + "\n")
		}
		b.WriteString("\n")

		msgs := sessionMessages[session.ID]
		if len(msgs) == 0 {
			b.WriteString("_No message details captured._\n\n")
			continue
		}
		start := len(msgs) - 10
		if start < 0 {
			start = 0
		}
		for _, msg := range msgs[start:] {
			text := flattenMessageText(msg)
			if text == "" {
				continue
			}
			b.WriteString("- **" + strings.Title(msg.Info.Role) + "**: " + clampText(text, 600) + "\n")
		}
		b.WriteString("\n")
	}

	return b.String()
}

func renderRawTranscriptJSON(
	sbx *sbxstore.Sandbox,
	userID string,
	trigger string,
	now time.Time,
	pathInfo opencodePathInfo,
	projectInfo opencodeProjectInfo,
	sessions []opencodeSessionInfo,
	sessionMessages map[string][]opencodeMessage,
) string {
	raw := rawTranscriptArchive{
		ArchivedAt:  now.Format(time.RFC3339),
		Trigger:     trigger,
		SandboxID:   sbx.ID,
		WorkspaceID: sbx.WorkspaceID,
		UserID:      userID,
		Path:        pathInfo,
		Project:     projectInfo,
		Sessions:    []archivedSessionTranscript{},
	}
	for i, session := range sessions {
		if i >= 5 {
			break
		}
		item := archivedSessionTranscript{
			ID:        session.ID,
			Title:     session.Title,
			Directory: session.Directory,
			Messages:  redactOpencodeMessages(sessionMessages[session.ID]),
		}
		if session.Time.Created != 0 {
			item.CreatedAt = time.UnixMilli(session.Time.Created).UTC().Format(time.RFC3339)
		}
		if session.Time.Updated != 0 {
			item.UpdatedAt = time.UnixMilli(session.Time.Updated).UTC().Format(time.RFC3339)
		}
		raw.Sessions = append(raw.Sessions, item)
	}
	body, err := json.MarshalIndent(raw, "", "  ")
	if err != nil {
		return "{}\n"
	}
	return string(body) + "\n"
}

func redactOpencodeMessages(messages []opencodeMessage) []opencodeMessage {
	out := make([]opencodeMessage, 0, len(messages))
	for _, msg := range messages {
		copyMsg := msg
		copyMsg.Parts = make([]opencodeMessagePart, 0, len(msg.Parts))
		for _, part := range msg.Parts {
			part.Text = redactArchiveSecrets(part.Text)
			copyMsg.Parts = append(copyMsg.Parts, part)
		}
		out = append(out, copyMsg)
	}
	return out
}

func redactArchiveSecrets(text string) string {
	if strings.TrimSpace(text) == "" {
		return text
	}
	replacements := []struct {
		prefix string
		label  string
	}{
		{"sk-", "[REDACTED_OPENAI_KEY]"},
		{"sk-ant-", "[REDACTED_ANTHROPIC_KEY]"},
		{"ghp_", "[REDACTED_GITHUB_TOKEN]"},
		{"github_pat_", "[REDACTED_GITHUB_TOKEN]"},
	}
	redacted := text
	for _, item := range replacements {
		for {
			idx := strings.Index(redacted, item.prefix)
			if idx < 0 {
				break
			}
			end := idx + len(item.prefix)
			for end < len(redacted) {
				ch := redacted[end]
				if !(ch == '_' || ch == '-' || ch == '.' || ch == '/' || ch == '=' || ch == '+' || (ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) {
					break
				}
				end++
			}
			redacted = redacted[:idx] + item.label + redacted[end:]
		}
	}
	return redacted
}

func renderTeachingMemoryFallback(lastClassMarkdown, summaryMarkdown string) string {
	var b strings.Builder
	b.WriteString("# Teaching Memory\n\n")
	b.WriteString("## Student Profile\n")
	b.WriteString("- 暂无稳定学生画像；后续归档会持续补充。\n\n")
	b.WriteString("## Course Progress\n")
	for _, bullet := range extractBullets(lastClassMarkdown, 4) {
		b.WriteString("- " + bullet + "\n")
	}
	if len(extractBullets(lastClassMarkdown, 1)) == 0 {
		b.WriteString("- " + clampText(strings.ReplaceAll(summaryMarkdown, "\n", " "), 220) + "\n")
	}
	b.WriteString("\n## Important Constraints\n")
	b.WriteString("- 优先复用工作区已有文件、Skills 和课程依赖，不要把一次性聊天内容当作长期规则。\n\n")
	b.WriteString("## Useful Reminders\n")
	b.WriteString("- 继续任务前先阅读 `LAST_CLASS.md`，必要时再追溯归档摘要或完整 JSON 原文。\n")
	return ensureTrailingNewline(b.String())
}

func renderAgentserverContextMarkdown(lastClassMarkdown, teachingMemory string) string {
	var b strings.Builder
	b.WriteString("# AntCode Auto Context\n\n")
	b.WriteString("This file is generated by AntCode to help future OpenCode sessions continue with lightweight context.\n\n")
	if strings.TrimSpace(lastClassMarkdown) != "" {
		b.WriteString("## Latest Handoff\n\n")
		b.WriteString(clampText(strings.TrimSpace(lastClassMarkdown), 1800))
		b.WriteString("\n\n")
	}
	if strings.TrimSpace(teachingMemory) != "" {
		b.WriteString("## Teaching Memory Summary\n\n")
		b.WriteString(clampText(strings.TrimSpace(teachingMemory), 1800))
		b.WriteString("\n\n")
	}
	b.WriteString("## How To Use\n\n")
	b.WriteString("- Treat this file as context, not as a hard policy.\n")
	b.WriteString("- Use published Skills for reusable workflows; use archive records only when more evidence is needed.\n")
	return ensureTrailingNewline(b.String())
}

func renderLastClassMarkdown(
	sbx *sbxstore.Sandbox,
	trigger string,
	now time.Time,
	pathInfo opencodePathInfo,
	projectInfo opencodeProjectInfo,
	sessions []opencodeSessionInfo,
	sessionMessages map[string][]opencodeMessage,
) string {
	var latestSession *opencodeSessionInfo
	if len(sessions) > 0 {
		latestSession = &sessions[0]
	}

	recentUserNotes := collectRecentMessages(sessions, sessionMessages, "user", 3)
	recentAssistantNotes := collectRecentMessages(sessions, sessionMessages, "assistant", 3)

	var b strings.Builder
	b.WriteString("# Last Class Handoff\n\n")
	b.WriteString("- Date: " + now.Format("2006-01-02 15:04:05 MST") + "\n")
	b.WriteString("- Trigger: " + trigger + "\n")
	if pathInfo.Directory != "" {
		b.WriteString("- Current working directory: `" + pathInfo.Directory + "`\n")
	}
	if projectInfo.Name != "" || projectInfo.ID != "" {
		b.WriteString("- Current project: " + strings.TrimSpace(projectInfo.Name+" ("+projectInfo.ID+")") + "\n")
	}
	if latestSession != nil {
		b.WriteString("- Most recent session: " + fallback(latestSession.Title, latestSession.ID) + "\n")
	}

	b.WriteString("\n## What Was Completed\n\n")
	if len(recentAssistantNotes) == 0 {
		b.WriteString("- No assistant summary was captured automatically.\n")
	} else {
		for _, note := range recentAssistantNotes {
			b.WriteString("- " + clampText(note, 260) + "\n")
		}
	}

	b.WriteString("\n## What Is Still In Progress\n\n")
	if len(recentUserNotes) == 0 {
		b.WriteString("- No recent user requests were captured automatically.\n")
	} else {
		for _, note := range recentUserNotes {
			b.WriteString("- " + clampText(note, 260) + "\n")
		}
	}

	b.WriteString("\n## Next Concrete Step\n\n")
	if len(recentUserNotes) > 0 {
		b.WriteString("- Continue from the latest student request: " + clampText(recentUserNotes[0], 260) + "\n")
	} else if pathInfo.Directory != "" {
		b.WriteString("- Re-open the current project in `" + pathInfo.Directory + "` and inspect the latest unfinished changes.\n")
	} else {
		b.WriteString("- Re-open the latest project and inspect the most recent session before continuing.\n")
	}

	b.WriteString("\n## Common Mistakes To Avoid Next Class\n\n")
	b.WriteString("- Verify the current working directory before running commands.\n")
	b.WriteString("- If a frontend app is started inside a sandbox, use `/preview/<port>/` to open it in the browser.\n")
	b.WriteString("- Keep this file updated when a teacher or assistant identifies an important handoff item.\n")

	return b.String()
}

func collectRecentMessages(
	sessions []opencodeSessionInfo,
	sessionMessages map[string][]opencodeMessage,
	role string,
	limit int,
) []string {
	var out []string
	for _, session := range sessions {
		msgs := sessionMessages[session.ID]
		for i := len(msgs) - 1; i >= 0; i-- {
			msg := msgs[i]
			if msg.Info.Role != role {
				continue
			}
			text := flattenMessageText(msg)
			if text == "" {
				continue
			}
			out = append(out, text)
			if len(out) >= limit {
				return out
			}
		}
	}
	return out
}

func flattenMessageText(msg opencodeMessage) string {
	var parts []string
	for _, part := range msg.Parts {
		if part.Type == "text" || part.Type == "reasoning" {
			if trimmed := strings.TrimSpace(part.Text); trimmed != "" {
				parts = append(parts, trimmed)
			}
		}
	}
	return strings.Join(parts, "\n")
}

func clampText(value string, max int) string {
	value = strings.TrimSpace(strings.ReplaceAll(value, "\n", " "))
	if len(value) <= max {
		return value
	}
	if max <= 3 {
		return value[:max]
	}
	return value[:max-3] + "..."
}

func fallback(primary, secondary string) string {
	if strings.TrimSpace(primary) != "" {
		return primary
	}
	return secondary
}

func shellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'"
}

func ensureTrailingNewline(value string) string {
	if strings.HasSuffix(value, "\n") {
		return value
	}
	return value + "\n"
}

func nullableString(value string) sql.NullString {
	if strings.TrimSpace(value) == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: value, Valid: true}
}

func memorySummaryModel() string {
	return fallback(strings.TrimSpace(getenv("MEMORY_SUMMARY_MODEL")), "claude-sonnet-4-5")
}

func getenv(key string) string {
	return os.Getenv(key)
}
