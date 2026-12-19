import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { createServer } from 'vite'

// Keep Vite HMR on the public development port. The Rust API binds to a free
// loopback port and never receives a request through a Node application server.
const target = resolve(process.env.CARGO_TARGET_DIR || 'backend/target')
const api = spawn(
  resolve(target, 'debug', process.platform === 'win32' ? 'backlogbear.exe' : 'backlogbear'),
  ['--dev'],
  {
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  },
)
let vite
let shuttingDown = false
async function stop(code) {
  if (shuttingDown) return
  shuttingDown = true
  process.exitCode = code
  if (api.exitCode === null && api.signalCode === null) api.kill()
  await vite?.close()
}
process.once('SIGTERM', () => stop(0))
process.once('SIGINT', () => stop(0))
api.once('exit', (code) => stop(code ?? 1))
try {
  const address = await Promise.race([
    once(api.stdout, 'data').then(([data]) => String(data).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]),
    once(api, 'exit').then(() => undefined),
  ])
  if (!address) throw new Error('Rust API startup failed')
  vite = await createServer({
    server: {
      host: '127.0.0.1',
      port: Number(process.env.PORT || 5173),
      strictPort: true,
      proxy: { '/api': { target: address, timeout: 70000 } },
      fs: {
        deny: [
          '.env',
          '.env.*',
          '**/*.{crt,pem,key,age,gguf,token}',
          '**/.mcp.json',
          '**/mcp.json',
          '**/private/**',
          '**/releases/**',
          '**/.git/**',
          '**/data/**',
          '**/*.sqlite*',
          '**/backend/target/**',
        ],
      },
      watch: { ignored: ['**/backend/target/**'] },
    },
  })
  if (shuttingDown) await vite.close()
  else {
    await vite.listen()
    vite.printUrls()
  }
} catch (err) {
  await stop(1)
  throw err
}
