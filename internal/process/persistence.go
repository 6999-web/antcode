package process

import (
	"path"
	"strings"
)

const WorkspaceProjectsDir = "/home/agent/projects"
const WorkspaceStudentProjectsDir = "/home/agent/projects/workspace"
const WorkspacePersistenceDir = "/home/agent/.workspace-drive"

// OpencodePersistentRoot returns the user-scoped persistent root directory
// under the workspace drive. This lets new sandboxes attach the same OpenCode
// config/data directories for a given user.
func OpencodePersistentRoot(userID string) string {
	safeUserID := sanitizePathSegment(userID)
	if safeUserID == "" {
		return ""
	}
	return path.Join(WorkspacePersistenceDir, ".agentserver", "users", safeUserID)
}

// OpencodePersistentEnv returns XDG directories that relocate OpenCode's
// global config/data/state/cache onto the workspace drive.
func OpencodePersistentEnv(userID string) map[string]string {
	root := OpencodePersistentRoot(userID)
	if root == "" {
		return nil
	}
	return map[string]string{
		"XDG_CONFIG_HOME": path.Join(root, "config"),
		"XDG_DATA_HOME":   path.Join(root, "data"),
		"XDG_STATE_HOME":  path.Join(root, "state"),
		"XDG_CACHE_HOME":  path.Join(root, "cache"),
	}
}

// OpencodeInstructionPaths returns persistent instruction files that should be
// loaded into every new OpenCode session for the user.
func OpencodeInstructionPaths(userID string) []string {
	root := OpencodePersistentRoot(userID)
	if root == "" {
		return nil
	}
	return []string{
		OpencodeSkillsIndexPath(userID),
	}
}

func OpencodeSkillsIndexPath(userID string) string {
	root := OpencodePersistentRoot(userID)
	if root == "" {
		return ""
	}
	return path.Join(root, "course", "AGENTSERVER_SKILLS.md")
}

func OpencodeAgentserverSkillsDir(userID string) string {
	root := OpencodePersistentRoot(userID)
	if root == "" {
		return ""
	}
	return path.Join(root, "config", "opencode", "skills", "agentserver")
}

func OpencodeManualSkillsDir(userID string) string {
	root := OpencodePersistentRoot(userID)
	if root == "" {
		return ""
	}
	return path.Join(root, "config", "opencode", "skills", "manual")
}

func OpencodeUserSkillsPackageDir(userID string) string {
	root := OpencodePersistentRoot(userID)
	if root == "" {
		return ""
	}
	return path.Join(root, "skills")
}

