import { useCallback, useEffect, useMemo, useState } from 'react'
import { Brain, Database, History, Loader2, RefreshCw, Wrench } from 'lucide-react'
import {
  adminListArchiveJobs,
  adminListSessionArchives,
  adminListSkillCandidates,
  adminListStudentMemories,
  adminListUsers,
  type AdminArchiveJob,
  type AdminSessionArchive,
  type AdminSkillCandidate,
  type AdminStudentMemory,
  type AdminUser,
} from '../lib/api'

type KnowledgeTab = 'archives' | 'memories' | 'skills' | 'jobs'

const tabs: { key: KnowledgeTab; label: string; icon: React.ReactNode }[] = [
  { key: 'archives', label: 'Archives', icon: <History size={15} /> },
  { key: 'memories', label: 'Memories', icon: <Database size={15} /> },
  { key: 'skills', label: 'Skills', icon: <Brain size={15} /> },
  { key: 'jobs', label: 'Jobs', icon: <Wrench size={15} /> },
]

function clampText(value: string, max = 140) {
  const text = value.replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  return `${text.slice(0, max - 1)}…`
}

function formatDate(value?: string) {
  if (!value) return '—'
  return new Date(value).toLocaleString()
}

export function AdminKnowledgePanel() {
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
  const [jobs, setJobs] = useState<AdminArchiveJob[]>([])

  const userOptions = useMemo(
    () => users.map((user) => ({ id: user.id, label: user.name || user.email })),
    [users]
  )

  const load = useCallback(async () => {
    setRefreshing(true)
    try {
      if (users.length === 0) {
        const fetchedUsers = await adminListUsers()
        setUsers(fetchedUsers)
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

  const statusPlaceholder =
    tab === 'memories'
      ? 'memory kind'
      : tab === 'jobs'
        ? 'job status'
        : 'status'

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold text-[var(--foreground)]">Knowledge</h1>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">
          Inspect archived sessions, extracted memories, skill candidates, and the async archive pipeline.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((item) => (
          <button
            key={item.key}
            onClick={() => setTab(item.key)}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
              tab === item.key
                ? 'bg-[var(--secondary)] text-[var(--foreground)]'
                : 'text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]'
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
            <option value="">All users</option>
            {userOptions.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
          <input
            type="text"
            value={workspaceId}
            onChange={(e) => setWorkspaceId(e.target.value)}
            placeholder="Workspace ID"
            className="admin-input"
          />
          <input
            type="text"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            placeholder={`Filter by ${statusPlaceholder}`}
            className="admin-input"
          />
          <button
            onClick={() => load().catch(() => {})}
            className="admin-action-button admin-action-button-primary inline-flex items-center justify-center gap-2"
          >
            {refreshing ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            Refresh
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 size={24} className="animate-spin text-[var(--muted-foreground)]" />
        </div>
      ) : tab === 'archives' ? (
        <ArchivesTable archives={archives} />
      ) : tab === 'memories' ? (
        <MemoriesTable memories={memories} />
      ) : tab === 'skills' ? (
        <SkillsTable skills={skills} />
      ) : (
        <JobsTable jobs={jobs} />
      )}
    </div>
  )
}

function EmptyState({ label }: { label: string }) {
  return <p className="text-sm text-[var(--muted-foreground)]">No {label} found.</p>
}

function ArchivesTable({ archives }: { archives: AdminSessionArchive[] }) {
  if (archives.length === 0) return <EmptyState label="archives" />
  return (
    <div className="overflow-x-auto rounded-2xl border border-[var(--border)]">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Title</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">User</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Status</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Summary</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Created</th>
          </tr>
        </thead>
        <tbody>
          {archives.map((archive) => (
            <tr key={archive.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
              <td className="px-4 py-3 text-[var(--foreground)]">
                <div className="font-medium">{archive.title || archive.id}</div>
                <div className="mt-1 text-xs text-[var(--muted-foreground)]">{archive.archive_type}</div>
              </td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">{archive.user_id}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{archive.status}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{clampText(archive.summary || archive.content_markdown)}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{formatDate(archive.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function MemoriesTable({ memories }: { memories: AdminStudentMemory[] }) {
  if (memories.length === 0) return <EmptyState label="memories" />
  return (
    <div className="overflow-x-auto rounded-2xl border border-[var(--border)]">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Kind</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">User</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Workspace</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Version</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Preview</th>
          </tr>
        </thead>
        <tbody>
          {memories.map((memory) => (
            <tr key={memory.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
              <td className="px-4 py-3 text-[var(--foreground)]">{memory.memory_kind}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">{memory.user_id}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">{memory.workspace_id || 'global'}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">v{memory.version}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{clampText(memory.content_markdown)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SkillsTable({ skills }: { skills: AdminSkillCandidate[] }) {
  if (skills.length === 0) return <EmptyState label="skill candidates" />
  return (
    <div className="overflow-x-auto rounded-2xl border border-[var(--border)]">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Title</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">User</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Status</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Confidence</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Summary</th>
          </tr>
        </thead>
        <tbody>
          {skills.map((skill) => (
            <tr key={skill.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
              <td className="px-4 py-3 text-[var(--foreground)]">{skill.title}</td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">{skill.user_id}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{skill.status}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{skill.confidence_score.toFixed(2)}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{clampText(skill.summary || skill.content_markdown)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function JobsTable({ jobs }: { jobs: AdminArchiveJob[] }) {
  if (jobs.length === 0) return <EmptyState label="archive jobs" />
  return (
    <div className="overflow-x-auto rounded-2xl border border-[var(--border)]">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--muted)]">
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Job</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">User</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Status</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Attempts</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Last Error</th>
            <th className="px-4 py-3 text-left font-medium text-[var(--muted-foreground)]">Created</th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr key={job.id} className="border-b border-[var(--border)] last:border-b-0 align-top">
              <td className="px-4 py-3 text-[var(--foreground)]">
                <div className="font-medium">{job.job_type}</div>
                <div className="mt-1 font-mono text-xs text-[var(--muted-foreground)]">{job.id}</div>
              </td>
              <td className="px-4 py-3 font-mono text-xs text-[var(--muted-foreground)]">{job.user_id}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{job.status}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{job.attempt_count}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{clampText(job.last_error || '—', 120)}</td>
              <td className="px-4 py-3 text-[var(--muted-foreground)]">{formatDate(job.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
