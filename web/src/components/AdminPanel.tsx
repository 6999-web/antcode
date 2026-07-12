import { useState, useEffect, useMemo, useCallback, useDeferredValue, type ReactNode } from 'react'
import { Routes, Route, Navigate, useNavigate, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, Loader2, Users, Box, Container, Settings, ChevronRight, ChevronDown, Brain, UserPlus, KeyRound, BookOpen, AlertTriangle, Server, RefreshCw, Wifi, WifiOff, Trash2, Upload, Plus, Play, BarChart3, Activity, Search } from 'lucide-react'
import {
  type AdminUser,
  type AdminWorkspace,
  type AdminSandbox,
  type AdminSandboxNode,
  type AdminSandboxNodeHealth,
  type AdminSystemRelease,
  type AdminNodeUpdateJob,
  type AdminBatchImportSandboxNodesResult,
  type AdminCreateSandboxNodeInput,
  type AdminUpdateSandboxNodeInput,
  type QuotaDefaults,
  type LLMModel,
  type LLMModelType,
  type LLMThinkingField,
  type LLMSource,
  type WorkspaceLLMConfig,
  type UserQuotaResponse,
  type WorkspaceQuotaResponse,
  type LLMQuotaResponse,
  type AdminGeneratedUser,
  adminListUsers,
  adminListWorkspaces,
  adminListSandboxes,
  adminListSandboxNodes,
  adminCreateSandboxNode,
  adminBatchImportSandboxNodes,
  adminUpdateSandboxNode,
  adminDeleteSandboxNode,
  adminUpdateSandboxNodeStatus,
  adminUpdateSandboxNodeCapacity,
  adminCheckSandboxNodeHealth,
  adminRollbackSandboxNode,
  adminListSystemReleases,
  adminUploadSystemRelease,
  adminDeleteSystemRelease,
  adminCreateNodeUpdateJob,
  adminListNodeUpdateJobs,
  adminGetNodeUpdateJob,
  adminDeleteNodeUpdateJob,
  adminPauseNodeUpdateJob,
  adminResumeNodeUpdateJob,
  adminCreateUser,
  adminBatchGenerateUsers,
  adminResetUserPassword,
  adminDeleteUser,
  adminUpdateUserRole,
  adminUpdateUserStatus,
  adminGetQuotaDefaults,
  adminSetQuotaDefaults,
  adminGetPlatformLLMConfig,
  adminSetPlatformLLMConfig,
  adminTestPlatformLLMConfigSource,
  adminDeletePlatformLLMConfig,
  adminGetUserQuota,
  adminSetUserQuota,
  adminDeleteUserQuota,
  adminGetWorkspaceQuota,
  adminSetWorkspaceQuota,
  adminDeleteWorkspaceQuota,
  adminGetWorkspaceLLMQuota,
  adminSetWorkspaceLLMQuota,
  adminDeleteWorkspaceLLMQuota,
} from '../lib/api'
import { copyText } from '../lib/compat'
import { useBackdropClose } from '../lib/modal'
import { AdminKnowledgePanelCN } from './AdminKnowledgePanelCN'
import { AdminActivityLogsPanel, AdminAuditLogsPanel, AdminSecurityAuditPanel, AdminSecurityEventsPanel } from './AdminGovernancePanel'
import { AdminGlobalSkillsPanel } from './AdminGlobalSkillsPanel'

const tabs = [
  { path: 'dashboard', label: '数据看板', icon: BarChart3 },
  { path: 'users', label: '用户账号', icon: Users },
  { path: 'workspaces', label: '工作区', icon: Box },
  { path: 'sandboxes', label: '容器', icon: Container },
  { path: 'nodes', label: '节点', icon: Server },
  { path: 'updates', label: '系统更新', icon: RefreshCw },
  { path: 'knowledge', label: '知识中心', icon: Brain },
  { path: 'settings', label: '系统设置', icon: Settings },
] as const

function AdminPageIntro({
  icon,
  title,
  description,
  actions,
}: {
  icon: ReactNode
  title: string
  description: string
  actions?: ReactNode
}) {
  return (
    <div className="admin-page-hero">
      <div className="admin-page-hero-copy">
        <div className="admin-page-hero-icon">{icon}</div>
        <div>
          <h1 className="admin-page-hero-title">{title}</h1>
          <p className="admin-page-hero-subtitle">{description}</p>
        </div>
      </div>
      {actions ? <div className="flex flex-wrap gap-3">{actions}</div> : null}
    </div>
  )
}

export function AdminPanel() {
  const navigate = useNavigate()
  const location = useLocation()

  const activeTab = tabs.find((t) => location.pathname.startsWith(`/admin/${t.path}`))?.path ?? 'dashboard'

  return (
    <div className="admin-console admin-layout h-full w-full">
      {/* Sidebar */}
      <div className="admin-sidebar flex w-52 shrink-0 flex-col">
        <div className="mx-3 mt-4 mb-2 flex flex-col items-center rounded-xl border border-[var(--border)] bg-[var(--admin-surface)]/60 px-3 py-4 text-center">
          <img className="admin-sidebar-badge theme-logo theme-logo-light h-16 w-16 object-contain" src="/favicon.svg" alt="AntCode" />
          <img className="admin-sidebar-badge theme-logo theme-logo-police h-16 w-16 object-contain" src="/antcode-police-badge.png" alt="警徽" />
          <div className="mt-3 text-base font-semibold text-[var(--foreground)]">antcode</div>
          <div className="mt-1 text-[11px] leading-4 text-[var(--muted-foreground)]">广西公安内网AI智能编程平台</div>
        </div>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="mx-3 mb-3 flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--admin-accent-muted)] hover:text-[var(--foreground)]"
        >
          <ArrowLeft size={16} />
          返回工作区
        </button>
        <nav className="flex flex-col gap-1 px-3">
          {tabs.map((t) => (
            <button
              type="button"
              key={t.path}
              onClick={() => navigate(`/admin/${t.path}`)}
              className={`admin-sidebar-item ${activeTab === t.path ? 'admin-sidebar-item-active' : ''}`}
            >
              <t.icon size={16} />
              {t.label}
            </button>
          ))}
        </nav>
        <div className="mx-3 mt-5 border-t border-[var(--border)] pt-4">
          <button
            type="button"
            onClick={() => navigate('/admin/skill-sources')}
            className={`admin-sidebar-item mb-1 ${location.pathname.startsWith('/admin/skill-sources') ? 'admin-sidebar-item-active' : ''}`}
          >
            <BookOpen size={16} />
            全局 Skills
          </button>
          <button
            type="button"
            onClick={() => navigate('/admin/security-audit')}
            className={`admin-sidebar-item ${location.pathname.startsWith('/admin/security-audit') ? 'admin-sidebar-item-active' : ''}`}
          >
            <AlertTriangle size={16} />
            安全审计
          </button>
        </div>
      </div>

      {/* Content */}
      <div className={`admin-content flex-1 ${activeTab === 'dashboard' ? 'overflow-hidden px-4 py-4' : 'overflow-auto px-7 py-6'}`}>
        <div className="admin-content-inner">
          <Routes>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<DashboardTab />} />
            <Route path="users" element={<UsersTab />} />
            <Route path="workspaces" element={<WorkspacesTab />} />
            <Route path="workspaces/:workspaceId/sandboxes" element={<WorkspaceSandboxesTab />} />
            <Route path="sandboxes" element={<SandboxesTab />} />
            <Route path="nodes" element={<SandboxNodesTab />} />
            <Route path="updates" element={<SystemUpdatesTab />} />
            <Route path="knowledge" element={<AdminKnowledgePanelCN />} />
            <Route path="skill-sources" element={<AdminGlobalSkillsPanel />} />
            <Route path="audit" element={<AdminAuditLogsPanel />} />
            <Route path="activity" element={<AdminActivityLogsPanel />} />
            <Route path="security-events" element={<AdminSecurityEventsPanel />} />
            <Route path="security-audit" element={<AdminSecurityAuditPanel />} />
            <Route path="settings" element={<SettingsTab />} />
            <Route path="*" element={<Navigate to="dashboard" replace />} />
          </Routes>
        </div>
      </div>
    </div>
  )
}

function DashboardTab() {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [workspaces, setWorkspaces] = useState<AdminWorkspace[]>([])
  const [sandboxes, setSandboxes] = useState<AdminSandbox[]>([])
  const [nodes, setNodes] = useState<AdminSandboxNode[]>([])
  const [jobs, setJobs] = useState<AdminNodeUpdateJob[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    const [nextUsers, nextWorkspaces, nextSandboxes, nextNodes, nextJobs] = await Promise.all([
      adminListUsers(),
      adminListWorkspaces(),
      adminListSandboxes(),
      adminListSandboxNodes(),
      adminListNodeUpdateJobs().catch(() => [] as AdminNodeUpdateJob[]),
    ])
    setUsers(nextUsers)
    setWorkspaces(nextWorkspaces)
    setSandboxes(nextSandboxes)
    setNodes(nextNodes)
    setJobs(nextJobs)
  }, [])

  useEffect(() => {
    load().catch(() => setError('数据看板加载失败，请刷新后重试。')).finally(() => setLoading(false))
  }, [load])

  const dashboard = useMemo(() => {
    const now = Date.now()
    const dayMs = 24 * 60 * 60 * 1000
    const sandboxStatus = sandboxes.reduce<Record<string, number>>((acc, sandbox) => {
      acc[sandbox.status] = (acc[sandbox.status] || 0) + 1
      return acc
    }, {})
    const staleNodes = nodes.filter((node) => node.heartbeat_stale)
    const onlineNodes = nodes.filter((node) => node.status === 'online' && !node.heartbeat_stale)
    const schedulableNodes = nodes.filter((node) => node.schedulable)
    const newUsers7d = users.filter((user) => {
      const createdAt = new Date(user.created_at).getTime()
      return Number.isFinite(createdAt) && now - createdAt <= 7 * dayMs
    })
    const quietRunningSandboxes = sandboxes.filter((sandbox) => {
      if (sandbox.status !== 'running') return false
      if (!sandbox.last_activity_at) return true
      const lastActivity = new Date(sandbox.last_activity_at).getTime()
      return Number.isFinite(lastActivity) && now - lastActivity >= 60 * 60 * 1000
    })
    const quotaTightWorkspaces = workspaces.filter((workspace) => {
      if (!workspace.max_sandboxes || workspace.max_sandboxes <= 0) return false
      return workspace.sandbox_count >= workspace.max_sandboxes
    })
    const failedJobs = jobs.filter((job) => job.status === 'failed')
    const activeJobs = jobs.filter((job) => ['pending', 'running', 'paused'].includes(job.status))
    const totalCPU = nodes.reduce((sum, node) => sum + (node.capacity_cpu || 0), 0)
    const usedCPU = nodes.reduce((sum, node) => sum + (node.used_cpu || 0), 0)
    const totalMemory = nodes.reduce((sum, node) => sum + (node.capacity_memory || 0), 0)
    const usedMemory = nodes.reduce((sum, node) => sum + (node.used_memory || 0), 0)
    const healthIssues = [
      ...staleNodes.map((node) => ({
        key: `node-${node.id}`,
        title: `节点心跳异常：${node.name || node.id}`,
        detail: typeof node.heartbeat_age_seconds === 'number' ? `${node.heartbeat_age_seconds}s 未心跳` : '没有心跳记录',
        tone: 'warn' as const,
      })),
      ...nodes.filter((node) => node.status !== 'online').map((node) => ({
        key: `node-status-${node.id}`,
        title: `节点非在线：${node.name || node.id}`,
        detail: `当前状态 ${node.status}`,
        tone: 'warn' as const,
      })),
      ...failedJobs.slice(0, 3).map((job) => ({
        key: `job-${job.id}`,
        title: '系统更新任务失败',
        detail: job.last_error || `任务 ${job.id}`,
        tone: 'danger' as const,
      })),
      ...quietRunningSandboxes.slice(0, 5).map((sandbox) => ({
        key: `quiet-${sandbox.id}`,
        title: `运行中但长时间无活动：${sandbox.name}`,
        detail: sandbox.last_activity_at ? `最近活动 ${new Date(sandbox.last_activity_at).toLocaleString()}` : '没有活动记录',
        tone: 'normal' as const,
      })),
    ]
    const topWorkspaces = [...workspaces].sort((a, b) => b.sandbox_count - a.sandbox_count).slice(0, 6)
    const warningsCount = staleNodes.length + quotaTightWorkspaces.length + failedJobs.length
    return {
      sandboxStatus,
      runningSandboxes: sandboxStatus.running || 0,
      staleNodes,
      onlineNodes,
      schedulableNodes,
      newUsers7d,
      quietRunningSandboxes,
      quotaTightWorkspaces,
      failedJobs,
      activeJobs,
      totalCPU,
      usedCPU,
      totalMemory,
      usedMemory,
      healthIssues,
      topWorkspaces,
      warningsCount,
    }
  }, [jobs, nodes, sandboxes, users, workspaces])

  if (loading) return <LoadingSpinner />

  const cpuPercent = dashboard.totalCPU > 0 ? Math.min(100, Math.round((dashboard.usedCPU / dashboard.totalCPU) * 100)) : 0
  const memoryPercent = dashboard.totalMemory > 0 ? Math.min(100, Math.round((dashboard.usedMemory / dashboard.totalMemory) * 100)) : 0
  return (
    <div className="admin-screen-dashboard">
      {error && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
          {error}
        </div>
      )}

      <div className="admin-dashboard-metrics">
        <DashboardMetric title="用户总数" value={users.length} detail={`近 7 天新增 ${dashboard.newUsers7d.length} 个`} icon={<Users size={20} />} />
        <DashboardMetric title="工作区" value={workspaces.length} detail={`${dashboard.quotaTightWorkspaces.length} 个达到容器上限`} icon={<Box size={20} />} tone={dashboard.quotaTightWorkspaces.length ? 'warn' : 'normal'} />
        <DashboardMetric title="运行中容器" value={dashboard.runningSandboxes} detail={`全部容器 ${sandboxes.length} 个`} icon={<Container size={20} />} />
        <DashboardMetric title="在线节点" value={`${dashboard.onlineNodes.length}/${nodes.length}`} detail={`${dashboard.schedulableNodes.length} 个可调度`} icon={<Server size={20} />} tone={dashboard.staleNodes.length ? 'warn' : 'normal'} />
      </div>

      <div className="admin-dashboard-main-grid">
        <section className="admin-dashboard-column">
          <div className="admin-dashboard-panel">
            <PanelTitle icon={<Activity size={16} />} title="资源与状态" meta="实时列表聚合" />
            <div className="space-y-4">
              <ResourceUsage label="CPU 使用率" used={dashboard.usedCPU} total={dashboard.totalCPU} formatter={formatCPU} />
              <ResourceUsage label="内存使用率" used={dashboard.usedMemory} total={dashboard.totalMemory} formatter={formatBytes} />
            </div>
          </div>

          <div className="admin-dashboard-panel">
            <PanelTitle icon={<Container size={16} />} title="容器状态" />
            <div className="flex items-center gap-5">
              <DashboardGauge value={sandboxes.length} percent={sandboxes.length > 0 ? Math.round((dashboard.runningSandboxes / sandboxes.length) * 100) : 0} />
              <StatusBreakdown title="状态分布" items={dashboard.sandboxStatus} />
            </div>
          </div>

          <div className="admin-dashboard-panel">
            <PanelTitle icon={<RefreshCw size={16} />} title="系统更新任务" meta="近 7 天" />
            <div className="grid grid-cols-3 gap-3 text-center">
              <MiniStat label="活跃" value={dashboard.activeJobs.length} />
              <MiniStat label="失败" value={dashboard.failedJobs.length} tone={dashboard.failedJobs.length ? 'danger' : 'normal'} />
              <MiniStat label="总数" value={jobs.length} />
            </div>
          </div>
        </section>

        <section className="admin-dashboard-map-panel">
          <div className="admin-dashboard-map-wrap">
            <img src="/admin-resource-map.png" alt="实时资源分布" className="admin-dashboard-map" />
          </div>
        </section>

        <section className="admin-dashboard-column">
          <div className="admin-dashboard-panel">
            <PanelTitle icon={<AlertTriangle size={16} />} title="待处理事项" />
            <DashboardIssueList issues={dashboard.healthIssues.slice(0, 4)} />
          </div>

          <div className="admin-dashboard-panel">
            <PanelTitle icon={<Server size={16} />} title="集群资源概览" />
            <div className="grid grid-cols-2 gap-4">
              <DashboardGauge value={`${cpuPercent}%`} percent={cpuPercent} label="CPU 使用率" />
              <DashboardGauge value={`${memoryPercent}%`} percent={memoryPercent} label="内存使用率" />
            </div>
            <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[var(--border)] pt-4 text-center">
              <MiniMetric label="CPU 总数" value={formatCPU(dashboard.totalCPU)} />
              <MiniMetric label="内存总数" value={formatBytes(dashboard.totalMemory)} />
            </div>
          </div>

          <div className="admin-dashboard-panel">
            <PanelTitle icon={<Box size={16} />} title="工作区容器排行" />
            <WorkspaceRankList workspaces={dashboard.topWorkspaces} />
          </div>
        </section>
      </div>
    </div>
  )
}

function DashboardMetric({
  title,
  value,
  detail,
  icon,
  tone = 'normal',
}: {
  title: string
  value: string | number
  detail: string
  icon: ReactNode
  tone?: 'normal' | 'warn' | 'danger'
}) {
  const toneClass = tone === 'danger' ? 'text-red-500' : tone === 'warn' ? 'text-yellow-500' : 'text-[var(--foreground)]'
  const borderTone = tone === 'danger' ? 'border-red-500/30' : tone === 'warn' ? 'border-yellow-500/30' : 'border-[var(--border)]'
  return (
    <div className={`admin-stat-tile admin-dashboard-stat border ${borderTone} p-2.5`}>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-[var(--muted-foreground)]">{title}</span>
        <span className="admin-dashboard-stat-icon text-[var(--muted-foreground)]">{icon}</span>
      </div>
      <div className={`mt-2 text-xl font-semibold ${toneClass}`}>{value}</div>
      <div className="mt-1 text-xs text-[var(--muted-foreground)]">{detail}</div>
    </div>
  )
}

function PanelTitle({ icon, title, meta }: { icon: ReactNode; title: string; meta?: string }) {
  return (
    <div className="admin-dashboard-panel-title">
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-[var(--admin-accent-strong)]">{icon}</span>
        <h2 className="truncate text-sm font-semibold text-[var(--foreground)]">{title}</h2>
      </div>
      {meta ? <span className="shrink-0 text-xs text-[var(--muted-foreground)]">{meta}</span> : null}
    </div>
  )
}

function DashboardGauge({ value, percent, label }: { value: string | number; percent: number; label?: string }) {
  const safePercent = Math.max(0, Math.min(100, percent))
  return (
    <div className="flex flex-col items-center justify-center gap-2">
      <div
        className="admin-dashboard-gauge-ring"
        style={{ background: `conic-gradient(var(--admin-accent) ${safePercent * 3.6}deg, rgba(61, 173, 255, .18) 0deg)` }}
      >
        <div className="admin-dashboard-gauge-core">
          <span>{value}</span>
        </div>
      </div>
      {label ? <div className="text-xs text-[var(--muted-foreground)]">{label}</div> : null}
    </div>
  )
}