// OpencodePersistentInitScript returns shell commands that create and seed the
// persistent XDG directories from the image-backed home on first use.
func OpencodePersistentInitScript(userID, rootPath string) string {
	if userID == "" || rootPath == "" {
		return ""
	}
	projectRoot := opencodeProjectRootForPersistentRoot(rootPath)
	legacyRoot := path.Join(projectRoot, ".agentserver", "users", sanitizePathSegment(userID))
	parts := []string{
		"mkdir -p " + shellQuote(WorkspacePersistenceDir),
		"mkdir -p " + shellQuote(rootPath),
		ensureStudentWorkspaceLayoutScript(projectRoot),
	}
	if legacyRoot != rootPath {
		parts = append(parts,
			"if [ -d "+shellQuote(legacyRoot)+" ] && [ ! -f "+shellQuote(path.Join(rootPath, ".agentserver-migrated"))+" ]; then",
			"  cp -a "+shellQuote(path.Join(legacyRoot, "."))+" "+shellQuote(rootPath)+"/ 2>/dev/null || true",
			"  touch "+shellQuote(path.Join(rootPath, ".agentserver-migrated")),
			"fi",
		)
	}
	parts = append(parts,
		"mkdir -p "+shellQuote(path.Join(rootPath, "config", "opencode")),
		"mkdir -p "+shellQuote(path.Join(rootPath, "data", "opencode")),
		"mkdir -p "+shellQuote(path.Join(rootPath, "state", "opencode")),
		"mkdir -p "+shellQuote(path.Join(rootPath, "cache", "opencode")),
		"if [ ! -f "+shellQuote(path.Join(rootPath, "config", "opencode", ".agentserver-seeded"))+" ]; then",
		"  cp -a /home/agent/.config/opencode/. "+shellQuote(path.Join(rootPath, "config", "opencode"))+"/ 2>/dev/null || true",
		"  touch "+shellQuote(path.Join(rootPath, "config", "opencode", ".agentserver-seeded")),
		"fi",
		"if [ ! -f "+shellQuote(path.Join(rootPath, "data", "opencode", ".agentserver-seeded"))+" ]; then",
		"  cp -a /home/agent/.local/share/opencode/. "+shellQuote(path.Join(rootPath, "data", "opencode"))+"/ 2>/dev/null || true",
		"  touch "+shellQuote(path.Join(rootPath, "data", "opencode", ".agentserver-seeded")),
		"fi",
		"mkdir -p "+shellQuote(path.Join(rootPath, "course")),
		"mkdir -p "+shellQuote(path.Join(rootPath, "config", "opencode", "skills", "agentserver")),
		"mkdir -p "+shellQuote(path.Join(rootPath, "config", "opencode", "skills", "manual")),
		appendSandboxIgnoreRule(projectRoot),
		writeFileIfMissing(path.Join(rootPath, "course", "AGENTSERVER_SKILLS.md"), agentserverSkillsTemplate()),
	)
	return strings.Join(parts, "\n")
}

func OpencodeServeStartScript(userID string) string {
	parts := []string{}
	if initScript := OpencodePersistentInitScript(userID, OpencodePersistentRoot(userID)); initScript != "" {
		parts = append(parts, initScript)
	}
	parts = append(parts,
		"if command -v init-course-workspace >/dev/null 2>&1; then",
		"  init-course-workspace",
		"fi",
		"cd "+shellQuote(WorkspaceStudentProjectsDir),
		"if [ \"${OPENCODE_WEBUI:-}\" = \"pk\" ] && command -v start-pk-opencode >/dev/null 2>&1; then",
		"  exec start-pk-opencode",
		"fi",
		"exec opencode serve --hostname 0.0.0.0 --port 4096",
	)
	return strings.Join(parts, "\n")
}

// OpencodeRootPreflightStartScript repairs ownership of Docker-created mount
// parents before dropping back to the unprivileged agent user for OpenCode.
func OpencodeRootPreflightStartScript(userID string) string {
	startScript := OpencodeServeStartScript(userID)
	if strings.TrimSpace(startScript) == "" {
		return ""
	}
	parts := []string{
		"set -eu",
		"mkdir -p " + shellQuote(WorkspaceProjectsDir),
		"mkdir -p " + shellQuote(WorkspaceStudentProjectsDir),
		"mkdir -p " + shellQuote(WorkspacePersistenceDir),
		"mkdir -p " + shellQuote(OpencodePersistentRoot(userID)),
		"chown -R 1000:1000 /home/agent 2>/dev/null || true",
		"chown -R 1000:1000 " + shellQuote(WorkspaceProjectsDir) + " 2>/dev/null || true",
		"start_script=\"/tmp/agentserver-opencode-start.$$\"",
		"rm -f \"$start_script\"",
		"trap 'rm -f \"$start_script\"' EXIT",
		"cat > \"$start_script\" <<'AGENTSERVER_START_EOF'",
		startScript,
		"AGENTSERVER_START_EOF",
		"chown 1000:1000 \"$start_script\"",
		"chmod 700 \"$start_script\"",
		"if command -v bash >/dev/null 2>&1; then",
		"  exec su agent -c \"bash \\\"$start_script\\\"\"",
		"fi",
		"exec su agent -c \"sh \\\"$start_script\\\"\"",
	}
	return strings.Join(parts, "\n")
}

