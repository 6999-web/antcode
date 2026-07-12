import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  Clock,
  Users,
  LayoutDashboard,
  Box,
  UserPlus,
  Trash2,
  X,
  MessageSquare,
  Pencil,
  Settings,
  Plus,
  Minus,
  Key,
  Bot,
  Hash,
  FolderOpen,
} from 'lucide-react'
import {
  listMembers,
  addMember,
  removeMember,
  getWorkspaceDefaults,
  getWorkspaceLLMQuota,
  getWorkspaceLLMConfig,
  setWorkspaceLLMConfig,
  deleteWorkspaceLLMConfig,
  getModelserverStatus,
  disconnectModelserver,
  renameWorkspace,
  listWorkspaceIMChannels,
  deleteWorkspaceIMChannel,
  updateWorkspaceIMChannel,
  type Workspace,
  type WorkspaceMember,
  type WorkspaceSandboxDefaults,
  type WorkspaceLLMQuota,
  type WorkspaceLLMConfig,
  type LLMSource,
  type ModelserverStatus,
  type IMChannel,
} from '../lib/api'
import { ConfirmModal } from './Modals'
import { WeixinLoginModal } from './WeixinLoginModal'
import { TelegramConfigModal } from './TelegramConfigModal'
import { MatrixConfigModal } from './MatrixConfigModal'

type Tab = 'overview' | 'members' | 'settings'

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]'
const tabButtonBaseClass = `inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${focusRing}`

interface WorkspaceDetailProps {
  workspace: Workspace
  onRename?: (id: string, name: string) => void
}

function createEmptySource(): LLMSource {
  return {
    id: '',
    name: '',
    base_url: '',
    api_key: '',
    models: [{ id: '', name: '' }],
  }
}

