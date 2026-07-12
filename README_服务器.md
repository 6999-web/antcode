# 添加新的可调度服务器

本文档说明如何把一台新服务器接入 antcode / agentserver 调度系统，作为新的 sandbox 计算节点使用。

## 目标

新服务器接入后，系统可以把新建容器调度到该服务器上运行。整体链路如下：

```text
主服务器 server
  -> 读取 sandbox_nodes 节点表
  -> 选择 online、心跳正常、容量足够的节点
  -> 调用新服务器 8090 端口
  -> 新服务器用 Docker 创建 agentserver-agent-course-pk 容器
```

## 示例信息

以下示例使用本次已经跑通的节点信息：

```text
主服务器 IP：119.45.153.133
主服务 API：http://119.45.153.133:8080

新服务器内网 IP：10.206.32.13
新服务器公网 IP：1.13.190.243
节点 ID：node-4
节点端口：8090
```

如果主服务器和新服务器在同一个内网，优先使用内网 IP。若主服务器无法访问内网 IP，则使用公网 IP。

## 第 1 步：准备新服务器 Docker

登录新服务器：

```bash
ssh ubuntu@1.13.190.243
```

检查 Docker：

```bash
sudo docker version
```

如果没有安装 Docker：

```bash
sudo apt update
sudo apt install -y docker.io
sudo systemctl enable --now docker
```

如果希望以后不用 `sudo docker`：

```bash
sudo usermod -aG docker $USER
```

执行后需要退出 SSH 并重新登录。

## 第 2 步：准备并加载节点镜像

新服务器必须有两个镜像：

```text
agentserver-sandboxnode:latest
agentserver-agent-course-pk:latest
```

在已有镜像的机器上导出：

```bash
docker save agentserver-sandboxnode:latest agentserver-agent-course-pk:latest | gzip > agentserver-node-images.tar.gz
```

上传到新服务器：

```bash
scp agentserver-node-images.tar.gz ubuntu@1.13.190.243:/tmp/
```

在新服务器加载：

```bash
sudo gunzip -c /tmp/agentserver-node-images.tar.gz | sudo docker load
```

确认镜像存在：

```bash
sudo docker images | grep -E 'agentserver-sandboxnode|agentserver-agent-course-pk'
```

## 第 3 步：在后台添加节点

打开主系统：

```text
http://119.45.153.133
```

进入：

```text
后台管理 -> 节点 -> 添加节点
```

填写示例：

```text
节点 ID：node-4
显示名称：node-4
节点 IP / 地址：1.13.190.243
监听端口：8090
CPU 核数：4
内存 GB：8
初始状态：online
主服务地址：http://119.45.153.133:8080
```

注意：`主服务地址` 必须填后端 API 可访问地址。本次环境应使用：

```text
http://119.45.153.133:8080
```

如果误填成 `http://119.45.153.133`，远程节点注册时可能出现：

```text
sandbox node register: server returned 404 Not Found
sandbox node heartbeat: server returned 404 Not Found
```

添加成功后，后台会生成一段远程服务器启动命令。

## 第 4 步：在新服务器启动 sandboxnode

在新服务器执行后台生成的命令。示例：

```bash
sudo docker rm -f agentserver-sandboxnode-node-4 >/dev/null 2>&1 || true

sudo docker run -d \
  --name agentserver-sandboxnode-node-4 \
  --restart unless-stopped \
  -p 8090:8090 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e SANDBOX_NODE_ID=node-4 \
  -e SANDBOX_NODE_TOKEN=<后台生成的 token> \
  -e SANDBOX_SERVER_URL=http://119.45.153.133:8080 \
  -e SANDBOX_NODE_INTERNAL_URL=http://1.13.190.243:8090 \
  -e SANDBOX_NODE_CAPACITY_CPU=4000 \
  -e SANDBOX_NODE_CAPACITY_MEMORY=8589934592 \
  -e AGENT_IMAGE=agentserver-agent-course-pk:latest \
  -e OPENCODE_WEBUI=pk \
  agentserver-sandboxnode:latest
```

检查本机节点服务：

```bash
sudo docker ps --filter name=agentserver-sandboxnode-node-4
sudo docker logs --tail=50 agentserver-sandboxnode-node-4
curl -i http://127.0.0.1:8090/healthz
```

如果使用节点离线包中的脚本，也可以执行：

