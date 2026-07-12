#!/usr/bin/env python3
from __future__ import annotations

import argparse
import csv
import shutil
import shlex
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path


DEFAULT_SERVER_URL = "http://81.70.202.191:8080"
DEFAULT_LLM_URL = "http://81.70.202.191:8081/v1"
DEFAULT_AGENT_IMAGE = "agentserver-agent-course-pk:latest"
DEFAULT_NODE_IMAGE = "agentserver-sandboxnode:latest"
DEFAULT_PACKS_ROOT = "/opt/antcode/packs"
DEFAULT_PACKS_MOUNT = "/opt/antcode/packs"
DEFAULT_WEBUI = "pk"
DEFAULT_REMOTE_BASE = "/opt/agentserver-node"
DEFAULT_PACKAGE = "dist/agentserver-node-offline.tar.gz"
DEFAULT_REMOTE_INSTALLER = "/tmp/agentserver-node-install.sh"
REQUIRED_COLUMNS = {"node_id", "IP地址", "用户名", "服务器密码", "port", "enabled", "token"}


@dataclass
class Node:
    node_id: str
    host: str
    user: str
    password: str
    port: str
    token: str


def parse_bool(value: str) -> bool:
    return value.strip().lower() in {"1", "true", "yes", "y", "on"}


def load_nodes(csv_path: Path, limit: set[str] | None) -> list[Node]:
    with csv_path.open("r", newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        headers = set(reader.fieldnames or [])
        missing = sorted(REQUIRED_COLUMNS - headers)
        if missing:
            raise ValueError(f"missing required columns: {', '.join(missing)}")

        nodes: list[Node] = []
        for row in reader:
            if not parse_bool(row.get("enabled", "")):
                continue
            node_id = row["node_id"].strip()
            if limit and node_id not in limit:
                continue
            host = row["IP地址"].strip()
            user = row["用户名"].strip() or "ubuntu"
            password = row["服务器密码"].strip()
            port = row["port"].strip() or "8090"
            token = row["token"].strip()
            if not all([node_id, host, user, password, token]):
                raise ValueError(f"incomplete row for {node_id or '<empty>'}")
            nodes.append(
                Node(
                    node_id=node_id,
                    host=host,
                    user=user,
                    password=password,
                    port=port,
                    token=token,
                )
            )
    return nodes


def build_sshpass_prefix(password: str) -> list[str]:
    return ["sshpass", "-p", password]


def mask_command(cmd: list[str]) -> list[str]:
    masked = list(cmd)
    for idx, token in enumerate(masked):
        if idx > 0 and masked[idx - 1] == "-p":
            masked[idx] = "***"
        if "SANDBOX_NODE_TOKEN=" in token:
            prefix, _, _ = token.partition("SANDBOX_NODE_TOKEN=")
            masked[idx] = prefix + "SANDBOX_NODE_TOKEN=***"
    return masked


def run_cmd(cmd: list[str], dry_run: bool, input_text: str | None = None) -> None:
    print("+", shlex.join(mask_command(cmd)))
    if dry_run:
        return
    subprocess.run(cmd, check=True, text=True, input=input_text)


def scp_package(node: Node, package_path: Path, dry_run: bool) -> None:
    target = f"{node.user}@{node.host}:/tmp/{package_path.name}"
    cmd = build_sshpass_prefix(node.password) + [
        "scp",
        "-o",
        "StrictHostKeyChecking=no",
        "-o",
        "UserKnownHostsFile=/dev/null",
        str(package_path),
        target,
    ]
    run_cmd(cmd, dry_run)


def scp_text(node: Node, content: str, remote_path: str, dry_run: bool) -> None:
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", delete=False) as tmp:
        tmp.write(content)
        tmp_path = Path(tmp.name)
    try:
        target = f"{node.user}@{node.host}:{remote_path}"
        cmd = build_sshpass_prefix(node.password) + [
            "scp",
            "-o",
            "StrictHostKeyChecking=no",
            "-o",
            "UserKnownHostsFile=/dev/null",
            str(tmp_path),
            target,
        ]
        run_cmd(cmd, dry_run)
    finally:
        tmp_path.unlink(missing_ok=True)


def remote_script(
    node: Node,
    *,
    package_name: str,
    remote_base: str,
    server_url: str,
    llm_url: str,
    agent_image: str,
    node_image: str,
    webui: str,
    packs_root: str,
    packs_mount: str,
    mode: str,
) -> str:
    if mode == "docker-only":
        return """#!/usr/bin/env bash
set -euo pipefail
exec bash /tmp/agentserver-node-install.sh --docker-only
"""

    return f"""#!/usr/bin/env bash
set -euo pipefail
exec bash /tmp/agentserver-node-install.sh \\
  --node-id {shlex.quote(node.node_id)} \\
  --token {shlex.quote(node.token)} \\
  --server-url {shlex.quote(server_url)} \\
  --node-url {shlex.quote(f"http://{node.host}:{node.port}")} \\
  --package {shlex.quote(f"/tmp/{package_name}")} \\
  --install-dir {shlex.quote(remote_base)} \\
  --port {shlex.quote(node.port)} \\
  --capacity-cpu 4000 \\
  --capacity-memory 4294967296 \\
  --agent-image {shlex.quote(agent_image)} \\
  --node-image {shlex.quote(node_image)} \\
  --packs-root {shlex.quote(packs_root)} \\
  --packs-mount {shlex.quote(packs_mount)} \\
  --webui {shlex.quote(webui)} \\
  --llm-url {shlex.quote(llm_url)}
"""


def ssh_run(node: Node, remote_script_path: str, dry_run: bool) -> None:
    cmd = build_sshpass_prefix(node.password) + [
        "ssh",
        "-o",
        "StrictHostKeyChecking=no",
        "-o",
        "UserKnownHostsFile=/dev/null",
        f"{node.user}@{node.host}",
        "sudo",
        "-S",
        "bash",
        remote_script_path,
    ]
    run_cmd(cmd, dry_run, input_text=f"{node.password}\n")


def cleanup_remote_script(node: Node, remote_script_path: str, dry_run: bool) -> None:
    cmd = build_sshpass_prefix(node.password) + [
        "ssh",
        "-o",
        "StrictHostKeyChecking=no",
        "-o",
        "UserKnownHostsFile=/dev/null",
        f"{node.user}@{node.host}",
        "rm",
        "-f",
        remote_script_path,
    ]
    run_cmd(cmd, dry_run)


def resolve_installer_script() -> Path:
    return Path(__file__).resolve().with_name("node_install_from_package.sh")


def verify_node_from_controller(node: Node, dry_run: bool) -> None:
    url = f"http://{node.host}:{node.port}/healthz"
    cmd = ["curl", "-fsS", "--max-time", "10", url]
    run_cmd(cmd, dry_run)


def ensure_local_dependencies() -> None:
    missing = [name for name in ("sshpass", "scp", "ssh") if shutil.which(name) is None]
    if not missing:
        return
    joined = ", ".join(missing)
    print(
        f"missing local command(s): {joined}\n"
        "install them first, for example:\n"
        "  sudo apt update\n"
        "  sudo apt install -y sshpass openssh-client",
        file=sys.stderr,
    )
    raise SystemExit(1)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Batch upload node offline package, install Docker, and start sandbox nodes."
    )
    parser.add_argument(
        "--csv",
        default="deploy/nodes.tokens.csv",
        help="Path to nodes.tokens.csv",
    )
    parser.add_argument(
        "--package",
        default=DEFAULT_PACKAGE,
        help="Path to agentserver-node-offline.tar.gz",
    )
    parser.add_argument(
        "--server-url",
        default=DEFAULT_SERVER_URL,
        help="Main server API URL, usually http://<host>:8080",
    )
    parser.add_argument(
        "--llm-url",
        default=DEFAULT_LLM_URL,
        help="llmproxy URL, usually http://<host>:8081/v1",
    )
    parser.add_argument(
        "--remote-base",
        default=DEFAULT_REMOTE_BASE,
        help="Remote install directory",
    )
    parser.add_argument(
        "--agent-image",
        default=DEFAULT_AGENT_IMAGE,
        help="Agent image name used by sandbox nodes",
    )
    parser.add_argument(
        "--node-image",
        default=DEFAULT_NODE_IMAGE,
        help="Sandbox node image name",
    )
    parser.add_argument(
        "--packs-root",
        default=DEFAULT_PACKS_ROOT,
        help="Host directory where dependency packs are hydrated",
    )
    parser.add_argument(
        "--packs-mount",
        default=DEFAULT_PACKS_MOUNT,
        help="Mount path exposed to sandbox runtime containers",
    )
    parser.add_argument(
        "--webui",
        default=DEFAULT_WEBUI,
        help="OPENCODE_WEBUI value",
    )
    parser.add_argument(
        "--limit",
        help="Comma-separated node_id list, for example node-a,node-b",
    )
    parser.add_argument(
        "--mode",
        choices=("full", "docker-only", "upload-only"),
        default="full",
        help="full: upload package + install docker + load image + start node; "
             "docker-only: upload scripts and only install Docker; "
             "upload-only: only upload the offline package and installer script",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print commands without executing them",
    )
    args = parser.parse_args()

    csv_path = Path(args.csv).expanduser().resolve()
    package_path = Path(args.package).expanduser().resolve()
    if not csv_path.exists():
        print(f"csv not found: {csv_path}", file=sys.stderr)
        return 1
    if not package_path.exists():
        print(f"package not found: {package_path}", file=sys.stderr)
        return 1
    installer_path = resolve_installer_script()
    if not installer_path.exists():
        print(f"installer script not found: {installer_path}", file=sys.stderr)
        return 1

    ensure_local_dependencies()

    limit = None
    if args.limit:
        limit = {item.strip() for item in args.limit.split(",") if item.strip()}

    try:
        nodes = load_nodes(csv_path, limit)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1

    if not nodes:
        print("no enabled nodes matched the current filter", file=sys.stderr)
        return 1

    for node in nodes:
        print(f"\n==> deploying {node.node_id} ({node.host})")
        scp_package(node, package_path, args.dry_run)
        scp_text(node, installer_path.read_text(encoding="utf-8"), DEFAULT_REMOTE_INSTALLER, args.dry_run)
        if args.mode == "upload-only":
            continue
        script = remote_script(
            node,
            package_name=package_path.name,
            remote_base=args.remote_base,
            server_url=args.server_url,
            llm_url=args.llm_url,
            agent_image=args.agent_image,
            node_image=args.node_image,
            packs_root=args.packs_root,
            packs_mount=args.packs_mount,
            webui=args.webui,
            mode=args.mode,
        )
        remote_script_path = f"/tmp/agentserver-run-{node.node_id}.sh"
        scp_text(node, script, remote_script_path, args.dry_run)
        ssh_run(node, remote_script_path, args.dry_run)
        cleanup_remote_script(node, remote_script_path, args.dry_run)
        cleanup_remote_script(node, DEFAULT_REMOTE_INSTALLER, args.dry_run)
        if args.mode == "full":
            verify_node_from_controller(node, args.dry_run)

    print(f"\nDone. deployed {len(nodes)} node(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
