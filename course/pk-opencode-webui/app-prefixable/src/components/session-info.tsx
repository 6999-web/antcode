import { createMemo, createSignal, createEffect, Show, onCleanup } from "solid-js"
import { Portal } from "solid-js/web"
import { useParams } from "@solidjs/router"
import { useSync } from "../context/sync"
import { useProviders } from "../context/providers"
import { ChevronDown, CornerDownLeft, Square, Repeat2 } from "lucide-solid"

interface ModelKey {
  providerID: string
  modelID: string
}

type ModelMeta = {
  id?: string
  name?: string
  family?: string
  status?: string
  release_date?: string
  limit?: { context?: number; input?: number; output?: number }
  reasoning?: boolean
  tool_call?: boolean
  attachment?: boolean
  interleaved?: boolean | { field?: "reasoning_content" | "reasoning_details" }
  modalities?: { input?: string[]; output?: string[] }
  cost?: { input?: number; output?: number; cache_read?: number; cache_write?: number }
}

function obj(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

function num(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined
  return value
}

function str(value: unknown) {
  if (typeof value !== "string") return undefined
  return value
}

function bool(value: unknown) {
  if (typeof value !== "boolean") return undefined
  return value
}

function interleaved(value: unknown): ModelMeta["interleaved"] | undefined {
  if (value === true) return true
  const data = obj(value)
  if (!data) return undefined
  const field = str(data.field)
  if (field === "reasoning_content" || field === "reasoning_details") return { field }
  return undefined
}

function arr(value: unknown) {
  if (!Array.isArray(value)) return undefined
  return value.filter((x): x is string => typeof x === "string")
}

function modelMeta(value: unknown): ModelMeta | undefined {
  const model = obj(value)
  if (!model) return undefined
  const limit = obj(model.limit)
  const modalities = obj(model.modalities)
  const cost = obj(model.cost)
  return {
    id: str(model.id),
    name: str(model.name),
    family: str(model.family),
    status: str(model.status),
    release_date: str(model.release_date),
    limit: {
      context: num(limit?.context),
      input: num(limit?.input),
      output: num(limit?.output),
    },
    reasoning: bool(model.reasoning),
    tool_call: bool(model.tool_call),
    attachment: bool(model.attachment),
    interleaved: interleaved(model.interleaved),
    modalities: {
      input: arr(modalities?.input),
      output: arr(modalities?.output),
    },
    cost: {
      input: num(cost?.input),
      output: num(cost?.output),
      cache_read: num(cost?.cache_read),
      cache_write: num(cost?.cache_write),
    },
  }
}

interface SessionInfoProps {
  input: () => string
  hasInput?: () => boolean
  loading: () => boolean
  processing: () => boolean
  sessionModel: () => ModelKey | null
  variantLabel?: () => string | undefined
  canPickVariant?: () => boolean
  onAbort: () => void
  onAgentClick: () => void
  onModelClick: () => void
  onVariantClick?: () => void
}

export function SessionInfo(props: SessionInfoProps) {
  const params = useParams<{ dir: string; id?: string }>()
  const sync = useSync()
  const providers = useProviders()

  // Sync session data when session ID changes
  createEffect(() => {
    const id = params.id
    if (id) {
      sync.session.sync(id)
    }
  })

  // Resolve friendly model name from providers
  const modelLabel = createMemo(() => {
    const selected = props.sessionModel()
    if (!selected) return null
    const provider = providers.providers.find((p: { id: string }) => p.id === selected.providerID)
    const model = provider?.models[selected.modelID]
    return model?.name || selected.modelID
  })

  const modelInfo = createMemo(() => {
    const selected = props.sessionModel()
    if (!selected) return null
    const provider = providers.providers.find((p: { id: string }) => p.id === selected.providerID)
    const model = modelMeta(provider?.models[selected.modelID])
    return {
      providerID: selected.providerID,
      providerName: provider?.name || selected.providerID,
      modelID: model?.id || selected.modelID,
      modelName: model?.name || selected.modelID,
      family: model?.family,
      status: model?.status,
      releaseDate: model?.release_date,
      contextLimit: model?.limit?.context,
      inputLimit: model?.limit?.input,
      outputLimit: model?.limit?.output,
      reasoning: model?.reasoning,
      toolCall: model?.tool_call,
      attachment: model?.attachment,
      interleaved: model?.interleaved,
      modalitiesInput: model?.modalities?.input,
      modalitiesOutput: model?.modalities?.output,
      costInput: model?.cost?.input,
      costOutput: model?.cost?.output,
      costCacheRead: model?.cost?.cache_read,
      costCacheWrite: model?.cost?.cache_write,
    }
  })

  const modelCapabilities = createMemo(() => {
    const meta = modelInfo()
    if (!meta) return ""
    const input = meta.modalitiesInput ?? []
    const output = meta.modalitiesOutput ?? []
    const list = [
      meta.reasoning ? "reasoning" : "",
      meta.toolCall ? "tools" : "",
      meta.attachment ? "attachments" : "",
      meta.interleaved ? "interleaved" : "",
      input.includes("image") ? "image input" : "",
      input.includes("audio") ? "audio input" : "",
      input.includes("video") ? "video input" : "",
      input.includes("pdf") ? "pdf input" : "",
      output.includes("image") ? "image output" : "",
      output.includes("audio") ? "audio output" : "",
      output.includes("video") ? "video output" : "",
      output.includes("pdf") ? "pdf output" : "",
    ].filter(Boolean)
    return list.join(", ")
  })

  const fmtDate = (value: string) => {
    const dateOnly = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
    if (dateOnly) {
      const y = Number(dateOnly[1])
      const m = Number(dateOnly[2])
      const d = Number(dateOnly[3])
      const date = new Date(Date.UTC(y, m - 1, d))
      if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return value
      return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeZone: "UTC" }).format(date)
    }
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return value
    return new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeZone: "UTC" }).format(date)
  }

  const [showModelPopover, setShowModelPopover] = createSignal(false)
  const [modelPopoverPos, setModelPopoverPos] = createSignal({ top: 0, left: 0 })
  const hasModelPopover = createMemo(() => showModelPopover() && !!modelInfo())
  let modelTriggerRef: HTMLButtonElement | undefined
  let modelPopoverHideTimer: number | undefined

  function clearModelPopoverTimer() {
    if (!modelPopoverHideTimer) return
    window.clearTimeout(modelPopoverHideTimer)
    modelPopoverHideTimer = undefined
  }

  function openModelPopover() {
    clearModelPopoverTimer()
    if (modelTriggerRef) {
      const rect = modelTriggerRef.getBoundingClientRect()
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      const width = Math.min(rem * 20, window.innerWidth - rem)
      const maxLeft = window.innerWidth - width
      setModelPopoverPos({ top: rect.top - 8, left: Math.max(0, Math.min(rect.left, maxLeft)) })
    }
    setShowModelPopover(true)
  }

  function scheduleModelPopoverHide() {
    clearModelPopoverTimer()
    modelPopoverHideTimer = window.setTimeout(() => setShowModelPopover(false), 120)
  }

  onCleanup(clearModelPopoverTimer)

  createEffect(() => {
    const model = props.sessionModel()
    const key = model ? `${model.providerID}:${model.modelID}` : ""
    const id = params.id
    void id
    void key
    setShowModelPopover(false)
  })

  const dirSlug = createMemo(() => params.dir)

  const fmt = (n: number) => n.toLocaleString()
  const hasInput = () => props.hasInput ? props.hasInput() : props.input().trim().length > 0

  return (
    <div class="flex items-center px-2 py-1 text-xs" style={{ color: "var(--text-weak)" }}>
      {/* Left group - info text, truncatable */}
      <div class="flex flex-1 items-center gap-1.5 min-w-0 overflow-hidden whitespace-nowrap [&_button:focus-visible]:outline-offset-[-2px] [&_a:focus-visible]:outline-offset-[-2px]">
        {/* Agent */}
        <Show when={providers.selectedAgent}>
          <button
            type="button"
            class="inline-flex items-center gap-1 h-7 rounded-md px-2 shrink-0 transition-colors hover:opacity-90 cursor-pointer"
            style={{
              color: "var(--text-base)",
              border: "1px solid var(--border-base)",
              background: "var(--surface-inset)",
            }}
            onClick={() => props.onAgentClick()}
            title="选择智能体"
            aria-label="选择智能体"
          >
            <span class="capitalize" style={{ color: "var(--text-base)" }}>
              {providers.selectedAgent}
            </span>
            <ChevronDown class="w-3 h-3 shrink-0" aria-hidden="true" />
          </button>
        </Show>

        <Repeat2 class="w-3.5 h-3.5 shrink-0 opacity-50" aria-hidden="true" />

        {/* Model */}
        <Show when={props.sessionModel()}>
          <button
            ref={modelTriggerRef}
            type="button"
            class="inline-flex items-center gap-1 h-7 rounded-md px-2 min-w-0 max-w-[18rem] transition-colors hover:opacity-90 cursor-pointer"
            style={{
              color: "var(--text-base)",
              border: "1px solid var(--border-base)",
              background: "var(--surface-inset)",
            }}
            onClick={() => {
              clearModelPopoverTimer()
              setShowModelPopover(false)
              props.onModelClick()
            }}
            onMouseEnter={openModelPopover}
            onMouseLeave={scheduleModelPopoverHide}
            onFocus={openModelPopover}
            onBlur={scheduleModelPopoverHide}
            aria-describedby={hasModelPopover() ? "model-info-popover" : undefined}
            title="选择模型"
            aria-label="选择模型"
          >
            <span class="truncate" style={{ color: "var(--text-base)" }}>{modelLabel()}</span>
            <ChevronDown class="w-3 h-3 shrink-0" aria-hidden="true" />
          </button>

          <Show when={hasModelPopover() && modelInfo()}>
            {(meta) => (
              <Portal>
                <div
                  id="model-info-popover"
                  role="tooltip"
                  class="w-80 max-w-[calc(100vw-1rem)] rounded-lg shadow-lg text-xs"
                  style={{
                    position: "fixed",
                    top: `${modelPopoverPos().top}px`,
                    left: `${modelPopoverPos().left}px`,
                    transform: "translateY(-100%)",
                    "z-index": "40",
                    background: "var(--background-base)",
                    border: "1px solid var(--border-base)",
                  }}
                  onMouseEnter={openModelPopover}
                  onMouseLeave={scheduleModelPopoverHide}
                >
                  <div
                    class="px-3 py-2 font-medium"
                    style={{
                      color: "var(--text-strong)",
                      "border-bottom": "1px solid var(--border-base)",
                      background: "var(--surface-inset)",
                      "border-radius": "0.5rem 0.5rem 0 0",
                    }}
                  >
                    模型详情
                  </div>
                  <div class="px-3 py-2 space-y-1.5" style={{ color: "var(--text-base)" }}>
                    <div class="flex justify-between gap-3">
                      <span class="opacity-60 shrink-0">接口</span>
                      <span class="text-right break-all">{meta().providerName} ({meta().providerID})</span>
                    </div>
                    <div class="flex justify-between gap-3">
                      <span class="opacity-60 shrink-0">模型 ID</span>
                      <span class="text-right break-all">{meta().modelID}</span>
                    </div>
                    <div class="flex justify-between gap-3">
                      <span class="opacity-60 shrink-0">名称</span>
                      <span class="text-right break-all">{meta().modelName}</span>
                    </div>

                    <Show when={meta().family}>
                      <div class="flex justify-between gap-3">
                        <span class="opacity-60 shrink-0">系列</span>
                        <span class="text-right">{meta().family}</span>
                      </div>
                    </Show>
                    <Show when={meta().status}>
                      <div class="flex justify-between gap-3">
                        <span class="opacity-60 shrink-0">状态</span>
                        <span class="text-right capitalize">{meta().status}</span>
                      </div>
                    </Show>
                    <Show when={meta().releaseDate}>
                      <div class="flex justify-between gap-3">
                        <span class="opacity-60 shrink-0">发布时间</span>
                        <span class="text-right">{fmtDate(meta().releaseDate!)}</span>
                      </div>
                    </Show>

                    <Show when={meta().contextLimit !== undefined || meta().inputLimit !== undefined || meta().outputLimit !== undefined}>
                      <div class="pt-1" style={{ "border-top": "1px solid var(--border-base)" }}>
                        <Show when={meta().contextLimit !== undefined}>
                          <div class="flex justify-between gap-3">
                            <span class="opacity-60 shrink-0">上下文上限</span>
                            <span class="text-right">{fmt(meta().contextLimit!)}</span>
                          </div>
                        </Show>
                        <Show when={meta().inputLimit !== undefined}>
                          <div class="flex justify-between gap-3">
                            <span class="opacity-60 shrink-0">输入上限</span>
                            <span class="text-right">{fmt(meta().inputLimit!)}</span>
                          </div>
                        </Show>
                        <Show when={meta().outputLimit !== undefined}>
                          <div class="flex justify-between gap-3">
                            <span class="opacity-60 shrink-0">输出上限</span>
                            <span class="text-right">{fmt(meta().outputLimit!)}</span>
                          </div>
                        </Show>
                      </div>
                    </Show>

                    <Show when={modelCapabilities()}>
                      <div class="pt-1" style={{ "border-top": "1px solid var(--border-base)" }}>
                        <div class="flex justify-between gap-3">
                          <span class="opacity-60 shrink-0">能力</span>
                          <span class="text-right">{modelCapabilities()}</span>
                        </div>
                      </div>
                    </Show>

                  </div>
                </div>
              </Portal>
            )}
          </Show>
        </Show>

        <Show when={props.sessionModel() && props.canPickVariant?.()}>
          <button
            type="button"
            class="inline-flex items-center gap-1 h-7 min-w-0 shrink-0 rounded-md px-2 transition-colors hover:opacity-90"
            style={{
              color: "var(--text-base)",
              border: "1px solid var(--border-base)",
              background: "var(--surface-inset)",
            }}
            onClick={() => props.onVariantClick?.()}
            title="设置思考强度"
            aria-label="设置思考强度"
          >
            <span class="truncate" style={{ color: "var(--text-interactive-base)" }}>
              {props.variantLabel?.() || "默认"}
            </span>
            <ChevronDown class="w-3 h-3 shrink-0" aria-hidden="true" />
          </button>
        </Show>

        {/* No provider warning */}
        <Show when={!props.sessionModel() && providers.connected.length === 0}>
          <a href={`/${dirSlug()}/settings`} style={{ color: "var(--text-interactive-base)" }} class="hover:underline">
            请先启用模型接口
          </a>
        </Show>

        <Show when={!props.sessionModel() && providers.connected.length > 0}>
          <span style={{ color: "var(--status-warning-text)" }}>未选择模型</span>
        </Show>
      </div>

      {/* Right group - action controls, always visible */}
      <div class="ml-3 flex items-center shrink-0">
        <Show
          when={props.processing()}
          fallback={
            <Show when={hasInput() && !props.loading()}>
              <span class="flex items-center gap-1 opacity-50" title="按 Enter 发送">
                <span class="font-mono text-[10px] px-1 py-0.5 rounded" style={{ background: "var(--surface-inset)" }}>
                  Enter
                </span>
                <CornerDownLeft class="w-3 h-3" />
              </span>
            </Show>
          }
        >
          <button
            type="button"
            onClick={props.onAbort}
            class="flex items-center gap-1.5 px-2 py-1 rounded transition-colors"
            style={{
              color: "var(--text-critical-base)",
              border: "1px solid var(--border-critical-base)",
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-critical-subtle)")}
            onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
            title="停止生成（Esc Esc）"
          >
            <Square class="w-3 h-3" />
            <span>停止</span>
          </button>
        </Show>
      </div>
    </div>
  )
}
