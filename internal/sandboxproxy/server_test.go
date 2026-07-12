package sandboxproxy

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/agentserver/agentserver/internal/sbxstore"
)

func TestDefaultOpencodeProjectPath(t *testing.T) {
	got := defaultOpencodeProjectPath()
	want := "/L2hvbWUvYWdlbnQvcHJvamVjdHMvd29ya3NwYWNl/session"
	if got != want {
		t.Fatalf("default project path mismatch: got %q want %q", got, want)
	}
}

func TestSandboxInternalHost(t *testing.T) {
	tests := []struct {
		name string
		sbx  *sbxstore.Sandbox
		want string
	}{
		{
			name: "uses pod ip when available",
			sbx:  &sbxstore.Sandbox{ID: "sandbox-id", PodIP: "172.18.0.9"},
			want: "172.18.0.9",
		},
		{
			name: "falls back to docker container dns",
			sbx:  &sbxstore.Sandbox{ID: "sandbox-id"},
			want: "cli-sandbox-sandbox-id",
		},
		{
			name: "does not target local tunnel sandboxes",
			sbx:  &sbxstore.Sandbox{ID: "sandbox-id", IsLocal: true},
			want: "",
		},
		{
			name: "empty sandbox",
			sbx:  nil,
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := sandboxInternalHost(tt.sbx); got != tt.want {
				t.Fatalf("host mismatch: got %q want %q", got, tt.want)
			}
		})
	}
}

func TestParsePreviewPath(t *testing.T) {
	port, proxiedPath, ok := parsePreviewPath("/preview/5174/src/main.tsx")
	if !ok {
		t.Fatal("expected preview path to parse successfully")
	}
	if port != "5174" {
		t.Fatalf("port mismatch: got %q", port)
	}
	if proxiedPath != "/src/main.tsx" {
		t.Fatalf("proxied path mismatch: got %q", proxiedPath)
	}
}

func TestParseSandboxRoutePath(t *testing.T) {
	tests := []struct {
		name   string
		path   string
		want   sandboxRoute
		wantOK bool
	}{
		{
			name:   "opencode root",
			path:   "/sandbox/sbx-1/",
			want:   sandboxRoute{SandboxID: "sbx-1", Kind: sandboxRouteOpencode, Remainder: "/"},
			wantOK: true,
		},
		{
			name:   "opencode auth",
			path:   "/sandbox/sbx-1/auth",
			want:   sandboxRoute{SandboxID: "sbx-1", Kind: sandboxRouteOpencode, Remainder: "/auth"},
			wantOK: true,
		},
		{
			name:   "preview path",
			path:   "/sandbox/sbx-1/preview/5174/src/main.tsx",
			want:   sandboxRoute{SandboxID: "sbx-1", Kind: sandboxRoutePreview, Port: "5174", Remainder: "/src/main.tsx"},
			wantOK: true,
		},
		{
			name:   "openclaw root",
			path:   "/sandbox/sbx-1/openclaw/",
			want:   sandboxRoute{SandboxID: "sbx-1", Kind: sandboxRouteOpenclaw, Remainder: "/"},
			wantOK: true,
		},
		{
			name:   "claudecode auth",
			path:   "/sandbox/sbx-1/claudecode/auth",
			want:   sandboxRoute{SandboxID: "sbx-1", Kind: sandboxRouteClaudeCode, Remainder: "/auth"},
			wantOK: true,
		},
		{
			name:   "invalid preview port",
			path:   "/sandbox/sbx-1/preview/notaport",
			wantOK: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, ok := parseSandboxRoutePath(tt.path)
			if ok != tt.wantOK {
				t.Fatalf("ok mismatch: got %v want %v", ok, tt.wantOK)
			}
			if !tt.wantOK {
				return
			}
			if got != tt.want {
				t.Fatalf("route mismatch: got %#v want %#v", got, tt.want)
			}
		})
	}
}

