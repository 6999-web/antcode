package server

import (
	"os"
	"net/http/httptest"
	"testing"
)

func TestSandboxRefererRedirectTarget_PreviewAssetsStayInPreviewPath(t *testing.T) {
	req := httptest.NewRequest("GET", "https://localhost.direct/assets/logo.png", nil)
	req.Header.Set("Referer", "https://localhost.direct/sandbox/sbx123/preview/5175/")

	got := sandboxRefererRedirectTarget(req)
	want := "/sandbox/sbx123/preview/5175/assets/logo.png"
	if got != want {
		t.Fatalf("expected %q, got %q", want, got)
	}
}

func TestSandboxRefererRedirectTarget_OpenCodeAssetsStayInSandboxPath(t *testing.T) {
	req := httptest.NewRequest("GET", "https://localhost.direct/assets/worker-abc.js", nil)
	req.Header.Set("Referer", "https://localhost.direct/sandbox/sbx123/L2hvbWU/session/ses_123")

	got := sandboxRefererRedirectTarget(req)
	want := "/sandbox/sbx123/assets/worker-abc.js"
	if got != want {
		t.Fatalf("expected %q, got %q", want, got)
	}
}

func TestSandboxRefererRedirectTarget_PreviewModulesStayInPreviewPath(t *testing.T) {
	req := httptest.NewRequest("GET", "https://localhost.direct/src/main.js", nil)
	req.Header.Set("Referer", "https://localhost.direct/sandbox/sbx123/preview/5175/")

	got := sandboxRefererRedirectTarget(req)
	want := "/sandbox/sbx123/preview/5175/src/main.js"
	if got != want {
		t.Fatalf("expected %q, got %q", want, got)
	}
}

func TestSandboxRefererRedirectTarget_IgnoresNonSandboxReferer(t *testing.T) {
	req := httptest.NewRequest("GET", "https://localhost.direct/src/main.js", nil)
	req.Header.Set("Referer", "https://localhost.direct/w/workspace/sandboxes/abc")

	if got := sandboxRefererRedirectTarget(req); got != "" {
		t.Fatalf("expected empty redirect, got %q", got)
	}
}

func TestRequestOrigin_PrefersRequestHostOverBaseDomain(t *testing.T) {
	original := os.Getenv("BASE_DOMAIN")
	t.Cleanup(func() {
		_ = os.Setenv("BASE_DOMAIN", original)
	})
	_ = os.Setenv("BASE_DOMAIN", "configured.example.com")

	req := httptest.NewRequest("GET", "http://119.45.153.133/w/workspace", nil)
	req.Host = "119.45.153.133"
	req.Header.Set("X-Forwarded-Proto", "http")

	if got := requestOrigin(req); got != "http://119.45.153.133" {
		t.Fatalf("expected request origin to prefer request host, got %q", got)
	}
}

func TestRequestOrigin_FallsBackToBaseDomainWhenHostMissing(t *testing.T) {
	original := os.Getenv("BASE_DOMAIN")
	t.Cleanup(func() {
		_ = os.Setenv("BASE_DOMAIN", original)
	})
	_ = os.Setenv("BASE_DOMAIN", "configured.example.com")

	req := httptest.NewRequest("GET", "http://127.0.0.1/internal", nil)
	req.Host = ""
	req.Header.Set("X-Forwarded-Proto", "http")

	if got := requestOrigin(req); got != "http://configured.example.com" {
		t.Fatalf("expected request origin to fall back to BASE_DOMAIN, got %q", got)
	}
}
