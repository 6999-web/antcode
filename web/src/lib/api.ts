export type SandboxStatus = 'creating' | 'running' | 'pausing' | 'paused' | 'resuming' | 'offline'
export type WorkspaceRole = 'owner' | 'maintainer' | 'developer' | 'guest'

export interface Workspace {
  id: string
  name: string
  created_at: string
  updated_at: string
}

export interface WorkspaceMember {
  user_id: string
  email: string
  role: WorkspaceRole
  picture?: string
}

export interface WeixinBinding {
  bot_id: string
  user_id: string
  bound_at: string
}

export interface IMBinding {
  provider: string
  bot_id: string
  user_id?: string
  bound_at: string
}

export interface SandboxPreviewLink {
  label: string
  port: number
  url?: string
  subdomain_url?: string
  bind_host?: string
  accessible: boolean
  kind?: string
  path?: string
  command?: string
  source?: string
}

export interface SandboxDeclaredService {
  id: string
  name: string
  kind: string
  port: number
  path?: string
  command?: string
  visibility?: string
  auto_start: boolean
}

export interface SandboxPortsResponse {
  preview_base_pattern?: string
  declared_services: SandboxDeclaredService[]
  ports: SandboxPreviewLink[]
  dev_hints: string[]
}

export interface TelegramConfigureResult {
  connected: boolean
  bot_id: string
  bot_name: string
}

export interface MatrixConfigureResult {
  connected: boolean
  bot_id: string
  user_id: string
}

export interface Sandbox {
  id: string
  workspace_id: string
  name: string
  type: string
  status: SandboxStatus
  node_id?: string
  runtime_host?: string
  runtime_port?: number
  preview_base_pattern?: string
  declared_services?: SandboxDeclaredService[]
  multi_agent?: {
    enabled: boolean
    roles: string[]
    max_agents: number
    max_runtime_sec: number
    policy: string
  }
  opencode_url?: string
  openclaw_url?: string
  claudecode_url?: string
  created_at: string
  last_activity_at: string | null
  paused_at: string | null
  is_local: boolean
  last_heartbeat_at?: string | null
  cpu?: number
  memory?: number
  idle_timeout?: number
  agent_info?: AgentInfo
  weixin_bindings?: WeixinBinding[]
  im_bindings?: IMBinding[]
  preview_urls?: SandboxPreviewLink[]
  dev_hints?: string[]
}

export interface AccountOverview {
  user: {
    id: string
    email: string
    name?: string | null
    picture?: string | null
    role: string
  }
  default_workspace?: Workspace
  workspace_count: number
  sandbox_count: number
}

export interface AgentInfo {
  hostname: string
  os: string
  platform: string
  platform_version: string
  kernel_arch: string
  cpu_model_name: string
  cpu_count_logical: number
  memory_total: number
  disk_total: number
  disk_free: number
  agent_version: string
  opencode_version: string
  workdir: string
  updated_at: string
}

export async function login(email: string, password: string): Promise<boolean> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  return res.ok
}

export async function register(email: string, password: string, name: string): Promise<{ ok: boolean; message?: string }> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, name }),
  })
  if (res.ok) return { ok: true }
  const text = await res.text().catch(() => '')
  return { ok: false, message: text || '注册失败' }
}

export async function checkAuth(): Promise<boolean> {
  const res = await fetch('/api/auth/check')
  if (!res.ok) return false
  const result = await res.json().catch(() => null) as { authenticated?: boolean; status?: string } | null
  return result?.authenticated === true || result?.status === 'ok'
}

export async function getOIDCProviders(): Promise<{
  providers: string[]
  password_auth: boolean
  registration: { enabled: boolean; public: boolean; needs_setup: boolean }
}> {
  const res = await fetch('/api/auth/oidc/providers')
  if (!res.ok) {
    return {
      providers: [],
      password_auth: true,
      registration: { enabled: false, public: false, needs_setup: false },
    }
  }
  const data = await res.json()
  return {
    providers: data.providers || [],
    password_auth: data.password_auth !== false,
    registration: {
      enabled: data.registration?.enabled === true,
      public: data.registration?.public === true,
      needs_setup: data.registration?.needs_setup === true,
    },
  }
}

export async function getMe(): Promise<{ id: string; email: string; name?: string | null; picture?: string | null; role: string }> {
  const res = await fetch('/api/auth/me')
  if (!res.ok) throw new Error('Failed to get user info')
  return res.json()
}

export async function getAccountOverview(): Promise<AccountOverview> {
  const res = await fetch('/api/account/overview')
  if (!res.ok) throw new Error('Failed to get account overview')
  return res.json()
}

export async function listAccountSandboxes(): Promise<Sandbox[]> {
  const res = await fetch('/api/account/sandboxes')
  if (!res.ok) throw new Error('Failed to list account sandboxes')
  return res.json()
}

export async function createAccountOpencodeSandbox(
  name: string,
  cpu?: number,
  memory?: number,
  idleTimeout?: number,
  metadata?: Record<string, unknown>,
  services?: SandboxDeclaredService[],
): Promise<Sandbox> {
  const res = await fetch('/api/account/opencode-sandboxes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      type: 'opencode',
      cpu,
      memory,
      idle_timeout: idleTimeout,
      metadata,
      services,
    }),
  })
  if (!res.ok) {
    const err = await checkQuotaError(res)
    if (err) throw err
    throw new Error('Failed to create account AntCode sandbox')
  }
  return res.json()
}

export async function logout(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' })
}

// Workspace API

async function checkQuotaError(res: Response): Promise<QuotaExceededError | ResourceBudgetExceededError | null> {
  if (res.status !== 403) return null
  try {
    const body = await res.json()
    if (body.error === 'quota_exceeded') return body as QuotaExceededError
    if (body.error === 'resource_budget_exceeded') return body as ResourceBudgetExceededError
  } catch {
    // not a quota error
  }
  return null
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const res = await fetch('/api/workspaces')
  if (!res.ok) throw new Error('Failed to list workspaces')
  return res.json()
}

export async function createWorkspace(name?: string): Promise<Workspace> {
  const res = await fetch('/api/workspaces', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: name || 'New Workspace' }),
  })
  if (!res.ok) {
    const err = await checkQuotaError(res)
    if (err) throw err
    throw new Error('Failed to create workspace')
  }
  return res.json()
}

export async function getWorkspace(id: string): Promise<Workspace> {
  const res = await fetch(`/api/workspaces/${id}`)
  if (!res.ok) throw new Error('Failed to get workspace')
  return res.json()
}

export async function deleteWorkspace(id: string): Promise<void> {
  const res = await fetch(`/api/workspaces/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete workspace')
}

export async function renameWorkspace(id: string, name: string): Promise<Workspace> {
  const res = await fetch(`/api/workspaces/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!res.ok) throw new Error('Failed to rename workspace')
  return res.json()
}

