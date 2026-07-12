# Current Code Map

This document describes the current runtime logic of this repository as of
2026-04-28. It is intended as a recovery map for continuing development after
context loss.

## System Shape

The project is a multi-service AI coding sandbox platform.

Main services:

- `agentserver`: main HTTP API, authentication, workspace/sandbox lifecycle,
  admin UI, task APIs, archive and skill workers.
- `sandboxproxy`: public path router for `/sandbox/...` and `/api/tunnel/...`.
- `sandboxnode`: remote Docker node agent that creates and proxies sandbox
  containers on another machine.
- `llmproxy`: Anthropic/Gemini-compatible model proxy with usage and quota
  storage.
- `agentserver-agent`: local CLI for registering local OpenCode or Claude Code
  sessions with the server.
- `web`: React/Vite management frontend embedded into the main server image.
- `opencodeweb`: embedded OpenCode browser frontend used by `sandboxproxy`.

Default external entrypoint is Caddy:

- `/sandbox` and `/sandbox/*` go to `sandboxproxy:8082`.
- `/api/tunnel` and `/api/tunnel/*` go to `sandboxproxy:8082`.
- `/api/internal/sandbox-nodes` and `/api/internal/sandbox-nodes/*` are
  accepted only from trusted remote node IPs before going to `server:8080`.
- everything else goes to `server:8080`.

## Startup Flow

Main binary:

- `main.go` calls `cmd.Execute()`.
- `cmd/root.go` defines the root Cobra command and version command.
- `cmd/serve.go` registers and runs `agentserver serve`.

`agentserver serve` does the following:

1. Reads PostgreSQL URL from `--db-url` or `DATABASE_URL`.
2. Opens PostgreSQL through `internal/db.Open`, which runs embedded migrations.
3. Loads embedded admin frontend from `web/dist`.
4. Selects sandbox backend:
   - `docker`: `internal/container.Manager`
   - `k8s`: `internal/sandbox.Manager`
5. Creates:
   - `auth.Auth`
   - `sbxstore.Store`
   - workspace drive manager
   - optional OIDC manager
   - optional Hydra OAuth client
   - bridge handler
6. Starts background workers:
   - archive worker
   - skill extraction worker
   - idle watcher
   - agent health monitor
7. Serves `server.Router()` on `:8080`.

Remote node binary:

- `cmd/sandboxnode.go` registers the `agentserver sandboxnode` command.
- It creates a Docker-backed `container.Manager`.
- It starts `internal/nodeagent.Server` on `SANDBOX_NODE_LISTEN_ADDR`.
- It periodically registers and heartbeats to the main server using
  `SANDBOX_SERVER_URL`, `SANDBOX_NODE_ID`, and `SANDBOX_NODE_TOKEN`.

Sandbox proxy binary:

- `cmd/sandboxproxy/main.go` reads config, opens the same agentserver DB,
  loads embedded OpenCode frontend, and serves `sandboxproxy.Router()` on
  `SANDBOXPROXY_LISTEN_ADDR` or `:8082`.

LLM proxy binary:

- `cmd/llmproxy/main.go` loads provider keys and optional database config.
- It serves `/v1/*` for Anthropic, `/v1beta/*` for Gemini, and `/internal/*`
  for agentserver usage/quota queries.

## Main API Router

`internal/server/server.go` defines `Server.Router()`.

Unauthenticated or internal routes include:

- `GET /healthz`
- `POST /internal/validate-proxy-token`
- `GET /internal/workspaces/{id}/modelserver-token`
- `POST /api/agent/register`
- agent discovery/task/mailbox routes authenticated by sandbox proxy token
- auth login/register/check/logout routes
- OIDC callback routes
- sandbox node registration and heartbeat routes

Cookie-authenticated routes include:

- account overview and account-level sandbox creation
- workspace CRUD and member management
- workspace BYOK/modelserver config
- sandbox CRUD, pause, resume, and usage
- workspace agent cards and delegated tasks
- admin APIs for users, quotas, nodes, skills, knowledge, audit, and security

Static frontend serving is the final fallback. Unknown non-API paths serve
`index.html` for the React SPA.

## Sandbox Creation Flow

Entry points:

- `POST /api/workspaces/{wid}/sandboxes`
- `POST /api/account/opencode-sandboxes`

Core implementation:

- `handleCreateSandbox`
- `handleCreateAccountOpencodeSandbox`
- `handleCreateSandboxForWorkspace`

Creation sequence:

1. Resolve current user from auth cookie.
2. Check workspace role or ensure the user's default workspace.
3. Check sandbox count quota.
4. Resolve effective workspace defaults:
   - max sandbox CPU
   - max sandbox memory
   - max idle timeout
