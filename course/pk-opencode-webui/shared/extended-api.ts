/**
 * Extended API endpoints
 *
 * These endpoints are handled directly by the UI server (dev.ts / serve-ui.ts),
 * NOT proxied to the OpenCode backend. This allows us to add features without
 * modifying upstream code.
 */

import * as fs from "node:fs"
import * as nodePath from "node:path"
import * as os from "node:os"
import {
  TELEGRAM_SOURCE_ID_MAX_LENGTH,
  TELEGRAM_SOURCE_ID_PATTERN,
  readDesiredTelegramSettingsFingerprint,
  readTelegramRuntimeState,
  readTelegramSettings,
  updateTelegramSettings,
} from "./telegram-settings"
import { createTelegramSessionStore, type TelegramSessionStore } from "./telegram-session-store"

const MAX_TELEGRAM_SESSION_STORES = 8
const MAX_SESSION_ALARM_SESSION_ID_LENGTH = 256
const telegramSessionStores = new Map<string, TelegramSessionStore>()
let telegramSessionStoreFactory = createTelegramSessionStore

function sessionAlarmSessionIdError(sessionId: string) {
  if (!sessionId) return "sessionId parameter is required"
  if (sessionId.length > MAX_SESSION_ALARM_SESSION_ID_LENGTH) {
    return `sessionId must be ${MAX_SESSION_ALARM_SESSION_ID_LENGTH} characters or fewer`
  }
  if (/[\x00-\x1F\x7F]/.test(sessionId)) {
    return "sessionId contains unsupported control characters"
  }
}

function sessionAlarmSourceIdError(sourceId: string) {
  if (!sourceId) return "sourceId parameter is required"
  if (sourceId === "default") return
  if (sourceId.toLowerCase() === "default") {
    return 'sourceId is reserved; use exact "default" or choose another id'
  }
  if (sourceId.length > TELEGRAM_SOURCE_ID_MAX_LENGTH) {
    return `sourceId must be ${TELEGRAM_SOURCE_ID_MAX_LENGTH} characters or fewer`
  }
  if (!TELEGRAM_SOURCE_ID_PATTERN.test(sourceId)) {
    return "sourceId must match [A-Za-z0-9._-]+"
  }
}

function sourceScopedId(sourceId: string, sessionId: string): string {
  if (sourceId === "default") return sessionId
  return `${sourceId}::${sessionId}`
}

type SessionAlarmRef = {
  sourceId: string
  sessionId: string
  scopedSessionId: string
}

function decodeSessionAlarmRef(value: string): SessionAlarmRef | undefined {
  const trimmed = value.trim()
  if (!trimmed) return
  const parts = trimmed.split("::")
  if (parts.length === 1) {
    const sessionId = parts[0] || ""
    return { sourceId: "default", sessionId, scopedSessionId: sessionId }
  }
  const sourceId = parts[0]?.trim() || ""
  const sessionId = parts.slice(1).join("::").trim()
  if (!sourceId || !sessionId) return
  return {
    sourceId,
    sessionId,
    scopedSessionId: sourceScopedId(sourceId, sessionId),
  }
}

function sessionAlarmRefFromInput(input: {
  sessionId: string
  sourceId: string
  scopedSessionId: string
}): { ref?: SessionAlarmRef; error?: string } {
  const scopedSessionId = input.scopedSessionId.trim()
  if (scopedSessionId) {
    const decoded = decodeSessionAlarmRef(scopedSessionId)
    if (!decoded) return { error: "scopedSessionId is invalid" }
    const sourceIdError = sessionAlarmSourceIdError(decoded.sourceId)
    if (sourceIdError) return { error: sourceIdError }
    const sessionIdError = sessionAlarmSessionIdError(decoded.sessionId)
    if (sessionIdError) return { error: sessionIdError }

    const sourceId = input.sourceId.trim()
    if (sourceId && sourceId !== decoded.sourceId) {
      return { error: "sourceId does not match scopedSessionId" }
    }

    const sessionId = input.sessionId.trim()
    if (sessionId && sessionId !== decoded.sessionId) {
      return { error: "sessionId does not match scopedSessionId" }
    }
    return { ref: decoded }
  }

  const sessionId = input.sessionId.trim()
  const sessionIdError = sessionAlarmSessionIdError(sessionId)
  if (sessionIdError) return { error: sessionIdError }

  const sourceId = input.sourceId.trim() || "default"
  const sourceIdError = sessionAlarmSourceIdError(sourceId)
  if (sourceIdError) return { error: sourceIdError }

  return {
    ref: {
      sourceId,
      sessionId,
      scopedSessionId: sourceScopedId(sourceId, sessionId),
    },
  }
}

function notifyChatKeyFromSessionKey(value: string) {
  const match = value.match(/^chat:(-?\d+)(?::user:-?\d+)?$/)
  if (!match) return
  const chatId = Number.parseInt(match[1] || "", 10)
  if (!Number.isFinite(chatId)) return
  return `chat:${chatId}`
}

async function enableTelegramNotifyForSession(store: TelegramSessionStore, sessionId: string) {
  if (!store.sessionKeys || !store.notificationSet) return
  const keys = await store.sessionKeys(sessionId)
  if (!keys.length) return
  const chats = new Set<string>()
  for (const key of keys) {
    const chatKey = notifyChatKeyFromSessionKey(key)
    if (!chatKey) continue
    chats.add(chatKey)
  }
  for (const chatKey of chats) {
    await store.notificationSet(chatKey, true)
  }
}

function evictTelegramSessionStoresIfNeeded() {
  while (telegramSessionStores.size > MAX_TELEGRAM_SESSION_STORES) {
    const oldest = telegramSessionStores.keys().next().value
    if (oldest === undefined) return
    telegramSessionStores.delete(oldest)
  }
}

function telegramSessionStore(sessionStorePath: string) {
  const cached = telegramSessionStores.get(sessionStorePath)
  if (cached) {
    telegramSessionStores.delete(sessionStorePath)
    telegramSessionStores.set(sessionStorePath, cached)
    return cached
  }
  const next = telegramSessionStoreFactory(sessionStorePath)
  telegramSessionStores.set(sessionStorePath, next)
  evictTelegramSessionStoresIfNeeded()
  return next
}

export function telegramSessionStoreCacheSizeForTest() {
  return telegramSessionStores.size
}

export function setTelegramSessionStoreFactoryForTest(factory: typeof createTelegramSessionStore) {
  telegramSessionStoreFactory = factory
  telegramSessionStores.clear()
}

export function resetTelegramSessionStoreFactoryForTest() {
  telegramSessionStoreFactory = createTelegramSessionStore
  telegramSessionStores.clear()
}

type TelegramBridgeHealthResponse = {
  status?: "healthy" | "degraded"
  checkedAt?: string
  process?: {
    status?: "up" | "down"
    pid?: number
    uptimeSec?: number
    mode?: "polling" | "webhook"
  }
  config?: {
    status?: "ok"
    tokenConfigured?: boolean
    webhookSecretConfigured?: boolean
    openCodeUrlConfigured?: boolean
    sessionStorePathConfigured?: boolean
    directoryConfigured?: boolean
    mode?: "polling" | "webhook"
  }
  dependencies?: {
    telegramApi?: { status?: "ok" | "error" | "unknown"; message?: string }
    openCodeApi?: { status?: "ok" | "error" | "unknown"; message?: string }
    openCodeSources?: Array<{ sourceId?: string; status?: "ok" | "error" | "unknown"; message?: string }>
  }
}

type TelegramHealthMessage = {
  type: "config" | "runtime" | "dependency"
  text: string
}

function bridgeHealthStatus(value: unknown): "healthy" | "degraded" {
  if (value === "healthy") return "healthy"
  return "degraded"
}

function bridgeProcess(raw: TelegramBridgeHealthResponse["process"] | undefined) {
  return {
    status: raw?.status === "down" ? "down" : "up",
    pid: typeof raw?.pid === "number" ? raw.pid : undefined,
    uptimeSec: typeof raw?.uptimeSec === "number" ? raw.uptimeSec : undefined,
    mode: raw?.mode === "webhook" ? "webhook" : raw?.mode === "polling" ? "polling" : undefined,
  }
}

function bridgeConfig(raw: TelegramBridgeHealthResponse["config"] | undefined, settings: Awaited<ReturnType<typeof readTelegramSettings>>["settings"]) {
  return {
    status: raw?.status === "ok" ? "ok" : "error",
    mode: raw?.mode === "webhook" ? "webhook" : raw?.mode === "polling" ? "polling" : settings.mode,
    tokenConfigured: typeof raw?.tokenConfigured === "boolean" ? raw.tokenConfigured : settings.tokenConfigured,
    webhookSecretConfigured: typeof raw?.webhookSecretConfigured === "boolean" ? raw.webhookSecretConfigured : settings.webhookSecretConfigured,
    openCodeUrlConfigured: typeof raw?.openCodeUrlConfigured === "boolean" ? raw.openCodeUrlConfigured : Boolean(settings.openCodeUrl),
    sessionStorePathConfigured: typeof raw?.sessionStorePathConfigured === "boolean" ? raw.sessionStorePathConfigured : Boolean(settings.sessionStorePath),
    directoryConfigured: typeof raw?.directoryConfigured === "boolean" ? raw.directoryConfigured : Boolean(settings.directory),
  }
}

function bridgeDependency(raw: { status?: "ok" | "error" | "unknown"; message?: string } | undefined, missing: string) {
  return {
    status: raw?.status === "ok" || raw?.status === "error" || raw?.status === "unknown" ? raw.status : "unknown",
    message: typeof raw?.message === "string" && raw.message.trim().length > 0 ? raw.message : missing,
  }
}

function bridgeMessages(dependencies: {
  telegramApi: { status: "ok" | "error" | "unknown"; message: string }
  openCodeApi: { status: "ok" | "error" | "unknown"; message: string }
  openCodeSources?: Array<{ sourceId: string; status: "ok" | "error" | "unknown"; message: string }>
}): TelegramHealthMessage[] {
  const messages: TelegramHealthMessage[] = []
  if (dependencies.telegramApi.status === "error") {
    messages.push({ type: "dependency", text: dependencies.telegramApi.message || "Telegram API check failed" })
  }
  if (dependencies.openCodeApi.status === "error") {
    messages.push({ type: "dependency", text: dependencies.openCodeApi.message || "OpenCode API check failed" })
  }
  for (const source of dependencies.openCodeSources || []) {
    if (source.status !== "error") continue
    messages.push({ type: "dependency", text: `Source ${source.sourceId}: ${source.message}` })
  }
  return messages
}