export async function getWorkspacesQuota(): Promise<WorkspacesQuota> {
  const res = await fetch('/api/workspaces/quota')
  if (!res.ok) throw new Error('Failed to get workspaces quota')
  return res.json()
}

// Workspace member API

export async function listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
  const res = await fetch(`/api/workspaces/${workspaceId}/members`)
  if (!res.ok) throw new Error('Failed to list members')
  return res.json()
}

export async function addMember(workspaceId: string, email: string, role?: string): Promise<WorkspaceMember> {
  const res = await fetch(`/api/workspaces/${workspaceId}/members`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, role: role || 'developer' }),
  })
  if (!res.ok) throw new Error('Failed to add member')
  return res.json()
}

export async function updateMemberRole(workspaceId: string, userId: string, role: string): Promise<void> {
  const res = await fetch(`/api/workspaces/${workspaceId}/members/${userId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  })
  if (!res.ok) throw new Error('Failed to update member role')
}

export async function removeMember(workspaceId: string, userId: string): Promise<void> {
  const res = await fetch(`/api/workspaces/${workspaceId}/members/${userId}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to remove member')
}

// Sandbox API

export interface WorkspaceSandboxDefaults {
  max_sandbox_cpu: number    // millicores
  max_sandbox_memory: number // bytes
  max_idle_timeout: number   // seconds
  max_sandboxes: number      // 0 = unlimited
  current_sandboxes: number
  runtime_profile: string
  deps_pack_ids: string[]
  optional_tools: string[]
}

export async function getWorkspaceDefaults(workspaceId: string): Promise<WorkspaceSandboxDefaults> {
  const res = await fetch(`/api/workspaces/${workspaceId}/defaults`)
  if (!res.ok) throw new Error('Failed to get workspace defaults')
  return res.json()
}

export interface WorkspaceLLMQuota {
  default_max_rpd: number
  workspace_quota: { workspace_id: string; max_rpd: number | null; updated_at: string } | null
  today_request_count: number
}

export async function getWorkspaceLLMQuota(workspaceId: string): Promise<WorkspaceLLMQuota> {
  const res = await fetch(`/api/workspaces/${workspaceId}/llm-quota`)
  if (!res.ok) throw new Error('Failed to get LLM quota')
  return res.json()
}

// Workspace BYOK LLM config

export type LLMModelType = 'chat' | 'code' | 'reasoning' | 'vision' | 'embedding' | 'rerank' | 'audio' | 'custom'
export type LLMThinkingField = 'off' | 'reasoning_content' | 'reasoning_details'

export interface LLMModel {
  id: string
  name: string
  type?: LLMModelType | string
  category?: string
  custom_type?: string
  tool_call?: boolean
  temperature?: boolean
  reasoning?: boolean
  interleaved?: { field?: LLMThinkingField | string }
  attachment?: boolean
  modalities?: {
    input?: string[]
    output?: string[]
  }
  limit?: {
    context?: number
    output?: number
  }
}

export interface LLMSource {
  id: string
  name: string
  base_url: string
  api_key?: string
  enabled?: boolean
  collapsed?: boolean
  models: LLMModel[]
}

export interface WorkspaceLLMConfig {
  configured: boolean
  base_url?: string
  api_key?: string
  models?: LLMModel[]
  sources?: LLMSource[]
  updated_at?: string
}

export async function getWorkspaceLLMConfig(workspaceId: string): Promise<WorkspaceLLMConfig> {
  const res = await fetch(`/api/workspaces/${workspaceId}/llm-config`)
  if (!res.ok) throw new Error('Failed to get LLM config')
  return res.json()
}

export async function setWorkspaceLLMConfig(
  workspaceId: string,
  config: { base_url?: string; api_key?: string; models?: LLMModel[]; sources: LLMSource[] }
): Promise<void> {
  const res = await fetch(`/api/workspaces/${workspaceId}/llm-config`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  })
  if (!res.ok) throw new Error(await res.text() || 'Failed to set LLM config')
}

export async function deleteWorkspaceLLMConfig(workspaceId: string): Promise<void> {
  const res = await fetch(`/api/workspaces/${workspaceId}/llm-config`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete LLM config')
}

// ModelServer connection
export interface ModelserverStatus {
  connected: boolean
  project_id?: string
  project_name?: string
  models?: LLMModel[]
  connected_at?: string
}

export async function getModelserverStatus(workspaceId: string): Promise<ModelserverStatus> {
  const res = await fetch(`/api/workspaces/${workspaceId}/modelserver/status`)
  if (!res.ok) throw new Error('Failed to fetch modelserver status')
  return res.json()
}

export async function disconnectModelserver(workspaceId: string): Promise<void> {
  const res = await fetch(`/api/workspaces/${workspaceId}/modelserver/disconnect`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to disconnect')
}

export async function listSandboxes(workspaceId: string): Promise<Sandbox[]> {
  const res = await fetch(`/api/workspaces/${workspaceId}/sandboxes`)
  if (!res.ok) throw new Error('Failed to list sandboxes')
  return res.json()
}

export async function createSandbox(
  workspaceId: string,
  name?: string,
  type?: 'opencode' | 'nanoclaw' | 'claudecode',
  cpu?: number,
  memory?: number,
  idleTimeout?: number,
  metadata?: Record<string, unknown>,
  services?: SandboxDeclaredService[],
): Promise<Sandbox> {
  const body: Record<string, unknown> = {
    name: name || 'New Sandbox',
    type: type || 'opencode',
  }
  if (cpu !== undefined) body.cpu = cpu
  if (memory !== undefined) body.memory = memory
  if (idleTimeout !== undefined) body.idle_timeout = idleTimeout
  if (metadata !== undefined) body.metadata = metadata
  if (services !== undefined) body.services = services
  const res = await fetch(`/api/workspaces/${workspaceId}/sandboxes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await checkQuotaError(res)
    if (err) throw err
    throw new Error('Failed to create sandbox')
  }
  return res.json()
}

export async function updateSandboxServices(id: string, services: SandboxDeclaredService[]): Promise<Sandbox> {
  const res = await fetch(`/api/sandboxes/${id}/services`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ services }),
  })
  if (!res.ok) throw new Error(await res.text() || 'Failed to update sandbox services')
  return res.json()
}

export async function listSandboxPorts(id: string): Promise<SandboxPortsResponse> {
  const res = await fetch(`/api/sandboxes/${id}/ports`)
  if (!res.ok) throw new Error(await res.text() || 'Failed to list sandbox ports')
  return res.json()
}

export async function autostartSandboxServices(id: string, services?: SandboxDeclaredService[]): Promise<{
  started: Array<{ id: string; name: string; port: number; command?: string; status: string; message?: string; log_path?: string; pid?: string; url?: string }>
  skipped: Array<{ id: string; name: string; port: number; command?: string; status: string; message?: string; log_path?: string; pid?: string; url?: string }>
  ports?: SandboxPreviewLink[]
}> {
  const res = await fetch(`/api/sandboxes/${id}/services/autostart`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ services }),
  })
  if (!res.ok) throw new Error(await res.text() || 'Failed to autostart sandbox services')
  return res.json()
}

export interface MultiAgentRun {
  id: string
  sandbox_id: string
  parent_session_id?: string
  directory?: string
  status: string
  phase: string
  goal: string
  roles: string[]
  stages: Array<{ id?: string; name: string; role: string; phase: number; session_id?: string; status: string; output: string; error?: string }>
  service_urls?: SandboxPreviewLink[]
  started_at: string
  updated_at?: string
  completed_at?: string
  cancel_requested: boolean
  result?: string
  last_error?: string
  message: string
}

export async function createMultiAgentRun(id: string, goal: string, autoStart = true): Promise<MultiAgentRun> {
  const res = await fetch(`/api/sandboxes/${id}/multi-agent-runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ goal, auto_start: autoStart }),
  })
  if (!res.ok) throw new Error(await res.text() || 'Failed to create multi-agent run')
  return res.json()
}

