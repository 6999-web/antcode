# 多节点 Kubernetes Sandbox 集群技术方案

日期：2026-04-25  
适用范围：`agentserver` 从单机 Docker sandbox 扩展到 20-30 台 8 核服务器组成的多节点容器资源池  
当前路由前提：系统已经改造为统一入口 + 路径路由，例如 `/sandbox/{sandboxId}/preview/{port}/`

## 1. 背景

当前系统在单机部署时，sandbox 容器由本机 Docker 创建和管理：

```text
agentserver -> Docker socket -> 本机 sandbox 容器
```

这种模式适合单台服务器，但无法使用其他服务器的 CPU、内存和磁盘资源。如果内网没有 100 核、200 核的大服务器，而是提供 20 台、30 台 8 核服务器，则应将这些服务器组成 Kubernetes 集群，让 Kubernetes 统一调度每个 sandbox 容器。

目标不是让 `agentserver` 直接 SSH 到每台服务器，也不是连接多台机器的 Docker daemon，而是改为：

```text
agentserver -> Kubernetes API -> Sandbox CR / Pod / PVC / Service -> worker 节点运行 sandbox
```

## 2. 总体结论

技术上可行，且当前仓库已经具备基础：

- `cmd/serve.go` 已支持 `--backend docker` 和 `--backend k8s`
- `internal/container/manager.go` 是单机 Docker backend
- `internal/sandbox/manager.go` 是 Kubernetes backend
- `internal/namespace/manager.go` 已具备 workspace namespace 和 NetworkPolicy 基础
- Helm 部署已经按 `--backend k8s` 方向组织

后续重点不是重写系统，而是把 Kubernetes backend 补齐为生产可用：

1. 为 sandbox Pod 增加 `resources.requests`
2. 增加 `nodeSelector` / `tolerations`，让 sandbox 只运行在指定 worker 节点
3. 将 sandboxproxy 的目标从 Pod IP 升级为 Kubernetes Service DNS
4. 为每个 workspace namespace 增加 `ResourceQuota` / `LimitRange`
5. 准备集群存储、镜像仓库、监控和日志

## 3. 目标架构

```text
用户浏览器
  |
  | http://<入口IP或域名>/sandbox/{sandboxId}/preview/5173/
  v
Caddy / Ingress
  |
  v
sandboxproxy
  |
  | http://agent-sandbox-{shortId}.{workspaceNamespace}.svc.cluster.local:5173
  v
Kubernetes Service
  |
  v
某台 worker 节点上的 sandbox Pod
```

业务层只暴露统一路径：

```text
/sandbox/{sandboxId}/
/sandbox/{sandboxId}/preview/{port}/
/api/tunnel/{sandboxId}
```

用户不需要知道 sandbox 实际运行在哪台服务器。

## 4. 集群控制方式

### 4.1 控制链路

`agentserver` 不直接控制每台服务器，而是通过 Kubernetes API 控制集群资源：

```text
agentserver
  -> Kubernetes API Server
  -> 创建 / 更新 / 删除 Sandbox CR、Service、PVC、Namespace、ResourceQuota
  -> Kubernetes scheduler 选择 worker 节点
  -> kubelet 在对应节点启动 sandbox 容器
```

### 4.2 agentserver 运行方式

生产环境建议将 `agentserver` 部署在 Kubernetes 集群内，使用 ServiceAccount 访问 Kubernetes API：

```text
agentserver Pod
  -> InClusterConfig
  -> ServiceAccount token
  -> RBAC 授权
  -> Kubernetes API
```

不建议生产环境依赖本地 `kubeconfig`。

### 4.3 需要授权的 Kubernetes 资源

`agentserver` 至少需要控制：

```text
namespaces
pods
services
persistentvolumeclaims
networkpolicies
resourcequotas
limitranges
sandboxes.agents.x-k8s.io
sandboxes/status.agents.x-k8s.io
```

权限应通过 Helm 中的 ServiceAccount、ClusterRole、ClusterRoleBinding 提供。

## 5. 每台服务器需要准备的环境

### 5.1 基础规格建议

每台 worker 节点建议：

```text
操作系统：Ubuntu 22.04 LTS / Ubuntu 24.04 LTS
CPU：8 核
内存：16 GiB 起，推荐 32 GiB
磁盘：SSD，至少 200 GiB，推荐独立数据盘
网络：所有节点内网互通
容器运行时：containerd
Kubernetes 组件：kubelet / kubeadm / kubectl
CNI：Cilium 或 Calico
存储：Longhorn / Rook Ceph / NFS / 云厂商 CSI
```

### 5.2 所有节点统一初始化

