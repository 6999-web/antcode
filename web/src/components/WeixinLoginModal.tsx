import { useState, useEffect, useRef, useCallback } from 'react'
import { X, Loader2, CheckCircle2, AlertCircle, SmartphoneNfc } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { weixinQRStart, weixinQRWait, workspaceWeixinQRStart, workspaceWeixinQRWait } from '../lib/api'
import { useBackdropClose } from '../lib/modal'

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]'

interface WeixinLoginModalProps {
  sandboxId?: string
  workspaceId?: string
  onClose: () => void
  onConnected?: () => void
}

type Phase = 'loading' | 'qr' | 'scanned' | 'connected' | 'error'

export function WeixinLoginModal({ sandboxId, workspaceId, onClose, onConnected }: WeixinLoginModalProps) {
  const backdropHandlers = useBackdropClose(onClose)
  const [phase, setPhase] = useState<Phase>('loading')
  const [qrUrl, setQrUrl] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const cancelledRef = useRef(false)
  const onConnectedRef = useRef(onConnected)

  useEffect(() => {
    onConnectedRef.current = onConnected
  }, [onConnected])

  const startLogin = useCallback(async () => {
    setPhase('loading')
    setError('')
    try {
      const res = workspaceId
        ? await workspaceWeixinQRStart(workspaceId)
        : await weixinQRStart(sandboxId!)
      if (cancelledRef.current) return
      setQrUrl(res.qrcode_url)
      setMessage(res.message)
      setPhase('qr')
    } catch (err) {
      if (cancelledRef.current) return
      setError(String(err))
      setPhase('error')
    }
  }, [sandboxId, workspaceId])

  // Start QR generation on mount
  useEffect(() => {
    cancelledRef.current = false
    queueMicrotask(startLogin)
    return () => { cancelledRef.current = true }
  }, [startLogin])

  // Poll for scan status once QR is shown
  const isPolling = phase === 'qr' || phase === 'scanned'
  useEffect(() => {
    if (!isPolling) return
    let active = true

    const poll = async () => {
      while (active) {
        try {
          const res = workspaceId
            ? await workspaceWeixinQRWait(workspaceId)
            : await weixinQRWait(sandboxId!)
          if (!active) return

          if (res.connected) {
            setPhase('connected')
            setMessage(res.message)
            onConnectedRef.current?.()
            return
          }

          if (res.status === 'scaned') {
            setPhase('scanned')
            setMessage(res.message)
          } else if (res.status === 'expired' && res.qrcode_url) {
            setQrUrl(res.qrcode_url)
            setPhase('qr')
            setMessage(res.message)
          }
          // "wait" → continue polling
        } catch {
          if (!active) return
          // Transient error, keep polling
          await new Promise(r => setTimeout(r, 2000))
        }
      }
    }

    poll()
    return () => { active = false }
  }, [isPolling, sandboxId, workspaceId])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm" {...backdropHandlers}>
      <div
        className="console-modal-panel relative w-full max-w-sm p-6"
        onClick={e => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭微信登录弹窗"
          className={`absolute right-3 top-3 rounded-xl p-2 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--secondary)] ${focusRing}`}
        >
          <X size={16} />
        </button>

        <div className="mb-4">
          <div className="console-chip-soft inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em]">
            微信通道
          </div>
          <h3 className="mt-3 text-lg font-semibold text-[var(--foreground)]">连接微信</h3>
        </div>

        {phase === 'loading' && (
          <div className="flex flex-col items-center gap-3 py-8">
            <Loader2 size={32} className="animate-spin text-[var(--muted-foreground)]" />
            <p className="text-sm text-[var(--muted-foreground)]">正在生成二维码…</p>
          </div>
        )}

        {(phase === 'qr' || phase === 'scanned') && (
          <div className="flex flex-col items-center gap-4">
            <div className="rounded-2xl border border-[var(--border)] bg-white p-3 shadow-sm">
              <QRCodeSVG value={qrUrl} size={192} />
            </div>
            <div className="flex items-center gap-2 text-sm text-[var(--muted-foreground)]">
              {phase === 'scanned' ? (
                <>
                  <SmartphoneNfc size={16} className="text-green-400" />
                  <span className="text-green-400">{message}</span>
                </>
              ) : (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>{message}</span>
                </>
              )}
            </div>
          </div>
        )}

        {phase === 'connected' && (
          <div className="flex flex-col items-center gap-3 py-8">
            <CheckCircle2 size={40} className="text-green-400" />
            <p className="text-sm font-medium text-green-400">{message}</p>
            <button
              type="button"
              onClick={onClose}
              className={`console-primary-button mt-2 rounded-xl px-4 py-2 text-xs font-medium transition-opacity ${focusRing}`}
            >
              完成
            </button>
          </div>
        )}

        {phase === 'error' && (
          <div className="flex flex-col items-center gap-3 py-8">
            <AlertCircle size={40} className="text-red-400" />
            <p className="text-sm text-red-400">{error}</p>
            <button
              type="button"
              onClick={startLogin}
              className={`console-secondary-button mt-2 rounded-xl px-4 py-2 text-xs font-medium transition-colors ${focusRing}`}
            >
              重新生成
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
