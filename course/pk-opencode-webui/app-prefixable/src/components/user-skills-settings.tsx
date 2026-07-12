import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { Archive, Check, FileUp, Package, Play, Plus, RefreshCw, Save, Sparkles, Trash2 } from "lucide-solid"
import { Button } from "./ui/button"
import { useBasePath } from "../context/base-path"
import { useSDK } from "../context/sdk"
import {
  createPersonalSkill,
  deletePersonalSkill,
  distillSkillDraft,
  importSkillPackage,
  importWorkspaceSkills,
  listMarketplaceSkillsStrict,
  scanWorkspaceSkillFiles,
  setMarketplaceSkillEnabled,
  updatePersonalSkill,
  type MarketplaceSkill,
  type SkillDraftInput,
} from "../utils/extended-api"

type EditorMode = "create" | "edit"

function inferSandboxId() {
  return window.location.pathname.match(/\/sandbox\/([^/]+)/)?.[1] ?? ""
}

function emptyDraft(): SkillDraftInput {
  return {
    title: "",
    summary: "",
    skill_key: "",
    content_markdown: "---\nname: my-skill\ndescription: 这个 Skill 的用途\n---\n\n# my-skill\n\n## 适用场景\n\n- \n\n## 使用步骤\n\n- \n\n## 注意事项\n\n- \n",
    source: "manual_create",
    enabled: true,
  }
}

function skillTags(skill: MarketplaceSkill) {
  const tags = skill.metadata?.tags
  return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string") : []
}

function skillSourceLabel(skill: MarketplaceSkill) {
  const source = typeof skill.metadata?.source === "string" ? skill.metadata.source : ""
  if (source === "upload_zip") return "压缩包"
  if (source === "upload") return "SKILL.md"
  if (source === "workspace_file") return "工作区"
  if (source === "session_auto_distill") return "自动提炼"
  if (source === "session_distill") return "会话提炼"
  if (source === "manual_create" || source === "manual_edit") return "手动"
  return skill.target_type === "user" ? "个人" : "系统"
}

function packageSummary(skill: MarketplaceSkill) {
  const metadata = skill.metadata || {}
  const fileCount = Number(metadata.file_count || 0)
  if (!fileCount) return ""
  const templates = Number(metadata.template_count || 0)
  const scripts = Number(metadata.script_count || 0)
  const assets = Number(metadata.asset_count || 0)
  const parts = [`${fileCount} 个文件`]
  if (templates) parts.push(`${templates} 模板`)
  if (scripts) parts.push(`${scripts} 脚本`)
  if (assets) parts.push(`${assets} 资源`)
  return parts.join(" / ")
}

function slugifySkillKey(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/\.md$/i, "")
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
    .replace(/^-+|-+$/g, "") || "my-skill"
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message.trim() ? error.message.trim() : fallback
}

