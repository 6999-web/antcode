import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App'
import { isBrowserSupported } from './lib/compat'

const root = document.getElementById('root')!

if (!isBrowserSupported()) {
  root.innerHTML = [
    '<main style="max-width:520px;margin:18vh auto;padding:24px;font-family:Arial,sans-serif;color:#111827">',
    '<h1 style="font-size:22px;margin-bottom:12px">当前浏览器内核版本过低</h1>',
    '<p style="line-height:1.7;color:#4b5563">antcode 需要支持现代 JavaScript、Fetch、WebSocket 和本地存储的浏览器。请切换到浏览器极速模式，或使用较新的 Chromium/Edge 内核浏览器访问。</p>',
    '</main>',
  ].join('')
} else {
  createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
  )
}
