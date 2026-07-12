import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bell,
  Box,
  ChevronDown,
  CircleHelp,
  FolderOpen,
  LogOut,
  Monitor,
  Plus,
  Radar,
  Settings,
  Shield,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react'
import {
  adminListNodeUpdateJobs,
  adminListSandboxNodes,
  adminListSkillCandidates,
  createWorkspace,
  deleteWorkspace,
  logout,
  type AdminNodeUpdateJob,
  type AdminSandboxNode,
  type AdminSkillCandidate,
  type Workspace,
} from '../lib/api'
import type { UserInfo } from '../App'
import { ConfirmModal, PromptModal } from './Modals'

interface TopBarProps {
  workspaces: Workspace[]
  setWorkspaces: React.Dispatch<React.SetStateAction<Workspace[]>>
  selectedWorkspaceId: string | null
  onSelectWorkspace: (id: string) => void
  user: UserInfo | null
  onLogout: () => void
  onShowAccountHome: () => void
  onShowSkills: () => void
  onShowAdmin?: () => void
  onShowManageWorkspaces: () => void
}

type ThemePreference = 'system' | 'light' | 'police'
type NotificationItem = {
  id: string
  title: string
  detail: string
  tone: 'warn' | 'danger' | 'info'
}

const menuItemClass =
  'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--console-accent-muted)]'

