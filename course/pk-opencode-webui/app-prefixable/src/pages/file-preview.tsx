import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { useNavigate, useParams, useSearchParams } from "@solidjs/router"
import { AlertTriangle, ArrowLeft, Download, ExternalLink, FileSpreadsheet, FileText, RefreshCw } from "lucide-solid"
import { useBasePath } from "../context/base-path"
import { useSDK } from "../context/sdk"
import {
  documentExtension,
  isDocumentPreviewPath,
  isOfficeDocumentPath,
  workspaceDownloadUrl,
  workspaceRawUrl,
} from "../utils/extended-api"

type TableState =
  | { status: "idle" | "loading" }
  | { status: "ready"; rows: string[][]; totalRows: number; truncated: boolean; engine?: string }
  | { status: "error"; message: string }

type OfficeState =
  | { status: "idle" | "checking" }
  | { status: "ready" }
  | { status: "unavailable"; message: string }

const DELIMITED_EXTENSIONS = new Set(["csv", "tsv"])
const LIGHTWEIGHT_SPREADSHEET_EXTENSIONS = new Set(["xlsx"])
const SPREADSHEET_EXTENSIONS = new Set(["xls", "xlsx", "ods"])
const MAX_TABLE_ROWS = 500
const MAX_TABLE_COLUMNS = 80

function basename(path: string) {
  const idx = path.lastIndexOf("/")
  return idx === -1 ? path : path.slice(idx + 1)
}

function workspacePath(directory: string | undefined, relativePath: string) {
  const normalized = relativePath.replace(/^\/+/, "")
  if (!directory) return normalized
  return `${directory.replace(/\/+$/, "")}/${normalized}`
}

function parseDelimited(text: string, delimiter: "," | "\t") {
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
      if (rows.length < MAX_TABLE_ROWS) rows.push(row.slice(0, MAX_TABLE_COLUMNS))
      row = []
      continue
    }
    cell += char
  }

  if (cell || row.length > 0) {
    row.push(cell)
    totalRows += 1
    if (rows.length < MAX_TABLE_ROWS) rows.push(row.slice(0, MAX_TABLE_COLUMNS))
  }

  return { rows, totalRows, truncated: totalRows > MAX_TABLE_ROWS }
}

function previewMode(path: string): "pdf" | "table" | "office" | "unsupported" {
  const ext = documentExtension(path)
  if (ext === "pdf") return "pdf"
  if (DELIMITED_EXTENSIONS.has(ext) || LIGHTWEIGHT_SPREADSHEET_EXTENSIONS.has(ext)) return "table"
  if (isOfficeDocumentPath(path)) return "office"
  return "unsupported"
}

function documentKind(path: string) {
  const ext = documentExtension(path).toUpperCase()
  if (!ext) return "文档"
  if (ext === "PDF") return "PDF"
  if (ext === "CSV" || ext === "TSV") return `${ext} 表格`
  if (SPREADSHEET_EXTENSIONS.has(ext.toLowerCase())) return `${ext} 电子表格`
  if (isOfficeDocumentPath(path)) return `${ext} Office 文档`
  return `${ext} 文档`
}

