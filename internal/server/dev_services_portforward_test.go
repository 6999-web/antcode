package server

import (
	"strings"
	"testing"
)

func TestBuildPreviewBasePatternUsesPathForIPOrigin(t *testing.T) {
	got := buildPreviewBasePattern("http://82.156.117.174", "abc123")
	want := "http://82.156.117.174/sandbox/abc123/preview/{port}/"
	if got != want {
		t.Fatalf("buildPreviewBasePattern() = %q, want %q", got, want)
	}
}

func TestBuildDeclaredPreviewLinksDoesNotPutTokenInPathURL(t *testing.T) {
	links := buildDeclaredPreviewLinks("http://82.156.117.174", "abc123", []sandboxDeclaredService{{
		Name: "Web",
		Port: 3000,
		Path: "/status",
	}}, "secret-token")
	if len(links) != 1 {
		t.Fatalf("got %d links, want 1", len(links))
	}
	if strings.Contains(links[0].URL, "secret-token") {
		t.Fatalf("path preview URL leaks auth token: %q", links[0].URL)
	}
	if links[0].SubdomainURL != "" {
		t.Fatalf("IP origin unexpectedly produced subdomain URL: %q", links[0].SubdomainURL)
	}
}

func TestMarkDeclaredPortReachability(t *testing.T) {
	links := []sandboxPreviewLinkResponse{
		{Port: 3000, Accessible: true},
		{Port: 8000, Accessible: true},
	}
	detected := []detectedSandboxPort{
		{Port: 3000, BindHost: "0.0.0.0", Accessible: true},
	}

	got := markDeclaredPortReachability(links, detected)
	if !got[0].Accessible || got[0].BindHost != "0.0.0.0" {
		t.Fatalf("detected listener was not marked reachable: %#v", got[0])
	}
	if got[1].Accessible || got[1].BindHost != "" {
		t.Fatalf("missing listener was unexpectedly marked reachable: %#v", got[1])
	}
}

func TestNormalizePreviewPath(t *testing.T) {
	if got := normalizedPreviewPath("health"); got != "/health" {
		t.Fatalf("normalizedPreviewPath() = %q, want /health", got)
	}
}