type TelegramRestartStatus = {
  status: "applied" | "pending_restart"
  pendingRestart: boolean
  desiredSettingsFingerprint: string
  appliedSettingsFingerprint: string | null
  appliedAt: string | null
  pid: number | null
  mode: "polling" | "webhook" | null
  port: number | null
}

type TelegramSettingsResponse = Awaited<ReturnType<typeof readTelegramSettings>>

function defaultTelegramBridgePort() {
  return 4097
}

function telegramBridgePortFromSettings(settings: TelegramSettingsResponse | null) {
  return typeof settings?.settings?.port === "number" ? settings.settings.port : defaultTelegramBridgePort()
}

function restartProbePort(status: TelegramRestartStatus | null, settings: TelegramSettingsResponse | null) {
  if (typeof status?.port === "number") return status.port
  return telegramBridgePortFromSettings(settings)
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function restartAuthorized(req: Request) {
  const token = (process.env.TELEGRAM_BRIDGE_RESTART_TOKEN || "").trim()
  if (token) {
    const header = (req.headers.get("authorization") || "").trim()
    return header === `Bearer ${token}`
  }
  const unsafe = (process.env.TELEGRAM_BRIDGE_ALLOW_UNAUTH_RESTART || "").trim().toLowerCase()
  return unsafe === "1" || unsafe === "true" || unsafe === "yes" || unsafe === "on"
}

function isDebugRestartResponseEnabled() {
  const value = (process.env.TELEGRAM_BRIDGE_RESTART_DEBUG || "").trim().toLowerCase()
  return value === "1" || value === "true" || value === "yes" || value === "on"
}

function parseRestartArgv(value: string) {
  try {
    const parsed = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  } catch {
    return []
  }
}

function restartCommand() {
  const customArgvRaw = (process.env.TELEGRAM_BRIDGE_RESTART_COMMAND_ARGV || "").trim()
  const customArgv = customArgvRaw ? parseRestartArgv(customArgvRaw) : []
  if (customArgv.length > 0) {
    return { cmd: customArgv, reason: "custom argv command" }
  }
  const custom = (process.env.TELEGRAM_BRIDGE_RESTART_COMMAND || "").trim()
  if (custom) {
    if (process.platform === "win32") {
      return { cmd: ["cmd.exe", "/d", "/s", "/c", custom], reason: "custom shell command" }
    }
    return { cmd: ["sh", "-lc", custom], reason: "custom shell command" }
  }
  const servicePath = (process.env.TELEGRAM_BRIDGE_S6_SERVICE_PATH || "/run/service/telegram-bridge").trim() || "/run/service/telegram-bridge"
  return { cmd: ["s6-svc", "-r", servicePath], reason: "s6 service restart" }
}

async function runRestartCommand(debug: boolean) {
  const timeout = Number.parseInt(process.env.TELEGRAM_BRIDGE_RESTART_TIMEOUT_MS || "15000", 10)
  const timeoutMs = Number.isFinite(timeout) && timeout > 0 ? timeout : 15_000
  const info = restartCommand()
  const p = await Promise.resolve()
    .then(() =>
      Bun.spawn({
        cmd: info.cmd,
        stdout: debug ? "pipe" : "inherit",
        stderr: debug ? "pipe" : "inherit",
      }),
    )
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      return {
        ...info,
        timedOut: false,
        code: null,
        stdout: "",
        stderr: message,
        spawnFailed: true,
        ok: false,
      }
    })
  if (!("exited" in p)) {
    return p
  }
  const done = await Promise.race([
    p.exited.then((code) => ({ code, timedOut: false as const })),
    wait(timeoutMs).then(() => ({ code: null, timedOut: true as const })),
  ])
  if (done.timedOut) {
    p.kill()
  }
  const stdout = debug && p.stdout
    ? await new Response(p.stdout).text().catch(() => "")
    : ""
  const stderr = debug && p.stderr
    ? await new Response(p.stderr).text().catch(() => "")
    : ""
  return {
    ...info,
    timedOut: done.timedOut,
    code: done.code,
    stdout: stdout.trim(),
    stderr: stderr.trim(),
    spawnFailed: false,
    ok: !done.timedOut && done.code === 0,
  }
}

async function readTelegramRestartStatus(): Promise<TelegramRestartStatus> {
  const desiredSettingsFingerprint = readDesiredTelegramSettingsFingerprint()
  const runtime = await readTelegramRuntimeState()
  const pendingRestart = runtime?.settingsFingerprint !== desiredSettingsFingerprint
  return {
    status: pendingRestart ? "pending_restart" : "applied",
    pendingRestart,
    desiredSettingsFingerprint,
    appliedSettingsFingerprint: runtime?.settingsFingerprint || null,
    appliedAt: runtime?.appliedAt || null,
    pid: runtime?.pid || null,
    mode: runtime?.mode || null,
    port: runtime?.port || null,
  }
}

async function waitForBridgeApply() {
  const timeout = Number.parseInt(process.env.TELEGRAM_BRIDGE_APPLY_TIMEOUT_MS || "45000", 10)
  const timeoutMs = Number.isFinite(timeout) && timeout > 0 ? timeout : 45_000
  const pollMs = 1500
  const started = Date.now()
  const readStatus = () =>
    readTelegramRestartStatus()
      .then((status) => ({ status, error: null as string | null }))
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        console.error("[ExtAPI] telegram restart status poll error", error)
        return { status: null, error: message }
      })
  while (Date.now() - started < timeoutMs) {
    const read = await readStatus()
    const status = read.status
    const settings = await readTelegramSettings().catch(() => null)
    const port = restartProbePort(status, settings)
    const health = await queryTelegramBridgeHealth(port)
    if (status && !status.pendingRestart && health?.process?.status === "up") {
      return { ok: true as const, status, health }
    }
    await wait(pollMs)
  }
  const read = await readStatus()
  const status = read.status
  const settings = await readTelegramSettings().catch(() => null)
  const port = restartProbePort(status, settings)
  const health = await queryTelegramBridgeHealth(port)
  return { ok: false as const, status, health, error: read.error }
}

/** Resolve the working directory from a query param, falling back to cwd */
function resolveDir(url: URL): string {
  return url.searchParams.get("directory") || process.cwd()
}

/**
 * Validate that a path is safe (within allowed root, no traversal attacks).
 * Returns the normalized absolute path if valid, or null if invalid.
 */
async function nearestExistingRealPath(path: string): Promise<string | null> {
  let current = nodePath.resolve(path)
  for (;;) {
    try {
      return await fs.promises.realpath(current)
    } catch (e) {
      const code = typeof e === "object" && e && "code" in e ? (e as { code?: string }).code : undefined
      if (code !== "ENOENT") throw e
      const parent = nodePath.dirname(current)
      if (parent === current) return null
      current = parent
    }
  }
}

function isPathWithinRoot(path: string, root: string): boolean {
  const relative = nodePath.relative(root, path)
  if (!relative) return true
  if (nodePath.isAbsolute(relative)) return false
  if (relative === "..") return false
  if (relative.startsWith(`..${nodePath.sep}`)) return false
  return true
}

async function validatePath(inputPath: string, allowedRoot: string): Promise<string | null> {
  const resolved = nodePath.resolve(allowedRoot, inputPath)
  const normalizedRoot = nodePath.resolve(allowedRoot)

  if (!isPathWithinRoot(resolved, normalizedRoot)) {
    return null
  }

  const rootReal = await fs.promises.realpath(normalizedRoot).catch(() => normalizedRoot)
  const targetReal = await nearestExistingRealPath(resolved)
  if (!targetReal) return null
  if (!isPathWithinRoot(targetReal, rootReal)) {
    return null
  }

  return resolved
}

/**
 * Validate that a server name contains only safe characters.
 * Prevents path traversal and other injection attacks.
 */
function isValidServerName(name: string): boolean {
  // Allow alphanumeric, hyphens, underscores, dots (but not starting with dot)
  // Reject empty strings, path separators, and traversal sequences
  if (!name || name.length === 0 || name.length > 100) return false
  if (name.includes("/") || name.includes("\\") || name.includes("..")) return false
  if (name.startsWith(".")) return false
  return /^[a-zA-Z0-9][a-zA-Z0-9_\-\.]*$/.test(name)
}

/**
 * Get the allowed root directory for filesystem operations.
 * Defaults to HOME directory.
 */
function getAllowedRoot(): string {
  return process.env.OPENCODE_WORKSPACE_ROOT || process.env.HOME || os.homedir()
}

function sanitizeUploadedFilename(name: string): string {
  const base = nodePath.basename(name || "attachment")
  const sanitized = base
    .replace(/[\x00-\x1F\x7F]/g, "")
    .replace(/[\\/]/g, "_")
    .trim()
  if (!sanitized || sanitized === "." || sanitized === "..") return "attachment"
  if (sanitized.length > 180) {
    const ext = nodePath.extname(sanitized)
    const stem = sanitized.slice(0, Math.max(1, 180 - ext.length))
    return stem + ext
  }
  return sanitized
}

function sanitizeWorkspaceEntryName(name: string): string {
  const sanitized = sanitizeUploadedFilename(name)
  if (!sanitized) return "untitled"
  return sanitized
}

