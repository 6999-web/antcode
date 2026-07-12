# Skill 系统开发任务清单

本文档将 `skill` 系统优化方案进一步拆成可执行 backlog，按以下维度组织：

- 数据库
- 后端 API
- worker / job
- 后台页面
- 注入逻辑

建议按 `P0 -> P1 -> P2` 分阶段推进。

---

## P0：先把系统跑稳

目标：

- skill 不阻塞 sandbox 生命周期
- candidate 有更完整的元数据
- 后台能看到任务与候选状态

---

## 一、数据库

### DB-01 扩展 `skill_candidates` 字段

优先级：`P0`

目标：

- 让候选技能具备审核、去重、来源追踪基础能力

建议新增字段：

- `skill_key TEXT NOT NULL DEFAULT ''`
- `review_status TEXT NOT NULL DEFAULT 'pending'`
- `reviewed_by TEXT REFERENCES users(id)`
- `reviewed_at TIMESTAMPTZ`
- `merged_into_skill_id TEXT`
- `generation_mode TEXT NOT NULL DEFAULT 'unknown'`
- `source_model JSONB NOT NULL DEFAULT '{}'`
- `source_directory TEXT NOT NULL DEFAULT ''`
- `workspace_scope TEXT NOT NULL DEFAULT 'workspace'`

交付物：

- migration 文件
- `internal/db/skill_candidates.go` 读写更新

验收标准：

- 新旧数据兼容迁移
- 新生成 candidate 自动写入上述字段

### DB-02 新增正式技能表 `skills`

优先级：`P1`

目标：

- 为审核通过后的正式技能提供独立存储

建议字段：

- `id`
- `user_id`
- `workspace_id`
- `title`
- `summary`
- `content_markdown`
- `status`
- `activation_cues JSONB`
- `source_candidate_ids TEXT[]`
- `source_archive_ids TEXT[]`
- `version`
- `metadata`
- `created_at`
- `updated_at`

交付物：

- migration 文件
- `internal/db/skills.go`

验收标准：

- 可创建、查询、更新状态

### DB-03 新增技能版本表 `skill_revisions`

优先级：`P1`

目标：

- 保留老师编辑历史与版本演进

建议字段：

- `id`
- `skill_id`
- `revision_no`
- `title`
- `summary`
- `content_markdown`
- `change_reason`
- `editor_user_id`
- `metadata`
- `created_at`

交付物：

- migration 文件
- `internal/db/skill_revisions.go`

验收标准：

- 每次编辑 skill 时自动生成 revision

### DB-04 新增技能注入记录表 `skill_injections`

优先级：`P2`

目标：

- 追踪某次 sandbox 启动时到底注入了哪些 skill

建议字段：

- `id`
- `sandbox_id`
- `skill_id`
- `injection_reason`
- `metadata`
- `created_at`

交付物：

- migration 文件
- `internal/db/skill_injections.go`

验收标准：

- 每次实际注入时都有记录

---

## 二、后端 API

### API-01 候选技能列表接口增强

优先级：`P0`

目标：

- 后台能按状态和范围查看 candidate

建议接口：

- `GET /api/admin/skill-candidates`

建议支持参数：

- `user_id`
- `workspace_id`
- `review_status`
- `generation_mode`
- `limit`
- `offset`

交付物：

- `internal/server/admin_knowledge.go` 或新建 `admin_skills.go`
- `internal/db/admin_knowledge.go` 或新建 `admin_skills.go`

验收标准：

- 能按条件筛选候选技能

### API-02 候选技能详情接口

优先级：`P0`

目标：

- 老师可查看 skill 来源与生成依据

建议接口：

- `GET /api/admin/skill-candidates/{id}`

返回内容建议包含：

- candidate 基本信息
- source archive IDs
- teaching memory 摘要
- generation mode
- source model
- source directory

验收标准：

- 页面能展开查看完整详情

