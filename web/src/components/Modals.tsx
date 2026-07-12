import { useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useBackdropClose } from '../lib/modal'

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--card)]'
const closeButtonClass = `rounded-xl p-2 transition-colors hover:bg-[var(--secondary)] ${focusRing}`
const secondaryButtonClass = `console-secondary-button rounded-xl px-4 py-2.5 text-sm font-medium transition-colors active:scale-[0.99] ${focusRing}`
const primaryButtonClass = `console-primary-button rounded-xl px-4 py-2.5 text-sm font-medium transition hover:opacity-90 active:scale-[0.99] disabled:cursor-not-allowed ${focusRing}`
const inputClass = `console-input w-full ${focusRing}`

interface ConfirmModalProps {
  title: string
  message: string
  confirmLabel?: string
  destructive?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmModal({ title, message, confirmLabel = '确认', destructive, onConfirm, onCancel }: ConfirmModalProps) {
  const backdropHandlers = useBackdropClose(onCancel)
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" {...backdropHandlers}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-modal-title"
        className="console-modal-panel w-full max-w-sm p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id="confirm-modal-title" className="text-lg font-semibold text-[var(--foreground)]">{title}</h2>
          <button type="button" onClick={onCancel} aria-label="关闭确认弹窗" className={closeButtonClass}>
            <X size={16} />
          </button>
        </div>
        <p className="mb-5 text-sm leading-6 text-[var(--muted-foreground)]">{message}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className={secondaryButtonClass}
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`${primaryButtonClass} ${
              destructive ? 'bg-[var(--destructive)]' : 'bg-[var(--primary)]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

interface PromptModalProps {
  title: string
  label: string
  defaultValue?: string
  placeholder?: string
  confirmLabel?: string
  onConfirm: (value: string) => void
  onCancel: () => void
}

export function PromptModal({ title, label, defaultValue = '', placeholder, confirmLabel = '创建', onConfirm, onCancel }: PromptModalProps) {
  const [value, setValue] = useState(defaultValue)
  const backdropHandlers = useBackdropClose(onCancel)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (value.trim()) onConfirm(value.trim())
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" {...backdropHandlers}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="prompt-modal-title"
        className="console-modal-panel w-full max-w-sm p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="prompt-modal-title" className="text-lg font-semibold text-[var(--foreground)]">{title}</h2>
          <button type="button" onClick={onCancel} aria-label="关闭输入弹窗" className={closeButtonClass}>
            <X size={16} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="block text-sm font-medium text-[var(--foreground)] mb-1">{label}</label>
            <input
              autoFocus
              type="text"
              name="prompt-value"
              autoComplete="off"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={placeholder}
              className={inputClass}
            />
          </div>
          <div className="flex gap-2 justify-end">
            <button
              type="button"
              onClick={onCancel}
              className={secondaryButtonClass}
            >
              取消
            </button>
            <button
              type="submit"
              disabled={!value.trim()}
              className={primaryButtonClass}
            >
              {confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
