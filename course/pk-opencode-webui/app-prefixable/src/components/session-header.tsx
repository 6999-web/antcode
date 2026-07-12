import { Show, createMemo } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { Spinner } from "./ui/spinner"
import { usePermission } from "../context/permission"
import { useSDK } from "../context/sdk"
import { ArrowLeft, Users, FileCode, TerminalSquare } from "lucide-solid"
import { base64Encode } from "../utils/path"
import type { Session } from "../sdk/client"

interface SessionHeaderProps {
  session: Session | null | undefined
  modelLabel: string | null
  processing: boolean
  reviewOpened: boolean
  onToggleReview: () => void
  onToggleTerminal: () => void
  instructionsActive: boolean
  onOpenInstructions: () => void
}

export function SessionHeader(props: SessionHeaderProps) {
  const permission = usePermission()
  const { directory } = useSDK()
  const navigate = useNavigate()
  const params = useParams<{ dir: string }>()

  const dirSlug = () => (directory ? base64Encode(directory) : params.dir)
  const parentId = () => props.session?.parentID

  const pendingPermissions = createMemo(() => permission.pendingForSession(props.session?.id ?? ""))

  function navigateToParent() {
    const id = parentId()
    if (!id) return
    navigate(`/${dirSlug()}/session/${id}`)
  }

  return (
    <header
      class="flex items-center justify-between px-4 h-12"
      style={{
        background: "var(--background-base)",
        "border-bottom": "1px solid var(--border-base)",
      }}
    >
      {/* Left side: Session info (read-only) */}
      <div class="flex items-center gap-3 min-w-0">
        {/* Back button for child sessions */}
        <Show when={parentId()}>
          <button
            onClick={navigateToParent}
            class="flex items-center gap-1.5 px-2 py-1 text-xs rounded-md transition-colors"
            style={{
              border: "1px solid var(--border-base)",
              color: "var(--text-base)",
              background: "transparent",
            }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "var(--surface-inset)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
            title="返回上级会话"
          >
            <ArrowLeft class="w-3 h-3" />
            <span>返回</span>
          </button>
        </Show>

        <div class="min-w-0">
          <div class="flex items-center gap-2">
            {/* Sub-agent indicator */}
            <Show when={parentId()}>
              <Users class="w-3.5 h-3.5 shrink-0" style={{ color: "var(--text-interactive-base)" }} />
            </Show>
            <h1
              class="text-sm font-medium truncate"
              style={{ color: "var(--text-strong)" }}
            >
              {props.session?.title || "新建会话"}
            </h1>
          </div>
          <Show when={props.session}>
            <div class="flex items-center gap-2 text-[11px] truncate" style={{ color: "var(--text-weak)" }}>
              <span class="truncate">{parentId() ? "子智能体会话" : props.session?.id}</span>
              <Show when={props.modelLabel}>
                <span aria-hidden="true">-</span>
                <span class="truncate" style={{ color: "var(--text-base)" }}>
                  {props.modelLabel}
                </span>
              </Show>
            </div>
          </Show>
        </div>
      </div>

      {/* Status indicators */}
      <div class="flex items-center gap-3">
        <button
          onClick={props.onToggleReview}
          class="flex items-center gap-1.5 px-2 py-1 text-xs rounded-md transition-colors"
          style={{
            border: "1px solid var(--border-base)",
            color: props.reviewOpened ? "var(--text-interactive-base)" : "var(--text-base)",
            background: props.reviewOpened ? "var(--surface-inset)" : "transparent",
          }}
          onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "var(--surface-inset)")}
          onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = props.reviewOpened ? "var(--surface-inset)" : "transparent")}
          title={props.reviewOpened ? "收起代码目录" : "打开代码目录"}
        >
          <FileCode class="w-3 h-3" />
          <span>代码目录</span>
        </button>

        <button
          onClick={props.onToggleTerminal}
          class="flex items-center gap-1.5 px-2 py-1 text-xs rounded-md transition-colors"
          style={{
            border: "1px solid var(--border-base)",
            color: "var(--text-base)",
            background: "transparent",
          }}
          onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "var(--surface-inset)")}
          onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
          title="打开或关闭终端"
        >
          <TerminalSquare class="w-3 h-3" />
          <span>终端</span>
        </button>

        {/* Permission Auto-Accept Indicator */}
        <Show when={permission.autoAcceptEnabled()}>
          <button
            onClick={permission.toggleAutoAccept}
            class="flex items-center gap-1.5 px-2 py-1 text-xs rounded-md transition-colors"
            style={{
              border: "1px solid var(--border-base)",
              color: "var(--text-base)",
            }}
            onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.background = "var(--surface-inset)")}
            onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.background = "transparent")}
            title="正在自动批准文件操作权限（点击可关闭）"
          >
            <div class="w-1.5 h-1.5 rounded-full" style={{ background: "var(--icon-success-base)" }} />
            <span>自动批准</span>
          </button>
        </Show>

        {/* Pending Permissions Indicator */}
        <Show when={!permission.autoAcceptEnabled() && pendingPermissions().length > 0}>
          <div
            class="flex items-center gap-1.5 px-2 py-1 text-xs rounded-md"
            style={{
              border: "1px solid var(--interactive-base)",
              color: "var(--text-interactive-base)",
              background: "var(--surface-inset)",
            }}
          >
            <div class="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: "var(--interactive-base)" }} />
            <span>{pendingPermissions().length} 项待处理</span>
          </div>
        </Show>

        {/* Processing indicator */}
        <Show when={props.processing}>
          <div class="flex items-center gap-1.5 text-xs" style={{ color: "var(--text-interactive-base)" }}>
            <Spinner class="w-3.5 h-3.5" />
            <span>处理中...</span>
          </div>
        </Show>

      </div>
    </header>
  )
}
