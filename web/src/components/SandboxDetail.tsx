import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  ExternalLink,
  Clock,
  Activity,
  Cpu,
  MemoryStick,
  Timer,
  Hash,
  MessageSquare,
  Play,
  Pause,
  Trash2,
  LayoutDashboard,
  Copy,
  Check,
  Pencil,
  Laptop,
  HardDrive,
  Server,
  FolderOpen,
	  Link2,
	  Link2Off,
	  RefreshCw,
	  Wand2,
	  MoreHorizontal,
	} from 'lucide-react'
import {
  getSandboxUsage,
  renameSandbox,
  listWorkspaceIMChannels,
  bindSandboxToChannel,
  unbindSandboxFromChannel,
  type Sandbox,
  type AgentInfo,
  type UsageSummary,
  type IMBinding,
  type IMChannel,
	  listIMBindings,
	  listSandboxPorts,
	  autostartSandboxServices,
	  createMultiAgentRun,
	  listMultiAgentRuns,
	  cancelMultiAgentRun,
	  type MultiAgentRun,
	  type SandboxPreviewLink,
	} from '../lib/api'
import { copyText } from '../lib/compat'
import { ConfirmModal } from './Modals'

type Tab = 'overview'

interface SandboxDetailProps {
  sandbox: Sandbox
  onPause: (id: string) => void
  onResume: (id: string) => void
  onDelete: (id: string) => void
  onRename?: (id: string, name: string) => void
}

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]'
const actionButtonClass = `inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--card)]/80 px-3.5 py-2 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--secondary)] transition-colors ${focusRing}`
const tabButtonBaseClass = `inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${focusRing}`

const statusLabelMap: Record<string, string> = {
  running: '运行中',
  paused: '已暂停',
  offline: '离线',
  pausing: '暂停中',
  resuming: '恢复中',
  creating: '创建中',
}

