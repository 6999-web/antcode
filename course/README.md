# Antcode Course Agent

This directory builds the course runtime images used for intranet/offline
training.

The default runtime extends `agentserver-agent:latest`, keeps the startup
scripts and workspace bootstrap flow, and expects course dependency packs to be
mounted at:

```text
/opt/antcode/packs
```

For real training, students write code directly in `~/projects/workspace`. The
container startup script initializes the workspace from the selected deps pack:

```text
package.json
vite.config.js
node_modules -> /opt/antcode/packs/packs/<pack-id>/environments/workspace/node_modules
.venv       # local writable Python virtual environment created per workspace
```

It does not create lesson solution files such as `index.html`, `src/main.js`,
`src/App.vue`, or `main.py`.

Check the environment in a new sandbox:

```bash
cd ~/projects/workspace
check-course-workspace
```

Vue frontend training:

```bash
cd ~/projects/workspace
```

Students then create files from scratch, for example `index.html`,
`src/main.js`, `src/App.vue`, and optional CSS files, according to the task
handout.

Backend training:

```bash
cd ~/projects/workspace
```

Students then create `main.py` from scratch and run:

```bash
uvicorn main:app --host 0.0.0.0 --port 8002
```

Fullstack training:

```bash
cd ~/projects/workspace
```

Students then create backend and Vue frontend source files from scratch in the
same workspace directory.

The older `prepare-course-project` and `create-course-project` commands remain
available for compatibility and smoke tests, but they are not the main course
flow. The real course flow is: open the sandbox, write code directly in
`~/projects/workspace`, then run the frontend or backend command required by the
task.

Image layout:

```text
agentserver-agent-course:latest
  slim course base, no Office runtime

agentserver-agent-course-pk:latest
  course base + pk OpenCode UI

agentserver-agent-course-pk-office:latest
  pk runtime + LibreOffice/fonts for document preview
```

Build:

```bash
make -f docker/Makefile course-build
make -f docker/Makefile course-build-office
make -f docker/Makefile offline-package-deps
make -f docker/Makefile offline-package-office
```

Use the default image for new sandboxes:

```env
AGENT_IMAGE=agentserver-agent-course-pk:latest
```

Only switch to the larger Office-enabled runtime when the course really needs
document preview:

```env
AGENT_IMAGE=agentserver-agent-course-pk-office:latest
```

Hydrate dependency packs onto a Docker host:

```bash
TARGET_ROOT=.local/packs ./scripts/hydrate-deps-packs.sh dist/antcode-deps-pack-offline.tar.gz
```
