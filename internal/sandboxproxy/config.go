package sandboxproxy

import (
	"os"
)

// Config holds sandbox-proxy configuration loaded from environment variables.
type Config struct {
	DatabaseURL         string
	ListenAddr          string
	OpencodeAssetDomain string
	OpencodeWebUI       string
}

// LoadConfigFromEnv reads configuration from environment variables.
func LoadConfigFromEnv() Config {
	cfg := Config{
		DatabaseURL:         os.Getenv("DATABASE_URL"),
		ListenAddr:          os.Getenv("LISTEN_ADDR"),
		OpencodeAssetDomain: os.Getenv("OPENCODE_ASSET_DOMAIN"),
		OpencodeWebUI:       os.Getenv("OPENCODE_WEBUI"),
	}

	if cfg.ListenAddr == "" {
		cfg.ListenAddr = ":8082"
	}
	return cfg
}
