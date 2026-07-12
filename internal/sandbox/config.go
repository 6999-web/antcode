package sandbox

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"

	"github.com/agentserver/agentserver/internal/process"
)

// Config holds configuration for the K8s sandbox backend.
type Config struct {
	AgentserverNamespace       string
	Image                      string
	SessionStorageSize         string
	StorageClassName           string
	RuntimeClassName           string
	OpencodePort               int
	OpencodeConfigContent      string // JSON config injected via OPENCODE_CONFIG_CONTENT
	OpenclawImage              string
	OpenclawPort               int
	OpenclawRuntimeClassName   string
	OpenclawWeixinEnabled      bool
	NanoclawImage              string
	NanoclawRuntimeClassName   string
	NanoclawIMBridgeEnabled    bool
	NanoclawBridgeBaseURL      string // agentserver internal URL for NanoClaw pods to call back (e.g. "http://agentserver:8080")
	NanoclawModel              string // Claude Code model override (e.g. "claude-opus-4-6")
	GeminiProxyBaseURL         string // Gemini proxy base URL without path (e.g. "http://llmproxy:8081")
	ClaudeCodeImage            string
	ClaudeCodeRuntimeClassName string
	ClaudeCodePort             int    // default 7681 (ttyd)
	AgentServerInternalURL     string // agentserver API URL for sandbox MCP bridge (e.g. "http://agentserver.agentserver.svc:8080")
	OfflinePacksPVC            string // shared PVC containing hydrated offline packs
	OfflinePacksPVCSubPath     string // optional subPath within the shared PVC
	OfflinePacksMountPath      string // mount path inside the sandbox
}

// DefaultConfig returns a Config populated from environment variables with sensible defaults.
func DefaultConfig() Config {
	return Config{
		AgentserverNamespace:       envOrDefault("AGENTSERVER_NAMESPACE", "default"),
		Image:                      envOrDefault("AGENT_IMAGE", "agentserver-agent:latest"),
		SessionStorageSize:         envOrDefault("SESSION_STORAGE_SIZE", "5Gi"),
		StorageClassName:           os.Getenv("STORAGE_CLASS"),
		RuntimeClassName:           os.Getenv("RUNTIME_CLASS"),
		OpencodePort:               4096,
		OpencodeConfigContent:      os.Getenv("OPENCODE_CONFIG_CONTENT"),
		OpenclawImage:              os.Getenv("OPENCLAW_IMAGE"),
		OpenclawPort:               18789,
		OpenclawRuntimeClassName:   os.Getenv("OPENCLAW_RUNTIME_CLASS"),
		OpenclawWeixinEnabled:      os.Getenv("OPENCLAW_WEIXIN_ENABLED") == "true",
		NanoclawImage:              os.Getenv("NANOCLAW_IMAGE"),
		NanoclawRuntimeClassName:   os.Getenv("NANOCLAW_RUNTIME_CLASS"),
		NanoclawIMBridgeEnabled:    os.Getenv("NANOCLAW_IM_BRIDGE_ENABLED") == "true" || os.Getenv("NANOCLAW_WEIXIN_ENABLED") == "true",
		NanoclawBridgeBaseURL:      os.Getenv("NANOCLAW_BRIDGE_BASE_URL"),
		NanoclawModel:              os.Getenv("NANOCLAW_MODEL"),
		GeminiProxyBaseURL:         os.Getenv("GOOGLE_GEMINI_BASE_URL"),
		ClaudeCodeImage:            os.Getenv("CLAUDECODE_IMAGE"),
		ClaudeCodeRuntimeClassName: os.Getenv("CLAUDECODE_RUNTIME_CLASS"),
		ClaudeCodePort:             7681,
		AgentServerInternalURL:     os.Getenv("AGENTSERVER_INTERNAL_URL"),
		OfflinePacksPVC:            os.Getenv("OFFLINE_PACKS_PVC"),
		OfflinePacksPVCSubPath:     os.Getenv("OFFLINE_PACKS_PVC_SUBPATH"),
		OfflinePacksMountPath:      envOrDefault("OFFLINE_PACKS_MOUNT_PATH", "/opt/antcode/packs"),
	}
}

