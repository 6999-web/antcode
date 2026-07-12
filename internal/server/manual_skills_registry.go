package server

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	dbpkg "github.com/agentserver/agentserver/internal/db"
)

type manualSkillRegistryItem struct {
	Name          string   `json:"name"`
	SkillKey      string   `json:"skill_key"`
	Title         string   `json:"title"`
	Summary       string   `json:"summary"`
	Folder        string   `json:"folder"`
	SourcePath    string   `json:"source_path"`
	PackagePath   string   `json:"package_path"`
	Entrypoint    string   `json:"entrypoint"`
	HasSkill      bool     `json:"has_skill"`
	FileCount     int      `json:"file_count"`
	TemplateCount int      `json:"template_count"`
	ScriptCount   int      `json:"script_count"`
	AssetCount    int      `json:"asset_count"`
	Files         []string `json:"files"`
	UpdatedAt     *string  `json:"updated_at,omitempty"`
}

type manualSkillRefreshResponse struct {
	Items   []manualSkillRegistryItem `json:"items"`
	Created int                       `json:"created"`
	Updated int                       `json:"updated"`
}

func (s *Server) handleAdminListManualSkillRegistry(w http.ResponseWriter, r *http.Request) {
	items, err := s.scanManualSkillRegistry()
	if err != nil {
		http.Error(w, "failed to scan manual skills", http.StatusInternalServerError)
		return
	}
	writeJSON(w, items)
}

func (s *Server) handleAdminRefreshManualSkills(w http.ResponseWriter, r *http.Request) {
	result, err := s.refreshManualSkillsRegistry()
	if err != nil {
		http.Error(w, "failed to refresh manual skills", http.StatusInternalServerError)
		return
	}
	s.recordAuditLog(r, auditLogRequest{
		Action:       "manual_skills_refreshed",
		ResourceType: "manual_skill",
		Detail: map[string]interface{}{
			"created": result.Created,
			"updated": result.Updated,
			"count":   len(result.Items),
		},
	})
	go s.syncPublishedSkillsToMatchingRunningSandboxes("global", "")
	writeJSON(w, result)
}

func (s *Server) refreshManualSkillsOnStartup() {
	if s == nil || s.DB == nil || strings.TrimSpace(s.ManualSkillsSourceDir) == "" {
		return
	}
	go func() {
		time.Sleep(2 * time.Second)
		result, err := s.refreshManualSkillsRegistry()
		if err != nil {
			fmt.Printf("manual skills: startup refresh failed: %v\n", err)
			return
		}
		if len(result.Items) > 0 {
			fmt.Printf("manual skills: indexed %d system skills (%d created, %d updated)\n", len(result.Items), result.Created, result.Updated)
		}
	}()
}

func (s *Server) refreshManualSkillsRegistry() (*manualSkillRefreshResponse, error) {
	if s == nil || s.DB == nil {
		return &manualSkillRefreshResponse{}, nil
	}
	items, err := s.scanManualSkillRegistry()
	if err != nil {
		return nil, err
	}
	result := &manualSkillRefreshResponse{Items: items}
	for _, item := range items {
		if !item.HasSkill || strings.TrimSpace(item.SkillKey) == "" {
			continue
		}
		metadata := map[string]interface{}{
			"source":           "manual_builtin",
			"package_path":     item.PackagePath,
			"package_root":     item.Folder,
			"relative_dir":     item.Folder,
			"entrypoint":       item.Entrypoint,
			"file_count":       item.FileCount,
			"template_count":   item.TemplateCount,
			"script_count":     item.ScriptCount,
			"asset_count":      item.AssetCount,
			"source_path":      item.SourcePath,
			"runtime_hint":     "config/opencode/skills/manual/host/" + item.Folder,
			"scope_label":      "系统",
			"publication_note": "系统内置 Skill：默认可选，不自动长期启用。",
		}
		metadataJSON, _ := json.Marshal(metadata)
		_, _, created, err := s.DB.UpsertSystemSkill(dbpkg.SystemSkillInput{
			SkillKey:        item.SkillKey,
			Title:           item.Title,
			Summary:         item.Summary,
			ContentMarkdown: item.readContentMarkdown(),
			Metadata:        metadataJSON,
		})
		if err != nil {
			return nil, err
		}
		if created {
			result.Created++
		} else {
			result.Updated++
		}
	}
	return result, nil
}

