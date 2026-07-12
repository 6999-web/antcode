package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/agentserver/agentserver/internal/sbxstore"
)

type generatedSkillCandidate struct {
	Title           string
	Summary         string
	ContentMarkdown string
}

func (s *Server) requestOpencodeMarkdownResponse(
	sbx *sbxstore.Sandbox,
	pathInfo opencodePathInfo,
	model opencodeModelRef,
	systemPrompt string,
	userPrompt string,
) (string, error) {
	if sbx == nil {
		return "", fmt.Errorf("sandbox is nil")
	}
	client := &http.Client{Timeout: 60 * time.Second}
	baseURL, err := s.resolveOpencodeBaseURL(context.Background(), client, sbx)
	if err != nil {
		return "", err
	}
	directory := strings.TrimSpace(pathInfo.Directory)
	if directory == "" {
		directory = process.WorkspaceStudentProjectsDir
	}

	tempSessionID, err := s.createTemporarySummarySession(client, baseURL, sbx.OpencodeToken, directory)
	if err != nil {
		return "", err
	}
	defer func() {
		_ = s.deleteTemporarySummarySession(client, baseURL, sbx.OpencodeToken, tempSessionID)
	}()

	body := map[string]interface{}{
		"model": map[string]string{
			"providerID": model.ProviderID,
			"modelID":    model.ModelID,
		},
		"system": strings.TrimSpace(systemPrompt),
		"parts": []map[string]string{
			{
				"type": "text",
				"text": userPrompt,
			},
		},
	}
	payload, err := json.Marshal(body)
	if err != nil {
		return "", err
	}

	req, err := http.NewRequest(http.MethodPost, baseURL+"/session/"+tempSessionID+"/message?directory="+url.QueryEscape(directory), bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.SetBasicAuth("opencode", sbx.OpencodeToken)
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
		return "", fmt.Errorf("opencode prompt request failed: %s: %s", resp.Status, strings.TrimSpace(string(respBody)))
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

func (s *Server) requestSkillCandidateViaOpencode(
	sbx *sbxstore.Sandbox,
	pathInfo opencodePathInfo,
	model opencodeModelRef,
	memory *dbpkg.StudentMemory,
	archives []*dbpkg.SessionArchive,
) (*generatedSkillCandidate, error) {
	markdown, err := s.requestOpencodeMarkdownResponse(
		sbx,
		pathInfo,
		model,
		strings.TrimSpace(`
You extract reusable teaching skills from recent OpenCode learning sessions.

Return ONLY markdown using this exact structure:
---
name: kebab-case-skill-name
description: Use when a future OpenCode session needs this reusable workflow; do not use for one-off factual recall.
---

# Skill Title

## Summary
One short paragraph.

## Trigger
- ...

## Procedure
- ...

## Inputs
- ...

## Outputs
- ...

## Failure Handling
- ...

## Evidence
- ...
`),
		buildSkillCandidatePrompt(memory, archives),
	)
	if err != nil {
		return nil, err
	}

	candidate := parseGeneratedSkillCandidate(markdown)
	if candidate == nil {
		return nil, fmt.Errorf("opencode returned an empty skill candidate")
	}
	return candidate, nil
}

func buildSkillCandidatePrompt(memory *dbpkg.StudentMemory, archives []*dbpkg.SessionArchive) string {
	var b strings.Builder
	b.WriteString("Create one durable skill candidate from the following student history.\n\n")

	b.WriteString("<<<LONG_TERM_MEMORY\n")
	if memory != nil && strings.TrimSpace(memory.ContentMarkdown) != "" {
		b.WriteString(strings.TrimSpace(memory.ContentMarkdown))
	} else {
		b.WriteString("(none)")
	}
	b.WriteString("\nLONG_TERM_MEMORY\n\n")

	for i, archive := range archives {
		if archive == nil {
			continue
		}
		fmt.Fprintf(&b, "<<<ARCHIVE_%d\n", i+1)
		if title := strings.TrimSpace(archive.Title); title != "" {
			b.WriteString("Title: " + title + "\n")
		}
		if summary := strings.TrimSpace(archive.Summary); summary != "" {
			b.WriteString("Summary: " + summary + "\n")
		}
		content := strings.TrimSpace(archive.ContentMarkdown)
		if content == "" {
			content = "(empty archive)"
		}
		b.WriteString(clampText(content, 6000))
		fmt.Fprintf(&b, "\nARCHIVE_%d\n\n", i+1)
	}

	b.WriteString("Focus on a reusable teaching pattern, not a one-off chat recap.")
	return b.String()
}

func parseGeneratedSkillCandidate(markdown string) *generatedSkillCandidate {
	text := strings.TrimSpace(markdown)
	if text == "" {
		return nil
	}

	title := extractMarkdownSection(text, "## Title")
	summary := extractMarkdownSection(text, "## Summary")

	if title == "" {
		title = extractFirstMarkdownHeading(text)
	}
	if title == "" {
		title = "Skill Candidate"
	}
	if summary == "" {
		summary = firstBulletOrLine(text)
	}

	return &generatedSkillCandidate{
		Title:           clampText(strings.TrimSpace(title), 120),
		Summary:         clampText(strings.TrimSpace(summary), 300),
		ContentMarkdown: ensureTrailingNewline(text),
	}
}

func extractMarkdownSection(markdown, heading string) string {
	lines := strings.Split(markdown, "\n")
	var out []string
	inSection := false
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == heading {
			inSection = true
			continue
		}
		if inSection && strings.HasPrefix(trimmed, "## ") {
			break
		}
		if inSection {
			out = append(out, line)
		}
	}
	return strings.TrimSpace(strings.Join(out, "\n"))
}

func extractFirstMarkdownHeading(markdown string) string {
	for _, line := range strings.Split(markdown, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "# ") {
			return strings.TrimSpace(strings.TrimPrefix(line, "# "))
		}
	}
	return ""
}
