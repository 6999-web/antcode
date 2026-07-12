/**
 * Production UI Server for OpenCode Prefixable
 *
 * This server:
 * 1. Serves static files from /opt/opencode-ui/dist
 * 2. Proxies API requests to the OpenCode API server (localhost:4096)
 * 3. Proxies WebSocket connections for PTY terminal sessions
 * 4. Injects NB_PREFIX into index.html at runtime
 * 5. Provides extended API endpoints (/api/ext/*)
 */

import { handleExtendedEndpoint, isApiPath } from "../shared/extended-api"
import { handleProxyRequest, normalizeProxiedResponse } from "../shared/proxy"

const BASE_PATH = process.env.NB_PREFIX || process.env.BASE_PATH || "/"
const PORT = parseInt(process.env.PORT || "8080", 10)
const API_URL = process.env.API_URL || "http://127.0.0.1:4096"
const WS_API_URL = API_URL.replace(/^http/, "ws")
const DIST_DIR = process.env.DIST_DIR || "/opt/opencode-ui/dist"
const BRANDING_NAME = process.env.BRANDING_NAME || ""
const BRANDING_URL = process.env.BRANDING_URL || ""
const BRANDING_ICON = process.env.BRANDING_ICON || ""
const OPENCODE_SERVER_PASSWORD = process.env.OPENCODE_SERVER_PASSWORD || ""
const AGENTSERVER_URL = process.env.AGENTSERVER_URL || ""
const AGENTSERVER_TOKEN = process.env.AGENTSERVER_TOKEN || ""

console.log(`OpenCode UI Server starting...`)
console.log(`  BASE_PATH: ${BASE_PATH}`)
console.log(`  API_URL: ${API_URL}`)
console.log(`  WS_API_URL: ${WS_API_URL}`)
console.log(`  PORT: ${PORT}`)
console.log(`  DIST_DIR: ${DIST_DIR}`)
if (BRANDING_NAME) console.log(`  BRANDING: ${BRANDING_NAME}`)
if (AGENTSERVER_URL) console.log(`  AGENTSERVER_URL: ${AGENTSERVER_URL}`)

function backendAuthorizationHeader(): string | undefined {
  if (!OPENCODE_SERVER_PASSWORD) return undefined
  return `Basic ${btoa(`opencode:${OPENCODE_SERVER_PASSWORD}`)}`
}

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

// MIME types for static files
const mimeTypes: Record<string, string> = {
  js: "application/javascript",
  mjs: "application/javascript",
  css: "text/css",
  html: "text/html",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  eot: "application/vnd.ms-fontobject",
  map: "application/json",
}

function staticCacheControl(path: string, ext: string) {
  if (ext === "html") return "no-cache"
  const filename = path.split("/").pop() || ""
  if (/\-[A-Z0-9]{8,}\.(?:js|css|map)$/.test(filename)) return "public, max-age=31536000, immutable"
  return "no-cache"
}

// Check if this is a PTY WebSocket connection request
function isPtyWebSocket(path: string): boolean {
  return /^\/pty\/[^/]+\/connect/.test(path)
}

// Track last non-polling activity for Kubeflow idle culling
let lastActivity = Date.now()

// Store for backend WebSocket connections (keyed by client WebSocket)
const backendConnections = new WeakMap<object, WebSocket>()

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

