package server

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"

	dbpkg "github.com/agentserver/agentserver/internal/db"
)

const skillExtractJobType = "skill_extract"

type skillJobPayload struct {
	Trigger         string            `json:"trigger"`
	SourceJobID     string            `json:"source_job_id,omitempty"`
	SourceSandboxID string            `json:"source_sandbox_id,omitempty"`
	Directory       string            `json:"directory,omitempty"`
	Model           *opencodeModelRef `json:"model,omitempty"`
}

type SkillJobWorker struct {
	server   *Server
	interval time.Duration
	stop     chan struct{}
}

func NewSkillJobWorker(server *Server, interval time.Duration) *SkillJobWorker {
	if interval <= 0 {
		interval = 4 * time.Second
	}
	return &SkillJobWorker{
		server:   server,
		interval: interval,
		stop:     make(chan struct{}),
	}
}

func (w *SkillJobWorker) Start() {
	go w.loop()
}

func (w *SkillJobWorker) Stop() {
	close(w.stop)
}

func (w *SkillJobWorker) loop() {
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

func (w *SkillJobWorker) runOnce() {
	if w == nil || w.server == nil || w.server.DB == nil {
		return
	}

	job, err := w.server.DB.ClaimNextArchiveJob(skillExtractJobType)
	if err != nil {
		log.Printf("skill worker: failed to claim job: %v", err)
		return
	}
	if job == nil {
		return
	}

	result, err := w.server.processSkillExtractJob(job)
	if err != nil {
		if w.server.retryArchiveJob(job, err, result, maxSkillJobAttempts) {
			return
		}
		_ = w.server.DB.UpdateArchiveJobStatus(job.ID, "failed", err.Error(), result)
		log.Printf("skill worker: job %s failed permanently: %v", job.ID, err)
		return
	}
	if err := w.server.DB.UpdateArchiveJobStatus(job.ID, "completed", "", result); err != nil {
		log.Printf("skill worker: failed to mark job %s completed: %v", job.ID, err)
	}
}

func (s *Server) enqueueSkillExtractJob(userID string, workspaceID string, trigger string, sourceJobID string, sourceSandboxID string, directory string, model *opencodeModelRef) (string, error) {
	if s == nil || s.DB == nil || strings.TrimSpace(userID) == "" {
		return "", nil
	}

	payload, err := json.Marshal(skillJobPayload{
		Trigger:         trigger,
		SourceJobID:     sourceJobID,
		SourceSandboxID: sourceSandboxID,
		Directory:       directory,
		Model:           model,
	})
	if err != nil {
		return "", err
	}

	jobID := "ajob_" + uuid.New().String()
	if err := s.DB.CreateArchiveJob(&dbpkg.ArchiveJob{
		ID:          jobID,
		UserID:      userID,
		WorkspaceID: nullableString(workspaceID),
		JobType:     skillExtractJobType,
		Status:      "pending",
		Priority:    5,
		Payload:     payload,
	}); err != nil {
		return "", err
	}
	return jobID, nil
}

func (s *Server) processSkillExtractJob(job *dbpkg.ArchiveJob) (json.RawMessage, error) {
	if s == nil || s.DB == nil || job == nil {
		return json.RawMessage(`{}`), nil
	}
	if strings.TrimSpace(job.UserID) == "" {
		return json.RawMessage(`{}`), fmt.Errorf("skill extract job %s missing user_id", job.ID)
	}

	var payload skillJobPayload
	if len(job.Payload) > 0 {
		if err := json.Unmarshal(job.Payload, &payload); err != nil {
			return json.RawMessage(`{}`), fmt.Errorf("decode skill job payload: %w", err)
		}
	}

	archives, err := s.DB.ListSessionArchivesByUser(job.UserID, 12)
	if err != nil {
		return json.RawMessage(`{}`), err
	}

	var workspaceID *string
	if job.WorkspaceID.Valid && strings.TrimSpace(job.WorkspaceID.String) != "" {
		workspaceID = &job.WorkspaceID.String
	}
	teachingMemory, err := s.DB.GetStudentMemory(job.UserID, workspaceID, "teaching_memory")
	if err != nil {
		return json.RawMessage(`{}`), err
	}

	recentArchives := recentSessionArchivesForSkill(archives, job.WorkspaceID)
	if len(recentArchives) == 0 {
		return json.RawMessage(`{}`), nil
	}

	resolvedModel, resolvedDirectory := resolveSkillExtractionContext(payload, recentArchives)
	generationMode := "template_fallback"
	title := buildSkillCandidateTitle(recentArchives)
	content := renderSkillCandidateMarkdown(job, payload, teachingMemory, recentArchives)
	summary := buildSkillCandidateSummary(recentArchives, teachingMemory)
	if generated, err := s.generateSkillCandidateFromOpencode(job, payload, teachingMemory, recentArchives); err != nil {
		log.Printf("skill worker: opencode generation unavailable for job %s: %v", job.ID, err)
	} else if generated != nil {
		generationMode = "opencode"
		title = generated.Title
		summary = generated.Summary
		content = generated.ContentMarkdown
	}
	sourceArchiveIDs := make([]string, 0, len(recentArchives))
	for _, archive := range recentArchives {
		sourceArchiveIDs = append(sourceArchiveIDs, archive.ID)
	}

	generatedAt := time.Now().UTC()
	meta, err := buildSkillCandidateMetadata(job, payload, teachingMemory, recentArchives, generationMode, resolvedModel, resolvedDirectory, generatedAt)
	if err != nil {
		return json.RawMessage(`{}`), err
	}

	candidateID := "skill_" + uuid.New().String()
	confidence := math.Min(0.35+0.1*float64(len(recentArchives)), 0.85)
	if err := s.DB.CreateSkillCandidate(&dbpkg.SkillCandidate{
		ID:               candidateID,
		UserID:           job.UserID,
		WorkspaceID:      job.WorkspaceID,
		Title:            title,
		Summary:          summary,
		ContentMarkdown:  content,
		SourceArchiveIDs: sourceArchiveIDs,
		ConfidenceScore:  confidence,
		Status:           "candidate",
		Metadata:         meta,
	}); err != nil {
		return json.RawMessage(`{}`), err
	}

	autoPromotion := evaluateSkillAutoPromotion(recentArchives, teachingMemory, content, confidence)
	promotedSkillID := ""
	if autoPromotion.Promote {
		duplicate, duplicateReason, err := s.hasAutoPromotedSkillForArchives(job.UserID, stringFromNull(job.WorkspaceID), sourceArchiveIDs)
		if err != nil {
			log.Printf("skill worker: duplicate check failed for candidate %s: %v", candidateID, err)
		} else if duplicate {
			autoPromotion.Promote = false
			autoPromotion.Reason = duplicateReason
		} else {
			promoted, err := s.promoteSkillCandidateToPersonalSkill(
				job,
				payload,
				candidateID,
				title,
				summary,
				content,
				meta,
				sourceArchiveIDs,
				autoPromotion,
				generatedAt,
			)
			if err != nil {
				log.Printf("skill worker: auto promotion failed for candidate %s: %v", candidateID, err)
				autoPromotion.Promote = false
				autoPromotion.Reason = "auto promotion failed: " + err.Error()
			} else if promoted != nil {
				promotedSkillID = promoted.ID
			}
		}
	}

	result, err := json.Marshal(map[string]interface{}{
		"skill_candidate_id": candidateID,
		"promoted_skill_id":  promotedSkillID,
		"archive_count":      len(recentArchives),
		"trigger":            payload.Trigger,
		"generated_at":       generatedAt.Format(time.RFC3339),
		"generation_mode":    generationMode,
		"source_model":       marshalableModelRef(resolvedModel),
		"source_directory":   resolvedDirectory,
		"auto_promotion": map[string]interface{}{
			"promoted": promotedSkillID != "",
			"score":    autoPromotion.Score,
			"reason":   autoPromotion.Reason,
			"signals":  autoPromotion.Signals,
		},
	})
	if err != nil {
		return json.RawMessage(`{}`), nil
	}
	return result, nil
}

func buildSkillCandidateMetadata(
	job *dbpkg.ArchiveJob,
	payload skillJobPayload,
	memory *dbpkg.StudentMemory,
	archives []*dbpkg.SessionArchive,
	generationMode string,
	model *opencodeModelRef,
	directory string,
	generatedAt time.Time,
) (json.RawMessage, error) {
	meta := map[string]interface{}{
		"job_id":            job.ID,
		"trigger":           payload.Trigger,
		"source_job_id":     payload.SourceJobID,
		"source_sandbox_id": strings.TrimSpace(payload.SourceSandboxID),
		"archive_count":     len(archives),
		"generated_at":      generatedAt.Format(time.RFC3339),
		"workspace_scoped":  job.WorkspaceID.Valid,
		"generation_mode":   fallback(strings.TrimSpace(generationMode), "template_fallback"),
		"source_model":      marshalableModelRef(model),
		"source_directory":  strings.TrimSpace(directory),
		"source_archive_ids": func() []string {
			out := make([]string, 0, len(archives))
			for _, archive := range archives {
				if archive != nil && strings.TrimSpace(archive.ID) != "" {
					out = append(out, archive.ID)
				}
			}
			return out
		}(),
	}

	if memory != nil {
		meta["teaching_memory"] = map[string]interface{}{
			"id":                 memory.ID,
			"memory_kind":        memory.MemoryKind,
			"version":            memory.Version,
			"source_archive_ids": memory.SourceArchiveIDs,
			"updated_at":         memory.UpdatedAt.UTC().Format(time.RFC3339),
		}
	}

	return json.Marshal(meta)
}

type skillAutoPromotionDecision struct {
	Promote bool
	Score   float64
	Reason  string
	Signals []string
}

func evaluateSkillAutoPromotion(archives []*dbpkg.SessionArchive, memory *dbpkg.StudentMemory, content string, confidence float64) skillAutoPromotionDecision {
	decision := skillAutoPromotionDecision{Score: confidence}
	if len(archives) == 0 {
		decision.Reason = "no completed session archive"
		return decision
	}

	decision.Score += 0.12
	decision.Signals = append(decision.Signals, "completed_archive")
	if len(archives) >= 2 {
		decision.Score += 0.08
		decision.Signals = append(decision.Signals, "repeated_or_continuing_context")
	}

	combined := strings.ToLower(content)
	for _, archive := range archives {
		if archive == nil {
			continue
		}
		combined += "\n" + strings.ToLower(archive.Title) + "\n" + strings.ToLower(archive.Summary) + "\n" + strings.ToLower(archive.ContentMarkdown)
		meta := archiveMetadataMap(archive)
		messageCount := autoSkillIntFromMetadata(meta, "message_count")
		if messageCount >= 8 {
			decision.Score += 0.14
			decision.Signals = append(decision.Signals, "long_dialogue")
			break
		}
	}

	if containsAnySkillKeyword(combined) {
		decision.Score += 0.22
		decision.Signals = append(decision.Signals, "development_workflow")
	}
	if len(strings.TrimSpace(content)) >= 1800 {
		decision.Score += 0.10
		decision.Signals = append(decision.Signals, "substantial_skill_content")
	}
	if len(strings.TrimSpace(content)) >= 4200 {
		decision.Score += 0.06
		decision.Signals = append(decision.Signals, "rich_skill_content")
	}
	if archiveEvidenceHasTouchedFiles(archives, 2) {
		decision.Score += 0.16
		decision.Signals = append(decision.Signals, "multiple_files_touched")
	}
	if archiveEvidenceHasTokenEstimate(archives, 4000) {
		decision.Score += 0.08
		decision.Signals = append(decision.Signals, "large_context")
	}
	if memory != nil && strings.TrimSpace(memory.ContentMarkdown) != "" {
		decision.Score += 0.04
		decision.Signals = append(decision.Signals, "teaching_memory_available")
	}

	if decision.Score >= 0.72 {
		decision.Promote = true
		decision.Reason = "conversation contains reusable development workflow evidence"
		return decision
	}
	decision.Reason = "not enough reusable workflow evidence"
	return decision
}

func containsAnySkillKeyword(text string) bool {
	keywords := []string{
		"??", "??", "??", "??", "??", "??", "??", "??", "??", "???", "??", "??", "??", "docker", "build", "test", "deploy", "frontend", "backend", "api", "database", "migration", "component", "workflow",
	}
	for _, keyword := range keywords {
		if strings.Contains(text, strings.ToLower(keyword)) {
			return true
		}
	}
	return false
}

func archiveMetadataMap(archive *dbpkg.SessionArchive) map[string]interface{} {
	if archive == nil || len(archive.Metadata) == 0 {
		return nil
	}
	var meta map[string]interface{}
	if err := json.Unmarshal(archive.Metadata, &meta); err != nil {
		return nil
	}
	return meta
}

func autoSkillIntFromMetadata(meta map[string]interface{}, key string) int {
	if meta == nil {
		return 0
	}
	switch value := meta[key].(type) {
	case int:
		return value
	case int64:
		return int(value)
	case float64:
		return int(value)
	case json.Number:
		parsed, _ := value.Int64()
		return int(parsed)
	}
	return 0
}

func stringSliceFromMetadata(meta map[string]interface{}, key string) []string {
	if meta == nil {
		return nil
	}
	value, ok := meta[key]
	if !ok || value == nil {
		return nil
	}
	switch typed := value.(type) {
	case []string:
		return typed
	case []interface{}:
		out := make([]string, 0, len(typed))
		for _, item := range typed {
			if text := strings.TrimSpace(asString(item)); text != "" {
				out = append(out, text)
			}
		}
		return out
	}
	return nil
}

func archiveEvidenceHasTouchedFiles(archives []*dbpkg.SessionArchive, minimum int) bool {
	seen := map[string]bool{}
	for _, archive := range archives {
		for _, file := range stringSliceFromMetadata(archiveMetadataMap(archive), "files_touched") {
			seen[file] = true
			if len(seen) >= minimum {
				return true
			}
		}
	}
	return false
}

func archiveEvidenceHasTokenEstimate(archives []*dbpkg.SessionArchive, minimum int) bool {
	for _, archive := range archives {
		if autoSkillIntFromMetadata(archiveMetadataMap(archive), "token_estimate") >= minimum {
			return true
		}
	}
	return false
}

func (s *Server) hasAutoPromotedSkillForArchives(userID, workspaceID string, archiveIDs []string) (bool, string, error) {
	if s == nil || s.DB == nil || len(archiveIDs) == 0 {
		return false, "", nil
	}
	latestArchiveID := strings.TrimSpace(archiveIDs[0])
	if latestArchiveID == "" {
		return false, "", nil
	}
	records, err := s.DB.ListMarketplaceSkills(userID, workspaceID, "", 200)
	if err != nil {
		return false, "", err
	}
	for _, record := range records {
		if record == nil || record.Skill == nil || len(record.Skill.Metadata) == 0 {
			continue
		}
		var meta map[string]interface{}
		if err := json.Unmarshal(record.Skill.Metadata, &meta); err != nil {
			continue
		}
		if strings.TrimSpace(asString(meta["source"])) != "session_auto_distill" {
			continue
		}
		for _, archivedID := range stringSliceFromMetadata(meta, "source_archive_ids") {
			if archivedID == latestArchiveID {
				return true, "latest archive already auto-promoted", nil
			}
		}
	}
	return false, "", nil
}

func (s *Server) promoteSkillCandidateToPersonalSkill(
	job *dbpkg.ArchiveJob,
	payload skillJobPayload,
	candidateID string,
	title string,
	summary string,
	content string,
	candidateMeta json.RawMessage,
	sourceArchiveIDs []string,
	decision skillAutoPromotionDecision,
	promotedAt time.Time,
) (*dbpkg.Skill, error) {
	if s == nil || s.DB == nil || job == nil {
		return nil, nil
	}
	metadata, err := buildAutoPromotedSkillMetadata(candidateMeta, candidateID, payload, sourceArchiveIDs, decision, promotedAt)
	if err != nil {
		return nil, err
	}
	cleanTitle := strings.TrimSpace(strings.TrimPrefix(title, "Skill Candidate: "))
	if cleanTitle == "" {
		cleanTitle = "?????? Skill"
	}
	skill, _, err := s.DB.CreatePersonalSkill(dbpkg.PersonalSkillInput{
		UserID:          job.UserID,
		WorkspaceID:     stringFromNull(job.WorkspaceID),
		SkillKey:        safeSkillPathSegment(cleanTitle, "session-auto-skill"),
		Title:           cleanTitle,
		Summary:         strings.TrimSpace(summary),
		ContentMarkdown: ensureTrailingNewline(content),
		Metadata:        metadata,
		Enabled:         true,
	})
	if err != nil {
		return nil, err
	}
	if skill != nil {
		if err := s.DB.MarkSkillCandidatePromoted(candidateID, skill.ID); err != nil {
			log.Printf("skill worker: failed to mark candidate %s promoted to %s: %v", candidateID, skill.ID, err)
		}
		s.syncSkillsAfterUserMutation(payload.SourceSandboxID, job.UserID, stringFromNull(job.WorkspaceID))
	}
	return skill, nil
}

func buildAutoPromotedSkillMetadata(candidateMeta json.RawMessage, candidateID string, payload skillJobPayload, sourceArchiveIDs []string, decision skillAutoPromotionDecision, promotedAt time.Time) (json.RawMessage, error) {
	meta := map[string]interface{}{}
	if len(candidateMeta) > 0 {
		_ = json.Unmarshal(candidateMeta, &meta)
	}
	meta["source"] = "session_auto_distill"
	meta["tags"] = []string{"????", "????"}
	meta["skill_candidate_id"] = candidateID
	meta["source_archive_ids"] = sourceArchiveIDs
	meta["auto_promoted_at"] = promotedAt.UTC().Format(time.RFC3339)
	meta["auto_promotion_score"] = decision.Score
	meta["auto_promotion_reason"] = decision.Reason
	meta["auto_promotion_signals"] = decision.Signals
	if strings.TrimSpace(payload.Trigger) != "" {
		meta["auto_promotion_trigger"] = payload.Trigger
	}
	return json.Marshal(meta)
}

func marshalableModelRef(model *opencodeModelRef) interface{} {
	if model == nil {
		return nil
	}
	providerID := strings.TrimSpace(model.ProviderID)
	modelID := strings.TrimSpace(model.ModelID)
	if providerID == "" || modelID == "" {
		return nil
	}
	return map[string]string{
		"provider_id": providerID,
		"model_id":    modelID,
	}
}

func (s *Server) generateSkillCandidateFromOpencode(
	job *dbpkg.ArchiveJob,
	payload skillJobPayload,
	memory *dbpkg.StudentMemory,
	archives []*dbpkg.SessionArchive,
) (*generatedSkillCandidate, error) {
	model, directory := resolveSkillExtractionContext(payload, archives)
	if model == nil {
		return nil, fmt.Errorf("no archived opencode model available")
	}
	if strings.TrimSpace(payload.SourceSandboxID) == "" {
		return nil, fmt.Errorf("missing source sandbox id")
	}

	sbx, ok := s.Sandboxes.Get(payload.SourceSandboxID)
	if !ok || sbx == nil {
		return nil, fmt.Errorf("sandbox %s not found", payload.SourceSandboxID)
	}
	if sbx.PodIP == "" || strings.TrimSpace(sbx.OpencodeToken) == "" {
		return nil, fmt.Errorf("sandbox %s is not ready for opencode generation", payload.SourceSandboxID)
	}

	candidate, err := s.requestSkillCandidateViaOpencode(
		sbx,
		opencodePathInfo{Directory: directory},
		*model,
		memory,
		archives,
	)
	if err != nil {
		return nil, fmt.Errorf("job %s opencode skill generation failed: %w", job.ID, err)
	}
	return candidate, nil
}

func resolveSkillExtractionContext(payload skillJobPayload, archives []*dbpkg.SessionArchive) (*opencodeModelRef, string) {
	if payload.Model != nil && strings.TrimSpace(payload.Model.ProviderID) != "" && strings.TrimSpace(payload.Model.ModelID) != "" {
		return payload.Model, strings.TrimSpace(payload.Directory)
	}
	for _, archive := range archives {
		model, directory := extractOpencodeContextFromArchive(archive)
		if model != nil {
			if strings.TrimSpace(payload.Directory) != "" {
				directory = payload.Directory
			}
			return model, directory
		}
	}
	return nil, strings.TrimSpace(payload.Directory)
}

func extractOpencodeContextFromArchive(archive *dbpkg.SessionArchive) (*opencodeModelRef, string) {
	if archive == nil || len(archive.Metadata) == 0 {
		return nil, ""
	}
	var meta struct {
		CurrentDirectory string            `json:"current_directory"`
		LatestModel      *opencodeModelRef `json:"latest_model"`
	}
	if err := json.Unmarshal(archive.Metadata, &meta); err != nil {
		return nil, ""
	}
	if meta.LatestModel == nil {
		return nil, strings.TrimSpace(meta.CurrentDirectory)
	}
	if strings.TrimSpace(meta.LatestModel.ProviderID) == "" || strings.TrimSpace(meta.LatestModel.ModelID) == "" {
		return nil, strings.TrimSpace(meta.CurrentDirectory)
	}
	return meta.LatestModel, strings.TrimSpace(meta.CurrentDirectory)
}

func recentSessionArchivesForSkill(all []*dbpkg.SessionArchive, workspaceID sql.NullString) []*dbpkg.SessionArchive {
	var out []*dbpkg.SessionArchive
	for _, archive := range all {
		if archive == nil || archive.ArchiveType != "session_archive" || archive.Status != "completed" {
			continue
		}
		if workspaceID.Valid {
			if !archive.WorkspaceID.Valid || archive.WorkspaceID.String != workspaceID.String {
				continue
			}
		}
		out = append(out, archive)
		if len(out) >= 3 {
			break
		}
	}
	return out
}

func buildSkillCandidateTitle(archives []*dbpkg.SessionArchive) string {
	if len(archives) == 0 {
		return "Teaching Continuity Skill"
	}
	base := strings.TrimSpace(archives[0].Title)
	if base == "" {
		base = "Teaching Continuity"
	}
	return "Skill Candidate: " + clampText(base, 80)
}

func buildSkillCandidateSummary(archives []*dbpkg.SessionArchive, memory *dbpkg.StudentMemory) string {
	var pieces []string
	for _, archive := range archives {
		if archive == nil {
			continue
		}
		if text := strings.TrimSpace(archive.Summary); text != "" {
			pieces = append(pieces, clampText(text, 120))
		} else if title := strings.TrimSpace(archive.Title); title != "" {
			pieces = append(pieces, clampText(title, 120))
		}
		if len(pieces) >= 2 {
			break
		}
	}
	if memory != nil && strings.TrimSpace(memory.ContentMarkdown) != "" {
		pieces = append(pieces, clampText(firstBulletOrLine(memory.ContentMarkdown), 120))
	}
	if len(pieces) == 0 {
		return "Derived from recent archived teaching sessions."
	}
	return strings.Join(pieces, " | ")
}

func renderSkillCandidateMarkdown(job *dbpkg.ArchiveJob, payload skillJobPayload, memory *dbpkg.StudentMemory, archives []*dbpkg.SessionArchive) string {
	title := buildSkillCandidateTitle(archives)
	summary := buildSkillCandidateSummary(archives, memory)
	var b strings.Builder
	b.WriteString("---\n")
	b.WriteString("name: " + safeSkillPathSegment(title, "teaching-continuity") + "\n")
	b.WriteString("description: Use when a future OpenCode session continues similar student work or repeats this teaching workflow; do not use for one-off factual recall.\n")
	b.WriteString("---\n\n")
	b.WriteString("# " + title + "\n\n")
	b.WriteString("## Summary\n\n")
	b.WriteString(summary + "\n\n")
	b.WriteString("## Trigger\n\n")
	b.WriteString("- Use this skill when the user continues a similar task, asks for the same course workflow, or needs the same teaching pattern.\n")
	b.WriteString("- Do not use this skill merely because a source archive mentions the same file once.\n")
	b.WriteString("\n## Procedure\n\n")
	b.WriteString("- Preserve a reusable teaching pattern from recent OpenCode learning sessions.\n")
	if payload.Trigger != "" {
		b.WriteString("- Original trigger: " + payload.Trigger + "\n")
	}
	b.WriteString("- Start by reading the current workspace state and the latest handoff before making changes.\n")
	b.WriteString("- Prefer durable project files and approved Skills over raw chat history.\n")

	b.WriteString("\n## Inputs\n\n")
	b.WriteString("- Latest `LAST_CLASS.md` handoff.\n")
	b.WriteString("- Current workspace files.\n")
	b.WriteString("- Relevant published Skills and course constraints.\n")

	b.WriteString("\n## Outputs\n\n")
	b.WriteString("- A concrete next step, code/content changes when needed, and a short update suitable for future handoff.\n")

	b.WriteString("\n## Failure Handling\n\n")
	b.WriteString("- If evidence conflicts, ask for clarification or inspect the original archive before proceeding.\n")
	b.WriteString("- If required files are missing, explain the missing context and continue from observable workspace state.\n")

	b.WriteString("\n## Evidence\n\n")
	for _, archive := range archives {
		if archive == nil {
			continue
		}
		line := fallback(strings.TrimSpace(archive.Title), archive.ID)
		if summary := strings.TrimSpace(archive.Summary); summary != "" {
			line += ": " + clampText(summary, 180)
		}
		b.WriteString("- " + line + "\n")
	}

	if memory != nil && strings.TrimSpace(memory.ContentMarkdown) != "" {
		b.WriteString("\n## Long-Term Context\n\n")
		for _, bullet := range extractBullets(memory.ContentMarkdown, 4) {
			b.WriteString("- " + bullet + "\n")
		}
	}

	b.WriteString("\n## Suggested Reuse\n\n")
	b.WriteString("- Reuse this candidate when the student continues similar topics or project tasks.\n")
	b.WriteString("- Prefer concrete examples and continuity from the latest archived session.\n")
	b.WriteString("- Review and tighten this candidate before promoting it to an approved skill.\n")
	return ensureTrailingNewline(b.String())
}

func extractBullets(markdown string, limit int) []string {
	lines := strings.Split(markdown, "\n")
	var out []string
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "- ") {
			out = append(out, strings.TrimSpace(strings.TrimPrefix(line, "- ")))
			if len(out) >= limit {
				return out
			}
		}
	}
	if len(out) == 0 {
		if text := strings.TrimSpace(markdown); text != "" {
			out = append(out, clampText(strings.ReplaceAll(text, "\n", " "), 180))
		}
	}
	return out
}

func firstBulletOrLine(markdown string) string {
	bullets := extractBullets(markdown, 1)
	if len(bullets) > 0 {
		return bullets[0]
	}
	return strings.TrimSpace(markdown)
}
