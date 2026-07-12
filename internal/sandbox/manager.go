package sandbox

import (
	"bytes"
	"context"
	"fmt"
	"hash/fnv"
	"log"
	"os"
	"path"
	"strings"
	"sync"
	"time"

	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/resource"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/intstr"
	utilruntime "k8s.io/apimachinery/pkg/util/runtime"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/scheme"
	clientgoscheme "k8s.io/client-go/kubernetes/scheme"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	"k8s.io/client-go/tools/remotecommand"
	"sigs.k8s.io/controller-runtime/pkg/client"

	sandboxv1alpha1 "sigs.k8s.io/agent-sandbox/api/v1alpha1"

	"github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/process"
)

const (
	labelManagedBy       = "managed-by"
	labelValue           = "agentserver"
	sandboxNameHashLabel = "agents.x-k8s.io/sandbox-name-hash"
	sandboxContainerName = "agent"
	pollInterval         = 2 * time.Second
	pollTimeout          = 5 * time.Minute
)

// Compile-time interface check.
var _ process.Manager = (*Manager)(nil)

type sessionEntry struct {
	proc        *execProcess
	sandboxName string
	namespace   string
}

// Manager manages Sandbox CRs and remotecommand exec sessions.
type Manager struct {
	cfg       Config
	db        *db.DB
	restCfg   *rest.Config
	k8s       client.Client
	clientset kubernetes.Interface
	mu        sync.RWMutex
	sessions  map[string]*sessionEntry
}

// NewManager creates a sandbox Manager using in-cluster or KUBECONFIG config.
func NewManager(cfg Config, database *db.DB) (*Manager, error) {
	restCfg, err := buildRESTConfig()
	if err != nil {
		return nil, fmt.Errorf("k8s config: %w", err)
	}

	s := runtime.NewScheme()
	utilruntime.Must(clientgoscheme.AddToScheme(s))
	utilruntime.Must(sandboxv1alpha1.AddToScheme(s))

	k8sClient, err := client.New(restCfg, client.Options{Scheme: s})
	if err != nil {
		return nil, fmt.Errorf("controller-runtime client: %w", err)
	}

	clientset, err := kubernetes.NewForConfig(restCfg)
	if err != nil {
		return nil, fmt.Errorf("kubernetes clientset: %w", err)
	}

	m := &Manager{
		cfg:       cfg,
		db:        database,
		restCfg:   restCfg,
		k8s:       k8sClient,
		clientset: clientset,
		sessions:  make(map[string]*sessionEntry),
	}

	return m, nil
}

func buildRESTConfig() (*rest.Config, error) {
	cfg, err := rest.InClusterConfig()
	if err == nil {
		return cfg, nil
	}
	kubeconfig := os.Getenv("KUBECONFIG")
	if kubeconfig == "" {
		kubeconfig = os.Getenv("HOME") + "/.kube/config"
	}
	return clientcmd.BuildConfigFromFlags("", kubeconfig)
}

// CleanOrphans deletes Sandbox CRs labelled managed-by=agentserver that are NOT in the known set.
// It iterates all provided workspace namespaces.
func (m *Manager) CleanOrphans(knownSandboxNames []string, namespaces []string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	known := make(map[string]bool, len(knownSandboxNames))
	for _, name := range knownSandboxNames {
		known[name] = true
	}

	for _, ns := range namespaces {
		var list sandboxv1alpha1.SandboxList
		if err := m.k8s.List(ctx, &list,
			client.InNamespace(ns),
			client.MatchingLabels{labelManagedBy: labelValue},
		); err != nil {
			log.Printf("failed to list orphan sandboxes in %s: %v", ns, err)
			continue
		}
		for i := range list.Items {
			name := list.Items[i].Name
			if known[name] {
				continue
			}
			log.Printf("cleaning orphan sandbox %s in namespace %s", name, ns)
			if err := m.k8s.Delete(ctx, &list.Items[i]); err != nil {
				log.Printf("failed to delete orphan sandbox %s: %v", name, err)
			}
		}
		serviceList, err := m.clientset.CoreV1().Services(ns).List(ctx, metav1.ListOptions{
			LabelSelector: labelManagedBy + "=" + labelValue,
		})
		if err != nil {
			log.Printf("failed to list orphan sandbox services in %s: %v", ns, err)
			continue
		}
		for _, svc := range serviceList.Items {
			if known[svc.Name] {
				continue
			}
			log.Printf("cleaning orphan sandbox service %s in namespace %s", svc.Name, ns)
			if err := m.clientset.CoreV1().Services(ns).Delete(ctx, svc.Name, metav1.DeleteOptions{}); err != nil && !apierrors.IsNotFound(err) {
				log.Printf("failed to delete orphan sandbox service %s: %v", svc.Name, err)
			}
		}
	}
}