关闭 swap：

```bash
sudo swapoff -a
```

加载内核模块：

```bash
sudo modprobe overlay
sudo modprobe br_netfilter
```

配置内核参数：

```bash
cat <<EOF | sudo tee /etc/sysctl.d/k8s.conf
net.bridge.bridge-nf-call-iptables = 1
net.bridge.bridge-nf-call-ip6tables = 1
net.ipv4.ip_forward = 1
EOF

sudo sysctl --system
```

安装并启用 containerd：

```bash
sudo apt-get update
sudo apt-get install -y containerd
sudo mkdir -p /etc/containerd
containerd config default | sudo tee /etc/containerd/config.toml
sudo systemctl restart containerd
sudo systemctl enable containerd
```

containerd 需要使用 systemd cgroup：

```toml
SystemdCgroup = true
```

安装 Kubernetes 组件：

```bash
sudo apt-get install -y kubelet kubeadm kubectl
sudo apt-mark hold kubelet kubeadm kubectl
```

### 5.3 control-plane 节点

测试环境可以先使用单 control-plane：

```bash
sudo kubeadm init --pod-network-cidr=10.244.0.0/16
```

生产环境建议至少 3 个 control-plane 节点，避免单点故障。

初始化后配置 `kubectl`：

```bash
mkdir -p $HOME/.kube
sudo cp /etc/kubernetes/admin.conf $HOME/.kube/config
sudo chown $(id -u):$(id -g) $HOME/.kube/config
```

然后安装 CNI，例如 Cilium 或 Calico。

### 5.4 worker 节点

每台 worker 使用 `kubeadm join` 加入集群：

```bash
sudo kubeadm join <control-plane-ip>:6443 --token <token> \
  --discovery-token-ca-cert-hash sha256:<hash>
```

检查节点状态：

```bash
kubectl get nodes -o wide
```

### 5.5 sandbox 专用节点标记

建议将一批 worker 专门用于运行用户 sandbox：

```bash
kubectl label node worker-1 agentserver/sandbox=true
kubectl label node worker-2 agentserver/sandbox=true
```

如果要阻止普通业务 Pod 调度到 sandbox 节点，可以加 taint：

```bash
kubectl taint node worker-1 agentserver/sandbox=true:NoSchedule
```

对应 sandbox Pod 需要配置 `nodeSelector` 和 `tolerations`。

## 6. 镜像和网络准备

### 6.1 镜像仓库

内网环境建议准备私有镜像仓库：

```text
Harbor
registry:2
云厂商私有镜像仓库
```

所有节点都要能拉取：

```text
agentserver
sandboxproxy
llmproxy
agentserver-agent
opencode sandbox image
openclaw image
nanoclaw image
claudecode image
agent-sandbox-controller image
postgres image
```

如果内网不能访问公网镜像仓库，需要提前同步镜像，并配置 containerd registry mirror。

### 6.2 网络端口

节点之间至少要保证：

```text
6443       Kubernetes API
10250      kubelet
80/443     入口流量
CNI 端口   取决于 Cilium / Calico 配置
```

sandbox Pod 需要能访问：

```text
Kubernetes DNS
agentserver service
llmproxy service
模型 API 或内网模型代理
镜像仓库
必要的外部网络
```

## 7. 存储准备

多节点环境不能依赖本机 Docker volume。所有需要持久化的数据必须使用 Kubernetes PVC。

系统至少需要：

```text
PostgreSQL 数据
workspace drive
sandbox session-data
```

推荐方案：

```text
测试 / 中小规模：Longhorn
生产 / 更高可靠性：Rook Ceph
简单内网环境：NFS
云环境：云厂商 CSI
```

访问模式选择：

```text
ReadWriteOnce：适合单个 sandbox 独占一个卷
ReadWriteMany：适合多个 sandbox 共享 workspace drive
```

如果后续希望同一个 workspace 被多个 sandbox 同时挂载，优先选 RWX 存储，例如 NFS 或 CephFS。

## 8. 代码改造方案

### 8.1 增加 resources.requests

位置：

```text
internal/sandbox/manager.go
```

当前 K8s sandbox 容器主要设置了 `limits`。多节点调度必须增加 `requests`，否则 Kubernetes scheduler 无法准确判断节点资源是否足够。

目标：

```go
Resources: corev1.ResourceRequirements{
    Requests: corev1.ResourceList{
        corev1.ResourceMemory: memoryQuantity(opts.Memory),
        corev1.ResourceCPU:    cpuQuantity(opts.CPU),
    },
    Limits: corev1.ResourceList{
        corev1.ResourceMemory: memoryQuantity(opts.Memory),
        corev1.ResourceCPU:    cpuQuantity(opts.CPU),
    },
}
```

