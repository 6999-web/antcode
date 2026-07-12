import { createSignal, createEffect, createMemo, Show, onMount, onCleanup, Index } from "solid-js"
import { Portal } from "solid-js/web"
import { Check, X, Search, Sparkles } from "lucide-solid"
import { createBackdropDismiss } from "../utils/backdrop"
import { listEffectiveSkillsStrict, type MarketplaceSkill } from "../utils/extended-api"

interface Props {
  sandboxId?: string
  initialFilter?: string
  onSelect?: (skill: MarketplaceSkill) => void
  onSelectMany?: (skills: MarketplaceSkill[]) => void
  onClose: () => void
  requireFilterForKeyboardSelect?: boolean
  multi?: boolean
  selectedIds?: string[]
}

function skillSourceLabel(skill: MarketplaceSkill) {
  const source = typeof skill.metadata?.source === "string" ? skill.metadata.source : skill.scope_type
  if (source === "manual_builtin" || source === "system") return "系统"
  if (source === "upload_zip") return "压缩包"
  if (source === "workspace_package") return "工作区"
  return "个人"
}

function skillPackageSummary(skill: MarketplaceSkill) {
  const parts = [
    typeof skill.metadata?.file_count === "number" ? `${skill.metadata.file_count} 文件` : "",
    typeof skill.metadata?.template_count === "number" ? `${skill.metadata.template_count} 模板` : "",
    typeof skill.metadata?.script_count === "number" ? `${skill.metadata.script_count} 脚本` : "",
    typeof skill.metadata?.asset_count === "number" ? `${skill.metadata.asset_count} 资源` : "",
  ].filter(Boolean)
  return parts.join(" / ")
}

