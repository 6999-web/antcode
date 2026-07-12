package sandbox

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/agentserver/agentserver/internal/process"
)

func TestBuildNanoclawConfig_Basic(t *testing.T) {
	result := BuildNanoclawConfig("https://proxy.example.com", "tok-123", "Andy", "", "", "", "", "")
	if !strings.Contains(result, "ANTHROPIC_BASE_URL=https://proxy.example.com") {
		t.Errorf("missing ANTHROPIC_BASE_URL, got: %s", result)
	}
	if !strings.Contains(result, "ANTHROPIC_API_KEY=tok-123") {
		t.Errorf("missing ANTHROPIC_API_KEY, got: %s", result)
	}
	if !strings.Contains(result, "ASSISTANT_NAME=Andy") {
		t.Errorf("missing ASSISTANT_NAME, got: %s", result)
	}
	if !strings.Contains(result, "NANOCLAW_NO_CONTAINER=true") {
		t.Errorf("missing NANOCLAW_NO_CONTAINER, got: %s", result)
	}
	if strings.Contains(result, "NANOCLAW_BRIDGE_URL") {
		t.Errorf("should not contain NANOCLAW_BRIDGE_URL when IM bridge disabled")
	}
	if strings.Contains(result, "NANOCLAW_WEIXIN_BRIDGE_URL") {
		t.Errorf("should not contain NANOCLAW_WEIXIN_BRIDGE_URL when IM bridge disabled")
	}
}

func TestBuildNanoclawConfig_WithWeixin(t *testing.T) {
	result := BuildNanoclawConfig("https://proxy.example.com", "tok-123", "Andy",
		"https://bridge.example.com/weixin", "secret-abc", "", "", "")
	if !strings.Contains(result, "NANOCLAW_BRIDGE_URL=https://bridge.example.com/weixin") {
		t.Errorf("missing NANOCLAW_BRIDGE_URL, got: %s", result)
	}
	if !strings.Contains(result, "NANOCLAW_WEIXIN_BRIDGE_URL=https://bridge.example.com/weixin") {
		t.Errorf("missing NANOCLAW_WEIXIN_BRIDGE_URL (backwards compat), got: %s", result)
	}
	if !strings.Contains(result, "NANOCLAW_BRIDGE_SECRET=secret-abc") {
		t.Errorf("missing NANOCLAW_BRIDGE_SECRET, got: %s", result)
	}
}

func TestBuildNanoclawConfig_BYOK(t *testing.T) {
	result := BuildNanoclawConfig("https://proxy.example.com", "tok-123", "Andy",
		"", "", "https://custom.llm.com", "custom-key-456", "")
	if !strings.Contains(result, "ANTHROPIC_BASE_URL=https://custom.llm.com") {
		t.Errorf("BYOK should override base URL, got: %s", result)
	}
	if !strings.Contains(result, "ANTHROPIC_API_KEY=custom-key-456") {
		t.Errorf("BYOK should override API key, got: %s", result)
	}
}

func TestBuildNanoclawConfig_WithGemini(t *testing.T) {
	result := BuildNanoclawConfig("https://proxy.example.com", "tok-123", "Andy",
		"", "", "", "", "https://gemini-proxy.example.com")
	if !strings.Contains(result, "GOOGLE_GEMINI_BASE_URL=https://gemini-proxy.example.com") {
		t.Errorf("missing GOOGLE_GEMINI_BASE_URL, got: %s", result)
	}
	if !strings.Contains(result, "GEMINI_API_KEY=tok-123") {
		t.Errorf("missing GEMINI_API_KEY, got: %s", result)
	}
}

func TestBuildNanoclawConfig_WithoutGemini(t *testing.T) {
	result := BuildNanoclawConfig("https://proxy.example.com", "tok-123", "Andy",
		"", "", "", "", "")
	if strings.Contains(result, "GOOGLE_GEMINI_BASE_URL") {
		t.Errorf("should not contain GOOGLE_GEMINI_BASE_URL when not configured, got: %s", result)
	}
	if strings.Contains(result, "GEMINI_API_KEY") {
		t.Errorf("should not contain GEMINI_API_KEY when not configured, got: %s", result)
	}
}

