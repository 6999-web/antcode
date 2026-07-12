package scheduler

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/agentserver/agentserver/internal/db"
)

const RemoteNodeHeartbeatMaxAge = 2 * time.Minute

type Request struct {
	SandboxType string
	CPU         int
	Memory      int64
}

type Selection struct {
	NodeID string
}

type Store interface {
	ListSandboxNodes() ([]*db.SandboxNode, error)
}

func SelectNode(ctx context.Context, store Store, req Request) (Selection, error) {
	if err := ctx.Err(); err != nil {
		return Selection{}, err
	}
	nodes, err := store.ListSandboxNodes()
	if err != nil {
		return Selection{}, err
	}
	node := SelectFromNodes(nodes, req)
	if node == nil {
		return Selection{}, fmt.Errorf("no online sandbox node has enough capacity")
	}
	return Selection{NodeID: node.ID}, nil
}

func SelectFromNodes(nodes []*db.SandboxNode, req Request) *db.SandboxNode {
	var selected *db.SandboxNode
	bestScore := math.MaxFloat64
	for _, node := range nodes {
		if !nodeCanRun(node, req) {
			continue
		}
		score := nodeLoadScore(node, req)
		if selected == nil || score < bestScore || (score == bestScore && node.ID < selected.ID) {
			selected = node
			bestScore = score
		}
	}
	return selected
}

func nodeCanRun(node *db.SandboxNode, req Request) bool {
	if node == nil {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(node.Status)) {
	case "online":
	default:
		return false
	}
	switch strings.ToLower(strings.TrimSpace(node.HealthState)) {
	case "", "online":
	default:
		return false
	}
	if !nodeHasEndpoint(node) {
		return false
	}
	if !nodeHeartbeatFresh(node) {
		return false
	}
	if node.CapacityCPU != nil && *node.CapacityCPU > 0 && req.CPU > 0 && node.UsedCPU+req.CPU > *node.CapacityCPU {
		return false
	}
	if node.CapacityMemory != nil && *node.CapacityMemory > 0 && req.Memory > 0 && node.UsedMemory+req.Memory > *node.CapacityMemory {
		return false
	}
	return true
}

func nodeHasEndpoint(node *db.SandboxNode) bool {
	if node == nil {
		return false
	}
	return strings.TrimSpace(node.InternalURL.String) != "" || strings.TrimSpace(node.BaseURL.String) != ""
}

func nodeHeartbeatFresh(node *db.SandboxNode) bool {
	if node == nil || !node.InternalURL.Valid {
		return true
	}
	if !node.LastHeartbeatAt.Valid {
		return false
	}
	return time.Since(node.LastHeartbeatAt.Time) <= RemoteNodeHeartbeatMaxAge
}

func nodeLoadScore(node *db.SandboxNode, req Request) float64 {
	cpuScore := nodeUsageScore(node.UsedCPU+maxInt(req.CPU, 0), node.CapacityCPU, 1000)
	memScore := nodeUsageScore64(node.UsedMemory+maxInt64(req.Memory, 0), node.CapacityMemory, 1<<30)
	return cpuScore + memScore
}

func nodeUsageScore(used int, capacity *int, scale int) float64 {
	if capacity != nil && *capacity > 0 {
		return float64(used) / float64(*capacity)
	}
	if scale <= 0 {
		scale = 1
	}
	return float64(used) / float64(scale)
}

func nodeUsageScore64(used int64, capacity *int64, scale int64) float64 {
	if capacity != nil && *capacity > 0 {
		return float64(used) / float64(*capacity)
	}
	if scale <= 0 {
		scale = 1
	}
	return float64(used) / float64(scale)
}

func maxInt(value, min int) int {
	if value < min {
		return min
	}
	return value
}

func maxInt64(value, min int64) int64 {
	if value < min {
		return min
	}
	return value
}
