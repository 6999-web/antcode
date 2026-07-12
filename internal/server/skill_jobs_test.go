package server

import (
	"database/sql"
	"encoding/json"
	"testing"
	"time"

	dbpkg "github.com/agentserver/agentserver/internal/db"
)

func TestBuildSkillCandidateMetadata(t *testing.T) {
	generatedAt := time.Date(2026, 4, 16, 4, 5, 6, 0, time.UTC)
	metaRaw, err := buildSkillCandidateMetadata(
		&dbpkg.ArchiveJob{
			ID:          "ajob_123",
			WorkspaceID: sql.NullString{String: "ws_1", Valid: true},
		},
		skillJobPayload{
			Trigger:         "pause",
			SourceJobID:     "ajob_archive_1",
			SourceSandboxID: "sbx_1",
		},
		&dbpkg.StudentMemory{
			ID:               "mem_1",
			MemoryKind:       "teaching_memory",
			Version:          3,
			SourceArchiveIDs: []string{"arch_1", "arch_2"},
			UpdatedAt:        generatedAt.Add(-time.Minute),
		},
		[]*dbpkg.SessionArchive{
			{ID: "arch_1"},
			{ID: "arch_2"},
		},
		"opencode",
		&opencodeModelRef{ProviderID: "anthropic", ModelID: "claude-sonnet"},
		"/home/agent/projects/demo",
		generatedAt,
	)
	if err != nil {
		t.Fatalf("buildSkillCandidateMetadata() error = %v", err)
	}

	var meta map[string]interface{}
	if err := json.Unmarshal(metaRaw, &meta); err != nil {
		t.Fatalf("json.Unmarshal() error = %v", err)
	}

	if got := meta["generation_mode"]; got != "opencode" {
		t.Fatalf("generation_mode = %v, want opencode", got)
	}
	if got := meta["source_directory"]; got != "/home/agent/projects/demo" {
		t.Fatalf("source_directory = %v, want project directory", got)
	}
	if got := meta["source_sandbox_id"]; got != "sbx_1" {
		t.Fatalf("source_sandbox_id = %v, want sbx_1", got)
	}

	model, ok := meta["source_model"].(map[string]interface{})
	if !ok {
		t.Fatalf("source_model = %#v, want object", meta["source_model"])
	}
	if model["provider_id"] != "anthropic" || model["model_id"] != "claude-sonnet" {
		t.Fatalf("source_model = %#v, want provider/model ids", model)
	}

	memory, ok := meta["teaching_memory"].(map[string]interface{})
	if !ok {
		t.Fatalf("teaching_memory = %#v, want object", meta["teaching_memory"])
	}
	if memory["id"] != "mem_1" {
		t.Fatalf("teaching_memory.id = %v, want mem_1", memory["id"])
	}
}

func TestMarshalableModelRef(t *testing.T) {
	if got := marshalableModelRef(nil); got != nil {
		t.Fatalf("marshalableModelRef(nil) = %#v, want nil", got)
	}

	if got := marshalableModelRef(&opencodeModelRef{ProviderID: " ", ModelID: "x"}); got != nil {
		t.Fatalf("marshalableModelRef(invalid) = %#v, want nil", got)
	}

	got, ok := marshalableModelRef(&opencodeModelRef{ProviderID: "openai", ModelID: "gpt-5"}).(map[string]string)
	if !ok {
		t.Fatalf("marshalableModelRef(valid) type = %T, want map[string]string", marshalableModelRef(&opencodeModelRef{ProviderID: "openai", ModelID: "gpt-5"}))
	}
	if got["provider_id"] != "openai" || got["model_id"] != "gpt-5" {
		t.Fatalf("marshalableModelRef(valid) = %#v, want provider/model ids", got)
	}
}
