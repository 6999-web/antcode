import { createSignal, For, Index, Show, type JSX, createMemo, onMount, onCleanup, createEffect } from "solid-js"
import { Portal } from "solid-js/web"
import { Spinner } from "../components/ui/spinner"
import { useProviders } from "../context/providers"
import { useMCP } from "../context/mcp"
import { useSDK } from "../context/sdk"
import { useBasePath } from "../context/base-path"
import { useConfig } from "../context/config"
import { MCPAddDialog } from "../components/mcp-add-dialog"
import { ConfirmDialog } from "../components/confirm-dialog"
import { Button } from "../components/ui/button"
import { Check, Copy, Plug, GitBranch, Server, Globe, ExternalLink, Key, Search, X, Trash2, BookmarkPlus, Pencil, Palette, Sun, Monitor, BookOpen, Plus, Save, Bell, Play, Settings2, Code, Shield, Cpu, Wrench, ChevronDown, ChevronRight, Info, RefreshCw } from "lucide-solid"
import { SOUND_OPTIONS, readNotificationSettings, writeNotificationSettings, playSound, primeAudioContext, NOTIFICATION_STORAGE_KEY, type NotificationSettings } from "../utils/notifications"
import { useSavedPrompts, type PromptScope } from "../context/saved-prompts"
import { useTheme } from "../context/theme"
import { useServer } from "../context/server"
import { useOptionalPermission } from "../context/permission"
import { ServerDialog } from "../components/server-dialog"
import { UserSkillsSettings } from "../components/user-skills-settings"
import { SETTINGS_BASE_TABS } from "./settings-tabs"
import { createPortForward, listPortForwards, writeFile, type PortForward } from "../utils/extended-api"
import { base64Encode } from "../utils/path"
import {
  readMultiAgentSettings,
  updateMultiAgentSettings,
  type MultiAgentSettings,
} from "../utils/multi-agent"
import { ALARM_CHANNELS_STORAGE_KEY, readAlarmChannels, writeAlarmChannels, type AlarmChannels } from "../utils/notify"
import type { Config, PermissionActionConfig } from "../sdk/client"

