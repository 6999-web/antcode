import { createEffect, createMemo, onCleanup, onMount } from "solid-js"
import { Terminal as XTerm } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import "@xterm/xterm/css/xterm.css"
import { useSDK } from "../context/sdk"
import { useTheme } from "../context/theme"
import type { ILink, ITheme } from "@xterm/xterm"

const PANEL_FOCUS_KEYS = new Set(["1", "2", "3", "4"])
const URL_RE = /\bhttps?:\/\/[^\s"'<>\\]+/g

const lightTheme: ITheme = {
  background: "#fcfcfc",
  foreground: "#211e1e",
  cursor: "#211e1e",
  cursorAccent: "#fcfcfc",
  selectionBackground: "rgba(33, 30, 30, 0.2)",
  selectionForeground: "#211e1e",
  black: "#211e1e",
  red: "#dc2626",
  green: "#16a34a",
  yellow: "#ca8a04",
  blue: "#2563eb",
  magenta: "#9333ea",
  cyan: "#0891b2",
  white: "#f3f4f6",
  brightBlack: "#6b7280",
  brightRed: "#ef4444",
  brightGreen: "#22c55e",
  brightYellow: "#eab308",
  brightBlue: "#3b82f6",
  brightMagenta: "#a855f7",
  brightCyan: "#06b6d4",
  brightWhite: "#ffffff",
}

const darkTheme: ITheme = {
  background: "#191515",
  foreground: "#d4d4d4",
  cursor: "#d4d4d4",
  cursorAccent: "#191515",
  selectionBackground: "rgba(212, 212, 212, 0.25)",
  selectionForeground: "#d4d4d4",
  black: "#27272a",
  red: "#f87171",
  green: "#4ade80",
  yellow: "#facc15",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#22d3ee",
  white: "#e4e4e7",
  brightBlack: "#71717a",
  brightRed: "#fca5a5",
  brightGreen: "#86efac",
  brightYellow: "#fde047",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#67e8f9",
  brightWhite: "#fafafa",
}

function getSandboxPreviewURL(raw: string): string {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return raw
  }

  const host = parsed.hostname.toLowerCase()
  if (!parsed.port || (host !== "localhost" && host !== "127.0.0.1" && host !== "0.0.0.0" && !host.startsWith("172."))) {
    return raw
  }

  const match = window.location.pathname.match(/^\/sandbox\/([^/]+)(?:\/|$)/)
  if (!match?.[1]) return raw

  return `${window.location.origin}/sandbox/${encodeURIComponent(decodeURIComponent(match[1]))}/preview/${parsed.port}${parsed.pathname}${parsed.search}${parsed.hash}`
}

function installPreviewLinkProvider(term: XTerm) {
  term.registerLinkProvider({
    provideLinks(bufferLineNumber, callback) {
      const line = term.buffer.active.getLine(bufferLineNumber - 1)
      if (!line) {
        callback(undefined)
        return
      }

      const text = line.translateToString(true)
      const links: ILink[] = []
      for (const match of text.matchAll(URL_RE)) {
        const raw = match[0].replace(/[),.;\]]+$/, "")
        const index = match.index ?? 0
        const target = getSandboxPreviewURL(raw)
        links.push({
          range: {
            start: { x: index + 1, y: bufferLineNumber },
            end: { x: index + raw.length + 1, y: bufferLineNumber },
          },
          text: raw,
          activate(event) {
            event.preventDefault()
            window.open(target, "_blank", "noopener,noreferrer")
          },
          hover(_event, text) {
            const next = getSandboxPreviewURL(text)
            if (next !== text) {
              term.element?.setAttribute("title", next)
            }
          },
          leave() {
            term.element?.removeAttribute("title")
          },
        })
      }
      callback(links.length > 0 ? links : undefined)
    },
  })
}

export interface TerminalProps {
  ptyId: string
  onClose?: () => void
}

