import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

// Keep existing installations working while operators rename their environment variables.
export function environment(input: NodeJS.ProcessEnv = process.env) {
  const env = { ...input }
  for (const [name, value] of Object.entries(input)) {
    if (!name.startsWith('VIRA_') || value === undefined) continue
    const key = 'JEERUH_' + name.slice(5)
    if (env[key] !== undefined && env[key] !== value)
      throw new Error('Conflicting settings for ' + key + ' and ' + name)
    env[key] = value
  }
  return env
}

export function sqlitePath(env: NodeJS.ProcessEnv) {
  if (env.JEERUH_DB) return resolve(env.JEERUH_DB)
  const directory = env.JEERUH_DATA_DIR || 'data'
  const current = resolve(directory, 'jeeruh.sqlite')
  const legacy = resolve(directory, 'vira.sqlite')
  if (!existsSync(legacy)) return current
  if (existsSync(current))
    throw new Error('Two workspace databases found. Set JEERUH_DB to the intended database.')
  return legacy
}
