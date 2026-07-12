package process

import (
	"strings"
	"testing"
)

func TestEnsureStudentWorkspaceLayoutScriptAlwaysMovesGitIntoWorkspace(t *testing.T) {
	script := ensureStudentWorkspaceLayoutScript(WorkspaceProjectsDir)

	marker := shellQuote(WorkspaceProjectsDir + "/.agentserver/.project-root-migrated")
	moveGit := "mv " + shellQuote(WorkspaceProjectsDir+"/.git") + " " + shellQuote(WorkspaceStudentProjectsDir+"/.git")

	markerIndex := strings.Index(script, "if [ ! -f "+marker+" ]")
	moveGitIndex := strings.LastIndex(script, moveGit)
	if markerIndex == -1 {
		t.Fatalf("migration marker guard not found in script:\n%s", script)
	}
	if moveGitIndex == -1 {
		t.Fatalf("workspace git move not found in script:\n%s", script)
	}
	if moveGitIndex < markerIndex {
		t.Fatalf("workspace git move should run outside the one-time marker guard:\n%s", script)
	}
}

func TestEnsureStudentWorkspaceLayoutScriptRepairsEmptyUnwritableWorkspace(t *testing.T) {
	script := ensureStudentWorkspaceLayoutScript(WorkspaceProjectsDir)

	for _, want := range []string{
		"[ ! -w " + shellQuote(WorkspaceStudentProjectsDir) + " ]",
		WorkspaceStudentProjectsDir + ".root-owned-empty-bak-",
		"! -name 'workspace.*'",
		WorkspaceProjectsDir + "/.agentserver-project-root-migrated",
		WorkspaceProjectsDir + "/.agentserver/project-root-git-bak-",
		"git -C " + shellQuote(WorkspaceStudentProjectsDir) + " init",
		"git -C " + shellQuote(WorkspaceStudentProjectsDir) + " config core.autocrlf false",
	} {
		if !strings.Contains(script, want) {
			t.Fatalf("expected workspace migration script to contain %q:\n%s", want, script)
		}
	}
}

func TestAppendSandboxIgnoreRuleCoversWorkspaceAndGeneratedDirs(t *testing.T) {
	script := appendSandboxIgnoreRule(WorkspaceProjectsDir)

	for _, want := range []string{
		WorkspaceStudentProjectsDir + "/.git/info/exclude",
		WorkspaceProjectsDir + "/.ignore",
		WorkspaceStudentProjectsDir + "/.ignore",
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
	} {
		if !strings.Contains(script, want) {
			t.Fatalf("expected ignore script to contain %q:\n%s", want, script)
		}
	}
}

func TestOpencodePersistentInitScriptUsesWorkspaceVolumeRootForK8s(t *testing.T) {
	script := OpencodePersistentInitScript("user-1", "/mnt/ws-vol-0/.agentserver/users/user-1")

	for _, want := range []string{
		"/mnt/ws-vol-0/workspace",
		"/mnt/ws-vol-0/workspace/.git",
		"/mnt/ws-vol-0/workspace/.ignore",
		"/mnt/ws-vol-0/.ignore",
	} {
		if !strings.Contains(script, want) {
			t.Fatalf("expected K8s init script to contain %q:\n%s", want, script)
		}
	}
	if strings.Contains(script, "/home/agent/projects/.git") {
		t.Fatalf("K8s init script should not use runtime /home/agent/projects paths:\n%s", script)
	}
}

func TestOpencodePersistentInitScriptUsesRuntimeProjectRootForDocker(t *testing.T) {
	script := OpencodePersistentInitScript("user-1", "/home/agent/.workspace-drive/.agentserver/users/user-1")

	for _, want := range []string{
		"/home/agent/projects/workspace",
		"/home/agent/projects/workspace/.git",
		"/home/agent/projects/workspace/.ignore",
		"/home/agent/projects/.ignore",
	} {
		if !strings.Contains(script, want) {
			t.Fatalf("expected Docker init script to contain %q:\n%s", want, script)
		}
	}
}

func TestOpencodeServeStartScriptRunsFromStudentWorkspace(t *testing.T) {
	script := OpencodeServeStartScript("user-1")

	initCourse := "init-course-workspace"
	cd := "cd " + shellQuote(WorkspaceStudentProjectsDir)
	exec := "exec opencode serve --hostname 0.0.0.0 --port 4096"
	initIndex := strings.LastIndex(script, initCourse)
	cdIndex := strings.LastIndex(script, cd)
	execIndex := strings.LastIndex(script, exec)
	if initIndex == -1 {
		t.Fatalf("expected start script to initialize course workspace with %q:\n%s", initCourse, script)
	}
	if cdIndex == -1 {
		t.Fatalf("expected start script to cd into workspace with %q:\n%s", cd, script)
	}
	if execIndex == -1 {
		t.Fatalf("expected start script to exec opencode with %q:\n%s", exec, script)
	}
	if execIndex < cdIndex {
		t.Fatalf("opencode must start after cd into workspace:\n%s", script)
	}
	if cdIndex < initIndex {
		t.Fatalf("course workspace must initialize before cd into workspace:\n%s", script)
	}
}

func TestOpencodeRootPreflightStartScriptRepairsOwnershipAndDropsPrivileges(t *testing.T) {
	script := OpencodeRootPreflightStartScript("user-1")
	for _, want := range []string{
		"chown -R 1000:1000 /home/agent",
		"chown -R 1000:1000 " + shellQuote(WorkspaceProjectsDir),
		"start_script=\"/tmp/agentserver-opencode-start.$$\"",
		"cat > \"$start_script\"",
		"exec su agent -c \"sh \\\"$start_script\\\"\"",
		"exec opencode serve --hostname 0.0.0.0 --port 4096",
	} {
		if !strings.Contains(script, want) {
			t.Fatalf("expected root preflight script to contain %q:\n%s", want, script)
		}
	}
}
