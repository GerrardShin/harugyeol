import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApp } from './app.ts'
import { Db } from './db.ts'
import { seedDemo } from './demo.ts'

const dataDir = resolve(process.env.DATA_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'data'))

// 어느 폴더에서 실행해도 같은 데이터와 화면 파일을 쓰도록 프로젝트 폴더로 이동한다.
process.chdir(join(dirname(fileURLToPath(import.meta.url)), '..'))

const demo = process.argv.includes('--demo')
const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? (demo ? 4310 : 4300))
const localOnly = ['127.0.0.1', 'localhost', '::1'].includes(host)

if (demo && !localOnly) {
  console.error('체험 모드는 비밀번호가 공개돼 있어 이 PC에서만 열 수 있습니다. HOST 설정을 지우고 다시 실행해 주세요.')
  process.exit(1)
}

mkdirSync(dataDir, { recursive: true })
const file = join(dataDir, demo ? 'demo.db' : 'app.db')
if (demo && process.argv.includes('--reset')) {
  for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true })
}

const db = new Db(file)
if (demo) await seedDemo(db)

if (!localOnly && !db.get('SELECT 1 FROM users LIMIT 1')) {
  console.error('첫 관리자 계정은 이 PC에서 먼저 만들어야 합니다. HOST 없이 실행해 계정을 만든 뒤 다시 시작해 주세요.')
  process.exit(1)
}

const app = createApp(db, { demo, localOnly, secureCookie: process.env.COOKIE_SECURE === '1' })
app.use('/assets/*', async (c, next) => {
  await next()
  if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable')
})
app.use('/*', serveStatic({ root: './dist' }))
app.get('/*', serveStatic({ path: './dist/index.html' }))

if (!existsSync('dist/index.html')) console.warn('화면 파일이 없습니다. npm run build 를 먼저 실행해 주세요.')

const server = serve({ fetch: app.fetch, hostname: host, port }, () => {
  const url = `http://localhost:${port}`
  console.log(`하루결 ${demo ? '(체험 모드) ' : ''}실행 중: ${url}`)
  // 서버가 준비된 뒤에 열어야 접속 오류 화면이 나오지 않는다.
  if (process.argv.includes('--open') && process.platform === 'win32') {
    spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref()
  }
})
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `${port}번 포트를 이미 다른 프로그램이 쓰고 있습니다.` : error)
  process.exit(1)
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close()
    db.close()
    process.exit(0)
  })
}
