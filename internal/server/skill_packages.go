package server

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/go-chi/chi/v5"
)

const skillPackageMaxBytes = 200 * 1024 * 1024
const skillPackageSyncFileLimit = 10 * 1024 * 1024

type skillPackageFileSummary struct {
	Path string `json:"path"`
	Size int64  `json:"size"`
	Kind string `json:"kind"`
}

type skillPackageManifest struct {
	PackageName      string                    `json:"package_name"`
	PackageSource    string                    `json:"package_source"`
	PackageRoot      string                    `json:"package_root"`
	Entrypoint       string                    `json:"entrypoint"`
	OriginalFilename string                    `json:"original_filename"`
	FileCount        int                       `json:"file_count"`
	PackageSize      int64                     `json:"package_size"`
	AssetCount       int                       `json:"asset_count"`
	ScriptCount      int                       `json:"script_count"`
	TemplateCount    int                       `json:"template_count"`
	SkippedLarge     []string                  `json:"skipped_large,omitempty"`
	Files            []skillPackageFileSummary `json:"files,omitempty"`
}

type extractedSkillPackage struct {
	SkillKey        string
	Title           string
	Summary         string
	ContentMarkdown string
	Root            string
	Entrypoint      string
	OriginalName    string
	PackageSize     int64
	Files           map[string][]byte
	Manifest        skillPackageManifest
}

func (s *Server) handleImportSkillPackage(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	workspaceID, sandboxID, pkg, enabled, tags, err := s.readSkillPackageImportRequest(r)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	workspaceID, ok := s.resolveSkillWorkspace(w, r, userID, workspaceID, sandboxID)
	if !ok {
		return
	}

	packageRoot := s.userSkillPackageRoot(userID)
	if packageRoot == "" {
		http.Error(w, "user skills package directory unavailable", http.StatusInternalServerError)
		return
	}
	targetDir := filepath.Join(packageRoot, safeSkillPathSegment(pkg.SkillKey, pkg.Title))
	targetDir = uniqueSkillPackageDir(targetDir)
	if err := writeSkillPackageFiles(targetDir, pkg.Files); err != nil {
		http.Error(w, "failed to store skill package", http.StatusInternalServerError)
		return
	}

	pkg.Manifest.PackageSource = "upload_zip"
	pkg.Manifest.PackageName = filepath.Base(targetDir)
	pkg.Manifest.PackageRoot = filepath.ToSlash(targetDir)
	pkg.Manifest.Entrypoint = "SKILL.md"
	manifestBytes, _ := json.MarshalIndent(pkg.Manifest, "", "  ")
	_ = os.WriteFile(filepath.Join(targetDir, "manifest.json"), append(manifestBytes, '\n'), 0o644)

	metadata := map[string]interface{}{
		"source":            "upload_zip",
		"package_path":      filepath.ToSlash(targetDir),
		"package_root":      filepath.ToSlash(targetDir),
		"entrypoint":        "SKILL.md",
		"original_filename": pkg.OriginalName,
		"asset_count":       pkg.Manifest.AssetCount,
		"script_count":      pkg.Manifest.ScriptCount,
		"template_count":    pkg.Manifest.TemplateCount,
		"package_size":      pkg.Manifest.PackageSize,
		"file_count":        pkg.Manifest.FileCount,
		"files":             pkg.Manifest.Files,
		"tags":              tags,
		"manifest":          pkg.Manifest,
		"imported_at":       time.Now().UTC().Format(time.RFC3339),
	}
	metaJSON, _ := json.Marshal(metadata)
	existing, err := s.DB.GetOwnedPersonalSkillByKey(userID, pkg.SkillKey)
	if err != nil {
		http.Error(w, "failed to lookup existing skill package", http.StatusInternalServerError)
		return
	}
	if existing != nil {
		skill, err := s.DB.UpdateOwnedPersonalSkill(userID, existing.ID, dbpkg.PersonalSkillInput{
			Title:           pkg.Title,
			Summary:         pkg.Summary,
			ContentMarkdown: pkg.ContentMarkdown,
			Metadata:        metaJSON,
		})
		if err != nil {
			http.Error(w, "failed to update skill package: "+err.Error(), http.StatusInternalServerError)
			return
		}
		if skill == nil {
			http.Error(w, "skill not found", http.StatusNotFound)
			return
		}
		if err := s.DB.SetUserSkillEnabled(userID, workspaceID, skill.ID, enabled); err != nil {
			http.Error(w, "failed to enable skill package", http.StatusInternalServerError)
			return
		}
		s.syncSkillsAfterUserMutation(sandboxID, userID, workspaceID)
		record, _ := s.DB.GetMarketplaceSkill(userID, workspaceID, skill.ID)
		writeJSON(w, map[string]interface{}{
			"skill":   marketplaceSkillResponseFromRecord(record, true),
			"package": pkg.Manifest,
			"synced":  strings.TrimSpace(sandboxID) != "",
			"updated": true,
		})
		return
	}

	skill, publication, err := s.DB.CreatePersonalSkill(dbpkg.PersonalSkillInput{
		UserID:          userID,
		WorkspaceID:     workspaceID,
		SkillKey:        pkg.SkillKey,
		Title:           pkg.Title,
		Summary:         pkg.Summary,
		ContentMarkdown: pkg.ContentMarkdown,
		Metadata:        metaJSON,
		Enabled:         enabled,
	})
	if err != nil {
		http.Error(w, "failed to create skill package: "+err.Error(), http.StatusInternalServerError)
		return
	}
	s.syncSkillsAfterUserMutation(sandboxID, userID, workspaceID)
	writeJSON(w, map[string]interface{}{
		"skill":   marketplaceSkillResponseFromRecord(&dbpkg.MarketplaceSkill{Skill: skill, Publication: publication, Enabled: enabled}, true),
		"package": pkg.Manifest,
		"synced":  strings.TrimSpace(sandboxID) != "",
	})
}

