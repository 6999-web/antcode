package server

import (
	"errors"
	"testing"
	"time"

	dbpkg "github.com/agentserver/agentserver/internal/db"
)

func TestShouldRetryArchiveJob(t *testing.T) {
	tests := []struct {
		name        string
		job         *dbpkg.ArchiveJob
		err         error
		maxAttempts int
		want        bool
	}{
		{
			name:        "retry transient archivable state error",
			job:         &dbpkg.ArchiveJob{AttemptCount: 1},
			err:         errors.New("archive job ajob_1 sandbox sbx_1 is not in an archivable state"),
			maxAttempts: 3,
			want:        true,
		},
		{
			name:        "do not retry missing sandbox id",
			job:         &dbpkg.ArchiveJob{AttemptCount: 1},
			err:         errors.New("archive job ajob_1 missing sandbox id"),
			maxAttempts: 3,
			want:        false,
		},
		{
			name:        "do not retry sandbox not found",
			job:         &dbpkg.ArchiveJob{AttemptCount: 1},
			err:         errors.New("archive job ajob_1 sandbox sbx_1 not found"),
			maxAttempts: 3,
			want:        false,
		},
		{
			name:        "stop retrying at max attempts",
			job:         &dbpkg.ArchiveJob{AttemptCount: 3},
			err:         errors.New("temporary network failure"),
			maxAttempts: 3,
			want:        false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := shouldRetryArchiveJob(tt.job, tt.err, tt.maxAttempts)
			if got != tt.want {
				t.Fatalf("shouldRetryArchiveJob() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestArchiveJobRetryAt(t *testing.T) {
	start := time.Now()
	retry1 := archiveJobRetryAt(1)
	retry2 := archiveJobRetryAt(2)
	retry3 := archiveJobRetryAt(3)

	if retry1.Before(start.Add(4*time.Second)) || retry1.After(start.Add(6*time.Second)) {
		t.Fatalf("attempt 1 backoff out of range: %s", retry1.Sub(start))
	}
	if retry2.Before(start.Add(9*time.Second)) || retry2.After(start.Add(11*time.Second)) {
		t.Fatalf("attempt 2 backoff out of range: %s", retry2.Sub(start))
	}
	if retry3.Before(start.Add(19*time.Second)) || retry3.After(start.Add(21*time.Second)) {
		t.Fatalf("attempt 3 backoff out of range: %s", retry3.Sub(start))
	}
}