func TestBuildNanoclawConfig_GeminiWithBYOK(t *testing.T) {
	result := BuildNanoclawConfig("https://proxy.example.com", "tok-123", "Andy",
		"", "", "https://custom.llm.com", "custom-key-456", "https://gemini-proxy.example.com")
	// BYOK bypasses the proxy — Gemini proxy vars should NOT be injected.
	if strings.Contains(result, "GEMINI_API_KEY") {
		t.Errorf("BYOK should suppress Gemini proxy vars, got: %s", result)
	}
	if strings.Contains(result, "GOOGLE_GEMINI_BASE_URL") {
		t.Errorf("BYOK should suppress Gemini proxy vars, got: %s", result)
	}
}

func TestBuildOpencodeConfigAddsSandboxWatcherIgnores(t *testing.T) {
	result := BuildOpencodeConfig(`{"watcher":{"ignore":["custom/**"]}}`, "tok-123", "https://proxy.example.com/v1", nil)

	var cfg map[string]interface{}
	if err := json.Unmarshal([]byte(result), &cfg); err != nil {
		t.Fatalf("invalid config JSON: %v\n%s", err, result)
	}
	watcher, ok := cfg["watcher"].(map[string]interface{})
	if !ok {
		t.Fatalf("watcher config missing: %#v", cfg)
	}
	rawIgnores, ok := watcher["ignore"].([]interface{})
	if !ok {
		t.Fatalf("watcher.ignore missing: %#v", watcher)
	}
	ignores := make(map[string]bool, len(rawIgnores))
	for _, item := range rawIgnores {
		if value, ok := item.(string); ok {
			ignores[value] = true
		}
	}
	for _, want := range []string{
		"custom/**",
		".agentserver",
		".agentserver/**",
		"**/.agentserver/**",
		".git",
		".git/**",
		"**/.git/**",
		"node_modules",
		"**/node_modules/**",
		"venv",
		"**/venv/**",
		".venv",
		"**/.venv/**",
		"dist",
		"build",
		".cache",
		".next",
		"coverage",
		"*.log",
	} {
		if !ignores[want] {
			t.Fatalf("watcher.ignore missing %q in %#v", want, ignores)
		}
	}
}

func TestBuildOpencodeConfigAddsCustomModelsAndDefaults(t *testing.T) {
	result := BuildOpencodeConfig(
		`{"provider":{"anthropic":{"options":{"baseURL":"http://llmproxy:8081/v1"}}}}`,
		"tok-123",
		"http://inner-model:8000/v1",
		[]process.LLMModel{{ID: "qwen2.5-coder", Name: "Qwen2.5 Coder"}},
	)

	var cfg map[string]interface{}
	if err := json.Unmarshal([]byte(result), &cfg); err != nil {
		t.Fatalf("invalid config JSON: %v\n%s", err, result)
	}
	if cfg["model"] != "antcode/qwen2.5-coder" {
		t.Fatalf("model = %v", cfg["model"])
	}
	if cfg["small_model"] != "antcode/qwen2.5-coder" {
		t.Fatalf("small_model = %v", cfg["small_model"])
	}
	provider := cfg["provider"].(map[string]interface{})
	compatible := provider["antcode"].(map[string]interface{})
	if compatible["npm"] != "@ai-sdk/openai-compatible" {
		t.Fatalf("npm = %v", compatible["npm"])
	}
	options := compatible["options"].(map[string]interface{})
	if options["baseURL"] != "http://inner-model:8000/v1" {
		t.Fatalf("baseURL = %v", options["baseURL"])
	}
	if options["apiKey"] != "tok-123" {
		t.Fatalf("apiKey = %v", options["apiKey"])
	}
	models := compatible["models"].(map[string]interface{})
	model := models["qwen2.5-coder"].(map[string]interface{})
	if model["name"] != "Qwen2.5 Coder" {
		t.Fatalf("model name = %v", model["name"])
	}
}

