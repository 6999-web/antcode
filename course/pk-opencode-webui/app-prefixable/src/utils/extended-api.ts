/**
 * Extended API functions
 *
 * These functions call endpoints that are handled directly by the serve-ui.ts
 * Bun server, not proxied to the OpenCode backend. This allows us to add
 * features without modifying upstream code.
 */
import { base64Encode, getServerUrl } from "./path"

/**
 * Create a directory recursively
 */
export async function mkdir(serverUrl: string, path: string): Promise<boolean> {
  try {
    const res = await fetch(`${serverUrl}/api/ext/mkdir`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    })
    return res.ok && (await res.json()) === true
  } catch (e) {
    console.error("[extended-api] mkdir failed:", e)
    return false
  }
}

/**
 * List directories in a given path
 */
export async function listDirs(
  serverUrl: string,
  directory: string,
  options?: { query?: string; limit?: number; depth?: number },
): Promise<string[]> {
  try {
    const params = new URLSearchParams({ directory })
    if (options?.query) params.set("query", options.query)
    if (options?.limit) params.set("limit", options.limit.toString())
    if (options?.depth) params.set("depth", options.depth.toString())

    const res = await fetch(`${serverUrl}/api/ext/list-dirs?${params}`)
    if (!res.ok) return []
    return await res.json()
  } catch (e) {
    console.error("[extended-api] listDirs failed:", e)
    return []
  }
}

/**
 * Write content to a file (creates parent directories if needed)
 */
export async function writeFile(serverUrl: string, path: string, content: string): Promise<boolean> {
  const res = await fetch(`${serverUrl}/api/ext/file`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, content }),
  }).catch(() => null)
  if (!res?.ok) {
    console.error("[extended-api] writeFile failed:", res?.status)
    return false
  }
  return true
}

export interface UploadedAttachment {
  path: string
  relativePath: string
  filename: string
  mime: string
}