func (m *Manager) Start(id, command string, args, env []string, opts process.StartOptions) (process.Process, error) {
	ctx := context.Background()
	sandboxName := "agent-sandbox-" + shortID(id)
	ns := opts.Namespace

	// Build environment variables for the sandbox pod.
	containerEnv := []corev1.EnvVar{
		{Name: "TERM", Value: "xterm-256color"},
		{Name: "SHELL", Value: "/bin/bash"},
		{Name: "HOME", Value: "/home/agent"},
		{Name: "USER", Value: "agent"},
		{Name: "LOGNAME", Value: "agent"},
		{Name: "PS1", Value: "\\u@\\h:\\w\\$ "},
		{Name: "LANG", Value: "C.UTF-8"},
		{Name: "LC_ALL", Value: "C.UTF-8"},
		{Name: "LC_CTYPE", Value: "C.UTF-8"},
	}

	// Inject LLM provider credentials via OPENCODE_CONFIG_CONTENT (provider.anthropic.options).
	if opts.BYOKBaseURL != "" {
		opcodeConfig := BuildOpencodeConfigWithSources(
			m.cfg.OpencodeConfigContent,
			opts.BYOKAPIKey,
			opts.BYOKBaseURL,
			opts.BYOKModels,
			opts.BYOKSources,
			process.OpencodeInstructionPaths(opts.UserID)...,
		)
		containerEnv = append(containerEnv, corev1.EnvVar{Name: "OPENCODE_CONFIG_CONTENT", Value: opcodeConfig})
	} else if opts.ProxyToken != "" {
		opcodeConfig := BuildOpencodeConfig(
			m.cfg.OpencodeConfigContent,
			opts.ProxyToken,
			"",
			opts.CustomModels,
			process.OpencodeInstructionPaths(opts.UserID)...,
		)
		containerEnv = append(containerEnv, corev1.EnvVar{Name: "OPENCODE_CONFIG_CONTENT", Value: opcodeConfig})
	} else if m.cfg.OpencodeConfigContent != "" || len(process.OpencodeInstructionPaths(opts.UserID)) > 0 {
		opcodeConfig := BuildOpencodeConfig(
			m.cfg.OpencodeConfigContent,
			"",
			"",
			opts.CustomModels,
			process.OpencodeInstructionPaths(opts.UserID)...,
		)
		containerEnv = append(containerEnv, corev1.EnvVar{Name: "OPENCODE_CONFIG_CONTENT", Value: opcodeConfig})
	}
	containerEnv = append(containerEnv, opencodePersistenceEnvVars(opts)...)
	containerEnv = append(containerEnv, runtimePackEnvVars(opts, strings.TrimSpace(m.cfg.OfflinePacksMountPath))...)

	// Volume mounts for the main container.
	volumeMounts := []corev1.VolumeMount{
		{Name: "session-data", MountPath: "/home/agent"},
	}
	var volumes []corev1.Volume
	appendOfflinePacksVolume(&volumeMounts, &volumes, m.cfg)

	// Mount workspace drive PVCs if provided.
	for i, vol := range opts.WorkspaceVolumes {
		volName := fmt.Sprintf("ws-vol-%d", i)
		volumeMounts = append(volumeMounts, corev1.VolumeMount{
			Name: volName, MountPath: vol.MountPath,
		})
		if opts.SandboxType == "opencode" && opts.UserID != "" && vol.MountPath == process.WorkspaceProjectsDir {
			volumeMounts = append(volumeMounts, corev1.VolumeMount{
				Name: volName, MountPath: process.WorkspacePersistenceDir,
			})
		}
		volumes = append(volumes, corev1.Volume{
			Name: volName,
			VolumeSource: corev1.VolumeSource{
				PersistentVolumeClaim: &corev1.PersistentVolumeClaimVolumeSource{
					ClaimName: vol.PVCName,
				},
			},
		})
	}

	// Init container: mount PVC at a temp path, seed it from the original home dir on first use, then fix ownership.
	// This avoids the empty PVC overwriting the agent image's /home/agent (which has claude CLI, dotfiles, etc.).
	initScript := `
set -e
# If the PVC is fresh (only has lost+found or is empty), seed it from the image's home dir.
if [ ! -f /mnt/session-data/.initialized ]; then
  echo "Seeding session PVC from /home/agent..."
  cp -a /home/agent/. /mnt/session-data/ 2>/dev/null || true
  touch /mnt/session-data/.initialized
fi
chown -R 1000:1000 /mnt/session-data
# Ensure projects directory exists (workspace PVC mount point)
mkdir -p /mnt/session-data/projects/workspace
`
	// Add chown for each workspace volume.
	for i := range opts.WorkspaceVolumes {
		if persistentRoot := workspacePersistentInitRoot(opts, i); persistentRoot != "" {
			initScript += process.OpencodePersistentInitScript(opts.UserID, persistentRoot) + "\n"
		}
		initScript += fmt.Sprintf("mkdir -p /mnt/ws-vol-%d\nchown -R 1000:1000 /mnt/ws-vol-%d\n", i, i)
	}

	initContainers := []corev1.Container{{
		Name:    "fix-perms",
		Image:   m.cfg.Image,
		Command: []string{"sh", "-c", initScript},
		VolumeMounts: []corev1.VolumeMount{
			{Name: "session-data", MountPath: "/mnt/session-data"},
		},
		SecurityContext: &corev1.SecurityContext{
			RunAsUser: int64Ptr(0),
		},
	}}
	// Also mount workspace drives in init container.
	for i := range opts.WorkspaceVolumes {
		volName := fmt.Sprintf("ws-vol-%d", i)
		initContainers[0].VolumeMounts = append(initContainers[0].VolumeMounts,
			corev1.VolumeMount{Name: volName, MountPath: fmt.Sprintf("/mnt/ws-vol-%d", i)},
		)
	}

	// Build VolumeClaimTemplates for session data.
	storageSize := resource.MustParse(m.cfg.SessionStorageSize)
	vctMeta := sandboxv1alpha1.EmbeddedObjectMetadata{Name: "session-data"}
	vcts := []sandboxv1alpha1.PersistentVolumeClaimTemplate{{
		EmbeddedObjectMetadata: vctMeta,
		Spec: corev1.PersistentVolumeClaimSpec{
			AccessModes: []corev1.PersistentVolumeAccessMode{corev1.ReadWriteOnce},
			Resources: corev1.VolumeResourceRequirements{
				Requests: corev1.ResourceList{corev1.ResourceStorage: storageSize},
			},
		},
	}}

	// Set storage class if configured.
	if m.cfg.StorageClassName != "" {
		vcts[0].Spec.StorageClassName = &m.cfg.StorageClassName
	}

	// Create the Sandbox CR.
	sb := &sandboxv1alpha1.Sandbox{
		ObjectMeta: metav1.ObjectMeta{
			Name:      sandboxName,
			Namespace: ns,
			Labels:    map[string]string{labelManagedBy: labelValue},
		},
		Spec: sandboxv1alpha1.SandboxSpec{
			VolumeClaimTemplates: vcts,
			PodTemplate: sandboxv1alpha1.PodTemplate{
				ObjectMeta: sandboxv1alpha1.PodMetadata{
					Labels: map[string]string{labelManagedBy: labelValue},
				},
				Spec: corev1.PodSpec{
					InitContainers: initContainers,
					Containers: []corev1.Container{{
						Name:            sandboxContainerName,
						Image:           m.cfg.Image,
						Command:         []string{"sleep", "infinity"},
						Env:             containerEnv,
						VolumeMounts:    volumeMounts,
						ImagePullPolicy: corev1.PullAlways,
						WorkingDir:      process.WorkspaceStudentProjectsDir,
						Resources: corev1.ResourceRequirements{
							Limits: corev1.ResourceList{
								corev1.ResourceMemory: memoryQuantity(opts.Memory),
								corev1.ResourceCPU:    cpuQuantity(opts.CPU),
							},
						},
					}},
					Volumes:          volumes,
					RuntimeClassName: m.runtimeClassName(),
					RestartPolicy:    corev1.RestartPolicyNever,
				},
			},
		},
	}

	if err := m.k8s.Create(ctx, sb); err != nil {
		return nil, fmt.Errorf("create sandbox CR: %w", err)
	}

	// Wait for sandbox to become ready.
	podName, _, err := m.waitForReady(ctx, ns, sandboxName)
	if err != nil {
		_ = m.k8s.Delete(ctx, sb)
		return nil, fmt.Errorf("sandbox not ready: %w", err)
	}

	// Build the full command.
	fullCmd := append([]string{command}, args...)

	// Start remotecommand exec into the pod.
	proc, err := startExec(m.restCfg, m.clientset, ns, podName, sandboxContainerName, fullCmd)
	if err != nil {
		_ = m.k8s.Delete(ctx, sb)
		return nil, fmt.Errorf("exec into sandbox: %w", err)
	}

	m.mu.Lock()
	m.sessions[id] = &sessionEntry{proc: proc, sandboxName: sandboxName, namespace: ns}
	m.mu.Unlock()

	return proc, nil
}

