import { createMemo } from "solid-js"
import type { JSX } from "solid-js"
import { marked } from "marked"
import DOMPurify from "dompurify"

marked.setOptions({
  gfm: true,
  breaks: true,
})

const config = {
  USE_PROFILES: { html: true },
  SANITIZE_NAMED_PROPS: true,
  FORBID_TAGS: ["style", "script"],
  FORBID_CONTENTS: ["style"],
}

function sanitize(html: string) {
  if (!DOMPurify.isSupported) {
    console.error("DOMPurify is not supported in this environment")
    return ""
  }
  return DOMPurify.sanitize(html, config)
}

const resetDelay = 2000

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

const renderer = new marked.Renderer()
renderer.code = ({ text, lang }) => {
  const code = escapeHtml(text)
  const className = lang ? ` class="language-${escapeHtml(lang)}"` : ""

  return `<div class="markdown-code-block"><button class="markdown-copy-button" type="button" data-state="idle" aria-label="复制代码"><span class="markdown-copy-icon markdown-copy-icon-copy" aria-hidden="true"></span><span class="markdown-copy-icon markdown-copy-icon-check" aria-hidden="true"></span><span class="markdown-copy-label" aria-hidden="true">复制</span><span class="markdown-copy-live" aria-live="polite" aria-atomic="true">复制</span></button><pre><code${className}>${code}</code></pre></div>`
}

function copyLabel(state: "idle" | "copied" | "failed") {
  if (state === "copied") return "已复制"
  if (state === "failed") return "复制失败"
  return "复制"
}

function setCopyState(button: HTMLButtonElement, state: "idle" | "copied" | "failed") {
  const timer = Number(button.dataset.copyReset || "0")
  if (timer) window.clearTimeout(timer)

  button.dataset.state = state
  const label = copyLabel(state)
  button.setAttribute("aria-label", state === "idle" ? "复制代码" : label)

  const text = button.querySelector(".markdown-copy-label")
  if (text instanceof HTMLElement) text.textContent = label

  const live = button.querySelector(".markdown-copy-live")
  if (live instanceof HTMLElement) live.textContent = label

  if (state === "idle") {
    delete button.dataset.copyReset
    return
  }

  const next = window.setTimeout(() => setCopyState(button, "idle"), resetDelay)
  button.dataset.copyReset = String(next)
}

function copyCode(button: HTMLButtonElement) {
  const block = button.closest(".markdown-code-block")
  const code = block?.querySelector("code")?.textContent

  if (code == null) {
    setCopyState(button, "failed")
    return
  }

  const fallbackCopy = () => {
    const textarea = document.createElement("textarea")
    textarea.value = code
    textarea.setAttribute("readonly", "true")
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    textarea.style.pointerEvents = "none"
    document.body.appendChild(textarea)
    textarea.focus()
    textarea.select()
    try {
      const ok = document.execCommand("copy")
      setCopyState(button, ok ? "copied" : "failed")
    } catch {
      setCopyState(button, "failed")
    } finally {
      document.body.removeChild(textarea)
    }
  }

  if (!navigator.clipboard?.writeText) return fallbackCopy()

  Promise.resolve()
    .then(() => navigator.clipboard.writeText(code))
    .then(
      () => setCopyState(button, "copied"),
      () => fallbackCopy(),
    )
}

interface MarkdownProps {
  content: string
  class?: string
  style?: JSX.CSSProperties
}

export function Markdown(props: MarkdownProps) {
  const html = createMemo(() => {
    if (!props.content) return ""
    const raw = marked.parse(props.content, { async: false, renderer }) as string
    return sanitize(raw)
  })

  const onClick: JSX.EventHandler<HTMLDivElement, MouseEvent> = (event) => {
    const target = event.target
    if (!(target instanceof Element)) return

    const button = target.closest(".markdown-copy-button")
    if (!(button instanceof HTMLButtonElement)) return
    copyCode(button)
  }

  return <div class={`markdown-content ${props.class || ""}`} style={props.style} onClick={onClick} innerHTML={html()} />
}
