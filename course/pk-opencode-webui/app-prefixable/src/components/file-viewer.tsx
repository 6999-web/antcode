import { createMemo, createEffect, createSignal, Show, Match, Switch } from "solid-js"
import { Portal } from "solid-js/web"
import { useFile } from "../context/file"
import { useBasePath } from "../context/base-path"
import { useSDK } from "../context/sdk"
import { documentViewerUrl, isDocumentPreviewPath, workspaceDownloadUrl, writeFile } from "../utils/extended-api"
import { Spinner } from "./ui/spinner"
import { Download, ExternalLink, FileCode, FileText, RefreshCw, Save, X } from "lucide-solid"

interface FileViewerProps {
  path: string
  onDirtyChange?: (path: string, dirty: boolean) => void
}

function getLanguage(path: string) {
  // Extract basename first to handle files like "dir/Dockerfile"
  const idx = path.lastIndexOf("/")
  const filename = idx === -1 ? path : path.slice(idx + 1)
  const lower = filename.toLowerCase()

  // Handle extensionless files
  if (lower === "dockerfile") return "dockerfile"
  if (lower === "makefile") return "makefile"

  const ext = filename.split(".").pop()?.toLowerCase()
  switch (ext) {
    case "ts":
    case "tsx":
      return "typescript"
    case "js":
    case "jsx":
      return "javascript"
    case "py":
      return "python"
    case "go":
      return "go"
    case "rs":
      return "rust"
    case "md":
      return "markdown"
    case "json":
      return "json"
    case "css":
      return "css"
    case "html":
      return "html"
    case "yaml":
    case "yml":
      return "yaml"
    case "sh":
    case "bash":
      return "bash"
    case "sql":
      return "sql"
    case "toml":
      return "toml"
    case "xml":
      return "xml"
    case "java":
      return "java"
    case "c":
      return "c"
    case "cpp":
    case "cc":
    case "cxx":
      return "cpp"
    case "h":
    case "hpp":
      return "cpp"
    case "rb":
      return "ruby"
    case "php":
      return "php"
    case "swift":
      return "swift"
    case "kt":
    case "kts":
      return "kotlin"
    case "scala":
      return "scala"
    case "vue":
      return "vue"
    case "svelte":
      return "svelte"
    case "dockerfile":
      return "dockerfile"
    default:
      return undefined
  }
}

function isTextLike(path: string, mimeType?: string) {
  if (mimeType?.startsWith("text/")) return true
  if (mimeType && ["application/json", "application/xml", "application/javascript", "application/x-yaml"].includes(mimeType)) {
    return true
  }

  const filename = path.split("/").pop()?.toLowerCase() ?? ""
  if (["dockerfile", "makefile", ".env", ".gitignore", ".npmrc"].includes(filename)) return true

  const ext = filename.split(".").pop()
  return !!ext && [
    "txt", "md", "mdx", "json", "jsonl", "ts", "tsx", "js", "jsx", "mjs", "cjs",
    "css", "scss", "less", "html", "htm", "xml", "yaml", "yml", "toml", "ini",
    "env", "sh", "bash", "zsh", "fish", "py", "go", "rs", "java", "kt", "kts",
    "swift", "c", "h", "cpp", "cc", "cxx", "hpp", "cs", "php", "rb", "lua",
    "sql", "csv", "tsv", "log", "conf", "config", "dockerignore",
  ].includes(ext)
}

function draftKey(path: string) {
  return `antcode.fileDraft.${path}`
}

function readDraft(path: string) {
  try {
    return window.localStorage.getItem(draftKey(path))
  } catch {
    return null
  }
}

function writeDraft(path: string, content: string | null) {
  try {
    if (content === null) {
      window.localStorage.removeItem(draftKey(path))
    } else {
      window.localStorage.setItem(draftKey(path), content)
    }
  } catch {
    // Draft persistence is helpful but not critical.
  }
}

