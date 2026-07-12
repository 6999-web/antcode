import { useCallback, useEffect, useMemo, useState } from 'react'
import { FolderOpen, Globe, Loader2, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import {
  type AdminManualSkill,
  type AdminSkillSource,
  adminDeleteSkillSource,
  adminImportSkill,
  adminListManualSkills,
  adminListSkillSources,
  adminRefreshManualSkills,
  adminSyncSkillSource,
  adminUpdateSkillSource,
} from '../lib/api'
import { PaginationBar, clampPage, paginateItems } from './PaginationBar'

const MANUAL_SKILLS_PAGE_SIZE = 6

function trustLevelLabel(value: string) {
  switch (value) {
    case 'trusted':
      return '可信'
    case 'reviewed':
      return '待审核'
    case 'untrusted':
      return '不可信'
    default:
      return value || '未设置'
  }
}

function sourceTypeLabel(value: string) {
  switch (value) {
    case 'git':
      return 'Git 仓库'
    case 'url':
      return '在线地址'
    case 'upload':
      return '上传记录'
    case 'local':
      return '本地目录'
    default:
      return value || '未知来源'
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

function normalizeManualSkill(item: AdminManualSkill): AdminManualSkill {
  return {
    ...item,
    files: Array.isArray(item.files) ? item.files : [],
    file_count: Number.isFinite(item.file_count) ? item.file_count : 0,
    template_count: item.template_count || 0,
    script_count: item.script_count || 0,
    asset_count: item.asset_count || 0,
  }
}

function normalizeSource(item: AdminSkillSource): AdminSkillSource {
  return {
    ...item,
    name: item.name || '未命名来源',
    source_type: item.source_type || 'local',
    source_ref: item.source_ref || '',
    trust_level: item.trust_level || '',
    last_sync_status: item.last_sync_status || '',
    last_error: item.last_error || '',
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
  const [uploading, setUploading] = useState(false)
  const [uploadName, setUploadName] = useState('')
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [manualPage, setManualPage] = useState(1)
  const [filePreviewSkill, setFilePreviewSkill] = useState<AdminManualSkill | null>(null)

  const pagedManualSkills = useMemo(
    () => paginateItems(manualSkills, manualPage, MANUAL_SKILLS_PAGE_SIZE),
    [manualPage, manualSkills],
  )

  useEffect(() => {
    setManualPage((current) => clampPage(current, manualSkills.length, MANUAL_SKILLS_PAGE_SIZE))
  }, [manualSkills.length])

  const manualStats = useMemo(() => {
    return manualSkills.reduce(
      (acc, item) => ({
        files: acc.files + (item.file_count || 0),
        templates: acc.templates + (item.template_count || 0),
        scripts: acc.scripts + (item.script_count || 0),
      }),
      { files: 0, templates: 0, scripts: 0 },
    )
  }, [manualSkills])

  const load = useCallback(async () => {
    const [sourceItems, manualItems] = await Promise.all([
      adminListSkillSources({ scopeType: 'global', limit: 100 }),
      adminListManualSkills(),
    ])
    setSources((Array.isArray(sourceItems) ? sourceItems : []).map(normalizeSource))
    setManualSkills((Array.isArray(manualItems) ? manualItems : []).map(normalizeManualSkill))
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    load()
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : '全局 Skills 加载失败，请刷新后重试。')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [load])

  const refreshManualSkills = async () => {
    setRefreshing(true)
    setError('')
    setSuccess('')
    try {
      const result = await adminRefreshManualSkills()
      setManualSkills((Array.isArray(result.items) ? result.items : []).map(normalizeManualSkill))
      setSuccess(`全局 Skills 索引已刷新：新增 ${result.created} 个，更新 ${result.updated} 个。`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '刷新全局 Skills 失败，请检查 manual-skills 目录后重试。')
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
      setError(err instanceof Error ? err.message : '刷新失败，请稍后重试。')
    } finally {
      setRefreshing(false)
    }
  }

  const uploadGlobalSkill = async () => {
    if (!uploadFile) {
      setError('请选择一个 Skill 压缩包后再上传。')
      return
    }
    setUploading(true)
    setError('')
    setSuccess('')
    try {
      const zipBase64 = await fileToBase64(uploadFile)
      const result = await adminImportSkill({
        mode: 'manual_repo',
        name: uploadName.trim() || uploadFile.name.replace(/\.zip$/i, ''),
        skill_markdown: '',
        zip_base64: zipBase64,
        zip_name: uploadFile.name,
      })
      await load()
      setUploadFile(null)
      setUploadName('')
      setSuccess(`全局 Skill 已上传：${result.folder || result.name || uploadFile.name}。系统已刷新索引，后续容器可直接使用。`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传全局 Skill 失败，请确认压缩包内包含 SKILL.md 后重试。')
    } finally {
      setUploading(false)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[320px] items-center justify-center text-sm text-[var(--muted-foreground)]">
        <Loader2 size={18} className="mr-2 animate-spin" />
        加载全局 Skills 中...
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[var(--foreground)]">全局 Skills 设置</h1>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            管理平台统一提供的 Skill。后台负责公共 Skill 包上传、全局索引和来源状态；个人 Skill 的启用和调用保留在 AntCode 的 Skills 页面完成。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={refreshManualSkills}
            disabled={refreshing}
            className="admin-action-button admin-action-button-primary"
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
            刷新全局索引
          </button>
          <button
            type="button"
            onClick={refreshAll}
            disabled={refreshing}
            className="admin-action-button disabled:opacity-60"
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
            刷新页面
          </button>
        </div>
      </div>

      {error && <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{error}</div>}
      {success && <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-600 dark:text-emerald-400">{success}</div>}

      <section className="admin-section-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <Upload size={12} />
              上传公共包
            </div>
            <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">上传全局 Skill 压缩包</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              适合平台统一提供的完整 Skill 包。上传后会写入 <code>manual-skills</code>，自动刷新索引，所有用户后续都能在 AntCode 中调用。
            </p>
          </div>
          <button
            type="button"
            onClick={uploadGlobalSkill}
            disabled={uploading || !uploadFile}
            className="admin-action-button admin-action-button-primary"
          >
            <Upload size={15} />
            {uploading ? '上传中…' : '上传并刷新'}
          </button>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-[0.8fr_1.2fr]">
          <label className="block">
            <span className="text-sm font-medium text-[var(--foreground)]">显示名称</span>
            <input
              value={uploadName}
              onChange={(e) => setUploadName(e.target.value)}
              placeholder="可选，默认使用压缩包或 SKILL.md 标题"
              className="admin-input mt-2"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-[var(--foreground)]">Skill 压缩包</span>
            <input
              type="file"
              accept=".zip,application/zip,application/x-zip-compressed"
              onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
              className="mt-2 block w-full rounded-2xl border border-dashed border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--muted-foreground)] file:mr-3 file:rounded-xl file:border-0 file:bg-[var(--secondary)] file:px-3 file:py-1.5 file:text-sm file:text-[var(--foreground)]"
            />
            <p className="mt-2 text-xs text-[var(--muted-foreground)]">支持单个 Skill 包，也支持多个 Skill 子目录组成的合集；脚本、模板、assets、references 会一起保留。</p>
          </label>
        </div>
      </section>

      <section className="admin-section-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <FolderOpen size={12} />
              manual-skills
            </div>
            <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">系统内置全局 Skill</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
              管理员把完整 Skill 包放入宿主机 <code>manual-skills/&lt;skill-name&gt;/</code> 后，刷新索引即可让所有用户访问。
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2 text-right text-xs text-[var(--muted-foreground)]">
            <div className="admin-stat-tile px-3 py-2">
              <div className="text-base font-semibold text-[var(--foreground)]">{manualSkills.length}</div>
              Skill
            </div>
            <div className="admin-stat-tile px-3 py-2">
              <div className="text-base font-semibold text-[var(--foreground)]">{manualStats.files}</div>
              文件
            </div>
            <div className="admin-stat-tile px-3 py-2">
              <div className="text-base font-semibold text-[var(--foreground)]">{manualStats.scripts}</div>
              脚本
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="admin-stat-tile p-4">
            <div className="text-sm font-medium text-[var(--foreground)]">全局使用方式</div>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-[var(--muted-foreground)]">
              <li>完整包放到宿主机 <code>manual-skills/&lt;skill-name&gt;/</code>，保留脚本、模板和资源目录。</li>
              <li>包根目录必须包含 <code>SKILL.md</code>。</li>
              <li>点击“刷新全局索引”，系统会注册到数据库并同步给后续创建的容器。</li>
              <li>用户在 AntCode 里通过 <code>/skill</code> 或 <code>@skill:</code> 使用，不需要每个账号重复上传。</li>
            </ol>
          </div>
          <div className="admin-stat-tile p-4">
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
            {pagedManualSkills.map((item) => (
              <div key={item.folder || item.name} className="admin-stat-tile p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--foreground)]">{item.title || item.name || item.folder}</div>
                    <div className="mt-1 truncate text-xs text-[var(--muted-foreground)]">@skill:{item.skill_key || item.folder}</div>
                    <div className="mt-1 truncate text-xs text-[var(--muted-foreground)]">{item.folder}</div>
                  </div>
                  <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-medium ${item.has_skill ? 'bg-emerald-500/10 text-emerald-500' : 'bg-yellow-500/10 text-yellow-500'}`}>
                    {item.has_skill ? '全局可用' : '缺少 SKILL.md'}
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-[var(--muted-foreground)]">
                  <div><span className="block text-[var(--foreground)]">{item.file_count || 0}</span>文件</div>
                  <div><span className="block text-[var(--foreground)]">{item.template_count || 0}</span>模板</div>
                  <div><span className="block text-[var(--foreground)]">{item.script_count || 0}</span>脚本</div>
                </div>
                <div className="mt-3 console-soft-block max-h-36 overflow-y-auto p-3">
                  <div className="mb-2 text-xs font-medium text-[var(--foreground)]">文件清单</div>
                  <div className="space-y-1 text-xs text-[var(--muted-foreground)]">
                    {item.files.length === 0 ? <div>空目录</div> : item.files.slice(0, 5).map((file) => <div key={file} className="truncate">{file}</div>)}
                    {item.files.length > 5 && (
                      <button
                        type="button"
                        onClick={() => setFilePreviewSkill(item)}
                        className="mt-2 text-xs font-medium text-[var(--primary)] hover:underline"
                      >
                        查看全部 {item.files.length} 个文件
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        <PaginationBar
          total={manualSkills.length}
          page={manualPage}
          pageSize={MANUAL_SKILLS_PAGE_SIZE}
          onPageChange={setManualPage}
          className="mt-4"
        />
      </section>

      <section className="admin-section-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted-foreground)]">
              <Globe size={12} />
              全局来源
            </div>
            <h2 className="mt-3 text-lg font-semibold text-[var(--foreground)]">已登记的全局 Skill 来源</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">这里只保留来源状态、同步和删除；公共压缩包请在上方“上传全局 Skill 压缩包”中导入。</p>
          </div>
          <div className="admin-stat-tile px-4 py-3 text-right">
            <div className="text-lg font-semibold text-[var(--foreground)]">{sources.length}</div>
            <div className="text-xs text-[var(--muted-foreground)]">全局来源</div>
          </div>
        </div>

        {sources.length === 0 ? (
          <p className="mt-4 text-sm text-[var(--muted-foreground)]">暂无全局来源。平台公共包可以在本页上传，或放入 manual-skills 后刷新索引。</p>
        ) : (
          <div className="admin-data-table mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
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
                    <tr key={item.id} className="align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-[var(--foreground)]">{item.name}</div>
                        <div className="mt-1 text-xs text-[var(--muted-foreground)]">{trustLevelLabel(item.trust_level)}</div>
                      </td>
                      <td className="px-4 py-3 text-[var(--muted-foreground)]">
                        <div>{sourceTypeLabel(item.source_type)}</div>
                        <div className="mt-1 max-w-[360px] truncate text-xs" title={item.source_ref}>{item.source_ref || '-'}</div>
                      </td>
                      <td className="px-4 py-3 text-[var(--muted-foreground)]">
                        <div>{syncStatusLabel(item.last_sync_status)}</div>
                        {item.last_synced_at && <div className="mt-1 text-xs">{new Date(item.last_synced_at).toLocaleString()}</div>}
                        {item.last_error && <div className="mt-1 max-w-[260px] text-xs text-red-400">{item.last_error}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={syncing || deleting || trusting || item.trust_level === 'trusted'}
                            onClick={async () => {
                              setTrustingId(item.id)
                              try {
                                const updated = await adminUpdateSkillSource(item.id, { trust_level: 'trusted' })
                                setSources((prev) => prev.map((entry) => (entry.id === item.id ? normalizeSource(updated) : entry)))
                              } finally {
                                setTrustingId('')
                              }
                            }}
                            className="rounded-md border border-emerald-500/30 px-2 py-1 text-xs font-medium text-emerald-500 hover:bg-emerald-500/10 disabled:opacity-50"
                          >
                            设为可信
                          </button>
                          <button
                            type="button"
                            disabled={syncing || deleting || trusting}
                            onClick={async () => {
                              setSyncingId(item.id)
                              try {
                                const updated = await adminSyncSkillSource(item.id)
                                setSources((prev) => prev.map((entry) => (entry.id === item.id ? normalizeSource(updated) : entry)))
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
                            type="button"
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


      {filePreviewSkill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setFilePreviewSkill(null)}>
          <div className="console-modal-panel w-full max-w-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold text-[var(--foreground)]">{filePreviewSkill.title || filePreviewSkill.name || filePreviewSkill.folder}</h2>
                <p className="mt-1 text-xs text-[var(--muted-foreground)]">共 {filePreviewSkill.files.length} 个文件</p>
              </div>
              <button
                type="button"
                onClick={() => setFilePreviewSkill(null)}
                className="admin-action-button"
              >
                <X size={14} />
                关闭
              </button>
            </div>
            <div className="max-h-[60vh] overflow-auto p-5">
              <div className="grid gap-2 text-xs text-[var(--muted-foreground)] sm:grid-cols-2">
                {filePreviewSkill.files.map((file) => (
                  <div key={file} className="truncate rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 font-mono" title={file}>
                    {file}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const [, base64 = ''] = result.split(',', 2)
      resolve(base64)
    }
    reader.onerror = () => reject(new Error('读取压缩包失败，请重新选择文件。'))
    reader.readAsDataURL(file)
  })
}