export async function uploadAttachment(
  serverUrl: string,
  input: { directory: string; filename: string; mime: string; dataUrl: string },
): Promise<UploadedAttachment | null> {
  const res = await fetch(`${serverUrl}/api/ext/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).catch(() => null)
  if (!res?.ok) {
    console.error("[extended-api] uploadAttachment failed:", res?.status)
    return null
  }
  const data = await res.json().catch(() => null)
  if (
    !data ||
    typeof data.path !== "string" ||
    typeof data.relativePath !== "string" ||
    typeof data.filename !== "string" ||
    typeof data.mime !== "string"
  ) {
    console.error("[extended-api] uploadAttachment returned invalid payload")
    return null
  }
  return data
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error || new Error("failed to read file"))
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("invalid file payload"))
        return
      }
      resolve(reader.result)
    }
    reader.readAsDataURL(file)
  })
}

export async function uploadWorkspaceFile(
  serverUrl: string,
  directory: string,
  file: File,
): Promise<UploadedAttachment | null> {
  const params = new URLSearchParams({
    directory,
    filename: file.name,
  })
  const streamRes = await fetch(`${serverUrl}/api/ext/upload?${params}`, {
    method: "POST",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "X-Upload-Filename": encodeURIComponent(file.name),
    },
    body: file,
  }).catch(() => null)
  if (streamRes?.ok) {
    const data = await streamRes.json().catch(() => null)
    if (
      data &&
      typeof data.path === "string" &&
      typeof data.relativePath === "string" &&
      typeof data.filename === "string" &&
      typeof data.mime === "string"
    ) {
      return data
    }
    console.error("[extended-api] uploadWorkspaceFile returned invalid stream payload")
    return null
  }
  if (streamRes) {
    console.error("[extended-api] uploadWorkspaceFile stream failed:", streamRes.status)
    return null
  }

  const form = new FormData()
  form.set("directory", directory)
  form.set("file", file, file.name)

  const multipartRes = await fetch(`${serverUrl}/api/ext/upload`, {
    method: "POST",
    body: form,
  }).catch(() => null)
  if (multipartRes?.ok) {
    const data = await multipartRes.json().catch(() => null)
    if (
      data &&
      typeof data.path === "string" &&
      typeof data.relativePath === "string" &&
      typeof data.filename === "string" &&
      typeof data.mime === "string"
    ) {
      return data
    }
    console.error("[extended-api] uploadWorkspaceFile returned invalid multipart payload")
    return null
  }
  if (multipartRes) {
    console.error("[extended-api] uploadWorkspaceFile multipart failed:", multipartRes.status)
    return null
  }

  const dataUrl = await readFileAsDataUrl(file).catch((error) => {
    console.error("[extended-api] uploadWorkspaceFile read failed:", error)
    return null
  })
  if (!dataUrl) return null
  return uploadAttachment(serverUrl, {
    directory,
    filename: file.name,
    mime: file.type || "application/octet-stream",
    dataUrl,
  })
}

export function isArchiveName(name: string): boolean {
  const lower = name.toLowerCase()
  return lower.endsWith(".zip") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz") || lower.endsWith(".tar")
}

const DOCUMENT_PREVIEW_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "ppt",
  "pptx",
  "odt",
  "odp",
  "xls",
  "xlsx",
  "ods",
  "csv",
  "tsv",
])

const OFFICE_DOCUMENT_EXTENSIONS = new Set([
  "doc",
  "docx",
  "ppt",
  "pptx",
  "odt",
  "odp",
  "xls",
  "xlsx",
  "ods",
])

export function documentExtension(path: string): string {
  const filename = path.split("/").pop()?.toLowerCase() ?? ""
  const ext = filename.split(".").pop()
  return ext && ext !== filename ? ext : ""
}

export function isDocumentPreviewPath(path: string): boolean {
  return DOCUMENT_PREVIEW_EXTENSIONS.has(documentExtension(path))
}

export function isOfficeDocumentPath(path: string): boolean {
  return OFFICE_DOCUMENT_EXTENSIONS.has(documentExtension(path))
}

export function documentViewerUrl(
  basePathPrefix: (path: string) => string,
  directory: string | undefined,
  relativePath: string,
): string {
  const dir = directory ? `/${base64Encode(directory)}` : ""
  const params = new URLSearchParams({ file: relativePath })
  return basePathPrefix(`${dir}/viewer?${params.toString()}`)
}

export async function extractWorkspaceArchive(serverUrl: string, path: string): Promise<boolean> {
  const res = await fetch(`${serverUrl}/api/ext/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  }).catch(() => null)
  return !!res?.ok
}

export async function renameWorkspacePath(serverUrl: string, path: string, newName: string): Promise<boolean> {
  const res = await fetch(`${serverUrl}/api/ext/rename`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, newName }),
  }).catch(() => null)
  return !!res?.ok
}

export async function deleteWorkspacePath(serverUrl: string, path: string): Promise<boolean> {
  const res = await fetch(`${serverUrl}/api/ext/delete?path=${encodeURIComponent(path)}`, {
    method: "DELETE",
  }).catch(() => null)
  return !!res?.ok
}

export interface PortForward {
  label: string
  port: number
  original_port?: number
  url: string
  subdomain_url?: string
  bind_host?: string
  accessible: boolean
  kind?: string
  path?: string
  source?: "detected" | "declared"
}

export interface PortForwardsPayload {
  preview_base_pattern?: string
  ports: PortForward[]
  declared_services?: Array<{
    id: string
    name: string
    port: number
    path?: string
  }>
  dev_hints?: string[]
}

export async function listPortForwards(serverUrl: string): Promise<PortForwardsPayload> {
  const res = await fetch(`${serverUrl}/api/ext/port-forwards`)
  if (!res.ok) {
    const message = await res.text().catch(() => "")
    throw new Error(message || `port forwarding request failed (${res.status})`)
  }
  return await res.json()
}

export async function createPortForward(
  serverUrl: string,
  input: { port: number; original_port: number; name?: string; path?: string },
): Promise<PortForwardsPayload> {
  const res = await fetch(`${serverUrl}/api/ext/port-forwards`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const message = await res.text().catch(() => "")
    throw new Error(message || `port forwarding request failed (${res.status})`)
  }
  return await res.json()
}

export interface WorkspaceCleanupItem {
  path: string
  label: string
  bytes: number
  size: string
  risk: "safe" | "regenerable" | "confirm"
  description: string
  selectedByDefault: boolean
}

