# OpenCode Workspace Operations

This document records the single-machine OpenCode workspace contract and the
daily checks used before moving to multi-server scheduling.

## Directory Contract

OpenCode sandboxes use these paths:

```text
Project code:
/home/agent/projects/workspace

Workspace drive:
/home/agent/.workspace-drive

AgentServer user data:
/home/agent/.workspace-drive/.agentserver/users/<user-id>

OpenCode data:
/home/agent/.workspace-drive/.agentserver/users/<user-id>/data/opencode

OpenCode skills:
/home/agent/.workspace-drive/.agentserver/users/<user-id>/config/opencode/skills
```

Only `/home/agent/projects/workspace` should be treated as project source for
OpenCode review and change tracking.

The following must not be part of code review:

```text
.agentserver
.workspace-drive
skills
opencode db/state/cache/logs
node_modules
venv/.venv
dist/build/.next/coverage
```

## Expected Sandbox State

For a healthy OpenCode sandbox:

```bash
readlink -f /proc/1/cwd
# /home/agent/projects/workspace

git -C /home/agent/projects/workspace rev-parse --show-toplevel
# /home/agent/projects/workspace

test ! -d /home/agent/projects/.git
```

If `/home/agent/projects/.git` exists, OpenCode can detect the parent directory
as the project root and session diff can stay empty.

## Daily Check

List current OpenCode sandboxes and managed containers:

```bash
scripts/check-opencode-workspace.sh
```

Check one sandbox:

```bash
scripts/check-opencode-workspace.sh <short-id>
scripts/check-opencode-workspace.sh <sandbox-id>
scripts/check-opencode-workspace.sh cli-sandbox-<sandbox-id>
```

The check verifies:

- OpenCode process cwd
- workspace git root
- absence of parent `.git`
- current workspace git status
- visible `session_diff` files

## Cleanup

The cleanup script is dry-run by default:

```bash
scripts/cleanup-sandbox.sh <short-id>
```

Actually delete a sandbox and its workspace data:

```bash
scripts/cleanup-sandbox.sh <short-id> --yes
```

By default it temporarily stops `server` and `sandboxproxy`, deletes the Docker
container, removes related DB rows, removes Docker volumes, then starts services
again.

Keep services running only when you know no worker or proxy request can touch
the sandbox during cleanup:

```bash
scripts/cleanup-sandbox.sh <short-id> --yes --keep-services
```

## Rebuild Flow

After changing workspace startup or persistence logic:

```bash
docker compose build server
docker compose up -d server sandboxproxy
```

Existing sandbox containers keep their old startup state. Delete and recreate
them before validating workspace behavior.

## Validation Flow

1. Create a fresh OpenCode sandbox.
2. Run `scripts/check-opencode-workspace.sh <short-id>`.
3. Ask OpenCode to create or edit a file under `workspace`.
4. Open the Review tab and the Changes file tree.
5. Confirm `/session/<id>/diff` is no longer `[]` for sessions that changed files.
