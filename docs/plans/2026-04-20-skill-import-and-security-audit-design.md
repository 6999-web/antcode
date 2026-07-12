# 外部 Skill 导入、操作日志与安全审计设计

**Date**: 2026-04-20  
**Status**: Draft  
**Depends On**:
- `docs/plans/2026-04-15-teaching-platform-system-design.md`
- `docs/plans/2026-04-16-skill-system-backlog.md`
- `docs/audit-report-2026-03-13.md`

## 1. 背景与目标

当前仓库已经具备两类重要基础能力：

1. 技能基础
   - 平台已经有 `skill_candidates` 数据模型和异步提取流程。
   - OpenCode 原生支持从本地目录、额外路径和远程 URL 发现 `SKILL.md`。
2. 安全基础
   - 平台已经有 sandbox 资源配额、容器权限收敛、Kubernetes NetworkPolicy 基础。
   - 但现有“审计”主要是 `agent_interactions`，偏多 Agent 协作轨迹，不足以承担安全治理。

本设计要解决两个紧密相关的问题：

- 让平台可以导入外部已编写好的 Skills，经过治理后直接复用到 OpenCode 实训容器
- 让平台具备面向“容器对外滥用”的操作留痕、安全审计、风险检测和处置能力，避免用户利用容器攻击第三方网站、扫描目标或实施其他不当行为

## 2. 设计原则

- 复用优先：优先复用 OpenCode 已有 skill 发现机制，不重复造运行时轮子。
- 治理先行：外部 skill 不是“下载即上线”，必须可追踪来源、状态、版本和发布范围。
- 预防优先于审计：安全审计不是替代网络控制，而是配合出口控制、限额和自动处置。
- 原子追责：任何技能导入、审核、发布、注入、封禁、处置动作都应可回溯到用户、时间和对象。
- 分层落地：先跑通核心闭环，再扩展自动化检测和更细粒度的运营能力。

## 3. 当前状态评估

### 3.1 已有能力

- 技能候选生成
  - `internal/db/migrations/016_teaching_memory_pipeline.sql`
  - `internal/server/archive_jobs.go`
  - `internal/server/skill_jobs.go`
  - `internal/server/opencode_generation.go`
- OpenCode skill 发现与暴露
  - `opencode/packages/opencode/src/skill/skill.ts`
  - `opencode/packages/opencode/src/server/server.ts`
  - `opencode/packages/web/src/content/docs/skills.mdx`
- 后台已有技能候选列表入口
  - `internal/server/admin_knowledge.go`
  - `web/src/components/AdminPanel.tsx`
- 资源限制与容器安全基础
  - `internal/server/quota.go`
  - `internal/container/config.go`
  - `internal/container/manager.go`
  - `internal/namespace/manager.go`

### 3.2 主要缺口

#### 技能侧

- 没有外部 skill 源管理
- 没有正式 `skills` 表和 revision 历史
- 没有 candidate -> approved skill -> published skill 的完整状态流转
- 没有将已发布 skill 物化到 OpenCode 可发现目录的正式发布链路
- 没有 skill 使用记录和注入记录

#### 安全侧

- 现有 `agent_interactions` 不是账户操作日志/安全审计
- 缺少用户与管理员操作审计
- 缺少运行期网络风险事件模型
- 缺少安全告警、事件升级、自动暂停等处置闭环
- Docker 后端缺少和 K8s NetworkPolicy 对等的细粒度出口控制方案

## 4. 总体方案

## 4.1 统一治理视角

本方案把“Skill 管理”“操作日志”和“安全审计”放到同一个治理域里处理：

- Skill 管理负责“什么知识/能力可以进入平台并在容器里被复用”
- 操作日志负责“谁引入了什么、它在什么范围内被启用、谁进行了审核和发布”
- 安全审计负责“运行时是否触发风险行为，以及是否需要处置”

最终闭环如下：

```text
外部 Skill 源 / 平台生成 Candidate
  -> 审核
  -> 正式 Skill
  -> 发布到指定范围
  -> 注入 OpenCode sandbox
  -> 记录 Skill 注入与使用
  -> 采集运行期安全事件
  -> 命中规则时告警 / 暂停 / 隔离 / 人工复核
```

## 4.2 范围模型

Skill 与安全策略都采用统一范围模型：

