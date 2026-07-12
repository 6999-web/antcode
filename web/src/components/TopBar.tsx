import { useState, useEffect, useRef } from 'react'
import { ChevronDown, Plus, Trash2, FolderOpen, Sun, Moon, Monitor, Shield, LogOut, Settings, Box } from 'lucide-react'
import {
  type Workspace,
  createWorkspace,
  deleteWorkspace,
  logout,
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
  onShowAdmin?: () => void
  onShowManageWorkspaces: () => void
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

function UserAvatar({ name, picture }: { name: string; picture?: string | null }) {
  if (picture) {
    return (
      <img
        src={picture}
        alt={name}
        className="h-7 w-7 shrink-0 rounded-full"
      />
    )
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
  onShowAdmin,
  onShowManageWorkspaces,
}: TopBarProps) {
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [showCreateWs, setShowCreateWs] = useState(false)
  const [confirmDeleteWs, setConfirmDeleteWs] = useState<{ id: string; name: string } | null>(null)
  const [quotaError, setQuotaError] = useState<string | null>(null)
  const [theme, setThemeState] = useState<'system' | 'light' | 'dark'>(() => {
    return (localStorage.getItem('theme') as 'light' | 'dark') || 'system'
  })
  const wsDropdownRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const setTheme = (t: 'system' | 'light' | 'dark') => {
    setThemeState(t)
    if (t === 'system') {
      localStorage.removeItem('theme')
      const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
      document.documentElement.classList.toggle('dark', dark)
    } else {
      localStorage.setItem('theme', t)
      document.documentElement.classList.toggle('dark', t === 'dark')
    }
  }

  useEffect(() => {
    if (!wsDropdownOpen && !menuOpen) return
    const handler = (e: MouseEvent) => {
      if (wsDropdownOpen && wsDropdownRef.current && !wsDropdownRef.current.contains(e.target as Node)) {
        setWsDropdownOpen(false)
      }
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [wsDropdownOpen, menuOpen])

  const selectedWorkspace = workspaces.find((w) => w.id === selectedWorkspaceId)
  const displayName = user?.name || user?.email || '用户'

  const handleCreateWorkspace = () => {
    setWsDropdownOpen(false)
    setShowCreateWs(true)
  }

  const doCreateWorkspace = async (name: string) => {
    setShowCreateWs(false)
    setQuotaError(null)
    try {
      const ws = await createWorkspace(name)
      setWorkspaces((prev) => [...prev, ws])
      onSelectWorkspace(ws.id)
    } catch (err: unknown) {
      const qe = err as { error?: string; message?: string } | undefined
      if ((qe?.error === 'quota_exceeded' || qe?.error === 'resource_budget_exceeded') && qe.message) {
        setQuotaError(qe.message)
      }
    }
  }

  const handleDeleteWorkspace = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setWsDropdownOpen(false)
    const ws = workspaces.find((w) => w.id === id)
    setConfirmDeleteWs({ id, name: ws?.name || 'this workspace' })
  }

  const doDeleteWorkspace = async (id: string) => {
    setConfirmDeleteWs(null)
    try {
      await deleteWorkspace(id)
      setWorkspaces((prev) => prev.filter((w) => w.id !== id))
      if (selectedWorkspaceId === id) {
        onSelectWorkspace('')
      }
    } catch {
      // ignore
    }
  }

  const handleLogout = async () => {
    setMenuOpen(false)
    try {
      await logout()
    } catch {
      // ignore
    }
    onLogout()
  }

  return (
    <>
      <div className="sticky top-0 z-40 flex h-14 shrink-0 items-center justify-between border-b border-[var(--border)] bg-[var(--card)] px-4">
        {/* Left: brand + workspace selector */}
        <div className="flex items-center gap-4">
          <span className="text-sm font-semibold text-[var(--foreground)]">antcode</span>

          <div className="relative" ref={wsDropdownRef}>
            <button
              onClick={() => setWsDropdownOpen((v) => !v)}
              className="console-secondary-button flex items-center gap-2 rounded-xl px-3 py-2 text-sm"
            >
              <FolderOpen size={14} className="shrink-0 text-[var(--muted-foreground)]" />
              <span className="max-w-[160px] truncate">{selectedWorkspace?.name || '选择工作区'}</span>
              <ChevronDown size={14} className={`shrink-0 transition-transform ${wsDropdownOpen ? 'rotate-180' : ''}`} />
            </button>
            {wsDropdownOpen && (
              <div className="absolute left-0 top-full z-50 mt-2 min-w-[240px] overflow-hidden rounded-[22px] border border-[var(--border)] bg-[var(--card)]/96 shadow-[0_24px_48px_rgba(13,42,49,0.16)] backdrop-blur-xl">
                {workspaces.map((ws) => (
                  <div
                    key={ws.id}
                    onClick={() => {
                      onSelectWorkspace(ws.id)
                      setWsDropdownOpen(false)
                    }}
                    className={`group flex cursor-pointer items-center justify-between px-3 py-2.5 text-sm transition-colors hover:bg-[var(--secondary)] ${
                      selectedWorkspaceId === ws.id ? 'bg-[var(--secondary)]' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <FolderOpen size={13} className="shrink-0 text-[var(--muted-foreground)]" />
                      <span className="truncate">{ws.name}</span>
                    </div>
                    <button
                      onClick={(e) => handleDeleteWorkspace(ws.id, e)}
                      className="hidden rounded-xl p-1.5 hover:bg-[var(--destructive)] hover:text-white group-hover:block"
                      title="删除工作区"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                <button
                  onClick={handleCreateWorkspace}
                  className="flex w-full items-center gap-2 px-3 py-2.5 text-sm text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)]"
                >
                  <Plus size={14} />
                  新建工作区
                </button>
                <div className="border-t border-[var(--border)]">
                  <button
                    onClick={() => {
                      setWsDropdownOpen(false)
                      onShowManageWorkspaces()
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-sm text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)]"
                  >
                    <Settings size={14} />
                    管理工作区
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: user menu */}
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-[var(--secondary)]"
          >
            <div className="flex flex-col items-end text-right">
              <span className="max-w-[120px] truncate text-sm text-[var(--foreground)] leading-tight">{displayName}</span>
              {user?.email && (
                <span className="max-w-[160px] truncate text-[11px] text-[var(--muted-foreground)] leading-tight">{user.email}</span>
              )}
            </div>
            <UserAvatar name={displayName} picture={user?.picture} />
            <ChevronDown size={14} className={`shrink-0 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full z-50 mt-1 min-w-[256px] overflow-hidden rounded-[22px] border border-[var(--border)] bg-[var(--card)]/95 p-2 shadow-lg backdrop-blur-xl">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--background)]/55 px-3 py-3">
                <div className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted-foreground)]">主题</div>
                <div className="flex flex-wrap gap-2">
                  <ThemeButton active={theme === 'system'} title="跟随系统" label="系统" onClick={() => setTheme('system')}>
                    <Monitor size={13} />
                  </ThemeButton>
                  <ThemeButton active={theme === 'light'} title="浅色主题" label="浅色" onClick={() => setTheme('light')}>
                    <Sun size={13} />
                  </ThemeButton>
                  <ThemeButton active={theme === 'dark'} title="深色主题" label="深色" onClick={() => setTheme('dark')}>
                    <Moon size={13} />
                  </ThemeButton>
                </div>
              </div>
              <div className="mt-2 flex flex-col gap-1">
                {onShowAdmin && (
                  <button
                    onClick={() => { onShowAdmin(); setMenuOpen(false) }}
                    className={menuItemClass}
                  >
                    <Shield size={15} className="text-[var(--console-accent-strong)]" />
                    管理后台
                  </button>
                )}
                <button
                  onClick={() => { onShowAccountHome(); setMenuOpen(false) }}
                  className={menuItemClass}
                >
                  <Box size={15} className="text-[var(--console-accent-strong)]" />
                  我的容器
                </button>
                <div className="my-1 border-t border-[var(--border)]" />
                <button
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

      {/* Quota error toast */}
      {quotaError && (
        <div className="mx-4 mt-2 flex items-start gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
          <span className="flex-1">{quotaError}</span>
          <button onClick={() => setQuotaError(null)} className="shrink-0 font-medium hover:text-red-300">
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
          title="New Workspace"
          label="Workspace name"
          defaultValue="New Workspace"
          confirmLabel="Create"
          onConfirm={doCreateWorkspace}
          onCancel={() => setShowCreateWs(false)}
        />
      )}
    </>
  )
}
