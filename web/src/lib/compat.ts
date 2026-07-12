export function isBrowserSupported() {
  try {
    return (
      typeof Promise !== 'undefined' &&
      typeof fetch === 'function' &&
      typeof URL === 'function' &&
      typeof WebSocket === 'function' &&
      typeof Map === 'function' &&
      typeof Set === 'function' &&
      typeof window.localStorage !== 'undefined'
    )
  } catch {
    return false
  }
}

export async function copyText(text: string) {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    await navigator.clipboard.writeText(text)
    return
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  textarea.style.top = '0'
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()

  try {
    if (!document.execCommand('copy')) {
      throw new Error('copy command failed')
    }
  } finally {
    document.body.removeChild(textarea)
  }
}
