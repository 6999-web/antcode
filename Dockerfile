# Stage 1: Build admin frontend
ARG REGISTRY_PREFIX=docker.m.daocloud.io
FROM ${REGISTRY_PREFIX}/library/node:25-slim AS frontend
ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm install -g pnpm
WORKDIR /app/web
COPY web/package.json web/pnpm-lock.yaml ./
RUN pnpm config set registry "${NPM_REGISTRY}" \
    && pnpm config set dangerouslyAllowAllBuilds true \
    && pnpm install --frozen-lockfile
COPY web/ ./
RUN pnpm build

# Stage 2: Build opencode frontend from submodule
FROM ${REGISTRY_PREFIX}/oven/bun:1.3.10 AS opencode-frontend
ARG NPM_REGISTRY=https://registry.npmmirror.com
ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY}
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
ENV ELECTRON_SKIP_DOWNLOAD=1
WORKDIR /app
COPY opencode/ ./
RUN bun install
RUN bun run --filter=@opencode-ai/app build

# Stage 3: Build Go backend
FROM ${REGISTRY_PREFIX}/library/golang:1.26-trixie AS backend
ENV GOPROXY=https://goproxy.cn,direct
ENV GOSUMDB=sum.golang.google.cn
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=frontend /app/web/dist ./web/dist
COPY --from=opencode-frontend /app/packages/app/dist ./opencodeweb/dist
RUN CGO_ENABLED=0 go build -tags goolm -o agentserver .

# Stage 4: Runtime image with Docker CLI (claude-code runs in agent containers)
FROM ${REGISTRY_PREFIX}/library/debian:trixie-slim
RUN sed -i 's|http://deb.debian.org|http://mirrors.cloud.tencent.com|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=backend /app/agentserver /usr/local/bin/agentserver
EXPOSE 8080
ENTRYPOINT ["agentserver", "serve"]
