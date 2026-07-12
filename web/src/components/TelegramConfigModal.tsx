import { useState } from 'react'
import { X, Bot, Loader2, CheckCircle2 } from 'lucide-react'
import { telegramConfigure, workspaceTelegramConfigure } from '../lib/api'

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]'

interface TelegramConfigModalProps {
  sandboxId?: string
  workspaceId?: string
  onClose: () => void
  onConnected: () => void
}

export function TelegramConfigModal({ sandboxId, workspaceId, onClose, onConnected }: TelegramConfigModalProps) {
  const [botToken, setBotToken] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'connected' | 'error'>('idle')
  const [error, setError] = useState('')
  const [botName, setBotName] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!botToken.trim()) return

    setStatus('loading')
    setError('')
    try {
      const result = workspaceId
        ? await workspaceTelegramConfigure(workspaceId, botToken.trim())
        : await telegramConfigure(sandboxId!, botToken.trim())
      setBotName(result.bot_name || result.bot_id)
      setStatus('connected')
      onConnected()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Telegram 机器人配置失败，请检查 Token 后重试。')
      setStatus('error')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="relative w-full max-w-md rounded-xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-2xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭 Telegram 配置弹窗"
          className={`absolute right-4 top-4 rounded p-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] hover:text-[var(--foreground)] ${focusRing}`}
        >
          <X size={16} />
        </button>

        <div className="flex items-center gap-2 mb-4">
          <Bot size={20} className="text-blue-400" />
          <h2 className="text-lg font-semibold text-[var(--foreground)]">配置 Telegram 机器人</h2>
        </div>

        {status === 'connected' ? (
          <div className="flex flex-col items-center gap-3 py-6">
            <CheckCircle2 size={48} className="text-green-400" />
            <p className="text-sm text-[var(--foreground)]">
              机器人 <span className="font-mono font-medium">@{botName}</span> 已连接
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <p className="text-xs text-[var(--muted-foreground)] mb-3">
              填写从 <span className="font-mono">@BotFather</span> 获取的 Telegram Bot Token。
            </p>
            <input
              type="password"
              name="telegram-bot-token"
              autoComplete="off"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              placeholder="123456:ABC-DEF..."
              autoFocus
              disabled={status === 'loading'}
              className={`w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-sm font-mono text-[var(--foreground)] placeholder:text-[var(--muted-foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)] disabled:opacity-50 ${focusRing}`}
            />
            {error && (
              <p className="mt-2 text-xs text-red-400">{error}</p>
            )}
            <button
              type="submit"
              disabled={!botToken.trim() || status === 'loading'}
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