export async function listMultiAgentRuns(id: string): Promise<MultiAgentRun[]> {
  const res = await fetch(`/api/sandboxes/${id}/multi-agent-runs`)
  if (!res.ok) throw new Error(await res.text() || 'Failed to list multi-agent runs')
  return res.json()
}

export async function cancelMultiAgentRun(id: string, runId: string): Promise<MultiAgentRun> {
  const res = await fetch(`/api/sandboxes/${id}/multi-agent-runs/${runId}/cancel`, { method: 'POST' })
  if (!res.ok) throw new Error(await res.text() || 'Failed to cancel multi-agent run')
  return res.json()
}

export async function getSandbox(id: string): Promise<Sandbox> {
  const res = await fetch(`/api/sandboxes/${id}`)
  if (!res.ok) throw new Error('Failed to get sandbox')
  return res.json()
}

export async function deleteSandbox(id: string): Promise<void> {
  const res = await fetch(`/api/sandboxes/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete sandbox')
}

function parseDownloadFilename(contentDisposition: string | null, fallback: string): string {
  if (!contentDisposition) return fallback
  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1])
    } catch {
      // ignore and fall through
    }
  }
  const plainMatch = contentDisposition.match(/filename="?([^"]+)"?/i)
  if (plainMatch?.[1]) return plainMatch[1]
  return fallback
}

export async function downloadSandboxWorkspace(id: string): Promise<void> {
  const res = await fetch(`/api/sandboxes/${id}/workspace-export`)
  if (!res.ok) {
    throw new Error(await res.text() || 'Failed to export workspace')
  }
  const blob = await res.blob()
  const fallbackName = `workspace-${id}.tar.gz`
  const filename = parseDownloadFilename(res.headers.get('Content-Disposition'), fallbackName)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export async function renameSandbox(id: string, name: string): Promise<Sandbox> {
  const res = await fetch(`/api/sandboxes/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!res.ok) throw new Error('Failed to rename sandbox')
  return res.json()
}

