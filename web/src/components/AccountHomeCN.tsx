import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box,
  Clock3,
  Cpu,
  ExternalLink,
  FolderOpen,
  Loader2,
  MemoryStick,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  User,
} from 'lucide-react'
import {
  createAccountOpencodeSandbox,
  deleteSandbox,
  getAccountOverview,
  getWorkspaceDefaults,
  listAccountSandboxes,
  pauseSandbox,
  resumeSandbox,
  type AccountOverview,
  type Sandbox,
  type WorkspaceSandboxDefaults,
} from '../lib/api'
import { ConfirmModal } from './Modals'

function StatusDot({ status }: { status: string }) {
  switch (status) {
    case 'running':
      return <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" title="运行中" />
    case 'paused':
      return <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-500" title="已暂停" />
    case 'offline':
      return <span className="inline-block h-2.5 w-2.5 rounded-full bg-rose-500" title="离线" />
    case 'creating':
    case 'pausing':
    case 'resuming':
      return <Loader2 size={12} className="animate-spin text-[var(--muted-foreground)]" />
    default:
      return <span className="inline-block h-2.5 w-2.5 rounded-full bg-zinc-400" />
  }
}

function formatRelativeTime(value: string | null) {
  if (!value) return '暂无活动'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value

  const diffMs = Date.now() - date.getTime()
  const diffMinutes = Math.round(diffMs / 60000)
  if (diffMinutes <= 1) return '刚刚'
  if (diffMinutes < 60) return `${diffMinutes} 分钟前`

  const diffHours = Math.round(diffMinutes / 60)
  if (diffHours < 24) return `${diffHours} 小时前`

  const diffDays = Math.round(diffHours / 24)
  return `${diffDays} 天前`
}

function formatMemoryMB(bytes?: number) {
  if (!bytes) return '默认'
  return `${Math.round(bytes / (1024 * 1024))} MB`
}

function formatCPU(cpu?: number) {
  if (!cpu) return '默认'
  return `${(cpu / 1000).toFixed(cpu % 1000 === 0 ? 0 : 1)} 核`
}

function formatIdleTimeout(seconds?: number) {
  if (seconds === undefined) return '默认'
  if (seconds === 0) return '永不'
  return `${Math.round(seconds / 60)} 分钟`
}

interface CreateAccountSandboxModalProps {
  defaults: WorkspaceSandboxDefaults | null
  loadingDefaults: boolean
  creating: boolean
  onClose: () => void
  onCreate: (name: string, cpu?: number, memory?: number, idleTimeout?: number) => void
}

