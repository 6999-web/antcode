import { createSignal, Show, For, createMemo, onMount } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { base64Encode } from "../utils/path"
import { formatRelativeTime } from "../utils/time"
import { Folder } from "lucide-solid"
import { ProjectDialog } from "../components/project-dialog"
import { useBranding } from "../context/branding"
import { useBasePath } from "../context/base-path"
import { useRecentProjects } from "../context/recent-projects"
import { createOpencodeClient } from "../sdk/client"
import { useServer } from "../context/server"
import { Button } from "../components/ui/button"

// OpenCode Wordmark
function AntCodeWordmark(_props: { class?: string }) {
  return (
    <div class="mx-auto w-full md:w-xl opacity-12 text-center text-[var(--text-strong)] text-[clamp(3.5rem,10vw,6rem)] font-extrabold lowercase leading-none tracking-[-0.08em]">
      antcode
    </div>
  )
}

// Shorten path for display
function shortenPath(path: string, home: string): string {
  if (home && path.startsWith(home)) {
    return "~" + path.slice(home.length)
  }
  return path
}

/**
 * Project picker - Welcome screen with recent projects and actions.
 * Styled to match upstream OpenCode home page.
 */
export function ProjectPicker() {
  const navigate = useNavigate()
  const branding = useBranding()
  const { serverUrl } = useBasePath()
  const { authHeaders } = useServer()
  const recent = useRecentProjects()
  const [dialogOpen, setDialogOpen] = createSignal(false)
  const [dialogView, setDialogView] = createSignal<"browse" | "clone">("browse")
  const [homeDir, setHomeDir] = createSignal("")

  // Get home directory for path shortening
  onMount(async () => {
    const client = createOpencodeClient({ baseUrl: serverUrl, headers: authHeaders(), throwOnError: false })
    const res = await client.path.get()
    if (res.data?.home) setHomeDir(res.data.home)
  })

  const recentProjects = createMemo(() => recent.projects().slice(0, 5))
  const hasRecent = createMemo(() => recentProjects().length > 0)

  function openDialog(view: "browse" | "clone") {
    setDialogView(view)
    setDialogOpen(true)
  }

  function handleProjectSelect(worktree: string) {
    recent.add(worktree)
    navigate(`/${base64Encode(worktree)}/session`)
  }

  function openRecentProject(path: string) {
    recent.add(path) // Updates lastOpened timestamp
    navigate(`/${base64Encode(path)}/session`)
  }

  return (
    <div class="mx-auto mt-40 w-full md:w-auto px-4 max-w-xl">
      {/* Logo */}
      <AntCodeWordmark class="w-full md:w-xl opacity-12 mx-auto" />

      {/* Powered by branding - directly under logo */}
      <Show when={branding.enabled}>
        <div class="mt-4 flex items-center justify-center gap-2 text-sm" style={{ color: "var(--text-weak)" }}>
          <span>Powered by</span>
          <Show
            when={branding.url}
            fallback={
              <span class="font-medium" style={{ color: "var(--text-strong)" }}>
                {branding.name}
              </span>
            }
          >
            <a
              href={branding.url}
              target="_blank"
              rel="noopener noreferrer"
              class="font-medium transition-opacity hover:opacity-80"
              style={{ color: "var(--text-interactive-base)" }}
            >
              {branding.name}
            </a>
          </Show>
        </div>
      </Show>

      {/* Action buttons - stacked vertically */}
      <div class="mt-8 flex flex-col gap-2">
        <Button variant="ghost" size="large" class="justify-start px-3" onClick={() => openDialog("browse")}>
          <Folder class="w-5 h-5" />
          打开项目
        </Button>
      </div>

      {/* 最近项目 */}
      <Show when={hasRecent()}>
        <div class="mt-12 flex flex-col gap-2">
          <div class="text-sm font-medium pl-3 mb-1" style={{ color: "var(--text-weak)" }}>
            最近项目
          </div>
          <For each={recentProjects()}>
            {(project) => (
              <Button
                variant="ghost"
                size="large"
                class="text-left justify-between px-3 font-mono text-sm"
                onClick={() => openRecentProject(project.path)}
              >
                <span class="truncate">{shortenPath(project.path, homeDir())}</span>
                <span class="text-sm font-sans" style={{ color: "var(--text-weak)" }}>
                  {formatRelativeTime(project.lastOpened)}
                </span>
              </Button>
            )}
          </For>
        </div>
      </Show>

      {/* Project Dialog */}
      <ProjectDialog
        open={dialogOpen()}
        onClose={() => setDialogOpen(false)}
        onSelect={handleProjectSelect}
        initialView={dialogView()}
      />
    </div>
  )
}
