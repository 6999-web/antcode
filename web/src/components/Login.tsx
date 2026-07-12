import { useState, useEffect, type FormEvent } from 'react'
import { ArrowRight, LockKeyhole, ShieldCheck, UserRound, UserPlus } from 'lucide-react'
import { login, register, getOIDCProviders } from '../lib/api'

interface LoginProps {
  onSuccess: () => void
}

const providerLabels: Record<string, string> = {
  github: '使用 GitHub 登录',
  oidc: '使用单点登录',
}

export function Login({ onSuccess }: LoginProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [isRegister, setIsRegister] = useState(false)
  const [oidcProviders, setOidcProviders] = useState<string[]>([])
  const [passwordAuth, setPasswordAuth] = useState(false)
  const [registration, setRegistration] = useState({ enabled: false, public: false, needs_setup: false })
  const [providersLoaded, setProvidersLoaded] = useState(false)

  useEffect(() => {
    getOIDCProviders().then((data) => {
      setOidcProviders(data.providers)
      setPasswordAuth(data.password_auth)
      setRegistration(data.registration)
      if (data.registration.needs_setup) setIsRegister(true)
      setProvidersLoaded(true)
    })
  }, [])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      if (isRegister) {
        const result = await register(email, password, name)
        if (result.ok) {
          const loginOk = await login(email, password)
          if (loginOk) {
            onSuccess()
          } else {
            setError('注册成功，但自动登录失败。请返回登录页手动登录。')
          }
        } else {
          setError(result.message || '注册失败，请检查账号信息后重试。')
        }
      } else {
        const ok = await login(email, password)
        if (ok) {
          onSuccess()
        } else {
          setError('账号或密码错误，请检查后重试。')
        }
      }
    } catch {
      setError('连接失败，请检查网络或稍后重试。')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-shell min-h-screen overflow-hidden md:grid md:grid-cols-[minmax(0,1fr)_minmax(360px,420px)]">
      <aside className="hidden h-screen md:block">
        <img src="/antcode-login-hero.png" alt="AntCode login hero" className="h-full min-h-screen w-full object-cover object-center" />
      </aside>
      <main className="flex h-screen items-center justify-center overflow-hidden bg-[var(--background)] px-5 py-4 md:px-6">
        <div className="login-panel w-full max-w-[460px] max-h-[calc(100vh-1rem)] overflow-hidden rounded-2xl border p-6 text-[var(--card-foreground)] md:p-7">
          <div className="mb-7 text-center">
            <div className="console-brand-mark police-badge-mark mx-auto mb-4 h-16 w-16">
              <img src="/antcode-police-badge.png" alt="Police badge" className="h-full w-full object-contain" />
            </div>
            <div className="text-3xl font-semibold tracking-tight text-[var(--card-foreground)]">antcode</div>
            <p className="mt-2 text-sm text-[var(--muted-foreground)]">云端开发控制台</p>
            <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--console-accent-muted)] px-3 py-1 text-xs font-medium text-[var(--console-accent-strong)]">
              <ShieldCheck size={13} />
              内网部署 · 统一工作区 · 容器化开发
            </div>
          </div>

          {providersLoaded && registration.needs_setup && (
            <div className="mb-5 rounded-2xl border border-[var(--border)] bg-[var(--muted)]/80 px-4 py-3 text-sm text-[var(--muted-foreground)]">
              首次初始化：请创建管理员账号。初始化完成后，公开注册会自动关闭。
            </div>
          )}

          {!providersLoaded && (
            <div className="flex justify-center py-4">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--muted-foreground)] border-t-transparent" />
            </div>
          )}

          {providersLoaded && !passwordAuth && oidcProviders.length === 0 && (
            <p className="text-center text-sm text-[var(--destructive)]">当前没有可用的登录方式，请联系管理员。</p>
          )}

          {providersLoaded && passwordAuth && (
            <form onSubmit={handleSubmit} className="space-y-4">
              {isRegister && (
                <div>
                  <label htmlFor="login-name" className="mb-2 block text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted-foreground)]">
                    姓名
                  </label>
                  <div className="relative">
                    <UserPlus size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]" />
                    <input
                      id="login-name"
                      type="text"
                      name="name"
                      placeholder="请输入姓名"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoComplete="name"
                      autoFocus
                      className="console-input console-input-with-icon"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="login-email" className="mb-2 block text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted-foreground)]">
                  账号
                </label>
                <div className="relative">
                  <UserRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]" />
                  <input
                    id="login-email"
                    type="text"
                    name="email"
                    placeholder="请输入邮箱或账号"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="username"
                    autoFocus={!isRegister}
                    className="console-input console-input-with-icon"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="login-password" className="mb-2 block text-xs font-semibold uppercase tracking-[0.16em] text-[var(--muted-foreground)]">
                  密码
                </label>
                <div className="relative">
                  <LockKeyhole size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]" />
                  <input
                    id="login-password"
                    type="password"
                    name="password"
                    placeholder="请输入密码"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={isRegister ? 'new-password' : 'current-password'}
                    className="console-input console-input-with-icon"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-500">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !email || !password || (isRegister && !name.trim())}
                className="console-primary-button flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)] disabled:cursor-not-allowed"
              >
                <span>{loading ? (isRegister ? '创建账号中...' : '登录中...') : isRegister ? '创建账号' : '登录'}</span>
                {!loading && <ArrowRight size={15} />}
              </button>
            </form>
          )}

          {providersLoaded && oidcProviders.length > 0 && (
            <div className={passwordAuth ? 'mt-4' : ''}>
              {passwordAuth && (
                <div className="relative flex items-center justify-center">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-[var(--border)]" />
                  </div>
                  <span className="relative bg-[var(--card)] px-2 text-xs text-[var(--muted-foreground)]">或</span>
                </div>
              )}
              <div className={passwordAuth ? 'mt-4 space-y-2' : 'space-y-2'}>
                {oidcProviders.map((provider) => (
                  <a
                    key={provider}
                    href={`/api/auth/oidc/${provider}/login`}
                    className="flex w-full items-center justify-center rounded-2xl border border-[var(--input)] bg-[var(--background)]/80 px-4 py-3 text-sm font-medium text-[var(--foreground)] transition hover:bg-[var(--console-accent-muted)] hover:text-[var(--console-accent-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]"
                  >
                    {providerLabels[provider] || `使用 ${provider} 登录`}
                  </a>
                ))}
              </div>
            </div>
          )}

          {providersLoaded && passwordAuth && registration.enabled && (
            <p className="mt-5 text-center text-sm text-[var(--muted-foreground)]">
              {isRegister ? (
                <>
                  {registration.needs_setup ? '已有管理员账号？' : '已有账号？'}{' '}
                  <button
                    onClick={() => { setIsRegister(false); setError('') }}
                    className="text-[var(--primary)] hover:underline"
                  >
                    去登录
                  </button>
                </>
              ) : (
                <>
                  还没有账号？{' '}
                  <button
                    onClick={() => { setIsRegister(true); setError('') }}
                    className="text-[var(--primary)] hover:underline"
                  >
                    立即创建
                  </button>
                </>
              )}
            </p>
          )}

          {providersLoaded && passwordAuth && !registration.enabled && (
            <p className="mt-5 text-center text-xs text-[var(--muted-foreground)]">
              注册已关闭，请联系管理员创建账号或重置密码。
            </p>
          )}
        </div>
      </main>
    </div>
  )
}
