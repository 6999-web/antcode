package server

import (
	"testing"

	"github.com/agentserver/agentserver/internal/db"
)

func TestSandboxNodeReportedStatusPreservesAdminDraining(t *testing.T) {
	node := &db.SandboxNode{Status: "draining"}

	if got := sandboxNodeReportedStatus(node, "online"); got != "draining" {
		t.Fatalf("status = %q, want draining", got)
	}
}

func TestSandboxNodeReportedStatusPreservesAdminOffline(t *testing.T) {
	node := &db.SandboxNode{Status: "offline"}

	if got := sandboxNodeReportedStatus(node, "online"); got != "offline" {
		t.Fatalf("status = %q, want offline", got)
	}
}

func TestSandboxNodeReportedStatusAllowsOnlineNodeToReportStatus(t *testing.T) {
	node := &db.SandboxNode{Status: "online"}

	if got := sandboxNodeReportedStatus(node, "unknown"); got != "online" {
		t.Fatalf("status = %q, want online", got)
	}
	if got := sandboxNodeReportedStatus(node, "draining"); got != "draining" {
		t.Fatalf("status = %q, want draining", got)
	}
}