export function FileViewer(props: FileViewerProps) {
  const file = useFile()
  const basePath = useBasePath()
  const { directory, url } = useSDK()
  const [draft, setDraft] = createSignal("")
  const [baseContent, setBaseContent] = createSignal("")
  const [saving, setSaving] = createSignal(false)
  const [status, setStatus] = createSignal<string | null>(null)
  const [confirmDialog, setConfirmDialog] = createSignal<{
    title: string
    message: string
    confirmText: string
    resolve: (value: boolean) => void
  } | null>(null)

  // Load file when path changes
  createEffect(() => {
    if (props.path) {
      void file.load(props.path)
    }
  })

  const state = createMemo(() => file.get(props.path))
  const content = createMemo(() => state()?.content?.content ?? "")
  const lang = createMemo(() => getLanguage(props.path))

  // Safe image formats - block SVG to prevent XSS
  const SAFE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"])

  const isImage = createMemo(() => {
    const s = state()
    const mime = s?.content?.mimeType
    return s?.content?.encoding === "base64" && mime && SAFE_IMAGE_TYPES.has(mime)
  })

  const imageUrl = createMemo(() => {
    if (!isImage()) return undefined
    const s = state()
    return `data:${s?.content?.mimeType};base64,${s?.content?.content}`
  })

  const isBinary = createMemo(() => state()?.content?.type === "binary")
  const isPreviewable = createMemo(() => isDocumentPreviewPath(props.path))
  const isEditable = createMemo(() => {
    const s = state()
    if (!s?.loaded || isBinary() || isImage() || isPreviewable()) return false
    return isTextLike(props.path, s.content?.mimeType)
  })
  const isDirty = createMemo(() => isEditable() && draft() !== baseContent())
  const documentPreviewPageUrl = createMemo(() => documentViewerUrl(basePath.prefix, directory, props.path))
  const previewDownloadUrl = createMemo(() => workspaceDownloadUrl(basePath.prefix, workspacePath(props.path)))

  createEffect(() => {
    const s = state()
    if (!props.path || !s?.loaded || !isEditable()) return
    const saved = content()
    const restored = readDraft(props.path)
    const nextDraft = restored ?? saved
    setBaseContent(saved)
    setDraft(nextDraft)
    props.onDirtyChange?.(props.path, nextDraft !== saved)
  })

  createEffect(() => {
    if (!props.path || !state()?.loaded || !isEditable()) return
    const dirty = isDirty()
    writeDraft(props.path, dirty ? draft() : null)
    props.onDirtyChange?.(props.path, dirty)
  })

  function workspacePath(relativePath: string) {
    const normalized = relativePath.replace(/^\/+/, "")
    if (!directory) return normalized
    return `${directory.replace(/\/+$/, "")}/${normalized}`
  }

  async function saveDraft() {
    if (!isEditable() || saving()) return
    setSaving(true)
    setStatus("正在保存...")
    const nextContent = draft()
    const ok = await writeFile(url, workspacePath(props.path), nextContent)
    if (ok) {
      setBaseContent(nextContent)
      writeDraft(props.path, null)
      props.onDirtyChange?.(props.path, false)
      await file.load(props.path, { force: true })
      setStatus("已保存")
      window.setTimeout(() => setStatus(null), 1800)
    } else {
      setStatus("保存失败")
    }
    setSaving(false)
  }

  function askConfirm(input: { title: string; message: string; confirmText?: string }) {
    const previous = confirmDialog()
    if (previous) previous.resolve(false)
    return new Promise<boolean>((resolve) => {
      setConfirmDialog({
        title: input.title,
        message: input.message,
        confirmText: input.confirmText || "确定",
        resolve,
      })
    })
  }

  function closeConfirmDialog(value: boolean) {
    const current = confirmDialog()
    if (!current) return
    setConfirmDialog(null)
    current.resolve(value)
  }

  async function reloadFile() {
    if (isDirty()) {
      const confirmed = await askConfirm({
        title: "重新加载文件",
        message: "当前文件有未保存修改，确认放弃这些修改并重新加载吗？",
        confirmText: "重新加载",
      })
      if (!confirmed) return
      writeDraft(props.path, null)
      props.onDirtyChange?.(props.path, false)
    }
    setStatus("正在重新加载...")
    await file.load(props.path, { force: true })
    setStatus(null)
  }

  return (
    <div class="flex-1 overflow-auto min-h-0">
      <Switch>
        <Match when={state()?.loading}>
          <div class="flex items-center justify-center gap-2 p-8">
            <Spinner class="w-4 h-4" />
            <span class="text-xs" style={{ color: "var(--text-weak)" }}>
              Loading file...
            </span>
          </div>
        </Match>
        <Match when={state()?.error}>
          {(err) => (
            <div class="flex flex-col items-center justify-center h-full text-center px-4">
              <FileCode class="w-8 h-8 mb-2" style={{ color: "var(--icon-critical-base)", opacity: 0.5 }} />
              <span class="text-xs" style={{ color: "var(--text-weak)" }}>
                {err()}
              </span>
            </div>
          )}
        </Match>
        <Match when={state()?.loaded && isImage()}>
          <div class="p-4 flex justify-center">
            <img src={imageUrl()} alt={props.path} class="max-w-full max-h-[60vh]" />
          </div>
        </Match>
        <Match when={state()?.loaded && isPreviewable()}>
          <div class="h-full min-h-[420px] flex items-center justify-center p-4">
            <div
              class="w-full max-w-sm rounded-xl px-5 py-6 text-center shadow-sm"
              style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}
            >
              <FileText class="w-10 h-10 mx-auto mb-3" style={{ color: "var(--text-interactive-base)" }} />
              <h2 class="text-sm font-semibold" style={{ color: "var(--text-strong)" }}>请在新页面预览文档</h2>
              <p class="mt-2 text-xs leading-5" style={{ color: "var(--text-weak)" }}>
                PDF、CSV、Word、Excel、PPT 等文档会使用独立预览页展示，避免挤在右侧栏里影响阅读。
              </p>
              <div class="mt-4 flex justify-center gap-2">
                <a
                  href={documentPreviewPageUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs"
                  style={{ background: "var(--interactive-base)", color: "var(--text-on-interactive)" }}
                >
                  <ExternalLink class="w-3.5 h-3.5" />
                  新页面预览
                </a>
                <a
                  href={previewDownloadUrl()}
                  class="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs"
                  style={{ background: "var(--surface-inset)", color: "var(--text-base)", border: "1px solid var(--border-base)" }}
                >
                  <Download class="w-3.5 h-3.5" />
                  下载
                </a>
              </div>
            </div>
          </div>
        </Match>
        <Match when={state()?.loaded && isBinary()}>
          <div class="flex flex-col items-center justify-center h-full text-center px-4">
            <FileCode class="w-8 h-8 mb-2" style={{ color: "var(--icon-weak)", opacity: 0.3 }} />
            <div class="text-xs" style={{ color: "var(--text-weak)" }}>
              Binary file cannot be displayed
            </div>
          </div>
        </Match>
        <Match when={state()?.loaded}>
          <div class="p-2 h-full min-h-[420px]">
            <div class="rounded overflow-hidden h-full flex flex-col" style={{ border: "1px solid var(--border-base)" }}>
              <div
                class="px-3 py-1.5 text-xs flex items-center justify-between gap-3 shrink-0"
                style={{ background: "var(--surface-inset)", color: "var(--text-base)" }}
              >
                <div class="min-w-0 flex items-center gap-2">
                  <FileCode class="w-3.5 h-3.5 shrink-0" style={{ color: "var(--icon-weak)" }} />
                  <span class="truncate">{props.path}</span>
                  <Show when={isDirty()}>
                    <span class="shrink-0 text-[11px]" style={{ color: "var(--interactive-base)" }}>
                      未保存
                    </span>
                  </Show>
                </div>
                <div class="shrink-0 flex items-center gap-2">
                  <Show when={status()}>
                    <span class="text-[11px]" style={{ color: "var(--text-weak)" }}>
                      {status()}
                    </span>
                  </Show>
                  <button
                    type="button"
                    onClick={() => { void reloadFile() }}
                    class="inline-flex items-center gap-1 rounded px-2 py-1 text-xs"
                    style={{ background: "var(--surface-base)", color: "var(--text-base)", border: "1px solid var(--border-base)" }}
                    title="重新加载"
                  >
                    <RefreshCw class="w-3.5 h-3.5" />
                    刷新
                  </button>
                  <button
                    type="button"
                    onClick={() => { void saveDraft() }}
                    disabled={!isDirty() || saving()}
                    class="inline-flex items-center gap-1 rounded px-2 py-1 text-xs disabled:opacity-50"
                    style={{ background: "var(--interactive-base)", color: "var(--text-on-interactive)", border: "1px solid transparent" }}
                    title="保存 Ctrl+S"
                  >
                    <Save class="w-3.5 h-3.5" />
                    保存
                  </button>
                </div>
              </div>
              <div class="flex-1 min-h-0">
                <Show
                  when={isEditable()}
                  fallback={<div class="p-4 text-xs" style={{ color: "var(--text-weak)" }}>当前文件类型只支持预览或下载</div>}
                >
                  <textarea
                    value={draft()}
                    spellcheck={false}
                    class="w-full h-full min-h-[360px] resize-none outline-none p-3 text-xs leading-5"
                    style={{
                      background: "var(--background-base)",
                      color: "var(--text-base)",
                      "font-family": "var(--font-mono)",
                      "tab-size": 2,
                    }}
                    onInput={(event) => setDraft(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
                        event.preventDefault()
                        void saveDraft()
                      }
                      if (event.key === "Tab") {
                        event.preventDefault()
                        const target = event.currentTarget
                        const start = target.selectionStart
                        const end = target.selectionEnd
                        const next = `${draft().slice(0, start)}  ${draft().slice(end)}`
                        setDraft(next)
                        queueMicrotask(() => {
                          target.selectionStart = start + 2
                          target.selectionEnd = start + 2
                        })
                      }
                    }}
                    aria-label={`${props.path} 编辑器`}
                  />
                </Show>
              </div>
            </div>
          </div>
        </Match>
        <Match when={!state()}>
          <div class="flex flex-col items-center justify-center h-full text-center px-4">
            <FileCode class="w-8 h-8 mb-2" style={{ color: "var(--icon-weak)", opacity: 0.3 }} />
            <span class="text-xs" style={{ color: "var(--text-weak)" }}>
              Select a file to view
            </span>
          </div>
        </Match>
      </Switch>
      <Show when={confirmDialog()}>
        {(dialog) => (
          <Portal>
            <div
              class="fixed inset-0 z-[300] flex items-start justify-center px-4 pt-[12vh]"
              style={{ background: "color-mix(in srgb, var(--background-base) 45%, transparent)" }}
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) closeConfirmDialog(false)
              }}
            >
              <div
                class="w-full max-w-sm rounded-lg shadow-xl"
                style={{
                  background: "var(--background-base)",
                  border: "1px solid var(--border-base)",
                }}
                role="dialog"
                aria-modal="true"
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault()
                    closeConfirmDialog(false)
                  }
                }}
              >
                <div class="flex items-center justify-between px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                  <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                    {dialog().title}
                  </h2>
                  <button
                    type="button"
                    class="p-1 rounded-md hover:bg-black/5 dark:hover:bg-white/5"
                    style={{ color: "var(--icon-weak)" }}
                    onClick={() => closeConfirmDialog(false)}
                    aria-label="关闭"
                  >
                    <X class="w-4 h-4" />
                  </button>
                </div>
                <p class="px-4 py-4 text-sm leading-6" style={{ color: "var(--text-base)" }}>
                  {dialog().message}
                </p>
                <div class="flex justify-end gap-2 px-4 py-3" style={{ "border-top": "1px solid var(--border-base)" }}>
                  <button
                    type="button"
                    class="px-3 py-1.5 rounded-md text-sm transition-colors"
                    style={{
                      background: "transparent",
                      border: "1px solid var(--border-base)",
                      color: "var(--text-base)",
                    }}
                    onClick={() => closeConfirmDialog(false)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    class="px-3 py-1.5 rounded-md text-sm transition-colors"
                    style={{
                      background: "var(--interactive-base)",
                      color: "var(--text-on-interactive)",
                    }}
                    onClick={() => closeConfirmDialog(true)}
                    ref={(el) => queueMicrotask(() => el.focus())}
                  >
                    {dialog().confirmText}
                  </button>
                </div>
              </div>
            </div>
          </Portal>
        )}
      </Show>
    </div>
  )
}