func TestParseOpencodePortPreviewSubdomain(t *testing.T) {
	tests := []struct {
		name     string
		host     string
		wantID   string
		wantPort string
		wantOK   bool
	}{
		{name: "short id", host: "p5173-code-tggit9g8.example.com", wantID: "tggit9g8", wantPort: "5173", wantOK: true},
		{name: "uuid with port", host: "p8000-code-9b08d190-52c3-4169-a04c-2ffcb6d274c0.example.com:80", wantID: "9b08d190-52c3-4169-a04c-2ffcb6d274c0", wantPort: "8000", wantOK: true},
		{name: "wrong prefix", host: "code-tggit9g8.example.com", wantOK: false},
		{name: "invalid port", host: "p99999-code-tggit9g8.example.com", wantOK: false},
		{name: "missing domain", host: "p5173-code-tggit9g8", wantOK: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, ok := parseOpencodePortPreviewSubdomain(tt.host)
			if ok != tt.wantOK {
				t.Fatalf("ok mismatch: got %v want %v", ok, tt.wantOK)
			}
			if !tt.wantOK {
				return
			}
			if got.SandboxID != tt.wantID || got.Port != tt.wantPort || !got.HostMode || got.Kind != sandboxRoutePreview {
				t.Fatalf("route mismatch: got %#v", got)
			}
		})
	}
}

func TestSandboxScopedCookieHelpers(t *testing.T) {
	if got := sandboxScopedCookieName("oc-token", "sbx-1"); got != "oc-token-sbx-1" {
		t.Fatalf("cookie name mismatch: got %q", got)
	}

	tests := []struct {
		name string
		kind sandboxRouteKind
		want string
	}{
		{name: "opencode", kind: sandboxRouteOpencode, want: "/sandbox/sbx-1/"},
		{name: "preview", kind: sandboxRoutePreview, want: "/sandbox/sbx-1/"},
		{name: "openclaw", kind: sandboxRouteOpenclaw, want: "/sandbox/sbx-1/openclaw/"},
		{name: "claudecode", kind: sandboxRouteClaudeCode, want: "/sandbox/sbx-1/claudecode/"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := sandboxScopedCookiePath("sbx-1", tt.kind); got != tt.want {
				t.Fatalf("cookie path mismatch: got %q want %q", got, tt.want)
			}
		})
	}
}

func TestWithSandboxPath(t *testing.T) {
	req := httptest.NewRequest("GET", "https://example.com/sandbox/sbx-1/auth?token=abc", nil)
	normalized := withSandboxPath(req, "/auth")
	if normalized.URL.Path != "/auth" {
		t.Fatalf("path mismatch: got %q", normalized.URL.Path)
	}
	if normalized.URL.RawQuery != "token=abc" {
		t.Fatalf("query mismatch: got %q", normalized.URL.RawQuery)
	}
	if req.URL.Path != "/sandbox/sbx-1/auth" {
		t.Fatalf("original request mutated: got %q", req.URL.Path)
	}
}

func TestShouldRedirectOpencodeAuthOnlyForDocumentRequests(t *testing.T) {
	tests := []struct {
		name   string
		method string
		accept string
		want   bool
	}{
		{
			name:   "browser document navigation redirects",
			method: http.MethodGet,
			accept: "text/html,application/xhtml+xml",
			want:   true,
		},
		{
			name:   "api request returns unauthorized",
			method: http.MethodGet,
			accept: "application/json",
			want:   false,
		},
		{
			name:   "fetch default returns unauthorized",
			method: http.MethodGet,
			accept: "*/*",
			want:   false,
		},
		{
			name:   "post returns unauthorized",
			method: http.MethodPost,
			accept: "text/html",
			want:   false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, "https://example.com/sandbox/sbx-1/session/ses_1/diff", nil)
			req.Header.Set("Accept", tt.accept)
			if got := shouldRedirectOpencodeAuth(req); got != tt.want {
				t.Fatalf("redirect mismatch: got %v want %v", got, tt.want)
			}
		})
	}
}

func TestPatchOpencodeIndexHTMLInjectsPreviewRewriteWithoutAssetDomain(t *testing.T) {
	input := []byte("<html><body><div id=\"root\"></div></body></html>")
	output := patchOpencodeIndexHTML(input, "")
	if bytes.Equal(input, output) {
		t.Fatal("expected html to be patched even when no asset domain is configured")
	}
	if !bytes.Contains(output, opencodePreviewRewriteScript) {
		t.Fatal("expected OpenCode preview rewrite script to be injected")
	}
	if !bytes.Contains(output, []byte("</body></html>")) {
		t.Fatal("expected closing body/html tags to remain intact")
	}
}

