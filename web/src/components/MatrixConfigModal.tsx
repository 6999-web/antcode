import { useState } from 'react'
import { X, Loader2, CheckCircle2, Hash } from 'lucide-react'
import { matrixConfigure, workspaceMatrixConfigure } from '../lib/api'

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]'
const inputClass = `w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm font-mono text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)] disabled:opacity-50 ${focusRing}`

interface MatrixConfigModalProps {
  sandboxId?: string
  workspaceId?: string
  onClose: () => void
  onConnected: () => void
}

export function MatrixConfigModal({ sandboxId, workspaceId, onClose, onConnected }: MatrixConfigModalProps) {
  const [homeserverUrl, setHomeserverUrl] = useState('')
  const [accessToken, setAccessToken] = useState('')
  const [recoveryKey, setRecoveryKey] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'connected' | 'error'>('idle')
  const [error, setError] = useState('')
  const [userId, setUserId] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!homeserverUrl.trim() || !accessToken.trim()) return

    setStatus('loading')
    setError('')
    try {
      const result = workspaceId
        ? await workspaceMatrixConfigure(workspaceId, homeserverUrl.trim(), accessToken.trim(), recoveryKey.trim())
        : await matrixConfigure(sandboxId!, homeserverUrl.trim(), accessToken.trim(), recoveryKey.trim())
      setUserId(result.user_id || result.bot_id)
      setStatus('connected')
      onConnected()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Matrix 机器人配置失败，请检查服务地址、Token 和恢复密钥后重试。')
      setStatus('error')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="relative w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭 Matrix 配置弹窗"
          className={`absolute right-4 top-4 rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)] ${focusRing}`}
        >
          <X size={16} />
        </button>

        <div className="flex items-center gap-2 mb-4">
          <Hash size={20} className="text-purple-400" />
          <h2 className="text-lg font-semibold text-[var(--foreground)]">配置 Matrix 机器人</h2>
        </div>

        {status === 'connected' ? (
          <div className="flex flex-col items-center gap-3 py-6">
            <CheckCircle2 size={48} className="text-green-400" />
            <p className="text-sm text-[var(--foreground)]">
              已连接为 <span className="font-mono font-medium">{userId}</span>
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <p className="text-xs text-[var(--muted-foreground)] mb-3">
              填写 Matrix homeserver 地址、机器人访问 Token，以及用于端到端加密验证的恢复密钥。
            </p>
            <input
              type="url"
              name="matrix-homeserver-url"
              autoComplete="url"
              value={homeserverUrl}
              onChange={(e) => setHomeserverUrl(e.target.value)}
              placeholder="https://matrix.example.com"
              autoFocus
              disabled={status === 'loading'}
              className={inputClass}
            />
            <input
              type="password"
              name="matrix-access-token"
              autoComplete="off"
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
              placeholder="访问 Token"
              disabled={status === 'loading'}
              className={`mt-2 ${inputClass}`}
            />
            <input
              type="password"
              name="matrix-recovery-key"
              autoComplete="off"
              value={recoveryKey}
              onChange={(e) => setRecoveryKey(e.target.value)}
              placeholder="恢复密钥（EsTX …）"
              disabled={status === 'loading'}
              className={`mt-2 ${inputClass}`}
            />
            {error && (
              <p className="mt-2 text-xs text-red-400">{error}</p>
            )}
            <button
              type="submit"
              disabled={!homeserverUrl.trim() || !accessToken.trim() || status === 'loading'}
              className={`console-primary-button mt-4 w-full inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed ${focusRing}`}
            >
              {status === 'loading' ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  校验中…
                </>
              ) : (
                '连接机器人'
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
