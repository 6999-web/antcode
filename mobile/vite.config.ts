import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    target: ['chrome80', 'edge80', 'firefox78', 'safari13'],
    cssTarget: ['chrome80', 'edge80', 'firefox78', 'safari13'],
  },
  server: {
    host: '0.0.0.0',
    port: 5090,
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
