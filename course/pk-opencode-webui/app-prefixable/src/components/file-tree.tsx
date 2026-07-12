import { createEffect, createMemo, createSignal, For, Match, Show, Switch, untrack } from "solid-js"
import type { FileNode } from "../sdk/client"
import { useFile } from "../context/file"
import { ChevronDown, ChevronRight, Folder } from "lucide-solid"

type Kind = "add" | "del" | "mix"

function kindLabel(kind: Kind) {
  if (kind === "add") return "A"
  if (kind === "del") return "D"
  return "M"
}

function kindColor(kind: Kind) {
  if (kind === "add") return "var(--icon-diff-add-base)"
  if (kind === "del") return "var(--icon-diff-delete-base)"
  return "var(--icon-warning-active)"
}

function extensionInfo(name: string) {
  const lower = name.toLowerCase()
  if (lower.endsWith(".tar.gz")) return { label: "ZIP", color: "#8a9a18" }
  const ext = lower.includes(".") ? lower.split(".").pop() || "" : ""
  switch (ext) {
    case "js":
    case "mjs":
    case "cjs":
      return { label: "JS", color: "#d6b700" }
    case "ts":
    case "tsx":
      return { label: "TS", color: "#3178c6" }
    case "jsx":
      return { label: "JSX", color: "#00a3cc" }
    case "py":
      return { label: "PY", color: "#3776ab" }
    case "json":
      return { label: "{}", color: "#d98900" }
    case "md":
      return { label: "MD", color: "#64748b" }
    case "txt":
    case "log":
    case "csv":
      return { label: "", color: "#2f8ee5" }
    case "html":
      return { label: "<>", color: "#e34f26" }
    case "css":
      return { label: "#", color: "#663399" }
    case "zip":
    case "tgz":
    case "tar":
    case "gz":
    case "rar":
    case "7z":
      return { label: "ZIP", color: "#8a9a18" }
    case "ppt":
    case "pptx":
      return { label: "P", color: "#d24726" }
    case "xls":
    case "xlsx":
      return { label: "X", color: "#217346" }
    case "doc":
    case "docx":
      return { label: "W", color: "#2b579a" }
    case "pdf":
      return { label: "PDF", color: "#d32f2f" }
    case "png":
    case "jpg":
    case "jpeg":
    case "gif":
    case "webp":
    case "svg":
      return { label: "IMG", color: "#0ea5e9" }
    default:
      return { label: "", color: "#2f8ee5" }
  }
}

function FileBadge(props: { name: string }) {
  const info = () => extensionInfo(props.name)
  return (
    <span class="vscode-file-badge" style={{ "--file-badge-color": info().color }}>
      <Show when={info().label} fallback={<span class="vscode-file-badge-page" />}>
        {(label) => label()}
      </Show>
    </span>
  )
}

interface FileTreeProps {
  path: string
  level?: number
  allowed?: readonly string[]
  modified?: readonly string[]
  kinds?: ReadonlyMap<string, Kind>
  active?: string
  showHidden?: boolean
  onFileClick?: (node: FileNode) => void
  onNodeContextMenu?: (node: FileNode, event: MouseEvent) => void
  onDirectoryDrop?: (directoryPath: string, files: File[]) => void
}