资源建议：

```text
默认 sandbox：1000m CPU / 2Gi memory
普通最大值：2000m CPU / 4Gi memory
单个 sandbox 硬上限：不建议超过 4000m CPU
```

对于 8 核 worker，不应允许单个 sandbox 申请 20 核、100 核这类无法调度的规格。

### 8.2 增加 nodeSelector / tolerations

位置：

```text
internal/sandbox/config.go
internal/sandbox/manager.go
deploy/helm/agentserver/values.yaml
deploy/helm/agentserver/templates/deployment.yaml
```

目标是在 sandbox PodSpec 中加入：

```yaml
nodeSelector:
  agentserver/sandbox: "true"

tolerations:
  - key: "agentserver/sandbox"
    operator: "Equal"
    value: "true"
    effect: "NoSchedule"
```

这样用户 sandbox 只会运行在专用 worker 节点上。

### 8.3 Pod IP 改为 Service DNS

位置：

```text
internal/sandbox/manager.go
internal/sandboxproxy/opencode_proxy.go
internal/sbxstore/store.go
internal/db/sandboxes.go
```

当前 sandboxproxy 使用数据库里的 `pod_ip` 作为代理目标。这个方案在 Pod 重启、驱逐、跨节点重建后容易失效。

建议改为每个 sandbox 创建一个 Kubernetes Service：

```yaml
apiVersion: v1
kind: Service
metadata:
  name: agent-sandbox-6otprff0
  namespace: agent-ws-xxxx
spec:
  clusterIP: None
  selector:
    agentserver.io/sandbox-name: agent-sandbox-6otprff0
```

然后 `StartContainerWithIP()` 返回：

```text
agent-sandbox-6otprff0.agent-ws-xxxx.svc.cluster.local
```

这样 sandboxproxy 实际代理到：

```text
http://agent-sandbox-6otprff0.agent-ws-xxxx.svc.cluster.local:5173
http://agent-sandbox-6otprff0.agent-ws-xxxx.svc.cluster.local:4096
```

Service DNS 比 Pod IP 更稳定，Pod 重启或换节点后不需要修改外部访问 URL。

### 8.4 namespace ResourceQuota / LimitRange

位置：

```text
internal/namespace/manager.go
```

每个 workspace namespace 应该创建：

```text
ResourceQuota
LimitRange
NetworkPolicy
```

示例：

```yaml
apiVersion: v1
kind: ResourceQuota
metadata:
  name: agentserver-workspace-quota
spec:
  hard:
    requests.cpu: "16"
    requests.memory: "32Gi"
    limits.cpu: "32"
    limits.memory: "64Gi"
    pods: "20"
```

业务数据库配额可以提前拦截超额请求，Kubernetes ResourceQuota 负责最终兜底。

### 8.5 调度失败原因返回

当资源不足时，Kubernetes 会让 Pod 处于 Pending，并在 Event 中记录原因，例如：

```text
0/20 nodes are available: insufficient cpu
```

建议在 `waitForReady()` 超时或失败时读取 Pod Events，并将关键信息写入 sandbox metadata 或返回给前端。

这样用户看到的不是单纯的 “sandbox not ready”，而是：

```text
集群资源不足：当前没有节点满足 4 CPU / 8Gi 内存请求
```

## 9. 部署配置建议

Helm values 建议增加或确认：

```yaml
sandbox:
  namespacePrefix: agent-ws
  sessionStorageClassName: longhorn
  sessionStorageSize: 5Gi
  nodeSelector:
    agentserver/sandbox: "true"
  tolerations:
    - key: "agentserver/sandbox"
      operator: "Equal"
      value: "true"
      effect: "NoSchedule"
  networkPolicy:
    enabled: true
    denyCIDRs:
      - 10.0.0.0/8
      - 172.16.0.0/12
      - 192.168.0.0/16

platform:
  defaultQuotas:
    maxSandboxCpu: 2000
    maxSandboxMemory: 4294967296
    workspaceMaxSandboxes: 20
    workspaceMaxTotalCpu: 16000
    workspaceMaxTotalMemory: 34359738368
```

如果 sandbox 需要访问内网模型服务或指定 API，`denyCIDRs` 需要按实际网络放行，不要盲目全部禁止。

## 10. 前后端项目在 sandbox 内的端口规范

sandbox 内运行的服务必须监听 `0.0.0.0`，不能只监听 `127.0.0.1`。

Vue / Vite：

```bash
npm run dev -- --host 0.0.0.0 --port 5173
```

React / Vite：

