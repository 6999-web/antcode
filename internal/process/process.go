package process

// Process represents a running process with PTY-like I/O.
type Process interface {
	Read(buf []byte) (int, error)
	Write(data []byte) (int, error)
	Resize(rows, cols uint16) error
	Done() <-chan struct{}
}

// VolumeMount describes a PVC or Docker volume to mount into a sandbox.
type VolumeMount struct {
	PVCName   string // PVC name (K8s) or Docker volume name
	MountPath string // container mount path
}

// LLMModel describes a model available to a sandbox.
type LLMModel struct {
	ID          string
	Name        string
	Type        string
	Category    string
	ToolCall    *bool
	Temperature *bool
	Reasoning   *bool
	Interleaved map[string]string
	Attachment  *bool
	Modalities  map[string][]string
	Limit       map[string]int
}

type LLMSource struct {
	ID      string
	Name    string
	BaseURL string
	APIKey  string
	Enabled *bool
	Models  []LLMModel
}

// StartOptions holds optional parameters for starting a process.
type StartOptions struct {
	Namespace        string        // K8s namespace to create sandbox in
	WorkspaceVolumes []VolumeMount // workspace drive volume mounts
	RuntimeProfile   string        // logical runtime profile (e.g. "fullstack-pk")
	DepsPackIDs      []string      // selected dependency pack IDs mounted into the sandbox
	OptionalTools    []string      // selected optional tool pack IDs mounted into the sandbox
	OpencodeToken    string        // per-sandbox token for opencode server auth
	ProxyToken       string        // per-sandbox token for Anthropic API proxy auth
	SandboxType      string        // "opencode", "openclaw", or "nanoclaw"
	OpenclawToken    string        // openclaw only: gateway auth token
	UserID           string        // user ID for user-scoped persistent sandbox state
	CPU              int           // CPU limit in millicores (e.g. 2000 = 2 cores)
	Memory           int64         // memory limit in bytes (e.g. 2147483648 = 2Gi)
	BYOKBaseURL      string        // BYOK: user's LLM provider base URL (non-empty enables BYOK)
	BYOKAPIKey       string        // BYOK: user's LLM provider API key
	BYOKModels       []LLMModel    // BYOK: user's custom model list
	BYOKSources      []LLMSource   // BYOK: multiple user-configured model sources
	CustomModels     []LLMModel    // modelserver models (for OpenClaw, independent of BYOK)
	NanoclawBridgeSecret string        // nanoclaw only: shared secret for bridge HTTP auth
	SandboxID            string        // sandbox ID (used for nanoclaw bridge URL construction)
	WorkspaceID          string        // workspace ID (used for claudecode MCP bridge config)
	AssistantName        string        // nanoclaw only: configurable assistant name (default "Andy")
}

// Manager manages process lifecycles.
type Manager interface {
	Start(id, command string, args, env []string, opts StartOptions) (Process, error)
	// StartContainer creates/starts the container without exec-ing into it.
	// Used by the chat flow where the sidecar handles exec via the SDK.
	StartContainer(id string, opts StartOptions) error
	Get(id string) (Process, bool)
	Stop(id string) error
	Pause(id string) error
	Resume(id, sandboxName, command string, args []string) (Process, error)
	Close() error
}
