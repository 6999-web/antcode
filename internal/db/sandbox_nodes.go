package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type SandboxNode struct {
	ID              string
	Name            string
	BaseURL         sql.NullString
	InternalURL     sql.NullString
	Status          string
	HealthState     string
	CapacityCPU     *int
	CapacityMemory  *int64
	UsedCPU         int
	UsedMemory      int64
	LastHeartbeatAt sql.NullTime
	LastProbeAt     sql.NullTime
	LastProxyOKAt   sql.NullTime
	LastRuntimeOKAt sql.NullTime
	ConsecutiveFailures int
	Metadata        json.RawMessage
	CurrentVersion  string
	PreviousVersion string
	UpdateStatus    string
	LastUpdateAt    sql.NullTime
	LastUpdateError string
	ImageManifest   json.RawMessage
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

const sandboxNodeColumns = `id, name, base_url, internal_url, status, health_state, capacity_cpu, capacity_memory, used_cpu, used_memory, last_heartbeat_at, last_probe_at, last_proxy_ok_at, last_runtime_ok_at, consecutive_failures, metadata, current_version, previous_version, update_status, last_update_at, last_update_error, image_manifest, created_at, updated_at`

func scanSandboxNode(scanner interface{ Scan(...interface{}) error }) (*SandboxNode, error) {
	n := &SandboxNode{}
	err := scanner.Scan(
		&n.ID,
		&n.Name,
		&n.BaseURL,
		&n.InternalURL,
		&n.Status,
		&n.HealthState,
		&n.CapacityCPU,
		&n.CapacityMemory,
		&n.UsedCPU,
		&n.UsedMemory,
		&n.LastHeartbeatAt,
		&n.LastProbeAt,
		&n.LastProxyOKAt,
		&n.LastRuntimeOKAt,
		&n.ConsecutiveFailures,
		&n.Metadata,
		&n.CurrentVersion,
		&n.PreviousVersion,
		&n.UpdateStatus,
		&n.LastUpdateAt,
		&n.LastUpdateError,
		&n.ImageManifest,
		&n.CreatedAt,
		&n.UpdatedAt,
	)
	return n, err
}

func (db *DB) UpsertSandboxNode(node *SandboxNode) error {
	if node == nil {
		return fmt.Errorf("upsert sandbox node: nil node")
	}
	metadata := node.Metadata
	if len(metadata) == 0 {
		metadata = json.RawMessage("{}")
	}
	_, err := db.Exec(
		`INSERT INTO sandbox_nodes (id, name, base_url, internal_url, status, health_state, capacity_cpu, capacity_memory, used_cpu, used_memory, last_heartbeat_at, last_probe_at, last_proxy_ok_at, last_runtime_ok_at, consecutive_failures, metadata)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
		 ON CONFLICT (id) DO UPDATE SET
		   name = EXCLUDED.name,
		   base_url = EXCLUDED.base_url,
		   internal_url = EXCLUDED.internal_url,
		   status = EXCLUDED.status,
		   health_state = EXCLUDED.health_state,
		   capacity_cpu = EXCLUDED.capacity_cpu,
		   capacity_memory = EXCLUDED.capacity_memory,
		   used_cpu = EXCLUDED.used_cpu,
		   used_memory = EXCLUDED.used_memory,
		   last_heartbeat_at = EXCLUDED.last_heartbeat_at,
		   last_probe_at = COALESCE(EXCLUDED.last_probe_at, sandbox_nodes.last_probe_at),
		   last_proxy_ok_at = COALESCE(EXCLUDED.last_proxy_ok_at, sandbox_nodes.last_proxy_ok_at),
		   last_runtime_ok_at = COALESCE(EXCLUDED.last_runtime_ok_at, sandbox_nodes.last_runtime_ok_at),
		   consecutive_failures = EXCLUDED.consecutive_failures,
		   metadata = EXCLUDED.metadata,
		   updated_at = NOW()`,
		node.ID,
		node.Name,
		nullStringValue(node.BaseURL),
		nullStringValue(node.InternalURL),
		node.Status,
		defaultString(node.HealthState, "online"),
		node.CapacityCPU,
		node.CapacityMemory,
		node.UsedCPU,
		node.UsedMemory,
		nullTimeValue(node.LastHeartbeatAt),
		nullTimeValue(node.LastProbeAt),
		nullTimeValue(node.LastProxyOKAt),
		nullTimeValue(node.LastRuntimeOKAt),
		node.ConsecutiveFailures,
		metadata,
	)
	if err != nil {
		return fmt.Errorf("upsert sandbox node: %w", err)
	}
	return nil
}

func (db *DB) GetSandboxNode(id string) (*SandboxNode, error) {
	node, err := scanSandboxNode(db.QueryRow(
		`SELECT `+sandboxNodeColumns+` FROM sandbox_nodes WHERE id = $1`,
		id,
	))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get sandbox node: %w", err)
	}
	return node, nil
}