```bash
SERVICE_NAME=agentserver-sandboxnode-node-4 sudo -E ./scripts/check-sandboxnode.sh
```

正常返回：

```json
{"ok":true,"node_id":"node-4"}
```

## 第 5 步：放行 8090 端口

sandboxnode 本机正常后，还必须保证主服务器可以访问新服务器的 8090 端口。

在云服务器安全组中添加入站规则：

```text
协议：TCP
端口：8090
来源：119.45.153.133/32
策略：允许
```

如果只是临时测试，可以放宽为：

```text
来源：0.0.0.0/0
```

正式环境建议只允许主服务器 IP。

如果新服务器启用了 `ufw`：

```bash
sudo ufw status
sudo ufw allow from 119.45.153.133 to any port 8090 proto tcp
```

在主服务器测试：

```bash
curl -i --max-time 5 http://1.13.190.243:8090/healthz
```

正常返回 `200 OK` 后，说明主服务器到新节点的反向访问已经打通。

## 第 6 步：确认节点进入调度池

在主服务器查看数据库：

```bash
docker compose exec -T postgres psql -U agentserver -d agentserver -c \
"select id,status,internal_url,capacity_cpu,used_cpu,capacity_memory,used_memory,last_heartbeat_at from sandbox_nodes where id='node-4';"
```

正常状态示例：

```text
id      node-4
status  online
url     http://1.13.190.243:8090
used    0
heartbeat_at 为最新时间
```

也可以在后台操作：

```text
后台管理 -> 节点 -> node-4 -> 检查
```

理想结果：

```text
状态：online
调度：可调度
心跳：正常
连通性：正常
```

## 第 7 步：创建容器验证调度

在普通工作区新建一个容器。

然后在主服务器查看最近容器：

```bash
docker compose exec -T postgres psql -U agentserver -d agentserver -c \
"select id,name,status,node_id,runtime_host,runtime_port from sandboxes order by created_at desc limit 5;"
```

如果看到：

```text
node_id = node-4
```

说明新服务器已经参与调度。

在新服务器也可以查看实际运行容器：

```bash
sudo docker ps
```

应能看到类似：

```text
cli-sandbox-xxxx   agentserver-agent-course-pk:latest
```

## 后台编辑和删除节点

节点接入后，可以在后台继续维护：

```text
后台管理 -> 节点
```

支持：

```text
编辑：名称、调度地址、token、CPU、内存、状态
删除：删除没有绑定容器的节点
```

删除节点前，建议先设置为：

```text
draining
```

这样新容器不会继续调度到该节点，已有容器仍可继续运行。

## 常见问题

### 1. Docker permission denied

错误：

```text
permission denied while trying to connect to the docker API
```

处理：

```bash
sudo docker ...
```

或者：

```bash
sudo usermod -aG docker $USER
```

重新登录 SSH 后生效。

### 2. 容器名冲突

错误：

```text
container name is already in use
```

处理：

```bash
sudo docker rm -f agentserver-sandboxnode-node-4
```

然后重新执行 `docker run`。

### 3. register / heartbeat 返回 404

错误：

```text
sandbox node register: server returned 404 Not Found
```

通常是 `SANDBOX_SERVER_URL` 写错。当前环境应写：

```text
http://119.45.153.133:8080
```

### 4. 本机 healthz 正常，主服务器访问超时

新服务器本机：

```bash
curl -i http://127.0.0.1:8090/healthz
```

正常，但主服务器：

```bash
curl -i --max-time 5 http://1.13.190.243:8090/healthz
```

超时，说明安全组或防火墙没有放行 `8090/tcp`。

### 5. 可以注册，但创建容器失败

检查新服务器是否有 agent 镜像：

```bash
sudo docker images | grep agentserver-agent
```

如果没有，需要重新加载：

```bash
sudo gunzip -c /tmp/agentserver-node-images.tar.gz | sudo docker load
```

## 最小检查清单

添加新服务器前确认：

```text
Docker 已安装
agentserver-sandboxnode:latest 已加载
agentserver-agent-course-pk:latest 已加载
后台已添加节点并生成 token
新服务器 sandboxnode 容器已启动
新服务器本机 127.0.0.1:8090/healthz 正常
主服务器能访问 http://节点IP:8090/healthz
后台节点状态 online、可调度、心跳正常
```
