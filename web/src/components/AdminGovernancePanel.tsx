import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ChevronDown,
  ClipboardList,
  Footprints,
  Eye,
  FolderOpen,
  Globe,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  type AdminActivityLog,
  type AdminAuditLog,
  type AdminSecurityEvent,
  type AdminSkillImportResult,
  type AdminManualSkill,
  type AdminSkillSource,
  adminCreateSkillSource,
  adminDeleteSkillSource,
  adminImportSkill,
  adminListActivityLogs,
  adminListAuditLogs,
  adminListManualSkills,
  adminListSecurityEvents,
  adminListSkillSources,
  adminRefreshManualSkills,
  adminSyncSkillSource,
  adminUpdateSkillSource,
} from '../lib/api'
import { useBackdropClose } from '../lib/modal'
import { PaginationBar, clampPage, paginateItems } from './PaginationBar'

const inputClass = 'admin-input'
const adminActionButtonClass = 'admin-action-button'
const adminActionPrimaryClass = 'admin-action-button admin-action-button-primary'
const adminSectionCardClass = 'admin-section-card'
const adminStatTileClass = 'admin-stat-tile'
const adminModalWideClass = 'console-modal-panel w-full max-w-4xl'
const AUDIT_PAGE_SIZE = 15

const sourceTypeOptions = [
  { value: 'git', label: 'Git 仓库', placeholder: '填写 Git 仓库地址或仓库路径', branchLabel: '分支 / 标签' },
  { value: 'url', label: '在线地址', placeholder: '填写可访问的技能地址', branchLabel: '' },
  { value: 'upload', label: '上传记录', placeholder: '填写上传记录名或存储路径', branchLabel: '' },
  { value: 'local', label: '本地目录', placeholder: '填写本地目录或手动仓库目录名', branchLabel: '' },
] as const

const trustLevelOptions = [
  { value: 'reviewed', label: '待审核', hint: '推荐默认值，先导入再审核。' },
  { value: 'trusted', label: '可信来源', hint: '适合内部维护或已经验证过的来源。' },
  { value: 'untrusted', label: '高风险', hint: '只建议隔离测试，不直接推广。' },
] as const

type GlobalImportForm = {
  name: string
  source_type: string
  source_ref: string
  branch_or_tag: string
  trust_level: string
}

type SkillUploadForm = {
  mode: 'manual_repo' | 'candidate'
  name: string
  skill_markdown: string
  license_text: string
  zip_base64: string
  zip_name: string
}

const initialImportForm: GlobalImportForm = {
  name: '',
  source_type: 'git',
  source_ref: '',
  branch_or_tag: 'main',
  trust_level: 'reviewed',
}

const initialUploadForm: SkillUploadForm = {
  mode: 'candidate',
  name: '',
  skill_markdown: '',
  license_text: '',
  zip_base64: '',
  zip_name: '',
}