function ThemeButton({
  active,
  title,
  label,
  onClick,
  children,
}: {
  active: boolean
  title: string
  label: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={title}
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors ${
        active
          ? 'bg-[var(--console-accent-soft)] text-[var(--console-accent-strong)]'
          : 'text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]'
      }`}
      title={title}
    >
      {children}
      <span>{label}</span>
    </button>
  )
}

function readThemePreference(): ThemePreference {
  try {
    const value = window.localStorage.getItem('theme')
    if (value === 'dark') {
      window.localStorage.setItem('theme', 'police')
      return 'police'
    }
    return value === 'light' || value === 'system' || value === 'police' ? value : 'police'
  } catch {
    return 'police'
  }
}

function applyThemePreference(nextTheme: ThemePreference) {
  document.documentElement.classList.toggle('theme-police', nextTheme === 'police')
  if (nextTheme === 'system') {
    try {
      window.localStorage.setItem('theme', 'system')
    } catch {
      // ignore storage access failures
    }
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
    document.documentElement.classList.toggle('dark', dark)
    return
  }

  try {
    window.localStorage.setItem('theme', nextTheme)
  } catch {
    // ignore storage access failures
  }
  document.documentElement.classList.toggle('dark', nextTheme === 'police')
}

function UserAvatar({ name, picture }: { name: string; picture?: string | null }) {
  if (picture) {
    return <img src={picture} alt={name} className="h-7 w-7 shrink-0 rounded-full" />
  }

  const initial = (name || '?')[0].toUpperCase()
  return (
    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--secondary)] text-xs font-medium text-[var(--foreground)]">
      {initial}
    </div>
  )
}

export function TopBar({
  workspaces,
  setWorkspaces,
  selectedWorkspaceId,
  onSelectWorkspace,
  user,
  onLogout,
  onShowAccountHome,
  onShowSkills,
  onShowAdmin,
  onShowManageWorkspaces,
}: TopBarProps) {
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [showCreateWs, setShowCreateWs] = useState(false)
  const [confirmDeleteWs, setConfirmDeleteWs] = useState<{ id: string; name: string } | null>(null)
  const [quotaError, setQuotaError] = useState<string | null>(null)
  const [theme, setThemeState] = useState<ThemePreference>(readThemePreference)
  const [noticeOpen, setNoticeOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const wsDropdownRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const helpRef = useRef<HTMLDivElement>(null)

  const setTheme = useCallback((nextTheme: ThemePreference) => {
    setThemeState(nextTheme)
    applyThemePreference(nextTheme)
  }, [])

  useEffect(() => {
    applyThemePreference(theme)
  }, [theme])

  useEffect(() => {
    if (!wsDropdownOpen && !menuOpen && !noticeOpen && !helpOpen) return
    const handler = (e: MouseEvent) => {
      if (wsDropdownOpen && wsDropdownRef.current && !wsDropdownRef.current.contains(e.target as Node)) {
        setWsDropdownOpen(false)
      }
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
      if (noticeOpen && noticeRef.current && !noticeRef.current.contains(e.target as Node)) {
        setNoticeOpen(false)
      }
      if (helpOpen && helpRef.current && !helpRef.current.contains(e.target as Node)) {
        setHelpOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [helpOpen, menuOpen, noticeOpen, wsDropdownOpen])

  useEffect(() => {
    if (!onShowAdmin || user?.role !== 'admin') {
      return
    }
    let cancelled = false
    Promise.all([
      adminListSandboxNodes().catch(() => [] as AdminSandboxNode[]),
      adminListNodeUpdateJobs().catch(() => [] as AdminNodeUpdateJob[]),
      adminListSkillCandidates({ status: 'pending', limit: 20 }).catch(() => [] as AdminSkillCandidate[]),
    ]).then(([nodes, jobs, candidates]) => {
      if (cancelled) return
      const nodeItems: NotificationItem[] = nodes
        .filter((node) => node.heartbeat_stale || node.status !== 'online' || !node.schedulable)
        .slice(0, 4)
        .map((node) => ({
          id: `node-${node.id}`,
          title: `节点需关注：${node.name || node.id}`,
          detail: node.schedule_reason || (node.heartbeat_stale ? '心跳异常或不可调度' : `当前状态 ${node.status}`),
          tone: node.status === 'offline' ? 'danger' : 'warn',
        }))
      const jobItems: NotificationItem[] = jobs
        .filter((job) => ['failed', 'running', 'paused', 'pending'].includes(job.status))
        .slice(0, 3)
        .map((job) => ({
          id: `job-${job.id}`,
          title: job.status === 'failed' ? '系统更新任务失败' : '系统更新任务进行中',
          detail: job.last_error || `${job.success_count}/${job.target_count} 已成功`,
          tone: job.status === 'failed' ? 'danger' : 'info',
        }))
      const skillItems: NotificationItem[] = candidates.slice(0, 3).map((candidate) => ({
        id: `skill-${candidate.id}`,
        title: 'Skills 候选待审核',
        detail: candidate.title || candidate.summary || candidate.id,
        tone: 'info',
      }))
      setNotifications([...nodeItems, ...jobItems, ...skillItems])
    })
    return () => {
      cancelled = true
    }
  }, [onShowAdmin, user?.role])

  const selectedWorkspace = useMemo(
    () => workspaces.find((w) => w.id === selectedWorkspaceId),
    [selectedWorkspaceId, workspaces],
  )
  const displayName = useMemo(() => user?.name || user?.email || '用户', [user?.email, user?.name])

  const handleCreateWorkspace = useCallback(() => {
    setWsDropdownOpen(false)
    setShowCreateWs(true)
  }, [])

  const doCreateWorkspace = useCallback(async (name: string) => {
    setShowCreateWs(false)
    setQuotaError(null)
    try {
      const ws = await createWorkspace(name)
      setWorkspaces((prev) => [...prev, ws])
      onSelectWorkspace(ws.id)
    } catch (err: unknown) {
      const quota = err as { error?: string; message?: string } | undefined
      if ((quota?.error === 'quota_exceeded' || quota?.error === 'resource_budget_exceeded') && quota.message) {
        setQuotaError(quota.message)
      }
    }
  }, [onSelectWorkspace, setWorkspaces])

  const handleDeleteWorkspace = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setWsDropdownOpen(false)
    const ws = workspaces.find((item) => item.id === id)
    setConfirmDeleteWs({ id, name: ws?.name || '未命名工作区' })
  }, [workspaces])

  const doDeleteWorkspace = useCallback(async (id: string) => {
    setConfirmDeleteWs(null)
    try {
      await deleteWorkspace(id)
      setWorkspaces((prev) => prev.filter((item) => item.id !== id))
      if (selectedWorkspaceId === id) {
        onSelectWorkspace('')
      }
    } catch {
      // ignore
    }
  }, [onSelectWorkspace, selectedWorkspaceId, setWorkspaces])

  const handleLogout = useCallback(async () => {
    setMenuOpen(false)
    try {
      await logout()
    } catch {
      // ignore
    }
    onLogout()
  }, [onLogout])

  return (
    <>
      <div className="workspace-topbar sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between border-b border-[var(--border)] px-4">
        <div className="flex items-center gap-4">
          <div className="relative" ref={wsDropdownRef}>
            <button
              type="button"
              onClick={() => setWsDropdownOpen((open) => !open)}
              aria-label="切换工作区"
              aria-expanded={wsDropdownOpen}
              className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--console-surface-solid)]/88 px-3.5 py-2 text-sm shadow-[var(--console-shadow-soft)] transition-colors hover:bg-[var(--console-accent-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]"
            >
              <FolderOpen size={14} className="shrink-0 text-[var(--muted-foreground)]" />
              <span className="max-w-[160px] truncate">{selectedWorkspace?.name || '选择工作区'}</span>
              <ChevronDown size={14} className={`shrink-0 transition-transform ${wsDropdownOpen ? 'rotate-180' : ''}`} />
            </button>

            {wsDropdownOpen && (
              <div className="absolute left-0 top-full z-50 mt-2 min-w-[240px] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--card)] shadow-[var(--console-shadow)]">
                {workspaces.map((ws) => (
                  <div
                    role="button"
                    tabIndex={0}
                    key={ws.id}
                    onClick={() => {
                      onSelectWorkspace(ws.id)
                      setWsDropdownOpen(false)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        onSelectWorkspace(ws.id)
                        setWsDropdownOpen(false)
                      }
                    }}
                    className={`group flex w-full cursor-pointer items-center justify-between px-3 py-2 text-left text-sm transition-colors hover:bg-[var(--console-accent-muted)] ${
                      selectedWorkspaceId === ws.id ? 'bg-[var(--console-accent-soft)] text-[var(--console-accent-strong)]' : ''
                    }`}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <FolderOpen size={13} className="shrink-0 text-[var(--muted-foreground)]" />
                      <span className="truncate">{ws.name}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteWorkspace(ws.id, e)}
                      aria-label={`删除工作区 ${ws.name}`}
                      className="hidden rounded p-1 hover:bg-[var(--destructive)] hover:text-white group-hover:block"
                      title="删除工作区"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}

                <button
                  type="button"
                  onClick={handleCreateWorkspace}
                  className="flex w-full items-center gap-2 px-3 py-2 text-sm text-[var(--muted-foreground)] hover:bg-[var(--console-accent-muted)]"
                >
                  <Plus size={14} />
                  新建工作区
                </button>

                <div className="border-t border-[var(--border)]">
                  <button
                    type="button"
                    onClick={() => {
                      setWsDropdownOpen(false)
                      onShowManageWorkspaces()
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-sm text-[var(--muted-foreground)] hover:bg-[var(--console-accent-muted)]"
                  >
                    <Settings size={14} />
                    管理工作区
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onShowAdmin && user?.role === 'admin' && (
            <div className="relative" ref={noticeRef}>
              <button
                type="button"
                onClick={() => {
                  setNoticeOpen((open) => !open)
                  setHelpOpen(false)
                  setMenuOpen(false)
                }}
                className="relative inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--console-accent-muted)] hover:text-[var(--foreground)]"
                aria-label="系统通知"
              >
                <Bell size={18} />
                {notifications.length > 0 && (
                  <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full border-2 border-[var(--card)] bg-rose-500" />
                )}
              </button>
              {noticeOpen && (
                <div className="absolute right-0 top-full z-50 mt-2 w-[340px] overflow-hidden rounded-[22px] border border-[var(--border)] bg-[var(--card)]/95 p-2 shadow-[var(--console-shadow)] backdrop-blur-xl">
                  <div className="flex items-center justify-between px-3 py-2">
                    <div>
                      <div className="text-sm font-semibold text-[var(--foreground)]">系统通知</div>
                      <div className="text-xs text-[var(--muted-foreground)]">节点、更新与知识审核聚合</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNoticeOpen(false)}
                      className="rounded-full p-1 text-[var(--muted-foreground)] hover:bg-[var(--secondary)]"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="max-h-80 overflow-auto">
                    {notifications.length === 0 ? (
                      <div className="rounded-2xl border border-[var(--border)] bg-[var(--background)]/55 px-3 py-6 text-center text-sm text-[var(--muted-foreground)]">
                        暂无需要处理的通知。
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {notifications.map((item) => (
                          <div key={item.id} className="rounded-2xl border border-[var(--border)] bg-[var(--background)]/55 px-3 py-3">
                            <div className="flex items-start gap-2">
                              <span className={`mt-1.5 h-2 w-2 rounded-full ${item.tone === 'danger' ? 'bg-rose-500' : item.tone === 'warn' ? 'bg-amber-500' : 'bg-[var(--console-accent)]'}`} />
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold text-[var(--foreground)]">{item.title}</div>
                                <div className="mt-1 line-clamp-2 text-xs text-[var(--muted-foreground)]">{item.detail}</div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="relative" ref={helpRef}>
            <button
              type="button"
              onClick={() => {
                setHelpOpen((open) => !open)
                setNoticeOpen(false)
                setMenuOpen(false)
              }}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--muted-foreground)] transition-colors hover:bg-[var(--console-accent-muted)] hover:text-[var(--foreground)]"
              aria-label="帮助"
            >
              <CircleHelp size={19} />
            </button>
            {helpOpen && (
              <div className="absolute right-0 top-full z-50 mt-2 w-[320px] rounded-[22px] border border-[var(--border)] bg-[var(--card)]/95 p-3 shadow-[var(--console-shadow)] backdrop-blur-xl">
                <div className="text-sm font-semibold text-[var(--foreground)]">使用帮助</div>
                <div className="mt-2 space-y-2 text-xs leading-5 text-[var(--muted-foreground)]">
                  <p>容器预览服务请监听 0.0.0.0，前端调用建议使用相对路径。</p>
                  <p>管理员可在后台查看节点状态、系统更新、知识中心和全局 Skills。</p>
                  <p>如果容器打不开，优先检查节点连通性和运行端点是否存在。</p>
                </div>
              </div>
            )}
          </div>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label="打开用户菜单"
            aria-expanded={menuOpen}
            className="flex items-center gap-2 rounded-xl px-2.5 py-2 transition-colors hover:bg-[var(--console-accent-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]"
          >
            <div className="flex flex-col items-end text-right">
              <span className="max-w-[120px] truncate text-sm leading-tight text-[var(--foreground)]">{displayName}</span>
              {user?.email && (
                <span className="max-w-[160px] truncate text-[11px] leading-tight text-[var(--muted-foreground)]">
                  {user.email}
                </span>
              )}
            </div>
            <UserAvatar name={displayName} picture={user?.picture} />
            <ChevronDown size={14} className={`shrink-0 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-full z-50 mt-2 min-w-[256px] overflow-hidden rounded-[22px] border border-[var(--border)] bg-[var(--card)]/95 p-2 shadow-[var(--console-shadow)] backdrop-blur-xl">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--background)]/55 px-3 py-3">
                <div className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted-foreground)]">主题</div>
                <div className="flex flex-wrap gap-2">
                  <ThemeButton
                    active={theme === 'system'}
                    title="跟随系统主题"
                    label="系统"
                    onClick={() => setTheme('system')}
                  >
                    <Monitor size={13} />
                  </ThemeButton>
                  <ThemeButton
                    active={theme === 'light'}
                    title="切换浅色主题"
                    label="浅色"
                    onClick={() => setTheme('light')}
                  >
                    <Sun size={13} />
                  </ThemeButton>
                  <ThemeButton
                    active={theme === 'police'}
                    title="切换科技警务主题"
                    label="警务"
                    onClick={() => setTheme('police')}
                  >
                    <Radar size={13} />
                  </ThemeButton>
                </div>
              </div>

              <div className="mt-2 flex flex-col gap-1">
                {onShowAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      onShowAdmin()
                      setMenuOpen(false)
                    }}
                    className={menuItemClass}
                  >
                    <Shield size={15} className="text-[var(--console-accent-strong)]" />
                    管理后台
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onShowAccountHome()
                    setMenuOpen(false)
                  }}
                  className={menuItemClass}
                >
                  <Box size={15} className="text-[var(--console-accent-strong)]" />
                  我的容器
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onShowSkills()
                    setMenuOpen(false)
                  }}
                  className={menuItemClass}
                >
                  <Sparkles size={15} className="text-[var(--console-accent-strong)]" />
                  Skills 广场
                </button>

                <div className="my-1 border-t border-[var(--border)]" />

                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[#d44b4b] transition-colors hover:bg-red-500/8"
                >
                  <LogOut size={15} />
                  退出登录
                </button>
              </div>
            </div>
          )}
        </div>
        </div>
      </div>

      {quotaError && (
        <div className="mx-4 mt-2 flex items-start gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
          <span className="flex-1">{quotaError}</span>
          <button type="button" onClick={() => setQuotaError(null)} className="shrink-0 font-medium hover:text-red-300">
            关闭
          </button>
        </div>
      )}

      {confirmDeleteWs && (
        <ConfirmModal
          title="删除工作区"
          message={`确定要删除工作区“${confirmDeleteWs.name}”吗？该工作区下的所有容器都会被停止并删除。`}
          confirmLabel="删除"
          destructive
          onConfirm={() => doDeleteWorkspace(confirmDeleteWs.id)}
          onCancel={() => setConfirmDeleteWs(null)}
        />
      )}

      {showCreateWs && (
        <PromptModal
          title="新建工作区"
          label="工作区名称"
          defaultValue="新的工作区"
          confirmLabel="创建"
          onConfirm={doCreateWorkspace}
          onCancel={() => setShowCreateWs(false)}
        />
      )}
    </>
  )
}
