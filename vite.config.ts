import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // 보안 정책(CSP)이 data: 글꼴을 막으므로 작은 글꼴도 파일로 둔다.
  build: { assetsInlineLimit: 0 },
  server: { port: 4320, proxy: { '/api': 'http://127.0.0.1:4310' } },
})
