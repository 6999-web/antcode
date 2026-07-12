package cmd

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/agentserver/agentserver/internal/container"
	"github.com/agentserver/agentserver/internal/nodeagent"
	"github.com/spf13/cobra"
)

var (
	sandboxNodeListenAddr     string
	sandboxNodeID             string
	sandboxNodeToken          string
	sandboxNodeAgentImage     string
	sandboxNodeServerURL      string
	sandboxNodeInternalURL    string
	sandboxNodeHeartbeat      time.Duration
	sandboxNodeCapacityCPU    int
	sandboxNodeCapacityMemory int64
)

var sandboxNodeCmd = &cobra.Command{
	Use:   "sandboxnode",
	Short: "Start a remote sandbox node agent",
	Long:  `Start the lightweight sandbox node agent that creates and manages Docker sandboxes on this machine.`,
	Run: func(cmd *cobra.Command, args []string) {
		if sandboxNodeListenAddr == "" {
			sandboxNodeListenAddr = envOrDefault("SANDBOX_NODE_LISTEN_ADDR", ":8090")
		}
		if sandboxNodeID == "" {
			sandboxNodeID = envOrDefault("SANDBOX_NODE_ID", "local-node")
		}
		if sandboxNodeToken == "" {
			sandboxNodeToken = os.Getenv("SANDBOX_NODE_TOKEN")
		}
		if sandboxNodeAgentImage == "" {
			sandboxNodeAgentImage = os.Getenv("AGENT_IMAGE")
		}
		if sandboxNodeServerURL == "" {
			sandboxNodeServerURL = envOrDefault("SANDBOX_SERVER_URL", "")
		}
		if sandboxNodeInternalURL == "" {
			sandboxNodeInternalURL = envOrDefault("SANDBOX_NODE_INTERNAL_URL", "http://sandboxnode:8090")
		}
		if sandboxNodeHeartbeat <= 0 {
			if raw := strings.TrimSpace(os.Getenv("SANDBOX_NODE_HEARTBEAT_INTERVAL")); raw != "" {
				if d, err := time.ParseDuration(raw); err == nil {
					sandboxNodeHeartbeat = d
				}
			}
		}
		if sandboxNodeHeartbeat <= 0 {
			sandboxNodeHeartbeat = 30 * time.Second
		}
		if sandboxNodeCapacityCPU <= 0 {
			sandboxNodeCapacityCPU = intEnvOrDefault("SANDBOX_NODE_CAPACITY_CPU", runtime.NumCPU()*1000)
		}
		if sandboxNodeCapacityMemory <= 0 {
			sandboxNodeCapacityMemory = int64EnvOrDefault("SANDBOX_NODE_CAPACITY_MEMORY", detectHostMemoryBytes())
		}

		cfg := container.DefaultConfig()
		if strings.TrimSpace(sandboxNodeAgentImage) != "" {
			cfg.Image = sandboxNodeAgentImage
		}
		mgr, err := container.NewManager(cfg)
		if err != nil {
			log.Fatalf("Docker backend unavailable: %v", err)
		}
		defer mgr.Close()

		if strings.TrimSpace(sandboxNodeToken) == "" {
			log.Printf("Warning: SANDBOX_NODE_TOKEN is empty; node API authentication is disabled")
		}
		srv := &http.Server{
			Addr: sandboxNodeListenAddr,
			Handler: nodeagent.New(nodeagent.Config{
				NodeID:         sandboxNodeID,
				Token:          sandboxNodeToken,
				CapacityCPU:    sandboxNodeCapacityCPU,
				CapacityMemory: sandboxNodeCapacityMemory,
				Version:        Version,
				BuildCommit:    BuildCommit,
				NodeImage:      envOrDefault("SANDBOX_NODE_IMAGE", "agentserver-sandboxnode:latest"),
				AgentImage:     sandboxNodeAgentImage,
			}, mgr).Router(),
			ReadHeaderTimeout: 10 * time.Second,
		}

		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		if strings.TrimSpace(sandboxNodeServerURL) != "" && strings.TrimSpace(sandboxNodeToken) != "" {
			go runSandboxNodeControlPlane(ctx, sandboxNodeServerURL, sandboxNodeID, sandboxNodeToken, sandboxNodeInternalURL, sandboxNodeHeartbeat, sandboxNodeCapacityCPU, sandboxNodeCapacityMemory)
		} else {
			log.Printf("Sandbox node heartbeat disabled (server url or token missing)")
		}

		go func() {
			log.Printf("Starting sandbox node %s on %s (image: %s)", sandboxNodeID, sandboxNodeListenAddr, cfg.Image)
			if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				log.Fatalf("sandbox node server failed: %v", err)
			}
		}()

		stop := make(chan os.Signal, 1)
		signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
		<-stop

		shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer shutdownCancel()
		cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			log.Printf("sandbox node shutdown failed: %v", err)
		}
	},
}

