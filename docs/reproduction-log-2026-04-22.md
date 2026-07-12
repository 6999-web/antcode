# Ubuntu 云服务器复现问题与解决记录（2026-04-22）

本文记录 `agentserver` 在 Ubuntu 云服务器上的实际复现过程、遇到的问题、根因分析和最终解决方法，方便后续再次部署、排障和补文档。

## 复现环境

- 操作系统：Ubuntu 云服务器
- 公网 IP：`119.45.153.133`
- 项目目录：`/home/ubuntu/agentserver`
- Docker 数据目录：`/data/docker`
- 额外数据盘：`/dev/vdb1` 挂载到 `/data`

## 最终可用状态

复现完成后，系统达到以下状态：

- `postgres`
- `server`
- `llmproxy`
- `sandboxproxy`
- `caddy`
- `cli-sandbox-*`

以上服务均可正常运行。

当前统一入口为：

```text
http://119.45.153.133
```

注意：

- 不要再使用 `http://119.45.153.133:8080` 作为日常入口
- `:8080` 仅用于排障、健康检查和后端直连验证

## 今日遇到的问题与解决方法

### 1. Windows 启动脚本不适用于 Ubuntu 云服务器

现象：

- 仓库提供了 [start-local.ps1](../start-local.ps1)，但它主要面向 Windows 本地开发环境
- 在 Ubuntu 云服务器场景下直接照搬其逻辑意义不大

根因：

- 它包含 Windows 代理绕过、注册表修改、PowerShell 会话环境变量注入
- 它最终真正对服务启动有帮助的核心只有 `docker compose up`

解决方法：

- 在 Ubuntu 上改为直接使用 `docker compose`
- 将文档分为：
  - Windows 本地开发流程
  - Ubuntu 云服务器复现流程

### 2. 系统盘不是主要瓶颈，但 Docker 默认会占用系统盘

现象：

- 宿主机有额外的 `100G` 数据盘 `vdb`
- Docker 默认仍使用系统盘 `/var/lib/docker`

根因：

- 若不迁移 Docker 数据目录，镜像、构建缓存和卷都会优先消耗系统盘

解决方法：

1. 对 `vdb` 分区、格式化并挂载到 `/data`
2. 修改 Docker `data-root` 为 `/data/docker`
3. 重启 Docker 并验证：

```bash
sudo docker info --format '{{.DockerRootDir}}'
```

期望输出：

```text
/data/docker
```

### 3. Docker / 构建下载过慢，外网依赖容易失败

现象：

- `postgres`、`caddy`、`golang`、`node`、`bun` 等镜像和构建依赖下载慢
- `apt-get update`、`npm`、`bun install`、`go mod download` 等步骤容易卡住

根因：

- 默认大量依赖都走外网
- 云服务器国际链路不稳定

解决方法：

做了以下优化：

- Docker 镜像改走镜像源
- `Dockerfile`、`Dockerfile.llmproxy`、`Dockerfile.sandboxproxy`、`Dockerfile.opencode` 使用国内可达镜像
- Debian `apt` 改为腾讯镜像
- `npm` / `pnpm` / `bun` 走 `https://registry.npmmirror.com`
- Go 模块走 `https://goproxy.cn,direct`

结果：

- 主服务镜像可以稳定构建
- sandbox agent 本地镜像也可以成功构建

### 4. 复现初期只有主站能打开，sandbox 创建失败

现象：

- 可以登录主站
- 创建 sandbox 时报错或看起来“没有创建成功”

根因：

- sandbox 创建依赖 `AGENT_IMAGE`
- 仓库默认并不会在 `docker compose up` 阶段自动准备 sandbox agent 镜像
- 原始流程里缺少 `docker-agent` 的显式准备步骤

排查证据：

- `server` 日志出现：

```text
No such image: ghcr.io/agentserver/opencode-agent:latest
```

解决方法：

1. 修复 [Makefile](../Makefile)，让 `docker-agent` 指向真实存在的 [Dockerfile.opencode](../Dockerfile.opencode)
2. 在 [README.md](../README.md) 明确补充 agent 镜像准备步骤
3. 创建本地镜像：

```bash
make docker-agent
```

4. 将 [`.env`](../.env) 中的 `AGENT_IMAGE` 改为：

```env
AGENT_IMAGE=agentserver-agent:latest
```

5. 在 [internal/container/manager.go](../internal/container/manager.go) 中补充“镜像缺失时自动拉取”的兜底逻辑

### 5. 登录成功后页面不显示默认工作区

现象：

- 登录表面上成功
- 页面里却看不到默认工作区

根因：

- 后端其实已经创建了 `Default workspace`
- 真正的问题是认证 cookie 原先被写死为 `Secure: true`
- 当用户通过 `http://119.45.153.133:8080` 这种 HTTP 入口访问时，cookie 行为异常，导致后续 `/api/workspaces` 请求无法正确带上登录态

解决方法：

修改以下文件，让 cookie 是否 `Secure` 根据请求协议动态决定：

