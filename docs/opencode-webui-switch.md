# OpenCode Web UI Switch

The current deployment uses the pk OpenCode frontend for sandbox containers.
The pk source and built frontend assets are vendored in this repository under
`course/pk-opencode-webui/`, so builds no longer depend on an external pk
checkout path.

To rebuild the sandboxproxy experiment that embeds the pk frontend:

```bash
docker compose -f docker-compose.yml -f docker-compose.pk-opencode.yml build sandboxproxy
docker compose -f docker-compose.yml -f docker-compose.pk-opencode.yml up -d sandboxproxy
```

To run the main runtime path that starts pk inside each sandbox container:

```bash
docker compose -f docker-compose.yml -f docker-compose.pk-runtime.yml --profile image-cache build agent-course-pk-image
docker compose up -d
```

After switching frontend assets, open a new sandbox so the container uses the
latest image.
