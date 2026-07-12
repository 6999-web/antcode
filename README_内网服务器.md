# 内网版：添加新的可调度服务器

本文档说明在纯内网环境中，如何把一台新服务器接入 antcode / agentserver 调度系统，作为新的 sandbox 计算节点使用。

公网部署流程请看 `README_服务器.md`。本文件只讨论内网 IP 部署。

## 核心原则

内网版不要使用公网 IP。主系统入口、节点注册地址、节点调度地址都优先使用内网 IP。

示例：

```text
主服务器内网 IP：10.206.32.9
新节点内网 IP：10.206.32.13
```

对应配置：

```text
浏览器入口：http://10.206.32.9
BASE_DOMAIN=10.206.32.9
SANDBOX_SERVER_URL=http://10.206.32.9:8080
SANDBOX_NODE_INTERNAL_URL=http://10.206.32.13:8090
```

注意：远程节点注册建议直连主服务 `8080` 端口，不要走 `80` 端口。`80` 是浏览器入口，由 Caddy 代理；节点注册和心跳属于内部 API，直连 `8080` 更简单稳定。

## 第 1 步：主服务器配置内网入口

在主服务器项目目录中编辑 `.env`：

```bash
cd ~/agentserver
nano .env
```

设置：

```env
BASE_DOMAIN=10.206.32.9
AGENT_IMAGE=agentserver-agent-course-pk:latest
AGENT_NETWORK_MODE=agentserver_default
OPENCODE_WEBUI=pk
OPENCODE_CONFIG_CONTENT={"provider":{"anthropic":{"options":{"baseURL":"http://llmproxy:8081/v1"}}}}
```

重启主系统：

```bash
docker compose down
docker compose up -d
```

检查：

```bash
curl -i http://10.206.32.9/
curl -i http://10.206.32.9/login
curl -i http://10.206.32.9:8080/healthz
```

正常情况下，主页面和登录页返回 `200 OK`，`8080/healthz` 也能访问。

## 第 2 步：准备新节点服务器

登录新节点：

```bash
ssh ubuntu@10.206.32.13
```

检查 Docker：

```bash
sudo docker version
```

如果没有 Docker：

```bash
sudo apt update
sudo apt install -y docker.io
sudo systemctl enable --now docker
```

如果希望以后不用 `sudo docker`：

```bash
sudo usermod -aG docker $USER
```

执行后退出 SSH 并重新登录。

## 第 3 步：加载节点镜像

新节点必须有两个镜像：

```text
agentserver-sandboxnode:latest
agentserver-agent-course-pk:latest
```

在已有镜像的机器上导出：

```bash
docker save agentserver-sandboxnode:latest agentserver-agent-course-pk:latest | gzip > agentserver-node-images.tar.gz
```

上传到新节点：

```bash
scp agentserver-node-images.tar.gz ubuntu@10.206.32.13:/tmp/
```

在新节点加载：

```bash
sudo gunzip -c /tmp/agentserver-node-images.tar.gz | sudo docker load
```

确认镜像存在：

```bash
sudo docker images | grep -E 'agentserver-sandboxnode|agentserver-agent-course-pk'
```

## 第 4 步：后台添加内网节点

打开主系统：

```text
http://10.206.32.9
```

进入：

```text
后台管理 -> 节点 -> 添加节点
```

填写示例：

```text
节点 ID：node-5
显示名称：node-5
节点 IP / 地址：10.206.32.13
监听端口：8090
CPU 核数：4
内存 GB：8
初始状态：online
主服务地址：http://10.206.32.9:8080
```

其中最关键的是：

```text
主服务地址：http://主服务器内网IP:8080
节点地址：http://节点内网IP:8090
```

添加成功后，后台会生成一段节点启动命令。

## 第 5 步：在新节点启动 sandboxnode

在新节点执行后台生成的命令。示例：

```bash
sudo docker rm -f agentserver-sandboxnode-node-5 >/dev/null 2>&1 || true

sudo docker run -d \
  --name agentserver-sandboxnode-node-5 \
  --restart unless-stopped \
  -p 8090:8090 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e SANDBOX_NODE_ID=node-5 \
  -e SANDBOX_NODE_TOKEN=<后台生成的 token> \
  -e SANDBOX_SERVER_URL=http://10.206.32.9:8080 \
  -e SANDBOX_NODE_INTERNAL_URL=http://10.206.32.13:8090 \
  -e SANDBOX_NODE_CAPACITY_CPU=4000 \
  -e SANDBOX_NODE_CAPACITY_MEMORY=8589934592 \
  -e AGENT_IMAGE=agentserver-agent-course-pk:latest \
  -e OPENCODE_WEBUI=pk \
  agentserver-sandboxnode:latest
```

