package main

import (
	"context"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/agentserver/agentserver/internal/auth"
	"github.com/agentserver/agentserver/internal/db"
	"github.com/agentserver/agentserver/internal/sandboxproxy"
	"github.com/agentserver/agentserver/internal/sbxstore"
	"github.com/agentserver/agentserver/internal/tunnel"
	"github.com/agentserver/agentserver/opencodeweb"
)

func main() {
	cfg := sandboxproxy.LoadConfigFromEnv()

	if cfg.DatabaseURL == "" {
		log.Fatal("DATABASE_URL is required")
	}

	// Retry the database connection during startup so sandboxproxy does not
	// exit permanently just because PostgreSQL is still warming up.
	database, err := openDatabaseWithRetry(cfg.DatabaseURL, 30, time.Second)
	if err != nil {
		log.Fatalf("Database connection failed: %v", err)
	}
	defer database.Close()
	log.Println("Connected to PostgreSQL")

	opcodeStaticFS, selectedWebUI := loadOpencodeStaticFS(cfg.OpencodeWebUI)
	if opcodeStaticFS == nil && selectedWebUI == "pk-container" {
		log.Printf("Using sandbox-hosted opencode web UI: pk")
	} else if opcodeStaticFS == nil {
		log.Printf("Warning: embedded opencode static files not available")
	} else {
		log.Printf("Using embedded opencode web UI: %s", selectedWebUI)
	}

	authSvc := auth.New(database)
	sandboxStore := sbxstore.NewStore(database)
	tunnelReg := tunnel.NewRegistry()

	srv := sandboxproxy.New(cfg, authSvc, database, sandboxStore, tunnelReg, opcodeStaticFS)

	httpServer := &http.Server{
		Addr:    cfg.ListenAddr,
		Handler: srv.Router(),
	}

	// Graceful shutdown on SIGTERM/SIGINT.
	go func() {
		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, syscall.SIGTERM, syscall.SIGINT)
		sig := <-sigCh
		log.Printf("Received %v, shutting down...", sig)
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(ctx); err != nil {
			log.Printf("Shutdown error: %v", err)
		}
	}()

	log.Printf("Starting sandbox-proxy on %s", cfg.ListenAddr)
	if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
}

func loadOpencodeStaticFS(preferred string) (fs.FS, string) {
	candidates := []struct {
		name string
		dir  string
	}{
		{name: "official", dir: "dist"},
	}

	switch strings.ToLower(strings.TrimSpace(preferred)) {
	case "pk", "prefixable", "pk-opencode":
		return nil, "pk-container"
	case "", "official":
	default:
		log.Printf("Warning: unknown OPENCODE_WEBUI=%q, falling back to official", preferred)
	}

	for _, candidate := range candidates {
		sub, err := fs.Sub(opencodeweb.StaticFS, candidate.dir)
		if err != nil {
			continue
		}
		if _, err := fs.Stat(sub, "index.html"); err != nil {
			continue
		}
		return sub, candidate.name
	}
	return nil, ""
}

func openDatabaseWithRetry(databaseURL string, attempts int, delay time.Duration) (*db.DB, error) {
	if attempts < 1 {
		attempts = 1
	}
	var lastErr error
	for attempt := 1; attempt <= attempts; attempt++ {
		database, err := db.Open(databaseURL)
		if err == nil {
			return database, nil
		}
		lastErr = err
		if attempt == attempts {
			break
		}
		log.Printf("sandboxproxy: database not ready (attempt %d/%d): %v", attempt, attempts, err)
		time.Sleep(delay)
	}
	return nil, fmt.Errorf("after %d attempts: %w", attempts, lastErr)
}