export function Terminal(props: TerminalProps) {
  const { client, url, directory } = useSDK()
  const appTheme = useTheme()
  let container!: HTMLDivElement
  let term: XTerm | undefined
  let fitAddon: FitAddon | undefined
  let ws: WebSocket | undefined
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const activeTheme = createMemo(() => appTheme.resolved() === "dark" ? darkTheme : lightTheme)

  function connect() {
    if (disposed || !term) return

    // Build WebSocket URL
    const wsUrl =
      url.replace(/^http/, "ws") + `/pty/${props.ptyId}/connect?directory=${encodeURIComponent(directory || "")}`
    console.log("[Terminal] Connecting to:", wsUrl)

    ws = new WebSocket(wsUrl)

    ws.addEventListener("open", () => {
      console.log("[Terminal] WebSocket connected")

      // Send initial size after connection
      if (term) {
        client.pty
          .update({
            ptyID: props.ptyId,
            size: { cols: term.cols, rows: term.rows },
          })
          .then(() => {
            console.log("[Terminal] Size updated:", term?.cols, "x", term?.rows)
          })
          .catch((e) => {
            console.error("[Terminal] Failed to update size:", e)
          })
      }
    })

    ws.addEventListener("message", (event) => {
      term?.write(event.data)
    })

    ws.addEventListener("error", (e) => {
      console.error("[Terminal] WebSocket error:", e)
    })

    ws.addEventListener("close", (event) => {
      console.log("[Terminal] WebSocket closed:", event.code, event.reason)

      // Reconnect on abnormal close (but not if we're disposing)
      if (!disposed && event.code !== 1000) {
        console.log("[Terminal] Scheduling reconnect...")
        reconnectTimer = setTimeout(() => connect(), 2000)
      }
    })
  }

  onMount(() => {
    console.log("[Terminal] Mounting, ptyId:", props.ptyId)

    // Create terminal with current theme
    term = new XTerm({
      cursorBlink: true,
      cursorStyle: "bar",
      fontSize: 14,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      theme: activeTheme(),
      scrollback: 10000,
    })

    // Add fit addon
    fitAddon = new FitAddon()
    term.loadAddon(fitAddon)
    installPreviewLinkProvider(term)

    // Open terminal in container
    term.open(container)
    console.log("[Terminal] Terminal opened in container")

    // Let plain Ctrl+1-4 pass through to the browser for panel focus shortcuts
    // Exclude AltGr (reports as Ctrl+Alt) to avoid breaking locale-specific input
    term.attachCustomKeyEventHandler((event) => {
      if (event.ctrlKey && !event.altKey && !event.metaKey && PANEL_FOCUS_KEYS.has(event.key))
        return false
      return true
    })

    // Send terminal input to WebSocket
    term.onData((data) => {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(data)
      }
    })

    // Handle resize
    term.onResize((size) => {
      console.log("[Terminal] Resize:", size.cols, "x", size.rows)
      if (ws?.readyState === WebSocket.OPEN) {
        client.pty
          .update({
            ptyID: props.ptyId,
            size: { cols: size.cols, rows: size.rows },
          })
          .catch(() => {})
      }
    })

    // Delay fit and connect to ensure container is properly sized
    setTimeout(() => {
      if (fitAddon && container.offsetWidth > 0 && container.offsetHeight > 0) {
        console.log("[Terminal] Container size:", container.offsetWidth, "x", container.offsetHeight)
        fitAddon.fit()
        console.log("[Terminal] Terminal size after fit:", term?.cols, "x", term?.rows)
      } else {
        console.warn("[Terminal] Container has no size yet")
      }
      connect()
    }, 100)

    // Window resize handler
    const handleResize = () => {
      if (fitAddon && container.offsetWidth > 0 && container.offsetHeight > 0) {
        fitAddon.fit()
      }
    }
    window.addEventListener("resize", handleResize)

    // Use ResizeObserver to detect container size changes
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
          setTimeout(() => fitAddon?.fit(), 10)
        }
      }
    })
    resizeObserver.observe(container)

    // Focus terminal
    term.focus()

    createEffect(() => {
      if (!term) return
      term.options.theme = activeTheme()
    })

    onCleanup(() => {
      console.log("[Terminal] Cleaning up")
      disposed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      window.removeEventListener("resize", handleResize)
      resizeObserver.disconnect()
      ws?.close()
      term?.dispose()
    })
  })

  return (
    <div
      class="size-full"
      style={{
        background: activeTheme().background,
        padding: "0 8px 8px 8px",
        "min-height": "100px",
      }}
    >
      <div ref={container} class="size-full" style={{ "min-height": "0" }} />
    </div>
  )
}
