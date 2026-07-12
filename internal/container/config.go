package container

import "os"

type Config struct {
	Image                    string
	OpenclawImage            string
	MemoryLimit              int64
	NanoCPUs                 int64
	PidsLimit                int64
	NetworkMode              string
	OpencodeConfigContent    string
	OpencodeWebUI            string
	OpenclawWeixinEnabled    bool
	PKUIDevMountEnabled      bool
	PKUIDevDistDir           string
	PKUIDevServeUIFile       string
	PKUIDevSharedDir         string
	PKUIDevStartScript       string
	PKUIDevOfficePreview     string
	AgentServerInternalURL   string
	ManualSkillsHostDir      string
	UserSkillsPackageHostDir string
	OfflinePacksHostDir      string
	OfflinePacksMountPath    string
}

func DefaultConfig() Config {
	return Config{
		Image:                    envOrDefault("AGENT_IMAGE", "agentserver-agent:latest"),
		OpenclawImage:            os.Getenv("OPENCLAW_IMAGE"),
		MemoryLimit:              envInt64OrDefault("AGENT_MEMORY_LIMIT", 2*1024*1024*1024), // 2GB
		NanoCPUs:                 envInt64OrDefault("AGENT_NANO_CPUS", 2_000_000_000),       // 2 CPUs
		PidsLimit:                envInt64OrDefault("AGENT_PIDS_LIMIT", 256),
		NetworkMode:              envOrDefault("AGENT_NETWORK_MODE", "bridge"),
		OpencodeConfigContent:    os.Getenv("OPENCODE_CONFIG_CONTENT"),
		OpencodeWebUI:            os.Getenv("OPENCODE_WEBUI"),
		OpenclawWeixinEnabled:    os.Getenv("OPENCLAW_WEIXIN_ENABLED") == "true",
		PKUIDevMountEnabled:      os.Getenv("PK_UI_DEV_MOUNT") == "true" || os.Getenv("PK_UI_DEV_MOUNT") == "1",
		PKUIDevDistDir:           os.Getenv("PK_UI_DEV_DIST_DIR"),
		PKUIDevServeUIFile:       os.Getenv("PK_UI_DEV_SERVE_UI_FILE"),
		PKUIDevSharedDir:         os.Getenv("PK_UI_DEV_SHARED_DIR"),
		PKUIDevStartScript:       os.Getenv("PK_UI_DEV_START_SCRIPT"),
		PKUIDevOfficePreview:     os.Getenv("PK_UI_DEV_OFFICE_PREVIEW_SERVER"),
		AgentServerInternalURL:   envOrDefault("AGENTSERVER_INTERNAL_URL", "http://server:8080"),
		ManualSkillsHostDir:      os.Getenv("MANUAL_SKILLS_HOST_DIR"),
		UserSkillsPackageHostDir: os.Getenv("USER_SKILLS_PACKAGE_HOST_DIR"),
		OfflinePacksHostDir:      os.Getenv("OFFLINE_PACKS_HOST_DIR"),
		OfflinePacksMountPath:    envOrDefault("OFFLINE_PACKS_MOUNT_PATH", "/opt/antcode/packs"),
	}
}

func envOrDefault(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func envInt64OrDefault(key string, def int64) int64 {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	var n int64
	for _, c := range v {
		if c < '0' || c > '9' {
			return def
		}
		n = n*10 + int64(c-'0')
	}
	return n
}
