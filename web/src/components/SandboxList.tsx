import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Plus, Trash2, Pause, Play, Loader2, Box } from 'lucide-react'
import {
  type Sandbox,
  type SandboxDeclaredService,
  createSandbox,
  deleteSandbox,
  pauseSandbox,
  resumeSandbox,
} from '../lib/api'
import { CreateSandboxModal } from './CreateSandboxModal'
import { ConfirmModal } from './Modals'

interface SandboxListProps {
  selectedWorkspaceId: string | null
  sandboxes: Sandbox[]
  setSandboxes: React.Dispatch<React.SetStateAction<Sandbox[]>>
  onRefreshSandboxes: () => void
  creating: boolean
  setCreating: (v: boolean) => void
}

const statusTitleMap: Record<string, string> = {
  running: '运行中',
  paused: '已暂停',
  offline: '离线',
  pausing: '暂停中',
  resuming: '恢复中',
  creating: '创建中',
}

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--muted)]'
const sandboxTypeClass = 'workspace-chip shrink-0 px-2 py-0.5 text-[10px] font-medium'

function isTransitionStatus(status: string) {
  return status === 'pausing' || status === 'resuming' || status === 'creating'
}

function StatusDot({ status }: { status: string }) {
  switch (status) {
    case 'running':
      return <span className="inline-block h-2.5 w-2.5 rounded-full bg-green-500 shadow-[0_0_0_4px_rgba(34,197,94,0.14)]" title={statusTitleMap.running} />
    case 'paused':
      return <span className="inline-block h-2.5 w-2.5 rounded-full bg-yellow-500 shadow-[0_0_0_4px_rgba(234,179,8,0.14)]" title={statusTitleMap.paused} />
    case 'offline':
      return <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-500 shadow-[0_0_0_4px_rgba(239,68,68,0.14)]" title={statusTitleMap.offline} />
    case 'pausing':
    case 'resuming':
    case 'creating':
      return <Loader2 size={12} className="animate-spin text-[var(--muted-foreground)]" />
    default:
      return <span className="inline-block h-2.5 w-2.5 rounded-full bg-gray-500" />
  }
}