async function fileToBase64(file: File) {
  const buffer = await file.arrayBuffer()
  let binary = ''
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function sourceTypeLabel(value: string) {
  return sourceTypeOptions.find((item) => item.value === value)?.label ?? value
}

function trustLevelLabel(value: string) {
  return trustLevelOptions.find((item) => item.value === value)?.label ?? value
}

function actionLabel(action: string) {
  const labels: Record<string, string> = {
    sandbox_created: '创建容器',
    sandbox_started: '容器启动完成',
    sandbox_viewed: '查看容器详情',
    sandbox_renamed: '重命名容器',
    sandbox_pause_requested: '请求暂停容器',
    sandbox_paused: '容器已暂停',
    sandbox_resume_requested: '请求恢复容器',
    sandbox_resumed: '容器已恢复',
    sandbox_deleted: '删除容器',
    opencode_accessed: '访问 AntCode',
    sandbox_preview_accessed: '访问端口预览',
    sandbox_service_accessed: '访问课堂服务',
    users_batch_generated: '批量生成账号',
    user_created: '创建账号',
    user_password_reset: '重置密码',
    user_role_updated: '调整角色',
    admin_user_role_updated: '调整角色',
    admin_user_password_reset: '重置密码',
    admin_user_created: '创建账号',
    admin_user_deleted: '删除账号',
    admin_users_batch_generated: '批量生成账号',
    user_status_updated: '调整账号状态',
    admin_user_status_updated: '调整账号状态',
    skill_source_created: '新增技能来源',
    skill_source_deleted: '删除技能来源',
    skill_source_synced: '同步技能来源',
    skill_source_updated: '更新技能来源',
    skill_manual_uploaded: '上传到手动技能仓库',
    skill_candidate_uploaded: '上传到候选技能池',
    skill_candidate_promoted: '审核通过并提升技能',
    skill_published: '发布技能',
  }
  return labels[action] ?? action
}

function resourceTypeLabel(resourceType: string) {
  const labels: Record<string, string> = {
    user: '用户',
    users: '用户',
    skill: '技能',
    skill_source: '技能来源',
    skill_candidate: '候选技能',
    skill_manual: '手动技能',
    workspace: '工作区',
    sandbox: '容器',
  }
  return labels[resourceType] ?? resourceType
}

function securityEventTypeLabel(eventType: string) {
  const labels: Record<string, string> = {
    network_probe: '疑似网络探测',
    rate_spike: '外联请求突增',
    private_target: '访问私网/敏感地址',
    blocked_egress: '出口访问被拦截',
    rule_hit: '命中安全规则',
    process_violation: '异常进程行为',
  }
  return labels[eventType] ?? eventType
}

function severityLabel(severity: string) {
  const labels: Record<string, string> = {
    info: '提示',
    warn: '可疑',
    high: '高风险',
    critical: '严重',
  }
  return labels[severity] ?? severity
}

function securityStatusLabel(status: string) {
  const labels: Record<string, string> = {
    open: '待处理',
    acknowledged: '已确认',
    resolved: '已处理',
    ignored: '已忽略',
  }
  return labels[status] ?? status
}

function severityClassName(severity: string) {
  switch (severity) {
    case 'critical':
      return 'border-red-500/40 bg-red-500/10 text-red-400'
    case 'high':
      return 'border-orange-500/40 bg-orange-500/10 text-orange-400'
    case 'warn':
      return 'border-yellow-500/40 bg-yellow-500/10 text-yellow-500'
    default:
      return 'border-[var(--border)] bg-[var(--secondary)] text-[var(--muted-foreground)]'
  }
}

function syncStatusLabel(value: string) {
  switch (value) {
    case 'queued':
      return '已加入同步队列'
    case 'created':
      return '已创建'
    case 'success':
      return '同步成功'
    case 'failed':
      return '同步失败'
    default:
      return value || '未同步'
  }
}


export function AdminGlobalSkillsPanel() {
  const [manualSkills, setManualSkills] = useState<AdminManualSkill[]>([])
  const [sources, setSources] = useState<AdminSkillSource[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [syncingId, setSyncingId] = useState('')
  const [deletingId, setDeletingId] = useState('')
  const [trustingId, setTrustingId] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const load = useCallback(async () => {
    const [sourceItems, manualItems] = await Promise.all([
      adminListSkillSources({ scopeType: 'global', limit: 100 }),
      adminListManualSkills(),
    ])
    setSources(sourceItems)
    setManualSkills(manualItems)
  }, [])

  useEffect(() => {
    load().catch(() => setError('全局 Skills 加载失败，请刷新后重试。')).finally(() => setLoading(false))
  }, [load])

  const refreshManualSkills = async () => {
    setRefreshing(true)
    setError('')
    setSuccess('')
    try {
      const result = await adminRefreshManualSkills()
      setManualSkills(result.items)
      setSuccess(`全局 Skills 索引已刷新：新增 ${result.created} 个，更新 ${result.updated} 个。`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '刷新全局 Skills 失败')
    } finally {
      setRefreshing(false)
    }
  }

  const refreshAll = async () => {
    setRefreshing(true)
    setError('')
    setSuccess('')
    try {
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '刷新失败')
    } finally {
      setRefreshing(false)
    }
  }

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--foreground)]">全局 Skills 设置</h1>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            管理平台统一提供的 Skill。这里不再做上传、导入和审核；个人 Skill 的导入和启用保留在 AntCode 的 Skills 页面完成。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={refreshManualSkills}
            disabled={refreshing}
            className={adminActionPrimaryClass}
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
            刷新全局索引
          </button>
          <button
            onClick={refreshAll}
            disabled={refreshing}
            className={`${adminActionButtonClass} disabled:opacity-60`}
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
            刷新页面
          </button>
        </div>
      </div>

      {error && <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{error}</div>}
      {success && <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-600 dark:text-emerald-400">{success}</div>}

      <section className={`${adminSectionCardClass} p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <FolderOpen size={12} />
              manual-skills
            </div>
            <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">系统内置全局 Skill</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              管理员把完整 Skill 包放入宿主机 `manual-skills/&lt;skill-name&gt;/` 后，刷新索引即可让所有用户在 AntCode 中访问。
            </p>
          </div>
          <div className={`${adminStatTileClass} px-4 py-3 text-right`}>
            <div className="text-lg font-semibold text-[var(--foreground)]">{manualSkills.length}</div>
            <div className="text-xs text-[var(--muted-foreground)]">已识别 Skill</div>
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className={`${adminStatTileClass} p-4`}>
            <div className="text-sm font-medium text-[var(--foreground)]">全局使用方式</div>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-[var(--muted-foreground)]">
              <li>完整包放到宿主机 `manual-skills/&lt;skill-name&gt;/`，保留 `scripts`、`templates`、`assets` 等目录。</li>
              <li>包根目录必须包含 `SKILL.md`。</li>
              <li>点击“刷新全局索引”，系统会注册到数据库并同步给后续创建的容器。</li>
              <li>用户在 AntCode 里通过 `/skill` 或 `@skill:` 使用，不需要每个账号重复上传。</li>
            </ol>
          </div>
          <div className={`${adminStatTileClass} p-4`}>
            <div className="text-sm font-medium text-[var(--foreground)]">功能边界</div>
            <div className="mt-3 space-y-2 text-sm text-[var(--muted-foreground)]">
              <div>后台：只做全局 Skill 索引、来源状态和可见性管理。</div>
              <div>AntCode：负责个人 Skill 导入、启用、临时调用和使用体验。</div>
              <div>审核：不再单独放在 Skills 管理页，避免与 AntCode 流程重复。</div>
            </div>
          </div>
        </div>

        {manualSkills.length === 0 ? (
          <p className="mt-4 text-sm text-[var(--muted-foreground)]">当前还没有识别到全局 Skill。</p>
        ) : (
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {manualSkills.map((item) => (
              <div key={item.folder} className={`${adminStatTileClass} p-4`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--foreground)]">{item.title || item.name}</div>
                    <div className="mt-1 truncate text-xs text-[var(--muted-foreground)]">@skill:{item.skill_key || item.folder}</div>
                    <div className="mt-1 truncate text-xs text-[var(--muted-foreground)]">{item.folder}</div>
                  </div>
                  <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-medium ${item.has_skill ? 'bg-emerald-500/10 text-emerald-500' : 'bg-yellow-500/10 text-yellow-500'}`}>
                    {item.has_skill ? '全局可用' : '缺少 SKILL.md'}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-[var(--muted-foreground)]">
                  <div><span className="block text-[var(--foreground)]">{item.file_count}</span>文件</div>
                  <div><span className="block text-[var(--foreground)]">{item.template_count || 0}</span>模板</div>
                  <div><span className="block text-[var(--foreground)]">{item.script_count || 0}</span>脚本</div>
                </div>
                <div className="mt-3 console-soft-block p-3">
                  <div className="mb-2 text-xs font-medium text-[var(--foreground)]">文件清单</div>
                  <div className="space-y-1 text-xs text-[var(--muted-foreground)]">
                    {item.files.length === 0 ? <div>空目录</div> : item.files.slice(0, 5).map((file) => <div key={file} className="truncate">{file}</div>)}
                    {item.files.length > 5 && <div>还有 {item.files.length - 5} 个文件...</div>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className={`${adminSectionCardClass} p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <Globe size={12} />
              全局来源
            </div>
            <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">已登记的全局 Skill 来源</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">这里只保留来源状态、同步和删除，不再提供上传/导入表单。</p>
          </div>
          <div className={`${adminStatTileClass} px-4 py-3 text-right`}>
            <div className="text-lg font-semibold text-[var(--foreground)]">{sources.length}</div>
            <div className="text-xs text-[var(--muted-foreground)]">全局来源</div>
          </div>
        </div>

        {sources.length === 0 ? (
          <p className="mt-4 text-sm text-[var(--muted-foreground)]">暂无全局来源。需要新增时，优先在 AntCode Skills 中导入；平台公共包请放入 manual-skills 后刷新索引。</p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-2xl border border-[var(--border)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">名称</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">来源</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">状态</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
                </tr>
              </thead>
              <tbody>
                {sources.map((item) => {
                  const syncing = syncingId === item.id
                  const deleting = deletingId === item.id
                  const trusting = trustingId === item.id
                  return (
                    <tr key={item.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-[var(--foreground)]">{item.name}</div>
                        <div className="mt-1 text-xs text-[var(--muted-foreground)]">{trustLevelLabel(item.trust_level)}</div>
                      </td>
                      <td className="px-4 py-3 text-[var(--muted-foreground)]">
                        <div>{sourceTypeLabel(item.source_type)}</div>
                        <div className="mt-1 max-w-[360px] truncate text-xs" title={item.source_ref}>{item.source_ref}</div>
                      </td>
                      <td className="px-4 py-3 text-[var(--muted-foreground)]">
                        <div>{syncStatusLabel(item.last_sync_status)}</div>
                        {item.last_synced_at && <div className="mt-1 text-xs">{new Date(item.last_synced_at).toLocaleString()}</div>}
                        {item.last_error && <div className="mt-1 max-w-[260px] text-xs text-red-400">{item.last_error}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-2">
                          <button
                            disabled={syncing || deleting || trusting || item.trust_level === 'trusted'}
                            onClick={async () => {
                              setTrustingId(item.id)
                              try {
                                const updated = await adminUpdateSkillSource(item.id, { trust_level: 'trusted' })
                                setSources((prev) => prev.map((entry) => (entry.id === item.id ? updated : entry)))
                              } finally {
                                setTrustingId('')
                              }
                            }}
                            className="rounded-xl border border-emerald-500/30 px-3 py-1.5 text-xs font-medium text-emerald-500 hover:bg-emerald-500/10 disabled:opacity-50"
                          >
                            设为可信
                          </button>
                          <button
                            disabled={syncing || deleting || trusting}
                            onClick={async () => {
                              setSyncingId(item.id)
                              try {
                                const updated = await adminSyncSkillSource(item.id)
                                setSources((prev) => prev.map((entry) => (entry.id === item.id ? updated : entry)))
                              } finally {
                                setSyncingId('')
                              }
                            }}
                            className="admin-action-button"
                          >
                            <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
                            同步
                          </button>
                          <button
                            disabled={syncing || deleting || trusting}
                            onClick={async () => {
                              if (!window.confirm(`确定删除全局来源“${item.name}”吗？`)) return
                              setDeletingId(item.id)
                              try {
                                await adminDeleteSkillSource(item.id)
                                setSources((prev) => prev.filter((entry) => entry.id !== item.id))
                              } finally {
                                setDeletingId('')
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-red-500/30 px-2 py-1 text-xs font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                          >
                            <Trash2 size={12} />
                            删除
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

export function AdminSkillSourcesPanel() {
  const [items, setItems] = useState<AdminSkillSource[]>([])
  const [manualSkills, setManualSkills] = useState<AdminManualSkill[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [syncingId, setSyncingId] = useState('')
  const [deletingId, setDeletingId] = useState('')
  const [trustingId, setTrustingId] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [form, setForm] = useState<GlobalImportForm>(initialImportForm)
  const [uploadForm, setUploadForm] = useState<SkillUploadForm>(initialUploadForm)
  const [uploading, setUploading] = useState(false)
  const [uploadResult, setUploadResult] = useState<AdminSkillImportResult | null>(null)
  const [showAdvancedSources, setShowAdvancedSources] = useState(false)
  const [showManualRepo, setShowManualRepo] = useState(false)
  const [manualRefreshing, setManualRefreshing] = useState(false)

  const selectedSourceType = sourceTypeOptions.find((item) => item.value === form.source_type) ?? sourceTypeOptions[0]
  const selectedTrustLevel = trustLevelOptions.find((item) => item.value === form.trust_level) ?? trustLevelOptions[0]
  const needsBranch = form.source_type === 'git'

  const load = async () => {
    const [allSources, allManualSkills] = await Promise.all([
      adminListSkillSources({ scopeType: 'global', limit: 100 }),
      adminListManualSkills(),
    ])
    setItems(allSources)
    setManualSkills(allManualSkills)
  }

  useEffect(() => {
    setLoading(true)
    load().catch(() => {}).finally(() => setLoading(false))
  }, [])

  const canSubmit = Boolean(form.name.trim() && form.source_ref.trim())

  const globalCount = useMemo(
    () => items.filter((item) => item.scope_type === 'global').length,
    [items],
  )

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col gap-6">
      <section className={`${adminSectionCardClass} p-5`}>
        <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
          <Upload size={12} />
          上传优先
        </div>
        <h1 className="mt-3 text-xl font-semibold text-[var(--foreground)]">Skills 导入与审核</h1>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">
          推荐直接上传 `SKILL.md` 或包含 `SKILL.md` 的 zip 包。上传后先进入候选池审核，再上架到 Skills 广场；需要快速试用时也可以写入内置技能目录。
        </p>

        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">导入目标</label>
            <select
              className={inputClass}
              value={uploadForm.mode}
              onChange={(e) => setUploadForm((prev) => ({ ...prev, mode: e.target.value as 'manual_repo' | 'candidate' }))}
            >
              <option value="candidate">导入为公共技能草稿（推荐）</option>
              <option value="manual_repo">写入内置 manual-skills</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">技能名称</label>
            <input
              className={inputClass}
              placeholder="可选，不填则尝试从 SKILL.md 自动识别"
              value={uploadForm.name}
              onChange={(e) => setUploadForm((prev) => ({ ...prev, name: e.target.value }))}
            />
          </div>

          <div className="lg:col-span-2">
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">上传 SKILL.md 或 zip 包</label>
            <input
              type="file"
              accept=".md,.zip,text/markdown,application/zip"
              className={`${inputClass} file:mr-3 file:rounded-md file:border-0 file:bg-[var(--secondary)] file:px-3 file:py-1.5 file:text-sm file:text-[var(--foreground)]`}
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                if (/\.zip$/i.test(file.name)) {
                  const zip = await fileToBase64(file)
                  setUploadForm((prev) => ({
                    ...prev,
                    name: prev.name || file.name.replace(/\.zip$/i, ''),
                    zip_base64: zip,
                    zip_name: file.name,
                    skill_markdown: '',
                  }))
                  return
                }
                const text = await file.text()
                setUploadForm((prev) => ({
                  ...prev,
                  name: prev.name || file.name.replace(/\.md$/i, ''),
                  skill_markdown: text,
                  zip_base64: '',
                  zip_name: '',
                }))
              }}
            />
            {uploadForm.zip_name && <p className="mt-1 text-xs text-emerald-500">已选择压缩包：{uploadForm.zip_name}，后端会自动查找其中的 SKILL.md。</p>}
          </div>

          <div className="lg:col-span-2">
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">SKILL.md 内容</label>
            <textarea
              className={`${inputClass} min-h-[220px] resize-y`}
              placeholder={uploadForm.zip_name ? '已选择 zip 包，可留空。后端会自动解析 SKILL.md。' : '粘贴或上传 SKILL.md 内容'}
              value={uploadForm.skill_markdown}
              onChange={(e) => setUploadForm((prev) => ({ ...prev, skill_markdown: e.target.value, zip_base64: e.target.value.trim() ? '' : prev.zip_base64, zip_name: e.target.value.trim() ? '' : prev.zip_name }))}
            />
          </div>

          <div className="lg:col-span-2">
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">LICENSE.txt 内容（可选）</label>
            <textarea
              className={`${inputClass} min-h-[120px] resize-y`}
              placeholder="可选，导入到 manual-skills 时会写入 LICENSE.txt；导入到候选技能时会存入 metadata"
              value={uploadForm.license_text}
              onChange={(e) => setUploadForm((prev) => ({ ...prev, license_text: e.target.value }))}
            />
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--background)] p-3 text-sm text-[var(--muted-foreground)]">
          推荐流程：上传/粘贴 → 生成候选技能 → 预览审核 → 上架到 Skills 广场。Git、URL、本地目录等批量来源放在下方高级来源中。
        </div>

        {uploadResult && (
          <div className="mt-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-[var(--foreground)]">
            {uploadResult.mode === 'manual_repo'
              ? `已写入 manual-skills：${uploadResult.folder || '-'}`
              : `已写入候选技能池：${uploadResult.candidate_id || '-'}`}
          </div>
        )}
        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
        {success && <p className="mt-3 text-sm text-emerald-500">{success}</p>}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            onClick={() => {
              setUploadForm(initialUploadForm)
              setUploadResult(null)
              setError('')
              setSuccess('')
            }}
            className={adminActionButtonClass}
          >
            清空上传内容
          </button>
          <button
            disabled={uploading || (!uploadForm.skill_markdown.trim() && !uploadForm.zip_base64)}
            onClick={async () => {
              setUploading(true)
              setError('')
              setSuccess('')
              setUploadResult(null)
              try {
                const result = await adminImportSkill({
                  mode: uploadForm.mode,
                  name: uploadForm.name.trim() || undefined,
                  skill_markdown: uploadForm.skill_markdown,
                  license_text: uploadForm.license_text.trim() || undefined,
                  zip_base64: uploadForm.zip_base64 || undefined,
                  zip_name: uploadForm.zip_name || undefined,
                })
                setUploadResult(result)
                await load()
              } catch (err) {
                setError(err instanceof Error ? err.message : '导入技能失败')
              } finally {
                setUploading(false)
              }
            }}
            className={adminActionPrimaryClass}
          >
            <Upload size={15} />
            {uploading ? '导入中...' : '上传并导入'}
          </button>
        </div>
      </section>

      <section className={adminSectionCardClass}>
        <button
          onClick={() => setShowAdvancedSources((value) => !value)}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-[var(--secondary)]"
        >
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <Globe size={12} />
              高级来源
            </div>
            <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">Git / URL / 本地目录批量来源</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              内网日常优先上传 SKILL.md 或 zip；这里保留给管理员批量同步和后续扩展。
            </p>
          </div>
          <ChevronDown size={18} className={`shrink-0 text-[var(--muted-foreground)] transition-transform ${showAdvancedSources ? 'rotate-180' : ''}`} />
        </button>

        {showAdvancedSources && (
          <div className="border-t border-[var(--border)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <Globe size={12} />
              平台公共技能
            </div>
            <h1 className="mt-3 text-xl font-semibold text-[var(--foreground)]">一键导入到全平台</h1>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              管理员在这里导入一次，系统会保存为全局技能来源，后续可以同步、审核并发布给所有用户使用。
            </p>
          </div>
          <div className={`${adminStatTileClass} px-4 py-3 text-right`}>
            <div className="text-sm font-medium text-[var(--foreground)]">{globalCount}</div>
            <div className="text-xs text-[var(--muted-foreground)]">当前全局来源数</div>
          </div>
        </div>

        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">技能名称</label>
            <input
              className={inputClass}
              placeholder="例如：前端设计 Skill"
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
            />
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">导入方式</label>
            <select
              className={inputClass}
              value={form.source_type}
              onChange={(e) => setForm((prev) => ({ ...prev, source_type: e.target.value }))}
            >
              {sourceTypeOptions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">初始信任级别</label>
            <select
              className={inputClass}
              value={form.trust_level}
              onChange={(e) => setForm((prev) => ({ ...prev, trust_level: e.target.value }))}
            >
              {trustLevelOptions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">{selectedTrustLevel.hint}</p>
          </div>

          <div className={needsBranch ? '' : 'lg:col-span-2'}>
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">来源地址</label>
            <input
              className={inputClass}
              placeholder={selectedSourceType.placeholder}
              value={form.source_ref}
              onChange={(e) => setForm((prev) => ({ ...prev, source_ref: e.target.value }))}
            />
          </div>

          {needsBranch && (
            <div>
              <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">
                {selectedSourceType.branchLabel}
              </label>
              <input
                className={inputClass}
                placeholder="main"
                value={form.branch_or_tag}
                onChange={(e) => setForm((prev) => ({ ...prev, branch_or_tag: e.target.value }))}
              />
            </div>
          )}
        </div>

        <div className="mt-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--background)] p-3 text-sm text-[var(--muted-foreground)]">
          这里默认按“全局可用”创建来源，不再要求填写复杂的 `scope_id`。保存后可直接在下方点击“立即同步”。
        </div>

        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
        {success && <p className="mt-3 text-sm text-emerald-500">{success}</p>}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            onClick={() => {
              setForm(initialImportForm)
              setError('')
              setSuccess('')
            }}
            className={adminActionButtonClass}
          >
            重置
          </button>
          <button
            disabled={!canSubmit || saving}
            onClick={async () => {
              setSaving(true)
              setError('')
              setSuccess('')
              try {
                const created = await adminCreateSkillSource({
                  scope_type: 'global',
                  scope_id: '',
                  name: form.name.trim(),
                  source_type: form.source_type,
                  source_ref: form.source_ref.trim(),
                  branch_or_tag: needsBranch ? form.branch_or_tag.trim() || undefined : undefined,
                  trust_level: form.trust_level,
                  sync_mode: 'manual',
                })
                setItems((prev) => [created, ...prev])
                setForm(initialImportForm)
                setSuccess('已保存为全局技能来源。下一步可以直接点“立即同步”。')
              } catch (err) {
                setError(err instanceof Error ? err.message : '保存技能来源失败')
              } finally {
                setSaving(false)
              }
            }}
            className={adminActionPrimaryClass}
          >
            <Upload size={15} />
            {saving ? '保存中...' : '导入为全局来源'}
          </button>
        </div>

      <section className={`mt-5 ${adminSectionCardClass} p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <Sparkles size={12} />
              已导入的公共来源
            </div>
            <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">全平台可用来源列表</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              这里展示已经保存到系统中的全局技能来源。先做来源初审，再进入知识中心审核技能正文。
            </p>
          </div>
          <button
            onClick={async () => {
              setRefreshing(true)
              try {
                await load()
              } finally {
                setRefreshing(false)
              }
            }}
            className={adminActionButtonClass}
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
            刷新列表
          </button>
        </div>

        {items.length === 0 ? (
          <p className="mt-4 text-sm text-[var(--muted-foreground)]">暂无全局技能来源。</p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-2xl border border-[var(--border)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">名称</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">来源</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">信任级别</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">同步状态</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const syncing = syncingId === item.id
                  const deleting = deletingId === item.id
                  const trusting = trustingId === item.id
                  return (
                    <tr key={item.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-[var(--foreground)]">{item.name}</div>
                        <div className="mt-1 text-xs text-[var(--muted-foreground)]">
                          {item.branch_or_tag ? `版本：${item.branch_or_tag}` : '未指定版本'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[var(--muted-foreground)]">
                        <div>{sourceTypeLabel(item.source_type)}</div>
                        <div className="mt-1 max-w-[360px] truncate text-xs" title={item.source_ref}>
                          {item.source_ref}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[var(--muted-foreground)]">{trustLevelLabel(item.trust_level)}</td>
                      <td className="px-4 py-3 text-[var(--muted-foreground)]">
                        <div>{syncStatusLabel(item.last_sync_status)}</div>
                        {item.last_synced_at && (
                          <div className="mt-1 text-xs">{new Date(item.last_synced_at).toLocaleString()}</div>
                        )}
                        {item.last_error && <div className="mt-1 max-w-[260px] text-xs text-red-400">{item.last_error}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-2">
                          <button
                            disabled={syncing || deleting || trusting || item.trust_level === 'trusted'}
                            onClick={async () => {
                              setTrustingId(item.id)
                              try {
                                const updated = await adminUpdateSkillSource(item.id, { trust_level: 'trusted' })
                                setItems((prev) => prev.map((entry) => (entry.id === item.id ? updated : entry)))
                              } finally {
                                setTrustingId('')
                              }
                            }}
                            className="rounded-xl border border-emerald-500/30 px-3 py-1.5 text-xs font-medium text-emerald-500 hover:bg-emerald-500/10 disabled:opacity-50"
                          >
                            设为可信
                          </button>
                          <button
                            disabled={syncing || deleting || trusting || item.trust_level === 'reviewed'}
                            onClick={async () => {
                              setTrustingId(item.id)
                              try {
                                const updated = await adminUpdateSkillSource(item.id, { trust_level: 'reviewed' })
                                setItems((prev) => prev.map((entry) => (entry.id === item.id ? updated : entry)))
                              } finally {
                                setTrustingId('')
                              }
                            }}
                            className="admin-action-button"
                          >
                            退回待审核
                          </button>
                          <button
                            disabled={syncing || deleting || trusting || item.trust_level === 'untrusted'}
                            onClick={async () => {
                              setTrustingId(item.id)
                              try {
                                const updated = await adminUpdateSkillSource(item.id, { trust_level: 'untrusted' })
                                setItems((prev) => prev.map((entry) => (entry.id === item.id ? updated : entry)))
                              } finally {
                                setTrustingId('')
                              }
                            }}
                            className="rounded-xl border border-amber-500/30 px-3 py-1.5 text-xs font-medium text-amber-500 hover:bg-amber-500/10 disabled:opacity-50"
                          >
                            标记高风险
                          </button>
                          <button
                            disabled={syncing || deleting || trusting}
                            onClick={async () => {
                              setSyncingId(item.id)
                              try {
                                const updated = await adminSyncSkillSource(item.id)
                                setItems((prev) => prev.map((entry) => (entry.id === item.id ? updated : entry)))
                              } finally {
                                setSyncingId('')
                              }
                            }}
                            className="admin-action-button"
                          >
                            <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
                            立即同步
                          </button>
                          <button
                            disabled={syncing || deleting || trusting}
                            onClick={() => {
                              window.location.href = '/admin/knowledge'
                            }}
                            className="admin-action-button"
                          >
                            进入技能候选
                          </button>
                          <button
                            disabled={syncing || deleting || trusting}
                            onClick={async () => {
                              setDeletingId(item.id)
                              try {
                                await adminDeleteSkillSource(item.id)
                                setItems((prev) => prev.filter((entry) => entry.id !== item.id))
                              } finally {
                                setDeletingId('')
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-red-500/30 px-2 py-1 text-xs font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                          >
                            <Trash2 size={12} />
                            删除
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
          </section>
          </div>
        )}
      </section>

      <section className={`${adminSectionCardClass} p-5`}>
        <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
          <ClipboardList size={12} />
          审核说明
        </div>
        <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">信任同意在哪里做</h2>
        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          <div className={`${adminStatTileClass} p-4`}>
            <div className="text-sm font-medium text-[var(--foreground)]">第一步：来源初审</div>
            <p className="mt-2 text-sm text-[var(--muted-foreground)]">
              在本页把来源标记为“待审核 / 可信来源 / 高风险”。这一步是对来源可靠性的初始判断。
            </p>
          </div>
          <div className={`${adminStatTileClass} p-4`}>
            <div className="text-sm font-medium text-[var(--foreground)]">第二步：候选技能审核</div>
            <p className="mt-2 text-sm text-[var(--muted-foreground)]">
              进入“知识中心 → 技能候选”，预览技能内容，确认没问题后再执行“审核通过并提升”。
            </p>
          </div>
        </div>
      </section>

      <section className={adminSectionCardClass}>
        <button
          onClick={() => setShowManualRepo((value) => !value)}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-[var(--secondary)]"
        >
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <FolderOpen size={12} />
              内置技能目录
            </div>
            <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">manual-skills 手动仓库</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              作为系统内置 Skills 库。刷新索引后会注册到数据库，用户可在 `/skill` 中临时选择，但不会默认长期启用。
            </p>
          </div>
          <ChevronDown size={18} className={`shrink-0 text-[var(--muted-foreground)] transition-transform ${showManualRepo ? 'rotate-180' : ''}`} />
        </button>

        {showManualRepo && (
          <div className="border-t border-[var(--border)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <FolderOpen size={12} />
              本地手动导入
            </div>
            <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">系统内置 Skills</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              外部完整 Skill 包可以直接放进宿主机 `manual-skills` 仓库。点击刷新索引后，系统会把完整包登记为全局可选 Skill。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={async () => {
                setManualRefreshing(true)
                setError('')
                setSuccess('')
                try {
                  const result = await adminRefreshManualSkills()
                  setManualSkills(result.items)
                  setSuccess(`系统 Skills 索引已刷新：新增 ${result.created} 个，更新 ${result.updated} 个。`)
                } catch (err) {
                  setError(err instanceof Error ? err.message : '刷新系统 Skills 失败')
                } finally {
                  setManualRefreshing(false)
                }
              }}
              className={adminActionButtonClass}
            >
              <RefreshCw size={15} className={manualRefreshing ? 'animate-spin' : ''} />
              刷新索引
            </button>
            <div className={`${adminStatTileClass} px-4 py-3 text-right`}>
              <div className="text-sm font-medium text-[var(--foreground)]">{manualSkills.length}</div>
              <div className="text-xs text-[var(--muted-foreground)]">系统 Skill</div>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className={`${adminStatTileClass} p-4`}>
            <div className="text-sm font-medium text-[var(--foreground)]">推荐流程</div>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-[var(--muted-foreground)]">
              <li>把完整 skill 包放到宿主机 `manual-skills/&lt;skill-name&gt;/`，保留 `scripts`、`templates`、`assets` 等目录。</li>
              <li>包内必须包含 `SKILL.md`，它是入口说明，不是唯一文件。</li>
              <li>点击“刷新索引”，系统会注册到数据库并出现在 AntCode `/skill` 搜索里。</li>
              <li>用户选择后，模型会被提示读取完整包根目录，再使用配套模板和脚本。</li>
            </ol>
          </div>

          <div className={`${adminStatTileClass} p-4`}>
            <div className="text-sm font-medium text-[var(--foreground)]">当前约定</div>
            <div className="mt-3 space-y-2 text-sm text-[var(--muted-foreground)]">
              <div>宿主机目录：`manual-skills/&lt;skill-name&gt;/`</div>
              <div>必需文件：`SKILL.md`</div>
              <div>运行时目录：`config/opencode/skills/manual/host/&lt;skill-name&gt;/`</div>
              <div>作用范围：全局可选；默认不长期启用</div>
            </div>
          </div>
        </div>

        {manualSkills.length === 0 ? (
          <p className="mt-4 text-sm text-[var(--muted-foreground)]">当前手动仓库里还没有识别到技能目录。</p>
        ) : (
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {manualSkills.map((item) => (
              <div key={item.folder} className={`${adminStatTileClass} p-4`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="font-medium text-[var(--foreground)]">{item.title || item.name}</div>
                    <div className="mt-1 text-xs text-[var(--muted-foreground)]">@skill:{item.skill_key || item.folder}</div>
                    <div className="mt-1 text-xs text-[var(--muted-foreground)]">{item.folder}</div>
                  </div>
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-medium ${
                      item.has_skill ? 'bg-emerald-500/10 text-emerald-500' : 'bg-yellow-500/10 text-yellow-500'
                    }`}
                  >
                    {item.has_skill ? '可用' : '缺少 SKILL.md'}
                  </span>
                </div>
                <div className="mt-3 text-xs text-[var(--muted-foreground)]">
                  <div>文件数：{item.file_count}</div>
                  <div className="mt-1">
                    模板：{item.template_count || 0} / 脚本：{item.script_count || 0} / 资源：{item.asset_count || 0}
                  </div>
                  {item.updated_at && <div className="mt-1">更新时间：{new Date(item.updated_at).toLocaleString()}</div>}
                </div>
                <div className="mt-3 console-soft-block p-3">
                  <div className="mb-2 text-xs font-medium text-[var(--foreground)]">文件清单</div>
                  <div className="space-y-1 text-xs text-[var(--muted-foreground)]">
                    {item.files.length === 0 ? (
                      <div>空目录</div>
                    ) : (
                      item.files.slice(0, 6).map((file) => <div key={file}>{file}</div>)
                    )}
                    {item.files.length > 6 && <div>还有 {item.files.length - 6} 个文件...</div>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
          </div>
        )}
      </section>
    </div>
  )
}

type SecurityAuditTab = 'risks' | 'activity' | 'admin'

export function AdminSecurityAuditPanel() {
  const [securityEvents, setSecurityEvents] = useState<AdminSecurityEvent[]>([])
  const [activityLogs, setActivityLogs] = useState<AdminActivityLog[]>([])
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<SecurityAuditTab>('risks')
  const [selectedEvent, setSelectedEvent] = useState<AdminSecurityEvent | null>(null)
  const [selectedActivity, setSelectedActivity] = useState<AdminActivityLog | null>(null)
  const [selectedAudit, setSelectedAudit] = useState<AdminAuditLog | null>(null)
  const [riskPage, setRiskPage] = useState(1)
  const [activityPage, setActivityPage] = useState(1)
  const [adminPage, setAdminPage] = useState(1)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [events, activities, audits] = await Promise.all([
        adminListSecurityEvents({ limit: 100 }),
        adminListActivityLogs({ limit: 100 }),
        adminListAuditLogs({ limit: 100 }),
      ])
      setSecurityEvents(events)
      setActivityLogs(activities)
      setAuditLogs(audits)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load().catch(() => {})
  }, [load])

  const summary = useMemo(() => {
    const today = new Date().toDateString()
    const todayRisks = securityEvents.filter((item) => new Date(item.created_at).toDateString() === today).length
    const highRisks = securityEvents.filter((item) => item.severity === 'high' || item.severity === 'critical').length
    const pending = securityEvents.filter((item) => item.status === 'open').length
    const users = new Set([
      ...securityEvents.map((item) => item.user_id).filter(Boolean),
      ...activityLogs.map((item) => item.user_id).filter(Boolean),
      ...auditLogs.map((item) => item.actor_user_id).filter(Boolean),
    ])
    const targets = Array.from(new Set(securityEvents.map((item) => item.dest_host || item.dest_ip).filter(Boolean))).slice(0, 5)
    return { todayRisks, highRisks, pending, users: users.size, targets }
  }, [securityEvents, activityLogs, auditLogs])

  const pagedSecurityEvents = useMemo(
    () => paginateItems(securityEvents, riskPage, AUDIT_PAGE_SIZE),
    [riskPage, securityEvents],
  )
  const pagedActivityLogs = useMemo(
    () => paginateItems(activityLogs, activityPage, AUDIT_PAGE_SIZE),
    [activityLogs, activityPage],
  )
  const pagedAuditLogs = useMemo(
    () => paginateItems(auditLogs, adminPage, AUDIT_PAGE_SIZE),
    [adminPage, auditLogs],
  )

  useEffect(() => {
    setRiskPage((current) => clampPage(current, securityEvents.length, AUDIT_PAGE_SIZE))
  }, [securityEvents.length])

  useEffect(() => {
    setActivityPage((current) => clampPage(current, activityLogs.length, AUDIT_PAGE_SIZE))
  }, [activityLogs.length])

  useEffect(() => {
    setAdminPage((current) => clampPage(current, auditLogs.length, AUDIT_PAGE_SIZE))
  }, [auditLogs.length])

  if (loading) return <LoadingSpinner />

  const tabs: Array<{ key: SecurityAuditTab; label: string; count: number }> = [
    { key: 'risks', label: '风险事件', count: securityEvents.length },
    { key: 'activity', label: '用户行为', count: activityLogs.length },
    { key: 'admin', label: '管理操作', count: auditLogs.length },
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--foreground)]">用户行为与安全审计</h1>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            聚合容器风险、用户行为和管理操作，重点用于发现外联滥用、扫描行为、异常下载上传和高风险容器使用。
          </p>
        </div>
        <button
          onClick={() => load().catch(() => {})}
          className={adminActionButtonClass}
        >
          <RefreshCw size={15} />
          刷新
        </button>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <AuditSummaryCard label="今日风险事件" value={summary.todayRisks} />
        <AuditSummaryCard label="高风险事件" value={summary.highRisks} tone="danger" />
        <AuditSummaryCard label="涉及用户" value={summary.users} />
        <AuditSummaryCard label="待处理事件" value={summary.pending} tone="warning" />
      </div>

      <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-sm leading-6 text-[var(--muted-foreground)]">
        第一版先做审计聚合与风险可见化，不直接拦截网络。后续可接入出口代理、DNS 日志、iptables/eBPF 事件，实现自动告警和封禁。
        {summary.targets.length > 0 && (
          <div className="mt-2 text-xs text-[var(--muted-foreground)]">最近外联目标：{summary.targets.join('、')}</div>
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-b border-[var(--border)]">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`border-b-2 px-4 py-2 text-sm font-medium ${
              activeTab === tab.key
                ? 'border-[var(--accent)] text-[var(--foreground)]'
                : 'border-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            }`}
          >
            {tab.label}
            <span className="ml-2 rounded bg-[var(--secondary)] px-2 py-0.5 text-xs">{tab.count}</span>
          </button>
        ))}
      </div>

      {activeTab === 'risks' && (
        securityEvents.length === 0 ? (
          <EmptyAuditState text="暂无风险事件。接入容器出口采集后，这里会优先展示外联、扫描、异常目标等事件。" />
        ) : (
          <>
          <div className="admin-data-table overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">时间</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">风险</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">目标</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">容器 / 用户</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">状态</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
                </tr>
              </thead>
              <tbody>
                {pagedSecurityEvents.map((item) => (
                  <tr key={item.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
                    <td className="px-4 py-3 text-[var(--muted-foreground)]">{new Date(item.created_at).toLocaleString()}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-[var(--foreground)]">{securityEventTypeLabel(item.event_type)}</div>
                      <span className={`mt-2 inline-flex rounded-md border px-2 py-0.5 text-xs ${severityClassName(item.severity)}`}>
                        {severityLabel(item.severity)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[var(--muted-foreground)]">
                      <div>{item.dest_host || item.dest_ip || '-'}</div>
                      <div className="mt-1 font-mono text-xs">{[item.protocol, item.dest_port ? `:${item.dest_port}` : ''].filter(Boolean).join(' ') || '-'}</div>
                    </td>
                    <td className="px-4 py-3 text-[var(--muted-foreground)]">
                      <div className="max-w-[240px] break-all font-mono text-xs">{item.sandbox_id || '-'}</div>
                      <div className="mt-1 max-w-[240px] break-all text-xs">{item.user_id || '-'}</div>
                    </td>
                    <td className="px-4 py-3 text-[var(--muted-foreground)]">{securityStatusLabel(item.status)}</td>
                    <td className="px-4 py-3">
                      <button onClick={() => setSelectedEvent(item)} className="admin-action-button">
                        <Eye size={12} />
                        预览
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar total={securityEvents.length} page={riskPage} pageSize={AUDIT_PAGE_SIZE} onPageChange={setRiskPage} />
          </>
        )
      )}

      {activeTab === 'activity' && (
        activityLogs.length === 0 ? (
          <EmptyAuditState text="暂无用户行为记录。用户登录、进入 AntCode、上传文件、下载文件、执行命令等行为会在这里聚合。" />
        ) : (
          <>
          <div className="admin-data-table overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">时间</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">用户</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">行为</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">容器 / 资源</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
                </tr>
              </thead>
              <tbody>
                {pagedActivityLogs.map((item) => (
                  <tr key={item.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
                    <td className="px-4 py-3 text-[var(--muted-foreground)]">{new Date(item.created_at).toLocaleString()}</td>
                    <td className="max-w-[220px] break-all px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">{item.user_id || '-'}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-[var(--foreground)]">{actionLabel(item.action)}</div>
                      <div className="mt-1 text-xs text-[var(--muted-foreground)]">{item.summary || item.action}</div>
                    </td>
                    <td className="px-4 py-3 text-[var(--muted-foreground)]">
                      <div className="max-w-[240px] break-all font-mono text-xs">{item.sandbox_id || '-'}</div>
                      <div className="mt-1 text-xs">{item.resource_type ? resourceTypeLabel(item.resource_type) : '-'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <button onClick={() => setSelectedActivity(item)} className="admin-action-button">
                        <Eye size={12} />
                        预览
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar total={activityLogs.length} page={activityPage} pageSize={AUDIT_PAGE_SIZE} onPageChange={setActivityPage} />
          </>
        )
      )}

      {activeTab === 'admin' && (
        auditLogs.length === 0 ? (
          <EmptyAuditState text="暂无管理操作。用户管理、模型配置、Skills 上架、节点更新等后台动作会在这里记录。" />
        ) : (
          <>
          <div className="admin-data-table overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">时间</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作人</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">动作</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">资源</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
                </tr>
              </thead>
              <tbody>
                {pagedAuditLogs.map((item) => (
                  <tr key={item.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
                    <td className="px-4 py-3 text-[var(--muted-foreground)]">{new Date(item.created_at).toLocaleString()}</td>
                    <td className="px-4 py-3 text-[var(--muted-foreground)]">
                      <div>{item.actor_user_id || '-'}</div>
                      <div className="mt-1 text-xs">{item.actor_role || '-'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-[var(--foreground)]">{actionLabel(item.action)}</div>
                      <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{item.action}</div>
                    </td>
                    <td className="px-4 py-3 text-[var(--muted-foreground)]">
                      <div>{item.resource_type ? resourceTypeLabel(item.resource_type) : '-'}</div>
                      <div className="mt-1 break-all font-mono text-xs">{item.resource_id || '-'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <button onClick={() => setSelectedAudit(item)} className="admin-action-button">
                        <Eye size={12} />
                        预览
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar total={auditLogs.length} page={adminPage} pageSize={AUDIT_PAGE_SIZE} onPageChange={setAdminPage} />
          </>
        )
      )}

      {selectedEvent && <SecurityEventPreviewModal item={selectedEvent} onClose={() => setSelectedEvent(null)} />}
      {selectedActivity && <ActivityLogPreviewModal item={selectedActivity} onClose={() => setSelectedActivity(null)} />}
      {selectedAudit && <AuditLogPreviewModal item={selectedAudit} onClose={() => setSelectedAudit(null)} />}
    </div>
  )
}

function AuditSummaryCard({ label, value, tone }: { label: string; value: number; tone?: 'danger' | 'warning' }) {
  const toneClass =
    tone === 'danger'
      ? 'text-red-400'
      : tone === 'warning'
        ? 'text-yellow-500'
        : 'text-[var(--foreground)]'
  return (
    <div className={`${adminStatTileClass} p-4`}>
      <div className="text-xs text-[var(--muted-foreground)]">{label}</div>
      <div className={`mt-2 text-2xl font-semibold ${toneClass}`}>{value}</div>
    </div>
  )
}

function EmptyAuditState({ text }: { text: string }) {
  return (
    <div className="admin-section-card border-dashed p-8 text-center text-sm text-[var(--muted-foreground)]">
      {text}
    </div>
  )
}

export function AdminAuditLogsPanel() {
  const [items, setItems] = useState<AdminAuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [actorFilter, setActorFilter] = useState('')
  const [actionFilter, setActionFilter] = useState('')
  const [resourceFilter, setResourceFilter] = useState('')
  const [workspaceFilter, setWorkspaceFilter] = useState('')
  const [sandboxFilter, setSandboxFilter] = useState('')
  const [selectedLog, setSelectedLog] = useState<AdminAuditLog | null>(null)
  const [page, setPage] = useState(1)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setItems(
        await adminListAuditLogs({
          actorUserId: actorFilter.trim() || undefined,
          action: actionFilter.trim() || undefined,
          resourceType: resourceFilter.trim() || undefined,
          workspaceId: workspaceFilter.trim() || undefined,
          sandboxId: sandboxFilter.trim() || undefined,
          limit: 100,
        }),
      )
    } finally {
      setLoading(false)
    }
  }, [actionFilter, actorFilter, resourceFilter, sandboxFilter, workspaceFilter])

  useEffect(() => {
    load().catch(() => {})
  }, [load])

  const summary = useMemo(() => {
    const actions = new Set(items.map((item) => item.action))
    const resources = new Set(items.map((item) => item.resource_type))
    return { actions: actions.size, resources: resources.size }
  }, [items])

  const pagedItems = useMemo(() => paginateItems(items, page, AUDIT_PAGE_SIZE), [items, page])

  useEffect(() => {
    setPage((current) => clampPage(current, items.length, AUDIT_PAGE_SIZE))
  }, [items.length])

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--foreground)]">操作日志</h1>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            记录管理员和用户的关键操作，用于问题追踪、责任定位和安全复盘。当前重点覆盖账号管理、技能导入、技能审核和技能发布流程。
          </p>
        </div>
        <div className={`${adminStatTileClass} px-4 py-3 text-right`}>
          <div className="text-sm font-medium text-[var(--foreground)]">{items.length}</div>
          <div className="text-xs text-[var(--muted-foreground)]">
            {summary.actions} 类动作 / {summary.resources} 类资源
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1fr_1fr_auto]">
        <input
          className={inputClass}
          placeholder="按操作人 ID 过滤"
          value={actorFilter}
          onChange={(e) => setActorFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="按动作过滤，例如：skill_published"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="按资源类型过滤，例如：skill_source"
          value={resourceFilter}
          onChange={(e) => setResourceFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="按工作区 ID 过滤"
          value={workspaceFilter}
          onChange={(e) => setWorkspaceFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="按容器 ID 过滤"
          value={sandboxFilter}
          onChange={(e) => setSandboxFilter(e.target.value)}
        />
        <button
          onClick={() => load().catch(() => {})}
          className={adminActionButtonClass}
        >
          <ClipboardList size={15} />
          刷新
        </button>
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">暂无操作日志。</p>
      ) : (
        <div className="admin-data-table overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">时间</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作人</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">动作</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">资源</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">来源 IP</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">详情</th>
              </tr>
            </thead>
            <tbody>
              {pagedItems.map((item) => (
                <tr key={item.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">{new Date(item.created_at).toLocaleString()}</td>
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">
                    <div>{item.actor_user_id || '-'}</div>
                    <div className="mt-1 text-xs">{item.actor_role || '-'}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--foreground)]">{actionLabel(item.action)}</div>
                    <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{item.action}</div>
                    {Object.keys(item.detail_json || {}).length > 0 && (
                      <div className="mt-1 max-w-[340px] text-xs text-[var(--muted-foreground)]">
                        {summarizeAuditDetail(item.detail_json)}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">
                    <div>{item.resource_type ? resourceTypeLabel(item.resource_type) : '-'}</div>
                    <div className="mt-1 max-w-[260px] break-all font-mono text-xs">{item.resource_id || '-'}</div>
                  </td>
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">
                    <div>{item.source_ip || '-'}</div>
                    <div className="mt-1 max-w-[240px] truncate text-xs" title={item.user_agent}>
                      {item.user_agent || '-'}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => setSelectedLog(item)}
                      className="admin-action-button"
                    >
                      <Eye size={12} />
                      预览
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PaginationBar total={items.length} page={page} pageSize={AUDIT_PAGE_SIZE} onPageChange={setPage} />

      {selectedLog && (
        <AuditLogPreviewModal item={selectedLog} onClose={() => setSelectedLog(null)} />
      )}
    </div>
  )
}

function summarizeAuditDetail(detail: Record<string, unknown>) {
  const entries = Object.entries(detail || {})
  if (entries.length === 0) return '无附加详情'
  return entries
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${formatAuditValue(value)}`)
    .join(' | ')
}

function formatAuditValue(value: unknown) {
  if (value == null) return '-'
  if (typeof value === 'string') return value.length > 48 ? `${value.slice(0, 48)}...` : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `数组(${value.length})`
  if (typeof value === 'object') return '对象'
  return String(value)
}

function AuditLogPreviewModal({ item, onClose }: { item: AdminAuditLog; onClose: () => void }) {
  const backdropHandlers = useBackdropClose(onClose)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" {...backdropHandlers}>
      <div className={adminModalWideClass} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-[var(--foreground)]">操作日志详情</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              {actionLabel(item.action)} / {item.resource_type ? resourceTypeLabel(item.resource_type) : '-'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] p-2 text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid gap-4 p-5 lg:grid-cols-[320px_1fr]">
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--background)] p-4 text-sm">
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">时间</div>
              <div className="mt-1 text-[var(--foreground)]">{new Date(item.created_at).toLocaleString()}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">动作</div>
              <div className="mt-1 text-[var(--foreground)]">{actionLabel(item.action)}</div>
              <div className="mt-1 break-all font-mono text-xs text-[var(--muted-foreground)]">{item.action}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">操作人</div>
              <div className="mt-1 text-[var(--foreground)]">{item.actor_user_id || '-'}</div>
              <div className="mt-1 text-xs text-[var(--muted-foreground)]">{item.actor_role || '-'}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">资源</div>
              <div className="mt-1 text-[var(--foreground)]">{item.resource_type ? resourceTypeLabel(item.resource_type) : '-'}</div>
              <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{item.resource_type || '-'}</div>
              <div className="mt-1 break-all font-mono text-xs text-[var(--muted-foreground)]">{item.resource_id || '-'}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">工作区 / 容器</div>
              <div className="mt-1 break-all text-[var(--foreground)]">{item.workspace_id || '-'}</div>
              <div className="mt-1 break-all text-xs text-[var(--muted-foreground)]">{item.sandbox_id || '-'}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">来源</div>
              <div className="mt-1 text-[var(--foreground)]">{item.source_ip || '-'}</div>
              <div className="mt-1 break-all text-xs text-[var(--muted-foreground)]">{item.user_agent || '-'}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">请求 ID</div>
              <div className="mt-1 break-all font-mono text-xs text-[var(--foreground)]">{item.request_id || '-'}</div>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--background)] p-4">
            <div className="mb-2 text-sm font-medium text-[var(--foreground)]">操作详情</div>
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-[var(--muted)] p-4 text-xs text-[var(--muted-foreground)]">
              {JSON.stringify(item.detail_json || {}, null, 2)}
            </pre>
          </div>
        </div>
      </div>
    </div>
  )
}

export function AdminActivityLogsPanel() {
  const [items, setItems] = useState<AdminActivityLog[]>([])
  const [loading, setLoading] = useState(true)
  const [userFilter, setUserFilter] = useState('')
  const [actionFilter, setActionFilter] = useState('')
  const [workspaceFilter, setWorkspaceFilter] = useState('')
  const [sandboxFilter, setSandboxFilter] = useState('')
  const [selectedLog, setSelectedLog] = useState<AdminActivityLog | null>(null)
  const [page, setPage] = useState(1)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setItems(
        await adminListActivityLogs({
          userId: userFilter.trim() || undefined,
          action: actionFilter.trim() || undefined,
          workspaceId: workspaceFilter.trim() || undefined,
          sandboxId: sandboxFilter.trim() || undefined,
          limit: 100,
        }),
      )
    } finally {
      setLoading(false)
    }
  }, [actionFilter, sandboxFilter, userFilter, workspaceFilter])

  useEffect(() => {
    load().catch(() => {})
  }, [load])

  const summary = useMemo(() => {
    const users = new Set(items.map((item) => item.user_id).filter(Boolean))
    const sandboxes = new Set(items.map((item) => item.sandbox_id).filter(Boolean))
    return { users: users.size, sandboxes: sandboxes.size }
  }, [items])

  const pagedItems = useMemo(() => paginateItems(items, page, AUDIT_PAGE_SIZE), [items, page])

  useEffect(() => {
    setPage((current) => clampPage(current, items.length, AUDIT_PAGE_SIZE))
  }, [items.length])

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--foreground)]">用户行为记录</h1>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            记录用户使用容器和 AntCode 的关键行为，用于排查异常和审计关键操作。
          </p>
        </div>
        <div className={`${adminStatTileClass} px-4 py-3 text-right`}>
          <div className="text-sm font-medium text-[var(--foreground)]">{items.length}</div>
          <div className="text-xs text-[var(--muted-foreground)]">
            {summary.users} 个用户 / {summary.sandboxes} 个容器
          </div>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1fr_auto]">
        <input
          className={inputClass}
          placeholder="按用户 ID 过滤"
          value={userFilter}
          onChange={(e) => setUserFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="按行为过滤，例如：opencode_accessed"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="按工作区 ID 过滤"
          value={workspaceFilter}
          onChange={(e) => setWorkspaceFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="按容器 ID 过滤"
          value={sandboxFilter}
          onChange={(e) => setSandboxFilter(e.target.value)}
        />
        <button
          onClick={() => load().catch(() => {})}
          className={adminActionButtonClass}
        >
          <Footprints size={15} />
          刷新
        </button>
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">暂无用户行为记录。</p>
      ) : (
        <div className="admin-data-table overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">时间</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">用户</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">行为</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">容器 / 资源</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">来源</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">详情</th>
              </tr>
            </thead>
            <tbody>
              {pagedItems.map((item) => (
                <tr key={item.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">{new Date(item.created_at).toLocaleString()}</td>
                  <td className="max-w-[220px] break-all px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">{item.user_id || '-'}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--foreground)]">{actionLabel(item.action)}</div>
                    <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{item.action}</div>
                    {item.summary && <div className="mt-1 text-xs text-[var(--muted-foreground)]">{item.summary}</div>}
                  </td>
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">
                    <div className="max-w-[240px] break-all font-mono text-xs">{item.sandbox_id || '-'}</div>
                    <div className="mt-1 text-xs">{item.resource_type ? resourceTypeLabel(item.resource_type) : '-'}</div>
                    <div className="mt-1 break-all font-mono text-xs">{item.resource_id || '-'}</div>
                  </td>
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">
                    <div>{item.source_ip || '-'}</div>
                    <div className="mt-1 max-w-[240px] truncate text-xs" title={item.user_agent}>{item.user_agent || '-'}</div>
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => setSelectedLog(item)}
                      className="admin-action-button"
                    >
                      <Eye size={12} />
                      预览
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PaginationBar total={items.length} page={page} pageSize={AUDIT_PAGE_SIZE} onPageChange={setPage} />

      {selectedLog && <ActivityLogPreviewModal item={selectedLog} onClose={() => setSelectedLog(null)} />}
    </div>
  )
}

function ActivityLogPreviewModal({ item, onClose }: { item: AdminActivityLog; onClose: () => void }) {
  const backdropHandlers = useBackdropClose(onClose)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" {...backdropHandlers}>
      <div className={adminModalWideClass} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-[var(--foreground)]">行为记录详情</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              {actionLabel(item.action)} / {item.sandbox_id || '-'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] p-2 text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid gap-4 p-5 lg:grid-cols-[320px_1fr]">
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--background)] p-4 text-sm">
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">时间</div>
              <div className="mt-1 text-[var(--foreground)]">{new Date(item.created_at).toLocaleString()}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">用户</div>
              <div className="mt-1 break-all font-mono text-xs text-[var(--foreground)]">{item.user_id || '-'}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">行为</div>
              <div className="mt-1 text-[var(--foreground)]">{actionLabel(item.action)}</div>
              <div className="mt-1 break-all font-mono text-xs text-[var(--muted-foreground)]">{item.action}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">工作区 / 容器</div>
              <div className="mt-1 break-all text-[var(--foreground)]">{item.workspace_id || '-'}</div>
              <div className="mt-1 break-all font-mono text-xs text-[var(--muted-foreground)]">{item.sandbox_id || '-'}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">来源</div>
              <div className="mt-1 text-[var(--foreground)]">{item.source_ip || '-'}</div>
              <div className="mt-1 break-all text-xs text-[var(--muted-foreground)]">{item.user_agent || '-'}</div>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--background)] p-4">
            <div className="mb-2 text-sm font-medium text-[var(--foreground)]">行为详情</div>
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-[var(--muted)] p-4 text-xs text-[var(--muted-foreground)]">
              {JSON.stringify(item.detail_json || {}, null, 2)}
            </pre>
          </div>
        </div>
      </div>
    </div>
  )
}

export function AdminSecurityEventsPanel() {
  const [items, setItems] = useState<AdminSecurityEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [sandboxFilter, setSandboxFilter] = useState('')
  const [userFilter, setUserFilter] = useState('')
  const [eventTypeFilter, setEventTypeFilter] = useState('')
  const [severityFilter, setSeverityFilter] = useState('')
  const [selectedEvent, setSelectedEvent] = useState<AdminSecurityEvent | null>(null)
  const [page, setPage] = useState(1)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setItems(
        await adminListSecurityEvents({
          sandboxId: sandboxFilter.trim() || undefined,
          userId: userFilter.trim() || undefined,
          eventType: eventTypeFilter.trim() || undefined,
          severity: severityFilter.trim() || undefined,
          limit: 100,
        }),
      )
    } finally {
      setLoading(false)
    }
  }, [eventTypeFilter, sandboxFilter, severityFilter, userFilter])

  useEffect(() => {
    load().catch(() => {})
  }, [load])

  const summary = useMemo(() => {
    const open = items.filter((item) => item.status === 'open').length
    const high = items.filter((item) => item.severity === 'high' || item.severity === 'critical').length
    return { open, high }
  }, [items])

  const pagedItems = useMemo(() => paginateItems(items, page, AUDIT_PAGE_SIZE), [items, page])

  useEffect(() => {
    setPage((current) => clampPage(current, items.length, AUDIT_PAGE_SIZE))
  }, [items.length])

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--foreground)]">容器安全事件</h1>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            记录 sandbox 运行期的可疑网络和进程行为，用于发现端口扫描、异常外联、访问私网地址等风险。
          </p>
        </div>
        <div className={`${adminStatTileClass} px-4 py-3 text-right`}>
          <div className="text-sm font-medium text-[var(--foreground)]">{items.length}</div>
          <div className="text-xs text-[var(--muted-foreground)]">
            {summary.open} 待处理 / {summary.high} 高风险
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-sm leading-6 text-[var(--muted-foreground)]">
        当前页面是安全事件查看入口。要真正阻断滥用，还需要继续接入容器出口采集与拦截规则，例如 Docker/K8s 网络策略、
        出口代理日志、DNS/HTTP 访问日志或 eBPF/iptables 事件。
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1fr_auto]">
        <input
          className={inputClass}
          placeholder="按容器 ID 过滤"
          value={sandboxFilter}
          onChange={(e) => setSandboxFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="按用户 ID 过滤"
          value={userFilter}
          onChange={(e) => setUserFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="事件类型，例如：network_probe"
          value={eventTypeFilter}
          onChange={(e) => setEventTypeFilter(e.target.value)}
        />
        <input
          className={inputClass}
          placeholder="风险等级，例如：high"
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
        />
        <button
          onClick={() => load().catch(() => {})}
          className={adminActionButtonClass}
        >
          <AlertTriangle size={15} />
          刷新
        </button>
      </div>

      {items.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">暂无容器安全事件。</p>
      ) : (
        <div className="admin-data-table overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">时间</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">事件</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">目标</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">容器 / 用户</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">状态</th>
                <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">详情</th>
              </tr>
            </thead>
            <tbody>
              {pagedItems.map((item) => (
                <tr key={item.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">{new Date(item.created_at).toLocaleString()}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--foreground)]">{securityEventTypeLabel(item.event_type)}</div>
                    <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{item.event_type}</div>
                    <span className={`mt-2 inline-flex rounded-md border px-2 py-0.5 text-xs ${severityClassName(item.severity)}`}>
                      {severityLabel(item.severity)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">
                    <div>{item.dest_host || item.dest_ip || '-'}</div>
                    <div className="mt-1 max-w-[260px] break-all font-mono text-xs">
                      {[item.protocol, item.dest_port ? `:${item.dest_port}` : ''].filter(Boolean).join(' ') || '-'}
                    </div>
                    {item.connection_count > 0 && <div className="mt-1 text-xs">连接数：{item.connection_count}</div>}
                  </td>
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">
                    <div className="max-w-[240px] break-all font-mono text-xs">{item.sandbox_id || '-'}</div>
                    <div className="mt-1 break-all text-xs">{item.user_id || '-'}</div>
                  </td>
                  <td className="px-4 py-3 text-[var(--muted-foreground)]">{securityStatusLabel(item.status)}</td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => setSelectedEvent(item)}
                      className="admin-action-button"
                    >
                      <Eye size={12} />
                      预览
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PaginationBar total={items.length} page={page} pageSize={AUDIT_PAGE_SIZE} onPageChange={setPage} />

      {selectedEvent && (
        <SecurityEventPreviewModal item={selectedEvent} onClose={() => setSelectedEvent(null)} />
      )}
    </div>
  )
}

function SecurityEventPreviewModal({ item, onClose }: { item: AdminSecurityEvent; onClose: () => void }) {
  const backdropHandlers = useBackdropClose(onClose)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" {...backdropHandlers}>
      <div className={adminModalWideClass} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-[var(--foreground)]">安全事件详情</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              {securityEventTypeLabel(item.event_type)} / {severityLabel(item.severity)}
            </p>
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center justify-center rounded-xl border border-[var(--border)] p-2 text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid gap-4 p-5 lg:grid-cols-[320px_1fr]">
          <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--background)] p-4 text-sm">
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">事件类型</div>
              <div className="mt-1 text-[var(--foreground)]">{securityEventTypeLabel(item.event_type)}</div>
              <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{item.event_type}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">风险等级 / 状态</div>
              <div className="mt-1 text-[var(--foreground)]">{severityLabel(item.severity)} / {securityStatusLabel(item.status)}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">目标</div>
              <div className="mt-1 break-all text-[var(--foreground)]">{item.dest_host || '-'}</div>
              <div className="mt-1 break-all font-mono text-xs text-[var(--muted-foreground)]">
                {item.dest_ip || '-'} {item.dest_port ? `:${item.dest_port}` : ''}
              </div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">容器 / 用户</div>
              <div className="mt-1 break-all font-mono text-xs text-[var(--foreground)]">{item.sandbox_id || '-'}</div>
              <div className="mt-1 break-all text-xs text-[var(--muted-foreground)]">{item.user_id || '-'}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">检测器 / 规则</div>
              <div className="mt-1 text-[var(--foreground)]">{item.detector || '-'}</div>
              <div className="mt-1 text-xs text-[var(--muted-foreground)]">{item.rule_name || '-'}</div>
            </div>
            <div>
              <div className="text-xs text-[var(--muted-foreground)]">首次 / 最近发现</div>
              <div className="mt-1 text-[var(--foreground)]">{new Date(item.first_seen_at).toLocaleString()}</div>
              <div className="mt-1 text-xs text-[var(--muted-foreground)]">{new Date(item.last_seen_at).toLocaleString()}</div>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--background)] p-4">
            <div className="mb-2 text-sm font-medium text-[var(--foreground)]">事件证据</div>
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-[var(--muted)] p-4 text-xs text-[var(--muted-foreground)]">
              {JSON.stringify(item.detail_json || {}, null, 2)}
            </pre>
          </div>
        </div>
      </div>
    </div>
  )
}

function LoadingSpinner() {
  return (
    <div className="flex items-center justify-center py-12">
      <Loader2 size={24} className="animate-spin text-[var(--muted-foreground)]" />
    </div>
  )
}