5. Validate requested CPU, memory, and idle timeout.
6. Check workspace total resource budget.
7. Load workspace and namespace.
8. Ensure workspace drive through `DriveManager`.
9. Resolve workspace LLM config:
   - modelserver connection has priority
   - BYOK has second priority
   - platform default is fallback
10. Generate credentials:
   - `opencode_token` for OpenCode Basic Auth
   - `openclaw_token` for OpenClaw
   - `proxy_token` for LLM proxy and agent-facing APIs
   - `nanoclaw_bridge_secret` for NanoClaw
11. Select a sandbox node with `scheduler.SelectNode`.
12. Create the sandbox DB row with status `creating`.
13. Store selected node and runtime port.
14. Start the runtime asynchronously:
   - remote node: `nodeclient.Client.CreateSandbox`
   - local node: `ProcessManager.StartContainerWithIP` or `StartContainer`
15. Update DB with runtime host/IP and runtime port.
16. Sync published skills into the sandbox.
17. Set sandbox status to `running`.
18. Record activity logs.

Important consequence: a successful HTTP `201` means the DB row was created.
The runtime start happens in a goroutine, so later polling must confirm that the
sandbox status becomes `running` and that the runtime endpoint is reachable.

## Scheduler and Nodes

`internal/scheduler/scheduler.go` selects an online node.

Node selection rules:

- node status must be `online`
- if a node has an `internal_url`, heartbeat must be fresh
- requested CPU and memory must fit available capacity
- the lowest CPU+memory usage score wins

The `sandbox_nodes` table stores:

- node ID and display name
- status
- base/internal URLs
- capacity and used resources
- last heartbeat
- metadata, including node token

`nodeclient.NewFromSandboxNode` extracts the node token from metadata keys:

- `token`
- `node_token`
- `sandbox_node_token`

For management calls, `nodeclient` sends:

```text
Authorization: Bearer <node-token>
```

For browser/runtime proxy calls through `sandboxproxy`, the node token must use:

```text
X-Sandbox-Node-Token: <node-token>
```

This avoids clobbering `Authorization`, which OpenCode uses for Basic Auth.

## Remote Sandbox Node

`internal/nodeagent/server.go` exposes:

- `GET /healthz`
- `GET /v1/node`
- `POST /v1/sandboxes`
- `GET /v1/sandboxes/{id}`
- `DELETE /v1/sandboxes/{id}`
- `POST /v1/sandboxes/{id}/start`
- `POST /v1/sandboxes/{id}/stop`
- `POST /v1/sandboxes/{id}/exec`
- `/v1/sandboxes/{id}/proxy/{port}/*`

Authentication:

- If `SANDBOX_NODE_TOKEN` is empty, node API auth is disabled.
- Otherwise, auth now prefers `X-Sandbox-Node-Token`.
- If that header is absent, it falls back to `Authorization: Bearer ...`.
- Other `Authorization` schemes, such as OpenCode `Basic`, must be preserved
  and forwarded to the runtime service.

The proxy endpoint:

1. Looks up the Docker container for the sandbox ID.
2. Finds its Docker network IP.
3. Proxies to `http://<container-ip>:<port>/<remainder>`.
4. Removes `X-Sandbox-Node-Token` before forwarding.
5. Preserves `Authorization`, so OpenCode can receive Basic Auth.

## Container Runtime

Docker implementation lives in `internal/container/manager.go`.

Container names:

```text
cli-sandbox-<sandbox-id>
```

Important labels:

```text
managed-by=agentserver
```

OpenCode container behavior:

- `OPENCODE_SERVER_PASSWORD=<opencode_token>`
- `OPENCODE_CONFIG_CONTENT` is generated from proxy/BYOK/model config.
- XDG config/data/state/cache are moved onto the workspace drive for
  user-scoped persistence.
- OpenCode starts with:

```text
opencode serve --hostname 0.0.0.0 --port 4096
```

OpenClaw and Claude Code use different runtime ports and config injection.

Runtime ports:

- `opencode`: `4096`
- `openclaw`: `18789`
- `claudecode`: `7681`
- `nanoclaw`: `3002`

## OpenCode Browser Access Flow

User-visible URL shape:

```text
http://<host>/sandbox/<short-id-or-uuid>/auth?token=<main-auth-token>
```

Flow:

1. Caddy routes `/sandbox/...` to `sandboxproxy`.
2. `sandboxproxy.parseSandboxRoutePath` extracts:
   - sandbox ID or short ID
   - route kind
   - preview port if applicable
   - remainder path
