.PHONY: dev dev-deps dev-deps-down dev-server dev-sandboxproxy dev-llmproxy dev-web dev-opencode-ui dev-local build clean frontend backend agent agent-all llmproxy docker docker-agent docker-llmproxy docker-openclaw docker-all

# Development: run frontend dev server + Go backend
dev:
	@echo "Use one of:"
	@echo "  make dev-local        # postgres in Docker, Go services + web locally"
	@echo "  make dev-deps         # only start local PostgreSQL"
	@echo "  make dev-server       # local agentserver API"
	@echo "  make dev-web          # local admin web Vite server"
	@echo "  make dev-opencode-ui  # standalone OpenCode UI dev server"

dev-deps:
	./scripts/dev-deps.sh

dev-deps-down:
	bash -lc 'source scripts/dev-env.sh && docker compose -f docker-compose.dev.yml --env-file "$$ANTCODE_DEV_ENV_FILE" down'

dev-server:
	./scripts/dev-server.sh

dev-sandboxproxy:
	./scripts/dev-sandboxproxy.sh

dev-llmproxy:
	./scripts/dev-llmproxy.sh

dev-web:
	./scripts/dev-web.sh

dev-opencode-ui:
	./scripts/dev-opencode-ui.sh

dev-local:
	./scripts/dev-local.sh

# Build frontend then Go binary
build: frontend backend

frontend:
	cd web && pnpm install && pnpm build

backend:
	go build -o bin/agentserver .

agent:
	CGO_ENABLED=0 go build -o bin/agentserver-agent ./cmd/agentserver-agent

llmproxy:
	CGO_ENABLED=0 go build -o bin/llmproxy ./cmd/llmproxy

agent-all:
	GOOS=linux   GOARCH=amd64 CGO_ENABLED=0 go build -o bin/agentserver-linux-amd64        ./cmd/agentserver-agent
	GOOS=linux   GOARCH=arm64 CGO_ENABLED=0 go build -o bin/agentserver-linux-arm64        ./cmd/agentserver-agent
	GOOS=darwin  GOARCH=amd64 CGO_ENABLED=0 go build -o bin/agentserver-darwin-amd64       ./cmd/agentserver-agent
	GOOS=darwin  GOARCH=arm64 CGO_ENABLED=0 go build -o bin/agentserver-darwin-arm64       ./cmd/agentserver-agent
	GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -o bin/agentserver-windows-amd64.exe  ./cmd/agentserver-agent

clean:
	rm -rf bin/ web/dist/

docker:
	docker build -t agentserver .

docker-agent:
	docker build -f Dockerfile.opencode -t agentserver-agent:latest .

docker-llmproxy:
	docker build -f Dockerfile.llmproxy -t llmproxy:latest .

docker-openclaw:
	docker build -f Dockerfile.openclaw -t openclaw-agent:latest .

docker-all: docker docker-agent docker-llmproxy