export async function previewWorkspaceCleanup(serverUrl: string, directory: string): Promise<WorkspaceCleanupItem[]> {
  const params = new URLSearchParams({ directory })
  const res = await fetch(`${serverUrl}/api/ext/workspace/cleanup-preview?${params.toString()}`).catch(() => null)
  if (!res?.ok) return []
  return res.json().catch(() => [])
}

export async function cleanupWorkspacePaths(serverUrl: string, directory: string, paths: string[]): Promise<boolean> {
  const res = await fetch(`${serverUrl}/api/ext/workspace/cleanup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ directory, paths }),
  }).catch(() => null)
  return !!res?.ok
}

export function workspaceDownloadUrl(basePathPrefix: (path: string) => string, path: string): string {
  return basePathPrefix(`/api/ext/download?path=${encodeURIComponent(path)}`)
}

export function workspaceRawUrl(basePathPrefix: (path: string) => string, path: string): string {
  return basePathPrefix(`/api/ext/raw?path=${encodeURIComponent(path)}`)
}

export interface MarketplaceSkill {
  id: string
  skill_key: string
  title: string
  summary: string
  content_markdown?: string
  enabled: boolean
  target_type: string
  scope_type?: string
  metadata?: Record<string, unknown>
  updated_at: string
}

export interface SkillPackageFile {
  path: string
  size: number
}

export interface SkillPackageInfo {
  package_path?: string
  package_root?: string
  entrypoint?: string
  original_filename?: string
  file_count?: number
  asset_count?: number
  script_count?: number
  template_count?: number
  package_size?: number
  files?: SkillPackageFile[]
  warnings?: string[]
}

export interface SkillDraftInput {
  skill_key?: string
  title: string
  summary?: string
  content_markdown: string
  source?: string
  tags?: string[]
  enabled?: boolean
  workspace_id?: string
  sandbox_id?: string
}

export interface WorkspaceSkillFile {
  skill_key: string
  title: string
  summary: string
  content_markdown: string
  source_path: string
}

export async function searchMarketplaceSkills(
  query: string,
  options?: { sandboxId?: string; limit?: number },
): Promise<MarketplaceSkill[]> {
  try {
    return await searchMarketplaceSkillsStrict(query, options)
  } catch {
    return []
  }
}

export async function searchMarketplaceSkillsStrict(
  query: string,
  options?: { sandboxId?: string; limit?: number },
): Promise<MarketplaceSkill[]> {
  const params = new URLSearchParams()
  if (query) params.set("q", query)
  if (options?.sandboxId) params.set("sandbox_id", options.sandboxId)
  params.set("limit", String(options?.limit ?? 30))
  const res = await fetch(`${getServerUrl()}/api/skills/search?${params.toString()}`).catch(() => null)
  if (!res?.ok) {
    throw new Error(await readApiError(res, "无法加载 Skills，请确认当前容器已连接到 antcode 服务。"))
  }
  const data = await res.json().catch(() => null)
  return Array.isArray(data) ? data : []
}

export async function listMarketplaceSkills(options?: { sandboxId?: string; limit?: number; query?: string }): Promise<MarketplaceSkill[]> {
  try {
    return await listMarketplaceSkillsStrict(options)
  } catch {
    return []
  }
}

export async function listMarketplaceSkillsStrict(options?: { sandboxId?: string; limit?: number; query?: string }): Promise<MarketplaceSkill[]> {
  const params = new URLSearchParams()
  if (options?.query) params.set("q", options.query)
  if (options?.sandboxId) params.set("sandbox_id", options.sandboxId)
  params.set("limit", String(options?.limit ?? 100))
  const res = await fetch(`${getServerUrl()}/api/skills/marketplace?${params.toString()}`).catch(() => null)
  if (!res?.ok) {
    throw new Error(await readApiError(res, "无法加载 Skills，请确认当前容器已连接到 antcode 服务。"))
  }
  const data = await res.json().catch(() => null)
  return Array.isArray(data) ? data : []
}

export async function listEffectiveSkillsStrict(
  options?: { sandboxId?: string; limit?: number; query?: string },
): Promise<MarketplaceSkill[]> {
  const params = new URLSearchParams()
  if (options?.query) params.set("q", options.query)
  if (options?.sandboxId) params.set("sandbox_id", options.sandboxId)
  params.set("limit", String(options?.limit ?? 100))
  const res = await fetch(`${getServerUrl()}/api/skills/effective?${params.toString()}`).catch(() => null)
  if (!res?.ok) {
    throw new Error(await readApiError(res, "无法加载有效 Skills，请确认当前容器已连接到 antcode 服务。"))
  }
  const data = await res.json().catch(() => null)
  return Array.isArray(data) ? data : []
}

export async function listEffectiveSkills(
  options?: { sandboxId?: string; limit?: number; query?: string },
): Promise<MarketplaceSkill[]> {
  try {
    return await listEffectiveSkillsStrict(options)
  } catch {
    return []
  }
}

async function readApiError(res: Response | null, fallback: string): Promise<string> {
  if (!res) return fallback
  const text = await res.text().catch(() => "")
  const trimmed = text.trim()
  if (trimmed) return trimmed
  return `${fallback} (${res.status})`
}

function readSkillPayload(data: unknown, fallback: string): MarketplaceSkill {
  const skill = (data as { skill?: MarketplaceSkill } | null)?.skill
  if (!skill || typeof skill.id !== "string") {
    throw new Error(fallback)
  }
  return skill
}

export async function createPersonalSkill(input: SkillDraftInput): Promise<MarketplaceSkill> {
  const res = await fetch(`${getServerUrl()}/api/skills/personal`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).catch(() => null)
  if (!res?.ok) throw new Error(await readApiError(res, "保存 Skill 失败"))
  const data = await res.json().catch(() => null)
  return readSkillPayload(data, "保存成功，但服务端返回的 Skill 数据异常")
}

export async function importSkillPackage(
  file: File,
  options?: { sandboxId?: string; workspaceId?: string; enabled?: boolean; tags?: string[] },
): Promise<{ skill: MarketplaceSkill; package?: SkillPackageInfo }> {
  const form = new FormData()
  form.set("file", file, file.name)
  if (options?.sandboxId) form.set("sandbox_id", options.sandboxId)
  if (options?.workspaceId) form.set("workspace_id", options.workspaceId)
  if (typeof options?.enabled === "boolean") form.set("enabled", String(options.enabled))
  if (options?.tags?.length) form.set("tags", options.tags.join(","))
  const res = await fetch(`${getServerUrl()}/api/skills/import-package`, {
    method: "POST",
    body: form,
  }).catch(() => null)
  if (!res?.ok) throw new Error(await readApiError(res, "导入 Skill 包失败"))
  const data = await res.json().catch(() => null)
  return {
    skill: readSkillPayload(data, "导入成功，但服务端返回的 Skill 数据异常"),
    package: (data as { package?: SkillPackageInfo } | null)?.package,
  }
}

export async function getSkillPackage(
  id: string,
  options?: { sandboxId?: string; workspaceId?: string },
): Promise<SkillPackageInfo | null> {
  const params = new URLSearchParams()
  if (options?.sandboxId) params.set("sandbox_id", options.sandboxId)
  if (options?.workspaceId) params.set("workspace_id", options.workspaceId)
  const suffix = params.toString() ? `?${params.toString()}` : ""
  const res = await fetch(`${getServerUrl()}/api/skills/${encodeURIComponent(id)}/package${suffix}`).catch(() => null)
  if (!res?.ok) return null
  const data = await res.json().catch(() => null)
  const pkg = (data as { package?: SkillPackageInfo } | null)?.package
  return pkg || null
}

export async function updatePersonalSkill(id: string, input: SkillDraftInput): Promise<MarketplaceSkill> {
  const res = await fetch(`${getServerUrl()}/api/skills/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).catch(() => null)
  if (!res?.ok) throw new Error(await readApiError(res, "更新 Skill 失败"))
  const data = await res.json().catch(() => null)
  return readSkillPayload(data, "更新成功，但服务端返回的 Skill 数据异常")
}