func TestOpencodePreviewRewriteScriptSupportsPathRouting(t *testing.T) {
	if !bytes.Contains(opencodePreviewRewriteScript, []byte("window.location.pathname")) {
		t.Fatal("expected rewrite script to inspect pathname for sandbox path routing")
	}
	if !bytes.Contains(opencodePreviewRewriteScript, []byte(`"/sandbox/"`)) {
		t.Fatal("expected rewrite script to emit sandbox path based preview URLs")
	}
	if !bytes.Contains(opencodePreviewRewriteScript, []byte(`"/preview/"`)) {
		t.Fatal("expected rewrite script to emit preview path URLs")
	}
	if bytes.Contains(opencodePreviewRewriteScript, []byte(`p%d-code-`)) || bytes.Contains(opencodePreviewRewriteScript, []byte(`"subdomain"`)) {
		t.Fatal("expected legacy subdomain preview rewrite logic to be removed")
	}
	if !bytes.Contains(opencodePreviewRewriteScript, []byte("window.location.assign")) {
		t.Fatal("expected rewrite script to intercept window.location.assign")
	}
	if !bytes.Contains(opencodePreviewRewriteScript, []byte("window.location.replace")) {
		t.Fatal("expected rewrite script to intercept window.location.replace")
	}
}

func TestForwardedProtoForRequest(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "http://119.45.153.133/sandbox/sbx-1/preview/5173/", nil)
	req.Header.Set("X-Forwarded-Proto", "http")
	if got := forwardedProtoForRequest(req); got != "http" {
		t.Fatalf("forwarded proto mismatch: got %q want %q", got, "http")
	}

	httpsReq := httptest.NewRequest(http.MethodGet, "https://example.com/sandbox/sbx-1/preview/5173/", nil)
	if got := forwardedProtoForRequest(httpsReq); got != "https" {
		t.Fatalf("https proto mismatch: got %q want %q", got, "https")
	}
}

func TestRewritePreviewLocationHeader(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "http://119.45.153.133/sandbox/sbx-1/preview/5173/", nil)
	req.Host = "119.45.153.133"

	tests := []struct {
		name     string
		location string
		want     string
	}{
		{
			name:     "root absolute path stays inside preview",
			location: "/login",
			want:     "http://119.45.153.133/sandbox/sbx-1/preview/5173/login",
		},
		{
			name:     "localhost absolute url rewrites to preview port",
			location: "http://localhost:3000/admin?tab=users#top",
			want:     "http://119.45.153.133/sandbox/sbx-1/preview/3000/admin?tab=users#top",
		},
		{
			name:     "same host absolute url stays inside current preview",
			location: "http://119.45.153.133/dashboard",
			want:     "http://119.45.153.133/sandbox/sbx-1/preview/5173/dashboard",
		},
		{
			name:     "sandbox path is preserved",
			location: "/sandbox/sbx-1/auth?token=abc",
			want:     "http://119.45.153.133/sandbox/sbx-1/auth?token=abc",
		},
		{
			name:     "external url is unchanged",
			location: "https://example.com/login",
			want:     "https://example.com/login",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := rewritePreviewLocationHeader(tt.location, req, "sbx-1", "5173"); got != tt.want {
				t.Fatalf("location rewrite mismatch: got %q want %q", got, tt.want)
			}
		})
	}
}

func TestRewritePreviewJavaScriptForBasePathRewritesSideEffectImports(t *testing.T) {
	input := []byte(`import { createApp } from "/node_modules/.vite/deps/vue.js?v=1"
import "/src/style.css"
import App from "/src/App.vue?t=1"
import "/@vite/client"
import '/@id/plugin-helper'
`)
	output := rewritePreviewJavaScriptForBasePath(input, "/sandbox/sbx-1/preview/5173")

	for _, want := range [][]byte{
		[]byte(`from "/sandbox/sbx-1/preview/5173/node_modules/.vite/deps/vue.js?v=1"`),
		[]byte(`import "/sandbox/sbx-1/preview/5173/src/style.css"`),
		[]byte(`from "/sandbox/sbx-1/preview/5173/src/App.vue?t=1"`),
		[]byte(`import "/sandbox/sbx-1/preview/5173/@vite/client"`),
		[]byte(`import '/sandbox/sbx-1/preview/5173/@id/plugin-helper'`),
	} {
		if !bytes.Contains(output, want) {
			t.Fatalf("expected rewritten output to contain %q, got:\n%s", want, output)
		}
	}
}
