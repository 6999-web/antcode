#!/usr/bin/env python3
from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path


REQUIRED_COLUMNS = {
    "node_id",
    "IP地址",
    "用户名",
    "服务器密码",
    "port",
    "enabled",
    "token",
}


def parse_bool(value: str) -> bool:
    normalized = value.strip().lower()
    return normalized in {"1", "true", "yes", "y", "on"}


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Ansible inventory from nodes.tokens.csv")
    parser.add_argument("input", help="Path to nodes csv with token column")
    parser.add_argument(
        "-o",
        "--output",
        default="deploy/ansible/inventory.ini",
        help="Output inventory file path",
    )
    args = parser.parse_args()

    source = Path(args.input).expanduser().resolve()
    if not source.exists():
        print(f"input not found: {source}", file=sys.stderr)
        return 1

    with source.open("r", newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        headers = set(reader.fieldnames or [])
        missing = sorted(REQUIRED_COLUMNS - headers)
        if missing:
            print(f"missing required columns: {', '.join(missing)}", file=sys.stderr)
            return 1
        rows = [row for row in reader]

    output = Path(args.output).expanduser().resolve()
    output.parent.mkdir(parents=True, exist_ok=True)

    lines = ["[nodes]"]
    missing_tokens: list[str] = []
    for row in rows:
        if not parse_bool(row.get("enabled", "")):
            continue
        node_id = row["node_id"].strip()
        host = row["IP地址"].strip()
        user = row["用户名"].strip() or "ubuntu"
        password = row["服务器密码"].strip()
        port = row["port"].strip() or "8090"
        token = row["token"].strip()
        if not all([node_id, host, user, password]):
            print(f"skip incomplete row for node_id={node_id or '<empty>'}", file=sys.stderr)
            continue
        if not token:
            missing_tokens.append(node_id)
            continue
        line = (
            f"{node_id} "
            f"ansible_host={host} "
            f"ansible_user={user} "
            f"ansible_password='{password}' "
            f"ansible_become_password='{password}' "
            f"sandbox_node_host={host} "
            f"sandbox_node_port={port} "
            f"sandbox_node_token='{token}'"
        )
        lines.append(line)

    if missing_tokens:
        print(
            "missing token for node(s): " + ", ".join(missing_tokens) +
            ". Fill the backend-generated token into nodes.tokens.csv first.",
            file=sys.stderr,
        )
        return 1

    output.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
