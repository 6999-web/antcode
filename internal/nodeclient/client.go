package nodeclient

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/process"
)

type Client struct {
	BaseURL    string
	Token      string
	HTTPClient *http.Client
}

type SandboxRequest struct {
	ID                   string                `json:"id"`
	SandboxType          string                `json:"sandbox_type"`
	UserID               string                `json:"user_id,omitempty"`
	WorkspaceID          string                `json:"workspace_id,omitempty"`
	WorkspaceVolumes     []process.VolumeMount `json:"workspace_volumes,omitempty"`
	RuntimeProfile       string                `json:"runtime_profile,omitempty"`
	DepsPackIDs          []string              `json:"deps_pack_ids,omitempty"`
	OptionalTools        []string              `json:"optional_tools,omitempty"`
	OpencodeToken        string                `json:"opencode_token,omitempty"`
	ProxyToken           string                `json:"proxy_token,omitempty"`
	OpenclawToken        string                `json:"openclaw_token,omitempty"`
	NanoclawBridgeSecret string                `json:"nanoclaw_bridge_secret,omitempty"`
	AssistantName        string                `json:"assistant_name,omitempty"`
	CPU                  int                   `json:"cpu,omitempty"`
	Memory               int64                 `json:"memory,omitempty"`
	BYOKBaseURL          string                `json:"byok_base_url,omitempty"`
	BYOKAPIKey           string                `json:"byok_api_key,omitempty"`
	BYOKModels           []process.LLMModel    `json:"byok_models,omitempty"`
	BYOKSources          []process.LLMSource   `json:"byok_sources,omitempty"`
	CustomModels         []process.LLMModel    `json:"custom_models,omitempty"`
}

type SandboxResponse struct {
	ID          string `json:"id"`
	NodeID      string `json:"node_id"`
	Status      string `json:"status"`
	RuntimeHost string `json:"runtime_host,omitempty"`
	RuntimePort int    `json:"runtime_port,omitempty"`
	ContainerID string `json:"container_id,omitempty"`
	Container   string `json:"container,omitempty"`
}

type SandboxExecRequest struct {
	Command []string `json:"command"`
}

type SandboxExecResponse struct {
	Output string `json:"output"`
}

type NodeInfoResponse struct {
	ID               string `json:"id"`
	Status           string `json:"status"`
	CapacityCPU      int    `json:"capacity_cpu"`
	CapacityMemory   int64  `json:"capacity_memory"`
	DockerOK         bool   `json:"docker_ok"`
	DiskFree         uint64 `json:"disk_free"`
	RunningSandboxes int    `json:"running_sandboxes"`
}

type NodeUpdateRequest struct {
	Version    string `json:"version"`
	PackageURL string `json:"package_url,omitempty"`
	SHA256     string `json:"sha256,omitempty"`
	Force      bool   `json:"force,omitempty"`
}

type NodeUpdateResponse struct {
	Status          string                 `json:"status"`
	Version         string                 `json:"version,omitempty"`
	PreviousVersion string                 `json:"previous_version,omitempty"`
	Log             string                 `json:"log,omitempty"`
	Error           string                 `json:"error,omitempty"`
	Manifest        map[string]interface{} `json:"manifest,omitempty"`
}

type APIError struct {
	StatusCode int
	Code       string
	Message    string
	Details    map[string]interface{}
}

func (e *APIError) Error() string {
	if e == nil {
		return ""
	}
	msg := strings.TrimSpace(e.Message)
	if msg == "" {
		msg = "sandbox node request failed"
	}
	code := strings.TrimSpace(e.Code)
	switch {
	case code != "" && e.StatusCode > 0:
		return fmt.Sprintf("sandbox node returned %d (%s): %s", e.StatusCode, code, msg)
	case e.StatusCode > 0:
		return fmt.Sprintf("sandbox node returned %d: %s", e.StatusCode, msg)
	case code != "":
		return fmt.Sprintf("sandbox node error (%s): %s", code, msg)
	default:
		return msg
	}
}

func New(baseURL, token string) (*Client, error) {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if baseURL == "" {
		return nil, fmt.Errorf("node base url is empty")
	}
	if _, err := url.ParseRequestURI(baseURL); err != nil {
		return nil, fmt.Errorf("invalid node base url %q: %w", baseURL, err)
	}
	return &Client{
		BaseURL: baseURL,
		Token:   strings.TrimSpace(token),
		HTTPClient: &http.Client{
			Timeout: 90 * time.Second,
		},
	}, nil
}

func NewFromSandboxNode(node *db.SandboxNode) (*Client, error) {
	if node == nil {
		return nil, fmt.Errorf("sandbox node is nil")
	}
	baseURL := ""
	if node.InternalURL.Valid {
		baseURL = node.InternalURL.String
	}
	if strings.TrimSpace(baseURL) == "" && node.BaseURL.Valid {
		baseURL = node.BaseURL.String
	}
	return New(baseURL, sandboxNodeToken(node))
}

