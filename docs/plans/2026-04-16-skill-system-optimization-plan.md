# Skill 系统优化方案

## 1. 背景

当前项目已经具备一条最小可用的 skill 提取链路：

1. sandbox 触发 `pause/delete/idle-pause`
2. 系统执行 `archive`
3. archive 完成后 enqueue `skill_extract`
4. `skill_extract` 基于最近的 `session_archives` 与 `teaching_memory`
5. 生成一条 `skill_candidate`
6. 写入 `skill_candidates`

当前这条链路的价值在于：

- 已经完成“从聊天记录到知识候选”的第一步
- skill 提取已具备数据库落点
- skill 生成已支持“OpenCode 模型优先，模板兜底”

但目前它仍然更像“候选技能提炼器”，还不是完整的教学技能系统。

## 2. 当前现状

## 2.1 已有能力

基于现有代码，当前 skill 体系已经具备：

- `archive_jobs` 表，支持 `archive` 与 `skill_extract` 任务
- `skill_candidates` 表，保存候选技能
- skill worker，定期 claim `skill_extract` 任务
- skill 提取输入：
  - 最近 1~3 条 `session_archive`
  - `teaching_memory`
  - archive metadata 里的 `latest_model/current_directory`
- skill 生成策略：
  - 优先调用 OpenCode 当前模型生成结构化 markdown
  - 如果失败，则退化为规则模板内容

相关代码位置：

- [internal/server/archive_jobs.go](/d:/agentserver/internal/server/archive_jobs.go)
- [internal/server/skill_jobs.go](/d:/agentserver/internal/server/skill_jobs.go)
- [internal/server/opencode_generation.go](/d:/agentserver/internal/server/opencode_generation.go)
- [internal/db/skill_candidates.go](/d:/agentserver/internal/db/skill_candidates.go)
- [internal/db/migrations/016_teaching_memory_pipeline.sql](/d:/agentserver/internal/db/migrations/016_teaching_memory_pipeline.sql)

## 2.2 当前问题

### 问题 1：生命周期与 skill 生成耦合过紧

虽然目前已经修正为“Pause 不再同步等待 skill 提取完成”，但整体任务模型依然较紧耦合：

- skill_extract 的触发完全依赖 archive 完成
- source sandbox 仍可能影响 skill 模型生成
- 没有更细粒度的重试、失败补跑与观测机制

### 问题 2：skill 仍停留在 `candidate` 阶段

当前只有：

- 自动生成候选

缺少：

- 审核通过
- 驳回
- 合并到已有 skill
- 发布
- 注入复用

### 问题 3：输入范围偏短期，容易碎片化

目前 skill 提取主要依赖最近几条 archive，容易出现：

- 同主题生成多个相似 candidate
- 只反映最近一次会话，而不是稳定教学模式
- 技能内容偏“会话摘要”，而不是“可复用方法”

### 问题 4：缺少 skill 质量治理

当前还缺：

- 去重
- 合并
- 版本化
- 审核流
- 质量评分
- 转化率统计

### 问题 5：skill 还未形成注入闭环

当前 skill 候选生成后只是落库，尚未形成：

- approved skill -> published skill -> 新容器注入

## 3. 优化目标

本轮 skill 系统优化目标不是“再多生成一些 candidate”，而是把 skill 从候选信息提升为可治理、可发布、可复用的知识资产。

### 3.1 业务目标

- skill 不阻塞 sandbox 生命周期
- skill 能被老师审核与管理
- skill 能去重、聚合、版本演进
- skill 能按学生/班级/workspace 复用
- skill 能安全地注入到新容器中

### 3.2 技术目标

- 明确 archive、memory、skill 三层职责
- skill 提取完全异步化
- 建立 `candidate -> approved -> published` 生命周期
- 建立 skill 来源追踪与观测指标
- 为后续注入与推荐提供稳定数据结构

## 4. 推荐目标架构

建议把技能体系分成 4 层：

### L0 原始档案层

内容：

- `session_archives`
- 原始会话归档
- 最近上下文

作用：

- 审计与回放
- 后续二次提炼的数据源

### L1 长期记忆层

内容：

- `student_memories`
- `teaching_memory`
- `last_class`

作用：

- 提供长期稳定上下文
- 作为 skill 提取时的补充语义背景

### L2 候选技能层

内容：

- `skill_candidates`

作用：

- 自动生成的技能候选
- 等待审核与治理