- `global`: 全平台可见，仅管理员可发布
- `course`: 课程级，可供教学班统一复用
- `workspace`: 工作区级，适合班级项目或教师小组
- `user`: 个人级，仅创建者可用或可见

## 5. 外部 Skill 导入与复用设计

## 5.1 目标能力

- 导入第三方已编写好的 skill
- 支持多种来源：本地目录、上传包、Git 仓库、远程 URL
- 统一解析成平台可治理的 Skill 对象
- 审核通过后发布到 OpenCode 可扫描位置
- 启动 sandbox 时按范围和规则注入 skill

## 5.2 Skill 生命周期

### 5.2.1 候选来源

- `generated`: 平台从 archive / memory 流水线提取
- `imported`: 从外部 skill 源导入
- `manual`: 管理员或教师手动创建

### 5.2.2 状态机

候选态：

- `candidate`
- `reviewing`
- `approved`
- `rejected`
- `merged`

正式 skill 态：

- `draft`
- `published`
- `disabled`
- `archived`

## 5.3 运行时注入策略

为兼容现有 OpenCode 行为，推荐采用“平台维护 canonical skill 存储 + sandbox 启动时物化到 OpenCode 扫描目录”的方案。

### 5.3.1 Canonical 存储

平台在持久目录中保存正式 skill：

```text
.agentserver/
  skills/
    global/<skill-key>/SKILL.md
    courses/<course-id>/<skill-key>/SKILL.md
    workspaces/<workspace-id>/<skill-key>/SKILL.md
    users/<user-id>/<skill-key>/SKILL.md
```

### 5.3.2 OpenCode 注入目录

创建或恢复 OpenCode sandbox 时，将已启用 skill 物化到：

```text
.opencode/skills/agentserver/<skill-key>/SKILL.md
```

这样可以直接复用 OpenCode 已有的 skill 发现逻辑，不需要修改 OpenCode runtime 协议。

### 5.3.3 导入来源限制

出于供应链治理考虑，远程 skill 获取应由平台服务端执行，而不是让 sandbox 自己联网拉取。平台需要记录：

- 原始来源
- 拉取时间
- 内容哈希
- 解析结果
- 审核人
- 发布范围

## 5.4 数据表设计

### 5.4.1 扩展 `skill_candidates`

现有表来自 `016_teaching_memory_pipeline.sql`，建议新增以下字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `candidate_type` | `TEXT` | `generated/imported/manual` |
| `review_status` | `TEXT` | `pending/reviewing/approved/rejected/merged` |
| `normalized_key` | `TEXT` | 去重和发布时的稳定 key |
| `content_hash` | `TEXT` | 按内容去重与版本追踪 |
| `source_kind` | `TEXT` | `archive/git/url/upload/local` |
| `source_ref` | `TEXT` | 来源定位信息 |
| `source_id` | `TEXT` | 对应外部源或导入批次 ID |
| `reviewed_by` | `TEXT NULL` | 审核人 |
| `reviewed_at` | `TIMESTAMPTZ NULL` | 审核时间 |
| `published_skill_id` | `TEXT NULL` | 被提升后的 skill ID |
| `risk_flags` | `JSONB` | 解析阶段命中的风险标记 |

### 5.4.2 新增 `external_skill_sources`

记录外部 skill 来源。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PK` | 来源 ID |
| `scope_type` | `TEXT` | `global/course/workspace/user` |
| `scope_id` | `TEXT` | 范围对象 ID |
| `name` | `TEXT` | 显示名称 |
| `source_type` | `TEXT` | `git/url/upload/local` |
| `source_ref` | `TEXT` | Git URL、压缩包路径、目录路径等 |
| `branch_or_tag` | `TEXT` | 可选分支或 tag |
| `trust_level` | `TEXT` | `untrusted/reviewed/trusted` |
| `sync_mode` | `TEXT` | `manual/scheduled` |
| `last_synced_at` | `TIMESTAMPTZ NULL` | 最近同步时间 |
| `last_sync_status` | `TEXT` | 最近同步状态 |
| `created_by` | `TEXT` | 创建者 |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ` | 更新时间 |

### 5.4.3 新增 `skills`