function sanitizeSkillKey(name: string): string {
  return (name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
}

function parseWorkspaceSkillMarkdown(fallbackName: string, markdown: string): { title: string; summary: string } {
  const text = markdown.replace(/\r\n/g, "\n")
  let title = fallbackName
  let summary = ""
  if (text.startsWith("---\n")) {
    const parts = text.split("\n---\n")
    if (parts.length >= 2) {
      for (const rawLine of parts[0].split("\n")) {
        const line = rawLine.trim()
        const lower = line.toLowerCase()
        if (lower.startsWith("name:")) title = line.slice(5).trim().replace(/^['"]|['"]$/g, "") || title
        if (lower.startsWith("description:")) summary = line.slice(12).trim().replace(/^['"]|['"]$/g, "")
      }
    }
  }
  if (!title || title === fallbackName) {
    for (const rawLine of text.split("\n")) {
      const line = rawLine.trim()
      if (line.startsWith("# ")) {
        title = line.slice(2).trim()
        break
      }
    }
  }
  if (!summary) {
    for (const rawLine of text.split("\n")) {
      const line = rawLine.trim()
      if (!line || line.startsWith("---") || line.startsWith("#") || line.toLowerCase().startsWith("name:")) continue
      summary = line
      break
    }
  }
  return { title, summary }
}

type CleanupCandidate = {
  path: string
  label: string
  risk: "safe" | "regenerable" | "confirm"
  description: string
  selectedByDefault: boolean
}

const WORKSPACE_CLEANUP_CANDIDATES: CleanupCandidate[] = [
  { path: ".office-preview-cache", label: "Office 预览缓存", risk: "safe", description: "文档预览生成的临时文件，可安全删除。", selectedByDefault: true },
  { path: ".cache", label: "通用缓存", risk: "safe", description: "工具运行缓存，可安全删除。", selectedByDefault: true },
  { path: ".pytest_cache", label: "Pytest 缓存", risk: "safe", description: "Python 测试缓存，可安全删除。", selectedByDefault: true },
  { path: "__pycache__", label: "Python 字节码缓存", risk: "safe", description: "Python 自动生成缓存，可安全删除。", selectedByDefault: true },
  { path: "dist", label: "构建产物", risk: "regenerable", description: "前端构建输出，删除后需要重新构建。", selectedByDefault: false },
  { path: "node_modules", label: "项目依赖", risk: "regenerable", description: "依赖目录体积较大，删除后需要重新安装依赖。", selectedByDefault: false },
  { path: ".opencode/node_modules", label: "OpenCode 运行依赖", risk: "confirm", description: "OpenCode UI 运行依赖，删除后可能需要重新安装。", selectedByDefault: false },
]

async function directorySizeBytes(target: string): Promise<number> {
  const stat = await fs.promises.stat(target).catch(() => null)
  if (!stat) return 0
  if (!stat.isDirectory()) return stat.size
  let total = 0
  const entries = await fs.promises.readdir(target, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const child = nodePath.join(target, entry.name)
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) total += await directorySizeBytes(child)
    else {
      const childStat = await fs.promises.stat(child).catch(() => null)
      if (childStat?.isFile()) total += childStat.size
    }
  }
  return total
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ["KB", "MB", "GB"]
  let value = bytes / 1024
  for (let i = 0; i < units.length; i++) {
    if (value < 1024 || i === units.length - 1) return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`
    value /= 1024
  }
  return `${bytes} B`
}

function cleanupCandidateForPath(path: string): CleanupCandidate | undefined {
  const normalized = path.replace(/^\/+|\/+$/g, "")
  return WORKSPACE_CLEANUP_CANDIDATES.find((item) => item.path === normalized)
}

function downloadFilename(path: string, isDirectory: boolean): string {
  const base = sanitizeUploadedFilename(nodePath.basename(path || "workspace"))
  if (isDirectory) return `${base}.tar.gz`
  return base
}

function archiveKindForPath(path: string): "zip" | "tar.gz" | "tar" | undefined {
  const lower = path.toLowerCase()
  if (lower.endsWith(".zip")) return "zip"
  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) return "tar.gz"
  if (lower.endsWith(".tar")) return "tar"
  return undefined
}

function contentTypeForPath(path: string): string {
  const ext = nodePath.extname(path).toLowerCase()
  switch (ext) {
    case ".txt":
    case ".md":
    case ".markdown":
    case ".log":
    case ".json":
    case ".js":
    case ".ts":
    case ".tsx":
    case ".jsx":
    case ".css":
    case ".html":
    case ".xml":
    case ".yaml":
    case ".yml":
    case ".csv":
    case ".tsv":
      return "text/plain; charset=utf-8"
    case ".doc":
      return "application/msword"
    case ".docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    case ".xls":
      return "application/vnd.ms-excel"
    case ".xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    case ".ppt":
      return "application/vnd.ms-powerpoint"
    case ".pptx":
      return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    case ".pdf":
      return "application/pdf"
    case ".png":
      return "image/png"
    case ".jpg":
    case ".jpeg":
      return "image/jpeg"
    case ".gif":
      return "image/gif"
    case ".webp":
      return "image/webp"
    case ".zip":
      return "application/zip"
    case ".gz":
    case ".tgz":
      return "application/gzip"
    case ".mp3":
      return "audio/mpeg"
    case ".wav":
      return "audio/wav"
    case ".mp4":
      return "video/mp4"
    case ".webm":
      return "video/webm"
    default:
      return "application/octet-stream"
  }
}

function normalizeUploadMime(filename: string, mime?: string): string {
  const trimmed = (mime || "").trim()
  if (trimmed && trimmed !== "application/octet-stream") return trimmed
  return contentTypeForPath(filename)
}

function contentDispositionAttachment(filename: string): string {
  return `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`
}

function contentDispositionInline(filename: string): string {
  return `inline; filename*=UTF-8''${encodeURIComponent(filename)}`
}

const TABLE_PREVIEW_MAX_ROWS = 500
const TABLE_PREVIEW_MAX_COLUMNS = 80

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
}

function stripXmlTags(value: string): string {
  return decodeXmlEntities(value.replace(/<[^>]*>/g, ""))
}

function columnIndexFromCellRef(ref: string): number {
  const match = ref.match(/[A-Z]+/i)
  if (!match) return 0
  let index = 0
  for (const char of match[0].toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64)
  }
  return Math.max(0, index - 1)
}

async function unzipText(file: string, entry: string): Promise<string | undefined> {
  const proc = Bun.spawn({
    cmd: ["unzip", "-p", file, entry],
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text().catch(() => ""),
    proc.exited,
  ])
  if (code !== 0) {
    if (stderr.includes("cannot find or open") || stderr.includes("not found")) {
      throw new Error("tool_missing: unzip is not available")
    }
    return undefined
  }
  return stdout
}

function parseXlsxSharedStrings(xml: string | undefined): string[] {
  if (!xml) return []
  const values: string[] = []
  for (const match of xml.matchAll(/<si\b[\s\S]*?<\/si>/g)) {
    const item = match[0]
    const textParts = [...item.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((part) => decodeXmlEntities(part[1] || ""))
    values.push(textParts.length ? textParts.join("") : stripXmlTags(item))
  }
  return values
}

function firstXlsxSheetEntry(workbookXml: string | undefined, relationshipsXml: string | undefined): string {
  if (!workbookXml || !relationshipsXml) return "xl/worksheets/sheet1.xml"
  const firstSheet = workbookXml.match(/<sheet\b[^>]*?(?:r:id|id)="([^"]+)"/)
  const relationshipId = firstSheet?.[1]
  if (!relationshipId) return "xl/worksheets/sheet1.xml"
  const relationshipPattern = new RegExp(`<Relationship\\b[^>]*Id="${relationshipId}"[^>]*Target="([^"]+)"`, "i")
  const target = relationshipsXml.match(relationshipPattern)?.[1]
  if (!target) return "xl/worksheets/sheet1.xml"
  if (target.startsWith("/")) return target.replace(/^\/+/, "")
  return `xl/${target}`.replace(/\/[^/]+\/\.\.\//g, "/")
}

function parseXlsxWorksheet(xml: string, sharedStrings: string[]): { rows: string[][]; totalRows: number; truncated: boolean } {
  const rows: string[][] = []
  let totalRows = 0
  for (const rowMatch of xml.matchAll(/<row\b[\s\S]*?<\/row>/g)) {
    totalRows += 1
    if (rows.length >= TABLE_PREVIEW_MAX_ROWS) continue
    const row: string[] = []
    for (const cellMatch of rowMatch[0].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const attrs = cellMatch[1] || ""
      const body = cellMatch[2] || ""
      const ref = attrs.match(/\br="([^"]+)"/)?.[1] || ""
      const type = attrs.match(/\bt="([^"]+)"/)?.[1] || ""
      const columnIndex = Math.min(columnIndexFromCellRef(ref), TABLE_PREVIEW_MAX_COLUMNS - 1)
      if (columnIndex >= TABLE_PREVIEW_MAX_COLUMNS) continue
      const inline = body.match(/<is\b[\s\S]*?<\/is>/)?.[0]
      const value = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1] || ""
      if (row.length <= columnIndex) row.length = columnIndex + 1
      if (type === "s") {
        const sharedIndex = Number.parseInt(value, 10)
        row[columnIndex] = Number.isFinite(sharedIndex) ? sharedStrings[sharedIndex] || "" : ""
      } else if (type === "inlineStr" && inline) {
        row[columnIndex] = stripXmlTags(inline)
      } else {
        row[columnIndex] = decodeXmlEntities(value)
      }
    }
    rows.push(Array.from({ length: Math.min(row.length, TABLE_PREVIEW_MAX_COLUMNS) }, (_, index) => row[index] || ""))
  }
  return { rows, totalRows, truncated: totalRows > TABLE_PREVIEW_MAX_ROWS }
}

function parseDelimitedTable(text: string, delimiter: "," | "\t"): { rows: string[][]; totalRows: number; truncated: boolean; engine: string } {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  let totalRows = 0

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    const next = text[index + 1]
    if (quoted) {
      if (char === '"' && next === '"') {
        cell += '"'
        index += 1
      } else if (char === '"') {
        quoted = false
      } else {
        cell += char
      }
      continue
    }
    if (char === '"') {
      quoted = true
      continue
    }
    if (char === delimiter) {
      row.push(cell)
      cell = ""
      continue
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && next === "\n") index += 1
      row.push(cell)
      cell = ""
      totalRows += 1
      if (rows.length < TABLE_PREVIEW_MAX_ROWS) rows.push(row.slice(0, TABLE_PREVIEW_MAX_COLUMNS))
      row = []
      continue
    }
    cell += char
  }

  if (cell || row.length > 0) {
    row.push(cell)
    totalRows += 1
    if (rows.length < TABLE_PREVIEW_MAX_ROWS) rows.push(row.slice(0, TABLE_PREVIEW_MAX_COLUMNS))
  }

  return { rows, totalRows, truncated: totalRows > TABLE_PREVIEW_MAX_ROWS, engine: delimiter === "\t" ? "tsv" : "csv" }
}

