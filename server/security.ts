import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { environment } from './environment.ts'
import type { Model } from './agent.ts'
import type { Query } from './database.ts'

export function secret(name: string, env = environment()) {
  if (env[name] && env[name + '_FILE']) throw new Error('Set only one source for ' + name)
  const path = env[name + '_FILE']
  return path ? readFileSync(path, 'utf8').trim() : env[name] || undefined
}
export function keyBytes(value?: string) {
  if (!value) return
  if (!/^[0-9a-f]{64}$/i.test(value))
    throw new Error('Expected 32 random bytes encoded as 64 hexadecimal characters')
  return Buffer.from(value, 'hex')
}
// This associated data is part of the v1 storage format across product renames.
export class Vault {
  key?: Buffer
  constructor(key?: Buffer) {
    this.key = key
  }
  seal(bytes: Uint8Array, scope: string) {
    if (!this.key) return Buffer.from(bytes)
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce)
    cipher.setAAD(Buffer.from('vira:v1:' + scope))
    const body = Buffer.concat([cipher.update(bytes), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), body])
  }
  open(bytes: Uint8Array, scope: string) {
    if (!this.key) return Buffer.from(bytes)
    const data = Buffer.from(bytes)
    const decipher = createDecipheriv('aes-256-gcm', this.key, data.subarray(0, 12))
    decipher.setAAD(Buffer.from('vira:v1:' + scope))
    decipher.setAuthTag(data.subarray(12, 28))
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()])
  }
  encrypt(text: string, scope: string) {
    return this.key ? this.seal(Buffer.from(text), scope).toString('base64') : text
  }
  decrypt(text: string, scope: string) {
    return this.key ? this.open(Buffer.from(text, 'base64'), scope).toString() : text
  }
  identifier(text: string) {
    return this.key ? sign(this.key, 'identifier:' + text) : text
  }
}
export const sign = (key: Buffer, text: string) => createHmac('sha256', key).update(text).digest('hex')
export type Audit = {
  actor: string
  action: string
  targets?: string[]
  result?: number
  count?: number
  issues?: string[]
  access?: { defaultRole: string; grants: Record<string, string> }
  inference?: string
}
export async function append(q: Query, key: Buffer, event: Audit) {
  const last = await q.one('SELECT seq,signature FROM audit_log ORDER BY seq DESC LIMIT 1')
  const seq = Number(last?.seq ?? 0) + 1
  const previous = String(last?.signature ?? 'GENESIS')
  const json = JSON.stringify({ at: new Date().toISOString(), result: 200, ...event })
  const signature = sign(key, seq + '|' + previous + '|' + json)
  await q.run('INSERT INTO audit_log VALUES(?,?,?,?)', seq, json, previous, signature)
}
export async function verify(q: Query, key: Buffer, full = false) {
  const records = await q.rows('SELECT * FROM audit_log ORDER BY seq')
  let previous = 'GENESIS'
  let seq = 0
  for (const row of records) {
    seq++
    if (
      Number(row.seq) !== seq ||
      previous !== row.previous ||
      sign(key, seq + '|' + previous + '|' + row.event) !== row.signature
    )
      throw new Error('Audit integrity verification failed')
    previous = String(row.signature)
  }
  return { head: previous, count: seq, records: full ? records : records.slice(-100).reverse() }
}

