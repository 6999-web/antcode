import React from 'react'
import { createRoot } from 'react-dom/client'
import { Code2 } from 'lucide-react'
import './style.css'

function App() {
  return (
    <main className="page">
      <section className="panel">
        <Code2 size={36} />
        <h1>Antcode React Template</h1>
        <p>Vite React template is running inside the offline course image.</p>
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')).render(<App />)

