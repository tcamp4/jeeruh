import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

// Installations may span both previous names. Never guess between conflicting secrets.
export function environment(input: NodeJS.ProcessEnv = process.env) {
  const env = { ...input }
  for (const [name, value] of Object.entries(input)) {
    const match = /^(?:JEERUH|VIRA)_(.+)$/.exec(name)
    if (!match || value === undefined) continue
    const key = 'BACKLOGBEAR_' + match[1]
    if (env[key] !== undefined && env[key] !== value)
      throw new Error('Conflicting settings for ' + key + ' and ' + name)
    env[key] = value
  }
  return env
}

export function sqlitePath(env: NodeJS.ProcessEnv) {
  if (env.BACKLOGBEAR_DB) return resolve(env.BACKLOGBEAR_DB)
  const directory = env.BACKLOGBEAR_DATA_DIR || 'data'
  const paths = ['backlogbear.sqlite', 'jeeruh.sqlite', 'vira.sqlite'].map((file) => resolve(directory, file))
  const databases = paths.filter((file) => existsSync(file))
  if (databases.length > 1)
    throw new Error('Multiple workspace databases found. Set BACKLOGBEAR_DB to the intended database.')
  return databases[0] ?? paths[0]
}
