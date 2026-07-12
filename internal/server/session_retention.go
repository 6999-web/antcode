package server

import (
	"context"
	"log"
	"os"
	"strconv"
	"strings"
	"time"
)

const defaultRawTranscriptRetention = 5 * 24 * time.Hour

type SessionRetentionWorker struct {
	server    *Server
	interval  time.Duration
	retention time.Duration
	stop      chan struct{}
}

func NewSessionRetentionWorker(server *Server, interval time.Duration, retention time.Duration) *SessionRetentionWorker {
	if interval <= 0 {
		interval = 6 * time.Hour
	}
	if retention <= 0 {
		retention = rawTranscriptRetentionFromEnv()
	}
	return &SessionRetentionWorker{
		server:    server,
		interval:  interval,
		retention: retention,
		stop:      make(chan struct{}),
	}
}

func (w *SessionRetentionWorker) Start() {
	go w.loop()
}

func (w *SessionRetentionWorker) Stop() {
	close(w.stop)
}

func (w *SessionRetentionWorker) loop() {
	timer := time.NewTimer(time.Minute)
	defer timer.Stop()

	for {
		select {
		case <-w.stop:
			return
		case <-timer.C:
			w.runOnce()
			timer.Reset(w.interval)
		}
	}
}

func (w *SessionRetentionWorker) runOnce() {
	if w == nil || w.server == nil || w.server.DB == nil {
		return
	}

	items, err := w.server.DB.ListExpiredRawTranscripts(w.retention, 100)
	if err != nil {
		log.Printf("session retention: list expired raw transcripts failed: %v", err)
		return
	}
	if len(items) == 0 {
		return
	}

	retentionDays := int(w.retention.Hours() / 24)
	if retentionDays <= 0 {
		retentionDays = 5
	}
	for _, item := range items {
		note := "raw transcript path removed after retention window; summaries, memory and skills retained"
		if strings.TrimSpace(item.RawPath) != "" && item.SandboxID.Valid && strings.TrimSpace(item.SandboxID.String) != "" {
			if err := w.server.deleteSandboxFileIfAvailable(item.SandboxID.String, item.RawPath); err != nil {
				note = "raw transcript path removed after retention window; file delete skipped: " + err.Error()
				log.Printf("session retention: raw transcript file cleanup skipped for archive %s: %v", item.ArchiveID, err)
			}
		}
		if err := w.server.DB.MarkRawTranscriptPurged(item.ArchiveID, retentionDays, note); err != nil {
			log.Printf("session retention: failed to mark archive %s purged: %v", item.ArchiveID, err)
		}
	}
}

func (s *Server) deleteSandboxFileIfAvailable(sandboxID string, target string) error {
	execMgr, ok := s.ProcessManager.(sandboxExecSimple)
	if !ok {
		return nil
	}
	target = strings.TrimSpace(target)
	if target == "" {
		return nil
	}
	script := "rm -f " + shellQuote(target)
	_, err := execMgr.ExecSimple(context.Background(), sandboxID, []string{"sh", "-lc", script})
	return err
}

func rawTranscriptRetentionFromEnv() time.Duration {
	raw := strings.TrimSpace(os.Getenv("RAW_TRANSCRIPT_RETENTION_DAYS"))
	if raw == "" {
		return defaultRawTranscriptRetention
	}
	days, err := strconv.Atoi(raw)
	if err != nil || days <= 0 {
		log.Printf("invalid RAW_TRANSCRIPT_RETENTION_DAYS=%q, using 5 days", raw)
		return defaultRawTranscriptRetention
	}
	return time.Duration(days) * 24 * time.Hour
}
