import { useNavigate } from "@solidjs/router"
import { useSDK } from "../context/sdk"
import { base64Encode } from "../utils/path"
import { createRootSession } from "../utils/root-session"
import { Plus, Settings } from "lucide-solid"
import { Button } from "../components/ui/button"

// OpenCode Wordmark (same as project-picker)
function AntCodeWordmark(_props: { class?: string }) {
  return (
    <div class="mx-auto w-full md:w-xl opacity-12 text-center text-[var(--text-strong)] text-[clamp(3.5rem,10vw,6rem)] font-extrabold lowercase leading-none tracking-[-0.08em]">
      antcode
    </div>
  )
}

export function Home() {
  const { client, directory } = useSDK()
  const navigate = useNavigate()

  async function createNewSession() {
    if (!directory) return
    try {
      const res = await createRootSession(client, {
        source: "home.createNewSession",
        scope: directory,
      })
      const data = res.data
      if (data) {
        const slug = base64Encode(directory)
        navigate(`/${slug}/session/${data.id}`)
      }
    } catch (e) {
      console.error("Failed to create session:", e)
    }
  }

  function openSettings() {
    if (!directory) return
    const slug = base64Encode(directory)
    navigate(`/${slug}/settings`)
  }

  return (
    <div class="mx-auto mt-40 w-full md:w-auto px-4 max-w-xl">
      {/* Logo */}
      <AntCodeWordmark class="w-full md:w-xl opacity-12 mx-auto" />

      {/* Action buttons - stacked vertically like project-picker */}
      <div class="mt-8 flex flex-col gap-2">
        <Button variant="ghost" size="large" class="justify-start px-3" onClick={createNewSession}>
          <Plus class="w-5 h-5" />
          新建会话
        </Button>
        <Button variant="ghost" size="large" class="justify-start px-3" onClick={openSettings}>
          <Settings class="w-5 h-5" />
          设置
        </Button>
      </div>

      {/* Hint text */}
      <p class="mt-12 text-sm text-center" style={{ color: "var(--text-weak)" }}>
        从侧边栏选择一个会话，或者直接开始新的对话
      </p>
    </div>
  )
}
