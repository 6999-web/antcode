package server

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBuildSkillSyncScriptPreservesManualSkillsDir(t *testing.T) {
	managedDir := "/home/agent/.workspace-drive/.agentserver/users/u1/config/opencode/skills/agentserver"
	manualDir := "/home/agent/.workspace-drive/.agentserver/users/u1/config/opencode/skills/manual"

	bundles := []*manualSkillBundle{
		{Name: "frontend-design", RelativeDir: "frontend-design"},
	}
	script := buildSkillSyncScript(managedDir, manualDir, map[string]string{
		"/home/agent/.workspace-drive/.agentserver/users/u1/course/AGENTSERVER_SKILLS.md": renderPublishedSkillsIndex(nil, managedDir, manualDir, bundles),
	}, nil, bundles)

	if !strings.Contains(script, "rm -rf '"+managedDir+"'") {
		t.Fatalf("script should clear managed skill directory, got:\n%s", script)
	}
	if strings.Contains(script, "rm -rf '"+manualDir+"'") {
		t.Fatalf("script must not clear manual skill directory, got:\n%s", script)
	}
	if strings.Contains(script, "-name 'host-*' -exec rm -rf") {
		t.Fatalf("script must not delete host-mounted manual skills, got:\n%s", script)
	}
	if !strings.Contains(script, "mkdir -p '"+manualDir+"'") {
		t.Fatalf("script should ensure manual skill directory exists, got:\n%s", script)
	}
	if !strings.Contains(script, "host/frontend-design") {
		t.Fatalf("script should reference host-mounted manual skills, got:\n%s", script)
	}
}

func TestLoadManualSkillBundles(t *testing.T) {
	root := t.TempDir()
	skillDir := filepath.Join(root, "frontend-design")
	if err := os.MkdirAll(skillDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(skillDir, "SKILL.md"), []byte("---\nname: frontend-design\n---\nBody\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(skillDir, "LICENSE.txt"), []byte("Apache License\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	s := &Server{ManualSkillsSourceDir: root}
	bundles, err := s.loadManualSkillBundles()
	if err != nil {
		t.Fatalf("loadManualSkillBundles() error = %v", err)
	}
	if len(bundles) != 1 {
		t.Fatalf("len(bundles) = %d, want 1", len(bundles))
	}
	if bundles[0].Name != "frontend-design" {
		t.Fatalf("bundle.Name = %q, want frontend-design", bundles[0].Name)
	}
	if bundles[0].RelativeDir != "frontend-design" {
		t.Fatalf("bundle.RelativeDir = %q, want frontend-design", bundles[0].RelativeDir)
	}
}

func TestLoadManualSkillBundlesFindsNestedSkillDirs(t *testing.T) {
	root := t.TempDir()
	skillDir := filepath.Join(root, "skills-main", "skills", "pptx")
	if err := os.MkdirAll(skillDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(skillDir, "SKILL.md"), []byte("---\nname: pptx\n---\nBody\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	s := &Server{ManualSkillsSourceDir: root}
	bundles, err := s.loadManualSkillBundles()
	if err != nil {
		t.Fatalf("loadManualSkillBundles() error = %v", err)
	}
	if len(bundles) != 1 {
		t.Fatalf("len(bundles) = %d, want 1", len(bundles))
	}
	if bundles[0].RelativeDir != "skills-main/skills/pptx" {
		t.Fatalf("bundle.RelativeDir = %q, want skills-main/skills/pptx", bundles[0].RelativeDir)
	}
}