export function SandboxList({
  selectedWorkspaceId,
  sandboxes,
  setSandboxes,
  onRefreshSandboxes,
  creating,
  setCreating,
}: SandboxListProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const activeSandboxId = useMemo(() => location.pathname.match(/\/sandboxes\/(.+)$/)?.[1] ?? null, [location.pathname])
  const hasTransitional = useMemo(() => sandboxes.some((s) => isTransitionStatus(s.status)), [sandboxes])
  const sandboxNameById = useMemo(() => {
    const names = new Map<string, string>()
    for (const sandbox of sandboxes) {
      names.set(sandbox.id, sandbox.name)
    }
    return names
  }, [sandboxes])
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string } | null>(null)
  const [confirmPause, setConfirmPause] = useState<{ id: string; name: string } | null>(null)
  const [quotaError, setQuotaError] = useState<string | null>(null)

  useEffect(() => {
    if (hasTransitional) {
      if (!pollRef.current) {
        pollRef.current = setInterval(onRefreshSandboxes, 2000)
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
  }, [hasTransitional, onRefreshSandboxes])

  const handleCreateSandbox = useCallback(async (
    name: string,
    type: 'opencode',
    cpu?: number,
    memory?: number,
    idleTimeout?: number,
    metadata?: Record<string, unknown>,
    services?: SandboxDeclaredService[],
  ) => {
    if (creating || !selectedWorkspaceId) return
    setCreating(true)
    setShowCreateModal(false)
    setQuotaError(null)
    navigate(selectedWorkspaceId ? `/w/${selectedWorkspaceId}` : '/')
    try {
      const sbx = await createSandbox(selectedWorkspaceId, name, type, cpu, memory, idleTimeout, metadata, services)
      setSandboxes((prev) => [...prev, sbx])
      navigate(`/w/${selectedWorkspaceId}/sandboxes/${sbx.id}`)
    } catch (err: unknown) {
      const qe = err as { error?: string; message?: string } | undefined
      if ((qe?.error === 'quota_exceeded' || qe?.error === 'resource_budget_exceeded') && qe.message) {
        setQuotaError(qe.message)
      }
    } finally {
      setCreating(false)
    }
  }, [creating, navigate, selectedWorkspaceId, setCreating, setSandboxes])

  const handleDelete = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setConfirmDelete({ id, name: sandboxNameById.get(id) || '该容器' })
  }, [sandboxNameById])

  const doDelete = useCallback(async (id: string) => {
    setConfirmDelete(null)
    try {
      await deleteSandbox(id)
      setSandboxes((prev) => prev.filter((s) => s.id !== id))
      if (activeSandboxId === id) {
        navigate(selectedWorkspaceId ? `/w/${selectedWorkspaceId}` : '/')
      }
    } catch {
      // ignore
    }
  }, [activeSandboxId, navigate, selectedWorkspaceId, setSandboxes])

  const handlePause = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setConfirmPause({ id, name: sandboxNameById.get(id) || '该容器' })
  }, [sandboxNameById])

  const doPause = useCallback(async (id: string) => {
    setConfirmPause(null)
    try {
      await pauseSandbox(id)
      setSandboxes((prev) => prev.map((s) => (s.id === id ? { ...s, status: 'pausing' as const } : s)))
    } catch {
      // ignore
    }
  }, [setSandboxes])

  const handleResume = useCallback(async (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      await resumeSandbox(id)
      setSandboxes((prev) => prev.map((s) => (s.id === id ? { ...s, status: 'resuming' as const } : s)))
      window.setTimeout(() => {
        void onRefreshSandboxes()
      }, 800)
    } catch {
      // ignore
    }
  }, [onRefreshSandboxes, setSandboxes])

  return (
    <div className="workspace-sidebar flex h-full w-64 flex-col border-r border-[var(--border)]">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
        <div className="flex items-center gap-1.5">
          <Box size={14} className="text-[var(--console-accent-strong)]" />
          <span className="text-sm font-medium">容器</span>
        </div>
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            disabled={creating || !selectedWorkspaceId}
            aria-label="新建容器"
            className={`rounded-xl p-1.5 text-[var(--console-accent-strong)] hover:bg-[var(--console-accent-muted)] disabled:opacity-50 ${focusRing}`}
            title="新建容器"
          >
            {creating ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {quotaError && (
          <div className="mx-3 mt-3 flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-400">
            <span className="flex-1">{quotaError}</span>
            <button
              type="button"
              onClick={() => setQuotaError(null)}
              className={`shrink-0 rounded font-medium hover:text-red-300 ${focusRing}`}
            >
              关闭
            </button>
          </div>
        )}
        {sandboxes.map((sbx) => (
          <div key={sbx.id} className="px-2 pt-2">
            <div
              onClick={() => navigate(`/w/${selectedWorkspaceId}/sandboxes/${sbx.id}`)}
              className={`group flex cursor-pointer items-center gap-2 rounded-2xl border border-transparent px-3 py-3 text-sm transition-all hover:-translate-y-[1px] hover:bg-[var(--console-accent-muted)] ${
                activeSandboxId === sbx.id ? 'workspace-row-active border-l-2 pl-2.5' : 'workspace-card shadow-none'
              }`}
            >
              <StatusDot status={sbx.status} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-[var(--foreground)]">{sbx.name}</div>
                <div className="mt-0.5 text-[11px] text-[var(--muted-foreground)]">{statusTitleMap[sbx.status] || sbx.status}</div>
              </div>
              {sbx.is_local ? (
                <span className={sandboxTypeClass}>本地</span>
              ) : sbx.type === 'openclaw' ? (
                <span className={sandboxTypeClass}>claw</span>
              ) : sbx.type === 'claudecode' ? (
                <span className={sandboxTypeClass}>claude</span>
              ) : (
                <span className={sandboxTypeClass}>code</span>
              )}
              <div className="hidden gap-0.5 group-hover:flex">
                {!sbx.is_local && sbx.status === 'running' && (
                  <button
                    type="button"
                    onClick={(e) => handlePause(sbx.id, e)}
                    aria-label={`暂停容器 ${sbx.name}`}
                    className={`rounded p-1 hover:bg-[var(--muted-foreground)]/20 ${focusRing}`}
                    title="暂停容器"
                  >
                    <Pause size={12} />
                  </button>
                )}
                {!sbx.is_local && sbx.status === 'paused' && (
                  <button
                    type="button"
                    onClick={(e) => handleResume(sbx.id, e)}
                    aria-label={`恢复容器 ${sbx.name}`}
                    className={`rounded p-1 hover:bg-[var(--muted-foreground)]/20 ${focusRing}`}
                    title="恢复容器"
                  >
                    <Play size={12} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => handleDelete(sbx.id, e)}
                  aria-label={`删除容器 ${sbx.name}`}
                  className={`rounded p-1 hover:bg-[var(--destructive)] hover:text-white ${focusRing}`}
                  title="删除容器"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          </div>
        ))}
        {sandboxes.length === 0 && !creating && selectedWorkspaceId && (
          <div className="workspace-card m-3 border-dashed px-4 py-6 text-center">
            <Box size={22} className="mx-auto mb-2 text-[var(--console-accent-strong)] opacity-80" />
            <div className="text-sm font-medium text-[var(--foreground)]">还没有容器</div>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">创建一个 AntCode 容器后即可开始开发。</p>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className={`console-primary-button mt-3 inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium ${focusRing}`}
            >
              <Plus size={13} />
              新建容器
            </button>
          </div>
        )}
        {creating && (
          <div className="workspace-card m-3 px-3 py-2.5 text-xs text-[var(--muted-foreground)]">
            <div className="flex items-center gap-2">
              <Loader2 size={13} className="animate-spin" />
              正在创建容器，请稍候…
            </div>
          </div>
        )}
        {!selectedWorkspaceId && (
          <div className="p-3 text-center text-sm text-[var(--muted-foreground)]">
            请先选择一个工作区
          </div>
        )}
      </div>

      {showCreateModal && selectedWorkspaceId && (
        <CreateSandboxModal
          workspaceId={selectedWorkspaceId}
          onClose={() => setShowCreateModal(false)}
          onCreate={handleCreateSandbox}
          creating={creating}
        />
      )}

      {confirmDelete && (
        <ConfirmModal
          title="删除容器"
          message={`确定要删除“${confirmDelete.name}”吗？此操作无法撤销。`}
          confirmLabel="删除"
          destructive
          onConfirm={() => doDelete(confirmDelete.id)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      {confirmPause && (
        <ConfirmModal
          title="暂停容器"
          message={`确定要暂停“${confirmPause.name}”吗？`}
          confirmLabel="暂停"
          onConfirm={() => doPause(confirmPause.id)}
          onCancel={() => setConfirmPause(null)}
        />
      )}
    </div>
  )
}