### API-03 候选技能审核接口

优先级：`P1`

目标：

- 支持通过、驳回、合并

建议接口：

- `POST /api/admin/skill-candidates/{id}/approve`
- `POST /api/admin/skill-candidates/{id}/reject`
- `POST /api/admin/skill-candidates/{id}/merge`

交付物：

- 更新 `skill_candidates.review_status`
- 写审核人、审核时间

验收标准：

- 审核动作可落库且状态变化可见

### API-04 推升 candidate 为正式 skill

优先级：`P1`

目标：

- 将高质量 candidate 晋升为正式 skill

建议接口：

- `POST /api/admin/skill-candidates/{id}/promote`

处理逻辑：

- 创建 `skills`
- 创建第一条 `skill_revisions`
- 回写 candidate 状态为 `promoted`

验收标准：

- 推升后能在 skills 列表中看见

### API-05 正式技能管理接口

优先级：`P1`

建议接口：

- `GET /api/admin/skills`
- `GET /api/admin/skills/{id}`
- `PATCH /api/admin/skills/{id}`
- `POST /api/admin/skills/{id}/publish`
- `POST /api/admin/skills/{id}/archive`

验收标准：

- skill 可编辑、可发布、可归档

### API-06 skill job 重试接口

优先级：`P0`

目标：

- 失败任务可在后台手工重跑

建议接口：

- `POST /api/admin/archive-jobs/{id}/retry`

适用 job_type：

- `skill_extract`
- `archive`

验收标准：

- 失败任务可以重新回到 `pending`

---

## 三、worker / job

### JOB-01 skill_extract 完全异步化收口

优先级：`P0`

目标：

- skill 提取绝不阻塞 pause/delete

当前状态：

- 已修正 Pause 不再同步等待 skill 完成

剩余任务：

- 检查 delete / idle-pause 链路行为一致性
- 明确日志与状态说明

验收标准：

- skill_extract 失败不影响 sandbox 生命周期

### JOB-02 archive_jobs 增加重试机制

优先级：`P0`

目标：

- job 失败后可自动退避重试

建议能力：

- `attempt_count`
- `max_attempts`
- `available_at` 延迟重试
- 指数退避

交付物：

- `internal/db/archive_jobs.go`
- worker claim / fail 更新逻辑

验收标准：

- 失败 job 可自动进入下一次可执行时间

### JOB-03 skill 提取元数据增强

优先级：`P0`

目标：

- 明确 candidate 是怎么生成的

需补充写入：

- `generation_mode`
  - `opencode`
  - `template_fallback`
- `source_model`
- `source_directory`
- `skill_key`

交付物：

- `internal/server/skill_jobs.go`

验收标准：

- 新 candidate 都有完整 metadata

### JOB-04 候选技能去重 / 聚合

优先级：`P1`

目标：

- 减少重复 candidate

建议第一版规则：

- 同 workspace
- 标题相似
- summary 相似
- 相同 source_directory

处理方式：

- 命中相似候选时，不新建 candidate
- 而是把新的 archive 追加成 evidence

验收标准：

- 相似会话不会生成大量重复 candidate

### JOB-05 candidate 质量评分优化

优先级：`P1`

当前问题：

- 现在只按 archive 数量粗略计算 confidence

建议优化输入：

- archive 数量
- 是否有 teaching memory 支撑
- 是否模型生成成功
- 是否跨多次会话重复出现

验收标准：

- confidence 更能反映 candidate 质量

---

## 四、后台页面

### UI-01 Knowledge 页增加 skill candidate 详情抽屉

优先级：`P0`

目标：

- 不只是看列表，还能看来源和正文

建议展示：

- title
- summary
- content_markdown
- source archives
- teaching memory 摘要
- generation mode
- source model

交付物：

- `web/src/components/AdminKnowledgePanelCN.tsx`

验收标准：

- 能从列表点开候选详情

