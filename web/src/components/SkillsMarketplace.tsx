import { useCallback, useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Copy, Loader2, RefreshCw, Search, Sparkles, X, XCircle } from 'lucide-react'
import {
  listSkillMarketplace,
  setMarketplaceSkillEnabled,
  type MarketplaceSkill,
} from '../lib/api'
import { copyText } from '../lib/compat'
import { PaginationBar, clampPage, paginateItems } from './PaginationBar'

const SKILLS_PAGE_SIZE = 8

function formatScope(skill: MarketplaceSkill) {
  if (skill.target_type === 'global') return '全局可见'
  if (skill.target_type === 'workspace') return '工作区可见'
  if (skill.target_type === 'user') return '个人可见'
  return skill.target_type
}

function formatDate(value?: string) {
  if (!value) return '—'
  return new Date(value).toLocaleString()
}

export function SkillsMarketplace({ workspaceId }: { workspaceId: string | null }) {
  const [query, setQuery] = useState('')
  const [skills, setSkills] = useState<MarketplaceSkill[]>([])
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [selected, setSelected] = useState<MarketplaceSkill | null>(null)
  const [message, setMessage] = useState('')
  const [page, setPage] = useState(1)

  const enabledCount = useMemo(() => skills.filter((skill) => skill.enabled).length, [skills])
  const pagedSkills = useMemo(() => paginateItems(skills, page, SKILLS_PAGE_SIZE), [page, skills])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setSkills(await listSkillMarketplace({
        workspaceId: workspaceId || undefined,
        q: query || undefined,
        limit: 200,
      }))
    } finally {
      setLoading(false)
    }
  }, [query, workspaceId])

  useEffect(() => {
    load().catch(() => setLoading(false))
  }, [load])

  useEffect(() => {
    setPage(1)
  }, [query, workspaceId])

  useEffect(() => {
    setPage((current) => clampPage(current, skills.length, SKILLS_PAGE_SIZE))
  }, [skills.length])

  const toggle = async (skill: MarketplaceSkill) => {
    setSavingId(skill.id)
    setMessage('')
    try {
      const res = await setMarketplaceSkillEnabled(skill.id, {
        workspace_id: workspaceId || undefined,
        enabled: !skill.enabled,
      })
      setSkills((prev) => prev.map((item) => (item.id === skill.id ? res.skill : item)))
      if (selected?.id === skill.id) setSelected(res.skill)
      setMessage(res.skill.enabled ? '已启用，后续新建或恢复 AntCode 会自动同步。' : '已停用，后续同步后不再注入。')
    } finally {
      setSavingId(null)
    }
  }

  return (
    <div className="workspace-console flex min-h-0 flex-1 flex-col bg-[var(--background)]">
      <div className="border-b border-[var(--border)] px-6 py-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="console-brand-mark h-14 w-14">
              <Sparkles size={28} />
            </div>
            <div>
              <div className="console-chip-soft inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em]">
                Skills Marketplace
              </div>
              <h1 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-[var(--foreground)]">Skills 广场</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--muted-foreground)]">
                选择需要注入 AntCode 的技能，避免全量加载污染上下文。每个技能都可以按工作区粒度独立控制。
              </p>
            </div>
          </div>
          <button
            onClick={() => load().catch(() => {})}
            className="console-secondary-button inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium"
          >
            {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
            刷新
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="workspace-card workspace-stat-card px-4 py-4">
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--muted-foreground)]">可见 Skills</p>
              <p className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-[var(--foreground)]">{skills.length}</p>
            </div>
            <div className="workspace-card workspace-stat-card px-4 py-4">
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--muted-foreground)]">已启用</p>
              <p className="mt-2 text-3xl font-semibold tracking-[-0.03em] text-emerald-600">{enabledCount}</p>
            </div>
            <div className="workspace-card workspace-stat-card px-4 py-4">
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-[var(--muted-foreground)]">当前范围</p>
              <p className="mt-2 truncate text-base font-semibold text-[var(--foreground)]">
                {workspaceId ? '当前工作区 + 全局 + 个人' : '全局 + 个人'}
              </p>
            </div>
          </div>

          <div className="workspace-card workspace-soft-panel p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                load().catch(() => {})
              }}
              className="flex flex-col gap-3 sm:flex-row sm:items-stretch"
            >
              <div className="console-soft-block flex h-14 min-w-0 flex-1 items-center gap-2 px-4">
                <Search size={16} className="shrink-0 text-[var(--muted-foreground)]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索技能名称、标签或适用场景"
                  className="h-full min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] outline-none"
                />
              </div>
              <button type="submit" className="console-primary-button h-14 shrink-0 whitespace-nowrap rounded-xl px-6 text-sm font-medium">
                搜索
              </button>
            </form>
          </div>

          {message && (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700">
              {message}
            </div>
          )}

          {loading ? (
            <div className="workspace-card flex h-48 items-center justify-center text-[var(--muted-foreground)]">
              <Loader2 className="animate-spin" size={22} />
            </div>
          ) : skills.length === 0 ? (
            <div className="workspace-card p-10 text-center">
              <Sparkles className="mx-auto text-[var(--muted-foreground)]" size={28} />
              <p className="mt-3 text-sm leading-6 text-[var(--muted-foreground)]">
                暂无可用 Skills。管理员可以在知识后台审核候选技能并上架。
              </p>
            </div>
          ) : (
            <>
              <div className="grid gap-3 xl:grid-cols-2">
              {pagedSkills.map((skill) => (
                <article key={skill.id} className="workspace-card flex min-h-[230px] flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-lg font-semibold text-[var(--foreground)]">{skill.title || skill.skill_key}</h2>
                        <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${skill.enabled ? 'bg-emerald-500/10 text-emerald-700' : 'bg-[var(--secondary)] text-[var(--muted-foreground)]'}`}>
                          {skill.enabled ? '已启用' : '未启用'}
                        </span>
                        <span className="rounded-full bg-[var(--secondary)] px-2.5 py-1 text-xs font-medium text-[var(--muted-foreground)]">
                          {formatScope(skill)}
                        </span>
                      </div>
                      <p className="mt-3 line-clamp-2 text-sm leading-6 text-[var(--muted-foreground)]">
                        {skill.summary || '暂无简介'}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 text-xs text-[var(--muted-foreground)]">
                    <span className="rounded-full bg-[var(--secondary)] px-2.5 py-1">@skill:{skill.skill_key}</span>
                    <span className="rounded-full bg-[var(--secondary)] px-2.5 py-1">更新：{formatDate(skill.updated_at)}</span>
                  </div>

                  <div className="mt-auto flex flex-wrap gap-2 pt-5">
                    <button
                      onClick={() => setSelected(skill)}
                      className="console-secondary-button min-h-10 rounded-xl px-3 py-2 text-sm font-medium"
                    >
                      查看详情
                    </button>
                    <button
                      onClick={() => copyText(`@skill:${skill.skill_key}`)}
                      className="console-secondary-button inline-flex min-h-10 items-center gap-1 rounded-xl px-3 py-2 text-sm font-medium"
                    >
                      <Copy size={14} />
                      复制引用
                    </button>
                    <button
                      disabled={savingId === skill.id}
                      onClick={() => toggle(skill)}
                      className={`inline-flex min-h-10 items-center gap-1 rounded-xl px-3 py-2 text-sm font-medium ${
                        skill.enabled
                          ? 'console-secondary-button'
                          : 'console-primary-button'
                      }`}
                    >
                      {savingId === skill.id ? <Loader2 size={14} className="animate-spin" /> : skill.enabled ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
                      {skill.enabled ? '停用' : '启用'}
                    </button>
                  </div>
                </article>
              ))}
              </div>
              <PaginationBar
                total={skills.length}
                page={page}
                pageSize={SKILLS_PAGE_SIZE}
                onPageChange={setPage}
                buttonClassName="console-secondary-button inline-flex min-h-9 items-center rounded-xl px-3 py-1.5 text-sm font-medium"
              />
            </>
          )}
        </div>

        {selected && (
          <aside className="hidden w-[400px] shrink-0 overflow-y-auto border-l border-[var(--border)] bg-white/70 p-5 backdrop-blur-xl lg:block">
            <div className="workspace-card p-5">
              <button
                onClick={() => setSelected(null)}
                className="console-secondary-button mb-4 rounded-xl px-3 py-2 text-sm font-medium"
              >
                关闭
              </button>
              <h2 className="text-xl font-semibold tracking-[-0.02em] text-[var(--foreground)]">{selected.title}</h2>
              <p className="mt-3 text-sm leading-6 text-[var(--muted-foreground)]">{selected.summary}</p>
              <div className="mt-4 rounded-2xl bg-[var(--secondary)] px-4 py-3 text-xs text-[var(--muted-foreground)]">
                引用：@skill:{selected.skill_key}
              </div>
              <pre className="mt-4 whitespace-pre-wrap rounded-2xl border border-[var(--border)] bg-[var(--background)] p-4 text-xs leading-6 text-[var(--foreground)]">
                {selected.content_markdown || '暂无内容'}
              </pre>
            </div>
          </aside>
        )}

        {selected && (
          <div className="fixed inset-0 z-50 flex items-end bg-black/40 p-3 lg:hidden" onClick={() => setSelected(null)}>
            <div className="console-modal-panel max-h-[86vh] w-full overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-semibold tracking-[-0.02em] text-[var(--foreground)]">{selected.title}</h2>
                  <p className="mt-1 text-xs text-[var(--muted-foreground)]">@skill:{selected.skill_key}</p>
                </div>
                <button
                  onClick={() => setSelected(null)}
                  className="console-secondary-button inline-flex h-9 w-9 items-center justify-center rounded-xl"
                >
                  <X size={16} />
                </button>
              </div>
              <div className="p-5">
                <p className="text-sm leading-6 text-[var(--muted-foreground)]">{selected.summary || '暂无简介'}</p>
                <pre className="mt-4 max-h-[56vh] overflow-auto whitespace-pre-wrap rounded-2xl border border-[var(--border)] bg-[var(--background)] p-4 text-xs leading-6 text-[var(--foreground)]">
                  {selected.content_markdown || '暂无内容'}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
