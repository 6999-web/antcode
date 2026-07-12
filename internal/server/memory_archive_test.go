package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/agentserver/agentserver/internal/sbxstore"
)

func TestRequestTeachingMemorySummary(t *testing.T) {
	var received struct {
		Model    string `json:"model"`
		System   string `json:"system"`
		Messages []struct {
			Role    string `json:"role"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"messages"`
	}

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		if got := r.Header.Get("x-api-key"); got != "proxy-token-123" {
			t.Fatalf("unexpected x-api-key: %q", got)
		}
		if got := r.Header.Get("anthropic-version"); got != "2023-06-01" {
			t.Fatalf("unexpected anthropic-version: %q", got)
		}
		if err := json.NewDecoder(r.Body).Decode(&received); err != nil {
			t.Fatalf("decode request: %v", err)
		}

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]interface{}{
			"content": []map[string]string{
				{"type": "text", "text": "# Teaching Memory\n\n## Student Profile\n- Learns through examples."},
				{"type": "text", "text": "## Course Progress\n- Finished login page."},
			},
		})
	}))
	defer ts.Close()

	s := &Server{LLMProxyURL: ts.URL}
	sbx := &sbxstore.Sandbox{ProxyToken: "proxy-token-123"}

	out, err := s.requestTeachingMemorySummary(
		sbx,
		"claude-sonnet-4-5",
		"# Teaching Memory\n\n## Student Profile\n- Existing memory.",
		"# Session Archive\n- Archived at: 2026-04-15T10:00:00Z",
		"# Last Class Handoff\n- Continue from the dashboard task.",
	)
	if err != nil {
		t.Fatalf("requestTeachingMemorySummary returned error: %v", err)
	}

	if received.Model != "claude-sonnet-4-5" {
		t.Fatalf("unexpected model: %q", received.Model)
	}
	if !strings.Contains(received.System, "Return ONLY markdown") {
		t.Fatalf("system prompt missing memory instructions: %q", received.System)
	}
	if len(received.Messages) != 1 || len(received.Messages[0].Content) != 1 {
		t.Fatalf("unexpected messages payload: %+v", received.Messages)
	}
	payloadText := received.Messages[0].Content[0].Text
	for _, expected := range []string{
		"<<<CURRENT_TEACHING_MEMORY",
		"<<<LAST_CLASS",
		"<<<ARCHIVE",
		"dashboard task",
	} {
		if !strings.Contains(payloadText, expected) {
			t.Fatalf("payload missing %q: %q", expected, payloadText)
		}
	}

	if !strings.Contains(out, "# Teaching Memory") || !strings.Contains(out, "Finished login page") {
		t.Fatalf("unexpected summary output: %q", out)
	}
}

func TestDetectLatestSessionModel(t *testing.T) {
	sessions := []opencodeSessionInfo{
		{ID: "newer"},
		{ID: "older"},
	}
	sessionMessages := map[string][]opencodeMessage{
		"newer": {
			{
				Info: opencodeMessageInfo{
					Role: "assistant",
				},
			},
			{
				Info: opencodeMessageInfo{
					Role: "user",
					Model: struct {
						ProviderID string `json:"providerID"`
						ModelID    string `json:"modelID"`
					}{
						ProviderID: "anthropic",
						ModelID:    "claude-sonnet-4-5",
					},
				},
			},
		},
	}

	got := detectLatestSessionModel(sessions, sessionMessages)
	if got == nil {
		t.Fatal("expected model, got nil")
	}
	if got.ProviderID != "anthropic" || got.ModelID != "claude-sonnet-4-5" {
		t.Fatalf("unexpected model: %+v", *got)
	}
}

