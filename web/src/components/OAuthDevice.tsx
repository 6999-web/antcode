import { useState } from 'react'

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--background)]'
const secondaryButtonClass = `px-4 py-2 text-sm border border-[var(--border)] rounded-md transition-colors hover:bg-[var(--muted)] active:scale-[0.99] ${focusRing}`
const primaryButtonClass = `console-primary-button px-4 py-2 text-sm rounded-md transition hover:opacity-90 active:scale-[0.99] disabled:cursor-not-allowed ${focusRing}`

interface OAuthDeviceProps {
  challenge: string
  userCode: string
}

export function OAuthDevice({ challenge, userCode }: OAuthDeviceProps) {
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const handleConfirm = async () => {
    setSubmitting(true)
    setError('')
    try {
      const res = await fetch('/api/oauth2/device/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ device_challenge: challenge, user_code: userCode }),
      })
      if (!res.ok) {
        const text = await res.text()
        throw new Error(text || '确认设备登录失败，请重新检查验证码后重试。')
      }
      const { redirect_to } = await res.json()
      window.location.href = redirect_to
    } catch (err) {
      setError(err instanceof Error ? err.message : '确认设备登录失败，请重新检查验证码后重试。')
      setSubmitting(false)
    }
  }

  const [denied, setDenied] = useState(false)

  const handleDeny = () => {
    setDenied(true)
    window.close() // May not work if page was not opened by JS.
  }

  return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="w-full max-w-md border border-[var(--border)] rounded-lg p-6 space-y-6">
        <div className="text-center">
          <h2 className="text-lg font-semibold">确认设备登录</h2>
          <p className="text-sm text-[var(--muted-foreground)] mt-1">
            有设备正在请求访问你的账号
          </p>
        </div>

        <div className="text-center">
          <p className="text-sm text-[var(--muted-foreground)]">请确认此验证码与你设备上显示的一致：</p>
          <div className="mt-3 inline-block rounded-md bg-[var(--secondary)] px-6 py-3">
            <code className="text-2xl font-mono font-bold tracking-widest text-[var(--foreground)]">
              {userCode}
            </code>
          </div>
        </div>

        {error && (
          <div className="text-sm text-red-500 text-center">{error}</div>
        )}

        {denied && (
          <div className="text-sm text-[var(--muted-foreground)] text-center">
            已拒绝授权，可以关闭此页面。
          </div>
        )}

        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={handleDeny}
            disabled={submitting}
            className={secondaryButtonClass}
          >
            拒绝
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting}
            className={primaryButtonClass}
          >
            {submitting ? '确认中…' : '确认登录'}
          </button>
        </div>
      </div>
    </div>
  )
}
