package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"

	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/agentserver/agentserver/internal/sbxstore"
	"github.com/google/uuid"
)

const runtimeSkillPackageFileSizeLimit = 10 * 1024 * 1024

type skillPackageCopy struct {
	SourceDir string
	TargetDir string
}

type manualSkillBundle struct {
	Name        string
	RelativeDir string
}

func (s *Server) syncPublishedSkillsToSandbox(sbx *sbxstore.Sandbox) error {
	if s == nil || s.DB == nil || sbx == nil {
		return nil
	}
	if sbx.Type != "opencode" || sbx.IsLocal {
		return nil
	}

	userID := strings.TrimSpace(sbx.MetadataString("user_id"))
	if userID == "" {
		return nil
	}

	records, err := s.DB.ListActivePublishedSkillsForSandbox(userID, sbx.WorkspaceID)
	if err != nil {
		return err
	}
	bundles, err := s.loadManualSkillBundles()
	if err != nil {
		return err
	}

	records = dedupePublishedSkills(records)
	skillsDir := process.OpencodeAgentserverSkillsDir(userID)
	manualDir := process.OpencodeManualSkillsDir(userID)
	indexPath := process.OpencodeSkillsIndexPath(userID)
	if skillsDir == "" || indexPath == "" {
		return nil
	}

	files := make(map[string]string, len(records)+1)
	packageCopies := make([]skillPackageCopy, 0)
	files[indexPath] = renderPublishedSkillsIndex(records, skillsDir, manualDir, bundles)
	for _, record := range records {
		if record == nil || record.Skill == nil || record.Publication == nil {
			continue
		}
		segment := safeSkillPathSegment(record.Skill.SkillKey, record.Skill.ID)
		if segment == "" {
			continue
		}
		targetRoot := path.Join(skillsDir, segment)
		if packagePath := s.publishedSkillPackagePath(record, userID); packagePath != "" {
			packageCopies = append(packageCopies, skillPackageCopy{
				SourceDir: packagePath,
				TargetDir: targetRoot,
			})
			continue
		}
		files[path.Join(targetRoot, "SKILL.md")] = renderPublishedSkillMarkdown(record)
	}

	script := buildSkillSyncScript(skillsDir, manualDir, files, packageCopies, bundles)
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	return s.execSkillSyncScript(ctx, sbx, script)
}

func (s *Server) execSkillSyncScript(ctx context.Context, sbx *sbxstore.Sandbox, script string) error {
	if sbx == nil {
		return nil
	}
	command := []string{"sh", "-lc", script}
	if !isLocalSandboxNode(sbx.NodeID) {
		client, err := s.sandboxNodeClient(sbx.NodeID)
		if err != nil {
			return err
		}
		_, err = client.ExecSandbox(ctx, sbx.ID, command)
		return err
	}

	execMgr, ok := s.ProcessManager.(sandboxExecSimple)
	if !ok {
		return fmt.Errorf("process manager does not support sandbox file writes")
	}
	_, err := execMgr.ExecSimple(ctx, sbx.ID, command)
	return err
}

func (s *Server) syncPublishedSkillsToMatchingRunningSandboxes(targetType, targetID string) {
	if s == nil || s.DB == nil || s.Sandboxes == nil {
		return
	}

	var sandboxes []*dbpkg.Sandbox
	var err error
	switch strings.TrimSpace(targetType) {
	case "global":
		sandboxes, err = s.DB.ListAllSandboxes()
	case "workspace":
		sandboxes, err = s.DB.ListSandboxesByWorkspace(strings.TrimSpace(targetID))
	case "user":
		sandboxes, err = s.DB.ListSandboxesByUser(strings.TrimSpace(targetID))
	default:
		return
	}
	if err != nil {
		return
	}

	for _, dbSbx := range sandboxes {
		if dbSbx == nil || dbSbx.Status != sbxstore.StatusRunning {
			continue
		}
		sbx, ok := s.Sandboxes.Get(dbSbx.ID)
		if !ok || sbx == nil {
			continue
		}
		if err := s.syncPublishedSkillsToSandbox(sbx); err != nil {
			log.Printf("failed to sync published skills to sandbox %s: %v", sbx.ID, err)
		}
	}
}

