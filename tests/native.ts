import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import type { Model } from '../server/agent.ts'

// The previous server creates the SQLite database. Rust must accept those rows
// and leave them readable by the existing audit and storage implementations.
export async function startNative(
  binary: string,
  directory: string,
  file: string,
  demo: boolean,
  model: Model | null,
  vars: NodeJS.ProcessEnv,
) {
  const child = spawn(resolve(binary), demo ? ['--dev'] : [], {
    cwd: directory,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      HOST: '127.0.0.1',
      PORT: '0',
      BACKLOGBEAR_DB: file,
      ...vars,
      ...(model && {
        BACKLOGBEAR_AI_URL: model.url,
        BACKLOGBEAR_AI_MODEL: model.name,
        BACKLOGBEAR_AI_KEY: model.key,
        BACKLOGBEAR_AI_ALLOWED_MODELS: model.models?.join(','),
        BACKLOGBEAR_AI_PERSONAL_KEYS: String(!!model.personalKeys),
        BACKLOGBEAR_AI_STRUCTURED: String(!!model.structured),
        BACKLOGBEAR_AI_PRIVACY: model.privacy,
      }),
    },
  })
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const closed = once(child, 'exit')
    child.kill()
    await closed
  }
  const url = await new Promise<string>((accept, reject) => {
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('Rust server startup timeout'))
    }, 15000)
    child.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error('Rust server exited with code ' + code))
    })
    let text = ''
    child.stdout.on('data', (chunk) => {
      text += String(chunk)
      const match = text.match(/http:\/\/127\.0\.0\.1:\d+(?=\r?\n)/)
      if (match) {
        clearTimeout(timer)
        accept(match[0])
      }
    })
  })
  return { url, stop }
}
