#!/usr/bin/env python3
from __future__ import annotations

import argparse
import csv
import json
import secrets
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


DEFAULT_CPU_MILLIS = 4000
DEFAULT_MEMORY_BYTES = 4294967296
DEFAULT_PORT = "8090"


def generate_token() -> str:
    return secrets.token_hex(18)


def load_rows(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open("r", newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        headers = list(reader.fieldnames or [])
        rows = [{k: (v or "").strip() for k, v in row.items()} for row in reader]
    return headers, rows


def save_rows(path: Path, headers: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=headers)
        writer.writeheader()
        writer.writerows(rows)


def parse_bool(value: str) -> bool:
    return value.strip().lower() in {"1", "true", "yes", "y", "on"}


def http_request(base_url: str, cookie: str, method: str, endpoint: str, payload: dict | None = None) -> tuple[int, dict | list | str]:
    url = urllib.parse.urljoin(base_url.rstrip("/") + "/", endpoint.lstrip("/"))
    body = None
    headers = {"Cookie": cookie}
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            if not raw:
                return resp.status, ""
            try:
                return resp.status, json.loads(raw)
            except json.JSONDecodeError:
                return resp.status, raw
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            data = json.loads(raw) if raw else ""
        except json.JSONDecodeError:
            data = raw
        return exc.code, data


def build_internal_url(host: str, port: str) -> str:
    return f"http://{host}:{port or DEFAULT_PORT}"


def create_node(base_url: str, cookie: str, row: dict[str, str], cpu_millis: int, memory_bytes: int) -> dict | None:
    port = row.get("port") or DEFAULT_PORT
    host = row["IP地址"]
    token = row["token"]
    payload = {
        "id": row["node_id"],
        "name": row["node_id"],
        "internal_url": build_internal_url(host, port),
        "status": "online",
        "capacity_cpu": cpu_millis,
        "capacity_memory": memory_bytes,
        "metadata": {
            "token": token,
            "capacity_locked": True,
            "capacity_source": "admin-sync",
        },
    }
    status, data = http_request(base_url, cookie, "POST", "/api/admin/sandbox-nodes", payload)
    if status == 201:
        return data if isinstance(data, dict) else None
    if status == 409:
        return None
    raise RuntimeError(f"create node {row['node_id']} failed: HTTP {status} {data}")


def update_node(base_url: str, cookie: str, row: dict[str, str], cpu_millis: int, memory_bytes: int) -> None:
    port = row.get("port") or DEFAULT_PORT
    host = row["IP地址"]
    token = row["token"]
    payload = {
        "name": row["node_id"],
        "internal_url": build_internal_url(host, port),
        "status": "online",
        "capacity_cpu": cpu_millis,
        "capacity_memory": memory_bytes,
        "metadata": {
            "token": token,
            "capacity_locked": True,
            "capacity_source": "admin-sync",
        },
    }
    status, data = http_request(base_url, cookie, "PATCH", f"/api/admin/sandbox-nodes/{urllib.parse.quote(row['node_id'])}", payload)
    if status != 200:
        raise RuntimeError(f"update node {row['node_id']} failed: HTTP {status} {data}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Create/update sandbox nodes in admin API and sync token back to csv.")
    parser.add_argument("--base-url", required=True, help="Admin site base url, e.g. http://81.70.202.191")
    parser.add_argument("--cookie", required=True, help="Browser session cookie string for authenticated admin requests")
    parser.add_argument("--input", required=True, help="Source nodes csv without token or with blank token")
    parser.add_argument("--output", default="deploy/nodes.tokens.csv", help="Output csv with synced tokens")
    parser.add_argument("--inventory-output", default="deploy/ansible/inventory.ini", help="Generated inventory path")
    parser.add_argument("--cpu-millis", type=int, default=DEFAULT_CPU_MILLIS, help="Default node cpu in millicores")
    parser.add_argument("--memory-bytes", type=int, default=DEFAULT_MEMORY_BYTES, help="Default node memory in bytes")
    parser.add_argument("--update-existing", action="store_true", help="Update existing node config if node id already exists")
    args = parser.parse_args()

    source = Path(args.input).expanduser().resolve()
    output = Path(args.output).expanduser().resolve()
    inventory_output = Path(args.inventory_output).expanduser().resolve()

    headers, rows = load_rows(source)
    if "token" not in headers:
        headers.append("token")

    required = {"node_id", "IP地址", "用户名", "服务器密码", "port", "enabled"}
    missing = required - set(headers)
    if missing:
        print(f"missing required columns: {', '.join(sorted(missing))}", file=sys.stderr)
        return 1

    for row in rows:
        if not parse_bool(row.get("enabled", "")):
            continue
        if not row.get("token"):
            row["token"] = generate_token()
        try:
            created = create_node(args.base_url, args.cookie, row, args.cpu_millis, args.memory_bytes)
            if created is None and args.update_existing:
                update_node(args.base_url, args.cookie, row, args.cpu_millis, args.memory_bytes)
                print(f"updated {row['node_id']}")
            elif created is None:
                print(f"exists {row['node_id']} (use --update-existing to sync token/config)")
            else:
                print(f"created {row['node_id']}")
        except RuntimeError as exc:
            print(str(exc), file=sys.stderr)
            return 1

    save_rows(output, headers, rows)

    cmd = [
        sys.executable,
        str(Path(__file__).with_name("generate_ansible_inventory.py")),
        str(output),
        "-o",
        str(inventory_output),
    ]
    result = subprocess.run(cmd, check=False)
    if result.returncode != 0:
        return result.returncode

    print(output)
    print(inventory_output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
