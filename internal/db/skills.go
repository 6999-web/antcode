package db

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
)

type Skill struct {
	ID                string
	UserID            string
	WorkspaceID       sql.NullString
	ScopeType         string
	ScopeID           string
	SkillKey          string
	Title             string
	Summary           string
	ContentMarkdown   string
	Status            string
	SourceCandidateID sql.NullString
	CurrentRevision   int
	Metadata          json.RawMessage
	CreatedBy         sql.NullString
	CreatedAt         time.Time
	UpdatedAt         time.Time
	PublishedAt       sql.NullTime
}

type SkillRevision struct {
	ID              string
	SkillID         string
	RevisionNo      int
	Title           string
	Summary         string
	ContentMarkdown string
	ChangeReason    string
	EditorUserID    sql.NullString
	Metadata        json.RawMessage
	CreatedAt       time.Time
}

type SkillPublication struct {
	ID            string
	SkillID       string
	TargetType    string
	TargetID      string
	InjectionMode string
	Status        string
	PublishedBy   sql.NullString
	PublishedAt   time.Time
	DisabledAt    sql.NullTime
	Metadata      json.RawMessage
}

type PublishedSkill struct {
	Skill       *Skill
	Publication *SkillPublication
}

type MarketplaceSkill struct {
	Skill       *Skill
	Publication *SkillPublication
	Enabled     bool
}

type UserSkillEnrollment struct {
	UserID      string
	SkillID     string
	WorkspaceID sql.NullString
	Enabled     bool
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

type PersonalSkillInput struct {
	UserID          string
	WorkspaceID     string
	SkillKey        string
	Title           string
	Summary         string
	ContentMarkdown string
	Metadata        json.RawMessage
	Enabled         bool
}

type SystemSkillInput struct {
	SkillKey        string
	Title           string
	Summary         string
	ContentMarkdown string
	Metadata        json.RawMessage
}

const (
	skillColumns            = `id, user_id, workspace_id, scope_type, scope_id, skill_key, title, summary, content_markdown, status, source_candidate_id, current_revision, metadata, created_by, created_at, updated_at, published_at`
	skillRevisionColumns    = `id, skill_id, revision_no, title, summary, content_markdown, change_reason, editor_user_id, metadata, created_at`
	skillPublicationColumns = `id, skill_id, target_type, target_id, injection_mode, status, published_by, published_at, disabled_at, metadata`
)

func scanSkill(scanner interface{ Scan(...interface{}) error }) (*Skill, error) {
	record := &Skill{}
	err := scanner.Scan(
		&record.ID,
		&record.UserID,
		&record.WorkspaceID,
		&record.ScopeType,
		&record.ScopeID,
		&record.SkillKey,
		&record.Title,
		&record.Summary,
		&record.ContentMarkdown,
		&record.Status,
		&record.SourceCandidateID,
		&record.CurrentRevision,
		&record.Metadata,
		&record.CreatedBy,
		&record.CreatedAt,
		&record.UpdatedAt,
		&record.PublishedAt,
	)
	return record, err
}

func scanSkillRevision(scanner interface{ Scan(...interface{}) error }) (*SkillRevision, error) {
	record := &SkillRevision{}
	err := scanner.Scan(
		&record.ID,
		&record.SkillID,
		&record.RevisionNo,
		&record.Title,
		&record.Summary,
		&record.ContentMarkdown,
		&record.ChangeReason,
		&record.EditorUserID,
		&record.Metadata,
		&record.CreatedAt,
	)
	return record, err
}

func scanSkillPublication(scanner interface{ Scan(...interface{}) error }) (*SkillPublication, error) {
	record := &SkillPublication{}
	err := scanner.Scan(
		&record.ID,
		&record.SkillID,
		&record.TargetType,
		&record.TargetID,
		&record.InjectionMode,
		&record.Status,
		&record.PublishedBy,
		&record.PublishedAt,
		&record.DisabledAt,
		&record.Metadata,
	)
	return record, err
}

func scanPublishedSkill(scanner interface{ Scan(...interface{}) error }) (*PublishedSkill, error) {
	skill := &Skill{}
	publication := &SkillPublication{}
	err := scanner.Scan(
		&skill.ID,
		&skill.UserID,
		&skill.WorkspaceID,
		&skill.ScopeType,
		&skill.ScopeID,
		&skill.SkillKey,
		&skill.Title,
		&skill.Summary,
		&skill.ContentMarkdown,
		&skill.Status,
		&skill.SourceCandidateID,
		&skill.CurrentRevision,
		&skill.Metadata,
		&skill.CreatedBy,
		&skill.CreatedAt,
		&skill.UpdatedAt,
		&skill.PublishedAt,
		&publication.ID,
		&publication.SkillID,
		&publication.TargetType,
		&publication.TargetID,
		&publication.InjectionMode,
		&publication.Status,
		&publication.PublishedBy,
		&publication.PublishedAt,
		&publication.DisabledAt,
		&publication.Metadata,
	)
	return &PublishedSkill{Skill: skill, Publication: publication}, err
}

func (db *DB) GetSkill(id string) (*Skill, error) {
	record, err := scanSkill(db.QueryRow(`SELECT `+skillColumns+` FROM skills WHERE id = $1`, id))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get skill: %w", err)
	}
	return record, nil
}

