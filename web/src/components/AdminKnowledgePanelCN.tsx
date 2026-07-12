import { useCallback, useEffect, useMemo, useState } from 'react'
import { Brain, ChevronLeft, ChevronRight, Database, History, Loader2, RefreshCw, Wrench, X } from 'lucide-react'
import {
  adminExtractSkillFromArchive,
  adminGetSessionArchiveRaw,
  adminListSkills,
  adminListArchiveJobs,
  adminPromoteSkillCandidate,
  adminPublishSkill,
  adminRegenerateStudentMemory,
  adminRejectSkillCandidate,
  adminListSessionArchives,
  adminListSkillCandidates,
  adminListStudentMemories,
  adminListUsers,
  type AdminArchiveJob,
  type AdminSessionArchive,
  type AdminSkill,
  type AdminSkillCandidate,
  type AdminStudentMemory,
  type AdminUser,
} from '../lib/api'
import { copyText } from '../lib/compat'
import { useBackdropClose } from '../lib/modal'

type KnowledgeTab = 'archives' | 'memories' | 'skills' | 'formalSkills' | 'jobs'
type KnowledgePreview =
  | { tab: 'archives'; item: AdminSessionArchive }
  | { tab: 'memories'; item: AdminStudentMemory }
  | { tab: 'skills'; item: AdminSkillCandidate }
  | { tab: 'formalSkills'; item: AdminSkill }
  | { tab: 'jobs'; item: AdminArchiveJob }

const tabs: { key: KnowledgeTab; label: string; icon: React.ReactNode }[] = [
  { key: 'archives', label: '会话证据', icon: <History size={15} /> },
  { key: 'memories', label: '自动上下文', icon: <Database size={15} /> },
  { key: 'skills', label: '待审核 Skills', icon: <Brain size={15} /> },
  { key: 'formalSkills', label: 'Skills 广场管理', icon: <Wrench size={15} /> },
  { key: 'jobs', label: '任务排错', icon: <Wrench size={15} /> },
]
const PAGE_SIZE = 8

function paginate<T>(items: T[], page: number) {
  return items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
}

function clampText(value: string, max = 140) {
  const text = value.replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  return `${text.slice(0, max - 1)}...`
}

function formatDate(value?: string) {
  if (!value) return '—'
  return new Date(value).toLocaleString()
}

function shortId(value?: string) {
  if (!value) return '—'
  if (value.length <= 12) return value
  return `${value.slice(0, 8)}…${value.slice(-6)}`
}

function workspaceLabel(value?: string) {
  return value ? `工作区 ${shortId(value)}` : '全局工作区'
}

function userLabel(value: string) {
  return shortId(value)
}

function skillStatusLabel(status: string) {
  if (status === 'published') return '已发布'
  if (status === 'draft') return '草稿，未注入'
  return status
}

function candidateStatusLabel(status: string) {
  if (status === 'promoted') return '已提升'
  if (status === 'candidate') return '待审核'
  return status
}

function StatusPill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex rounded-full border border-[var(--border)] bg-[var(--admin-accent-muted)] px-2 py-0.5 text-xs font-medium text-[var(--admin-accent-strong)]">
      {children}
    </span>
  )
}

function EmptyState({ label }: { label: string }) {
  return (
    <div className="admin-ui-card flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="admin-page-title-icon mb-3 h-10 w-10">
        <Database size={20} />
      </div>
      <p className="text-sm font-medium text-[var(--foreground)]">暂无{label}</p>
      <p className="mt-1 text-xs text-[var(--muted-foreground)]">调整筛选条件或稍后刷新再试。</p>
    </div>
  )
}