func opencodeProjectRootForPersistentRoot(rootPath string) string {
	cleanRoot := path.Clean(rootPath)
	if cleanRoot == WorkspacePersistenceDir || strings.HasPrefix(cleanRoot, WorkspacePersistenceDir+"/") {
		return WorkspaceProjectsDir
	}
	if idx := strings.Index(cleanRoot, "/.agentserver/users/"); idx > 0 {
		return cleanRoot[:idx]
	}
	return WorkspaceProjectsDir
}

func ensureStudentWorkspaceLayoutScript(projectRoot string) string {
	studentRoot := path.Join(projectRoot, "workspace")
	markerPath := path.Join(projectRoot, ".agentserver", ".project-root-migrated")
	legacyMarkerPath := path.Join(projectRoot, ".agentserver-project-root-migrated")
	return strings.Join([]string{
		"mkdir -p " + shellQuote(path.Join(projectRoot, ".agentserver")),
		"if [ -d " + shellQuote(studentRoot) + " ] && [ ! -w " + shellQuote(studentRoot) + " ] && [ -z \"$(find " + shellQuote(studentRoot) + " -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)\" ]; then",
		"  mv " + shellQuote(studentRoot) + " " + shellQuote(studentRoot+".root-owned-empty-bak-") + "$(date +%Y%m%d%H%M%S) 2>/dev/null || rmdir " + shellQuote(studentRoot) + " 2>/dev/null || true",
		"fi",
		"mkdir -p " + shellQuote(studentRoot),
		"if [ ! -f " + shellQuote(markerPath) + " ] || [ -d " + shellQuote(path.Join(projectRoot, ".git")) + " ]; then",
		"  if [ -z \"$(find " + shellQuote(studentRoot) + " -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)\" ]; then",
		"    if find " + shellQuote(projectRoot) + " -mindepth 1 -maxdepth 1 \\",
		"      ! -name '.agentserver' \\",
		"      ! -name '.agentserver-project-root-migrated' \\",
		"      ! -name 'workspace' \\",
		"      ! -name 'workspace.*' \\",
		"      -exec mv {} " + shellQuote(studentRoot) + "/ \\; 2>/dev/null; then",
		"      touch " + shellQuote(markerPath),
		"      touch " + shellQuote(legacyMarkerPath),
		"    fi",
		"  else",
		"    touch " + shellQuote(markerPath),
		"  fi",
		"fi",
		"if [ -d " + shellQuote(path.Join(projectRoot, ".git")) + " ] && [ ! -e " + shellQuote(path.Join(studentRoot, ".git")) + " ]; then",
		"  mv " + shellQuote(path.Join(projectRoot, ".git")) + " " + shellQuote(path.Join(studentRoot, ".git")) + " 2>/dev/null || true",
		"fi",
		"if [ -d " + shellQuote(path.Join(projectRoot, ".git")) + " ] && [ -d " + shellQuote(path.Join(studentRoot, ".git")) + " ]; then",
		"  mv " + shellQuote(path.Join(projectRoot, ".git")) + " " + shellQuote(path.Join(projectRoot, ".agentserver", "project-root-git-bak-")) + "$(date +%Y%m%d%H%M%S) 2>/dev/null || true",
		"fi",
		"if [ ! -d " + shellQuote(path.Join(studentRoot, ".git")) + " ]; then",
		"  git -C " + shellQuote(studentRoot) + " init >/dev/null 2>&1 || true",
		"  git -C " + shellQuote(studentRoot) + " config core.autocrlf false >/dev/null 2>&1 || true",
		"  git -C " + shellQuote(studentRoot) + " config core.longpaths true >/dev/null 2>&1 || true",
		"  git -C " + shellQuote(studentRoot) + " config core.symlinks true >/dev/null 2>&1 || true",
		"fi",
	}, "\n")
}

