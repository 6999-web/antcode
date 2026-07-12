package scheduler

import (
	"database/sql"
	"testing"
	"time"

	"github.com/agentserver/agentserver/internal/db"
)

func testNodeEndpoint(id string) sql.NullString {
	return sql.NullString{String: "http://" + id + ":8090", Valid: true}
}

func TestSelectFromNodesChoosesLeastLoadedOnlineNode(t *testing.T) {
	cpu := 4000
	mem := int64(8 << 30)
	nodes := []*db.SandboxNode{
		{ID: "busy", Status: "online", InternalURL: testNodeEndpoint("busy"), LastHeartbeatAt: sql.NullTime{Time: time.Now(), Valid: true}, CapacityCPU: &cpu, CapacityMemory: &mem, UsedCPU: 3000, UsedMemory: 6 << 30},
		{ID: "offline", Status: "offline", CapacityCPU: &cpu, CapacityMemory: &mem},
		{ID: "free", Status: "online", InternalURL: testNodeEndpoint("free"), LastHeartbeatAt: sql.NullTime{Time: time.Now(), Valid: true}, CapacityCPU: &cpu, CapacityMemory: &mem, UsedCPU: 500, UsedMemory: 1 << 30},
	}

	selected := SelectFromNodes(nodes, Request{CPU: 1000, Memory: 1 << 30})
	if selected == nil || selected.ID != "free" {
		t.Fatalf("selected node = %#v, want free", selected)
	}
}

func TestSelectFromNodesSkipsNodesWithoutCapacity(t *testing.T) {
	cpu := 1000
	mem := int64(1 << 30)
	nodes := []*db.SandboxNode{
		{ID: "full", Status: "online", InternalURL: testNodeEndpoint("full"), LastHeartbeatAt: sql.NullTime{Time: time.Now(), Valid: true}, CapacityCPU: &cpu, CapacityMemory: &mem, UsedCPU: 900, UsedMemory: 900 << 20},
	}

	selected := SelectFromNodes(nodes, Request{CPU: 500, Memory: 512 << 20})
	if selected != nil {
		t.Fatalf("selected node = %#v, want nil", selected)
	}
}

func TestSelectFromNodesPrefersLowerUsageWhenCapacityMissing(t *testing.T) {
	nodes := []*db.SandboxNode{
		{ID: "busy", Status: "online", InternalURL: testNodeEndpoint("busy"), LastHeartbeatAt: sql.NullTime{Time: time.Now(), Valid: true}, UsedCPU: 4000, UsedMemory: 4 << 30},
		{ID: "free", Status: "online", InternalURL: testNodeEndpoint("free"), LastHeartbeatAt: sql.NullTime{Time: time.Now(), Valid: true}, UsedCPU: 0, UsedMemory: 0},
	}

	selected := SelectFromNodes(nodes, Request{CPU: 1000, Memory: 1 << 30})
	if selected == nil || selected.ID != "free" {
		t.Fatalf("selected node = %#v, want free", selected)
	}
}

func TestSelectFromNodesScoresProjectedLoadAfterRequest(t *testing.T) {
	smallCPU := 4000
	smallMem := int64(8 << 30)
	largeCPU := 16000
	largeMem := int64(64 << 30)
	nodes := []*db.SandboxNode{
		{ID: "small-empty", Status: "online", InternalURL: testNodeEndpoint("small-empty"), LastHeartbeatAt: sql.NullTime{Time: time.Now(), Valid: true}, CapacityCPU: &smallCPU, CapacityMemory: &smallMem},
		{ID: "large-warm", Status: "online", InternalURL: testNodeEndpoint("large-warm"), LastHeartbeatAt: sql.NullTime{Time: time.Now(), Valid: true}, CapacityCPU: &largeCPU, CapacityMemory: &largeMem, UsedCPU: 1000, UsedMemory: 1 << 30},
	}

	selected := SelectFromNodes(nodes, Request{CPU: 4000, Memory: 8 << 30})
	if selected == nil || selected.ID != "large-warm" {
		t.Fatalf("selected node = %#v, want large-warm", selected)
	}
}

func TestSelectFromNodesSkipsStaleRemoteNode(t *testing.T) {
	cpu := 4000
	mem := int64(8 << 30)
	nodes := []*db.SandboxNode{
		{
			ID:              "stale",
			Status:          "online",
			InternalURL:     sql.NullString{String: "http://node-stale:8090", Valid: true},
			LastHeartbeatAt: sql.NullTime{Time: time.Now().Add(-RemoteNodeHeartbeatMaxAge - time.Second), Valid: true},
			CapacityCPU:     &cpu,
			CapacityMemory:  &mem,
		},
		{
			ID:              "fresh",
			Status:          "online",
			InternalURL:     sql.NullString{String: "http://node-fresh:8090", Valid: true},
			LastHeartbeatAt: sql.NullTime{Time: time.Now(), Valid: true},
			CapacityCPU:     &cpu,
			CapacityMemory:  &mem,
			UsedCPU:         1000,
			UsedMemory:      1 << 30,
		},
	}

	selected := SelectFromNodes(nodes, Request{CPU: 1000, Memory: 1 << 30})
	if selected == nil || selected.ID != "fresh" {
		t.Fatalf("selected node = %#v, want fresh", selected)
	}
}

func TestSelectFromNodesSkipsNodeWithoutEndpoint(t *testing.T) {
	nodes := []*db.SandboxNode{
		{ID: "local", Status: "online"},
	}

	selected := SelectFromNodes(nodes, Request{CPU: 1000, Memory: 1 << 30})
	if selected != nil {
		t.Fatalf("selected node = %#v, want nil", selected)
	}
}

func TestSelectFromNodesSkipsNonOnlineHealthState(t *testing.T) {
	cpu := 4000
	mem := int64(8 << 30)
	now := time.Now()
	nodes := []*db.SandboxNode{
		{
			ID:              "degraded",
			Status:          "online",
			HealthState:     "degraded",
			InternalURL:     testNodeEndpoint("degraded"),
			LastHeartbeatAt: sql.NullTime{Time: now, Valid: true},
			CapacityCPU:     &cpu,
			CapacityMemory:  &mem,
		},
		{
			ID:              "healthy",
			Status:          "online",
			HealthState:     "online",
			InternalURL:     testNodeEndpoint("healthy"),
			LastHeartbeatAt: sql.NullTime{Time: now, Valid: true},
			CapacityCPU:     &cpu,
			CapacityMemory:  &mem,
		},
	}

	selected := SelectFromNodes(nodes, Request{CPU: 1000, Memory: 1 << 30})
	if selected == nil || selected.ID != "healthy" {
		t.Fatalf("selected node = %#v, want healthy", selected)
	}
}
