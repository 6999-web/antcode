package server

import (
	"os"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/process"
)

const (
	settingKeyDefaultRuntimeProfile = "default_runtime_profile"
	settingKeyDefaultDepsPackIDs    = "default_deps_pack_ids"
	settingKeyDefaultOptionalTools  = "default_optional_tools"

	defaultRuntimeProfile = "fullstack-pk"
)

type RuntimeDefaults struct {
	RuntimeProfile string
	DepsPackIDs    []string
	OptionalTools  []string
}

func applySandboxRuntimeMetadata(opts *process.StartOptions, metadata map[string]interface{}) {
	if opts == nil {
		return
	}
	opts.RuntimeProfile = strings.TrimSpace(metadataStringValue(metadata, sandboxRuntimeProfileKey))
	opts.DepsPackIDs = metadataStringSlice(metadata, sandboxDepsPackIDsKey)
	opts.OptionalTools = metadataStringSlice(metadata, sandboxOptionalToolsKey)
}

func (s *Server) getRuntimeDefaults() RuntimeDefaults {
	defaults := RuntimeDefaults{
		RuntimeProfile: defaultRuntimeProfile,
		DepsPackIDs:    []string{defaultRuntimeProfile},
		OptionalTools:  []string{},
	}

	if value := strings.TrimSpace(os.Getenv("ANTCODE_DEFAULT_RUNTIME_PROFILE")); value != "" {
		defaults.RuntimeProfile = value
	}
	if values := normalizedStringSlice(strings.Split(strings.TrimSpace(os.Getenv("ANTCODE_DEFAULT_DEPS_PACK_IDS")), ",")); values != nil {
		defaults.DepsPackIDs = values
	}
	if values := normalizedStringSlice(strings.Split(strings.TrimSpace(os.Getenv("ANTCODE_DEFAULT_OPTIONAL_TOOLS")), ",")); values != nil {
		defaults.OptionalTools = values
	}

	if value, err := s.DB.GetSystemSetting(settingKeyDefaultRuntimeProfile); err == nil && strings.TrimSpace(value) != "" {
		defaults.RuntimeProfile = strings.TrimSpace(value)
	}
	if value, err := s.DB.GetSystemSetting(settingKeyDefaultDepsPackIDs); err == nil {
		if values := normalizedStringSlice(strings.Split(strings.TrimSpace(value), ",")); values != nil {
			defaults.DepsPackIDs = values
		}
	}
	if value, err := s.DB.GetSystemSetting(settingKeyDefaultOptionalTools); err == nil {
		if values := normalizedStringSlice(strings.Split(strings.TrimSpace(value), ",")); values != nil {
			defaults.OptionalTools = values
		}
	}

	if defaults.RuntimeProfile == "" {
		defaults.RuntimeProfile = defaultRuntimeProfile
	}
	if defaults.DepsPackIDs == nil {
		defaults.DepsPackIDs = []string{defaults.RuntimeProfile}
	}
	if defaults.OptionalTools == nil {
		defaults.OptionalTools = []string{}
	}

	return defaults
}

func metadataStringValue(metadata map[string]interface{}, key string) string {
	if len(metadata) == 0 {
		return ""
	}
	raw, ok := metadata[key]
	if !ok || raw == nil {
		return ""
	}
	if value, ok := raw.(string); ok {
		return strings.TrimSpace(value)
	}
	return ""
}

func metadataStringSlice(metadata map[string]interface{}, key string) []string {
	if len(metadata) == 0 {
		return nil
	}
	raw, ok := metadata[key]
	if !ok || raw == nil {
		return nil
	}
	switch value := raw.(type) {
	case []string:
		return normalizedStringSlice(value)
	case []interface{}:
		items := make([]string, 0, len(value))
		for _, item := range value {
			if text, ok := item.(string); ok {
				items = append(items, text)
			}
		}
		return normalizedStringSlice(items)
	case string:
		if strings.TrimSpace(value) == "" {
			return nil
		}
		return normalizedStringSlice(strings.Split(value, ","))
	default:
		return nil
	}
}

func normalizedStringSlice(values []string) []string {
	if len(values) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, value := range values {
		trimmed := strings.TrimSpace(value)
		if trimmed == "" {
			continue
		}
		if _, exists := seen[trimmed]; exists {
			continue
		}
		seen[trimmed] = struct{}{}
		result = append(result, trimmed)
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

func metadataMapValue(metadata map[string]interface{}, key string) map[string]interface{} {
	if len(metadata) == 0 {
		return nil
	}
	raw, ok := metadata[key]
	if !ok || raw == nil {
		return nil
	}
	value, ok := raw.(map[string]interface{})
	if !ok || len(value) == 0 {
		return nil
	}
	return value
}

func metadataIntValue(metadata map[string]interface{}, key string) int {
	if len(metadata) == 0 {
		return 0
	}
	raw, ok := metadata[key]
	if !ok || raw == nil {
		return 0
	}
	switch value := raw.(type) {
	case int:
		return value
	case int32:
		return int(value)
	case int64:
		return int(value)
	case float64:
		return int(value)
	default:
		return 0
	}
}

func buildPackHealthMetadata(metadata map[string]interface{}, status, reason string) map[string]interface{} {
	entry := map[string]interface{}{
		"status":          strings.TrimSpace(status),
		"checked_at":      time.Now().UTC().Format(time.RFC3339),
		"runtime_profile": strings.TrimSpace(metadataStringValue(metadata, sandboxRuntimeProfileKey)),
		"deps_pack_ids":   metadataStringSlice(metadata, sandboxDepsPackIDsKey),
		"optional_tools":  metadataStringSlice(metadata, sandboxOptionalToolsKey),
	}
	reason = strings.TrimSpace(reason)
	if reason != "" {
		entry["last_error"] = reason
	}
	return entry
}

func sandboxMetadataTimestampValue(metadata map[string]interface{}, key string) *string {
	value := strings.TrimSpace(metadataStringValue(metadata, key))
	if value == "" {
		return nil
	}
	return &value
}

func classifyPackHealthStatus(reason string) string {
	reason = strings.ToLower(strings.TrimSpace(reason))
	if reason == "" {
		return "runtime_started"
	}
	for _, marker := range []string{
		"no course dependency pack found",
		"course workspace environment missing",
		"workspace link source missing",
		"pack init hook missing",
		"tool not found in course python environment",
		"no course python environment found",
	} {
		if strings.Contains(reason, marker) {
			return "missing_pack"
		}
	}
	return "start_failed"
}