func TestRequestTeachingMemorySummaryViaOpencode(t *testing.T) {
	type createRequest struct{}
	type messageRequest struct {
		Model struct {
			ProviderID string `json:"providerID"`
			ModelID    string `json:"modelID"`
		} `json:"model"`
		System string `json:"system"`
		Parts  []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"parts"`
	}

	var (
		createdSession bool
		deletedSession bool
		gotDirectory   string
		gotMessage     messageRequest
	)

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, ok := r.BasicAuth()
		if !ok || user != "opencode" || pass != "opencode-token-123" {
			t.Fatalf("unexpected basic auth: %v %q %q", ok, user, pass)
		}

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/path":
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]string{"directory": "/home/agent/projects/police training"})
		case r.Method == http.MethodPost && r.URL.Path == "/session":
			createdSession = true
			gotDirectory = r.URL.Query().Get("directory")
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]string{"id": "temp-session-1"})
		case r.Method == http.MethodPost && r.URL.Path == "/session/temp-session-1/message":
			if err := json.NewDecoder(r.Body).Decode(&gotMessage); err != nil {
				t.Fatalf("decode message request: %v", err)
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]interface{}{
				"info": map[string]string{"role": "assistant"},
				"parts": []map[string]string{
					{"type": "text", "text": "# Teaching Memory"},
					{"type": "text", "text": "## Course Progress\n- Continue dashboard work."},
				},
			})
		case r.Method == http.MethodDelete && r.URL.Path == "/session/temp-session-1":
			deletedSession = true
			w.WriteHeader(http.StatusNoContent)
		default:
			t.Fatalf("unexpected request: %s %s", r.Method, r.URL.String())
		}
	}))
	defer ts.Close()

	s := &Server{}
	sbx := &sbxstore.Sandbox{
		PodIP:         strings.TrimPrefix(ts.URL, "http://"),
		OpencodeToken: "opencode-token-123",
	}

	out, err := s.requestTeachingMemorySummaryViaOpencode(
		sbx,
		opencodePathInfo{Directory: "/home/agent/projects/police training"},
		opencodeModelRef{ProviderID: "anthropic", ModelID: "claude-sonnet-4-5"},
		"# Teaching Memory\n\n## Student Profile\n- Existing memory.",
		"# Session Archive\n- Archived at: 2026-04-15T10:00:00Z",
		"# Last Class Handoff\n- Continue from the dashboard task.",
	)
	if err != nil {
		t.Fatalf("requestTeachingMemorySummaryViaOpencode returned error: %v", err)
	}

	if !createdSession {
		t.Fatal("expected temporary session to be created")
	}
	if !deletedSession {
		t.Fatal("expected temporary session to be deleted")
	}
	if gotDirectory != "/home/agent/projects/police training" {
		t.Fatalf("unexpected directory: %q", gotDirectory)
	}
	if gotMessage.Model.ProviderID != "anthropic" || gotMessage.Model.ModelID != "claude-sonnet-4-5" {
		t.Fatalf("unexpected model payload: %+v", gotMessage.Model)
	}
	if !strings.Contains(gotMessage.System, "Return ONLY markdown") {
		t.Fatalf("unexpected system prompt: %q", gotMessage.System)
	}
	if len(gotMessage.Parts) != 1 {
		t.Fatalf("unexpected parts payload: %+v", gotMessage.Parts)
	}
	if !strings.Contains(gotMessage.Parts[0].Text, "<<<CURRENT_TEACHING_MEMORY") ||
		!strings.Contains(gotMessage.Parts[0].Text, "<<<LAST_CLASS") ||
		!strings.Contains(gotMessage.Parts[0].Text, "<<<ARCHIVE") {
		t.Fatalf("unexpected prompt payload: %q", gotMessage.Parts[0].Text)
	}
	if !strings.Contains(out, "# Teaching Memory") || !strings.Contains(out, "Continue dashboard work") {
		t.Fatalf("unexpected summary output: %q", out)
	}
}

func TestIsDefaultTeachingMemoryContent(t *testing.T) {
	defaultContent := `# Teaching Memory

This file stores long-lived learning context for one student.

Keep this file concise and keep it updated across classes.

Suggested sections:
- Student profile: current skill level, preferred language, recurring weaknesses
- Course progress: modules completed, modules in progress, pending tasks
- Important constraints: environment notes, project paths, tool limitations
- Useful reminders: coding habits to reinforce next time

Update this file whenever the student asks you to remember something important
for future classes.`

	if !isDefaultTeachingMemoryContent(defaultContent) {
		t.Fatal("expected default teaching memory template to be detected")
	}

	updatedContent := `# Teaching Memory

## Student profile
- Prefers Chinese explanations with concrete Docker commands.

## Course progress
- Completed sandbox archive verification.`

	if isDefaultTeachingMemoryContent(updatedContent) {
		t.Fatal("expected updated teaching memory to be persisted")
	}
}