export async function deletePersonalSkill(id: string, options?: { sandboxId?: string }): Promise<void> {
  const params = new URLSearchParams()
  if (options?.sandboxId) params.set("sandbox_id", options.sandboxId)
  const suffix = params.toString() ? `?${params.toString()}` : ""
  const res = await fetch(`${getServerUrl()}/api/skills/${encodeURIComponent(id)}${suffix}`, { method: "DELETE" }).catch(() => null)
  if (!res?.ok) throw new Error(await readApiError(res, "删除 Skill 失败"))
}

export async function setMarketplaceSkillEnabled(
  id: string,
  enabled: boolean,
  options?: { sandboxId?: string; workspaceId?: string },
): Promise<void> {
  const res = await fetch(`${getServerUrl()}/api/skills/${encodeURIComponent(id)}/enabled`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled, sandbox_id: options?.sandboxId, workspace_id: options?.workspaceId }),
  }).catch(() => null)
  if (!res?.ok) throw new Error(await readApiError(res, "更新 Skill 启用状态失败"))
}

export async function distillSkillDraft(options?: { sandboxId?: string; workspaceId?: string }): Promise<SkillDraftInput> {
  const res = await fetch(`${getServerUrl()}/api/skills/distill`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sandbox_id: options?.sandboxId, workspace_id: options?.workspaceId }),
  }).catch(() => null)
  if (!res?.ok) throw new Error(await readApiError(res, "会话提炼失败"))
  const data = await res.json().catch(() => null)
  if (!data || typeof data.title !== "string" || typeof data.content_markdown !== "string") {
    throw new Error("会话提炼返回的草稿数据异常")
  }
  return data
}