function parseSkillMarkdown(text: string, fallbackName: string) {
  const trimmedName = fallbackName.replace(/\.md$/i, "").trim()
  let title = trimmedName
  let summary = ""
  const frontmatter = text.match(/^---\s*\n([\s\S]*?)\n---/)
  if (frontmatter) {
    for (const line of frontmatter[1].split(/\r?\n/)) {
      const match = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
      if (!match) continue
      const key = match[1].toLowerCase()
      const value = match[2].trim().replace(/^["']|["']$/g, "")
      if ((key === "name" || key === "title") && value) title = value
      if ((key === "description" || key === "summary") && value) summary = value
    }
  }
  const heading = text.match(/^#\s+(.+)$/m)
  if ((!title || title === trimmedName) && heading?.[1]) title = heading[1].trim()
  return {
    title: title || trimmedName || "my-skill",
    summary,
    key: slugifySkillKey(title || trimmedName || "my-skill"),
  }
}

export function UserSkillsSettings() {
  const basePath = useBasePath()
  const { directory } = useSDK()
  const sandboxId = inferSandboxId()
  const [skills, setSkills] = createSignal<MarketplaceSkill[]>([])
  const [loading, setLoading] = createSignal(false)
  const [saving, setSaving] = createSignal(false)
  const [message, setMessage] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [mode, setMode] = createSignal<EditorMode>("create")
  const [editingId, setEditingId] = createSignal<string | null>(null)
  const [deleteTarget, setDeleteTarget] = createSignal<MarketplaceSkill | null>(null)
  const [draft, setDraft] = createSignal<SkillDraftInput>(emptyDraft())
  const [tagText, setTagText] = createSignal("")
  const systemSkills = createMemo(() => skills().filter((skill) => skill.target_type === "global" || skill.scope_type === "system"))
  const mySkills = createMemo(() => skills().filter((skill) => skill.target_type === "user" || skill.scope_type === "user"))
  const editingSkill = createMemo(() => skills().find((skill) => skill.id === editingId()) || null)
  const editingPackageSummary = createMemo(() => {
    const skill = editingSkill()
    return skill ? packageSummary(skill) : ""
  })

  async function refresh() {
    setLoading(true)
    setError(null)
    try {
      const rows = await listMarketplaceSkillsStrict({ sandboxId, limit: 200 })
      setSkills(rows)
    } catch (err) {
      setError(errorText(err, "无法连接 antcode Skills 服务，请刷新容器或联系管理员检查 AGENTSERVER_URL。"))
    } finally {
      setLoading(false)
    }
  }

  onMount(refresh)

  function setDraftField<K extends keyof SkillDraftInput>(key: K, value: SkillDraftInput[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }))
  }

  function startCreate() {
    setMode("create")
    setEditingId(null)
    setTagText("")
    setDraft(emptyDraft())
  }

  function startEdit(skill: MarketplaceSkill) {
    setMode("edit")
    setEditingId(skill.id)
    setTagText(skillTags(skill).join(", "))
    setDraft({
      title: skill.title,
      summary: skill.summary,
      skill_key: skill.skill_key,
      content_markdown: skill.content_markdown || "",
      source: typeof skill.metadata?.source === "string" ? skill.metadata.source : "manual_edit",
      enabled: skill.enabled,
      sandbox_id: sandboxId || undefined,
    })
  }

  async function saveDraft() {
    const current = draft()
    if (!current.title.trim() || !current.content_markdown.trim()) {
      setError("请填写 Skill 名称和内容。")
      return
    }
    setSaving(true)
    setError(null)
    setMessage(null)
    const payload: SkillDraftInput = {
      ...current,
      skill_key: slugifySkillKey(current.skill_key || current.title),
      tags: tagText().split(",").map((tag) => tag.trim()).filter(Boolean),
      sandbox_id: sandboxId || undefined,
    }
    try {
      const saved = mode() === "edit" && editingId()
        ? await updatePersonalSkill(editingId()!, payload)
        : await createPersonalSkill(payload)
      setMessage("已保存并同步到当前会话。")
      await refresh()
      startEdit(saved)
    } catch (err) {
      setError(errorText(err, "保存失败，请检查内容后重试。"))
    } finally {
      setSaving(false)
    }
  }

  async function toggleSkill(skill: MarketplaceSkill) {
    setError(null)
    setMessage(null)
    try {
      await setMarketplaceSkillEnabled(skill.id, !skill.enabled, { sandboxId })
      setMessage(!skill.enabled ? "已启用并同步。" : "已停用并同步。")
      await refresh()
    } catch (err) {
      setError(errorText(err, "启用状态更新失败。"))
    }
  }

  async function removeSkill(skill: MarketplaceSkill) {
    setError(null)
    setMessage(null)
    try {
      await deletePersonalSkill(skill.id, { sandboxId })
      setMessage("已删除并同步。")
      if (editingId() === skill.id) startCreate()
      await refresh()
    } catch (err) {
      setError(errorText(err, "删除失败；只能删除自己创建的 Skill。"))
    }
  }

  async function uploadSkillFile(file: File | undefined) {
    if (!file) return
    setError(null)
    setMessage(null)
    if (!file.name.toLowerCase().endsWith(".md")) {
      setError("请选择 Markdown 文件，推荐文件名为 SKILL.md。")
      return
    }
    const text = await file.text().catch(() => "")
    if (!text.trim()) {
      setError("没有读取到文件内容。")
      return
    }
    const parsed = parseSkillMarkdown(text, file.name)
    setMode("create")
    setEditingId(null)
    setDraft({
      title: parsed.title,
      summary: parsed.summary,
      skill_key: parsed.key,
      content_markdown: text,
      source: "upload",
      enabled: true,
      sandbox_id: sandboxId || undefined,
    })
    setMessage("已读取 SKILL.md，请确认后保存为个人 Skill。")
  }

  async function uploadSkillZip(file: File | undefined) {
    if (!file) return
    setError(null)
    setMessage(null)
    if (!file.name.toLowerCase().endsWith(".zip")) {
      setError("请选择 zip 格式的 Skill 包。")
      return
    }
    setSaving(true)
    try {
      const result = await importSkillPackage(file, { sandboxId, enabled: true })
      const pkg = result.package
      const extra = pkg?.file_count ? `，已保留 ${pkg.file_count} 个包内文件` : ""
      setMessage(`已导入并启用 ${result.skill.title || result.skill.skill_key}${extra}。再次导入同名包会更新这个 Skill。`)
      await refresh()
      startEdit(result.skill)
    } catch (err) {
      setError(errorText(err, "导入 Skill 包失败，请确认压缩包中包含 SKILL.md。"))
    } finally {
      setSaving(false)
    }
  }

  async function scanAndImportWorkspace() {
    if (!directory) {
      setError("当前没有项目目录，无法扫描工作区 Skills。")
      return
    }
    setLoading(true)
    setError(null)
    setMessage(null)
    try {
      const files = await scanWorkspaceSkillFiles(basePath.serverUrl, directory)
      if (files.length === 0) {
        setMessage("未发现 .antcode/skills/<skill-key>/SKILL.md。")
        return
      }
      const existingKeys = new Set(mySkills().map((skill) => skill.skill_key))
      const duplicates = files.filter((file) => existingKeys.has(file.skill_key)).map((file) => file.skill_key)
      const imported = await importWorkspaceSkills(files, { sandboxId })
      setMessage(duplicates.length > 0 ? `已导入 ${imported.length} 个工作区 Skill；同名项已创建副本。` : `已导入 ${imported.length} 个工作区 Skill。`)
      await refresh()
    } catch (err) {
      setError(errorText(err, "扫描或导入工作区 Skills 失败。"))
    } finally {
      setLoading(false)
    }
  }

  async function distillDraft() {
    setLoading(true)
    setError(null)
    setMessage(null)
    try {
      const next = await distillSkillDraft({ sandboxId })
      setMode("create")
      setEditingId(null)
      setDraft({ ...next, source: "session_distill", enabled: true, sandbox_id: sandboxId || undefined })
      setTagText("会话提炼")
      setMessage("已生成草稿，请编辑确认后保存。")
    } catch (err) {
      setError(errorText(err, "提炼失败；当前可能还没有可用的会话归档。"))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div class="space-y-5">
      <div>
        <h1 class="text-xl font-semibold" style={{ color: "var(--text-strong)" }}>Skills</h1>
        <p class="text-sm mt-1" style={{ color: "var(--text-weak)" }}>
          管理你自己的 OpenCode Skills。普通文件仍放在工作区文件树；这里用于导入完整 Skill 包、启用能力，并在聊天里通过 /skill 或 @skill: 临时引用。
        </p>
      </div>

      <Show when={message()}>
        <div class="px-3 py-2 rounded-md text-sm" style={{ background: "rgba(16,185,129,0.10)", color: "rgb(5,150,105)", border: "1px solid rgba(16,185,129,0.22)" }}>{message()}</div>
      </Show>
      <Show when={error()}>
        <div class="px-3 py-2 rounded-md text-sm" style={{ background: "rgba(239,68,68,0.10)", color: "rgb(220,38,38)", border: "1px solid rgba(239,68,68,0.22)" }}>{error()}</div>
      </Show>

      <section class="rounded-lg overflow-hidden" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
        <div class="px-4 py-3 flex items-center justify-between" style={{ "border-bottom": "1px solid var(--border-base)" }}>
          <div>
            <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>系统 Skills</h2>
            <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>管理员提供，默认可在 /skill 中使用；停用只影响当前账号或工作区。</p>
          </div>
          <Button variant="ghost" size="sm" onClick={refresh} disabled={loading()}><RefreshCw class="w-4 h-4" />刷新</Button>
        </div>
        <div class="divide-y" style={{ "border-color": "var(--border-base)" }}>
          <Show when={systemSkills().length > 0} fallback={<div class="p-6 text-sm" style={{ color: "var(--text-weak)" }}>当前没有系统 Skills。请让管理员在后台上传或刷新全局索引。</div>}>
            <For each={systemSkills()}>
              {(skill) => (
                <div class="p-4 flex items-start justify-between gap-4">
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2">
                      <span class="font-medium truncate" style={{ color: "var(--text-strong)" }}>{skill.title || skill.skill_key}</span>
                      <span class="text-[11px] px-1.5 py-0.5 rounded" style={{ background: "var(--surface-inset)", color: "var(--text-weak)" }}>全局</span>
                      <Show when={skill.enabled} fallback={<span class="text-[11px] px-1.5 py-0.5 rounded" style={{ background: "rgba(245,158,11,0.12)", color: "rgb(217,119,6)" }}>已停用</span>}>
                        <span class="text-[11px] px-1.5 py-0.5 rounded" style={{ background: "rgba(16,185,129,0.12)", color: "rgb(5,150,105)" }}>已启用</span>
                      </Show>
                    </div>
                    <div class="text-xs mt-1 truncate" style={{ color: "var(--text-weak)" }}>@skill:{skill.skill_key}</div>
                    <Show when={skill.summary}><p class="text-sm mt-2 line-clamp-2" style={{ color: "var(--text-base)" }}>{skill.summary}</p></Show>
                    <Show when={packageSummary(skill)}>
                      <div class="mt-2 inline-flex items-center gap-1.5 text-xs" style={{ color: "var(--text-weak)" }}>
                        <Package class="w-3.5 h-3.5" />
                        {packageSummary(skill)}
                      </div>
                    </Show>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => toggleSkill(skill)}>{skill.enabled ? "停用" : "启用"}</Button>
                </div>
              )}
            </For>
          </Show>
        </div>
      </section>

      <section class="rounded-lg overflow-hidden" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
        <div class="px-4 py-3 flex items-center justify-between" style={{ "border-bottom": "1px solid var(--border-base)" }}>
          <div>
            <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>我的 Skills</h2>
            <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>个人私有，容器删除后仍随账号保留。</p>
          </div>
          <div class="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={refresh} disabled={loading()}><RefreshCw class="w-4 h-4" />刷新</Button>
            <Button variant="ghost" size="sm" onClick={startCreate}><Plus class="w-4 h-4" />新建</Button>
          </div>
        </div>
        <div class="divide-y" style={{ "border-color": "var(--border-base)" }}>
          <Show when={mySkills().length > 0} fallback={<div class="p-6 text-sm" style={{ color: "var(--text-weak)" }}>还没有个人 Skills。建议先把文件放到 .antcode/skills/&lt;skill-key&gt;/SKILL.md 后扫描导入，也可以直接导入 SKILL.md 或从当前会话提炼。</div>}>
            <For each={mySkills()}>
              {(skill) => (
                <div class="p-4 flex items-start justify-between gap-4">
                  <button class="text-left min-w-0 flex-1" onClick={() => startEdit(skill)}>
                    <div class="flex items-center gap-2">
                      <span class="font-medium truncate" style={{ color: "var(--text-strong)" }}>{skill.title || skill.skill_key}</span>
                      <span class="text-[11px] px-1.5 py-0.5 rounded" style={{ background: "var(--surface-inset)", color: "var(--text-weak)" }}>{skillSourceLabel(skill)}</span>
                      <Show when={skill.enabled}><span class="text-[11px] px-1.5 py-0.5 rounded" style={{ background: "rgba(16,185,129,0.12)", color: "rgb(5,150,105)" }}>已启用</span></Show>
                    </div>
                    <div class="text-xs mt-1 truncate" style={{ color: "var(--text-weak)" }}>@skill:{skill.skill_key}</div>
                    <Show when={skill.summary}><p class="text-sm mt-2 line-clamp-2" style={{ color: "var(--text-base)" }}>{skill.summary}</p></Show>
                    <Show when={packageSummary(skill)}>
                      <div class="mt-2 inline-flex items-center gap-1.5 text-xs" style={{ color: "var(--text-weak)" }}>
                        <Package class="w-3.5 h-3.5" />
                        {packageSummary(skill)}
                      </div>
                    </Show>
                  </button>
                  <div class="flex items-center gap-2 shrink-0">
                    <Button variant="ghost" size="sm" onClick={() => toggleSkill(skill)}>{skill.enabled ? "停用" : "启用"}</Button>
                    <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(skill)}><Trash2 class="w-4 h-4" /></Button>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </div>
      </section>

      <section class="rounded-lg overflow-hidden" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
        <div class="px-4 py-3 flex flex-wrap items-center justify-between gap-2" style={{ "border-bottom": "1px solid var(--border-base)" }}>
          <div>
            <h2 class="text-sm font-medium" style={{ color: "var(--text-strong)" }}>{mode() === "edit" ? "编辑 Skill" : "导入 / 创建 Skill"}</h2>
            <p class="text-xs mt-1" style={{ color: "var(--text-weak)" }}>互联网下载的 Skill 通常是 zip 包，优先用“导入 Skill 包”；单文件再用 SKILL.md。</p>
          </div>
          <div class="flex items-center gap-2">
            <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm cursor-pointer" style={{ border: "1px solid var(--border-base)", color: "var(--text-base)" }}>
              <Archive class="w-4 h-4" />导入 Skill 包
              <input
                type="file"
                accept=".zip,application/zip,application/x-zip-compressed"
                class="hidden"
                disabled={saving()}
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0]
                  e.currentTarget.value = ""
                  void uploadSkillZip(file)
                }}
              />
            </label>
            <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm cursor-pointer" style={{ border: "1px solid var(--border-base)", color: "var(--text-base)" }}>
              <FileUp class="w-4 h-4" />导入 SKILL.md
              <input
                type="file"
                accept=".md,text/markdown,text/plain"
                class="hidden"
                onChange={(e) => {
                  const file = e.currentTarget.files?.[0]
                  e.currentTarget.value = ""
                  void uploadSkillFile(file)
                }}
              />
            </label>
            <Button variant="ghost" size="sm" onClick={scanAndImportWorkspace} disabled={loading()}><RefreshCw class="w-4 h-4" />扫描工作区</Button>
            <Button variant="ghost" size="sm" onClick={distillDraft}><Sparkles class="w-4 h-4" />会话提炼</Button>
          </div>
        </div>
        <div class="p-4 space-y-4">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label class="block">
              <span class="text-sm" style={{ color: "var(--text-base)" }}>名称</span>
              <input class="mt-1 w-full px-3 py-2 rounded-md text-sm" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-strong)" }} value={draft().title} onInput={(e) => setDraftField("title", e.currentTarget.value)} />
            </label>
            <label class="block">
              <span class="text-sm" style={{ color: "var(--text-base)" }}>引用 Key</span>
              <input class="mt-1 w-full px-3 py-2 rounded-md text-sm" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-strong)" }} value={draft().skill_key || ""} disabled={mode() === "edit"} onInput={(e) => setDraftField("skill_key", e.currentTarget.value)} />
            </label>
          </div>
          <label class="block">
            <span class="text-sm" style={{ color: "var(--text-base)" }}>简介</span>
            <input class="mt-1 w-full px-3 py-2 rounded-md text-sm" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-strong)" }} value={draft().summary || ""} onInput={(e) => setDraftField("summary", e.currentTarget.value)} />
          </label>
          <label class="block">
            <span class="text-sm" style={{ color: "var(--text-base)" }}>标签</span>
            <input class="mt-1 w-full px-3 py-2 rounded-md text-sm" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-strong)" }} placeholder="爬虫, 前端, 排障" value={tagText()} onInput={(e) => setTagText(e.currentTarget.value)} />
          </label>
          <Show when={mode() === "edit" && editingPackageSummary()}>
            <div class="px-3 py-2 rounded-md text-xs" style={{ background: "rgba(139,124,246,0.10)", color: "var(--text-base)", border: "1px solid rgba(139,124,246,0.22)" }}>
              当前是完整 Skill 包：{editingPackageSummary()}。这里编辑的是入口 SKILL.md；包内 scripts、templates、assets 会继续随启用状态同步到 OpenCode。
            </div>
          </Show>
          <label class="block">
            <span class="text-sm" style={{ color: "var(--text-base)" }}>SKILL.md 内容</span>
            <textarea class="mt-1 w-full min-h-[320px] px-3 py-2 rounded-md text-sm font-mono" style={{ background: "var(--surface-inset)", border: "1px solid var(--border-base)", color: "var(--text-strong)", "line-height": "1.6" }} value={draft().content_markdown} onInput={(e) => setDraftField("content_markdown", e.currentTarget.value)} />
          </label>
          <div class="flex justify-end gap-2">
            <Button variant="ghost" onClick={startCreate}>清空</Button>
            <Button onClick={saveDraft} disabled={saving()}><Show when={saving()} fallback={<><Save class="w-4 h-4" />保存并启用</>}><Play class="w-4 h-4" />保存中</Show></Button>
          </div>
        </div>
      </section>

      <section class="rounded-lg p-4" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
        <div class="flex items-start gap-3">
          <Check class="w-4 h-4 mt-0.5 shrink-0" style={{ color: "rgb(5,150,105)" }} />
          <div class="text-sm" style={{ color: "var(--text-base)" }}>
            账号级 Skill 包会保存完整目录；工作区导入目录仍是 <code>.antcode/skills/&lt;skill-key&gt;/SKILL.md</code>，适合临时编辑后扫描导入。
          </div>
        </div>
      </section>

      <Show when={deleteTarget()}>
        {(target) => (
          <div class="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.36)" }}>
            <div class="w-full max-w-sm rounded-lg p-4 shadow-xl" style={{ background: "var(--background-base)", border: "1px solid var(--border-base)" }}>
              <h3 class="text-base font-medium" style={{ color: "var(--text-strong)" }}>删除 Skill</h3>
              <p class="text-sm mt-2" style={{ color: "var(--text-base)" }}>
                确定删除 “{target().title || target().skill_key}” 吗？删除后会同步到当前会话。
              </p>
              <div class="flex justify-end gap-2 mt-4">
                <Button variant="ghost" onClick={() => setDeleteTarget(null)}>取消</Button>
                <Button
                  variant="danger"
                  onClick={async () => {
                    const item = target()
                    setDeleteTarget(null)
                    await removeSkill(item)
                  }}
                >
                  删除
                </Button>
              </div>
            </div>
          </div>
        )}
      </Show>
    </div>
  )
}