func envOrDefault(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

const openAICompatibleProviderID = "antcode"

func providerKeyForSource(source process.LLMSource, fallbackIndex int) string {
	id := strings.TrimSpace(source.ID)
	if id == "" {
		id = strings.ToLower(strings.TrimSpace(source.Name))
	}
	if id == "" {
		id = fmt.Sprintf("source_%d", fallbackIndex)
	}
	id = strings.NewReplacer("-", "_", " ", "_", "/", "_", ".", "_").Replace(id)
	if id == openAICompatibleProviderID {
		return id
	}
	return "src_" + id
}

func mergeEnabledProviders(existing interface{}, additions []string) []string {
	seen := make(map[string]struct{})
	var out []string
	add := func(value string) {
		value = strings.TrimSpace(value)
		if value == "" {
			return
		}
		if _, ok := seen[value]; ok {
			return
		}
		seen[value] = struct{}{}
		out = append(out, value)
	}
	switch values := existing.(type) {
	case []interface{}:
		for _, item := range values {
			if text, ok := item.(string); ok {
				add(text)
			}
		}
	case []string:
		for _, item := range values {
			add(item)
		}
	}
	for _, item := range additions {
		add(item)
	}
	return out
}

// BuildOpencodeConfig merges the per-sandbox proxy token into the base opencode
// config JSON. When custom models are provided, they are exposed through a
// dedicated OpenAI-compatible provider so OpenCode can list and select them as
// normal models. Optional instruction paths are appended to config.instructions
// so each new OpenCode session loads classroom memory files from persistent
// storage.
func BuildOpencodeConfig(baseConfig, apiKey, overrideBaseURL string, customModels []process.LLMModel, instructionPaths ...string) string {
	return BuildOpencodeConfigWithSources(baseConfig, apiKey, overrideBaseURL, customModels, nil, instructionPaths...)
}

func BuildOpencodeConfigWithSources(baseConfig, apiKey, overrideBaseURL string, customModels []process.LLMModel, sources []process.LLMSource, instructionPaths ...string) string {
	// Parse the user-provided base config (from OPENCODE_CONFIG_CONTENT / values.yaml).
	var cfg map[string]interface{}
	if baseConfig != "" {
		if err := json.Unmarshal([]byte(baseConfig), &cfg); err != nil {
			cfg = make(map[string]interface{})
		}
	} else {
		cfg = make(map[string]interface{})
	}

	provider, _ := cfg["provider"].(map[string]interface{})
	if provider == nil {
		provider = make(map[string]interface{})
	}
	anthropic, _ := provider["anthropic"].(map[string]interface{})
	if anthropic == nil {
		anthropic = make(map[string]interface{})
	}
	options, _ := anthropic["options"].(map[string]interface{})
	if options == nil {
		options = make(map[string]interface{})
	}

	// Inject provider.anthropic.options.apiKey with per-sandbox token only for
	// the legacy single-provider path. Multi-source BYOK config is represented
	// by dedicated OpenAI-compatible providers below, and should not make the
	// built-in Anthropic provider look connected with an incompatible base URL.
	if apiKey != "" && len(sources) == 0 {
		options["apiKey"] = apiKey
		if overrideBaseURL != "" {
			options["baseURL"] = overrideBaseURL
		}
	}
	anthropic["options"] = options

	if len(sources) > 0 {
		var firstProviderModel string
		var enabledProviderKeys []string
		for i, source := range sources {
			if source.Enabled != nil && !*source.Enabled {
				continue
			}
			providerKey := providerKeyForSource(source, i+1)
			compatible, _ := provider[providerKey].(map[string]interface{})
			if compatible == nil {
				compatible = make(map[string]interface{})
			}
			compatible["npm"] = "@ai-sdk/openai-compatible"
			if _, ok := compatible["name"].(string); !ok || strings.TrimSpace(compatible["name"].(string)) == "" {
				name := strings.TrimSpace(source.Name)
				if name == "" {
					name = "模型源"
				}
				compatible["name"] = name
			}
			compatibleOptions, _ := compatible["options"].(map[string]interface{})
			if compatibleOptions == nil {
				compatibleOptions = make(map[string]interface{})
			}
			if baseURL := strings.TrimSpace(source.BaseURL); baseURL != "" {
				compatibleOptions["baseURL"] = baseURL
			}
			if key := strings.TrimSpace(source.APIKey); key != "" {
				compatibleOptions["apiKey"] = key
			}
			compatible["options"] = compatibleOptions

			models, _ := compatible["models"].(map[string]interface{})
			if models == nil {
				models = make(map[string]interface{})
			}
			firstModelID := ""
			for _, m := range source.Models {
				id := strings.TrimSpace(m.ID)
				if id == "" {
					continue
				}
				name := strings.TrimSpace(m.Name)
				if name == "" {
					name = id
				}
				models[id] = buildOpenCodeModelConfig(m, name)
				if firstModelID == "" {
					firstModelID = id
				}
			}
			if len(models) > 0 {
				compatible["models"] = models
			}
			if firstModelID != "" {
				enabledProviderKeys = append(enabledProviderKeys, providerKey)
				if firstProviderModel == "" {
					firstProviderModel = providerKey + "/" + firstModelID
				}
			}
			provider[providerKey] = compatible
		}
		if len(enabledProviderKeys) > 0 {
			cfg["enabled_providers"] = mergeEnabledProviders(cfg["enabled_providers"], enabledProviderKeys)
		}
		if firstProviderModel != "" {
			cfg["model"] = firstProviderModel
			cfg["small_model"] = firstProviderModel
		}
	} else if len(customModels) > 0 {
		compatible, _ := provider[openAICompatibleProviderID].(map[string]interface{})
		if compatible == nil {
			compatible = make(map[string]interface{})
		}
		compatible["npm"] = "@ai-sdk/openai-compatible"
		if _, ok := compatible["name"].(string); !ok {
			compatible["name"] = "Antcode Models"
		}
		compatibleOptions, _ := compatible["options"].(map[string]interface{})
		if compatibleOptions == nil {
			compatibleOptions = make(map[string]interface{})
		}
		if overrideBaseURL != "" {
			compatibleOptions["baseURL"] = overrideBaseURL
		}
		if apiKey != "" {
			compatibleOptions["apiKey"] = apiKey
		}
		compatible["options"] = compatibleOptions

		models, _ := compatible["models"].(map[string]interface{})
		if models == nil {
			models = make(map[string]interface{})
		}
		var firstModelID string
		for _, m := range customModels {
			id := strings.TrimSpace(m.ID)
			if id == "" {
				continue
			}
			name := strings.TrimSpace(m.Name)
			if name == "" {
				name = id
			}
			models[id] = map[string]interface{}{"name": name}
			if firstModelID == "" {
				firstModelID = id
			}
		}
		if len(models) > 0 {
			compatible["models"] = models
		}
		if firstModelID != "" {
			cfg["enabled_providers"] = mergeEnabledProviders(cfg["enabled_providers"], []string{openAICompatibleProviderID})
			cfg["model"] = openAICompatibleProviderID + "/" + firstModelID
			cfg["small_model"] = openAICompatibleProviderID + "/" + firstModelID
		}
		provider[openAICompatibleProviderID] = compatible
	}

	provider["anthropic"] = anthropic
	cfg["provider"] = provider

	if len(instructionPaths) > 0 {
		var merged []interface{}
		if existing, ok := cfg["instructions"].([]interface{}); ok {
			merged = append(merged, existing...)
		}
		seen := make(map[string]struct{}, len(merged)+len(instructionPaths))
		for _, item := range merged {
			if text, ok := item.(string); ok && text != "" {
				seen[text] = struct{}{}
			}
		}
		for _, p := range instructionPaths {
			if p == "" {
				continue
			}
			if _, ok := seen[p]; ok {
				continue
			}
			merged = append(merged, p)
			seen[p] = struct{}{}
		}
		if len(merged) > 0 {
			cfg["instructions"] = merged
		}
	}

	ensureWatcherIgnore(&cfg, sandboxWatcherIgnorePatterns()...)

	b, _ := json.Marshal(cfg)
	return string(b)
}

func buildOpenCodeModelConfig(model process.LLMModel, name string) map[string]interface{} {
	cfg := map[string]interface{}{"name": name}
	modelType := strings.TrimSpace(model.Type)
	if modelType == "" {
		modelType = strings.TrimSpace(model.Category)
	}
	if modelType != "" {
		cfg["type"] = modelType
		cfg["category"] = modelType
	}
	if model.ToolCall != nil {
		cfg["tool_call"] = *model.ToolCall
	}
	if model.Temperature != nil {
		cfg["temperature"] = *model.Temperature
	}
	if model.Reasoning != nil {
		cfg["reasoning"] = *model.Reasoning
	}
	if model.Interleaved != nil && len(model.Interleaved) > 0 {
		cfg["interleaved"] = model.Interleaved
	}
	// In the intranet OpenAI-compatible path, uploaded files are stored in the
	// workspace and referenced by path. Many compatible gateways only accept
	// text message parts and fail when OpenCode forwards `file` parts from
	// history, so keep provider-facing model input text-only here.
	cfg["attachment"] = false
	cfg["modalities"] = map[string][]string{
		"input":  {"text"},
		"output": {"text"},
	}
	if model.Limit != nil && len(model.Limit) > 0 {
		cfg["limit"] = model.Limit
	}
	return cfg
}

func ensureWatcherIgnore(cfg *map[string]interface{}, patterns ...string) {
	if cfg == nil {
		return
	}
	root := *cfg
	watcher, _ := root["watcher"].(map[string]interface{})
	if watcher == nil {
		watcher = make(map[string]interface{})
	}
	var merged []interface{}
	if existing, ok := watcher["ignore"].([]interface{}); ok {
		merged = append(merged, existing...)
	}
	seen := make(map[string]struct{}, len(merged)+len(patterns))
	for _, item := range merged {
		if text, ok := item.(string); ok && text != "" {
			seen[text] = struct{}{}
		}
	}
	for _, pattern := range patterns {
		pattern = strings.TrimSpace(pattern)
		if pattern == "" {
			continue
		}
		if _, ok := seen[pattern]; ok {
			continue
		}
		merged = append(merged, pattern)
		seen[pattern] = struct{}{}
	}
	if len(merged) > 0 {
		watcher["ignore"] = merged
		root["watcher"] = watcher
	}
}

func sandboxWatcherIgnorePatterns() []string {
	return []string{
		".agentserver",
		".agentserver/**",
		"**/.agentserver/**",
		".git",
		".git/**",
		"**/.git/**",
		"node_modules",
		"node_modules/**",
		"**/node_modules/**",
		"venv",
		"venv/**",
		"**/venv/**",
		".venv",
		".venv/**",
		"**/.venv/**",
		"dist",
		"dist/**",
		"**/dist/**",
		"build",
		"build/**",
		"**/build/**",
		".cache",
		".cache/**",
		"**/.cache/**",
		".next",
		".next/**",
		"**/.next/**",
		"coverage",
		"coverage/**",
		"**/coverage/**",
		"*.log",
		"**/*.log",
	}
}

// ExtractProxyBaseURL extracts provider.anthropic.options.baseURL from the
// opencode config JSON. Used by sandbox managers that need the proxy URL
// (e.g. for openclaw config).
func ExtractProxyBaseURL(configJSON string) string {
	if configJSON == "" {
		return ""
	}
	var cfg map[string]interface{}
	if err := json.Unmarshal([]byte(configJSON), &cfg); err != nil {
		return ""
	}
	provider, _ := cfg["provider"].(map[string]interface{})
	if provider == nil {
		return ""
	}
	anthropic, _ := provider["anthropic"].(map[string]interface{})
	if anthropic == nil {
		return ""
	}
	options, _ := anthropic["options"].(map[string]interface{})
	if options == nil {
		return ""
	}
	baseURL, _ := options["baseURL"].(string)
	return baseURL
}

// BuildOpenclawConfig returns the openclaw.json content with gateway settings
// and optional Anthropic proxy credentials. The gatewayToken is written into
// gateway.auth.token so that the gateway and Control UI share the same secret;
// without this, OpenClaw v2026.3.12+ auto-generates a random token on startup
// that won't match the token our proxy injects.
func BuildOpenclawConfig(proxyBaseURL, proxyToken, gatewayToken string, customModels []process.LLMModel) string {
	type modelDef struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	type provider struct {
		BaseURL string     `json:"baseUrl"`
		APIKey  string     `json:"apiKey"`
		API     string     `json:"api"`
		Models  []modelDef `json:"models"`
	}
	type gatewayAuth struct {
		Token string `json:"token,omitempty"`
	}
	type config struct {
		Gateway struct {
			Auth           *gatewayAuth `json:"auth,omitempty"`
			TrustedProxies []string     `json:"trustedProxies,omitempty"`
			ControlUI      struct {
				Enabled             bool `json:"enabled,omitempty"`
				AllowInsecureAuth   bool `json:"allowInsecureAuth,omitempty"`
				AllowOriginFallback bool `json:"dangerouslyAllowHostHeaderOriginFallback,omitempty"`
				DisableDeviceAuth   bool `json:"dangerouslyDisableDeviceAuth,omitempty"`
			} `json:"controlUi"`
		} `json:"gateway"`
		Models *struct {
			Providers map[string]provider `json:"providers"`
		} `json:"models,omitempty"`
	}

	var c config
	if gatewayToken != "" {
		c.Gateway.Auth = &gatewayAuth{Token: gatewayToken}
	}
	// Trust cluster-internal proxy IPs so the gateway reads our injected
	// Authorization header and X-Forwarded-For on WebSocket upgrades.
	c.Gateway.TrustedProxies = []string{"10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"}
	c.Gateway.ControlUI.Enabled = true
	c.Gateway.ControlUI.AllowInsecureAuth = true
	c.Gateway.ControlUI.AllowOriginFallback = true
	c.Gateway.ControlUI.DisableDeviceAuth = true

	if proxyBaseURL != "" && proxyToken != "" {
		models := []modelDef{
			{ID: "claude-opus-4-6", Name: "Claude Opus 4.6"},
			{ID: "claude-opus-4-5", Name: "Claude Opus 4.5"},
			{ID: "claude-sonnet-4-6", Name: "Claude Sonnet 4.6"},
			{ID: "claude-sonnet-4-5", Name: "Claude Sonnet 4.5"},
			{ID: "claude-haiku-4-5", Name: "Claude Haiku 4.5"},
		}
		if len(customModels) > 0 {
			models = make([]modelDef, len(customModels))
			for i, m := range customModels {
				models[i] = modelDef{ID: m.ID, Name: m.Name}
			}
		}
		c.Models = &struct {
			Providers map[string]provider `json:"providers"`
		}{
			Providers: map[string]provider{
				"anthropic": {
					BaseURL: proxyBaseURL,
					APIKey:  proxyToken,
					API:     "anthropic-messages",
					Models:  models,
				},
			},
		}
	}

	b, _ := json.Marshal(c)
	return string(b)
}

// BuildNanoclawConfig returns the environment variable content for a nanoclaw
// container. When byokBaseURL and byokAPIKey are non-empty (BYOK mode), they
// override the default proxy credentials.
func BuildNanoclawConfig(proxyBaseURL, proxyToken, assistantName string, imBridgeURL, bridgeSecret string, byokBaseURL, byokAPIKey string, geminiProxyBaseURL string) string {
	baseURL := proxyBaseURL
	apiKey := proxyToken
	if byokBaseURL != "" {
		baseURL = byokBaseURL
		apiKey = byokAPIKey
	}
	var lines []string
	lines = append(lines, "ANTHROPIC_BASE_URL="+baseURL)
	lines = append(lines, "ANTHROPIC_API_KEY="+apiKey)
	if assistantName == "" {
		assistantName = "Andy"
	}
	lines = append(lines, "ASSISTANT_NAME="+assistantName)
	lines = append(lines, "NANOCLAW_NO_CONTAINER=true")
	if imBridgeURL != "" {
		lines = append(lines, "NANOCLAW_BRIDGE_URL="+imBridgeURL)
		// Backwards compat (remove after all pods updated)
		lines = append(lines, "NANOCLAW_WEIXIN_BRIDGE_URL="+imBridgeURL)
	}
	if bridgeSecret != "" {
		lines = append(lines, "NANOCLAW_BRIDGE_SECRET="+bridgeSecret)
	}
	// Inject Gemini proxy credentials only when not in BYOK mode.
	// BYOK bypasses the proxy, so the BYOK key is not a valid proxy token.
	if geminiProxyBaseURL != "" && byokBaseURL == "" {
		lines = append(lines, "GOOGLE_GEMINI_BASE_URL="+geminiProxyBaseURL)
		lines = append(lines, "GEMINI_API_KEY="+proxyToken)
	}
	return strings.Join(lines, "\n") + "\n"
}