正式技能主表。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PK` | skill ID |
| `skill_key` | `TEXT` | 稳定唯一 key |
| `scope_type` | `TEXT` | `global/course/workspace/user` |
| `scope_id` | `TEXT` | 范围对象 ID |
| `title` | `TEXT` | 标题 |
| `summary` | `TEXT` | 简介 |
| `content_markdown` | `TEXT` | 最终 `SKILL.md` 内容 |
| `status` | `TEXT` | `draft/published/disabled/archived` |
| `source_type` | `TEXT` | `generated/imported/manual` |
| `source_id` | `TEXT NULL` | 来源源 ID |
| `source_candidate_id` | `TEXT NULL` | 源候选 ID |
| `current_revision` | `INTEGER` | 当前版本号 |
| `content_hash` | `TEXT` | 当前内容哈希 |
| `metadata` | `JSONB` | 扩展元数据 |
| `created_by` | `TEXT` | 创建人 |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ` | 更新时间 |
| `published_at` | `TIMESTAMPTZ NULL` | 发布时间 |

约束建议：

- `UNIQUE(scope_type, scope_id, skill_key)`

### 5.4.4 新增 `skill_revisions`

保留编辑历史。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PK` | revision ID |
| `skill_id` | `TEXT` | 对应 skill |
| `revision_no` | `INTEGER` | 版本号 |
| `title` | `TEXT` | 该版本标题 |
| `summary` | `TEXT` | 该版本摘要 |
| `content_markdown` | `TEXT` | 该版本内容 |
| `change_reason` | `TEXT` | 修改原因 |
| `editor_user_id` | `TEXT` | 编辑人 |
| `content_hash` | `TEXT` | 版本内容哈希 |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |

### 5.4.5 新增 `skill_publications`

记录发布和注入策略。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PK` | 发布记录 ID |
| `skill_id` | `TEXT` | skill ID |
| `target_type` | `TEXT` | `global/course/workspace/user/sandbox` |
| `target_id` | `TEXT` | 目标对象 ID |
| `injection_mode` | `TEXT` | `auto/manual/opt_in` |
| `status` | `TEXT` | `active/disabled/retired` |
| `published_by` | `TEXT` | 发布人 |
| `published_at` | `TIMESTAMPTZ` | 发布时间 |
| `disabled_at` | `TIMESTAMPTZ NULL` | 停用时间 |
| `metadata` | `JSONB` | 扩展元数据 |

### 5.4.6 新增 `skill_injections`