function WorkspaceHeader({
  workspace,
  editing,
  editName,
  tabs,
  activeTab,
  membersCount,
  onEditNameChange,
  onEditStart,
  onEditSave,
  onEditCancel,
  onTabChange,
}: {
  workspace: Workspace
  editing: boolean
  editName: string
  tabs: { key: Tab; label: string; icon: React.ReactNode }[]
  activeTab: Tab
  membersCount: number
  onEditNameChange: (value: string) => void
  onEditStart: () => void
  onEditSave: () => void
  onEditCancel: () => void
  onTabChange: (tab: Tab) => void
}) {
  return (
    <div className="shrink-0 border-b border-[var(--border)] bg-[var(--console-surface)] px-6 py-5 backdrop-blur-xl">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div className="console-brand-mark h-16 w-16 shrink-0">
            <FolderOpen size={28} />
          </div>
          <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {editing ? (
              <input
                autoFocus
                name="workspace-display-name"
                autoComplete="off"
                className={`border-b border-[var(--border)] bg-transparent text-2xl font-semibold tracking-tight text-[var(--foreground)] outline-none ${focusRing}`}
                value={editName}
                onChange={(e) => onEditNameChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    onEditSave()
                  } else if (e.key === 'Escape') {
                    onEditCancel()
                  }
                }}
                onBlur={onEditSave}
              />
            ) : (
              <>
                <h1 className="truncate text-2xl font-semibold tracking-tight text-[var(--foreground)]">{workspace.name}</h1>
                <button
                  type="button"
                  onClick={onEditStart}
                  aria-label="重命名工作区"
                  className={`rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)] ${focusRing}`}
                >
                  <Pencil size={14} />
                </button>
              </>
            )}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className="rounded-full border border-[var(--border)] bg-[var(--background)]/70 px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)]">
              工作区
            </span>
            <span className="rounded-full border border-[var(--border)] bg-[var(--background)]/70 px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)]">
              {membersCount} 名成员
            </span>
          </div>
          </div>
        </div>
      </div>
      <div className="mt-5 inline-flex w-fit rounded-2xl border border-[var(--border)] bg-[var(--background)]/80 p-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => onTabChange(t.key)}
            className={`${tabButtonBaseClass} ${
              activeTab === t.key
                ? 'bg-[var(--console-accent-soft)] text-[var(--console-accent-strong)]'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] hover:bg-[var(--console-accent-muted)]'
            }`}
          >
            {t.icon}
            {t.label}
            {t.key === 'members' && membersCount > 0 && (
              <span className="ml-0.5 rounded-full bg-[var(--muted)] px-1.5 py-0 text-[10px] text-[var(--muted-foreground)]">
                {membersCount}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}

export function WorkspaceDetail({ workspace, onRename }: WorkspaceDetailProps) {
  const [tab, setTab] = useState<Tab>('overview')
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [sbxQuota, setSbxQuota] = useState<{ current: number; max: number } | null>(null)
  const [defaults, setDefaults] = useState<WorkspaceSandboxDefaults | null>(null)
  const [llmQuota, setLlmQuota] = useState<WorkspaceLLMQuota | null>(null)
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState(workspace.name)

  useEffect(() => {
    queueMicrotask(() => {
      setTab('overview')
      setMembers([])
      setSbxQuota(null)
      setDefaults(null)
      setLlmQuota(null)
    })

    listMembers(workspace.id).then(setMembers).catch(() => {})
    getWorkspaceDefaults(workspace.id).then((d) => {
      setDefaults(d)
      setSbxQuota({ current: d.current_sandboxes, max: d.max_sandboxes })
    }).catch(() => {})
    getWorkspaceLLMQuota(workspace.id).then(setLlmQuota).catch(() => {})
  }, [workspace.id])

  const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = useMemo(() => [
    { key: 'overview', label: '概览', icon: <LayoutDashboard size={15} /> },
    { key: 'members', label: '成员', icon: <Users size={15} /> },
    { key: 'settings', label: '设置', icon: <Settings size={15} /> },
  ], [])

  const handleEditSave = useCallback(() => {
    const trimmed = editName.trim()
    if (trimmed && trimmed !== workspace.name) {
      renameWorkspace(workspace.id, trimmed).then(() => onRename?.(workspace.id, trimmed)).catch(() => {})
    }
    setEditing(false)
  }, [editName, onRename, workspace.id, workspace.name])

  const handleEditCancel = useCallback(() => {
    setEditName(workspace.name)
    setEditing(false)
  }, [workspace.name])

  return (
    <div className="flex h-full w-full flex-col">
      <WorkspaceHeader
        workspace={workspace}
        editing={editing}
        editName={editName}
        tabs={tabs}
        activeTab={tab}
        membersCount={members.length}
        onEditNameChange={setEditName}
        onEditStart={() => { setEditName(workspace.name); setEditing(true) }}
        onEditSave={handleEditSave}
        onEditCancel={handleEditCancel}
        onTabChange={setTab}
      />

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6 md:p-7">
        {tab === 'overview' && (
          <OverviewTab
            workspace={workspace}
            sbxQuota={sbxQuota}
            defaults={defaults}
            llmQuota={llmQuota}
          />
        )}
        {tab === 'members' && (
          <MembersTab
            workspaceId={workspace.id}
            members={members}
            setMembers={setMembers}
          />
        )}
        {tab === 'settings' && (
          <SettingsTab workspaceId={workspace.id} />
        )}
      </div>
    </div>
  )
}

function OverviewTab({ workspace, sbxQuota, defaults, llmQuota }: {
  workspace: Workspace
  sbxQuota: { current: number; max: number } | null
  defaults: WorkspaceSandboxDefaults | null
  llmQuota: WorkspaceLLMQuota | null
}) {
  const effectiveMaxRpd = llmQuota?.workspace_quota?.max_rpd ?? llmQuota?.default_max_rpd ?? null
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      {/* Info cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <InfoCard icon={<Clock size={14} />} label="创建时间" value={new Date(workspace.created_at).toLocaleString()} />
        {sbxQuota && (
          <InfoCard
            icon={<Box size={14} />}
            label="容器数"
            value={`${sbxQuota.current} / ${sbxQuota.max === 0 ? '\u221E' : sbxQuota.max}`}
          />
        )}
        {effectiveMaxRpd !== null && (
          <InfoCard
            icon={<Box size={14} />}
            label="RPD"
            value={`${llmQuota?.today_request_count ?? 0} / ${effectiveMaxRpd === 0 ? '\u221E' : String(effectiveMaxRpd)}`}
          />
        )}
      </div>

      {/* Resource limits */}
      {defaults && (
        <div className="workspace-card workspace-hero-card">
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-5 py-3">
            <span className="text-sm font-medium text-[var(--foreground)]">资源限制</span>
          </div>
          <div className="grid grid-cols-2 gap-px bg-[var(--border)] sm:grid-cols-4">
            <StatCell label="最大 CPU" value={`${(defaults.max_sandbox_cpu / 1000).toFixed(1)} 核`} />
            <StatCell label="最大内存" value={`${Math.round(defaults.max_sandbox_memory / (1024 * 1024))} MB`} />
            <StatCell label="最大空闲时长" value={defaults.max_idle_timeout > 0 ? `${Math.round(defaults.max_idle_timeout / 60)} 分钟` : '不限'} />
            <StatCell label="最大容器数" value={defaults.max_sandboxes === 0 ? '\u221E' : String(defaults.max_sandboxes)} />
          </div>
        </div>
      )}
    </div>
  )
}