export function SkillPickerDialog(props: Props) {
  const [filter, setFilter] = createSignal(props.initialFilter ?? "")
  const [skills, setSkills] = createSignal<MarketplaceSkill[]>([])
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal("")
  const [activeIndex, setActiveIndex] = createSignal(0)
  const [selectedIds, setSelectedIds] = createSignal<string[]>(props.selectedIds ?? [])
  let inputRef: HTMLInputElement | undefined
  let listRef: HTMLDivElement | undefined

  const filtered = createMemo(() => skills())
  const canKeyboardSelect = createMemo(() => !props.requireFilterForKeyboardSelect || filter().trim().length > 0)
  const selectedSkills = createMemo(() => {
    const ids = new Set(selectedIds())
    return skills().filter((skill) => ids.has(skill.id))
  })

  const isSelected = (skill: MarketplaceSkill) => selectedIds().includes(skill.id)
  const toggleSelected = (skill: MarketplaceSkill) => {
    if (!props.multi) {
      props.onSelect?.(skill)
      props.onClose()
      return
    }
    setSelectedIds((prev) => prev.includes(skill.id) ? prev.filter((id) => id !== skill.id) : [...prev, skill.id])
  }

  const search = async (query: string) => {
    setLoading(true)
    setError("")
    try {
      setSkills(await listEffectiveSkillsStrict({ query, sandboxId: props.sandboxId, limit: 40 }))
    } catch (err) {
      setSkills([])
      setError(err instanceof Error ? err.message : "无法加载 Skills，请稍后重试。")
    } finally {
      setLoading(false)
    }
  }

  createEffect(() => {
    void search(filter())
  })

  createEffect(() => {
    filter()
    setActiveIndex(0)
  })

  createEffect(() => {
    const idx = activeIndex()
    const el = listRef?.querySelector(`[data-index="${idx}"]`)
    if (el) el.scrollIntoView({ block: "nearest" })
  })

  onMount(() => {
    inputRef?.focus()
    const handler = (e: KeyboardEvent) => {
      const items = filtered()
      if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        props.onClose()
      }
      if (e.key === "ArrowDown" && items.length > 0) {
        e.preventDefault()
        setActiveIndex((i) => (i + 1) % items.length)
      }
      if (e.key === "ArrowUp" && items.length > 0) {
        e.preventDefault()
        setActiveIndex((i) => (i - 1 + items.length) % items.length)
      }
      if (e.key === "Enter" && items.length > 0) {
        e.preventDefault()
        if (!canKeyboardSelect()) return
        const item = items[activeIndex()]
        if (item) {
          toggleSelected(item)
        }
      }
    }
    window.addEventListener("keydown", handler, true)
    onCleanup(() => window.removeEventListener("keydown", handler, true))
  })

  const backdrop = createBackdropDismiss(() => props.onClose())

  return (
    <Portal>
      <div
        class="fixed inset-0 z-50 flex items-center justify-center"
        style={{ background: "rgba(0,0,0,0.5)" }}
        onMouseDown={backdrop.onMouseDown}
        onClick={backdrop.onClick}
      >
        <div
          role="dialog"
          aria-modal="true"
          class="w-full max-w-lg rounded-lg shadow-xl overflow-hidden flex flex-col"
          style={{ background: "var(--background-base)", border: "1px solid var(--border-base)", height: "min(520px, 80vh)" }}
        >
          <div class="px-4 py-3 flex items-center justify-between shrink-0" style={{ "border-bottom": "1px solid var(--border-base)" }}>
            <h2 class="text-base font-medium" style={{ color: "var(--text-strong)" }}>{props.multi ? "选择 Skills" : "引用 Skill"}</h2>
            <button onClick={props.onClose} class="p-1 rounded" style={{ color: "var(--icon-weak)" }} aria-label="Close">
              <X class="w-5 h-5" />
            </button>
          </div>
          <div class="px-4 py-2 shrink-0" style={{ "border-bottom": "1px solid var(--border-base)" }}>
            <div class="flex items-center gap-2 px-3 py-2 rounded-lg" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)" }}>
              <Search class="w-4 h-4" style={{ color: "var(--icon-weak)" }} />
              <input
                ref={inputRef}
                value={filter()}
                onInput={(e) => setFilter(e.currentTarget.value)}
                placeholder="搜索 skill..."
                class="flex-1 bg-transparent border-none outline-none text-sm"
                style={{ color: "var(--text-base)" }}
                spellcheck={false}
                autocomplete="off"
              />
            </div>
            <div class="mt-1.5 text-[10px]" style={{ color: "var(--text-weak)" }}>
              方向键选择 - Enter {props.multi ? "切换选择" : "确认"} - Esc 关闭
            </div>
          </div>
          <div ref={listRef} class="flex-1 overflow-y-auto min-h-0">
            <Show when={loading()}>
              <div class="px-4 py-8 text-center" style={{ color: "var(--text-weak)" }}>加载中...</div>
            </Show>
            <Show when={!loading() && error()}>
              <div class="px-4 py-8 text-center text-sm" style={{ color: "var(--danger-base, #dc2626)" }}>
                {error()}
              </div>
            </Show>
            <Show when={!loading() && !error() && filtered().length === 0}>
              <div class="px-4 py-8 text-center text-sm" style={{ color: "var(--text-weak)" }}>
                当前没有可用 Skills，请在后台刷新全局索引，或确认当前容器使用新版 OpenCode 镜像。
              </div>
            </Show>
            <Index each={filtered()}>
              {(skill, idx) => {
                const isActive = () => idx === activeIndex()
                return (
                  <button
                    type="button"
                    data-index={idx}
                    onClick={() => {
                      toggleSelected(skill())
                    }}
                    onMouseEnter={() => setActiveIndex(idx)}
                    class="w-full px-4 py-3 text-left flex items-start gap-3 transition-colors"
                    style={{
                      background: isActive() && canKeyboardSelect() ? "color-mix(in srgb, var(--interactive-base) 15%, transparent)" : "transparent",
                      "border-left": isActive() && canKeyboardSelect() ? "3px solid var(--interactive-base)" : "3px solid transparent",
                    }}
                  >
                    <Show
                      when={props.multi}
                      fallback={<Sparkles class="w-4 h-4 shrink-0 mt-0.5" style={{ color: "var(--icon-weak)" }} />}
                    >
                      <span
                        class="w-4 h-4 shrink-0 mt-0.5 rounded flex items-center justify-center"
                        style={{
                          border: isSelected(skill()) ? "1px solid var(--interactive-base)" : "1px solid var(--border-base)",
                          background: isSelected(skill()) ? "var(--interactive-base)" : "transparent",
                          color: isSelected(skill()) ? "white" : "transparent",
                        }}
                      >
                        <Check class="w-3 h-3" />
                      </span>
                    </Show>
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-2 min-w-0">
                        <div class="text-sm font-medium truncate" style={{ color: "var(--text-strong)" }}>{skill().title || skill().skill_key}</div>
                        <span class="shrink-0 rounded px-1.5 py-0.5 text-[10px]" style={{ background: "var(--surface-inset)", color: "var(--text-weak)", border: "1px solid var(--border-base)" }}>
                          {skillSourceLabel(skill())}
                        </span>
                      </div>
                      <div class="text-xs truncate" style={{ color: "var(--text-weak)" }}>@skill:{skill().skill_key}</div>
                      <div class="mt-1 text-xs line-clamp-2" style={{ color: "var(--text-base)" }}>{skill().summary || "暂无简介"}</div>
                      <Show when={skillPackageSummary(skill())}>
                        <div class="mt-1 text-[10px]" style={{ color: "var(--text-weak)" }}>{skillPackageSummary(skill())}</div>
                      </Show>
                    </div>
                  </button>
                )
              }}
            </Index>
          </div>
          <Show when={props.multi}>
            <div class="px-4 py-3 flex items-center justify-between shrink-0" style={{ "border-top": "1px solid var(--border-base)" }}>
              <div class="text-xs" style={{ color: "var(--text-weak)" }}>已选 {selectedIds().length} 个 Skills，仅对本次会话生效</div>
              <div class="flex items-center gap-2">
                <button type="button" class="px-3 py-1.5 rounded text-sm" style={{ color: "var(--text-base)", border: "1px solid var(--border-base)" }} onClick={props.onClose}>取消</button>
                <button
                  type="button"
                  class="px-3 py-1.5 rounded text-sm"
                  style={{ color: "white", background: "var(--interactive-base)" }}
                  onClick={() => {
                    props.onSelectMany?.(selectedSkills())
                    props.onClose()
                  }}
                >
                  确定
                </button>
              </div>
            </div>
          </Show>
        </div>
      </div>
    </Portal>
  )
}
