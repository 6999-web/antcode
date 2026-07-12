# Agentserver Offline Docker Package

This directory contains the offline Docker deployment files and split-package
build targets for control plane, runtime image, dependency packs and optional
tools.

## Files

- `docker-compose.offline.yml`: compose file for an intranet/offline server.
  It uses only prebuilt images and contains no `build:` sections.
- `.env.offline.example`: environment template for offline deployment.
- `Makefile`: build, verify, and export offline images and split packages.

## Build Packages On An Online Machine

From the repository root:

```bash
make -f docker/Makefile offline-build
make -f docker/Makefile offline-package-control
make -f docker/Makefile offline-package-runtime
make -f docker/Makefile offline-package-deps
make -f docker/Makefile course-build-office
make -f docker/Makefile offline-package-office
make -f docker/Makefile node-offline-package
```

`offline-build` builds or pulls the required images. The split-package workflow
then exports them separately:

```text
dist/antcode-control-plane-offline.tar.gz
dist/antcode-runtime-offline.tar.gz
dist/antcode-deps-pack-offline.tar.gz
dist/antcode-office-tools-offline.tar.gz
dist/agentserver-node-offline.tar.gz
```

The runtime image stays slimmer; frontend `node_modules` and Python `venv` are
built into the deps pack and mounted from `OFFLINE_PACKS_HOST_DIR`. LibreOffice
and document-preview fonts live in the optional Office package instead of the
default runtime image.

## Install On An Offline Server

Example:

```bash
tar -xzf dist/antcode-control-plane-offline.tar.gz
cd offline-control/app
cp .env.example .env
```

Edit `.env`, at least:

```text
BASE_DOMAIN=<intranet-server-ip-or-domain>
BRIDGE_JWT_SECRET=<strong-random-secret>
```

If the intranet has an internal LLM gateway, also set:

```text
ANTHROPIC_BASE_URL=<internal-llm-gateway-url>
ANTHROPIC_API_KEY=<internal-key>
```

For course training, keep:

```text
AGENT_IMAGE=agentserver-agent-course-pk:latest
OPENCODE_WEBUI=pk
```

If a class needs document preview, load `offline-office/images/office-runtime-images.tar.gz`
and switch to:

```text
AGENT_IMAGE=agentserver-agent-course-pk-office:latest
```

Then hydrate the dependency packs:

```bash
mkdir -p /opt/antcode/packs
./scripts/hydrate-deps-packs.sh ../packs/antcode-deps-pack-offline.tar.gz
```

Load images:

```bash
./scripts/load-offline-images.sh ../images/control-plane-images.tar.gz ../images/runtime-images.tar.gz
```

Start:

```bash
docker compose --env-file .env up -d
```

Check:

```bash
docker compose ps
curl -i http://127.0.0.1:8080/healthz
curl -i http://<intranet-server-ip>/healthz
```

Use the public entrypoint:

```text
http://<intranet-server-ip>
```

Do not use `http://<intranet-server-ip>:8080` as the normal browser entrypoint.