function MembersTab({ workspaceId, members, setMembers }: {
  workspaceId: string
  members: WorkspaceMember[]
  setMembers: React.Dispatch<React.SetStateAction<WorkspaceMember[]>>
}) {
  const [showAdd, setShowAdd] = useState(false)
  const [addEmail, setAddEmail] = useState('')
  const [addRole, setAddRole] = useState('developer')
  const [addError, setAddError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<WorkspaceMember | null>(null)

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!addEmail.trim()) return
    setAddError(null)
    try {
      const m = await addMember(workspaceId, addEmail.trim(), addRole)
      setMembers((prev) => [...prev, m])
      setAddEmail('')
      setShowAdd(false)
    } catch {
      setAddError('添加成员失败，用户可能不存在。')
    }
  }

  const doRemove = async (userId: string) => {
    setConfirmRemove(null)
    try {
      await removeMember(workspaceId, userId)
      setMembers((prev) => prev.filter((m) => m.user_id !== userId))
    } catch { /* ignore */ }
  }

  const roleColors: Record<string, string> = {
    owner: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
    maintainer: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
    developer: 'bg-green-500/10 text-green-400 border-green-500/20',
    guest: 'bg-gray-500/10 text-[var(--muted-foreground)] border-gray-500/20',
  }

  return (
    <div className="max-w-2xl">
      <div className="mb-4 flex items-center justify-between">
        <span className="text-sm font-medium text-[var(--foreground)]">
          共 {members.length} 名成员
        </span>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--secondary)] transition-colors ${focusRing}`}
        >
          {showAdd ? <X size={13} /> : <UserPlus size={13} />}
          {showAdd ? '取消' : '添加成员'}
        </button>
      </div>

      {showAdd && (
        <form onSubmit={handleAdd} className="workspace-card mb-4 p-4">
          <div className="flex gap-3">
            <input
              autoFocus
              type="email"
              name="member-email"
              autoComplete="email"
              value={addEmail}
              onChange={(e) => setAddEmail(e.target.value)}
              placeholder="邮箱地址"
              className={`flex-1 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus:border-[var(--primary)] ${focusRing}`}
            />
            <select
              name="member-role"
              value={addRole}
              onChange={(e) => setAddRole(e.target.value)}
              className={`rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus:border-[var(--primary)] ${focusRing}`}
            >
              <option value="developer">开发者</option>
              <option value="maintainer">维护者</option>
              <option value="guest">访客</option>
            </select>
            <button
              type="submit"
              disabled={!addEmail.trim()}
              className={`console-primary-button rounded-xl px-4 py-2 text-sm font-medium hover:opacity-90 ${focusRing}`}
            >
              添加
            </button>
          </div>
          {addError && (
            <p className="mt-2 text-xs text-red-400">{addError}</p>
          )}
        </form>
      )}

      <div className="workspace-card overflow-hidden">
        {members.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-[var(--muted-foreground)]">
            <Users size={32} className="mb-3 opacity-30" />
            <span className="text-sm">暂无成员</span>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {members.map((m) => (
              <div key={m.user_id} className="group flex items-center justify-between px-4 py-3 transition-colors hover:bg-[var(--secondary)]/30">
                <div className="flex items-center gap-3 min-w-0">
                  {m.picture ? (
                    <img src={m.picture} alt={m.email} className="h-8 w-8 shrink-0 rounded-full object-cover" />
                  ) : (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--secondary)] text-xs font-medium text-[var(--foreground)]">
                      {(m.email || '?')[0].toUpperCase()}
                    </div>
                  )}
                  <span className="text-sm text-[var(--foreground)] truncate">{m.email}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${roleColors[m.role] || roleColors.guest}`}>
                    {m.role}
                  </span>
                  {m.role !== 'owner' && (
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(m)}
                      aria-label={`移除成员 ${m.email}`}
                      className={`hidden rounded p-1 text-[var(--muted-foreground)] hover:bg-red-500/10 hover:text-red-400 group-hover:block transition-colors ${focusRing}`}
                      title="移除成员"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmRemove && (
        <ConfirmModal
          title="移除成员"
          message={`确定要将 “${confirmRemove.email}” 移出该工作区吗？`}
          confirmLabel="移除"
          destructive
          onConfirm={() => doRemove(confirmRemove.user_id)}
          onCancel={() => setConfirmRemove(null)}
        />
      )}
    </div>
  )
}