export function FileTree(props: FileTreeProps) {
  const file = useFile()
  const level = () => props.level ?? 0
  const [dragPath, setDragPath] = createSignal<string | null>(null)
  const hiddenWorkspaceEntries = new Set([
    ".git",
    ".venv",
    ".course-env-ready",
    ".ignore",
    ".office-preview-cache",
    ".opencode",
    "node_modules",
    "dist",
    "__pycache__",
    ".pytest_cache",
    ".cache",
  ])

  function isHiddenWorkspaceNode(node: FileNode) {
    if (props.showHidden) return false
    const normalized = node.path.replace(/^\/+|\/+$/g, "")
    const name = normalized.split("/").pop() || node.name
    if (hiddenWorkspaceEntries.has(name)) return true
    return normalized.split("/").some((part) => hiddenWorkspaceEntries.has(part))
  }

  // Build filter set for "allowed" mode (changed files only)
  const filter = createMemo(() => {
    const allowed = props.allowed
    if (!allowed) return undefined

    const files = new Set(allowed)
    const dirs = new Set<string>()

    for (const item of allowed) {
      const parts = item.split("/")
      for (let i = 1; i < parts.length; i++) {
        dirs.add(parts.slice(0, i).join("/"))
      }
    }

    return { files, dirs }
  })

  // Build modified set for highlighting
  const marks = createMemo(() => {
    const out = new Set<string>()
    for (const item of props.modified ?? []) out.add(item)
    for (const item of props.kinds?.keys() ?? []) out.add(item)
    if (out.size === 0) return undefined
    return out
  })

  // Auto-expand directories when in filtered mode
  createEffect(() => {
    const current = filter()
    if (!current || level() !== 0) return

    for (const dir of current.dirs) {
      const state = untrack(() => file.tree.state(dir))
      if (!state?.expanded) {
        file.tree.expand(dir)
      }
    }
  })

  // List root directory on mount
  createEffect(() => {
    if (level() !== 0) return
    const state = file.tree.state(props.path)
    if (state?.loaded || state?.loading) return
    void file.tree.list(props.path)
  })

  // List expanded directories
  createEffect(() => {
    const state = file.tree.state(props.path)
    if (!state?.expanded) return
    if (state.loaded || state.loading) return
    void file.tree.list(props.path)
  })

  const nodes = createMemo(() => {
    const children = file.tree.children(props.path)
    const current = filter()
    if (!current) return children.filter((node) => !isHiddenWorkspaceNode(node))

    const parent = (path: string) => {
      const idx = path.lastIndexOf("/")
      return idx === -1 ? "" : path.slice(0, idx)
    }

    const leaf = (path: string) => {
      const idx = path.lastIndexOf("/")
      return idx === -1 ? path : path.slice(idx + 1)
    }

    // Filter to allowed items
    const out = children.filter((node) => {
      if (isHiddenWorkspaceNode(node)) return false
      if (node.type === "file") return current.files.has(node.path)
      return current.dirs.has(node.path)
    })

    const seen = new Set(out.map((n) => n.path))

    // Add virtual entries for items in filter not yet loaded
    for (const dir of current.dirs) {
      if (parent(dir) !== props.path || seen.has(dir)) continue
      out.push({ name: leaf(dir), path: dir, absolute: dir, type: "directory", ignored: false })
      seen.add(dir)
    }

    for (const item of current.files) {
      if (parent(item) !== props.path || seen.has(item)) continue
      out.push({ name: leaf(item), path: item, absolute: item, type: "file", ignored: false })
      seen.add(item)
    }

    // Sort: directories first, then alphabetically
    out.sort((a, b) => {
      if (a.type !== b.type) return a.type === "directory" ? -1 : 1
      return a.name.localeCompare(b.name)
    })

    return out
  })

  const nodeKind = (node: FileNode) => {
    const kind = props.kinds?.get(node.path)
    if (!kind) return undefined
    if (!marks()?.has(node.path)) return undefined
    return kind
  }

  const isActive = (node: FileNode) => {
    const kind = nodeKind(node)
    return !!kind && !node.ignored
  }

  function filesFromDataTransfer(event: DragEvent): File[] {
    const list = event.dataTransfer?.files
    return list ? Array.from(list).filter((file) => file.size >= 0) : []
  }

  return (
    <div class="vscode-file-tree flex flex-col select-none">
      <For each={nodes()}>
        {(node) => {
          const expanded = () => file.tree.state(node.path)?.expanded ?? false
          const kind = () => nodeKind(node)
          const active = () => isActive(node)

          return (
            <Switch>
              <Match when={node.type === "directory"}>
                <div>
                  <button
                    type="button"
                    onClick={() => (expanded() ? file.tree.collapse(node.path) : file.tree.expand(node.path))}
                    onContextMenu={(event) => props.onNodeContextMenu?.(node, event)}
                    onDragEnter={(event) => {
                      if (!props.onDirectoryDrop || filesFromDataTransfer(event).length === 0) return
                      event.preventDefault()
                      event.stopPropagation()
                      setDragPath(node.path)
                    }}
                    onDragOver={(event) => {
                      if (!props.onDirectoryDrop || filesFromDataTransfer(event).length === 0) return
                      event.preventDefault()
                      event.stopPropagation()
                      event.dataTransfer!.dropEffect = "copy"
                      setDragPath(node.path)
                    }}
                    onDragLeave={(event) => {
                      if (!props.onDirectoryDrop) return
                      event.stopPropagation()
                      if (dragPath() === node.path) setDragPath(null)
                    }}
                    onDrop={(event) => {
                      if (!props.onDirectoryDrop) return
                      const files = filesFromDataTransfer(event)
                      if (files.length === 0) return
                      event.preventDefault()
                      event.stopPropagation()
                      setDragPath(null)
                      props.onDirectoryDrop(node.path, files)
                    }}
                    class="vscode-file-row w-full flex items-center gap-1 text-left transition-colors"
                    classList={{
                      "vscode-file-row-drop": dragPath() === node.path,
                    }}
                    style={{ "--tree-indent": `${Math.max(0, 4 + level() * 12)}px` }}
                  >
                    <span class="vscode-file-chevron w-4 h-4 flex items-center justify-center">
                      {expanded() ? <ChevronDown class="w-3 h-3" /> : <ChevronRight class="w-3 h-3" />}
                    </span>
                    <span class="vscode-folder-icon">
                      <Folder class="w-4 h-4" />
                    </span>
                    <span
                      class="flex-1 min-w-0 text-xs truncate"
                      style={{
                        color: active() ? kindColor(kind()!) : node.ignored ? "var(--text-weaker)" : "var(--text-weak)",
                      }}
                    >
                      {node.name}
                    </span>
                    <Show when={kind()}>
                      {(k) => <div class="w-1.5 h-1.5 rounded-full mr-1" style={{ background: kindColor(k()) }} />}
                    </Show>
                  </button>
                  <Show when={expanded()}>
                    <div class="relative">
                      <div
                        class="absolute top-0 bottom-0 w-px pointer-events-none opacity-30"
                        style={{ left: `${Math.max(0, 4 + level() * 12) + 8}px`, background: "var(--vscode-tree-guide)" }}
                      />
                      <FileTree
                        path={node.path}
                        level={level() + 1}
                        allowed={props.allowed}
                        modified={props.modified}
                        kinds={props.kinds}
                        active={props.active}
                        showHidden={props.showHidden}
                        onFileClick={props.onFileClick}
                        onNodeContextMenu={props.onNodeContextMenu}
                        onDirectoryDrop={props.onDirectoryDrop}
                      />
                    </div>
                  </Show>
                </div>
              </Match>
              <Match when={node.type === "file"}>
                <button
                  type="button"
                  onClick={() => props.onFileClick?.(node)}
                  onContextMenu={(event) => props.onNodeContextMenu?.(node, event)}
                  class="vscode-file-row w-full flex items-center gap-1 text-left transition-colors"
                  classList={{ "vscode-file-row-active": node.path === props.active }}
                  style={{ "--tree-indent": `${Math.max(0, 20 + level() * 12)}px` }}
                >
                  <FileBadge name={node.name} />
                  <span
                    class="flex-1 min-w-0 text-xs truncate"
                    style={{
                      color: active()
                        ? kindColor(kind()!)
                        : node.path === props.active
                          ? "var(--vscode-file-text)"
                          : node.ignored
                            ? "var(--text-weaker)"
                            : "var(--text-weak)",
                    }}
                  >
                    {node.name}
                  </span>
                  <Show when={kind()}>
                    {(k) => (
                      <span class="shrink-0 w-4 text-center text-xs font-medium" style={{ color: kindColor(k()) }}>
                        {kindLabel(k())}
                      </span>
                    )}
                  </Show>
                </button>
              </Match>
            </Switch>
          )
        }}
      </For>
      <Show when={nodes().length === 0}>
        <div class="px-3 py-2 text-xs" style={{ color: "var(--text-weak)" }}>
          <Show when={file.tree.state(props.path)?.loading} fallback="空文件夹">
            加载中...
          </Show>
        </div>
      </Show>
    </div>
  )
}
