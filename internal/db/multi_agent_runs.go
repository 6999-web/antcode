package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"time"
)

type MultiAgentRun struct {
	ID                         string
	UserID                     string
	WorkspaceID                string
	SandboxID                  string
	ParentSessionID            string
	Directory                  string
	Goal                       string
	Model                      json.RawMessage
	Agent                      string
	Status                     string
	Phase                      string
	LowTokenRemainingThreshold int
	CancelRequested            bool
	Result                     string
	LastError                  string
	CreatedAt                  time.Time
	UpdatedAt                  time.Time
	CompletedAt                sql.NullTime
}

type MultiAgentTask struct {
	ID          string
	RunID       string
	Role        string
	Phase       int
	SessionID   string
	Status      string
	Prompt      string
	Result      string
	LastError   string
	CreatedAt   time.Time
	UpdatedAt   time.Time
	StartedAt   sql.NullTime
	CompletedAt sql.NullTime
}

const multiAgentRunColumns = "id, user_id, workspace_id, sandbox_id, parent_session_id, directory, goal, model, agent, status, phase, low_token_remaining_threshold, cancel_requested, result, last_error, created_at, updated_at, completed_at"
const multiAgentTaskColumns = "id, run_id, role, phase, session_id, status, prompt, result, last_error, created_at, updated_at, started_at, completed_at"

func scanMultiAgentRun(scanner interface{ Scan(...interface{}) error }) (*MultiAgentRun, error) {
	record := &MultiAgentRun{}
	err := scanner.Scan(&record.ID, &record.UserID, &record.WorkspaceID, &record.SandboxID, &record.ParentSessionID, &record.Directory, &record.Goal, &record.Model, &record.Agent, &record.Status, &record.Phase, &record.LowTokenRemainingThreshold, &record.CancelRequested, &record.Result, &record.LastError, &record.CreatedAt, &record.UpdatedAt, &record.CompletedAt)
	return record, err
}

func scanMultiAgentTask(scanner interface{ Scan(...interface{}) error }) (*MultiAgentTask, error) {
	record := &MultiAgentTask{}
	err := scanner.Scan(&record.ID, &record.RunID, &record.Role, &record.Phase, &record.SessionID, &record.Status, &record.Prompt, &record.Result, &record.LastError, &record.CreatedAt, &record.UpdatedAt, &record.StartedAt, &record.CompletedAt)
	return record, err
}

func (db *DB) CreateMultiAgentRun(run *MultiAgentRun) error {
	if run == nil {
		return fmt.Errorf("create multi-agent run: run is nil")
	}
	if len(run.Model) == 0 {
		run.Model = json.RawMessage("{}")
	}
	_, err := db.Exec("INSERT INTO multi_agent_runs (id,user_id,workspace_id,sandbox_id,parent_session_id,directory,goal,model,agent,status,phase,low_token_remaining_threshold) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)", run.ID, run.UserID, run.WorkspaceID, run.SandboxID, run.ParentSessionID, run.Directory, run.Goal, sanitizeJSONRawMessage(run.Model), run.Agent, defaultString(run.Status, "queued"), defaultString(run.Phase, "queued"), run.LowTokenRemainingThreshold)
	return err
}

func (db *DB) GetMultiAgentRun(id string) (*MultiAgentRun, error) {
	record, err := scanMultiAgentRun(db.QueryRow("SELECT "+multiAgentRunColumns+" FROM multi_agent_runs WHERE id = $1", id))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return record, err
}

func (db *DB) ListMultiAgentRunsBySandbox(sandboxID string, limit int) ([]*MultiAgentRun, error) {
	if limit <= 0 {
		limit = 20
	}
	rows, err := db.Query("SELECT "+multiAgentRunColumns+" FROM multi_agent_runs WHERE sandbox_id = $1 ORDER BY created_at DESC LIMIT $2", sandboxID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var records []*MultiAgentRun
	for rows.Next() {
		record, err := scanMultiAgentRun(rows)
		if err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	return records, rows.Err()
}

func (db *DB) ListActiveMultiAgentRuns(limit int) ([]*MultiAgentRun, error) {
	if limit <= 0 {
		limit = 20
	}
	rows, err := db.Query("SELECT "+multiAgentRunColumns+" FROM multi_agent_runs WHERE status IN ('queued','running') ORDER BY updated_at ASC LIMIT $1", limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var records []*MultiAgentRun
	for rows.Next() {
		record, err := scanMultiAgentRun(rows)
		if err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	return records, rows.Err()
}

func (db *DB) ClaimNextMultiAgentRun() (*MultiAgentRun, error) {
	record, err := scanMultiAgentRun(db.QueryRow(`
		UPDATE multi_agent_runs
		SET status='running', phase='starting', updated_at=NOW()
		WHERE id = (
			SELECT id FROM multi_agent_runs
			WHERE status='queued'
			ORDER BY created_at ASC
			FOR UPDATE SKIP LOCKED
			LIMIT 1
		)
		RETURNING ` + multiAgentRunColumns))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	return record, err
}

func (db *DB) UpdateMultiAgentRun(id, status, phase, result, lastError string) error {
	query := "UPDATE multi_agent_runs SET status=$2, phase=$3, result=$4, last_error=$5, updated_at=NOW()"
	if status == "completed" || status == "failed" || status == "cancelled" {
		query += ", completed_at=NOW()"
	}
	_, err := db.Exec(query+" WHERE id=$1", id, status, phase, result, lastError)
	return err
}

func (db *DB) RequestMultiAgentRunCancel(id string) error {
	_, err := db.Exec("UPDATE multi_agent_runs SET cancel_requested=TRUE, updated_at=NOW() WHERE id=$1", id)
	return err
}

func (db *DB) CancelPendingMultiAgentTasks(runID string) error {
	_, err := db.Exec("UPDATE multi_agent_tasks SET status='cancelled', completed_at=NOW(), updated_at=NOW() WHERE run_id=$1 AND status IN ('pending','running')", runID)
	return err
}

func (db *DB) CreateMultiAgentTask(task *MultiAgentTask) error {
	if task == nil {
		return fmt.Errorf("create multi-agent task: task is nil")
	}
	_, err := db.Exec("INSERT INTO multi_agent_tasks (id,run_id,role,phase,status,prompt) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (run_id,role,phase) DO NOTHING", task.ID, task.RunID, task.Role, task.Phase, defaultString(task.Status, "pending"), task.Prompt)
	return err
}

func (db *DB) ListMultiAgentTasks(runID string) ([]*MultiAgentTask, error) {
	rows, err := db.Query("SELECT "+multiAgentTaskColumns+" FROM multi_agent_tasks WHERE run_id=$1 ORDER BY phase ASC, created_at ASC", runID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var records []*MultiAgentTask
	for rows.Next() {
		record, err := scanMultiAgentTask(rows)
		if err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	return records, rows.Err()
}

func (db *DB) StartMultiAgentTask(id, sessionID string) error {
	_, err := db.Exec("UPDATE multi_agent_tasks SET session_id=$2, status='running', started_at=NOW(), updated_at=NOW() WHERE id=$1", id, sessionID)
	return err
}

func (db *DB) FinishMultiAgentTask(id, status, result, lastError string) error {
	_, err := db.Exec("UPDATE multi_agent_tasks SET status=$2, result=$3, last_error=$4, completed_at=NOW(), updated_at=NOW() WHERE id=$1", id, status, result, lastError)
	return err
}
