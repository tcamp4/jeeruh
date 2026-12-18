import { createHash, randomBytes, scrypt, timingSafeEqual, randomUUID } from 'node:crypto'
import { Secret, TOTP } from 'otpauth'
import type { Member, User, Workspace } from '../shared/model.ts'
import { demoMembers, demoWorkspace, newProject } from './seed.ts'
import { Problem } from './actions.ts'
import { Database, schema } from './database.ts'
import type { Query } from './database.ts'
import { append, sign, verify, Vault } from './security.ts'
import type { Audit, Policy } from './security.ts'

export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const random = () => randomBytes(32).toString('hex')
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 32768, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  )
}
export async function passwordHash(password: string) {
  const salt = random()
  return salt + ':' + (await derive(password, salt)).toString('hex')
}
export async function checkPassword(password: string, encoded?: string) {
  const [salt, hash] = (encoded || random() + ':' + '0'.repeat(128)).split(':')
  if (!timingSafeEqual(await derive(password, salt), Buffer.from(hash, 'hex')) || !encoded)
    throw new Problem('Incorrect email or password.', 401)
}

function identityBinding(sso: NonNullable<Policy['sso']>) {
  return digest(JSON.stringify([sso.issuer, sso.client, sso.owner]))
}

interface Options {
  policy?: Policy
  encryption?: Buffer
  audit?: Buffer
  managedSchema?: boolean
}
export class Store {
  db: Database
  demo: boolean
  vault: Vault
  key: Buffer
  ready: Promise<void>
  constructor(path: string, demo = false, options: Options = {}) {
    this.demo = demo
    this.db = new Database(path)
    this.vault = new Vault(options.encryption)
    this.key = options.audit ?? Buffer.alloc(0)
    this.ready = this.db.transaction(async (q) => {
      if (!options.managedSchema) await schema(q, !!this.db.pool)
      const mode = await q.one('SELECT demo FROM workspace')
      if (mode && Boolean(mode.demo) !== demo)
        throw new Error('Use separate databases for demo and production.')
      const meta = async (name: string) =>
        String((await q.one('SELECT value FROM security_meta WHERE name=?', name))?.value ?? '')
      const binding = await meta('sso-binding')
      if (mode && Boolean(binding) !== Boolean(options.policy?.sso)) {
        throw new Error('Changing sign-in methods on an initialized database requires an identity migration.')
      }
      if (binding && (!options.policy?.sso || binding !== identityBinding(options.policy.sso))) {
        throw new Error('This workspace is bound to a different SSO issuer, client or owner.')
      }
      // These key identifiers are part of the on-disk format for existing workspaces.
      const expected = this.vault.identifier('vira-data-v1')
      const saved = await meta('data')
      if ((saved && saved !== expected) || (!saved && mode && options.encryption))
        throw new Error('Data key mismatch. Use an empty encrypted database for new encrypted installs.')
      if (!saved) await q.run("INSERT INTO security_meta VALUES('data',?)", expected)
      if (!options.audit) {
        const local = (await meta('local-audit')) || random()
        await q.run("INSERT INTO security_meta VALUES('local-audit',?) ON CONFLICT(name) DO NOTHING", local)
        this.key = Buffer.from(local, 'hex')
      }
      const tag = sign(this.key, 'vira-audit-v1')
      const old = await meta('audit')
      if (old && old !== tag) throw new Error('Audit key mismatch')
      if (!old) await q.run("INSERT INTO security_meta VALUES('audit',?)", tag)
      await verify(q, this.key)
      if (!mode && demo) {
        const tx = new Tx(q, this)
        await tx.init(demoWorkspace())
        for (const m of demoMembers)
          await tx.addUser(m, m.name.split(' ')[0].toLowerCase() + '@acme.studio', '')
      }
    })
  }
  async tx<T>(fn: (tx: Tx) => Promise<T>) {
    await this.ready
    return this.db.transaction((q) => fn(new Tx(q, this)))
  }
}
export class Tx {
  q: Query
  store: Store
  constructor(q: Query, store: Store) {
    this.q = q
    this.store = store
  }
  get vault() {
    return this.store.vault
  }
  audit(record: Audit) {
    return append(this.q, this.store.key, record)
  }
  async initialized() {
    return !!(await this.q.one('SELECT id FROM workspace'))
  }
  async init(data: Workspace) {
    if (await this.initialized()) throw new Problem('This workspace has already been configured.', 409)
    await this.q.run(
      'INSERT INTO workspace VALUES(1,?,1,?)',
      this.vault.encrypt(JSON.stringify(data), 'workspace'),
      +this.store.demo,
    )
  }
  async load() {
    const row = await this.q.one('SELECT body, revision FROM workspace')
    if (!row) throw new Problem('Create your workspace first.')
    return {
      data: JSON.parse(this.vault.decrypt(String(row.body), 'workspace')) as Workspace,
      revision: Number(row.revision),
    }
  }
  async save(data: Workspace, revision: number) {
    const result = await this.q.run(
      'UPDATE workspace SET body=?,revision=revision+1 WHERE revision=?',
      this.vault.encrypt(JSON.stringify(data), 'workspace'),
      revision,
    )
    if (!result) throw new Problem('The board changed. Review the latest version and try again.', 409)
  }
  private person(row: Record<string, unknown>): User {
    const id = String(row.id)
    const { name, email } = this.vault.key
      ? JSON.parse(this.vault.decrypt(String(row.name), 'user:' + id))
      : row
    return {
      id,
      name,
      email,
      admin: Boolean(row.admin),
      avatar: row.avatar === null ? undefined : Number(row.avatar),
      readAt: Number(row.readAt),
    }
  }
  async account(uid: string) {
    const row = await this.q.one('SELECT * FROM users WHERE id=?', uid)
    return row ? this.person(row) : null
  }
  async members(): Promise<Member[]> {
    const rows = await this.q.rows(
      'SELECT id,name,email,avatar,admin,"readAt" FROM users ORDER BY admin DESC,id',
    )
    const result = rows.map((row) => {
      const { id, name, avatar, admin } = this.person(row)
      return { id, name, avatar, admin }
    })
    return this.store.demo ? result.sort((a, b) => a.id.localeCompare(b.id)) : result
  }
  async addUser(m: Member, email: string, hash: string) {
    const lookup = this.vault.identifier(email)
    if (await this.q.one('SELECT id FROM users WHERE email=?', lookup))
      throw new Problem('This email is in use.')
    const name = this.vault.key
      ? this.vault.encrypt(JSON.stringify({ email, name: m.name }), 'user:' + m.id)
      : m.name
    await this.q.run(
      'INSERT INTO users(id,email,name,hash,avatar,admin) VALUES(?,?,?,?,?,?)',
      m.id,
      lookup,
      name,
      hash,
      m.avatar ?? null,
      +m.admin,
    )
  }
  async federate(
    sso: NonNullable<Policy['sso']>,
    profile: { sub: string; email: string; name: string },
    hardened: boolean,
  ) {
    const binding = identityBinding(sso)
    const saved = await this.q.one("SELECT value FROM security_meta WHERE name='sso-binding'")
    if (saved?.value !== binding && (await this.initialized()))
      throw new Problem('Identity binding mismatch.', 403)
    const subject = digest(JSON.stringify([sso.issuer, profile.sub]))
    const known = await this.q.one('SELECT * FROM identities WHERE subject=?', subject)
    if (known?.disabled) throw new Problem('Account disabled.', 403)
    if (known) return String(known.uid)
    const admin = profile.sub === sso.owner
    if (!(await this.initialized())) {
      if (!admin) throw new Problem('Contact your administrator.', 403)
      await this.init(firstWorkspace('Backlog Bear', hardened))
      await this.q.run("INSERT INTO security_meta VALUES('sso-binding',?)", binding)
    }
    const id = randomUUID()
    await this.addUser({ id, name: profile.name, admin }, profile.email.toLowerCase(), '')
    await this.q.run('INSERT INTO identities(subject,uid) VALUES(?,?)', subject, id)
    await this.q.run('UPDATE workspace SET revision=revision+1')
    await this.audit({ actor: id, action: 'identity.provision' })
    return id
  }
  async newSession(uid: string, policy: Policy) {
    const token = random()
    const now = Date.now()
    await this.q.run('DELETE FROM logins WHERE expires<=?', now)
    await this.q.run(
      'INSERT INTO logins VALUES(?,?,?,?,?)',
      digest(token),
      uid,
      now + policy.lifetime,
      now,
      method(policy),
    )
    return token
  }
  async revoke(token: string) {
    await this.q.run('DELETE FROM logins WHERE token=?', digest(token))
  }
  async user(token: string, policy: Policy, touch = true) {
    const now = Date.now()
    const row = await this.q.one(
      'SELECT users.* FROM users JOIN logins ON id=uid WHERE token=? AND expires>? AND last_seen>? AND method=?',
      digest(token),
      now,
      now - policy.idle,
      method(policy),
    )
    if (!row) {
      const admin = this.store.demo ? await this.q.one('SELECT * FROM users WHERE admin=1') : undefined
      return admin ? this.person(admin) : null
    }
    if (touch) await this.q.run('UPDATE logins SET last_seen=? WHERE token=?', now, digest(token))
    return this.person(row)
  }
  async invite() {
    const token = random()
    await this.q.run('DELETE FROM invites WHERE expires<=?', Date.now())
    await this.q.run('INSERT INTO invites VALUES(?,?)', digest(token), Date.now() + 2 * 86400000)
    return token
  }
  async consumeInvite(token: string) {
    if (!(await this.q.run('DELETE FROM invites WHERE token=? AND expires>?', digest(token), Date.now())))
      throw new Problem('Invalid or expired invitation.')
    await this.q.run('UPDATE workspace SET revision=revision+1')
  }
  async challenge(uid: string, email: string) {
    const enrolled = await this.q.one('SELECT uid FROM factors WHERE uid=?', uid)
    const secret = enrolled ? '' : new Secret({ size: 20 }).base32
    const token = random()
    await this.q.run('DELETE FROM challenges WHERE expires<=? OR uid=?', Date.now(), uid)
    await this.q.run(
      'INSERT INTO challenges VALUES(?,?,?,?)',
      digest(token),
      uid,
      this.vault.encrypt(secret, 'challenge:' + uid),
      Date.now() + 300000,
    )
    return {
      challenge: token,
      enroll: secret ? new TOTP({ issuer: 'Backlog Bear', label: email, secret }).toString() : undefined,
    }
  }
  async confirm(token: string, code: string) {
    const row = await this.q.one(
      'SELECT * FROM challenges WHERE token=? AND expires>?',
      digest(token),
      Date.now(),
    )
    if (!row) throw new Problem('Expired verification. Sign in again.', 401)
    const uid = String(row.uid)
    const existing = await this.q.one('SELECT * FROM factors WHERE uid=?', uid)
    const secret = existing
      ? this.vault.decrypt(String(existing.secret), 'factor:' + uid)
      : this.vault.decrypt(String(row.payload), 'challenge:' + uid)
    const now = Date.now()
    const delta = new TOTP({ secret }).validate({ token: code, window: 1, timestamp: now })
    const counter = Math.floor(now / 30000) + (delta ?? 0)
    if (delta === null || counter <= Number(existing?.counter ?? 0))
      throw new Problem('Invalid or previously used code.', 401)
    await this.q.run('DELETE FROM challenges WHERE uid=?', uid)
    await this.q.run(
      'INSERT INTO factors VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET counter=excluded.counter',
      uid,
      this.vault.encrypt(secret, 'factor:' + uid),
      counter,
    )
    return uid
  }
  async removeMember(id: string) {
    const { data, revision } = await this.load()
    for (const table of ['logins', 'challenges', 'factors'])
      await this.q.run('DELETE FROM ' + table + ' WHERE uid=?', id)
    await this.q.run('UPDATE identities SET disabled=1 WHERE uid=?', id)
    if (!(await this.q.run('DELETE FROM users WHERE admin=0 AND id=?', id)))
      throw new Problem('Choose an existing non-owner member.')
    for (const issue of data.issues) {
      if (issue.watchers) issue.watchers = issue.watchers.filter((uid) => uid !== id)
      if (issue.assignee === id) issue.assignee = null
      if (issue.restrictedTo) issue.restrictedTo = issue.restrictedTo.filter((u) => u !== id)
    }
    data.filters = data.filters?.filter((f) => f.owner !== id)
    for (const project of data.projects) {
      if (project.access) delete project.access.grants[id]
      if (project.config)
        project.config.rules = project.config.rules.filter((r) => r.action !== 'Assign to' || r.value !== id)
    }
    await this.save(data, revision)
  }
}
export function firstWorkspace(name: string, hardened: boolean): Workspace {
  const project = newProject('PRJ', 'First project', 'orbit')
  if (hardened) project.access = { defaultRole: 'none', grants: {} }
  return { name, projects: [project], issues: [], activity: [] }
}
function method(policy: Policy) {
  return digest(
    JSON.stringify([
      policy.sso?.issuer,
      policy.sso?.client,
      policy.sso?.owner,
      policy.sso?.group,
      policy.sso?.acr,
      policy.mfa,
      policy.hardened,
      policy.lifetime,
    ]),
  )
}
