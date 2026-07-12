import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Box,
  Clock3,
  ExternalLink,
  FolderOpen,
  Loader2,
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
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
        className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--background)] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/20 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-500">
            <Sparkles size={12} />
            AntCode 容器
          </div>
          <h2 className="mt-3 text-xl font-semibold text-[var(--foreground)]">创建新的学习容器</h2>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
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
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
            />
          </div>

          {loadingDefaults ? (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--card)] px-4 py-6 text-sm text-[var(--muted-foreground)]">
              <Loader2 size={14} className="animate-spin" />
              正在加载容器默认配置…
            </div>
          ) : defaults ? (
            <>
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
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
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
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">
                  空闲超时
                  <span className="ml-1 text-xs font-normal text-[var(--muted-foreground)]">
                    {defaults.max_idle_timeout > 0 ? `最大 ${Math.round(defaults.max_idle_timeout / 60)} 分钟` : '不限'}，0 表示永不销毁
                  </span>
                </label>
                <input
                  type="number"
                  value={timeoutMinutes}
                  onChange={(e) => setTimeoutMinutes(e.target.value)}
                  step="5"
                  min="0"
                  max={defaults.max_idle_timeout > 0 ? Math.round(defaults.max_idle_timeout / 60) : undefined}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--foreground)] outline-none focus:border-[var(--primary)]"
                />
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] px-4 py-3 text-sm text-[var(--muted-foreground)]">
              当前暂时无法读取默认限制，仍可按服务器默认值创建容器。
            </div>
          )}

          {validationError && <p className="text-sm text-red-500">{validationError}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={creating || !name.trim() || loadingDefaults}
              className="console-primary-button rounded-xl px-4 py-2 text-sm font-medium hover:opacity-90"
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
      setSandboxes((prev) => prev.map((sandbox) => (
        sandbox.id === id ? { ...sandbox, status: 'pausing' as const } : sandbox
      )))
    } catch {
      // ignore
    }
  }, [])

  const handleResume = useCallback(async (id: string) => {
    try {
      await resumeSandbox(id)
      setSandboxes((prev) => prev.map((sandbox) => (
        sandbox.id === id ? { ...sandbox, status: 'resuming' as const } : sandbox
      )))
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
      setOverview((prev) => prev ? { ...prev, sandbox_count: Math.max(0, prev.sandbox_count - 1) } : prev)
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
          Loading your account workspace...
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--background)]">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-6">
        <section className="overflow-hidden rounded-3xl border border-[var(--border)] bg-[linear-gradient(135deg,rgba(14,165,233,0.14),transparent_55%),linear-gradient(180deg,var(--background),var(--card))]">
          <div className="flex flex-col gap-6 px-6 py-7 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/20 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-500">
                <User size={12} />
                Personal Account
              </div>
              <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[var(--foreground)]">
                {overview?.user.name || overview?.user.email || 'My AntCode Workspace'}
              </h1>
              <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">
                Manage your personal AntCode containers here. Each container stays under your account and can be reopened from the same workspace later.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={handleRefresh}
                className="rounded-xl border border-[var(--border)] bg-[var(--background)] px-4 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
              >
                {refreshing ? 'Refreshing...' : 'Refresh'}
              </button>
              <button
                onClick={() => setShowCreateModal(true)}
                className="console-primary-button inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium hover:opacity-90"
              >
                <Plus size={15} />
                New AntCode Container
              </button>
            </div>
          </div>
        </section>

        {quotaError && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
            <span className="flex-1">{quotaError}</span>
            <button onClick={() => setQuotaError(null)} className="font-medium hover:text-red-300">
              Dismiss
            </button>
          </div>
        )}

        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <FolderOpen size={14} />
              Default Workspace
            </div>
            <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">
              {overview?.default_workspace?.name || 'Personal workspace'}
            </div>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <Box size={14} />
              Total Containers
            </div>
            <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">{overview?.sandbox_count ?? sandboxes.length}</div>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <Play size={14} />
              Running
            </div>
            <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">{runningCount}</div>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)]">
              <Pause size={14} />
              Paused
            </div>
            <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">{pausedCount}</div>
          </div>
        </section>

        <section className="rounded-3xl border border-[var(--border)] bg-[var(--card)]">
          <div className="flex flex-col gap-3 border-b border-[var(--border)] px-6 py-5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-[var(--foreground)]">My containers</h2>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                Open, pause, resume, or remove the containers that belong to your account.
              </p>
            </div>
            {defaults && (
              <div className="flex flex-wrap gap-2 text-xs text-[var(--muted-foreground)]">
                <span className="rounded-full border border-[var(--border)] bg-[var(--background)] px-3 py-1">
                  {formatCPU(defaults.max_sandbox_cpu)}
                </span>
                <span className="rounded-full border border-[var(--border)] bg-[var(--background)] px-3 py-1">
                  {formatMemoryMB(defaults.max_sandbox_memory)}
                </span>
                <span className="rounded-full border border-[var(--border)] bg-[var(--background)] px-3 py-1">
                  {formatIdleTimeout(defaults.max_idle_timeout)}
                </span>
              </div>
            )}
          </div>

          {sandboxes.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--background)]">
                <Box size={24} className="text-[var(--muted-foreground)]" />
              </div>
              <div>
                <h3 className="text-base font-medium text-[var(--foreground)]">No containers yet</h3>
                <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                  Create your first AntCode container and start a new coding session.
                </p>
              </div>
              <button
                onClick={() => setShowCreateModal(true)}
                className="console-primary-button inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium hover:opacity-90"
              >
                <Plus size={15} />
                Create Container
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {sandboxes.map((sandbox) => (
                <div key={sandbox.id} className="flex flex-col gap-4 px-6 py-5 lg:flex-row lg:items-center lg:justify-between">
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
                      <span className="rounded-full bg-sky-500/10 px-2.5 py-0.5 text-xs font-medium text-sky-500">
                        {sandbox.type}
                      </span>
                      {sandbox.is_local && (
                        <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-500">
                          local
                        </span>
                      )}
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-2 text-sm text-[var(--muted-foreground)] sm:grid-cols-2 xl:grid-cols-4">
                      <div className="flex items-center gap-2">
                        <Clock3 size={14} />
                        Last active {formatRelativeTime(sandbox.last_activity_at)}
                      </div>
                      <div>CPU {formatCPU(sandbox.cpu)}</div>
                      <div>Memory {formatMemoryMB(sandbox.memory)}</div>
                      <div>Idle {formatIdleTimeout(sandbox.idle_timeout)}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {sandbox.opencode_url && sandbox.status === 'running' && (
                      <a
                        href={sandbox.opencode_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
                      >
                        Open
                        <ExternalLink size={14} />
                      </a>
                    )}
                    <button
                      onClick={() => navigate(`/w/${sandbox.workspace_id}/sandboxes/${sandbox.id}`)}
                      className="rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
                    >
                      Details
                    </button>
                    {sandbox.status === 'running' && !sandbox.is_local && (
                      <button
                        onClick={() => setConfirmPause({ id: sandbox.id, name: sandbox.name })}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
                      >
                        <Pause size={14} />
                        Pause
                      </button>
                    )}
                    {sandbox.status === 'paused' && !sandbox.is_local && (
                      <button
                        onClick={() => handleResume(sandbox.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
                      >
                        <Play size={14} />
                        Resume
                      </button>
                    )}
                    <button
                      onClick={() => setConfirmDelete({ id: sandbox.id, name: sandbox.name })}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm font-medium text-red-400 hover:bg-red-500/20"
                    >
                      <Trash2 size={14} />
                      Delete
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
          title="Pause Sandbox"
          message={`Are you sure you want to pause "${confirmPause.name}"?`}
          confirmLabel="Pause"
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
          title="Delete Sandbox"
          message={`Are you sure you want to delete "${confirmDelete.name}"? This action cannot be undone.`}
          confirmLabel="Delete"
          destructive
          onConfirm={() => handleDelete(confirmDelete.id)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  )
}