func (db *DB) ListSandboxNodes() ([]*SandboxNode, error) {
	rows, err := db.Query(`SELECT ` + sandboxNodeColumns + ` FROM sandbox_nodes ORDER BY id ASC`)
	if err != nil {
		return nil, fmt.Errorf("list sandbox nodes: %w", err)
	}
	defer rows.Close()

	var nodes []*SandboxNode
	for rows.Next() {
		node, err := scanSandboxNode(rows)
		if err != nil {
			return nil, fmt.Errorf("scan sandbox node: %w", err)
		}
		nodes = append(nodes, node)
	}
	return nodes, rows.Err()
}

func (db *DB) UpdateSandboxNodeHeartbeat(id, status string) error {
	if status == "" {
		status = "online"
	}
	_, err := db.Exec(
		`UPDATE sandbox_nodes
		 SET status = $2,
		     health_state = CASE
		         WHEN $2 IN ('offline', 'draining', 'recovering') THEN $2
		         ELSE CASE
		             WHEN $2 = 'online' THEN 'online'
		             WHEN $2 = 'unknown' THEN 'degraded'
		             ELSE $2
		         END
		     END,
		     last_heartbeat_at = NOW(),
		     updated_at = NOW()
		 WHERE id = $1`,
		id, status,
	)
	if err != nil {
		return fmt.Errorf("update sandbox node heartbeat: %w", err)
	}
	return nil
}

func (db *DB) UpdateSandboxNodeHealth(id, healthState string, consecutiveFailures int, checkedAt time.Time, proxyOK bool, runtimeOK bool) error {
	if checkedAt.IsZero() {
		checkedAt = time.Now().UTC()
	}
	if healthState == "" {
		healthState = "online"
	}
	var proxyAt interface{}
	if proxyOK {
		proxyAt = checkedAt
	}
	var runtimeAt interface{}
	if runtimeOK {
		runtimeAt = checkedAt
	}
	_, err := db.Exec(
		`UPDATE sandbox_nodes
		 SET health_state = $2,
		     consecutive_failures = $3,
		     last_probe_at = $4,
		     last_proxy_ok_at = COALESCE($5, last_proxy_ok_at),
		     last_runtime_ok_at = COALESCE($6, last_runtime_ok_at),
		     updated_at = NOW()
		 WHERE id = $1`,
		id, healthState, consecutiveFailures, checkedAt, proxyAt, runtimeAt,
	)
	if err != nil {
		return fmt.Errorf("update sandbox node health: %w", err)
	}
	return nil
}

func (db *DB) UpdateSandboxNodeUsage(id string, usedCPU int, usedMemory int64) error {
	_, err := db.Exec(
		`UPDATE sandbox_nodes
		 SET used_cpu = $2, used_memory = $3, updated_at = NOW()
		 WHERE id = $1`,
		id, usedCPU, usedMemory,
	)
	if err != nil {
		return fmt.Errorf("update sandbox node usage: %w", err)
	}
	return nil
}

func (db *DB) UpdateSandboxNodeCapacity(id string, capacityCPU *int, capacityMemory *int64, metadata json.RawMessage) error {
	if len(metadata) == 0 {
		metadata = json.RawMessage("{}")
	}
	_, err := db.Exec(
		`UPDATE sandbox_nodes
		 SET capacity_cpu = $2, capacity_memory = $3, metadata = $4, updated_at = NOW()
		 WHERE id = $1`,
		id, capacityCPU, capacityMemory, metadata,
	)
	if err != nil {
		return fmt.Errorf("update sandbox node capacity: %w", err)
	}
	return nil
}