func (s *Server) loadManualSkillBundles() ([]*manualSkillBundle, error) {
	if s == nil || strings.TrimSpace(s.ManualSkillsSourceDir) == "" {
		return nil, nil
	}

	sourceDir := filepath.Clean(strings.TrimSpace(s.ManualSkillsSourceDir))
	info, err := os.Stat(sourceDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, fmt.Errorf("stat manual skills dir: %w", err)
	}
	if !info.IsDir() {
		return nil, nil
	}

	seenNames := map[string]int{}
	var bundles []*manualSkillBundle
	if err := filepath.WalkDir(sourceDir, func(filePath string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		name := entry.Name()
		if entry.IsDir() {
			if name == ".git" || name == "node_modules" || name == "__pycache__" {
				return filepath.SkipDir
			}
			return nil
		}
		if name != "SKILL.md" {
			return nil
		}

		dir := filepath.Dir(filePath)
		content, err := os.ReadFile(filePath)
		if err != nil {
			return fmt.Errorf("read manual skill %s: %w", filePath, err)
		}
		rel, err := filepath.Rel(sourceDir, dir)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		if rel == "." || strings.HasPrefix(rel, "../") || rel == ".." {
			return nil
		}

		bundleName := detectManualSkillName(filepath.Base(dir), string(content))
		if bundleName == "" {
			bundleName = safeSkillPathSegment(filepath.Base(dir), "manual-skill")
		}
		baseName := bundleName
		if count := seenNames[baseName]; count > 0 {
			bundleName = fmt.Sprintf("%s-%d", baseName, count+1)
		}
		seenNames[baseName]++
		bundles = append(bundles, &manualSkillBundle{Name: bundleName, RelativeDir: rel})
		return nil
	}); err != nil {
		return nil, fmt.Errorf("walk manual skills dir: %w", err)
	}

	sort.SliceStable(bundles, func(i, j int) bool {
		return bundles[i].Name < bundles[j].Name
	})
	return bundles, nil
}

func detectManualSkillName(defaultName string, markdown string) string {
	text := strings.ReplaceAll(markdown, "\r\n", "\n")
	if !strings.HasPrefix(text, "---\n") {
		return safeSkillPathSegment(defaultName, "manual-skill")
	}
	parts := strings.SplitN(text, "\n---\n", 2)
	if len(parts) < 2 {
		return safeSkillPathSegment(defaultName, "manual-skill")
	}
	for _, line := range strings.Split(parts[0], "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(strings.ToLower(line), "name:") {
			continue
		}
		value := strings.TrimSpace(strings.TrimPrefix(line, "name:"))
		value = strings.Trim(value, `"'`)
		return safeSkillPathSegment(value, defaultName)
	}
	return safeSkillPathSegment(defaultName, "manual-skill")
}

func dedupePublishedSkills(records []*dbpkg.PublishedSkill) []*dbpkg.PublishedSkill {
	seen := make(map[string]*dbpkg.PublishedSkill, len(records))
	var ordered []*dbpkg.PublishedSkill
	for _, record := range records {
		if record == nil || record.Skill == nil || record.Publication == nil {
			continue
		}
		key := strings.TrimSpace(record.Skill.ID)
		if key == "" {
			key = strings.TrimSpace(record.Skill.SkillKey)
		}
		if key == "" {
			continue
		}
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = record
		ordered = append(ordered, record)
	}
	sort.SliceStable(ordered, func(i, j int) bool {
		return strings.ToLower(ordered[i].Skill.Title) < strings.ToLower(ordered[j].Skill.Title)
	})
	return ordered
}

func buildSkillSyncScript(skillsDir string, manualDir string, files map[string]string, packageCopies []skillPackageCopy, bundles []*manualSkillBundle) string {
	var script strings.Builder
	script.WriteString("set -e\n")
	script.WriteString("rm -rf ")
	script.WriteString(shellQuote(skillsDir))
	script.WriteByte('\n')
	script.WriteString("mkdir -p ")
	script.WriteString(shellQuote(skillsDir))
	script.WriteByte('\n')
	if strings.TrimSpace(manualDir) != "" {
		script.WriteString("mkdir -p ")
		script.WriteString(shellQuote(manualDir))
		script.WriteByte('\n')
	}

	paths := make([]string, 0, len(files))
	for target := range files {
		paths = append(paths, target)
	}
	sort.Strings(paths)

	for _, target := range paths {
		script.WriteString(writeFileScript(target, files[target]))
	}

	for _, item := range packageCopies {
		script.WriteString(copySkillPackageScript(item.SourceDir, item.TargetDir))
	}

	script.WriteString("chown -R 1000:1000 ")
	script.WriteString(shellQuote(skillsDir))
	script.WriteByte(' ')
	for _, target := range paths {
		script.WriteString(shellQuote(target))
		script.WriteByte(' ')
	}
	script.WriteString("2>/dev/null || true\n")
	return script.String()
}