### L3 正式技能层

建议新增：

- `skills`
- `skill_revisions`
- `skill_links`（可选）

作用：

- 已审核、可发布、可注入的正式技能

## 5. 目标数据模型

## 5.1 保留现有 `skill_candidates`

现有 `skill_candidates` 继续作为自动提取候选池。

建议扩展字段：

- `skill_key`
  - 用于主题归并和去重
- `review_status`
  - `pending/approved/rejected/merged`
- `reviewed_by`
- `reviewed_at`
- `merged_into_skill_id`
- `generation_mode`
  - `opencode` / `template_fallback`
- `source_model`
  - 记录本次生成使用的 OpenCode 模型
- `source_directory`
- `workspace_scope`
  - `user/workspace/class/global`

## 5.2 新增正式技能表 `skills`

建议字段：

- `id`
- `user_id`
- `workspace_id`
- `class_id`（可选）
- `title`
- `summary`
- `content_markdown`
- `status`
  - `draft/approved/published/archived`
- `activation_cues`
  - JSON 数组，表示适用条件
- `source_candidate_ids`
  - TEXT[]
- `source_archive_ids`
  - TEXT[]
- `version`
- `metadata`
- `created_at`
- `updated_at`

## 5.3 新增技能版本表 `skill_revisions`

作用：

- 记录老师编辑、模型重写、人工调整后的 skill 版本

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

## 5.4 可选新增技能注入记录表 `skill_injections`

作用：

- 追踪某次新 sandbox 启动时注入了哪些 skill

建议字段：

- `id`
- `sandbox_id`
- `skill_id`
- `injection_reason`
- `created_at`

## 6. 生命周期设计

建议 skill 体系采用如下状态流：

### 6.1 候选技能生命周期

`candidate -> approved -> promoted`

或者：

`candidate -> rejected`

或者：

`candidate -> merged`

解释：

- `candidate`
  - 自动提取生成，待审核
- `approved`
  - 审核通过，内容可信
- `promoted`
  - 已转化为正式 `skill`
- `rejected`
  - 不适合沉淀成技能
- `merged`
  - 与已有技能合并

### 6.2 正式技能生命周期

`draft -> approved -> published -> archived`

解释：

- `draft`
  - 刚由 candidate 晋升，尚未发布
- `approved`
  - 已确认内容合格
- `published`
  - 可以注入给新容器使用
- `archived`
  - 历史技能，不再默认注入

## 7. 新的业务流程

## 7.1 关闭/暂停容器时

建议流程：

1. 触发 `archive`
2. `ArchiveSandboxMemory`
3. 落 `session_archive`
4. 更新 `teaching_memory`
5. 更新 `last_class`
6. archive job 完成
7. sandbox 正常进入 `paused`
8. 异步 enqueue `skill_extract`

原则：

- pause/delete 只依赖 archive + memory
- skill 绝不阻塞生命周期

## 7.2 skill_extract 阶段

建议流程：

1. 取最近 `session_archive`
2. 取 `teaching_memory`
3. 做主题聚类 / 相似度初筛
4. 判断：
   - 新技能候选
   - 已有候选增强
   - 已有正式技能补证据
5. 调 OpenCode 模型生成 skill candidate
6. 如果失败则模板兜底
7. 记录 `generation_mode`
8. 落库为 `skill_candidate`

## 7.3 审核阶段

老师/管理员在后台可以执行：

- 通过
- 驳回
- 编辑后通过
- 合并到已有 skill
- 推升为正式 skill

## 7.4 发布与注入阶段

当 skill 状态为 `published` 时，才进入注入候选池。

新 sandbox 启动时，注入顺序建议：

1. `LAST_CLASS`
2. `TEACHING_MEMORY`
3. 与当前目录 / 项目 /主题匹配的 published skills

注意：

- 不要注入所有 skills
- 只注入最相关、最稳定的少量 skill

## 8. 技能提取输入优化

## 8.1 不只取最近 3 条 archive

当前逻辑是“最近 3 条 archive”，建议升级为多层输入：

- 短期：
  - 最近 1~3 次 archive
- 中期：
  - 最近一周 / 一段主题聚合后的 archive 摘要
- 长期：
  - `teaching_memory`
  - 已有 approved skills

## 8.2 增加主题聚合

建议在 skill_extract 前增加一个轻量聚合步骤：

