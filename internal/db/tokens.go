package db

import (
	"database/sql"
	"fmt"
	"time"
)

func (db *DB) CreateToken(token, userID string, expiresAt time.Time) error {
	_, err := db.Exec(
		"INSERT INTO auth_tokens (token, user_id, expires_at) VALUES ($1, $2, $3)",
		token, userID, expiresAt,
	)
	if err != nil {
		return fmt.Errorf("create token: %w", err)
	}
	return nil
}

func (db *DB) ValidateToken(token string) (string, error) {
	var userID string
	err := db.QueryRow(
		`SELECT auth_tokens.user_id
		 FROM auth_tokens
		 JOIN users ON users.id = auth_tokens.user_id
		 WHERE auth_tokens.token = $1
		   AND auth_tokens.expires_at > NOW()
		   AND users.status = 'active'`,
		token,
	).Scan(&userID)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("validate token: %w", err)
	}
	return userID, nil
}

func (db *DB) DeleteExpiredTokens() error {
	_, err := db.Exec("DELETE FROM auth_tokens WHERE expires_at < NOW()")
	if err != nil {
		return fmt.Errorf("delete expired tokens: %w", err)
	}
	return nil
}