func copySkillPackageScript(sourceDir string, targetDir string) string {
	sourceDir = strings.TrimSpace(sourceDir)
	targetDir = strings.TrimSpace(targetDir)
	if sourceDir == "" || targetDir == "" {
		return ""
	}
	limit := fmt.Sprintf("%d", runtimeSkillPackageFileSizeLimit)
	var script strings.Builder
	script.WriteString("if [ -d ")
	script.WriteString(shellQuote(sourceDir))
	script.WriteString(" ] && [ -f ")
	script.WriteString(shellQuote(path.Join(sourceDir, "SKILL.md")))
	script.WriteString(" ]; then\n")
	script.WriteString("  mkdir -p ")
	script.WriteString(shellQuote(targetDir))
	script.WriteByte('\n')
	script.WriteString("  (cd ")
	script.WriteString(shellQuote(sourceDir))
	script.WriteString(" && find . -type f -size -")
	script.WriteString(limit)
	script.WriteString("c -print) | while IFS= read -r rel; do\n")
	script.WriteString("    rel=\"${rel#./}\"\n")
	script.WriteString("    source_file=")
	script.WriteString(shellQuote(sourceDir))
	script.WriteString("/\"$rel\"\n")
	script.WriteString("    target_file=")
	script.WriteString(shellQuote(targetDir))
	script.WriteString("/\"$rel\"\n")
	script.WriteString("    mkdir -p \"$(dirname \"$target_file\")\"\n")
	script.WriteString("    cp \"$source_file\" \"$target_file\"\n")
	script.WriteString("  done\n")
	script.WriteString("fi\n")
	return script.String()
}

func writeFileScript(target string, content string) string {
	var script strings.Builder
	delimiter := "AGENTSERVER_SKILL_" + strings.ReplaceAll(uuid.New().String(), "-", "_")
	script.WriteString("mkdir -p ")
	script.WriteString(shellQuote(path.Dir(target)))
	script.WriteByte('\n')
	script.WriteString("cat > ")
	script.WriteString(shellQuote(target))
	script.WriteString(" <<'")
	script.WriteString(delimiter)
	script.WriteString("'\n")
	script.WriteString(content)
	if !strings.HasSuffix(content, "\n") {
		script.WriteByte('\n')
	}
	script.WriteString(delimiter)
	script.WriteByte('\n')
	return script.String()
}

func renderPublishedSkillsIndex(records []*dbpkg.PublishedSkill, skillsDir string, manualDir string, bundles []*manualSkillBundle) string {
	var b strings.Builder
	b.WriteString("# Agentserver Skills\n\n")
	b.WriteString("These skills are available to this OpenCode sandbox.\n")
	b.WriteString("Each `SKILL.md` is only the entrypoint. Treat its parent directory as the complete skill package root and use sibling scripts, templates, assets, references, and examples when the task needs them.\n\n")
	if strings.TrimSpace(manualDir) != "" {
		b.WriteString("## Manual External Skills\n\n")
		b.WriteString("Teachers can still drop trusted skill folders directly into:\n\n")
		b.WriteString("`")
		b.WriteString(path.Join(manualDir, "<skill-name>", "SKILL.md"))
		b.WriteString("`\n\n")
		b.WriteString("Agentserver mounts the host-side manual skills repository into `host/` as read-only complete skill packages.\n")
		b.WriteString("Those packages keep their templates, scripts, references, and assets intact.\n\n")
		if len(bundles) > 0 {
			b.WriteString("### Mirrored From Host Manual Skills Repository\n\n")
			for _, bundle := range bundles {
				if bundle == nil {
					continue
				}
				b.WriteString("- `")
				b.WriteString(path.Join(manualDir, "host", bundle.RelativeDir, "SKILL.md"))
				b.WriteString("`\n")
			}
			b.WriteByte('\n')
		}
	}
	if len(records) == 0 {
		b.WriteString("No published skills are currently active for this sandbox.\n")
		return b.String()
	}

	b.WriteString("## Active Skills\n\n")
	for _, record := range records {
		segment := safeSkillPathSegment(record.Skill.SkillKey, record.Skill.ID)
		if segment == "" {
			continue
		}
		root := path.Join(skillsDir, segment)
		b.WriteString("### ")
		b.WriteString(record.Skill.Title)
		b.WriteString("\n\n")
		if summary := strings.TrimSpace(record.Skill.Summary); summary != "" {
			b.WriteString(summary)
			b.WriteString("\n\n")
		}
		b.WriteString("- Package root: `")
		b.WriteString(root)
		b.WriteString("`\n")
		b.WriteString("- Entrypoint: `")
		b.WriteString(path.Join(root, "SKILL.md"))
		b.WriteString("`\n")
		if summary := publishedSkillPackageSummary(record); summary != "" {
			b.WriteString("- Package contents: ")
			b.WriteString(summary)
			b.WriteString("\n")
		}
		b.WriteString("- Usage rule: read the entrypoint first, then inspect files under the package root before assuming templates/scripts/assets are missing.\n\n")
	}
	return b.String()
}

