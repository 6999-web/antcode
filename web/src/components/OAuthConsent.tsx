import { useEffect, useState } from 'react'
import { listMyWorkspaces, submitOAuthConsent, type Workspace } from '../lib/api'

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)]'
const secondaryButtonClass = `px-4 py-2 text-sm border border-[var(--border)] rounded-md transition-colors hover:bg-[var(--muted)] active:scale-[0.99] ${focusRing}`
const primaryButtonClass = `console-primary-button px-4 py-2 text-sm rounded-md transition hover:opacity-90 active:scale-[0.99] disabled:cursor-not-allowed ${focusRing}`

interface OAuthConsentProps {
  challenge: string
}

export function OAuthConsent({ challenge }: OAuthConsentProps) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [selected, setSelected] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    listMyWorkspaces()
      .then((ws) => {
        setWorkspaces(ws)
        if (ws.length === 1) setSelected(ws[0].id)
        setLoading(false)
      })
      .catch(() => {
        setError('工作区加载失败，请刷新页面后重试。')
        setLoading(false)
      })
  }, [])

  const handleSubmit = async (action: 'accept' | 'deny') => {
    if (action === 'accept' && !selected) {
      setError('请先选择一个工作区。')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const { redirect_to } = await submitOAuthConsent(challenge, selected, action)
      window.location.href = redirect_to
    } catch {
      setError('授权提交失败，请检查网络后重试。')
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-[var(--muted-foreground)]">加载中…</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="w-full max-w-md border border-[var(--border)] rounded-lg p-6 space-y-6">
        <div className="text-center">
          <h2 className="text-lg font-semibold">代理请求访问</h2>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            请选择要加入的工作区
          </p>
        </div>

        {workspaces.length === 0 ? (
          <div className="text-center text-sm text-[var(--muted-foreground)]">
            当前没有可用工作区，请联系管理员开通后重试。
          </div>
        ) : (
          <div className="space-y-2">
            {workspaces.map((ws) => (
              <label
                key={ws.id}
                className={`flex items-center gap-3 p-3 rounded-md border cursor-pointer transition-colors ${
                  selected === ws.id
                    ? 'border-[var(--primary)] bg-[var(--primary)]/5'
                    : 'border-[var(--border)] hover:border-[var(--muted-foreground)]'
                }`}
              >
                <input
                  type="radio"
                  name="workspace"
                  value={ws.id}
                  checked={selected === ws.id}
                  onChange={() => setSelected(ws.id)}
                  className="accent-[var(--primary)]"
                />
                <span className="text-sm font-medium">{ws.name}</span>
              </label>
            ))}
          </div>
        )}

        <div className="space-y-2 text-sm text-[var(--muted-foreground)]">
          <p className="font-medium text-[var(--foreground)]">请求权限：</p>
          <ul className="space-y-1 ml-2">
            <li>注册为本地代理</li>
            <li>接收并执行任务</li>
          </ul>
        </div>

        {error && (
          <div className="text-sm text-red-500 text-center">{error}</div>
        )}

        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={() => handleSubmit('deny')}
            disabled={submitting}
            className={secondaryButtonClass}
          >
            拒绝
          </button>
          <button
            type="button"
            onClick={() => handleSubmit('accept')}
            disabled={submitting || !selected}
            className={primaryButtonClass}
          >
            {submitting ? '授权中…' : '允许并加入'}
          </button>
        </div>
      </div>
    </div>
  )
}
