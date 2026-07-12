# Runbook: OpenCode Behind Sandbox Node Returns 401

Use this runbook when the OpenCode browser UI loads but shows an error similar
to:

```text
Unable to connect to server
Is a server running at http://<host>/sandbox/<id>?
```

The common failure pattern is:

- `/sandbox/<id>/auth?token=...` returns `302`
- OpenCode JS/CSS files return `200`
- `/sandbox/<id>/global/health` returns `401`
- `/sandbox/<id>/global/event` returns `401`

## What This Usually Means

There are two authentication layers on runtime proxy requests:

- `X-Sandbox-Node-Token` authenticates the remote `sandboxnode`.
- `Authorization: Basic ...` authenticates OpenCode inside the sandbox.

The remote `sandboxnode` must accept the node token from
`X-Sandbox-Node-Token` while preserving the `Authorization` header for OpenCode.

If `sandboxnode` tries to authenticate itself from `Authorization` first, it
will see OpenCode's Basic Auth header and reject the request before it reaches
the container.

## Quick Diagnosis

Set variables:

```bash
NODE_URL="http://<node-ip>:8090"
NODE_TOKEN="<sandbox-node-token>"
SANDBOX_ID="<sandbox-id>"
OPENCODE_TOKEN="<opencode-token>"
```

Build the OpenCode Basic Auth header:

```bash
OPENCODE_BASIC="$(printf 'opencode:%s' "$OPENCODE_TOKEN" | base64 -w0)"
```

Check node health:

```bash
curl -i --max-time 5 "$NODE_URL/healthz"
```

Expected:

```text
HTTP/1.1 200 OK
```

Check that node can see the sandbox:

```bash
curl -i --max-time 5 \
  -H "X-Sandbox-Node-Token: $NODE_TOKEN" \
  "$NODE_URL/v1/sandboxes/$SANDBOX_ID"
```

Expected:

```text
HTTP/1.1 200 OK
```

Check the runtime proxy with both auth layers:

```bash
curl -i --max-time 5 \
  -H "X-Sandbox-Node-Token: $NODE_TOKEN" \
  -H "Authorization: Basic $OPENCODE_BASIC" \
  "$NODE_URL/v1/sandboxes/$SANDBOX_ID/proxy/4096/global/health"
```

Interpretation:

- `401 unauthorized` with lowercase body usually means `sandboxnode` rejected
  the request.
- `Www-Authenticate: Basic` and body `Unauthorized` usually means OpenCode
  rejected the Basic Auth credentials.
- `502` means the node could not proxy to the container or port.
- timeout means node network, security group, firewall, or process availability.

## Confirm the Node Image Version

On the remote node host:

```bash
docker ps --filter name=agentserver-sandboxnode-3
docker image inspect agentserver-sandboxnode:latest --format '{{.Id}} {{.Created}}'
docker logs --tail=50 agentserver-sandboxnode-3
```

The fixed image built during the 2026-04-28 incident had image ID:

```text
sha256:a40edb6220545b8b16532b0a31e91c8248f43b27928ee61b1f3c8303340a2a64
```

If the remote node runs a different old image, reload and restart the node.

## Reload a Fixed Image on the Remote Node

From the main host, export the fixed image:

```bash
docker save agentserver-sandboxnode:latest | gzip > /tmp/agentserver-sandboxnode-fixed.tar.gz
scp /tmp/agentserver-sandboxnode-fixed.tar.gz ubuntu@<node-ip>:/tmp/
```

On `<node-ip>`:

```bash
docker rm -f agentserver-sandboxnode-3 || true
gunzip -c /tmp/agentserver-sandboxnode-fixed.tar.gz | docker load
docker image inspect agentserver-sandboxnode:latest --format '{{.Id}} {{.Created}}'
```

Start the node:

```bash
docker run -d \
  --name agentserver-sandboxnode-3 \
  --restart unless-stopped \
  -p 8090:8090 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e SANDBOX_NODE_ID=node-3 \
  -e SANDBOX_NODE_TOKEN=<sandbox-node-token> \
  -e SANDBOX_SERVER_URL=http://<main-server> \
  -e SANDBOX_NODE_INTERNAL_URL=http://<node-ip>:8090 \
  -e SANDBOX_NODE_CAPACITY_CPU=8000 \
  -e SANDBOX_NODE_CAPACITY_MEMORY=17179869184 \
  -e AGENT_IMAGE=agentserver-agent:latest \
  agentserver-sandboxnode:latest
```

Re-run the proxy check. The fixed behavior is that the request is not rejected
by `sandboxnode` because `Authorization` contains OpenCode Basic Auth.

## Code Invariant

The relevant code is in:

- `internal/nodeagent/server.go`
- `internal/nodeagent/server_test.go`
- `internal/sandboxproxy/node_proxy.go`
- `internal/sandboxproxy/opencode_proxy.go`

Invariant:

```text
For runtime proxy requests:
  sandboxnode auth reads X-Sandbox-Node-Token.
  OpenCode auth reads Authorization.
  sandboxnode must preserve Authorization when forwarding.
```

Do not change `sandboxnode` auth back to `Authorization`-first behavior.

## Long-Term Improvements

- Include service version, commit, build time, and image ID in `/healthz`.
- Show remote node version in the admin node list.
- Add an admin "diagnose sandbox" action that checks:
  - DB sandbox row
  - node heartbeat
  - node sandbox lookup
  - runtime port proxy
  - OpenCode Basic Auth
- Use a repeatable deployment script instead of manually copying images.

## Capacity Follow-Up

If the node is intended to host more than two default sandboxes, keep the
database scheduler capacity and the remote container startup capacity aligned:

```text
SANDBOX_NODE_CAPACITY_CPU=8000
SANDBOX_NODE_CAPACITY_MEMORY=17179869184
```

When `capacity_locked=true` is set in `sandbox_nodes.metadata`, the scheduler
keeps the admin-set capacity even if the node registers with a lower value.
This protects scheduling state from accidental downgrades, but `/healthz` still
reports the remote container's startup values, so the remote container should be
restarted with matching values during the next deploy.
