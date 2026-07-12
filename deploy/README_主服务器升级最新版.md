# 主服务器升级到最新版系统

本次源码已包含：

- 节点管理后台默认主服务地址自动补 `:8080`
- 节点管理后台支持 `CSV` 批量导入节点
- 批量导入时系统可自动生成缺失的节点 token
- 导入完成后可直接复制带 token 的 `nodes.tokens.csv`

## 推荐升级方式

把源码更新包上传到主服务器后，在主服务器重新构建并重启系统。

## 1. 上传更新包

```bash
scp dist/agentserver-source-update-20260516.tar.gz ubuntu@81.70.202.191:/tmp/
```

## 2. 主服务器备份当前目录

假设主服务器项目目录是：

```text
~/agentserver
```

先备份：

```bash
ssh ubuntu@81.70.202.191
cd ~
cp -a agentserver agentserver.bak-20260516
```

## 3. 解压更新包覆盖代码

```bash
mkdir -p /tmp/agentserver-source-update
tar -xzf /tmp/agentserver-source-update-20260516.tar.gz -C /tmp/agentserver-source-update
rsync -av --delete /tmp/agentserver-source-update/ ~/agentserver/
cd ~/agentserver
```

## 4. 重建并启动最新版系统

```bash
docker compose build
docker compose up -d
```

如果你同时使用 `pk runtime` 相关镜像，建议补一遍：

```bash
docker compose -f docker-compose.yml -f docker-compose.pk-runtime.yml build
docker compose up -d
```

## 5. 升级后验证

### 主服务健康检查

```bash
curl -i http://127.0.0.1:8080/healthz
curl -i http://127.0.0.1:8081/v1/models
```

预期：

- `8080/healthz` 返回 `200`
- `8081/v1/models` 返回 `401 missing api key` 也算正常，说明 `llmproxy` 活着

### 后台功能验证

登录后台后检查：

- `管理后台 -> 节点`
- 是否出现 `批量导入` 按钮
- `添加节点` / `编辑节点` 时，`主服务地址` 是否默认带 `:8080`

## 6. 批量导入节点建议流程

1. 打开 `管理后台 -> 节点`
2. 点击 `批量导入`
3. 粘贴 `nodes.csv`
4. 设置默认 CPU、内存、状态
5. 导入完成后复制页面返回的 `nodes.tokens.csv`
6. 再用这份带 token 的结果做 Ansible 批量部署

## 注意

- 该更新包是 `源码更新包`，不是预构建镜像包
- 所以主服务器必须在覆盖代码后重新 `docker compose build`
- 如果主服务器是纯离线环境，需要先确保它已有构建所需基础镜像