func init() {
	sandboxNodeCmd.Flags().StringVar(&sandboxNodeListenAddr, "listen-addr", "", "listen address (default: SANDBOX_NODE_LISTEN_ADDR or :8090)")
	sandboxNodeCmd.Flags().StringVar(&sandboxNodeID, "node-id", "", "sandbox node id (default: SANDBOX_NODE_ID or local-node)")
	sandboxNodeCmd.Flags().StringVar(&sandboxNodeToken, "node-token", "", "bearer token for node API auth (default: SANDBOX_NODE_TOKEN)")
	sandboxNodeCmd.Flags().StringVar(&sandboxNodeAgentImage, "agent-image", "", "sandbox image to run (default: AGENT_IMAGE)")
	sandboxNodeCmd.Flags().StringVar(&sandboxNodeServerURL, "server-url", "", "agentserver base url for heartbeats (default: SANDBOX_SERVER_URL)")
	sandboxNodeCmd.Flags().StringVar(&sandboxNodeInternalURL, "internal-url", "", "sandbox node internal url (default: SANDBOX_NODE_INTERNAL_URL or http://sandboxnode:8090)")
	sandboxNodeCmd.Flags().DurationVar(&sandboxNodeHeartbeat, "heartbeat-interval", 0, "node heartbeat interval (default: SANDBOX_NODE_HEARTBEAT_INTERVAL or 30s)")
	sandboxNodeCmd.Flags().IntVar(&sandboxNodeCapacityCPU, "capacity-cpu", 0, "node CPU capacity in millicores (default: SANDBOX_NODE_CAPACITY_CPU or host CPU count * 1000)")
	sandboxNodeCmd.Flags().Int64Var(&sandboxNodeCapacityMemory, "capacity-memory", 0, "node memory capacity in bytes (default: SANDBOX_NODE_CAPACITY_MEMORY or host memory)")
	rootCmd.AddCommand(sandboxNodeCmd)
}

func runSandboxNodeControlPlane(ctx context.Context, serverURL, nodeID, token, internalURL string, interval time.Duration, capacityCPU int, capacityMemory int64) {
	serverURL = strings.TrimRight(strings.TrimSpace(serverURL), "/")
	nodeID = strings.TrimSpace(nodeID)
	token = strings.TrimSpace(token)
	internalURL = strings.TrimRight(strings.TrimSpace(internalURL), "/")
	if serverURL == "" || nodeID == "" || token == "" {
		return
	}
	client := &http.Client{Timeout: 10 * time.Second}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	register := func() bool {
		body := map[string]interface{}{
			"name":         nodeID,
			"internal_url": internalURL,
			"status":       "online",
			"metadata": map[string]string{
				"token": token,
			},
		}
		if capacityCPU > 0 {
			body["capacity_cpu"] = capacityCPU
		}
		if capacityMemory > 0 {
			body["capacity_memory"] = capacityMemory
		}
		payload, _ := json.Marshal(body)
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, serverURL+"/api/internal/sandbox-nodes/"+url.PathEscape(nodeID)+"/register", strings.NewReader(string(payload)))
		if err != nil {
			log.Printf("sandbox node register: build request failed: %v", err)
			return false
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := client.Do(req)
		if err != nil {
			log.Printf("sandbox node register: request failed: %v", err)
			return false
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			if resp.StatusCode == http.StatusNotFound {
				log.Printf("sandbox node register: server returned %s; check SANDBOX_SERVER_URL=%q and node id=%q, this usually means the node is still pointing at an old control-plane address or proxy entrypoint", resp.Status, serverURL, nodeID)
			} else {
				log.Printf("sandbox node register: server returned %s", resp.Status)
			}
			return false
		}
		return true
	}

	sendHeartbeat := func() {
		payload, _ := json.Marshal(map[string]string{"status": "online"})
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, serverURL+"/api/internal/sandbox-nodes/"+url.PathEscape(nodeID)+"/heartbeat", strings.NewReader(string(payload)))
		if err != nil {
			log.Printf("sandbox node heartbeat: build request failed: %v", err)
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := client.Do(req)
		if err != nil {
			log.Printf("sandbox node heartbeat: request failed: %v", err)
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			if resp.StatusCode == http.StatusNotFound {
				log.Printf("sandbox node heartbeat: server returned %s; check SANDBOX_SERVER_URL=%q and node id=%q, this usually means the node is still pointing at an old control-plane address or proxy entrypoint", resp.Status, serverURL, nodeID)
			} else {
				log.Printf("sandbox node heartbeat: server returned %s", resp.Status)
			}
		}
	}

	register()
	sendHeartbeat()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if !register() {
				continue
			}
			sendHeartbeat()
		}
	}
}

func intEnvOrDefault(key string, fallback int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		log.Printf("invalid %s=%q, using %d", key, raw, fallback)
		return fallback
	}
	return value
}

func int64EnvOrDefault(key string, fallback int64) int64 {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	value, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		log.Printf("invalid %s=%q, using %d", key, raw, fallback)
		return fallback
	}
	return value
}

func detectHostMemoryBytes() int64 {
	data, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0
	}
	for _, line := range strings.Split(string(data), "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 && fields[0] == "MemTotal:" {
			kib, err := strconv.ParseInt(fields[1], 10, 64)
			if err != nil {
				return 0
			}
			return kib * 1024
		}
	}
	return 0
}
