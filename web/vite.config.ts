import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: ['chrome80', 'edge80', 'firefox78', 'safari13'],
    cssTarget: ['chrome80', 'edge80', 'firefox78', 'safari13'],
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/react/') || id.includes('/node_modules/react-dom/')) {
            return 'react-vendor'
          }
          if (id.includes('/node_modules/react-router-dom/') || id.includes('/node_modules/@remix-run/')) {
            return 'router-vendor'
          }
          if (id.includes('/node_modules/lucide-react/')) {
            return 'icons-vendor'
          }
          if (
            id.includes('/src/components/AdminPanel') ||
            id.includes('/src/components/AdminGovernancePanel') ||
            id.includes('/src/components/AdminKnowledgePanel')
          ) {
            return 'admin'
          }
        },
      },
    },
  },
  esbuild: {
    target: 'chrome80',
  },
  server: {
    proxy: {
      '/api/tunnel': {
        target: 'http://localhost:8082',
        ws: true,
      },
      '/sandbox': {
        target: 'http://localhost:8082',
        ws: true,
      },
      '/api': 'http://localhost:8080',
    },
  },
})
