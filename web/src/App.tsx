import { Suspense, lazy, useState, useEffect, useCallback } from 'react'
import type { ReactNode } from 'react'
import { Routes, Route, useNavigate, useParams, useLocation, useSearchParams, Navigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import {
  checkAuth,
  listWorkspaces,
  listSandboxes,
  getMe,
  pauseSandbox,
  resumeSandbox,
  submitOAuthLogin,
  deleteSandbox,
  type Workspace,
  type Sandbox,
} from './lib/api'
import { Login } from './components/Login'
import { TopBar } from './components/TopBarCN'
import { SandboxList } from './components/SandboxList'
import { SandboxDetail } from './components/SandboxDetail'
import { ManageWorkspaces } from './components/ManageWorkspaces'

const AccountHome = lazy(() => import('./components/AccountHomeCN').then((mod) => ({ default: mod.AccountHome })))
const AdminPanel = lazy(() => import('./components/AdminPanel').then((mod) => ({ default: mod.AdminPanel })))
const OAuthConsent = lazy(() => import('./components/OAuthConsent').then((mod) => ({ default: mod.OAuthConsent })))
const OAuthDevice = lazy(() => import('./components/OAuthDevice').then((mod) => ({ default: mod.OAuthDevice })))
const OAuthLogin = lazy(() => import('./components/OAuthLogin').then((mod) => ({ default: mod.OAuthLogin })))
const SkillsMarketplace = lazy(() =>
  import('./components/SkillsMarketplace').then((mod) => ({ default: mod.SkillsMarketplace })),
)

const PENDING_LOGIN_CHALLENGE_KEY = 'agentserver_pending_login_challenge'
const PENDING_CONSENT_CHALLENGE_KEY = 'agentserver_pending_consent_challenge'
const PENDING_DEVICE_PARAMS_KEY = 'agentserver_pending_device_params'

export interface UserInfo {
  id: string
  email: string
  name?: string | null
  picture?: string | null
  role: string
}

function SandboxDetailRoute({
  sandboxes,
  onPause,
  onResume,
  onDelete,
  onRename,
}: {
  sandboxes: Sandbox[]
  onPause: (id: string) => void
  onResume: (id: string) => void
  onDelete: (id: string) => void
  onRename?: (id: string, name: string) => void
}) {
  const { sandboxId } = useParams<{ sandboxId: string }>()
  const sandbox = sandboxes.find((s) => s.id === sandboxId)
  if (!sandbox) {
    return (
      <div className="flex items-center justify-center h-full">
        <span className="text-[var(--muted-foreground)]">未找到容器</span>
      </div>
    )
  }
  return (
    <SandboxDetail
      sandbox={sandbox}
      onPause={onPause}
      onResume={onResume}
      onDelete={onDelete}
      onRename={onRename}
    />
  )
}

function OAuthLoginRoute() {
  const [searchParams] = useSearchParams()
  const challenge = searchParams.get('login_challenge') ?? ''
  if (!challenge) return <div>缺少 login_challenge</div>
  return <OAuthLogin challenge={challenge} />
}

function OAuthDeviceRoute() {
  const [searchParams] = useSearchParams()
  const challenge = searchParams.get('device_challenge') ?? ''
  const userCode = searchParams.get('user_code') ?? ''
  if (!challenge) return <div>缺少 device_challenge</div>
  return <OAuthDevice challenge={challenge} userCode={userCode} />
}

function OAuthConsentRoute() {
  const [searchParams] = useSearchParams()
  const challenge = searchParams.get('consent_challenge') ?? ''
  if (!challenge) return <div>缺少 consent_challenge</div>
  return <OAuthConsent challenge={challenge} />
}

function RouteLoading() {
  return (
    <div className="flex h-full min-h-0 flex-1 items-center justify-center">
      <Loader2 size={20} className="animate-spin text-[var(--muted-foreground)]" />
    </div>
  )
}

function LazyRoute({ children }: { children: ReactNode }) {
  return <Suspense fallback={<RouteLoading />}>{children}</Suspense>
}

export default function App() {
  const navigate = useNavigate()
  const location = useLocation()

  const [authed, setAuthed] = useState<boolean | null>(null)
  const [user, setUser] = useState<UserInfo | null>(null)
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null)
  const [sandboxes, setSandboxes] = useState<Sandbox[]>([])
  const [creating, setCreating] = useState(false)

  const loadUserWorkspaceState = useCallback(async (preferredWorkspaceId?: string | null) => {
    const [ws] = await Promise.all([
      listWorkspaces()
        .then((items) => {
          setWorkspaces(items)
          const nextWorkspaceId =
            preferredWorkspaceId && items.some((w) => w.id === preferredWorkspaceId)
              ? preferredWorkspaceId
              : items[0]?.id ?? null
          setSelectedWorkspaceId(nextWorkspaceId)
          return items
        })
        .catch(() => [] as Workspace[]),
      getMe().then(setUser).catch(() => null),
    ])
    return ws
  }, [])

  const refreshSandboxes = useCallback(async () => {
    if (!selectedWorkspaceId) return
    try {
      const list = await listSandboxes(selectedWorkspaceId)
      setSandboxes(list)
    } catch {
      // ignore
    }
  }, [selectedWorkspaceId])

  useEffect(() => {
    checkAuth().then(async (ok) => {
      setAuthed(ok)
      if (ok) {
        const pendingLogin = sessionStorage.getItem(PENDING_LOGIN_CHALLENGE_KEY)
        if (pendingLogin) {
          sessionStorage.removeItem(PENDING_LOGIN_CHALLENGE_KEY)
          try {
            const { redirect_to } = await submitOAuthLogin(pendingLogin)
            window.location.href = redirect_to
            return
          } catch {
            // ignore expired challenge
          }
        }
        const pendingConsent = sessionStorage.getItem(PENDING_CONSENT_CHALLENGE_KEY)
        if (pendingConsent) {
          sessionStorage.removeItem(PENDING_CONSENT_CHALLENGE_KEY)
          window.location.href = `/oauth2/consent?consent_challenge=${encodeURIComponent(pendingConsent)}`
          return
        }
        const pendingDevice = sessionStorage.getItem(PENDING_DEVICE_PARAMS_KEY)
        if (pendingDevice) {
          sessionStorage.removeItem(PENDING_DEVICE_PARAMS_KEY)
          window.location.href = `/oauth2/device${pendingDevice}`
          return
        }
        const match = window.location.pathname.match(/^\/w\/([^/]+)/)
        void loadUserWorkspaceState(match?.[1] ?? null)
      }
    })
  }, [loadUserWorkspaceState])

  useEffect(() => {
    const match = location.pathname.match(/^\/w\/([^/]+)/)
    const urlWsId = match?.[1]
    if (urlWsId && urlWsId !== selectedWorkspaceId && workspaces.some((w) => w.id === urlWsId)) {
      queueMicrotask(() => setSelectedWorkspaceId(urlWsId))
    }
  }, [location.pathname, selectedWorkspaceId, workspaces])

  useEffect(() => {
    if (selectedWorkspaceId) {
      void Promise.resolve().then(refreshSandboxes)
    } else {
      queueMicrotask(() => setSandboxes([]))
    }
  }, [selectedWorkspaceId, refreshSandboxes])

  const handleSelectWorkspace = useCallback((id: string) => {
    setSelectedWorkspaceId(id || null)
    navigate(id ? `/w/${id}` : '/')
  }, [navigate])

  const handleLogout = useCallback(() => {
    setAuthed(false)
    setUser(null)
    setWorkspaces([])
    setSelectedWorkspaceId(null)
    setSandboxes([])
    navigate('/')
  }, [navigate])

  const handlePause = useCallback(async (id: string) => {
    try {
      await pauseSandbox(id)
      setSandboxes((prev) => prev.map((s) => (s.id === id ? { ...s, status: 'pausing' as const } : s)))
    } catch {
      // ignore
    }
  }, [])

  const handleResume = useCallback(async (id: string) => {
    try {
      await resumeSandbox(id)
      setSandboxes((prev) => prev.map((s) => (s.id === id ? { ...s, status: 'resuming' as const } : s)))
    } catch {
      // ignore
    }
  }, [])

  const handleDelete = useCallback(async (id: string) => {
    try {
      await deleteSandbox(id)
      setSandboxes((prev) => prev.filter((s) => s.id !== id))
      navigate(selectedWorkspaceId ? `/w/${selectedWorkspaceId}` : '/')
    } catch {
      // ignore
    }
  }, [navigate, selectedWorkspaceId])

  const handleRenameWorkspace = useCallback((id: string, name: string) => {
    setWorkspaces((prev) => prev.map((w) => (w.id === id ? { ...w, name } : w)))
  }, [])

  const handleRenameSandbox = useCallback((id: string, name: string) => {
    setSandboxes((prev) => prev.map((s) => (s.id === id ? { ...s, name } : s)))
  }, [])

  if (location.pathname === '/oauth2/login') {
    return <LazyRoute><OAuthLoginRoute /></LazyRoute>
  }

  if (authed === null) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <span className="text-[var(--muted-foreground)]">加载中…</span>
      </div>
    )
  }

  if (!authed) {
    if (location.pathname === '/oauth2/consent') {
      const params = new URLSearchParams(location.search)
      const challenge = params.get('consent_challenge')
      if (challenge) {
        sessionStorage.setItem(PENDING_CONSENT_CHALLENGE_KEY, challenge)
      }
    }
    if (location.pathname === '/oauth2/device') {
      sessionStorage.setItem(PENDING_DEVICE_PARAMS_KEY, location.search)
    }
    return (
      <div className="login-screen min-h-screen">
        <Login
          onSuccess={() => {
            setAuthed(true)
            void loadUserWorkspaceState(null)
          }}
        />
      </div>
    )
  }

  const sandboxList = (
    <SandboxList
      selectedWorkspaceId={selectedWorkspaceId}
      sandboxes={sandboxes}
      setSandboxes={setSandboxes}
      onRefreshSandboxes={refreshSandboxes}
      creating={creating}
      setCreating={setCreating}
    />
  )

  const defaultContent = creating ? (
    <div className="flex flex-col items-center justify-center gap-3 h-full">
      <Loader2 size={24} className="animate-spin text-[var(--muted-foreground)]" />
      <span className="text-[var(--muted-foreground)]">正在创建容器…</span>
    </div>
  ) : (
    <div className="flex h-full items-center justify-center p-6 md:p-10">
      <div className="workspace-card workspace-hero-card flex w-full max-w-xl flex-col items-center px-8 py-12 text-center">
        <div className="console-brand-mark mb-5 h-16 w-16">
          <img src="/favicon.svg" alt="AntCode" className="theme-logo theme-logo-light h-full w-full object-contain" />
          <img src="/antcode-police-badge.png" alt="警徽" className="theme-logo theme-logo-police h-full w-full object-contain" />
        </div>
        <div className="text-xl font-semibold tracking-tight text-[var(--foreground)]">请选择或创建一个容器</div>
        <p className="mt-3 max-w-md text-sm leading-7 text-[var(--muted-foreground)]">
          从左侧选择已有容器，或点击左侧的“新建容器”开始创建 AntCode 开发环境。
        </p>
        <div className="mt-6 grid w-full gap-3 text-left sm:grid-cols-3">
          <div className="workspace-soft-panel px-4 py-3">
            <div className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted-foreground)]">开发</div>
            <div className="mt-2 text-sm font-medium text-[var(--foreground)]">统一工作区入口</div>
          </div>
          <div className="workspace-soft-panel px-4 py-3">
            <div className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted-foreground)]">预览</div>
            <div className="mt-2 text-sm font-medium text-[var(--foreground)]">端口联调与页面预览</div>
          </div>
          <div className="workspace-soft-panel px-4 py-3">
            <div className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted-foreground)]">协作</div>
            <div className="mt-2 text-sm font-medium text-[var(--foreground)]">保留容器状态继续使用</div>
          </div>
        </div>
      </div>
    </div>
  )

  const sandboxLayout = (content: ReactNode) => (
    <div className="flex flex-1 min-h-0">
      {sandboxList}
      <div className="flex flex-1 flex-col bg-transparent">
        {content}
      </div>
    </div>
  )

  return (
    <div className="workspace-console flex h-screen flex-col">
      <TopBar
        workspaces={workspaces}
        setWorkspaces={setWorkspaces}
        selectedWorkspaceId={selectedWorkspaceId}
        onSelectWorkspace={handleSelectWorkspace}
        user={user}
        onLogout={handleLogout}
        onShowAccountHome={() => navigate('/account')}
        onShowSkills={() => navigate('/skills')}
        onShowAdmin={user?.role === 'admin' ? () => navigate('/admin') : undefined}
        onShowManageWorkspaces={() => navigate('/workspaces')}
      />
      <Routes>
        <Route path="/account" element={<LazyRoute><AccountHome /></LazyRoute>} />
        <Route path="/skills" element={<LazyRoute><SkillsMarketplace workspaceId={selectedWorkspaceId} /></LazyRoute>} />
        <Route path="/w/:workspaceId" element={sandboxLayout(defaultContent)} />
        <Route
          path="/w/:workspaceId/sandboxes/:sandboxId"
          element={sandboxLayout(
            <SandboxDetailRoute
              sandboxes={sandboxes}
              onPause={handlePause}
              onResume={handleResume}
              onDelete={handleDelete}
              onRename={handleRenameSandbox}
            />,
          )}
        />
        <Route
          path="/workspaces"
          element={
            <ManageWorkspaces
              workspaces={workspaces}
              selectedWorkspaceId={selectedWorkspaceId}
              onSelectWorkspace={handleSelectWorkspace}
              onRenameWorkspace={handleRenameWorkspace}
            />
          }
        />
        <Route path="/admin/*" element={<LazyRoute><AdminPanel /></LazyRoute>} />
        <Route path="/oauth2/consent" element={<LazyRoute><OAuthConsentRoute /></LazyRoute>} />
        <Route path="/oauth2/device" element={<LazyRoute><OAuthDeviceRoute /></LazyRoute>} />
        <Route path="*" element={selectedWorkspaceId ? <Navigate to={`/w/${selectedWorkspaceId}`} replace /> : null} />
      </Routes>
    </div>
  )
}