async function previewXlsxTable(path: string): Promise<{ rows: string[][]; totalRows: number; truncated: boolean; engine: string }> {
  const [workbookXml, relationshipsXml, sharedStringsXml] = await Promise.all([
    unzipText(path, "xl/workbook.xml"),
    unzipText(path, "xl/_rels/workbook.xml.rels"),
    unzipText(path, "xl/sharedStrings.xml").catch(() => undefined),
  ])
  const sheetEntry = firstXlsxSheetEntry(workbookXml, relationshipsXml)
  const sheetXml = await unzipText(path, sheetEntry)
  if (!sheetXml) throw new Error("unsupported_format: cannot locate the first worksheet")
  return {
    ...parseXlsxWorksheet(sheetXml, parseXlsxSharedStrings(sharedStringsXml)),
    engine: "xlsx-xml",
  }
}

async function nextAvailablePath(dir: string, filename: string): Promise<string> {
  const ext = nodePath.extname(filename)
  const stem = ext ? filename.slice(0, -ext.length) : filename
  let candidate = nodePath.join(dir, filename)
  for (let i = 1; i < 1000; i++) {
    if (!fs.existsSync(candidate)) return candidate
    candidate = nodePath.join(dir, `${stem}-${i}${ext}`)
  }
  throw new Error("too many duplicate upload filenames")
}

function getConfigDir(): string {
  const homeDir = process.env.HOME || os.homedir()
  return process.env.OPENCODE_CONFIG_DIR || nodePath.join(homeDir, ".config", "opencode")
}

function internalError(message: string): Response {
  return Response.json({ error: message }, { status: 500 })
}

function uploadSizeLimitBytes(): number {
  const raw = Number.parseInt(process.env.OPENCODE_UPLOAD_MAX_BYTES || "", 10)
  if (Number.isFinite(raw) && raw > 0) return raw
  return 2 * 1024 * 1024 * 1024
}

async function writeUploadStreamToFile(
  stream: ReadableStream<Uint8Array>,
  target: string,
  limit: number,
): Promise<number> {
  const reader = stream.getReader()
  const writer = fs.createWriteStream(target, { flags: "wx" })
  let written = 0

  const closeWriter = () =>
    new Promise<void>((resolve, reject) => {
      writer.end((error?: Error | null) => {
        if (error) reject(error)
        else resolve()
      })
    })

  const destroyWriter = () =>
    new Promise<void>((resolve) => {
      writer.destroy()
      writer.once("close", () => resolve())
    })

  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      const chunk = next.value
      written += chunk.byteLength
      if (written > limit) {
        throw Object.assign(new Error("file too large"), { status: 413 })
      }
      await new Promise<void>((resolve, reject) => {
        writer.write(Buffer.from(chunk), (error?: Error | null) => {
          if (error) reject(error)
          else resolve()
        })
      })
    }
    await closeWriter()
    return written
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    await destroyWriter()
    await fs.promises.rm(target, { force: true }).catch(() => undefined)
    throw error
  }
}

async function saveUploadedBytes(input: {
  directory: string
  filename: string
  mime?: string
  bytes: Buffer
  allowedRoot: string
}) {
  const validatedDir = await validatePath(input.directory, input.allowedRoot)
  if (!validatedDir) {
    return Response.json({ error: "directory must be within allowed directory" }, { status: 403 })
  }

  if (input.bytes.byteLength > uploadSizeLimitBytes()) {
    return Response.json({ error: "file too large" }, { status: 413 })
  }

  await fs.promises.mkdir(validatedDir, { recursive: true })
  const filename = sanitizeUploadedFilename(input.filename)
  const target = await nextAvailablePath(validatedDir, filename)
  await fs.promises.writeFile(target, input.bytes)
  const relative = nodePath.relative(validatedDir, target)
  console.log("[ExtAPI] upload saved:", target)
  return Response.json({
    success: true,
    path: target,
    relativePath: relative,
    filename: nodePath.basename(target),
    mime: normalizeUploadMime(target, input.mime),
  })
}

async function saveUploadedStream(input: {
  directory: string
  filename: string
  mime?: string
  stream: ReadableStream<Uint8Array>
  allowedRoot: string
}) {
  const validatedDir = await validatePath(input.directory, input.allowedRoot)
  if (!validatedDir) {
    return Response.json({ error: "directory must be within allowed directory" }, { status: 403 })
  }

  await fs.promises.mkdir(validatedDir, { recursive: true })
  const filename = sanitizeUploadedFilename(input.filename)
  const target = await nextAvailablePath(validatedDir, filename)
  try {
    await writeUploadStreamToFile(input.stream, target, uploadSizeLimitBytes())
  } catch (error) {
    const status = typeof error === "object" && error && "status" in error ? (error as { status?: number }).status : undefined
    if (status === 413) return Response.json({ error: "file too large" }, { status: 413 })
    throw error
  }

  const relative = nodePath.relative(validatedDir, target)
  console.log("[ExtAPI] upload stream saved:", target)
  return Response.json({
    success: true,
    path: target,
    relativePath: relative,
    filename: nodePath.basename(target),
    mime: normalizeUploadMime(target, input.mime),
  })
}

async function queryTelegramBridgeHealth(port: number): Promise<TelegramBridgeHealthResponse | undefined> {
  const timeoutMs = 7_000
  const url = `http://127.0.0.1:${port}/health`
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => undefined)
  if (!res?.ok) return
  return res.json().catch(() => undefined)
}

