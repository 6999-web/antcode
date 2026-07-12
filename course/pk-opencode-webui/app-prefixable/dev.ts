import { watch } from "fs"
import { handleExtendedEndpoint, isApiPath } from "../shared/extended-api"
import { handleProxyRequest, normalizeProxiedResponse } from "../shared/proxy"

const BASE_PATH = process.env.BASE_PATH || "/"
const PORT = parseInt(process.env.PORT || "3000", 10)
const API_URL = process.env.API_URL || "http://127.0.0.1:4096"
const BRANDING_NAME = process.env.BRANDING_NAME || ""
const BRANDING_URL = process.env.BRANDING_URL || ""
const BRANDING_ICON = process.env.BRANDING_ICON || ""
const AGENTSERVER_URL = process.env.AGENTSERVER_URL || ""
const AGENTSERVER_TOKEN = process.env.AGENTSERVER_TOKEN || ""

console.log(`Starting dev server...`)
console.log(`  BASE_PATH: ${BASE_PATH}`)
console.log(`  API_URL: ${API_URL}`)
console.log(`  PORT: ${PORT}`)
if (BRANDING_NAME) console.log(`  BRANDING: ${BRANDING_NAME}`)
if (AGENTSERVER_URL) console.log(`  AGENTSERVER_URL: ${AGENTSERVER_URL}`)

// Initial build
await import("./build")

