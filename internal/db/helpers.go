package db

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"strings"
	"time"
)

func nullStringValue(value sql.NullString) interface{} {
	if !value.Valid {
		return nil
	}
	return value.String
}

func nullTimeValue(value sql.NullTime) interface{} {
	if !value.Valid {
		return nil
	}
	return value.Time
}

func defaultString(value, fallback string) string {
	if value != "" {
		return value
	}
	return fallback
}

func nullStringFromString(value string) sql.NullString {
	if value == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: value, Valid: true}
}

func nullTimeFromTime(value time.Time) sql.NullTime {
	if value.IsZero() {
		return sql.NullTime{}
	}
	return sql.NullTime{Time: value, Valid: true}
}

func sanitizeUTF8String(value string) string {
	if value == "" {
		return ""
	}
	return strings.ToValidUTF8(value, "\uFFFD")
}

func sanitizeJSONRawMessage(value json.RawMessage) json.RawMessage {
	if len(value) == 0 {
		return json.RawMessage("{}")
	}
	clean := bytes.ToValidUTF8(value, []byte("\uFFFD"))
	if json.Valid(clean) {
		return json.RawMessage(clean)
	}
	return json.RawMessage("{}")
}