记录某次 sandbox 实际注入了哪些 skill。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PK` | 注入记录 ID |
| `sandbox_id` | `TEXT` | sandbox |
| `workspace_id` | `TEXT` | workspace |
| `user_id` | `TEXT` | 用户 |
| `skill_id` | `TEXT` | skill |
| `revision_no` | `INTEGER` | 注入版本 |
| `source_publication_id` | `TEXT NULL` | 来源发布记录 |
| `injection_path` | `TEXT` | 容器内物化路径 |
| `injection_reason` | `TEXT` | 自动、手动、模板默认等 |
| `created_at` | `TIMESTAMPTZ` | 注入时间 |

## 5.5 API 设计

以下接口默认采用现有风格，后台接口走 `/api/admin/*`。

### 5.5.1 外部源管理

| Method | Endpoint | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/skill-sources` | 列出外部 skill 源 |
| `POST` | `/api/admin/skill-sources` | 新增外部 skill 源 |
| `GET` | `/api/admin/skill-sources/{id}` | 查看来源详情 |
| `PATCH` | `/api/admin/skill-sources/{id}` | 更新来源配置 |
| `POST` | `/api/admin/skill-sources/{id}/sync` | 手动同步 |
| `DELETE` | `/api/admin/skill-sources/{id}` | 删除来源 |

`POST /api/admin/skill-sources` 示例：

```json
{
  "scope_type": "workspace",
  "scope_id": "ws_123",
  "name": "frontend-shared-skills",
  "source_type": "git",
  "source_ref": "https://example.com/skills.git",
  "branch_or_tag": "main",
  "sync_mode": "manual"
}
```

### 5.5.2 候选技能管理

| Method | Endpoint | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/skill-candidates` | 列表与筛选 |
| `GET` | `/api/admin/skill-candidates/{id}` | 查看详情 |
| `POST` | `/api/admin/skill-candidates/{id}/approve` | 审核通过 |
| `POST` | `/api/admin/skill-candidates/{id}/reject` | 驳回 |
| `POST` | `/api/admin/skill-candidates/{id}/promote` | 提升为正式 skill |

筛选参数建议：

- `scope_type`
- `scope_id`
- `candidate_type`
- `review_status`
- `source_kind`
- `risk_flag`
- `limit`
- `offset`

### 5.5.3 正式 Skill 管理

| Method | Endpoint | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/skills` | skill 列表 |
| `POST` | `/api/admin/skills` | 手动创建 skill |
| `GET` | `/api/admin/skills/{id}` | 查看详情 |
| `PATCH` | `/api/admin/skills/{id}` | 编辑 skill |
| `GET` | `/api/admin/skills/{id}/revisions` | 查看版本历史 |
| `POST` | `/api/admin/skills/{id}/publish` | 发布到指定范围 |
| `POST` | `/api/admin/skills/{id}/disable` | 停用 |
| `POST` | `/api/admin/skills/{id}/archive` | 归档 |

`POST /api/admin/skills/{id}/publish` 示例：

```json
{
  "target_type": "workspace",
  "target_id": "ws_123",
  "injection_mode": "auto"
}
```

### 5.5.4 运行时与用户侧查询

| Method | Endpoint | 说明 |
| --- | --- | --- |
| `GET` | `/api/workspaces/{id}/skills` | 当前 workspace 可用 skill 列表 |
| `GET` | `/api/sandboxes/{id}/skills` | 某 sandbox 实际注入 skill |
| `POST` | `/api/sandboxes/{id}/skills/reload` | 手动重载 skill 注入 |

`/api/sandboxes/{id}/skills` 主要用于详情页排障和教学追踪，不直接暴露敏感源配置。

## 5.6 后台页面设计

### 5.6.1 Skill Sources 页面

目标：管理外部来源。

页面内容：

- 来源列表
- 来源类型、范围、最近同步状态
- 新增来源弹窗
- 手动同步按钮
- 风险提示：未审核来源、远程 URL、最近解析失败

### 5.6.2 Skill Candidates 页面

目标：统一处理平台生成和外部导入候选。

页面内容：

- 候选列表
- 按来源、范围、审核状态筛选
- 详情抽屉或详情页
- 原始内容、解析结果、风险标记
- 审核通过 / 驳回 / 提升为正式 skill

### 5.6.3 Skills 页面

目标：管理正式 skill。

页面内容：

- skill 列表
- 当前状态、范围、版本、来源
- 编辑器
- revision 历史
- 发布记录
- 启用 / 停用 / 归档

### 5.6.4 Sandbox Skill Trace 面板

目标：回答“这个容器加载了哪些 skill”。

页面内容：

- 已注入 skill 列表
- 注入版本、注入路径、注入原因
- 对应 publication 和创建者
- 与安全事件联查入口

## 6. 操作日志与防滥用安全审计设计

## 6.1 目标能力

本模块拆成两层能力：

- **操作日志**：记录用户和管理员在平台中的关键操作，回答“谁在什么时间对什么资源做了什么”。
- **安全审计**：在操作日志基础上，结合 sandbox 运行期安全事件，回答“是否存在滥用风险、风险来自哪里、如何处置”。

操作日志是基础能力，先覆盖后台治理动作和 skill 生命周期；安全审计是在其上扩展的风控能力，用于降低以下风险：

- 利用 sandbox 批量请求或攻击第三方网站
- 进行端口扫描、目录扫描、弱口令爆破
- 探测私网、云元数据或内网服务
- 利用平台容器做代理、跳板或恶意中继
- 在异常行为发生后无法定位用户、skill、sandbox 和处置动作

## 6.2 安全治理模型

采用三层模型：

### 6.2.0 日志边界

平台需要区分两类日志：

- `user_audit_logs`：平台操作日志，记录账号、工作区、sandbox、skill 等管理动作。
- `sandbox_security_events`：容器运行期安全事件，记录用户在 sandbox 内触发的可疑网络、进程或出口访问行为。

前者回答“用户在平台上点了什么”，后者回答“用户使用容器做了什么风险动作”。防止容器被用于攻击第三方网站时，不能只依赖操作日志，必须接入运行期安全事件采集与出口控制。

### 6.2.1 预防层

- 配额与资源上限
- 容器权限收敛
- 出口控制
- 黑名单 / 私网地址拦截
- 风险目标限流

### 6.2.2 检测层

- 用户与管理员操作日志
- sandbox 运行期安全事件
- 规则命中和风险评分
- skill 来源与运行风险关联

### 6.2.3 响应层

- 自动暂停 sandbox
- 标记账户受限
- 进入管理员待审
- 记录处置人与处置理由

## 6.3 数据表设计

### 6.3.1 新增 `user_audit_logs`

记录用户和管理员关键操作日志。该表不是网络安全事件表，而是平台操作留痕表，可被安全审计、问题追踪和责任定位复用。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `BIGSERIAL PK` | 主键 |
| `actor_user_id` | `TEXT NULL` | 操作人 |
| `actor_role` | `TEXT` | 角色 |
| `action` | `TEXT` | 动作名 |
| `resource_type` | `TEXT` | `user/workspace/sandbox/skill/source/quota/security_policy` |
| `resource_id` | `TEXT` | 资源 ID |
| `workspace_id` | `TEXT NULL` | 关联 workspace |
| `sandbox_id` | `TEXT NULL` | 关联 sandbox |
| `target_user_id` | `TEXT NULL` | 被操作用户 |
| `request_id` | `TEXT NULL` | 请求链路 ID |
| `source_ip` | `INET NULL` | 来源 IP |
| `user_agent` | `TEXT` | UA |
| `detail_json` | `JSONB` | 扩展字段 |
| `created_at` | `TIMESTAMPTZ` | 发生时间 |

建议记录的动作：

- 登录成功 / 失败
- 登出
- 注册
- 创建 / 删除 / 暂停 / 恢复 sandbox
- 导入 skill source
- 同步外部 skill
- 审核 / 发布 / 停用 skill
- 修改 quota
- 修改安全策略
- 手动封禁或解除限制

### 6.3.2 新增 `sandbox_security_events`

记录容器运行期的安全信号。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `BIGSERIAL PK` | 主键 |
| `workspace_id` | `TEXT NULL` | 关联 workspace |
| `sandbox_id` | `TEXT NOT NULL` | sandbox |
| `user_id` | `TEXT NULL` | 用户 |
| `event_type` | `TEXT` | `network_probe/rate_spike/private_target/blocked_egress/rule_hit/process_violation` |
| `severity` | `TEXT` | `info/warn/high/critical` |
| `status` | `TEXT` | `open/acknowledged/resolved/ignored` |
| `detector` | `TEXT` | 检测器名称 |
| `dest_host` | `TEXT` | 目标域名 |
| `dest_ip` | `INET NULL` | 目标 IP |
| `dest_port` | `INTEGER NULL` | 目标端口 |
| `protocol` | `TEXT` | 协议 |
| `connection_count` | `INTEGER` | 连接数 |
| `bytes_sent` | `BIGINT` | 发送量 |
| `bytes_received` | `BIGINT` | 接收量 |
| `rule_name` | `TEXT` | 命中的规则 |
| `detail_json` | `JSONB` | 证据详情 |
| `first_seen_at` | `TIMESTAMPTZ` | 首次发现 |
| `last_seen_at` | `TIMESTAMPTZ` | 最近发现 |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |

建议优先接入的事件来源：

- Docker/K8s 网络策略拦截记录
- 出口代理或网关访问日志
- DNS 查询日志
- 高频连接统计
- 访问私网、云元数据地址、保留地址段的拦截记录
- sandbox 内异常命令或进程信号

### 6.3.3 新增 `security_incidents`

聚合同一类高风险事件，并承载人工处置。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PK` | incident ID |
| `workspace_id` | `TEXT NULL` | 关联 workspace |
| `sandbox_id` | `TEXT NULL` | 关联 sandbox |
| `user_id` | `TEXT NULL` | 关联用户 |
| `status` | `TEXT` | `open/in_review/contained/resolved/false_positive` |
| `severity` | `TEXT` | 等级 |
| `title` | `TEXT` | 标题 |
| `summary` | `TEXT` | 摘要 |
| `primary_event_id` | `BIGINT NULL` | 主事件 |
| `action_taken` | `TEXT` | 已执行动作 |
| `assigned_to` | `TEXT NULL` | 负责人 |
| `created_at` | `TIMESTAMPTZ` | 创建时间 |
| `updated_at` | `TIMESTAMPTZ` | 更新时间 |
| `resolved_at` | `TIMESTAMPTZ NULL` | 解决时间 |

### 6.3.4 新增 `sandbox_security_actions`

记录系统或管理员对 sandbox 的处置。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `TEXT PK` | 动作 ID |
| `sandbox_id` | `TEXT` | sandbox |
| `incident_id` | `TEXT NULL` | 对应 incident |
| `action_type` | `TEXT` | `pause/block_egress/restrict_user/notify_admin/allow_once` |
| `trigger_mode` | `TEXT` | `automatic/manual` |
| `reason` | `TEXT` | 原因 |
| `operator_user_id` | `TEXT NULL` | 操作人，自动动作为空 |
| `metadata` | `JSONB` | 扩展元数据 |
| `created_at` | `TIMESTAMPTZ` | 发生时间 |

### 6.3.5 可选：`sandbox_network_policy_overrides`

如需把治理规则做成后台可配策略，可增加该表保存工作区级覆盖策略。

## 6.4 API 设计

### 6.4.1 操作日志

| Method | Endpoint | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/audit-logs` | 操作日志列表 |
| `GET` | `/api/admin/audit-logs/{id}` | 操作日志详情 |

筛选参数建议：

- `actor_user_id`
- `action`
- `resource_type`
- `workspace_id`
- `sandbox_id`
- `since`
- `until`
- `limit`
- `offset`

### 6.4.2 安全事件

| Method | Endpoint | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/security/events` | 安全事件列表 |
| `GET` | `/api/admin/security/events/{id}` | 事件详情 |
| `POST` | `/api/admin/security/events/{id}/ack` | 确认事件 |
| `POST` | `/api/admin/security/events/{id}/ignore` | 标记忽略 |

### 6.4.3 事件与处置

| Method | Endpoint | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/security/incidents` | incident 列表 |
| `GET` | `/api/admin/security/incidents/{id}` | incident 详情 |
| `POST` | `/api/admin/security/incidents/{id}/assign` | 指派负责人 |
| `POST` | `/api/admin/security/incidents/{id}/contain` | 执行控制动作 |
| `POST` | `/api/admin/security/incidents/{id}/resolve` | 结案 |

`POST /api/admin/security/incidents/{id}/contain` 示例：

```json
{
  "action_type": "pause",
  "reason": "egress spike to suspicious target"
}
```

### 6.4.4 安全策略

| Method | Endpoint | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/security/policies` | 查看平台默认策略 |
| `PUT` | `/api/admin/security/policies` | 更新平台默认策略 |
| `GET` | `/api/admin/workspaces/{id}/security-policy` | 查看 workspace 级策略 |
| `PUT` | `/api/admin/workspaces/{id}/security-policy` | 更新 workspace 级策略 |

### 6.4.5 用户自助可见范围

用户侧不暴露全平台事件，但可考虑增加：

| Method | Endpoint | 说明 |
| --- | --- | --- |
| `GET` | `/api/sandboxes/{id}/security-status` | 查看当前 sandbox 是否受限 |
| `GET` | `/api/sandboxes/{id}/audit-summary` | 查看当前 sandbox 最近处置摘要 |

## 6.5 后台页面设计

### 6.5.1 Security Overview 页面

目标：先看到风险面，而不是翻日志。

页面内容：

- 今日高风险事件数
- 待处理 incident 数
- 被自动暂停的 sandbox 数
- 高频目标域名 / IP 排行
- 最近 24 小时风险趋势

### 6.5.2 操作日志页面

目标：追踪“谁做了什么”。

页面内容：

- 操作人、动作、资源、时间
- IP、UA
- 按操作人、动作、资源类型、workspace、sandbox 过滤
- 详情预览，展示完整 `detail_json` 和请求链路 ID
- 后续可增加导出
- 与 skill 详情、sandbox 详情联查

### 6.5.3 Security Events 页面

目标：排查容器异常行为。

页面内容：

- 事件列表
- 目标域名 / IP / 端口
- 事件等级
- 命中规则
- 关联 sandbox / workspace / 用户

### 6.5.4 Incident Detail 页面

目标：形成安全处置工作台。

页面内容：

- 事件时间线
- 关联操作日志
- 关联 skills 与注入记录
- 当前处置状态
- 按钮：暂停 sandbox、限制账户、标记误报、结案

## 7. 关键实现要点

## 7.1 外部 Skill 的供应链治理

外部 skill 不是普通内容，而是会影响 agent 行为的提示资产，因此需要最少做到：

- 保存来源和版本
- 记录内容哈希
- 做基础静态检查
- 审核后才能进入共享范围
- 注入时记录 revision

风险规则建议先覆盖：

- 过度鼓励外部网络访问
- 绕过平台约束的指令
- 明示扫描、爆破、规避检测等恶意描述

## 7.2 安全检测的落点

为了尽量减少对现有架构的侵入，建议分后端实现：

- K8s 后端优先使用 namespace 级 egress 控制和事件采样
- Docker 后端优先补充出口限制与连接统计
- 应用层增加关键操作日志
- 在 sandbox 删除、暂停、恢复、skill 发布等关键节点统一写操作日志

## 7.3 与现有 `agent_interactions` 的关系

`agent_interactions` 应保留，用于多 Agent 协作行为追踪。  
本设计新增的 `user_audit_logs` 与 `sandbox_security_events` 不替代它，而是覆盖不同治理层级：

- `agent_interactions`: agent 协作轨迹
- `user_audit_logs`: 用户/管理员操作轨迹
- `sandbox_security_events`: 运行期安全风险
- `security_incidents`: 安全处置对象

## 8. 实现分期

## 8.1 Phase 0：跑通最小治理闭环

目标：先把“可导入、可审核、可发布、可追踪”的骨架搭起来。

范围：

- 扩展 `skill_candidates`
- 新增 `external_skill_sources`
- 新增 `skills`、`skill_revisions`
- 新增 `user_audit_logs`
- 后台增加：
  - Skill Sources
  - Skill Candidates
  - Skills
  - 操作日志
- 实现技能导入、审核、发布
- OpenCode sandbox 启动时支持从平台已发布 skill 物化到 `.opencode/skills/agentserver/`
- 关键操作写审计日志

验收标准：

- 可导入外部 skill 并看到来源、哈希、审核状态
- 可将 candidate 提升为正式 skill 并发布到 workspace
- 新建 OpenCode sandbox 后可看到注入 skill
- 后台可查到导入、审核、发布、启停 sandbox 的审计记录

## 8.2 Phase 1：补齐安全事件与人工处置

目标：让平台开始具备“发现风险并处理”的能力。

范围：

- 新增 `sandbox_security_events`
- 新增 `security_incidents`
- 新增 `sandbox_security_actions`
- 后台增加：
  - Security Overview
  - Security Events
  - Incident Detail
- 接入基础风险规则：
  - 私网地址访问
  - 高并发异常连接
  - 命中封禁目标
- 支持管理员一键暂停 sandbox、标记误报、结案

验收标准：

- 事件可按 sandbox / workspace / 用户筛查
- 事件可升级为 incident
- 管理员可从 incident 页面执行暂停和记录处置

## 8.3 Phase 2：自动化处置与策略管理

目标：让系统从“能看见”升级到“能自动收敛风险”。

范围：

- 平台默认安全策略 API
- 工作区级策略覆盖
- 命中高危规则后自动暂停或限制
- 风险评分与批量告警
- skill 与安全事件联动分析
- 注入记录和安全事件联查

验收标准：

- 高危事件可自动执行限制动作
- 管理员可配置基础策略阈值
- 可从事件详情看到关联 skill、注入版本和来源

## 8.4 Phase 3：运营化与教学化增强

目标：把治理能力沉淀成日常运营工具。

范围：

- skill 使用统计
- 来源同步任务与失败重试
- 课程级 skill 包
- 审计导出与保留策略
- 风险周报 / 课程安全报告

## 9. 推荐的开发顺序

推荐依次推进：

1. 数据表与 DB 访问层
2. Skill 导入和发布 API
3. OpenCode 注入链路
4. 审计日志 API 与后台页面
5. 安全事件采集与 incident 工作流
6. 自动化处置和策略配置

## 10. 本设计的边界

本设计稿聚焦于平台治理层，暂不展开以下细节：

- 外部 Git 凭据托管实现
- 深度网络流量采集技术选型
- 全量 SIEM 对接
- 复杂内容安全模型评估

这些内容应在进入 Phase 1 和 Phase 2 前再单独细化。
