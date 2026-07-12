# Docker Production Layout

This deployment should stay Docker-first: the host keeps configuration, source, and persistent data; containers run the services and build/runtime dependencies stay inside images.

## Runtime Services

- `caddy`: public ingress on `80/443`; proxies app and sandbox routes.
- `server`: Go backend for users, workspaces, sandboxes, admin, skills, and API routes; bound to `127.0.0.1:8080`.
- `llmproxy`: model proxy, usage accounting, and quota APIs; bound to `127.0.0.1:8081`.
- `sandboxproxy`: proxies sandbox browser/tunnel traffic inside the Docker network.
- `sandboxnode`: local scheduler node that creates agent containers through Docker.
- `postgres`: shared PostgreSQL instance; bound to `127.0.0.1:5432`.

Run the stack with:

```sh
docker compose -f docker-compose.yml -f docker-compose.pk-runtime.yml up -d
```

## Frontend Assets

- `web/`: admin/main frontend source. Production uses `web/dist` baked into the server image, not host `node_modules`.
- `opencode/`: upstream opencode source used when rebuilding embedded opencode assets.
- `course/pk-opencode-webui/app-prefixable/dist`: PK opencode UI assets used by the course agent image and optional dev mount.

Keep `node_modules` off the production host unless actively developing there.

## Backend and Data

- Go backend code lives under `cmd/` and `internal/`.
- Main database migrations live under `internal/db/migrations/`.
- LLM proxy migrations live under `internal/llmproxy/migrations/`.
- Persistent host data:
  - Docker volume `antcode_pgdata` for PostgreSQL.
  - `.local/user-skills` for installed user skill packages.
  - `.local/releases` for system release artifacts.
  - `.local/caddy` for Caddy state and certificates.
  - `manual-skills` for manually installed skills.

## Production Slimming

After a build or local development session, remove host-only development files:

```sh
scripts/prod-slim.sh
```

This removes `web/node_modules`, PK UI `node_modules`, `opencode-bin`, and `.pnpm-store`. It does not remove source, Docker images, PostgreSQL data, current sandbox volumes, or built frontend `dist` assets.

## Health Checks

```sh
docker compose -f docker-compose.yml -f docker-compose.pk-runtime.yml ps
curl -i http://127.0.0.1:8080/healthz
curl -sS http://127.0.0.1/ | head -12
docker system df
df -h
```

Only `caddy` should be public by default. Internal service ports should stay bound to `127.0.0.1` unless remote sandbox nodes explicitly need direct access.
