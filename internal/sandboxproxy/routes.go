package sandboxproxy

import (
	"context"
	"net"
	"net/http"
	"net/url"
	"strings"
)

const sandboxPathPrefix = "/sandbox/"
const sandboxBasePathHeader = "X-Agentserver-Sandbox-Base"

type sandboxRouteKind string

const (
	sandboxRouteOpencode   sandboxRouteKind = "opencode"
	sandboxRoutePreview    sandboxRouteKind = "preview"
	sandboxRouteOpenclaw   sandboxRouteKind = "openclaw"
	sandboxRouteClaudeCode sandboxRouteKind = "claudecode"
)

type sandboxRoute struct {
	SandboxID string
	Kind      sandboxRouteKind
	Port      string
	Remainder string
	HostMode  bool
}

const sandboxRouteKey contextKey = "sandboxRoute"

func parseSandboxRoutePath(requestPath string) (sandboxRoute, bool) {
	if !strings.HasPrefix(requestPath, sandboxPathPrefix) {
		return sandboxRoute{}, false
	}

	trimmed := strings.TrimPrefix(requestPath, sandboxPathPrefix)
	parts := splitNonEmpty(trimmed)
	if len(parts) < 1 || strings.TrimSpace(parts[0]) == "" {
		return sandboxRoute{}, false
	}

	route := sandboxRoute{
		SandboxID: parts[0],
		Kind:      sandboxRouteOpencode,
		Remainder: "/",
	}
	if len(parts) == 1 {
		return route, true
	}

	switch parts[1] {
	case "preview":
		if len(parts) < 3 || !isValidPreviewPort(parts[2]) {
			return sandboxRoute{}, false
		}
		route.Kind = sandboxRoutePreview
		route.Port = parts[2]
		route.Remainder = joinRouteSegments(parts[3:])
	case "openclaw":
		route.Kind = sandboxRouteOpenclaw
		route.Remainder = joinRouteSegments(parts[2:])
	case "claudecode":
		route.Kind = sandboxRouteClaudeCode
		route.Remainder = joinRouteSegments(parts[2:])
	default:
		route.Remainder = joinRouteSegments(parts[1:])
	}

	return route, true
}

func splitNonEmpty(value string) []string {
	raw := strings.Split(value, "/")
	out := make([]string, 0, len(raw))
	for _, part := range raw {
		if part == "" {
			continue
		}
		out = append(out, part)
	}
	return out
}

func joinRouteSegments(parts []string) string {
	if len(parts) == 0 {
		return "/"
	}
	return "/" + strings.Join(parts, "/")
}

func sandboxScopedCookieName(prefix, sandboxID string) string {
	prefix = strings.TrimSpace(prefix)
	sandboxID = strings.TrimSpace(sandboxID)
	if prefix == "" {
		return sandboxID
	}
	if sandboxID == "" {
		return prefix
	}
	return prefix + "-" + sandboxID
}

func sandboxScopedCookiePath(sandboxID string, kind sandboxRouteKind) string {
	base := sandboxPathPrefix + strings.TrimSpace(sandboxID)
	switch kind {
	case sandboxRouteOpenclaw:
		return base + "/openclaw/"
	case sandboxRouteClaudeCode:
		return base + "/claudecode/"
	default:
		return base + "/"
	}
}

func sandboxRouteBasePath(sandboxID string, kind sandboxRouteKind) string {
	return strings.TrimSuffix(sandboxScopedCookiePath(sandboxID, kind), "/")
}

func withSandboxPath(r *http.Request, newPath string) *http.Request {
	cloned := r.Clone(r.Context())
	cloned.URL = cloneURL(r.URL)
	cloned.RequestURI = ""
	if newPath == "" {
		newPath = "/"
	}
	cloned.URL.Path = newPath
	return cloned
}

func withSandboxBasePath(r *http.Request, basePath string) *http.Request {
	cloned := r.Clone(r.Context())
	cloned.Header = r.Header.Clone()
	if strings.TrimSpace(basePath) != "" {
		cloned.Header.Set(sandboxBasePathHeader, basePath)
	}
	return cloned
}

func withSandboxRouteContext(r *http.Request, route sandboxRoute) *http.Request {
	ctx := context.WithValue(r.Context(), sandboxRouteKey, route)
	return r.WithContext(ctx)
}

func currentSandboxRoute(r *http.Request) (sandboxRoute, bool) {
	if r == nil {
		return sandboxRoute{}, false
	}
	route, ok := r.Context().Value(sandboxRouteKey).(sandboxRoute)
	return route, ok
}

func parseOpencodePortPreviewSubdomain(host string) (sandboxRoute, bool) {
	host = strings.TrimSpace(host)
	if host == "" {
		return sandboxRoute{}, false
	}
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	parts := strings.Split(host, ".")
	if len(parts) < 3 {
		return sandboxRoute{}, false
	}
	label := strings.ToLower(strings.TrimSpace(parts[0]))
	if !strings.HasPrefix(label, "p") {
		return sandboxRoute{}, false
	}
	rest := strings.TrimPrefix(label, "p")
	idx := strings.Index(rest, "-code-")
	if idx <= 0 || idx+6 >= len(rest) {
		return sandboxRoute{}, false
	}
	port := rest[:idx]
	sandboxID := rest[idx+6:]
	if !isValidPreviewPort(port) || strings.TrimSpace(sandboxID) == "" {
		return sandboxRoute{}, false
	}
	return sandboxRoute{
		SandboxID: sandboxID,
		Kind:      sandboxRoutePreview,
		Port:      port,
		Remainder: "/",
		HostMode:  true,
	}, true
}

func isSandboxPathRequest(r *http.Request) bool {
	_, ok := currentSandboxRoute(r)
	return ok
}

func isSandboxHostRouteRequest(r *http.Request) bool {
	route, ok := currentSandboxRoute(r)
	return ok && route.HostMode
}

func cloneURL(src *url.URL) *url.URL {
	if src == nil {
		return nil
	}
	dst := *src
	return &dst
}