func publishedSkillPackageSummary(record *dbpkg.PublishedSkill) string {
	if record == nil || record.Skill == nil || len(record.Skill.Metadata) == 0 {
		return ""
	}
	var metadata map[string]interface{}
	if err := json.Unmarshal(record.Skill.Metadata, &metadata); err != nil {
		return ""
	}
	parts := []string{}
	if count := intFromMetadata(metadata["file_count"]); count > 0 {
		parts = append(parts, fmt.Sprintf("%d files", count))
	}
	if count := intFromMetadata(metadata["template_count"]); count > 0 {
		parts = append(parts, fmt.Sprintf("%d templates", count))
	}
	if count := intFromMetadata(metadata["script_count"]); count > 0 {
		parts = append(parts, fmt.Sprintf("%d scripts", count))
	}
	if count := intFromMetadata(metadata["asset_count"]); count > 0 {
		parts = append(parts, fmt.Sprintf("%d assets", count))
	}
	return strings.Join(parts, " / ")
}

func intFromMetadata(value interface{}) int {
	switch typed := value.(type) {
	case float64:
		return int(typed)
	case float32:
		return int(typed)
	case int:
		return typed
	case int64:
		return int(typed)
	case json.Number:
		n, _ := typed.Int64()
		return int(n)
	default:
		return 0
	}
}

func renderPublishedSkillMarkdown(record *dbpkg.PublishedSkill) string {
	skill := record.Skill
	publication := record.Publication

	var b strings.Builder
	b.WriteString("# ")
	b.WriteString(fallback(strings.TrimSpace(skill.Title), "Agentserver Skill"))
	b.WriteString("\n\n")
	if summary := strings.TrimSpace(skill.Summary); summary != "" {
		b.WriteString("## Description\n\n")
		b.WriteString(summary)
		b.WriteString("\n\n")
	}
	b.WriteString("## Agentserver Metadata\n\n")
	b.WriteString("- Skill ID: `")
	b.WriteString(skill.ID)
	b.WriteString("`\n")
	b.WriteString("- Skill key: `")
	b.WriteString(skill.SkillKey)
	b.WriteString("`\n")
	b.WriteString("- Revision: `")
	b.WriteString(fmt.Sprintf("%d", skill.CurrentRevision))
	b.WriteString("`\n")
	b.WriteString("- Target: `")
	b.WriteString(publication.TargetType)
	if publication.TargetID != "" {
		b.WriteString(":")
		b.WriteString(publication.TargetID)
	}
	b.WriteString("`\n")
	b.WriteString("- Injection mode: `")
	b.WriteString(publication.InjectionMode)
	b.WriteString("`\n\n")
	if content := strings.TrimSpace(skill.ContentMarkdown); content != "" {
		b.WriteString("## Instructions\n\n")
		b.WriteString(content)
		b.WriteString("\n")
	}
	return b.String()
}