func sanitizePathSegment(input string) string {
	var b strings.Builder
	for _, r := range input {
		switch {
		case r >= 'a' && r <= 'z':
			b.WriteRune(r)
		case r >= 'A' && r <= 'Z':
			b.WriteRune(r)
		case r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == '.', r == '-', r == '_':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	return strings.Trim(b.String(), "-")
}

func shellQuote(value string) string {
	return "'" + strings.ReplaceAll(value, "'", "'\"'\"'") + "'"
}

func writeFileIfMissing(target, content string) string {
	return strings.Join([]string{
		"if [ ! -f " + shellQuote(target) + " ]; then",
		"cat > " + shellQuote(target) + " <<'AGENTSERVER_EOF'",
		content,
		"AGENTSERVER_EOF",
		"fi",
	}, "\n")
}

func appendLineIfMissing(target, line string) string {
	return strings.Join([]string{
		"if [ ! -f " + shellQuote(target) + " ]; then",
		"printf '%s\\n' " + shellQuote(line) + " > " + shellQuote(target),
		"elif ! grep -Fqx " + shellQuote(line) + " " + shellQuote(target) + "; then",
		"printf '\\n%s\\n' " + shellQuote(line) + " >> " + shellQuote(target),
		"fi",
	}, "\n")
}

func appendSandboxIgnoreRule(projectRoot string) string {
	studentRoot := path.Join(projectRoot, "workspace")

	var lines []string
	for _, ignoreLine := range sandboxGitIgnoreLines() {
		lines = append(lines,
			"if [ -d "+shellQuote(path.Join(studentRoot, ".git"))+" ]; then",
			appendLineIfMissing(path.Join(studentRoot, ".git", "info", "exclude"), ignoreLine),
			"fi",
			"if [ -d "+shellQuote(path.Join(projectRoot, ".git"))+" ]; then",
			appendLineIfMissing(path.Join(projectRoot, ".git", "info", "exclude"), ignoreLine),
			"fi",
			appendLineIfMissing(path.Join(projectRoot, ".ignore"), ignoreLine),
			appendLineIfMissing(path.Join(studentRoot, ".ignore"), ignoreLine),
		)
	}
	return strings.Join(lines, "\n")
}

func sandboxGitIgnoreLines() []string {
	return []string{
		".agentserver/",
		".agentserver-context/",
		".agentserver-skills/",
		".workspace-drive/",
		"node_modules/",
		"venv/",
		".venv/",
		"dist/",
		"build/",
		".cache/",
		".next/",
		"coverage/",
		"*.log",
	}
}

func teachingMemoryTemplate() string {
	return strings.TrimSpace(`# Teaching Memory

This file stores long-lived learning context for one student.

Keep this file concise and keep it updated across classes.

Suggested sections:
- Student profile: current skill level, preferred language, recurring weaknesses
- Course progress: modules completed, modules in progress, pending tasks
- Important constraints: environment notes, project paths, tool limitations
- Useful reminders: coding habits to reinforce next time

Update this file whenever the student asks you to remember something important
for future classes.`) + "\n"
}

func lastClassTemplate() string {
	return strings.TrimSpace(`# Last Class Handoff

Update this file at the end of every class so the next session can resume fast.

Suggested sections:
- Date
- What was completed
- What is still blocked
- Current working directory / project
- Next concrete step
- Common mistakes to avoid next class
`) + "\n"
}

func agentserverSkillsTemplate() string {
	return strings.TrimSpace(`# Agentserver Skills

No published skills have been synced into this sandbox yet.

Project code should live under /home/agent/projects/workspace. Agentserver
keeps skills, teaching memory, and OpenCode state outside the project tree so
code review only covers the workspace source files.

When an administrator publishes skills for this user, workspace, or globally,
agentserver writes their SKILL.md files into the OpenCode config skills
directory and updates this index.

External skills can also be installed manually by placing each skill under:

config/opencode/skills/manual/<skill-name>/SKILL.md

The manual directory is preserved by agentserver sync jobs.
`) + "\n"
}