// StartContainer for K8s sandbox creates the Sandbox CR and waits for it to be ready.
func (m *Manager) StartContainer(id string, opts process.StartOptions) error {
	_, err := m.Start(id, "sleep", []string{"infinity"}, nil, opts)
	return err
}

// StartContainerWithIP creates/starts the sandbox and returns a stable in-cluster runtime endpoint.
func (m *Manager) StartContainerWithIP(id string, opts process.StartOptions) (string, error) {
	ctx := context.Background()
	sandboxName := "agent-sandbox-" + shortID(id)
	ns := opts.Namespace

	// Build environment variables for the sandbox pod.
	containerEnv := []corev1.EnvVar{
		{Name: "TERM", Value: "xterm-256color"},
		{Name: "SHELL", Value: "/bin/bash"},
		{Name: "HOME", Value: "/home/agent"},
		{Name: "USER", Value: "agent"},
		{Name: "LOGNAME", Value: "agent"},
		{Name: "PS1", Value: "\\u@\\h:\\w\\$ "},
		{Name: "LANG", Value: "C.UTF-8"},
		{Name: "LC_ALL", Value: "C.UTF-8"},
		{Name: "LC_CTYPE", Value: "C.UTF-8"},
	}

	// Inject LLM provider credentials.
	proxyBaseURL := ExtractProxyBaseURL(m.cfg.OpencodeConfigContent)
	if opts.BYOKBaseURL != "" {
		containerEnv = append(containerEnv,
			corev1.EnvVar{Name: "ANTHROPIC_API_KEY", Value: opts.BYOKAPIKey},
			corev1.EnvVar{Name: "ANTHROPIC_BASE_URL", Value: opts.BYOKBaseURL},
		)
	} else if opts.ProxyToken != "" && proxyBaseURL != "" {
		// NanoClaw's agent-runner inherits process.env (not .env file values).
		// ANTHROPIC_BASE_URL must be a real env var so Claude Code can find the proxy.
		// Strip /v1 because the Anthropic SDK appends it automatically.
		containerEnv = append(containerEnv,
			corev1.EnvVar{Name: "ANTHROPIC_API_KEY", Value: opts.ProxyToken},
			corev1.EnvVar{Name: "ANTHROPIC_BASE_URL", Value: strings.TrimSuffix(proxyBaseURL, "/v1")},
		)
	}
	// Inject Gemini proxy credentials as real env vars (same reason as Anthropic above).
	// Skip when BYOK is active — BYOK bypasses the proxy entirely.
	if m.cfg.GeminiProxyBaseURL != "" && opts.ProxyToken != "" && opts.BYOKBaseURL == "" {
		containerEnv = append(containerEnv,
			corev1.EnvVar{Name: "GEMINI_API_KEY", Value: opts.ProxyToken},
			corev1.EnvVar{Name: "GOOGLE_GEMINI_BASE_URL", Value: m.cfg.GeminiProxyBaseURL},
		)
	}
	containerEnv = append(containerEnv, opencodePersistenceEnvVars(opts)...)

	// Select image, port, and command based on sandbox type.
	sandboxImage := m.cfg.Image
	containerPort := m.cfg.OpencodePort
	if containerPort == 0 {
		containerPort = 4096
	}
	var containerCmd []string

	switch opts.SandboxType {
	case "openclaw":
		if m.cfg.OpenclawImage != "" {
			sandboxImage = m.cfg.OpenclawImage
		}
		containerPort = m.cfg.OpenclawPort
		if containerPort == 0 {
			containerPort = 18789
		}
		// Build openclaw config JSON with gateway settings and LLM provider.
		cfgBaseURL, cfgAPIKey := proxyBaseURL, opts.ProxyToken
		var cfgModels []process.LLMModel
		if opts.BYOKBaseURL != "" {
			cfgBaseURL = opts.BYOKBaseURL
			cfgAPIKey = opts.BYOKAPIKey
			cfgModels = opts.BYOKModels
		}
		openclawCfg := BuildOpenclawConfig(cfgBaseURL, cfgAPIKey, opts.OpenclawToken, cfgModels)
		// Merge our gateway/models config into the image's existing openclaw.json
		// (which contains plugin install metadata) instead of overwriting it.
		containerCmd = []string{"sh", "-c", `mkdir -p ~/.openclaw && node -e "
const fs = require('fs');
const path = require('os').homedir() + '/.openclaw/openclaw.json';
let existing = {};
try { existing = JSON.parse(fs.readFileSync(path, 'utf8')); } catch {}
const inject = JSON.parse(process.env.__OPENCLAW_INJECT_CFG);
// Deep-merge: inject keys override existing, but preserve plugins/channels.
Object.assign(existing, inject);
if (inject.gateway) {
  existing.gateway = existing.gateway || {};
  Object.assign(existing.gateway, inject.gateway);
  if (inject.gateway.controlUi) {
    existing.gateway.controlUi = existing.gateway.controlUi || {};
    Object.assign(existing.gateway.controlUi, inject.gateway.controlUi);
  }
}
if (inject.models) existing.models = inject.models;
fs.writeFileSync(path, JSON.stringify(existing, null, 2));
" && exec node openclaw.mjs gateway --allow-unconfigured --bind lan`}
		containerEnv = append(containerEnv, corev1.EnvVar{Name: "__OPENCLAW_INJECT_CFG", Value: openclawCfg})
		// Ensure ~ resolves to the PVC mount so credentials and conversation
		// data persist across pause/resume.
		containerEnv = append(containerEnv, corev1.EnvVar{Name: "HOME", Value: "/home/agent"})
		if opts.OpenclawToken != "" {
			containerEnv = append(containerEnv, corev1.EnvVar{Name: "OPENCLAW_GATEWAY_TOKEN", Value: opts.OpenclawToken})
		}
	case "claudecode":
		if m.cfg.ClaudeCodeImage == "" {
			return "", fmt.Errorf("CLAUDECODE_IMAGE not configured: set the environment variable to the claudecode container image (build with Dockerfile.claudecode)")
		}
		sandboxImage = m.cfg.ClaudeCodeImage
		containerPort = m.cfg.ClaudeCodePort

		// ANTHROPIC_BASE_URL and ANTHROPIC_API_KEY are already injected by
		// the common LLM provider block above (with /v1 stripped).

		// MCP bridge config: agentserver URL + auth for discover_agents/delegate_task
		agentserverURL := m.cfg.AgentServerInternalURL
		if agentserverURL == "" {
			agentserverURL = "http://agentserver:8080"
		}
		containerEnv = append(containerEnv,
			corev1.EnvVar{Name: "AGENTSERVER_URL", Value: agentserverURL},
			corev1.EnvVar{Name: "AGENTSERVER_TOKEN", Value: opts.ProxyToken},
			corev1.EnvVar{Name: "AGENTSERVER_WORKSPACE_ID", Value: opts.WorkspaceID},
			corev1.EnvVar{Name: "AGENTSERVER_SANDBOX_ID", Value: opts.SandboxID},
		)
	case "nanoclaw":
		if m.cfg.NanoclawImage == "" {
			return "", fmt.Errorf("NANOCLAW_IMAGE not configured: set the environment variable to the nanoclaw container image (build with Dockerfile.nanoclaw)")
		}
		sandboxImage = m.cfg.NanoclawImage
		containerPort = 3002 // Health/bridge endpoint
		imBridgeURL := ""
		bridgeSecret := ""
		if m.cfg.NanoclawIMBridgeEnabled && opts.NanoclawBridgeSecret != "" {
			bridgeSecret = opts.NanoclawBridgeSecret
			if m.cfg.NanoclawBridgeBaseURL != "" && opts.SandboxID != "" {
				imBridgeURL = m.cfg.NanoclawBridgeBaseURL + "/api/internal/nanoclaw/" + opts.SandboxID + "/im/send"
			}
		}
		// NanoClaw uses the Anthropic SDK (via Claude Code) which appends
		// /v1/messages to ANTHROPIC_BASE_URL. The proxyBaseURL from opencode
		// config already includes /v1 (opencode appends /messages directly).
		// Use the raw LLM proxy URL without path for NanoClaw.
		nanoclawProxyURL := strings.TrimSuffix(proxyBaseURL, "/v1")
		nanoclawCfg := BuildNanoclawConfig(
			nanoclawProxyURL, opts.ProxyToken, opts.AssistantName,
			imBridgeURL, bridgeSecret,
			opts.BYOKBaseURL, opts.BYOKAPIKey,
			m.cfg.GeminiProxyBaseURL,
		)
		containerEnv = append(containerEnv, corev1.EnvVar{Name: "NANOCLAW_CONFIG_CONTENT", Value: nanoclawCfg})
		// NANOCLAW_NO_CONTAINER must be a real env var (not just in .env file)
		// because container-runtime.ts reads process.env before NanoClaw's
		// readEnvFile() has a chance to parse the .env file.
		containerEnv = append(containerEnv, corev1.EnvVar{Name: "NANOCLAW_NO_CONTAINER", Value: "true"})
		if m.cfg.NanoclawModel != "" {
			containerEnv = append(containerEnv, corev1.EnvVar{Name: "ANTHROPIC_MODEL", Value: m.cfg.NanoclawModel})
		}
	default: // "opencode"
		if opts.OpencodeToken != "" {
			containerEnv = append(containerEnv, corev1.EnvVar{Name: "OPENCODE_SERVER_PASSWORD", Value: opts.OpencodeToken})
		}
		agentserverURL := m.cfg.AgentServerInternalURL
		if agentserverURL == "" {
			agentserverURL = "http://agentserver:8080"
		}
		containerEnv = append(containerEnv,
			corev1.EnvVar{Name: "AGENTSERVER_URL", Value: agentserverURL},
			corev1.EnvVar{Name: "AGENTSERVER_TOKEN", Value: opts.ProxyToken},
			corev1.EnvVar{Name: "AGENTSERVER_WORKSPACE_ID", Value: opts.WorkspaceID},
			corev1.EnvVar{Name: "AGENTSERVER_SANDBOX_ID", Value: opts.SandboxID},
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
		opcodeConfig := BuildOpencodeConfigWithSources(
			m.cfg.OpencodeConfigContent,
			apiKey,
			overrideURL,
			customModels,
			opts.BYOKSources,
			process.OpencodeInstructionPaths(opts.UserID)...,
		)
		containerEnv = append(containerEnv, corev1.EnvVar{Name: "OPENCODE_CONFIG_CONTENT", Value: opcodeConfig})
	}
	containerEnv = append(containerEnv, runtimePackEnvVars(opts, strings.TrimSpace(m.cfg.OfflinePacksMountPath))...)

	// Volume mounts for the main container.
	volumeMounts := []corev1.VolumeMount{
		{Name: "session-data", MountPath: "/home/agent"},
	}
	// NanoClaw: persist store (SQLite DB) and data (IPC/sessions) on PVC
	// so they survive pause/resume.
	if opts.SandboxType == "nanoclaw" {
		volumeMounts = append(volumeMounts,
			corev1.VolumeMount{Name: "session-data", MountPath: "/app/store", SubPath: "nanoclaw/store"},
			corev1.VolumeMount{Name: "session-data", MountPath: "/app/data", SubPath: "nanoclaw/data"},
		)
	}
	var volumes []corev1.Volume
	appendOfflinePacksVolume(&volumeMounts, &volumes, m.cfg)

	// Mount workspace drive PVCs if provided.
	for i, vol := range opts.WorkspaceVolumes {
		volName := fmt.Sprintf("ws-vol-%d", i)
		volumeMounts = append(volumeMounts, corev1.VolumeMount{
			Name: volName, MountPath: vol.MountPath,
		})
		if opts.SandboxType == "opencode" && opts.UserID != "" && vol.MountPath == process.WorkspaceProjectsDir {
			volumeMounts = append(volumeMounts, corev1.VolumeMount{
				Name: volName, MountPath: process.WorkspacePersistenceDir,
			})
		}
		volumes = append(volumes, corev1.Volume{
			Name: volName,
			VolumeSource: corev1.VolumeSource{
				PersistentVolumeClaim: &corev1.PersistentVolumeClaimVolumeSource{
					ClaimName: vol.PVCName,
				},
			},
		})
	}

	// Determine the home directory to seed from: openclaw uses /home/node,
	// all other images use /home/agent.
	seedHome := "/home/agent"
	if opts.SandboxType == "openclaw" {
		seedHome = "/home/node"
	}
	initScript := fmt.Sprintf(`
set -e
if [ ! -f /mnt/session-data/.initialized ]; then
  echo "Seeding session PVC from %s..."
  cp -a %s/. /mnt/session-data/ 2>/dev/null || true
  touch /mnt/session-data/.initialized
fi
# Ensure projects directory exists (workspace PVC mount point)
mkdir -p /mnt/session-data/projects/workspace
# NanoClaw persistent directories (store for SQLite DB, data for IPC/sessions)
mkdir -p /mnt/session-data/nanoclaw/store /mnt/session-data/nanoclaw/data
# chown after mkdir so all directories are owned by UID 1000
chown -R 1000:1000 /mnt/session-data
`, seedHome, seedHome)
	// Add chown for each workspace volume.
	for i := range opts.WorkspaceVolumes {
		if persistentRoot := workspacePersistentInitRoot(opts, i); persistentRoot != "" {
			initScript += process.OpencodePersistentInitScript(opts.UserID, persistentRoot) + "\n"
		}
		initScript += fmt.Sprintf("mkdir -p /mnt/ws-vol-%d\nchown -R 1000:1000 /mnt/ws-vol-%d\n", i, i)
	}

	initContainers := []corev1.Container{{
		Name:    "fix-perms",
		Image:   sandboxImage,
		Command: []string{"sh", "-c", initScript},
		VolumeMounts: []corev1.VolumeMount{
			{Name: "session-data", MountPath: "/mnt/session-data"},
		},
		SecurityContext: &corev1.SecurityContext{
			RunAsUser: int64Ptr(0),
		},
	}}
	for i := range opts.WorkspaceVolumes {
		volName := fmt.Sprintf("ws-vol-%d", i)
		initContainers[0].VolumeMounts = append(initContainers[0].VolumeMounts,
			corev1.VolumeMount{Name: volName, MountPath: fmt.Sprintf("/mnt/ws-vol-%d", i)},
		)
	}

	storageSize := resource.MustParse(m.cfg.SessionStorageSize)
	vctMeta := sandboxv1alpha1.EmbeddedObjectMetadata{Name: "session-data"}
	vcts := []sandboxv1alpha1.PersistentVolumeClaimTemplate{{
		EmbeddedObjectMetadata: vctMeta,
		Spec: corev1.PersistentVolumeClaimSpec{
			AccessModes: []corev1.PersistentVolumeAccessMode{corev1.ReadWriteOnce},
			Resources: corev1.VolumeResourceRequirements{
				Requests: corev1.ResourceList{corev1.ResourceStorage: storageSize},
			},
		},
	}}
	if m.cfg.StorageClassName != "" {
		vcts[0].Spec.StorageClassName = &m.cfg.StorageClassName
	}

	workingDir := process.WorkspaceStudentProjectsDir
	switch opts.SandboxType {
	case "openclaw":
		workingDir = "/app"
	case "nanoclaw":
		workingDir = "/app"
	}

	mainContainer := corev1.Container{
		Name:            sandboxContainerName,
		Image:           sandboxImage,
		Env:             containerEnv,
		VolumeMounts:    volumeMounts,
		ImagePullPolicy: corev1.PullAlways,
		WorkingDir:      workingDir,
		Ports: []corev1.ContainerPort{{
			ContainerPort: int32(containerPort),
			Protocol:      corev1.ProtocolTCP,
		}},
		ReadinessProbe: &corev1.Probe{
			ProbeHandler: corev1.ProbeHandler{
				TCPSocket: &corev1.TCPSocketAction{
					Port: intstr.FromInt32(int32(containerPort)),
				},
			},
			InitialDelaySeconds: 2,
			PeriodSeconds:       2,
			FailureThreshold:    30,
		},
		Resources: corev1.ResourceRequirements{
			Limits: corev1.ResourceList{
				corev1.ResourceMemory: memoryQuantity(opts.Memory),
				corev1.ResourceCPU:    cpuQuantity(opts.CPU),
			},
		},
	}
	if opts.SandboxType == "nanoclaw" {
		mainContainer.ReadinessProbe = &corev1.Probe{
			ProbeHandler: corev1.ProbeHandler{
				HTTPGet: &corev1.HTTPGetAction{
					Path: "/health",
					Port: intstr.FromInt32(int32(containerPort)),
				},
			},
			InitialDelaySeconds: 5,
			PeriodSeconds:       5,
			FailureThreshold:    30,
		}
	}
	if len(containerCmd) > 0 {
		mainContainer.Command = containerCmd
	}

	sb := &sandboxv1alpha1.Sandbox{
		ObjectMeta: metav1.ObjectMeta{
			Name:      sandboxName,
			Namespace: ns,
			Labels:    map[string]string{labelManagedBy: labelValue},
		},
		Spec: sandboxv1alpha1.SandboxSpec{
			VolumeClaimTemplates: vcts,
			PodTemplate: sandboxv1alpha1.PodTemplate{
				ObjectMeta: sandboxv1alpha1.PodMetadata{
					Labels: map[string]string{labelManagedBy: labelValue},
				},
				Spec: corev1.PodSpec{
					InitContainers:   initContainers,
					Containers:       []corev1.Container{mainContainer},
					Volumes:          volumes,
					RuntimeClassName: m.runtimeClassNameFor(opts.SandboxType),
					RestartPolicy:    corev1.RestartPolicyNever,
				},
			},
		},
	}

	if err := m.k8s.Create(ctx, sb); err != nil {
		return "", fmt.Errorf("create sandbox CR: %w", err)
	}

	if err := m.ensureSandboxService(ctx, ns, sandboxName, containerPort); err != nil {
		_ = m.k8s.Delete(ctx, sb)
		return "", fmt.Errorf("ensure sandbox service: %w", err)
	}

	_, _, err := m.waitForReady(ctx, ns, sandboxName)
	if err != nil {
		_ = m.deleteSandboxService(ctx, ns, sandboxName)
		_ = m.k8s.Delete(ctx, sb)
		return "", fmt.Errorf("sandbox not ready: %w", err)
	}
	return sandboxServiceHost(ns, sandboxName), nil
}

// ResumeContainer scales a paused sandbox back to 1 replica and waits for it
// to be ready, without starting an exec session (the sidecar handles exec).
func (m *Manager) ResumeContainer(id string) error {
	_, err := m.ResumeContainerWithIP(id)
	return err
}

// ResumeContainerWithIP scales a paused sandbox back to 1 replica and returns a stable in-cluster runtime endpoint.
func (m *Manager) ResumeContainerWithIP(id string) (string, error) {
	sandboxName := "agent-sandbox-" + shortID(id)
	ctx := context.Background()

	ns, err := m.lookupNamespace(id)
	if err != nil {
		return "", fmt.Errorf("resolve namespace for resume: %w", err)
	}

	// Patch sandbox replicas to 1.
	patch := []byte(`{"spec":{"replicas":1}}`)
	sb := &sandboxv1alpha1.Sandbox{
		ObjectMeta: metav1.ObjectMeta{
			Name:      sandboxName,
			Namespace: ns,
		},
	}
	if err := m.k8s.Patch(ctx, sb, client.RawPatch(types.MergePatchType, patch)); err != nil {
		return "", fmt.Errorf("patch sandbox replicas to 1: %w", err)
	}

	// Wait for pod to be ready.
	_, _, err = m.waitForReady(ctx, ns, sandboxName)
	if err != nil {
		return "", fmt.Errorf("sandbox not ready after resume: %w", err)
	}
	return sandboxServiceHost(ns, sandboxName), nil
}

// Pause scales the sandbox to 0 replicas. Pod goes away, PVC stays.
func (m *Manager) Pause(id string) error {
	m.mu.Lock()
	entry, ok := m.sessions[id]
	if ok {
		delete(m.sessions, id)
	}
	m.mu.Unlock()

	if ok {
		// Close exec stream if one exists.
		entry.proc.close()
	}

	// Patch sandbox replicas to 0.
	sandboxName := "agent-sandbox-" + shortID(id)
	var ns string
	if ok {
		sandboxName = entry.sandboxName
		ns = entry.namespace
	}
	if ns == "" {
		var err error
		ns, err = m.lookupNamespace(id)
		if err != nil {
			return fmt.Errorf("resolve namespace for pause: %w", err)
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	patch := []byte(`{"spec":{"replicas":0}}`)
	sb := &sandboxv1alpha1.Sandbox{
		ObjectMeta: metav1.ObjectMeta{
			Name:      sandboxName,
			Namespace: ns,
		},
	}
	if err := m.k8s.Patch(ctx, sb, client.RawPatch(types.MergePatchType, patch)); err != nil {
		return fmt.Errorf("patch sandbox replicas to 0: %w", err)
	}
	return nil
}

// Resume scales the sandbox back to 1, waits for ready, and starts a new exec.
func (m *Manager) Resume(id, sandboxName, command string, args []string) (process.Process, error) {
	ctx := context.Background()

	ns, err := m.lookupNamespace(id)
	if err != nil {
		return nil, fmt.Errorf("resolve namespace for resume: %w", err)
	}

	// Patch sandbox replicas to 1.
	patch := []byte(`{"spec":{"replicas":1}}`)
	sb := &sandboxv1alpha1.Sandbox{
		ObjectMeta: metav1.ObjectMeta{
			Name:      sandboxName,
			Namespace: ns,
		},
	}
	if err := m.k8s.Patch(ctx, sb, client.RawPatch(types.MergePatchType, patch)); err != nil {
		return nil, fmt.Errorf("patch sandbox replicas to 1: %w", err)
	}

	// Wait for pod to be ready.
	podName, _, err := m.waitForReady(ctx, ns, sandboxName)
	if err != nil {
		return nil, fmt.Errorf("sandbox not ready after resume: %w", err)
	}

	// Start remotecommand exec.
	fullCmd := append([]string{command}, args...)
	proc, err := startExec(m.restCfg, m.clientset, ns, podName, sandboxContainerName, fullCmd)
	if err != nil {
		return nil, fmt.Errorf("exec into resumed sandbox: %w", err)
	}

	m.mu.Lock()
	m.sessions[id] = &sessionEntry{proc: proc, sandboxName: sandboxName, namespace: ns}
	m.mu.Unlock()

	return proc, nil
}

// waitForReady polls until the Sandbox has Ready=True and returns the backing pod name and IP.
func (m *Manager) waitForReady(ctx context.Context, namespace, sandboxName string) (podName string, podIP string, err error) {
	deadline := time.Now().Add(pollTimeout)
	nameHash := nameHash(sandboxName)

	for time.Now().Before(deadline) {
		var sb sandboxv1alpha1.Sandbox
		key := client.ObjectKey{Namespace: namespace, Name: sandboxName}
		if err := m.k8s.Get(ctx, key, &sb); err != nil {
			time.Sleep(pollInterval)
			continue
		}

		if isSandboxReady(&sb) {
			podList, err := m.clientset.CoreV1().Pods(namespace).List(ctx, metav1.ListOptions{
				LabelSelector: sandboxNameHashLabel + "=" + nameHash,
			})
			if err != nil {
				time.Sleep(pollInterval)
				continue
			}
			for _, pod := range podList.Items {
				if pod.Status.Phase == corev1.PodRunning {
					return pod.Name, pod.Status.PodIP, nil
				}
			}
		}
		time.Sleep(pollInterval)
	}
	return "", "", fmt.Errorf("timed out waiting for sandbox %s", sandboxName)
}

func isSandboxReady(sb *sandboxv1alpha1.Sandbox) bool {
	for _, c := range sb.Status.Conditions {
		if c.Type == string(sandboxv1alpha1.SandboxConditionReady) && c.Status == metav1.ConditionTrue {
			return true
		}
	}
	return false
}

func nameHash(name string) string {
	h := fnv.New32a()
	h.Write([]byte(name))
	return fmt.Sprintf("%08x", h.Sum32())
}

func shortID(id string) string {
	if len(id) > 8 {
		return id[:8]
	}
	return id
}

func strPtr(s string) *string { return &s }
func int64Ptr(i int64) *int64 { return &i }

// cpuQuantity converts millicores to a K8s resource.Quantity.
// Falls back to 2000m (2 cores) if zero.
func cpuQuantity(millis int) resource.Quantity {
	if millis == 0 {
		millis = 2000
	}
	return *resource.NewMilliQuantity(int64(millis), resource.DecimalSI)
}

// memoryQuantity converts bytes to a K8s resource.Quantity.
// Falls back to 2Gi if zero.
func memoryQuantity(bytes int64) resource.Quantity {
	if bytes == 0 {
		bytes = 2 * 1024 * 1024 * 1024
	}
	return *resource.NewQuantity(bytes, resource.BinarySI)
}

func opencodePersistenceEnvVars(opts process.StartOptions) []corev1.EnvVar {
	if opts.SandboxType != "opencode" || opts.UserID == "" {
		return nil
	}
	envs := process.OpencodePersistentEnv(opts.UserID)
	if len(envs) == 0 {
		return nil
	}
	keys := []string{"XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"}
	out := make([]corev1.EnvVar, 0, len(keys))
	for _, key := range keys {
		if value := envs[key]; value != "" {
			out = append(out, corev1.EnvVar{Name: key, Value: value})
		}
	}
	return out
}

func runtimePackEnvVars(opts process.StartOptions, packsRoot string) []corev1.EnvVar {
	values := []struct {
		name  string
		value string
	}{
		{name: "ANTCODE_RUNTIME_PROFILE", value: strings.TrimSpace(opts.RuntimeProfile)},
		{name: "ANTCODE_DEPS_PACK_IDS", value: strings.Join(opts.DepsPackIDs, ",")},
		{name: "ANTCODE_OPTIONAL_TOOLS", value: strings.Join(opts.OptionalTools, ",")},
		{name: "ANTCODE_PACKS_ROOT", value: strings.TrimSpace(packsRoot)},
	}
	out := make([]corev1.EnvVar, 0, len(values))
	for _, item := range values {
		if item.value == "" {
			continue
		}
		out = append(out, corev1.EnvVar{Name: item.name, Value: item.value})
	}
	return out
}

func appendOfflinePacksVolume(volumeMounts *[]corev1.VolumeMount, volumes *[]corev1.Volume, cfg Config) {
	if volumeMounts == nil || volumes == nil {
		return
	}
	claimName := strings.TrimSpace(cfg.OfflinePacksPVC)
	mountPath := strings.TrimSpace(cfg.OfflinePacksMountPath)
	if claimName == "" || mountPath == "" {
		return
	}
	*volumeMounts = append(*volumeMounts, corev1.VolumeMount{
		Name:      "offline-packs",
		MountPath: mountPath,
		SubPath:   strings.TrimSpace(cfg.OfflinePacksPVCSubPath),
		ReadOnly:  true,
	})
	*volumes = append(*volumes, corev1.Volume{
		Name: "offline-packs",
		VolumeSource: corev1.VolumeSource{
			PersistentVolumeClaim: &corev1.PersistentVolumeClaimVolumeSource{
				ClaimName: claimName,
				ReadOnly:  true,
			},
		},
	})
}

func workspacePersistentInitRoot(opts process.StartOptions, volumeIndex int) string {
	if opts.SandboxType != "opencode" || opts.UserID == "" || volumeIndex < 0 || volumeIndex >= len(opts.WorkspaceVolumes) {
		return ""
	}
	vol := opts.WorkspaceVolumes[volumeIndex]
	if vol.MountPath != process.WorkspaceProjectsDir {
		return ""
	}
	relativeRoot := strings.TrimPrefix(process.OpencodePersistentRoot(opts.UserID), process.WorkspacePersistenceDir)
	if relativeRoot == "" {
		return ""
	}
	return path.Join(fmt.Sprintf("/mnt/ws-vol-%d", volumeIndex), relativeRoot)
}

func (m *Manager) runtimeClassName() *string {
	if m.cfg.RuntimeClassName == "" {
		return nil
	}
	return strPtr(m.cfg.RuntimeClassName)
}

func (m *Manager) runtimeClassNameFor(sandboxType string) *string {
	switch sandboxType {
	case "openclaw":
		if m.cfg.OpenclawRuntimeClassName != "" {
			return strPtr(m.cfg.OpenclawRuntimeClassName)
		}
	case "nanoclaw":
		if m.cfg.NanoclawRuntimeClassName != "" {
			return strPtr(m.cfg.NanoclawRuntimeClassName)
		}
	case "claudecode":
		if m.cfg.ClaudeCodeRuntimeClassName != "" {
			return strPtr(m.cfg.ClaudeCodeRuntimeClassName)
		}
	}
	return m.runtimeClassName()
}

// lookupNamespace resolves the K8s namespace for a sandbox by looking up
// sandbox → workspace → k8s_namespace in the database.
func (m *Manager) lookupNamespace(sandboxID string) (string, error) {
	if m.db == nil {
		return "", fmt.Errorf("no database reference for namespace lookup")
	}
	sbx, err := m.db.GetSandbox(sandboxID)
	if err != nil {
		return "", fmt.Errorf("get sandbox %s: %w", sandboxID, err)
	}
	if sbx == nil {
		return "", fmt.Errorf("sandbox %s not found", sandboxID)
	}
	ws, err := m.db.GetWorkspace(sbx.WorkspaceID)
	if err != nil {
		return "", fmt.Errorf("get workspace %s: %w", sbx.WorkspaceID, err)
	}
	if ws == nil {
		return "", fmt.Errorf("workspace %s not found", sbx.WorkspaceID)
	}
	if !ws.K8sNamespace.Valid || ws.K8sNamespace.String == "" {
		return "", fmt.Errorf("workspace %s has no k8s namespace", ws.ID)
	}
	return ws.K8sNamespace.String, nil
}

func (m *Manager) Get(id string) (process.Process, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	entry, ok := m.sessions[id]
	if !ok {
		return nil, false
	}
	return entry.proc, true
}

func (m *Manager) Stop(id string) error {
	m.mu.Lock()
	entry, ok := m.sessions[id]
	if ok {
		delete(m.sessions, id)
	}
	m.mu.Unlock()

	if ok {
		entry.proc.close()
	}

	sandboxName := "agent-sandbox-" + shortID(id)
	var ns string
	if ok {
		sandboxName = entry.sandboxName
		ns = entry.namespace
	}
	if ns == "" {
		var err error
		ns, err = m.lookupNamespace(id)
		if err != nil {
			log.Printf("failed to resolve namespace for stop %s: %v", id, err)
			return nil
		}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	sb := &sandboxv1alpha1.Sandbox{
		ObjectMeta: metav1.ObjectMeta{
			Name:      sandboxName,
			Namespace: ns,
		},
	}
	if err := m.k8s.Delete(ctx, sb); err != nil {
		log.Printf("failed to delete sandbox %s: %v", sandboxName, err)
	}
	if err := m.deleteSandboxService(ctx, ns, sandboxName); err != nil {
		log.Printf("failed to delete sandbox service %s/%s: %v", ns, sandboxName, err)
	}
	return nil
}

// StopBySandboxName deletes a Sandbox CR by its name in the given namespace.
func (m *Manager) StopBySandboxName(namespace, sandboxName string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	sb := &sandboxv1alpha1.Sandbox{
		ObjectMeta: metav1.ObjectMeta{
			Name:      sandboxName,
			Namespace: namespace,
		},
	}
	if err := m.k8s.Delete(ctx, sb); err != nil {
		return err
	}
	return m.deleteSandboxService(ctx, namespace, sandboxName)
}

func (m *Manager) ensureSandboxService(ctx context.Context, namespace, sandboxName string, port int) error {
	if m == nil || m.clientset == nil {
		return fmt.Errorf("kubernetes client unavailable")
	}
	if port <= 0 {
		return fmt.Errorf("invalid sandbox service port")
	}
	service := &corev1.Service{
		ObjectMeta: metav1.ObjectMeta{
			Name:      sandboxName,
			Namespace: namespace,
			Labels: map[string]string{
				labelManagedBy: labelValue,
			},
		},
		Spec: corev1.ServiceSpec{
			Selector: map[string]string{
				sandboxNameHashLabel: nameHash(sandboxName),
			},
			Ports: []corev1.ServicePort{{
				Name:       "runtime",
				Port:       int32(port),
				TargetPort: intstr.FromInt(port),
				Protocol:   corev1.ProtocolTCP,
			}},
		},
	}
	services := m.clientset.CoreV1().Services(namespace)
	current, err := services.Get(ctx, sandboxName, metav1.GetOptions{})
	if err != nil {
		if !apierrors.IsNotFound(err) {
			return err
		}
		_, err = services.Create(ctx, service, metav1.CreateOptions{})
		return err
	}
	current.Labels = service.Labels
	current.Spec.Selector = service.Spec.Selector
	current.Spec.Ports = service.Spec.Ports
	_, err = services.Update(ctx, current, metav1.UpdateOptions{})
	return err
}

func (m *Manager) deleteSandboxService(ctx context.Context, namespace, sandboxName string) error {
	if m == nil || m.clientset == nil {
		return nil
	}
	err := m.clientset.CoreV1().Services(namespace).Delete(ctx, sandboxName, metav1.DeleteOptions{})
	if apierrors.IsNotFound(err) {
		return nil
	}
	return err
}

func sandboxServiceHost(namespace, sandboxName string) string {
	namespace = strings.TrimSpace(namespace)
	sandboxName = strings.TrimSpace(sandboxName)
	if namespace == "" || sandboxName == "" {
		return ""
	}
	return fmt.Sprintf("%s.%s.svc.cluster.local", sandboxName, namespace)
}

// ExecSimple runs a command in a sandbox pod and returns its stdout.
// It is a one-shot exec (no stdin/TTY) intended for short-lived commands
// like writing config files or restarting a gateway.
func (m *Manager) ExecSimple(ctx context.Context, sandboxID string, command []string) (string, error) {
	// Resolve pod namespace and name.
	ns, err := m.lookupNamespace(sandboxID)
	if err != nil {
		return "", err
	}
	sandboxName := "agent-sandbox-" + shortID(sandboxID)
	podName, _, err := m.waitForReady(ctx, ns, sandboxName)
	if err != nil {
		return "", fmt.Errorf("pod not ready: %w", err)
	}

	req := m.clientset.CoreV1().RESTClient().Post().
		Resource("pods").
		Name(podName).
		Namespace(ns).
		SubResource("exec").
		VersionedParams(&corev1.PodExecOptions{
			Container: sandboxContainerName,
			Command:   command,
			Stdout:    true,
			Stderr:    true,
		}, scheme.ParameterCodec)

	wsExec, err := remotecommand.NewWebSocketExecutor(m.restCfg, "POST", req.URL().String())
	if err != nil {
		return "", err
	}
	spdyExec, err := remotecommand.NewSPDYExecutor(m.restCfg, "POST", req.URL())
	if err != nil {
		return "", err
	}
	executor, err := remotecommand.NewFallbackExecutor(wsExec, spdyExec, func(error) bool { return true })
	if err != nil {
		return "", err
	}

	var stdout, stderr bytes.Buffer
	if err := executor.StreamWithContext(ctx, remotecommand.StreamOptions{
		Stdout: &stdout,
		Stderr: &stderr,
	}); err != nil {
		return "", fmt.Errorf("exec: %w (stderr: %s)", err, stderr.String())
	}
	return stdout.String(), nil
}

func (m *Manager) Close() error {
	m.mu.RLock()
	ids := make([]string, 0, len(m.sessions))
	for id := range m.sessions {
		ids = append(ids, id)
	}
	m.mu.RUnlock()

	for _, id := range ids {
		m.Stop(id)
	}
	return nil
}
