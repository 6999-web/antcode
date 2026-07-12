# 历史设计稿说明

`docs/plans/` 目录主要保存阶段性设计稿、评估稿和实现计划。

请注意：

- 其中部分文档仍然记录了早期的“子域名路由”方案
- 当前系统的实际实现已经切换为“统一入口 + 路径路由”
- 当前应以仓库代码、[README.md](/D:/agentserver/README.md) 和 [api-reference.md](/D:/agentserver/docs/api-reference.md) 为准

当前生效的本地访问方式：

```text
https://localhost.direct
https://localhost.direct/sandbox/<sandboxId>/...
```

当前多节点部署方案：

- [多节点 Kubernetes Sandbox 集群技术方案](./2026-04-25-multi-node-k8s-sandbox-architecture.md)