interface StoredPrompt {
  id: string
  title: string
  text: string
  createdAt: number
  scope?: "global" | "project"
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

function parsePromptValue(item: unknown, scope: "global" | "project"): StoredPrompt | null {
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
  const itemScope = row.scope === "global" || row.scope === "project" ? row.scope : scope
  return { id, title, text, createdAt, scope: itemScope }
}

function parsePromptList(raw: string, scope: "global" | "project"): StoredPrompt[] {
  const parsed = JSON.parse(raw)
  const nestedPrompts = parsed && typeof parsed === "object" ? (parsed as { prompts?: unknown }).prompts : undefined
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? Array.isArray(nestedPrompts)
        ? nestedPrompts
        : nestedPrompts && typeof nestedPrompts === "object" && Array.isArray((nestedPrompts as Record<string, unknown>)[scope])
          ? ((nestedPrompts as Record<string, unknown>)[scope] as unknown[])
          : Array.isArray((parsed as Record<string, unknown>)[scope])
            ? ((parsed as Record<string, unknown>)[scope] as unknown[])
            : null
      : []
  if (list === null) {
    throw new Error(`invalid saved prompts format for ${scope}: expected array, prompts array, prompts.${scope}, or ${scope} array`)
  }
  const prompts: StoredPrompt[] = []
  for (let i = 0; i < list.length; i++) {
    const prompt = parsePromptValue(list[i], scope)
    if (!prompt) {
      console.warn(`[ExtAPI] skipped invalid saved prompt at ${scope}[${i}]`)
      continue
    }
    prompts.push(prompt)
  }
  return prompts
}

async function readPromptFile(path: string, scope: "global" | "project"): Promise<StoredPrompt[]> {
  try {
    const content = await fs.promises.readFile(path, "utf-8")
    return parsePromptList(content, scope)
  } catch (e) {
    const code = typeof e === "object" && e && "code" in e ? (e as { code?: string }).code : undefined
    if (code !== "ENOENT") throw e
    return []
  }
}

function sanitizePrompt(p: StoredPrompt, scope: "global" | "project"): StoredPrompt {
  return {
    id: p.id,
    title: p.title,
    text: p.text,
    createdAt: p.createdAt,
    scope,
  }
}

async function readPromptScope(path: string, scope: "global" | "project") {
  try {
    const prompts = await readPromptFile(path, scope)
    return { prompts: prompts.map((p) => sanitizePrompt(p, scope)) }
  } catch (e) {
    console.error(`[ExtAPI] saved-prompts ${scope} read error:`, e)
    return { prompts: [] as StoredPrompt[], error: `failed to read ${scope} saved prompts` }
  }
}

async function writePromptFile(path: string, prompts: StoredPrompt[]) {
  const parentDir = nodePath.dirname(path)
  await fs.promises.mkdir(parentDir, { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`
  const content = JSON.stringify(prompts, null, 2)
  try {
    await fs.promises.writeFile(tmp, content, "utf-8")
    if (process.platform === "win32") {
      await fs.promises.rm(path, { force: true }).catch((e) => {
        const code = typeof e === "object" && e && "code" in e ? (e as { code?: string }).code : undefined
        if (code !== "ENOENT") throw e
      })
    }
    await fs.promises.rename(tmp, path)
  } catch (e) {
    await fs.promises.unlink(tmp).catch(() => undefined)
    throw e
  }
}

/**
 * API paths that should be proxied to the OpenCode API server.
 * Extended endpoints (/api/ext/*) are NOT in this list - they're handled separately.
 */
export const API_PATHS = [
  "/api",
  "/event",
  "/config",
  "/provider",
  "/project",
  "/permission",
  "/pty",
  "/mcp",
  "/file",
  "/health",
  "/path",
  "/command",
  "/auth",
  "/app",
  "/agent",
  "/session",
  "/global",
  "/skill",
  "/lsp",
  "/formatter",
  "/doc",
  "/log",
  "/instance",
  "/question",
  "/find",
  "/vcs",
]

/**
 * Check if a path should be proxied to the OpenCode API server.
 */
export function isApiPath(path: string): boolean {
  return API_PATHS.some((p) => path === p || path.startsWith(p + "/") || path.startsWith(p + "?"))
}

/**
 * Handle extended API endpoints.
 * Returns a Response if the path matches an extended endpoint, otherwise undefined.
 */
export async function handleExtendedEndpoint(
  path: string,
  method: string,
  url: URL,
  req: Request,
): Promise<Response | undefined> {
  if (path === "/api/ext/port-forwards" && (method === "GET" || method === "POST")) {
    const agentServerUrl = (process.env.AGENTSERVER_URL || "").trim()
    const agentServerToken = (process.env.AGENTSERVER_TOKEN || "").trim()
    if (!agentServerUrl || !agentServerToken) {
      return Response.json({ error: "port forwarding is not configured for this sandbox" }, { status: 503 })
    }

    let target: URL
    try {
      target = new URL("/api/agent/port-forwards", agentServerUrl)
    } catch {
      return Response.json({ error: "invalid agent server URL" }, { status: 500 })
    }
    target.search = url.search

    const headers = new Headers({
      Authorization: `Bearer ${agentServerToken}`,
      Accept: "application/json",
    })
    let body: string | undefined
    if (method === "POST") {
      headers.set("Content-Type", "application/json")
      body = await req.text()
    }

    const upstream = await fetch(target, { method, headers, body }).catch((error) => {
      console.error("[ExtAPI] port forwarding proxy error", error)
      return null
    })
    if (!upstream) {
      return Response.json({ error: "port forwarding service is unavailable" }, { status: 502 })
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("Content-Type") || "application/json" },
    })
  }

  if (path === "/api/ext/telegram/settings" && method === "GET") {
    const data = await readTelegramSettings().catch((error) => {
      console.error("[ExtAPI] telegram settings read error", error)
      return null
    })
    if (!data) {
      return Response.json({ error: "failed to read telegram settings" }, { status: 500 })
    }
    return Response.json(data)
  }

  if (path === "/api/ext/telegram/settings" && method === "PUT") {
    const body = await req.json().catch(() => null)
    const rawSettings = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).settings : null
    const result = await updateTelegramSettings(rawSettings).catch((error) => {
      console.error("[ExtAPI] telegram settings update error", error)
      return null
    })
    if (!result) {
      return Response.json({ error: "failed to update telegram settings" }, { status: 500 })
    }
    if (!result.ok) {
      return Response.json({ error: "validation_failed", errors: result.errors }, { status: 400 })
    }
    return Response.json(result)
  }

  if (path === "/api/ext/telegram/session-alarm" && method === "GET") {
    const parsed = sessionAlarmRefFromInput({
      sessionId: url.searchParams.get("sessionId") || "",
      sourceId: url.searchParams.get("sourceId") || "",
      scopedSessionId: url.searchParams.get("scopedSessionId") || "",
    })
    if (!parsed.ref) {
      return Response.json({ error: parsed.error || "invalid request" }, { status: 400 })
    }
    const ref = parsed.ref
    const settings = await readTelegramSettings().catch((error) => {
      console.error("[ExtAPI] telegram settings read error", error)
      return null
    })
    if (!settings) {
      return Response.json({ error: "failed to read telegram settings" }, { status: 500 })
    }
    const store = telegramSessionStore(settings.settings.sessionStorePath)
    if (!store.sessionAlarmGet) {
      return Response.json(
        {
          error: "not_implemented",
          message: "telegram session alarm read is not supported by the configured session store",
        },
        { status: 501 },
      )
    }
    const enabled = await store.sessionAlarmGet(ref.scopedSessionId).catch((error) => {
      console.error("[ExtAPI] telegram session alarm read error", error)
      return undefined
    })
    if (enabled === undefined) {
      return Response.json({ error: "failed to read telegram session alarm" }, { status: 500 })
    }
    return Response.json({ sessionId: ref.sessionId, sourceId: ref.sourceId, enabled: enabled === true })
  }

  if (path === "/api/ext/telegram/session-alarm" && method === "PUT") {
    const body = await req.json().catch(() => null)
    const payload = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null
    const sessionId = typeof payload?.sessionId === "string" ? payload.sessionId : ""
    const sourceId = typeof payload?.sourceId === "string" ? payload.sourceId : ""
    const scopedSessionId = typeof payload?.scopedSessionId === "string" ? payload.scopedSessionId : ""
    const enabled = payload?.enabled
    const parsed = sessionAlarmRefFromInput({ sessionId, sourceId, scopedSessionId })
    if (!parsed.ref) {
      return Response.json({ error: parsed.error || "invalid request" }, { status: 400 })
    }
    const ref = parsed.ref
    if (typeof enabled !== "boolean") {
      return Response.json({ error: "enabled must be a boolean" }, { status: 400 })
    }
    const settings = await readTelegramSettings().catch((error) => {
      console.error("[ExtAPI] telegram settings read error", error)
      return null
    })
    if (!settings) {
      return Response.json({ error: "failed to read telegram settings" }, { status: 500 })
    }
    const store = telegramSessionStore(settings.settings.sessionStorePath)
    if (!store.sessionAlarmSet) {
      return Response.json(
        {
          error: "not_implemented",
          message: "telegram session alarm update is not supported by the configured session store",
        },
        { status: 501 },
      )
    }
    const ok = await store.sessionAlarmSet(ref.scopedSessionId, enabled).then(
      () => true,
      (error) => {
        console.error("[ExtAPI] telegram session alarm write error", error)
        return false
      },
    )
    if (ok === false) {
      return Response.json({ error: "failed to update telegram session alarm" }, { status: 500 })
    }
    if (enabled) {
      await enableTelegramNotifyForSession(store, ref.scopedSessionId).catch((error) => {
        console.error("[ExtAPI] telegram notify sync on session alarm enable failed", {
          sessionId: ref.sessionId,
          sourceId: ref.sourceId,
          error,
        })
      })
    }
    return Response.json({ sessionId: ref.sessionId, sourceId: ref.sourceId, enabled })
  }

  if (path === "/api/ext/telegram/restart" && method === "GET") {
    const status = await readTelegramRestartStatus().catch((error) => {
      console.error("[ExtAPI] telegram restart status read error", error)
      return null
    })
    if (!status) {
      return Response.json({ error: "failed to read telegram restart status" }, { status: 500 })
    }

    const settings = await readTelegramSettings().catch(() => null)
    const port = restartProbePort(status, settings)
    const health = await queryTelegramBridgeHealth(port)
    const bridgeReachable = Boolean(health)
    const bridgeHealthy = health?.status === "healthy"
    return Response.json({
      ...status,
      bridgeReachable,
      bridgeHealthy,
      checkedAt: new Date().toISOString(),
    })
  }

  if (path === "/api/ext/telegram/restart" && method === "POST") {
    if (!restartAuthorized(req)) {
      return Response.json(
        {
          error: "forbidden",
          message: "telegram restart is not authorized",
          hint: "Set TELEGRAM_BRIDGE_RESTART_TOKEN and use Authorization: Bearer <token>",
        },
        { status: 403 },
      )
    }
    const before = await readTelegramRestartStatus().catch((error) => {
      console.error("[ExtAPI] telegram restart status read error", error)
      return null
    })
    if (!before) {
      return Response.json({ error: "failed to read telegram restart status" }, { status: 500 })
    }
    if (!before.pendingRestart) {
      return Response.json({
        ok: true,
        restarted: false,
        status: before,
        message: "Telegram bridge is already using applied settings",
      })
    }

    const debug = isDebugRestartResponseEnabled()
    const run = await runRestartCommand(debug)
    if (!run.ok) {
      const reason = run.spawnFailed
        ? "restart command failed to start"
        : run.timedOut
          ? `restart command timed out after ${process.env.TELEGRAM_BRIDGE_RESTART_TIMEOUT_MS || "15000"}ms`
          : `restart command failed with exit code ${run.code ?? "unknown"}`
      return Response.json(
        {
          error: "restart_failed",
          message: reason,
          hint: "Verify telegram-bridge service supervision and restart command configuration",
          commandReason: run.reason,
          ...(debug
            ? {
                debug: {
                  code: run.code,
                  timedOut: run.timedOut,
                  spawnFailed: run.spawnFailed,
                },
              }
            : {}),
        },
        { status: 500 },
      )
    }

    const applied = await waitForBridgeApply()
    if (!applied.ok) {
      return Response.json(
        {
          error: "restart_unhealthy",
          message: "Telegram bridge restart triggered but service did not become healthy in time",
          hint: "Check telegram-bridge logs and /api/ext/telegram/health for runtime failures",
          commandReason: run.reason,
          status: applied.status,
          health: applied.health || null,
          ...(debug
            ? {
                debug: {
                  code: run.code,
                  timedOut: run.timedOut,
                },
              }
            : {}),
        },
        { status: 502 },
      )
    }

    return Response.json({
      ok: true,
      restarted: true,
      status: applied.status,
      health: applied.health,
      checkedAt: new Date().toISOString(),
    })
  }

  if (path === "/api/ext/telegram/health" && method === "GET") {
    const settings = await readTelegramSettings().catch((error) => {
      console.error("[ExtAPI] telegram health settings read error", error)
      return null
    })
    if (!settings) {
      return Response.json({ error: "failed to read telegram settings" }, { status: 500 })
    }

    const port = typeof settings.settings.port === "number" ? settings.settings.port : 4097
    const bridge = await queryTelegramBridgeHealth(port)

    if (bridge) {
      const dependencies = {
        telegramApi: bridgeDependency(bridge.dependencies?.telegramApi, "Telegram API check unavailable"),
        openCodeApi: bridgeDependency(bridge.dependencies?.openCodeApi, "OpenCode API check unavailable"),
        openCodeSources: (bridge.dependencies?.openCodeSources || []).map((source) => ({
          sourceId: typeof source?.sourceId === "string" && source.sourceId.trim() ? source.sourceId : "default",
          ...bridgeDependency(source, "OpenCode API check unavailable"),
        })),
      }
      return Response.json({
        status: bridgeHealthStatus(bridge.status),
        checkedAt: typeof bridge.checkedAt === "string" ? bridge.checkedAt : new Date().toISOString(),
        bridgeReachable: true,
        process: bridgeProcess(bridge.process),
        config: bridgeConfig(bridge.config, settings.settings),
        dependencies,
        messages: bridgeMessages(dependencies),
      })
    }

    const configError = !settings.settings.tokenConfigured
      ? "Telegram bot token is not configured"
      : "Telegram bridge process is not reachable"
    const messageType = !settings.settings.tokenConfigured ? "config" : "runtime"
    return Response.json({
      status: "down",
      checkedAt: new Date().toISOString(),
      bridgeReachable: false,
      process: { status: "down" },
      config: {
        status: !settings.settings.tokenConfigured ? "error" : "ok",
        mode: settings.settings.mode,
        tokenConfigured: settings.settings.tokenConfigured,
        webhookSecretConfigured: settings.settings.webhookSecretConfigured,
        openCodeUrlConfigured: Boolean(settings.settings.openCodeUrl),
        sessionStorePathConfigured: Boolean(settings.settings.sessionStorePath),
        directoryConfigured: Boolean(settings.settings.directory),
      },
      dependencies: {
        telegramApi: { status: "unknown", message: "Bridge is down" },
        openCodeApi: { status: "unknown", message: "Bridge is down" },
      },
      messages: [{ type: messageType, text: configError }],
    })
  }

  // GET /api/ext/saved-prompts - Read global + project prompts
  if (path === "/api/ext/saved-prompts" && method === "GET") {
    const directory = url.searchParams.get("directory")
    const allowedRoot = getAllowedRoot()
    const validatedDir = directory ? await validatePath(directory, allowedRoot) : null
    if (directory && !validatedDir) {
      console.warn("[ExtAPI] saved-prompts read: path outside allowed root:", directory)
      return Response.json({ error: "directory must be within allowed directory" }, { status: 403 })
    }

    const configDir = getConfigDir()
    const globalPath = nodePath.join(configDir, "saved-prompts.json")
    const projectPath = validatedDir ? nodePath.join(validatedDir, ".opencode", "saved-prompts.json") : null

    const globalResult = await readPromptScope(globalPath, "global")
    const projectResult = projectPath ? await readPromptScope(projectPath, "project") : { prompts: [] as StoredPrompt[] }

    if (!globalResult.error && !projectResult.error) {
      return Response.json({ global: globalResult.prompts, project: projectResult.prompts })
    }

    return Response.json(
      {
        error: "failed to read saved prompts",
        errors: {
          ...(globalResult.error ? { global: globalResult.error } : {}),
          ...(projectResult.error ? { project: projectResult.error } : {}),
        },
      },
      { status: 500 },
    )
  }

  // PUT /api/ext/saved-prompts - Write global + project prompts
  if (path === "/api/ext/saved-prompts" && method === "PUT") {
    const directory = url.searchParams.get("directory")
    const allowedRoot = getAllowedRoot()
    const validatedDir = directory ? await validatePath(directory, allowedRoot) : null
    if (directory && !validatedDir) {
      console.warn("[ExtAPI] saved-prompts write: path outside allowed root:", directory)
      return Response.json({ error: "directory must be within allowed directory" }, { status: 403 })
    }

    const body = (await req.json().catch(() => null)) as unknown
    const payload = body && typeof body === "object" ? (body as Record<string, unknown>) : null
    const global = payload && Array.isArray(payload.global) ? payload.global : null
    const project = payload && Array.isArray(payload.project) ? payload.project : null
    if (!global || !project) {
      return Response.json({ error: "global and project arrays are required" }, { status: 400 })
    }

    const configDir = getConfigDir()
    const globalPath = nodePath.join(configDir, "saved-prompts.json")
    const projectPath = validatedDir ? nodePath.join(validatedDir, ".opencode", "saved-prompts.json") : null
    const parsedGlobal = global.map((item) => parsePromptValue(item, "global"))
    const badGlobal = parsedGlobal.findIndex((item) => item === null)
    if (badGlobal !== -1) {
      return Response.json({ error: `global[${badGlobal}] is invalid` }, { status: 400 })
    }
    const parsedProject = project.map((item) => parsePromptValue(item, "project"))
    const badProject = parsedProject.findIndex((item) => item === null)
    if (badProject !== -1) {
      return Response.json({ error: `project[${badProject}] is invalid` }, { status: 400 })
    }
    const nextGlobal = parsedGlobal as StoredPrompt[]
    const nextProject = parsedProject as StoredPrompt[]
    if (project.length > 0 && !validatedDir) {
      return Response.json({ error: "directory is required for project prompts" }, { status: 400 })
    }

    try {
      await writePromptFile(globalPath, nextGlobal.map((p) => sanitizePrompt(p, "global")))
      if (projectPath) {
        await writePromptFile(projectPath, nextProject.map((p) => sanitizePrompt(p, "project")))
      }
      return Response.json({ success: true })
    } catch (e) {
      console.error("[ExtAPI] saved-prompts write error:", e)
      return internalError("failed to write saved prompts")
    }
  }

  // POST /api/ext/mkdir - Create directory recursively
  if (path === "/api/ext/mkdir" && method === "POST") {
    try {
      const body = await req.json()
      const dirPath = body.path
      if (!dirPath || typeof dirPath !== "string") {
        return Response.json({ error: "path is required" }, { status: 400 })
      }

      // Validate path is within allowed root
      const allowedRoot = getAllowedRoot()
      const validatedPath = await validatePath(dirPath, allowedRoot)
      if (!validatedPath) {
        console.warn("[ExtAPI] mkdir: path outside allowed root:", dirPath)
        return Response.json({ error: "path must be within allowed directory" }, { status: 403 })
      }

      console.log("[ExtAPI] mkdir:", validatedPath)
      await fs.promises.mkdir(validatedPath, { recursive: true })
      return Response.json(true)
    } catch (e) {
      console.error("[ExtAPI] mkdir error:", e)
      return Response.json(false)
    }
  }

  // GET /api/ext/list-dirs - List directories in a given path
  if (path === "/api/ext/list-dirs" && method === "GET") {
    const directory = url.searchParams.get("directory")
    const query = url.searchParams.get("query") || ""
    const depthParam = parseInt(url.searchParams.get("depth") || "1", 10)
    const limitParam = parseInt(url.searchParams.get("limit") || "100", 10)
    // Cap depth to 1 or 2, default 1
    const depth = isNaN(depthParam) ? 1 : Math.min(Math.max(1, depthParam), 2)
    // Cap limit to reasonable maximum, handle NaN
    const limit = isNaN(limitParam) ? 100 : Math.min(Math.max(1, limitParam), 500)

    if (!directory) {
      return Response.json({ error: "directory parameter is required" }, { status: 400 })
    }

    // Validate path is within allowed root
    const allowedRoot = getAllowedRoot()
    const validatedDir = await validatePath(directory, allowedRoot)
    if (!validatedDir) {
      console.warn("[ExtAPI] list-dirs: path outside allowed root:", directory)
      return Response.json({ error: "directory must be within allowed directory" }, { status: 403 })
    }

    console.log("[ExtAPI] list-dirs:", validatedDir, "depth:", depth, "query:", query)

    try {
      const dirs: string[] = []
      const ignoreNested = new Set(["node_modules", "dist", "build", "target", "vendor", ".git"])
      const shouldIgnore = (name: string) => name.startsWith(".") || ignoreNested.has(name)

      // Read top-level directories
      const topEntries = await fs.promises.readdir(validatedDir, { withFileTypes: true }).catch(() => [])

      for (const entry of topEntries) {
        if (!entry.isDirectory()) continue
        if (shouldIgnore(entry.name)) continue
        dirs.push(entry.name + "/")

        // Read second-level directories only if depth >= 2
        if (depth >= 2) {
          const subDir = nodePath.join(validatedDir, entry.name)
          const subEntries = await fs.promises.readdir(subDir, { withFileTypes: true }).catch(() => [])
          for (const subEntry of subEntries) {
            if (!subEntry.isDirectory()) continue
            if (shouldIgnore(subEntry.name)) continue
            dirs.push(entry.name + "/" + subEntry.name + "/")
          }
        }
      }

      // Sort and filter by query
      dirs.sort()
      const queryLower = query.trim().toLowerCase()
      const filtered = queryLower ? dirs.filter((d) => d.toLowerCase().includes(queryLower)) : dirs

      return Response.json(filtered.slice(0, limit))
    } catch (e) {
      console.error("[ExtAPI] list-dirs error:", e)
      return Response.json([])
    }
  }

  // GET /api/ext/skills/workspace - Scan .antcode/skills/<name>/SKILL.md in the active workspace.
  if (path === "/api/ext/skills/workspace" && method === "GET") {
    const directory = url.searchParams.get("directory")
    if (!directory) {
      return Response.json({ error: "directory parameter is required" }, { status: 400 })
    }
    const allowedRoot = getAllowedRoot()
    const validatedDir = await validatePath(directory, allowedRoot)
    if (!validatedDir) {
      console.warn("[ExtAPI] skills workspace scan: path outside allowed root:", directory)
      return Response.json({ error: "directory must be within allowed directory" }, { status: 403 })
    }
    const skillsRoot = nodePath.join(validatedDir, ".antcode", "skills")
    const rootStat = await fs.promises.stat(skillsRoot).catch(() => null)
    if (!rootStat?.isDirectory()) return Response.json([])

    const out: Array<{
      skill_key: string
      title: string
      summary: string
      content_markdown: string
      source_path: string
    }> = []
    const entries = await fs.promises.readdir(skillsRoot, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const skillKey = sanitizeSkillKey(entry.name)
      if (!skillKey) continue
      const skillPath = nodePath.join(skillsRoot, entry.name, "SKILL.md")
      const stat = await fs.promises.stat(skillPath).catch(() => null)
      if (!stat?.isFile() || stat.size > 256 * 1024) continue
      const content = await fs.promises.readFile(skillPath, "utf-8").catch(() => "")
      if (!content.trim()) continue
      const parsed = parseWorkspaceSkillMarkdown(entry.name, content)
      out.push({
        skill_key: skillKey,
        title: parsed.title || entry.name,
        summary: parsed.summary,
        content_markdown: content,
        source_path: nodePath.relative(validatedDir, skillPath).split(nodePath.sep).join("/"),
      })
    }
    return Response.json(out)
  }

  // GET /api/ext/workspace/cleanup-preview - List safe/regenerable cleanup targets.
  if (path === "/api/ext/workspace/cleanup-preview" && method === "GET") {
    const directory = url.searchParams.get("directory")
    if (!directory) {
      return Response.json({ error: "directory parameter is required" }, { status: 400 })
    }
    const allowedRoot = getAllowedRoot()
    const validatedDir = await validatePath(directory, allowedRoot)
    if (!validatedDir) {
      console.warn("[ExtAPI] cleanup preview: path outside allowed root:", directory)
      return Response.json({ error: "directory must be within allowed directory" }, { status: 403 })
    }
    const items = []
    for (const candidate of WORKSPACE_CLEANUP_CANDIDATES) {
      const target = nodePath.join(validatedDir, candidate.path)
      const validatedTarget = await validatePath(target, validatedDir)
      if (!validatedTarget) continue
      const stat = await fs.promises.stat(validatedTarget).catch(() => null)
      if (!stat) continue
      const bytes = await directorySizeBytes(validatedTarget)
      items.push({
        ...candidate,
        bytes,
        size: formatBytes(bytes),
      })
    }
    return Response.json(items.sort((a, b) => b.bytes - a.bytes))
  }

  // POST /api/ext/workspace/cleanup - Delete selected cleanup whitelist paths.
  if (path === "/api/ext/workspace/cleanup" && method === "POST") {
    const body = await req.json().catch(() => null)
    if (!body || typeof body.directory !== "string" || !Array.isArray(body.paths)) {
      return Response.json({ error: "directory and paths are required" }, { status: 400 })
    }
    const allowedRoot = getAllowedRoot()
    const validatedDir = await validatePath(body.directory, allowedRoot)
    if (!validatedDir) {
      console.warn("[ExtAPI] cleanup: path outside allowed root:", body.directory)
      return Response.json({ error: "directory must be within allowed directory" }, { status: 403 })
    }
    const deleted: string[] = []
    for (const rawPath of body.paths) {
      if (typeof rawPath !== "string") continue
      const candidate = cleanupCandidateForPath(rawPath)
      if (!candidate) {
        return Response.json({ error: `cleanup path not allowed: ${rawPath}` }, { status: 400 })
      }
      const target = nodePath.join(validatedDir, candidate.path)
      const validatedTarget = await validatePath(target, validatedDir)
      if (!validatedTarget || nodePath.resolve(validatedTarget) === nodePath.resolve(validatedDir)) {
        return Response.json({ error: `invalid cleanup target: ${rawPath}` }, { status: 400 })
      }
      const stat = await fs.promises.stat(validatedTarget).catch(() => null)
      if (!stat) continue
      await fs.promises.rm(validatedTarget, { recursive: true, force: true })
      deleted.push(candidate.path)
    }
    return Response.json({ success: true, deleted })
  }

  // DELETE /api/ext/mcp/:name - Remove an MCP server from global config
  if (path.startsWith("/api/ext/mcp/") && method === "DELETE") {
    const rawServerName = path.replace("/api/ext/mcp/", "")
    
    // Decode URL-encoded name (handle malformed encoding)
    let serverName: string
    try {
      serverName = decodeURIComponent(rawServerName)
    } catch {
      return Response.json({ error: "invalid URL encoding" }, { status: 400 })
    }
    
    if (!serverName) {
      return Response.json({ error: "server name is required" }, { status: 400 })
    }
    
    if (!isValidServerName(serverName)) {
      return Response.json({ error: "invalid server name" }, { status: 400 })
    }

    console.log("[ExtAPI] Deleting MCP server:", serverName)

    try {
      // Find the global config file
      const configDir = getConfigDir()

      // Try both .jsonc and .json
      let configPath = nodePath.join(configDir, "opencode.jsonc")
      if (!fs.existsSync(configPath)) {
        configPath = nodePath.join(configDir, "opencode.json")
      }

      if (!fs.existsSync(configPath)) {
        return Response.json({ error: "Config file not found" }, { status: 404 })
      }

      // Read and parse config
      const content = await fs.promises.readFile(configPath, "utf-8")

      // Try parsing as JSON first, then strip comments if it fails
      let config: Record<string, unknown>
      try {
        config = JSON.parse(content)
      } catch {
        // Strip comments more carefully - only match // at start of line or after whitespace
        // (not inside strings like URLs)
        const jsonContent = content
          .split("\n")
          .map((line) => {
            // Remove trailing comments (// at end of line, but not in strings)
            // Simple heuristic: if line has even number of quotes before //, it's a comment
            const commentMatch = line.match(/^([^"]*(?:"[^"]*"[^"]*)*)\s*\/\//)
            if (commentMatch) {
              return commentMatch[1]
            }
            return line
          })
          .join("\n")
          .replace(/\/\*[\s\S]*?\*\//g, "") // Remove multi-line comments

        config = JSON.parse(jsonContent)
      }

      // Remove the MCP server (only modify the mcp key, preserving all other keys
      // like disabled_providers, enabled_providers, etc.)
      const mcpConfig = config.mcp as Record<string, unknown> | undefined
      if (mcpConfig && mcpConfig[serverName]) {
        delete mcpConfig[serverName]
        console.log("[ExtAPI] Removed MCP server from config:", serverName)
      } else {
        console.log("[ExtAPI] MCP server not found in config:", serverName)
        return Response.json({ error: "Server not found in config" }, { status: 404 })
      }

      // Write back (as plain JSON since we stripped comments).
      // The full config object is preserved — only mcp[serverName] was deleted above.
      const output = JSON.stringify(config, null, 2)
      if (Array.isArray(config.disabled_providers)) {
        console.log("[ExtAPI] Preserving disabled_providers:", config.disabled_providers)
      }
      await fs.promises.writeFile(configPath, output)
      console.log("[ExtAPI] Config saved")

      return Response.json({ success: true })
    } catch (e) {
      console.error("[ExtAPI] mcp delete error:", e)
      return internalError("failed to update MCP config")
    }
  }

  // PUT /api/ext/file - Write file content
  if (path === "/api/ext/file" && method === "PUT") {
    const body = await req.json().catch(() => null)
    if (!body || typeof body.path !== "string" || typeof body.content !== "string") {
      return Response.json({ error: "path and content are required" }, { status: 400 })
    }

    const allowedRoot = getAllowedRoot()
    const validatedPath = await validatePath(body.path, allowedRoot)
    if (!validatedPath) {
      console.warn("[ExtAPI] file write: path outside allowed root:", body.path)
      return Response.json({ error: "path must be within allowed directory" }, { status: 403 })
    }

    console.log("[ExtAPI] file write:", validatedPath)

    try {
      // Create parent directories if needed
      const parentDir = nodePath.dirname(validatedPath)
      await fs.promises.mkdir(parentDir, { recursive: true })

      await fs.promises.writeFile(validatedPath, body.content, "utf-8")
      return Response.json({ success: true })
    } catch (e) {
      console.error("[ExtAPI] file write error:", e)
      return internalError("failed to write file")
    }
  }

  // GET /api/ext/download - Download a file or tar.gz archive of a directory
  if (path === "/api/ext/download" && method === "GET") {
    const inputPath = (url.searchParams.get("path") || "").trim()
    if (!inputPath) {
      return Response.json({ error: "path is required" }, { status: 400 })
    }

    const allowedRoot = getAllowedRoot()
    const validatedPath = await validatePath(inputPath, allowedRoot)
    if (!validatedPath) {
      console.warn("[ExtAPI] download: path outside allowed root:", inputPath)
      return Response.json({ error: "path must be within allowed directory" }, { status: 403 })
    }

    const stat = await fs.promises.stat(validatedPath).catch(() => null)
    if (!stat) {
      return Response.json({ error: "path not found" }, { status: 404 })
    }

    if (stat.isDirectory()) {
      const parent = nodePath.dirname(validatedPath)
      const base = nodePath.basename(validatedPath)
      const proc = Bun.spawn({
        cmd: ["tar", "-czf", "-", "-C", parent, base],
        stdout: "pipe",
        stderr: "pipe",
      })
      const stderrText = new Response(proc.stderr).text().catch(() => "")
      proc.exited.then(async (code) => {
        if (code !== 0) {
          console.error("[ExtAPI] directory archive failed:", {
            path: validatedPath,
            code,
            stderr: await stderrText,
          })
        }
      }).catch((error) => {
        console.error("[ExtAPI] directory archive process error:", error)
      })
      return new Response(proc.stdout, {
        headers: {
          "Content-Type": "application/gzip",
          "Content-Disposition": contentDispositionAttachment(downloadFilename(validatedPath, true)),
          "Cache-Control": "no-store",
        },
      })
    }

    return new Response(Bun.file(validatedPath), {
      headers: {
        "Content-Type": contentTypeForPath(validatedPath),
        "Content-Disposition": contentDispositionAttachment(downloadFilename(validatedPath, false)),
        "Cache-Control": "no-store",
      },
    })
  }

  // GET /api/ext/table-preview - Lightweight table preview for CSV/TSV/XLSX without LibreOffice.
  if (path === "/api/ext/table-preview" && method === "GET") {
    const inputPath = (url.searchParams.get("path") || "").trim()
    if (!inputPath) {
      return Response.json({ error: "path is required" }, { status: 400 })
    }

    const allowedRoot = getAllowedRoot()
    const validatedPath = await validatePath(inputPath, allowedRoot)
    if (!validatedPath) {
      console.warn("[ExtAPI] table-preview: path outside allowed root:", inputPath)
      return Response.json({ error: "path must be within allowed directory" }, { status: 403 })
    }

    const stat = await fs.promises.stat(validatedPath).catch(() => null)
    if (!stat || !stat.isFile()) {
      return Response.json({ error: "file not found" }, { status: 404 })
    }

    const ext = nodePath.extname(validatedPath).toLowerCase()
    if (ext !== ".xlsx" && ext !== ".csv" && ext !== ".tsv") {
      return Response.json(
        {
          error: "unsupported table format",
          code: "unsupported_format",
          hint: ext === ".xls" || ext === ".ods" ? "请启用 Office 预览工具包进行完整转换预览" : "当前格式不支持轻量表格预览",
        },
        { status: 415 },
      )
    }

    try {
      const preview = ext === ".xlsx"
        ? await previewXlsxTable(validatedPath)
        : parseDelimitedTable(await fs.promises.readFile(validatedPath, "utf-8"), ext === ".tsv" ? "\t" : ",")
      return Response.json({
        ok: true,
        filename: nodePath.basename(validatedPath),
        rows: preview.rows,
        totalRows: preview.totalRows,
        truncated: preview.truncated,
        maxRows: TABLE_PREVIEW_MAX_ROWS,
        maxColumns: TABLE_PREVIEW_MAX_COLUMNS,
        engine: preview.engine,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : "failed to parse spreadsheet"
      const [code, detail] = message.includes(":") ? message.split(/:\s*/, 2) : ["table_preview_failed", message]
      const status = code === "tool_missing" ? 503 : code === "unsupported_format" ? 415 : 500
      return Response.json({ ok: false, code, error: detail || message }, { status })
    }
  }

  // GET /api/ext/raw - Read a file inline for browser-native previews.
  if (path === "/api/ext/raw" && method === "GET") {
    const inputPath = (url.searchParams.get("path") || "").trim()
    if (!inputPath) {
      return Response.json({ error: "path is required" }, { status: 400 })
    }

    const allowedRoot = getAllowedRoot()
    const validatedPath = await validatePath(inputPath, allowedRoot)
    if (!validatedPath) {
      console.warn("[ExtAPI] raw: path outside allowed root:", inputPath)
      return Response.json({ error: "path must be within allowed directory" }, { status: 403 })
    }

    const stat = await fs.promises.stat(validatedPath).catch(() => null)
    if (!stat || !stat.isFile()) {
      return Response.json({ error: "file not found" }, { status: 404 })
    }

    return new Response(Bun.file(validatedPath), {
      headers: {
        "Content-Type": contentTypeForPath(validatedPath),
        "Content-Disposition": contentDispositionInline(downloadFilename(validatedPath, false)),
        "Cache-Control": "no-store",
      },
    })
  }

  // POST /api/ext/extract - Extract a supported archive into its parent directory
  if (path === "/api/ext/extract" && method === "POST") {
    const body = await req.json().catch(() => null)
    if (!body || typeof body.path !== "string") {
      return Response.json({ error: "path is required" }, { status: 400 })
    }

    const allowedRoot = getAllowedRoot()
    const validatedPath = await validatePath(body.path, allowedRoot)
    if (!validatedPath) {
      console.warn("[ExtAPI] extract: path outside allowed root:", body.path)
      return Response.json({ error: "path must be within allowed directory" }, { status: 403 })
    }

    const stat = await fs.promises.stat(validatedPath).catch(() => null)
    if (!stat || !stat.isFile()) {
      return Response.json({ error: "archive file not found" }, { status: 404 })
    }

    const archiveKind = archiveKindForPath(validatedPath)
    if (!archiveKind) {
      return Response.json({ error: "unsupported archive type" }, { status: 400 })
    }

    const parentDir = nodePath.dirname(validatedPath)
    let cmd: string[]
    switch (archiveKind) {
      case "zip":
        cmd = ["unzip", "-o", validatedPath, "-d", parentDir]
        break
      case "tar.gz":
        cmd = ["tar", "-xzf", validatedPath, "-C", parentDir]
        break
      case "tar":
        cmd = ["tar", "-xf", validatedPath, "-C", parentDir]
        break
    }

    try {
      const proc = Bun.spawn({
        cmd,
        stdout: "pipe",
        stderr: "pipe",
      })
      const [code, stdout, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).text().catch(() => ""),
        new Response(proc.stderr).text().catch(() => ""),
      ])
      if (code !== 0) {
        console.error("[ExtAPI] archive extract failed:", {
          path: validatedPath,
          code,
          stdout,
          stderr,
        })
        return Response.json({ error: "failed to extract archive" }, { status: 500 })
      }
      return Response.json({
        success: true,
        extractedFrom: validatedPath,
        targetDirectory: parentDir,
      })
    } catch (e) {
      console.error("[ExtAPI] archive extract error:", e)
      return internalError("failed to extract archive")
    }
  }

  // POST /api/ext/rename - Rename a file or directory within its current parent directory
  if (path === "/api/ext/rename" && method === "POST") {
    const body = await req.json().catch(() => null)
    if (!body || typeof body.path !== "string" || typeof body.newName !== "string") {
      return Response.json({ error: "path and newName are required" }, { status: 400 })
    }

    const allowedRoot = getAllowedRoot()
    const validatedPath = await validatePath(body.path, allowedRoot)
    if (!validatedPath) {
      console.warn("[ExtAPI] rename: path outside allowed root:", body.path)
      return Response.json({ error: "path must be within allowed directory" }, { status: 403 })
    }

    const stat = await fs.promises.stat(validatedPath).catch(() => null)
    if (!stat) {
      return Response.json({ error: "path not found" }, { status: 404 })
    }

    const parentDir = nodePath.dirname(validatedPath)
    const sanitizedName = sanitizeWorkspaceEntryName(body.newName)
    if (sanitizedName === "." || sanitizedName === "..") {
      return Response.json({ error: "invalid target name" }, { status: 400 })
    }
    const targetPath = nodePath.join(parentDir, sanitizedName)
    const validatedTargetPath = await validatePath(targetPath, allowedRoot)
    if (!validatedTargetPath || nodePath.dirname(validatedTargetPath) !== parentDir) {
      return Response.json({ error: "invalid target path" }, { status: 400 })
    }
    if (validatedTargetPath === validatedPath) {
      return Response.json({ success: true, path: validatedPath, renamedTo: sanitizedName })
    }
    if (fs.existsSync(validatedTargetPath)) {
      return Response.json({ error: "target already exists" }, { status: 409 })
    }

    try {
      await fs.promises.rename(validatedPath, validatedTargetPath)
      return Response.json({
        success: true,
        path: validatedPath,
        renamedTo: sanitizedName,
        targetPath: validatedTargetPath,
      })
    } catch (e) {
      console.error("[ExtAPI] rename error:", e)
      return internalError("failed to rename path")
    }
  }

  // DELETE /api/ext/delete - Delete a file or directory recursively
  if (path === "/api/ext/delete" && method === "DELETE") {
    const inputPath = (url.searchParams.get("path") || "").trim()
    if (!inputPath) {
      return Response.json({ error: "path is required" }, { status: 400 })
    }

    const allowedRoot = getAllowedRoot()
    const validatedPath = await validatePath(inputPath, allowedRoot)
    if (!validatedPath) {
      console.warn("[ExtAPI] delete: path outside allowed root:", inputPath)
      return Response.json({ error: "path must be within allowed directory" }, { status: 403 })
    }
    const normalizedRoot = nodePath.resolve(allowedRoot)
    if (nodePath.resolve(validatedPath) === normalizedRoot) {
      return Response.json({ error: "workspace root cannot be deleted" }, { status: 400 })
    }

    const stat = await fs.promises.stat(validatedPath).catch(() => null)
    if (!stat) {
      return Response.json({ error: "path not found" }, { status: 404 })
    }

    try {
      await fs.promises.rm(validatedPath, { recursive: true, force: false })
      return Response.json({ success: true, path: validatedPath })
    } catch (e) {
      console.error("[ExtAPI] delete error:", e)
      return internalError("failed to delete path")
    }
  }

  // POST /api/ext/upload - Save a browser-uploaded attachment into the workspace
  if (path === "/api/ext/upload" && method === "POST") {
    const contentType = req.headers.get("content-type") || ""
    const allowedRoot = getAllowedRoot()
    const streamDirectory = url.searchParams.get("directory")
    const streamFilename =
      url.searchParams.get("filename") ||
      (() => {
        const raw = req.headers.get("x-upload-filename") || ""
        try {
          return raw ? decodeURIComponent(raw) : ""
        } catch {
          return raw
        }
      })()

    if (streamDirectory && streamFilename && req.body && !contentType.toLowerCase().includes("multipart/form-data")) {
      try {
        return await saveUploadedStream({
          directory: streamDirectory,
          filename: streamFilename,
          mime: contentType || "application/octet-stream",
          stream: req.body,
          allowedRoot,
        })
      } catch (e) {
        console.error("[ExtAPI] stream upload error:", e)
        return internalError("failed to save uploaded file")
      }
    }

    if (contentType.toLowerCase().includes("multipart/form-data")) {
      const form = await req.formData().catch(() => null)
      const directory = form?.get("directory")
      const file = form?.get("file")
      if (typeof directory !== "string" || !(file instanceof File)) {
        return Response.json({ error: "directory and file are required" }, { status: 400 })
      }
      const bytes = Buffer.from(await file.arrayBuffer())
      try {
        return await saveUploadedBytes({
          directory,
          filename: file.name || "attachment",
          mime: file.type || "application/octet-stream",
          bytes,
          allowedRoot,
        })
      } catch (e) {
        console.error("[ExtAPI] multipart upload error:", e)
        return internalError("failed to save uploaded file")
      }
    }

    const body = await req.json().catch(() => null)
    if (
      !body ||
      typeof body.directory !== "string" ||
      typeof body.filename !== "string" ||
      typeof body.dataUrl !== "string"
    ) {
      return Response.json({ error: "directory, filename and dataUrl are required" }, { status: 400 })
    }

    const validatedDir = await validatePath(body.directory, allowedRoot)
    if (!validatedDir) {
      console.warn("[ExtAPI] upload: directory outside allowed root:", body.directory)
      return Response.json({ error: "directory must be within allowed directory" }, { status: 403 })
    }

    const match = body.dataUrl.match(/^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$/)
    if (!match) {
      return Response.json({ error: "dataUrl must be a base64 data URL" }, { status: 400 })
    }
    const mime = typeof body.mime === "string" && body.mime ? body.mime : match[1] || "application/octet-stream"
    const base64 = match[2] || ""
    const size = Math.floor((base64.length * 3) / 4)
    if (size > uploadSizeLimitBytes()) {
      return Response.json({ error: "file too large" }, { status: 413 })
    }

    try {
      return await saveUploadedBytes({
        directory: body.directory,
        filename: body.filename,
        mime,
        bytes: Buffer.from(base64, "base64"),
        allowedRoot,
      })
    } catch (e) {
      console.error("[ExtAPI] upload error:", e)
      return internalError("failed to save uploaded file")
    }
  }

  // Not an extended endpoint
  return undefined
}