3. `/auth?token=...` validates the main site auth token.
4. `sandboxproxy` checks workspace membership.
5. It sets a sandbox-scoped cookie:

```text
oc-token-<sandbox-id>
Path=/sandbox/<sandbox-id>/
```

6. It redirects to the default OpenCode session path under `/sandbox/<id>/...`.
7. Static OpenCode frontend files are served from embedded `opencodeweb/dist`.
8. Known API paths such as `/global`, `/session`, `/project`, `/file`, etc.
   are proxied to the runtime.
9. For remote nodes, `sandboxproxy` builds a node proxy target:

```text
http://<node-internal-url>/v1/sandboxes/<sandbox-id>/proxy/4096
```

10. It sends node auth in `X-Sandbox-Node-Token`.
11. It injects OpenCode Basic Auth in `Authorization`.
12. The remote node forwards to the actual container and preserves
    `Authorization`.

The important invariant:

```text
X-Sandbox-Node-Token authenticates sandboxnode.
Authorization authenticates the runtime application behind sandboxnode.
```

Breaking this invariant causes OpenCode to show "unable to connect to server"
and logs show `/global/health` or `/global/event` returning `401`.

## Port Preview Flow

Preview URL shape:

```text
/sandbox/<sandbox-id>/preview/<port>/
```

Flow:

1. `sandboxproxy` parses route kind `preview`.
2. It rewrites the request to internal `/preview/<port>/<remainder>`.
3. `handlePreviewProxy` builds a proxy to either:
   - remote node proxy endpoint
   - local container/pod IP
4. Response HTML, JS, and CSS may be rewritten so localhost links and absolute
   paths continue to work behind `/sandbox/<id>/preview/<port>/`.

## Frontend Flow

Main files:

- `web/src/App.tsx`
- `web/src/lib/api.ts`
- `web/src/components/SandboxList.tsx`
- `web/src/components/SandboxDetail.tsx`
- admin panels under `web/src/components/*Admin*`

App startup:

1. `checkAuth()` calls `/api/auth/check`.
2. If authenticated:
   - load workspaces
   - load current user
   - derive selected workspace from `/w/:workspaceId`
3. Workspace route shows sandbox list and selected sandbox detail.
4. Sandbox create/pause/resume/delete call REST APIs from `web/src/lib/api.ts`.
5. OAuth device/login/consent routes preserve pending challenge state in
   session storage.

The frontend assumes the backend returns fully usable sandbox URLs. If a
sandbox says `running` but OpenCode API auth fails, the visible symptom appears
inside the embedded OpenCode app, not in the React admin shell.

## Database Areas

Migration files live under `internal/db/migrations`.

Core tables:

- `users`
- `user_credentials`
- `auth_tokens`
- `oidc_identities`
- `workspaces`
- `workspace_members`
- `workspace_volumes`
- `sandboxes`
- `sandbox_nodes`
- `workspace_quotas`
- `system_settings`

Agent and collaboration tables:

- `agent_cards`
- `agent_tasks`
- `agent_mailbox`
- `agent_interactions`
- `agent_sessions`

Knowledge and skills tables:

- `session_archives`
- `student_memories`
- `skill_candidates`
- `skills`
- `skill_publications`
- `external_skill_sources`
- `archive_jobs`

Audit and activity tables:

- `user_audit_logs`
- `user_activity_logs`
- `sandbox_security_events`

## Background Workers

Idle watcher:

- File: `internal/sbxstore/idlewatcher.go`
- Runs every minute.
- Finds idle running sandboxes.
- Skips local sandboxes.
- Runs pre-pause archive hook.
- Sets status `pausing`, pauses runtime, clears IP, then sets `paused`.

Archive worker:

- File: `internal/server/archive_jobs.go`
- Claims pending `archive` jobs.
- Calls `ArchiveSandboxMemory`.
- Enqueues skill extraction after archive completion.

Skill worker:

- File: `internal/server/skill_jobs.go`
- Claims pending `skill_extract` jobs.
- Builds candidate skills from recent archives and teaching memory.
- Uses OpenCode generation when possible; otherwise falls back to templates.

Agent health monitor:

- Watches registered/local agents and updates health state.

## Important Environment Variables

Main server:

- `DATABASE_URL`
- `LLMPROXY_URL`
- `IMBRIDGE_URL`
- `AGENT_IMAGE`
- `BASE_DOMAIN`
- `BRIDGE_JWT_SECRET`
- `PASSWORD_AUTH_ENABLED`
- `MANUAL_SKILLS_DIR`
- `OIDC_REDIRECT_BASE_URL`
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `OIDC_ISSUER_URL`
- `OIDC_CLIENT_ID`
- `OIDC_CLIENT_SECRET`
- `HYDRA_ADMIN_URL`
- `HYDRA_PUBLIC_URL`