func TestBuildOpencodeConfigCustomModelsOverrideExistingDefault(t *testing.T) {
	result := BuildOpencodeConfig(
		`{"model":"anthropic/old","small_model":"anthropic/old","provider":{"anthropic":{"models":{"old":{"name":"Old"}},"options":{"baseURL":"http://old.example/v1","apiKey":"old-key"}}}}`,
		"new-key",
		"http://inner-model:8000/v2",
		[]process.LLMModel{{ID: "ayenaspring-pro-001", Name: "内网模型"}},
	)

	var cfg map[string]interface{}
	if err := json.Unmarshal([]byte(result), &cfg); err != nil {
		t.Fatalf("invalid config JSON: %v\n%s", err, result)
	}
	if cfg["model"] != "antcode/ayenaspring-pro-001" {
		t.Fatalf("model = %v", cfg["model"])
	}
	if cfg["small_model"] != "antcode/ayenaspring-pro-001" {
		t.Fatalf("small_model = %v", cfg["small_model"])
	}
	provider := cfg["provider"].(map[string]interface{})
	compatible := provider["antcode"].(map[string]interface{})
	options := compatible["options"].(map[string]interface{})
	if options["baseURL"] != "http://inner-model:8000/v2" {
		t.Fatalf("baseURL = %v", options["baseURL"])
	}
	if options["apiKey"] != "new-key" {
		t.Fatalf("apiKey = %v", options["apiKey"])
	}
}

func TestBuildOpencodeConfigWithSourcesAddsProviderAndDefault(t *testing.T) {
	enabled := true
	result := BuildOpencodeConfigWithSources(
		`{"provider":{"anthropic":{"options":{"baseURL":"http://llmproxy:8081/v1"}}}}`,
		"proxy-token",
		"http://llmproxy:8081/v1",
		nil,
		[]process.LLMSource{{
			ID:      "intranet",
			Name:    "内网接口",
			BaseURL: "https://open.bigmodel.cn/api/paas/v4/",
			APIKey:  "real-key",
			Enabled: &enabled,
			Models: []process.LLMModel{{
				ID:   "glm-5.1",
				Name: "glm-5.1",
			}},
		}},
	)

	var cfg map[string]interface{}
	if err := json.Unmarshal([]byte(result), &cfg); err != nil {
		t.Fatalf("invalid config JSON: %v\n%s", err, result)
	}
	if cfg["model"] != "src_intranet/glm-5.1" {
		t.Fatalf("model = %v", cfg["model"])
	}
	if cfg["small_model"] != "src_intranet/glm-5.1" {
		t.Fatalf("small_model = %v", cfg["small_model"])
	}
	provider := cfg["provider"].(map[string]interface{})
	compatible := provider["src_intranet"].(map[string]interface{})
	if compatible["npm"] != "@ai-sdk/openai-compatible" {
		t.Fatalf("npm = %v", compatible["npm"])
	}
	anthropic := provider["anthropic"].(map[string]interface{})
	anthropicOptions := anthropic["options"].(map[string]interface{})
	if _, ok := anthropicOptions["apiKey"]; ok {
		t.Fatalf("anthropic apiKey should not be injected for source-based config")
	}
	if anthropicOptions["baseURL"] != "http://llmproxy:8081/v1" {
		t.Fatalf("anthropic baseURL = %v", anthropicOptions["baseURL"])
	}
	options := compatible["options"].(map[string]interface{})
	if options["baseURL"] != "https://open.bigmodel.cn/api/paas/v4/" {
		t.Fatalf("baseURL = %v", options["baseURL"])
	}
	if options["apiKey"] != "real-key" {
		t.Fatalf("apiKey = %v", options["apiKey"])
	}
	models := compatible["models"].(map[string]interface{})
	if _, ok := models["glm-5.1"]; !ok {
		t.Fatalf("glm-5.1 model missing: %#v", models)
	}
}