export function Settings() {
  const providers = useProviders()
  const mcp = useMCP()
  const { client, global, url, directory } = useSDK()
  const appConfig = useConfig()
  const permission = useOptionalPermission()
  const autoAcceptEnabled = () => permission?.autoAcceptEnabled() ?? false
  const theme = useTheme()
  const [selectedProvider, setSelectedProvider] = createSignal<string | null>(null)
  const [apiKey, setApiKey] = createSignal("")
  const [connecting, setConnecting] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [success, setSuccess] = createSignal<string | null>(null)
  // Initialize tab from URL hash, default to "providers"
  const getInitialTab = () => {
    const hash = window.location.hash.slice(1)
    const baseTabs: string[] = [...SETTINGS_BASE_TABS]
    const validTabs = directory ? [...baseTabs, "config"] : baseTabs
    return validTabs.includes(hash) ? hash : "providers"
  }
  const [activeTab, setActiveTab] = createSignal(getInitialTab())
  const serverCtx = useServer()
  const [showServerDialog, setShowServerDialog] = createSignal(false)
  const [showMCPAddDialog, setShowMCPAddDialog] = createSignal(false)
  const [mcpLoading, setMcpLoading] = createSignal<string | null>(null)
  const [mcpDeleting, setMcpDeleting] = createSignal<string | null>(null)
  const [mcpToDelete, setMcpToDelete] = createSignal<string | null>(null)
  const [portForwards, setPortForwards] = createSignal<PortForward[]>([])
  const [portForwardsLoaded, setPortForwardsLoaded] = createSignal(false)
  const [portForwardsLoading, setPortForwardsLoading] = createSignal(false)
  const [portForwardError, setPortForwardError] = createSignal<string | null>(null)
  const [manualForwardPort, setManualForwardPort] = createSignal("3000")
  const [manualOriginalPort, setManualOriginalPort] = createSignal("3000")
  const [manualForwardName, setManualForwardName] = createSignal("")

  // Saved prompts
  const savedPrompts = useSavedPrompts()
  const [promptDialogOpen, setPromptDialogOpen] = createSignal(false)
  const [editingPromptId, setEditingPromptId] = createSignal<string | null>(null)
  const [promptTitle, setPromptTitle] = createSignal("")
  const [promptText, setPromptText] = createSignal("")
  const [promptScope, setPromptScope] = createSignal<PromptScope>("global")
  const [promptToDelete, setPromptToDelete] = createSignal<string | null>(null)
  const [promptSaveError, setPromptSaveError] = createSignal<string | null>(null)

  // Notification settings
  const [notificationSettings, setNotificationSettings] = createSignal<NotificationSettings>(readNotificationSettings())
  const [alarmChannels, setAlarmChannels] = createSignal<AlarmChannels>(readAlarmChannels())
  const multiAgentScope = createMemo(() => directory ? base64Encode(directory) : undefined)
  const [multiAgentSettings, setMultiAgentSettings] = createSignal<MultiAgentSettings>(
    readMultiAgentSettings(multiAgentScope()),
  )

  createEffect(() => {
    setMultiAgentSettings(readMultiAgentSettings(multiAgentScope()))
  })

  async function refreshPortForwards() {
    if (portForwardsLoading()) return
    setPortForwardsLoading(true)
    setPortForwardError(null)
    try {
      const result = await listPortForwards(url)
      setPortForwards(Array.isArray(result.ports) ? result.ports : [])
      setPortForwardsLoaded(true)
    } catch (cause) {
      setPortForwardError(cause instanceof Error ? cause.message : "端口转发加载失败")
    } finally {
      setPortForwardsLoading(false)
    }
  }

  async function addManualPortForward(event: SubmitEvent) {
    event.preventDefault()
    const port = Number.parseInt(manualForwardPort(), 10)
    const originalPort = Number.parseInt(manualOriginalPort(), 10)
    if (!Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(originalPort) || originalPort < 1 || originalPort > 65535) {
      setPortForwardError("需要转发的端口和原先端口都必须是 1 到 65535 之间的整数")
      return
    }
    setPortForwardsLoading(true)
    setPortForwardError(null)
    try {
      const result = await createPortForward(url, {
        port,
        original_port: originalPort,
        name: manualForwardName().trim() || `服务 ${port}`,
      })
      setPortForwards(Array.isArray(result.ports) ? result.ports : [])
      setPortForwardsLoaded(true)
      setManualForwardName("")
    } catch (cause) {
      setPortForwardError(cause instanceof Error ? cause.message : "端口转发保存失败")
    } finally {
      setPortForwardsLoading(false)
    }
  }

  createEffect(() => {
    if (activeTab() === "port-forwarding" && !portForwardsLoaded()) void refreshPortForwards()
  })

  function updateMultiAgentConfig(patch: Partial<MultiAgentSettings>) {
    setMultiAgentSettings(updateMultiAgentSettings(multiAgentScope(), patch))
  }

  // Keep notificationSettings in sync with localStorage changes from other tabs
  onMount(() => {
    function handleStorage(e: StorageEvent) {
      if (e.key === NOTIFICATION_STORAGE_KEY) setNotificationSettings(readNotificationSettings())
      if (e.key === ALARM_CHANNELS_STORAGE_KEY) setAlarmChannels(readAlarmChannels())
    }
    window.addEventListener("storage", handleStorage)
    onCleanup(() => window.removeEventListener("storage", handleStorage))
  })

  function updateNotificationSettings(patch: Partial<NotificationSettings>) {
    const next = { ...notificationSettings(), ...patch }
    setNotificationSettings(next)
    writeNotificationSettings(next)
  }

  function updateAlarmChannels(patch: Partial<AlarmChannels>) {
    const next = { ...alarmChannels(), ...patch }
    setAlarmChannels(next)
    writeAlarmChannels(next)
  }

  // Provider search
  const [providerSearch, setProviderSearch] = createSignal("")
  type ManualModelType = "chat" | "code" | "reasoning" | "vision" | "embedding" | "rerank" | "audio" | "custom"
  type ManualThinkingField = "off" | "reasoning_content" | "reasoning_details"
  type ManualModelRow = {
    key: string
    providerID: string
    providerName: string
    baseURL: string
    apiKey: string
    enabled: boolean
    collapsed: boolean
    id: string
    name: string
    type: ManualModelType
    customType: string
    toolCall: boolean
    temperature: boolean
    reasoning: boolean
    interleaved: ManualThinkingField
    attachment: boolean
    inputText: boolean
    inputImage: boolean
    inputAudio: boolean
    inputVideo: boolean
    inputPdf: boolean
    outputText: boolean
    outputImage: boolean
    outputAudio: boolean
    outputVideo: boolean
    outputPdf: boolean
    context: string
    output: string
  }
  const manualModelTypes: { value: ManualModelType; label: string }[] = [
    { value: "chat", label: "通用对话" },
    { value: "code", label: "代码模型" },
    { value: "reasoning", label: "推理模型" },
    { value: "vision", label: "视觉模型" },
    { value: "embedding", label: "向量模型" },
    { value: "rerank", label: "重排模型" },
    { value: "audio", label: "音频模型" },
    { value: "custom", label: "自定义" },
  ]
  function normalizeManualModelType(value: unknown): ManualModelType {
    return manualModelTypes.some((item) => item.value === value) ? value as ManualModelType : "chat"
  }
  function manualModelPreset(type: ManualModelType): Pick<
    ManualModelRow,
    | "toolCall"
    | "temperature"
    | "reasoning"
    | "interleaved"
    | "attachment"
    | "inputText"
    | "inputImage"
    | "inputAudio"
    | "inputVideo"
    | "inputPdf"
    | "outputText"
    | "outputImage"
    | "outputAudio"
    | "outputVideo"
    | "outputPdf"
  > {
    const conversational = !["embedding", "rerank"].includes(type)
    return {
      toolCall: conversational,
      temperature: conversational,
      reasoning: type === "reasoning",
      interleaved: type === "reasoning" ? "reasoning_content" : "off",
      attachment: type === "vision",
      inputText: true,
      inputImage: type === "vision",
      inputAudio: type === "audio",
      inputVideo: false,
      inputPdf: type === "vision",
      outputText: conversational,
      outputImage: false,
      outputAudio: type === "audio",
      outputVideo: false,
      outputPdf: false,
    }
  }
  function enabledModalities(row: ManualModelRow, direction: "input" | "output") {
    const values: string[] = []
    if (direction === "input") {
      if (row.inputText) values.push("text")
      if (row.inputImage) values.push("image")
      if (row.inputAudio) values.push("audio")
      if (row.inputVideo) values.push("video")
      if (row.inputPdf) values.push("pdf")
      return values
    }
    if (row.outputText) values.push("text")
    if (row.outputImage) values.push("image")
    if (row.outputAudio) values.push("audio")
    if (row.outputVideo) values.push("video")
    if (row.outputPdf) values.push("pdf")
    return values
  }
  function normalizeThinkingField(value: unknown, reasoning: boolean): ManualThinkingField {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const field = (value as { field?: unknown }).field
      if (field === "reasoning_content" || field === "reasoning_details") return field
    }
    if (value === "reasoning_content" || value === "reasoning_details") return value
    return reasoning ? "reasoning_content" : "off"
  }
  function modelInterleavedConfig(row: ManualModelRow) {
    if (!row.reasoning || row.interleaved === "off") return undefined
    return { field: row.interleaved }
  }
  function createManualModelRow(patch: Partial<ManualModelRow> = {}): ManualModelRow {
    return {
      key: `model-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      providerID: "intranet",
      providerName: "内网接口",
      baseURL: "",
      apiKey: "",
      enabled: false,
      collapsed: false,
      id: "",
      name: "",
      type: "chat",
      customType: "",
      ...manualModelPreset("chat"),
      context: "128000",
      output: "8192",
      ...patch,
    }
  }
  const [manualModels, setManualModels] = createSignal<ManualModelRow[]>([createManualModelRow({ key: "model-initial" })])
  const [manualDefaultModel, setManualDefaultModel] = createSignal("")
  const [manualSaving, setManualSaving] = createSignal(false)
  const [manualEndpointTesting, setManualEndpointTesting] = createSignal<string | null>(null)
  const [manualEndpointTestResult, setManualEndpointTestResult] = createSignal<Record<string, { ok: boolean; message: string }>>({})
  type ManualEndpointGroup = {
    key: string
    endpoint: ManualModelRow
    rows: ManualModelRow[]
  }
  function manualEndpointKey(row: Pick<ManualModelRow, "key" | "providerID">) {
    return row.providerID.trim() || row.key
  }
  const manualEndpointGroups = createMemo<ManualEndpointGroup[]>(() => {
    const groups = new Map<string, ManualEndpointGroup>()
    for (const row of manualModels()) {
      const key = manualEndpointKey(row)
      const current = groups.get(key)
      if (current) {
        current.rows.push(row)
      } else {
        groups.set(key, { key, endpoint: row, rows: [row] })
      }
    }
    return [...groups.values()]
  })
  const manualModelStats = createMemo(() => {
    let configured = 0
    let chat = 0
    for (const row of manualModels()) {
      const hasID = !!row.id.trim()
      if (hasID) configured += 1
      if (row.enabled && hasID && row.outputText) chat += 1
    }
    return { configured, chat }
  })
  const manualConfiguredModelCount = createMemo(() => manualModelStats().configured)
  const manualEnabledEndpointCount = createMemo(() => manualEndpointGroups().filter((group) => group.endpoint.enabled).length)
  const manualChatModelCount = createMemo(() => manualModelStats().chat)
  const manualDefaultRow = createMemo(() => manualModels().find((row) => row.key === manualDefaultModel()))

  function endpointStatus(group: ManualEndpointGroup) {
    if (!group.endpoint.enabled) {
      return { label: "未启用", color: "var(--text-weak)", detail: "保存后不会出现在聊天页模型选择器中。" }
    }
    if (!group.endpoint.baseURL.trim()) {
      return { label: "缺少接口地址", color: "var(--interactive-critical)", detail: "请填写 OpenAI 兼容接口地址。" }
    }
    if (group.rows.filter((row) => row.id.trim()).length === 0) {
      return { label: "未添加模型", color: "var(--interactive-critical)", detail: "请在该接口下至少添加一个模型 ID。" }
    }
    const chatCount = group.rows.filter((row) => row.id.trim() && row.outputText).length
    if (chatCount === 0) {
      return { label: "无对话模型", color: "var(--interactive-critical)", detail: "该接口没有支持文本输出的模型，不能作为默认聊天模型。" }
    }
    return { label: `${chatCount} 个聊天可用`, color: "var(--icon-success-base)", detail: "保存并启用后会出现在聊天页模型选择器中。" }
  }

  function modelTypeLabel(type: ManualModelType, customType: string) {
    if (type === "custom") return customType.trim() || "自定义"
    return manualModelTypes.find((item) => item.value === type)?.label || type
  }

  createEffect(() => {
    const cfg = appConfig.global as any
    const currentModel = typeof cfg.model === "string" ? cfg.model : ""
    const slash = currentModel.indexOf("/")
    const defaultProviderID = slash > 0 ? currentModel.slice(0, slash) : ""
    const defaultModelID = slash > 0 ? currentModel.slice(slash + 1) : ""
    const enabledProviders = Array.isArray(cfg.enabled_providers) ? cfg.enabled_providers : []
    const disabledProviders = Array.isArray(cfg.disabled_providers) ? cfg.disabled_providers : []
    const managedProviderIDs = new Set([...enabledProviders, ...disabledProviders])
    const providerRows = Object.entries((cfg.provider || {}) as Record<string, any>)
      .filter(([providerID]) => managedProviderIDs.size === 0 || managedProviderIDs.has(providerID))
      .flatMap(([providerID, providerCfg]) => {
        const entries = Object.entries((providerCfg?.models || {}) as Record<string, any>)
        return entries.map(([id, model]) => {
          const rawType = model?.type || model?.category
          const type = typeof rawType === "string" && !manualModelTypes.some((item) => item.value === rawType) ? "custom" : normalizeManualModelType(rawType)
          const input = Array.isArray(model?.modalities?.input) ? model.modalities.input : undefined
          const output = Array.isArray(model?.modalities?.output) ? model.modalities.output : undefined
          const reasoning = typeof model?.reasoning === "boolean" ? model.reasoning : type === "reasoning"
          return createManualModelRow({
            key: `${providerID}:${id}`,
            providerID,
            providerName: providerCfg?.name || providerID,
            baseURL: providerCfg?.options?.baseURL || "",
            apiKey: providerCfg?.options?.apiKey || "",
            enabled: enabledProviders.length > 0 ? enabledProviders.includes(providerID) : !disabledProviders.includes(providerID),
            id,
            name: model?.name || id,
            type,
            customType: type === "custom" || (typeof rawType === "string" && !manualModelTypes.some((item) => item.value === rawType)) ? String(rawType || "") : "",
            toolCall: typeof model?.tool_call === "boolean" ? model.tool_call : !["embedding", "rerank"].includes(type),
            temperature: typeof model?.temperature === "boolean" ? model.temperature : !["embedding", "rerank"].includes(type),
            reasoning,
            interleaved: normalizeThinkingField(model?.interleaved, reasoning),
            attachment: typeof model?.attachment === "boolean" ? model.attachment : type === "vision",
            inputText: input ? input.includes("text") : true,
            inputImage: input ? input.includes("image") : type === "vision",
            inputAudio: input ? input.includes("audio") : type === "audio",
            inputVideo: input ? input.includes("video") : false,
            inputPdf: input ? input.includes("pdf") : type === "vision",
            outputText: output ? output.includes("text") : !["embedding", "rerank"].includes(type),
            outputImage: output ? output.includes("image") : false,
            outputAudio: output ? output.includes("audio") : type === "audio",
            outputVideo: output ? output.includes("video") : false,
            outputPdf: output ? output.includes("pdf") : false,
            context: String(model?.limit?.context || 128000),
            output: String(model?.limit?.output || 8192),
          })
        })
      })
    if (providerRows.length === 0 && defaultProviderID && defaultModelID) {
      setManualModels([createManualModelRow({
        key: `${defaultProviderID}:${defaultModelID}`,
        providerID: defaultProviderID,
        providerName: defaultProviderID,
        id: defaultModelID,
        name: defaultModelID,
        enabled: enabledProviders.length > 0 ? enabledProviders.includes(defaultProviderID) : !disabledProviders.includes(defaultProviderID),
      })])
      setManualDefaultModel(`${defaultProviderID}:${defaultModelID}`)
      return
    }
    if (providerRows.length === 0) return
    setManualModels(providerRows)
    setManualDefaultModel(defaultProviderID && defaultModelID && providerRows.some((row) => row.enabled && row.key === `${defaultProviderID}:${defaultModelID}`)
      ? `${defaultProviderID}:${defaultModelID}`
      : providerRows.find((row) => row.enabled && row.outputText)?.key || ""
    )
  })

  function addManualModel() {
    const nextIndex = manualModels().length + 1
    setManualModels((items) => [...items, createManualModelRow({
      providerID: nextIndex === 1 ? "intranet" : `intranet-${nextIndex}`,
      providerName: nextIndex === 1 ? "内网接口" : `内网接口 ${nextIndex}`,
    })])
  }

  function addManualModelForEndpoint(row: ManualModelRow) {
    setManualModels((items) => [...items, createManualModelRow({
      providerID: row.providerID,
      providerName: row.providerName,
      baseURL: row.baseURL,
      apiKey: row.apiKey,
      enabled: row.enabled,
      collapsed: false,
    })])
  }

  function updateManualEndpoint(groupKey: string, patch: Partial<Pick<ManualModelRow, "providerID" | "providerName" | "baseURL" | "apiKey">>) {
    setManualModels((items) => items.map((item) => manualEndpointKey(item) === groupKey ? { ...item, ...patch } : item))
  }

  function updateManualModel(key: string, patch: Partial<ManualModelRow>) {
    setManualModels((items) => items.map((item) => item.key === key ? { ...item, ...patch } : item))
  }

  function toggleManualModelCollapsed(key: string) {
    setManualModels((items) => items.map((item) => item.key === key ? { ...item, collapsed: !item.collapsed } : item))
  }

  function updateManualEndpointEnabled(row: ManualModelRow, enabled: boolean) {
    const endpointKey = manualEndpointKey(row)
    setManualModels((items) => items.map((item) => manualEndpointKey(item) === endpointKey ? { ...item, enabled } : item))
    const endpointRows = manualModels().filter((item) => manualEndpointKey(item) === endpointKey)
    const preferred = endpointRows.find((item) => item.outputText)
    if (enabled && preferred && !manualModels().some((item) => item.enabled && item.outputText && manualDefaultModel() === item.key)) {
      setManualDefaultModel(preferred.key)
    }
    if (!enabled && endpointRows.some((item) => manualDefaultModel() === item.key)) {
      setManualDefaultModel("")
    }
  }

  async function testManualEndpoint(group: ManualEndpointGroup) {
    const endpoint = group.endpoint
    const testKey = group.key
    const baseURL = endpoint.baseURL.trim().replace(/\/+$/, "")
    const apiKeyValue = endpoint.apiKey.trim()
    const configuredModelIDs = group.rows.map((row) => row.id.trim()).filter(Boolean)
    if (!baseURL) {
      setManualEndpointTestResult((prev) => ({ ...prev, [testKey]: { ok: false, message: "请先填写接口地址。" } }))
      return
    }
    setManualEndpointTesting(testKey)
    setManualEndpointTestResult((prev) => {
      const next = { ...prev }
      delete next[testKey]
      return next
    })
    const controller = new AbortController()
    const timeoutID = window.setTimeout(() => controller.abort(), 10000)
    try {
      const headers: Record<string, string> = { Accept: "application/json" }
      if (apiKeyValue) headers.Authorization = `Bearer ${apiKeyValue}`
      const res = await fetch(`${baseURL}/models`, {
        method: "GET",
        headers,
        signal: controller.signal,
      })
      const text = await res.text()
      if (!res.ok) {
        setManualEndpointTestResult((prev) => ({
          ...prev,
          [testKey]: { ok: false, message: `/models 返回 ${res.status}：${text.slice(0, 120) || res.statusText}` },
        }))
        return
      }
      let ids: string[] = []
      try {
        const json = JSON.parse(text)
        const data = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : []
        ids = data.map((item: unknown) => {
          if (typeof item === "string") return item
          if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") return (item as { id: string }).id
          return ""
        }).filter(Boolean)
      } catch (_) {
        ids = []
      }
      const missing = configuredModelIDs.filter((id) => ids.length > 0 && !ids.includes(id))
      const message = ids.length === 0
        ? "连接成功，但没有解析到模型列表；如果该接口不支持 /models，可以直接保存后在聊天页验证。"
        : missing.length > 0
          ? `连接成功，发现 ${ids.length} 个模型；配置中未在 /models 返回值里找到：${missing.join(", ")}。`
          : `连接成功，发现 ${ids.length} 个模型。`
      setManualEndpointTestResult((prev) => ({ ...prev, [testKey]: { ok: missing.length === 0, message } }))
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === "AbortError"
      setManualEndpointTestResult((prev) => ({
        ...prev,
        [testKey]: {
          ok: false,
          message: aborted
            ? "测试超时，请检查接口地址或内网连通性。"
            : "浏览器无法直连该接口，可能是网络或 CORS 限制；可以保存后通过 OpenCode 后端实际调用验证。",
        },
      }))
    } finally {
      window.clearTimeout(timeoutID)
      setManualEndpointTesting(null)
    }
  }

  function removeManualModel(key: string) {
    setManualModels((items) => {
      const next = items.filter((item) => item.key !== key)
      const removed = items.find((item) => item.key === key)
      if (removed?.key && manualDefaultModel() === removed.key) {
        setManualDefaultModel(next.find((item) => item.outputText)?.key || "")
      }
      return next
    })
  }

  function removeManualEndpoint(groupKey: string) {
    setManualModels((items) => {
      const removed = items.filter((item) => manualEndpointKey(item) === groupKey)
      const removedKeys = new Set(removed.map((item) => item.key))
      const next = items.filter((item) => !removedKeys.has(item.key))
      if (removedKeys.has(manualDefaultModel())) {
        setManualDefaultModel(next.find((item) => item.outputText)?.key || "")
      }
      return next.length > 0 ? next : [createManualModelRow({ key: "model-initial" })]
    })
  }

  async function saveManualModelConfig(event?: Event) {
    event?.preventDefault()
    const rows = manualModels()
      .map((row) => ({
        ...row,
        providerID: row.providerID.trim(),
        providerName: row.providerName.trim(),
        baseURL: row.baseURL.trim(),
        apiKey: row.apiKey.trim(),
        id: row.id.trim(),
        name: row.name.trim(),
        context: row.context.trim(),
        output: row.output.trim(),
      }))
      .filter((row) => row.id)
    if (rows.length === 0) {
      setError("请至少添加一个模型。")
      return
    }
    const missingEndpoint = rows.find((row) => !row.providerID || !row.baseURL)
    if (missingEndpoint) {
      setError(`模型 ${missingEndpoint.id} 缺少配置 ID 或接口地址。`)
      return
    }
    const endpointByProvider = new Map<string, { endpointKey: string; name: string }>()
    for (const row of rows) {
      const endpointKey = `${row.baseURL}\n${row.apiKey}`
      const known = endpointByProvider.get(row.providerID)
      if (!known) {
        endpointByProvider.set(row.providerID, { endpointKey, name: row.providerName || row.providerID })
        continue
      }
      if (known.endpointKey !== endpointKey) {
        setError(`配置 ID ${row.providerID} 对应了多个不同接口地址或 API Key。一个配置 ID 就是一张接口卡片；同接口的多个模型请放在同一卡片下，不同接口请使用不同配置 ID。`)
        return
      }
      row.providerName = known.name
    }
    const duplicated = rows.find((row, index) => rows.findIndex((item) => item.providerID === row.providerID && item.id === row.id) !== index)
    if (duplicated) {
      setError(`同一接口下模型 ID 重复：${duplicated.providerID}/${duplicated.id}`)
      return
    }
    const enabledRows = rows.filter((row) => row.enabled)
    const defaultableRows = enabledRows.filter((row) => row.outputText)
    if (enabledRows.length > 0 && defaultableRows.length === 0) {
      setError("已启用的接口中，请至少保留一个支持文本输出的模型作为默认对话模型。")
      return
    }
    const resolvedDefaultRow = defaultableRows.length > 0 && manualDefaultModel().trim() && defaultableRows.some((row) => row.key === manualDefaultModel().trim())
      ? defaultableRows.find((row) => row.key === manualDefaultModel().trim())!
      : defaultableRows[0] || rows.find((row) => row.outputText) || rows[0]
    setManualSaving(true)
    setError(null)
    setSuccess(null)
    const providerGroups = new Map<string, {
      name: string
      baseURL: string
      apiKey: string
      enabled: boolean
      models: Record<string, unknown>
    }>()
    for (const row of rows) {
      const contextLimit = Number.parseInt(row.context, 10)
      const outputLimit = Number.parseInt(row.output, 10)
      const group = providerGroups.get(row.providerID) || {
        name: row.providerName || row.providerID,
        baseURL: row.baseURL,
        apiKey: row.apiKey,
        enabled: row.enabled,
        models: {},
      }
      group.enabled = group.enabled || row.enabled
      group.models[row.id] = {
        id: row.id,
        name: row.name || row.id,
        type: row.type === "custom" ? row.customType.trim() || "custom" : row.type,
        category: row.type === "custom" ? row.customType.trim() || "custom" : row.type,
        tool_call: row.toolCall,
        temperature: row.temperature,
        reasoning: row.reasoning,
        interleaved: modelInterleavedConfig(row),
        attachment: row.attachment,
        modalities: {
          input: enabledModalities(row, "input"),
          output: enabledModalities(row, "output"),
        },
        limit: {
          context: Number.isFinite(contextLimit) && contextLimit > 0 ? contextLimit : 128000,
          output: Number.isFinite(outputLimit) && outputLimit > 0 ? outputLimit : 8192,
        },
      }
      providerGroups.set(row.providerID, group)
    }
    const configuredProviders = Object.fromEntries([...providerGroups.entries()].map(([id, group]) => [id, {
      npm: "@ai-sdk/openai-compatible",
      name: group.name,
      options: {
        baseURL: group.baseURL,
        apiKey: group.apiKey,
      },
      models: group.models,
    }]))
    const nextProvider = configuredProviders
    const configuredProviderIDs = [...providerGroups.keys()]
    const enabledProviderIDs = [...providerGroups.entries()]
      .filter(([, group]) => group.enabled)
      .map(([id]) => id)
    const disabledProviderIDs = configuredProviderIDs.filter((id) => !enabledProviderIDs.includes(id))
    const saved = await appConfig.updateGlobal({
      provider: nextProvider as any,
      model: defaultableRows.length > 0 ? `${resolvedDefaultRow.providerID}/${resolvedDefaultRow.id}` : ((appConfig.global as any).model || `${resolvedDefaultRow.providerID}/${resolvedDefaultRow.id}`),
      enabled_providers: enabledProviderIDs,
      disabled_providers: disabledProviderIDs,
    } as Config)
    setManualSaving(false)
    if (!saved) {
      setError("保存模型配置失败，请检查服务状态后重试。")
      return
    }
    await client.instance.dispose().catch(() => {})
    await appConfig.refresh()
    setManualDefaultModel(resolvedDefaultRow.key)
    setSuccess(enabledProviderIDs.length > 0
      ? `已保存 ${providerGroups.size} 个接口、${rows.length} 个模型，已启用 ${enabledProviderIDs.length} 个接口，默认模型为 ${resolvedDefaultRow.providerID}/${resolvedDefaultRow.id}。`
      : `已保存 ${providerGroups.size} 个接口、${rows.length} 个模型。当前没有启用的接口。`
    )
    await providers.refetch()
  }

  // Instructions state
  const basePath = useBasePath()
  const [instructionPaths, setInstructionPaths] = createSignal<string[]>([])
  const [instructionContents, setInstructionContents] = createSignal<Record<string, { content: string; exists: boolean }>>({})
  const [instructionEdits, setInstructionEdits] = createSignal<Record<string, string>>({})
  const [instructionLoading, setInstructionLoading] = createSignal(false)
  const [instructionSaving, setInstructionSaving] = createSignal<string | null>(null)
  const [instructionSaved, setInstructionSaved] = createSignal<string | null>(null)
  const [instructionError, setInstructionError] = createSignal<string | null>(null)
  const [instructionCreating, setInstructionCreating] = createSignal(false)
  const [instructionLoaded, setInstructionLoaded] = createSignal(false)

  // OAuth state
  const [oauthPending, setOauthPending] = createSignal<{
    providerID: string
    providerName: string
    methodIndex: number
    method: "auto" | "code"
    instructions: string
    code: string // Extracted code from instructions (e.g., "XXXX-YYYY")
  } | null>(null)
  const [oauthCode, setOauthCode] = createSignal("")
  const [codeCopied, setCodeCopied] = createSignal(false)

  // Git SSH Key state - read-only, display all existing keys
  interface SshKey {
    name: string // e.g. "id_ed25519"
    content: string // public key content
  }
  const [sshKeys, setSshKeys] = createSignal<SshKey[]>([])
  const [sshKeyLoading, setSshKeyLoading] = createSignal(false)
  const [sshKeyError, setSshKeyError] = createSignal<string | null>(null)
  const [sshKeyCopied, setSshKeyCopied] = createSignal<string | null>(null) // tracks which key was copied
  const [sshCommandCopied, setSshCommandCopied] = createSignal(false)
  const [sshKeyLoaded, setSshKeyLoaded] = createSignal(false)

  // Get auth methods for selected provider
  const selectedProviderAuthMethods = createMemo(() => {
    const id = selectedProvider()
    if (!id) return []
    return providers.authMethods[id] || []
  })

  // Popular providers shown first
  const popularProviders = ["opencode", "anthropic", "github-copilot", "openai", "google", "openrouter"]

  // Filtered and sorted providers for display
  const filteredProviders = createMemo(() => {
    const search = providerSearch().toLowerCase().trim()
    const unconnected = providers.providers.filter((p) => !providers.connected.includes(p.id))

    // Filter by search
    const filtered = search
      ? unconnected.filter((p) => p.name.toLowerCase().includes(search) || p.id.toLowerCase().includes(search))
      : unconnected

    // Sort: popular first, then alphabetically
    return filtered.sort((a, b) => {
      const aPopular = popularProviders.indexOf(a.id)
      const bPopular = popularProviders.indexOf(b.id)
      if (aPopular >= 0 && bPopular >= 0) return aPopular - bPopular
      if (aPopular >= 0) return -1
      if (bPopular >= 0) return 1
      return a.name.localeCompare(b.name)
    })
  })

  // Load SSH key when Git tab is first accessed
  function onTabChange(tabId: string) {
    setActiveTab(tabId)
    // Persist tab in URL hash for refresh persistence
    window.history.replaceState(null, "", `#${tabId}`)
    if (tabId === "git" && !sshKeyLoaded()) {
      setSshKeyLoaded(true)
      loadSshKey()
    }
    if (tabId === "instructions" && directory && !instructionLoaded()) {
      setInstructionLoaded(true)
      loadInstructions()
    }
  }

  // Load SSH key on mount if starting on git tab
  onMount(() => {
    if (activeTab() === "git" && !sshKeyLoaded()) {
      setSshKeyLoaded(true)
      loadSshKey()
    }
    if (activeTab() === "instructions" && directory && !instructionLoaded()) {
      setInstructionLoaded(true)
      loadInstructions()
    }
  })

  async function runPtyCommand(command: string, timeout = 5000): Promise<string> {
    console.log("[runPtyCommand] Starting with command:", command)
    try {
      // Create PTY that directly runs the command via sh -c
      // Add a sleep at the end to give us time to connect and read the output
      // The sleep keeps the process alive until we've read all data
      // cd to $HOME first to ensure we're in a valid directory for SSH operations
      const marker = `__DONE_${Date.now()}__`
      const fullCommand = `cd ~ && ${command}; echo "${marker}"; sleep 2`

      // Use global client (no directory header) to avoid project context issues
      // Use /usr/bin/env sh instead of /bin/sh to avoid the PTY code
      // appending -l flag which breaks -c execution
      // Use /tmp as cwd - it always exists and is writable
      const ptyRes = await global.pty.create({
        command: "/usr/bin/env",
        args: ["sh", "-c", fullCommand],
        cwd: "/tmp",
      })

      console.log("[runPtyCommand] PTY create response:", ptyRes)

      if (!ptyRes.data?.id) {
        console.error("[runPtyCommand] Failed to create PTY:", ptyRes)
        return ""
      }

      const ptyId = ptyRes.data.id
      const wsUrl = url.replace(/^http/, "ws") + `/pty/${ptyId}/connect`
      console.log("[runPtyCommand] Connecting to:", wsUrl)

      const output = await new Promise<string>((resolve) => {
        let data = ""
        const ws = new WebSocket(wsUrl)

        const timeoutId = setTimeout(() => {
          console.log("[runPtyCommand] Timeout reached. Data collected:", data)
          ws.close()
          resolve(data)
        }, timeout)

        ws.addEventListener("open", () => {
          console.log("[runPtyCommand] WebSocket connected")
        })

        ws.addEventListener("message", async (event) => {
          const text = event.data instanceof Blob ? await event.data.text() : String(event.data)
          console.log("[runPtyCommand] Received message:", text)
          data += text

          // Check if we got the completion marker
          if (data.includes(marker)) {
            console.log("[runPtyCommand] Marker found, closing")
            clearTimeout(timeoutId)
            ws.close()
            resolve(data)
          }
        })

        ws.addEventListener("close", () => {
          console.log("[runPtyCommand] WebSocket closed, total output length:", data.length)
          clearTimeout(timeoutId)
          resolve(data)
        })

        ws.addEventListener("error", (e) => {
          console.error("[runPtyCommand] WebSocket error:", e)
          clearTimeout(timeoutId)
          resolve(data)
        })
      })

      console.log("[runPtyCommand] Final output:", output)
      await global.pty.remove({ ptyID: ptyId }).catch(() => {})
      return output
    } catch (e) {
      console.error("[runPtyCommand] Error:", e)
      return ""
    }
  }

  // Strip ANSI escape codes and PTY protocol artifacts from terminal output
  function stripTerminalArtifacts(str: string): string {
    // eslint-disable-next-line no-control-regex
    return str
      .replace(/\x1b\[[0-9;]*[a-zA-Z]|\x1b\][^\x07]*\x07|\x1b\[\?[0-9;]*[a-zA-Z]/g, "") // ANSI codes
      .replace(/[\x00-\x1f\uFFFD]*\{"cursor":\d+\}/g, "") // PTY cursor position JSON with any leading control chars
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "") // Remove remaining control characters (except \t \n \r)
  }

  // Load SSH keys - read-only, find all .pub files in ~/.ssh/
  async function loadSshKey() {
    setSshKeyLoading(true)
    setSshKeyError(null)
    console.log("[loadSshKey] Starting")
    try {
      // List all .pub files in ~/.ssh/
      const lsOutput = await runPtyCommand(`ls -1 ~/.ssh/*.pub 2>/dev/null`)
      const cleanLsOutput = stripTerminalArtifacts(lsOutput)

      // Extract filenames from ls output
      const pubFiles = cleanLsOutput
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.endsWith(".pub") && !line.includes("*"))

      console.log("[loadSshKey] Found .pub files:", pubFiles)

      const foundKeys: SshKey[] = []

      for (const pubFile of pubFiles) {
        const content = await runPtyCommand(`cat "${pubFile}" 2>/dev/null`)
        const cleanContent = stripTerminalArtifacts(content)
        const keyContent = cleanContent
          .split("\n")
          .find((line) => {
            const trimmed = line.trim()
            return trimmed.startsWith("ssh-") || trimmed.startsWith("ecdsa-")
          })
          ?.trim()

        if (keyContent) {
          // Extract just the filename without path and .pub extension
          const keyName =
            pubFile
              .split("/")
              .pop()
              ?.replace(/\.pub$/, "") || pubFile
          console.log("[loadSshKey] Found key:", keyName)
          foundKeys.push({ name: keyName, content: keyContent })
        }
      }

      // Sort keys: standard names first, then alphabetically
      const standardOrder = ["id_ed25519", "id_ecdsa", "id_rsa", "id_dsa"]
      foundKeys.sort((a, b) => {
        const aIdx = standardOrder.indexOf(a.name)
        const bIdx = standardOrder.indexOf(b.name)
        if (aIdx >= 0 && bIdx >= 0) return aIdx - bIdx
        if (aIdx >= 0) return -1
        if (bIdx >= 0) return 1
        return a.name.localeCompare(b.name)
      })

      console.log("[loadSshKey] Total keys found:", foundKeys.length)
      setSshKeys(foundKeys)
    } catch (e) {
      console.error("[loadSshKey] Failed to load SSH keys:", e)
      setSshKeyError("检查 SSH 密钥失败")
    } finally {
      setSshKeyLoading(false)
    }
  }

  async function copySshKey(keyName: string, keyContent: string) {
    try {
      await navigator.clipboard.writeText(keyContent)
      setSshKeyCopied(keyName)
      setTimeout(() => setSshKeyCopied(null), 2000)
    } catch (e) {
      console.error("Failed to copy:", e)
    }
  }

  async function copySshCommand() {
    const cmd = "ssh-keygen -t ed25519"
    try {
      await navigator.clipboard.writeText(cmd)
      setSshCommandCopied(true)
      setTimeout(() => setSshCommandCopied(false), 2000)
    } catch (e) {
      console.error("Failed to copy:", e)
    }
  }

  async function loadInstructions() {
    setInstructionLoading(true)
    setInstructionError(null)
    const configRes = await client.config.get().catch(() => null)
    const cfg = configRes?.data as Config | undefined
    const paths = cfg?.instructions ?? []
    setInstructionPaths(paths)

    const contents: Record<string, { content: string; exists: boolean }> = {}
    for (const p of paths) {
      const fileRes = await client.file.read({ path: p, directory }).catch(() => null)
      const data = fileRes?.data as { content?: string } | undefined
      if (data?.content !== undefined) {
        contents[p] = { content: data.content, exists: true }
      } else {
        contents[p] = { content: "", exists: false }
      }
    }
    setInstructionContents(contents)
    setInstructionEdits({})
    setInstructionLoading(false)
  }

  const editableInstructionPaths = createMemo(() =>
    instructionPaths().filter((path) => !path.endsWith("/AGENTSERVER_SKILLS.md") && path !== "AGENTSERVER_SKILLS.md")
  )

  function instructionTitle(path: string) {
    if (path.endsWith("/TEACHING_MEMORY.md") || path === "TEACHING_MEMORY.md") return "长期记忆"
    if (path.endsWith("/LAST_CLASS.md") || path === "LAST_CLASS.md") return "上次交接"
    if (path === "AGENTS.md") return "项目规则"
    const name = path.split("/").pop() || path
    return name.replace(/\.md$/i, "")
  }

  function instructionDescription(path: string) {
    if (path.endsWith("/TEACHING_MEMORY.md") || path === "TEACHING_MEMORY.md") return "记录项目背景、偏好、约定和长期需要记住的信息。"
    if (path.endsWith("/LAST_CLASS.md") || path === "LAST_CLASS.md") return "记录上次会话进度、未完成事项和下一步。"
    if (path === "AGENTS.md") return "写给 AI 的项目规则、技术栈、命令和注意事项。"
    return "会自动加入当前项目的新会话上下文。"
  }

  async function saveInstruction(path: string) {
    const edits = instructionEdits()
    const content = edits[path]
    if (content === undefined) return

    // Build absolute path if relative
    const absolute = path.startsWith("/") ? path : (directory ? `${directory.replace(/\/$/, "")}/${path}` : path)

    setInstructionSaving(path)
    setInstructionError(null)
    const ok = await writeFile(basePath.serverUrl, absolute, content)
    setInstructionSaving(null)
    if (!ok) {
      setInstructionError(`Failed to save ${path}`)
      return
    }
    // Update stored content
    setInstructionContents((prev) => ({ ...prev, [path]: { content, exists: true } }))
    setInstructionEdits((prev) => {
      const next = { ...prev }
      delete next[path]
      return next
    })
    setInstructionSaved(path)
    setTimeout(() => setInstructionSaved(null), 2000)
  }

  async function createInstructionsFile() {
    if (!directory) return
    setInstructionCreating(true)
    setInstructionError(null)

    const template = `# 项目记忆

这些内容会自动加入当前项目的新会话。

## 项目背景

在这里记录项目目标、技术栈、目录结构和重要约束。

## 开发约定

在这里记录命令、代码风格、测试方式和不要触碰的内容。

## 下一步

在这里记录下次会话应该优先继续做什么。
`
    const agentsPath = `${directory.replace(/\/$/, "")}/AGENTS.md`

    // Check if AGENTS.md already exists before writing to avoid overwriting user content
    const existingAgents = await client.file.read({ path: "AGENTS.md", directory }).catch(() => null)
    const agentsData = existingAgents?.data as { content?: string } | undefined
    if (!agentsData?.content) {
      // File doesn't exist — write the template
      const ok = await writeFile(basePath.serverUrl, agentsPath, template)
      if (!ok) {
      setInstructionError("创建 AGENTS.md 失败")
        setInstructionCreating(false)
        return
      }
    }

    // Update config via backend API so the change is immediately visible
    const configRes = await client.config.get().catch(() => null)
    if (!configRes?.data) {
      setInstructionError("获取项目配置失败")
      setInstructionCreating(false)
      return
    }
    const cfg = configRes.data as Config
    const existingInstructions = cfg.instructions ?? []
    const hasAgents = existingInstructions.includes("AGENTS.md")
    if (!hasAgents) {
      const instructions = [...existingInstructions, "AGENTS.md"]
      const updateRes = await client.config.update({ config: { instructions } }).catch(() => null)
      if (!updateRes?.data) {
        setInstructionError("更新项目说明失败，请重试。")
        setInstructionCreating(false)
        return
      }
    }

    setInstructionCreating(false)
    // Reload instructions
    await loadInstructions()
  }

  async function handleConnect(e: SubmitEvent) {
    e.preventDefault()
    const providerID = selectedProvider()
    const key = apiKey().trim()

    if (!providerID || !key) return

    setConnecting(true)
    setError(null)
    setSuccess(null)

    const ok = await providers.connectProvider(providerID, key)

    setConnecting(false)

    if (ok) {
      setSuccess(`Connected to ${providerID}!`)
      setApiKey("")
      setSelectedProvider(null)
    } else {
      setError("连接失败，请检查你的 API Key。")
    }
  }

  async function handleOAuthStart(providerID: string, methodIndex: number) {
    setError(null)
    setSuccess(null)

    const result = await providers.startOAuth(providerID, methodIndex)

    if (result) {
      // Extract code from instructions (e.g., "Enter code: XXXX-YYYY" -> "XXXX-YYYY")
      const codeMatch = result.instructions.match(/:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/i)
      const code = codeMatch ? codeMatch[1] : ""

      const providerName = getProviderDisplayName(providerID)

      if (result.method === "code") {
        // User needs to enter a code manually
        setOauthPending({
          providerID,
          providerName,
          methodIndex,
          method: "code",
          instructions: result.instructions,
          code,
        })
        // Open the authorization URL
        window.open(result.url, "_blank")
      } else {
        // Auto method (device flow) - show code immediately, then start polling
        setOauthPending({
          providerID,
          providerName,
          methodIndex,
          method: "auto",
          instructions: result.instructions,
          code,
        })

        // Open the authorization URL
        window.open(result.url, "_blank")

        // Start the callback immediately - it will poll until user authorizes
        // This call blocks until authorization succeeds or fails
        console.log("[OAuth] Starting auto callback for", providerID, "with code:", code)
        setConnecting(true)
        const ok = await providers.completeOAuth(providerID, methodIndex)
        console.log("[OAuth] Callback result:", ok)
        setConnecting(false)

        if (ok) {
          setSuccess(`Connected to ${providerName}!`)
          setOauthPending(null)
          setSelectedProvider(null)
          setProviderSearch("")
        } else {
          setError("认证失败或已取消，请重试。")
          setOauthPending(null)
        }
      }
    } else {
      setError("启动认证失败。")
    }
  }

  async function handleOAuthComplete() {
    const pending = oauthPending()
    if (!pending) return

    setConnecting(true)
    setError(null)

    const code = pending.method === "code" ? oauthCode().trim() : undefined
    const ok = await providers.completeOAuth(pending.providerID, pending.methodIndex, code)

    setConnecting(false)

    if (ok) {
      setSuccess(`Connected to ${pending.providerName}!`)
      setOauthPending(null)
      setOauthCode("")
      setSelectedProvider(null)
      setProviderSearch("")
    } else {
      setError("完成认证失败，请重试。")
    }
  }

  function cancelOAuth() {
    setOauthPending(null)
    setOauthCode("")
    setCodeCopied(false)
    setConnecting(false)
  }

  async function copyCode() {
    const pending = oauthPending()
    if (!pending?.code) return
    try {
      await navigator.clipboard.writeText(pending.code)
      setCodeCopied(true)
      setTimeout(() => setCodeCopied(false), 2000)
    } catch (e) {
      console.error("Failed to copy code:", e)
    }
  }

  function getProviderDisplayName(id: string): string {
    const provider = providers.providers.find((p) => p.id === id)
    return provider?.name ?? id
  }

  async function confirmMcpDelete() {
    const name = mcpToDelete()
    if (!name) return
    setMcpToDelete(null)
    setMcpDeleting(name)
    try {
      await mcp.remove(name)
    } catch (e) {
      console.error("[Settings] Failed to remove MCP server:", e)
    } finally {
      setMcpDeleting(null)
    }
  }

  function openAddPromptDialog() {
    if (savedPrompts.error()) return
    setPromptSaveError(null)
    setEditingPromptId(null)
    setPromptTitle("")
    setPromptText("")
    setPromptScope(savedPrompts.canUseProjectScope() ? "project" : "global")
    setPromptDialogOpen(true)
  }

  function openEditPromptDialog(id: string) {
    const prompt = savedPrompts.prompts().find((p) => p.id === id)
    if (!prompt) return
    setPromptSaveError(null)
    setEditingPromptId(id)
    setPromptTitle(prompt.title)
    setPromptText(prompt.text)
    setPromptScope(prompt.scope)
    setPromptDialogOpen(true)
  }

  async function savePromptDialog() {
    if (savedPrompts.error()) return
    const title = promptTitle().trim()
    const text = promptText().trim()
    if (!title || !text) return
    setPromptSaveError(null)

    const fail = (msg?: string) => {
      setPromptSaveError(msg || savedPrompts.saveError() || "保存提示词失败，请重试。")
    }

    const editing = editingPromptId()
    if (editing) {
      const existing = savedPrompts.prompts().find((p) => p.id === editing)
      if (existing && (existing.title !== title || existing.text !== text)) {
        const ok = await savedPrompts.update(editing, { title, text })
        if (!ok) {
          fail()
          return
        }
      }
      if (existing && existing.scope !== promptScope()) {
        // Scope changed — move across stores while preserving id/createdAt
        // Update first so text/title changes are retained when moving to
        // a non-active project store.
        const ok = await savedPrompts.move(editing, promptScope())
        if (!ok) {
          fail()
          return
        }
      }
      if (!existing) {
        const ok = await savedPrompts.add(title, text, promptScope())
        if (!ok) {
          fail()
          return
        }
      }
    } else {
      const ok = await savedPrompts.add(title, text, promptScope())
      if (!ok) {
        fail()
        return
      }
    }
    setPromptDialogOpen(false)
    setEditingPromptId(null)
    setPromptTitle("")
    setPromptText("")
  }

  function confirmPromptDelete() {
    if (savedPrompts.error()) return
    setPromptSaveError(null)
    const id = promptToDelete()
    if (!id) return
    savedPrompts.remove(id).then((ok) => {
      if (!ok) {
        setPromptSaveError(savedPrompts.saveError() || "删除提示词失败，请重试。")
        return
      }
      setPromptToDelete(null)
    })
  }

  // Scope badge type for each tab
  type ScopeBadge = "全局" | "项目" | "全局 + 项目" | null

  const tabs = createMemo(() => {
    const base: Array<{ id: string; label: string; icon: () => JSX.Element; scope: ScopeBadge }> = [
      { id: "providers", label: "模型配置", icon: () => <Cpu class="w-4 h-4" />, scope: "全局" },
      { id: "multi-agent", label: "多agent协同", icon: () => <GitBranch class="w-4 h-4" />, scope: directory ? "项目" : "全局" },
      { id: "port-forwarding", label: "端口转发", icon: () => <Globe class="w-4 h-4" />, scope: "项目" },
      { id: "skills", label: "Skills", icon: () => <Wrench class="w-4 h-4" />, scope: directory ? "全局 + 项目" : "全局" },
      { id: "prompts", label: "提示词", icon: () => <BookmarkPlus class="w-4 h-4" />, scope: directory ? "全局 + 项目" : "全局" },
    ]
    // Only show Project Config tab when a project directory is selected
    if (directory) {
      base.push({ id: "config", label: "项目配置", icon: () => <Settings2 class="w-4 h-4" />, scope: "项目" })
    }
    base.push({ id: "appearance", label: "外观", icon: () => <Palette class="w-4 h-4" />, scope: null })
    base.push({ id: "notifications", label: "通知", icon: () => <Bell class="w-4 h-4" />, scope: null })
    return base
  })

  return (
    <div class="h-full flex" style={{ background: "var(--background-stronger)" }}>
      {/* Tabs sidebar */}
      <div
        class="w-56 shrink-0 flex flex-col py-3 px-2"
        style={{
          background: "var(--background-base)",
          "border-right": "1px solid var(--border-base)",
        }}
      >
        <div class="text-xs font-medium uppercase tracking-wide px-3 py-2" style={{ color: "var(--text-weak)" }}>
          设置
        </div>
        {/* Project indicator */}
        <Show when={directory}>
          <div
            class="mx-2 mb-2 px-2 py-1.5 rounded-md text-xs truncate"
            style={{
              background: "var(--surface-inset)",
              color: "var(--text-weak)",
              border: "1px solid var(--border-base)",
            }}
            title={directory}
          >
            <span style={{ color: "var(--text-base)" }}>{directory!.replace(/[\\/]+$/, "").split(/[\\/]/).pop()}</span>
          </div>
        </Show>
        <div class="space-y-0.5">
          <For each={tabs()}>
            {(tab) => (
              <button
                onClick={() => onTabChange(tab.id)}
                class="w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm transition-colors text-left"
                style={{
                  color: activeTab() === tab.id ? "var(--text-interactive-base)" : "var(--text-base)",
                  background: activeTab() === tab.id ? "var(--surface-inset)" : "transparent",
                }}
                onMouseEnter={(e) => {
                  if (activeTab() !== tab.id) e.currentTarget.style.background = "var(--surface-inset)"
                }}
                onMouseLeave={(e) => {
                  if (activeTab() !== tab.id) e.currentTarget.style.background = "transparent"
                }}
              >
                {tab.icon()}
                <span class="flex-1 truncate">{tab.label}</span>
                <Show when={tab.scope}>
                  <span
                    class="text-[10px] px-1 py-0.5 rounded shrink-0"
                    style={{
                      background: "var(--surface-inset)",
                      color: "var(--text-weak)",
                    }}
                  >
                    {tab.scope}
                  </span>
                </Show>
              </button>
            )}
          </For>
        </div>
      </div>

      {/* Content */}
      <div class="flex-1 overflow-y-auto">
        <div class="max-w-4xl p-6 space-y-6">
          {/* Project header banner */}
          <Show when={directory}>
            <div
              class="flex items-center gap-2 px-3 py-2 rounded-md text-xs"
              style={{
                background: "var(--surface-inset)",
                color: "var(--text-weak)",
                border: "1px solid var(--border-base)",
              }}
            >
              <Info class="w-3.5 h-3.5 shrink-0" />
              <span>
                Project: <span style={{ color: "var(--text-base)" }}>{directory}</span>
              </span>
            </div>
          </Show>

          {/* Servers Tab */}
          <Show when={activeTab() === "servers"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  服务器
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  连接多个 OpenCode 服务器。远程服务器会通过本地服务器代理，以避免 CORS 问题。
                </p>
              </header>

              {/* Server list */}
              <div class="space-y-2">
                <For each={serverCtx.servers()}>
                  {(s) => {
                    const isActive = () => s.id === serverCtx.activeServerId()
                    return (
                      <button
                        class="w-full flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors text-left"
                        style={{
                          background: isActive() ? "color-mix(in srgb, var(--interactive-base) 15%, transparent)" : "var(--surface-inset)",
                          border: isActive() ? "1px solid var(--interactive-base)" : "1px solid transparent",
                        }}
                        onClick={() => serverCtx.setActiveServer(s.id)}
                      >
                        <Globe class="w-5 h-5 shrink-0" style={{ color: isActive() ? "var(--interactive-base)" : "var(--icon-weak)" }} />
                        <div class="flex-1 min-w-0">
                          <div class="flex items-center gap-2">
                            <span class="font-medium text-sm truncate" style={{ color: "var(--text-strong)" }}>{s.name}</span>
                            <Show when={isActive()}>
                              <span class="text-xs px-1.5 py-0.5 rounded" style={{ background: "var(--interactive-base)", color: "white" }}>当前使用</span>
                            </Show>
                            <Show when={s.auth.type !== "none"}>
                              <span class="text-xs px-1.5 py-0.5 rounded" style={{ background: "var(--surface-strong)", color: "var(--text-weak)" }}>
                                {s.auth.type === "api-key" ? "API Key" : s.auth.type === "basic" ? "Basic Auth" : ""}
                              </span>
                            </Show>
                          </div>
                          <div class="text-xs truncate mt-0.5" style={{ color: "var(--text-weak)" }}>{s.url}</div>
                        </div>
                      </button>
                    )
                  }}
                </For>
              </div>

              <Button onClick={() => setShowServerDialog(true)} variant="primary">
                <Plus class="w-4 h-4" /> 管理服务器
              </Button>

            </div>
          </Show>

          <ServerDialog open={showServerDialog()} onClose={() => setShowServerDialog(false)} />

          <Show when={activeTab() === "providers"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  模型配置
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  配置内网 OpenAI 兼容接口和默认模型。
                </p>
              </header>

              <form
                onSubmit={saveManualModelConfig}
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div class="px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    内网模型
                  </h2>
                </div>
                <div class="p-4 space-y-4">
                  <Show when={success()}>
                    <div class="p-3 rounded-md text-sm" style={{ background: "var(--surface-inset)", color: "var(--icon-success-base)", border: "1px solid var(--border-base)" }}>
                      {success()}
                    </div>
                  </Show>
                  <Show when={error()}>
                    <div class="p-3 rounded-md text-sm" style={{ background: "var(--surface-inset)", color: "var(--interactive-critical)", border: "1px solid var(--border-base)" }}>
                      {error()}
                    </div>
                  </Show>
                  <Show when={manualEndpointGroups().length > 0 && !manualEndpointGroups().some((group) => group.endpoint.enabled)}>
                    <div class="p-3 rounded-md text-sm" style={{ background: "var(--surface-inset)", color: "var(--text-weak)", border: "1px solid var(--border-base)" }}>
                      当前没有启用的接口。只有勾选“启用接口”并保存后，模型才会出现在聊天页的模型选择器中。
                    </div>
                  </Show>

                  <div class="grid grid-cols-2 md:grid-cols-4 gap-2">
                    <div class="rounded-md px-3 py-2" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
                      <div class="text-[11px]" style={{ color: "var(--text-weak)" }}>接口</div>
                      <div class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>{manualEndpointGroups().length}</div>
                    </div>
                    <div class="rounded-md px-3 py-2" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
                      <div class="text-[11px]" style={{ color: "var(--text-weak)" }}>已启用</div>
                      <div class="text-sm font-medium" style={{ color: manualEnabledEndpointCount() > 0 ? "var(--icon-success-base)" : "var(--text-weak)" }}>{manualEnabledEndpointCount()}</div>
                    </div>
                    <div class="rounded-md px-3 py-2" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
                      <div class="text-[11px]" style={{ color: "var(--text-weak)" }}>已配置模型</div>
                      <div class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>{manualConfiguredModelCount()}</div>
                    </div>
                    <div class="rounded-md px-3 py-2" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
                      <div class="text-[11px]" style={{ color: "var(--text-weak)" }}>聊天可用</div>
                      <div class="text-sm font-medium" style={{ color: manualChatModelCount() > 0 ? "var(--icon-success-base)" : "var(--interactive-critical)" }}>{manualChatModelCount()}</div>
                    </div>
                  </div>

                  <div class="rounded-md px-3 py-2 flex items-start gap-2 text-xs" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-weak)" }}>
                    <Info class="w-4 h-4 shrink-0 mt-0.5" />
                    <div class="min-w-0">
                      <Show
                        when={manualDefaultRow()}
                        fallback={<span>保存前请至少启用一个接口，并选择一个支持文本输出的模型作为默认对话模型。</span>}
                      >
                        {(row) => (
                          <span>
                            当前默认对话模型：<span style={{ color: "var(--text-base)" }}>{row().providerID}/{row().id || "未填写模型 ID"}</span>。
                            保存后聊天页会优先使用这个模型。
                          </span>
                        )}
                      </Show>
                    </div>
                  </div>

                  <div class="space-y-3">
                    <div class="flex items-center justify-between gap-3">
                      <div>
                        <h3 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>模型连接</h3>
                        <p class="text-xs mt-0.5" style={{ color: "var(--text-weak)" }}>
                          一个接口卡片对应一个配置 ID、接口地址和 API Key；同一个接口下可以添加多个模型。
                        </p>
                      </div>
                      <Button type="button" variant="ghost" onClick={addManualModel}>
                        <Plus class="w-4 h-4" /> 添加接口
                      </Button>
                    </div>

                    <Show when={manualModels().length === 0}>
                      <div class="rounded-md p-4 text-sm flex items-center justify-between gap-3" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-weak)" }}>
                        <span>还没有模型。</span>
                        <Button type="button" variant="primary" onClick={addManualModel}>
                          <Plus class="w-4 h-4" /> 添加模型
                        </Button>
                      </div>
                    </Show>

                    <Index each={manualEndpointGroups()}>
                      {(group) => {
                        const status = createMemo(() => endpointStatus(group()))
                        return (
                        <div
                          class="rounded-md p-3 space-y-3"
                          style={{
                            background: "var(--surface-inset)",
                            border: "1px solid var(--border-base)",
                          }}
                        >
                          <div class="flex items-center justify-between gap-3">
                            <button
                              type="button"
                              class="flex items-center gap-2 min-w-0 text-left"
                              onClick={() => toggleManualModelCollapsed(group().endpoint.key)}
                              title={group().endpoint.collapsed ? "展开配置" : "收起配置"}
                            >
                              <Show when={group().endpoint.collapsed} fallback={<ChevronDown class="w-4 h-4 shrink-0" style={{ color: "var(--text-weak)" }} />}>
                                <ChevronRight class="w-4 h-4 shrink-0" style={{ color: "var(--text-weak)" }} />
                              </Show>
                              <div class="min-w-0">
                                <div class="flex items-center gap-2 min-w-0">
                                  <span class="text-sm font-medium truncate" style={{ color: "var(--text-strong)" }}>
                                    {group().endpoint.providerName.trim() || "未命名接口"}
                                  </span>
                                  <span class="text-[11px] px-1.5 py-0.5 rounded" style={{ background: "var(--surface-strong)", color: status().color }}>
                                    {status().label}
                                  </span>
                                  <Show when={group().endpoint.enabled && group().rows.some((item) => manualDefaultModel() === item.key)}>
                                    <span class="text-[11px] px-1.5 py-0.5 rounded" style={{ background: "var(--interactive-base)", color: "white" }}>
                                      默认
                                    </span>
                                  </Show>
                                </div>
                                <div class="text-xs truncate mt-0.5" style={{ color: "var(--text-weak)" }}>
                                  {group().endpoint.providerID || "未设置配置 ID"} / {group().rows.length} 个模型
                                </div>
                                <div class="text-[11px] truncate mt-0.5" style={{ color: status().color }}>
                                  {status().detail}
                                </div>
                              </div>
                            </button>
                            <div class="flex items-center gap-4 shrink-0">
                              <label class="flex items-center gap-2 text-xs" style={{ color: "var(--text-base)" }} onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  checked={group().endpoint.enabled}
                                  onChange={(e) => updateManualEndpointEnabled(group().endpoint, e.currentTarget.checked)}
                                />
                                启用接口
                              </label>
                              <button
                                type="button"
                                class="inline-flex items-center gap-1 text-xs rounded px-2 py-1 transition-colors"
                                style={{ color: "var(--text-base)", background: "var(--background-base)", border: "1px solid var(--border-base)" }}
                                disabled={manualEndpointTesting() === group().key}
                                title="请求接口的 /models，用于检查地址和鉴权是否可用"
                                onClick={() => testManualEndpoint(group())}
                              >
                                <Show when={manualEndpointTesting() === group().key} fallback={<Play class="w-3.5 h-3.5" />}>
                                  <Spinner class="w-3.5 h-3.5" />
                                </Show>
                                测试连接
                              </button>
                              <button
                                type="button"
                                class="inline-flex items-center gap-1 text-xs rounded px-2 py-1 transition-colors"
                                style={{ color: "var(--text-base)", background: "var(--background-base)", border: "1px solid var(--border-base)" }}
                                title="在当前接口下添加另一个模型"
                                onClick={() => addManualModelForEndpoint(group().endpoint)}
                              >
                                <Plus class="w-3.5 h-3.5" />
                                添加模型
                              </button>
                              <button
                                type="button"
                                class="p-1.5 rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                title="删除接口"
                                style={{ color: "var(--text-weak)" }}
                                onClick={() => removeManualEndpoint(group().key)}
                              >
                                <Trash2 class="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <Show when={manualEndpointTestResult()[group().key]}>
                            {(result) => (
                              <div
                                class="text-xs rounded px-2.5 py-2"
                                style={{
                                  background: "var(--background-base)",
                                  border: "1px solid var(--border-base)",
                                  color: result().ok ? "var(--icon-success-base)" : "var(--interactive-critical)",
                                }}
                              >
                                {result().message}
                              </div>
                            )}
                          </Show>

                          <Show when={group().endpoint.collapsed}>
                            <div class="flex flex-wrap gap-1.5">
                              <For each={group().rows}>
                                {(row) => (
                                  <span
                                    class="text-[11px] rounded px-2 py-1"
                                    style={{
                                      background: "var(--background-base)",
                                      border: "1px solid var(--border-base)",
                                      color: row.id.trim() ? "var(--text-base)" : "var(--text-weak)",
                                    }}
                                  >
                                    {row.id.trim() || "未填写模型 ID"}
                                    <Show when={manualDefaultModel() === row.key}> · 默认</Show>
                                  </span>
                                )}
                              </For>
                            </div>
                          </Show>

                          <Show when={!group().endpoint.collapsed}>
                          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <label class="space-y-1.5">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>接口名称</span>
                              <input
                                class="pk-input"
                                value={group().endpoint.providerName}
                                onInput={(e) => updateManualEndpoint(group().key, { providerName: e.currentTarget.value })}
                                placeholder="内网接口"
                              />
                            </label>
                            <label class="space-y-1.5">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>配置 ID</span>
                              <input
                                class="pk-input font-mono text-sm"
                                value={group().endpoint.providerID}
                                onInput={(e) => updateManualEndpoint(group().key, { providerID: e.currentTarget.value })}
                                placeholder="intranet"
                              />
                            </label>
                          </div>

                          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <label class="space-y-1.5">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>接口地址</span>
                              <input
                                class="pk-input font-mono text-sm"
                                value={group().endpoint.baseURL}
                                onInput={(e) => updateManualEndpoint(group().key, { baseURL: e.currentTarget.value })}
                                placeholder="https://open.bigmodel.cn/api/paas/v4"
                              />
                            </label>
                            <label class="space-y-1.5">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>API Key</span>
                              <input
                                class="pk-input font-mono text-sm"
                                type="password"
                                value={group().endpoint.apiKey}
                                onInput={(e) => updateManualEndpoint(group().key, { apiKey: e.currentTarget.value })}
                                placeholder="不需要鉴权时可留空"
                              />
                            </label>
                          </div>

                          <div class="space-y-3">
                            <div class="flex items-center justify-between">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>模型</span>
                              <button type="button" class="inline-flex items-center gap-1 text-xs rounded px-2 py-1" style={{ color: "var(--text-base)", background: "var(--background-base)", border: "1px solid var(--border-base)" }} onClick={() => addManualModelForEndpoint(group().endpoint)}>
                                <Plus class="w-3.5 h-3.5" /> 添加模型
                              </button>
                            </div>
                            <Index each={group().rows}>
                              {(row, index) => (
                                <div class="rounded-md p-3 space-y-3" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
                                  <div class="flex items-start justify-between gap-3">
                                    <div class="min-w-0">
                                      <div class="flex flex-wrap items-center gap-1.5">
                                        <span class="text-sm font-medium truncate max-w-[220px]" style={{ color: "var(--text-strong)" }}>
                                          {row().name.trim() || row().id.trim() || `模型 ${index + 1}`}
                                        </span>
                                        <span class="text-[11px] rounded px-1.5 py-0.5" style={{ background: "var(--surface-inset)", color: "var(--text-weak)" }}>
                                          {modelTypeLabel(row().type, row().customType)}
                                        </span>
                                        <Show when={manualDefaultModel() === row().key}>
                                          <span class="text-[11px] rounded px-1.5 py-0.5" style={{ background: "var(--interactive-base)", color: "white" }}>
                                            默认
                                          </span>
                                        </Show>
                                        <Show when={!row().id.trim()}>
                                          <span class="text-[11px] rounded px-1.5 py-0.5" style={{ background: "var(--surface-inset)", color: "var(--interactive-critical)" }}>
                                            缺少模型 ID
                                          </span>
                                        </Show>
                                        <Show when={row().id.trim() && !row().outputText}>
                                          <span class="text-[11px] rounded px-1.5 py-0.5" style={{ background: "var(--surface-inset)", color: "var(--text-weak)" }}>
                                            不参与对话默认
                                          </span>
                                        </Show>
                                      </div>
                                      <label class="mt-2 flex items-center gap-2 text-xs" style={{ color: "var(--text-base)" }}>
                                        <input type="radio" name="manual-default-model" checked={manualDefaultModel() === row().key} disabled={!group().endpoint.enabled || !row().id.trim() || !row().outputText} onChange={() => group().endpoint.enabled && row().id.trim() && setManualDefaultModel(row().key)} />
                                        设为默认对话模型
                                      </label>
                                    </div>
                                    <button type="button" class="p-1.5 rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed" title="删除模型" disabled={manualModels().length <= 1} style={{ color: "var(--text-weak)" }} onClick={() => removeManualModel(row().key)}>
                                      <Trash2 class="w-4 h-4" />
                                    </button>
                                  </div>
                                  <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <label class="space-y-1.5">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>模型 ID</span>
                              <input
                                class="pk-input font-mono text-sm"
                                value={row().id}
                                onInput={(e) => {
                                  updateManualModel(row().key, { id: e.currentTarget.value })
                                }}
                                placeholder={index === 0 ? "GLM-5.1" : "qwen3-coder"}
                              />
                            </label>
                            <label class="space-y-1.5">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>显示名称</span>
                              <input
                                class="pk-input"
                                value={row().name}
                                onInput={(e) => updateManualModel(row().key, { name: e.currentTarget.value })}
                                placeholder={index === 0 ? "glm5.1" : "Qwen3 Coder"}
                              />
                            </label>
                          </div>

                          <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <label class="space-y-1.5">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>模型类型</span>
                              <select
                                class="pk-input"
                                value={row().type}
                                onChange={(e) => {
                                  const type = normalizeManualModelType(e.currentTarget.value)
                                  const preset = manualModelPreset(type)
                                  updateManualModel(row().key, { type, ...preset })
                                  if (!preset.outputText && manualDefaultModel() === row().key) {
                                    setManualDefaultModel("")
                                  }
                                }}
                              >
                                <For each={manualModelTypes}>
                                  {(type) => <option value={type.value}>{type.label}</option>}
                                </For>
                              </select>
                            </label>
                            <Show when={row().type === "custom"}>
                              <label class="space-y-1.5">
                                <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>自定义类型</span>
                                <input
                                  class="pk-input"
                                  value={row().customType}
                                  onInput={(e) => updateManualModel(row().key, { customType: e.currentTarget.value })}
                                  placeholder="例如 image、tts、classifier"
                                />
                              </label>
                            </Show>
                            <label class="space-y-1.5">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>上下文长度</span>
                              <input
                                class="pk-input font-mono text-sm"
                                inputMode="numeric"
                                value={row().context}
                                onInput={(e) => updateManualModel(row().key, { context: e.currentTarget.value })}
                              />
                            </label>
                            <label class="space-y-1.5">
                              <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>最大输出</span>
                              <input
                                class="pk-input font-mono text-sm"
                                inputMode="numeric"
                                value={row().output}
                                onInput={(e) => updateManualModel(row().key, { output: e.currentTarget.value })}
                              />
                            </label>
                          </div>

                          <details class="rounded-md px-3 py-2" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
                            <summary class="cursor-pointer text-xs font-medium" style={{ color: "var(--text-base)" }}>
                              高级设置
                              <span class="ml-2 font-normal" style={{ color: "var(--text-weak)" }}>
                                仅在模型能力识别不准确时调整
                              </span>
                            </summary>
                            <div class="mt-3 space-y-3">
                              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div class="space-y-2">
                                  <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>模型能力</span>
                                  <div class="grid grid-cols-2 gap-2 text-xs" style={{ color: "var(--text-base)" }}>
                                    <label class="flex items-center gap-2"><input type="checkbox" checked={row().toolCall} onChange={(e) => updateManualModel(row().key, { toolCall: e.currentTarget.checked })} />工具调用</label>
                                    <label class="flex items-center gap-2"><input type="checkbox" checked={row().temperature} onChange={(e) => updateManualModel(row().key, { temperature: e.currentTarget.checked })} />温度参数</label>
                                    <label class="flex items-center gap-2"><input type="checkbox" checked={row().reasoning} onChange={(e) => updateManualModel(row().key, { reasoning: e.currentTarget.checked, interleaved: e.currentTarget.checked ? (row().interleaved === "off" ? "reasoning_content" : row().interleaved) : "off" })} />推理输出</label>
                                    <label class="flex items-center gap-2"><input type="checkbox" checked={row().attachment} onChange={(e) => updateManualModel(row().key, { attachment: e.currentTarget.checked })} />附件输入</label>
                                  </div>
                                  <label class="block space-y-1.5">
                                    <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>Thinking 字段</span>
                                    <select
                                      class="pk-input text-xs"
                                      value={row().interleaved}
                                      disabled={!row().reasoning}
                                      onChange={(e) => updateManualModel(row().key, { interleaved: e.currentTarget.value as ManualThinkingField })}
                                    >
                                      <option value="off">关闭</option>
                                      <option value="reasoning_content">reasoning_content</option>
                                      <option value="reasoning_details">reasoning_details</option>
                                    </select>
                                  </label>
                                </div>
                                <div class="space-y-2">
                                  <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>输入模态</span>
                                  <div class="grid grid-cols-3 gap-2 text-xs" style={{ color: "var(--text-base)" }}>
                                    <label class="flex items-center gap-2"><input type="checkbox" checked={row().inputText} onChange={(e) => updateManualModel(row().key, { inputText: e.currentTarget.checked })} />文本</label>
                                    <label class="flex items-center gap-2"><input type="checkbox" checked={row().inputImage} onChange={(e) => updateManualModel(row().key, { inputImage: e.currentTarget.checked })} />图片</label>
                                    <label class="flex items-center gap-2"><input type="checkbox" checked={row().inputAudio} onChange={(e) => updateManualModel(row().key, { inputAudio: e.currentTarget.checked })} />音频</label>
                                    <label class="flex items-center gap-2"><input type="checkbox" checked={row().inputVideo} onChange={(e) => updateManualModel(row().key, { inputVideo: e.currentTarget.checked })} />视频</label>
                                    <label class="flex items-center gap-2"><input type="checkbox" checked={row().inputPdf} onChange={(e) => updateManualModel(row().key, { inputPdf: e.currentTarget.checked })} />PDF</label>
                                  </div>
                                </div>
                              </div>

                              <div class="space-y-2">
                                <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>输出模态</span>
                                <div class="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs" style={{ color: "var(--text-base)" }}>
                                  <label class="flex items-center gap-2"><input type="checkbox" checked={row().outputText} onChange={(e) => {
                                    updateManualModel(row().key, { outputText: e.currentTarget.checked })
                                    if (!e.currentTarget.checked && manualDefaultModel() === row().key) setManualDefaultModel("")
                                  }} />文本</label>
                                  <label class="flex items-center gap-2"><input type="checkbox" checked={row().outputImage} onChange={(e) => updateManualModel(row().key, { outputImage: e.currentTarget.checked })} />图片</label>
                                  <label class="flex items-center gap-2"><input type="checkbox" checked={row().outputAudio} onChange={(e) => updateManualModel(row().key, { outputAudio: e.currentTarget.checked })} />音频</label>
                                  <label class="flex items-center gap-2"><input type="checkbox" checked={row().outputVideo} onChange={(e) => updateManualModel(row().key, { outputVideo: e.currentTarget.checked })} />视频</label>
                                  <label class="flex items-center gap-2"><input type="checkbox" checked={row().outputPdf} onChange={(e) => updateManualModel(row().key, { outputPdf: e.currentTarget.checked })} />PDF</label>
                                </div>
                              </div>
                            </div>
                          </details>
                                </div>
                              )}
                            </Index>
                          </div>
                          </Show>
                        </div>
                        )
                      }}
                    </Index>
                  </div>

                  <div class="flex items-center justify-end gap-2 pt-2">
                    <Button type="submit" variant="primary" disabled={manualSaving()}>
                      <Show when={manualSaving()} fallback={<Save class="w-4 h-4" />}>
                        <Spinner class="w-4 h-4" />
                      </Show>
                      保存配置
                    </Button>
                  </div>
                </div>
              </form>
            </div>
          </Show>

          {/* Skills Tab */}
          <Show when={activeTab() === "skills"}>
            <UserSkillsSettings />
          </Show>

          <Show when={activeTab() === "multi-agent"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  多agent协同
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  编程页默认启用 Planner、Coder、Reviewer、Tester、Runner 协同流水线。
                </p>
              </header>

              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div class="px-4 py-3 flex items-center justify-between gap-4" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <div>
                    <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                      默认协同模式
                    </h2>
                    <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>
                      开启后进入编程页面会自动使用多 Agent 协同，也可以在输入框或智能体选择弹窗手动切换。
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={multiAgentSettings().enabled}
                    aria-label="默认启用多agent协同"
                    class="relative w-10 h-5 rounded-full transition-colors shrink-0"
                    style={{
                      background: multiAgentSettings().enabled ? "var(--interactive-base)" : "var(--surface-inset)",
                    }}
                    onClick={() => updateMultiAgentConfig({ enabled: !multiAgentSettings().enabled })}
                  >
                    <span
                      class="absolute top-0.5 w-4 h-4 rounded-full transition-all"
                      style={{
                        background: "var(--background-base)",
                        left: multiAgentSettings().enabled ? "calc(100% - 18px)" : "2px",
                      }}
                    />
                  </button>
                </div>

                <div class="p-4 space-y-4">
                  <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div class="rounded-md px-3 py-2" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
                      <div class="text-[11px]" style={{ color: "var(--text-weak)" }}>当前状态</div>
                      <div class="text-sm font-medium" style={{ color: multiAgentSettings().enabled ? "var(--icon-success-base)" : "var(--text-weak)" }}>
                        {multiAgentSettings().enabled ? "已默认开启" : "已关闭"}
                      </div>
                    </div>
                    <div class="rounded-md px-3 py-2" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
                      <div class="text-[11px]" style={{ color: "var(--text-weak)" }}>协同阶段</div>
                      <div class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>5 个</div>
                    </div>
                    <div class="rounded-md px-3 py-2" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
                      <div class="text-[11px]" style={{ color: "var(--text-weak)" }}>Token 保护</div>
                      <div class="text-sm font-medium" style={{ color: multiAgentSettings().autoDisableOnLowTokens ? "var(--icon-success-base)" : "var(--text-weak)" }}>
                        {multiAgentSettings().autoDisableOnLowTokens ? "已开启" : "已关闭"}
                      </div>
                    </div>
                  </div>

                  <div class="rounded-md p-3 space-y-3" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
                    <div class="flex items-center justify-between gap-4">
                      <div>
                        <h3 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>低 token 自动退出</h3>
                        <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>
                          当剩余上下文 token 低于阈值时，系统会停止自动发送后续协同步骤并关闭多 Agent 模式。
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={multiAgentSettings().autoDisableOnLowTokens}
                        aria-label="低 token 自动退出"
                        class="relative w-10 h-5 rounded-full transition-colors shrink-0"
                        style={{
                          background: multiAgentSettings().autoDisableOnLowTokens ? "var(--interactive-base)" : "var(--background-base)",
                        }}
                        onClick={() => updateMultiAgentConfig({ autoDisableOnLowTokens: !multiAgentSettings().autoDisableOnLowTokens })}
                      >
                        <span
                          class="absolute top-0.5 w-4 h-4 rounded-full transition-all"
                          style={{
                            background: "var(--background-base)",
                            left: multiAgentSettings().autoDisableOnLowTokens ? "calc(100% - 18px)" : "2px",
                          }}
                        />
                      </button>
                    </div>

                    <label class="block space-y-1.5">
                      <span class="text-xs font-medium" style={{ color: "var(--text-base)" }}>剩余上下文 token 阈值</span>
                      <input
                        type="number"
                        min="1000"
                        max="200000"
                        step="1000"
                        class="pk-input max-w-xs"
                        value={multiAgentSettings().lowTokenRemainingThreshold}
                        onInput={(e) => updateMultiAgentConfig({ lowTokenRemainingThreshold: Number(e.currentTarget.value) })}
                      />
                    </label>
                  </div>

                  <div class="rounded-md px-3 py-2 flex items-start gap-2 text-xs" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-weak)" }}>
                    <Info class="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      该功能已经按默认配置启用。新消息会先由 Planner 规划，再自动排队执行 Coder、Reviewer、Tester 和 Runner；用户可以在编程页底部或智能体选择弹窗随时手动开始/取消。
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </Show>

          {/* Providers Tab */}
          <Show when={false && activeTab() === "providers"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  提供商
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  连接 AI 提供商以启用对话能力
                </p>
              </header>

              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div class="px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    权限
                  </h2>
                </div>
                <div class="px-4 py-3 flex items-center justify-between gap-4">
                  <div class="flex-1 min-w-0">
                    <h3 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                      自动批准权限
                    </h3>
                    <p class="text-xs mt-0.5" style={{ color: "var(--text-weak)" }}>
                      自动批准当前项目的文件操作权限
                    </p>
                  </div>
                  <button
                    onClick={() => permission?.toggleAutoAccept()}
                    disabled={!directory || !permission}
                    role="switch"
                    aria-checked={autoAcceptEnabled()}
                    aria-label="自动批准权限"
                    class="relative w-10 h-5 rounded-full transition-colors disabled:opacity-50"
                    style={{
                      background: autoAcceptEnabled() ? "var(--interactive-base)" : "var(--surface-inset)",
                    }}
                  >
                    <div
                      class="absolute top-0.5 w-4 h-4 rounded-full transition-all"
                      style={{
                        background: "var(--background-base)",
                        left: autoAcceptEnabled() ? "calc(100% - 18px)" : "2px",
                      }}
                    />
                  </button>
                </div>
              </section>

              {/* Connected Providers */}
              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div class="px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    已连接的提供商
                  </h2>
                </div>
                <div class="p-4">
                  <Show when={providers.loading}>
                    <div class="flex items-center gap-2" style={{ color: "var(--text-weak)" }}>
                      <Spinner class="w-4 h-4" />
                      <span class="text-sm">正在加载已连接的提供商...</span>
                    </div>
                  </Show>

                  <Show when={!providers.loading && providers.connected.length === 0}>
                    <p class="text-sm" style={{ color: "var(--text-weak)" }}>
                      还没有连接任何提供商。
                    </p>
                  </Show>

                  <Show when={!providers.loading && providers.connected.length > 0}>
                    <div class="space-y-2">
                      <For each={providers.connected}>
                        {(providerID) => (
                          <div
                            class="flex items-center justify-between p-3 rounded-md"
                            style={{ background: "var(--surface-inset)" }}
                          >
                            <div class="flex items-center gap-3">
                              <div class="w-6 h-6 rounded flex items-center justify-center" style={{ background: "var(--surface-strong)" }}>
                                <Check class="w-3 h-3" style={{ color: "var(--icon-success-base)" }} />
                              </div>
                              <span class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                                {getProviderDisplayName(providerID)}
                              </span>
                            </div>
                            <span class="text-xs" style={{ color: "var(--text-weak)" }}>
                              已连接
                            </span>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              </section>

              {/* Add Provider */}
              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div class="px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    添加提供商
                  </h2>
                </div>
                <div class="p-4">
                  {/* Success/Error messages at top */}
                  <Show when={success()}>
                    <div
                      class="mb-4 p-3 rounded-md text-sm flex items-center justify-between"
                      style={{
                        background: "var(--surface-inset)",
                        border: "1px solid var(--border-base)",
                        "border-left": "3px solid var(--icon-success-base)",
                        color: "var(--icon-success-base)",
                      }}
                    >
                      <span>{success()}</span>
                      <button onClick={() => setSuccess(null)} class="ml-2">
                        <X class="w-4 h-4" />
                      </button>
                    </div>
                  </Show>

                  <Show when={error()}>
                    <div
                      class="mb-4 p-3 rounded-md text-sm flex items-center justify-between"
                      style={{
                        background: "var(--surface-inset)",
                        border: "1px solid var(--border-base)",
                        "border-left": "3px solid var(--interactive-critical)",
                        color: "var(--interactive-critical)",
                      }}
                    >
                      <span>{error()}</span>
                      <button onClick={() => setError(null)} class="ml-2">
                        <X class="w-4 h-4" />
                      </button>
                    </div>
                  </Show>

                  {/* OAuth Pending - show prominently at top */}
                  <Show when={oauthPending()}>
                    {(pending) => (
                      <div
                        class="mb-4 p-4 rounded-lg"
                        style={{
                          background: "var(--surface-inset)",
                          border: "1px solid var(--border-base)",
                        }}
                      >
                        <div class="flex items-center justify-between mb-3">
                          <span class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                            正在连接 {pending().providerName}
                          </span>
                          <Show when={!connecting()}>
                            <button
                              onClick={cancelOAuth}
                              class="text-xs px-2 py-1 rounded"
                              style={{ color: "var(--text-weak)" }}
                            >
                              取消
                            </button>
                          </Show>
                        </div>

                        {/* Show the code prominently with copy button */}
                        <Show when={pending().code}>
                          <div class="mb-3">
                            <div class="text-xs mb-1" style={{ color: "var(--text-weak)" }}>
                              请在 GitHub 中输入这段代码：
                            </div>
                            <div class="flex items-center gap-2">
                              <code
                                class="text-2xl font-mono font-bold tracking-wider px-4 py-2 rounded"
                                style={{
                                  background: "var(--background-base)",
                                  color: "var(--text-strong)",
                                  border: "1px solid var(--border-base)",
                                }}
                              >
                                {pending().code}
                              </code>
                              <button
                                onClick={copyCode}
                                class="p-2 rounded transition-colors"
                                style={{
                                  background: "var(--background-base)",
                                  border: "1px solid var(--border-base)",
                                  color: codeCopied() ? "var(--icon-success-base)" : "var(--icon-base)",
                                }}
                                title="复制代码"
                              >
                                <Show when={codeCopied()} fallback={<Copy class="w-4 h-4" />}>
                                  <Check class="w-4 h-4" />
                                </Show>
                              </button>
                            </div>
                          </div>
                        </Show>

                        {/* Auto method - show waiting spinner */}
                        <Show when={pending().method === "auto"}>
                          <div class="flex items-center gap-2">
                            <Spinner class="w-4 h-4" />
                            <span class="text-sm" style={{ color: "var(--text-weak)" }}>
                              正在等待授权...
                            </span>
                          </div>
                        </Show>

                        {/* Code method - show input */}
                        <Show when={pending().method === "code"}>
                          <div class="space-y-2">
                            <input
                              type="text"
                              value={oauthCode()}
                              onInput={(e) => setOauthCode(e.currentTarget.value)}
                              placeholder="在此粘贴授权码..."
                              class="w-full px-3 py-2 rounded-md text-sm font-mono"
                              style={{
                                background: "var(--background-base)",
                                border: "1px solid var(--border-base)",
                                color: "var(--text-base)",
                              }}
                            />
                            <button
                              type="button"
                              disabled={connecting() || !oauthCode().trim()}
                              onClick={handleOAuthComplete}
                              class="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors disabled:opacity-50"
                              style={{
                                background: "var(--interactive-base)",
                                color: "white",
                              }}
                            >
                              <Show when={connecting()} fallback="完成认证">
                                <Spinner class="w-4 h-4" />
                                正在验证...
                              </Show>
                            </button>
                          </div>
                        </Show>
                      </div>
                    )}
                  </Show>

                  <form onSubmit={handleConnect} class="space-y-4">
                    {/* Search and Provider Selection */}
                    <Show when={!oauthPending()}>
                      <div>
                        {/* Search input */}
                        <div class="relative mb-3">
                          <Search
                            class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4"
                            style={{ color: "var(--text-weak)" }}
                          />
                          <input
                            type="text"
                            value={providerSearch()}
                            onInput={(e) => setProviderSearch(e.currentTarget.value)}
                            placeholder="搜索提供商..."
                            class="w-full pl-9 pr-8 py-2 rounded-md text-sm"
                            style={{
                              background: "var(--background-base)",
                              border: "1px solid var(--border-base)",
                              color: "var(--text-base)",
                            }}
                          />
                          <Show when={providerSearch()}>
                            <button
                              type="button"
                              onClick={() => setProviderSearch("")}
                              class="absolute right-2 top-1/2 -translate-y-1/2 p-1"
                              style={{ color: "var(--text-weak)" }}
                            >
                              <X class="w-4 h-4" />
                            </button>
                          </Show>
                        </div>

                        {/* Provider grid - max height with scroll */}
                        <div class="grid grid-cols-2 gap-2 max-h-64 overflow-y-auto">
                          <For each={filteredProviders()}>
                            {(provider) => (
                              <button
                                type="button"
                                onClick={() => setSelectedProvider(provider.id)}
                                class="p-3 rounded-md text-left transition-colors"
                                style={{
                                  border:
                                    selectedProvider() === provider.id
                                      ? "1px solid var(--interactive-base)"
                                      : "1px solid var(--border-base)",
                                  background:
                                    selectedProvider() === provider.id ? "var(--surface-inset)" : "transparent",
                                }}
                              >
                                <div class="flex items-center gap-2">
                                  <span class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                                    {provider.name}
                                  </span>
                                  <Show when={provider.id === "opencode"}>
                                    <span
                                      class="text-xs px-1.5 py-0.5 rounded"
                                      style={{
                                        background: "var(--interactive-base)",
                                        color: "white",
                                      }}
                                    >
                                      推荐
                                    </span>
                                  </Show>
                                </div>
                                <div class="text-xs" style={{ color: "var(--text-weak)" }}>
                                  {Object.keys(provider.models).length} 个模型
                                </div>
                              </button>
                            )}
                          </For>
                        </div>

                        <Show when={filteredProviders().length === 0 && providerSearch()}>
                          <p class="text-sm text-center py-4" style={{ color: "var(--text-weak)" }}>
                            没有找到与“{providerSearch()}”匹配的提供商
                          </p>
                        </Show>

                        <Show
                          when={
                            providers.providers.filter((p) => !providers.connected.includes(p.id)).length === 0 &&
                            !providerSearch()
                          }
                        >
                          <p class="text-sm" style={{ color: "var(--text-weak)" }}>
                            所有可用提供商都已连接。
                          </p>
                        </Show>
                      </div>
                    </Show>

                    {/* Auth Methods for Selected Provider */}
                    <Show when={selectedProvider() && !oauthPending()}>
                      <div class="space-y-3">
                        <label class="block text-sm font-medium" style={{ color: "var(--text-base)" }}>
                          连接 {getProviderDisplayName(selectedProvider()!)}
                        </label>

                        {/* Show auth method buttons */}
                        <Show
                          when={selectedProviderAuthMethods().length > 0}
                          fallback={
                            /* Fallback to API key input if no auth methods defined */
                            <div class="space-y-3">
                              <input
                                type="password"
                                value={apiKey()}
                                onInput={(e) => setApiKey(e.currentTarget.value)}
                                placeholder="输入你的 API Key..."
                                class="w-full px-3 py-2 rounded-md text-sm"
                                style={{
                                  background: "var(--background-base)",
                                  border: "1px solid var(--border-base)",
                                  color: "var(--text-base)",
                                }}
                              />
                              <button
                                type="submit"
                                disabled={connecting() || !apiKey().trim()}
                                class="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors disabled:opacity-50"
                                style={{
                                  background: "var(--interactive-base)",
                                  color: "white",
                                }}
                              >
                                <Show when={connecting()} fallback="使用 API Key 连接">
                                  <Spinner class="w-4 h-4" />
                                  连接中...
                                </Show>
                              </button>
                            </div>
                          }
                        >
                          <div class="space-y-2">
                            <For each={selectedProviderAuthMethods()}>
                              {(method, index) => (
                                <Show
                                  when={method.type === "oauth"}
                                  fallback={
                                    /* API key method */
                                    <div class="space-y-2">
                                      <div
                                        class="flex items-center gap-2 text-xs"
                                        style={{ color: "var(--text-weak)" }}
                                      >
                                        <Key class="w-3 h-3" />
                                        <span>{method.label}</span>
                                      </div>
                                      <input
                                        type="password"
                                        value={apiKey()}
                                        onInput={(e) => setApiKey(e.currentTarget.value)}
                                        placeholder="输入你的 API Key..."
                                        class="w-full px-3 py-2 rounded-md text-sm"
                                        style={{
                                          background: "var(--background-base)",
                                          border: "1px solid var(--border-base)",
                                          color: "var(--text-base)",
                                        }}
                                      />
                                      <button
                                        type="submit"
                                        disabled={connecting() || !apiKey().trim()}
                                        class="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors disabled:opacity-50"
                                        style={{
                                          background: "var(--interactive-base)",
                                          color: "white",
                                        }}
                                      >
                                        <Show when={connecting()} fallback="连接">
                                          <Spinner class="w-4 h-4" />
                                          连接中...
                                        </Show>
                                      </button>
                                    </div>
                                  }
                                >
                                  {/* OAuth method */}
                                  <button
                                    type="button"
                                    disabled={connecting()}
                                    onClick={() => handleOAuthStart(selectedProvider()!, index())}
                                    class="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-md text-sm font-medium transition-colors disabled:opacity-50"
                                    style={{
                                      background: "var(--interactive-base)",
                                      color: "white",
                                    }}
                                  >
                                    <Show when={connecting()} fallback={<ExternalLink class="w-4 h-4" />}>
                                      <Spinner class="w-4 h-4" />
                                    </Show>
                                    {method.label}
                                  </button>
                                </Show>
                              )}
                            </For>
                          </div>
                        </Show>

                        <p class="text-xs" style={{ color: "var(--text-weak)" }}>
                          你的凭据会被安全保存，不会被共享。
                        </p>
                      </div>
                    </Show>
                  </form>
                </div>
              </section>
            </div>
          </Show>

          {/* Git Tab */}
          <Show when={activeTab() === "git"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  Git 认证
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  配置 SSH 密钥以便从远程仓库拉取和推送
                </p>
              </header>

              {/* SSH Key Section */}
              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div class="px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    SSH 密钥
                  </h2>
                </div>
                <div class="p-4">
                  <Show when={sshKeyLoading()}>
                    <div class="flex items-center gap-2" style={{ color: "var(--text-weak)" }}>
                      <Spinner class="w-4 h-4" />
                      <span class="text-sm">正在检查 SSH 密钥...</span>
                    </div>
                  </Show>

                  <Show when={sshKeyError()}>
                    <div
                      class="p-3 rounded-md text-sm mb-4"
                      style={{
                        background: "var(--surface-inset)",
                        border: "1px solid var(--border-base)",
                        "border-left": "3px solid var(--interactive-critical)",
                        color: "var(--interactive-critical)",
                      }}
                    >
                      {sshKeyError()}
                    </div>
                  </Show>

                  {/* No keys found */}
                  <Show when={!sshKeyLoading() && sshKeys().length === 0}>
                    <div class="space-y-4">
                      <p class="text-sm" style={{ color: "var(--text-weak)" }}>
                        未找到 SSH 密钥。请在终端中生成一个：
                      </p>

                      {/* Command to copy */}
                      <div class="relative">
                        <pre
                          class="p-3 rounded-md text-sm font-mono"
                          style={{
                            background: "var(--surface-inset)",
                            color: "var(--text-base)",
                          }}
                        >
                          ssh-keygen -t ed25519
                        </pre>
                        <button
                          onClick={copySshCommand}
                          class="absolute top-2 right-2 p-1.5 rounded transition-colors"
                          style={{
                            background: "var(--background-base)",
                            border: "1px solid var(--border-base)",
                            color: sshCommandCopied() ? "var(--icon-success-base)" : "var(--icon-base)",
                          }}
                          title="复制命令"
                        >
                          <Show when={sshCommandCopied()} fallback={<Copy class="w-4 h-4" />}>
                            <Check class="w-4 h-4" />
                          </Show>
                        </button>
                      </div>

                      <p class="text-xs" style={{ color: "var(--text-weak)" }}>
                        先在终端中运行这条命令，然后点击“刷新”。
                        <br />
                        如果你想使用已有密钥，也可以通过终端把它复制到 `~/.ssh/`。
                      </p>

                      <Button onClick={loadSshKey} variant="secondary" size="sm">
                        刷新
                      </Button>
                    </div>
                  </Show>

                  {/* Keys found */}
                  <Show when={!sshKeyLoading() && sshKeys().length > 0}>
                    <div class="space-y-4">
                      <div class="flex items-center gap-2 text-sm" style={{ color: "var(--text-base)" }}>
                        <Check class="w-4 h-4" style={{ color: "var(--icon-success-base)" }} />
                        <span>
                          已找到 {sshKeys().length} 个 SSH 密钥
                        </span>
                      </div>

                      {/* All Keys Display */}
                      <div class="space-y-3">
                        <For each={sshKeys()}>
                          {(key) => (
                            <div>
                              <label class="block text-sm font-medium mb-2" style={{ color: "var(--text-base)" }}>
                                {key.name}.pub
                              </label>
                              <div class="relative">
                                <pre
                                  class="p-3 rounded-md text-xs overflow-x-auto"
                                  style={{
                                    background: "var(--surface-inset)",
                                    color: "var(--text-base)",
                                    "word-break": "break-all",
                                    "white-space": "pre-wrap",
                                  }}
                                >
                                  {key.content}
                                </pre>
                                <button
                                  onClick={() => copySshKey(key.name, key.content)}
                                  class="absolute top-2 right-2 p-1.5 rounded transition-colors"
                                  style={{
                                    background: "var(--background-base)",
                                    border: "1px solid var(--border-base)",
                                    color:
                                      sshKeyCopied() === key.name ? "var(--icon-success-base)" : "var(--icon-base)",
                                  }}
                                  title="复制到剪贴板"
                                >
                                  <Show when={sshKeyCopied() === key.name} fallback={<Copy class="w-4 h-4" />}>
                                    <Check class="w-4 h-4" />
                                  </Show>
                                </button>
                              </div>
                            </div>
                          )}
                        </For>
                      </div>

                      <Button onClick={loadSshKey} variant="secondary" size="sm">
                        刷新
                      </Button>
                    </div>
                  </Show>
                </div>
              </section>

              {/* Instructions Section */}
              <section
                class="rounded-lg p-4"
                style={{
                  background: "var(--surface-inset)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <h3 class="text-sm font-medium mb-3" style={{ color: "var(--text-strong)" }}>
                  将你的密钥添加到 Git 提供商
                </h3>
                <div class="space-y-2 text-sm" style={{ color: "var(--text-weak)" }}>
                  <p>复制上面的公钥，并添加到：</p>
                  <ul class="list-disc list-inside space-y-1 ml-2">
                    <li>
                      <a
                        href="https://github.com/settings/ssh/new"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="hover:underline"
                        style={{ color: "var(--text-interactive-base)" }}
                      >
                        GitHub
                      </a>
                      {" → Settings → SSH and GPG keys → New SSH key"}
                    </li>
                    <li>
                      <a
                        href="https://gitlab.com/-/user_settings/ssh_keys"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="hover:underline"
                        style={{ color: "var(--text-interactive-base)" }}
                      >
                        GitLab
                      </a>
                      {" → Preferences → SSH Keys"}
                    </li>
                    <li>
                      <a
                        href="https://bitbucket.org/account/settings/ssh-keys/"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="hover:underline"
                        style={{ color: "var(--text-interactive-base)" }}
                      >
                        Bitbucket
                      </a>
                      {" → Personal settings → SSH keys"}
                    </li>
                  </ul>
                </div>
              </section>
            </div>
          </Show>

          {/* MCP Servers Tab */}
          <Show when={activeTab() === "mcp"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  MCP 服务
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  Model Context Protocol（MCP）服务可以通过工具和资源扩展 AI 能力
                </p>
              </header>

              {/* Server List */}
              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div
                  class="px-4 py-3 flex items-center justify-between"
                  style={{ "border-bottom": "1px solid var(--border-base)" }}
                >
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    已配置服务（{mcp.stats().enabled}/{mcp.stats().total} 已连接）
                  </h2>
                  <Button onClick={() => setShowMCPAddDialog(true)} variant="primary" size="sm">
                    + 添加服务
                  </Button>
                </div>

                <Show when={mcp.loading()}>
                  <div class="p-6 flex items-center justify-center gap-2" style={{ color: "var(--text-weak)" }}>
                    <Spinner class="w-4 h-4" />
                    <span class="text-sm">正在加载 MCP 服务...</span>
                  </div>
                </Show>

                <Show when={!mcp.loading() && Object.keys(mcp.servers).length === 0}>
                  <div class="p-6 text-center">
                    <p class="text-sm" style={{ color: "var(--text-weak)" }}>
                      还没有配置任何 MCP 服务。
                    </p>
                    <button
                      onClick={() => setShowMCPAddDialog(true)}
                      class="mt-2 text-sm hover:underline"
                      style={{ color: "var(--text-interactive-base)" }}
                    >
                      添加第一个服务
                    </button>
                  </div>
                </Show>

                <Show when={!mcp.loading() && Object.keys(mcp.servers).length > 0}>
                  <div class="divide-y" style={{ "border-color": "var(--border-base)" }}>
                    <For each={Object.entries(mcp.servers).sort((a, b) => a[0].localeCompare(b[0]))}>
                      {([name, status]) => {
                        const isConnected = () => status.status === "connected"
                        const isFailed = () => status.status === "failed"
                        const needsAuth = () => status.status === "needs_auth"
                        const errorMsg = () => (status.status === "failed" ? (status as any).error : undefined)
                        const disabledByProject = () => mcp.projectOverrides()[name]?.enabled === false
                        const isActive = () => isConnected() && !disabledByProject()

                        return (
                          <div class="px-4 py-3 flex items-center justify-between gap-4">
                            <div class="flex-1 min-w-0">
                              <div class="flex items-center gap-2">
                                <span class="font-medium text-sm" style={{ color: "var(--text-strong)" }}>
                                  {name}
                                </span>
                                <span
                                  class="text-xs px-1.5 py-0.5 rounded"
                                  style={{
                                    background: "var(--surface-inset)",
                                    color: isConnected()
                                      ? "var(--icon-success-base)"
                                      : isFailed()
                                        ? "var(--icon-critical-base)"
                                        : needsAuth()
                                          ? "var(--icon-warning-base)"
                                          : "var(--text-weak)",
                                  }}
                                >
                                  {status.status === "connected"
                                    ? "已连接"
                                    : status.status === "disabled"
                                      ? "已禁用"
                                      : status.status === "failed"
                                        ? "失败"
                                        : status.status === "needs_auth"
                                          ? "需要认证"
                                          : status.status}
                                </span>
                                <Show when={mcpLoading() === name}>
                                  <Spinner class="w-3 h-3" />
                                </Show>
                              </div>
                              <Show when={errorMsg()}>
                                <p class="text-xs mt-0.5 truncate" style={{ color: "var(--text-weak)" }}>
                                  {errorMsg()}
                                </p>
                              </Show>
                            </div>

                            <div class="flex items-center gap-2">
                              <Show when={needsAuth()}>
                                <button
                                  onClick={async () => {
                                    setMcpLoading(name)
                                    const result = await mcp.startAuth(name)
                                    if (result?.authorizationUrl) {
                                      window.open(result.authorizationUrl, "_blank")
                                    }
                                    setMcpLoading(null)
                                  }}
                                  class="text-xs px-2 py-1 rounded"
                                  style={{
                                    background: "var(--surface-inset)",
                                    color: "var(--text-interactive-base)",
                                  }}
                                >
                                  认证
                                </button>
                              </Show>

                              {/* Toggle Switch */}
                              <button
                                onClick={async () => {
                                  setMcpLoading(name)
                                  if (isConnected()) {
                                    await mcp.disconnect(name)
                                  } else {
                                    await mcp.connect(name)
                                  }
                                  setMcpLoading(null)
                                }}
                                disabled={mcpLoading() === name || mcpDeleting() === name || disabledByProject()}
                                title={disabledByProject() ? "已在项目覆盖设置中为当前项目禁用" : undefined}
                                role="switch"
                                aria-checked={isActive()}
                                aria-label={`切换 ${name} 连接状态`}
                                class="relative w-10 h-5 rounded-full transition-colors disabled:opacity-50"
                                style={{
                                  background: isActive() ? "var(--interactive-base)" : "var(--surface-inset)",
                                }}
                              >
                                <div
                                  class="absolute top-0.5 w-4 h-4 rounded-full transition-all"
                                  style={{
                                    background: "var(--background-base)",
                                    left: isActive() ? "calc(100% - 18px)" : "2px",
                                  }}
                                />
                              </button>

                              {/* Delete Button */}
                              <button
                                onClick={() => {
                                  if (mcpLoading() || mcpDeleting()) return
                                  setMcpToDelete(name)
                                }}
                                disabled={mcpLoading() === name || mcpDeleting() === name}
                                class="p-1 rounded transition-colors opacity-50 hover:opacity-100 disabled:opacity-30"
                                style={{ color: "var(--icon-critical-base)" }}
                                title="移除服务"
                              >
                                <Trash2 class="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        )
                      }}
                    </For>
                  </div>
                </Show>
              </section>

              {/* Project Overrides Section */}
              <Show when={directory && Object.keys(mcp.servers).length > 0}>
                <section
                  class="rounded-lg overflow-hidden"
                  style={{
                    background: "var(--background-base)",
                    border: "1px solid var(--border-base)",
                  }}
                >
                  <div
                    class="px-4 py-3"
                    style={{ "border-bottom": "1px solid var(--border-base)" }}
                  >
                    <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                      项目覆盖设置
                    </h2>
                    <p class="text-xs mt-0.5" style={{ color: "var(--text-weak)" }}>
                      为当前项目启用或禁用全局配置的服务
                    </p>
                  </div>
                  <div class="divide-y" style={{ "border-color": "var(--border-base)" }}>
                    <For each={Object.entries(mcp.servers).sort((a, b) => a[0].localeCompare(b[0]))}>
                      {([name]) => {
                        const override = () => mcp.projectOverrides()[name]
                        const isEnabled = () => override()?.enabled ?? true
                        const isUpdating = () => mcp.isOverrideLoading(name)

                        return (
                          <div class="px-4 py-3 flex items-center justify-between gap-4">
                            <div class="flex-1 min-w-0">
                              <div class="flex items-center gap-2">
                                <span
                                  class="text-sm"
                                  style={{
                                    color: isEnabled() ? "var(--text-strong)" : "var(--text-weak)",
                                  }}
                                >
                                  {name}
                                </span>
                                <Show when={isUpdating()}>
                                  <Spinner class="w-3 h-3" />
                                </Show>
                                <Show when={!isEnabled() && !isUpdating()}>
                                  <span
                                    class="text-xs px-1.5 py-0.5 rounded"
                                    style={{
                                      background: "var(--surface-inset)",
                                      color: "var(--text-weak)",
                                    }}
                                  >
                                    已为当前项目禁用
                                  </span>
                                </Show>

                              </div>
                            </div>
                            <button
                              onClick={async () => {
                                if (isEnabled()) {
                                  // Currently enabled: set an explicit override to disable
                                  await mcp.setProjectOverride(name, false)
                                } else {
                                  // Currently disabled via override: reset to default (enabled) state
                                  await mcp.resetProjectOverride(name)
                                }
                              }}
                              disabled={isUpdating()}
                              class="relative w-10 h-5 rounded-full transition-colors disabled:opacity-50"
                              style={{
                                background: isEnabled() ? "var(--interactive-base)" : "var(--surface-inset)",
                              }}
                              role="switch"
                              aria-checked={isEnabled()}
                              aria-label={`切换 ${name} 在当前项目中的状态`}
                            >
                              <div
                                class="absolute top-0.5 w-4 h-4 rounded-full transition-all"
                                style={{
                                  background: "var(--background-base)",
                                  left: isEnabled() ? "calc(100% - 18px)" : "2px",
                                }}
                              />
                            </button>
                          </div>
                        )
                      }}
                    </For>
                  </div>
                </section>
              </Show>

              {/* No project message for overrides */}
              <Show when={!directory}>
                <section
                  class="rounded-lg p-4"
                  style={{
                    background: "var(--surface-inset)",
                    border: "1px solid var(--border-base)",
                  }}
                >
                  <p class="text-xs" style={{ color: "var(--text-weak)" }}>
                    请选择一个项目，以启用项目级 MCP 服务覆盖设置。
                  </p>
                </section>
              </Show>

              {/* Info Section */}
              <section
                class="rounded-lg p-4"
                style={{
                  background: "var(--surface-inset)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <h3 class="text-sm font-medium mb-2" style={{ color: "var(--text-strong)" }}>
                  关于 MCP
                </h3>
                <p class="text-xs" style={{ color: "var(--text-weak)" }}>
                  The Model Context Protocol (MCP) allows AI assistants to access external tools, APIs, and data
                  sources. Servers can be local (running commands on your machine) or remote (connecting to hosted
                  services).
                </p>
                <a
                  href="https://modelcontextprotocol.io"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-xs mt-2 inline-block hover:underline"
                  style={{ color: "var(--text-interactive-base)" }}
                >
                  了解更多 MCP →
                </a>
              </section>
            </div>
          </Show>

          {/* Prompts Tab */}
          <Show when={activeTab() === "prompts"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  已保存提示词
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  创建可复用的提示词，方便从欢迎页或 `/prompt` 命令中快速调用。
                  {directory
                    ? " 全局提示词在所有项目中都可用，项目提示词只在当前项目中生效。"
                    : " 这里显示的提示词会在所有项目中可用。"}
                </p>
              </header>

              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div
                  class="px-4 py-3 flex items-center justify-between"
                  style={{ "border-bottom": "1px solid var(--border-base)" }}
                >
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    提示词（{savedPrompts.prompts().length}）
                  </h2>
                  <Button onClick={openAddPromptDialog} variant="primary" size="sm" disabled={savedPrompts.loading() || !!savedPrompts.error()}>
                    + 添加提示词
                  </Button>
                </div>

                <Show when={savedPrompts.error()}>
                  <div class="px-4 py-3 text-sm" style={{ color: "var(--interactive-critical)", "border-bottom": "1px solid var(--border-base)" }}>
                    {savedPrompts.error()}
                  </div>
                </Show>

                <Show when={!savedPrompts.error() && (promptSaveError() || savedPrompts.saveError())}>
                  <div class="px-4 py-3 text-sm" style={{ color: "var(--interactive-critical)", "border-bottom": "1px solid var(--border-base)" }}>
                    {promptSaveError() || savedPrompts.saveError()}
                  </div>
                </Show>

                <Show when={savedPrompts.loading()}>
                  <div class="p-4">
                    <div class="flex items-center gap-2" style={{ color: "var(--text-weak)" }}>
                      <Spinner class="w-4 h-4" />
                      <span class="text-sm">正在加载已保存提示词...</span>
                    </div>
                  </div>
                </Show>

                <Show when={!savedPrompts.loading() && !savedPrompts.error() && savedPrompts.prompts().length === 0}>
                  <div class="p-6 text-center">
                    <p class="text-sm" style={{ color: "var(--text-weak)" }}>
                      还没有保存任何提示词。
                    </p>
                    <button
                      onClick={openAddPromptDialog}
                      disabled={savedPrompts.loading() || !!savedPrompts.error()}
                      class="mt-2 text-sm hover:underline"
                      style={{ color: "var(--text-interactive-base)" }}
                    >
                      创建第一条提示词
                    </button>
                  </div>
                </Show>

                <Show when={!savedPrompts.loading() && !savedPrompts.error() && savedPrompts.prompts().length > 0}>
                  <div class="divide-y" style={{ "border-color": "var(--border-base)" }}>
                    <For each={savedPrompts.prompts()}>
                      {(prompt) => (
                        <div class="px-4 py-3 flex items-start justify-between gap-4">
                          <div class="flex-1 min-w-0">
                            <div class="flex items-center gap-2">
                              <div class="font-medium text-sm truncate" style={{ color: "var(--text-strong)" }}>
                                {prompt.title}
                              </div>
                              <span
                                class="text-[10px] px-1.5 py-0.5 rounded shrink-0"
                                style={{
                                  background: "var(--surface-inset)",
                                  color: "var(--text-weak)",
                                }}
                              >
                                {prompt.scope === "project" ? "项目" : "全局"}
                              </span>
                            </div>
                            <p
                              class="text-xs mt-0.5 line-clamp-2"
                              style={{ color: "var(--text-weak)" }}
                            >
                              {prompt.text.length > 120 ? prompt.text.slice(0, 120) + "..." : prompt.text}
                            </p>
                          </div>
                          <div class="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => openEditPromptDialog(prompt.id)}
                              disabled={!!savedPrompts.error()}
                              class="p-1.5 rounded transition-colors"
                              style={{ color: "var(--text-weak)" }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.background = "var(--surface-inset)"
                                e.currentTarget.style.color = "var(--text-strong)"
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.background = "transparent"
                                e.currentTarget.style.color = "var(--text-weak)"
                              }}
                              title="编辑提示词"
                              aria-label="编辑提示词"
                            >
                              <Pencil class="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => setPromptToDelete(prompt.id)}
                              disabled={!!savedPrompts.error()}
                              class="p-1.5 rounded transition-colors opacity-50 hover:opacity-100"
                              style={{ color: "var(--icon-critical-base)" }}
                              title="删除提示词"
                              aria-label="删除提示词"
                            >
                              <Trash2 class="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </section>
            </div>
          </Show>

          {/* Instructions Tab */}
          <Show when={activeTab() === "instructions"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  项目记忆
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  保存会自动带入新会话的项目背景、偏好和交接信息。
                </p>
              </header>

              <Show when={!directory}>
                <section
                  class="rounded-lg overflow-hidden"
                  style={{
                    background: "var(--background-base)",
                    border: "1px solid var(--border-base)",
                  }}
                >
                  <div class="p-6 text-center space-y-2">
                    <BookOpen class="w-10 h-10 mx-auto" style={{ color: "var(--text-weak)", opacity: "0.5" }} />
                    <p class="text-sm" style={{ color: "var(--text-weak)" }}>
                      请选择一个项目，以查看和编辑项目记忆。
                    </p>
                  </div>
                </section>
              </Show>

              <Show when={directory}>
              <Show when={instructionError()}>
                <div
                  class="p-3 rounded-md text-sm"
                  style={{
                    background: "var(--surface-inset)",
                    border: "1px solid var(--border-base)",
                    "border-left": "3px solid var(--interactive-critical)",
                    color: "var(--interactive-critical)",
                  }}
                >
                  {instructionError()}
                </div>
              </Show>

              <Show when={instructionLoading()}>
                <div class="flex items-center gap-2" style={{ color: "var(--text-weak)" }}>
                  <Spinner class="w-4 h-4" />
                  <span class="text-sm">正在加载项目说明...</span>
                </div>
              </Show>

              {/* No instructions configured */}
              <Show when={!instructionLoading() && editableInstructionPaths().length === 0}>
                <section
                  class="rounded-lg overflow-hidden"
                  style={{
                    background: "var(--background-base)",
                    border: "1px solid var(--border-base)",
                  }}
                >
                  <div class="p-6 text-center space-y-4">
                    <BookOpen class="w-10 h-10 mx-auto" style={{ color: "var(--text-weak)", opacity: "0.5" }} />
                    <div>
                      <p class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                        尚未配置项目说明
                      </p>
                      <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                        项目记忆会自动加入每个新会话，适合保存项目背景、编码约定和下一步。
                      </p>
                    </div>
                    <Button
                      onClick={createInstructionsFile}
                      variant="primary"
                      size="sm"
                      disabled={instructionCreating()}
                    >
                      <Show when={instructionCreating()} fallback={
                        <>
                          <Plus class="w-4 h-4" />
                          创建说明文件
                        </>
                      }>
                        <Spinner class="w-4 h-4" />
                        创建中...
                      </Show>
                    </Button>
                  </div>
                </section>

                <section
                  class="rounded-lg p-4"
                  style={{
                    background: "var(--surface-inset)",
                    border: "1px solid var(--border-base)",
                  }}
                >
                  <h3 class="text-sm font-medium mb-2" style={{ color: "var(--text-strong)" }}>
                  项目记忆如何使用
                  </h3>
                  <div class="text-xs space-y-2" style={{ color: "var(--text-weak)" }}>
                    <p>
                      系统会把这里维护的内容注入到新会话中，让 AI 记住项目约定、长期背景和上次进度。
                    </p>
                    <pre
                      class="p-3 rounded-md overflow-x-auto"
                      style={{ background: "var(--background-base)", color: "var(--text-base)" }}
                    >{`{
  "instructions": ["AGENTS.md"]
}`}</pre>
                    <p>
                      日常使用只需要编辑上面的文本，不需要关心内部保存路径。
                    </p>
                  </div>
                </section>
              </Show>

              {/* Instructions configured */}
              <Show when={!instructionLoading() && editableInstructionPaths().length > 0}>
                <For each={editableInstructionPaths()}>
                  {(path) => {
                    const info = () => instructionContents()[path]
                    const edited = () => instructionEdits()[path]
                    const currentContent = () => edited() ?? info()?.content ?? ""
                    const isDirty = () => edited() !== undefined
                    const isSaving = () => instructionSaving() === path
                    const wasSaved = () => instructionSaved() === path

                    return (
                      <section
                        class="rounded-lg overflow-hidden"
                        style={{
                          background: "var(--background-base)",
                          border: "1px solid var(--border-base)",
                        }}
                      >
                        <div
                          class="px-4 py-3 flex items-center justify-between"
                          style={{ "border-bottom": "1px solid var(--border-base)" }}
                        >
                          <div class="flex items-center gap-3 min-w-0">
                            <BookOpen class="w-4 h-4" style={{ color: "var(--text-weak)" }} />
                            <div class="min-w-0">
                              <div class="text-sm font-medium truncate" style={{ color: "var(--text-strong)" }} title={path}>
                                {instructionTitle(path)}
                              </div>
                              <div class="text-xs truncate" style={{ color: "var(--text-weak)" }}>
                                {instructionDescription(path)}
                              </div>
                            </div>
                            <Show when={info()?.exists === false}>
                              <span
                                class="text-xs px-1.5 py-0.5 rounded"
                                style={{
                                  background: "var(--surface-inset)",
                                  color: "var(--icon-warning-base)",
                                }}
                              >
                                缺失
                              </span>
                            </Show>
                            <Show when={info()?.exists}>
                              <span
                                class="text-xs px-1.5 py-0.5 rounded"
                                style={{
                                  background: "var(--surface-inset)",
                                  color: "var(--icon-success-base)",
                                }}
                              >
                                已生效
                              </span>
                            </Show>
                          </div>
                          <div class="flex items-center gap-2">
                            <Show when={wasSaved()}>
                              <span class="text-xs flex items-center gap-1" style={{ color: "var(--icon-success-base)" }}>
                                <Check class="w-3 h-3" /> 已保存
                              </span>
                            </Show>
                            <Button
                              onClick={() => saveInstruction(path)}
                              variant="primary"
                              size="sm"
                              disabled={!isDirty() || isSaving()}
                            >
                              <Show when={isSaving()} fallback={
                                <>
                                  <Save class="w-3.5 h-3.5" />
                                  保存
                                </>
                              }>
                                <Spinner class="w-3.5 h-3.5" />
                                保存中...
                              </Show>
                            </Button>
                          </div>
                        </div>
                        <div class="p-4">
                          <textarea
                            value={currentContent()}
                            onInput={(e) => {
                              const val = e.currentTarget.value
                              setInstructionEdits((prev) => ({ ...prev, [path]: val }))
                            }}
                            rows={12}
                            class="w-full px-3 py-2 rounded-md text-sm font-mono resize-y"
                            style={{
                              background: "var(--surface-inset)",
                              border: "1px solid var(--border-base)",
                              color: "var(--text-base)",
                              "min-height": "160px",
                            }}
                            placeholder={info()?.exists === false ? "此记忆尚不存在，输入内容并保存后会自动创建。" : "输入项目记忆..."}
                          />
                        </div>
                      </section>
                    )
                  }}
                </For>

                <section
                  class="rounded-lg p-4"
                  style={{
                    background: "var(--surface-inset)",
                    border: "1px solid var(--border-base)",
                  }}
                >
                  <p class="text-xs" style={{ color: "var(--text-weak)" }}>
                    修改会在下一个新会话生效。当前已经打开的会话不会被强制改写。
                  </p>
                </section>
              </Show>
              </Show>
            </div>
          </Show>

          {/* Project Config Tab */}
          <Show when={activeTab() === "config"}>
            <ProjectConfigTab />
          </Show>

          <Show when={activeTab() === "port-forwarding"}>
            <div class="space-y-6">
              <header class="flex items-start justify-between gap-4">
                <div>
                  <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>端口转发</h1>
                  <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                    自动检测容器内正在监听的 TCP 服务，也可以手动指定目标端口。
                  </p>
                </div>
                <Button type="button" variant="secondary" onClick={() => void refreshPortForwards()} disabled={portForwardsLoading()} title="重新检测端口">
                  <RefreshCw class={`w-4 h-4 ${portForwardsLoading() ? "animate-spin" : ""}`} />
                  刷新
                </Button>
              </header>

              <Show when={portForwardError()}>
                <div class="px-3 py-2 rounded-md text-sm" style={{ color: "var(--text-danger)", background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
                  {portForwardError()}
                </div>
              </Show>

              <section class="rounded-lg overflow-hidden" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
                <div class="px-4 py-3 flex items-center justify-between" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <div>
                    <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>可用转发</h2>
                    <p class="text-xs mt-0.5" style={{ color: "var(--text-weak)" }}>监听到新服务后刷新即可生成访问链接。</p>
                  </div>
                  <span class="text-xs" style={{ color: "var(--text-weak)" }}>{portForwards().length} 个</span>
                </div>
                <div class="divide-y" style={{ "border-color": "var(--border-base)" }}>
                  <Show when={!portForwardsLoading() && portForwards().length === 0}>
                    <div class="px-4 py-8 text-center text-sm" style={{ color: "var(--text-weak)" }}>暂未检测到监听端口</div>
                  </Show>
                  <For each={portForwards()}>
                    {(forward) => (
                      <div class="px-4 py-3 flex items-center gap-3">
                        <div class="w-2 h-2 rounded-full shrink-0" style={{ background: forward.accessible ? "var(--icon-success-base)" : "var(--text-weak)" }} />
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-2">
                            <span class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>{forward.label || `服务 ${forward.port}`}</span>
                            <span class="text-xs px-1.5 py-0.5 rounded" style={{ color: "var(--text-weak)", background: "var(--surface-inset)" }}>
                              {forward.source === "detected" ? "自动" : "手动"}
                            </span>
                            <span class="text-xs" style={{ color: forward.accessible ? "var(--text-success)" : "var(--text-weak)" }}>
                              {forward.accessible ? "可访问" : "等待监听"}
                            </span>
                          </div>
                          <div class="text-xs truncate mt-1" style={{ color: "var(--text-weak)" }} title={forward.url}>
                            {forward.original_port && forward.original_port !== forward.port ? `原先端口 ${forward.original_port} -> 转发端口 ${forward.port}` : `容器端口 ${forward.port}`} · {forward.url}
                          </div>
                        </div>
                        <div class="flex items-center gap-2 shrink-0">
                          <Button type="button" variant="secondary" size="sm" title="复制链接" onClick={() => void navigator.clipboard.writeText(forward.url)}>
                            <Copy class="w-4 h-4" />
                            复制
                          </Button>
                          <Button type="button" variant="secondary" size="sm" title="打开链接" disabled={!forward.url} onClick={() => window.open(forward.url, "_blank", "noopener,noreferrer")}>
                            <ExternalLink class="w-4 h-4" />
                            打开
                          </Button>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </section>

              <section class="rounded-lg overflow-hidden" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
                <div class="px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>手动转发</h2>
                </div>
                <form class="p-4 grid grid-cols-1 md:grid-cols-[150px_150px_1fr_auto] gap-3 items-end" onSubmit={addManualPortForward}>
                  <label class="space-y-1">
                    <span class="text-xs" style={{ color: "var(--text-weak)" }}>需要转发的端口</span>
                    <input type="number" min="1" max="65535" required value={manualForwardPort()} onInput={(event) => setManualForwardPort(event.currentTarget.value)} class="w-full h-9 px-3 rounded-md text-sm outline-none" style={{ color: "var(--text-base)", background: "var(--surface-inset)", border: "1px solid var(--border-base)" }} />
                  </label>
                  <label class="space-y-1">
                    <span class="text-xs" style={{ color: "var(--text-weak)" }}>原先端口</span>
                    <input type="number" min="1" max="65535" required value={manualOriginalPort()} onInput={(event) => setManualOriginalPort(event.currentTarget.value)} class="w-full h-9 px-3 rounded-md text-sm outline-none" style={{ color: "var(--text-base)", background: "var(--surface-inset)", border: "1px solid var(--border-base)" }} />
                  </label>
                  <label class="space-y-1">
                    <span class="text-xs" style={{ color: "var(--text-weak)" }}>名称</span>
                    <input value={manualForwardName()} onInput={(event) => setManualForwardName(event.currentTarget.value)} placeholder="例如：开发服务器" class="w-full h-9 px-3 rounded-md text-sm outline-none" style={{ color: "var(--text-base)", background: "var(--surface-inset)", border: "1px solid var(--border-base)" }} />
                  </label>
                  <Button type="submit" disabled={portForwardsLoading()}>
                    <Plus class="w-4 h-4" />
                    添加
                  </Button>
                </form>
              </section>
            </div>
          </Show>

          {/* Appearance Tab */}
          <Show when={activeTab() === "appearance"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  外观
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  自定义界面的外观和风格
                </p>
              </header>

              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div class="px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    主题
                  </h2>
                </div>
                <div class="p-4">
                  <div class="flex gap-2" role="group" aria-label="主题选择">
                    <For each={[
                      { value: "light" as const, label: "浅色", icon: () => <Sun class="w-4 h-4" /> },
                      { value: "system" as const, label: "跟随系统", icon: () => <Monitor class="w-4 h-4" /> },
                    ]}>
                      {(option) => (
                        <button
                          type="button"
                          aria-pressed={theme.theme() === option.value}
                          onClick={() => theme.setTheme(option.value)}
                          class="flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors"
                          style={{
                            background: theme.theme() === option.value ? "var(--interactive-base)" : "var(--surface-inset)",
                            color: theme.theme() === option.value ? "var(--background-base)" : "var(--text-base)",
                            border: theme.theme() === option.value ? "1px solid var(--interactive-base)" : "1px solid var(--border-base)",
                          }}
                        >
                          {option.icon()}
                          {option.label}
                        </button>
                      )}
                    </For>
                  </div>
                  <p class="text-xs mt-3" style={{ color: "var(--text-weak)" }}>
                    {theme.theme() === "system"
                      ? `当前主题：跟随系统（${theme.resolved() === "dark" ? "深色显示" : "浅色显示"}）`
                      : `当前主题：${theme.theme() === "light" ? "浅色" : "跟随系统"}`}
                  </p>
                </div>
              </section>
            </div>
          </Show>

          {/* Notifications Tab */}
          <Show when={activeTab() === "notifications"}>
            <div class="space-y-6">
              <header>
                <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
                  通知
                </h1>
                <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
                  为任务完成、权限请求和智能体提问配置浏览器提醒。
                </p>
              </header>

              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div class="px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    通知渠道
                  </h2>
                </div>

                <div class="p-4 space-y-4">
                  <div class="flex items-start justify-between gap-4">
                    <div class="flex-1 min-w-0">
                      <h3 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                        浏览器通知渠道
                      </h3>
                      <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>
                        为已开启铃铛提醒的会话提供标签页闪烁和浏览器通知。是否播放声音仍取决于下方“启用声音”的设置。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateAlarmChannels({ browser: !alarmChannels().browser })}
                      class="relative w-10 h-5 rounded-full transition-colors"
                      style={{
                        background: alarmChannels().browser ? "var(--interactive-base)" : "var(--surface-inset)",
                      }}
                      role="switch"
                      aria-checked={alarmChannels().browser}
                      aria-label="切换浏览器通知渠道"
                    >
                      <div
                        class="absolute top-0.5 w-4 h-4 rounded-full transition-all"
                        style={{
                          background: "var(--background-base)",
                          left: alarmChannels().browser ? "calc(100% - 18px)" : "2px",
                        }}
                      />
                    </button>
                  </div>
                </div>
              </section>

              <section
                class="rounded-lg overflow-hidden"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
              >
                <div class="px-4 py-3 flex items-center justify-between" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    启用声音
                  </h2>
                  <button
                    onClick={() => {
                      const enabling = !notificationSettings().enabled
                      updateNotificationSettings({ enabled: enabling })
                      if (enabling) primeAudioContext()
                    }}
                    class="relative w-10 h-5 rounded-full transition-colors"
                    style={{
                      background: notificationSettings().enabled ? "var(--interactive-base)" : "var(--surface-inset)",
                    }}
                    role="switch"
                    aria-checked={notificationSettings().enabled}
                    aria-label="启用声音通知"
                  >
                    <div
                      class="absolute top-0.5 w-4 h-4 rounded-full transition-all"
                      style={{
                        background: "var(--background-base)",
                        left: notificationSettings().enabled ? "calc(100% - 18px)" : "2px",
                      }}
                    />
                  </button>
                </div>

                <div class="p-4">
                  <p class="text-xs mb-3" style={{ color: "var(--text-weak)" }}>
                    只有开启了铃铛图标的会话才会播放提示音。你可以在聊天头部为单个会话打开提醒。
                  </p>

                  <div class="space-y-2">
                    <label class="block text-sm font-medium" style={{ color: "var(--text-base)" }}>
                      提示音
                    </label>
                    <div class="space-y-1">
                      <For each={SOUND_OPTIONS}>
                        {(option) => (
                          <label
                            for={`sound-option-${option.id}`}
                            class="flex items-center justify-between px-3 py-2 rounded-md transition-colors cursor-pointer"
                            style={{
                              background: notificationSettings().sound === option.id ? "var(--surface-inset)" : "transparent",
                              border: notificationSettings().sound === option.id ? "1px solid var(--interactive-base)" : "1px solid transparent",
                            }}
                            onMouseEnter={(e) => {
                              if (notificationSettings().sound !== option.id) e.currentTarget.style.background = "var(--surface-inset)"
                            }}
                            onMouseLeave={(e) => {
                              if (notificationSettings().sound !== option.id) e.currentTarget.style.background = "transparent"
                            }}
                          >
                            <div class="flex items-center gap-3">
                              <input
                                id={`sound-option-${option.id}`}
                                type="radio"
                                name="sound"
                                value={option.id}
                                checked={notificationSettings().sound === option.id}
                                class="accent-[var(--interactive-base)]"
                                onChange={(e) => {
                                  e.stopPropagation()
                                  updateNotificationSettings({ sound: option.id })
                                  playSound(option.id)
                                }}
                                onClick={(e) => e.stopPropagation()}
                              />
                              <span class="text-sm" style={{ color: "var(--text-base)" }}>{option.label}</span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault()
                                e.stopPropagation()
                                playSound(option.id)
                              }}
                              class="p-1 rounded transition-colors"
                              style={{ color: "var(--icon-weak)" }}
                              onMouseEnter={(e) => (e.currentTarget.style.color = "var(--icon-base)")}
                              onMouseLeave={(e) => (e.currentTarget.style.color = "var(--icon-weak)")}
                              title={`试听 ${option.label}`}
                              aria-label={`试听 ${option.label} 提示音`}
                            >
                              <Play class="w-4 h-4" />
                            </button>
                          </label>
                        )}
                      </For>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </Show>

        </div>
      </div>

      {/* MCP Add Dialog */}
      <Show when={showMCPAddDialog()}>
        <MCPAddDialog onClose={() => setShowMCPAddDialog(false)} onBack={() => setShowMCPAddDialog(false)} />
      </Show>

      {/* MCP Delete Confirmation */}
      <ConfirmDialog
        open={!!mcpToDelete()}
        title="移除 MCP 服务"
        message={`确定要移除 “${mcpToDelete()}” 吗？`}
        confirmLabel="移除"
        variant="danger"
        onConfirm={confirmMcpDelete}
        onCancel={() => setMcpToDelete(null)}
      />

      {/* Prompt Add/Edit Dialog */}
      <Show when={promptDialogOpen()}>
        <PromptDialog
          editing={editingPromptId()}
          title={promptTitle}
          setTitle={setPromptTitle}
          text={promptText}
          setText={setPromptText}
          scope={promptScope}
          setScope={setPromptScope}
          canUseProjectScope={savedPrompts.canUseProjectScope()}
          hasActiveProject={savedPrompts.hasActiveProject()}
          saveDisabled={savedPrompts.loading() || !!savedPrompts.error()}
          onSave={savePromptDialog}
          onClose={() => setPromptDialogOpen(false)}
          error={promptSaveError() || savedPrompts.saveError() || null}
        />
      </Show>

      {/* Prompt Delete Confirmation */}
      <ConfirmDialog
        open={!!promptToDelete()}
        title="删除提示词"
        message="确定要删除这条已保存的提示词吗？"
        confirmLabel="删除"
        variant="danger"
        confirmDisabled={!!savedPrompts.error()}
        onConfirm={confirmPromptDelete}
        onCancel={() => setPromptToDelete(null)}
      />
    </div>
  )
}

// ── Known permission tools with human-friendly labels ──
// supportsPatterns: true for PermissionRuleConfig tools (allow pattern-specific rules),
// false for PermissionActionConfig-only tools (only allow/ask/deny globally)
const PERMISSION_TOOLS = [
  { key: "read", label: "读取文件", supportsPatterns: true },
  { key: "edit", label: "编辑文件", supportsPatterns: true },
  { key: "bash", label: "Bash 命令", supportsPatterns: true },
  { key: "glob", label: "Glob 搜索", supportsPatterns: true },
  { key: "grep", label: "Grep 搜索", supportsPatterns: true },
  { key: "list", label: "列出文件", supportsPatterns: true },
  { key: "webfetch", label: "网页抓取", supportsPatterns: false },
  { key: "task", label: "任务（子智能体）", supportsPatterns: true },
  { key: "todowrite", label: "Todo 写入", supportsPatterns: false },
  { key: "todoread", label: "Todo 读取", supportsPatterns: false },
  { key: "question", label: "提问", supportsPatterns: false },
  { key: "websearch", label: "网页搜索", supportsPatterns: false },
  { key: "codesearch", label: "代码搜索", supportsPatterns: false },
  { key: "lsp", label: "LSP", supportsPatterns: true },
  { key: "skill", label: "技能", supportsPatterns: true },
] as const

// Known tools that can be toggled on/off
const TOGGLEABLE_TOOLS = [
  { key: "bash", label: "Bash" },
  { key: "webfetch", label: "网页抓取" },
  { key: "websearch", label: "网页搜索" },
  { key: "codesearch", label: "代码搜索" },
  { key: "glob", label: "Glob" },
  { key: "grep", label: "Grep" },
  { key: "read", label: "读取" },
  { key: "edit", label: "编辑" },
  { key: "list", label: "列表" },
  { key: "task", label: "任务" },
  { key: "todowrite", label: "Todo 写入" },
  { key: "todoread", label: "Todo 读取" },
  { key: "question", label: "提问" },
  { key: "lsp", label: "LSP" },
  { key: "skill", label: "技能" },
] as const

const ACTION_OPTIONS: PermissionActionConfig[] = ["allow", "ask", "deny"]

function getPermissionAction(rule: unknown): PermissionActionConfig {
  if (rule === "allow" || rule === "ask" || rule === "deny") return rule
  if (typeof rule === "object" && rule !== null && "*" in rule) {
    const val = (rule as Record<string, unknown>)["*"]
    if (val === "allow" || val === "ask" || val === "deny") return val
  }
  return "ask"
}

function getPermissionPatterns(rule: unknown): Array<{ pattern: string; action: PermissionActionConfig }> {
  if (typeof rule !== "object" || rule === null) return []
  const patterns: Array<{ pattern: string; action: PermissionActionConfig }> = []
  for (const [k, v] of Object.entries(rule as Record<string, unknown>)) {
    if (k === "*" || k === "__originalKeys") continue
    if (v === "allow" || v === "ask" || v === "deny") {
      patterns.push({ pattern: k, action: v })
    }
  }
  return patterns
}

function ProjectConfigTab() {
  const config = useConfig()
  const providers = useProviders()
  const { directory } = useSDK()
  const basePath = useBasePath()
  const [view, setView] = createSignal<"form" | "json">("form")
  const [jsonText, setJsonText] = createSignal("")
  const [saveError, setSaveError] = createSignal<string | null>(null)
  const [saving, setSaving] = createSignal(false)
  const [saved, setSaved] = createSignal(false)
  const [expandedPerms, setExpandedPerms] = createSignal<string | null>(null)
  const [newPatternTool, setNewPatternTool] = createSignal<string | null>(null)
  const [newPatternValue, setNewPatternValue] = createSignal("")
  const [newPatternAction, setNewPatternAction] = createSignal<PermissionActionConfig>("deny")

  // Sync JSON text from config only when switching into JSON view,
  // not on every reactive config update (which would overwrite in-progress edits).
  // Also clear errors on any view switch.
  let prevView: "form" | "json" = "form"
  createEffect(() => {
    const current = view()
    if (current !== prevView) {
      setSaveError(null)
      if (current === "json") {
        setJsonText(JSON.stringify(config.project, null, 2))
      }
    }
    prevView = current
  })

  let savedTimer: number | undefined
  function showSaved() {
    setSaveError(null)
    setSaved(true)
    if (savedTimer !== undefined) clearTimeout(savedTimer)
    savedTimer = window.setTimeout(() => setSaved(false), 2000)
  }
  onCleanup(() => {
    if (savedTimer !== undefined) clearTimeout(savedTimer)
  })

  // ── Permission handlers ──

  // When permission is a global string (e.g. "ask"), normalize to object
  // preserving the default for all tools so per-tool edits don't drop it
  function getPermissionObject(): Record<string, unknown> {
    const perm = config.project.permission
    if (typeof perm === "string") {
      // Convert global string to per-tool object. Include all SDK-known tools
      // (not just those in our UI) so tools like external_directory, doom_loop
      // retain the global default when we patch a single tool.
      const allKeys = [
        ...PERMISSION_TOOLS.map((t) => t.key),
        "external_directory", "doom_loop",
      ]
      const obj: Record<string, unknown> = {}
      for (const k of allKeys) obj[k] = perm
      return obj
    }
    if (typeof perm === "object" && perm !== null) return perm as Record<string, unknown>
    return {}
  }

  const ACTION_ONLY_TOOLS: Set<string> = new Set(
    PERMISSION_TOOLS.filter((t) => !t.supportsPatterns).map((t) => t.key),
  )

  async function setPermissionDefault(tool: string, action: PermissionActionConfig) {
    setSaving(true)
    const permObj = getPermissionObject()

    // Action-only tools (PermissionActionConfig) must always be a plain string;
    // discard any pattern object that may exist from manual edits or older configs.
    if (ACTION_ONLY_TOOLS.has(tool)) {
      const patch: Config = {
        permission: { ...permObj, [tool]: action } as Config["permission"],
      }
      const result = await config.updateProject(patch)
      setSaving(false)
      if (result) showSaved()
      return
    }

    const currentRule = permObj[tool]
    const patterns = getPermissionPatterns(currentRule)

    // Build the new rule: if there are patterns, keep them. Otherwise just use the action string.
    const newRule = patterns.length > 0
      ? { "*": action, ...Object.fromEntries(patterns.map((p) => [p.pattern, p.action])) }
      : action

    const patch: Config = {
      permission: { ...permObj, [tool]: newRule } as Config["permission"],
    }
    const result = await config.updateProject(patch)
    setSaving(false)
    if (result) showSaved()
  }

  const RESERVED_PATTERN_KEYS = new Set(["*", "__originalKeys"])

  async function addPermissionPattern(tool: string, pattern: string, action: PermissionActionConfig) {
    const trimmed = pattern.trim()
    if (!trimmed || RESERVED_PATTERN_KEYS.has(trimmed)) return
    setSaving(true)
    const permObj = getPermissionObject()
    const currentRule = permObj[tool]
    const defaultAction = getPermissionAction(currentRule)
    const existingPatterns = getPermissionPatterns(currentRule)

    const newRule = {
      "*": defaultAction,
      ...Object.fromEntries(existingPatterns.map((p) => [p.pattern, p.action])),
      [trimmed]: action,
    }

    const patch: Config = {
      permission: { ...permObj, [tool]: newRule } as Config["permission"],
    }
    const result = await config.updateProject(patch)
    setSaving(false)
    if (result) {
      setNewPatternTool(null)
      setNewPatternValue("")
      setNewPatternAction("deny")
      showSaved()
    }
  }

  async function removePermissionPattern(tool: string, pattern: string) {
    setSaving(true)
    const permObj = getPermissionObject()
    const currentRule = permObj[tool]
    const defaultAction = getPermissionAction(currentRule)
    const existingPatterns = getPermissionPatterns(currentRule).filter((p) => p.pattern !== pattern)

    const newRule = existingPatterns.length > 0
      ? { "*": defaultAction, ...Object.fromEntries(existingPatterns.map((p) => [p.pattern, p.action])) }
      : defaultAction

    const patch: Config = {
      permission: { ...permObj, [tool]: newRule } as Config["permission"],
    }
    const result = await config.updateProject(patch)
    setSaving(false)
    if (result) showSaved()
  }

  // ── Model defaults handlers ──

  const availableModels = createMemo(() => {
    const models: Array<{ id: string; name: string; provider: string }> = []
    for (const p of providers.providers) {
      if (!providers.connected.includes(p.id)) continue
      for (const [id, m] of Object.entries(p.models)) {
        models.push({ id: `${p.id}/${id}`, name: m.name || id, provider: p.name })
      }
    }
    return models
  })

  async function setDefaultModel(value: string) {
    setSaving(true)
    if (value) {
      const result = await config.updateProject({ model: value })
      setSaving(false)
      if (result) showSaved()
      return
    }
    // To clear model, write the full config file without the key.
    // The PATCH API only does deep-merge and cannot delete keys.
    const full = JSON.parse(JSON.stringify(config.project)) as Config
    delete full.model
    await writeConfigFile(JSON.stringify(full, null, 2))
  }

  async function setDefaultAgent(value: string) {
    setSaving(true)
    if (value) {
      const result = await config.updateProject({ default_agent: value })
      setSaving(false)
      if (result) showSaved()
      return
    }
    const full = JSON.parse(JSON.stringify(config.project)) as Config
    delete full.default_agent
    await writeConfigFile(JSON.stringify(full, null, 2))
  }

  function configFilePath() {
    if (!directory) return null
    return `${directory.replace(/\/$/, "")}/opencode.json`
  }

  // Write the full config to opencode.json directly (used when clearing keys
  // or full-file saves, since the PATCH API cannot delete keys via deep-merge)
  async function writeConfigFile(content: string): Promise<boolean> {
    const path = configFilePath()
    if (!path) {
      setSaving(false)
      return false
    }
    const ok = await writeFile(basePath.serverUrl, path, content)
    setSaving(false)
    if (ok) {
      await config.refresh()
      showSaved()
      return true
    }
    setSaveError("Failed to write opencode.json. Changes were not saved.")
    return false
  }

  // ── Tool toggle handlers ──

  async function toggleTool(tool: string, enabled: boolean) {
    setSaving(true)
    const currentTools = (config.project.tools as Record<string, boolean> | undefined) ?? {}
    const patch: Config = {
      tools: { ...currentTools, [tool]: enabled },
    }
    const result = await config.updateProject(patch)
    setSaving(false)
    if (result) showSaved()
  }

  function isToolEnabled(tool: string): boolean {
    const tools = config.project.tools as Record<string, boolean> | undefined
    if (!tools || tools[tool] === undefined) return true // enabled by default
    return tools[tool]
  }

  // ── JSON save handler ──

  async function saveJson() {
    const text = jsonText()
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (e) {
      setSaveError(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    if (parsed === null || Array.isArray(parsed) || typeof parsed !== "object") {
      setSaveError("Config must be a JSON object at the top level.")
      return
    }
    setSaveError(null)
    setSaving(true)
    // Write the full file directly so removed keys are actually deleted
    await writeConfigFile(text)
  }

  return (
    <div class="space-y-6">
      <header>
        <div class="flex items-center justify-between">
          <div>
            <h1 class="text-lg font-medium" style={{ color: "var(--text-strong)" }}>
              项目配置
            </h1>
            <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
              为当前项目配置权限、默认模型和工具访问策略
            </p>
          </div>
          <div class="flex items-center gap-2">
            <Show when={saving()}>
              <Spinner class="w-4 h-4" />
            </Show>
            <Show when={saved()}>
              <span class="text-xs flex items-center gap-1" style={{ color: "var(--icon-success-base)" }}>
                <Check class="w-3 h-3" /> 已保存
              </span>
            </Show>
          </div>
        </div>
        {/* Scope indicator */}
        <div
          class="mt-3 flex items-center gap-2 px-3 py-2 rounded-md text-xs"
          style={{
            background: "var(--surface-inset)",
            color: "var(--text-weak)",
            border: "1px solid var(--border-base)",
          }}
        >
          <Info class="w-3.5 h-3.5 shrink-0" />
          <span>
            已保存到项目中的 <code class="px-1 py-0.5 rounded" style={{ background: "var(--background-base)" }}>opencode.json</code>
            {directory ? ` (${directory})` : ""}
          </span>
        </div>
      </header>

      {/* View toggle */}
      <div class="flex gap-1 p-1 rounded-md" style={{ background: "var(--surface-inset)" }}>
        <button
          onClick={() => setView("form")}
          class="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium transition-colors"
          style={{
            background: view() === "form" ? "var(--background-base)" : "transparent",
            color: view() === "form" ? "var(--text-strong)" : "var(--text-weak)",
            "box-shadow": view() === "form" ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
          }}
        >
          <Settings2 class="w-3.5 h-3.5" />
          表单
        </button>
        <button
          onClick={() => setView("json")}
          class="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium transition-colors"
          style={{
            background: view() === "json" ? "var(--background-base)" : "transparent",
            color: view() === "json" ? "var(--text-strong)" : "var(--text-weak)",
            "box-shadow": view() === "json" ? "0 1px 2px rgba(0,0,0,0.05)" : "none",
          }}
        >
          <Code class="w-3.5 h-3.5" />
          JSON
        </button>
      </div>

      <Show when={config.error()}>
        <div
          class="p-3 rounded-md text-sm"
          style={{
            background: "var(--surface-inset)",
            border: "1px solid var(--border-base)",
            "border-left": "3px solid var(--interactive-critical)",
            color: "var(--interactive-critical)",
          }}
        >
          {config.error()}
        </div>
      </Show>

      <Show when={saveError()}>
        <div
          class="p-3 rounded-md text-sm"
          style={{
            background: "var(--surface-inset)",
            border: "1px solid var(--border-base)",
            "border-left": "3px solid var(--interactive-critical)",
            color: "var(--interactive-critical)",
          }}
        >
          {saveError()}
        </div>
      </Show>

      <Show when={config.initialLoading()}>
        <div class="flex items-center gap-2" style={{ color: "var(--text-weak)" }}>
          <Spinner class="w-4 h-4" />
          <span class="text-sm">正在加载配置...</span>
        </div>
      </Show>

      {/* Form View */}
      <Show when={!config.initialLoading() && view() === "form"}>
        <div class="space-y-6">

          {/* Permissions Section */}
          <section
            class="rounded-lg overflow-hidden"
            style={{
              background: "var(--background-base)",
              border: "1px solid var(--border-base)",
            }}
          >
            <div class="px-4 py-3 flex items-center gap-2" style={{ "border-bottom": "1px solid var(--border-base)" }}>
              <Shield class="w-4 h-4" style={{ color: "var(--text-weak)" }} />
              <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                权限
              </h2>
            </div>
            <div class="divide-y" style={{ "border-color": "var(--border-base)" }}>
              <For each={PERMISSION_TOOLS}>
                {(tool) => {
                  const permission = () => {
                    const p = config.project.permission
                    if (typeof p === "string") return p
                    if (typeof p === "object" && p !== null) return (p as Record<string, unknown>)[tool.key]
                    return undefined
                  }
                  const action = () => getPermissionAction(permission())
                  const patterns = () => getPermissionPatterns(permission())
                  const expanded = () => expandedPerms() === tool.key

                  return (
                    <div class="px-4 py-3">
                      <div class="flex items-center justify-between">
                        <Show when={tool.supportsPatterns} fallback={
                          <span class="flex items-center gap-2 text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                            {tool.label}
                          </span>
                        }>
                          <button
                            class="flex items-center gap-2 text-sm font-medium"
                            style={{ color: "var(--text-strong)" }}
                            onClick={() => setExpandedPerms(expanded() ? null : tool.key)}
                          >
                            <Show when={expanded()} fallback={<ChevronRight class="w-3.5 h-3.5" style={{ color: "var(--text-weak)" }} />}>
                              <ChevronDown class="w-3.5 h-3.5" style={{ color: "var(--text-weak)" }} />
                            </Show>
                            {tool.label}
                            <Show when={patterns().length > 0}>
                              <span
                                class="text-xs px-1.5 py-0.5 rounded"
                                style={{ background: "var(--surface-inset)", color: "var(--text-weak)" }}
                              >
                                {patterns().length} 条规则
                              </span>
                            </Show>
                          </button>
                        </Show>
                        {/* Default action segmented control */}
                        <div class="flex gap-0.5 p-0.5 rounded" style={{ background: "var(--surface-inset)" }}>
                          <For each={ACTION_OPTIONS}>
                            {(opt) => (
                              <button
                                onClick={() => setPermissionDefault(tool.key, opt)}
                                disabled={saving()}
                                class="px-2.5 py-1 rounded text-xs font-medium transition-colors capitalize disabled:opacity-50"
                                style={{
                                  background: action() === opt ? actionColor(opt) : "transparent",
                                  color: action() === opt ? "white" : "var(--text-weak)",
                                }}
                              >
                                {opt}
                              </button>
                            )}
                          </For>
                        </div>
                      </div>

                      {/* Expanded: show patterns (only for tools that support pattern rules) */}
                      <Show when={expanded() && tool.supportsPatterns}>
                        <div class="mt-3 ml-5 space-y-2">
                          <Show when={patterns().length > 0}>
                            <div class="space-y-1">
                              <For each={patterns()}>
                                {(p) => (
                                  <div
                                    class="flex items-center justify-between px-3 py-1.5 rounded text-xs"
                                    style={{ background: "var(--surface-inset)" }}
                                  >
                                    <code class="font-mono" style={{ color: "var(--text-base)" }}>{p.pattern}</code>
                                    <div class="flex items-center gap-2">
                                      <span
                                        class="px-1.5 py-0.5 rounded capitalize font-medium"
                                        style={{
                                          background: actionColor(p.action),
                                          color: "white",
                                        }}
                                      >
                                        {p.action}
                                      </span>
                                      <button
                                        onClick={() => removePermissionPattern(tool.key, p.pattern)}
                                        disabled={saving()}
                                        class="p-0.5 rounded transition-colors opacity-50 hover:opacity-100 disabled:opacity-30"
                                        style={{ color: "var(--icon-critical-base)" }}
                                        title="移除规则"
                                      >
                                        <X class="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </For>
                            </div>
                          </Show>

                          {/* Add pattern form */}
                          <Show when={newPatternTool() === tool.key} fallback={
                            <button
                              onClick={() => setNewPatternTool(tool.key)}
                              class="text-xs hover:underline"
                              style={{ color: "var(--text-interactive-base)" }}
                            >
                              + 添加匹配规则
                            </button>
                          }>
                            <div class="flex items-center gap-2">
                              <input
                                type="text"
                                value={newPatternValue()}
                                onInput={(e) => setNewPatternValue(e.currentTarget.value)}
                                placeholder="例如：*.env 或 src/**"
                                class="flex-1 px-2 py-1 rounded text-xs font-mono"
                                style={{
                                  background: "var(--background-base)",
                                  border: "1px solid var(--border-base)",
                                  color: "var(--text-base)",
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && !saving()) {
                                    addPermissionPattern(tool.key, newPatternValue(), newPatternAction())
                                  }
                                  if (e.key === "Escape") {
                                    setNewPatternTool(null)
                                    setNewPatternValue("")
                                  }
                                }}
                              />
                              <select
                                value={newPatternAction()}
                                onChange={(e) => setNewPatternAction(e.currentTarget.value as PermissionActionConfig)}
                                class="px-2 py-1 rounded text-xs"
                                style={{
                                  background: "var(--background-base)",
                                  border: "1px solid var(--border-base)",
                                  color: "var(--text-base)",
                                }}
                              >
                                <For each={ACTION_OPTIONS}>
                                  {(opt) => <option value={opt}>{opt === "allow" ? "允许" : opt === "ask" ? "询问" : "拒绝"}</option>}
                                </For>
                              </select>
                              <Button
                                onClick={() => addPermissionPattern(tool.key, newPatternValue(), newPatternAction())}
                                variant="primary"
                                size="sm"
                                disabled={!newPatternValue().trim() || saving()}
                              >
                                添加
                              </Button>
                              <button
                                onClick={() => { setNewPatternTool(null); setNewPatternValue("") }}
                                class="p-1 rounded"
                                style={{ color: "var(--text-weak)" }}
                              >
                                <X class="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </Show>
                        </div>
                      </Show>
                    </div>
                  )
                }}
              </For>
            </div>
          </section>

          {/* Model Defaults Section */}
          <section
            class="rounded-lg overflow-hidden"
            style={{
              background: "var(--background-base)",
              border: "1px solid var(--border-base)",
            }}
          >
            <div class="px-4 py-3 flex items-center gap-2" style={{ "border-bottom": "1px solid var(--border-base)" }}>
              <Cpu class="w-4 h-4" style={{ color: "var(--text-weak)" }} />
              <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                默认模型设置
              </h2>
            </div>
            <div class="p-4 space-y-4">
              <div>
                <label class="block text-sm font-medium mb-1.5" style={{ color: "var(--text-base)" }}>
                  默认模型
                </label>
                <select
                  value={config.project.model ?? ""}
                  onChange={(e) => setDefaultModel(e.currentTarget.value)}
                  disabled={saving()}
                  class="w-full px-3 py-2 rounded-md text-sm disabled:opacity-50"
                  style={{
                    background: "var(--background-base)",
                    border: "1px solid var(--border-base)",
                    color: "var(--text-base)",
                  }}
                >
                  <option value="">使用系统默认值</option>
                  <For each={availableModels()}>
                    {(m) => (
                      <option value={m.id}>
                        {m.provider} / {m.name}
                      </option>
                    )}
                  </For>
                </select>
                <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>
                  格式：<code class="px-1 py-0.5 rounded" style={{ background: "var(--surface-inset)" }}>provider/model</code>（例如：anthropic/claude-sonnet-4-5）
                </p>
              </div>

              <div>
                <label class="block text-sm font-medium mb-1.5" style={{ color: "var(--text-base)" }}>
                  默认智能体
                </label>
                <select
                  value={config.project.default_agent ?? ""}
                  onChange={(e) => setDefaultAgent(e.currentTarget.value)}
                  disabled={saving()}
                  class="w-full px-3 py-2 rounded-md text-sm disabled:opacity-50"
                  style={{
                    background: "var(--background-base)",
                    border: "1px solid var(--border-base)",
                    color: "var(--text-base)",
                  }}
                >
                  <option value="">使用系统默认值</option>
                  <For each={providers.agents}>
                    {(agent) => (
                      <option value={agent.name}>{agent.name}</option>
                    )}
                  </For>
                </select>
              </div>
            </div>
          </section>

          {/* Tool Access Section */}
          <section
            class="rounded-lg overflow-hidden"
            style={{
              background: "var(--background-base)",
              border: "1px solid var(--border-base)",
            }}
          >
            <div class="px-4 py-3 flex items-center gap-2" style={{ "border-bottom": "1px solid var(--border-base)" }}>
              <Wrench class="w-4 h-4" style={{ color: "var(--text-weak)" }} />
              <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                工具访问
              </h2>
            </div>
            <div class="divide-y" style={{ "border-color": "var(--border-base)" }}>
              <For each={TOGGLEABLE_TOOLS}>
                {(tool) => {
                  const enabled = () => isToolEnabled(tool.key)

                  return (
                    <div class="px-4 py-3 flex items-center justify-between">
                      <span class="text-sm" style={{ color: "var(--text-base)" }}>{tool.label}</span>
                      <button
                        onClick={() => toggleTool(tool.key, !enabled())}
                        disabled={saving()}
                        class="relative w-10 h-5 rounded-full transition-colors disabled:opacity-50"
                        role="switch"
                        aria-checked={enabled()}
                        aria-label={`切换 ${tool.label} 访问权限`}
                        style={{
                          background: enabled() ? "var(--interactive-base)" : "var(--surface-inset)",
                        }}
                      >
                        <div
                          class="absolute top-0.5 w-4 h-4 rounded-full transition-all"
                          style={{
                            background: "var(--background-base)",
                            left: enabled() ? "calc(100% - 18px)" : "2px",
                          }}
                        />
                      </button>
                    </div>
                  )
                }}
              </For>
            </div>
          </section>

        </div>
      </Show>

      {/* JSON View */}
      <Show when={!config.initialLoading() && view() === "json"}>
        <section
          class="rounded-lg overflow-hidden"
          style={{
            background: "var(--background-base)",
            border: "1px solid var(--border-base)",
          }}
        >
          <div
            class="px-4 py-3 flex items-center justify-between"
            style={{ "border-bottom": "1px solid var(--border-base)" }}
          >
            <div class="flex items-center gap-2">
              <Code class="w-4 h-4" style={{ color: "var(--text-weak)" }} />
              <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                opencode.json
              </h2>
            </div>
            <Button
              onClick={saveJson}
              variant="primary"
              size="sm"
              disabled={saving()}
            >
              <Show when={saving()} fallback={
                <>
                  <Save class="w-3.5 h-3.5" />
                  保存
                </>
              }>
                <Spinner class="w-3.5 h-3.5" />
                保存中...
              </Show>
            </Button>
          </div>

          <div class="p-4">
            <textarea
              value={jsonText()}
              onInput={(e) => {
                setJsonText(e.currentTarget.value)
                setSaveError(null)
              }}
              rows={20}
              class="w-full px-3 py-2 rounded-md text-sm font-mono resize-y"
              style={{
                background: "var(--surface-inset)",
                border: "1px solid var(--border-base)",
                color: "var(--text-base)",
                "min-height": "300px",
                "tab-size": "2",
              }}
              spellcheck={false}
            />
            <p class="text-xs mt-2" style={{ color: "var(--text-weak)" }}>
              Schema: <code class="px-1 py-0.5 rounded" style={{ background: "var(--surface-inset)" }}>https://opencode.ai/config.json</code>
            </p>
          </div>
        </section>
      </Show>
    </div>
  )
}

function actionColor(action: PermissionActionConfig): string {
  if (action === "allow") return "var(--icon-success-base)"
  if (action === "deny") return "var(--interactive-critical)"
  return "var(--icon-warning-base)"
}

function PromptDialog(props: {
  editing: string | null
  title: () => string
  setTitle: (v: string) => void
  text: () => string
  setText: (v: string) => void
  scope: () => PromptScope
  setScope: (v: PromptScope) => void
  canUseProjectScope: boolean
  hasActiveProject: boolean
  saveDisabled: boolean
  onSave: () => void | Promise<void>
  onClose: () => void
  error: string | null
}) {
  const [container, setContainer] = createSignal<HTMLDivElement>()
  const [saving, setSaving] = createSignal(false)
  let titleRef: HTMLInputElement | undefined

  async function handleSave() {
    if (saving()) return
    if (!props.title().trim() || !props.text().trim() || props.saveDisabled) return
    setSaving(true)
    try {
      await props.onSave()
    } finally {
      setSaving(false)
    }
  }

  createEffect(() => {
    const el = container()
    if (!el) return

    // Focus title input on open
    titleRef?.focus()

    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault()
        props.onClose()
        return
      }
      if (e.key !== "Tab") return

      const focusable = el!.querySelectorAll<HTMLElement>(
        'input, textarea, button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
      if (focusable.length === 0) return

      const first = focusable[0]
      const last = focusable[focusable.length - 1]

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last?.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first?.focus()
      }
    }

    document.addEventListener("keydown", handleKey)
    onCleanup(() => document.removeEventListener("keydown", handleKey))
  })

  return (
    <Portal>
      <div
        class="fixed inset-0 z-[100] flex items-center justify-center"
        style={{ background: "rgba(0,0,0,0.5)" }}
        role="presentation"
      >
        <div
          ref={setContainer}
          role="dialog"
          aria-modal="true"
          aria-labelledby="prompt-dialog-title"
          class="w-full max-w-md rounded-lg shadow-xl overflow-hidden"
          style={{
            background: "var(--background-base)",
            border: "1px solid var(--border-base)",
          }}
        >
          <div class="px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
            <h2 id="prompt-dialog-title" class="text-base font-medium" style={{ color: "var(--text-strong)" }}>
              {props.editing ? "编辑提示词" : "添加提示词"}
            </h2>
          </div>
          <div class="p-4 space-y-4">
            <Show when={props.error}>
              <div
                class="px-3 py-2 rounded-md text-sm"
                style={{
                  background: "var(--surface-inset)",
                  border: "1px solid var(--border-base)",
                  "border-left": "3px solid var(--interactive-critical)",
                  color: "var(--interactive-critical)",
                }}
              >
                {props.error}
              </div>
            </Show>
            <div>
              <label class="block text-sm font-medium mb-1" style={{ color: "var(--text-base)" }}>
                标题
              </label>
              <input
                ref={titleRef}
                type="text"
                value={props.title()}
                onInput={(e) => props.setTitle(e.currentTarget.value)}
                placeholder="例如：代码审查"
                class="w-full px-3 py-2 rounded-md text-sm"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                  color: "var(--text-base)",
                }}
              />
            </div>
            <div>
              <label class="block text-sm font-medium mb-1" style={{ color: "var(--text-base)" }}>
                提示词内容
              </label>
              <textarea
                value={props.text()}
                onInput={(e) => props.setText(e.currentTarget.value)}
                placeholder="输入提示词内容..."
                rows={6}
                class="w-full px-3 py-2 rounded-md text-sm resize-y"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                  color: "var(--text-base)",
                  "min-height": "120px",
                }}
              />
            </div>
            <div>
              <label class="block text-sm font-medium mb-1.5" style={{ color: "var(--text-base)" }}>
                范围
              </label>
              <div class="flex gap-2" role="group" aria-label="提示词范围">
                <button
                  type="button"
                  onClick={() => props.setScope("global")}
                  aria-pressed={props.scope() === "global"}
                  class="flex-1 px-3 py-1.5 rounded-md text-sm font-medium transition-colors"
                  style={{
                    background: props.scope() === "global" ? "var(--interactive-base)" : "var(--surface-inset)",
                    color: props.scope() === "global" ? "white" : "var(--text-base)",
                    border: props.scope() === "global" ? "1px solid var(--interactive-base)" : "1px solid var(--border-base)",
                  }}
                >
                  全局
                </button>
                <button
                  type="button"
                  onClick={() => props.setScope("project")}
                  disabled={!props.canUseProjectScope}
                  title={!props.canUseProjectScope ? "请先打开一个项目，才能使用项目级提示词" : undefined}
                  aria-pressed={props.scope() === "project"}
                  class="flex-1 px-3 py-1.5 rounded-md text-sm font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{
                    background: props.scope() === "project" ? "var(--interactive-base)" : "var(--surface-inset)",
                    color: props.scope() === "project" ? "white" : "var(--text-base)",
                    border: props.scope() === "project" ? "1px solid var(--interactive-base)" : "1px solid var(--border-base)",
                  }}
                >
                  项目
                </button>
              </div>
              <p class="text-xs mt-1.5" style={{ color: "var(--text-weak)" }}>
                {props.scope() === "project"
                  ? props.hasActiveProject
                    ? "这条提示词只会出现在当前项目中。"
                    : "这条提示词只会出现在你最近打开的项目中。"
                  : "这条提示词会在所有项目中可用。"}
              </p>
              <Show when={!props.canUseProjectScope}>
                <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>
                  请先打开一个项目，才能使用项目级提示词。
                </p>
              </Show>
            </div>
          </div>
          <div
            class="px-4 py-3 flex justify-end gap-2"
            style={{ "border-top": "1px solid var(--border-base)" }}
          >
            <button
              type="button"
              onClick={props.onClose}
              class="px-4 py-2 text-sm font-medium rounded-md transition-colors"
              style={{
                background: "var(--surface-inset)",
                color: "var(--text-base)",
              }}
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!props.title().trim() || !props.text().trim() || props.saveDisabled || saving()}
              class="px-4 py-2 text-sm font-medium rounded-md transition-colors disabled:opacity-50"
              style={{
                background: "var(--interactive-base)",
                color: "white",
              }}
            >
              {saving() ? "保存中..." : props.editing ? "保存修改" : "保存"}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  )
}
