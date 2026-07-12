# AntCode

AntCode 是一个面向内网和私有化环境的多用户 AI 编程平台。系统将账号与工作区、浏览器版 OpenCode、隔离开发容器、模型配置、Skills、计算节点和后台运维整合在一起，适用于教学实训、业务原型验证、项目演示和团队内部智能开发。

## 当前能力

- 多用户账号、工作区和容器生命周期管理
- 浏览器版 OpenCode、终端、代码目录、文件上传与下载
- OpenAI 兼容模型源、平台默认模型和用户模型配置
- 管理员全局 Skills 与用户个人 Skills
- `/skill`、`@skill:<key>` 和模型能力清单使用同一套有效 Skills 数据
- 本地 Docker 与远程计算节点统一调度
- 节点心跳、容量、连通性和运行状态管理
- 节点离线更新包上传、灰度更新、暂停、继续、删除和回滚
- PostgreSQL 持久化、Caddy 统一入口和审计管理

## 系统架构

```text
内网用户
   |
   v
Caddy :80/:443
   |---------------------> AntCode Server :8080
   |---------------------> Sandbox Proxy :8082
                                  |
                                  v
                    Local/Remote Sandbox Node :8090
                                  |
                                  v
                       OpenCode 开发容器
                       - PK Web UI :3000
                       - OpenCode API :4096
                       - Office Preview :8010
```

| 模块 | 技术 |
| --- | --- |
| 主服务 | Go、Chi、PostgreSQL |
| 系统前端 | React、TypeScript、Vite |
| OpenCode 定制界面 | SolidJS、Bun、TypeScript |
| 容器与节点 | Docker、Docker Compose、sandboxnode |
| 入口代理 | Caddy |
| 模型代理 | llmproxy、OpenAI 兼容接口 |
| Skills | `SKILL.md` 完整目录包 |

## 快速复现

### 环境要求

- Linux x86_64
- Docker 24+ 与 Docker Compose v2
- 建议至少 4 核 CPU、16 GB 内存、40 GB 可用磁盘
- 源码构建需要能够访问配置的国内镜像源

### 1. 获取源码

```bash
git clone https://gitee.com/wudongze2025/antcode.git
cd antcode
```

### 2. 准备配置

```bash
cp .env.example .env
```

至少修改：

```env
BASE_DOMAIN=<主服务器IP或域名>
PUBLIC_REGISTRATION_ENABLED=false
AGENT_IMAGE=agentserver-agent-course-pk:latest
AGENT_NETWORK_MODE=antcode_default
OPENCODE_WEBUI=pk
OFFLINE_PACKS_HOST_DIR=/home/ubuntu/antcode/.local/packs
OFFLINE_PACKS_MOUNT_PATH=/opt/antcode/packs
```

生产环境还应设置随机的 `BRIDGE_JWT_SECRET`、`SANDBOX_NODE_TOKEN`，不要使用示例值。

### 3. 构建镜像与依赖包

```bash
docker compose build server llmproxy sandboxproxy sandboxnode
make -f docker/Makefile course-build
make -f docker/Makefile offline-package-deps
```

如果宿主机 `Node/Python` 版本不稳定，推荐改用容器化构建：

```bash
make -f docker/Makefile deps-pack-build-docker
tar -czf dist/antcode-deps-pack-offline.tar.gz -C dist offline-deps
```

初始化依赖包挂载目录：

```bash
mkdir -p .local/packs
TARGET_ROOT=.local/packs ./scripts/hydrate-deps-packs.sh dist/antcode-deps-pack-offline.tar.gz
```

课程运行时已改为“runtime 镜像 + deps pack”模式。后续只修改主系统前后端时，通常只需重建 `server`；只有课程模板、前端依赖或 Python 依赖变化时，才需要重做 deps pack。

### 4. 启动系统

```bash
docker compose \
  -f docker-compose.yml \
  -f docker-compose.pk-runtime.yml \
  up -d
```

检查状态：

```bash
docker compose ps
curl -i http://127.0.0.1:8080/healthz
curl -i http://<主服务器IP>/healthz
```

浏览器访问：

```text
http://<主服务器IP>
```

首次使用时按页面提示初始化管理员，然后在“后台管理 -> 系统设置”配置模型接口。

完整复现、远程节点接入、Skills 验证和更新验证见：

- [最新部署与复现步骤](./docs/最新部署与复现步骤.md)
- [内网计算节点接入](./README_内网服务器.md)
- [公网计算节点接入](./README_服务器.md)
- [离线部署包](./docker/README.md)

## 常用操作

### 更新主系统

```bash
git pull --ff-only
docker compose build server llmproxy sandboxproxy sandboxnode
docker compose \
  -f docker-compose.yml \
  -f docker-compose.pk-runtime.yml \
  up -d
```

如果修改了 OpenCode UI、终端、Skills 代理或课程环境，还需重建课程镜像：

```bash
make -f docker/Makefile course-build
make -f docker/Makefile offline-package-deps
TARGET_ROOT=.local/packs ./scripts/hydrate-deps-packs.sh dist/antcode-deps-pack-offline.tar.gz
```

远程节点除加载新的课程运行时镜像外，也必须同步新的 deps pack；已有容器不会因为镜像或依赖包更新自动切换，需要重建后生效。

### 备份数据库

```bash
mkdir -p backups
docker compose exec -T postgres \
  pg_dump -U agentserver -d agentserver -Fc \
  > backups/agentserver-$(date +%Y%m%d-%H%M%S).dump
```

### 查看服务日志

```bash
docker compose logs -f --tail=200 server
docker compose logs -f --tail=200 sandboxproxy
docker compose logs -f --tail=200 sandboxnode
```

## 开发与验证

```bash
# 后端重点测试
go test ./internal/server ./internal/nodeagent ./internal/scheduler ./internal/sandbox

# 系统前端
cd web
pnpm install
pnpm build
pnpm lint

# OpenCode 定制 UI
cd course/pk-opencode-webui/app-prefixable
bun install
bun run build
```

本地热更新开发可使用：

```bash
make dev-deps
make dev-local
```

## 目录结构

```text
.
├── cmd/                         # 主服务与节点相关命令
├── internal/                    # 后端、调度、节点、代理和数据库逻辑
├── web/                         # React 系统前端
├── course/pk-opencode-webui/    # OpenCode 定制 UI
├── opencode/                    # OpenCode 上游与定制源码
├── manual-skills/               # 管理员提供的全局 Skills
├── docker/                      # 离线部署配置和打包流程
├── deploy/                      # 批量部署辅助文件
├── scripts/                     # 运维与节点脚本
└── docs/                        # 架构、复现和运行手册
```

## 安全说明

- 不要提交 `.env`、`auth.json`、API Key、节点 Token、Cookie 或数据库备份。
- PostgreSQL、主服务和 llmproxy 默认只绑定本机；外部访问统一经过 Caddy。
- 远程节点的 `8090` 只应允许主服务器访问。
- 开发容器拥有代码执行能力，不应直接作为正式业务应用的生产容器。
- 删除节点前必须先迁移或删除该节点关联的沙箱。

## License

见 [LICENSE](./LICENSE)。