// Normalize and validate base path (must be a valid path-only prefix)
function validateBasePath(path: string): string {
  // Must start with /, must not contain protocol or double slashes at start
  if (!path.startsWith("/") || path.includes("://") || path.startsWith("//")) {
    console.warn(`[WARN] Invalid BASE_PATH "${path}", falling back to "/"`)
    return "/"
  }
  // Remove HTML-sensitive characters and collapse multiple slashes
  const sanitized = path.replace(/[<>"'&]/g, "").replace(/\/+/g, "/")
  return sanitized || "/"
}
const validatedBasePath = validateBasePath(BASE_PATH)
const basePathWithoutTrailing = validatedBasePath.endsWith("/") ? validatedBasePath.slice(0, -1) : validatedBasePath
const basePathWithTrailing = validatedBasePath.endsWith("/") ? validatedBasePath : validatedBasePath + "/"

// Track WebSocket connections: client ws -> backend ws
const wsConnections = new Map<object, WebSocket>()

function withNoStoreHeaders(response: Response) {
  const headers = new Headers(response.headers)
  headers.set("Cache-Control", "no-store")
  headers.set("Pragma", "no-cache")
  headers.set("Expires", "0")
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

function isPlatformSkillsPath(path: string) {
  return path === "/api/skills" || path.startsWith("/api/skills/")
}

async function proxyPlatformSkillsRequest(path: string, search: string, req: Request) {
  if (!AGENTSERVER_URL || !AGENTSERVER_TOKEN) {
    const missing = [
      !AGENTSERVER_URL ? "AGENTSERVER_URL" : "",
      !AGENTSERVER_TOKEN ? "AGENTSERVER_TOKEN" : "",
    ].filter(Boolean).join("、")
    return withNoStoreHeaders(new Response(`Skills 服务未配置：缺少 ${missing}，请刷新或重建当前容器。`, { status: 502 }))
  }
  const agentPath = path.replace(/^\/api\/skills/, "/api/agent/skills")
  const target = new URL(agentPath + search, AGENTSERVER_URL)
  const headers = new Headers(req.headers)
  headers.set("Authorization", `Bearer ${AGENTSERVER_TOKEN}`)
  headers.delete("host")
  try {
    const response = await fetch(target.toString(), {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
    })
    if (!response.ok) {
      const text = await response.text().catch(() => "")
      const message = response.status === 401 || response.status === 403
        ? "Skills 服务鉴权失败，请刷新或重建当前容器。"
        : `Skills 服务返回异常 ${response.status}${text.trim() ? `：${text.trim()}` : ""}`
      return withNoStoreHeaders(new Response(message, { status: response.status }))
    }
    return withNoStoreHeaders(normalizeProxiedResponse(response))
  } catch (error) {
    console.error("[Proxy] platform skills error:", error)
    return withNoStoreHeaders(new Response(`无法连接 antcode Skills 服务：${AGENTSERVER_URL}。请检查节点网络或重建当前容器。`, { status: 502 }))
  }
}

const server = Bun.serve<{ target: string }>({
  port: PORT,
  idleTimeout: 0, // Disable timeout for SSE connections
  async fetch(req, server) {
    const url = new URL(req.url)
    let path = url.pathname

    // Strip base path prefix if present (for both API and frontend routes)
    let strippedPath = path
    if (basePathWithoutTrailing && path.startsWith(basePathWithoutTrailing)) {
      strippedPath = path.slice(basePathWithoutTrailing.length) || "/"
    }
    if (!strippedPath.startsWith("/")) {
      strippedPath = "/" + strippedPath
    }

    // WebSocket upgrade for /pty routes - proxy to backend
    if (strippedPath.startsWith("/pty/") && req.headers.get("upgrade") === "websocket") {
      const target = API_URL.replace(/^http/, "ws") + strippedPath + url.search
      console.log("[Proxy] WebSocket upgrade:", target)

      // Upgrade to WebSocket and proxy to backend
      const upgraded = server.upgrade(req, {
        data: { target },
      })
      if (upgraded) return undefined
      return new Response("WebSocket upgrade failed", { status: 500 })
    }

    // Proxy requests to remote servers (avoids CORS)
    if (strippedPath.startsWith("/__proxy/")) {
      const proxyPath = strippedPath.slice("/__proxy".length)
      return handleProxyRequest(proxyPath, req)
    }
    if (strippedPath === "/__proxy") {
      return handleProxyRequest("/", req)
    }

    // Extended API endpoints (handled locally, not proxied)
    const extResponse = await handleExtendedEndpoint(strippedPath, req.method, url, req)
    if (extResponse) return withNoStoreHeaders(extResponse)

    if (isPlatformSkillsPath(strippedPath)) {
      return proxyPlatformSkillsRequest(strippedPath, url.search, req)
    }

    // API requests go directly to the backend
    if (isApiPath(strippedPath)) {
      const target = new URL(strippedPath + url.search, API_URL)
      const headers = new Headers(req.headers)

      // SSE requests - just pass through the response body directly
      if (strippedPath.startsWith("/event")) {
        console.log("[Proxy] SSE request to:", target.toString())
        try {
          const response = await fetch(target.toString(), {
            method: req.method,
            headers,
          })

          if (!response.ok) {
            console.error("[Proxy] SSE error:", response.status, response.statusText)
            return withNoStoreHeaders(
              new Response(response.body, {
                status: response.status,
                statusText: response.statusText,
                headers: response.headers,
              }),
            )
          }

          // Pass through the body directly - Bun handles streaming
          return new Response(response.body, {
            status: response.status,
            headers: {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-store",
              Pragma: "no-cache",
              Expires: "0",
              Connection: "keep-alive",
              "X-Accel-Buffering": "no",
            },
          })
        } catch (e) {
          console.error("[Proxy] SSE connection error:", e)
          return withNoStoreHeaders(new Response("SSE proxy error", { status: 502 }))
        }
      }

      console.log("[Proxy] API:", req.method, strippedPath)
      try {
        const body = req.method === "GET" || req.method === "HEAD" ? undefined : req.body
        const response = await fetch(target.toString(), {
          method: req.method,
          headers,
          body,
        })
        return withNoStoreHeaders(normalizeProxiedResponse(response))
      } catch (e) {
        console.error("[Proxy] API error:", e)
        return withNoStoreHeaders(new Response("API proxy error", { status: 502 }))
      }
    }

    // Frontend routes - try to serve static file
    const filePath = `./dist${strippedPath}`
    const file = Bun.file(filePath)
    if (await file.exists()) {
      const ext = strippedPath.split(".").pop() || ""
      const mimeTypes: Record<string, string> = {
        js: "application/javascript",
        css: "text/css",
        html: "text/html",
        json: "application/json",
        svg: "image/svg+xml",
        png: "image/png",
        jpg: "image/jpeg",
        ico: "image/x-icon",
        woff: "font/woff",
        woff2: "font/woff2",
        ttf: "font/ttf",
      }
      return new Response(file, {
        headers: {
          "Content-Type": mimeTypes[ext] || "application/octet-stream",
          "Cache-Control": "no-store",
          Pragma: "no-cache",
          Expires: "0",
        },
      })
    }

    // SPA fallback - serve index.html with injected config
    const indexHtml = await Bun.file("./dist/index.html").text()
    // Use JSON.stringify for safe encoding to prevent XSS
    const config = JSON.stringify({
      basePath: basePathWithTrailing,
      branding: { name: BRANDING_NAME, url: BRANDING_URL, icon: BRANDING_ICON },
    })
    // HTML-escape basePath for safe insertion into the <base href> attribute
    const escapedBasePath = basePathWithTrailing.replace(/[&<>"']/g, (ch) => {
      const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }
      return map[ch] ?? ch
    })
    const injected = indexHtml
      .replace('<base href="/" />', `<base href="${escapedBasePath}" />`)
      .replace(
        "window.__OPENCODE__ = window.__OPENCODE__ || {}",
        `window.__OPENCODE__ = ${config}`,
      )
    return new Response(injected, {
      headers: { "Content-Type": "text/html" },
    })
  },
  websocket: {
    open(ws) {
      const target = ws.data.target
      console.log("[Proxy] WebSocket client connected, connecting to backend:", target)

      // Connect to backend WebSocket
      const backend = new WebSocket(target)

      backend.addEventListener("open", () => {
        console.log("[Proxy] Backend WebSocket connected")
      })

      backend.addEventListener("message", (event) => {
        // Forward backend messages to client
        if (ws.readyState === 1) {
          ws.send(event.data)
        }
      })

      backend.addEventListener("close", (event) => {
        console.log("[Proxy] Backend WebSocket closed:", event.code)
        wsConnections.delete(ws)
        if (ws.readyState === 1) {
          ws.close(event.code, event.reason)
        }
      })

      backend.addEventListener("error", (e) => {
        console.error("[Proxy] Backend WebSocket error:", e)
      })

      wsConnections.set(ws, backend)
    },
    message(ws, message) {
      // Forward client messages to backend
      const backend = wsConnections.get(ws)
      if (backend?.readyState === WebSocket.OPEN) {
        backend.send(message)
      }
    },
    close(ws, code, reason) {
      console.log("[Proxy] Client WebSocket closed:", code)
      const backend = wsConnections.get(ws)
      if (backend) {
        backend.close(code, reason)
        wsConnections.delete(ws)
      }
    },
  },
})

console.log(`\nDev server running at http://localhost:${PORT}${basePathWithTrailing}`)

// Watch for changes and rebuild
let debounce: Timer | null = null
watch("./src", { recursive: true }, async (event, filename) => {
  if (debounce) clearTimeout(debounce)
  debounce = setTimeout(async () => {
    console.log(`\nFile changed: ${filename}`)
    console.log("Rebuilding...")
    try {
      // Re-import build to trigger rebuild
      const mod = await import(`./build?t=${Date.now()}`)
    } catch (e) {
      console.error("Build error:", e)
    }
  }, 100)
})
