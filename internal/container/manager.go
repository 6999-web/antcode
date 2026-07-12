package container

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	dbpkg "github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/process"
	"github.com/agentserver/agentserver/internal/sandbox"
	"github.com/creack/pty"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/filters"
	"github.com/docker/docker/api/types/image"
	dockermount "github.com/docker/docker/api/types/mount"
	dockernetwork "github.com/docker/docker/api/types/network"
	"github.com/docker/docker/client"
	"github.com/docker/docker/pkg/stdcopy"
)

const labelManagedBy = "managed-by"
const labelValue = "agentserver"

// Compile-time interface checks.
var (
	_ process.Process = (*containerProcess)(nil)
	_ process.Manager = (*Manager)(nil)
)

type containerProcess struct {
	containerID string
	cmd         *exec.Cmd
	ptyFile     *os.File
	done        chan struct{}
	once        sync.Once
}

func (p *containerProcess) Read(buf []byte) (int, error) {
	return p.ptyFile.Read(buf)
}

func (p *containerProcess) Write(data []byte) (int, error) {
	return p.ptyFile.Write(data)
}

func (p *containerProcess) Resize(rows, cols uint16) error {
	return pty.Setsize(p.ptyFile, &pty.Winsize{Rows: rows, Cols: cols})
}

func (p *containerProcess) Done() <-chan struct{} {
	return p.done
}

type Manager struct {
	cfg       Config
	cli       *client.Client
	mu        sync.RWMutex
	processes map[string]*containerProcess
}

type SandboxContainerInfo struct {
	ID    string
	Name  string
	State string
	IP    string
}

func (m *Manager) DockerOK(ctx context.Context) bool {
	if m == nil || m.cli == nil {
		return false
	}
	_, err := m.cli.Ping(ctx)
	return err == nil
}

func (m *Manager) RunningManagedCount(ctx context.Context) int {
	if m == nil || m.cli == nil {
		return 0
	}
	f := filters.NewArgs(filters.Arg("label", labelManagedBy+"="+labelValue))
	items, err := m.cli.ContainerList(ctx, container.ListOptions{All: false, Filters: f})
	if err != nil {
		return 0
	}
	return len(items)
}

func (m *Manager) ImageID(ctx context.Context, ref string) string {
	if m == nil || m.cli == nil || strings.TrimSpace(ref) == "" {
		return ""
	}
	inspect, _, err := m.cli.ImageInspectWithRaw(ctx, ref)
	if err != nil {
		return ""
	}
	return inspect.ID
}