function SettingsTab({ workspaceId }: { workspaceId: string }) {
  const [config, setConfig] = useState<WorkspaceLLMConfig | null>(null)
  const [editMode, setEditMode] = useState(false)
  const [sources, setSources] = useState<LLMSource[]>([createEmptySource()])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [msStatus, setMsStatus] = useState<ModelserverStatus | null>(null)

  // IM Channels state
  const [imChannels, setImChannels] = useState<IMChannel[]>([])
  const [showWeixinLogin, setShowWeixinLogin] = useState(false)
  const [showTelegramConfig, setShowTelegramConfig] = useState(false)
  const [showMatrixConfig, setShowMatrixConfig] = useState(false)
  const [confirmDeleteChannel, setConfirmDeleteChannel] = useState<IMChannel | null>(null)

  const loadChannels = useCallback(() => {
    listWorkspaceIMChannels(workspaceId).then(r => setImChannels(r.channels || [])).catch(() => {})
  }, [workspaceId])

  const load = useCallback(() => {
    getWorkspaceLLMConfig(workspaceId).then(setConfig).catch(() => {})
  }, [workspaceId])

  useEffect(() => { load() }, [load])
  useEffect(() => { loadChannels() }, [loadChannels])

  useEffect(() => {
    getModelserverStatus(workspaceId).then(setMsStatus).catch(() => setMsStatus({ connected: false }))
  }, [workspaceId])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const msParam = params.get('modelserver')
    if (msParam === 'connected' || msParam === 'error') {
      if (msParam === 'connected') {
        getModelserverStatus(workspaceId).then(setMsStatus)
      }
      // Clean URL params
      const url = new URL(window.location.href)
      url.searchParams.delete('modelserver')
      url.searchParams.delete('message')
      window.history.replaceState({}, '', url.pathname + (url.searchParams.toString() ? '?' + url.searchParams.toString() : ''))
    }
  }, [workspaceId])

  const startEdit = () => {
    if (config?.configured) {
      setSources(config.sources && config.sources.length > 0 ? config.sources.map((source) => ({
        ...source,
        api_key: '',
        models: source.models && source.models.length > 0 ? [...source.models] : [{ id: '', name: '' }],
      })) : [createEmptySource()])
    } else {
      setSources([createEmptySource()])
    }
    setError(null)
    setEditMode(true)
  }

  const handleSave = async () => {
    const validSources = sources
      .map((source, idx) => ({
        id: source.id.trim() || `source-${idx + 1}`,
        name: source.name.trim() || `模型源 ${idx + 1}`,
        base_url: source.base_url.trim(),
        api_key: source.api_key?.trim() || '',
        models: source.models.filter((model) => model.id.trim() && model.name.trim()).map((model) => ({
          id: model.id.trim(),
          name: model.name.trim(),
        })),
      }))
      .filter((source) => source.base_url || source.models.length > 0 || source.api_key)
    if (validSources.length === 0) {
      setError('至少配置一个模型源')
      return
    }
    for (const source of validSources) {
      if (!source.base_url) {
        setError(`模型源“${source.name}”需要填写基础地址`)
        return
      }
      if (!source.api_key && !(config?.configured && (config.sources || []).some((existing) => existing.id === source.id))) {
        setError(`模型源“${source.name}”首次配置需要填写 API Key`)
        return
      }
      if (source.models.length === 0) {
        setError(`模型源“${source.name}”至少添加一个模型代号和显示名称`)
        return
      }
    }
    setSaving(true)
    setError(null)
    try {
      await setWorkspaceLLMConfig(workspaceId, {
        sources: validSources,
      })
      setEditMode(false)
      load()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存配置失败')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    setConfirmDelete(false)
    try {
      await deleteWorkspaceLLMConfig(workspaceId)
      setEditMode(false)
      load()
    } catch { /* ignore */ }
  }

  const addSource = () => setSources((prev) => [...prev, createEmptySource()])
  const removeSource = (sourceIdx: number) => setSources((prev) => prev.filter((_, idx) => idx !== sourceIdx))
  const updateSource = (sourceIdx: number, field: 'id' | 'name' | 'base_url' | 'api_key', value: string) => {
    setSources((prev) => prev.map((source, idx) => (idx === sourceIdx ? { ...source, [field]: value } : source)))
  }
  const addModel = (sourceIdx: number) => {
    setSources((prev) => prev.map((source, idx) => (
      idx === sourceIdx ? { ...source, models: [...source.models, { id: '', name: '' }] } : source
    )))
  }
  const removeModel = (sourceIdx: number, modelIdx: number) => {
    setSources((prev) => prev.map((source, idx) => (
      idx === sourceIdx ? { ...source, models: source.models.filter((_, i) => i !== modelIdx) } : source
    )))
  }
  const updateModel = (sourceIdx: number, modelIdx: number, field: 'id' | 'name', value: string) => {
    setSources((prev) => prev.map((source, idx) => {
      if (idx !== sourceIdx) return source
      return {
        ...source,
        models: source.models.map((model, i) => (i === modelIdx ? { ...model, [field]: value } : model)),
      }
    }))
  }

  const inputCls = `console-input w-full ${focusRing}`

  if (!config) return null

  if (editMode) {
    return (
      <div className="max-w-2xl">
        <div className="workspace-card workspace-hero-card p-5">
          <h3 className="mb-4 text-base font-semibold text-[var(--foreground)]">LLM 提供商配置</h3>

          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="text-xs text-[var(--muted-foreground)]">可以为当前工作区配置多个内网模型 API，容器里可按模型源区分使用。</div>
              <button type="button" onClick={addSource} className={`inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] ${focusRing}`}>
                <Plus size={12} /> 添加模型源
              </button>
            </div>
            <div className="flex flex-col gap-3">
              {sources.map((source, sourceIdx) => (
                <div key={sourceIdx} className="workspace-soft-panel p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-sm font-medium text-[var(--foreground)]">模型源 {sourceIdx + 1}</span>
                    {sources.length > 1 && (
                      <button type="button" onClick={() => removeSource(sourceIdx)} aria-label={`移除模型源 ${sourceIdx + 1}`} className={`shrink-0 rounded p-1 text-[var(--muted-foreground)] hover:text-red-400 ${focusRing}`}>
                        <Minus size={14} />
                      </button>
                    )}
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <input type="text" name={`llm-source-${sourceIdx}-id`} autoComplete="off" value={source.id} onChange={e => updateSource(sourceIdx, 'id', e.target.value)} placeholder="唯一标识，例如 glm-gateway" className={inputCls} />
                    <input type="text" name={`llm-source-${sourceIdx}-name`} autoComplete="off" value={source.name} onChange={e => updateSource(sourceIdx, 'name', e.target.value)} placeholder="显示名称，例如 GLM 内网网关" className={inputCls} />
                    <div className="md:col-span-2">
                      <input type="url" name={`llm-source-${sourceIdx}-base-url`} autoComplete="url" value={source.base_url} onChange={e => updateSource(sourceIdx, 'base_url', e.target.value)} placeholder="http://10.2.164.106:8085/v2" className={inputCls} />
                      <p className="mt-1 text-xs text-[var(--muted-foreground)]">填写可直接访问的模型服务地址。OpenAI 兼容接口通常类似 `http://IP:PORT/v1` 或 `http://IP:PORT/v2`。</p>
                    </div>
                    <div className="md:col-span-2">
                      <input type="password" name={`llm-source-${sourceIdx}-api-key`} autoComplete="off" value={source.api_key || ''} onChange={e => updateSource(sourceIdx, 'api_key', e.target.value)} placeholder={config.configured && (config.sources || []).some((item) => item.id === source.id) ? '留空则保留当前密钥' : '请输入该模型源 API Key'} className={inputCls} />
                    </div>
                  </div>
                  <div className="mt-4">
                    <div className="mb-2 flex items-center justify-between">
                      <label className="text-xs text-[var(--muted-foreground)]">模型</label>
                      <button type="button" onClick={() => addModel(sourceIdx)} className={`inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] ${focusRing}`}>
                        <Plus size={12} /> 添加
                      </button>
                    </div>
                    <p className="mb-2 text-xs text-[var(--muted-foreground)]">
                      `模型代号` 要填写上游真实 `model id`；`显示名称` 只是给当前工作区展示。
                    </p>
                    <div className="flex flex-col gap-2">
                      {source.models.map((m, modelIdx) => (
                        <div key={modelIdx} className="flex gap-2 items-center">
                          <input type="text" name={`llm-source-${sourceIdx}-model-${modelIdx}-id`} autoComplete="off" value={m.id} onChange={e => updateModel(sourceIdx, modelIdx, 'id', e.target.value)} placeholder="模型代号，例如 ayenaspring-pro-001" className={inputCls} />
                          <input type="text" name={`llm-source-${sourceIdx}-model-${modelIdx}-name`} autoComplete="off" value={m.name} onChange={e => updateModel(sourceIdx, modelIdx, 'name', e.target.value)} placeholder="显示名称，例如 酷睿" className={inputCls} />
                          {source.models.length > 1 && (
                            <button type="button" onClick={() => removeModel(sourceIdx, modelIdx)} aria-label={`移除模型 ${modelIdx + 1}`} className={`shrink-0 rounded p-1 text-[var(--muted-foreground)] hover:text-red-400 ${focusRing}`}>
                              <Minus size={14} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {error && <p className="text-xs text-red-400">{error}</p>}

            <div className="flex gap-2 justify-end pt-2">
              <button type="button" onClick={() => setEditMode(false)} className={`console-secondary-button rounded-xl px-4 py-2 text-xs font-medium ${focusRing}`}>
                取消
              </button>
              <button type="button" onClick={handleSave} disabled={saving} className={`console-primary-button rounded-xl px-4 py-2 text-xs font-medium ${focusRing}`}>
                {saving ? '保存中…' : '保存配置'}
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-2xl">
      <h3 className="text-base font-semibold text-[var(--foreground)] mb-4">LLM 提供商</h3>

      {/* ModelServer */}
      <div className="workspace-card mb-4">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3">
          <span className="text-sm font-medium text-[var(--foreground)]">ModelServer</span>
          {msStatus?.connected && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { window.location.href = `/api/workspaces/${workspaceId}/modelserver/connect` }}
                className={`console-secondary-button rounded-xl px-3 py-1.5 text-xs font-medium ${focusRing}`}
              >
                重新连接
              </button>
              <button
                type="button"
                onClick={async () => {
                  await disconnectModelserver(workspaceId)
                  setMsStatus({ connected: false })
                }}
                className={`rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/20 ${focusRing}`}
              >
                断开连接
              </button>
            </div>
          )}
        </div>
        <div className="px-5 py-4">
          {msStatus?.connected ? (
            <div>
              <p className="mb-2 text-sm text-[var(--foreground)]">
                已连接项目：<strong>{msStatus.project_name}</strong>
              </p>
              {msStatus.models && msStatus.models.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {msStatus.models.map(m => (
                    <span key={m.id} className="workspace-chip px-2.5 py-1 text-xs">{m.id}</span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <span className="text-sm text-[var(--muted-foreground)]">尚未连接</span>
              <button
                type="button"
                onClick={() => { window.location.href = `/api/workspaces/${workspaceId}/modelserver/connect` }}
                className={`console-secondary-button rounded-xl px-3 py-1.5 text-xs font-medium ${focusRing}`}
              >
                连接
              </button>
            </div>
          )}
        </div>
      </div>

      {msStatus?.connected && (
        <p className="text-xs text-[var(--muted-foreground)] mb-4">
          下方自定义提供商配置会被 ModelServer 连接覆盖。
        </p>
      )}

      {/* Custom Provider */}
      <div className="workspace-card">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3">
          <div className="flex items-center gap-2">
            <Key size={14} className="text-[var(--muted-foreground)]" />
            <span className="text-sm font-medium text-[var(--foreground)]">自定义提供商</span>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={startEdit} className={`console-secondary-button rounded-xl px-3 py-1.5 text-xs font-medium ${focusRing}`}>
              {config.configured ? '编辑' : '配置'}
            </button>
            {config.configured && (
              <button type="button" onClick={() => setConfirmDelete(true)} className={`rounded-md border border-red-500/20 bg-red-500/10 px-3 py-1 text-xs font-medium text-red-400 hover:bg-red-500/20 ${focusRing}`}>
                移除
              </button>
            )}
          </div>
        </div>
        <div className="px-5 py-4">
          {config.configured ? (
            <div className="flex flex-col gap-2 text-sm">
              <div className="flex justify-between">
                <span className="text-[var(--muted-foreground)]">模型源</span>
                <span className="text-[var(--foreground)]">已配置 {config.sources?.length || 0} 个</span>
              </div>
              {config.sources && config.sources.length > 0 && (
                <div className="mt-2 flex flex-col gap-3">
                  {config.sources.map((source) => (
                    <div key={source.id} className="workspace-soft-panel px-3 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-medium text-[var(--foreground)]">{source.name}</div>
                          <div className="font-mono text-[11px] text-[var(--muted-foreground)]">{source.base_url}</div>
                        </div>
                        <div className="font-mono text-[11px] text-[var(--muted-foreground)]">{source.api_key}</div>
                      </div>
                      {source.models && source.models.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {source.models.map((model) => (
                            <span key={model.id} className="rounded-full border border-[var(--border)] bg-[var(--secondary)] px-2.5 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)]">
                              {model.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="text-sm text-[var(--muted-foreground)]">
              当前使用平台默认配置。你也可以为当前工作区配置多个内网 API，让容器直接连接到不同模型源。
            </div>
          )}
        </div>
      </div>

      {confirmDelete && (
        <ConfirmModal
          title="移除 LLM 配置"
          message="确认移除自定义 LLM 配置吗？新建容器将改用平台默认配置。"
          confirmLabel="移除"
          destructive
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      )}

      {/* IM Channels */}
      <div className="workspace-card mt-6">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3">
          <div className="flex items-center gap-2">
            <MessageSquare size={14} className="text-green-400" />
            <span className="text-sm font-medium text-[var(--foreground)]">IM 通道</span>
          </div>
        </div>
        <div className="px-5 py-4">
          {imChannels.length > 0 ? (
            <div className="flex flex-col gap-2 mb-4">
              {imChannels.map((ch) => (
                <div key={ch.id} className="workspace-soft-panel flex items-center justify-between px-3 py-3">
                  <div className="flex items-center gap-3">
                    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      ch.provider === 'telegram'
                        ? 'bg-blue-500/10 text-blue-400'
                        : ch.provider === 'matrix'
                          ? 'bg-purple-500/10 text-purple-400'
                          : 'bg-green-500/10 text-green-400'
                    }`}>
                      {ch.provider === 'telegram' ? 'Telegram' : ch.provider === 'matrix' ? 'Matrix' : '微信'}
                    </span>
                    <span className="text-xs font-mono text-[var(--foreground)]">{ch.bot_id}</span>
                    <span className="text-[11px] text-[var(--muted-foreground)]">
                      {new Date(ch.bound_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] cursor-pointer" title="仅在群聊中被 @ 时回复">
                      <input
                        type="checkbox"
                        name={`im-channel-${ch.id}-require-mention`}
                        checked={ch.require_mention}
                        onChange={async (e) => {
                          try {
                            await updateWorkspaceIMChannel(workspaceId, ch.id, { require_mention: e.target.checked })
                            loadChannels()
                          } catch {
                            // ignore channel update errors
                          }
                        }}
                        className="rounded"
                      />
                      @mention
                    </label>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteChannel(ch)}
                      aria-label={`删除 IM 通道 ${ch.bot_id}`}
                      className={`rounded p-1 text-[var(--muted-foreground)] hover:bg-red-500/10 hover:text-red-400 transition-colors ${focusRing}`}
                      title="删除通道"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-[var(--muted-foreground)] mb-4">暂未配置 IM 通道。</p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowWeixinLogin(true)}
              className={`inline-flex items-center gap-1.5 rounded-xl border border-green-500/30 bg-green-500/10 px-3 py-2 text-xs font-medium text-green-500 transition-colors hover:bg-green-500/20 ${focusRing}`}
            >
              <MessageSquare size={13} />
              微信
            </button>
            <button
              type="button"
              onClick={() => setShowTelegramConfig(true)}
              className={`inline-flex items-center gap-1.5 rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs font-medium text-blue-500 transition-colors hover:bg-blue-500/20 ${focusRing}`}
            >
              <Bot size={13} />
              Telegram
            </button>
            <button
              type="button"
              onClick={() => setShowMatrixConfig(true)}
              className={`inline-flex items-center gap-1.5 rounded-xl border border-purple-500/30 bg-purple-500/10 px-3 py-2 text-xs font-medium text-purple-500 transition-colors hover:bg-purple-500/20 ${focusRing}`}
            >
              <Hash size={13} />
              Matrix
            </button>
          </div>
        </div>
      </div>

      {/* IM Channel modals */}
      {confirmDeleteChannel && (
        <ConfirmModal
          title="删除 IM 通道"
          message={`确认删除 ${confirmDeleteChannel.provider} 通道“${confirmDeleteChannel.bot_id}”吗？绑定到该通道的容器会自动解绑。`}
          confirmLabel="删除"
          destructive
          onConfirm={async () => {
            const ch = confirmDeleteChannel
            setConfirmDeleteChannel(null)
            try {
              await deleteWorkspaceIMChannel(workspaceId, ch.id)
              loadChannels()
            } catch { /* ignore */ }
          }}
          onCancel={() => setConfirmDeleteChannel(null)}
        />
      )}
      {showWeixinLogin && (
        <WeixinLoginModal
          workspaceId={workspaceId}
          onClose={() => setShowWeixinLogin(false)}
          onConnected={() => { loadChannels() }}
        />
      )}
      {showTelegramConfig && (
        <TelegramConfigModal
          workspaceId={workspaceId}
          onClose={() => setShowTelegramConfig(false)}
          onConnected={() => { loadChannels() }}
        />
      )}
      {showMatrixConfig && (
        <MatrixConfigModal
          workspaceId={workspaceId}
          onClose={() => setShowMatrixConfig(false)}
          onConnected={() => { loadChannels() }}
        />
      )}
    </div>
  )
}

function InfoCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="workspace-card workspace-stat-card px-4 py-4">
      <div className="mb-1 flex items-center gap-1.5 text-[var(--muted-foreground)]">
        {icon}
        <span className="text-xs">{label}</span>
      </div>
      <div className="truncate text-sm font-semibold text-[var(--foreground)]">{value}</div>
    </div>
  )
}

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-[var(--card)] px-4 py-4">
      <div className="text-xs font-medium text-[var(--muted-foreground)]">{label}</div>
      <div className="mt-1 text-sm font-semibold text-[var(--foreground)]">{value}</div>
    </div>
  )
}