- [internal/auth/auth.go](../internal/auth/auth.go)
- [internal/auth/oidc.go](../internal/auth/oidc.go)
- [internal/server/server.go](../internal/server/server.go)

结果：

- HTTP 场景下登录可用
- 默认工作区正常显示

### 6. OpenCode 页面白屏

现象：

- sandbox 状态已经是 `running`
- 点击“打开”进入后页面白屏

根因：

- 用户从 `http://119.45.153.133:8080` 进入主站
- 于是后端生成的 `opencode_url` 也带上了 `:8080`
- 但 `/sandbox/*` 正确的代理入口应走 `caddy -> sandboxproxy`
- 直接用 `server:8080` 打开 `/sandbox/*`，会返回主站壳子页而不是 OpenCode 静态资源

解决方法：

1. 修改 [Caddyfile](../Caddyfile)，让云服务器公网 IP 成为统一入口
2. 禁用错误的公网 IP HTTP→HTTPS 自动跳转
3. 将 [`.env`](../.env) 中的 `BASE_DOMAIN` 改为公网入口
4. 修改 [docker-compose.yml](../docker-compose.yml)，把 `BASE_DOMAIN` 传给 `server`
5. 修改 [internal/server/server.go](../internal/server/server.go)，让 sandbox 链接优先使用 `BASE_DOMAIN`
6. 修改 [internal/sandboxproxy/opencode_proxy.go](../internal/sandboxproxy/opencode_proxy.go) 等回跳逻辑，避免写死 `https://`
7. 增加一层兜底：如果有人误打开 `:8080/sandbox/*`，自动 307 跳到公网统一入口

最终入口统一为：

```text
http://119.45.153.133
```

### 7. OpenCode 能打开，但响应较慢

现象：

- OpenCode 页面可以打开
- 但问简单问题时“思考中”持续较久

检查结果：

- sandbox 内 `OPENCODE_CONFIG_CONTENT` 确实指向 `http://llmproxy:8081/v1`
- 当前 `llmproxy` 容器环境里仍是：

```text
ANTHROPIC_API_KEY=local-opencode-placeholder
```

- OpenCode 日志显示一轮响应大约耗时 39 秒
- 注入的教学记忆和技能文件都很短，不是 prompt 过大导致

根因：

- 模型代理当前仍使用占位 API Key，而不是真实可用的 Anthropic Key
- 当前选择的模型档位 `Big Pickle` 也偏重，会进一步拉长回答时间

解决方法：

1. 将真实的 `ANTHROPIC_API_KEY` 写入 [`.env`](../.env)
2. 重启相关服务：

```bash
sudo docker compose up -d llmproxy server
```

3. 重新进入 OpenCode 验证响应速度
4. 如仍偏慢，可在 OpenCode 内切换到更轻量的模型档位

### 8. 技能同步仍有残留告警

现象：

- `server` 日志有类似：

```text
docker exec: exec: "docker": executable file not found in $PATH
```

根因：

- 某些技能同步逻辑会在 `server` 容器内调用 `docker exec`
- 但 `server` 运行镜像并未安装 Docker CLI

影响：

- 不影响主站运行
- 不影响 sandbox 创建
- 不影响 OpenCode 页面打开
- 但会影响“已发布技能同步进 sandbox”的链路

状态：

- 该问题已定位
- 暂未作为今天复现的阻塞项处理

## 今天实际修改过的关键文件

- [Caddyfile](../Caddyfile)
- [Dockerfile.opencode](../Dockerfile.opencode)
- [Makefile](../Makefile)
- [README.md](../README.md)
- [docker-compose.yml](../docker-compose.yml)
- [`.env`](../.env)
- [internal/auth/auth.go](../internal/auth/auth.go)
- [internal/auth/oidc.go](../internal/auth/oidc.go)
- [internal/container/manager.go](../internal/container/manager.go)
- [internal/server/server.go](../internal/server/server.go)
- [internal/sandboxproxy/opencode_proxy.go](../internal/sandboxproxy/opencode_proxy.go)
- [internal/sandboxproxy/openclaw_proxy.go](../internal/sandboxproxy/openclaw_proxy.go)
- [internal/sandboxproxy/claudecode_proxy.go](../internal/sandboxproxy/claudecode_proxy.go)

## 当前推荐的 Ubuntu 启动与访问方式

### 启动

```bash
cd /home/ubuntu/agentserver
sudo docker compose up -d --build
```

### 查看状态

```bash
sudo docker compose ps
```

### 查看日志

```bash
sudo docker compose logs -f server
sudo docker compose logs -f sandboxproxy
sudo docker compose logs -f caddy
sudo docker compose logs -f llmproxy
```

### 正确访问入口

```text
http://119.45.153.133
```

### 不推荐的入口

```text
http://119.45.153.133:8080
```

## 后续建议

建议继续完成以下收尾工作：

1. 配置真实 `ANTHROPIC_API_KEY`
2. 使用正式公网域名替换 IP 访问
3. 为 `server` 镜像补充 Docker CLI，完成技能同步链路
4. 将 Ubuntu 云服务器流程继续固化到 README 和部署脚本