function TablePreview(props: { state: TableState; downloadUrl: string }) {
  return (
    <Switch>
      <Match when={props.state.status === "loading"}>
        <PreviewMessage icon="loading" title="正在读取表格" description="正在加载表格内容，稍等一下。" />
      </Match>
      <Match when={props.state.status === "error"}>
        <PreviewMessage
          icon="warning"
          title="轻量表格预览失败"
          description={(props.state as { status: "error"; message: string }).message}
          actionHref={props.downloadUrl}
          actionText="下载原文件"
        />
      </Match>
      <Match when={props.state.status === "ready"}>
        {(() => {
          const ready = props.state as { status: "ready"; rows: string[][]; totalRows: number; truncated: boolean; engine?: string }
          const header = ready.rows[0] || []
          const body = ready.rows.slice(1)
          return (
            <div class="h-full min-h-[calc(100vh-96px)] rounded-xl overflow-hidden flex flex-col" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
              <div class="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-3" style={{ "border-bottom": "1px solid var(--border-base)" }}>
                <div class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>
                  表格预览
                </div>
                <div class="text-xs" style={{ color: "var(--text-weak)" }}>
                  显示 {ready.rows.length} / {ready.totalRows} 行，最多 {MAX_TABLE_COLUMNS} 列
                  <Show when={ready.engine}> · {ready.engine}</Show>
                  <Show when={ready.truncated}> · 已截断大文件</Show>
                </div>
              </div>
              <div class="flex-1 min-h-0 overflow-auto">
                <table class="min-w-full border-separate border-spacing-0 text-xs">
                  <thead>
                    <tr>
                      <For each={header}>
                        {(cell, index) => (
                          <th
                            class="sticky top-0 z-10 max-w-[280px] truncate px-3 py-2 text-left font-semibold"
                            style={{ background: "var(--surface-inset)", color: "var(--text-strong)", border: "1px solid var(--border-base)" }}
                            title={cell}
                          >
                            {cell || `列 ${index() + 1}`}
                          </th>
                        )}
                      </For>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={body.length ? body : ready.rows}>
                      {(row) => (
                        <tr>
                          <For each={row}>
                            {(cell) => (
                              <td
                                class="max-w-[280px] whitespace-pre-wrap break-words px-3 py-2 align-top"
                                style={{ border: "1px solid var(--border-base)", color: "var(--text-base)" }}
                              >
                                {cell}
                              </td>
                            )}
                          </For>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </div>
          )
        })()}
      </Match>
    </Switch>
  )
}

function PreviewMessage(props: { icon: "loading" | "warning" | "file"; title: string; description: string; actionHref?: string; actionText?: string }) {
  return (
    <div
      class="h-full min-h-[420px] rounded-xl flex flex-col items-center justify-center text-center px-6"
      style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}
    >
      <Switch>
        <Match when={props.icon === "loading"}>
          <RefreshCw class="w-10 h-10 mb-3 animate-spin" style={{ color: "var(--text-interactive-base)" }} />
        </Match>
        <Match when={props.icon === "warning"}>
          <AlertTriangle class="w-10 h-10 mb-3" style={{ color: "var(--icon-warning-base, #b45309)" }} />
        </Match>
        <Match when={props.icon === "file"}>
          <FileText class="w-10 h-10 mb-3" style={{ color: "var(--icon-weak)" }} />
        </Match>
      </Switch>
      <h2 class="text-base font-semibold" style={{ color: "var(--text-strong)" }}>{props.title}</h2>
      <p class="mt-2 max-w-md text-sm leading-6" style={{ color: "var(--text-weak)" }}>
        {props.description}
      </p>
      <Show when={props.actionHref && props.actionText}>
        <a
          href={props.actionHref}
          class="mt-4 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm"
          style={{ background: "var(--interactive-base)", color: "var(--text-on-interactive)" }}
        >
          <Download class="w-4 h-4" />
          {props.actionText}
        </a>
      </Show>
    </div>
  )
}

export function FilePreview() {
  const [searchParams] = useSearchParams()
  const params = useParams<{ dir: string }>()
  const navigate = useNavigate()
  const basePath = useBasePath()
  const { directory } = useSDK()
  const [previewKey, setPreviewKey] = createSignal(0)
  const [tableState, setTableState] = createSignal<TableState>({ status: "idle" })
  const [officeState, setOfficeState] = createSignal<OfficeState>({ status: "idle" })

  const filePath = createMemo(() => {
    const value = searchParams.file
    return typeof value === "string" ? value.trim() : ""
  })
  const filename = createMemo(() => basename(filePath()))
  const encodedFile = createMemo(() => encodeURIComponent(filePath()))
  const mode = createMemo(() => previewMode(filePath()))
  const fullWorkspacePath = createMemo(() => workspacePath(directory, filePath()))
  const rawUrl = createMemo(() => workspaceRawUrl(basePath.prefix, fullWorkspacePath()))
  const previewUrl = createMemo(() => {
    if (mode() === "pdf") return rawUrl()
    return basePath.prefix(`/preview/8010/preview?file=${encodedFile()}&format=pdf&v=${previewKey()}`)
  })
  const compatPreviewUrl = createMemo(() => basePath.prefix(`/preview/8010/preview?file=${encodedFile()}&format=html&v=${previewKey()}`))
  const healthUrl = createMemo(() => basePath.prefix(`/preview/8010/health?v=${previewKey()}`))
  const tablePreviewUrl = createMemo(() => basePath.prefix(`/api/ext/table-preview?path=${encodeURIComponent(fullWorkspacePath())}&v=${previewKey()}`))
  const downloadUrl = createMemo(() => workspaceDownloadUrl(basePath.prefix, fullWorkspacePath()))
  const canPreview = createMemo(() => filePath() && isDocumentPreviewPath(filePath()))

  let tableRequest = 0
  createEffect(() => {
    const path = filePath()
    const currentMode = mode()
    const key = previewKey()
    if (!path || currentMode !== "table") return
    const requestID = ++tableRequest
    const ext = documentExtension(path)
    setTableState({ status: "loading" })
    if (DELIMITED_EXTENSIONS.has(ext)) {
      void fetch(rawUrl(), { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error(`读取失败：HTTP ${response.status}`)
          const text = await response.text()
          if (requestID !== tableRequest) return
          const delimiter = ext === "tsv" ? "\t" : ","
          setTableState({ status: "ready", ...parseDelimited(text, delimiter), engine: ext.toUpperCase() })
        })
        .catch((error) => {
          if (requestID !== tableRequest) return
          setTableState({ status: "error", message: error instanceof Error ? error.message : "无法读取表格文件" })
        })
      void key
      return
    }
    void fetch(tablePreviewUrl(), { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null)
        if (!response.ok || !data?.ok) {
          throw new Error(data?.error || data?.hint || `表格预览失败：HTTP ${response.status}`)
        }
        if (requestID !== tableRequest) return
        setTableState({
          status: "ready",
          rows: Array.isArray(data.rows) ? data.rows : [],
          totalRows: typeof data.totalRows === "number" ? data.totalRows : 0,
          truncated: Boolean(data.truncated),
          engine: data.engine === "xlsx-xml" ? "XLSX 轻量解析" : "轻量解析",
        })
      })
      .catch((error) => {
        if (requestID !== tableRequest) return
        setTableState({ status: "error", message: error instanceof Error ? error.message : "无法读取表格文件" })
      })
    void key
  })

  let officeRequest = 0
  createEffect(() => {
    const currentMode = mode()
    const key = previewKey()
    if (currentMode !== "office") return
    const requestID = ++officeRequest
    setOfficeState({ status: "checking" })
    void fetch(healthUrl(), { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`预览服务不可用：HTTP ${response.status}`)
        const data = await response.json().catch(() => null)
        if (requestID !== officeRequest) return
        if (data && data.ok === true && data.libreoffice === true) {
          setOfficeState({ status: "ready" })
        } else {
          setOfficeState({ status: "unavailable", message: "该文件需要完整 Office 转换预览。当前沙箱未启用 Office 预览工具包，请为课程添加 optional_tools=office 或使用 office 运行镜像。" })
        }
      })
      .catch((error) => {
        if (requestID !== officeRequest) return
        setOfficeState({
          status: "unavailable",
          message: error instanceof Error ? error.message : "当前沙箱未启用 Office 预览工具包，请下载文件后查看。",
        })
      })
    void key
  })

  function goBack() {
    navigate(`/${params.dir}/session`)
  }

  function refreshPreview() {
    setPreviewKey((value) => value + 1)
  }

  return (
    <div class="min-h-screen flex flex-col" style={{ background: "var(--background-stronger)", color: "var(--text-base)" }}>
      <header
        class="shrink-0 flex items-center justify-between gap-4 px-5 py-3"
        style={{ background: "var(--background-base)", "border-bottom": "1px solid var(--border-base)" }}
      >
        <div class="min-w-0 flex items-center gap-3">
          <button
            type="button"
            onClick={goBack}
            class="inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm"
            style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-base)" }}
          >
            <ArrowLeft class="w-4 h-4" />
            返回会话
          </button>
          <div class="min-w-0 flex items-center gap-2">
            <Show when={mode() === "table"} fallback={<FileText class="w-5 h-5 shrink-0" style={{ color: "var(--text-interactive-base)" }} />}>
              <FileSpreadsheet class="w-5 h-5 shrink-0" style={{ color: "var(--text-interactive-base)" }} />
            </Show>
            <div class="min-w-0">
              <h1 class="truncate text-sm font-semibold" style={{ color: "var(--text-strong)" }}>
                {filename() || "文档预览"}
              </h1>
              <p class="truncate text-xs" style={{ color: "var(--text-weak)" }}>
                {documentKind(filePath())} · 独立预览
              </p>
            </div>
          </div>
        </div>
        <div class="shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={refreshPreview}
            class="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm"
            style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-base)" }}
          >
            <RefreshCw class="w-4 h-4" />
            刷新
          </button>
          <a
            href={downloadUrl()}
            class="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm"
            style={{ background: "var(--interactive-base)", color: "var(--text-on-interactive)", border: "1px solid transparent" }}
          >
            <Download class="w-4 h-4" />
            下载原文件
          </a>
        </div>
      </header>

      <main class="flex-1 min-h-0 p-4">
        <Show
          when={canPreview()}
          fallback={
            <PreviewMessage
              icon="file"
              title="无法预览该文件"
              description="当前页面只用于 PDF、CSV、Word、Excel、PPT 等文档文件。普通代码文件请返回会话后在代码目录中打开。"
            />
          }
        >
          <Switch>
            <Match when={mode() === "pdf"}>
              <div
                class="h-full min-h-[calc(100vh-96px)] rounded-xl overflow-hidden"
                style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}
              >
                <iframe
                  src={previewUrl()}
                  title={filename() || "PDF 预览"}
                  class="h-full min-h-[calc(100vh-96px)] w-full"
                  style={{ border: "0", background: "var(--surface-base)" }}
                />
              </div>
            </Match>
            <Match when={mode() === "table"}>
              <TablePreview state={tableState()} downloadUrl={downloadUrl()} />
            </Match>
            <Match when={mode() === "office"}>
              <Switch>
                <Match when={officeState().status === "checking"}>
                  <PreviewMessage icon="loading" title="正在检查 Office 预览能力" description="正在确认当前沙箱是否启用了 Office 预览工具包。" />
                </Match>
                <Match when={officeState().status === "unavailable"}>
                  <PreviewMessage
                    icon="warning"
                    title="Office 预览不可用"
                    description={(officeState() as { status: "unavailable"; message: string }).message}
                    actionHref={downloadUrl()}
                    actionText="下载原文件"
                  />
                </Match>
                <Match when={officeState().status === "ready"}>
                  <div
                    class="h-full min-h-[calc(100vh-96px)] rounded-xl overflow-hidden relative"
                    style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}
                  >
                    <iframe
                      src={previewUrl()}
                      title={filename() || "Office 预览"}
                      class="h-full min-h-[calc(100vh-96px)] w-full"
                      style={{ border: "0", background: "var(--surface-base)" }}
                    />
                    <div class="absolute right-4 top-4 flex gap-2">
                      <a
                        href={compatPreviewUrl()}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm shadow-sm"
                        style={{ background: "var(--background-base)", border: "1px solid var(--border-base)", color: "var(--text-base)" }}
                      >
                        <ExternalLink class="w-4 h-4" />
                        兼容预览
                      </a>
                    </div>
                  </div>
                </Match>
              </Switch>
            </Match>
            <Match when={mode() === "unsupported"}>
              <PreviewMessage
                icon="file"
                title="无法预览该文件"
                description="当前文件类型不在文档预览范围内，请下载或返回会话后以普通文件方式打开。"
                actionHref={downloadUrl()}
                actionText="下载原文件"
              />
            </Match>
          </Switch>
        </Show>
      </main>
    </div>
  )
}