- 按 workspace
- 按 current_directory
- 按 project_name
- 按关键词/标题相似度

判断：

- 是新 skill
- 还是已有 skill/candidate 的增强证据

## 8.3 强化输出约束

建议 skill 提取输出统一结构：

```md
# Skill Candidate

## Title

## Summary

## Guidance
- ...

## Activation Cues
- ...

## Common Mistakes
- ...

## Evidence
- ...
```

这样更适合：

- 审核
- 去重
- 后续注入

## 9. 技术优化建议

## 9.1 skill 提取完全异步化

当前已开始做到“Pause 不等待 skill 完成”，建议进一步强化：

- archive 与 skill 完全解耦
- skill failure 不影响 sandbox lifecycle
- skill job 支持独立重试
- skill job 支持后台补跑

## 9.2 增加重试和退避

建议在 `archive_jobs` 上加入：

- `max_attempts`
- 指数退避
- `available_at` 延迟重试

适用场景：

- source sandbox 临时不可用
- OpenCode 模型调用失败
- 网络波动

## 9.3 增加来源追踪

每条 candidate / skill 都应清楚记录：

- 来源 archive IDs
- 来源 memory version
- 来源 sandbox
- 来源模型
- 生成方式
- 生成时间

这样后续才方便：

- 审核
- 回溯
- 质量比较

## 9.4 增加去重逻辑

建议先做一版轻量规则去重：

- 标题相似度
- Summary 相似度
- 同 workspace + 同目录 + 同主题归并

后续再升级成 embedding / semantic 去重。

## 10. 后台功能建议

建议在 `Knowledge` 后台页新增 skill 专项能力：

- 查看 candidate 列表
- 查看来源 archive
- 查看 teaching memory 依据
- 查看生成方式（opencode / fallback）
- 查看使用模型
- 一键通过
- 一键驳回
- 合并到已有 skill
- 编辑后发布

建议额外增加：

- `Skills` 独立标签页
- `Candidate Review` 抽屉/详情页

## 11. 注入策略建议

新 sandbox 启动时，不应该把所有 skill 一股脑塞进去。

建议策略：

### 必注入

- `LAST_CLASS`
- `TEACHING_MEMORY`

### 条件注入

- 当前 workspace 下 `published` 且高相关的 skills

相关性可以先按以下规则：

- 目录前缀匹配
- 项目名匹配
- workspace 匹配
- 最近使用过

### 禁止注入

- `candidate`
- `rejected`
- 低置信度 skill
- 历史已归档 skill

## 12. 指标与观测

建议增加以下指标：

- archive 成功率
- skill_extract 成功率
- skill_extract 平均耗时
- fallback 比例
- candidate 数量
- approved 数量
- candidate -> approved 转化率
- published skill 注入次数
- skill 注入后的后续命中率

这些指标对于判断 skill 系统是否真的有效非常重要。

## 13. 推荐分阶段实施

## Phase 1：稳定化

目标：

- skill 不阻塞 sandbox 生命周期
- 支持失败重试与后台补跑
- 记录 source model / generation mode

交付：

- archive/skill 解耦
- candidate metadata 增强
- 后台可见 skill job 状态

## Phase 2：审核流

目标：

- 建立 `candidate -> approved/rejected/merged`

交付：

- 后台审核 UI
- 审核 API
- `skill_candidates` 审核字段

## Phase 3：正式技能表

目标：

- 建立 `skills` / `skill_revisions`

交付：

- 晋升 candidate 为正式 skill
- skill 版本管理
- skill 发布状态

## Phase 4：注入闭环

目标：

- published skills 可以注入新 sandbox

交付：

- 启动时 skill 选择器
- injection record
- skill 注入优先级策略

## Phase 5：质量优化

目标：

- 减少碎片化 candidate
- 提高可复用率

交付：

- 去重
- 聚合
- 质量评分
- 使用效果观测

## 14. 当前最建议优先做的三件事

如果只做最值得的三件事，我建议优先顺序是：

1. skill 完全异步化 + 失败重试
2. 候选技能审核流
3. `published skill` 注入闭环

原因：

- 第一件事解决系统稳定性
- 第二件事解决知识质量
- 第三件事解决业务闭环

## 15. 一句话总结

下一阶段 skill 系统的目标，不是“自动多提几个 skill”，而是：

**把 skill candidate 提取器升级成一套稳定、可审核、可发布、可注入、可复用的教学知识系统。**
