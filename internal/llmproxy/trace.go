package llmproxy

import "github.com/google/uuid"

const (
	requestIDPrefix       = "ar-"
	geminiRequestIDPrefix = "gr-"
)

// GenerateRequestID creates a new request ID with the "ar-" prefix.
func GenerateRequestID() string {
	return requestIDPrefix + uuid.New().String()
}

// GenerateGeminiRequestID creates a new request ID with the "gr-" prefix.
func GenerateGeminiRequestID() string {
	return geminiRequestIDPrefix + uuid.New().String()
}
