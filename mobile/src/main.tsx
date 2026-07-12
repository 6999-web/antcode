import React from 'react'
import { createRoot } from 'react-dom/client'
import {
  BookOpen,
  Bot,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Code2,
  FolderKanban,
  Home,
  LogOut,
  MessageCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
  Trash2,
  User,
  Users,
} from 'lucide-react'
import './styles.css'

type View = 'home' | 'workbench' | 'resources' | 'messages' | 'profile'

type UserInfo = {
  id: string
  email: string
  name?: string | null
  picture?: string | null
  role: string
}

type Workspace = {
  id: string
  name: string
}

type Sandbox = {
  id: string
  workspace_id: string
  name: string
  type: string
  status: string
  opencode_url?: string
  openclaw_url?: string
  claudecode_url?: string
  created_at: string
  last_activity_at: string | null
  multi_agent?: {
    enabled: boolean
    roles: string[]
    max_agents: number
  }
}

type MultiAgentRun = {
  id: string
  status: string
  phase: string
  goal: string
  roles: string[]
  message?: string
  result?: string
  last_error?: string
}

type Skill = {
  id: string
  title?: string
  name?: string
  summary?: string
  status?: string
}

type Memory = {
  id: string
  memory_kind: string
  content_markdown: string
  updated_at: string
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: init?.body ? { 'Content-Type': 'application/json', ...(init.headers || {}) } : init?.headers,
    ...init,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `${res.status} ${res.statusText}`)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