### UI-02 候选技能审核操作按钮

优先级：`P1`

目标：

- 在后台直接执行：
  - 通过
  - 驳回
  - 合并
  - 推升为 skill

建议位置：

- Knowledge 页 skill tab
- 或新增独立 `Skill Review` 面板

验收标准：

- 审核动作无需直接操作数据库

### UI-03 正式技能管理页

优先级：`P1`

目标：

- 查看、编辑、发布正式技能

建议页面：

- `Skills`
- `Skill Detail`
- `Skill Revision History`

验收标准：

- 老师能维护正式 skill

### UI-04 Job 失败重试入口

优先级：`P0`

目标：

- archive/skill_extract 失败后可重试

建议位置：

- Knowledge 页 job tab

验收标准：

- 失败任务可以一键 retry

### UI-05 候选技能合并交互

优先级：`P2`

目标：

- 支持把新 candidate 合并到已有 skill

建议能力：

- 搜索已有 skill
- 选择 merge target
- 输入 merge reason

验收标准：

- 合并行为有审计记录

---

## 五、注入逻辑

### INJ-01 明确 skill 注入边界

优先级：`P1`

目标：

- 只有正式 `published skill` 才能注入

规则：

- `candidate` 禁止注入
- `rejected` 禁止注入
- `archived` skill 禁止注入

验收标准：

- 新 sandbox 启动时不会误注入候选技能

### INJ-02 新 sandbox 启动时选择 skill

优先级：`P1`

目标：

- 根据当前 workspace / directory / project 匹配相关 skill

建议匹配逻辑：

- workspace 一致优先
- current_directory 前缀匹配
- project_name 匹配
- 最近使用过优先

交付物：

- skill selector 逻辑
- 注入前排序与截断

验收标准：

- 每次只注入少量高相关 skill

### INJ-03 skill 注入记录

优先级：`P2`

目标：

- 知道哪些 skill 被注入过

交付物：

- `skill_injections` 落库
- 注入来源说明

验收标准：

- 可审计某个 sandbox 注入过哪些 skill

### INJ-04 技能注入内容模板

优先级：`P1`

目标：

- skill 注入格式统一，不污染 prompt

建议注入结构：

- skill title
- 适用场景
- guidance
- activation cues

验收标准：

- prompt 中 skill 内容结构清晰、长度可控

---

## 六、推荐实施顺序

### Sprint 1

目标：

- 系统稳定、后台可观测

任务：

- `DB-01`
- `API-01`
- `API-02`
- `API-06`
- `JOB-01`
- `JOB-02`
- `JOB-03`
- `UI-01`
- `UI-04`

### Sprint 2

目标：

- 建立审核流

任务：

- `API-03`
- `API-04`
- `UI-02`
- `DB-02`
- `DB-03`
- `JOB-04`
- `JOB-05`

### Sprint 3

目标：

- 建立正式 skill 与注入闭环

任务：

- `API-05`
- `UI-03`
- `INJ-01`
- `INJ-02`
- `INJ-04`

### Sprint 4

目标：

- 做收尾与产品化增强

任务：

- `DB-04`
- `INJ-03`
- `UI-05`

---

## 七、当前最建议先做的 5 个任务

如果你们现在只想先拿最有收益的 backlog，我建议按这个顺序：

1. `JOB-02 archive_jobs 增加重试机制`
2. `JOB-03 skill 提取元数据增强`
3. `API-02 候选技能详情接口`
4. `UI-01 Knowledge 页增加 skill candidate 详情抽屉`
5. `API-03 候选技能审核接口`

原因：

- 先解决可观测和稳定性
- 再解决审核治理
- 然后才推进正式 skill 与注入

---

## 八、一句话总结

这版 backlog 的主线是：

- 先让 skill 系统稳定、可观察
- 再让 candidate 可审核、可治理
- 最后再把 skill 真正接入新容器注入与复用闭环