export async function importWorkspaceSkills(
  skills: WorkspaceSkillFile[],
  options?: { sandboxId?: string; workspaceId?: string },
): Promise<MarketplaceSkill[]> {
  const res = await fetch(`${getServerUrl()}/api/skills/import-workspace`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ skills, sandbox_id: options?.sandboxId, workspace_id: options?.workspaceId }),
  }).catch(() => null)
  if (!res?.ok) throw new Error(await readApiError(res, "导入工作区 Skills 失败"))
  const data = await res.json().catch(() => null)
  return Array.isArray(data?.skills) ? data.skills : []
}

export async function scanWorkspaceSkillFiles(serverUrl: string, directory: string): Promise<WorkspaceSkillFile[]> {
  const params = new URLSearchParams({ directory })
  const res = await fetch(`${serverUrl}/api/ext/skills/workspace?${params.toString()}`).catch(() => null)
  if (!res?.ok) return []
  return res.json().catch(() => [])
}

export interface StoredPrompt {
  id: string
  title: string
  text: string
  createdAt: number
  scope: "global" | "project"
}

interface SavedPromptsPayload {
  global: StoredPrompt[]
  project: StoredPrompt[]
}

interface SavedPromptsResponse {
  prompts?: { global?: unknown[]; project?: unknown[] }
  global?: unknown[] | { prompts?: unknown[] }
  project?: unknown[] | { prompts?: unknown[] }
  errors?: { global?: string; project?: string }
}

function validatePromptList(items: unknown[], field: "global" | "project"): StoredPrompt[] {
  const prompts: StoredPrompt[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const prompt = toStoredPrompt(item, field)
    if (!prompt) {
      console.warn(`[extended-api] skipped invalid saved prompt at ${field}[${i}]`)
      continue
    }
    prompts.push(prompt)
  }
  return prompts
}

function parseCreatedAt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const numeric = Number(trimmed)
  if (Number.isFinite(numeric)) return numeric
  const timestamp = Date.parse(trimmed)
  if (!Number.isNaN(timestamp)) return timestamp
  return null
}

function toStoredPrompt(item: unknown, fallbackScope: "global" | "project"): StoredPrompt | null {
  if (!item || typeof item !== "object") return null
  const row = item as Record<string, unknown>
  const id = typeof row.id === "string" ? row.id : null
  if (id === null) return null
  const title = typeof row.title === "string" ? row.title : typeof row.name === "string" ? row.name : null
  if (title === null) return null
  const text =
    typeof row.text === "string"
      ? row.text
      : typeof row.prompt === "string"
        ? row.prompt
        : typeof row.content === "string"
          ? row.content
          : null
  if (text === null) return null
  const createdAt = parseCreatedAt(row.createdAt ?? row.created ?? row.timestamp)
  if (createdAt === null) return null
  const scope = row.scope === "global" || row.scope === "project" ? row.scope : fallbackScope
  return { id, title, text, createdAt, scope }
}