const server = Bun.serve<{ path: string; search: string }>({
  port: PORT,
  hostname: "0.0.0.0",
  idleTimeout: 0, // Disable timeout for SSE connections

  async fetch(req, server) {
    const url = new URL(req.url)
    let path = url.pathname

    // Strip base path prefix if present
    if (basePathWithoutTrailing && path.startsWith(basePathWithoutTrailing)) {
      path = path.slice(basePathWithoutTrailing.length) || "/"
    }
    if (!path.startsWith("/")) {
      path = "/" + path
    }

    // Kubeflow idle culling: /api/kernels must never update activity timestamp
    if (path === "/api/kernels") {
      if (req.method !== "GET") {
        return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET" } })
      }
      const idle = Date.now() - lastActivity >= 60_000
      const kernel = {
        id: "opencode-activity",
        name: "opencode",
        last_activity: new Date(lastActivity).toISOString(),
        execution_state: idle ? "idle" : "busy",
        connections: 0,
      }
      return new Response(JSON.stringify([kernel]), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      })
    }

    // Update activity timestamp for all non-polling requests
    lastActivity = Date.now()

    // Handle WebSocket upgrade for PTY connections
    if (isPtyWebSocket(path)) {
      const upgradeHeader = req.headers.get("Upgrade")
      if (upgradeHeader?.toLowerCase() === "websocket") {
        console.log("[Proxy] WebSocket upgrade for PTY:", path)
        const success = server.upgrade(req, {
          data: { path, search: url.search },
        })
        if (success) {
          return undefined // Bun handles the response
        }
        return new Response("WebSocket upgrade failed", { status: 500 })
      }
    }

    // Proxy requests to remote servers (avoids CORS)
    if (path.startsWith("/__proxy/")) {
      const proxyPath = path.slice("/__proxy".length)
      return handleProxyRequest(proxyPath, req)
    }
    if (path === "/__proxy") {
      return handleProxyRequest("/", req)
    }

    // Extended API endpoints (handled locally, not proxied)
    const extResponse = await handleExtendedEndpoint(path, req.method, url, req)
    if (extResponse) return withNoStoreHeaders(extResponse)

    if (isPlatformSkillsPath(path)) {
      return proxyPlatformSkillsRequest(path, url.search, req)
    }

    // Check if this is an API request (after stripping prefix)
    if (isApiPath(path)) {
      const target = new URL(path + url.search, API_URL)
      const headers = new Headers(req.headers)
      const authHeader = backendAuthorizationHeader()
      if (authHeader && !headers.has("Authorization")) {
        headers.set("Authorization", authHeader)
      }

      // SSE requests need special handling
      if (path.startsWith("/event")) {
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

      // Regular API requests
      console.log("[Proxy] API:", req.method, path)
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

    // Frontend routes - path is already stripped above
    // Try to serve static file
    const filePath = `${DIST_DIR}${path}`
    const file = Bun.file(filePath)

    if (await file.exists()) {
      const ext = path.split(".").pop()?.toLowerCase() || ""
      const contentType = mimeTypes[ext] || "application/octet-stream"

      return new Response(file, {
        headers: {
          "Content-Type": contentType,
          "Cache-Control": staticCacheControl(path, ext),
        },
      })
    }

    // SPA fallback - serve index.html with injected base path
    const indexPath = `${DIST_DIR}/index.html`
    const indexFile = Bun.file(indexPath)

    if (!(await indexFile.exists())) {
      console.error("index.html not found at:", indexPath)
      return new Response("Not Found", { status: 404 })
    }

    const indexHtml = await indexFile.text()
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
    const injected = indexHtml.replace('<base href="/" />', `<base href="${escapedBasePath}" />`).replace(
      "window.__OPENCODE__ = window.__OPENCODE__ || {}",
      // Don't set serverUrl - let the browser use window.location.origin
      // API requests will be proxied through this server
      `window.__OPENCODE__ = ${config}`,
    )

    return new Response(injected, {
      headers: {
        "Content-Type": "text/html",
        "Cache-Control": "no-cache",
      },
    })
  },

  // WebSocket handler for PTY proxy
  websocket: {
    open(ws) {
      const { path, search } = ws.data
      const targetUrl = `${WS_API_URL}${path}${search}`
      console.log("[Proxy] Opening backend WebSocket to:", targetUrl)

      const authHeader = backendAuthorizationHeader()
      const backend = authHeader
        ? new WebSocket(targetUrl, { headers: { Authorization: authHeader } })
        : new WebSocket(targetUrl)

      backend.addEventListener("open", () => {
        console.log("[Proxy] Backend WebSocket connected")
      })

      backend.addEventListener("message", (event) => {
        // Forward backend messages to client
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(event.data)
        }
      })

      backend.addEventListener("close", (event) => {
        console.log("[Proxy] Backend WebSocket closed:", event.code, event.reason)
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(event.code, event.reason)
        }
      })

      backend.addEventListener("error", (error) => {
        console.error("[Proxy] Backend WebSocket error:", error)
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, "Backend connection error")
        }
      })

      backendConnections.set(ws, backend)
    },

    message(ws, message) {
      // Forward client messages to backend
      lastActivity = Date.now()
      const backend = backendConnections.get(ws)
      if (backend?.readyState === WebSocket.OPEN) {
        backend.send(message)
      }
    },

    close(ws, code, reason) {
      console.log("[Proxy] Client WebSocket closed:", code, reason)
      const backend = backendConnections.get(ws)
      if (backend?.readyState === WebSocket.OPEN) {
        backend.close(code, reason)
      }
      backendConnections.delete(ws)
    },
  },
})

console.log(`\nOpenCode UI Server running at http://0.0.0.0:${PORT}${basePathWithTrailing}`)
console.log(`Proxying API requests to ${API_URL}`)