export function AdminKnowledgePanelCN() {
  const [tab, setTab] = useState<KnowledgeTab>('archives')
  const [users, setUsers] = useState<AdminUser[]>([])
  const [selectedUserId, setSelectedUserId] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const [status, setStatus] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [archives, setArchives] = useState<AdminSessionArchive[]>([])
  const [memories, setMemories] = useState<AdminStudentMemory[]>([])
  const [skills, setSkills] = useState<AdminSkillCandidate[]>([])
  const [formalSkills, setFormalSkills] = useState<AdminSkill[]>([])
  const [jobs, setJobs] = useState<AdminArchiveJob[]>([])
  const [preview, setPreview] = useState<KnowledgePreview | null>(null)
  const [page, setPage] = useState(1)

  const userOptions = useMemo(
    () => users.map((user) => ({ id: user.id, label: user.name || user.email })),
    [users],
  )

  const load = useCallback(async () => {
    setRefreshing(true)
    try {
      if (users.length === 0) {
        setUsers(await adminListUsers())
      }

      if (tab === 'archives') {
        setArchives(await adminListSessionArchives({
          userId: selectedUserId || undefined,
          workspaceId: workspaceId || undefined,
          status: status || undefined,
          limit: 50,
        }))
      } else if (tab === 'memories') {
        setMemories(await adminListStudentMemories({
          userId: selectedUserId || undefined,
          workspaceId: workspaceId || undefined,
          memoryKind: status || undefined,
          limit: 50,
        }))
      } else if (tab === 'skills') {
        setSkills(await adminListSkillCandidates({
          userId: selectedUserId || undefined,
          workspaceId: workspaceId || undefined,
          status: status || undefined,
          limit: 50,
        }))
      } else if (tab === 'formalSkills') {
        setFormalSkills(await adminListSkills({
          userId: selectedUserId || undefined,
          workspaceId: workspaceId || undefined,
          status: status || undefined,
          limit: 50,
        }))
      } else {
        setJobs(await adminListArchiveJobs({
          userId: selectedUserId || undefined,
          workspaceId: workspaceId || undefined,
          status: status || undefined,
          limit: 50,
        }))
      }
    } finally {
      setRefreshing(false)
      setLoading(false)
    }
  }, [selectedUserId, status, tab, users.length, workspaceId])

  useEffect(() => {
    load().catch(() => {})
  }, [load])

  useEffect(() => {
    setPage(1)
  }, [tab, selectedUserId, workspaceId, status])

  const activeTotal =
    tab === 'archives'
      ? archives.length
      : tab === 'memories'
        ? memories.length
        : tab === 'skills'
          ? skills.length
          : tab === 'formalSkills'
            ? formalSkills.length
            : jobs.length

  const statusPlaceholder =
    tab === 'memories'
      ? '记忆类型'
      : tab === 'jobs'
        ? '任务状态'
        : '状态'

  return (
    <div className="flex flex-col gap-5">
      <div className="admin-page-hero">
        <div className="admin-page-hero-copy">
          <div className="admin-page-hero-icon">
            <Brain size={28} />
          </div>
          <div>
            <h1 className="admin-page-hero-title">知识中心</h1>
            <p className="admin-page-hero-subtitle">
              审核会话证据、长期记忆和技能候选；正式技能上架后会进入 Skills 广场供用户启用。
            </p>
          </div>
        </div>
      </div>

      <div className="admin-section-card flex flex-wrap gap-2 p-2">
        {tabs.map((item) => (
          <button
            key={item.key}
            onClick={() => {
              setTab(item.key)
              setPreview(null)
            }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
              tab === item.key
                ? 'bg-[var(--admin-accent-soft)] text-[var(--admin-accent-strong)]'
                : 'text-[var(--muted-foreground)] hover:bg-[var(--admin-accent-muted)] hover:text-[var(--foreground)]'
            }`}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      <div className="admin-section-card p-4">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-4">
          <select
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            className="admin-input"
          >
            <option value="">全部用户</option>
            {userOptions.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
          <input
            type="text"
            value={workspaceId}
            onChange={(e) => setWorkspaceId(e.target.value)}
            placeholder="工作区 ID"
            className="admin-input"
          />
          <input
            type="text"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            placeholder={`按${statusPlaceholder}筛选`}
            className="admin-input"
          />
          <button
            onClick={() => load().catch(() => {})}
            className="admin-button admin-button-primary"
          >
            {refreshing ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            刷新
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 size={24} className="animate-spin text-[var(--muted-foreground)]" />
        </div>
      ) : tab === 'archives' ? (
        <KnowledgeListFrame total={archives.length} page={page} onPageChange={setPage}>
          <ArchivesTable archives={paginate(archives, page)} onPreview={(item) => setPreview({ tab: 'archives', item })} />
        </KnowledgeListFrame>
      ) : tab === 'memories' ? (
        <KnowledgeListFrame total={memories.length} page={page} onPageChange={setPage}>
          <MemoriesTable memories={paginate(memories, page)} onPreview={(item) => setPreview({ tab: 'memories', item })} />
        </KnowledgeListFrame>
      ) : tab === 'skills' ? (
        <KnowledgeListFrame total={skills.length} page={page} onPageChange={setPage}>
          <SkillsTable
            skills={paginate(skills, page)}
            onPreview={(item) => setPreview({ tab: 'skills', item })}
            onPromote={async (item) => {
              await adminPromoteSkillCandidate(item.id)
              await load()
            }}
            onPromoteAndPublish={async (item) => {
              const promoted = await adminPromoteSkillCandidate(item.id)
              await adminPublishSkill(promoted.skill_id, {
                target_type: promoted.scope_type,
                target_id: promoted.scope_id,
                injection_mode: 'auto',
              })
              await load()
            }}
          />
        </KnowledgeListFrame>
      ) : tab === 'formalSkills' ? (
        <KnowledgeListFrame total={formalSkills.length} page={page} onPageChange={setPage}>
          <FormalSkillsTable
            skills={paginate(formalSkills, page)}
            onPreview={(item) => setPreview({ tab: 'formalSkills', item })}
            onPublish={async (item) => {
              await adminPublishSkill(item.id)
              await load()
            }}
          />
        </KnowledgeListFrame>
      ) : (
        <KnowledgeListFrame total={jobs.length} page={page} onPageChange={setPage}>
          <JobsTable jobs={paginate(jobs, page)} onPreview={(item) => setPreview({ tab: 'jobs', item })} />
        </KnowledgeListFrame>
      )}
      {activeTotal > 0 && (
        <div className="-mt-3 text-xs text-[var(--muted-foreground)]">
          当前筛选共 {activeTotal} 条记录
        </div>
      )}
      {preview && (
        <KnowledgePreviewDrawer
          preview={preview}
          onClose={() => setPreview(null)}
          onChanged={async () => {
            await load()
          }}
        />
      )}
    </div>
  )
}

function KnowledgeListFrame({
  total,
  page,
  onPageChange,
  children,
}: {
  total: number
  page: number
  onPageChange: (page: number) => void
  children: React.ReactNode
}) {
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const start = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1
  const end = Math.min(total, page * PAGE_SIZE)
  return (
    <div className="flex flex-col gap-3">
      {children}
      {total > PAGE_SIZE && (
        <div className="admin-ui-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="text-xs text-[var(--muted-foreground)]">
            显示 {start}-{end} / 共 {total} 条
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(Math.max(1, page - 1))}
              className="admin-button admin-button-secondary"
            >
              <ChevronLeft size={14} />
              上一页
            </button>
            <span className="rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-xs text-[var(--foreground)]">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange(Math.min(totalPages, page + 1))}
              className="admin-button admin-button-secondary"
            >
              下一页
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function ArchivesTable({
  archives,
  onPreview,
}: {
  archives: AdminSessionArchive[]
  onPreview: (archive: AdminSessionArchive) => void
}) {
  if (archives.length === 0) return <EmptyState label="归档记录" />
  return (
    <div className="admin-ui-card overflow-hidden">
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--muted)]/70">
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">标题</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">用户</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">工作区</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">状态</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">摘要</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">创建时间</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
          </tr>
        </thead>
        <tbody>
          {archives.map((archive) => (
            <tr
              key={archive.id}
              onClick={() => onPreview(archive)}
              className="cursor-pointer align-top border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--secondary)]"
            >
              <td className="px-4 py-3 text-[var(--foreground)]">
                <div className="font-medium">{archive.title || archive.id}</div>
                <div className="mt-1 text-xs text-[var(--muted-foreground)]">{archive.archive_type}</div>
              </td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]" title={archive.user_id}>{userLabel(archive.user_id)}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]" title={archive.workspace_id || ''}>{workspaceLabel(archive.workspace_id)}</td>
              <td className="px-4 py-3"><StatusPill>{archive.status}</StatusPill></td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{clampText(archive.summary || archive.content_markdown)}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{formatDate(archive.created_at)}</td>
              <td className="px-4 py-3 text-[var(--foreground)]">预览</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  )
}

function MemoriesTable({
  memories,
  onPreview,
}: {
  memories: AdminStudentMemory[]
  onPreview: (memory: AdminStudentMemory) => void
}) {
  if (memories.length === 0) return <EmptyState label="记忆记录" />
  return (
    <div className="admin-ui-card overflow-hidden">
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--muted)]/70">
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">类型</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">用户</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">工作区</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">版本</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">预览</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
          </tr>
        </thead>
        <tbody>
          {memories.map((memory) => (
            <tr
              key={memory.id}
              onClick={() => onPreview(memory)}
              className="cursor-pointer align-top border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--secondary)]"
            >
              <td className="px-4 py-3"><StatusPill>{memory.memory_kind}</StatusPill></td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]" title={memory.user_id}>{userLabel(memory.user_id)}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]" title={memory.workspace_id || ''}>{workspaceLabel(memory.workspace_id)}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">v{memory.version}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{clampText(memory.content_markdown)}</td>
              <td className="px-4 py-3 text-[var(--foreground)]">预览</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  )
}

function SkillsTable({
  skills,
  onPreview,
  onPromote,
  onPromoteAndPublish,
}: {
  skills: AdminSkillCandidate[]
  onPreview: (skill: AdminSkillCandidate) => void
  onPromote: (skill: AdminSkillCandidate) => Promise<void>
  onPromoteAndPublish: (skill: AdminSkillCandidate) => Promise<void>
}) {
  const [busyId, setBusyId] = useState('')
  const [busyAction, setBusyAction] = useState<'promote' | 'publish' | ''>('')
  if (skills.length === 0) return <EmptyState label="技能候选" />
  return (
    <div className="admin-ui-card overflow-hidden">
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--muted)]/70">
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">标题</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">用户</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">工作区</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">状态</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">置信度</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">摘要</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
          </tr>
        </thead>
        <tbody>
          {skills.map((skill) => (
            <tr
              key={skill.id}
              onClick={() => onPreview(skill)}
              className="cursor-pointer align-top border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--secondary)]"
            >
              <td className="px-4 py-3 text-[var(--foreground)]">{skill.title}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]" title={skill.user_id}>{userLabel(skill.user_id)}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]" title={skill.workspace_id || ''}>{workspaceLabel(skill.workspace_id)}</td>
              <td className="px-4 py-3"><StatusPill>{candidateStatusLabel(skill.status)}</StatusPill></td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{skill.confidence_score.toFixed(2)}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{clampText(skill.summary || skill.content_markdown)}</td>
              <td className="px-4 py-3 text-[var(--foreground)]">
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={(event) => {
                      event.stopPropagation()
                      onPreview(skill)
                    }}
                    className="admin-button admin-button-secondary"
                  >
                    预览
                  </button>
                  <button
                    disabled={busyId === skill.id || skill.status === 'promoted'}
                    onClick={async (event) => {
                      event.stopPropagation()
                      setBusyId(skill.id)
                      setBusyAction('promote')
                      try {
                        await onPromote(skill)
                      } finally {
                        setBusyId('')
                        setBusyAction('')
                      }
                    }}
                    className="admin-button admin-button-secondary"
                  >
                    {skill.status === 'promoted' ? '已提升' : busyId === skill.id && busyAction === 'promote' ? '提升中…' : '提升为正式技能'}
                  </button>
                  <button
                    disabled={busyId === skill.id || skill.status === 'promoted'}
                    onClick={async (event) => {
                      event.stopPropagation()
                      setBusyId(skill.id)
                      setBusyAction('publish')
                      try {
                        await onPromoteAndPublish(skill)
                      } finally {
                        setBusyId('')
                        setBusyAction('')
                      }
                    }}
                    className="admin-button admin-button-secondary"
                    title="提升后立即发布到候选技能所属范围，运行中的匹配沙箱会自动同步"
                  >
                    {busyId === skill.id && busyAction === 'publish' ? '发布中…' : '提升并发布'}
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  )
}

function FormalSkillsTable({
  skills,
  onPreview,
  onPublish,
}: {
  skills: AdminSkill[]
  onPreview: (skill: AdminSkill) => void
  onPublish: (skill: AdminSkill) => Promise<void>
}) {
  const [busyId, setBusyId] = useState('')
  if (skills.length === 0) return <EmptyState label="正式技能" />
  return (
    <div className="admin-ui-card overflow-hidden">
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--muted)]/70">
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">标题</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">范围</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">状态</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">版本</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">摘要</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
          </tr>
        </thead>
        <tbody>
          {skills.map((skill) => (
            <tr
              key={skill.id}
              onClick={() => onPreview(skill)}
              className="cursor-pointer align-top border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--secondary)]"
            >
              <td className="px-4 py-3 text-[var(--foreground)]">
                <div className="font-medium">{skill.title}</div>
                <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{skill.skill_key}</div>
              </td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">
                <span title={skill.scope_id}>{skill.scope_type}{skill.scope_id ? ` / ${shortId(skill.scope_id)}` : ''}</span>
              </td>
              <td className="px-4 py-3"><StatusPill>{skillStatusLabel(skill.status)}</StatusPill></td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">v{skill.current_revision}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{clampText(skill.summary || skill.content_markdown)}</td>
              <td className="px-4 py-3 text-[var(--foreground)]">
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={(event) => {
                      event.stopPropagation()
                      onPreview(skill)
                    }}
                    className="admin-button admin-button-secondary"
                  >
                    预览
                  </button>
                  <button
                    disabled={busyId === skill.id || skill.status === 'published'}
                    onClick={async (event) => {
                      event.stopPropagation()
                      setBusyId(skill.id)
                      try {
                        await onPublish(skill)
                      } finally {
                        setBusyId('')
                      }
                    }}
                    className="admin-button admin-button-secondary"
                  >
                    {skill.status === 'published' ? '已发布' : busyId === skill.id ? '发布中…' : '发布到当前范围'}
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  )
}

function JobsTable({
  jobs,
  onPreview,
}: {
  jobs: AdminArchiveJob[]
  onPreview: (job: AdminArchiveJob) => void
}) {
  if (jobs.length === 0) return <EmptyState label="归档任务" />
  return (
    <div className="admin-ui-card overflow-hidden">
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--muted)]/70">
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">任务</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">用户</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">工作区</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">状态</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">尝试次数</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">最近错误</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">创建时间</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">操作</th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr
              key={job.id}
              onClick={() => onPreview(job)}
              className="cursor-pointer align-top border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--secondary)]"
            >
              <td className="px-4 py-3 text-[var(--foreground)]">
                <div className="font-medium">{job.job_type}</div>
                <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{job.id}</div>
              </td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]" title={job.user_id}>{userLabel(job.user_id)}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]" title={job.workspace_id || ''}>{workspaceLabel(job.workspace_id)}</td>
              <td className="px-4 py-3"><StatusPill>{job.status}</StatusPill></td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{job.attempt_count}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{clampText(job.last_error || '—', 120)}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{formatDate(job.created_at)}</td>
              <td className="px-4 py-3 text-[var(--foreground)]">预览</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  )
}

function KnowledgePreviewDrawer({
  preview,
  onClose,
  onChanged,
}: {
  preview: KnowledgePreview
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const backdropHandlers = useBackdropClose(onClose)
  const [copied, setCopied] = useState(false)
  const [rawContent, setRawContent] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [actionError, setActionError] = useState('')
  const [busyAction, setBusyAction] = useState('')
  const title = getPreviewTitle(preview)
  const subtitle = getPreviewSubtitle(preview)
  const content = getPreviewContent(preview)
  const displayContent = rawContent || content
  const metadata = getPreviewMetadata(preview)

  useEffect(() => {
    setRawContent('')
    setActionMessage('')
    setActionError('')
    setBusyAction('')
  }, [preview])

  const copyContent = async () => {
    await copyText(displayContent)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1200)
  }

  const runAction = async (name: string, fn: () => Promise<string>) => {
    setBusyAction(name)
    setActionError('')
    setActionMessage('')
    try {
      const message = await fn()
      setActionMessage(message)
      await onChanged()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusyAction('')
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/30" {...backdropHandlers}>
      <aside
        className="absolute right-0 top-0 flex h-full w-full max-w-3xl flex-col border-l border-[var(--border)] bg-[var(--background)] shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-6 py-5">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-[var(--muted-foreground)]">
              {getPreviewKindLabel(preview.tab)}
            </p>
            <h2 className="mt-1 break-words text-lg font-semibold text-[var(--foreground)]">{title}</h2>
            <p className="mt-1 break-words text-sm text-[var(--muted-foreground)]">{subtitle}</p>
          </div>
          <button
            onClick={onClose}
            className="rounded-md p-2 text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
            aria-label="关闭预览"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-6 py-3">
          {preview.tab === 'archives' && (
            <>
              <button
                className="admin-button admin-button-secondary"
                disabled={busyAction === 'raw'}
                onClick={() => runAction('raw', async () => {
                  const raw = await adminGetSessionArchiveRaw(preview.item.id)
                  setRawContent(stringifyJSON(raw))
                  return '完整 JSON 原文已加载。'
                })}
              >
                {busyAction === 'raw' ? '加载中…' : '查看完整 JSON'}
              </button>
              <button
                className="admin-button admin-button-secondary"
                disabled={busyAction === 'extract'}
                onClick={() => runAction('extract', async () => {
                  const res = await adminExtractSkillFromArchive(preview.item.id)
                  return `已创建 Skill 提炼任务：${res.job_id}`
                })}
              >
                {busyAction === 'extract' ? '提交中…' : '重新提炼 Skill'}
              </button>
            </>
          )}
          {preview.tab === 'memories' && (
            <button
              className="admin-button admin-button-secondary"
              disabled={busyAction === 'memory'}
              onClick={() => runAction('memory', async () => {
                const res = await adminRegenerateStudentMemory(preview.item.id)
                return `长期记忆已重生成，来源归档 ${res.source_archive_ids.length} 条。`
              })}
            >
              {busyAction === 'memory' ? '生成中…' : '重生成长期记忆'}
            </button>
          )}
          {preview.tab === 'skills' && preview.item.status !== 'rejected' && (
            <button
              className="admin-button admin-button-secondary border-red-500/30 text-red-500 hover:bg-red-500/10"
              disabled={busyAction === 'reject'}
              onClick={() => runAction('reject', async () => {
                await adminRejectSkillCandidate(preview.item.id)
                return '候选 Skill 已驳回。'
              })}
            >
              {busyAction === 'reject' ? '处理中…' : '驳回候选'}
            </button>
          )}
          {actionMessage && <span className="text-xs text-emerald-600">{actionMessage}</span>}
          {actionError && <span className="text-xs text-red-500">{actionError}</span>}
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[1fr_240px]">
          <section className="min-w-0 border-b border-[var(--border)] p-6 lg:border-b-0 lg:border-r">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-[var(--foreground)]">内容预览</h3>
              <button
                onClick={copyContent}
                className="admin-button admin-button-secondary"
              >
                {copied ? '已复制' : '复制内容'}
              </button>
            </div>
            <pre className="max-h-[calc(100vh-190px)] overflow-auto whitespace-pre-wrap break-words rounded-md border border-[var(--border)] bg-[var(--muted)] p-4 text-sm leading-6 text-[var(--foreground)]">
              {displayContent}
            </pre>
          </section>

          <section className="p-6">
            <h3 className="text-sm font-semibold text-[var(--foreground)]">元数据</h3>
            <dl className="mt-4 flex flex-col gap-3">
              {metadata.map((item) => (
                <div key={item.label}>
                  <dt className="text-xs text-[var(--muted-foreground)]">{item.label}</dt>
                  <dd className="mt-1 break-words font-mono text-xs text-[var(--foreground)]">{item.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </aside>
    </div>
  )
}

function getPreviewKindLabel(tab: KnowledgeTab) {
  if (tab === 'archives') return '会话归档'
  if (tab === 'memories') return '长期记忆'
  if (tab === 'skills') return '技能候选'
  if (tab === 'formalSkills') return '正式技能'
  return '异步任务'
}

function getPreviewTitle(preview: KnowledgePreview) {
  if (preview.tab === 'archives') return preview.item.title || preview.item.id
  if (preview.tab === 'memories') return `${preview.item.memory_kind} v${preview.item.version}`
  if (preview.tab === 'skills') return preview.item.title || preview.item.id
  if (preview.tab === 'formalSkills') return preview.item.title || preview.item.id
  return `${preview.item.job_type} / ${preview.item.status}`
}

function getPreviewSubtitle(preview: KnowledgePreview) {
  const item = preview.item
  const parts = [
    `用户 ${item.user_id}`,
    item.workspace_id ? `工作区 ${item.workspace_id}` : '全局工作区',
  ]
  if (preview.tab === 'archives') parts.push(`状态 ${preview.item.status}`, `类型 ${preview.item.archive_type}`)
  if (preview.tab === 'skills') parts.push(`状态 ${preview.item.status}`, `置信度 ${preview.item.confidence_score.toFixed(2)}`)
  if (preview.tab === 'formalSkills') parts.push(`状态 ${preview.item.status}`, `版本 v${preview.item.current_revision}`)
  if (preview.tab === 'jobs') parts.push(`状态 ${preview.item.status}`, `尝试 ${preview.item.attempt_count} 次`)
  return parts.join(' · ')
}

function getPreviewContent(preview: KnowledgePreview) {
  if (preview.tab === 'archives') {
    return preview.item.content_markdown || preview.item.summary || '暂无内容'
  }
  if (preview.tab === 'memories') {
    return preview.item.content_markdown || '暂无内容'
  }
  if (preview.tab === 'skills') {
    return preview.item.content_markdown || preview.item.summary || '暂无内容'
  }
  if (preview.tab === 'formalSkills') {
    return preview.item.content_markdown || preview.item.summary || '暂无内容'
  }
  return [
    'Payload',
    stringifyJSON(preview.item.payload),
    '',
    'Result',
    stringifyJSON(preview.item.result),
    '',
    'Last Error',
    preview.item.last_error || '无',
  ].join('\n')
}

function getPreviewMetadata(preview: KnowledgePreview): { label: string; value: string }[] {
  if (preview.tab === 'archives') {
    const item = preview.item
    return [
      { label: 'ID', value: item.id },
      { label: '沙箱', value: item.sandbox_id || '—' },
      { label: '源会话', value: item.source_session_id || '—' },
      { label: '存储路径', value: item.storage_path || '—' },
      { label: '开始时间', value: formatDate(item.started_at) },
      { label: '完成时间', value: formatDate(item.completed_at) },
      { label: '创建时间', value: formatDate(item.created_at) },
      { label: '更新时间', value: formatDate(item.updated_at) },
      { label: '错误', value: item.error_message || '—' },
      { label: 'Metadata', value: stringifyJSON(item.metadata) },
    ]
  }

  if (preview.tab === 'memories') {
    const item = preview.item
    return [
      { label: 'ID', value: item.id },
      { label: '来源归档', value: item.source_archive_ids.length ? item.source_archive_ids.join(', ') : '—' },
      { label: '创建时间', value: formatDate(item.created_at) },
      { label: '更新时间', value: formatDate(item.updated_at) },
      { label: 'Metadata', value: stringifyJSON(item.metadata) },
    ]
  }

  if (preview.tab === 'skills') {
    const item = preview.item
    return [
      { label: 'ID', value: item.id },
      { label: '状态', value: item.status },
      { label: '置信度', value: item.confidence_score.toFixed(2) },
      { label: '来源归档', value: item.source_archive_ids.length ? item.source_archive_ids.join(', ') : '—' },
      { label: '创建时间', value: formatDate(item.created_at) },
      { label: '更新时间', value: formatDate(item.updated_at) },
      { label: 'Metadata', value: stringifyJSON(item.metadata) },
    ]
  }

  if (preview.tab === 'formalSkills') {
    const item = preview.item
    return [
      { label: 'ID', value: item.id },
      { label: 'Skill Key', value: item.skill_key },
      { label: '状态', value: item.status },
      { label: '范围', value: `${item.scope_type}${item.scope_id ? ` / ${item.scope_id}` : ''}` },
      { label: '来源候选', value: item.source_candidate_id || '—' },
      { label: '当前版本', value: `v${item.current_revision}` },
      { label: '发布时间', value: formatDate(item.published_at) },
      { label: '创建时间', value: formatDate(item.created_at) },
      { label: '更新时间', value: formatDate(item.updated_at) },
      { label: 'Metadata', value: stringifyJSON(item.metadata) },
    ]
  }

  const item = preview.item
  return [
    { label: 'ID', value: item.id },
    { label: '沙箱', value: item.sandbox_id || '—' },
    { label: '优先级', value: String(item.priority) },
    { label: '可执行时间', value: formatDate(item.available_at) },
    { label: '开始时间', value: formatDate(item.started_at) },
    { label: '完成时间', value: formatDate(item.completed_at) },
    { label: '创建时间', value: formatDate(item.created_at) },
    { label: '更新时间', value: formatDate(item.updated_at) },
  ]
}

function stringifyJSON(value: unknown) {
  try {
    return JSON.stringify(value ?? {}, null, 2)
  } catch {
    return String(value)
  }
}