function readPromptArray(data: SavedPromptsResponse, field: "global" | "project"): unknown[] | null {
  const direct = data[field]
  if (Array.isArray(direct)) return direct
  if (direct && typeof direct === "object") {
    const nested = (direct as { prompts?: unknown }).prompts
    if (Array.isArray(nested)) return nested
  }
  const nested = data.prompts?.[field]
  if (Array.isArray(nested)) return nested
  return null
}

export async function readSavedPrompts(serverUrl: string, directory?: string): Promise<SavedPromptsPayload> {
  const params = new URLSearchParams()
  if (directory) params.set("directory", directory)
  const suffix = params.toString() ? `?${params.toString()}` : ""
  const res = await fetch(`${serverUrl}/api/ext/saved-prompts${suffix}`).catch(() => null)
  if (!res) throw new Error("failed to fetch saved prompts")
  if (!res.ok) throw new Error(`saved prompts read failed: ${res.status}`)
  const data = (await res.json().catch(() => null)) as SavedPromptsResponse | null
  if (!data || typeof data !== "object") throw new Error("invalid saved prompts response")
  const global = readPromptArray(data, "global")
  const project = readPromptArray(data, "project")
  if (!global || !project) throw new Error("invalid saved prompts response")
  if (data.errors?.global || data.errors?.project) {
    console.warn("[extended-api] saved prompts response includes read warnings", data.errors)
  }
  return {
    global: validatePromptList(global, "global"),
    project: validatePromptList(project, "project"),
  }
}

