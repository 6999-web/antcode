import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Box, Clock3, Cpu, Loader2, MemoryStick, Network, Plus, Sparkles, Terminal, Trash2, X } from 'lucide-react'
import { getWorkspaceDefaults, type SandboxDeclaredService, type WorkspaceSandboxDefaults } from '../lib/api'

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]'
const inputClass = `console-input w-full ${focusRing}`
const secondaryButtonClass = `console-secondary-button rounded-xl px-4 py-2.5 text-sm font-medium transition-colors active:scale-[0.99] ${focusRing}`
const primaryButtonClass = `console-primary-button rounded-xl px-4 py-2.5 text-sm font-medium transition active:scale-[0.99] disabled:cursor-not-allowed ${focusRing}`

interface CreateSandboxModalProps {
  workspaceId: string
  onClose: () => void
  onCreate: (
    name: string,
    type: 'opencode',
    cpu?: number,
    memory?: number,
	    idleTimeout?: number,
	    metadata?: Record<string, unknown>,
	    services?: SandboxDeclaredService[],
	  ) => void
  creating: boolean
}

export function CreateSandboxModal({ workspaceId, onClose, onCreate, creating }: CreateSandboxModalProps) {
  const backdropPointerDown = useRef(false)
  const [name, setName] = useState('新容器')
  const [defaults, setDefaults] = useState<WorkspaceSandboxDefaults | null>(null)
  const [loadingDefaults, setLoadingDefaults] = useState(true)
  const [cpuCores, setCpuCores] = useState('')
  const [memoryMB, setMemoryMB] = useState('')
	  const [timeoutMinutes, setTimeoutMinutes] = useState('')
	  const [services, setServices] = useState<SandboxDeclaredService[]>([
	    {
	      id: 'frontend',
	      name: '前端',
	      kind: 'frontend',
	      port: 5173,
	      path: '/',
	      command: 'npm run dev -- --host 0.0.0.0 --port 5173',
	      visibility: 'workspace',
	      auto_start: true,
	    },
	    {
	      id: 'backend',
	      name: '后端',
	      kind: 'backend',
	      port: 8000,
	      path: '/',
	      command: '',
	      visibility: 'workspace',
	      auto_start: false,
	    },
	  ])
	  const [validationError, setValidationError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) setLoadingDefaults(true)
    })
    getWorkspaceDefaults(workspaceId)
      .then((d) => {
        if (cancelled) return
        setDefaults(d)
        setCpuCores(String(d.max_sandbox_cpu / 1000))
        setMemoryMB(String(Math.round(d.max_sandbox_memory / (1024 * 1024))))
        setTimeoutMinutes(String(Math.round(d.max_idle_timeout / 60)))
      })
      .catch(() => {
        if (!cancelled) setDefaults(null)
      })
      .finally(() => {
        if (!cancelled) setLoadingDefaults(false)
      })
    return () => {
      cancelled = true
    }
  }, [workspaceId])

	  const validate = (): { cpu: number; memory: number; idleTimeout: number; services: SandboxDeclaredService[] } | null => {
    if (!defaults) return null

    const cpu = parseFloat(cpuCores)
    const mem = parseFloat(memoryMB)
    const timeout = parseFloat(timeoutMinutes)

    if (isNaN(cpu) || cpu <= 0) {
      setValidationError('CPU 必须大于 0，请调整后重试。')
      return null
    }
    const cpuMillis = Math.round(cpu * 1000)
    if (cpuMillis > defaults.max_sandbox_cpu) {
      setValidationError(`CPU 不能超过 ${defaults.max_sandbox_cpu / 1000} 核，请调低后重试。`)
      return null
    }

    if (isNaN(mem) || mem <= 0) {
      setValidationError('内存必须大于 0，请调整后重试。')
      return null
    }
    const memBytes = Math.round(mem * 1024 * 1024)
    if (memBytes > defaults.max_sandbox_memory) {
      setValidationError(`内存不能超过 ${Math.round(defaults.max_sandbox_memory / (1024 * 1024))} MB，请调低后重试。`)
      return null
    }

    if (isNaN(timeout) || timeout < 0) {
      setValidationError('空闲超时时间必须大于或等于 0，请调整后重试。')
      return null
    }
    const timeoutSecs = Math.round(timeout * 60)
    if (defaults.max_idle_timeout > 0 && timeoutSecs > defaults.max_idle_timeout) {
      setValidationError(`空闲超时时间不能超过 ${Math.round(defaults.max_idle_timeout / 60)} 分钟，请调低后重试。`)
      return null
    }

	    const normalizedServices = services
	      .map((svc) => ({
	        ...svc,
	        id: svc.id.trim() || `service-${svc.port}`,
	        name: svc.name.trim() || `服务 ${svc.port}`,
	        kind: svc.kind || 'service',
	        port: Number(svc.port),
	        path: svc.path?.trim() || '/',
	        command: svc.command?.trim() || '',
	        visibility: svc.visibility || 'workspace',
	      }))
	      .filter((svc) => Number.isInteger(svc.port) && svc.port > 0 && svc.port <= 65535)
	    if (normalizedServices.length === 0) {
	      setValidationError('至少需要保留一个服务入口端口。')
	      return null
	    }
	    setValidationError(null)
	    return { cpu: cpuMillis, memory: memBytes, idleTimeout: timeoutSecs, services: normalizedServices }
	  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const resources = validate()
    if (!resources) return
	    onCreate(name, 'opencode', resources.cpu, resources.memory, resources.idleTimeout, undefined, resources.services)
	  }

	  const updateService = (index: number, patch: Partial<SandboxDeclaredService>) => {
	    setServices((prev) => prev.map((svc, i) => i === index ? { ...svc, ...patch } : svc))
	  }

	  const addService = () => {
	    setServices((prev) => [
	      ...prev,
	      {
	        id: `service-${prev.length + 1}`,
	        name: '服务',
	        kind: 'service',
	        port: 8080,
	        path: '/',
	        command: '',
	        visibility: 'workspace',
	        auto_start: false,
	      },
	    ])
	  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 px-4 py-2 sm:items-center sm:py-4"
      onPointerDown={(e) => {
        backdropPointerDown.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (backdropPointerDown.current && e.target === e.currentTarget) {
          onClose()
        }
        backdropPointerDown.current = false
      }}
    >
      <div className="console-modal-panel w-full max-w-2xl max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain p-6 md:p-7" onClick={(e) => e.stopPropagation()}>
        <div className="mb-6 flex items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="console-brand-mark h-14 w-14">
              <Box size={28} />
            </div>
            <div>
              <div className="console-chip-soft inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em]">
                <Sparkles size={12} />
                AntCode Runtime
              </div>
              <h2 className="mt-3 text-2xl font-semibold tracking-[-0.03em] text-[var(--foreground)]">创建容器</h2>
              <p className="mt-2 text-sm leading-6 text-[var(--muted-foreground)]">
                选择资源规格并创建新的开发环境。课程依赖与工作区默认配置会在创建后自动继承。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭创建容器弹窗"
            className={`rounded-xl p-2 transition-colors hover:bg-[var(--secondary)] ${focusRing}`}
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="console-soft-block p-4 md:p-5">
            <div className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-[var(--muted-foreground)]">基础信息</div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-[var(--foreground)]">名称</label>
              <input
                type="text"
                name="sandbox-name"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          <div className="console-soft-block p-4 md:p-5">
            <div className="mb-3 text-xs font-semibold uppercase tracking-[0.18em] text-[var(--muted-foreground)]">运行时</div>
            <div className="workspace-card rounded-2xl px-4 py-4">
              <div className="flex items-start gap-3">
                <div className="console-brand-mark h-11 w-11">
                  <Box size={20} />
                </div>
                <div>
                  <div className="text-sm font-semibold text-[var(--foreground)]">AntCode</div>
                  <div className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">通用编程、终端协作与预览调试</div>
                </div>
              </div>
            </div>
            <p className="mt-3 text-xs leading-5 text-[var(--muted-foreground)]">
              当前系统仅开放 AntCode 容器。它支持上传图片、PDF、Office 文档，以及 `SKILL.md`、Markdown、文本等自定义文件到工作区。
            </p>
          </div>

	          {loadingDefaults ? (
            <div className="console-soft-block flex items-center justify-center gap-2 py-5 text-sm text-[var(--muted-foreground)]">
              <Loader2 size={14} className="animate-spin" />
              加载默认配置中…
            </div>
          ) : defaults ? (
            <div className="console-soft-block p-4 md:p-5">
              <div className="mb-4 text-xs font-semibold uppercase tracking-[0.18em] text-[var(--muted-foreground)]">资源配置</div>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="console-metric-tile px-4 py-4">
                  <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                    <Cpu size={13} />
                    CPU
                  </div>
                  <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">最高 {defaults.max_sandbox_cpu / 1000} 核</div>
                </div>
                <div className="console-metric-tile px-4 py-4">
                  <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                    <MemoryStick size={13} />
                    Memory
                  </div>
                  <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">
                    最高 {Math.round(defaults.max_sandbox_memory / (1024 * 1024))} MB
                  </div>
                </div>
                <div className="console-metric-tile px-4 py-4">
                  <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-[var(--muted-foreground)]">
                    <Clock3 size={13} />
                    Idle Timeout
                  </div>
                  <div className="mt-2 text-lg font-semibold text-[var(--foreground)]">
                    {defaults.max_idle_timeout > 0 ? `${Math.round(defaults.max_idle_timeout / 60)} 分钟内` : '不限制'}
                  </div>
                </div>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[var(--foreground)]">
                    CPU（核）
                    <span className="ml-1 text-xs font-normal text-[var(--muted-foreground)]">最大 {defaults.max_sandbox_cpu / 1000}</span>
                  </label>
                  <input
                    type="number"
                    name="sandbox-cpu"
                    autoComplete="off"
                    inputMode="decimal"
                    value={cpuCores}
                    onChange={(e) => setCpuCores(e.target.value)}
                    step="0.5"
                    min="0.5"
                    max={defaults.max_sandbox_cpu / 1000}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium text-[var(--foreground)]">
                    内存（MB）
                    <span className="ml-1 text-xs font-normal text-[var(--muted-foreground)]">最大 {Math.round(defaults.max_sandbox_memory / (1024 * 1024))}</span>
                  </label>
                  <input
                    type="number"
                    name="sandbox-memory"
                    autoComplete="off"
                    inputMode="numeric"
                    value={memoryMB}
                    onChange={(e) => setMemoryMB(e.target.value)}
                    step="256"
                    min="256"
                    max={Math.round(defaults.max_sandbox_memory / (1024 * 1024))}
                    className={inputClass}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-sm font-medium text-[var(--foreground)]">
                    空闲超时（分钟）
                    <span className="ml-1 text-xs font-normal text-[var(--muted-foreground)]">
                      {defaults.max_idle_timeout > 0 ? `最大 ${Math.round(defaults.max_idle_timeout / 60)}` : '不限'}，0 表示永不超时
                    </span>
                  </label>
                  <input
                    type="number"
                    name="sandbox-idle-timeout"
                    autoComplete="off"
                    inputMode="numeric"
                    value={timeoutMinutes}
                    onChange={(e) => setTimeoutMinutes(e.target.value)}
                    step="5"
                    min="0"
                    max={defaults.max_idle_timeout > 0 ? Math.round(defaults.max_idle_timeout / 60) : undefined}
                    className={inputClass}
                  />
                </div>
              </div>
            </div>
	          ) : null}

	          <div className="console-soft-block p-4 md:p-5">
	            <div className="mb-4 flex items-center justify-between gap-3">
	              <div>
	                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-[var(--muted-foreground)]">
	                  <Network size={13} />
	                  服务入口
	                </div>
	                <p className="mt-2 text-xs leading-5 text-[var(--muted-foreground)]">
	                  创建后系统会为这些容器内端口生成可点击访问地址。
	                </p>
	              </div>
	              <button type="button" onClick={addService} className={secondaryButtonClass}>
	                <Plus size={14} />
	                添加
	              </button>
	            </div>
	            <div className="flex flex-col gap-3">
	              {services.map((svc, index) => (
	                <div key={`${svc.id}-${index}`} className="workspace-card rounded-2xl p-4">
	                  <div className="grid gap-3 md:grid-cols-[1fr_120px_110px_1fr_auto]">
	                    <div>
	                      <label className="mb-1.5 block text-xs font-medium text-[var(--muted-foreground)]">名称</label>
	                      <input value={svc.name} onChange={(e) => updateService(index, { name: e.target.value })} className={inputClass} />
	                    </div>
	                    <div>
	                      <label className="mb-1.5 block text-xs font-medium text-[var(--muted-foreground)]">类型</label>
	                      <select value={svc.kind} onChange={(e) => updateService(index, { kind: e.target.value })} className={inputClass}>
	                        <option value="frontend">前端</option>
	                        <option value="backend">后端</option>
	                        <option value="service">服务</option>
	                      </select>
	                    </div>
	                    <div>
	                      <label className="mb-1.5 block text-xs font-medium text-[var(--muted-foreground)]">端口</label>
	                      <input type="number" min="1" max="65535" value={svc.port} onChange={(e) => updateService(index, { port: Number(e.target.value) })} className={inputClass} />
	                    </div>
	                    <div>
	                      <label className="mb-1.5 block text-xs font-medium text-[var(--muted-foreground)]">路径</label>
	                      <input value={svc.path || '/'} onChange={(e) => updateService(index, { path: e.target.value })} className={inputClass} />
	                    </div>
	                    <button
	                      type="button"
	                      aria-label="删除服务入口"
	                      onClick={() => setServices((prev) => prev.filter((_, i) => i !== index))}
	                      disabled={services.length <= 1}
	                      className={`mt-6 rounded-xl p-2 text-red-400 transition-colors hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40 ${focusRing}`}
	                    >
	                      <Trash2 size={16} />
	                    </button>
	                  </div>
	                  <div className="mt-3 grid gap-3 md:grid-cols-[1fr_auto]">
	                    <div>
	                      <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[var(--muted-foreground)]">
	                        <Terminal size={12} />
	                        启动命令
	                      </label>
	                      <input value={svc.command || ''} onChange={(e) => updateService(index, { command: e.target.value })} placeholder="可留空，运行后由多 agent/runner 识别" className={inputClass} />
	                    </div>
	                    <label className="mt-6 inline-flex items-center gap-2 text-xs font-medium text-[var(--foreground)]">
	                      <input
	                        type="checkbox"
	                        checked={svc.auto_start}
	                        onChange={(e) => updateService(index, { auto_start: e.target.checked })}
	                        className="h-4 w-4 rounded border-[var(--border)]"
	                      />
	                      自动启动
	                    </label>
	                  </div>
	                </div>
	              ))}
	            </div>
	          </div>

	          {validationError && (
            <div className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-500">
              {validationError}
            </div>
          )}

          <div className="sticky bottom-0 z-10 -mx-6 mt-2 flex justify-end gap-3 border-t border-[var(--border)] bg-[var(--card)]/95 px-6 py-3 backdrop-blur md:-mx-7 md:px-7">
            <button type="button" onClick={onClose} className={secondaryButtonClass}>
              取消
            </button>
            <button type="submit" disabled={creating || !name.trim() || loadingDefaults} className={primaryButtonClass}>
              {creating ? '创建中…' : '创建容器'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
