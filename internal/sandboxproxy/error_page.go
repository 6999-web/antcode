package sandboxproxy

import (
	"fmt"
	"net/http"
)

// errorPageInfo defines the content for a styled HTML error page.
type errorPageInfo struct {
	Icon        string
	IconSpin    bool
	Title       string
	Description string
	StatusCode  int
}

var (
	errPageSandboxNotFound = errorPageInfo{
		Icon:        iconCircleX,
		Title:       "Sandbox Not Found",
		Description: "The sandbox you're looking for doesn't exist or you don't have access to it.",
		StatusCode:  http.StatusNotFound,
	}
	errPageSandboxNotRunning = errorPageInfo{
		Icon:        iconPause,
		Title:       "Sandbox Not Running",
		Description: "This sandbox is currently paused or stopped. Resume it from the dashboard to continue.",
		StatusCode:  http.StatusServiceUnavailable,
	}
	errPageAgentOffline = errorPageInfo{
		Icon:        iconWifiOff,
		Title:       "Agent Offline",
		Description: "The local agent is not connected. Reconnect it to access this sandbox.",
		StatusCode:  http.StatusServiceUnavailable,
	}
	errPagePreviewUnsupported = errorPageInfo{
		Icon:        iconCircleX,
		Title:       "Preview Unavailable",
		Description: "This sandbox preview port is not available yet. Preview routing currently works for running container sandboxes with a reachable internal pod IP.",
		StatusCode:  http.StatusBadGateway,
	}
	errPagePreviewPortUnavailable = errorPageInfo{
		Icon:        iconCircleX,
		Title:       "预览服务未启动",
		Description: "当前容器端口还没有可访问的服务。请先在容器终端启动前端或后端服务，并监听 0.0.0.0，例如 npm run dev -- --host 0.0.0.0 --port 5173；浏览器继续使用系统提供的 /sandbox/{id}/preview/{port}/ 地址访问。",
		StatusCode:  http.StatusBadGateway,
	}
	errPagePodNotReady = errorPageInfo{
		Icon:        iconSpinner,
		IconSpin:    true,
		Title:       "Sandbox Starting",
		Description: "The sandbox is still booting up. This page will refresh automatically.",
		StatusCode:  http.StatusServiceUnavailable,
	}
	errPageSandboxRecovering = errorPageInfo{
		Icon:        iconSpinner,
		IconSpin:    true,
		Title:       "Sandbox Recovering",
		Description: "The sandbox runtime is being recovered. This page will refresh automatically and reconnect when ready.",
		StatusCode:  http.StatusServiceUnavailable,
	}
)

// writeErrorPage renders a styled full-page HTML error to the response.
func writeErrorPage(w http.ResponseWriter, info errorPageInfo) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(info.StatusCode)

	autoRefresh := ""
	if info.StatusCode == http.StatusServiceUnavailable {
		autoRefresh = `<meta http-equiv="refresh" content="5">`
	}

	iconClass := "icon"
	if info.IconSpin {
		iconClass = "icon icon-spin"
	}

	fmt.Fprintf(w, errorPageTemplate,
		autoRefresh,
		iconClass, info.Icon,
		info.Title,
		info.Description,
		info.StatusCode,
	)
}

const iconCircleX = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>`

const iconPause = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="10" x2="10" y1="15" y2="9"/><line x1="14" x2="14" y1="15" y2="9"/></svg>`

const iconWifiOff = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M13.83 10.17A10 10 0 0 1 19 12.86"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><line x1="2" x2="22" y1="2" y2="22"/></svg>`

const iconSpinner = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`

const errorPageTemplate = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
%s
<title>AntCode Preview</title>
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  :root {
    --bg: #020a16;
    --panel: rgba(4, 19, 39, 0.72);
    --panel-strong: rgba(5, 26, 52, 0.84);
    --fg: #f2fbff;
    --muted: #bdd6e8;
    --border: rgba(105, 210, 255, 0.35);
    --icon-color: #77d8ff;
    --badge-bg: rgba(18, 58, 96, 0.7);
    --badge-fg: #dff6ff;
    --shadow: rgba(6, 194, 255, 0.18);
  }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background:
      linear-gradient(180deg, rgba(1, 7, 18, 0.12), rgba(1, 7, 18, 0.34)),
      url('/antcode-tech-bg.png') center / cover fixed,
      var(--bg);
    color: var(--fg);
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 100vh;
    padding: 1.5rem;
    -webkit-font-smoothing: antialiased;
  }
  .container {
    max-width: 680px;
    width: 100%%;
    padding: 2rem 2.2rem;
    background: linear-gradient(145deg, var(--panel), var(--panel-strong));
    border: 1px solid var(--border);
    border-radius: 22px;
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.34), 0 0 42px var(--shadow);
    text-align: center;
    backdrop-filter: blur(8px);
  }
  .icon {
    color: var(--icon-color);
    margin-bottom: 1.5rem;
    display: inline-block;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .icon-spin svg { animation: spin 1s linear infinite; }
  h1 {
    color: var(--fg);
    font-size: 1.55rem;
    font-weight: 650;
    margin-bottom: 0.7rem;
  }
  .description {
    color: var(--muted);
    font-size: 0.95rem;
    line-height: 1.75;
    margin-bottom: 1.75rem;
  }
  .badge {
    display: inline-block;
    background: var(--badge-bg);
    color: var(--badge-fg);
    font-size: 0.75rem;
    font-weight: 500;
    font-family: 'SF Mono', SFMono-Regular, ui-monospace, monospace;
    padding: 0.25rem 0.75rem;
    border-radius: 9999px;
    border: 1px solid var(--border);
  }
  .divider {
    width: 3rem;
    height: 1px;
    background: var(--border);
    margin: 1.5rem auto;
  }
  .back-link {
    color: var(--muted);
    font-size: 0.8125rem;
    text-decoration: none;
    transition: color 0.15s;
  }
  .back-link:hover { color: var(--fg); }
</style>
</head>
<body>
  <div class="container">
    <div class="%s">%s</div>
    <h1>%s</h1>
    <p class="description">%s</p>
    <span class="badge">HTTP %d</span>
    <div class="divider"></div>
    <a href="javascript:history.back()" class="back-link">&larr; 返回上一页</a>
  </div>
</body>
</html>`