func (db *DB) ListSkillsAdmin(userID, workspaceID, status string, limit int) ([]*Skill, error) {
	query, args := buildAdminFilters(
		`SELECT `+skillColumns+` FROM skills`,
		[]struct {
			enabled bool
			clause  string
			value   interface{}
		}{
			{enabled: userID != "", clause: "user_id = $%d", value: userID},
			{enabled: workspaceID != "", clause: "workspace_id = $%d", value: workspaceID},
			{enabled: status != "", clause: "status = $%d", value: status},
		},
		` ORDER BY updated_at DESC LIMIT $%d`,
		limit,
	)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("list skills admin: %w", err)
	}
	defer rows.Close()

	var out []*Skill
	for rows.Next() {
		record, err := scanSkill(rows)
		if err != nil {
			return nil, fmt.Errorf("scan skill admin: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) ListSkillRevisions(skillID string) ([]*SkillRevision, error) {
	rows, err := db.Query(`SELECT `+skillRevisionColumns+` FROM skill_revisions WHERE skill_id = $1 ORDER BY revision_no DESC`, skillID)
	if err != nil {
		return nil, fmt.Errorf("list skill revisions: %w", err)
	}
	defer rows.Close()

	var out []*SkillRevision
	for rows.Next() {
		record, err := scanSkillRevision(rows)
		if err != nil {
			return nil, fmt.Errorf("scan skill revision: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) ListSkillPublications(skillID string) ([]*SkillPublication, error) {
	rows, err := db.Query(`SELECT `+skillPublicationColumns+` FROM skill_publications WHERE skill_id = $1 ORDER BY published_at DESC`, skillID)
	if err != nil {
		return nil, fmt.Errorf("list skill publications: %w", err)
	}
	defer rows.Close()

	var out []*SkillPublication
	for rows.Next() {
		record, err := scanSkillPublication(rows)
		if err != nil {
			return nil, fmt.Errorf("scan skill publication: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) ListActivePublishedSkillsForSandbox(userID, workspaceID string) ([]*PublishedSkill, error) {
	rows, err := db.Query(
		`SELECT `+qualifyColumns("s", skillColumns)+`, `+qualifyColumns("p", skillPublicationColumns)+`
		 FROM skill_publications p
		 JOIN skills s ON s.id = p.skill_id
		 LEFT JOIN user_skill_enrollments ew
		   ON ew.skill_id = s.id
		  AND ew.user_id = $2
		  AND ew.workspace_id = $1
		 LEFT JOIN user_skill_enrollments eu
		   ON eu.skill_id = s.id
		  AND eu.user_id = $2
		  AND eu.workspace_id IS NULL
		 WHERE p.status = 'active'
		   AND p.disabled_at IS NULL
		   AND s.status = 'published'
		   AND COALESCE(
		     ew.enabled,
		     eu.enabled,
		     CASE WHEN p.target_type = 'global' THEN TRUE ELSE FALSE END
		   ) = TRUE
		   AND (
		     p.target_type = 'global'
		     OR (p.target_type = 'workspace' AND p.target_id = $1)
		     OR (p.target_type = 'user' AND p.target_id = $2)
		   )
		 ORDER BY
		   CASE p.target_type
		     WHEN 'user' THEN 1
		     WHEN 'workspace' THEN 2
		     ELSE 3
		   END,
		   p.published_at DESC`,
		workspaceID,
		userID,
	)
	if err != nil {
		return nil, fmt.Errorf("list active published skills for sandbox: %w", err)
	}
	defer rows.Close()

	var out []*PublishedSkill
	for rows.Next() {
		record, err := scanPublishedSkill(rows)
		if err != nil {
			return nil, fmt.Errorf("scan published skill: %w", err)
		}
		out = append(out, record)
	}
	return out, rows.Err()
}

func (db *DB) ListMarketplaceSkills(userID, workspaceID, query string, limit int) ([]*MarketplaceSkill, error) {
	if limit <= 0 {
		limit = 100
	}
	query = strings.TrimSpace(query)
	search := "%" + strings.ToLower(query) + "%"
	rows, err := db.Query(
		`SELECT `+qualifyColumns("s", skillColumns)+`, `+qualifyColumns("p", skillPublicationColumns)+`,
		        COALESCE(
		          ew.enabled,
		          eu.enabled,
		          CASE WHEN p.target_type = 'global' THEN TRUE ELSE FALSE END
		        ) AS enabled
		 FROM skill_publications p
		 JOIN skills s ON s.id = p.skill_id
		 LEFT JOIN user_skill_enrollments ew
		   ON ew.skill_id = s.id
		  AND ew.user_id = $1
		  AND ew.workspace_id = $2
		 LEFT JOIN user_skill_enrollments eu
		   ON eu.skill_id = s.id
		  AND eu.user_id = $1
		  AND eu.workspace_id IS NULL
		 WHERE p.status = 'active'
		   AND p.disabled_at IS NULL
		   AND s.status = 'published'
		   AND (
		     p.target_type = 'global'
		     OR (p.target_type = 'workspace' AND p.target_id = $2)
		     OR (p.target_type = 'user' AND p.target_id = $1)
		   )
		   AND (
		     $3 = ''
		     OR LOWER(s.title) LIKE $4
		     OR LOWER(s.summary) LIKE $4
		     OR LOWER(s.skill_key) LIKE $4
		   )
		 ORDER BY enabled DESC,
		   CASE p.target_type
		     WHEN 'user' THEN 1
		     WHEN 'workspace' THEN 2
		     ELSE 3
		   END,
		   s.updated_at DESC
		 LIMIT $5`,
		userID,
		workspaceID,
		query,
		search,
		limit,
	)
	if err != nil {
		return nil, fmt.Errorf("list marketplace skills: %w", err)
	}
	defer rows.Close()

	var out []*MarketplaceSkill
	for rows.Next() {
		skill := &Skill{}
		publication := &SkillPublication{}
		var enabled bool
		if err := rows.Scan(
			&skill.ID,
			&skill.UserID,
			&skill.WorkspaceID,
			&skill.ScopeType,
			&skill.ScopeID,
			&skill.SkillKey,
			&skill.Title,
			&skill.Summary,
			&skill.ContentMarkdown,
			&skill.Status,
			&skill.SourceCandidateID,
			&skill.CurrentRevision,
			&skill.Metadata,
			&skill.CreatedBy,
			&skill.CreatedAt,
			&skill.UpdatedAt,
			&skill.PublishedAt,
			&publication.ID,
			&publication.SkillID,
			&publication.TargetType,
			&publication.TargetID,
			&publication.InjectionMode,
			&publication.Status,
			&publication.PublishedBy,
			&publication.PublishedAt,
			&publication.DisabledAt,
			&publication.Metadata,
			&enabled,
		); err != nil {
			return nil, fmt.Errorf("scan marketplace skill: %w", err)
		}
		out = append(out, &MarketplaceSkill{Skill: skill, Publication: publication, Enabled: enabled})
	}
	return out, rows.Err()
}

func (db *DB) GetMarketplaceSkill(userID, workspaceID, skillID string) (*MarketplaceSkill, error) {
	records, err := db.ListMarketplaceSkills(userID, workspaceID, "", 500)
	if err != nil {
		return nil, err
	}
	for _, record := range records {
		if record != nil && record.Skill != nil && record.Skill.ID == skillID {
			return record, nil
		}
	}
	return nil, nil
}

func (db *DB) GetOwnedPersonalSkillByKey(userID, skillKey string) (*Skill, error) {
	userID = strings.TrimSpace(userID)
	skillKey = normalizeSkillKey(skillKey, "")
	if userID == "" || skillKey == "" {
		return nil, nil
	}
	skill, err := scanSkill(db.QueryRow(
		`SELECT `+skillColumns+`
		 FROM skills
		 WHERE user_id = $1
		   AND scope_type = 'user'
		   AND scope_id = $1
		   AND skill_key = $2
		   AND status <> 'deleted'
		 ORDER BY updated_at DESC
		 LIMIT 1`,
		userID,
		skillKey,
	))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get owned personal skill by key: %w", err)
	}
	return skill, nil
}

func (db *DB) SetUserSkillEnabled(userID, workspaceID, skillID string, enabled bool) error {
	if strings.TrimSpace(workspaceID) == "" {
		_, err := db.Exec(
			`INSERT INTO user_skill_enrollments (id, user_id, skill_id, workspace_id, enabled, updated_at)
			 VALUES ($1, $2, $3, NULL, $4, NOW())
			 ON CONFLICT (user_id, skill_id) WHERE workspace_id IS NULL
			 DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
			"skuse_"+uuid.New().String(),
			userID,
			skillID,
			enabled,
		)
		if err != nil {
			return fmt.Errorf("set user skill enabled: %w", err)
		}
		return nil
	}
	_, err := db.Exec(
		`INSERT INTO user_skill_enrollments (id, user_id, skill_id, workspace_id, enabled, updated_at)
		 VALUES ($1, $2, $3, $4, $5, NOW())
		 ON CONFLICT (user_id, skill_id, workspace_id) WHERE workspace_id IS NOT NULL
		 DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
		"skuse_"+uuid.New().String(),
		userID,
		skillID,
		workspaceID,
		enabled,
	)
	if err != nil {
		return fmt.Errorf("set user skill enabled: %w", err)
	}
	return nil
}

func (db *DB) CreatePersonalSkill(input PersonalSkillInput) (*Skill, *SkillPublication, error) {
	tx, err := db.Begin()
	if err != nil {
		return nil, nil, fmt.Errorf("create personal skill: begin tx: %w", err)
	}
	defer tx.Rollback()

	userID := strings.TrimSpace(input.UserID)
	if userID == "" {
		return nil, nil, fmt.Errorf("create personal skill: user_id required")
	}
	skillKey := normalizeSkillKey(input.SkillKey, input.Title)
	if skillKey == "" {
		skillKey = "skill"
	}
	skillKey, err = ensureUniqueSkillKeyTx(tx, "user", userID, skillKey)
	if err != nil {
		return nil, nil, fmt.Errorf("create personal skill: ensure unique key: %w", err)
	}

	title := sanitizeUTF8String(strings.TrimSpace(input.Title))
	if title == "" {
		title = skillKey
	}
	metadata := sanitizeJSONRawMessage(input.Metadata)
	workspaceID := nullStringFromString(strings.TrimSpace(input.WorkspaceID))
	skillID := "skl_" + uuid.New().String()
	if _, err := tx.Exec(
		`INSERT INTO skills
		 (id, user_id, workspace_id, scope_type, scope_id, skill_key, title, summary, content_markdown, status, current_revision, metadata, created_by, published_at)
		 VALUES ($1, $2, $3, 'user', $2, $4, $5, $6, $7, 'published', 1, $8, $2, NOW())`,
		skillID,
		userID,
		nullStringValue(workspaceID),
		skillKey,
		title,
		sanitizeUTF8String(strings.TrimSpace(input.Summary)),
		sanitizeUTF8String(strings.TrimSpace(input.ContentMarkdown)),
		metadata,
	); err != nil {
		return nil, nil, fmt.Errorf("create personal skill: insert skill: %w", err)
	}

	if _, err := tx.Exec(
		`INSERT INTO skill_revisions
		 (id, skill_id, revision_no, title, summary, content_markdown, change_reason, editor_user_id, metadata)
		 VALUES ($1, $2, 1, $3, $4, $5, 'created by user', $6, $7)`,
		"skrev_"+uuid.New().String(),
		skillID,
		title,
		sanitizeUTF8String(strings.TrimSpace(input.Summary)),
		sanitizeUTF8String(strings.TrimSpace(input.ContentMarkdown)),
		userID,
		metadata,
	); err != nil {
		return nil, nil, fmt.Errorf("create personal skill: insert revision: %w", err)
	}

	pubID := "skpub_" + uuid.New().String()
	if _, err := tx.Exec(
		`INSERT INTO skill_publications
		 (id, skill_id, target_type, target_id, injection_mode, status, published_by, metadata)
		 VALUES ($1, $2, 'user', $3, 'auto', 'active', $3, $4)`,
		pubID,
		skillID,
		userID,
		metadata,
	); err != nil {
		return nil, nil, fmt.Errorf("create personal skill: insert publication: %w", err)
	}

	if workspaceID.Valid {
		if _, err := tx.Exec(
			`INSERT INTO user_skill_enrollments (id, user_id, skill_id, workspace_id, enabled, updated_at)
			 VALUES ($1, $2, $3, $4, $5, NOW())
			 ON CONFLICT (user_id, skill_id, workspace_id) WHERE workspace_id IS NOT NULL
			 DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
			"skuse_"+uuid.New().String(),
			userID,
			skillID,
			workspaceID.String,
			input.Enabled,
		); err != nil {
			return nil, nil, fmt.Errorf("create personal skill: insert workspace enrollment: %w", err)
		}
	} else {
		if _, err := tx.Exec(
			`INSERT INTO user_skill_enrollments (id, user_id, skill_id, workspace_id, enabled, updated_at)
			 VALUES ($1, $2, $3, NULL, $4, NOW())
			 ON CONFLICT (user_id, skill_id) WHERE workspace_id IS NULL
			 DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
			"skuse_"+uuid.New().String(),
			userID,
			skillID,
			input.Enabled,
		); err != nil {
			return nil, nil, fmt.Errorf("create personal skill: insert global enrollment: %w", err)
		}
	}

	skill, err := scanSkill(tx.QueryRow(`SELECT `+skillColumns+` FROM skills WHERE id = $1`, skillID))
	if err != nil {
		return nil, nil, fmt.Errorf("create personal skill: reload skill: %w", err)
	}
	pub, err := scanSkillPublication(tx.QueryRow(`SELECT `+skillPublicationColumns+` FROM skill_publications WHERE id = $1`, pubID))
	if err != nil {
		return nil, nil, fmt.Errorf("create personal skill: reload publication: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, fmt.Errorf("create personal skill: commit: %w", err)
	}
	return skill, pub, nil
}

func (db *DB) UpsertSystemSkill(input SystemSkillInput) (*Skill, *SkillPublication, bool, error) {
	tx, err := db.Begin()
	if err != nil {
		return nil, nil, false, fmt.Errorf("upsert system skill: begin tx: %w", err)
	}
	defer tx.Rollback()

	systemUserID := "system"
	if _, err := tx.Exec(
		`INSERT INTO users (id, email, name, role, status)
		 VALUES ($1, $2, $3, 'admin', 'active')
		 ON CONFLICT (id) DO NOTHING`,
		systemUserID,
		"system@agentserver.local",
		"Agentserver System",
	); err != nil {
		return nil, nil, false, fmt.Errorf("upsert system skill: ensure system user: %w", err)
	}

	skillKey := normalizeSkillKey(input.SkillKey, input.Title)
	if skillKey == "" {
		skillKey = "skill"
	}
	title := sanitizeUTF8String(strings.TrimSpace(input.Title))
	if title == "" {
		title = skillKey
	}
	summary := sanitizeUTF8String(strings.TrimSpace(input.Summary))
	content := sanitizeUTF8String(strings.TrimSpace(input.ContentMarkdown))
	metadata := sanitizeJSONRawMessage(input.Metadata)

	var skillID string
	var currentRevision int
	err = tx.QueryRow(
		`SELECT id, current_revision
		 FROM skills
		 WHERE scope_type = 'system'
		   AND scope_id = 'manual-skills'
		   AND skill_key = $1
		   AND status <> 'deleted'
		 LIMIT 1`,
		skillKey,
	).Scan(&skillID, &currentRevision)
	created := false
	if err == sql.ErrNoRows {
		created = true
		skillID = "skl_" + uuid.New().String()
		currentRevision = 1
		if _, err := tx.Exec(
			`INSERT INTO skills
			 (id, user_id, scope_type, scope_id, skill_key, title, summary, content_markdown, status, current_revision, metadata, published_at)
			 VALUES ($1, $2, 'system', 'manual-skills', $3, $4, $5, $6, 'published', 1, $7, NOW())`,
			skillID,
			systemUserID,
			skillKey,
			title,
			summary,
			content,
			metadata,
		); err != nil {
			return nil, nil, false, fmt.Errorf("upsert system skill: insert skill: %w", err)
		}
	} else if err != nil {
		return nil, nil, false, fmt.Errorf("upsert system skill: find skill: %w", err)
	} else {
		currentRevision++
		if _, err := tx.Exec(
			`UPDATE skills
			 SET title = $2,
			     summary = $3,
			     content_markdown = $4,
			     status = 'published',
			     current_revision = $5,
			     metadata = $6,
			     published_at = COALESCE(published_at, NOW()),
			     updated_at = NOW()
			 WHERE id = $1`,
			skillID,
			title,
			summary,
			content,
			currentRevision,
			metadata,
		); err != nil {
			return nil, nil, false, fmt.Errorf("upsert system skill: update skill: %w", err)
		}
	}

	if _, err := tx.Exec(
		`INSERT INTO skill_revisions
		 (id, skill_id, revision_no, title, summary, content_markdown, change_reason, metadata)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		 ON CONFLICT (skill_id, revision_no) DO NOTHING`,
		"skrev_"+uuid.New().String(),
		skillID,
		currentRevision,
		title,
		summary,
		content,
		"refreshed from manual-skills",
		metadata,
	); err != nil {
		return nil, nil, false, fmt.Errorf("upsert system skill: insert revision: %w", err)
	}

	var pubID string
	err = tx.QueryRow(
		`SELECT id
		 FROM skill_publications
		 WHERE skill_id = $1
		   AND target_type = 'global'
		   AND target_id = ''
		 ORDER BY published_at DESC
		 LIMIT 1`,
		skillID,
	).Scan(&pubID)
	if err == sql.ErrNoRows {
		pubID = "skpub_" + uuid.New().String()
		if _, err := tx.Exec(
			`INSERT INTO skill_publications
			 (id, skill_id, target_type, target_id, injection_mode, status, metadata)
			 VALUES ($1, $2, 'global', '', 'manual', 'active', $3)`,
			pubID,
			skillID,
			metadata,
		); err != nil {
			return nil, nil, false, fmt.Errorf("upsert system skill: insert publication: %w", err)
		}
	} else if err != nil {
		return nil, nil, false, fmt.Errorf("upsert system skill: find publication: %w", err)
	} else if _, err := tx.Exec(
		`UPDATE skill_publications
		 SET injection_mode = 'manual',
		     status = 'active',
		     disabled_at = NULL,
		     metadata = $2
		 WHERE id = $1`,
		pubID,
		metadata,
	); err != nil {
		return nil, nil, false, fmt.Errorf("upsert system skill: update publication: %w", err)
	}

	skill, err := scanSkill(tx.QueryRow(`SELECT `+skillColumns+` FROM skills WHERE id = $1`, skillID))
	if err != nil {
		return nil, nil, false, fmt.Errorf("upsert system skill: reload skill: %w", err)
	}
	pub, err := scanSkillPublication(tx.QueryRow(`SELECT `+skillPublicationColumns+` FROM skill_publications WHERE id = $1`, pubID))
	if err != nil {
		return nil, nil, false, fmt.Errorf("upsert system skill: reload publication: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, nil, false, fmt.Errorf("upsert system skill: commit: %w", err)
	}
	return skill, pub, created, nil
}

func (db *DB) UpdateOwnedPersonalSkill(userID, skillID string, input PersonalSkillInput) (*Skill, error) {
	tx, err := db.Begin()
	if err != nil {
		return nil, fmt.Errorf("update personal skill: begin tx: %w", err)
	}
	defer tx.Rollback()

	skill, err := scanSkill(tx.QueryRow(`SELECT `+skillColumns+` FROM skills WHERE id = $1 FOR UPDATE`, skillID))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("update personal skill: load skill: %w", err)
	}
	if skill.UserID != userID || skill.ScopeType != "user" || skill.ScopeID != userID {
		return nil, nil
	}

	title := sanitizeUTF8String(strings.TrimSpace(input.Title))
	if title == "" {
		title = skill.Title
	}
	summary := sanitizeUTF8String(strings.TrimSpace(input.Summary))
	content := sanitizeUTF8String(strings.TrimSpace(input.ContentMarkdown))
	metadata := sanitizeJSONRawMessage(input.Metadata)
	nextRevision := skill.CurrentRevision + 1

	if _, err := tx.Exec(
		`UPDATE skills
		 SET title = $2, summary = $3, content_markdown = $4, metadata = $5, current_revision = $6, updated_at = NOW()
		 WHERE id = $1`,
		skillID,
		title,
		summary,
		content,
		metadata,
		nextRevision,
	); err != nil {
		return nil, fmt.Errorf("update personal skill: update skill: %w", err)
	}
	if _, err := tx.Exec(
		`INSERT INTO skill_revisions
		 (id, skill_id, revision_no, title, summary, content_markdown, change_reason, editor_user_id, metadata)
		 VALUES ($1, $2, $3, $4, $5, $6, 'edited by user', $7, $8)`,
		"skrev_"+uuid.New().String(),
		skillID,
		nextRevision,
		title,
		summary,
		content,
		userID,
		metadata,
	); err != nil {
		return nil, fmt.Errorf("update personal skill: insert revision: %w", err)
	}

	updated, err := scanSkill(tx.QueryRow(`SELECT `+skillColumns+` FROM skills WHERE id = $1`, skillID))
	if err != nil {
		return nil, fmt.Errorf("update personal skill: reload skill: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("update personal skill: commit: %w", err)
	}
	return updated, nil
}

func (db *DB) DeleteOwnedPersonalSkill(userID, skillID string) (bool, error) {
	res, err := db.Exec(`DELETE FROM skills WHERE id = $1 AND user_id = $2 AND scope_type = 'user' AND scope_id = $2`, skillID, userID)
	if err != nil {
		return false, fmt.Errorf("delete personal skill: %w", err)
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

func (db *DB) PromoteSkillCandidate(candidateID, actorUserID string) (*Skill, error) {
	tx, err := db.Begin()
	if err != nil {
		return nil, fmt.Errorf("promote skill candidate: begin tx: %w", err)
	}
	defer tx.Rollback()

	candidate, err := scanSkillCandidate(tx.QueryRow(
		`SELECT `+skillCandidateColumns+` FROM skill_candidates WHERE id = $1 FOR UPDATE`,
		candidateID,
	))
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("promote skill candidate: load candidate: %w", err)
	}

	if candidate.PromotedSkillID.Valid && strings.TrimSpace(candidate.PromotedSkillID.String) != "" {
		existing, err := scanSkill(tx.QueryRow(`SELECT `+skillColumns+` FROM skills WHERE id = $1`, candidate.PromotedSkillID.String))
		if err == sql.ErrNoRows {
			return nil, nil
		}
		if err != nil {
			return nil, fmt.Errorf("promote skill candidate: load promoted skill: %w", err)
		}
		if err := tx.Commit(); err != nil {
			return nil, fmt.Errorf("promote skill candidate: commit existing skill: %w", err)
		}
		return existing, nil
	}

	scopeType := "user"
	scopeID := candidate.UserID
	if candidate.WorkspaceID.Valid && strings.TrimSpace(candidate.WorkspaceID.String) != "" {
		scopeType = "workspace"
		scopeID = candidate.WorkspaceID.String
	}

	skillID := "skl_" + uuid.New().String()
	skillKey := normalizeSkillKey(candidate.Title, candidate.ID)
	if skillKey == "" {
		skillKey = "skill-" + candidate.ID
	}
	skillKey, err = ensureUniqueSkillKeyTx(tx, scopeType, scopeID, skillKey)
	if err != nil {
		return nil, fmt.Errorf("promote skill candidate: ensure unique skill key: %w", err)
	}

	metadata := sanitizeJSONRawMessage(candidate.Metadata)
	createdBy := nullStringFromString(actorUserID)
	skill := &Skill{
		ID:                skillID,
		UserID:            candidate.UserID,
		WorkspaceID:       candidate.WorkspaceID,
		ScopeType:         scopeType,
		ScopeID:           scopeID,
		SkillKey:          skillKey,
		Title:             candidate.Title,
		Summary:           candidate.Summary,
		ContentMarkdown:   candidate.ContentMarkdown,
		Status:            "draft",
		SourceCandidateID: nullStringFromString(candidate.ID),
		CurrentRevision:   1,
		Metadata:          metadata,
		CreatedBy:         createdBy,
	}

	if _, err := tx.Exec(
		`INSERT INTO skills
		 (id, user_id, workspace_id, scope_type, scope_id, skill_key, title, summary, content_markdown, status, source_candidate_id, current_revision, metadata, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
		skill.ID,
		skill.UserID,
		nullStringValue(skill.WorkspaceID),
		skill.ScopeType,
		skill.ScopeID,
		skill.SkillKey,
		skill.Title,
		skill.Summary,
		skill.ContentMarkdown,
		skill.Status,
		nullStringValue(skill.SourceCandidateID),
		skill.CurrentRevision,
		skill.Metadata,
		nullStringValue(skill.CreatedBy),
	); err != nil {
		return nil, fmt.Errorf("promote skill candidate: insert skill: %w", err)
	}

	revisionID := "skrev_" + uuid.New().String()
	if _, err := tx.Exec(
		`INSERT INTO skill_revisions
		 (id, skill_id, revision_no, title, summary, content_markdown, change_reason, editor_user_id, metadata)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		revisionID,
		skill.ID,
		1,
		skill.Title,
		skill.Summary,
		skill.ContentMarkdown,
		"promoted from skill candidate",
		nullStringValue(createdBy),
		skill.Metadata,
	); err != nil {
		return nil, fmt.Errorf("promote skill candidate: insert skill revision: %w", err)
	}

	if _, err := tx.Exec(
		`UPDATE skill_candidates
		 SET status = 'promoted', promoted_skill_id = $2, updated_at = NOW()
		 WHERE id = $1`,
		candidate.ID,
		skill.ID,
	); err != nil {
		return nil, fmt.Errorf("promote skill candidate: update candidate: %w", err)
	}

	created, err := scanSkill(tx.QueryRow(`SELECT `+skillColumns+` FROM skills WHERE id = $1`, skill.ID))
	if err != nil {
		return nil, fmt.Errorf("promote skill candidate: reload skill: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("promote skill candidate: commit tx: %w", err)
	}
	return created, nil
}

func (db *DB) PublishSkill(skillID, actorUserID, targetType, targetID, injectionMode string, metadata json.RawMessage) (*Skill, *SkillPublication, error) {
	tx, err := db.Begin()
	if err != nil {
		return nil, nil, fmt.Errorf("publish skill: begin tx: %w", err)
	}
	defer tx.Rollback()

	skill, err := scanSkill(tx.QueryRow(`SELECT `+skillColumns+` FROM skills WHERE id = $1 FOR UPDATE`, skillID))
	if err == sql.ErrNoRows {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, fmt.Errorf("publish skill: load skill: %w", err)
	}

	if strings.TrimSpace(targetType) == "" {
		targetType = skill.ScopeType
	}
	if targetType == "global" {
		targetID = ""
	} else if strings.TrimSpace(targetID) == "" {
		targetID = skill.ScopeID
	}
	if strings.TrimSpace(injectionMode) == "" {
		injectionMode = "auto"
	}

	publication := &SkillPublication{
		ID:            "skpub_" + uuid.New().String(),
		SkillID:       skill.ID,
		TargetType:    sanitizeUTF8String(targetType),
		TargetID:      sanitizeUTF8String(targetID),
		InjectionMode: sanitizeUTF8String(injectionMode),
		Status:        "active",
		PublishedBy:   nullStringFromString(actorUserID),
		Metadata:      sanitizeJSONRawMessage(metadata),
	}

	if _, err := tx.Exec(
		`INSERT INTO skill_publications
		 (id, skill_id, target_type, target_id, injection_mode, status, published_by, metadata)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		publication.ID,
		publication.SkillID,
		publication.TargetType,
		publication.TargetID,
		publication.InjectionMode,
		publication.Status,
		nullStringValue(publication.PublishedBy),
		publication.Metadata,
	); err != nil {
		return nil, nil, fmt.Errorf("publish skill: insert publication: %w", err)
	}

	now := time.Now().UTC()
	if _, err := tx.Exec(
		`UPDATE skills
		 SET status = 'published', published_at = $2, updated_at = NOW()
		 WHERE id = $1`,
		skill.ID,
		now,
	); err != nil {
		return nil, nil, fmt.Errorf("publish skill: update skill: %w", err)
	}

	updated, err := scanSkill(tx.QueryRow(`SELECT `+skillColumns+` FROM skills WHERE id = $1`, skill.ID))
	if err != nil {
		return nil, nil, fmt.Errorf("publish skill: reload skill: %w", err)
	}
	createdPub, err := scanSkillPublication(tx.QueryRow(`SELECT `+skillPublicationColumns+` FROM skill_publications WHERE id = $1`, publication.ID))
	if err != nil {
		return nil, nil, fmt.Errorf("publish skill: reload publication: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return nil, nil, fmt.Errorf("publish skill: commit tx: %w", err)
	}
	return updated, createdPub, nil
}

var skillKeySanitizer = regexp.MustCompile(`[^a-z0-9]+`)

func normalizeSkillKey(title, fallback string) string {
	value := strings.TrimSpace(strings.ToLower(title))
	if value == "" {
		value = strings.TrimSpace(strings.ToLower(fallback))
	}
	value = skillKeySanitizer.ReplaceAllString(value, "-")
	value = strings.Trim(value, "-")
	return value
}

func ensureUniqueSkillKeyTx(tx *sql.Tx, scopeType, scopeID, base string) (string, error) {
	base = strings.TrimSpace(base)
	if base == "" {
		base = "skill"
	}
	candidate := base
	for idx := 0; ; idx++ {
		var exists bool
		err := tx.QueryRow(
			`SELECT EXISTS(SELECT 1 FROM skills WHERE scope_type = $1 AND scope_id = $2 AND skill_key = $3)`,
			scopeType,
			scopeID,
			candidate,
		).Scan(&exists)
		if err != nil {
			return "", err
		}
		if !exists {
			return candidate, nil
		}
		candidate = fmt.Sprintf("%s-%d", base, idx+2)
	}
}

func qualifyColumns(alias, columns string) string {
	parts := strings.Split(columns, ",")
	for i, part := range parts {
		parts[i] = alias + "." + strings.TrimSpace(part)
	}
	return strings.Join(parts, ", ")
}