func (db *DB) UpdateSandboxNodeConfig(node *SandboxNode) error {
	if node == nil {
		return fmt.Errorf("update sandbox node config: nil node")
	}
	metadata := node.Metadata
	if len(metadata) == 0 {
		metadata = json.RawMessage("{}")
	}
	_, err := db.Exec(
		`UPDATE sandbox_nodes
		 SET name = $2,
		     base_url = $3,
		     internal_url = $4,
		     status = $5,
		     capacity_cpu = $6,
		     capacity_memory = $7,
		     metadata = $8,
		     updated_at = NOW()
		 WHERE id = $1`,
		node.ID,
		node.Name,
		nullStringValue(node.BaseURL),
		nullStringValue(node.InternalURL),
		node.Status,
		node.CapacityCPU,
		node.CapacityMemory,
		metadata,
	)
	if err != nil {
		return fmt.Errorf("update sandbox node config: %w", err)
	}
	return nil
}

func (db *DB) CountSandboxesByNode(nodeID string) (int, error) {
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sandboxes WHERE node_id = $1`, nodeID).Scan(&count); err != nil {
		return 0, fmt.Errorf("count sandboxes by node: %w", err)
	}
	return count, nil
}

func (db *DB) CountRunningSandboxesByNode(nodeID string) (int, error) {
	var count int
	if err := db.QueryRow(`SELECT COUNT(*) FROM sandboxes WHERE node_id = $1 AND status IN ('creating', 'running')`, nodeID).Scan(&count); err != nil {
		return 0, fmt.Errorf("count running sandboxes by node: %w", err)
	}
	return count, nil
}

func (db *DB) DeleteSandboxNode(id string) error {
	_, err := db.Exec(`DELETE FROM sandbox_nodes WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete sandbox node: %w", err)
	}
	return nil
}

func (db *DB) RefreshSandboxNodeUsage(id string) error {
	_, err := db.Exec(
		`UPDATE sandbox_nodes
		 SET used_cpu = usage.used_cpu,
		     used_memory = usage.used_memory,
		     updated_at = NOW()
		 FROM (
		   SELECT
		     COALESCE(SUM(COALESCE(cpu, 0)), 0)::integer AS used_cpu,
		     COALESCE(SUM(COALESCE(memory, 0)), 0)::bigint AS used_memory
		   FROM sandboxes
		   WHERE node_id = $1 AND status IN ('creating', 'running')
		 ) AS usage
		 WHERE id = $1`,
		id,
	)
	if err != nil {
		return fmt.Errorf("refresh sandbox node usage: %w", err)
	}
	return nil
}

func (db *DB) UpdateSandboxNodeStatus(id, status string) error {
	_, err := db.Exec(
		`UPDATE sandbox_nodes
		 SET status = $2,
		     health_state = CASE
		         WHEN $2 IN ('offline', 'draining', 'recovering') THEN $2
		         WHEN $2 = 'online' THEN 'online'
		         WHEN $2 = 'unknown' THEN 'degraded'
		         ELSE health_state
		     END,
		     updated_at = NOW()
		 WHERE id = $1`,
		id, status,
	)
	if err != nil {
		return fmt.Errorf("update sandbox node status: %w", err)
	}
	return nil
}

func (db *DB) UpdateSandboxNodeVersion(id, currentVersion, previousVersion, updateStatus, lastError string, manifest json.RawMessage) error {
	if len(manifest) == 0 {
		manifest = json.RawMessage("{}")
	}
	_, err := db.Exec(
		`UPDATE sandbox_nodes
		 SET current_version = $2,
		     previous_version = $3,
		     update_status = $4,
		     last_update_at = NOW(),
		     last_update_error = $5,
		     image_manifest = $6,
		     updated_at = NOW()
		 WHERE id = $1`,
		id, currentVersion, previousVersion, updateStatus, lastError, manifest,
	)
	if err != nil {
		return fmt.Errorf("update sandbox node version: %w", err)
	}
	return nil
}
