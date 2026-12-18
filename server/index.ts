import { dirname, resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import express from 'express'
import { settings, secret } from './security.ts'
import { environment, sqlitePath } from './environment.ts'
import { provider } from './oidc.ts'
import { Store } from './store.ts'
import { appFor } from './api.ts'

const env = environment()
const dev = process.argv.includes('--dev')
const demo = dev && env.BACKLOGBEAR_DEMO !== 'false'
const port = Number(process.env.PORT || (dev ? 5173 : 3000))
const host = demo ? '127.0.0.1' : process.env.HOST || '127.0.0.1'
const config = settings()
if (dev && (config.policy.hardened || config.policy.isolated || config.policy.sso || config.policy.mfa))
  throw new Error('Use the production build with security controls')
const database = demo ? undefined : secret('DATABASE_URL', env)
if (database && !/^postgres(ql)?:\/\//.test(database))
  throw new Error('DATABASE_URL must point to PostgreSQL')
if (database && config.policy.isolated) {
  const db = new URL(database)
  if (!['postgres', '127.0.0.1', 'localhost'].includes(db.hostname) || db.search || db.hash)
    throw new Error('Isolated mode requires the internal PostgreSQL service or loopback')
}
const dbPath = database ?? (demo ? resolve('data/demo.sqlite') : sqlitePath(env))
if (!database) mkdirSync(dirname(dbPath), { recursive: true })
const store = new Store(dbPath, demo, {
  ...config,
  managedSchema: env.BACKLOGBEAR_MANAGED_SCHEMA === 'true',
})
await store.ready
const oidc = config.policy.sso ? await provider(config.policy.sso) : undefined
const app = appFor(store, config.model, config.policy, oidc)
const server = createServer(app)

if (dev) {
  const { createServer: createViteServer } = await import('vite')
  const vite = await createViteServer({
    server: {
      middlewareMode: true,
      hmr: { server },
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
        ],
      },
    },
  })
  app.use(vite.middlewares)
} else {
  app.use((_req, res, next) => {
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    )
    next()
  })
  app.use(express.static('dist'))
  app.get('/{*path}', (_req, res) => {
    res.sendFile(resolve('dist/index.html'))
  })
}

server.listen(port, host, () =>
  process.stdout.write('Backlog Bear' + (demo ? ' demo' : '') + ' · http://' + host + ':' + port + '\n'),
)
if (!dev) {
  const shutdown = () =>
    server.close(() => {
      void store.db.close()
    })
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}
