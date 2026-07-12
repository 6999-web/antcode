# Public Exposure Hardening

This deployment should use Caddy as the only public HTTP entrypoint.

## Target State

Publicly reachable:

- `80/tcp`
- `443/tcp`

Local host only:

- `5432/tcp` PostgreSQL
- `8080/tcp` agentserver backend
- `8081/tcp` llmproxy

Remote sandbox node:

- `175.27.234.153:8090` should only accept traffic from the main server
  `119.45.153.133`.
- The remote node should register through Caddy instead of the backend's direct
  port:

```text
SANDBOX_SERVER_URL=http://119.45.153.133
```

## Apply Local Binding Override

Use the secure override when recreating the main stack:

```bash
docker compose -f docker-compose.yml -f docker-compose.secure.yml up -d
```

This keeps the backend ports reachable from the host for diagnostics while
removing direct public binds.

The override uses Compose's `!override` tag so the original public `ports`
lists are replaced instead of appended. Verify before applying:

```bash
docker compose -f docker-compose.yml -f docker-compose.secure.yml config
```

Before applying it, make sure the remote node has been restarted with:

```text
SANDBOX_SERVER_URL=http://119.45.153.133
```

Otherwise the remote node will continue trying to call
`http://119.45.153.133:8080`, which will no longer be reachable after the
secure override is applied.

## Caddy Internal API Gate

The Caddyfile allows only the remote sandbox node IP to call:

```text
/api/internal/sandbox-nodes/*
```

Other public requests to that path receive `404`. This is defense in depth; the
backend still requires the per-node token.

If a new sandbox node is added, add its public IP to the Caddy `remote_ip`
matcher before switching that node to the Caddy entrypoint.

## Recommended Cloud Firewall

On the main server security group:

- allow `80/tcp` from public
- allow `443/tcp` from public
- allow `22/tcp` only from trusted admin IPs
- deny public `5432/tcp`
- deny public `8080/tcp`
- deny public `8081/tcp`

On the remote sandbox node security group:

- allow `8090/tcp` only from `119.45.153.133`
- allow `22/tcp` only from trusted admin IPs

## Verification

From the main server:

```bash
curl -i http://127.0.0.1:8080/healthz
curl -i http://119.45.153.133/healthz
curl -i http://175.27.234.153:8090/healthz
```

Or run the bundled check script:

```bash
scripts/check-runtime-health.sh
```

The public backend port should not be reachable from an external machine:

```bash
curl -i --max-time 5 http://119.45.153.133:8080/healthz
```