const multiAgentStatusLabel: Record<string, string> = {
  queued: '排队中',
  pending: '等待中',
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

function multiAgentStatusClass(status: string) {
  if (status === 'completed') return 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600'
  if (status === 'failed') return 'border-red-500/25 bg-red-500/10 text-red-500'
  if (status === 'cancelled') return 'border-zinc-500/25 bg-zinc-500/10 text-[var(--muted-foreground)]'
  if (status === 'running') return 'border-sky-500/25 bg-sky-500/10 text-sky-600'
  return 'border-[var(--border)] bg-[var(--background)]/70 text-[var(--muted-foreground)]'
}

function formatTokens(n: number): string {
  return n.toLocaleString()
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
}

function StatusBadge({ status, isLocal }: { status: string; isLocal: boolean }) {
  const colors: Record<string, string> = {
    running: 'bg-green-500/10 text-green-400 border-green-500/20',
    paused: 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20',
    offline: 'bg-red-500/10 text-red-400 border-red-500/20',
    pausing: 'bg-orange-500/10 text-orange-400 border-orange-500/20',
    resuming: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
    creating: 'bg-gray-500/10 text-[var(--muted-foreground)] border-gray-500/20',
  }
  const dotColors: Record<string, string> = {
    running: 'bg-green-400',
    paused: 'bg-yellow-400',
    offline: 'bg-red-400',
    pausing: 'bg-orange-400',
    resuming: 'bg-blue-400',
    creating: 'bg-gray-400',
  }
  return (
    <div className="flex items-center gap-2">
      <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${colors[status] || colors.creating}`}>
        <span className={`inline-block h-1.5 w-1.5 rounded-full ${dotColors[status] || dotColors.creating}`} />
        {statusLabelMap[status] || status}
      </span>
      {isLocal && (
        <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
          本地
        </span>
      )}
    </div>
  )
}

function CopyableId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const handleCopy = useCallback(() => {
    copyText(id).then(() => {
      setCopied(true)
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current)
      }
      resetTimerRef.current = setTimeout(() => setCopied(false), 1500)
    })
  }, [id])
  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current)
      }
    }
  }, [])
  return (
    <span className="inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)] font-mono">
      {id.slice(0, 8)}
      <button
        type="button"
        onClick={handleCopy}
        aria-label="复制容器 ID"
        className={`rounded p-0.5 hover:bg-[var(--secondary)] hover:text-[var(--foreground)] transition-colors ${focusRing}`}
        title="复制容器 ID"
      >
        {copied ? <Check size={12} className="text-green-400" /> : <Copy size={12} />}
      </button>
    </span>
  )
}

function SandboxHeader({
  sandbox,
  editing,
  editName,
  tabs,
  activeTab,
  isRunning,
  isPaused,
  isTransitional,
  sandboxUrl,
  onEditNameChange,
  onEditStart,
  onEditSave,
  onEditCancel,
  onTabChange,
  onPauseClick,
  onResumeClick,
  onDeleteClick,
}: {
  sandbox: Sandbox
  editing: boolean
  editName: string
  tabs: { key: Tab; label: string; icon: React.ReactNode }[]
  activeTab: Tab
  isRunning: boolean
  isPaused: boolean
  isTransitional: boolean
  sandboxUrl: string | null | undefined
  onEditNameChange: (value: string) => void
  onEditStart: () => void
  onEditSave: () => void
  onEditCancel: () => void
  onTabChange: (tab: Tab) => void
  onPauseClick: () => void
  onResumeClick: () => void
  onDeleteClick: () => void
}) {
  return (
    <div className="shrink-0 border-b border-[var(--border)] bg-[var(--console-surface)] px-6 py-5 backdrop-blur-xl">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div className="console-brand-mark h-16 w-16 shrink-0">
            <img src="/favicon.svg" alt="AntCode" className="theme-logo theme-logo-light h-full w-full object-contain" />
            <img src="/antcode-police-badge.png" alt="警徽" className="theme-logo theme-logo-police h-full w-full object-contain" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {editing ? (
                <input
                  autoFocus
                  name="sandbox-display-name"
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
                  <h1 className="truncate text-2xl font-semibold tracking-tight text-[var(--foreground)]">{sandbox.name}</h1>
                  <button
                    type="button"
                    onClick={onEditStart}
                    aria-label="重命名容器"
                    className={`rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--console-accent-muted)] hover:text-[var(--console-accent-strong)] ${focusRing}`}
                  >
                    <Pencil size={14} />
                  </button>
                </>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <StatusBadge status={sandbox.status} isLocal={sandbox.is_local} />
              <CopyableId id={sandbox.id} />
              <span className="rounded-full border border-[var(--border)] bg-[var(--background)]/70 px-2.5 py-1 text-[11px] font-medium text-[var(--muted-foreground)]">
                {sandbox.type === 'openclaw' ? 'OpenClaw' : sandbox.type === 'claudecode' ? 'Claude Code' : sandbox.type === 'nanoclaw' ? 'NanoClaw' : 'AntCode'}
              </span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isRunning && sandboxUrl && (
            <a
              href={sandboxUrl}
              target="_blank"
              rel="noopener noreferrer"
            className={`console-primary-button inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${focusRing}`}
            >
              <ExternalLink size={13} />
              打开
            </a>
          )}
          {!sandbox.is_local && isRunning && (
            <button type="button" onClick={onPauseClick} className={actionButtonClass}>
              <Pause size={13} />
              暂停
            </button>
          )}
          {!sandbox.is_local && isPaused && (
            <button
              type="button"
              onClick={onResumeClick}
              className={`inline-flex items-center gap-1.5 rounded-md border border-green-500/30 bg-green-500/10 px-3 py-1.5 text-xs font-medium text-green-400 hover:bg-green-500/20 transition-colors ${focusRing}`}
            >
              <Play size={13} />
              恢复
            </button>
          )}
          <button
            type="button"
            onClick={onDeleteClick}
            disabled={isTransitional}
            className={`inline-flex items-center gap-1.5 rounded-md border border-red-500/30 bg-transparent px-3 py-1.5 text-xs font-medium text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${focusRing}`}
          >
            <Trash2 size={13} />
            删除
          </button>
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
                : 'text-[var(--muted-foreground)] hover:bg-[var(--console-accent-muted)] hover:text-[var(--foreground)]'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function SandboxDetail({ sandbox, onPause, onResume, onDelete, onRename }: SandboxDetailProps) {
  const [tab, setTab] = useState<Tab>('overview')
  const [usageData, setUsageData] = useState<UsageSummary[] | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmPause, setConfirmPause] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState(sandbox.name)
  const [imBindings, setImBindings] = useState<IMBinding[]>(sandbox.im_bindings || sandbox.weixin_bindings?.map(b => ({ ...b, provider: 'weixin' })) || [])
  const [workspaceChannels, setWorkspaceChannels] = useState<IMChannel[]>([])
	  const [selectedChannelId, setSelectedChannelId] = useState('')
	  const [bindingLoading, setBindingLoading] = useState(false)
	  const [previewLinks, setPreviewLinks] = useState<SandboxPreviewLink[]>(sandbox.preview_urls || [])
	  const [devHints, setDevHints] = useState<string[]>(sandbox.dev_hints || [])
	  const [portsLoading, setPortsLoading] = useState(false)
	  const [runnerMessage, setRunnerMessage] = useState<string | null>(null)
	  const [multiAgentRuns, setMultiAgentRuns] = useState<MultiAgentRun[]>([])
	  const [multiAgentLoading, setMultiAgentLoading] = useState(false)

  const refreshIMBindings = useCallback(() => {
    listIMBindings(sandbox.id)
      .then((r) => setImBindings(r.bindings || []))
      .catch(() => {})
  }, [sandbox.id])

  const loadWorkspaceChannels = useCallback(() => {
    listWorkspaceIMChannels(sandbox.workspace_id)
      .then((r) => setWorkspaceChannels(r.channels || []))
      .catch(() => {})
  }, [sandbox.workspace_id])

	  const refreshMultiAgentRuns = useCallback(async () => {
	    try {
	      const runs = await listMultiAgentRuns(sandbox.id)
	      setMultiAgentRuns(runs)
	    } catch {
	      // ignore transient polling failures
	    }
	  }, [sandbox.id])

  // Fetch data on sandbox change.
  useEffect(() => {
    queueMicrotask(() => {
      setUsageData(null)
      setTab('overview')
    })
	    getSandboxUsage(sandbox.id).then((r) => setUsageData(r.usage || [])).catch(() => {})
	    setPreviewLinks(sandbox.preview_urls || [])
	    setDevHints(sandbox.dev_hints || [])
	    refreshMultiAgentRuns()
	    if (sandbox.type === 'openclaw' || sandbox.type === 'nanoclaw') {
      refreshIMBindings()
      loadWorkspaceChannels()
    }
	  }, [sandbox.id, sandbox.type, refreshIMBindings, loadWorkspaceChannels, refreshMultiAgentRuns])

	  useEffect(() => {
	    if (!multiAgentRuns.some((run) => run.status === 'queued' || run.status === 'running')) return
	    const timer = window.setInterval(() => {
	      void refreshMultiAgentRuns()
	    }, 3000)
	    return () => window.clearInterval(timer)
	  }, [multiAgentRuns, refreshMultiAgentRuns])

	  const refreshPorts = useCallback(async () => {
	    setPortsLoading(true)
	    try {
	      const result = await listSandboxPorts(sandbox.id)
	      setPreviewLinks(result.ports || [])
	      setDevHints(result.dev_hints || [])
	      setRunnerMessage(null)
	    } catch (err) {
	      setRunnerMessage(err instanceof Error ? err.message : '刷新端口失败')
	    } finally {
	      setPortsLoading(false)
	    }
	  }, [sandbox.id])

	  const handleAutostart = useCallback(async () => {
	    setPortsLoading(true)
	    try {
	      const result = await autostartSandboxServices(sandbox.id, sandbox.declared_services)
	      setPreviewLinks(result.ports || previewLinks)
	      setRunnerMessage(`已启动 ${result.started.length} 个服务，跳过 ${result.skipped.length} 个服务。`)
	    } catch (err) {
	      setRunnerMessage(err instanceof Error ? err.message : '自动启动失败')
	    } finally {
	      setPortsLoading(false)
	    }
	  }, [previewLinks, sandbox.declared_services, sandbox.id])

	  const handleMultiAgentRun = useCallback(async () => {
	    setMultiAgentLoading(true)
	    try {
	      const result = await createMultiAgentRun(sandbox.id, `请按 Planner/Coder/Reviewer/Tester/Runner 流程改进 ${sandbox.name} 并自动启动前后端。`, true)
	      if (result.service_urls?.length) {
	        setPreviewLinks(result.service_urls)
	      }
	      setMultiAgentRuns((prev) => [result, ...prev.filter((run) => run.id !== result.id)])
	      setRunnerMessage(`多 Agent 协同已创建：${result.roles.join(' / ')}`)
	    } catch (err) {
	      setRunnerMessage(err instanceof Error ? err.message : '创建多 Agent 协同失败')
	    } finally {
	      setMultiAgentLoading(false)
	    }
	  }, [sandbox.id, sandbox.name])

	  const handleCancelMultiAgentRun = useCallback(async (runId: string) => {
	    setMultiAgentLoading(true)
	    try {
	      const result = await cancelMultiAgentRun(sandbox.id, runId)
	      setMultiAgentRuns((prev) => prev.map((run) => (run.id === result.id ? result : run)))
	      setRunnerMessage('已请求取消多 Agent 协同。')
	    } catch (err) {
	      setRunnerMessage(err instanceof Error ? err.message : '取消多 Agent 协同失败')
	    } finally {
	      setMultiAgentLoading(false)
	    }
	  }, [sandbox.id])

  const isRunning = sandbox.status === 'running'
  const isPaused = sandbox.status === 'paused'
  const isTransitional = sandbox.status === 'pausing' || sandbox.status === 'resuming' || sandbox.status === 'creating'
  const isOpenClaw = sandbox.type === 'openclaw'
  const isNanoClaw = sandbox.type === 'nanoclaw'
  const isClaudeCode = sandbox.type === 'claudecode'
  const sandboxUrl = isOpenClaw ? sandbox.openclaw_url : isClaudeCode ? sandbox.claudecode_url : isNanoClaw ? null : sandbox.opencode_url

  const totals = useMemo(() => {
    if (!usageData) {
      return { totalRequests: 0, totalInput: 0, totalOutput: 0, totalCacheRead: 0, totalCacheWrite: 0 }
    }
    return usageData.reduce(
      (acc, item) => ({
        totalRequests: acc.totalRequests + item.request_count,
        totalInput: acc.totalInput + item.input_tokens,
        totalOutput: acc.totalOutput + item.output_tokens,
        totalCacheRead: acc.totalCacheRead + item.cache_read_input_tokens,
        totalCacheWrite: acc.totalCacheWrite + item.cache_creation_input_tokens,
      }),
      { totalRequests: 0, totalInput: 0, totalOutput: 0, totalCacheRead: 0, totalCacheWrite: 0 },
    )
  }, [usageData])
  const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = useMemo(() => [
    { key: 'overview', label: '概览', icon: <LayoutDashboard size={15} /> },
  ], [])

  const handleEditSave = useCallback(() => {
    const trimmed = editName.trim()
    if (trimmed && trimmed !== sandbox.name) {
      renameSandbox(sandbox.id, trimmed).then(() => onRename?.(sandbox.id, trimmed)).catch(() => {})
    }
    setEditing(false)
  }, [editName, onRename, sandbox.id, sandbox.name])

  const handleEditCancel = useCallback(() => {
    setEditName(sandbox.name)
    setEditing(false)
  }, [sandbox.name])

  return (
    <div className="flex h-full w-full flex-col">
      <SandboxHeader
        sandbox={sandbox}
        editing={editing}
        editName={editName}
        tabs={tabs}
        activeTab={tab}
        isRunning={isRunning}
        isPaused={isPaused}
        isTransitional={isTransitional}
        sandboxUrl={sandboxUrl}
        onEditNameChange={setEditName}
        onEditStart={() => { setEditName(sandbox.name); setEditing(true) }}
        onEditSave={handleEditSave}
        onEditCancel={handleEditCancel}
        onTabChange={setTab}
        onPauseClick={() => setConfirmPause(true)}
        onResumeClick={() => onResume(sandbox.id)}
        onDeleteClick={() => setConfirmDelete(true)}
      />

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6 md:p-7">
        {tab === 'overview' && (
          <OverviewTab
	            sandbox={sandbox}
	            previewLinks={previewLinks}
	            devHints={devHints}
	            portsLoading={portsLoading}
	            runnerMessage={runnerMessage}
	            multiAgentRuns={multiAgentRuns}
	            multiAgentLoading={multiAgentLoading}
	            onRefreshPorts={refreshPorts}
	            onAutostart={handleAutostart}
	            onMultiAgentRun={handleMultiAgentRun}
	            onCancelMultiAgentRun={handleCancelMultiAgentRun}
	            imBindings={imBindings}
            usageData={usageData}
            totals={totals}
            workspaceChannels={workspaceChannels}
            selectedChannelId={selectedChannelId}
            setSelectedChannelId={setSelectedChannelId}
            bindingLoading={bindingLoading}
            onBind={async (channelId: string) => {
              setBindingLoading(true)
              try {
                await bindSandboxToChannel(sandbox.id, channelId)
                refreshIMBindings()
              } catch { /* ignore */ }
              setBindingLoading(false)
            }}
            onUnbind={async () => {
              setBindingLoading(true)
              try {
                await unbindSandboxFromChannel(sandbox.id)
                refreshIMBindings()
              } catch { /* ignore */ }
              setBindingLoading(false)
            }}
          />
        )}
      </div>

      {/* Modals */}
      {confirmDelete && (
        <ConfirmModal
          title="删除容器"
          message={`确认删除“${sandbox.name}”吗？此操作无法撤销。`}
          confirmLabel="删除"
          destructive
          onConfirm={() => { setConfirmDelete(false); onDelete(sandbox.id) }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
      {confirmPause && (
        <ConfirmModal
          title="暂停容器"
          message={`确认暂停“${sandbox.name}”吗？`}
          confirmLabel="暂停"
          onConfirm={() => { setConfirmPause(false); onPause(sandbox.id) }}
          onCancel={() => setConfirmPause(false)}
        />
      )}
    </div>
  )
}

function AgentInfoSection({ info }: { info: AgentInfo }) {
  const items = [
    { icon: <Server size={14} />, label: '主机名', value: info.hostname },
    { icon: <FolderOpen size={14} />, label: '工作目录', value: info.workdir || '-' },
    { icon: <Laptop size={14} />, label: '操作系统', value: `${info.platform} ${info.platform_version}` },
    { icon: <Cpu size={14} />, label: '架构', value: info.kernel_arch },
    { icon: <Cpu size={14} />, label: 'CPU', value: info.cpu_model_name ? `${info.cpu_model_name}（${info.cpu_count_logical} 核）` : `${info.cpu_count_logical} 核` },
    { icon: <MemoryStick size={14} />, label: '内存', value: formatBytes(info.memory_total) },
    { icon: <HardDrive size={14} />, label: '磁盘', value: `${formatBytes(info.disk_free)} 可用 / ${formatBytes(info.disk_total)}` },
  ]
  const versionItems = [
    { label: 'Agent', value: info.agent_version || '未知' },
    { label: 'AntCode', value: info.opencode_version || '未知' },
  ]
  return (
    <div className="workspace-card workspace-hero-card">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3">
        <div className="flex items-center gap-2">
          <Laptop size={14} className="text-emerald-400" />
          <span className="text-sm font-medium text-[var(--foreground)]">本地代理信息</span>
        </div>
        <span className="text-[10px] text-[var(--muted-foreground)]">
          更新时间 {new Date(info.updated_at).toLocaleString()}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-4 p-5 sm:grid-cols-3">
        {items.map(({ icon, label, value }) => (
          <div key={label} className="workspace-soft-panel px-3 py-3">
            <div className="flex items-center gap-1.5 text-[var(--muted-foreground)] mb-1">
              {icon}
              <span className="text-xs">{label}</span>
            </div>
            <div className="text-sm font-medium text-[var(--foreground)] truncate" title={value}>{value}</div>
          </div>
        ))}
      </div>
      <div className="border-t border-[var(--border)] px-5 py-3">
        <div className="flex items-center gap-6">
          {versionItems.map(({ label, value }) => (
            <div key={label} className="flex items-center gap-2 text-xs">
              <span className="text-[var(--muted-foreground)]">{label}</span>
              <span className="font-mono text-[var(--foreground)]">{value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function OverviewTab({ sandbox, previewLinks, devHints, portsLoading, runnerMessage, multiAgentRuns, multiAgentLoading, onRefreshPorts, onAutostart, onMultiAgentRun, onCancelMultiAgentRun, imBindings, usageData, totals, workspaceChannels, selectedChannelId, setSelectedChannelId, bindingLoading, onBind, onUnbind }: {
	  sandbox: Sandbox
	  previewLinks: SandboxPreviewLink[]
	  devHints: string[]
	  portsLoading: boolean
	  runnerMessage: string | null
	  multiAgentRuns: MultiAgentRun[]
	  multiAgentLoading: boolean
	  onRefreshPorts: () => void
	  onAutostart: () => void
	  onMultiAgentRun: () => void
	  onCancelMultiAgentRun: (runId: string) => void
	  imBindings: IMBinding[]
  usageData: UsageSummary[] | null
  totals: { totalRequests: number; totalInput: number; totalOutput: number; totalCacheRead: number; totalCacheWrite: number }
  workspaceChannels: IMChannel[]
  selectedChannelId: string
  setSelectedChannelId: (id: string) => void
  bindingLoading: boolean
  onBind: (channelId: string) => void
  onUnbind: () => void
}) {
  const isOffline = sandbox.status === 'offline'
  const isRunning = sandbox.status === 'running'
  const isOpenClaw = sandbox.type === 'openclaw'
  const isNanoClaw = sandbox.type === 'nanoclaw'
  const isClaudeCode = sandbox.type === 'claudecode'
  const sandboxUrl = isOpenClaw ? sandbox.openclaw_url : isClaudeCode ? sandbox.claudecode_url : isNanoClaw ? null : sandbox.opencode_url
  const fallbackLabel = isOpenClaw ? 'OpenClaw' : isClaudeCode ? 'Claude Code' : 'AntCode'
	  const hasDetectedPreviewLinks = previewLinks.some((link) => link.kind !== 'recommended')

  return (
    <div className="flex max-w-7xl flex-col gap-5">
      {/* Status message for non-running */}
      {!isRunning && (
        <div className={`workspace-card px-4 py-3 text-sm ${
          isOffline
            ? 'border-red-500/20 text-red-400'
            : sandbox.status === 'paused'
              ? 'border-yellow-500/20 text-yellow-500'
              : 'text-[var(--muted-foreground)]'
        }`}>
          {isOffline
            ? '本地代理已离线，请重新连接后再访问。'
            : sandbox.status === 'paused'
              ? '容器已暂停，恢复后可继续使用。'
              : `容器当前状态：${statusLabelMap[sandbox.status] || sandbox.status}`}
        </div>
      )}
      {isRunning && !sandboxUrl && (
        <div className="workspace-card px-4 py-3 text-sm text-[var(--muted-foreground)]">
          {fallbackLabel} 访问地址尚未配置
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          {(previewLinks.length > 0 || devHints.length > 0) && (
            <div className="workspace-card workspace-hero-card">
	              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3">
	                <div className="flex items-center gap-2">
	                  <ExternalLink size={14} className="text-[var(--console-accent-strong)]" />
	                  <span className="text-sm font-medium text-[var(--foreground)]">开发预览与联调提示</span>
	                  <span className="console-chip-soft px-2 py-0.5 text-[11px] font-semibold">建议</span>
	                </div>
	                <div className="flex flex-wrap items-center gap-2">
	                  <button type="button" onClick={onRefreshPorts} disabled={portsLoading} className={actionButtonClass}>
	                    <RefreshCw size={13} className={portsLoading ? 'animate-spin' : ''} />
	                    刷新端口
	                  </button>
	                  <button type="button" onClick={onAutostart} disabled={!isRunning || portsLoading} className={actionButtonClass}>
	                    <Play size={13} />
	                    启动前后端
	                  </button>
	                  <button type="button" onClick={onMultiAgentRun} disabled={!isRunning || multiAgentLoading} className={actionButtonClass}>
	                    <Wand2 size={13} className={multiAgentLoading ? 'animate-pulse' : ''} />
	                    多 Agent
	                  </button>
	                </div>
	              </div>
	              <div className="flex flex-col gap-4 px-5 py-4">
	                {runnerMessage && (
	                  <div className="rounded-xl border border-[var(--border)] bg-[var(--background)]/70 px-3 py-2 text-xs text-[var(--muted-foreground)]">
	                    {runnerMessage}
	                  </div>
	                )}
                {previewLinks.length > 0 && (
                  <div>
                    <div className="mb-2 text-xs text-[var(--muted-foreground)]">
                      {hasDetectedPreviewLinks ? '已检测到的服务端口' : '常用开发端口'}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {previewLinks.map((link) => {
                        const content = (
                          <>
                            <ExternalLink size={12} />
                            <span>{link.label}</span>
	                            {link.bind_host && (
	                              <span className="text-[10px] opacity-80">
	                                {link.bind_host}
	                              </span>
	                            )}
                          </>
                        )
                        const className = [
                          'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors',
                          link.accessible && link.url
                            ? 'border-[var(--console-accent-border)] bg-[var(--console-accent-strong)] text-white hover:brightness-95'
                            : 'border-[var(--border)] bg-[var(--console-accent-muted)] text-[var(--foreground)]',
                        ].join(' ')

	                        const linkUrl = link.subdomain_url || link.url
	                        if (link.accessible && linkUrl) {
	                          return (
	                            <a
                              key={`${link.kind || 'preview'}-${link.port}-${link.label}`}
	                              href={linkUrl}
                              target="_blank"
                              rel="noreferrer"
                              className={className}
                              title={link.bind_host ? `监听地址：${link.bind_host}` : undefined}
                            >
                              {content}
                            </a>
                          )
                        }

                        return (
                          <div
                            key={`${link.kind || 'preview'}-${link.port}-${link.label}`}
                            className={className}
                            title={link.bind_host ? `监听地址：${link.bind_host}` : undefined}
                          >
                            {content}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
                {devHints.length > 0 && (
                  <div>
                    <div className="mb-2 text-xs text-[var(--muted-foreground)]">使用建议</div>
                    <div className="flex flex-col gap-2">
                      {devHints.map((hint, index) => (
                        <div
                          key={index}
                          className="flex items-start gap-2 rounded-xl border border-[var(--border)] bg-[var(--background)]/78 px-3 py-2.5 text-xs text-[var(--muted-foreground)]"
                        >
                          <Check size={13} className="mt-0.5 shrink-0 text-[var(--console-accent-strong)]" />
                          <span>{hint}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {multiAgentRuns.length > 0 && (
            <div className="workspace-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3">
                <div className="flex items-center gap-2">
                  <Wand2 size={14} className="text-[var(--console-accent-strong)]" />
                  <span className="text-sm font-medium text-[var(--foreground)]">多 Agent 协同</span>
                  <span className="console-chip-soft px-2 py-0.5 text-[11px] font-semibold">并行会话</span>
                </div>
                <button type="button" onClick={onMultiAgentRun} disabled={!isRunning || multiAgentLoading} className={actionButtonClass}>
                  <Play size={13} />
                  再次启动
                </button>
              </div>
              <div className="space-y-3 px-5 py-4">
                {multiAgentRuns.slice(0, 3).map((run) => {
                  const active = run.status === 'queued' || run.status === 'running'
                  return (
                    <div key={run.id} className="rounded-2xl border border-[var(--border)] bg-[var(--background)]/55 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${multiAgentStatusClass(run.status)}`}>
                              {multiAgentStatusLabel[run.status] || run.status}
                            </span>
                            <span className="text-xs text-[var(--muted-foreground)]">{run.phase || 'queued'}</span>
                          </div>
                          <p className="mt-2 line-clamp-2 text-sm text-[var(--foreground)]">{run.goal}</p>
                          <p className="mt-1 text-xs text-[var(--muted-foreground)]">{run.message}</p>
                        </div>
                        {active && (
                          <button
                            type="button"
                            onClick={() => onCancelMultiAgentRun(run.id)}
                            disabled={multiAgentLoading || run.cancel_requested}
                            className={actionButtonClass}
                          >
                            <Pause size={13} />
                            {run.cancel_requested ? '取消中' : '取消'}
                          </button>
                        )}
                      </div>
                      <div className="mt-3 grid gap-2 md:grid-cols-2">
                        {run.stages.map((stage) => (
                          <details key={stage.id || `${run.id}-${stage.role}-${stage.phase}`} className="rounded-xl border border-[var(--border)] bg-[var(--card)]/60 px-3 py-2">
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs">
                              <span className="min-w-0 truncate font-medium text-[var(--foreground)]">
                                {stage.name} · {stage.role}
                              </span>
                              <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${multiAgentStatusClass(stage.status)}`}>
                                {multiAgentStatusLabel[stage.status] || stage.status}
                              </span>
                            </summary>
                            <div className="mt-2 space-y-1 text-xs text-[var(--muted-foreground)]">
                              {stage.session_id && <div>会话：{stage.session_id}</div>}
                              {stage.error && <div className="text-red-500">{stage.error}</div>}
                              {stage.output && <div className="max-h-28 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--background)]/70 p-2">{stage.output}</div>}
                            </div>
                          </details>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Info Grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <InfoCard icon={<Clock size={14} />} label="创建时间" value={new Date(sandbox.created_at).toLocaleString()} />
            {sandbox.last_activity_at && (
              <InfoCard icon={<Activity size={14} />} label="最近活跃" value={new Date(sandbox.last_activity_at).toLocaleString()} />
            )}
            {sandbox.idle_timeout != null && (
              <InfoCard
                icon={<Timer size={14} />}
                label="空闲超时"
                value={sandbox.idle_timeout >= 60 ? `${Math.round(sandbox.idle_timeout / 60)} 分钟` : `${sandbox.idle_timeout} 秒`}
              />
            )}
            {!sandbox.is_local && sandbox.cpu ? (
              <InfoCard icon={<Cpu size={14} />} label="CPU" value={`${(sandbox.cpu / 1000).toFixed(1)} 核`} />
            ) : null}
            {!sandbox.is_local && sandbox.memory ? (
              <InfoCard icon={<MemoryStick size={14} />} label="内存" value={`${Math.round(sandbox.memory / (1024 * 1024))} MB`} />
            ) : null}
          </div>

          <RuntimeInfoBar sandbox={sandbox} />
        </div>

        <RuntimeTimeline sandbox={sandbox} />
      </div>

      {/* Agent Info (local sandboxes) */}
      {sandbox.is_local && sandbox.agent_info && (
        <AgentInfoSection info={sandbox.agent_info} />
      )}

      {/* IM Channel */}
      {(isOpenClaw || isNanoClaw) && (
        <div className="workspace-card">
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-5 py-3">
            <MessageSquare size={14} className="text-green-400" />
            <span className="text-sm font-medium text-[var(--foreground)]">IM 通道</span>
          </div>
          <div className="px-5 py-4">
            {imBindings.length > 0 ? (
              <div className="flex flex-col gap-3">
                {imBindings.map((b, i) => (
                  <div key={i} className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--background)]/65 px-3 py-3">
                    <div className="flex items-center gap-3">
                      <Link2 size={14} className="text-green-400" />
                      <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${
                        b.provider === 'telegram'
                          ? 'bg-blue-500/10 text-blue-400'
                          : b.provider === 'matrix'
                            ? 'bg-purple-500/10 text-purple-400'
                            : 'bg-green-500/10 text-green-400'
                      }`}>
                        {b.provider === 'telegram' ? 'Telegram' : b.provider === 'matrix' ? 'Matrix' : '微信'}
                      </span>
                      <span className="text-xs font-mono text-[var(--foreground)]">{b.bot_id}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onUnbind()}
                      disabled={bindingLoading}
                      className={`inline-flex items-center gap-1.5 rounded-md border border-red-500/30 bg-transparent px-3 py-1 text-xs font-medium text-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-50 ${focusRing}`}
                    >
                      <Link2Off size={12} />
                      解绑
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-sm text-[var(--muted-foreground)]">当前还没有绑定通道，请从工作区通道中选择一个进行绑定。</p>
                {workspaceChannels.length > 0 ? (
                  <div className="flex items-center gap-2">
                    <select
                      name="sandbox-im-channel"
                      value={selectedChannelId}
                      onChange={(e) => setSelectedChannelId(e.target.value)}
                      className={`flex-1 rounded-xl border border-[var(--border)] bg-[var(--background)]/78 px-3 py-2 text-sm text-[var(--foreground)] outline-none focus:border-[var(--primary)] ${focusRing}`}
                    >
                      <option value="">请选择通道…</option>
                      {workspaceChannels.map((ch) => (
                        <option key={ch.id} value={ch.id}>
                          {ch.provider === 'telegram' ? 'Telegram' : ch.provider === 'matrix' ? 'Matrix' : '微信'} - {ch.bot_id}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => { if (selectedChannelId) onBind(selectedChannelId) }}
                      disabled={!selectedChannelId || bindingLoading}
                      className={`console-primary-button inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold hover:opacity-90 transition-opacity ${focusRing}`}
                    >
                      <Link2 size={12} />
                      绑定
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--muted-foreground)]">工作区下还没有可用通道，请先在工作区设置中配置。</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Usage */}
      {usageData && usageData.length > 0 && (
        <div className="workspace-card">
          <div className="flex items-center gap-2 border-b border-[var(--border)] px-5 py-3">
            <Hash size={14} className="text-[var(--muted-foreground)]" />
            <span className="text-sm font-medium text-[var(--foreground)]">Token 用量</span>
          </div>
          <div className="grid grid-cols-2 gap-px bg-[var(--border)] sm:grid-cols-5">
            <StatCell label="请求数" value={formatTokens(totals.totalRequests)} />
            <StatCell label="输入" value={formatTokens(totals.totalInput)} />
            <StatCell label="输出" value={formatTokens(totals.totalOutput)} />
            <StatCell label="缓存读取" value={formatTokens(totals.totalCacheRead)} />
            <StatCell label="缓存写入" value={formatTokens(totals.totalCacheWrite)} />
          </div>
          {usageData.length > 1 && (
            <div className="border-t border-[var(--border)] px-5 py-3">
              <div className="text-xs text-[var(--muted-foreground)] mb-2">按模型统计</div>
              <div className="flex flex-col gap-2">
                {usageData.map((u) => (
                  <div key={`${u.provider}-${u.model}`} className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--background)]/60 px-3 py-2 text-xs">
                    <span className="text-[var(--foreground)] font-mono truncate mr-3">{u.model}</span>
                    <div className="flex items-center gap-3 text-[var(--muted-foreground)] whitespace-nowrap">
                      <span>{formatTokens(u.request_count)} 次请求</span>
                      <span>{formatTokens(u.input_tokens + u.output_tokens)} Token</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function RuntimeTimeline({ sandbox }: { sandbox: Sandbox }) {
  const endpoint = sandbox.runtime_host ? `${sandbox.runtime_host}:${sandbox.runtime_port || '-'}` : ''
  const items = [
    {
      id: 'created',
      title: '容器已创建',
      detail: '容器创建任务已进入运行面',
      time: sandbox.created_at,
      done: true,
      icon: <Play size={14} />,
    },
    {
      id: 'service',
      title: sandbox.status === 'running' ? '服务运行正常' : '等待服务就绪',
      detail: sandbox.status === 'running' ? '健康检查通过，服务响应正常' : `当前状态：${statusLabelMap[sandbox.status] || sandbox.status}`,
      time: sandbox.last_heartbeat_at || sandbox.last_activity_at || sandbox.created_at,
      done: sandbox.status === 'running',
      icon: <Server size={14} />,
    },
    {
      id: 'ready',
      title: sandbox.status === 'running' ? '容器就绪' : '容器未就绪',
      detail: sandbox.status === 'running' ? '所有初始化任务已完成' : '请等待创建/恢复流程完成',
      time: sandbox.last_heartbeat_at || sandbox.last_activity_at || sandbox.created_at,
      done: sandbox.status === 'running',
      icon: <Check size={14} />,
    },
    {
      id: 'active',
      title: sandbox.status === 'running' ? '持续运行中' : '等待恢复',
      detail: endpoint ? `运行端点 ${endpoint}` : '运行端点尚未上报',
      time: sandbox.last_activity_at || sandbox.last_heartbeat_at || sandbox.created_at,
      done: sandbox.status === 'running',
      icon: <MoreHorizontal size={14} />,
    },
  ]

  return (
    <aside className="workspace-card overflow-hidden">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
        <div className="flex items-center gap-2">
          <Activity size={16} className="text-[var(--console-accent-strong)]" />
          <h2 className="text-base font-semibold text-[var(--foreground)]">运行状态</h2>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
          sandbox.status === 'running'
            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
            : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
        }`}>
          {sandbox.status === 'running' ? '健康' : statusLabelMap[sandbox.status] || sandbox.status}
        </span>
      </div>
      <div className="px-5 py-5">
        <div className="relative space-y-5">
          <div className="absolute left-[18px] top-7 bottom-7 w-px bg-[var(--border)]" />
          {items.map((item) => (
            <div key={item.id} className="relative flex gap-4">
              <div className={`z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border ${
                item.done
                  ? 'border-[var(--console-outline)] bg-[var(--console-accent-soft)] text-[var(--console-accent-strong)]'
                  : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]'
              }`}>
                {item.icon}
              </div>
              <div className="min-w-0 flex-1 pb-1">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="font-semibold text-[var(--foreground)]">{item.title}</div>
                  <div className="text-xs text-[var(--muted-foreground)]">{new Date(item.time).toLocaleString()}</div>
                </div>
                <p className="mt-1 text-sm leading-5 text-[var(--muted-foreground)]">{item.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </aside>
  )
}

function RuntimeInfoBar({ sandbox }: { sandbox: Sandbox }) {
  const endpoint = sandbox.runtime_host ? `${sandbox.runtime_host}:${sandbox.runtime_port || '-'}` : '未上报'
  const items = [
    { icon: <FolderOpen size={16} />, label: '工作区', value: sandbox.workspace_id },
    { icon: <Server size={16} />, label: '节点', value: sandbox.node_id || (sandbox.is_local ? 'local' : '未分配') },
    { icon: <Link2 size={16} />, label: '运行端点', value: endpoint },
  ]
  return (
    <div className="workspace-card grid gap-px overflow-hidden bg-[var(--border)] md:grid-cols-3">
      {items.map((item) => (
        <div key={item.label} className="flex items-center gap-3 bg-[var(--card)] px-5 py-4">
          <div className="console-brand-mark h-9 w-9 shrink-0 rounded-xl">{item.icon}</div>
          <div className="min-w-0">
            <div className="text-xs text-[var(--muted-foreground)]">{item.label}</div>
            <div className="mt-1 truncate font-mono text-sm font-semibold text-[var(--foreground)]">{item.value}</div>
          </div>
        </div>
      ))}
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