export interface SSO {
  issuer: string
  client: string
  clientSecret: string
  origin: string
  owner: string
  group: string
  acr: string
}
export interface Policy {
  integrations: boolean
  hardened: boolean
  isolated: boolean
  secure: boolean
  mfa: boolean
  idle: number
  lifetime: number
  privacy: 'redact' | 'block' | 'off'
  setup?: string
  sso?: SSO
}
export function settings(input = process.env) {
  const env = environment(input)
  const flag = (name: string) => {
    if (env[name] && !['true', 'false'].includes(env[name]!)) throw new Error('Use true or false for ' + name)
    return env[name] === 'true'
  }
  const required = (name: string) => {
    const value = secret(name, env)
    if (!value) throw new Error('Missing ' + name)
    return value
  }
  const hardened = flag('BACKLOGBEAR_HARDENED')
  const isolated = hardened || flag('BACKLOGBEAR_AIR_GAP')
  const secure = hardened || flag('BACKLOGBEAR_SECURE_COOKIE')
  const mfa = hardened || flag('BACKLOGBEAR_REQUIRE_MFA')
  const privacy = env.BACKLOGBEAR_AI_PRIVACY || (hardened ? 'block' : 'redact')
  if ((privacy !== 'redact' && privacy !== 'block' && privacy !== 'off') || (hardened && privacy === 'off'))
    throw new Error('Invalid AI privacy policy')
  let sso: SSO | undefined
  if (env.BACKLOGBEAR_AUTH === 'oidc') {
    sso = {
      issuer: required('BACKLOGBEAR_OIDC_ISSUER'),
      client: required('BACKLOGBEAR_OIDC_CLIENT_ID'),
      clientSecret: required('BACKLOGBEAR_OIDC_CLIENT_SECRET'),
      origin: required('BACKLOGBEAR_ORIGIN'),
      owner: required('BACKLOGBEAR_OWNER_SUB'),
      group: required('BACKLOGBEAR_OIDC_GROUP'),
      acr: mfa ? required('BACKLOGBEAR_OIDC_ACR') : env.BACKLOGBEAR_OIDC_ACR || '',
    }
    if (
      new URL(sso.origin).origin !== sso.origin ||
      !sso.origin.startsWith('https://') ||
      !sso.issuer.startsWith('https://')
    )
      throw new Error('Use HTTPS for SSO and an origin without a path')
    if (isolated && new URL(sso.issuer).origin !== env.BACKLOGBEAR_IDP_ALLOWED_ORIGIN)
      throw new Error('Pin an internal identity origin for isolated SSO')
  } else if (env.BACKLOGBEAR_AUTH && env.BACKLOGBEAR_AUTH !== 'local')
    throw new Error('Unsupported BACKLOGBEAR_AUTH')
  const setup = secret('BACKLOGBEAR_SETUP_TOKEN', env)
  const encryption = keyBytes(secret('BACKLOGBEAR_DATA_KEY', env))
  const audit = keyBytes(secret('BACKLOGBEAR_AUDIT_KEY', env))
  if (mfa && !sso && !encryption) throw new Error('Local MFA requires BACKLOGBEAR_DATA_KEY')
  if (
    hardened &&
    (!encryption || !audit || encryption.equals(audit) || (!sso && (!setup || setup.length < 32)))
  )
    throw new Error(
      'Hardened mode requires separate data and audit keys, plus a local bootstrap token unless using SSO',
    )
  const idle = Number(env.BACKLOGBEAR_IDLE_MINUTES || (hardened ? 15 : 60))
  if (!Number.isInteger(idle) || idle < 1 || idle > (hardened ? 30 : 1440))
    throw new Error('Invalid idle timeout')
  const personalKeys = flag('BACKLOGBEAR_AI_PERSONAL_KEYS')
  const integrations =
    !hardened &&
    !mfa &&
    !sso &&
    (env.BACKLOGBEAR_INTEGRATIONS === undefined || flag('BACKLOGBEAR_INTEGRATIONS'))
  const policy: Policy = {
    integrations,
    hardened,
    isolated,
    mfa,
    secure: secure || !!sso,
    sso,
    setup,
    privacy,
    idle: idle * 60000,
    lifetime: hardened ? 8 * 3600000 : 14 * 86400000,
  }
  const { BACKLOGBEAR_AI_URL: url, BACKLOGBEAR_AI_MODEL: name } = env
  let model: Model | null = null
  if (!!url !== !!name) throw new Error('Provide both BACKLOGBEAR_AI_URL and BACKLOGBEAR_AI_MODEL')
  if (personalKeys && (!url || isolated))
    throw new Error('Personal keys require a configured, non-isolated model endpoint')
  if (url && name) {
    const parsed = new URL(url)
    if (
      personalKeys &&
      parsed.protocol !== 'https:' &&
      !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
    )
      throw new Error('Use HTTPS or a loopback endpoint for personal keys')
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.password ||
      parsed.username ||
      parsed.search ||
      parsed.hash
    )
      throw new Error('Invalid inference URL')
    if (isolated && !['http://model:8080/v1', 'http://127.0.0.1:8080/v1'].includes(url))
      throw new Error('Isolated inference is restricted to the internal model service')
    const allowed = [
      ...new Set(
        env.BACKLOGBEAR_AI_ALLOWED_MODELS?.split(',')
          .map((s) => s.trim())
          .filter(Boolean) ?? [],
      ),
    ]
    if ((isolated || env.BACKLOGBEAR_AI_ALLOWED_MODELS) && !allowed.includes(name))
      throw new Error('Model is not on the allowlist')
    const models = [name, ...(isolated ? [] : allowed.filter((m) => m !== name))]
    if (models.length > 40 || models.some((m) => m.length > 180 || /[\x00-\x1f]/.test(m)))
      throw new Error('Check configured model names')
    model = {
      url,
      name,
      models,
      personalKeys,
      structured: isolated,
      key: secret('BACKLOGBEAR_AI_KEY', env),
      privacy,
    }
  }
  return { policy, model, encryption, audit }
}