func (s *Server) readSkillPackageImportRequest(r *http.Request) (workspaceID string, sandboxID string, pkg *extractedSkillPackage, enabled bool, tags []string, err error) {
	enabled = true
	workspaceID = strings.TrimSpace(firstNonEmpty(r.URL.Query().Get("workspace_id"), r.URL.Query().Get("workspaceId")))
	sandboxID = strings.TrimSpace(firstNonEmpty(r.URL.Query().Get("sandbox_id"), r.URL.Query().Get("sandboxId")))
	if strings.Contains(r.Header.Get("Content-Type"), "multipart/form-data") {
		if err := r.ParseMultipartForm(skillPackageMaxBytes); err != nil {
			return "", "", nil, false, nil, fmt.Errorf("invalid multipart upload")
		}
		workspaceID = firstNonEmpty(r.FormValue("workspace_id"), workspaceID)
		sandboxID = firstNonEmpty(r.FormValue("sandbox_id"), sandboxID)
		if raw := strings.TrimSpace(r.FormValue("enabled")); raw != "" {
			if parsed, parseErr := strconv.ParseBool(raw); parseErr == nil {
				enabled = parsed
			}
		}
		tags = splitSkillTags(r.FormValue("tags"))
		file, header, fileErr := r.FormFile("file")
		if fileErr != nil {
			return "", "", nil, false, nil, fmt.Errorf("file required")
		}
		defer file.Close()
		body, readErr := io.ReadAll(io.LimitReader(file, skillPackageMaxBytes+1))
		if readErr != nil {
			return "", "", nil, false, nil, fmt.Errorf("failed to read uploaded file")
		}
		if len(body) > skillPackageMaxBytes {
			return "", "", nil, false, nil, fmt.Errorf("zip package is too large; maximum is 200MB")
		}
		filename := ""
		if header != nil {
			filename = header.Filename
		}
		pkg, err := extractSkillPackageFromBytes(body, filename)
		if err != nil {
			return "", "", nil, false, nil, err
		}
		return workspaceID, sandboxID, pkg, enabled, tags, nil
	}

	var req struct {
		WorkspaceID string   `json:"workspace_id"`
		SandboxID   string   `json:"sandbox_id"`
		ZipBase64   string   `json:"zip_base64"`
		ZipName     string   `json:"zip_name"`
		Enabled     *bool    `json:"enabled"`
		Tags        []string `json:"tags"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		return "", "", nil, false, nil, fmt.Errorf("invalid json")
	}
	workspaceID = firstNonEmpty(req.WorkspaceID, workspaceID)
	sandboxID = firstNonEmpty(req.SandboxID, sandboxID)
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	tags = req.Tags
	pkg, err = extractSkillPackageFromZip(req.ZipBase64, req.ZipName)
	if err != nil {
		return "", "", nil, false, nil, err
	}
	return workspaceID, sandboxID, pkg, enabled, tags, nil
}

func (s *Server) handleGetSkillPackage(w http.ResponseWriter, r *http.Request) {
	userID := auth.UserIDFromContext(r.Context())
	workspaceID, ok := s.skillRequestWorkspaceID(w, r, userID)
	if !ok {
		return
	}
	record, err := s.DB.GetMarketplaceSkill(userID, workspaceID, chi.URLParam(r, "id"))
	if err != nil {
		http.Error(w, "failed to get skill", http.StatusInternalServerError)
		return
	}
	if record == nil || record.Skill == nil {
		http.Error(w, "skill not found", http.StatusNotFound)
		return
	}
	meta := map[string]interface{}{}
	_ = json.Unmarshal(record.Skill.Metadata, &meta)
	packagePath := strings.TrimSpace(asString(meta["package_path"]))
	manifest, _ := meta["manifest"].(map[string]interface{})
	resp := map[string]interface{}{
		"skill":    marketplaceSkillResponseFromRecord(record, false),
		"manifest": manifest,
		"files":    []skillPackageFileSummary{},
	}
	if packagePath == "" {
		writeJSON(w, resp)
		return
	}
	if !s.isUserSkillPackagePath(userID, packagePath) {
		http.Error(w, "invalid skill package path", http.StatusForbidden)
		return
	}
	if resolved := s.resolveUserSkillPackagePath(userID, packagePath); resolved != "" {
		packagePath = resolved
	}
	files, err := listSkillPackageFiles(packagePath)
	if err != nil {
		http.Error(w, "failed to list skill package", http.StatusInternalServerError)
		return
	}
	resp["files"] = files
	writeJSON(w, resp)
}

func extractSkillPackageFromZip(encoded string, filename string) (*extractedSkillPackage, error) {
	raw := strings.TrimSpace(encoded)
	if raw == "" {
		return nil, fmt.Errorf("zip_base64 required")
	}
	body, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, fmt.Errorf("zip_base64 is not valid base64")
	}
	if len(body) > skillPackageMaxBytes {
		return nil, fmt.Errorf("zip package is too large; maximum is 200MB")
	}
	return extractSkillPackageFromBytes(body, filename)
}

func extractSkillPackagesFromZip(encoded string, filename string) ([]*extractedSkillPackage, error) {
	raw := strings.TrimSpace(encoded)
	if raw == "" {
		return nil, fmt.Errorf("zip_base64 required")
	}
	body, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, fmt.Errorf("zip_base64 is not valid base64")
	}
	return extractSkillPackagesFromBytes(body, filename)
}

func extractSkillPackageFromBytes(body []byte, filename string) (*extractedSkillPackage, error) {
	packages, err := extractSkillPackagesFromBytes(body, filename)
	if err != nil {
		return nil, err
	}
	if len(packages) > 1 {
		return nil, fmt.Errorf("zip archive contains multiple skills; upload one skill folder at a time")
	}
	return packages[0], nil
}

func extractSkillPackagesFromBytes(body []byte, filename string) ([]*extractedSkillPackage, error) {
	if len(body) == 0 {
		return nil, fmt.Errorf("zip package is empty")
	}
	if len(body) > skillPackageMaxBytes {
		return nil, fmt.Errorf("zip package is too large; maximum is 200MB")
	}
	reader, err := zip.NewReader(bytes.NewReader(body), int64(len(body)))
	if err != nil {
		return nil, fmt.Errorf("failed to read zip archive")
	}

	candidates := make([]string, 0, 2)
	entries := map[string]*zip.File{}
	for _, file := range reader.File {
		if file.FileInfo().IsDir() {
			continue
		}
		name, ok := cleanZipPath(file.Name)
		if !ok {
			continue
		}
		entries[name] = file
		if strings.EqualFold(path.Base(name), "SKILL.md") {
			candidates = append(candidates, name)
		}
	}
	if len(candidates) == 0 {
		return nil, fmt.Errorf("zip archive does not contain SKILL.md")
	}
	candidates = filterSkillPackageCandidates(candidates)
	sort.SliceStable(candidates, func(i, j int) bool {
		return pathDepth(candidates[i]) < pathDepth(candidates[j])
	})

	packages := make([]*extractedSkillPackage, 0, len(candidates))
	for _, entrypoint := range candidates {
		pkg, err := extractSkillPackageFromEntries(entries, entrypoint, filename, len(body))
		if err != nil {
			return nil, err
		}
		packages = append(packages, pkg)
	}
	return packages, nil
}

func extractSkillPackageFromEntries(entries map[string]*zip.File, entrypoint string, filename string, packageSize int) (*extractedSkillPackage, error) {
	root := path.Dir(entrypoint)
	if root == "." {
		root = ""
	}
	skillFile := entries[entrypoint]
	contentBytes, err := readZipFileBytes(skillFile, 2*1024*1024)
	if err != nil {
		return nil, err
	}
	content := string(contentBytes)
	title, summary := extractSkillTitleAndSummary("", content)
	if strings.TrimSpace(title) == "" {
		title = strings.TrimSuffix(path.Base(root), path.Ext(path.Base(root)))
	}
	if strings.TrimSpace(title) == "" {
		title = strings.TrimSuffix(filename, path.Ext(filename))
	}
	if strings.TrimSpace(title) == "" {
		title = "Imported Skill"
	}

	files := map[string][]byte{"SKILL.md": contentBytes}
	manifest := skillPackageManifest{
		PackageSource:    "upload_zip",
		OriginalFilename: strings.TrimSpace(filename),
		PackageSize:      int64(packageSize),
		Entrypoint:       "SKILL.md",
		FileCount:        1,
	}
	for name, file := range entries {
		if name == entrypoint {
			continue
		}
		if root != "" {
			if name != root && !strings.HasPrefix(name, root+"/") {
				continue
			}
			name = strings.TrimPrefix(name, root+"/")
		}
		if name == "" || name == "SKILL.md" {
			continue
		}
		size := int64(file.UncompressedSize64)
		manifest.FileCount++
		kind := classifySkillPackagePath(name)
		if kind == "template" {
			manifest.TemplateCount++
		} else if kind == "script" {
			manifest.ScriptCount++
		} else if kind == "asset" {
			manifest.AssetCount++
		}
		manifest.Files = append(manifest.Files, skillPackageFileSummary{Path: name, Size: size, Kind: kind})
		if size > skillPackageSyncFileLimit {
			manifest.SkippedLarge = append(manifest.SkippedLarge, name)
			continue
		}
		data, err := readZipFileBytes(file, skillPackageSyncFileLimit)
		if err != nil {
			return nil, err
		}
		files[name] = data
	}
	sort.SliceStable(manifest.Files, func(i, j int) bool { return manifest.Files[i].Path < manifest.Files[j].Path })

	return &extractedSkillPackage{
		SkillKey:        safeSkillPathSegment(title, "skill"),
		Title:           title,
		Summary:         summary,
		ContentMarkdown: content,
		Root:            root,
		Entrypoint:      entrypoint,
		OriginalName:    strings.TrimSpace(filename),
		PackageSize:     int64(packageSize),
		Files:           files,
		Manifest:        manifest,
	}, nil
}

func filterSkillPackageCandidates(candidates []string) []string {
	if len(candidates) <= 1 {
		return candidates
	}
	realSkills := make([]string, 0, len(candidates))
	for _, candidate := range candidates {
		parts := strings.Split(candidate, "/")
		for i := 0; i+2 < len(parts); i++ {
			if parts[i] == "skills" && strings.EqualFold(parts[i+2], "SKILL.md") {
				realSkills = append(realSkills, candidate)
				break
			}
		}
	}
	if len(realSkills) > 0 {
		return realSkills
	}
	nonTemplate := make([]string, 0, len(candidates))
	for _, candidate := range candidates {
		parts := strings.Split(candidate, "/")
		isTemplate := false
		for _, part := range parts {
			if strings.EqualFold(part, "template") {
				isTemplate = true
				break
			}
		}
		if !isTemplate {
			nonTemplate = append(nonTemplate, candidate)
		}
	}
	if len(nonTemplate) > 0 {
		return nonTemplate
	}
	return candidates
}

func cleanZipPath(raw string) (string, bool) {
	name := filepath.ToSlash(strings.TrimSpace(raw))
	name = strings.TrimPrefix(name, "/")
	if name == "" || strings.HasPrefix(name, "__MACOSX/") {
		return "", false
	}
	cleaned := path.Clean(name)
	if cleaned == "." || strings.HasPrefix(cleaned, "../") || cleaned == ".." || path.IsAbs(cleaned) {
		return "", false
	}
	return cleaned, true
}

func readZipFileBytes(file *zip.File, maxBytes int64) ([]byte, error) {
	if int64(file.UncompressedSize64) > maxBytes {
		return nil, fmt.Errorf("%s is too large", file.Name)
	}
	rc, err := file.Open()
	if err != nil {
		return nil, fmt.Errorf("failed to open %s", file.Name)
	}
	defer rc.Close()
	var buf bytes.Buffer
	if _, err := io.CopyN(&buf, rc, maxBytes+1); err != nil && err != io.EOF {
		return nil, fmt.Errorf("failed to read %s", file.Name)
	}
	if int64(buf.Len()) > maxBytes {
		return nil, fmt.Errorf("%s is too large", file.Name)
	}
	return buf.Bytes(), nil
}

func writeSkillPackageFiles(root string, files map[string][]byte) error {
	if err := os.RemoveAll(root); err != nil {
		return err
	}
	for rel, data := range files {
		clean, ok := cleanZipPath(rel)
		if !ok {
			continue
		}
		target := filepath.Join(root, filepath.FromSlash(clean))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(target, data, 0o644); err != nil {
			return err
		}
	}
	return nil
}

func uniqueSkillPackageDir(base string) string {
	candidate := base
	for i := 2; ; i++ {
		if _, err := os.Stat(candidate); os.IsNotExist(err) {
			return candidate
		}
		candidate = fmt.Sprintf("%s-%d", base, i)
	}
}

func listSkillPackageFiles(root string) ([]skillPackageFileSummary, error) {
	var out []skillPackageFileSummary
	err := filepath.WalkDir(root, func(filePath string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(root, filePath)
		if err != nil {
			return err
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		out = append(out, skillPackageFileSummary{Path: rel, Size: info.Size(), Kind: classifySkillPackagePath(rel)})
		return nil
	})
	sort.SliceStable(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, err
}

func classifySkillPackagePath(rel string) string {
	lower := strings.ToLower(filepath.ToSlash(rel))
	switch {
	case lower == "skill.md":
		return "entry"
	case strings.HasPrefix(lower, "templates/"):
		return "template"
	case strings.HasPrefix(lower, "scripts/"):
		return "script"
	case strings.HasPrefix(lower, "assets/") || strings.HasPrefix(lower, "examples/"):
		return "asset"
	default:
		return "file"
	}
}

func pathDepth(value string) int {
	if value == "" {
		return 0
	}
	return strings.Count(value, "/")
}

func (s *Server) resolveUserSkillPackagePath(userID string, packagePath string) string {
	packagePath = strings.TrimSpace(packagePath)
	if packagePath == "" {
		return ""
	}
	if skillPackageEntrypointExists(packagePath) {
		return packagePath
	}
	sharedRoot := s.userSkillPackageRoot(userID)
	if strings.TrimSpace(s.UserSkillsPackageDir) == "" || sharedRoot == "" {
		return ""
	}
	for _, candidate := range []string{
		filepath.Join(sharedRoot, safeSkillPathSegment(filepath.Base(packagePath), "skill")),
	} {
		if skillPackageEntrypointExists(candidate) {
			return filepath.ToSlash(candidate)
		}
	}
	return ""
}

func (s *Server) userSkillPackageRoot(userID string) string {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return ""
	}
	root := strings.TrimSpace(s.UserSkillsPackageDir)
	if root != "" {
		return filepath.Join(root, "users", safeSkillPathSegment(userID, userID), "skills")
	}
	return process.OpencodeUserSkillsPackageDir(userID)
}

func (s *Server) isUserSkillPackagePath(userID string, packagePath string) bool {
	for _, root := range []string{s.userSkillPackageRoot(userID), process.OpencodeUserSkillsPackageDir(userID)} {
		root = strings.TrimSpace(root)
		if root == "" {
			continue
		}
		rel, err := filepath.Rel(filepath.Clean(root), filepath.Clean(packagePath))
		if err != nil {
			continue
		}
		if rel != "." && !strings.HasPrefix(rel, "..") {
			return true
		}
	}
	return false
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func splitSkillTags(raw string) []string {
	var out []string
	for _, part := range strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == '，' || r == ';' || r == '；' || r == '\n'
	}) {
		part = strings.TrimSpace(part)
		if part != "" {
			out = append(out, part)
		}
	}
	return out
}