function MobileApp() {
  const [checking, setChecking] = React.useState(true)
  const [authed, setAuthed] = React.useState(false)
  const [user, setUser] = React.useState<UserInfo | null>(null)
  const [workspaces, setWorkspaces] = React.useState<Workspace[]>([])
  const [workspaceId, setWorkspaceId] = React.useState('')
  const [sandboxes, setSandboxes] = React.useState<Sandbox[]>([])
  const [view, setView] = React.useState<View>('home')
  const [notice, setNotice] = React.useState('')

  const load = React.useCallback(async () => {
    const me = await api<UserInfo>('/api/auth/me')
    const ws = await api<Workspace[]>('/api/workspaces')
    setUser(me)
    setWorkspaces(ws)
    const nextWorkspaceId = workspaceId && ws.some((item) => item.id === workspaceId) ? workspaceId : ws[0]?.id || ''
    setWorkspaceId(nextWorkspaceId)
    if (nextWorkspaceId) {
      setSandboxes(await api<Sandbox[]>(`/api/workspaces/${encodeURIComponent(nextWorkspaceId)}/sandboxes`))
    } else {
      setSandboxes([])
    }
  }, [workspaceId])

  React.useEffect(() => {
    api<{ authenticated: boolean }>('/api/auth/check')
      .then(async ({ authenticated }) => {
        setAuthed(authenticated)
        if (authenticated) await load()
      })
      .catch(() => setAuthed(false))
      .finally(() => setChecking(false))
  }, [])

  React.useEffect(() => {
    if (!authed || !workspaceId) return
    api<Sandbox[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/sandboxes`)
      .then(setSandboxes)
      .catch(() => undefined)
  }, [authed, workspaceId])

  async function handleLogin(email: string, password: string) {
    const ok = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    if (!ok.ok) throw new Error('账号或密码不正确')
    setAuthed(true)
    await load()
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' })
    setAuthed(false)
    setUser(null)
    setWorkspaces([])
    setSandboxes([])
    setView('home')
  }

  async function refresh() {
    setNotice('')
    try {
      await load()
      setNotice('数据已刷新')
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '刷新失败')
    }
  }

  if (checking) {
    return <Splash />
  }

  if (!authed) {
    return <LoginScreen onLogin={handleLogin} />
  }

  const runningCount = sandboxes.filter((item) => item.status === 'running').length
  const multiAgentCount = sandboxes.filter((item) => item.multi_agent?.enabled).length

  return (
    <div className="mobile-shell">
      <main className={`mobile-main mobile-main-${view}`}>
        {notice ? <div className="notice-line">{notice}</div> : null}

        {view === 'home' && (
          <HomeView
            user={user}
            workspaces={workspaces}
            workspaceId={workspaceId}
            setWorkspaceId={setWorkspaceId}
            sandboxes={sandboxes}
            runningCount={runningCount}
            multiAgentCount={multiAgentCount}
            setView={setView}
          />
        )}
        {view === 'workbench' && (
          <WorkbenchView
            workspaceId={workspaceId}
            sandboxes={sandboxes}
            setSandboxes={setSandboxes}
            onNotice={setNotice}
          />
        )}
        {view === 'resources' && <ResourcesView user={user} workspaceId={workspaceId} />}
        {view === 'messages' && <MessagesView sandboxes={sandboxes} />}
        {view === 'profile' && <ProfileView user={user} onLogout={handleLogout} />}
      </main>
      <BottomNav view={view} setView={setView} />
    </div>
  )
}

function Splash() {
  return (
    <div className="splash">
      <img src="/antcode-police-badge.png" alt="AntCode" />
      <div>AntCode 正在启动</div>
    </div>
  )
}

function LoginScreen({ onLogin }: { onLogin: (email: string, password: string) => Promise<void> }) {
  const [email, setEmail] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      await onLogin(email.trim(), password)
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-mobile">
      <div className="login-hero-frame">
        <img className="login-hero" src="/antcode-login-hero.png" alt="AntCode 云端智能编程平台" />
      </div>
      <form className="login-card" onSubmit={submit}>
        <div className="login-title">账号登录</div>
        <label>
          <User size={20} />
          <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="请输入用户名/手机号" />
        </label>
        <label>
          <ShieldCheck size={20} />
          <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="请输入密码" />
        </label>
        {error ? <div className="login-error">{error}</div> : null}
        <button className="primary-button" disabled={loading || !email || !password}>
          {loading ? '登录中...' : '登 录'}
        </button>
      </form>
    </div>
  )
}

function HomeView({
  workspaces,
  workspaceId,
  setWorkspaceId,
  sandboxes,
  runningCount,
  multiAgentCount,
  setView,
}: {
  user: UserInfo | null
  workspaces: Workspace[]
  workspaceId: string
  setWorkspaceId: (id: string) => void
  sandboxes: Sandbox[]
  runningCount: number
  multiAgentCount: number
  setView: (view: View) => void
}) {
  return (
    <section className="view-stack">
      <div className="hero-card home-hero-card">
        <img className="home-hero-image" src="/antcode-login-hero.png" alt="AntCode 云端智能编程平台" />
      </div>

      <div className="workspace-select">
        <span>当前工作区</span>
        <select value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)}>
          {workspaces.map((ws) => <option key={ws.id} value={ws.id}>{ws.name}</option>)}
        </select>
      </div>

      <div className="quick-grid">
        <QuickEntry icon={<Code2 />} title="智能编程助手" desc="AI 辅助开发" onClick={() => setView('workbench')} />
        <QuickEntry icon={<Cloud />} title="云端 IDE 环境" desc="在线开发调试" onClick={() => setView('workbench')} />
        <QuickEntry icon={<ShieldCheck />} title="代码安全审计" desc="安全漏洞检测" onClick={() => setView('resources')} />
        <QuickEntry icon={<Users />} title="项目协同开发" desc="多 Agent 协作" onClick={() => setView('workbench')} />
      </div>

      <div className="status-card">
        <div className="section-head">
          <strong>系统运行状态</strong>
          <span><CheckCircle2 size={14} /> 运行正常</span>
        </div>
        <div className="metric-row">
          <Metric value={runningCount} label="运行容器" />
          <Metric value={sandboxes.length} label="容器总数" />
          <Metric value={multiAgentCount} label="协同模式" />
          <Metric value="23ms" label="响应时间" />
        </div>
      </div>
    </section>
  )
}

function WorkbenchView({
  workspaceId,
  sandboxes,
  setSandboxes,
  onNotice,
}: {
  workspaceId: string
  sandboxes: Sandbox[]
  setSandboxes: (items: Sandbox[]) => void
  onNotice: (message: string) => void
}) {
  const [historyOpen, setHistoryOpen] = React.useState(false)
  const [creating, setCreating] = React.useState(false)
  const [autoRefreshing, setAutoRefreshing] = React.useState(false)
  const runningCount = sandboxes.filter((item) => item.status === 'running').length
  const pausedCount = sandboxes.filter((item) => item.status === 'paused').length
  const readyCount = sandboxes.filter((item) => item.opencode_url || item.openclaw_url || item.claudecode_url).length
  const hasPendingSandbox = sandboxes.some((item) => (
    ['creating', 'resuming', 'recovering', 'pausing', 'deleting'].includes(item.status)
    || (item.status === 'running' && !item.opencode_url && !item.openclaw_url && !item.claudecode_url)
  ))
  const recentSandboxes = React.useMemo(
    () => [...sandboxes].sort((a, b) => {
      const aTime = new Date(a.last_activity_at || a.created_at).getTime()
      const bTime = new Date(b.last_activity_at || b.created_at).getTime()
      return bTime - aTime
    }),
    [sandboxes],
  )

  const reload = React.useCallback(async () => {
    if (!workspaceId) return
    setSandboxes(await api<Sandbox[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/sandboxes`))
  }, [workspaceId, setSandboxes])

  React.useEffect(() => {
    if (!workspaceId || !hasPendingSandbox) {
      setAutoRefreshing(false)
      return
    }
    setAutoRefreshing(true)
    const timer = window.setInterval(() => {
      void reload()
    }, 2500)
    return () => window.clearInterval(timer)
  }, [workspaceId, hasPendingSandbox, reload])

  async function refreshUntilReady(targetId: string) {
    setAutoRefreshing(true)
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1500))
      try {
        const latest = await api<Sandbox[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/sandboxes`)
        setSandboxes(latest)
        const target = latest.find((item) => item.id === targetId)
        const hasUrl = Boolean(target?.opencode_url || target?.openclaw_url || target?.claudecode_url)
        if (target && target.status === 'running' && hasUrl) break
        if (target && ['paused', 'degraded', 'offline'].includes(target.status)) break
      } catch {
        break
      }
    }
  }

  async function createSandbox() {
    if (!workspaceId) {
      onNotice('请先创建工作区')
      return
    }
    setCreating(true)
    try {
      const created = await api<Sandbox>(`/api/workspaces/${encodeURIComponent(workspaceId)}/sandboxes`, {
        method: 'POST',
        body: JSON.stringify({
          name: `手机端容器 ${new Date().toLocaleTimeString()}`,
          type: 'opencode',
          metadata: { multi_agent: { enabled: true, source: 'mobile-default' } },
        }),
      })
      await reload()
      void refreshUntilReady(created.id)
      onNotice('容器已创建，默认启用多 Agent 协同配置')
    } catch (err) {
      onNotice(err instanceof Error ? err.message : '创建失败')
    } finally {
      setCreating(false)
    }
  }

  return (
    <section className="view-stack coding-page">
      <div className="coding-mobile-toolbar">
        <button className="history-rail-button" type="button" onClick={() => setHistoryOpen(true)}>
          <BookOpen size={18} />
          <span>历史</span>
        </button>
        {autoRefreshing ? (
          <span className="auto-refresh-pill">
            <RefreshCw size={13} />
            自动刷新中
          </span>
        ) : null}
      </div>
      {historyOpen ? (
        <div className="history-drawer-backdrop" onClick={() => setHistoryOpen(false)}>
          <aside className="history-drawer" onClick={(event) => event.stopPropagation()}>
            <div className="history-drawer-head">
              <strong>历史会话</strong>
              <button type="button" onClick={() => setHistoryOpen(false)}>关闭</button>
            </div>
            <div className="history-drawer-list">
              {recentSandboxes.length === 0 ? (
                <EmptyState title="暂无历史会话" desc="创建容器后，这里会显示最近的编程入口。" />
              ) : recentSandboxes.map((sandbox) => {
                const url = sandbox.opencode_url || sandbox.openclaw_url || sandbox.claudecode_url
                return (
                  <a
                    key={sandbox.id}
                    className="history-drawer-item"
                    href={url || '#'}
                    target={url ? '_blank' : undefined}
                    rel={url ? 'noreferrer' : undefined}
                    aria-disabled={!url}
                  >
                    <strong>{sandbox.name}</strong>
                    <span>{sandbox.status} · {sandbox.type}</span>
                  </a>
                )
              })}
            </div>
          </aside>
        </div>
      ) : null}
      <div className="coding-hero">
        <div>
          <span className="eyebrow">移动编程页面</span>
          <h1>AntCode 编程工作台</h1>
          <p>容器、编程入口和多 Agent 协同集中在这里，手机端不再隐藏关键操作。</p>
        </div>
        <button className="small-button" type="button" onClick={createSandbox} disabled={creating}>
          <Plus size={16} />
          {creating ? '创建中' : '新建'}
        </button>
      </div>

      <div className="coding-summary-grid">
        <Metric value={sandboxes.length} label="全部容器" />
        <Metric value={runningCount} label="运行中" />
        <Metric value={pausedCount} label="已暂停" />
        <Metric value={readyCount} label="可编程" />
      </div>

      <div className="section-head compact-head">
        <strong>容器列表</strong>
        <button className="text-button" type="button" onClick={reload}>
          <RefreshCw size={14} />
          刷新
        </button>
      </div>

      <div className="sandbox-list coding-list">
        {sandboxes.length === 0 ? (
          <EmptyState title="暂无容器" desc="点击新建，系统会创建默认启用多 Agent 配置的 AntCode 容器。" />
        ) : sandboxes.map((sandbox) => (
          <SandboxCard key={sandbox.id} sandbox={sandbox} reload={reload} onNotice={onNotice} />
        ))}
      </div>
    </section>
  )
}

function SandboxCard({ sandbox, reload, onNotice }: { sandbox: Sandbox; reload: () => Promise<void>; onNotice: (message: string) => void }) {
  const [runs, setRuns] = React.useState<MultiAgentRun[]>([])
  const [goal, setGoal] = React.useState('请多个 Agent 并行分析当前项目，给出开发方案和风险点。')
  const [actionPending, setActionPending] = React.useState(false)
  const [deleteOpen, setDeleteOpen] = React.useState(false)
  const devURL = sandbox.opencode_url || sandbox.openclaw_url || sandbox.claudecode_url
  const isRunning = sandbox.status === 'running'
  const statusText = ({
    creating: '创建中',
    running: '运行中',
    degraded: '环境异常',
    pausing: '暂停中',
    paused: '已暂停',
    resuming: '启动中',
    recovering: '恢复中',
    deleting: '删除中',
    offline: '节点离线',
  } as Record<string, string>)[sandbox.status] || sandbox.status

  async function loadRuns() {
    try {
      setRuns(await api<MultiAgentRun[]>(`/api/sandboxes/${sandbox.id}/multi-agent-runs`))
    } catch {
      setRuns([])
    }
  }

  React.useEffect(() => {
    void loadRuns()
  }, [sandbox.id])

  async function startRun() {
    try {
      await api<MultiAgentRun>(`/api/sandboxes/${sandbox.id}/multi-agent-runs`, {
        method: 'POST',
        body: JSON.stringify({ goal, auto_start: true }),
      })
      await loadRuns()
      onNotice('多 Agent 协同任务已启动')
    } catch (err) {
      onNotice(err instanceof Error ? err.message : '多 Agent 启动失败')
    }
  }

  async function postAction(action: 'pause' | 'resume') {
    setActionPending(true)
    try {
      await api(`/api/sandboxes/${sandbox.id}/${action}`, { method: 'POST' })
      await reload()
      onNotice(action === 'pause' ? '暂停请求已提交' : '启动请求已提交')
    } catch (err) {
      onNotice(err instanceof Error ? err.message : '操作失败')
    } finally {
      setActionPending(false)
    }
  }

  async function deleteSandbox() {
    setActionPending(true)
    try {
      await api(`/api/sandboxes/${sandbox.id}`, { method: 'DELETE' })
      setDeleteOpen(false)
      await reload()
      onNotice(`已删除容器“${sandbox.name}”`)
    } catch (err) {
      onNotice(err instanceof Error ? err.message : '删除失败')
    } finally {
      setActionPending(false)
    }
  }

  return (
    <article className="sandbox-card coding-card">
      <div className="sandbox-title coding-card-head">
        <div>
          <strong>{sandbox.name}</strong>
          <span>AntCode · {statusText}</span>
        </div>
        <span className={isRunning ? 'status-pill ok' : 'status-pill'}>{statusText}</span>
      </div>

      <div className="coding-meta-row">
        <span>类型：{sandbox.type}</span>
        <span>协同：{sandbox.multi_agent?.enabled ? '已配置' : '可启动'}</span>
      </div>

      <div className="sandbox-actions coding-actions-grid">
        {isRunning && devURL ? (
          <a className="primary-mini" href={devURL} target="_blank" rel="noreferrer">
            <TerminalSquare size={15} />
            进入编程
          </a>
        ) : (
          <button className="primary-mini" disabled>
            <TerminalSquare size={15} />
            等待地址
          </button>
        )}
        {sandbox.status === 'running' ? (
          <button type="button" disabled={actionPending} onClick={() => postAction('pause')}>暂停容器</button>
        ) : sandbox.status === 'paused' ? (
          <button type="button" disabled={actionPending} onClick={() => postAction('resume')}>启动容器</button>
        ) : (
          <button type="button" disabled>{statusText}</button>
        )}
      </div>

      <button
        className="delete-sandbox-button"
        type="button"
        disabled={actionPending || sandbox.status === 'deleting'}
        onClick={() => setDeleteOpen(true)}
      >
        <Trash2 size={15} />
        删除容器
      </button>

      <div className="agent-box coding-agent-panel">
        <div className="agent-head">
          <span><Bot size={15} /> 多 Agent 协同</span>
          <button type="button" onClick={startRun} disabled={!isRunning}>开始协同</button>
        </div>
        {!isRunning ? <div className="agent-hint">容器启动后即可在手机端发起多 Agent 并行协同。</div> : null}
        <textarea value={goal} onChange={(e) => setGoal(e.target.value)} />
        <div className="run-list">
          {runs.length === 0 ? (
            <div>
              <span>暂无协同记录</span>
              <small>启动后会显示 Planner、Coder、Reviewer、Tester 等阶段。</small>
            </div>
          ) : runs.slice(0, 3).map((run) => (
              <div key={run.id}>
                <span>{run.phase || run.status}</span>
                <small>{run.goal}</small>
              </div>
            ))}
        </div>
      </div>

      {deleteOpen ? (
        <div className="confirm-backdrop" onClick={() => !actionPending && setDeleteOpen(false)}>
          <div className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby={`delete-${sandbox.id}`} onClick={(event) => event.stopPropagation()}>
            <strong id={`delete-${sandbox.id}`}>删除容器</strong>
            <p>确定删除“{sandbox.name}”吗？容器及其运行环境将被移除，此操作无法撤销。</p>
            <div className="confirm-actions">
              <button type="button" disabled={actionPending} onClick={() => setDeleteOpen(false)}>取消</button>
              <button className="danger-button" type="button" disabled={actionPending} onClick={deleteSandbox}>
                {actionPending ? '删除中...' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </article>
  )
}

function ResourcesView({ user, workspaceId }: { user: UserInfo | null; workspaceId: string }) {
  const [skills, setSkills] = React.useState<Skill[]>([])
  const [memories, setMemories] = React.useState<Memory[]>([])

  React.useEffect(() => {
    api<Skill[]>(`/api/skills/enabled?workspace_id=${encodeURIComponent(workspaceId)}&limit=20`).then(setSkills).catch(() => setSkills([]))
    if (user?.role === 'admin') {
      api<Memory[]>('/api/admin/student-memories?limit=10').then(setMemories).catch(() => setMemories([]))
    }
  }, [user?.role, workspaceId])

  return (
    <section className="view-stack">
      <div className="section-head">
        <strong>资源中心</strong>
        <span>Skills / Memory</span>
      </div>
      <div className="panel-list">
        <InfoPanel icon={<Sparkles />} title="已启用 Skills" count={skills.length}>
          {skills.slice(0, 4).map((skill) => (
            <p key={skill.id}>{skill.title || skill.name || skill.id}</p>
          ))}
        </InfoPanel>
        <InfoPanel icon={<BookOpen />} title="长期 Memory" count={memories.length}>
          {memories.slice(0, 3).map((memory) => (
            <p key={memory.id}>{memory.memory_kind} · {new Date(memory.updated_at).toLocaleDateString()}</p>
          ))}
          {user?.role !== 'admin' ? <p>管理员可在管理端查看长期记忆沉淀。</p> : null}
        </InfoPanel>
      </div>
    </section>
  )
}

function MessagesView({ sandboxes }: { sandboxes: Sandbox[] }) {
  return (
    <section className="view-stack">
      <div className="section-head">
        <strong>消息</strong>
        <span>平台动态</span>
      </div>
      <div className="news-card">
        <Badge label="系统" />
        <div>
          <strong>移动端已接入 AntCode 后端</strong>
          <p>可在手机端管理容器、进入编程页面并启动多 Agent 协同。</p>
        </div>
      </div>
      <div className="news-card">
        <Badge label="协同" />
        <div>
          <strong>{sandboxes.length} 个容器可用于项目协同</strong>
          <p>运行中的容器可以直接发起多 Agent 并行任务。</p>
        </div>
      </div>
    </section>
  )
}

function ProfileView({ user, onLogout }: { user: UserInfo | null; onLogout: () => void }) {
  return (
    <section className="view-stack">
      <div className="profile-card">
        <img src={user?.picture || '/antcode-police-badge.png'} alt="用户" />
        <strong>{user?.name || user?.email}</strong>
        <span>{user?.role === 'admin' ? '管理员' : '使用者'}</span>
      </div>
      <div className="menu-list">
        <MenuItem icon={<ShieldCheck />} title="安全可控" desc="公安内网部署，保留短期会话和长期能力沉淀" />
        <MenuItem icon={<Sparkles />} title="Skill 沉淀" desc="完成开发后自动分析是否值得沉淀为个人能力" />
        <MenuItem icon={<Bot />} title="多 Agent 协同" desc="总控 Agent 调度多个角色并行分析和执行" />
      </div>
      <button className="logout-button" onClick={onLogout}>
        <LogOut size={18} />
        退出登录
      </button>
    </section>
  )
}

function QuickEntry({ icon, title, desc, onClick }: { icon: React.ReactNode; title: string; desc: string; onClick: () => void }) {
  return (
    <button className="quick-entry" type="button" onClick={onClick}>
      {icon}
      <strong>{title}</strong>
      <span>{desc}</span>
    </button>
  )
}

function Metric({ value, label }: { value: string | number; label: string }) {
  return (
    <div>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  )
}

function InfoPanel({ icon, title, count, children }: { icon: React.ReactNode; title: string; count: number; children: React.ReactNode }) {
  return (
    <article className="info-panel">
      <div className="section-head">
        <strong>{icon}{title}</strong>
        <span>{count}</span>
      </div>
      <div className="info-content">{children}</div>
    </article>
  )
}

function EmptyState({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="empty-state">
      <Cloud size={34} />
      <strong>{title}</strong>
      <span>{desc}</span>
    </div>
  )
}

function Badge({ label }: { label: string }) {
  return <span className="badge">{label}</span>
}

function MenuItem({ icon, title, desc }: { icon: React.ReactNode; title: string; desc: string }) {
  return (
    <div className="menu-item">
      {icon}
      <div>
        <strong>{title}</strong>
        <span>{desc}</span>
      </div>
      <ChevronRight size={16} />
    </div>
  )
}

function BottomNav({ view, setView }: { view: View; setView: (view: View) => void }) {
  const items: Array<{ view: View; label: string; icon: React.ReactNode }> = [
    { view: 'home', label: '首页', icon: <Home /> },
    { view: 'workbench', label: '编程', icon: <Code2 /> },
    { view: 'resources', label: '资源中心', icon: <FolderKanban /> },
    { view: 'messages', label: '消息', icon: <MessageCircle /> },
    { view: 'profile', label: '我的', icon: <User /> },
  ]
  return (
    <nav className="bottom-nav">
      {items.map((item) => (
        <button key={item.view} className={view === item.view ? 'active' : ''} onClick={() => setView(item.view)}>
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </nav>
  )
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MobileApp />
  </React.StrictMode>,
)