Sandbox node:

- `SANDBOX_NODE_ID`
- `SANDBOX_NODE_TOKEN`
- `SANDBOX_NODE_LISTEN_ADDR`
- `SANDBOX_SERVER_URL`
- `SANDBOX_NODE_INTERNAL_URL`
- `SANDBOX_NODE_HEARTBEAT_INTERVAL`
- `SANDBOX_NODE_CAPACITY_CPU`
- `SANDBOX_NODE_CAPACITY_MEMORY`
- `AGENT_IMAGE`
- `AGENT_NETWORK_MODE`

For the current remote production node (`node-3` on `175.27.234.153`), the
scheduler capacity is locked in the database at `8000` CPU millicores and
`17179869184` bytes of memory. The remote container should be started with the
same values so `/healthz` matches scheduler state.

Sandbox proxy:

- `DATABASE_URL`
- `SANDBOXPROXY_LISTEN_ADDR`
- optional OpenCode asset domain settings

LLM proxy:

- `LLMPROXY_LISTEN_ADDR`
- `LLMPROXY_DATABASE_URL`
- `LLMPROXY_AGENTSERVER_URL`
- `ANTHROPIC_API_KEY`
- `ANTHROPIC_AUTH_TOKEN`
- `ANTHROPIC_BASE_URL`
- `GEMINI_API_KEY`

## Current Known Operational Risks

Remote node version drift:

- The main server may have new code while a remote `sandboxnode` still runs an
  old image.
- Symptom: node `/healthz` works, sandbox query works, but runtime proxy fails.
- Fix direction: include version/build info in `/healthz` and admin node list.

Header ownership conflict:

- Node auth and runtime app auth share the same HTTP request.
- Node auth must use `X-Sandbox-Node-Token` on proxied runtime requests.
- Runtime app auth may use `Authorization`.

Asynchronous sandbox creation:

- Create API returns before runtime is fully ready.
- UI and diagnostics must distinguish DB-created, container-running, and
  application-ready states.

Docker socket privilege:

- Main server and nodes with `/var/run/docker.sock` effectively have host-level
  control.
- Production needs token discipline, network restrictions, and audit logs.

Git/worktree hygiene:

- The current workspace has many modified and untracked files.
- Development should proceed in small commits by area to avoid losing the
  ability to reason about changes.

## Debug Checklist: OpenCode Cannot Connect

Use this when the browser says OpenCode cannot connect to the server.

1. Check main services:

```bash
docker compose ps
docker compose logs --tail=200 sandboxproxy
docker compose logs --tail=200 server
```

2. Check sandbox DB row:

```sql
select id, short_id, type, status, node_id, runtime_host, runtime_port,
       left(opencode_token, 8) as oc_token
from sandboxes
order by created_at desc
limit 10;
```

3. Check node health:

```bash
curl -i http://<node-host>:8090/healthz
```

4. Check node can see the sandbox:

```bash
curl -i \
  -H 'X-Sandbox-Node-Token: <node-token>' \
  http://<node-host>:8090/v1/sandboxes/<sandbox-id>
```

5. Check runtime proxy with both auth layers:

```bash
curl -i \
  -H 'X-Sandbox-Node-Token: <node-token>' \
  -H 'Authorization: Basic <base64("opencode:<opencode_token>")>' \
  http://<node-host>:8090/v1/sandboxes/<sandbox-id>/proxy/4096/global/health
```

Interpretation:

- `401 unauthorized` in lowercase usually means sandboxnode rejected the
  request.
- `Www-Authenticate: Basic` with body `Unauthorized` usually means OpenCode
  rejected Basic Auth.
- `502` means node or container proxying failed.
- timeout means network/security group/firewall or process availability.

## Recommended Next Development Steps

1. Add build/version metadata to all service binaries and expose it through:
   - `GET /healthz`
   - admin node list
   - sandbox node health check
2. Add a dedicated runbook:
   - `docs/runbooks/sandboxnode-opencode-401.md`
3. Add a repeatable deploy script:
   - `scripts/deploy-sandboxnode.sh`
4. Add admin diagnostics for each sandbox:
   - DB status
   - node heartbeat
   - node sandbox lookup
   - runtime port probe
   - OpenCode Basic Auth probe
5. Clean git status into small commits by module.
6. Add CI or Docker-based test commands for:
   - `internal/nodeagent`
   - `internal/sandboxproxy`
   - scheduler
   - server sandbox lifecycle handlers