func (m *Manager) LoadImage(ctx context.Context, archive io.Reader) (string, error) {
	if m == nil || m.cli == nil {
		return "", fmt.Errorf("docker client unavailable")
	}
	resp, err := m.cli.ImageLoad(ctx, archive, client.ImageLoadWithQuiet(true))
	if err != nil {
		return "", fmt.Errorf("docker image load: %w", err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return string(data), nil
}

func (m *Manager) RestartContainer(ctx context.Context, containerRef string) error {
	if m == nil || m.cli == nil {
		return fmt.Errorf("docker client unavailable")
	}
	containerRef = strings.TrimSpace(containerRef)
	if containerRef == "" {
		return fmt.Errorf("container ref is empty")
	}
	timeout := 10
	if err := m.cli.ContainerRestart(ctx, containerRef, container.StopOptions{Timeout: &timeout}); err != nil {
		return fmt.Errorf("docker container restart %s: %w", containerRef, err)
	}
	return nil
}

func (m *Manager) StartNodeReloader(ctx context.Context, currentRef, targetImage, version string) error {
	if m == nil || m.cli == nil {
		return fmt.Errorf("docker client unavailable")
	}
	currentRef = strings.TrimSpace(currentRef)
	targetImage = strings.TrimSpace(targetImage)
	if currentRef == "" {
		return fmt.Errorf("current container ref is empty")
	}
	if targetImage == "" {
		targetImage = "agentserver-sandboxnode:latest"
	}
	helperName := fmt.Sprintf("agentserver-node-reloader-%d", time.Now().UnixNano())
	resp, err := m.cli.ContainerCreate(ctx,
		&container.Config{
			Image:      targetImage,
			Entrypoint: []string{"agentserver"},
			Cmd: []string{
				"node-reloader",
				"--current-container", currentRef,
				"--image", targetImage,
				"--version", strings.TrimSpace(version),
				"--delay", "2s",
			},
		},
		&container.HostConfig{
			AutoRemove: true,
			Mounts: []dockermount.Mount{
				{
					Type:   dockermount.TypeBind,
					Source: "/var/run/docker.sock",
					Target: "/var/run/docker.sock",
				},
			},
		},
		nil, nil, helperName,
	)
	if err != nil {
		return fmt.Errorf("create node reloader: %w", err)
	}
	if err := m.cli.ContainerStart(ctx, resp.ID, container.StartOptions{}); err != nil {
		_ = m.cli.ContainerRemove(ctx, resp.ID, container.RemoveOptions{Force: true})
		return fmt.Errorf("start node reloader: %w", err)
	}
	return nil
}

type NodeRecreateOptions struct {
	CurrentContainer string
	Image            string
	Version          string
	Delay            time.Duration
}

func RecreateSandboxNodeContainer(ctx context.Context, opts NodeRecreateOptions) error {
	currentRef := strings.TrimSpace(opts.CurrentContainer)
	targetImage := strings.TrimSpace(opts.Image)
	if currentRef == "" {
		return fmt.Errorf("current container ref is empty")
	}
	if targetImage == "" {
		targetImage = "agentserver-sandboxnode:latest"
	}
	if opts.Delay > 0 {
		select {
		case <-time.After(opts.Delay):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	cli, err := client.NewClientWithOpts(client.FromEnv, client.WithAPIVersionNegotiation())
	if err != nil {
		return fmt.Errorf("docker client: %w", err)
	}
	defer cli.Close()
	if _, err := cli.Ping(ctx); err != nil {
		return fmt.Errorf("docker ping: %w", err)
	}
	inspect, err := cli.ContainerInspect(ctx, currentRef)
	if err != nil {
		return fmt.Errorf("inspect current container %s: %w", currentRef, err)
	}
	containerName := strings.TrimPrefix(inspect.Name, "/")
	if containerName == "" {
		containerName = currentRef
	}

	nextConfig := *inspect.Config
	nextConfig.Image = targetImage
	nextConfig.Hostname = ""
	if len(nextConfig.Entrypoint) == 0 && len(nextConfig.Cmd) == 0 {
		nextConfig.Entrypoint = []string{"agentserver", "sandboxnode"}
	}
	nextConfig.Env = upsertEnv(nextConfig.Env,
		"SERVICE_NAME="+containerName,
		"SANDBOX_NODE_CONTAINER_NAME="+containerName,
		"SANDBOX_NODE_IMAGE="+targetImage,
	)
	if strings.TrimSpace(opts.Version) != "" {
		nextConfig.Env = upsertEnv(nextConfig.Env, "SANDBOX_NODE_CURRENT_VERSION="+strings.TrimSpace(opts.Version))
	}

	nextHostConfig := *inspect.HostConfig
	nextNetworkConfig := cloneNetworkConfig(inspect.NetworkSettings.Networks)

	timeout := 10
	if err := cli.ContainerStop(ctx, inspect.ID, container.StopOptions{Timeout: &timeout}); err != nil {
		return fmt.Errorf("stop current container %s: %w", containerName, err)
	}
	if err := cli.ContainerRemove(ctx, inspect.ID, container.RemoveOptions{Force: true}); err != nil {
		return fmt.Errorf("remove current container %s: %w", containerName, err)
	}
	resp, err := cli.ContainerCreate(ctx, &nextConfig, &nextHostConfig, nextNetworkConfig, nil, containerName)
	if err != nil {
		return fmt.Errorf("create replacement container %s: %w", containerName, err)
	}
	if err := cli.ContainerStart(ctx, resp.ID, container.StartOptions{}); err != nil {
		_ = cli.ContainerRemove(ctx, resp.ID, container.RemoveOptions{Force: true})
		return fmt.Errorf("start replacement container %s: %w", containerName, err)
	}
	return nil
}

func upsertEnv(env []string, pairs ...string) []string {
	next := append([]string{}, env...)
	for _, pair := range pairs {
		key, _, ok := strings.Cut(pair, "=")
		if !ok || strings.TrimSpace(key) == "" {
			continue
		}
		replaced := false
		for i, item := range next {
			if existing, _, ok := strings.Cut(item, "="); ok && existing == key {
				next[i] = pair
				replaced = true
				break
			}
		}
		if !replaced {
			next = append(next, pair)
		}
	}
	return next
}

func cloneNetworkConfig(networks map[string]*dockernetwork.EndpointSettings) *dockernetwork.NetworkingConfig {
	if len(networks) == 0 {
		return nil
	}
	endpoints := make(map[string]*dockernetwork.EndpointSettings, len(networks))
	for name, settings := range networks {
		endpoint := &dockernetwork.EndpointSettings{}
		if settings != nil {
			endpoint.Aliases = append([]string{}, settings.Aliases...)
			if settings.IPAMConfig != nil {
				ipam := *settings.IPAMConfig
				endpoint.IPAMConfig = &ipam
			}
		}
		endpoints[name] = endpoint
	}
	return &dockernetwork.NetworkingConfig{EndpointsConfig: endpoints}
}

func NewManager(cfg Config) (*Manager, error) {
	cli, err := client.NewClientWithOpts(client.FromEnv, client.WithAPIVersionNegotiation())
	if err != nil {
		return nil, fmt.Errorf("docker client: %w", err)
	}

	ctx := context.Background()
	if _, err := cli.Ping(ctx); err != nil {
		return nil, fmt.Errorf("docker ping: %w", err)
	}

	m := &Manager{
		cfg:       cfg,
		cli:       cli,
		processes: make(map[string]*containerProcess),
	}

	return m, nil
}

// CleanOrphans removes containers labelled managed-by=agentserver that are NOT in the known set.
func (m *Manager) CleanOrphans(knownContainerNames []string) {
	ctx := context.Background()

	known := make(map[string]bool, len(knownContainerNames))
	for _, name := range knownContainerNames {
		known["/"+name] = true // Docker container names have a leading slash
	}

	f := filters.NewArgs(filters.Arg("label", labelManagedBy+"="+labelValue))
	containers, err := m.cli.ContainerList(ctx, container.ListOptions{All: true, Filters: f})
	if err != nil {
		log.Printf("failed to list orphan containers: %v", err)
		return
	}
	for _, c := range containers {
		isKnown := false
		for _, name := range c.Names {
			if known[name] {
				isKnown = true
				break
			}
		}
		if isKnown {
			continue
		}
		log.Printf("cleaning orphan container %s", c.ID[:12])
		m.cli.ContainerStop(ctx, c.ID, container.StopOptions{})
		m.cli.ContainerRemove(ctx, c.ID, container.RemoveOptions{Force: true})
	}
}

func (m *Manager) Start(id, command string, args, env []string, opts process.StartOptions) (process.Process, error) {
	containerID, err := m.EnsureContainer(id, opts)
	if err != nil {
		return nil, err
	}
	return m.execInContainer(id, containerID, command, args, env)
}

// EnsureContainer creates and starts a container without exec-ing into it.
// The container's entrypoint (sleep infinity) keeps it alive.
// Returns the container ID.
func (m *Manager) EnsureContainer(id string, opts process.StartOptions) (string, error) {
	ctx := context.Background()

	containerName := "cli-sandbox-" + id

	// Check if container already exists.
	f := filters.NewArgs(
		filters.Arg("name", containerName),
		filters.Arg("label", labelManagedBy+"="+labelValue),
	)
	existing, _ := m.cli.ContainerList(ctx, container.ListOptions{All: true, Filters: f})
	if len(existing) > 0 {
		ctr := existing[0]
		if ctr.State != "running" {
			if err := m.cli.ContainerStart(ctx, ctr.ID, container.StartOptions{}); err != nil {
				if !isStaleDockerNetworkError(err) {
					return "", fmt.Errorf("container restart: %w", err)
				}
				log.Printf("container %s references a missing Docker network; removing stale container and recreating", containerName)
				if removeErr := m.cli.ContainerRemove(ctx, ctr.ID, container.RemoveOptions{Force: true}); removeErr != nil {
					return "", fmt.Errorf("remove stale container after restart failed: %w", removeErr)
				}
			} else {
				return ctr.ID, nil
			}
		} else {
			return ctr.ID, nil
		}
	}

	// Build environment for the container.
	// Use a UTF-8 locale so terminal tools such as ls render Chinese filenames
	// instead of shell-escaped octal byte sequences in interactive PTYs.
	containerEnv := []string{
		"TERM=xterm-256color",
		"SHELL=/bin/bash",
		"HOME=/home/agent",
		"USER=agent",
		"LOGNAME=agent",
		"PS1=\\u@\\h:\\w\\$ ",
		"LANG=C.UTF-8",
		"LC_ALL=C.UTF-8",
		"LC_CTYPE=C.UTF-8",
	}

	// Select image and set env vars based on sandbox type.
	containerImage := m.cfg.Image
	switch opts.SandboxType {
	case "openclaw":
		if m.cfg.OpenclawImage != "" {
			containerImage = m.cfg.OpenclawImage
		}
		if opts.OpenclawToken != "" {
			containerEnv = append(containerEnv, "OPENCLAW_GATEWAY_TOKEN="+opts.OpenclawToken)
		}
	default: // "opencode"
		if m.cfg.OpencodeWebUI != "" {
			containerEnv = append(containerEnv, "OPENCODE_WEBUI="+m.cfg.OpencodeWebUI)
		}
		if opts.OpencodeToken != "" {
			containerEnv = append(containerEnv, "OPENCODE_SERVER_PASSWORD="+opts.OpencodeToken)
		}
		agentserverURL := strings.TrimSpace(m.cfg.AgentServerInternalURL)
		if agentserverURL == "" {
			agentserverURL = "http://server:8080"
		}
		containerEnv = append(containerEnv,
			"AGENTSERVER_URL="+agentserverURL,
			"AGENTSERVER_TOKEN="+opts.ProxyToken,
			"AGENTSERVER_WORKSPACE_ID="+opts.WorkspaceID,
			"AGENTSERVER_SANDBOX_ID="+opts.SandboxID,
		)
		// Merge LLM provider config into OPENCODE_CONFIG_CONTENT.
		apiKey, overrideURL := opts.ProxyToken, ""
		if opts.BYOKBaseURL != "" {
			apiKey = opts.BYOKAPIKey
			overrideURL = opts.BYOKBaseURL
		}
		customModels := opts.CustomModels
		if opts.BYOKBaseURL != "" {
			customModels = opts.BYOKModels
		}
		opcodeConfig := sandbox.BuildOpencodeConfigWithSources(
			m.cfg.OpencodeConfigContent,
			apiKey,
			overrideURL,
			customModels,
			opts.BYOKSources,
			process.OpencodeInstructionPaths(opts.UserID)...,
		)
		containerEnv = append(containerEnv, "OPENCODE_CONFIG_CONTENT="+opcodeConfig)
		for key, value := range process.OpencodePersistentEnv(opts.UserID) {
			containerEnv = append(containerEnv, key+"="+value)
		}
	}
	containerEnv = appendRuntimePackEnv(containerEnv, opts, strings.TrimSpace(m.cfg.OfflinePacksMountPath))

	// Volume mounts for persistence.
	mounts := []dockermount.Mount{
		{
			Type:   dockermount.TypeVolume,
			Source: "cli-sandbox-" + id + "-data",
			Target: "/home/agent",
		},
	}
	for _, vol := range opts.WorkspaceVolumes {
		mounts = append(mounts, dockermount.Mount{
			Type:   dockermount.TypeVolume,
			Source: vol.PVCName,
			Target: vol.MountPath,
		})
		if opts.SandboxType == "opencode" && opts.UserID != "" && vol.MountPath == process.WorkspaceProjectsDir {
			mounts = append(mounts, dockermount.Mount{
				Type:   dockermount.TypeVolume,
				Source: vol.PVCName,
				Target: process.WorkspacePersistenceDir,
			})
		}
	}
	if opts.SandboxType == "opencode" && m.cfg.OpencodeWebUI == "pk" && m.cfg.PKUIDevMountEnabled {
		mounts = append(mounts, opencodePKDevMounts(m.cfg)...)
	}
	if opts.SandboxType == "opencode" && opts.UserID != "" && strings.TrimSpace(m.cfg.ManualSkillsHostDir) != "" {
		mounts = append(mounts, dockermount.Mount{
			Type:     dockermount.TypeBind,
			Source:   strings.TrimSpace(m.cfg.ManualSkillsHostDir),
			Target:   process.OpencodeManualSkillsDir(opts.UserID) + "/host",
			ReadOnly: true,
		})
	}
	if opts.SandboxType == "opencode" && opts.UserID != "" && strings.TrimSpace(m.cfg.UserSkillsPackageHostDir) != "" {
		mounts = append(mounts, dockermount.Mount{
			Type:     dockermount.TypeBind,
			Source:   strings.TrimSpace(m.cfg.UserSkillsPackageHostDir),
			Target:   "/user-skills",
			ReadOnly: true,
		})
	}
	if offlineMount := offlinePacksBindMount(m.cfg); offlineMount != nil {
		mounts = append(mounts, *offlineMount)
	}

	pidsLimit := m.cfg.PidsLimit
	memoryLimit := m.cfg.MemoryLimit
	nanoCPUs := m.cfg.NanoCPUs
	if opts.Memory != 0 {
		memoryLimit = opts.Memory
	}
	if opts.CPU != 0 {
		nanoCPUs = int64(opts.CPU) * 1_000_000
	}
	containerConfig := &container.Config{
		Image:      containerImage,
		Env:        containerEnv,
		Labels:     map[string]string{labelManagedBy: labelValue},
		WorkingDir: process.WorkspaceProjectsDir,
	}
	if opts.SandboxType == "opencode" && opts.UserID != "" {
		containerConfig.User = "root"
		containerConfig.Entrypoint = []string{"sh", "-lc"}
		containerConfig.Cmd = []string{process.OpencodeRootPreflightStartScript(opts.UserID)}
	}
	if opts.SandboxType == "openclaw" {
		proxyBaseURL := sandbox.ExtractProxyBaseURL(m.cfg.OpencodeConfigContent)
		cfgBaseURL, cfgAPIKey := proxyBaseURL, opts.ProxyToken
		var cfgModels []process.LLMModel
		if opts.BYOKBaseURL != "" {
			cfgBaseURL = opts.BYOKBaseURL
			cfgAPIKey = opts.BYOKAPIKey
			cfgModels = opts.BYOKModels
		} else if len(opts.CustomModels) > 0 {
			cfgModels = opts.CustomModels
		}
		openclawCfg := sandbox.BuildOpenclawConfig(cfgBaseURL, cfgAPIKey, opts.OpenclawToken, cfgModels)
		containerConfig.Cmd = []string{"sh", "-c", `mkdir -p ~/.openclaw && cat > ~/.openclaw/openclaw.json << 'CFGEOF'
` + openclawCfg + `
CFGEOF
exec node openclaw.mjs gateway --allow-unconfigured --bind lan`}
	}
	if err := m.ensureImage(ctx, containerImage); err != nil {
		return "", err
	}
	capDrop := []string{"ALL"}
	var capAdd []string
	if opts.SandboxType == "opencode" && opts.UserID != "" {
		capAdd = []string{"CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"}
	}
	resp, err := m.cli.ContainerCreate(ctx,
		containerConfig,
		&container.HostConfig{
			CapAdd:      capAdd,
			CapDrop:     capDrop,
			SecurityOpt: []string{"no-new-privileges"},
			NetworkMode: container.NetworkMode(m.cfg.NetworkMode),
			Mounts:      mounts,
			Resources: container.Resources{
				Memory:    memoryLimit,
				NanoCPUs:  nanoCPUs,
				PidsLimit: &pidsLimit,
			},
		},
		nil, nil, containerName,
	)
	if err != nil {
		return "", fmt.Errorf("container create: %w", err)
	}

	if err := m.cli.ContainerStart(ctx, resp.ID, container.StartOptions{}); err != nil {
		m.cli.ContainerRemove(ctx, resp.ID, container.RemoveOptions{Force: true})
		return "", fmt.Errorf("container start: %w", err)
	}

	return resp.ID, nil
}

func opencodePKDevMounts(cfg Config) []dockermount.Mount {
	var mounts []dockermount.Mount
	appendBind := func(source, target string, readOnly bool) {
		source = strings.TrimSpace(source)
		if source == "" {
			return
		}
		if !filepath.IsAbs(source) {
			log.Printf("pk ui dev mount ignored for %s: source path must be absolute", target)
			return
		}
		mounts = append(mounts, dockermount.Mount{
			Type:     dockermount.TypeBind,
			Source:   source,
			Target:   target,
			ReadOnly: readOnly,
		})
	}

	appendBind(cfg.PKUIDevDistDir, "/opt/pk-opencode-ui/dist", true)
	appendBind(cfg.PKUIDevServeUIFile, "/opt/pk-opencode-ui/serve-ui.ts", true)
	appendBind(cfg.PKUIDevSharedDir, "/opt/shared", true)
	appendBind(cfg.PKUIDevStartScript, "/usr/local/bin/start-pk-opencode", true)
	appendBind(cfg.PKUIDevOfficePreview, "/usr/local/bin/office-preview-server", true)
	return mounts
}

func appendRuntimePackEnv(env []string, opts process.StartOptions, packsRoot string) []string {
	appendKV := func(key, value string) {
		value = strings.TrimSpace(value)
		if value == "" {
			return
		}
		env = append(env, key+"="+value)
	}
	appendKV("ANTCODE_RUNTIME_PROFILE", opts.RuntimeProfile)
	appendKV("ANTCODE_DEPS_PACK_IDS", strings.Join(opts.DepsPackIDs, ","))
	appendKV("ANTCODE_OPTIONAL_TOOLS", strings.Join(opts.OptionalTools, ","))
	appendKV("ANTCODE_PACKS_ROOT", packsRoot)
	return env
}

func offlinePacksBindMount(cfg Config) *dockermount.Mount {
	source := strings.TrimSpace(cfg.OfflinePacksHostDir)
	target := strings.TrimSpace(cfg.OfflinePacksMountPath)
	if source == "" || target == "" {
		return nil
	}
	if !filepath.IsAbs(source) {
		log.Printf("offline packs mount ignored: source path must be absolute: %s", source)
		return nil
	}
	return &dockermount.Mount{
		Type:     dockermount.TypeBind,
		Source:   source,
		Target:   target,
		ReadOnly: true,
	}
}

func isStaleDockerNetworkError(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "failed to set up container networking") &&
		strings.Contains(msg, "network") &&
		strings.Contains(msg, "not found")
}

func (m *Manager) ensureImage(ctx context.Context, imageName string) error {
	if imageName == "" {
		return fmt.Errorf("sandbox image is empty")
	}

	if _, _, err := m.cli.ImageInspectWithRaw(ctx, imageName); err == nil {
		return nil
	}

	log.Printf("sandbox image %s not found locally, pulling", imageName)
	rc, err := m.cli.ImagePull(ctx, imageName, image.PullOptions{})
	if err != nil {
		return fmt.Errorf("pull sandbox image %s: %w", imageName, err)
	}
	defer rc.Close()

	if _, err := io.Copy(io.Discard, rc); err != nil {
		return fmt.Errorf("read image pull stream for %s: %w", imageName, err)
	}

	if _, _, err := m.cli.ImageInspectWithRaw(ctx, imageName); err != nil {
		return fmt.Errorf("inspect sandbox image %s after pull: %w", imageName, err)
	}
	return nil
}

// StartContainer creates and starts a container without exec-ing into it.
func (m *Manager) StartContainer(id string, opts process.StartOptions) error {
	_, err := m.EnsureContainer(id, opts)
	return err
}

// StartContainerWithIP creates and starts a container, then returns the
// container IP on the configured Docker network. This mirrors the K8s backend's
// StartContainerWithIP so sandbox-proxy can route browser requests to Docker
// sandboxes too.
func (m *Manager) StartContainerWithIP(id string, opts process.StartOptions) (string, error) {
	containerID, err := m.EnsureContainer(id, opts)
	if err != nil {
		return "", err
	}
	ip, err := m.containerIP(containerID)
	if err == nil {
		return ip, nil
	}

	log.Printf("sandbox %s started but has no reachable Docker IP; recreating container and preserving data volume: %v", id, err)
	if removeErr := m.RemoveContainerKeepVolume(id); removeErr != nil {
		return "", fmt.Errorf("remove unhealthy container after start: %w", removeErr)
	}
	containerID, err = m.EnsureContainer(id, opts)
	if err != nil {
		return "", err
	}
	return m.containerIP(containerID)
}

// Pause stops the exec process and Docker container, preserving volumes.
func (m *Manager) Pause(id string) error {
	m.mu.Lock()
	p, ok := m.processes[id]
	if ok {
		delete(m.processes, id)
	}
	m.mu.Unlock()

	if ok {
		// Clean up PTY process if one exists.
		p.ptyFile.Close()
		if p.cmd.Process != nil {
			p.cmd.Process.Signal(syscall.SIGTERM)
		}
		p.once.Do(func() { close(p.done) })

		ctx := context.Background()
		m.cli.ContainerStop(ctx, p.containerID, container.StopOptions{})
		return nil
	}

	// No PTY process — stop the container by name (chat mode).
	containerName := "cli-sandbox-" + id
	ctx := context.Background()
	f := filters.NewArgs(
		filters.Arg("name", containerName),
		filters.Arg("label", labelManagedBy+"="+labelValue),
	)
	containers, err := m.cli.ContainerList(ctx, container.ListOptions{All: true, Filters: f})
	if err != nil || len(containers) == 0 {
		return fmt.Errorf("session %s: container not found for pause", id)
	}
	m.cli.ContainerStop(ctx, containers[0].ID, container.StopOptions{})
	return nil
}

// Resume starts the stopped container and exec's into it.
func (m *Manager) Resume(id, containerName, command string, args []string) (process.Process, error) {
	ctx := context.Background()

	// Find the container by name.
	f := filters.NewArgs(
		filters.Arg("name", containerName),
		filters.Arg("label", labelManagedBy+"="+labelValue),
	)
	containers, err := m.cli.ContainerList(ctx, container.ListOptions{All: true, Filters: f})
	if err != nil {
		return nil, fmt.Errorf("find container for resume: %w", err)
	}
	if len(containers) == 0 {
		return nil, fmt.Errorf("container %s not found for resume", containerName)
	}

	containerID := containers[0].ID

	// Start the stopped container.
	if err := m.cli.ContainerStart(ctx, containerID, container.StartOptions{}); err != nil {
		return nil, fmt.Errorf("container start on resume: %w", err)
	}

	return m.execInContainer(id, containerID, command, args, nil)
}

// ResumeContainerWithIP starts a stopped container and returns its IP on the
// configured Docker network so the sandbox-proxy can reconnect after resume.
func (m *Manager) ResumeContainerWithIP(id string) (string, error) {
	containerID, err := m.ensureRunningContainer(id)
	if err != nil {
		return "", err
	}
	return m.containerIP(containerID)
}

// execInContainer runs docker exec -it with a PTY into the container.
func (m *Manager) execInContainer(id, containerID, command string, args, env []string) (process.Process, error) {
	execArgs := []string{"exec", "-it", containerID, command}
	execArgs = append(execArgs, args...)
	cmd := exec.Command("docker", execArgs...)
	cmd.Env = append(os.Environ(), env...)

	ptyFile, err := pty.Start(cmd)
	if err != nil {
		return nil, fmt.Errorf("pty start: %w", err)
	}

	p := &containerProcess{
		containerID: containerID,
		cmd:         cmd,
		ptyFile:     ptyFile,
		done:        make(chan struct{}),
	}

	m.mu.Lock()
	m.processes[id] = p
	m.mu.Unlock()

	go func() {
		cmd.Wait()
		p.once.Do(func() { close(p.done) })
	}()

	return p, nil
}

func (m *Manager) Get(id string) (process.Process, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	p, ok := m.processes[id]
	if !ok {
		return nil, false
	}
	return p, ok
}

func (m *Manager) Stop(id string) error {
	m.mu.Lock()
	p, ok := m.processes[id]
	if ok {
		delete(m.processes, id)
	}
	m.mu.Unlock()
	if !ok {
		return nil
	}

	p.ptyFile.Close()
	if p.cmd.Process != nil {
		p.cmd.Process.Signal(syscall.SIGTERM)
	}
	p.once.Do(func() { close(p.done) })

	ctx := context.Background()
	m.cli.ContainerStop(ctx, p.containerID, container.StopOptions{})
	m.cli.ContainerRemove(ctx, p.containerID, container.RemoveOptions{Force: true})

	// Also remove the session data volume.
	m.cli.VolumeRemove(ctx, sessionVolumeName(id), true)
	return nil
}

func (m *Manager) removeContainerByName(containerName string, removeVolume bool) error {
	ctx := context.Background()
	f := filters.NewArgs(
		filters.Arg("name", containerName),
		filters.Arg("label", labelManagedBy+"="+labelValue),
	)
	containers, err := m.cli.ContainerList(ctx, container.ListOptions{All: true, Filters: f})
	if err != nil {
		return err
	}
	for _, c := range containers {
		m.cli.ContainerStop(ctx, c.ID, container.StopOptions{})
		m.cli.ContainerRemove(ctx, c.ID, container.RemoveOptions{Force: true})
	}
	if removeVolume {
		if sandboxID, ok := sandboxIDFromContainerName(containerName); ok {
			m.cli.VolumeRemove(ctx, sessionVolumeName(sandboxID), true)
		}
	}
	return nil
}

// StopByContainerName stops and removes a container by name (for paused sessions).
func (m *Manager) StopByContainerName(containerName string) error {
	return m.removeContainerByName(containerName, true)
}

// RemoveContainerByNameKeepVolume removes the Docker container object but keeps
// the persisted session volume so the sandbox can be recreated safely.
func (m *Manager) RemoveContainerByNameKeepVolume(containerName string) error {
	return m.removeContainerByName(containerName, false)
}

func (m *Manager) RemoveContainerKeepVolume(id string) error {
	containerName := dockerContainerName(id)
	if containerName == "" {
		return nil
	}
	return m.removeContainerByName(containerName, false)
}

func (m *Manager) DeleteContainer(id string) error {
	containerName := dockerContainerName(id)
	if containerName == "" {
		return nil
	}
	return m.removeContainerByName(containerName, true)
}

func (m *Manager) ExportWorkspaceArchive(ctx context.Context, id string) (io.ReadCloser, error) {
	if strings.TrimSpace(id) == "" {
		return nil, fmt.Errorf("sandbox id required")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	ctr, err := m.findContainerByName(ctx, dockerContainerName(id))
	if err != nil {
		return nil, err
	}
	reader, _, err := m.cli.CopyFromContainer(ctx, ctr.ID, process.WorkspaceStudentProjectsDir)
	if err != nil {
		return nil, fmt.Errorf("copy workspace from container: %w", err)
	}
	return reader, nil
}

func (m *Manager) ContainerInfo(id string) (*SandboxContainerInfo, error) {
	ctx := context.Background()
	ctr, err := m.findContainerByName(ctx, dockerContainerName(id))
	if err != nil {
		return nil, err
	}
	info := &SandboxContainerInfo{
		ID:    ctr.ID,
		State: ctr.State,
	}
	if len(ctr.Names) > 0 {
		info.Name = strings.TrimPrefix(ctr.Names[0], "/")
	}
	if ctr.State == "running" {
		if ip, err := m.containerIP(ctr.ID); err == nil {
			info.IP = ip
		}
	}
	return info, nil
}

// ExecSimple runs a non-interactive command inside a running Docker sandbox and
// returns combined stdout/stderr. This mirrors the K8s sandbox manager helper
// so higher-level code can perform simple maintenance tasks across backends.
func (m *Manager) ExecSimple(ctx context.Context, sandboxID string, command []string) (string, error) {
	ctr, err := m.findContainerByName(ctx, dockerContainerName(sandboxID))
	if err != nil {
		return "", err
	}

	execResp, err := m.cli.ContainerExecCreate(ctx, ctr.ID, container.ExecOptions{
		Cmd:          command,
		AttachStdout: true,
		AttachStderr: true,
	})
	if err != nil {
		return "", fmt.Errorf("docker exec create: %w", err)
	}

	attachResp, err := m.cli.ContainerExecAttach(ctx, execResp.ID, container.ExecAttachOptions{})
	if err != nil {
		return "", fmt.Errorf("docker exec attach: %w", err)
	}
	defer attachResp.Close()

	var stdout bytes.Buffer
	var stderr bytes.Buffer
	if _, err := stdcopy.StdCopy(&stdout, &stderr, attachResp.Reader); err != nil {
		return stdout.String() + stderr.String(), fmt.Errorf("docker exec read: %w", err)
	}

	inspectResp, err := m.cli.ContainerExecInspect(ctx, execResp.ID)
	if err != nil {
		return stdout.String() + stderr.String(), fmt.Errorf("docker exec inspect: %w", err)
	}

	output := stdout.String() + stderr.String()
	if inspectResp.ExitCode != 0 {
		trimmed := strings.TrimSpace(output)
		if trimmed != "" {
			return output, fmt.Errorf("docker exec: exit code %d: %s", inspectResp.ExitCode, trimmed)
		}
		return output, fmt.Errorf("docker exec: exit code %d", inspectResp.ExitCode)
	}

	return output, nil
}

func (m *Manager) StopAll() {
	m.mu.Lock()
	ids := make([]string, 0, len(m.processes))
	for id := range m.processes {
		ids = append(ids, id)
	}
	m.mu.Unlock()

	for _, id := range ids {
		m.Stop(id)
	}
}

func (m *Manager) Close() error {
	m.StopAll()
	return m.cli.Close()
}

func dockerContainerName(id string) string {
	return "cli-sandbox-" + id
}

func sessionVolumeName(id string) string {
	return "cli-sandbox-" + id + "-data"
}

func sandboxIDFromContainerName(containerName string) (string, bool) {
	const prefix = "cli-sandbox-"
	if !strings.HasPrefix(containerName, prefix) {
		return "", false
	}
	sandboxID := strings.TrimPrefix(containerName, prefix)
	if sandboxID == "" {
		return "", false
	}
	return sandboxID, true
}

func (m *Manager) ensureRunningContainer(id string) (string, error) {
	ctx := context.Background()
	ctr, err := m.findContainerByName(ctx, dockerContainerName(id))
	if err != nil {
		return "", err
	}
	if ctr.State != "running" {
		if err := m.cli.ContainerStart(ctx, ctr.ID, container.StartOptions{}); err != nil {
			return "", fmt.Errorf("container start: %w", err)
		}
	}
	return ctr.ID, nil
}

func (m *Manager) findContainerByName(ctx context.Context, name string) (*container.Summary, error) {
	f := filters.NewArgs(
		filters.Arg("name", name),
		filters.Arg("label", labelManagedBy+"="+labelValue),
	)
	containers, err := m.cli.ContainerList(ctx, container.ListOptions{All: true, Filters: f})
	if err != nil {
		return nil, fmt.Errorf("find container %s: %w", name, err)
	}
	if len(containers) == 0 {
		return nil, fmt.Errorf("container %s not found", name)
	}
	return &containers[0], nil
}

func (m *Manager) containerStateByName(ctx context.Context, name string) (string, bool, error) {
	f := filters.NewArgs(
		filters.Arg("name", name),
		filters.Arg("label", labelManagedBy+"="+labelValue),
	)
	containers, err := m.cli.ContainerList(ctx, container.ListOptions{All: true, Filters: f})
	if err != nil {
		return "", false, fmt.Errorf("find container %s: %w", name, err)
	}
	if len(containers) == 0 {
		return "", false, nil
	}
	return containers[0].State, true, nil
}

// ReconcilePersistedSandboxes fixes persisted local Docker sandbox records after a
// Docker-backed server restart. Remote-node sandboxes are owned by sandboxnode
// agents, so the main server must not inspect the local Docker daemon for them.
func (m *Manager) ReconcilePersistedSandboxes(database *dbpkg.DB) error {
	if m == nil || database == nil {
		return nil
	}

	sandboxes, err := database.ListAllSandboxes()
	if err != nil {
		return err
	}

	ctx := context.Background()
	for _, sbx := range sandboxes {
		if sbx == nil || sbx.IsLocal {
			continue
		}
		if sbx.NodeID.Valid {
			nodeID := strings.TrimSpace(sbx.NodeID.String)
			if nodeID != "" && nodeID != "local" {
				continue
			}
		}
		if sbx.Status == "deleting" || sbx.Status == "offline" {
			continue
		}

		state, exists, err := m.containerStateByName(ctx, dockerContainerName(sbx.ID))
		if err != nil {
			log.Printf("docker reconcile: inspect sandbox %s failed: %v", sbx.ID, err)
			continue
		}

		if exists && state == "running" {
			continue
		}

		if sbx.PodIP.Valid && strings.TrimSpace(sbx.PodIP.String) != "" {
			if err := database.UpdateSandboxPodIP(sbx.ID, ""); err != nil {
				log.Printf("docker reconcile: clear pod ip for sandbox %s failed: %v", sbx.ID, err)
			}
		}
		if sbx.Status != "paused" {
			if err := database.UpdateSandboxStatus(sbx.ID, "paused"); err != nil {
				log.Printf("docker reconcile: mark sandbox %s paused failed: %v", sbx.ID, err)
				continue
			}
		}

		switch {
		case !exists:
			log.Printf("docker reconcile: sandbox %s marked paused because its container is missing", sbx.ID)
		default:
			log.Printf("docker reconcile: sandbox %s marked paused because container state is %s", sbx.ID, state)
		}
	}

	return nil
}

func (m *Manager) containerIP(containerID string) (string, error) {
	ctx := context.Background()
	inspect, err := m.cli.ContainerInspect(ctx, containerID)
	if err != nil {
		return "", fmt.Errorf("container inspect: %w", err)
	}
	if inspect.NetworkSettings == nil {
		return "", fmt.Errorf("container %s has no network settings", containerID)
	}

	networkName := m.cfg.NetworkMode
	if networkName == "" {
		networkName = "bridge"
	}
	if netCfg, ok := inspect.NetworkSettings.Networks[networkName]; ok && netCfg != nil && netCfg.IPAddress != "" {
		return netCfg.IPAddress, nil
	}

	for name, netCfg := range inspect.NetworkSettings.Networks {
		if netCfg != nil && netCfg.IPAddress != "" {
			if networkName == "default" || strings.EqualFold(name, networkName) {
				return netCfg.IPAddress, nil
			}
		}
	}
	for _, netCfg := range inspect.NetworkSettings.Networks {
		if netCfg != nil && netCfg.IPAddress != "" {
			return netCfg.IPAddress, nil
		}
	}

	return "", fmt.Errorf("container %s has no IP on network %q", containerID, networkName)
}