func (s *Server) publishedSkillPackagePath(record *dbpkg.PublishedSkill, sandboxUserID string) string {
	if record == nil || record.Skill == nil || len(record.Skill.Metadata) == 0 {
		return ""
	}
	var metadata map[string]interface{}
	if err := json.Unmarshal(record.Skill.Metadata, &metadata); err != nil {
		return ""
	}
	if strings.TrimSpace(asString(metadata["source"])) == "manual_builtin" || record.Skill.ScopeType == "system" {
		rel := strings.TrimSpace(asString(metadata["relative_dir"]))
		if rel == "" {
			rel = strings.TrimSpace(asString(metadata["package_root"]))
		}
		rel = strings.Trim(filepath.ToSlash(rel), "/")
		if rel == "" || strings.HasPrefix(rel, "../") || rel == ".." {
			return ""
		}
		manualDir := process.OpencodeManualSkillsDir(strings.TrimSpace(sandboxUserID))
		if manualDir == "" {
			return ""
		}
		return filepath.ToSlash(path.Join(manualDir, "host", rel))
	}
	packagePath := strings.TrimSpace(asString(metadata["package_path"]))
	if packagePath == "" || !s.isUserSkillPackagePath(record.Skill.UserID, packagePath) {
		return ""
	}
	if isRuntimeVisiblePackagePath(packagePath) && skillPackageEntrypointExists(packagePath) {
		return packagePath
	}
	sharedRoot := s.userSkillPackageRoot(record.Skill.UserID)
	if strings.TrimSpace(s.UserSkillsPackageDir) == "" || sharedRoot == "" {
		if skillPackageEntrypointExists(packagePath) {
			return packagePath
		}
		return ""
	}
	target := filepath.Join(sharedRoot, safeSkillPathSegment(filepath.Base(packagePath), record.Skill.SkillKey))
	if skillPackageEntrypointExists(target) {
		return filepath.ToSlash(target)
	}
	fallbackTarget := filepath.Join(sharedRoot, safeSkillPathSegment(record.Skill.SkillKey, record.Skill.ID))
	if target != fallbackTarget && skillPackageEntrypointExists(fallbackTarget) {
		return filepath.ToSlash(fallbackTarget)
	}
	if err := copySkillPackageDir(packagePath, target); err != nil {
		log.Printf("failed to migrate skill package %s to shared root %s: %v", packagePath, target, err)
		return ""
	}
	return filepath.ToSlash(target)
}

func skillPackageEntrypointExists(packagePath string) bool {
	info, err := os.Stat(filepath.Join(strings.TrimSpace(packagePath), "SKILL.md"))
	return err == nil && !info.IsDir()
}

func isRuntimeVisiblePackagePath(packagePath string) bool {
	packagePath = filepath.ToSlash(strings.TrimSpace(packagePath))
	return strings.HasPrefix(packagePath, "/user-skills/")
}

func copySkillPackageDir(sourceDir string, targetDir string) error {
	sourceDir = filepath.Clean(strings.TrimSpace(sourceDir))
	targetDir = filepath.Clean(strings.TrimSpace(targetDir))
	if sourceDir == "" || targetDir == "" || sourceDir == targetDir {
		return nil
	}
	if info, err := os.Stat(filepath.Join(sourceDir, "SKILL.md")); err != nil || info.IsDir() {
		if err != nil {
			return err
		}
		return fmt.Errorf("SKILL.md is not a file")
	}
	if err := os.RemoveAll(targetDir); err != nil {
		return err
	}
	return filepath.WalkDir(sourceDir, func(filePath string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(sourceDir, filePath)
		if err != nil || rel == "." {
			return err
		}
		targetPath := filepath.Join(targetDir, rel)
		if entry.IsDir() {
			return os.MkdirAll(targetPath, 0o755)
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		data, err := os.ReadFile(filePath)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
			return err
		}
		return os.WriteFile(targetPath, data, info.Mode().Perm())
	})
}

func safeSkillPathSegment(primary, fallbackValue string) string {
	value := strings.TrimSpace(strings.ToLower(primary))
	if value == "" {
		value = strings.TrimSpace(strings.ToLower(fallbackValue))
	}
	var b strings.Builder
	for _, r := range value {
		switch {
		case r >= 'a' && r <= 'z':
			b.WriteRune(r)
		case r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == '-', r == '_':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	return strings.Trim(b.String(), "-")
}