```bash
npm run dev -- --host 0.0.0.0 --port 5173
```

FastAPI：

```bash
uvicorn main:app --host 0.0.0.0 --port 8002
```

Flask：

```bash
flask run --host 0.0.0.0 --port 8002
```

前端访问后端时，推荐使用相对路径：

```text
/api/...
```

并在 Vite 中代理到容器内后端：

```js
server: {
  host: "0.0.0.0",
  port: 5173,
  proxy: {
    "/api": {
      target: "http://127.0.0.1:8002",
      changeOrigin: true
    }
  }
}
```

不要在前端代码中写死：

```text
http://localhost:8002
http://127.0.0.1:8002
```

浏览器里的 `localhost` 是用户本机，不是 sandbox 容器。

## 11. 实施计划

### 阶段一：三节点验证

目标：先用 3 台 8 核服务器验证 K8s backend 可用。

任务：

1. 搭建 1 个 control-plane + 2 个 worker
2. 安装 CNI 和存储插件
3. 部署 agentserver Helm chart
4. 确认 `--backend k8s`
5. 创建 sandbox
6. 访问 `/sandbox/{id}/`
7. 在 sandbox 内运行 Vue 5173
8. 访问 `/sandbox/{id}/preview/5173/`

验收：

```text
OpenCode 可打开
Vue preview 可打开
WebSocket / tunnel 正常
Pod 可调度到不同 worker
```

### 阶段二：生产化改造

任务：

1. 增加 `resources.requests`
2. 增加 `nodeSelector` / `tolerations`
3. 引入 Service DNS 替代 Pod IP
4. 增加 namespace `ResourceQuota` / `LimitRange`
5. 补调度失败原因返回
6. 补 Helm values 配置

验收：

```text
sandbox 只调度到带标签的 worker
资源不足时创建失败并返回明确原因
Pod 重启后 preview URL 仍然可用
workspace 超出 quota 时无法继续创建 sandbox
```

### 阶段三：扩容到 20-30 台

任务：

1. 扩容 worker 节点
2. 配置私有镜像仓库
3. 配置监控、日志、告警
4. 配置数据库备份
5. 压测并发 sandbox 创建和访问

验收：

```text
多 sandbox 并发打开正常
多节点资源分布合理
节点故障后已有 sandbox 有明确状态
新 sandbox 不会调度到故障节点
```

## 12. 运维检查命令

查看节点：

```bash
kubectl get nodes -o wide
```

查看 sandbox namespace：

```bash
kubectl get ns | grep agent-ws
```

查看 sandbox Pod：

```bash
kubectl get pods -A -l managed-by=agentserver -o wide
```

查看某个 namespace 资源：

```bash
kubectl get all,pvc,resourcequota,limitrange,networkpolicy -n agent-ws-xxxx
```

查看调度失败原因：

```bash
kubectl describe pod <pod-name> -n agent-ws-xxxx
kubectl get events -n agent-ws-xxxx --sort-by=.lastTimestamp
```

查看资源使用：

```bash
kubectl top nodes
kubectl top pods -A
```

## 13. 风险和注意事项

### 13.1 不能继续依赖 Docker 单机模式

Docker backend 只能管理当前机器上的容器，无法自然使用其他服务器资源。多服务器方案必须切换到 K8s backend。

### 13.2 Pod IP 不适合做长期代理目标

Pod IP 在重启、驱逐、重新调度后会变化。生产环境应使用 Service DNS。

### 13.3 只设置 limits 不够

Kubernetes 调度主要看 `requests`。没有 requests 时，节点可能被过度调度。

### 13.4 存储必须提前定

如果没有集群存储，sandbox 换节点后数据可能不可用。生产前必须明确 PVC 的 storageClass 和访问模式。

### 13.5 8 核节点不能承载超大规格 sandbox

如果 worker 节点只有 8 核，单个 sandbox 的最大 CPU 不应超过节点可调度资源。平台应限制用户申请 20 核、100 核这类规格。

## 14. 最终目标

最终系统应形成三层职责：

```text
运维人员：
  维护 Kubernetes 集群、节点、镜像仓库、存储、监控和备份

agentserver：
  通过 Kubernetes API 创建和管理 workspace namespace、quota、sandbox、service、pvc

用户：
  在平台里创建、打开、暂停、恢复、删除自己的 sandbox
```

用户访问始终保持统一路径：

```text
http://<入口IP或域名>/sandbox/{sandboxId}/
http://<入口IP或域名>/sandbox/{sandboxId}/preview/{port}/
```

底层 sandbox 可以被调度到任意 worker 节点，由 Kubernetes 负责资源分配和容器生命周期管理。