export async function pauseSandbox(id: string): Promise<void> {
  const res = await fetch(`/api/sandboxes/${id}/pause`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to pause sandbox')
}

export async function resumeSandbox(id: string): Promise<void> {
  const res = await fetch(`/api/sandboxes/${id}/resume`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to resume sandbox')
}

// WeChat QR Login API

export interface WeixinQRStartResult {
  qrcode_url: string
  message: string
}

export interface WeixinQRWaitResult {
  connected: boolean
  status: 'wait' | 'scaned' | 'confirmed' | 'expired'
  message: string
  qrcode_url?: string
  bot_id?: string
  user_id?: string
}

export async function weixinQRStart(sandboxId: string): Promise<WeixinQRStartResult> {
  const res = await fetch(`/api/sandboxes/${sandboxId}/im/weixin/qr-start`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to start WeChat login')
  return res.json()
}

export async function weixinQRWait(sandboxId: string): Promise<WeixinQRWaitResult> {
  const res = await fetch(`/api/sandboxes/${sandboxId}/im/weixin/qr-wait`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to poll WeChat login status')
  return res.json()
}

export async function telegramConfigure(sandboxId: string, botToken: string): Promise<TelegramConfigureResult> {
  const res = await fetch(`/api/sandboxes/${sandboxId}/im/telegram/configure`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bot_token: botToken }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to configure Telegram bot')
  }
  return res.json()
}

export async function telegramDisconnect(sandboxId: string): Promise<void> {
  const res = await fetch(`/api/sandboxes/${sandboxId}/im/telegram`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to disconnect Telegram')
}

export async function matrixConfigure(sandboxId: string, homeserverUrl: string, accessToken: string, recoveryKey?: string): Promise<MatrixConfigureResult> {
  const res = await fetch(`/api/sandboxes/${sandboxId}/im/matrix/configure`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ homeserver_url: homeserverUrl, access_token: accessToken, recovery_key: recoveryKey || '' }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to configure Matrix bot')
  }
  return res.json()
}

export async function matrixDisconnect(sandboxId: string): Promise<void> {
  const res = await fetch(`/api/sandboxes/${sandboxId}/im/matrix`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to disconnect Matrix')
}

export async function listIMBindings(sandboxId: string): Promise<{ bindings: IMBinding[] }> {
  const res = await fetch(`/api/sandboxes/${sandboxId}/im/bindings`)
  if (!res.ok) throw new Error('Failed to list IM bindings')
  return res.json()
}

// Workspace IM Channel types and API

export interface IMChannel {
  id: string
  workspace_id: string
  provider: string
  bot_id: string
  user_id: string
  require_mention: boolean
  bound_at: string
}

export async function listWorkspaceIMChannels(workspaceId: string): Promise<{ channels: IMChannel[] }> {
  const res = await fetch(`/api/workspaces/${workspaceId}/im/channels`)
  if (!res.ok) throw new Error('Failed to list IM channels')
  return res.json()
}

export async function updateWorkspaceIMChannel(workspaceId: string, channelId: string, settings: { require_mention?: boolean }): Promise<void> {
  const res = await fetch(`/api/workspaces/${workspaceId}/im/channels/${channelId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  })
  if (!res.ok) throw new Error('Failed to update IM channel')
}

export async function deleteWorkspaceIMChannel(workspaceId: string, channelId: string): Promise<void> {
  const res = await fetch(`/api/workspaces/${workspaceId}/im/channels/${channelId}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete IM channel')
}

// Workspace-level WeChat QR login
export async function workspaceWeixinQRStart(workspaceId: string): Promise<{ qrcode_url: string; message: string }> {
  const res = await fetch(`/api/workspaces/${workspaceId}/im/weixin/qr-start`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to start WeChat login')
  return res.json()
}

export async function workspaceWeixinQRWait(workspaceId: string): Promise<WeixinQRWaitResult> {
  const res = await fetch(`/api/workspaces/${workspaceId}/im/weixin/qr-wait`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to poll WeChat status')
  }
  return res.json()
}

// Workspace-level Telegram configure
export async function workspaceTelegramConfigure(workspaceId: string, botToken: string): Promise<TelegramConfigureResult> {
  const res = await fetch(`/api/workspaces/${workspaceId}/im/telegram/configure`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bot_token: botToken }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to configure Telegram')
  }
  return res.json()
}

// Workspace-level Matrix configure
export async function workspaceMatrixConfigure(workspaceId: string, homeserverUrl: string, accessToken: string, recoveryKey?: string): Promise<MatrixConfigureResult> {
  const res = await fetch(`/api/workspaces/${workspaceId}/im/matrix/configure`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ homeserver_url: homeserverUrl, access_token: accessToken, recovery_key: recoveryKey || '' }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to configure Matrix')
  }
  return res.json()
}

// Sandbox channel binding
export async function bindSandboxToChannel(sandboxId: string, channelId: string): Promise<void> {
  const res = await fetch(`/api/sandboxes/${sandboxId}/im/bind`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel_id: channelId }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to bind channel')
  }
}

export async function unbindSandboxFromChannel(sandboxId: string): Promise<void> {
  const res = await fetch(`/api/sandboxes/${sandboxId}/im/bind`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to unbind channel')
}

// Usage API

export interface UsageSummary {
  provider: string
  model: string
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
  request_count: number
}

export interface UsageResponse {
  usage: UsageSummary[]
}

export async function getSandboxUsage(id: string): Promise<UsageResponse> {
  const res = await fetch(`/api/sandboxes/${id}/usage`)
  if (!res.ok) throw new Error('Failed to get sandbox usage')
  return res.json()
}

// Admin API

export interface AdminUser {
  id: string
  email: string
  name: string | null
  role: string
  status: 'active' | 'disabled'
  created_at: string
}

export interface AdminGeneratedUser extends AdminUser {
  password: string
}

export interface AdminWorkspaceOwner {
  id: string
  email: string
  name: string | null
  picture: string | null
}

export interface AdminWorkspace {
  id: string
  name: string
  created_at: string
  updated_at: string
  owner: AdminWorkspaceOwner | null
  sandbox_count: number
  max_sandboxes: number
}

export interface AdminSandbox {
  id: string
  name: string
  workspace_id: string
  node_id?: string
  runtime_host?: string
  runtime_port?: number
  type: string
  status: string
  created_at: string
  last_activity_at: string | null
  is_local: boolean
}

export interface AdminSandboxNode {
  id: string
  name: string
  base_url?: string
  internal_url?: string
  status: string
  capacity_cpu?: number
  capacity_memory?: number
  capacity_locked: boolean
  used_cpu: number
  used_memory: number
  last_heartbeat_at?: string
  heartbeat_age_seconds?: number
  heartbeat_stale: boolean
  schedulable: boolean
  schedule_reason?: string
  metadata?: Record<string, unknown>
  current_version: string
  previous_version: string
  update_status: string
  last_update_at?: string
  last_update_error: string
  image_manifest?: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface AdminSystemRelease {
  id: string
  version: string
  release_type: string
  sha256: string
  size_bytes: number
  manifest: Record<string, unknown>
  status: string
  created_at: string
}

export interface AdminNodeUpdateJobItem {
  id: string
  job_id: string
  node_id: string
  batch_index: number
  status: string
  previous_version: string
  target_version: string
  log_text: string
  error: string
  started_at?: string
  completed_at?: string
  updated_at: string
}

export interface AdminNodeUpdateJob {
  id: string
  release_id: string
  status: string
  strategy: Record<string, unknown>
  target_count: number
  success_count: number
  failed_count: number
  skipped_count: number
  force: boolean
  created_at: string
  started_at?: string
  completed_at?: string
  last_error: string
  items?: AdminNodeUpdateJobItem[]
}

export interface AdminSandboxNodeHealth {
  id: string
  internal_url?: string
  reachable: boolean
  status_code?: number
  error?: string
  response?: Record<string, unknown>
  health_state?: string
  proxy_ok?: boolean
  runtime_ok?: boolean
  consecutive_failures?: number
  checked_at: string
  duration_millis: number
}

export interface AdminCreateSandboxNodeInput {
  id: string
  name?: string
  base_url?: string
  internal_url?: string
  status: string
  capacity_cpu?: number
  capacity_memory?: number
  metadata?: Record<string, unknown>
}

export type AdminUpdateSandboxNodeInput = Omit<AdminCreateSandboxNodeInput, 'id'>

export interface AdminBatchImportSandboxNodesInput {
  nodes: AdminCreateSandboxNodeInput[]
  skip_existing?: boolean
}

export interface AdminBatchImportSandboxNodesResult {
  created_count: number
  skipped_count: number
  results: Array<{
    action: 'created' | 'skipped'
    node: AdminSandboxNode
  }>
}

export interface AdminSessionArchive {
  id: string
  user_id: string
  workspace_id?: string
  sandbox_id?: string
  source_session_id?: string
  archive_type: string
  title: string
  summary: string
  storage_path: string
  content_markdown: string
  metadata: Record<string, unknown>
  status: string
  started_at?: string
  completed_at?: string
  error_message: string
  created_at: string
  updated_at: string
}

export interface AdminStudentMemory {
  id: string
  user_id: string
  workspace_id?: string
  memory_kind: string
  content_markdown: string
  source_archive_ids: string[]
  version: number
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface AdminSkillCandidate {
  id: string
  user_id: string
  workspace_id?: string
  title: string
  summary: string
  content_markdown: string
  source_archive_ids: string[]
  confidence_score: number
  status: string
  promoted_skill_id?: string
  metadata: Record<string, unknown>
  created_at: string
  updated_at: string
}

export interface AdminSkill {
  id: string
  user_id: string
  workspace_id?: string
  scope_type: string
  scope_id: string
  skill_key: string
  title: string
  summary: string
  content_markdown: string
  status: string
  source_candidate_id?: string
  current_revision: number
  metadata: Record<string, unknown>
  created_by?: string
  created_at: string
  updated_at: string
  published_at?: string
}

export interface MarketplaceSkill {
  id: string
  skill_key: string
  title: string
  summary: string
  content_markdown?: string
  status: string
  scope_type: string
  scope_id: string
  workspace_id?: string
  target_type: string
  target_id: string
  injection_mode: string
  enabled: boolean
  metadata?: Record<string, unknown>
  updated_at: string
  published_at: string
}

export interface AdminArchiveJob {
  id: string
  sandbox_id?: string
  user_id: string
  workspace_id?: string
  job_type: string
  status: string
  attempt_count: number
  priority: number
  payload: Record<string, unknown>
  result: Record<string, unknown>
  last_error: string
  available_at: string
  started_at?: string
  completed_at?: string
  created_at: string
  updated_at: string
}

export interface AdminSkillSource {
  id: string
  scope_type: string
  scope_id: string
  name: string
  source_type: string
  source_ref: string
  branch_or_tag: string
  trust_level: string
  sync_mode: string
  last_synced_at?: string
  last_sync_status: string
  last_error: string
  metadata: Record<string, unknown>
  created_by?: string
  created_at: string
  updated_at: string
}

export interface AdminManualSkill {
  name: string
  skill_key?: string
  title?: string
  summary?: string
  folder: string
  source_path: string
  package_path?: string
  entrypoint?: string
  has_skill: boolean
  file_count: number
  template_count?: number
  script_count?: number
  asset_count?: number
  files: string[]
  updated_at?: string
}

export interface AdminManualSkillsRefreshResult {
  items: AdminManualSkill[]
  created: number
  updated: number
}

export interface AdminSkillImportResult {
  mode: 'manual_repo' | 'candidate'
  name?: string
  summary?: string
  folder?: string
  target_path?: string
  candidate_id?: string
  title?: string
  status: string
}

export interface AdminAuditLog {
  id: number
  actor_user_id?: string
  actor_role: string
  action: string
  resource_type: string
  resource_id: string
  workspace_id?: string
  sandbox_id?: string
  target_user_id?: string
  request_id: string
  source_ip: string
  user_agent: string
  detail_json: Record<string, unknown>
  created_at: string
}

export interface AdminActivityLog {
  id: number
  user_id?: string
  action: string
  resource_type: string
  resource_id: string
  workspace_id?: string
  sandbox_id?: string
  source_ip: string
  user_agent: string
  summary: string
  detail_json: Record<string, unknown>
  created_at: string
}

export interface AdminSecurityEvent {
  id: number
  workspace_id?: string
  sandbox_id?: string
  user_id?: string
  event_type: string
  severity: string
  status: string
  detector: string
  dest_host: string
  dest_ip: string
  dest_port?: number
  protocol: string
  connection_count: number
  bytes_sent: number
  bytes_received: number
  rule_name: string
  detail_json: Record<string, unknown>
  first_seen_at: string
  last_seen_at: string
  created_at: string
}

export async function adminListUsers(): Promise<AdminUser[]> {
  const res = await fetch('/api/admin/users')
  if (!res.ok) throw new Error('Failed to list users')
  return res.json()
}

export async function adminCreateUser(input: {
  email: string
  password: string
  name?: string
  role?: string
}): Promise<AdminUser> {
  const res = await fetch('/api/admin/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to create user')
  }
  return res.json()
}

export async function adminBatchGenerateUsers(input: {
  count: number
  prefix?: string
  domain?: string
  role?: string
}): Promise<{
  created_count: number
  users: AdminGeneratedUser[]
}> {
  const res = await fetch('/api/admin/users/batch-generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to batch generate users')
  }
  return res.json()
}

export async function adminListWorkspaces(): Promise<AdminWorkspace[]> {
  const res = await fetch('/api/admin/workspaces')
  if (!res.ok) throw new Error('Failed to list workspaces')
  return res.json()
}

export async function adminListSandboxes(): Promise<AdminSandbox[]> {
  const res = await fetch('/api/admin/sandboxes')
  if (!res.ok) throw new Error('Failed to list sandboxes')
  return res.json()
}

export async function adminListSandboxNodes(): Promise<AdminSandboxNode[]> {
  const res = await fetch('/api/admin/sandbox-nodes')
  if (!res.ok) throw new Error('Failed to list sandbox nodes')
  return res.json()
}

export async function adminCreateSandboxNode(input: AdminCreateSandboxNodeInput): Promise<AdminSandboxNode> {
  const res = await fetch('/api/admin/sandbox-nodes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to create sandbox node')
  }
  return res.json()
}

export async function adminBatchImportSandboxNodes(
  input: AdminBatchImportSandboxNodesInput,
): Promise<AdminBatchImportSandboxNodesResult> {
  const res = await fetch('/api/admin/sandbox-nodes/batch-import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to batch import sandbox nodes')
  }
  return res.json()
}

export async function adminUpdateSandboxNode(nodeId: string, input: AdminUpdateSandboxNodeInput): Promise<AdminSandboxNode> {
  const res = await fetch(`/api/admin/sandbox-nodes/${encodeURIComponent(nodeId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to update sandbox node')
  }
  return res.json()
}

export async function adminDeleteSandboxNode(nodeId: string): Promise<void> {
  const res = await fetch(`/api/admin/sandbox-nodes/${encodeURIComponent(nodeId)}`, { method: 'DELETE' })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to delete sandbox node')
  }
}

export async function adminUpdateSandboxNodeStatus(nodeId: string, status: string): Promise<void> {
  const res = await fetch(`/api/admin/sandbox-nodes/${encodeURIComponent(nodeId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })
  if (!res.ok) throw new Error('Failed to update sandbox node status')
}

export async function adminUpdateSandboxNodeCapacity(
  nodeId: string,
  input: { capacity_cpu?: number; capacity_memory?: number; capacity_locked?: boolean },
): Promise<AdminSandboxNode> {
  const res = await fetch(`/api/admin/sandbox-nodes/${encodeURIComponent(nodeId)}/capacity`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) throw new Error('Failed to update sandbox node capacity')
  return res.json()
}

export async function adminCheckSandboxNodeHealth(nodeId: string): Promise<AdminSandboxNodeHealth> {
  const res = await fetch(`/api/admin/sandbox-nodes/${encodeURIComponent(nodeId)}/health`)
  if (!res.ok) throw new Error('Failed to check sandbox node health')
  return res.json()
}

export async function adminRollbackSandboxNode(nodeId: string): Promise<AdminSandboxNode> {
  const res = await fetch(`/api/admin/sandbox-nodes/${encodeURIComponent(nodeId)}/rollback`, { method: 'POST' })
  if (!res.ok) throw new Error(await res.text() || 'Failed to rollback sandbox node')
  return res.json()
}

export async function adminListSystemReleases(): Promise<AdminSystemRelease[]> {
  const res = await fetch('/api/admin/releases')
  if (!res.ok) throw new Error('Failed to list releases')
  return res.json()
}

export async function adminUploadSystemRelease(file: File, version?: string): Promise<AdminSystemRelease> {
  const form = new FormData()
  form.append('file', file)
  form.append('type', 'node')
  if (version) form.append('version', version)
  const res = await fetch('/api/admin/releases/upload', { method: 'POST', body: form })
  if (!res.ok) throw new Error(await res.text() || 'Failed to upload release')
  return res.json()
}

export async function adminDeleteSystemRelease(id: string): Promise<void> {
  const res = await fetch(`/api/admin/releases/${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(await res.text() || 'Failed to delete release')
}

export async function adminCreateNodeUpdateJob(input: { release_id: string; node_ids?: string[]; force?: boolean }): Promise<AdminNodeUpdateJob> {
  const res = await fetch('/api/admin/node-updates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) throw new Error(await res.text() || 'Failed to create node update job')
  return res.json()
}

export async function adminListNodeUpdateJobs(): Promise<AdminNodeUpdateJob[]> {
  const res = await fetch('/api/admin/node-updates')
  if (!res.ok) throw new Error('Failed to list node update jobs')
  return res.json()
}

export async function adminGetNodeUpdateJob(id: string): Promise<AdminNodeUpdateJob> {
  const res = await fetch(`/api/admin/node-updates/${encodeURIComponent(id)}`)
  if (!res.ok) throw new Error('Failed to get node update job')
  return res.json()
}

export async function adminDeleteNodeUpdateJob(id: string): Promise<void> {
  const res = await fetch(`/api/admin/node-updates/${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(await res.text() || 'Failed to delete node update job')
}

export async function adminPauseNodeUpdateJob(id: string): Promise<void> {
  const res = await fetch(`/api/admin/node-updates/${encodeURIComponent(id)}/pause`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to pause node update job')
}

export async function adminResumeNodeUpdateJob(id: string): Promise<void> {
  const res = await fetch(`/api/admin/node-updates/${encodeURIComponent(id)}/resume`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to resume node update job')
}

export async function adminUpdateUserRole(userId: string, role: string): Promise<void> {
  const res = await fetch(`/api/admin/users/${userId}/role`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  })
  if (!res.ok) throw new Error('Failed to update user role')
}

export async function adminUpdateUserStatus(userId: string, status: string): Promise<void> {
  const res = await fetch(`/api/admin/users/${userId}/status`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to update user status')
  }
}

export async function adminResetUserPassword(userId: string, password: string): Promise<void> {
  const res = await fetch(`/api/admin/users/${userId}/password`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to reset user password')
  }
}

export async function adminDeleteUser(userId: string): Promise<void> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to delete user')
  }
}

function buildAdminQuery(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

export async function listSkillMarketplace(params: {
  workspaceId?: string
  q?: string
  limit?: number
} = {}): Promise<MarketplaceSkill[]> {
  const res = await fetch(`/api/skills/marketplace${buildAdminQuery({
    workspace_id: params.workspaceId,
    q: params.q,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list skills marketplace')
  return res.json()
}

export async function getMarketplaceSkill(id: string, workspaceId?: string): Promise<MarketplaceSkill> {
  const res = await fetch(`/api/skills/${encodeURIComponent(id)}${buildAdminQuery({ workspace_id: workspaceId })}`)
  if (!res.ok) throw new Error('Failed to get skill')
  return res.json()
}

export async function setMarketplaceSkillEnabled(id: string, input: {
  workspace_id?: string
  enabled: boolean
  sandbox_id?: string
}): Promise<{ skill: MarketplaceSkill; synced: boolean }> {
  const res = await fetch(`/api/skills/${encodeURIComponent(id)}/enabled`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to update skill')
  }
  return res.json()
}

export async function searchMarketplaceSkills(params: {
  workspaceId?: string
  q?: string
  limit?: number
} = {}): Promise<MarketplaceSkill[]> {
  const res = await fetch(`/api/skills/search${buildAdminQuery({
    workspace_id: params.workspaceId,
    q: params.q,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to search skills')
  return res.json()
}

export async function listEnabledSkills(params: {
  workspaceId?: string
  q?: string
  limit?: number
} = {}): Promise<MarketplaceSkill[]> {
  const res = await fetch(`/api/skills/enabled${buildAdminQuery({
    workspace_id: params.workspaceId,
    q: params.q,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list enabled skills')
  return res.json()
}

export async function adminListSessionArchives(params: {
  userId?: string
  workspaceId?: string
  status?: string
  limit?: number
} = {}): Promise<AdminSessionArchive[]> {
  const res = await fetch(`/api/admin/session-archives${buildAdminQuery({
    user_id: params.userId,
    workspace_id: params.workspaceId,
    status: params.status,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list session archives')
  return res.json()
}

export async function adminGetSessionArchive(id: string): Promise<AdminSessionArchive & { raw_available?: boolean }> {
  const res = await fetch(`/api/admin/session-archives/${encodeURIComponent(id)}`)
  if (!res.ok) throw new Error('Failed to get session archive')
  return res.json()
}

export async function adminGetSessionArchiveRaw(id: string): Promise<unknown> {
  const res = await fetch(`/api/admin/session-archives/${encodeURIComponent(id)}/raw`)
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to get raw transcript')
  }
  return res.json()
}

export async function adminExtractSkillFromArchive(id: string): Promise<{ job_id: string; status: string }> {
  const res = await fetch(`/api/admin/session-archives/${encodeURIComponent(id)}/extract-skill`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to extract skill')
  }
  return res.json()
}

export async function adminListStudentMemories(params: {
  userId?: string
  workspaceId?: string
  memoryKind?: string
  limit?: number
} = {}): Promise<AdminStudentMemory[]> {
  const res = await fetch(`/api/admin/student-memories${buildAdminQuery({
    user_id: params.userId,
    workspace_id: params.workspaceId,
    memory_kind: params.memoryKind,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list student memories')
  return res.json()
}

export async function adminRegenerateStudentMemory(id: string): Promise<{ status: string; source_archive_ids: string[] }> {
  const res = await fetch(`/api/admin/student-memories/${encodeURIComponent(id)}/regenerate`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to regenerate memory')
  }
  return res.json()
}

export async function adminListSkillCandidates(params: {
  userId?: string
  workspaceId?: string
  status?: string
  limit?: number
} = {}): Promise<AdminSkillCandidate[]> {
  const res = await fetch(`/api/admin/skill-candidates${buildAdminQuery({
    user_id: params.userId,
    workspace_id: params.workspaceId,
    status: params.status,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list skill candidates')
  return res.json()
}

export async function adminPromoteSkillCandidate(id: string): Promise<{
  skill_id: string
  skill_key: string
  status: string
  scope_type: string
  scope_id: string
  published_at?: string
  revision_no: number
  candidate_id: string
}> {
  const res = await fetch(`/api/admin/skill-candidates/${id}/promote`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to promote skill candidate')
  }
  return res.json()
}

export async function adminRejectSkillCandidate(id: string): Promise<{ candidate_id: string; status: string }> {
  const res = await fetch(`/api/admin/skill-candidates/${encodeURIComponent(id)}/reject`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to reject skill candidate')
  }
  return res.json()
}

export async function adminMergeSkillCandidate(id: string, targetSkillId: string): Promise<{
  candidate_id: string
  status: string
  target_skill_id: string
}> {
  const res = await fetch(`/api/admin/skill-candidates/${encodeURIComponent(id)}/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_skill_id: targetSkillId }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to merge skill candidate')
  }
  return res.json()
}

export async function adminListSkills(params: {
  userId?: string
  workspaceId?: string
  status?: string
  limit?: number
} = {}): Promise<AdminSkill[]> {
  const res = await fetch(`/api/admin/skills${buildAdminQuery({
    user_id: params.userId,
    workspace_id: params.workspaceId,
    status: params.status,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list skills')
  return res.json()
}

export async function adminPublishSkill(id: string, input?: {
  target_type?: string
  target_id?: string
  injection_mode?: string
  metadata?: Record<string, unknown>
}): Promise<{
  skill_id: string
  status: string
  published_at?: string
  publication_id: string
  target_type: string
  target_id: string
  injection_mode: string
  publication_time: string
}> {
  const res = await fetch(`/api/admin/skills/${id}/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input || {}),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to publish skill')
  }
  return res.json()
}

export async function adminListArchiveJobs(params: {
  userId?: string
  workspaceId?: string
  status?: string
  jobType?: string
  limit?: number
} = {}): Promise<AdminArchiveJob[]> {
  const res = await fetch(`/api/admin/archive-jobs${buildAdminQuery({
    user_id: params.userId,
    workspace_id: params.workspaceId,
    status: params.status,
    job_type: params.jobType,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list archive jobs')
  return res.json()
}

export async function adminListSkillSources(params: {
  scopeType?: string
  scopeId?: string
  sourceType?: string
  trustLevel?: string
  limit?: number
} = {}): Promise<AdminSkillSource[]> {
  const res = await fetch(`/api/admin/skill-sources${buildAdminQuery({
    scope_type: params.scopeType,
    scope_id: params.scopeId,
    source_type: params.sourceType,
    trust_level: params.trustLevel,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list skill sources')
  return res.json()
}

export async function adminCreateSkillSource(input: {
  scope_type: string
  scope_id?: string
  name: string
  source_type: string
  source_ref: string
  branch_or_tag?: string
  trust_level?: string
  sync_mode?: string
  metadata?: Record<string, unknown>
}): Promise<AdminSkillSource> {
  const res = await fetch('/api/admin/skill-sources', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to create skill source')
  }
  return res.json()
}

export async function adminDeleteSkillSource(id: string): Promise<void> {
  const res = await fetch(`/api/admin/skill-sources/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete skill source')
}

export async function adminUpdateSkillSource(id: string, input: {
  trust_level?: string
  sync_mode?: string
  name?: string
  source_ref?: string
  branch_or_tag?: string
}): Promise<AdminSkillSource> {
  const res = await fetch(`/api/admin/skill-sources/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to update skill source')
  }
  return res.json()
}

export async function adminSyncSkillSource(id: string): Promise<AdminSkillSource> {
  const res = await fetch(`/api/admin/skill-sources/${id}/sync`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to sync skill source')
  }
  return res.json()
}

export async function adminListManualSkills(): Promise<AdminManualSkill[]> {
  const res = await fetch('/api/admin/skills/manual')
  if (!res.ok) throw new Error('Failed to list manual skills')
  return res.json()
}

export async function adminRefreshManualSkills(): Promise<AdminManualSkillsRefreshResult> {
  const res = await fetch('/api/admin/skills/manual/refresh', { method: 'POST' })
  if (!res.ok) throw new Error('Failed to refresh manual skills')
  return res.json()
}

export async function adminImportSkill(input: {
  mode: 'manual_repo' | 'candidate'
  name?: string
  skill_markdown: string
  license_text?: string
  zip_base64?: string
  zip_name?: string
}): Promise<AdminSkillImportResult> {
  const res = await fetch('/api/admin/skill-imports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || 'Failed to import skill')
  }
  return res.json()
}

export async function adminListAuditLogs(params: {
  actorUserId?: string
  action?: string
  resourceType?: string
  workspaceId?: string
  sandboxId?: string
  limit?: number
} = {}): Promise<AdminAuditLog[]> {
  const res = await fetch(`/api/admin/audit-logs${buildAdminQuery({
    actor_user_id: params.actorUserId,
    action: params.action,
    resource_type: params.resourceType,
    workspace_id: params.workspaceId,
    sandbox_id: params.sandboxId,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list audit logs')
  return res.json()
}

export async function adminListActivityLogs(params: {
  userId?: string
  action?: string
  resourceType?: string
  workspaceId?: string
  sandboxId?: string
  limit?: number
} = {}): Promise<AdminActivityLog[]> {
  const res = await fetch(`/api/admin/activity-logs${buildAdminQuery({
    user_id: params.userId,
    action: params.action,
    resource_type: params.resourceType,
    workspace_id: params.workspaceId,
    sandbox_id: params.sandboxId,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list activity logs')
  return res.json()
}

export async function adminListSecurityEvents(params: {
  userId?: string
  workspaceId?: string
  sandboxId?: string
  eventType?: string
  severity?: string
  status?: string
  limit?: number
} = {}): Promise<AdminSecurityEvent[]> {
  const res = await fetch(`/api/admin/security/events${buildAdminQuery({
    user_id: params.userId,
    workspace_id: params.workspaceId,
    sandbox_id: params.sandboxId,
    event_type: params.eventType,
    severity: params.severity,
    status: params.status,
    limit: params.limit,
  })}`)
  if (!res.ok) throw new Error('Failed to list security events')
  return res.json()
}

// Quota types

export interface QuotaDefaults {
  max_workspaces_per_user: number
  max_sandboxes_per_workspace: number
  max_workspace_drive_size: number   // bytes
  max_sandbox_cpu: number           // millicores
  max_sandbox_memory: number        // bytes
  max_idle_timeout: number          // seconds
  ws_max_total_cpu: number           // millicores
  ws_max_total_memory: number        // bytes
  ws_max_idle_timeout: number        // seconds
}

export interface UserQuotaOverrides {
  max_workspaces: number | null
  updated_at: string
}

export interface UserQuotaResponse {
  defaults: { max_workspaces_per_user: number }
  overrides: UserQuotaOverrides | null
}

export interface WorkspaceQuotaOverrides {
  max_sandboxes: number | null
  max_sandbox_cpu: number | null    // millicores
  max_sandbox_memory: number | null // bytes
  max_idle_timeout: number | null   // seconds
  max_total_cpu: number | null      // millicores
  max_total_memory: number | null   // bytes
  max_drive_size: number | null     // bytes
  runtime_profile: string | null
  deps_pack_ids: string[] | null
  optional_tools: string[] | null
  updated_at: string
}

export interface WorkspaceQuotaDefaults {
  max_sandboxes: number
  max_sandbox_cpu: number           // millicores
  max_sandbox_memory: number        // bytes
  max_idle_timeout: number          // seconds
  max_total_cpu: number             // millicores
  max_total_memory: number          // bytes
  max_drive_size: number            // bytes
  runtime_profile: string
  deps_pack_ids: string[]
  optional_tools: string[]
}

export interface WorkspaceQuotaResponse {
  defaults: WorkspaceQuotaDefaults
  overrides: WorkspaceQuotaOverrides | null
}

export interface QuotaExceededError {
  error: 'quota_exceeded'
  message: string
  quota: { current: number; max: number }
}

export interface ResourceBudgetExceededError {
  error: 'resource_budget_exceeded'
  message: string
}

export interface WorkspacesQuota {
  current: number
  max: number
}

// Admin quota API

export async function adminGetQuotaDefaults(): Promise<QuotaDefaults> {
  const res = await fetch('/api/admin/quotas/defaults')
  if (!res.ok) throw new Error('Failed to get quota defaults')
  return res.json()
}

export async function adminSetQuotaDefaults(defaults: Partial<QuotaDefaults>): Promise<QuotaDefaults> {
  const res = await fetch('/api/admin/quotas/defaults', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(defaults),
  })
  if (!res.ok) throw new Error('Failed to set quota defaults')
  return res.json()
}

export async function adminGetPlatformLLMConfig(): Promise<WorkspaceLLMConfig> {
  const res = await fetch('/api/admin/llm-config')
  if (!res.ok) throw new Error('Failed to get platform LLM config')
  return res.json()
}

export async function adminSetPlatformLLMConfig(
  config: { base_url?: string; api_key?: string; models?: LLMModel[]; sources: LLMSource[] }
): Promise<WorkspaceLLMConfig> {
  const res = await fetch('/api/admin/llm-config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  })
  if (!res.ok) throw new Error(await res.text() || 'Failed to set platform LLM config')
  return res.json()
}

export async function adminTestPlatformLLMConfigSource(source: LLMSource): Promise<{ ok: boolean; message: string }> {
  const res = await fetch('/api/admin/llm-config/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  })
  if (!res.ok) throw new Error(await res.text() || '模型源测试失败')
  return res.json()
}

export async function adminDeletePlatformLLMConfig(): Promise<void> {
  const res = await fetch('/api/admin/llm-config', { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete platform LLM config')
}

export async function adminGetUserQuota(userId: string): Promise<UserQuotaResponse> {
  const res = await fetch(`/api/admin/users/${userId}/quota`)
  if (!res.ok) throw new Error('Failed to get user quota')
  return res.json()
}

export async function adminSetUserQuota(
  userId: string,
  overrides: {
    max_workspaces?: number
  }
): Promise<void> {
  const res = await fetch(`/api/admin/users/${userId}/quota`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(overrides),
  })
  if (!res.ok) throw new Error('Failed to set user quota')
}

export async function adminDeleteUserQuota(userId: string): Promise<void> {
  const res = await fetch(`/api/admin/users/${userId}/quota`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete user quota')
}

// Workspace quota API

export async function adminGetWorkspaceQuota(workspaceId: string): Promise<WorkspaceQuotaResponse> {
  const res = await fetch(`/api/admin/workspaces/${workspaceId}/quota`)
  if (!res.ok) throw new Error('Failed to get workspace quota')
  return res.json()
}

export async function adminSetWorkspaceQuota(
  workspaceId: string,
  overrides: {
    max_sandboxes?: number
    max_sandbox_cpu?: number
    max_sandbox_memory?: number
    max_idle_timeout?: number
    max_total_cpu?: number
    max_total_memory?: number
    max_drive_size?: number
    runtime_profile?: string
    deps_pack_ids?: string[]
    optional_tools?: string[]
  }
): Promise<void> {
  const res = await fetch(`/api/admin/workspaces/${workspaceId}/quota`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(overrides),
  })
  if (!res.ok) throw new Error('Failed to set workspace quota')
}

export async function adminDeleteWorkspaceQuota(workspaceId: string): Promise<void> {
  const res = await fetch(`/api/admin/workspaces/${workspaceId}/quota`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete workspace quota')
}

// LLM Quota management (proxied to llmproxy)
export interface LLMQuotaResponse {
  default_max_rpd: number
  workspace_quota: { workspace_id: string; max_rpd: number | null; updated_at: string } | null
  today_request_count: number
}

export async function adminGetWorkspaceLLMQuota(workspaceId: string): Promise<LLMQuotaResponse> {
  const res = await fetch(`/api/admin/workspaces/${workspaceId}/llm-quota`)
  if (!res.ok) throw new Error('Failed to get LLM quota')
  return res.json()
}

export async function adminSetWorkspaceLLMQuota(workspaceId: string, maxRpd: number): Promise<void> {
  const res = await fetch(`/api/admin/workspaces/${workspaceId}/llm-quota`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ max_rpd: maxRpd }),
  })
  if (!res.ok) throw new Error('Failed to set LLM quota')
}

export async function adminDeleteWorkspaceLLMQuota(workspaceId: string): Promise<void> {
  const res = await fetch(`/api/admin/workspaces/${workspaceId}/llm-quota`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Failed to delete LLM quota')
}

// --- OAuth Device Flow ---

export async function listMyWorkspaces(): Promise<Workspace[]> {
  const res = await fetch('/api/workspaces', { credentials: 'include' })
  if (!res.ok) throw new Error('Failed to list workspaces')
  return res.json()
}

export async function submitOAuthLogin(loginChallenge: string): Promise<{ redirect_to: string }> {
  const res = await fetch(`/api/oauth2/login?login_challenge=${encodeURIComponent(loginChallenge)}`, {
    method: 'POST',
    credentials: 'include',
  })
  if (!res.ok) throw new Error('Failed to submit login')
  return res.json()
}

export async function submitOAuthConsent(
  consentChallenge: string,
  workspaceId: string,
  action: 'accept' | 'deny'
): Promise<{ redirect_to: string }> {
  const res = await fetch(`/api/oauth2/consent?consent_challenge=${encodeURIComponent(consentChallenge)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ workspace_id: workspaceId, action }),
  })
  if (!res.ok) throw new Error('Failed to submit consent')
  return res.json()
}
