# 主服务器批量部署说明

本目录已经整理好了公网批量部署 `sandboxnode` 所需的文件，主服务器地址固定为：

```text
81.70.202.191
```

## 打包内容

- `ansible/inventory.ini`
  25 台节点的 Ansible inventory，已从 `nodes.tokens.csv` 生成
- `ansible/group_vars/all.yml`
  全局变量，已经指向主服务器 `81.70.202.191:8080` 和 `81.70.202.191:8081`
- `ansible/playbooks/deploy_nodes.yml`
  批量部署节点
- `ansible/playbooks/check_nodes.yml`
  批量检查节点
- `ansible/install_requirements.sh`
  安装 `ansible` 和 `sshpass`
- `ansible/run_deploy.sh`
  执行批量部署
- `ansible/run_check.sh`
  执行批量检查
- `nodes.tokens.csv`
  节点清单模板，`token` 列应回填主系统后台生成的真实 token
- `packages/agentserver-node-offline.tar.gz`
  节点离线包

## 回到主服务器后怎么执行

如果你不想先装 `ansible`，现在也可以直接用脚本版批量安装：

```bash
python3 deploy/install_nodes.py --limit node-a
```

这个脚本会自动：

- 读取 `deploy/nodes.tokens.csv`
- 把 `dist/agentserver-node-offline.tar.gz` 传到目标节点
- 自动安装 `docker.io`
- 解压离线包并 `docker load`
- 启动 `agentserver-sandboxnode-<node_id>`
- 在节点本机轮询 `http://127.0.0.1:8090/healthz`

常用示例：

```bash
# 先只跑 1 台
python3 deploy/install_nodes.py --limit node-a

# 先看命令，不实际执行
python3 deploy/install_nodes.py --limit node-a --dry-run

# 全量执行
python3 deploy/install_nodes.py
```

脚本默认使用：

- 主服务地址：`http://81.70.202.191:8080`
- llmproxy 地址：`http://81.70.202.191:8081/v1`
- 节点离线包：`dist/agentserver-node-offline.tar.gz`

如果你以后换主服务器，可以显式指定：

```bash
python3 deploy/install_nodes.py \
  --server-url http://<主服务IP>:8080 \
  --llm-url http://<主服务IP>:8081/v1
```

### 1. 上传执行包到主服务器

把下面这个压缩包传到主服务器：

```text
dist/agentserver-node-batch-deploy.tar.gz
```

例如：

```bash
scp dist/agentserver-node-batch-deploy.tar.gz ubuntu@81.70.202.191:/tmp/
```

### 2. 在主服务器解压

```bash
ssh ubuntu@81.70.202.191
mkdir -p ~/agentserver-node-batch-deploy
tar -xzf /tmp/agentserver-node-batch-deploy.tar.gz -C ~/agentserver-node-batch-deploy
cd ~/agentserver-node-batch-deploy
```

### 3. 先确认主服务器本身条件

必须保证主服务器已经：

- 主系统已启动
- `http://81.70.202.191:8080/healthz` 正常
- `http://81.70.202.191:8081/` 可访问
- 对 25 台节点开放 `8080/tcp`、`8081/tcp`

建议检查：

```bash
curl -i http://127.0.0.1:8080/healthz
curl -i http://127.0.0.1:8081/
```

### 4. 在后台录入节点

必须在主系统后台先创建节点记录，且每个节点的 token 要回填到 `nodes.tokens.csv`，然后再生成 `ansible/inventory.ini`。

节点字段建议：

- 节点 ID：建议使用稳定且可读的命名，例如 `node-a`、`node-b`、`node-c`
- 地址：填节点公网 IP
- 端口：`8090`
- CPU：`4`
- 内存：`4`
- 主服务地址：`http://81.70.202.191:8080`
- 节点 Token：使用后台自动生成值，不要手工自定义

### 5. 回填后台 token 到清单

编辑：

```bash
cd ~/agentserver-node-batch-deploy
nano nodes.tokens.csv
```

把后台里每个节点自动生成的 token，填到对应行的 `token` 列。

### 6. 重新生成 inventory

```bash
python3 generate_ansible_inventory.py nodes.tokens.csv
```

如果有任何节点的 `token` 没填，脚本会直接报错并阻止继续部署。

### 7. 安装依赖

```bash
cd ~/agentserver-node-batch-deploy/ansible
chmod +x install_requirements.sh run_deploy.sh run_check.sh
./install_requirements.sh
```

### 8. 先做小批量试跑

建议先跑 3 台：

```bash
./run_deploy.sh --limit node-a,node-b,node-c
```

### 9. 验证试跑节点

```bash
./run_check.sh --limit node-a,node-b,node-c
```

主服务器也可以查数据库：

```bash
docker compose exec -T postgres psql -U agentserver -d agentserver -c \
"select id,status,internal_url,last_heartbeat_at from sandbox_nodes order by id;"
```

### 10. 全量部署 25 台

试跑通过后：

```bash
./run_deploy.sh
./run_check.sh
```

## 注意事项

### 主服务器端口

主服务器必须允许节点访问：

- `8080/tcp`
- `8081/tcp`

### 节点端口

每台节点必须允许主服务器访问：

- `8090/tcp`

### inventory 里的密码

`inventory.ini` 当前使用明文密码，是为了快速落地。正式长期使用建议改成 SSH key 或 Ansible Vault。