func (c *Client) CreateSandbox(ctx context.Context, req SandboxRequest) (*SandboxResponse, error) {
	var resp SandboxResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/sandboxes", req, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *Client) StartSandbox(ctx context.Context, id string, req SandboxRequest) (*SandboxResponse, error) {
	if strings.TrimSpace(req.ID) == "" {
		req.ID = id
	}
	var resp SandboxResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/sandboxes/"+url.PathEscape(id)+"/start", req, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *Client) StopSandbox(ctx context.Context, id string) error {
	return c.doJSON(ctx, http.MethodPost, "/v1/sandboxes/"+url.PathEscape(id)+"/stop", nil, nil)
}

func (c *Client) DeleteSandbox(ctx context.Context, id string) error {
	return c.doJSON(ctx, http.MethodDelete, "/v1/sandboxes/"+url.PathEscape(id), nil, nil)
}

func (c *Client) ExecSandbox(ctx context.Context, id string, command []string) (string, error) {
	var resp SandboxExecResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/sandboxes/"+url.PathEscape(id)+"/exec", SandboxExecRequest{Command: command}, &resp); err != nil {
		return "", err
	}
	return resp.Output, nil
}

func (c *Client) PrepareUpdate(ctx context.Context, req NodeUpdateRequest) (*NodeUpdateResponse, error) {
	var resp NodeUpdateResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/node/update/prepare", req, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *Client) ApplyUpdate(ctx context.Context, req NodeUpdateRequest) (*NodeUpdateResponse, error) {
	var resp NodeUpdateResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/node/update/apply", req, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *Client) RollbackUpdate(ctx context.Context) (*NodeUpdateResponse, error) {
	var resp NodeUpdateResponse
	if err := c.doJSON(ctx, http.MethodPost, "/v1/node/update/rollback", nil, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *Client) UpdateStatus(ctx context.Context) (*NodeUpdateResponse, error) {
	var resp NodeUpdateResponse
	if err := c.doJSON(ctx, http.MethodGet, "/v1/node/update/status", nil, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *Client) GetNode(ctx context.Context) (*NodeInfoResponse, error) {
	var resp NodeInfoResponse
	if err := c.doJSON(ctx, http.MethodGet, "/v1/node", nil, &resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

func (c *Client) ExportSandboxWorkspace(ctx context.Context, id string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.BaseURL+"/v1/sandboxes/"+url.PathEscape(id)+"/workspace-export", nil)
	if err != nil {
		return nil, fmt.Errorf("build node export request: %w", err)
	}
	if c.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	httpClient := c.HTTPClient
	if httpClient == nil {
		httpClient = &http.Client{}
	} else if httpClient.Timeout > 0 {
		httpClient = &http.Client{
			Transport:     httpClient.Transport,
			CheckRedirect: httpClient.CheckRedirect,
			Jar:           httpClient.Jar,
		}
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("call sandbox node export: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		defer resp.Body.Close()
		return nil, decodeAPIError(resp)
	}
	return resp, nil
}

func (c *Client) doJSON(ctx context.Context, method, path string, in interface{}, out interface{}) error {
	var body io.Reader
	if in != nil {
		data, err := json.Marshal(in)
		if err != nil {
			return fmt.Errorf("marshal node request: %w", err)
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, body)
	if err != nil {
		return fmt.Errorf("build node request: %w", err)
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return fmt.Errorf("call sandbox node: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return decodeAPIError(resp)
	}
	if out == nil || resp.StatusCode == http.StatusNoContent {
		return nil
	}
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		return fmt.Errorf("decode node response: %w", err)
	}
	return nil
}

func decodeAPIError(resp *http.Response) error {
	if resp == nil {
		return fmt.Errorf("sandbox node request failed")
	}
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	trimmed := strings.TrimSpace(string(data))
	var payload struct {
		Error   string                 `json:"error"`
		Code    string                 `json:"code"`
		Details map[string]interface{} `json:"details"`
	}
	if len(data) > 0 && json.Unmarshal(data, &payload) == nil && (payload.Error != "" || payload.Code != "") {
		return &APIError{
			StatusCode: resp.StatusCode,
			Code:       strings.TrimSpace(payload.Code),
			Message:    strings.TrimSpace(payload.Error),
			Details:    payload.Details,
		}
	}
	if trimmed == "" {
		trimmed = strings.TrimSpace(resp.Status)
	}
	return &APIError{
		StatusCode: resp.StatusCode,
		Message:    trimmed,
	}
}

func sandboxNodeToken(node *db.SandboxNode) string {
	if node == nil || len(node.Metadata) == 0 {
		return ""
	}
	var metadata map[string]interface{}
	if err := json.Unmarshal(node.Metadata, &metadata); err != nil {
		return ""
	}
	for _, key := range []string{"token", "node_token", "sandbox_node_token"} {
		if value, ok := metadata[key].(string); ok && strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}
