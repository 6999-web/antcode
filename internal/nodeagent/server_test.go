package nodeagent

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAuthMiddlewareAllowsBasicAuthWithNodeTokenHeader(t *testing.T) {
	s := New(Config{Token: "node-token"}, nil)
	called := false

	handler := s.authMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		if got := r.Header.Get("Authorization"); got != "Basic abc123" {
			t.Fatalf("authorization header was not preserved: %q", got)
		}
		w.WriteHeader(http.StatusNoContent)
	}))

	req := httptest.NewRequest(http.MethodGet, "/v1/sandboxes/sbx/proxy/4096/global/health", nil)
	req.Header.Set("Authorization", "Basic abc123")
	req.Header.Set("X-Sandbox-Node-Token", "node-token")
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)

	if !called {
		t.Fatal("handler was not called")
	}
	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
	}
}

func TestAuthMiddlewarePrefersNodeTokenHeaderOverAuthorization(t *testing.T) {
	s := New(Config{Token: "node-token"}, nil)
	called := false

	handler := s.authMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		if got := r.Header.Get("Authorization"); got != "Bearer wrong-token" {
			t.Fatalf("authorization header was not preserved: %q", got)
		}
		w.WriteHeader(http.StatusNoContent)
	}))

	req := httptest.NewRequest(http.MethodGet, "/v1/sandboxes/sbx/proxy/4096/global/health", nil)
	req.Header.Set("Authorization", "Bearer wrong-token")
	req.Header.Set("X-Sandbox-Node-Token", "node-token")
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)

	if !called {
		t.Fatal("handler was not called")
	}
	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
	}
}

func TestAuthMiddlewareAllowsBearerNodeToken(t *testing.T) {
	s := New(Config{Token: "node-token"}, nil)
	called := false

	handler := s.authMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		w.WriteHeader(http.StatusNoContent)
	}))

	req := httptest.NewRequest(http.MethodGet, "/v1/node", nil)
	req.Header.Set("Authorization", "Bearer node-token")
	rec := httptest.NewRecorder()

	handler.ServeHTTP(rec, req)

	if !called {
		t.Fatal("handler was not called")
	}
	if rec.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
	}
}