function DashboardIssueList({
  issues,
}: {
  issues: Array<{ key: string; title: string; detail: string; tone: 'warn' | 'danger' | 'normal' }>
}) {
  if (issues.length === 0) {
    return <div className="py-8 text-center text-sm text-[var(--muted-foreground)]">暂无明显异常。</div>
  }
  return (
    <div className="space-y-3">
      {issues.map((issue) => (
        <div key={issue.key} className="admin-dashboard-list-row">
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${issue.tone === 'danger' ? 'bg-red-500' : issue.tone === 'warn' ? 'bg-yellow-400' : 'bg-emerald-400'}`} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold text-[var(--foreground)]">{issue.title}</div>
            <div className="mt-1 line-clamp-2 text-xs text-[var(--muted-foreground)]">{issue.detail}</div>
          </div>
        </div>
      ))}
    </div>
  )
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-lg font-semibold text-[var(--foreground)]">{value}</div>
      <div className="mt-1 text-xs text-[var(--muted-foreground)]">{label}</div>
    </div>
  )
}

function WorkspaceRankList({ workspaces }: { workspaces: AdminWorkspace[] }) {
  if (workspaces.length === 0) {
    return <div className="py-8 text-center text-sm text-[var(--muted-foreground)]">暂无工作区。</div>
  }
  return (
    <div className="space-y-3">
      {workspaces.slice(0, 3).map((workspace, index) => {
        const max = workspace.max_sandboxes > 0 ? workspace.max_sandboxes : Math.max(workspace.sandbox_count, 1)
        const percent = Math.min(100, Math.round((workspace.sandbox_count / max) * 100))
        return (
          <div key={workspace.id} className="admin-dashboard-rank-row">
            <div className="admin-dashboard-rank-index">{index + 1}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-[var(--foreground)]">{workspace.name}</div>
              <div className="mt-1 text-xs text-[var(--muted-foreground)]">
                {workspace.sandbox_count} 个容器{workspace.max_sandboxes > 0 ? ` / 上限 ${workspace.max_sandboxes}` : ''}
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--secondary)]">
                <div className="h-full rounded-full bg-[var(--admin-accent)]" style={{ width: `${percent}%` }} />
              </div>
            </div>
            <div className="text-xs font-semibold text-[var(--muted-foreground)]">{percent}%</div>
          </div>
        )
      })}
    </div>
  )
}

function ResourceUsage({
  label,
  used,
  total,
  formatter,
}: {
  label: string
  used: number
  total: number
  formatter: (value?: number) => string
}) {
  const percent = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0
  const barClass = percent >= 90 ? 'bg-red-500' : percent >= 75 ? 'bg-yellow-500' : 'bg-[var(--foreground)]'
  return (
    <div className="admin-dashboard-resource-row">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium text-[var(--foreground)]">{label}</span>
        <span className="text-xs text-[var(--muted-foreground)]">{percent}%</span>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--secondary)]">
        <div className={`h-full rounded-full ${barClass}`} style={{ width: `${percent}%` }} />
      </div>
      <div className="mt-2 text-xs text-[var(--muted-foreground)]">
        {formatter(used)} / {formatter(total)}
      </div>
    </div>
  )
}

function StatusBreakdown({ title, items }: { title: string; items: Record<string, number> }) {
  const entries = Object.entries(items).sort((a, b) => b[1] - a[1])
  return (
    <div className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--background)] p-3">
      <div className="text-xs text-[var(--muted-foreground)]">{title}</div>
      <div className="mt-3 flex flex-wrap gap-2">
        {entries.length === 0 ? (
          <span className="text-sm text-[var(--muted-foreground)]">暂无数据</span>
        ) : (
          entries.map(([status, count]) => (
            <span key={status} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-2 py-1 text-xs text-[var(--foreground)]">
              {statusLabel(status)}
              <span className="text-[var(--muted-foreground)]">{count}</span>
            </span>
          ))
        )}
      </div>
    </div>
  )
}

function MiniStat({ label, value, tone = 'normal' }: { label: string; value: number; tone?: 'normal' | 'danger' }) {
  return (
    <div>
      <div className={tone === 'danger' ? 'text-lg font-semibold text-red-500' : 'text-lg font-semibold text-[var(--foreground)]'}>
        {value}
      </div>
      <div className="text-xs text-[var(--muted-foreground)]">{label}</div>
    </div>
  )
}

function statusLabel(status: string) {
  const labels: Record<string, string> = {
    creating: '创建中',
    running: '运行中',
    pausing: '暂停中',
    paused: '已暂停',
    resuming: '恢复中',
    offline: '离线',
  }
  return labels[status] || status
}

function UsersTab() {
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreateUser, setShowCreateUser] = useState(false)
  const [showBatchGenerate, setShowBatchGenerate] = useState(false)
  const [passwordUser, setPasswordUser] = useState<AdminUser | null>(null)
  const [deleteUser, setDeleteUser] = useState<AdminUser | null>(null)
  const [generatedUsers, setGeneratedUsers] = useState<AdminGeneratedUser[]>([])

  useEffect(() => {
    adminListUsers().then(setUsers).catch(() => {}).finally(() => setLoading(false))
  }, [])

  const handleRoleChange = async (userId: string, newRole: string) => {
    try {
      await adminUpdateUserRole(userId, newRole)
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u)))
    } catch {
      // ignore
    }
  }

  const handleStatusChange = async (userId: string, status: string) => {
    try {
      await adminUpdateUserStatus(userId, status)
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, status: status as AdminUser['status'] } : u)))
    } catch {
      // ignore
    }
  }

  const handleCreateUser = async (payload: { email: string; password: string; name?: string; role?: string }) => {
    const created = await adminCreateUser(payload)
    setUsers((prev) => [...prev, created])
  }

  const handleBatchGenerate = async (payload: { count: number; prefix?: string; domain?: string; role?: string }) => {
    const result = await adminBatchGenerateUsers(payload)
    setUsers((prev) => [...prev, ...result.users])
    setGeneratedUsers(result.users)
  }

  const handleResetPassword = async (userId: string, password: string) => {
    await adminResetUserPassword(userId, password)
  }

  const handleDeleteUser = async (userId: string) => {
    await adminDeleteUser(userId)
    setUsers((prev) => prev.filter((u) => u.id !== userId))
  }

  if (loading) return <LoadingSpinner />
  return (
    <>
      <AdminPageIntro
        icon={<Users size={28} />}
        title="用户账号"
        description="创建登录账号、批量生成用户、调整角色，并重置密码。"
        actions={
          <>
          <button
            onClick={() => setShowBatchGenerate(true)}
            className="admin-action-button"
          >
            <Users size={15} />
            批量生成用户
          </button>
          <button
            onClick={() => setShowCreateUser(true)}
            className="admin-action-button admin-action-button-primary"
          >
            <UserPlus size={15} />
            新建用户
          </button>
          </>
        }
      />
      {generatedUsers.length > 0 && (
        <GeneratedUsersPanel users={generatedUsers} onClose={() => setGeneratedUsers([])} />
      )}
      <UsersTable
        users={users}
        onRoleChange={handleRoleChange}
        onStatusChange={handleStatusChange}
        onResetPassword={setPasswordUser}
        onDeleteUser={setDeleteUser}
      />
      {showCreateUser && (
        <CreateUserModal
          onClose={() => setShowCreateUser(false)}
          onCreate={async (payload) => {
            await handleCreateUser(payload)
            setShowCreateUser(false)
          }}
        />
      )}
      {showBatchGenerate && (
        <BatchGenerateUsersModal
          onClose={() => setShowBatchGenerate(false)}
          onGenerate={async (payload) => {
            await handleBatchGenerate(payload)
            setShowBatchGenerate(false)
          }}
        />
      )}
      {passwordUser && (
        <ResetPasswordModal
          user={passwordUser}
          onClose={() => setPasswordUser(null)}
          onConfirm={async (password) => {
            await handleResetPassword(passwordUser.id, password)
            setPasswordUser(null)
          }}
        />
      )}
      {deleteUser && (
        <DeleteUserModal
          user={deleteUser}
          onClose={() => setDeleteUser(null)}
          onConfirm={async () => {
            await handleDeleteUser(deleteUser.id)
            setDeleteUser(null)
          }}
        />
      )}
    </>
  )
}

function WorkspacesTab() {
  const [workspaces, setWorkspaces] = useState<AdminWorkspace[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    adminListWorkspaces().then(setWorkspaces).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <LoadingSpinner />
  return <WorkspacesTable workspaces={workspaces} />
}

function WorkspaceSandboxesTab() {
  const { workspaceId } = useParams<{ workspaceId: string }>()
  const navigate = useNavigate()
  const [sandboxes, setSandboxes] = useState<AdminSandbox[]>([])
  const [loading, setLoading] = useState(true)
  const [workspaceName, setWorkspaceName] = useState('')

  useEffect(() => {
    if (!workspaceId) return
    Promise.all([
      adminListSandboxes(),
      adminListWorkspaces(),
    ]).then(([allSandboxes, allWorkspaces]) => {
      setSandboxes(allSandboxes.filter((s) => s.workspace_id === workspaceId))
      const ws = allWorkspaces.find((w) => w.id === workspaceId)
      if (ws) setWorkspaceName(ws.name)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [workspaceId])

  if (loading) return <LoadingSpinner />

  return (
    <div>
      <div className="mb-4 flex items-center gap-2 text-sm text-[var(--muted-foreground)]">
        <button onClick={() => navigate('/admin/workspaces')} className="hover:text-[var(--foreground)]">
          工作区
        </button>
        <ChevronRight size={14} />
        <span className="text-[var(--foreground)]">{workspaceName || workspaceId}</span>
      </div>
      <SandboxesTable sandboxes={sandboxes} />
    </div>
  )
}

function SandboxesTab() {
  const [sandboxes, setSandboxes] = useState<AdminSandbox[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    adminListSandboxes().then(setSandboxes).catch(() => {}).finally(() => setLoading(false))
  }, [])

  if (loading) return <LoadingSpinner />
  return <SandboxesTable sandboxes={sandboxes} />
}

function SandboxNodesTab() {
  const [nodes, setNodes] = useState<AdminSandboxNode[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [savingId, setSavingId] = useState('')
  const [checkingId, setCheckingId] = useState('')
  const [capacityNode, setCapacityNode] = useState<AdminSandboxNode | null>(null)
  const [editingNode, setEditingNode] = useState<AdminSandboxNode | null>(null)
  const [showCreateNode, setShowCreateNode] = useState(false)
  const [showBatchImportNode, setShowBatchImportNode] = useState(false)
  const [batchImportResult, setBatchImportResult] = useState<{
    rows: Array<Record<string, string>>
    headers: string[]
    result: AdminBatchImportSandboxNodesResult
  } | null>(null)
  const [healthMap, setHealthMap] = useState<Record<string, AdminSandboxNodeHealth>>({})
  const [error, setError] = useState('')

  const load = async () => {
    const items = await adminListSandboxNodes()
    setNodes(items)
  }

  useEffect(() => {
    load().catch(() => setError('节点列表加载失败')).finally(() => setLoading(false))
  }, [])

  const refresh = async () => {
    setRefreshing(true)
    setError('')
    try {
      await load()
    } catch {
      setError('节点列表刷新失败')
    } finally {
      setRefreshing(false)
    }
  }

  const updateStatus = async (node: AdminSandboxNode, status: string) => {
    setSavingId(node.id)
    setError('')
    try {
      await adminUpdateSandboxNodeStatus(node.id, status)
      await load()
    } catch {
      setError('节点状态更新失败')
    } finally {
      setSavingId('')
    }
  }

  const checkHealth = async (node: AdminSandboxNode) => {
    setCheckingId(node.id)
    setError('')
    try {
      const result = await adminCheckSandboxNodeHealth(node.id)
      setHealthMap((prev) => ({ ...prev, [node.id]: result }))
      await load()
    } catch {
      setError('节点连通性检查失败')
    } finally {
      setCheckingId('')
    }
  }

  const createNode = async (input: AdminCreateSandboxNodeInput) => {
    const created = await adminCreateSandboxNode(input)
    setNodes((prev) => [...prev, created].sort((a, b) => a.id.localeCompare(b.id)))
    return created
  }

  const importNodes = async (
    payload: AdminCreateSandboxNodeInput[],
    rows: Array<Record<string, string>>,
    headers: string[],
    skipExisting: boolean,
  ) => {
    const result = await adminBatchImportSandboxNodes({
      nodes: payload,
      skip_existing: skipExisting,
    })
    await load()
    setBatchImportResult({ rows, headers, result })
    return result
  }

  const updateNode = async (nodeId: string, input: AdminUpdateSandboxNodeInput) => {
    const updated = await adminUpdateSandboxNode(nodeId, input)
    setNodes((prev) => prev.map((node) => (node.id === updated.id ? updated : node)))
    return updated
  }

  const deleteNode = async (node: AdminSandboxNode) => {
    const ok = window.confirm(`确定要删除节点“${node.name || node.id}”吗？删除前请确认该节点已经没有关联容器。`)
    if (!ok) return
    setSavingId(node.id)
    setError('')
    try {
      await adminDeleteSandboxNode(node.id)
      setNodes((prev) => prev.filter((item) => item.id !== node.id))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message.trim() || '节点删除失败' : '节点删除失败')
    } finally {
      setSavingId('')
    }
  }

  const onlineCount = nodes.filter((node) => node.status === 'online').length
  const schedulableCount = nodes.filter((node) => node.schedulable).length
  const staleCount = nodes.filter((node) => node.heartbeat_stale).length

  if (loading) return <LoadingSpinner />

  return (
    <div className="flex flex-col gap-4">
      <AdminPageIntro
        icon={<Server size={28} />}
        title="计算节点"
        description="管理多台云服务器的调度状态、资源容量、心跳和主服务到节点的连通性。"
        actions={
          <>
          <button
            onClick={() => setShowBatchImportNode(true)}
            className="admin-action-button"
          >
            <Upload size={15} />
            批量导入
          </button>
          <button
            onClick={() => setShowCreateNode(true)}
            className="admin-action-button admin-action-button-primary"
          >
            <Server size={15} />
            添加节点
          </button>
          <button
            onClick={refresh}
            disabled={refreshing}
            className="admin-action-button disabled:opacity-60"
          >
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
            刷新
          </button>
          </>
        }
      />

      <div className="grid gap-3 md:grid-cols-4">
        <NodeMetric label="节点总数" value={String(nodes.length)} />
        <NodeMetric label="在线节点" value={String(onlineCount)} />
        <NodeMetric label="可调度节点" value={String(schedulableCount)} />
        <NodeMetric label="心跳异常" value={String(staleCount)} tone={staleCount > 0 ? 'warn' : 'normal'} />
      </div>

      {error && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
          {error}
        </div>
      )}

      {batchImportResult && (
        <ImportedNodesPanel
          rows={batchImportResult.rows}
          headers={batchImportResult.headers}
          result={batchImportResult.result}
          onClose={() => setBatchImportResult(null)}
        />
      )}

      {nodes.length === 0 ? (
        <p className="text-sm text-[var(--muted-foreground)]">暂无计算节点。</p>
      ) : (
        <div className="grid gap-3">
          {nodes.map((node) => {
            const health = healthMap[node.id]
            const mismatch = health ? nodeHealthCapacityMismatch(node, health) : false
            const endpoint = node.internal_url || node.base_url || ''
            return (
              <div key={node.id} className="admin-section-card p-4">
                <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-[var(--foreground)]">{node.name || node.id}</h2>
                      <span className="rounded bg-[var(--secondary)] px-2 py-0.5 font-mono text-xs text-[var(--muted-foreground)]">{node.id}</span>
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${node.schedulable ? 'bg-emerald-500/10 text-emerald-500' : 'bg-yellow-500/10 text-yellow-500'}`}>
                        {node.schedulable ? <Wifi size={12} /> : <WifiOff size={12} />}
                        {node.schedulable ? '可调度' : scheduleReasonLabel(node.schedule_reason || node.status)}
                      </span>
                    </div>
                    <div className="mt-2 grid gap-2 text-xs text-[var(--muted-foreground)] md:grid-cols-2">
                      <div className="min-w-0">
                        <span className="mr-2 text-[var(--foreground)]">版本</span>
                        <span className="font-mono">{node.current_version || '未上报'}</span>
                        {node.update_status && <span className="ml-2 text-[var(--foreground)]">{node.update_status}</span>}
                      </div>
                      <div className="min-w-0">
                        <span className="mr-2 text-[var(--foreground)]">地址</span>
                        <span className="break-all font-mono">{endpoint || '未配置'}</span>
                      </div>
                    </div>
                    {node.last_update_error && (
                      <div className="mt-3 rounded-md border border-yellow-500/20 bg-yellow-500/10 px-3 py-2 text-xs text-yellow-600 dark:text-yellow-400">
                        {node.last_update_error}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={node.status}
                      disabled={savingId === node.id}
                      onChange={(e) => updateStatus(node, e.target.value)}
                      className="h-9 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-sm text-[var(--foreground)] disabled:opacity-60"
                    >
                      <option value="online">online</option>
                      <option value="draining">draining</option>
                      <option value="offline">offline</option>
                      <option value="unknown">unknown</option>
                    </select>
                    <button onClick={() => setEditingNode(node)} className="admin-button admin-button-secondary h-9 px-3">编辑</button>
                    <button
                      onClick={() => deleteNode(node)}
                      disabled={savingId === node.id}
                      className="h-9 rounded-md border border-red-500/30 px-3 text-sm font-medium text-red-500 hover:bg-red-500/10 disabled:opacity-50"
                    >
                      删除
                    </button>
                    <button
                      onClick={async () => {
                        if (!window.confirm(`确定要回滚节点“${node.name || node.id}”吗？`)) return
                        const updated = await adminRollbackSandboxNode(node.id)
                        setNodes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
                      }}
                      className="admin-button admin-button-secondary h-9 px-3"
                    >
                      回滚
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                  <NodeInfoBlock label="CPU" value={`${formatCPU(node.used_cpu)} / ${formatCPU(node.capacity_cpu)}`} action="编辑容量" onAction={() => setCapacityNode(node)} />
                  <NodeInfoBlock
                    label="内存"
                    value={`${formatBytes(node.used_memory)} / ${formatBytes(node.capacity_memory)}`}
                    hint={node.capacity_locked ? '后台锁定' : undefined}
                    tone={node.capacity_locked ? 'success' : 'normal'}
                  />
                  <NodeInfoBlock
                    label="心跳"
                    value={node.last_heartbeat_at ? new Date(node.last_heartbeat_at).toLocaleString() : '无心跳'}
                    hint={typeof node.heartbeat_age_seconds === 'number' ? `${node.heartbeat_age_seconds}s 前` : '无心跳'}
                    tone={node.heartbeat_stale ? 'warn' : 'normal'}
                  />
                  <div className="rounded-md border border-[var(--border)] bg-[var(--background)] p-3">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs text-[var(--muted-foreground)]">连通性</span>
                      <button
                        onClick={() => checkHealth(node)}
                        disabled={checkingId === node.id || !endpoint}
                        className="admin-button admin-button-secondary disabled:opacity-50"
                      >
                        <RefreshCw size={12} className={checkingId === node.id ? 'animate-spin' : ''} />
                        检查
                      </button>
                    </div>
                    {health ? (
                      <div className="text-sm">
                        <div className={health.reachable ? 'text-emerald-500' : 'text-red-500'}>
                          {health.reachable ? `正常 ${health.duration_millis}ms` : health.error || `HTTP ${health.status_code || '-'}`}
                        </div>
                        {mismatch && <div className="mt-1 text-xs text-yellow-500">上报容量不一致</div>}
                      </div>
                    ) : (
                      <div className="text-sm text-[var(--muted-foreground)]">{endpoint ? '尚未检查' : '未配置地址'}</div>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {capacityNode && (
        <NodeCapacityModal
          node={capacityNode}
          onClose={() => setCapacityNode(null)}
          onSave={async (payload) => {
            const updated = await adminUpdateSandboxNodeCapacity(capacityNode.id, payload)
            setNodes((prev) => prev.map((node) => (node.id === updated.id ? updated : node)))
            setCapacityNode(null)
          }}
        />
      )}
      {showCreateNode && (
        <CreateNodeModal
          onClose={() => setShowCreateNode(false)}
          onCreate={createNode}
        />
      )}
      {showBatchImportNode && (
        <BatchImportNodesModal
          onClose={() => setShowBatchImportNode(false)}
          onImport={async (payload, rows, headers, skipExisting) => {
            await importNodes(payload, rows, headers, skipExisting)
            setShowBatchImportNode(false)
          }}
        />
      )}
      {editingNode && (
        <EditNodeModal
          node={editingNode}
          onClose={() => setEditingNode(null)}
          onUpdate={updateNode}
        />
      )}
    </div>
  )
}

function SystemUpdatesTab() {
  const [releases, setReleases] = useState<AdminSystemRelease[]>([])
  const [jobs, setJobs] = useState<AdminNodeUpdateJob[]>([])
  const [nodes, setNodes] = useState<AdminSandboxNode[]>([])
  const [selectedRelease, setSelectedRelease] = useState('')
  const [selectedNodes, setSelectedNodes] = useState<string[]>([])
  const [force, setForce] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [selectedJob, setSelectedJob] = useState<AdminNodeUpdateJob | null>(null)
  const [error, setError] = useState('')
  const updatableNodes = useMemo(() => nodes.filter((node) => Boolean(node.internal_url || node.base_url)), [nodes])

  const load = useCallback(async () => {
    const [releaseItems, jobItems, nodeItems] = await Promise.all([
      adminListSystemReleases(),
      adminListNodeUpdateJobs(),
      adminListSandboxNodes(),
    ])
    setReleases(releaseItems)
    setJobs(jobItems)
    setNodes(nodeItems)
    setSelectedRelease((current) => current || releaseItems[0]?.id || '')
  }, [])

  useEffect(() => {
    load().catch(() => setError('系统更新信息加载失败'))
  }, [load])

  const refreshAll = async () => {
    setRefreshing(true)
    setError('')
    try {
      await load()
      if (selectedJob) {
        setSelectedJob(await adminGetNodeUpdateJob(selectedJob.id))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '刷新失败')
    } finally {
      setRefreshing(false)
    }
  }

  const upload = async (file: File | null) => {
    if (!file) return
    setUploading(true)
    setError('')
    try {
      const release = await adminUploadSystemRelease(file)
      setReleases((prev) => [release, ...prev])
      setSelectedRelease(release.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  const deleteRelease = async (release: AdminSystemRelease) => {
    if (!window.confirm(`确定删除更新包“${release.version}”吗？关联的更新任务也会一起删除。`)) return
    setError('')
    try {
      await adminDeleteSystemRelease(release.id)
      setReleases((prev) => prev.filter((item) => item.id !== release.id))
      setJobs((prev) => prev.filter((job) => job.release_id !== release.id))
      if (selectedRelease === release.id) {
        const next = releases.find((item) => item.id !== release.id)
        setSelectedRelease(next?.id || '')
      }
      if (selectedJob?.release_id === release.id) setSelectedJob(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除更新包失败')
    }
  }

  const deleteJob = async (job: AdminNodeUpdateJob) => {
    if (!window.confirm(`确定删除更新任务“${job.id}”吗？`)) return
    setError('')
    try {
      await adminDeleteNodeUpdateJob(job.id)
      setJobs((prev) => prev.filter((item) => item.id !== job.id))
      if (selectedJob?.id === job.id) setSelectedJob(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除更新任务失败')
    }
  }

  const createJob = async () => {
    if (!selectedRelease) {
      setError('请先选择更新包。')
      return
    }
    if (force && !window.confirm('强制更新可能影响运行中的容器，确定继续吗？')) return
    setError('')
    try {
      const targetNodes = selectedNodes.filter((id) => updatableNodes.some((node) => node.id === id))
      const job = await adminCreateNodeUpdateJob({
        release_id: selectedRelease,
        node_ids: targetNodes,
        force,
      })
      setJobs((prev) => [job, ...prev])
      setSelectedJob(await adminGetNodeUpdateJob(job.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建更新任务失败')
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <AdminPageIntro
        icon={<RefreshCw size={28} />}
        title="系统更新"
        description="上传节点离线包，按灰度批次更新计算节点。默认会跳过仍有运行容器的节点。"
        actions={<button
          onClick={refreshAll}
          disabled={refreshing}
          className="admin-action-button disabled:opacity-60"
        >
          <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />
          刷新
        </button>}
      />

      {error && <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{error}</div>}

      <section className="admin-section-card p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--foreground)]">更新包</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">支持 `agentserver-node-offline-*.tar.gz`。</p>
          </div>
          <label className="admin-action-button inline-flex cursor-pointer items-center gap-2">
            <Upload size={15} />
            {uploading ? '上传中...' : '上传更新包'}
            <input type="file" accept=".gz,.tgz,.tar.gz" className="hidden" disabled={uploading} onChange={(e) => upload(e.target.files?.[0] || null)} />
          </label>
        </div>
        {releases.length === 0 ? (
          <p className="text-sm text-[var(--muted-foreground)]">暂无更新包。</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-[var(--border)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                  <th className="px-3 py-2 text-left">选择</th>
                  <th className="px-3 py-2 text-left">版本</th>
                  <th className="px-3 py-2 text-left">大小</th>
                  <th className="px-3 py-2 text-left">SHA256</th>
                  <th className="px-3 py-2 text-left">上传时间</th>
                  <th className="px-3 py-2 text-left">操作</th>
                </tr>
              </thead>
              <tbody>
                {releases.map((release) => (
                  <tr key={release.id} className="border-b border-[var(--border)] last:border-b-0">
                    <td className="px-3 py-2">
                      <input type="radio" checked={selectedRelease === release.id} onChange={() => setSelectedRelease(release.id)} />
                    </td>
                    <td className="px-3 py-2 font-medium text-[var(--foreground)]">{release.version}</td>
                    <td className="px-3 py-2 text-[var(--muted-foreground)]">{formatBytes(release.size_bytes)}</td>
                    <td className="max-w-[300px] truncate px-3 py-2 font-mono text-xs text-[var(--muted-foreground)]" title={release.sha256}>{release.sha256}</td>
                    <td className="px-3 py-2 text-[var(--muted-foreground)]">{new Date(release.created_at).toLocaleString()}</td>
                    <td className="px-3 py-2">
                      <button
                        onClick={() => deleteRelease(release)}
                        className="rounded-md border border-red-500/30 px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-500/10"
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="admin-section-card p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--foreground)]">发起灰度更新</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">不选择节点时默认更新全部可更新节点；未配置节点地址的本地记录会自动跳过。</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-sm text-[var(--foreground)]">
              <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
              强制更新运行中节点
            </label>
            <button onClick={createJob} className="admin-action-button admin-action-button-primary">
              发起更新
            </button>
          </div>
        </div>
        <div className="grid gap-2 md:grid-cols-3 xl:grid-cols-4">
          {nodes.map((node) => (
            <label key={node.id} className={`rounded-2xl border border-[var(--border)] px-3 py-3 text-sm shadow-sm transition-colors ${node.internal_url || node.base_url ? 'bg-white/70 text-[var(--foreground)] hover:bg-[var(--admin-accent-muted)]' : 'bg-[var(--muted)] text-[var(--muted-foreground)]'}`}>
              <div className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={!node.internal_url && !node.base_url}
                checked={selectedNodes.includes(node.id)}
                onChange={(e) => setSelectedNodes((prev) => e.target.checked ? [...prev, node.id] : prev.filter((id) => id !== node.id))}
              />
              <span className="truncate">{node.name || node.id}</span>
              <span className="ml-auto text-xs text-[var(--muted-foreground)]">{node.internal_url || node.base_url ? node.current_version || '未上报' : '不可更新'}</span>
              </div>
            </label>
          ))}
        </div>
      </section>

      <section className="admin-section-card p-5">
        <h2 className="mb-3 text-base font-semibold text-[var(--foreground)]">更新任务</h2>
        {jobs.length === 0 ? (
          <p className="text-sm text-[var(--muted-foreground)]">暂无更新任务。</p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-[var(--border)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                  <th className="px-3 py-2 text-left">任务</th>
                  <th className="px-3 py-2 text-left">状态</th>
                  <th className="px-3 py-2 text-left">进度</th>
                  <th className="px-3 py-2 text-left">创建时间</th>
                  <th className="px-3 py-2 text-left">操作</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job.id} className="border-b border-[var(--border)] last:border-b-0">
                    <td className="px-3 py-2 font-mono text-xs text-[var(--muted-foreground)]">{job.id}</td>
                    <td className="px-3 py-2 text-[var(--foreground)]">{job.status}</td>
                    <td className="px-3 py-2 text-[var(--muted-foreground)]">
                      {job.success_count} 成功 / {job.failed_count} 失败 / {job.skipped_count} 跳过 / {job.target_count} 总数
                    </td>
                    <td className="px-3 py-2 text-[var(--muted-foreground)]">{new Date(job.created_at).toLocaleString()}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <button onClick={async () => setSelectedJob(await adminGetNodeUpdateJob(job.id))} className="admin-button admin-button-secondary">详情</button>
                        <button onClick={async () => { await adminPauseNodeUpdateJob(job.id); await refreshAll() }} className="admin-button admin-button-secondary">暂停</button>
                        <button onClick={async () => { await adminResumeNodeUpdateJob(job.id); await refreshAll() }} className="admin-button admin-button-secondary">继续</button>
                        <button
                          onClick={() => deleteJob(job)}
                          disabled={job.status === 'running'}
                          className="admin-button rounded-md border border-red-500/30 px-2 py-1 text-xs text-red-500 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedJob && (
        <NodeUpdateJobModal job={selectedJob} onClose={() => setSelectedJob(null)} />
      )}
    </div>
  )
}

function NodeUpdateJobModal({ job, onClose }: { job: AdminNodeUpdateJob; onClose: () => void }) {
  const backdropHandlers = useBackdropClose(onClose)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" {...backdropHandlers}>
      <div className="console-modal-panel w-full max-w-5xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-[var(--foreground)]">更新任务详情</h2>
            <p className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{job.id}</p>
          </div>
          <button onClick={onClose} className="admin-action-button">关闭</button>
        </div>
        <div className="max-h-[70vh] overflow-auto p-5">
          <div className="mb-4 rounded-2xl bg-[var(--secondary)] px-4 py-3 text-sm text-[var(--muted-foreground)]">
            状态：{job.status}，成功 {job.success_count}，失败 {job.failed_count}，跳过 {job.skipped_count}
            {job.last_error && <span className="ml-2 text-red-500">{job.last_error}</span>}
          </div>
          <div className="overflow-x-auto rounded-md border border-[var(--border)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
                  <th className="px-3 py-2 text-left">节点</th>
                  <th className="px-3 py-2 text-left">批次</th>
                  <th className="px-3 py-2 text-left">状态</th>
                  <th className="px-3 py-2 text-left">版本</th>
                  <th className="px-3 py-2 text-left">错误/日志</th>
                </tr>
              </thead>
              <tbody>
                {(job.items || []).map((item) => (
                  <tr key={item.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
                    <td className="px-3 py-2 font-mono text-xs">{item.node_id}</td>
                    <td className="px-3 py-2">{item.batch_index + 1}</td>
                    <td className="px-3 py-2">{item.status}</td>
                    <td className="px-3 py-2 text-[var(--muted-foreground)]">{item.previous_version || '-'} → {item.target_version}</td>
                    <td className="max-w-[520px] px-3 py-2">
                      {item.error && <div className="text-red-500">{item.error}</div>}
                      {item.log_text && <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-xs text-[var(--muted-foreground)]">{item.log_text}</pre>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}

function NodeMetric({ label, value, tone = 'normal' }: { label: string; value: string; tone?: 'normal' | 'warn' }) {
  return (
    <div className="admin-stat-tile p-4">
      <div className="text-xs text-[var(--muted-foreground)]">{label}</div>
      <div className={`mt-2 text-2xl font-semibold ${tone === 'warn' ? 'text-yellow-500' : 'text-[var(--foreground)]'}`}>
        {value}
      </div>
    </div>
  )
}

function NodeInfoBlock({
  label,
  value,
  hint,
  action,
  tone = 'normal',
  onAction,
}: {
  label: string
  value: string
  hint?: string
  action?: string
  tone?: 'normal' | 'success' | 'warn'
  onAction?: () => void
}) {
  const hintClass = tone === 'success' ? 'text-emerald-500' : tone === 'warn' ? 'text-yellow-500' : 'text-[var(--muted-foreground)]'
  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--background)] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-[var(--muted-foreground)]">{label}</span>
        {action && onAction && (
          <button onClick={onAction} className="text-xs font-medium text-[var(--foreground)] hover:underline">
            {action}
          </button>
        )}
      </div>
      <div className="mt-2 text-sm font-medium text-[var(--foreground)]">{value}</div>
      {hint && <div className={`mt-1 text-xs ${hintClass}`}>{hint}</div>}
    </div>
  )
}

function nodeHealthCapacityMismatch(node: AdminSandboxNode, health: AdminSandboxNodeHealth) {
  const reportedCPU = Number(health.response?.capacity_cpu)
  const reportedMemory = Number(health.response?.capacity_memory)
  const cpuMismatch = Number.isFinite(reportedCPU) && typeof node.capacity_cpu === 'number' && reportedCPU !== node.capacity_cpu
  const memoryMismatch = Number.isFinite(reportedMemory) && typeof node.capacity_memory === 'number' && reportedMemory !== node.capacity_memory
  return cpuMismatch || memoryMismatch
}

function CreateNodeModal({
  onClose,
  onCreate,
}: {
  onClose: () => void
  onCreate: (input: AdminCreateSandboxNodeInput) => Promise<AdminSandboxNode>
}) {
  const [nodeId, setNodeId] = useState('')
  const [name, setName] = useState('')
  const [host, setHost] = useState('')
  const [port, setPort] = useState('8090')
  const [token, setToken] = useState(() => generateNodeToken())
  const [cpuCores, setCpuCores] = useState('8')
  const [memoryGB, setMemoryGB] = useState('16')
  const [status, setStatus] = useState('online')
  const [serverUrl, setServerUrl] = useState(() => defaultSandboxServerURL())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [createdNode, setCreatedNode] = useState<AdminSandboxNode | null>(null)

  const internalURL = buildNodeInternalURL(host, port)
  const deployCommand = createdNode
    ? buildSandboxNodeRunCommand({
        nodeId: createdNode.id,
        token,
        serverUrl,
        internalURL: createdNode.internal_url || internalURL,
        cpuMillis: Math.round(Number(cpuCores) * 1000),
        memoryBytes: Math.round(Number(memoryGB) * 1024 * 1024 * 1024),
        port,
      })
    : ''

  const submit = async () => {
    const trimmedID = nodeId.trim()
    const cores = Number(cpuCores)
    const gb = Number(memoryGB)
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(trimmedID)) {
      setError('节点 ID 只能包含字母、数字、点、下划线和短横线，长度不超过 80。')
      return
    }
    if (!internalURL) {
      setError('请填写节点 IP 或内网访问地址。')
      return
    }
    if (!token.trim()) {
      setError('请填写节点 token。')
      return
    }
    if (!Number.isFinite(cores) || cores <= 0 || !Number.isFinite(gb) || gb <= 0) {
      setError('请填写有效的 CPU 核数和内存 GB。')
      return
    }
    setSaving(true)
    setError('')
    try {
      const created = await onCreate({
        id: trimmedID,
        name: name.trim() || trimmedID,
        internal_url: internalURL,
        status,
        capacity_cpu: Math.round(cores * 1000),
        capacity_memory: Math.round(gb * 1024 * 1024 * 1024),
        metadata: {
          token: token.trim(),
          capacity_locked: true,
          capacity_source: 'admin',
        },
      })
      setCreatedNode(created)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message.trim() || '节点添加失败。' : '节点添加失败。')
    } finally {
      setSaving(false)
    }
  }

  const copyCommand = async () => {
    if (!deployCommand) return
    await copyText(deployCommand)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="console-modal-panel flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-[var(--foreground)]">添加计算节点</h2>
	            <p className="mt-1 text-sm text-[var(--muted-foreground)]">
	              预注册新服务器。主服务地址用于节点回连上报，节点地址用于主服务调度访问。
	            </p>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--secondary)]">
            ×
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">节点 ID</span>
              <input
                value={nodeId}
                onChange={(e) => setNodeId(e.target.value)}
                className={inputClass}
                placeholder="node-4"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">显示名称</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
                placeholder="node-4"
              />
            </label>
            <label className="block">
	              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">节点 IP / 地址</span>
	              <input
	                value={host}
	                onChange={(e) => setHost(e.target.value)}
	                className={inputClass}
	                placeholder="10.0.0.4"
	              />
	              <span className="mt-1 block text-xs text-[var(--muted-foreground)]">填写主服务器能够访问到的节点内网或公网 IP。</span>
	            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">监听端口</span>
              <input
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className={inputClass}
                placeholder="8090"
                inputMode="numeric"
              />
            </label>
            <label className="block md:col-span-2">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">节点 Token</span>
              <div className="flex gap-2">
                <input
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className={`min-w-0 flex-1 ${inputClass}`}
                />
                <button
                  type="button"
                  onClick={() => setToken(generateNodeToken())}
                  className="admin-action-button"
                >
                  重新生成
                </button>
              </div>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">CPU 核数</span>
              <input
                value={cpuCores}
                onChange={(e) => setCpuCores(e.target.value)}
                className={inputClass}
                placeholder="8"
                inputMode="decimal"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">内存 GB</span>
              <input
                value={memoryGB}
                onChange={(e) => setMemoryGB(e.target.value)}
                className={inputClass}
                placeholder="16"
                inputMode="decimal"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">初始状态</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className={inputClass}
              >
                <option value="online">online</option>
                <option value="draining">draining</option>
                <option value="offline">offline</option>
              </select>
            </label>
            <label className="block">
	              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">主服务地址</span>
	              <input
	                value={serverUrl}
	                onChange={(e) => setServerUrl(e.target.value)}
	                className={inputClass}
	                placeholder="http://主服务器内网IP"
	              />
	              <span className="mt-1 block text-xs text-[var(--muted-foreground)]">
	                节点访问主服务的入口。推荐走 Caddy 的 80/443，不要填写节点访问不到的 127.0.0.1:8080。
	              </span>
	            </label>
	          </div>

	          {internalURL && (
	            <div className="mt-4 grid gap-2 rounded-md border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-xs text-[var(--muted-foreground)] md:grid-cols-2">
	              <div>
	                节点上报到：<span className="font-mono text-[var(--foreground)]">{serverUrl || '未填写'}</span>
	              </div>
	              <div>
	                主服务调度：<span className="font-mono text-[var(--foreground)]">{internalURL}</span>
	              </div>
	            </div>
	          )}

          {error && <div className="mt-4 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{error}</div>}

          {createdNode && (
            <div className="mt-5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">远程节点启动命令</h3>
	                <p className="mt-1 text-xs text-[var(--muted-foreground)]">
	                  新服务器需已加载 agentserver-sandboxnode 和 agentserver-agent-course-pk 镜像，并开放 8090 给主服务访问。
	                </p>
                </div>
                <button
                  onClick={copyCommand}
                  className="admin-button admin-button-secondary"
                >
                  复制命令
                </button>
              </div>
              <textarea
                readOnly
                value={deployCommand}
                className="h-72 w-full resize-none rounded-md border border-[var(--border)] bg-[var(--muted)] p-3 font-mono text-xs leading-5 text-[var(--foreground)] outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--border)] px-5 py-4">
          <button
            onClick={onClose}
            className="admin-action-button"
          >
            {createdNode ? '完成' : '取消'}
          </button>
          {!createdNode && (
            <button
              onClick={submit}
              disabled={saving}
              className="admin-action-button admin-action-button-primary"
            >
              {saving ? '添加中' : '添加节点'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

function EditNodeModal({
  node,
  onClose,
  onUpdate,
}: {
  node: AdminSandboxNode
  onClose: () => void
  onUpdate: (nodeId: string, input: AdminUpdateSandboxNodeInput) => Promise<AdminSandboxNode>
}) {
  const [name, setName] = useState(node.name || node.id)
  const [internalURL, setInternalURL] = useState(node.internal_url || '')
  const [baseURL, setBaseURL] = useState(node.base_url || '')
  const [token, setToken] = useState(getNodeToken(node))
  const [cpuCores, setCpuCores] = useState(node.capacity_cpu ? String(node.capacity_cpu / 1000) : '')
  const [memoryGB, setMemoryGB] = useState(node.capacity_memory ? String(Math.round(node.capacity_memory / (1024 ** 3))) : '')
  const [status, setStatus] = useState(node.status || 'unknown')
  const [serverUrl, setServerUrl] = useState(() => defaultSandboxServerURL())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [savedNode, setSavedNode] = useState<AdminSandboxNode | null>(null)

  const cores = Number(cpuCores)
  const gb = Number(memoryGB)
  const cpuMillis = Number.isFinite(cores) && cores > 0 ? Math.round(cores * 1000) : 0
  const memoryBytes = Number.isFinite(gb) && gb > 0 ? Math.round(gb * 1024 * 1024 * 1024) : 0
  const deployCommand = buildSandboxNodeRunCommand({
    nodeId: node.id,
    token,
    serverUrl,
    internalURL,
    cpuMillis,
    memoryBytes,
    port: getPortFromURL(internalURL),
  })

  const submit = async () => {
    if (!name.trim()) {
      setError('请填写显示名称。')
      return
    }
    if (!internalURL.trim()) {
      setError('请填写调度访问地址。')
      return
    }
    if (!token.trim()) {
      setError('请填写节点 token。')
      return
    }
    if (!Number.isFinite(cores) || cores <= 0 || !Number.isFinite(gb) || gb <= 0) {
      setError('请填写有效的 CPU 核数和内存 GB。')
      return
    }
    setSaving(true)
    setError('')
    try {
      const updated = await onUpdate(node.id, {
        name: name.trim(),
        base_url: baseURL.trim(),
        internal_url: internalURL.trim(),
        status,
        capacity_cpu: cpuMillis,
        capacity_memory: memoryBytes,
        metadata: {
          ...(node.metadata || {}),
          token: token.trim(),
          capacity_locked: true,
          capacity_source: 'admin',
        },
      })
      setSavedNode(updated)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message.trim() || '节点保存失败。' : '节点保存失败。')
    } finally {
      setSaving(false)
    }
  }

  const copyCommand = async () => {
    await copyText(deployCommand)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="console-modal-panel flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-[var(--foreground)]">编辑计算节点</h2>
            <p className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{node.id}</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--secondary)]">
            ×
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">显示名称</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">状态</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className={inputClass}
              >
                <option value="online">online</option>
                <option value="draining">draining</option>
                <option value="offline">offline</option>
                <option value="unknown">unknown</option>
              </select>
            </label>
            <label className="block md:col-span-2">
	              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">调度访问地址</span>
	              <input
	                value={internalURL}
	                onChange={(e) => setInternalURL(e.target.value)}
	                className={inputClass}
	                placeholder="http://10.206.32.13:8090"
	              />
	              <span className="mt-1 block text-xs text-[var(--muted-foreground)]">
	                主服务器访问该节点的地址，公网测试可填公网 IP，内网部署建议填节点内网 IP。
	              </span>
	            </label>
            <label className="block md:col-span-2">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">备用 Base URL</span>
              <input
                value={baseURL}
                onChange={(e) => setBaseURL(e.target.value)}
                className={inputClass}
                placeholder="通常可留空"
              />
            </label>
            <label className="block md:col-span-2">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">节点 Token</span>
              <div className="flex gap-2">
                <input
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className={`min-w-0 flex-1 ${inputClass}`}
                />
                <button
                  type="button"
                  onClick={() => setToken(generateNodeToken())}
                  className="admin-action-button"
                >
                  重新生成
                </button>
              </div>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">CPU 核数</span>
              <input
                value={cpuCores}
                onChange={(e) => setCpuCores(e.target.value)}
                className={inputClass}
                inputMode="decimal"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">内存 GB</span>
              <input
                value={memoryGB}
                onChange={(e) => setMemoryGB(e.target.value)}
                className={inputClass}
                inputMode="decimal"
              />
            </label>
            <label className="block md:col-span-2">
	              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">主服务地址</span>
	              <input
	                value={serverUrl}
	                onChange={(e) => setServerUrl(e.target.value)}
	                className={inputClass}
	              />
	              <span className="mt-1 block text-xs text-[var(--muted-foreground)]">
	                节点回连主服务的地址。推荐使用当前 antcode 入口或主服务器内网 IP，不要使用 127.0.0.1。
	              </span>
	            </label>
          </div>

          {error && <div className="mt-4 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{error}</div>}

          <div className="mt-5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--foreground)]">远程节点启动命令</h3>
                <p className="mt-1 text-xs text-[var(--muted-foreground)]">地址、token 或容量变化后，需要在对应服务器重新执行该命令。</p>
              </div>
              <button
                onClick={copyCommand}
                className="admin-button admin-button-secondary"
              >
                复制命令
              </button>
            </div>
            <textarea
              readOnly
              value={deployCommand}
              className="h-64 w-full resize-none rounded-md border border-[var(--border)] bg-[var(--muted)] p-3 font-mono text-xs leading-5 text-[var(--foreground)] outline-none"
            />
          </div>

          {savedNode && (
            <div className="mt-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-500">
              节点配置已保存。
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--border)] px-5 py-4">
          <button
            onClick={onClose}
            className="admin-action-button"
          >
            关闭
          </button>
          <button
            onClick={submit}
            disabled={saving}
            className="admin-action-button admin-action-button-primary"
          >
            {saving ? '保存中' : '保存'}
          </button>
        </div>
      </div>
    </div>
  )
}

function NodeCapacityModal({
  node,
  onClose,
  onSave,
}: {
  node: AdminSandboxNode
  onClose: () => void
  onSave: (payload: { capacity_cpu?: number; capacity_memory?: number; capacity_locked?: boolean }) => Promise<void>
}) {
  const [cpuCores, setCpuCores] = useState(node.capacity_cpu ? String(node.capacity_cpu / 1000) : '')
  const [memoryGB, setMemoryGB] = useState(node.capacity_memory ? String(Math.round(node.capacity_memory / (1024 ** 3))) : '')
  const [locked, setLocked] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    const cores = Number(cpuCores)
    const gb = Number(memoryGB)
    if (!Number.isFinite(cores) || cores < 0 || !Number.isFinite(gb) || gb < 0) {
      setError('请填写有效的 CPU 核数和内存 GB。')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave({
        capacity_cpu: Math.round(cores * 1000),
        capacity_memory: Math.round(gb * 1024 * 1024 * 1024),
        capacity_locked: locked,
      })
    } catch {
      setError('容量更新失败。')
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="console-modal-panel w-full max-w-md p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--foreground)]">编辑节点容量</h2>
            <p className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{node.id}</p>
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-[var(--muted-foreground)] hover:bg-[var(--secondary)]">
            ×
          </button>
        </div>

        <div className="mt-4 grid gap-4">
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">CPU 核数</span>
            <input
              value={cpuCores}
              onChange={(e) => setCpuCores(e.target.value)}
              className={inputClass}
              placeholder="4"
              inputMode="decimal"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">内存 GB</span>
            <input
              value={memoryGB}
              onChange={(e) => setMemoryGB(e.target.value)}
              className={inputClass}
              placeholder="8"
              inputMode="decimal"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-[var(--foreground)]">
            <input
              type="checkbox"
              checked={locked}
              onChange={(e) => setLocked(e.target.checked)}
              className="h-4 w-4"
            />
            后台锁定容量，节点上报不覆盖
          </label>
        </div>

        {error && <div className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">{error}</div>}

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="admin-action-button"
          >
            取消
          </button>
          <button
            onClick={submit}
            disabled={saving}
            className="admin-action-button admin-action-button-primary"
          >
            {saving ? '保存中' : '保存'}
          </button>
        </div>
      </div>
    </div>
  )
}

function generateNodeToken() {
  const bytes = new Uint8Array(18)
  window.crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function buildNodeInternalURL(host: string, port: string) {
  const trimmedHost = host.trim().replace(/\/+$/, '')
  const trimmedPort = port.trim() || '8090'
  if (!trimmedHost) return ''
  if (/^https?:\/\//i.test(trimmedHost)) return trimmedHost
  if (trimmedHost.includes(':')) return `http://${trimmedHost}`
  return `http://${trimmedHost}:${trimmedPort}`
}

function getNodeToken(node: AdminSandboxNode) {
  const metadata = node.metadata || {}
  for (const key of ['token', 'node_token', 'sandbox_node_token']) {
    const value = metadata[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function getPortFromURL(value: string) {
  try {
    const url = new URL(value)
    return url.port || (url.protocol === 'https:' ? '443' : '80')
  } catch {
    const match = value.match(/:(\d+)(?:\/)?$/)
    return match?.[1] || '8090'
  }
}

function buildSandboxNodeRunCommand({
  nodeId,
  token,
  serverUrl,
  internalURL,
  cpuMillis,
  memoryBytes,
  port,
}: {
  nodeId: string
  token: string
  serverUrl: string
  internalURL: string
  cpuMillis: number
  memoryBytes: number
  port: string
}) {
  const serviceName = `agentserver-sandboxnode-${nodeId}`
  const publishPort = port.trim() || '8090'
  const normalizedServerURL = normalizeNodeURL(serverUrl) || serverUrl.trim()
  return [
    'DOCKER_BIN=docker',
    'docker info >/dev/null 2>&1 || DOCKER_BIN="sudo docker"',
    '',
    `$DOCKER_BIN rm -f ${shellQuote(serviceName)} >/dev/null 2>&1 || true`,
    '',
    '$DOCKER_BIN run -d \\',
    `  --name ${shellQuote(serviceName)} \\`,
    '  --restart unless-stopped \\',
    `  -p ${shellQuote(`${publishPort}:8090`)} \\`,
    '  -v /var/run/docker.sock:/var/run/docker.sock \\',
    `  -e SANDBOX_NODE_ID=${shellQuote(nodeId)} \\`,
    `  -e SANDBOX_NODE_TOKEN=${shellQuote(token)} \\`,
    `  -e SERVICE_NAME=${shellQuote(serviceName)} \\`,
    `  -e SANDBOX_NODE_CONTAINER_NAME=${shellQuote(serviceName)} \\`,
    `  -e SANDBOX_SERVER_URL=${shellQuote(normalizedServerURL)} \\`,
    `  -e SANDBOX_NODE_INTERNAL_URL=${shellQuote(internalURL)} \\`,
    `  -e SANDBOX_NODE_CAPACITY_CPU=${shellQuote(String(cpuMillis))} \\`,
    `  -e SANDBOX_NODE_CAPACITY_MEMORY=${shellQuote(String(memoryBytes))} \\`,
    '  -e AGENT_IMAGE=agentserver-agent-course-pk:latest \\',
    '  -e OPENCODE_WEBUI=pk \\',
    `  -e OPENCODE_CONFIG_CONTENT=${shellQuote('{"provider":{"anthropic":{"options":{"baseURL":"http://llmproxy:8081/v1"}}}}')} \\`,
    '  agentserver-sandboxnode:latest',
    '',
    `curl -i ${shellQuote(`${internalURL}/healthz`)}`,
  ].join('\n')
}

function defaultSandboxServerURL() {
  if (typeof window === 'undefined') {
    return ''
  }
  try {
    return window.location.origin
  } catch {
    return ''
  }
}

function normalizeNodeURL(value: string) {
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `http://${trimmed}`
}

function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function csvEscape(value: string) {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

function parseNodeImportCSV(text: string) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length < 2) {
    throw new Error('请至少提供表头和一行节点数据')
  }
  const headers = splitDelimitedLine(lines[0]).map((item) => item.trim())
  if (!headers.includes('node_id')) {
    throw new Error('CSV 必须包含 node_id 列')
  }
  const rows = lines.slice(1).map((line, index) => {
    const values = splitDelimitedLine(line)
    const row: Record<string, string> = {}
    headers.forEach((header, i) => {
      row[header] = (values[i] || '').trim()
    })
    if (!row.node_id) {
      throw new Error(`第 ${index + 2} 行缺少 node_id`)
    }
    return row
  })
  return { headers, rows }
}

function splitDelimitedLine(line: string) {
  const values: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
      continue
    }
    if (!inQuotes && (ch === ',' || ch === '\t')) {
      values.push(current)
      current = ''
      continue
    }
    current += ch
  }
  values.push(current)
  return values
}

function parseNodeImportEnabled(value: string) {
  const normalized = (value || '').trim().toLowerCase()
  return !normalized || ['1', 'true', 'yes', 'y', 'on'].includes(normalized)
}

function pickNodeImportHost(row: Record<string, string>) {
  return row['IP地址'] || row.ip || row.IP || row.host || row['节点IP'] || row['节点IP / 地址'] || row['地址'] || ''
}

function buildNodeImportPayload(
  row: Record<string, string>,
  defaultCpuCores: number,
  defaultMemoryGB: number,
  defaultStatus: string,
): AdminCreateSandboxNodeInput {
  const host = pickNodeImportHost(row).trim()
  if (!host) {
    throw new Error(`节点 ${row.node_id} 缺少地址列`)
  }
  const port = (row.port || '8090').trim()
  const cpuCores = Number(row.cpu_cores || row['CPU核数'] || defaultCpuCores)
  const memoryGB = Number(row.memory_gb || row['内存GB'] || defaultMemoryGB)
  if (!Number.isFinite(cpuCores) || cpuCores <= 0 || !Number.isFinite(memoryGB) || memoryGB <= 0) {
    throw new Error(`节点 ${row.node_id} 的 CPU 或内存配置无效`)
  }
  const metadata: Record<string, unknown> = {
    capacity_locked: true,
    capacity_source: 'admin',
  }
  if ((row.token || '').trim()) {
    metadata.token = row.token.trim()
  }
  return {
    id: row.node_id.trim(),
    name: (row.name || row['显示名称'] || row.node_id).trim(),
    internal_url: buildNodeInternalURL(host, port),
    status: (row.status || row['初始状态'] || defaultStatus).trim() || defaultStatus,
    capacity_cpu: Math.round(cpuCores * 1000),
    capacity_memory: Math.round(memoryGB * 1024 * 1024 * 1024),
    metadata,
  }
}

function LoadingSpinner() {
  return (
    <div className="flex items-center justify-center py-12">
      <Loader2 size={24} className="animate-spin text-[var(--muted-foreground)]" />
    </div>
  )
}

function formatCPU(value?: number) {
  if (!value || value <= 0) return '—'
  if (value >= 1000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)} 核`
  return `${value}m`
}

function formatBytes(value?: number) {
  if (!value || value <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let size = value
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${size.toFixed(size >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

function bytesToGBInput(value?: number | null) {
  if (!value || value <= 0) return '0'
  return formatDecimal(value / (1024 ** 3))
}

function gbInputToBytes(value: string) {
  const gb = Number(value)
  if (!Number.isFinite(gb) || gb < 0) return undefined
  return Math.round(gb * 1024 ** 3)
}

function millicoresToCoresInput(value?: number | null) {
  if (!value || value <= 0) return '0'
  return formatDecimal(value / 1000)
}

function coresInputToMillicores(value: string) {
  const cores = Number(value)
  if (!Number.isFinite(cores) || cores < 0) return undefined
  return Math.round(cores * 1000)
}

function secondsToMinutesInput(value?: number | null) {
  if (!value || value <= 0) return '0'
  return formatDecimal(value / 60)
}

function minutesInputToSeconds(value: string) {
  const minutes = Number(value)
  if (!Number.isFinite(minutes) || minutes < 0) return undefined
  return Math.round(minutes * 60)
}

function formatDecimal(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '')
}

function scheduleReasonLabel(reason: string) {
  const labels: Record<string, string> = {
    status_draining: '排空中',
    status_offline: '离线',
    status_unknown: '未知',
    missing_heartbeat: '无心跳',
    heartbeat_stale: '心跳过期',
  }
  return labels[reason] ?? reason
}

function OwnerAvatar({ owner }: { owner: AdminWorkspace['owner'] }) {
  if (!owner) return <span className="text-[var(--muted-foreground)]">—</span>

  const displayName = owner.name || owner.email
  const initials = (displayName || '?').charAt(0).toUpperCase()

  return (
    <div className="flex items-center gap-2">
      {owner.picture ? (
        <img src={owner.picture} alt="" className="h-6 w-6 rounded-full object-cover" />
      ) : (
        <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--secondary)] text-xs font-medium text-[var(--foreground)]">
          {initials}
        </div>
      )}
      <span className="text-[var(--foreground)]">{displayName}</span>
    </div>
  )
}

function UsersTable({
  users,
  onRoleChange,
  onStatusChange,
  onResetPassword,
  onDeleteUser,
}: {
  users: AdminUser[]
  onRoleChange: (userId: string, role: string) => void
  onStatusChange: (userId: string, status: string) => void
  onResetPassword: (user: AdminUser) => void
  onDeleteUser: (user: AdminUser) => void
}) {
  const [quotaUser, setQuotaUser] = useState<AdminUser | null>(null)
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [segment, setSegment] = useState<'all' | 'admin' | 'user'>('all')
  const deferredQuery = useDeferredValue(query)
  const stats = useMemo(() => ({
    total: users.length,
    active: users.filter((u) => (u.status || 'active') === 'active').length,
    admins: users.filter((u) => u.role === 'admin').length,
    normal: users.filter((u) => u.role !== 'admin').length,
  }), [users])
  const filteredUsers = useMemo(() => {
    const keyword = deferredQuery.trim().toLowerCase()
    return users.filter((u) => {
      const matchedKeyword = !keyword || [u.email, u.name || '', u.id].some((value) => value.toLowerCase().includes(keyword))
      const matchedRole = roleFilter === 'all' || u.role === roleFilter
      const matchedStatus = statusFilter === 'all' || (u.status || 'active') === statusFilter
      const matchedSegment = segment === 'all' || (segment === 'admin' ? u.role === 'admin' : u.role !== 'admin')
      return matchedKeyword && matchedRole && matchedStatus && matchedSegment
    })
  }, [deferredQuery, roleFilter, segment, statusFilter, users])

  if (users.length === 0) {
    return <div className="admin-section-card px-4 py-10 text-center text-sm text-[var(--muted-foreground)]">暂无用户。</div>
  }
  return (
    <>
      <div className="mb-4 grid gap-3 xl:grid-cols-[1fr_auto]">
        <div className="admin-section-card grid gap-3 p-4 md:grid-cols-3">
          <MiniStat label="总用户" value={stats.total} />
          <MiniStat label="启用" value={stats.active} />
          <MiniStat label="管理员" value={stats.admins} />
        </div>
        <div className="admin-section-card flex min-w-[320px] overflow-hidden p-1">
          {[
            ['all', `全部 ${stats.total}`],
            ['admin', `管理员 ${stats.admins}`],
            ['user', `用户 ${stats.normal}`],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setSegment(value as 'all' | 'admin' | 'user')}
              className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                segment === value
                  ? 'bg-[var(--admin-accent-soft)] text-[var(--admin-accent-strong)] shadow-sm'
                  : 'text-[var(--muted-foreground)] hover:bg-[var(--admin-accent-muted)] hover:text-[var(--foreground)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="admin-section-card mb-4 grid gap-3 p-4 lg:grid-cols-[1fr_220px_220px]">
        <label className="relative block">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索邮箱、姓名或账号"
            className="admin-input pl-9"
          />
        </label>
        <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="admin-input">
          <option value="all">角色：全部</option>
          <option value="admin">管理员</option>
          <option value="user">用户</option>
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="admin-input">
          <option value="all">状态：全部</option>
          <option value="active">启用</option>
          <option value="disabled">停用</option>
        </select>
      </div>

      <div className="admin-data-table overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">邮箱</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">姓名</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">角色</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">状态</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">密码</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">配额</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">创建时间</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
            </tr>
          </thead>
          <tbody>
            {filteredUsers.map((u) => (
              <tr key={u.id}>
                <td className="px-4 py-3 text-[var(--foreground)]">{u.email}</td>
                <td className="px-4 py-3 text-[var(--muted-foreground)]">{u.name || '—'}</td>
                <td className="px-4 py-3">
                  <select
                    value={u.role}
                    onChange={(e) => onRoleChange(u.id, e.target.value)}
                    className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-sm text-[var(--foreground)]"
                  >
                    <option value="user">用户</option>
                    <option value="admin">管理员</option>
                  </select>
                </td>
                <td className="px-4 py-3">
                  <select
                    value={u.status || 'active'}
                    onChange={(e) => onStatusChange(u.id, e.target.value)}
                    className="rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-sm text-[var(--foreground)]"
                  >
                    <option value="active">启用</option>
                    <option value="disabled">停用</option>
                  </select>
                </td>
                <td className="px-4 py-3">
                  <button
                    onClick={() => onResetPassword(u)}
                    className="admin-button admin-button-secondary"
                  >
                    <KeyRound size={12} />
                    重置
                  </button>
                </td>
                <td className="px-4 py-3">
                  <button
                    onClick={() => setQuotaUser(u)}
                    className="admin-button admin-button-secondary"
                  >
                    编辑
                  </button>
                </td>
                <td className="px-4 py-3 text-[var(--muted-foreground)]">
                  {new Date(u.created_at).toLocaleString()}
                </td>
                <td className="px-4 py-3">
                  <button
                    onClick={() => onDeleteUser(u)}
                    className="admin-button rounded-md border border-red-500/30 px-2 py-1 text-xs text-red-500 hover:bg-red-500/10"
                  >
                    <Trash2 size={12} />
                    删除
                  </button>
                </td>
              </tr>
            ))}
            {filteredUsers.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-sm text-[var(--muted-foreground)]">
                  没有匹配的用户。
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="flex items-center justify-between border-t border-[var(--border)] px-4 py-3 text-xs text-[var(--muted-foreground)]">
          <span>显示 {filteredUsers.length} / 共 {users.length} 条</span>
          <span>当前为前端筛选，操作实时生效</span>
        </div>
      </div>
      {quotaUser && (
        <UserQuotaModal user={quotaUser} onClose={() => setQuotaUser(null)} />
      )}
    </>
  )
}

function WorkspacesTable({ workspaces }: { workspaces: AdminWorkspace[] }) {
  const navigate = useNavigate()
  const [quotaWorkspace, setQuotaWorkspace] = useState<AdminWorkspace | null>(null)
  const [quotaMap, setQuotaMap] = useState<Map<string, LLMQuotaResponse>>(new Map())
  const [sandboxes, setSandboxes] = useState<AdminSandbox[]>([])
  const [selectedId, setSelectedId] = useState(workspaces[0]?.id || '')
  const [query, setQuery] = useState('')
  const [segment, setSegment] = useState<'all' | 'active' | 'idle'>('all')
  const deferredQuery = useDeferredValue(query)

  useEffect(() => {
    if (workspaces.length === 0) return
    const fetchQuotas = async () => {
      const entries = await Promise.all(
        workspaces.map(async (ws) => {
          try {
            const q = await adminGetWorkspaceLLMQuota(ws.id)
            return [ws.id, q] as const
          } catch {
            return null
          }
        })
      )
      setQuotaMap(new Map(entries.filter((e): e is NonNullable<typeof e> => e !== null)))
    }
    fetchQuotas()
  }, [workspaces])

  useEffect(() => {
    adminListSandboxes().then(setSandboxes).catch(() => setSandboxes([]))
  }, [])

  const filteredWorkspaces = useMemo(() => {
    const keyword = deferredQuery.trim().toLowerCase()
    return workspaces.filter((ws) => {
      const matchedKeyword = !keyword || [ws.name, ws.owner?.email || '', ws.owner?.name || ''].some((value) => value.toLowerCase().includes(keyword))
      const matchedSegment = segment === 'all' || (segment === 'active' ? ws.sandbox_count > 0 : ws.sandbox_count === 0)
      return matchedKeyword && matchedSegment
    })
  }, [deferredQuery, segment, workspaces])

  const selectedWorkspace = workspaces.find((ws) => ws.id === selectedId) || filteredWorkspaces[0] || workspaces[0]
  const selectedSandboxes = selectedWorkspace ? sandboxes.filter((sandbox) => sandbox.workspace_id === selectedWorkspace.id) : []
  const activeCount = workspaces.filter((ws) => ws.sandbox_count > 0).length

  if (workspaces.length === 0) {
    return <div className="admin-section-card px-4 py-10 text-center text-sm text-[var(--muted-foreground)]">暂无工作区。</div>
  }
  return (
    <>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <div className="admin-section-card mb-4 grid gap-3 p-4 lg:grid-cols-[1fr_330px]">
            <label className="relative block">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索工作区或所有者"
                className="admin-input pl-9"
              />
            </label>
            <div className="flex overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--background)] p-1">
              {[
                ['all', `全部 ${workspaces.length}`],
                ['active', `有容器 ${activeCount}`],
                ['idle', `空闲 ${workspaces.length - activeCount}`],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSegment(value as 'all' | 'active' | 'idle')}
                  className={`flex-1 rounded-xl px-3 py-2 text-sm font-semibold transition-colors ${
                    segment === value
                      ? 'bg-[var(--admin-accent-soft)] text-[var(--admin-accent-strong)] shadow-sm'
                      : 'text-[var(--muted-foreground)] hover:bg-[var(--admin-accent-muted)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="admin-data-table overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">所有者</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">名称</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">容器数</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">RPD</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">配额</th>
                  <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">创建时间</th>
                </tr>
              </thead>
              <tbody>
                {filteredWorkspaces.map((ws) => {
                  const q = quotaMap.get(ws.id)
                  const effectiveMax = q?.workspace_quota?.max_rpd ?? q?.default_max_rpd ?? null
                  const used = q?.today_request_count ?? 0
                  const limitStr = effectiveMax === null ? '—' : effectiveMax === 0 ? '\u221E' : String(effectiveMax)
                  const maxSbxStr = ws.max_sandboxes === 0 ? '\u221E' : String(ws.max_sandboxes)
                  return (
                    <tr
                      key={ws.id}
                      onClick={() => setSelectedId(ws.id)}
                      className={`cursor-pointer ${selectedWorkspace?.id === ws.id ? 'bg-[var(--admin-accent-muted)] shadow-[inset_3px_0_0_var(--admin-accent)]' : ''}`}
                    >
                      <td className="px-4 py-3">
                        <OwnerAvatar owner={ws.owner} />
                      </td>
                      <td className="px-4 py-3 text-[var(--foreground)]">{ws.name}</td>
                      <td className="px-4 py-3">
                        <button
                          onClick={(event) => {
                            event.stopPropagation()
                            navigate(`/admin/workspaces/${ws.id}/sandboxes`)
                          }}
                          className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                        >
                          {ws.sandbox_count} / {maxSbxStr}
                          <ChevronRight size={14} className="ml-1 inline-block" />
                        </button>
                      </td>
                      <td className="px-4 py-3 text-[var(--muted-foreground)]">{q ? `${used} / ${limitStr}` : '—'}</td>
                      <td className="px-4 py-3">
                        <button
                          onClick={(event) => {
                            event.stopPropagation()
                            setQuotaWorkspace(ws)
                          }}
                          className="admin-button admin-button-secondary"
                        >
                          查看配额
                        </button>
                      </td>
                      <td className="px-4 py-3 text-[var(--muted-foreground)]">
                        {new Date(ws.created_at).toLocaleString()}
                      </td>
                    </tr>
                  )
                })}
                {filteredWorkspaces.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-sm text-[var(--muted-foreground)]">
                      没有匹配的工作区。
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <div className="flex items-center justify-between border-t border-[var(--border)] px-4 py-3 text-xs text-[var(--muted-foreground)]">
              <span>显示 {filteredWorkspaces.length} / 共 {workspaces.length} 条</span>
              <span>点击行可在右侧查看详情</span>
            </div>
          </div>
        </div>

        {selectedWorkspace && (
          <aside className="admin-side-panel overflow-hidden">
            <div className="border-b border-[var(--border)] px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="admin-page-title-icon h-12 w-12">
                  <Box size={22} />
                </div>
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold text-[var(--foreground)]">{selectedWorkspace.name}</h2>
                  <span className="mt-1 inline-flex rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">正常</span>
                </div>
              </div>
            </div>
            <div className="space-y-5 p-5">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <div className="text-xs text-[var(--muted-foreground)]">所有者</div>
                  <div className="mt-1"><OwnerAvatar owner={selectedWorkspace.owner} /></div>
                </div>
                <div>
                  <div className="text-xs text-[var(--muted-foreground)]">创建时间</div>
                  <div className="mt-1 text-[var(--foreground)]">{new Date(selectedWorkspace.created_at).toLocaleDateString()}</div>
                </div>
              </div>
              <div>
                <div className="mb-2 flex items-center justify-between text-sm">
                  <span className="text-[var(--foreground)]">容器使用情况</span>
                  <span className="text-[var(--muted-foreground)]">{selectedWorkspace.sandbox_count} / {selectedWorkspace.max_sandboxes || '\u221E'}</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--secondary)]">
                  <div
                    className="h-full rounded-full bg-[var(--admin-accent)]"
                    style={{ width: `${selectedWorkspace.max_sandboxes > 0 ? Math.min(100, Math.round((selectedWorkspace.sandbox_count / selectedWorkspace.max_sandboxes) * 100)) : 0}%` }}
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3 text-center">
                <MiniStat label="运行中" value={selectedSandboxes.filter((s) => s.status === 'running').length} />
                <MiniStat label="空闲" value={selectedSandboxes.filter((s) => s.status !== 'running').length} />
                <MiniStat label="总数" value={selectedSandboxes.length || selectedWorkspace.sandbox_count} />
              </div>
              <button
                type="button"
                onClick={() => navigate(`/admin/workspaces/${selectedWorkspace.id}/sandboxes`)}
                className="admin-action-button admin-action-button-primary w-full justify-center"
              >
                查看容器
                <ChevronRight size={15} />
              </button>
              <button
                type="button"
                onClick={() => setQuotaWorkspace(selectedWorkspace)}
                className="admin-action-button w-full justify-center"
              >
                编辑配额
              </button>
              <div className="border-t border-[var(--border)] pt-4">
                <div className="mb-3 flex items-center justify-between text-sm">
                  <span className="font-semibold text-[var(--foreground)]">工作区容器</span>
                  <span className="text-xs text-[var(--muted-foreground)]">{selectedSandboxes.length}</span>
                </div>
                <div className="space-y-2">
                  {selectedSandboxes.slice(0, 5).map((sandbox) => (
                    <div key={sandbox.id} className="rounded-2xl border border-[var(--border)] bg-[var(--background)]/55 px-3 py-3">
                      <div className="truncate text-sm font-semibold text-[var(--foreground)]">{sandbox.name}</div>
                      <div className="mt-1 flex items-center justify-between text-xs text-[var(--muted-foreground)]">
                        <span>{sandbox.id.slice(0, 8)}</span>
                        <span>{statusLabel(sandbox.status)}</span>
                      </div>
                    </div>
                  ))}
                  {selectedSandboxes.length === 0 && (
                    <div className="rounded-2xl border border-dashed border-[var(--border)] px-3 py-6 text-center text-sm text-[var(--muted-foreground)]">
                      该工作区暂无容器。
                    </div>
                  )}
                </div>
              </div>
            </div>
          </aside>
        )}
      </div>
      {quotaWorkspace && (
        <WorkspaceQuotaModal workspace={quotaWorkspace} onClose={() => setQuotaWorkspace(null)} />
      )}
    </>
  )
}

function SandboxesTable({ sandboxes }: { sandboxes: AdminSandbox[] }) {
  if (sandboxes.length === 0) {
    return <p className="text-sm text-[var(--muted-foreground)]">暂无容器。</p>
  }

  const statusColor = (status: string) => {
    switch (status) {
      case 'running':
        return 'bg-green-500/10 text-green-500'
      case 'paused':
        return 'bg-yellow-500/10 text-yellow-500'
      case 'offline':
        return 'bg-red-500/10 text-red-500'
      default:
        return 'bg-gray-500/10 text-[var(--muted-foreground)]'
    }
  }

  return (
    <div className="admin-data-table overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">名称</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">工作区 ID</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">节点</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">运行端点</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">类型</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">状态</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">创建时间</th>
              <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">最近活动</th>
          </tr>
        </thead>
        <tbody>
          {sandboxes.map((sbx) => (
            <tr key={sbx.id}>
              <td className="px-4 py-3 text-[var(--foreground)]">
                {sbx.name}
                {sbx.is_local && (
                  <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                    本地
                  </span>
                )}
              </td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">{sbx.workspace_id}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">{sbx.node_id || '—'}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">
                {sbx.runtime_host ? `${sbx.runtime_host}:${sbx.runtime_port || '-'}` : '—'}
              </td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{sbx.type}</td>
              <td className="px-4 py-3">
                <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusColor(sbx.status)}`}>
                  {sbx.status}
                </span>
              </td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">
                {new Date(sbx.created_at).toLocaleString()}
              </td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">
                {sbx.last_activity_at ? new Date(sbx.last_activity_at).toLocaleString() : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function GeneratedUsersPanel({ users, onClose }: { users: AdminGeneratedUser[]; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const text = users.map((user) => `${user.email},${user.password}`).join('\n')

  const copy = async () => {
    await copyText(text)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="admin-section-card mb-4 border-emerald-500/30 bg-emerald-500/10 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[var(--foreground)]">
            已生成 {users.length} 个用户账号
          </h2>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            密码只在本次生成结果里展示，请及时发给对应用户或保存到你的教学名单。
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={copy}
            className="rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
          >
            {copied ? '已复制' : '复制账号密码'}
          </button>
          <button
            onClick={onClose}
            className="rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
          >
            关闭
          </button>
        </div>
      </div>
      <div className="mt-3 max-h-56 overflow-auto rounded-md border border-[var(--border)] bg-[var(--background)]">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
              <th className="px-3 py-2 text-left font-medium text-[var(--muted-foreground)]">账号</th>
              <th className="px-3 py-2 text-left font-medium text-[var(--muted-foreground)]">密码</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id} className="border-b border-[var(--border)] last:border-b-0">
                <td className="px-3 py-2 font-mono text-[var(--foreground)]">{user.email}</td>
                <td className="px-3 py-2 font-mono text-[var(--foreground)]">{user.password}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ImportedNodesPanel({
  rows,
  headers,
  result,
  onClose,
}: {
  rows: Array<Record<string, string>>
  headers: string[]
  result: AdminBatchImportSandboxNodesResult
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)
  const tokenByNodeID = Object.fromEntries(result.results.map((item) => [item.node.id, getNodeToken(item.node)]))
  const exportedHeaders = headers.includes('token') ? headers : [...headers, 'token']
  const csvText = [
    exportedHeaders.join(','),
    ...rows.map((row) =>
      exportedHeaders
        .map((header) => csvEscape(header === 'token' ? tokenByNodeID[row.node_id] || row.token || '' : row[header] || ''))
        .join(','),
    ),
  ].join('\n')

  const copy = async () => {
    await copyText(csvText)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="admin-section-card mb-4 border-emerald-500/30 bg-emerald-500/10 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[var(--foreground)]">
            已处理 {result.results.length} 个节点
          </h2>
          <p className="mt-1 text-xs text-[var(--muted-foreground)]">
            新建 {result.created_count} 个，跳过 {result.skipped_count} 个。复制下面的内容即可作为 `nodes.tokens.csv` 使用。
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={copy}
            className="rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
          >
            {copied ? '已复制' : '复制 CSV'}
          </button>
          <button
            onClick={onClose}
            className="rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--secondary)]"
          >
            关闭
          </button>
        </div>
      </div>
      <div className="mt-3 max-h-60 overflow-auto rounded-md border border-[var(--border)] bg-[var(--background)] p-3">
        <pre className="whitespace-pre-wrap break-all font-mono text-xs text-[var(--foreground)]">{csvText}</pre>
      </div>
    </div>
  )
}

function BatchImportNodesModal({
  onClose,
  onImport,
}: {
  onClose: () => void
  onImport: (
    payload: AdminCreateSandboxNodeInput[],
    rows: Array<Record<string, string>>,
    headers: string[],
    skipExisting: boolean,
  ) => Promise<void>
}) {
  const backdropHandlers = useBackdropClose(onClose)
  const [text, setText] = useState('node_id,IP地址,用户名,服务器密码,port,enabled\nnode-1,1.2.3.4,ubuntu,secret,8090,1')
  const [cpuCores, setCpuCores] = useState('4')
  const [memoryGB, setMemoryGB] = useState('4')
  const [status, setStatus] = useState('online')
  const [skipExisting, setSkipExisting] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" {...backdropHandlers}>
      <div className={`${adminModalWideClass} flex max-h-[92vh] flex-col overflow-hidden`} onClick={(e) => e.stopPropagation()}>
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-lg font-semibold text-[var(--foreground)]">批量导入计算节点</h2>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            直接粘贴 `nodes.csv` 内容。系统会自动为缺失 token 的节点生成 token，并写入后台节点记录。
          </p>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <div className="grid gap-4 md:grid-cols-3">
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">默认 CPU 核数</span>
              <input value={cpuCores} onChange={(e) => setCpuCores(e.target.value)} className={inputClass} inputMode="decimal" />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">默认内存 GB</span>
              <input value={memoryGB} onChange={(e) => setMemoryGB(e.target.value)} className={inputClass} inputMode="decimal" />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-[var(--foreground)]">默认状态</span>
              <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputClass}>
                <option value="online">online</option>
                <option value="draining">draining</option>
                <option value="offline">offline</option>
              </select>
            </label>
          </div>

          <label className="mt-4 flex items-center gap-2 text-sm text-[var(--foreground)]">
            <input type="checkbox" checked={skipExisting} onChange={(e) => setSkipExisting(e.target.checked)} className="h-4 w-4" />
            已存在节点时跳过，不中断整批导入
          </label>

          <div className="mt-4">
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">CSV 文本</label>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="h-80 w-full resize-none rounded-2xl border border-[var(--border)] bg-[var(--background)] p-3 font-mono text-xs text-[var(--foreground)] outline-none focus:border-[var(--foreground)]"
            />
            <p className="mt-2 text-xs text-[var(--muted-foreground)]">
              至少包含 `node_id`、`IP地址`、`port`、`enabled`。像 `用户名`、`服务器密码` 这样的列会在导出结果里原样保留。
            </p>
          </div>

          {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--border)] px-5 py-4">
          <button
            onClick={onClose}
            className="admin-action-button"
          >
            取消
          </button>
          <button
            disabled={saving}
            onClick={async () => {
              const parsedCores = Number(cpuCores)
              const parsedMemory = Number(memoryGB)
              if (!Number.isFinite(parsedCores) || parsedCores <= 0 || !Number.isFinite(parsedMemory) || parsedMemory <= 0) {
                setError('默认 CPU 核数和内存 GB 必须为正数')
                return
              }
              try {
                const { headers, rows } = parseNodeImportCSV(text)
                const payload = rows
                  .filter((row) => parseNodeImportEnabled(row.enabled))
                  .map((row) => buildNodeImportPayload(row, parsedCores, parsedMemory, status))
                if (payload.length === 0) {
                  setError('没有可导入的启用节点')
                  return
                }
                setSaving(true)
                setError('')
                await onImport(payload, rows, headers, skipExisting)
              } catch (err) {
                setError(err instanceof Error ? err.message : '批量导入节点失败')
                setSaving(false)
              }
            }}
            className="admin-action-button admin-action-button-primary"
          >
            {saving ? '导入中...' : '开始导入'}
          </button>
        </div>
      </div>
    </div>
  )
}

function BatchGenerateUsersModal({
  onClose,
  onGenerate,
}: {
  onClose: () => void
  onGenerate: (payload: { count: number; prefix?: string; domain?: string; role?: string }) => Promise<void>
}) {
  const backdropHandlers = useBackdropClose(onClose)
  const [count, setCount] = useState('30')
  const [prefix, setPrefix] = useState('user')
  const [domain, setDomain] = useState('agentserver.local')
  const [role, setRole] = useState('user')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" {...backdropHandlers}>
      <div className={adminModalMediumClass} onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-2 text-lg font-semibold text-[var(--foreground)]">批量生成用户</h2>
        <p className="mb-4 text-sm text-[var(--muted-foreground)]">
          输入数量后，系统会自动生成可登录账号和随机密码，并为每个用户创建默认工作区。
        </p>
        <div className="flex flex-col gap-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">生成数量</label>
            <input
              type="number"
              min="1"
              max="500"
              value={count}
              onChange={(e) => setCount(e.target.value)}
              className={inputClass}
            />
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">单次最多生成 500 个账号。</p>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">账号前缀</label>
            <input
              type="text"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="user"
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--foreground)]">账号域名</label>
            <input
              type="text"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="agentserver.local"
              className={inputClass}
            />
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">
              生成示例：user1@agentserver.local、user2@agentserver.local。
            </p>
          </div>
          <select value={role} onChange={(e) => setRole(e.target.value)} className={inputClass}>
            <option value="user">用户</option>
            <option value="admin">管理员</option>
          </select>
          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              onClick={onClose}
              className="admin-action-button"
            >
              取消
            </button>
            <button
              disabled={saving}
              onClick={async () => {
                const parsed = parseInt(count, 10)
                if (!Number.isFinite(parsed) || parsed < 1 || parsed > 500) {
                  setError('生成数量必须在 1 到 500 之间')
                  return
                }
                setSaving(true)
                setError('')
                try {
                  await onGenerate({
                    count: parsed,
                    prefix: prefix.trim() || undefined,
                    domain: domain.trim() || undefined,
                    role,
                  })
                } catch (err) {
                  setError(err instanceof Error ? err.message : '批量生成用户失败')
                  setSaving(false)
                }
              }}
              className="admin-action-button admin-action-button-primary"
            >
              {saving ? '生成中...' : '生成用户'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function CreateUserModal({
  onClose,
  onCreate,
}: {
  onClose: () => void
  onCreate: (payload: { email: string; password: string; name?: string; role?: string }) => Promise<void>
}) {
  const backdropHandlers = useBackdropClose(onClose)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState('user')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" {...backdropHandlers}>
      <div className={adminModalMediumClass} onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-semibold text-[var(--foreground)]">创建用户账号</h2>
        <div className="flex flex-col gap-4">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="user@example.com"
            className={inputClass}
          />
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="用户姓名"
            className={inputClass}
          />
          <input
            type="text"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="初始密码"
            className={inputClass}
          />
          <select value={role} onChange={(e) => setRole(e.target.value)} className={inputClass}>
            <option value="user">用户</option>
            <option value="admin">管理员</option>
          </select>
          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              onClick={onClose}
              className="admin-action-button"
            >
              取消
            </button>
            <button
              disabled={!email.trim() || !password.trim() || saving}
              onClick={async () => {
                setSaving(true)
                setError('')
                try {
                  await onCreate({
                    email: email.trim(),
                    password: password.trim(),
                    name: name.trim() || undefined,
                    role,
                  })
                } catch (err) {
                  setError(err instanceof Error ? err.message : '创建用户失败')
                  setSaving(false)
                }
              }}
              className="admin-action-button admin-action-button-primary"
            >
              {saving ? '创建中...' : '创建'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function ResetPasswordModal({
  user,
  onClose,
  onConfirm,
}: {
  user: AdminUser
  onClose: () => void
  onConfirm: (password: string) => Promise<void>
}) {
  const backdropHandlers = useBackdropClose(onClose)
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" {...backdropHandlers}>
      <div className={adminModalNarrowClass} onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-2 text-lg font-semibold text-[var(--foreground)]">重置密码</h2>
        <p className="mb-4 text-sm text-[var(--muted-foreground)]">{user.email}</p>
        <div className="flex flex-col gap-4">
          <input
            type="text"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="新密码"
            className={inputClass}
          />
          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              onClick={onClose}
              className="admin-action-button"
            >
              取消
            </button>
            <button
              disabled={!password.trim() || saving}
              onClick={async () => {
                setSaving(true)
                setError('')
                try {
                  await onConfirm(password.trim())
                } catch (err) {
                  setError(err instanceof Error ? err.message : '重置密码失败')
                  setSaving(false)
                }
              }}
              className="admin-action-button admin-action-button-primary"
            >
              {saving ? '保存中...' : '更新密码'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function DeleteUserModal({
  user,
  onClose,
  onConfirm,
}: {
  user: AdminUser
  onClose: () => void
  onConfirm: () => Promise<void>
}) {
  const backdropHandlers = useBackdropClose(onClose)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" {...backdropHandlers}>
      <div className={adminModalNarrowClass} onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-2 text-lg font-semibold text-[var(--foreground)]">删除用户</h2>
        <p className="text-sm text-[var(--muted-foreground)]">
          确认删除用户 <span className="font-medium text-[var(--foreground)]">{user.email}</span>？
        </p>
        <p className="mt-2 text-sm text-red-500">删除后，该用户的登录凭据、令牌、成员关系和个人配额会同步移除。</p>
        {error && <p className="mt-4 text-sm text-red-400">{error}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="admin-action-button"
          >
            取消
          </button>
          <button
            disabled={saving}
            onClick={async () => {
              setSaving(true)
              setError('')
              try {
                await onConfirm()
              } catch (err) {
                setError(err instanceof Error ? err.message : '删除用户失败')
                setSaving(false)
              }
            }}
            className="admin-action-button border border-red-500/30 bg-red-500 px-4 py-2 text-sm font-medium text-[var(--foreground)] hover:bg-red-600 disabled:opacity-50"
          >
            {saving ? '删除中...' : '确认删除'}
          </button>
        </div>
      </div>
    </div>
  )
}

const inputClass = 'admin-input'
const adminCardClass = 'admin-ui-card'
const adminCardHeaderClass = 'admin-ui-card-header'
const adminSecondaryButtonClass = 'admin-button admin-button-secondary'
const adminPrimaryButtonClass = 'admin-button admin-button-primary'
const adminModalClass = 'console-modal-panel w-full p-6'
const adminModalNarrowClass = `${adminModalClass} max-w-sm`
const adminModalMediumClass = `${adminModalClass} max-w-md`
const adminModalWideClass = `${adminModalClass} max-w-4xl`

type AdminModelRow = {
  key: string
  id: string
  name: string
  type: LLMModelType | 'custom'
  customType: string
  context: string
  output: string
  default: boolean
  advancedOpen: boolean
  toolCall: boolean
  temperature: boolean
  reasoning: boolean
  interleaved: LLMThinkingField
  attachment: boolean
  inputText: boolean
  inputImage: boolean
  inputAudio: boolean
  inputVideo: boolean
  inputPdf: boolean
  outputText: boolean
  outputImage: boolean
  outputAudio: boolean
  outputVideo: boolean
  outputPdf: boolean
}

type AdminLLMSourceCard = Omit<LLMSource, 'models'> & {
  key: string
  enabled: boolean
  collapsed: boolean
  models: AdminModelRow[]
}

const adminModelTypes: { value: LLMModelType | 'custom'; label: string }[] = [
  { value: 'chat', label: '通用对话' },
  { value: 'code', label: '代码模型' },
  { value: 'reasoning', label: '推理模型' },
  { value: 'vision', label: '视觉模型' },
  { value: 'embedding', label: '向量模型' },
  { value: 'rerank', label: '重排模型' },
  { value: 'audio', label: '音频模型' },
  { value: 'custom', label: '自定义' },
]

function normalizeAdminModelType(value: unknown): LLMModelType | 'custom' {
  return adminModelTypes.some((item) => item.value === value) ? value as LLMModelType | 'custom' : 'chat'
}

function adminModelPreset(type: LLMModelType | 'custom') {
  const conversational = !['embedding', 'rerank'].includes(type)
  return {
    toolCall: conversational,
    temperature: conversational,
    reasoning: type === 'reasoning',
    interleaved: (type === 'reasoning' ? 'reasoning_content' : 'off') as LLMThinkingField,
    attachment: type === 'vision',
    inputText: true,
    inputImage: type === 'vision',
    inputAudio: type === 'audio',
    inputVideo: false,
    inputPdf: type === 'vision',
    outputText: conversational,
    outputImage: false,
    outputAudio: type === 'audio',
    outputVideo: false,
    outputPdf: false,
  }
}

function createModelRow(model?: Partial<LLMModel>, patch: Partial<AdminModelRow> = {}): AdminModelRow {
  const rawType = model?.type || model?.category || 'chat'
  const normalizedType = normalizeAdminModelType(rawType)
  const type = adminModelTypes.some((item) => item.value === rawType) ? normalizedType : 'custom'
  const input = model?.modalities?.input
  const output = model?.modalities?.output
  const reasoning = typeof model?.reasoning === 'boolean' ? model.reasoning : type === 'reasoning'
  const preset = adminModelPreset(type)
  return {
    key: `model-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    id: model?.id || '',
    name: model?.name || model?.id || '',
    type,
    customType: type === 'custom' ? String(rawType || '') : '',
    context: String(model?.limit?.context || 128000),
    output: String(model?.limit?.output || 8192),
    default: false,
    advancedOpen: false,
    ...preset,
    reasoning,
    interleaved: reasoning
      ? ((model?.interleaved?.field === 'reasoning_details' ? 'reasoning_details' : 'reasoning_content') as LLMThinkingField)
      : 'off',
    toolCall: typeof model?.tool_call === 'boolean' ? model.tool_call : preset.toolCall,
    temperature: typeof model?.temperature === 'boolean' ? model.temperature : preset.temperature,
    attachment: typeof model?.attachment === 'boolean' ? model.attachment : preset.attachment,
    inputText: input ? input.includes('text') : preset.inputText,
    inputImage: input ? input.includes('image') : preset.inputImage,
    inputAudio: input ? input.includes('audio') : preset.inputAudio,
    inputVideo: input ? input.includes('video') : preset.inputVideo,
    inputPdf: input ? input.includes('pdf') : preset.inputPdf,
    outputText: output ? output.includes('text') : preset.outputText,
    outputImage: output ? output.includes('image') : preset.outputImage,
    outputAudio: output ? output.includes('audio') : preset.outputAudio,
    outputVideo: output ? output.includes('video') : preset.outputVideo,
    outputPdf: output ? output.includes('pdf') : preset.outputPdf,
    ...patch,
  }
}

function createEmptySource(index = 1): AdminLLMSourceCard {
  return {
    key: `source-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    id: index === 1 ? 'intranet' : `intranet-${index}`,
    name: index === 1 ? '内网接口' : `内网接口 ${index}`,
    base_url: '',
    api_key: '',
    enabled: false,
    collapsed: false,
    models: [createModelRow()],
  }
}

function sourceFromConfig(source: LLMSource, index: number): AdminLLMSourceCard {
  return {
    key: source.id || `source-${index + 1}`,
    id: source.id || `source-${index + 1}`,
    name: source.name || source.id || `内网接口 ${index + 1}`,
    base_url: source.base_url || '',
    api_key: '',
    enabled: source.enabled ?? true,
    collapsed: source.collapsed ?? true,
    models: source.models && source.models.length > 0
      ? source.models.map((model, modelIdx) => createModelRow(model, { default: index === 0 && modelIdx === 0 }))
      : [createModelRow()],
  }
}

function enabledModalities(row: AdminModelRow, direction: 'input' | 'output') {
  if (direction === 'input') {
    return [
      row.inputText && 'text',
      row.inputImage && 'image',
      row.inputAudio && 'audio',
      row.inputVideo && 'video',
      row.inputPdf && 'pdf',
    ].filter(Boolean) as string[]
  }
  return [
    row.outputText && 'text',
    row.outputImage && 'image',
    row.outputAudio && 'audio',
    row.outputVideo && 'video',
    row.outputPdf && 'pdf',
  ].filter(Boolean) as string[]
}

function toLLMModel(row: AdminModelRow): LLMModel {
  const context = parseInt(row.context, 10)
  const output = parseInt(row.output, 10)
  const type = row.type === 'custom' ? row.customType.trim() || 'custom' : row.type
  return {
    id: row.id.trim(),
    name: row.name.trim() || row.id.trim(),
    type,
    category: type,
    tool_call: row.toolCall,
    temperature: row.temperature,
    reasoning: row.reasoning,
    interleaved: row.reasoning && row.interleaved !== 'off' ? { field: row.interleaved } : undefined,
    attachment: row.attachment,
    modalities: {
      input: enabledModalities(row, 'input'),
      output: enabledModalities(row, 'output'),
    },
    limit: {
      context: Number.isFinite(context) && context > 0 ? context : 128000,
      output: Number.isFinite(output) && output > 0 ? output : 8192,
    },
  }
}

function AdminPlatformLLMConfigPanel() {
  const [config, setConfig] = useState<WorkspaceLLMConfig | null>(null)
  const [sources, setSources] = useState<AdminLLMSourceCard[]>([createEmptySource()])
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const [testingKey, setTestingKey] = useState('')
  const [testResult, setTestResult] = useState<Record<string, { ok: boolean; message: string }>>({})

  const load = () => {
    adminGetPlatformLLMConfig().then((cfg) => {
      setConfig(cfg)
      setSources(cfg.sources && cfg.sources.length > 0 ? cfg.sources.map(sourceFromConfig) : [createEmptySource()])
    }).catch(() => setConfig({ configured: false }))
  }

  useEffect(() => { load() }, [])

  const stats = useMemo(() => {
    const enabled = sources.filter((source) => source.enabled).length
    const models = sources.flatMap((source) => source.models).filter((model) => model.id.trim()).length
    const chat = sources.flatMap((source) => source.enabled ? source.models : []).filter((model) => model.id.trim() && model.outputText).length
    return { enabled, models, chat }
  }, [sources])

  const addSource = () => setSources((prev) => [...prev, createEmptySource(prev.length + 1)])
  const removeSource = (idx: number) => setSources((prev) => prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev)
  const patchSource = (idx: number, patch: Partial<AdminLLMSourceCard>) => {
    setSources((prev) => prev.map((source, i) => (i === idx ? { ...source, ...patch } : source)))
  }
  const addModel = (sourceIdx: number) => {
    setSources((prev) => prev.map((source, i) => (
      i === sourceIdx ? { ...source, models: [...source.models, createModelRow()] } : source
    )))
  }
  const removeModel = (sourceIdx: number, modelIdx: number) => {
    setSources((prev) => prev.map((source, i) => (
      i === sourceIdx ? { ...source, models: source.models.filter((_, idx) => idx !== modelIdx) } : source
    )))
  }
  const updateModel = (sourceIdx: number, modelIdx: number, patch: Partial<AdminModelRow>) => {
    setSources((prev) => prev.map((source, i) => {
      if (i !== sourceIdx) return source
      return {
        ...source,
        models: source.models.map((model, idx) => (idx === modelIdx ? { ...model, ...patch } : model)),
      }
    }))
  }
  const setDefaultModel = (sourceIdx: number, modelIdx: number) => {
    setSources((prev) => prev.map((source, i) => ({
      ...source,
      enabled: i === sourceIdx ? true : source.enabled,
      models: source.models.map((model, idx) => ({ ...model, default: i === sourceIdx && idx === modelIdx })),
    })))
  }

  const testEndpoint = async (source: AdminLLMSourceCard) => {
    if (!source.base_url.trim()) {
      setTestResult((prev) => ({ ...prev, [source.key]: { ok: false, message: '请先填写接口地址。' } }))
      return
    }
    setTestingKey(source.key)
    try {
      const result = await adminTestPlatformLLMConfigSource({
        id: source.id.trim(),
        name: source.name.trim(),
        base_url: source.base_url.trim(),
        api_key: source.api_key?.trim() || '',
        enabled: source.enabled,
        collapsed: source.collapsed,
        models: source.models.filter((model) => model.id.trim()).map(toLLMModel),
      })
      setTestResult((prev) => ({ ...prev, [source.key]: { ok: true, message: result.message || '连接成功。' } }))
    } catch (err) {
      setTestResult((prev) => ({
        ...prev,
        [source.key]: { ok: false, message: err instanceof Error ? err.message : '连接失败，可能是网络或 CORS 限制。' },
      }))
    } finally {
      setTestingKey('')
    }
  }

  const handleSave = async () => {
    const validSources = sources
      .map((source, idx): LLMSource => ({
        id: source.id.trim() || `source-${idx + 1}`,
        name: source.name.trim() || `模型源 ${idx + 1}`,
        base_url: source.base_url.trim(),
        api_key: source.api_key?.trim() || '',
        enabled: source.enabled,
        collapsed: source.collapsed,
        models: source.models.filter((model) => model.id.trim()).map(toLLMModel),
      }))
      .filter((source) => source.base_url || source.models.length > 0 || source.api_key)
    if (validSources.length === 0) {
      setError('至少配置一个模型源。')
      return
    }
    for (const source of validSources) {
      if (!source.base_url) {
        setError(`模型源“${source.name}”需要填写基础地址。`)
        return
      }
      if (!source.api_key && !(config?.configured && (config.sources || []).some((existing) => existing.id === source.id))) {
        setError(`模型源“${source.name}”首次配置需要填写 API Key。`)
        return
      }
      if (source.models.length === 0) {
        setError(`模型源“${source.name}”至少添加一个模型。`)
        return
      }
    }
    const enabledChatModels = validSources.flatMap((source) => source.enabled === false ? [] : source.models.filter((model) => model.modalities?.output?.includes('text')))
    if (validSources.some((source) => source.enabled !== false) && enabledChatModels.length === 0) {
      setError('已启用的接口中至少需要一个支持文本输出的模型。')
      return
    }
    const defaultRef = sources.flatMap((source, sourceIdx) => source.models.map((model, modelIdx) => ({ sourceIdx, modelIdx, model }))).find((item) => item.model.default)
    const orderedSources = defaultRef
      ? validSources.map((source, sourceIdx) => {
        if (sourceIdx !== defaultRef.sourceIdx) return source
        const models = [...source.models]
        const [model] = models.splice(defaultRef.modelIdx, 1)
        return { ...source, models: model ? [model, ...models] : source.models }
      }).sort((a, b) => (a.id === validSources[defaultRef.sourceIdx]?.id ? -1 : b.id === validSources[defaultRef.sourceIdx]?.id ? 1 : 0))
      : validSources
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const updated = await adminSetPlatformLLMConfig({
        sources: orderedSources,
      })
      setConfig(updated)
      setSources(updated.sources && updated.sources.length > 0 ? updated.sources.map(sourceFromConfig) : [createEmptySource()])
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请检查地址、密钥和模型信息。')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm('确定要移除平台默认模型配置吗？移除后将回退到 .env/llmproxy 默认配置。')) return
    setSaving(true)
    setError('')
    try {
      await adminDeletePlatformLLMConfig()
      setConfig({ configured: false })
      setSources([createEmptySource()])
    } catch {
      setError('移除失败。')
    } finally {
      setSaving(false)
    }
  }

  if (!config) return <LoadingSpinner />

  return (
    <section className={`${adminCardClass} overflow-hidden`}>
      <div className={`${adminCardHeaderClass} flex flex-wrap items-start justify-between gap-4`}>
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-[var(--foreground)]">
            <KeyRound size={16} />
            平台默认模型
          </h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-[var(--muted-foreground)]">
            配置平台级 OpenAI 兼容接口。新建 AntCode 容器会默认使用这里的接口、模型类型、thinking 和高级能力；工作区单独配置时会覆盖这里。
          </p>
        </div>
        {config.configured && (
          <button
            type="button"
            onClick={handleDelete}
            disabled={saving}
            className="rounded-md border border-red-500/20 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-500 transition-colors hover:bg-red-500/20 disabled:opacity-50"
          >
            移除配置
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 border-b border-[var(--border)] bg-[var(--admin-accent-muted)] px-5 py-4 md:grid-cols-4">
        <AdminStatTile label="接口" value={sources.length} />
        <AdminStatTile label="已启用" value={stats.enabled} tone="success" />
        <AdminStatTile label="已配置模型" value={stats.models} />
        <AdminStatTile label="聊天可用" value={stats.chat} />
      </div>

      <div className="px-5 py-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
          <div>
            <label className="text-sm font-semibold text-[var(--foreground)]">模型源列表</label>
            <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">
              每个模型源可接入不同地址的内网 API。模型代号必须填写上游接口返回的真实 model id，显示名称仅用于页面展示。
            </p>
          </div>
          <button type="button" onClick={addSource} className={adminSecondaryButtonClass}>
            <Plus size={13} /> 添加接口
          </button>
        </div>
        <div className="mt-3 flex flex-col gap-3">
          {sources.map((source, sourceIdx) => (
            <div key={source.key} className="admin-section-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--admin-surface-solid)] px-4 py-3">
                <button type="button" onClick={() => patchSource(sourceIdx, { collapsed: !source.collapsed })} className="flex min-w-0 items-center gap-2 text-left">
                  {source.collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
                  <span className="truncate text-sm font-medium text-[var(--foreground)]">{source.name || '未命名接口'}</span>
                  {source.enabled && <span className="rounded bg-[var(--admin-accent-soft)] px-1.5 py-0.5 text-xs text-[var(--admin-accent-strong)]">已启用</span>}
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-xs text-[var(--foreground)]">
                    <input type="checkbox" checked={source.enabled} onChange={(e) => patchSource(sourceIdx, { enabled: e.target.checked })} />
                    启用接口
                  </label>
                  <button type="button" onClick={() => testEndpoint(source)} disabled={testingKey === source.key} className={adminSecondaryButtonClass}>
                    {testingKey === source.key ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} 测试连接
                  </button>
                  <button type="button" onClick={() => addModel(sourceIdx)} className={adminSecondaryButtonClass}>
                    <Plus size={13} /> 添加模型
                  </button>
                  <button type="button" onClick={() => removeSource(sourceIdx)} disabled={sources.length <= 1} aria-label="删除模型源" className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-red-500/10 hover:text-red-500 disabled:opacity-40">
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
              {testResult[source.key] && (
                <div className={`mx-4 mt-3 rounded-md border px-3 py-2 text-xs ${testResult[source.key].ok ? 'border-emerald-500/20 bg-emerald-500/5 text-emerald-500' : 'border-red-500/20 bg-red-500/5 text-red-500'}`}>
                  {testResult[source.key].message}
                </div>
              )}
              {source.collapsed ? (
                <div className="flex flex-wrap gap-2 px-4 py-3">
                  {source.models.map((model) => <span key={model.key} className="rounded-md border border-[var(--border)] bg-[var(--admin-surface-solid)] px-2 py-1 text-xs">{model.name || model.id || '未填写模型'}</span>)}
                </div>
              ) : (
                <div className="px-4 py-4">
                  <div className="grid gap-3 md:grid-cols-2">
                    <LabeledInput label="接口名称">
                      <input value={source.name} onChange={(e) => patchSource(sourceIdx, { name: e.target.value })} placeholder="例如 GLM 网关" className={inputClass} />
                    </LabeledInput>
                    <LabeledInput label="配置 ID">
                      <input value={source.id} onChange={(e) => patchSource(sourceIdx, { id: e.target.value })} placeholder="例如 glm-gateway" className={inputClass} />
                    </LabeledInput>
                    <div className="md:col-span-2">
                      <LabeledInput label="接口地址">
                        <input value={source.base_url} onChange={(e) => patchSource(sourceIdx, { base_url: e.target.value })} placeholder="http://10.2.164.106:8085/v1" className={inputClass} />
                      </LabeledInput>
                      <p className="mt-1 text-xs text-[var(--muted-foreground)]">OpenAI 兼容接口通常类似 http://IP:PORT/v1。</p>
                    </div>
                    <div className="md:col-span-2">
                      <LabeledInput label="API Key">
                        <input type="password" value={source.api_key || ''} onChange={(e) => patchSource(sourceIdx, { api_key: e.target.value })} placeholder={config.configured && (config.sources || []).some((item) => item.id === source.id) ? '留空则保留当前密钥' : '可按接口要求填写'} className={inputClass} />
                      </LabeledInput>
                    </div>
                  </div>
                  <div className="mt-4 space-y-3">
                    {source.models.map((model, modelIdx) => (
                      <div key={model.key} className="rounded-md border border-[var(--border)] bg-[var(--admin-surface-solid)] p-3">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <input type="radio" checked={model.default} onChange={() => setDefaultModel(sourceIdx, modelIdx)} />
                            <span className="text-sm font-medium">{model.name || model.id || `模型 ${modelIdx + 1}`}</span>
                            <span className="rounded bg-[var(--admin-accent-muted)] px-1.5 py-0.5 text-xs text-[var(--muted-foreground)]">{adminModelTypes.find((item) => item.value === model.type)?.label || model.type}</span>
                          </div>
                          <button type="button" onClick={() => removeModel(sourceIdx, modelIdx)} disabled={source.models.length <= 1} aria-label="删除模型" className="rounded-md p-1.5 text-[var(--muted-foreground)] hover:bg-[var(--secondary)] disabled:opacity-40"><Trash2 size={14} /></button>
                        </div>
                        <div className="grid gap-3 md:grid-cols-2">
                          <LabeledInput label="模型 ID">
                            <input value={model.id} onChange={(e) => updateModel(sourceIdx, modelIdx, { id: e.target.value })} placeholder="例如 deepseek-v4-pro" className={inputClass} />
                          </LabeledInput>
                          <LabeledInput label="显示名称">
                            <input value={model.name} onChange={(e) => updateModel(sourceIdx, modelIdx, { name: e.target.value })} placeholder="页面展示名称" className={inputClass} />
                          </LabeledInput>
                          <LabeledInput label="模型类型">
                            <select value={model.type} onChange={(e) => {
                              const type = e.target.value as LLMModelType | 'custom'
                              updateModel(sourceIdx, modelIdx, { type, ...adminModelPreset(type) })
                            }} className={inputClass}>
                              {adminModelTypes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                            </select>
                          </LabeledInput>
                          {model.type === 'custom' ? (
                            <LabeledInput label="自定义类型">
                              <input value={model.customType} onChange={(e) => updateModel(sourceIdx, modelIdx, { customType: e.target.value })} placeholder="自定义类型" className={inputClass} />
                            </LabeledInput>
                          ) : <div />}
                          <LabeledInput label="上下文长度">
                            <input value={model.context} onChange={(e) => updateModel(sourceIdx, modelIdx, { context: e.target.value })} placeholder="128000" className={inputClass} />
                          </LabeledInput>
                          <LabeledInput label="最大输出">
                            <input value={model.output} onChange={(e) => updateModel(sourceIdx, modelIdx, { output: e.target.value })} placeholder="8192" className={inputClass} />
                          </LabeledInput>
                        </div>
                        <button type="button" onClick={() => updateModel(sourceIdx, modelIdx, { advancedOpen: !model.advancedOpen })} className="mt-3 inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                          {model.advancedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} 高级设置
                        </button>
                        {model.advancedOpen && (
                          <div className="mt-3 grid gap-3 text-sm md:grid-cols-3">
                            <div className="space-y-2">
                              <div className="text-xs font-medium text-[var(--muted-foreground)]">模型能力</div>
                              <label className="flex gap-2"><input type="checkbox" checked={model.toolCall} onChange={(e) => updateModel(sourceIdx, modelIdx, { toolCall: e.target.checked })} />工具调用</label>
                              <label className="flex gap-2"><input type="checkbox" checked={model.temperature} onChange={(e) => updateModel(sourceIdx, modelIdx, { temperature: e.target.checked })} />温度参数</label>
                              <label className="flex gap-2"><input type="checkbox" checked={model.reasoning} onChange={(e) => updateModel(sourceIdx, modelIdx, { reasoning: e.target.checked, interleaved: e.target.checked ? 'reasoning_content' : 'off' })} />推理输出</label>
                              <label className="flex gap-2"><input type="checkbox" checked={model.attachment} onChange={(e) => updateModel(sourceIdx, modelIdx, { attachment: e.target.checked })} />附件输入</label>
                              {model.reasoning && <select className={inputClass} value={model.interleaved} onChange={(e) => updateModel(sourceIdx, modelIdx, { interleaved: e.target.value as LLMThinkingField })}><option value="reasoning_content">reasoning_content</option><option value="reasoning_details">reasoning_details</option></select>}
                            </div>
                            <div className="space-y-2">
                              <div className="text-xs font-medium text-[var(--muted-foreground)]">输入模态</div>
                              {(['Text','Image','Audio','Video','Pdf'] as const).map((name) => {
                                const key = `input${name}` as keyof AdminModelRow
                                return <label key={name} className="flex gap-2"><input type="checkbox" checked={Boolean(model[key])} onChange={(e) => updateModel(sourceIdx, modelIdx, { [key]: e.target.checked } as Partial<AdminModelRow>)} />{name === 'Pdf' ? 'PDF' : name === 'Text' ? '文本' : name === 'Image' ? '图片' : name === 'Audio' ? '音频' : '视频'}</label>
                              })}
                            </div>
                            <div className="space-y-2">
                              <div className="text-xs font-medium text-[var(--muted-foreground)]">输出模态</div>
                              {(['Text','Image','Audio','Video','Pdf'] as const).map((name) => {
                                const key = `output${name}` as keyof AdminModelRow
                                return <label key={name} className="flex gap-2"><input type="checkbox" checked={Boolean(model[key])} onChange={(e) => updateModel(sourceIdx, modelIdx, { [key]: e.target.checked } as Partial<AdminModelRow>)} />{name === 'Pdf' ? 'PDF' : name === 'Text' ? '文本' : name === 'Image' ? '图片' : name === 'Audio' ? '音频' : '视频'}</label>
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {error && <div className="mx-5 mb-4 rounded-md border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-500">{error}</div>}

      <div className="flex justify-end border-t border-[var(--border)] bg-[var(--admin-accent-muted)] px-5 py-4">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className={adminPrimaryButtonClass}
        >
          {saving ? '保存中…' : saved ? '已保存' : '保存平台模型'}
        </button>
      </div>
    </section>
  )
}

function AdminStatTile({ label, value, tone = 'normal' }: { label: string; value: number | string; tone?: 'normal' | 'success' }) {
  return (
    <div className="admin-stat-tile px-3 py-2">
      <div className="text-xs text-[var(--muted-foreground)]">{label}</div>
      <div className={`mt-1 text-base font-semibold ${tone === 'success' ? 'text-[var(--admin-accent-strong)]' : 'text-[var(--foreground)]'}`}>{value}</div>
    </div>
  )
}

function LabeledInput({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-[var(--muted-foreground)]">{label}</span>
      {children}
    </label>
  )
}

function SettingsTab() {
  const [activeSection, setActiveSection] = useState('models')
  const [defaults, setDefaults] = useState<QuotaDefaults | null>(null)
  const [maxWs, setMaxWs] = useState('')
  const [maxSbx, setMaxSbx] = useState('')
  const [maxSandboxCpu, setMaxSandboxCpu] = useState('')
  const [maxSandboxMemory, setMaxSandboxMemory] = useState('')
  const [maxIdleTimeout, setMaxIdleTimeout] = useState('')
  const [wsMaxTotalCpu, setWsMaxTotalCpu] = useState('')
  const [wsMaxTotalMemory, setWsMaxTotalMemory] = useState('')
  const [wsMaxIdleTimeout, setWsMaxIdleTimeout] = useState('')
  const [maxWorkspaceDriveSize, setMaxWorkspaceDriveSize] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    adminGetQuotaDefaults().then((d) => {
      setDefaults(d)
      setMaxWs(String(d.max_workspaces_per_user))
      setMaxSbx(String(d.max_sandboxes_per_workspace))
      setMaxSandboxCpu(millicoresToCoresInput(d.max_sandbox_cpu))
      setMaxSandboxMemory(bytesToGBInput(d.max_sandbox_memory))
      setMaxIdleTimeout(secondsToMinutesInput(d.max_idle_timeout))
      setWsMaxTotalCpu(millicoresToCoresInput(d.ws_max_total_cpu))
      setWsMaxTotalMemory(bytesToGBInput(d.ws_max_total_memory))
      setWsMaxIdleTimeout(secondsToMinutesInput(d.ws_max_idle_timeout))
      setMaxWorkspaceDriveSize(bytesToGBInput(d.max_workspace_drive_size))
    }).catch(() => {})
  }, [])

  const handleSave = async () => {
    const ws = parseInt(maxWs, 10)
    const sbx = parseInt(maxSbx, 10)
    if (isNaN(ws) || ws < 0 || isNaN(sbx) || sbx < 0) return
    setSaving(true)
    try {
      const cpu = coresInputToMillicores(maxSandboxCpu)
      const mem = gbInputToBytes(maxSandboxMemory)
      const idle = minutesInputToSeconds(maxIdleTimeout)
      const totalCpu = coresInputToMillicores(wsMaxTotalCpu)
      const totalMem = gbInputToBytes(wsMaxTotalMemory)
      const totalIdle = minutesInputToSeconds(wsMaxIdleTimeout)
      const driveSize = gbInputToBytes(maxWorkspaceDriveSize)
      const updated = await adminSetQuotaDefaults({
        max_workspaces_per_user: ws,
        max_sandboxes_per_workspace: sbx,
        ...(cpu !== undefined ? { max_sandbox_cpu: cpu } : {}),
        ...(mem !== undefined ? { max_sandbox_memory: mem } : {}),
        ...(idle !== undefined ? { max_idle_timeout: idle } : {}),
        ...(totalCpu !== undefined ? { ws_max_total_cpu: totalCpu } : {}),
        ...(totalMem !== undefined ? { ws_max_total_memory: totalMem } : {}),
        ...(totalIdle !== undefined ? { ws_max_idle_timeout: totalIdle } : {}),
        ...(driveSize !== undefined ? { max_workspace_drive_size: driveSize } : {}),
      })
      setDefaults(updated)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch {
      // ignore
    } finally {
      setSaving(false)
    }
  }

  if (!defaults) return <LoadingSpinner />

  const settingsSections = [
    { id: 'models', label: '平台默认模型' },
    { id: 'limits', label: '系统默认限制' },
    { id: 'storage', label: '存储与预算' },
    { id: 'alerts', label: '通知与告警' },
    { id: 'security', label: '安全与访问' },
    { id: 'system', label: '系统信息' },
  ]

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5">
      <AdminPageIntro
        icon={<Settings size={28} />}
        title="系统设置"
        description="配置平台默认模型和系统级资源限制，配额字段填 0 表示不限。"
      />

      <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="admin-side-panel h-fit p-3">
          <div className="mb-2 px-3 py-2 text-xs font-semibold text-[var(--muted-foreground)]">设置导航</div>
          <div className="flex flex-col gap-1">
            {settingsSections.map((section) => (
              <button
                key={section.id}
                type="button"
                onClick={() => setActiveSection(section.id)}
                className={`rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition-colors ${
                  activeSection === section.id
                    ? 'bg-[var(--admin-accent-soft)] text-[var(--admin-accent-strong)] shadow-[inset_3px_0_0_var(--admin-accent)]'
                    : 'text-[var(--muted-foreground)] hover:bg-[var(--admin-accent-muted)] hover:text-[var(--foreground)]'
                }`}
              >
                {section.label}
              </button>
            ))}
          </div>
        </aside>

        <div className="min-w-0 space-y-5">
          {activeSection === 'models' && <AdminPlatformLLMConfigPanel />}

          {activeSection === 'limits' && (
            <section className={`${adminCardClass} overflow-hidden`}>
              <div className={`${adminCardHeaderClass} flex flex-wrap items-start justify-between gap-4`}>
                <div>
                  <h2 className="text-base font-semibold text-[var(--foreground)]">系统默认限制</h2>
                  <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                    这些限制默认作用于所有用户和工作区，单独配置的工作区配额会覆盖这里。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className={adminPrimaryButtonClass}
                >
                  {saving ? '保存中…' : saved ? '已保存' : '保存限制'}
                </button>
              </div>

              <div className="grid gap-5 bg-[var(--admin-accent-muted)]/40 p-5 xl:grid-cols-[0.9fr_1.1fr]">
                <div className="space-y-4">
                  <SettingsGroup title="基础配额" description="控制用户和工作区可以创建的资源数量。">
                    <LabeledInput label="每个用户最大工作区数">
                      <input type="number" min="0" value={maxWs} onChange={(e) => setMaxWs(e.target.value)} className={inputClass} />
                    </LabeledInput>
                    <LabeledInput label="每个工作区最大容器数">
                      <input type="number" min="0" value={maxSbx} onChange={(e) => setMaxSbx(e.target.value)} className={inputClass} />
                    </LabeledInput>
                  </SettingsGroup>

                  <SettingsGroup title="存储" description="工作区磁盘大小在服务重启后生效。">
                    <LabeledInput label="工作区磁盘大小（GB）">
                      <input
                        type="number"
                        min="0"
                        value={maxWorkspaceDriveSize}
                        onChange={(e) => setMaxWorkspaceDriveSize(e.target.value)}
                        step="1"
                        placeholder="10"
                        className={inputClass}
                      />
                    </LabeledInput>
                    <p className="text-xs text-[var(--muted-foreground)]">例如 10 表示 10 GB。</p>
                  </SettingsGroup>
                </div>

                <div className="space-y-4">
                  <SettingsGroup title="容器默认限制" description="新建容器默认使用这些资源上限。">
                    <div className="grid gap-3 md:grid-cols-3">
                      <LabeledInput label="CPU 上限（核）">
                        <input type="number" min="0" value={maxSandboxCpu} onChange={(e) => setMaxSandboxCpu(e.target.value)} step="0.1" placeholder="2" className={inputClass} />
                      </LabeledInput>
                      <LabeledInput label="内存上限（GB）">
                        <input type="number" min="0" value={maxSandboxMemory} onChange={(e) => setMaxSandboxMemory(e.target.value)} step="0.5" placeholder="2" className={inputClass} />
                      </LabeledInput>
                      <LabeledInput label="空闲超时（分钟）">
                        <input type="number" min="0" value={maxIdleTimeout} onChange={(e) => setMaxIdleTimeout(e.target.value)} placeholder="30" className={inputClass} />
                      </LabeledInput>
                    </div>
                    <p className="text-xs text-[var(--muted-foreground)]">CPU 直接填写核数，内存直接填写 GB，空闲超时填 0 表示关闭。</p>
                  </SettingsGroup>

                  <SettingsGroup title="工作区预算" description="限制单个工作区内所有容器合计可使用的资源。">
                    <div className="grid gap-3 md:grid-cols-3">
                      <LabeledInput label="总 CPU 预算（核）">
                        <input type="number" min="0" value={wsMaxTotalCpu} onChange={(e) => setWsMaxTotalCpu(e.target.value)} placeholder="0" step="0.1" className={inputClass} />
                      </LabeledInput>
                      <LabeledInput label="总内存预算（GB）">
                        <input type="number" min="0" value={wsMaxTotalMemory} onChange={(e) => setWsMaxTotalMemory(e.target.value)} placeholder="0" step="0.5" className={inputClass} />
                      </LabeledInput>
                      <LabeledInput label="最大空闲超时（分钟）">
                        <input type="number" min="0" value={wsMaxIdleTimeout} onChange={(e) => setWsMaxIdleTimeout(e.target.value)} placeholder="0" className={inputClass} />
                      </LabeledInput>
                    </div>
                    <p className="text-xs text-[var(--muted-foreground)]">预算项填 0 表示不限制。</p>
                  </SettingsGroup>
                </div>
              </div>
            </section>
          )}

          {activeSection !== 'models' && activeSection !== 'limits' && (
            <section className="admin-section-card p-6">
              <h2 className="text-base font-semibold text-[var(--foreground)]">
                {settingsSections.find((section) => section.id === activeSection)?.label}
              </h2>
              <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">
                当前版本暂未提供独立后端配置接口。这里先作为只读说明区保留，后续如果需要完整策略配置，可在后端补充对应 API 后直接接入。
              </p>
              <div className="mt-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--admin-accent-muted)]/40 px-4 py-8 text-center text-sm text-[var(--muted-foreground)]">
                暂无可编辑配置
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

function SettingsGroup({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <div className="admin-settings-group p-4">
      <div className="mb-3">
        <h3 className="text-sm font-semibold text-[var(--foreground)]">{title}</h3>
        <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">{description}</p>
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  )
}

function UserQuotaModal({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const backdropHandlers = useBackdropClose(onClose)
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<UserQuotaResponse | null>(null)
  const [maxWs, setMaxWs] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    adminGetUserQuota(user.id).then((d) => {
      setData(d)
      setMaxWs(d.overrides?.max_workspaces != null ? String(d.overrides.max_workspaces) : '')
    }).catch(() => {}).finally(() => setLoading(false))
  }, [user.id])

  const handleSave = async () => {
    const ws = maxWs !== '' ? parseInt(maxWs, 10) : undefined
    if (ws !== undefined && (isNaN(ws) || ws < 0)) return
    setSaving(true)
    try {
      await adminSetUserQuota(user.id, {
        ...(ws !== undefined ? { max_workspaces: ws } : {}),
      })
      onClose()
    } catch {
      // ignore
    } finally {
      setSaving(false)
    }
  }

  const handleRevert = async () => {
    setSaving(true)
    try {
      await adminDeleteUserQuota(user.id)
      onClose()
    } catch {
      // ignore
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" {...backdropHandlers}>
      <div className={`${adminModalNarrowClass} max-h-[80vh] overflow-y-auto`} onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold text-[var(--foreground)] mb-4">
          用户配额：{user.email}
        </h2>
        {loading ? (
          <LoadingSpinner />
        ) : data ? (
          <div className="flex flex-col gap-4">
            <p className="text-xs text-[var(--muted-foreground)]">
              留空表示使用系统默认值。支持的字段中，填 0 表示不限。
            </p>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                最大工作区数
              </label>
              <input
                type="number"
                min="0"
                value={maxWs}
                onChange={(e) => setMaxWs(e.target.value)}
                placeholder={String(data.defaults.max_workspaces_per_user)}
                className={inputClass}
              />
            </div>
            <div className="flex justify-between mt-2">
              <button
                onClick={handleRevert}
                disabled={saving || !data.overrides}
                className="admin-action-button disabled:opacity-50"
              >
                恢复默认
              </button>
              <div className="flex gap-2">
                <button
                  onClick={onClose}
                  className="admin-action-button"
                >
                  取消
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="admin-action-button admin-action-button-primary"
                >
                  {saving ? '保存中...' : '保存'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-[var(--muted-foreground)]">加载配额失败。</p>
        )}
      </div>
    </div>
  )
}

function WorkspaceQuotaModal({ workspace, onClose }: { workspace: AdminWorkspace; onClose: () => void }) {
  const backdropHandlers = useBackdropClose(onClose)
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<WorkspaceQuotaResponse | null>(null)
  const [maxSbx, setMaxSbx] = useState('')
  const [maxSandboxCpu, setMaxSandboxCpu] = useState('')
  const [maxSandboxMemory, setMaxSandboxMemory] = useState('')
  const [maxIdleTimeout, setMaxIdleTimeout] = useState('')
  const [maxTotalCpu, setMaxTotalCpu] = useState('')
  const [maxTotalMemory, setMaxTotalMemory] = useState('')
  const [maxDriveSize, setMaxDriveSize] = useState('')
  const [runtimeProfile, setRuntimeProfile] = useState('')
  const [depsPackIDs, setDepsPackIDs] = useState('')
  const [optionalTools, setOptionalTools] = useState('')
  const [maxRpd, setMaxRpd] = useState('')
  const [defaultMaxRpd, setDefaultMaxRpd] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    Promise.all([
      adminGetWorkspaceQuota(workspace.id),
      adminGetWorkspaceLLMQuota(workspace.id).catch(() => null),
    ]).then(([d, rpd]) => {
      setData(d)
      if (rpd) {
        setDefaultMaxRpd(rpd.default_max_rpd)
        setMaxRpd(rpd.workspace_quota?.max_rpd != null ? String(rpd.workspace_quota.max_rpd) : '')
      }
      setMaxSbx(d.overrides?.max_sandboxes != null ? String(d.overrides.max_sandboxes) : '')
      setMaxSandboxCpu(d.overrides?.max_sandbox_cpu != null ? millicoresToCoresInput(d.overrides.max_sandbox_cpu) : '')
      setMaxSandboxMemory(d.overrides?.max_sandbox_memory != null ? bytesToGBInput(d.overrides.max_sandbox_memory) : '')
      setMaxIdleTimeout(d.overrides?.max_idle_timeout != null ? secondsToMinutesInput(d.overrides.max_idle_timeout) : '')
      setMaxTotalCpu(d.overrides?.max_total_cpu != null ? millicoresToCoresInput(d.overrides.max_total_cpu) : '')
      setMaxTotalMemory(d.overrides?.max_total_memory != null ? bytesToGBInput(d.overrides.max_total_memory) : '')
      setMaxDriveSize(d.overrides?.max_drive_size != null ? bytesToGBInput(d.overrides.max_drive_size) : '')
      setRuntimeProfile(d.overrides?.runtime_profile ?? '')
      setDepsPackIDs(d.overrides?.deps_pack_ids?.join(', ') ?? '')
      setOptionalTools(d.overrides?.optional_tools?.join(', ') ?? '')
    }).catch(() => {}).finally(() => setLoading(false))
  }, [workspace.id])

  const parseCSV = (value: string) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)

  const handleSave = async () => {
    if (!data) return
    const sbx = maxSbx !== '' ? parseInt(maxSbx, 10) : undefined
    if (sbx !== undefined && (isNaN(sbx) || sbx < 0)) return
    setSaving(true)
    try {
      const cpu = maxSandboxCpu !== '' ? coresInputToMillicores(maxSandboxCpu) : undefined
      const mem = maxSandboxMemory !== '' ? gbInputToBytes(maxSandboxMemory) : undefined
      const idle = maxIdleTimeout !== '' ? minutesInputToSeconds(maxIdleTimeout) : undefined
      const totalCpu = maxTotalCpu !== '' ? coresInputToMillicores(maxTotalCpu) : undefined
      const totalMem = maxTotalMemory !== '' ? gbInputToBytes(maxTotalMemory) : undefined
      const drive = maxDriveSize !== '' ? gbInputToBytes(maxDriveSize) : undefined
      const hasRuntimeProfileOverride = data.overrides?.runtime_profile != null
      const hasDepsPackOverride = data.overrides?.deps_pack_ids != null
      const hasOptionalToolsOverride = data.overrides?.optional_tools != null
      await adminSetWorkspaceQuota(workspace.id, {
        ...(sbx !== undefined ? { max_sandboxes: sbx } : {}),
        ...(cpu !== undefined && !isNaN(cpu) ? { max_sandbox_cpu: cpu } : {}),
        ...(mem !== undefined && !isNaN(mem) ? { max_sandbox_memory: mem } : {}),
        ...(idle !== undefined && !isNaN(idle) ? { max_idle_timeout: idle } : {}),
        ...(totalCpu !== undefined && !isNaN(totalCpu) ? { max_total_cpu: totalCpu } : {}),
        ...(totalMem !== undefined && !isNaN(totalMem) ? { max_total_memory: totalMem } : {}),
        ...(drive !== undefined && !isNaN(drive) ? { max_drive_size: drive } : {}),
        ...(runtimeProfile.trim() !== '' ? { runtime_profile: runtimeProfile.trim() } : hasRuntimeProfileOverride ? { runtime_profile: '' } : {}),
        ...(depsPackIDs.trim() !== '' ? { deps_pack_ids: parseCSV(depsPackIDs) } : hasDepsPackOverride ? { deps_pack_ids: [] } : {}),
        ...(optionalTools.trim() !== '' ? { optional_tools: parseCSV(optionalTools) } : hasOptionalToolsOverride ? { optional_tools: [] } : {}),
      })
      const rpd = maxRpd !== '' ? parseInt(maxRpd, 10) : undefined
      if (rpd !== undefined && !isNaN(rpd) && rpd >= 0) {
        await adminSetWorkspaceLLMQuota(workspace.id, rpd)
      }
      onClose()
    } catch {
      // ignore
    } finally {
      setSaving(false)
    }
  }

  const handleRevert = async () => {
    setSaving(true)
    try {
      await adminDeleteWorkspaceQuota(workspace.id)
      await adminDeleteWorkspaceLLMQuota(workspace.id).catch(() => {})
      onClose()
    } catch {
      // ignore
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" {...backdropHandlers}>
      <div className={`${adminModalNarrowClass} max-h-[80vh] overflow-y-auto`} onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold text-[var(--foreground)] mb-4">
          工作区配额：{workspace.name}
        </h2>
        {loading ? (
          <LoadingSpinner />
        ) : data ? (
          <div className="flex flex-col gap-4">
            <p className="text-xs text-[var(--muted-foreground)]">
              留空表示使用系统默认值。支持的字段中，填 0 表示不限。
            </p>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                最大容器数
              </label>
              <input
                type="number"
                min="0"
                value={maxSbx}
                onChange={(e) => setMaxSbx(e.target.value)}
                placeholder={String(data.defaults.max_sandboxes)}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                容器 CPU（核）
              </label>
              <input
                type="number"
                min="0"
                value={maxSandboxCpu}
                onChange={(e) => setMaxSandboxCpu(e.target.value)}
                step="0.1"
                placeholder={millicoresToCoresInput(data.defaults.max_sandbox_cpu)}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">直接填写核数，例如 2 表示 2 核。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                容器内存（GB）
              </label>
              <input
                type="number"
                min="0"
                value={maxSandboxMemory}
                onChange={(e) => setMaxSandboxMemory(e.target.value)}
                step="0.5"
                placeholder={bytesToGBInput(data.defaults.max_sandbox_memory)}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">直接填写 GB，例如 2 表示 2 GB。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                空闲超时（分钟）
              </label>
              <input
                type="number"
                min="0"
                value={maxIdleTimeout}
                onChange={(e) => setMaxIdleTimeout(e.target.value)}
                placeholder={secondsToMinutesInput(data.defaults.max_idle_timeout)}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">例如 30 表示 30 分钟。填 0 表示关闭。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                总 CPU 预算（核）
              </label>
              <input
                type="number"
                min="0"
                value={maxTotalCpu}
                onChange={(e) => setMaxTotalCpu(e.target.value)}
                step="0.1"
                placeholder={millicoresToCoresInput(data.defaults.max_total_cpu)}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">该工作区下所有容器的 CPU 总预算。填 0 表示不限。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                总内存预算（GB）
              </label>
              <input
                type="number"
                min="0"
                value={maxTotalMemory}
                onChange={(e) => setMaxTotalMemory(e.target.value)}
                step="0.5"
                placeholder={bytesToGBInput(data.defaults.max_total_memory)}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">该工作区下所有容器的总内存预算。填 0 表示不限。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                工作区磁盘大小（GB）
              </label>
              <input
                type="number"
                min="0"
                value={maxDriveSize}
                onChange={(e) => setMaxDriveSize(e.target.value)}
                step="1"
                placeholder={bytesToGBInput(data.defaults.max_drive_size)}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">例如 10 表示 10 GB。新建时生效。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                默认运行时配置
              </label>
              <input
                type="text"
                value={runtimeProfile}
                onChange={(e) => setRuntimeProfile(e.target.value)}
                placeholder={data.defaults.runtime_profile}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">例如 `fullstack-pk`。留空表示继承系统默认值。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                默认依赖包
              </label>
              <input
                type="text"
                value={depsPackIDs}
                onChange={(e) => setDepsPackIDs(e.target.value)}
                placeholder={data.defaults.deps_pack_ids.join(', ')}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">使用逗号分隔，例如 `fullstack-pk, python-basic`。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                默认可选工具包
              </label>
              <input
                type="text"
                value={optionalTools}
                onChange={(e) => setOptionalTools(e.target.value)}
                placeholder={data.defaults.optional_tools.join(', ') || '无'}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">例如 `office`。留空表示不覆盖系统默认值。</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-1">
                每日最大请求数（RPD）
              </label>
              <input
                type="number"
                min="0"
                value={maxRpd}
                onChange={(e) => setMaxRpd(e.target.value)}
                placeholder={String(defaultMaxRpd)}
                className={inputClass}
              />
              <p className="text-xs text-[var(--muted-foreground)] mt-1">每天允许的 LLM API 请求次数。填 0 表示不限。</p>
            </div>
            <div className="flex justify-between mt-2">
              <button
                onClick={handleRevert}
                disabled={saving || (!data.overrides && maxRpd === "")}
                className="admin-action-button disabled:opacity-50"
              >
                恢复默认
              </button>
              <div className="flex gap-2">
                <button
                  onClick={onClose}
                  className="admin-action-button"
                >
                  取消
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="admin-action-button admin-action-button-primary"
                >
                  {saving ? '保存中...' : '保存'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <p className="text-sm text-[var(--muted-foreground)]">加载配额失败。</p>
        )}
      </div>
    </div>
  )
}