function CreateAccountSandboxModal({
  defaults,
  loadingDefaults,
  creating,
  onClose,
  onCreate,
}: CreateAccountSandboxModalProps) {
  const backdropPointerDown = useRef(false)
  const [name, setName] = useState('我的 AntCode')
  const [cpuCores, setCpuCores] = useState('')
  const [memoryMB, setMemoryMB] = useState('')
  const [timeoutMinutes, setTimeoutMinutes] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)

  useEffect(() => {
    if (!defaults) return
    queueMicrotask(() => {
      setCpuCores(String(defaults.max_sandbox_cpu / 1000))
      setMemoryMB(String(Math.round(defaults.max_sandbox_memory / (1024 * 1024))))
      setTimeoutMinutes(String(Math.round(defaults.max_idle_timeout / 60)))
    })
  }, [defaults])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()

    if (!defaults) {
      onCreate(name.trim())
      return
    }

    const cpu = parseFloat(cpuCores)
    const memory = parseFloat(memoryMB)
    const idleTimeout = parseFloat(timeoutMinutes)

    if (Number.isNaN(cpu) || cpu <= 0) {
      setValidationError('CPU 必须大于 0')
      return
    }
    const cpuMillis = Math.round(cpu * 1000)
    if (cpuMillis > defaults.max_sandbox_cpu) {
      setValidationError(`CPU 不能超过 ${defaults.max_sandbox_cpu / 1000} 核`)
      return
    }

    if (Number.isNaN(memory) || memory <= 0) {
      setValidationError('内存必须大于 0')
      return
    }
    const memoryBytes = Math.round(memory * 1024 * 1024)
    if (memoryBytes > defaults.max_sandbox_memory) {
      setValidationError(`内存不能超过 ${Math.round(defaults.max_sandbox_memory / (1024 * 1024))} MB`)
      return
    }

    if (Number.isNaN(idleTimeout) || idleTimeout < 0) {
      setValidationError('空闲超时必须大于等于 0')
      return
    }
    const timeoutSecs = Math.round(idleTimeout * 60)
    if (defaults.max_idle_timeout > 0 && timeoutSecs > defaults.max_idle_timeout) {
      setValidationError(`空闲超时不能超过 ${Math.round(defaults.max_idle_timeout / 60)} 分钟`)
      return
    }

    setValidationError(null)
    onCreate(name.trim(), cpuMillis, memoryBytes, timeoutSecs)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onPointerDown={(e) => {
        backdropPointerDown.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (backdropPointerDown.current && e.target === e.currentTarget) {
          onClose()
        }
        backdropPointerDown.current = false
      }}
    >
      <div
        className="console-modal-panel w-full max-w-2xl p-6 md:p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-6">
          <div className="console-chip-soft inline-flex items-center gap-2 px-3 py-1 text-xs font-medium">
            <Sparkles size={12} />
            AntCode 容器
          </div>
          <h2 className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-[var(--foreground)]">创建新的学习容器</h2>
          <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">
            这会在你的个人工作区下创建一个新的 AntCode 容器。
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">名称</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="console-input w-full"
            />
          </div>

          {loadingDefaults ? (
            <div className="console-soft-block flex items-center justify-center gap-2 px-4 py-6 text-sm text-[var(--muted-foreground)]">
              <Loader2 size={14} className="animate-spin" />
              正在加载容器默认配置…
            </div>
          ) : defaults ? (
            <>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="console-metric-tile px-4 py-4">
                  <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                    <Cpu size={13} />
                    CPU
                  </div>
                  <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">最高 {defaults.max_sandbox_cpu / 1000} 核</div>
                </div>
                <div className="console-metric-tile px-4 py-4">
                  <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                    <MemoryStick size={13} />
                    Memory
                  </div>
                  <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">
                    最高 {Math.round(defaults.max_sandbox_memory / (1024 * 1024))} MB
                  </div>
                </div>
                <div className="console-metric-tile px-4 py-4">
                  <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                    <Clock3 size={13} />
                    Idle Timeout
                  </div>
                  <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">
                    {defaults.max_idle_timeout > 0 ? `${Math.round(defaults.max_idle_timeout / 60)} 分钟` : '不限制'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">
                    CPU
                    <span className="ml-1 text-xs font-normal text-[var(--muted-foreground)]">
                      最大 {defaults.max_sandbox_cpu / 1000} 核
                    </span>
                  </label>
                  <input
                    type="number"
                    value={cpuCores}
                    onChange={(e) => setCpuCores(e.target.value)}
                    step="0.5"
                    min="0.5"
                    max={defaults.max_sandbox_cpu / 1000}
                    className="console-input w-full"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">
                    内存
                    <span className="ml-1 text-xs font-normal text-[var(--muted-foreground)]">
                      最大 {Math.round(defaults.max_sandbox_memory / (1024 * 1024))} MB
                    </span>
                  </label>
                  <input
                    type="number"
                    value={memoryMB}
                    onChange={(e) => setMemoryMB(e.target.value)}
                    step="256"
                    min="256"
                    max={Math.round(defaults.max_sandbox_memory / (1024 * 1024))}
                    className="console-input w-full"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">
                  空闲超时
                  <span className="ml-1 text-xs font-normal text-[var(--muted-foreground)]">
                    {defaults.max_idle_timeout > 0
                      ? `最大 ${Math.round(defaults.max_idle_timeout / 60)} 分钟`
                      : '不限'}
                    ，0 表示永不销毁
                  </span>
                </label>
                <input
                  type="number"
                  value={timeoutMinutes}
                  onChange={(e) => setTimeoutMinutes(e.target.value)}
                  step="5"
                  min="0"
                  max={defaults.max_idle_timeout > 0 ? Math.round(defaults.max_idle_timeout / 60) : undefined}
                  className="console-input w-full"
                />
              </div>
            </>
          ) : (
            <div className="console-soft-block px-4 py-3 text-sm text-[var(--muted-foreground)]">
              当前暂时无法读取默认限制，仍可按服务端默认值创建容器。
            </div>
          )}

          {validationError && <p className="text-sm text-red-500">{validationError}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="console-secondary-button rounded-xl px-4 py-2 text-sm font-medium"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={creating || !name.trim() || loadingDefaults}
              className="console-primary-button rounded-xl px-4 py-2 text-sm font-medium"
            >
              {creating ? '创建中…' : '创建 AntCode 容器'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export function AccountHome() {
  const navigate = useNavigate()
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [overview, setOverview] = useState<AccountOverview | null>(null)
  const [defaults, setDefaults] = useState<WorkspaceSandboxDefaults | null>(null)
  const [sandboxes, setSandboxes] = useState<Sandbox[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingDefaults, setLoadingDefaults] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [creating, setCreating] = useState(false)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [quotaError, setQuotaError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string } | null>(null)
  const [confirmPause, setConfirmPause] = useState<{ id: string; name: string } | null>(null)

  const load = useCallback(async () => {
    const [nextOverview, nextSandboxes] = await Promise.all([
      getAccountOverview(),
      listAccountSandboxes(),
    ])
    setOverview(nextOverview)
    setSandboxes(nextSandboxes)

    if (nextOverview.default_workspace?.id) {
      setLoadingDefaults(true)
      try {
        const nextDefaults = await getWorkspaceDefaults(nextOverview.default_workspace.id)
        setDefaults(nextDefaults)
      } catch {
        setDefaults(null)
      } finally {
        setLoadingDefaults(false)
      }
    } else {
      setDefaults(null)
      setLoadingDefaults(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    load()
      .catch(() => {
        if (!cancelled) {
          setOverview(null)
          setSandboxes([])
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [load])

  useEffect(() => {
    const hasTransitional = sandboxes.some((sandbox) =>
      sandbox.status === 'creating' || sandbox.status === 'pausing' || sandbox.status === 'resuming'
    )

    if (hasTransitional) {
      if (!pollRef.current) {
        pollRef.current = setInterval(() => {
          load().catch(() => {})
        }, 2000)
      }
    } else if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
    }
  }, [sandboxes, load])

  const handleRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await load()
    } finally {
      setRefreshing(false)
    }
  }, [load])

  const handleCreate = useCallback(async (name: string, cpu?: number, memory?: number, idleTimeout?: number) => {
    setCreating(true)
    setQuotaError(null)
    try {
      const sandbox = await createAccountOpencodeSandbox(name, cpu, memory, idleTimeout)
      setShowCreateModal(false)
      await load()
      navigate(`/w/${sandbox.workspace_id}/sandboxes/${sandbox.id}`)
    } catch (err: unknown) {
      const quota = err as { error?: string; message?: string } | undefined
      if ((quota?.error === 'quota_exceeded' || quota?.error === 'resource_budget_exceeded') && quota.message) {
        setQuotaError(quota.message)
      }
    } finally {
      setCreating(false)
    }
  }, [load, navigate])

  const handlePause = useCallback(async (id: string) => {
    try {
      await pauseSandbox(id)
      setSandboxes((prev) =>
        prev.map((sandbox) => (
          sandbox.id === id ? { ...sandbox, status: 'pausing' as const } : sandbox
        ))
      )
    } catch {
      // ignore
    }
  }, [])

  const handleResume = useCallback(async (id: string) => {
    try {
      await resumeSandbox(id)
      setSandboxes((prev) =>
        prev.map((sandbox) => (
          sandbox.id === id ? { ...sandbox, status: 'resuming' as const } : sandbox
        ))
      )
      window.setTimeout(() => {
        void load()
      }, 800)
    } catch {
      // ignore
    }
  }, [load])

  const handleDelete = useCallback(async (id: string) => {
    setConfirmDelete(null)
    try {
      await deleteSandbox(id)
      setSandboxes((prev) => prev.filter((sandbox) => sandbox.id !== id))
      setOverview((prev) => (
        prev ? { ...prev, sandbox_count: Math.max(0, prev.sandbox_count - 1) } : prev
      ))
    } catch {
      // ignore
    }
  }, [])

  const runningCount = sandboxes.filter((sandbox) => sandbox.status === 'running').length
  const pausedCount = sandboxes.filter((sandbox) => sandbox.status === 'paused').length

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="flex items-center gap-2 text-sm text-[var(--muted-foreground)]">
          <Loader2 size={16} className="animate-spin" />
          正在加载你的个人工作区…
        </div>
      </div>
    )
  }

  return (
    <div className="workspace-console min-h-0 flex-1 overflow-y-auto bg-[var(--background)]">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-6">
        <section className="workspace-card workspace-hero-card overflow-hidden rounded-[28px]">
          <div className="flex flex-col gap-6 px-6 py-7 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <div className="console-chip-soft inline-flex items-center gap-2 px-3 py-1 text-xs font-medium">
                <User size={12} />
                个人账号
              </div>
              <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[var(--foreground)]">
                {overview?.user.name || overview?.user.email || '我的 AntCode 工作区'}
              </h1>
              <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">
                这里用于管理你个人账号下的 AntCode 容器。每个容器都会保留在同一个个人工作区里，后续可以继续打开使用。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={handleRefresh}
                className="console-secondary-button rounded-xl px-4 py-2 text-sm font-medium"
              >
                {refreshing ? '刷新中…' : '刷新'}
              </button>
              <button
                onClick={() => setShowCreateModal(true)}
                className="console-primary-button inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium"
              >
                <Plus size={15} />
                新建 AntCode 容器
              </button>
            </div>
          </div>
        </section>

        {quotaError && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
            <span className="flex-1">{quotaError}</span>
            <button onClick={() => setQuotaError(null)} className="font-medium hover:text-red-300">
              关闭
            </button>
          </div>
        )}

        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="workspace-card workspace-stat-card px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <FolderOpen size={14} />
              默认工作区
            </div>
            <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">
              {overview?.default_workspace?.name || '个人工作区'}
            </div>
          </div>
          <div className="workspace-card workspace-stat-card px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <Box size={14} />
              容器总数
            </div>
            <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">
              {overview?.sandbox_count ?? sandboxes.length}
            </div>
          </div>
          <div className="workspace-card workspace-stat-card px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <Play size={14} />
              运行中
            </div>
            <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">{runningCount}</div>
          </div>
          <div className="workspace-card workspace-stat-card px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <Pause size={14} />
              已暂停
            </div>
            <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">{pausedCount}</div>
          </div>
        </section>

        <section className="workspace-card rounded-[28px]">
          <div className="flex flex-col gap-3 border-b border-[var(--border)] px-6 py-5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-[var(--foreground)]">我的容器</h2>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                你可以在这里打开、暂停、恢复或删除自己账号下的容器。
              </p>
            </div>
            {defaults && (
              <div className="flex flex-wrap gap-2 text-xs text-[var(--muted-foreground)]">
                <span className="workspace-chip px-3 py-1">
                  CPU {formatCPU(defaults.max_sandbox_cpu)}
                </span>
                <span className="workspace-chip px-3 py-1">
                  内存 {formatMemoryMB(defaults.max_sandbox_memory)}
                </span>
                <span className="workspace-chip px-3 py-1">
                  空闲超时 {formatIdleTimeout(defaults.max_idle_timeout)}
                </span>
              </div>
            )}
          </div>

          {sandboxes.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              <div className="console-brand-mark h-14 w-14">
                <Box size={24} className="text-[var(--muted-foreground)]" />
              </div>
              <div>
                <h3 className="text-base font-medium text-[var(--foreground)]">还没有容器</h3>
                <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                  创建你的第一个 AntCode 容器，开始新的编码学习会话。
                </p>
              </div>
              <button
                onClick={() => setShowCreateModal(true)}
                className="console-primary-button inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium"
              >
                <Plus size={15} />
                创建容器
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {sandboxes.map((sandbox) => (
                <div
                  key={sandbox.id}
                  className="flex flex-col gap-4 px-6 py-5 transition-colors hover:bg-[var(--secondary)]/40 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="flex items-center gap-2">
                        <StatusDot status={sandbox.status} />
                        <button
                          onClick={() => navigate(`/w/${sandbox.workspace_id}/sandboxes/${sandbox.id}`)}
                          className="truncate text-left text-base font-medium text-[var(--foreground)] hover:underline"
                        >
                          {sandbox.name}
                        </button>
                      </div>
                      <span className="console-chip-soft px-2.5 py-0.5 text-xs font-medium">
                        {sandbox.type}
                      </span>
                      {sandbox.is_local && (
                        <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-500">
                          本地
                        </span>
                      )}
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-2 text-sm text-[var(--muted-foreground)] sm:grid-cols-2 xl:grid-cols-4">
                      <div className="flex items-center gap-2">
                        <Clock3 size={14} />
                        最近活动 {formatRelativeTime(sandbox.last_activity_at)}
                      </div>
                      <div>CPU {formatCPU(sandbox.cpu)}</div>
                      <div>内存 {formatMemoryMB(sandbox.memory)}</div>
                      <div>空闲超时 {formatIdleTimeout(sandbox.idle_timeout)}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {sandbox.opencode_url && sandbox.status === 'running' && (
                      <a
                        href={sandbox.opencode_url}
                        target="_blank"
                        rel="noreferrer"
                        className="console-secondary-button inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium"
                      >
                        打开
                        <ExternalLink size={14} />
                      </a>
                    )}
                    <button
                      onClick={() => navigate(`/w/${sandbox.workspace_id}/sandboxes/${sandbox.id}`)}
                      className="console-secondary-button rounded-xl px-3 py-2 text-sm font-medium"
                    >
                      详情
                    </button>
                    {sandbox.status === 'running' && !sandbox.is_local && (
                      <button
                        onClick={() => setConfirmPause({ id: sandbox.id, name: sandbox.name })}
                        className="console-secondary-button inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium"
                      >
                        <Pause size={14} />
                        暂停
                      </button>
                    )}
                    {sandbox.status === 'paused' && !sandbox.is_local && (
                      <button
                        onClick={() => handleResume(sandbox.id)}
                        className="console-secondary-button inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium"
                      >
                        <Play size={14} />
                        恢复
                      </button>
                    )}
                    <button
                      onClick={() => setConfirmDelete({ id: sandbox.id, name: sandbox.name })}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm font-medium text-red-400 hover:bg-red-500/20"
                    >
                      <Trash2 size={14} />
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {showCreateModal && (
        <CreateAccountSandboxModal
          defaults={defaults}
          loadingDefaults={loadingDefaults}
          creating={creating}
          onClose={() => setShowCreateModal(false)}
          onCreate={handleCreate}
        />
      )}

      {confirmPause && (
        <ConfirmModal
          title="暂停容器"
          message={`确定要暂停“${confirmPause.name}”吗？`}
          confirmLabel="暂停"
          onConfirm={() => {
            const next = confirmPause
            setConfirmPause(null)
            if (next) handlePause(next.id)
          }}
          onCancel={() => setConfirmPause(null)}
        />
      )}

      {confirmDelete && (
        <ConfirmModal
          title="删除容器"
          message={`确定要删除“${confirmDelete.name}”吗？此操作无法撤销。`}
          confirmLabel="删除"
          destructive
          onConfirm={() => handleDelete(confirmDelete.id)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  )
}