func (item manualSkillRegistryItem) readContentMarkdown() string {
	content, err := os.ReadFile(filepath.Join(filepath.FromSlash(item.SourcePath), "SKILL.md"))
	if err != nil {
		return ""
	}
	return string(content)
}

func (s *Server) scanManualSkillRegistry() ([]manualSkillRegistryItem, error) {
	sourceDir := strings.TrimSpace(s.ManualSkillsSourceDir)
	if sourceDir == "" {
		return []manualSkillRegistryItem{}, nil
	}
	sourceDir = filepath.Clean(sourceDir)
	info, err := os.Stat(sourceDir)
	if err != nil {
		if os.IsNotExist(err) {
			return []manualSkillRegistryItem{}, nil
		}
		return nil, fmt.Errorf("stat manual skills dir: %w", err)
	}
	if !info.IsDir() {
		return []manualSkillRegistryItem{}, nil
	}

	var items []manualSkillRegistryItem
	if err := filepath.WalkDir(sourceDir, func(filePath string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			switch entry.Name() {
			case ".git", "node_modules", "__pycache__", ".venv", "dist":
				return filepath.SkipDir
			}
			return nil
		}
		if entry.Name() != "SKILL.md" {
			return nil
		}
		dir := filepath.Dir(filePath)
		relDir, err := filepath.Rel(sourceDir, dir)
		if err != nil {
			return err
		}
		relDir = filepath.ToSlash(relDir)
		if relDir == "." || relDir == ".." || strings.HasPrefix(relDir, "../") {
			return nil
		}
		content, err := os.ReadFile(filePath)
		if err != nil {
			return fmt.Errorf("read manual skill %s: %w", filePath, err)
		}
		title, summary := extractSkillTitleAndSummary(filepath.Base(dir), string(content))
		key := detectManualSkillName(filepath.Base(dir), string(content))
		if key == "" {
			key = safeSkillPathSegment(title, filepath.Base(dir))
		}
		item, err := scanManualSkillPackage(dir, relDir, title, summary, key)
		if err != nil {
			return err
		}
		items = append(items, item)
		return nil
	}); err != nil {
		return nil, fmt.Errorf("walk manual skills dir: %w", err)
	}
	sort.SliceStable(items, func(i, j int) bool {
		return items[i].SkillKey < items[j].SkillKey
	})
	return items, nil
}

func scanManualSkillPackage(dir, relDir, title, summary, key string) (manualSkillRegistryItem, error) {
	item := manualSkillRegistryItem{
		Name:        title,
		SkillKey:    key,
		Title:       title,
		Summary:     summary,
		Folder:      relDir,
		SourcePath:  filepath.ToSlash(dir),
		PackagePath: filepath.ToSlash(filepath.Join("/manual-skills", relDir)),
		Entrypoint:  "SKILL.md",
		HasSkill:    true,
		Files:       []string{},
	}
	var latest time.Time
	if err := filepath.WalkDir(dir, func(filePath string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		if entry.IsDir() {
			switch entry.Name() {
			case ".git", "node_modules", "__pycache__", ".venv", "dist":
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(dir, filePath)
		if err != nil {
			return nil
		}
		rel = filepath.ToSlash(rel)
		item.Files = append(item.Files, rel)
		item.FileCount++
		switch classifySkillPackagePath(rel) {
		case "template":
			item.TemplateCount++
		case "script":
			item.ScriptCount++
		case "asset":
			item.AssetCount++
		}
		if info, err := entry.Info(); err == nil && info.ModTime().After(latest) {
			latest = info.ModTime()
		}
		return nil
	}); err != nil {
		return item, fmt.Errorf("scan manual skill package %s: %w", dir, err)
	}
	sort.Strings(item.Files)
	if !latest.IsZero() {
		formatted := latest.Format(time.RFC3339)
		item.UpdatedAt = &formatted
	}
	return item, nil
}