检查节点本机服务：

```bash
sudo docker ps --filter name=agentserver-sandboxnode-node-5
sudo docker logs --tail=50 agentserver-sandboxnode-node-5
curl -i http://127.0.0.1:8090/healthz
```

如果使用节点离线包中的脚本，也可以执行：

```bash
SERVICE_NAME=agentserver-sandboxnode-node-5 sudo -E ./scripts/check-sandboxnode.sh
```

正常返回：

```json
{"ok":true,"node_id":"node-5"}
```

如果日志中没有 `register returned 404` 或 `heartbeat returned 404`，说明节点能正常连到主服务。

## 第 6 步：主服务器检查节点连通性

回到主服务器，测试是否能访问新节点：

```bash
curl -i --max-time 5 http://10.206.32.13:8090/healthz
```

正常返回 `200 OK` 后，说明主服务器可以调度该节点。

也可以查看数据库：

```bash
docker compose exec -T postgres psql -U agentserver -d agentserver -c \
"select id,status,internal_url,capacity_cpu,used_cpu,capacity_memory,used_memory,last_heartbeat_at from sandbox_nodes where id='node-5';"
```

理想结果：

```text
status = online
internal_url = http://10.206.32.13:8090
last_heartbeat_at 是最新时间
```

## 第 7 步：创建容器验证调度

在系统里新建一个容器。

然后在主服务器查看最近容器：

```bash
docker compose exec -T postgres psql -U agentserver -d agentserver -c \
"select id,name,status,node_id,runtime_host,runtime_port from sandboxes order by created_at desc limit 5;"
```

如果看到：

```text
node_id = node-5
```

说明新内网节点已经进入调度池。

在新节点也可以查看实际容器：

```bash
sudo docker ps
```

应能看到类似：

```text
cli-sandbox-xxxx   agentserver-agent-course-pk:latest
```

## 内网版常见问题

### 1. register / heartbeat 返回 404

通常是 `SANDBOX_SERVER_URL` 写错。

内网版应写：

```text
http://主服务器内网IP:8080
```

例如：

```text
http://10.206.32.9:8080
```

不要写成：

```text
http://10.206.32.9
```

因为 `80` 端口是 Caddy 浏览器入口，内部节点 API 可能会被 Caddy 白名单拦截。

### 2. 节点本机 healthz 正常，主服务器访问超时

新节点本机：

```bash
curl -i http://127.0.0.1:8090/healthz
```

正常，但主服务器：

```bash
curl -i --max-time 5 http://10.206.32.13:8090/healthz
```

超时，说明主服务器到新节点的内网路由、防火墙或安全策略没有放通。

需要确认：

```text
两台机器是否在同一内网
主服务器能否 ping / curl 新节点内网 IP
新节点 8090/tcp 是否允许主服务器访问
```

### 3. 后台节点显示 online，但不可调度

检查：

```text
节点状态是否为 online
心跳是否超过 2 分钟未更新
capacity_cpu / capacity_memory 是否足够
used_cpu / used_memory 是否已满
是否被设置为 draining
```

可以在后台节点页面点击“检查”，也可以查数据库。

### 4. 旧公网节点残留

如果从公网测试环境切到内网环境，数据库里可能还残留：

```text
http://119.x.x.x
http://175.x.x.x
http://1.x.x.x
```

正式内网环境建议在后台删除这些公网节点，或者把它们编辑为内网 IP。

删除前建议先把节点状态改为：

```text
draining
```

确认没有容器绑定后再删除。

## 最小检查清单

```text
主服务器 .env 已设置 BASE_DOMAIN=主服务器内网IP
浏览器可以打开 http://主服务器内网IP
主服务器 8080 健康检查正常
新节点 Docker 已安装
新节点已加载 agentserver-sandboxnode:latest
新节点已加载 agentserver-agent-course-pk:latest
后台已添加节点并生成 token
SANDBOX_SERVER_URL 使用 http://主服务器内网IP:8080
SANDBOX_NODE_INTERNAL_URL 使用 http://节点内网IP:8090
新节点 127.0.0.1:8090/healthz 正常
主服务器能访问 http://节点内网IP:8090/healthz
后台节点心跳正常、可调度
新建容器可以调度到该节点
```