export async function writeSavedPrompts(
  serverUrl: string,
  directory: string | undefined,
  global: StoredPrompt[],
  project: StoredPrompt[],
): Promise<boolean> {
  const params = new URLSearchParams()
  if (directory) params.set("directory", directory)
  const suffix = params.toString() ? `?${params.toString()}` : ""
  const res = await fetch(`${serverUrl}/api/ext/saved-prompts${suffix}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ global, project }),
  }).catch(() => null)
  return !!res?.ok
}

export interface SessionAlarmState {
  sessionId: string
  sourceId: string
  enabled: boolean
}

const TELEGRAM_SOURCE_ID_CACHE_TTL_MS = 30_000

const telegramSourceIdCache = new Map<string, { sourceId: string; expiresAt: number }>()
const telegramSourceIdPending = new Map<string, Promise<string | undefined>>()
const telegramSourceIdGeneration = new Map<string, number>()

function sourceCacheKey(serverUrl: string, directory: string) {
  return `${serverUrl}::${directory}`
}

function bumpSourceGeneration(key: string) {
  telegramSourceIdGeneration.set(key, (telegramSourceIdGeneration.get(key) ?? 0) + 1)
}

export function invalidateTelegramSourceIdCache(serverUrl?: string, directory?: string) {
  const url = serverUrl?.trim()
  const dir = directory?.trim()
  if (!url) {
    telegramSourceIdCache.clear()
    telegramSourceIdPending.clear()
    telegramSourceIdGeneration.clear()
    return
  }
  if (!dir) {
    const keys = new Set<string>()
    for (const key of telegramSourceIdCache.keys()) {
      if (!key.startsWith(`${url}::`)) continue
      keys.add(key)
      telegramSourceIdCache.delete(key)
    }
    for (const key of telegramSourceIdPending.keys()) {
      if (!key.startsWith(`${url}::`)) continue
      keys.add(key)
      telegramSourceIdPending.delete(key)
    }
    for (const key of telegramSourceIdGeneration.keys()) {
      if (!key.startsWith(`${url}::`)) continue
      keys.add(key)
    }
    for (const key of keys) bumpSourceGeneration(key)
    return
  }
  const key = sourceCacheKey(url, dir)
  bumpSourceGeneration(key)
  telegramSourceIdCache.delete(key)
  telegramSourceIdPending.delete(key)
}

function sourceFromSettings(data: unknown, directory?: string) {
  if (!data || typeof data !== "object") return
  const settings = (data as { settings?: unknown }).settings
  if (!settings || typeof settings !== "object") return
  const multiSourceEnabled = (settings as { multiSourceEnabled?: unknown }).multiSourceEnabled
  if (multiSourceEnabled !== true) return "default"
  if (!directory) return
  const rootDirectory = (settings as { directory?: unknown }).directory
  if (typeof rootDirectory === "string" && rootDirectory === directory) {
    return "default"
  }
  const sources = (settings as { sources?: unknown }).sources
  if (!Array.isArray(sources)) return
  const match = sources.find((item) => {
    if (!item || typeof item !== "object") return false
    const source = item as { id?: unknown; directory?: unknown; enabled?: unknown }
    if (source.enabled === false) return false
    if (typeof source.id !== "string") return false
    if (typeof source.directory !== "string") return false
    return source.directory === directory
  }) as { id?: string } | undefined
  if (!match?.id) return
  return match.id
}

export async function resolveTelegramSourceId(serverUrl: string, directory?: string): Promise<string | undefined> {
  const dir = directory?.trim()
  if (!dir) return
  const key = sourceCacheKey(serverUrl, dir)
  const cached = telegramSourceIdCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.sourceId
  if (cached) telegramSourceIdCache.delete(key)
  const pending = telegramSourceIdPending.get(key)
  if (pending) return pending
  const generation = telegramSourceIdGeneration.get(key) ?? 0
  const next = fetch(`${serverUrl}/api/ext/telegram/settings`)
    .then(async (res) => {
      if (!res.ok) return
      const data = (await res.json().catch(() => null)) as unknown
      const sourceId = sourceFromSettings(data, dir)
      if (!sourceId) return
      if ((telegramSourceIdGeneration.get(key) ?? 0) !== generation) return
      telegramSourceIdCache.set(key, { sourceId, expiresAt: Date.now() + TELEGRAM_SOURCE_ID_CACHE_TTL_MS })
      return sourceId
    })
    .catch(() => undefined)
    .finally(() => {
      telegramSourceIdPending.delete(key)
    })
  telegramSourceIdPending.set(key, next)
  return next
}

/** Read session alarm state from the server (Telegram bridge). Returns null on failure. */
export async function getSessionAlarm(serverUrl: string, sessionId: string, sourceId?: string): Promise<SessionAlarmState | null> {
  const params = new URLSearchParams({ sessionId })
  const source = sourceId?.trim()
  if (source) params.set("sourceId", source)
  const res = await fetch(`${serverUrl}/api/ext/telegram/session-alarm?${params}`).catch(() => null)
  if (!res) {
    console.warn("[extended-api] getSessionAlarm: network error for session", sessionId)
    return null
  }
  if (!res.ok) {
    console.warn("[extended-api] getSessionAlarm failed:", res.status)
    return null
  }
  const data = (await res.json().catch(() => null)) as { sessionId?: string; enabled?: boolean } | null
  if (!data || typeof data.enabled !== "boolean") {
    console.warn("[extended-api] getSessionAlarm: invalid response data")
    return null
  }
  return {
    sessionId: data.sessionId || sessionId,
    sourceId: typeof (data as { sourceId?: unknown }).sourceId === "string" ? (data as { sourceId: string }).sourceId : source || "default",
    enabled: data.enabled,
  }
}

/** Update session alarm state on the server (Telegram bridge). Returns true on success. */
export async function setSessionAlarm(serverUrl: string, sessionId: string, enabled: boolean, sourceId?: string): Promise<boolean> {
  const source = sourceId?.trim()
  const res = await fetch(`${serverUrl}/api/ext/telegram/session-alarm`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(source ? { sessionId, sourceId: source, enabled } : { sessionId, enabled }),
  }).catch(() => null)
  if (!res) {
    console.warn("[extended-api] setSessionAlarm: network error for session", sessionId)
    return false
  }
  if (!res.ok) {
    console.warn("[extended-api] setSessionAlarm failed:", res.status)
    return false
  }
  return true
}
