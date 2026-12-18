import express from 'express'
import { getFile, changeFile, parseFile } from './files.ts'
import { observe } from './workflows.ts'
import { exportCSV } from '../shared/csv.ts'
import type { Request, Response, NextFunction } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { apply, command, label, Problem } from './actions.ts'
import { ask, question } from './agent.ts'
import type { Model } from './agent.ts'
import { Store, Tx, passwordHash, firstWorkspace, checkPassword, digest } from './store.ts'
import { visible, allowedIssue, requireOwner, authorize, role } from './permissions.ts'
import { settings, verify } from './security.ts'
import type { Policy } from './security.ts'
import type { provider } from './oidc.ts'
import type { User, Action } from '../shared/model.ts'
import type { Snapshot } from '../shared/model.ts'

const credentials = z.object({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(10).max(256),
})
const registration = credentials.extend({
  name: label,
  workspace: label.optional(),
  invite: z.string().length(64).optional(),
  setupToken: z.string().optional(),
})
const cookieToken = (req: Request) =>
  req.headers.cookie?.match(/(?:^|;\s*)jeeruh=([a-f0-9]{64})(?:;|$)/)?.[1] ??
  req.headers.cookie?.match(/(?:^|;\s*)vira=([a-f0-9]{64})(?:;|$)/)?.[1] ??
  ''

function limit(max: number) {
  const buckets = new Map<string, { count: number; until: number }>()
  return (req: Request, _res: Response, next: NextFunction) => {
    const now = Date.now()
    for (const [ip, entry] of buckets) if (entry.until <= now) buckets.delete(ip)
    const ip = req.ip ?? ''
    const entry = buckets.get(ip) ?? { count: 0, until: now + 60000 }
    buckets.set(ip, entry)
    if (++entry.count > max) throw new Problem('Too many attempts. Try again in one minute.', 429)
    next()
  }
}

export function appFor(
  store: Store,
  model: Model | null = null,
  policy: Policy = settings({}).policy,
  oidc?: Awaited<ReturnType<typeof provider>>,
) {
  const app = express()
  app.disable('x-powered-by')
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    })
    next()
  })
  const api = express.Router()
  app.use('/api', api)
  api.use(
    (req, res, next) => {
      res.set('Cache-Control', 'no-store')
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const validBody =
          req.is('application/json') ||
          (req.path === '/files' && req.is('multipart/form-data')) ||
          (req.path === '/images' && req.is(['image/png', 'image/jpeg', 'image/webp']))
        if (!validBody || (req.get('X-Jeeruh') ?? req.get('X-Vira')) !== '1')
          throw new Problem('Invalid request format.', 403)
      }
      next()
    },
    express.json({ limit: '512kb' }),
  )

  const security = {
    hardened: policy.hardened,
    isolated: policy.isolated,
    privacy: policy.privacy,
    mfa: policy.mfa,
    sso: !!policy.sso,
    encrypted: !!store.vault.key,
    postgres: !!store.db.pool,
    idle: policy.idle,
  }
  async function snapshot(tx: Tx, me: User): Promise<Snapshot> {
    const { data, revision } = await tx.load()
    const shown = visible(data, me)
    const members = (await tx.members()).filter(
      (m) =>
        me.admin ||
        m.id === me.id ||
        data.projects.some((p) => role(p, me) !== 'none' && role(p, m) !== 'none'),
    )
    await tx.audit({
      actor: me.id,
      action: 'workspace.read',
      targets: shown.projects.map((p) => p.key),
      count: shown.issues.length,
      issues: shown.issues.map((i) => i.id),
    })
    return { ...shown, revision, me, members, security, demo: store.demo, model: model?.name ?? null }
  }
  function signed<T>(req: Request, res: Response, fn: (tx: Tx, me: User) => Promise<T>) {
    return store.tx(async (tx) => {
      const me = await tx.user(cookieToken(req), policy)
      if (!me) throw new Problem('Sign in to continue.', 401)
      res.locals.actor = me.id
      return fn(tx, me)
    })
  }
  async function grant(tx: Tx, res: Response, id: string) {
    const session = await tx.newSession(id, policy)
    await tx.audit({ actor: id, action: 'session.start' })
    res.cookie('jeeruh', session, {
      httpOnly: true,
      sameSite: 'lax',
      secure: policy.secure,
      maxAge: policy.lifetime,
      path: '/',
    })
    if (/(?:^|;\s*)vira=/.test(res.req.headers.cookie ?? '')) res.clearCookie('vira', { path: '/' })
    return { ok: true }
  }
  async function authenticate(tx: Tx, res: Response, id: string, email: string) {
    if (policy.mfa || (await tx.q.one('SELECT uid FROM factors WHERE uid=?', id))) {
      await tx.audit({ actor: id, action: 'mfa.challenge' })
      return tx.challenge(id, email)
    }
    return grant(tx, res, id)
  }
  api.get('/health', async (_req, res) => {
    await store.tx(async (tx) => {
      await tx.q.one('SELECT 1 AS ok')
    })
    res.json({ ok: true })
  })
  api.get('/state', async (req, res) => {
    const result = await store.tx(async (tx) => {
      const me = await tx.user(
        cookieToken(req),
        policy,
        (req.get('X-Jeeruh-Active') ?? req.get('X-Vira-Active')) === '1',
      )
      if (!me) {
        if (policy.sso) return { screen: 'sso' }
        if (!(await tx.initialized())) return policy.setup ? { screen: 'bootstrap' } : { screen: 'setup' }
        return { screen: 'login' }
      }
      if (
        req.query.user === me.id &&
        req.query.revision === String((await tx.q.one('SELECT revision FROM workspace'))?.revision)
      )
        return null
      return snapshot(tx, me)
    })
    if (!result) res.status(204).end()
    else res.json(result)
  })
  const attempts = limit(20)
  api.get('/sso', attempts, async (_req, res) => {
    if (!oidc) throw new Problem('Single sign-on is disabled.', 403)
    const { url, handle } = await oidc.start()
    res.cookie('__Host-jeeruh-flow', handle, {
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 300000,
    })
    res.redirect(url)
  })
  api.get('/sso/callback', attempts, async (req, res) => {
    const sso = policy.sso
    if (!sso || !oidc) throw new Problem('Single sign-on is disabled.', 403)
    const handle = req.headers.cookie?.match(/(?:^|;\s*)__Host-jeeruh-flow=([^;]+)/)?.[1] ?? ''
    res.clearCookie('__Host-jeeruh-flow', { secure: true, httpOnly: true, path: '/' })
    try {
      const profile = await oidc.finish(handle, new URL(req.originalUrl, sso.origin).searchParams)
      await store.tx(async (tx) => grant(tx, res, await tx.federate(sso, profile, policy.hardened)))
      res.redirect('/')
    } catch {
      await store.tx((tx) => tx.audit({ actor: 'anonymous', action: 'sso.denied', result: 403 }))
      res.redirect('/?sso=denied')
    }
  })
  function localOnly() {
    if (policy.sso) throw new Problem('Use single sign-on.', 403)
  }
  api.post('/register', attempts, async (req, res) => {
    localOnly()
    const { email, password, name, workspace, invite, setupToken } = registration.parse(req.body)
    if (!invite && (!workspace || (policy.setup && digest(setupToken ?? '') !== digest(policy.setup))))
      throw new Problem('Check the bootstrap token or request an invitation.', 403)
    const hash = await passwordHash(password),
      id = randomUUID()
    res.json(
      await store.tx(async (tx) => {
        if (invite) await tx.consumeInvite(invite)
        else {
          if (await tx.initialized()) throw new Problem('Request an invitation from the owner.', 403)
          await tx.init(firstWorkspace(workspace ?? name, policy.hardened))
        }
        await tx.addUser({ id, name, admin: !invite }, email, hash)
        await tx.audit({ actor: id, action: invite ? 'member.join' : 'workspace.create' })
        return authenticate(tx, res, id, email)
      }),
    )
  })
  api.post('/login', attempts, async (req, res) => {
    localOnly()
    const { email, password } = credentials.parse(req.body)
    const record = await store.tx((tx) =>
      tx.q.one('SELECT id,hash FROM users WHERE email=?', tx.vault.identifier(email)),
    )
    if (record) res.locals.actor = String(record.id)
    await checkPassword(password, record ? String(record.hash) : undefined)
    res.json(
      await store.tx(async (tx) => {
        const id = String(record?.id)
        if (!(await tx.q.one('SELECT id FROM users WHERE id=? AND hash=?', id, String(record?.hash))))
          throw new Problem('Sign in again.', 401)
        return authenticate(tx, res, id, email)
      }),
    )
  })
  api.post('/mfa', limit(10), async (req, res) => {
    localOnly()
    const { challenge, code } = z
      .object({ challenge: z.string().length(64), code: z.string().regex(/^\d{6}$/) })
      .parse(req.body)
    res.json(
      await store.tx(async (tx) => {
        const id = await tx.confirm(challenge, code)
        await tx.audit({ actor: id, action: 'mfa.verified' })
        return grant(tx, res, id)
      }),
    )
  })
  api.post('/logout', async (req, res) => {
    await store.tx(async (tx) => {
      const me = await tx.user(cookieToken(req), policy)
      await tx.revoke(cookieToken(req))
      if (me) await tx.audit({ actor: me.id, action: 'session.end' })
    })
    res.clearCookie('jeeruh', { path: '/' }).clearCookie('vira', { path: '/' }).json({ ok: true })
  })
  api.post('/invite', limit(12), async (req, res) => {
    localOnly()
    res.json(
      await signed(req, res, async (tx, me) => {
        requireOwner(me)
        await tx.audit({ actor: me.id, action: 'invite.create' })
        return { token: await tx.invite() }
      }),
    )
  })
  api.post('/revoke-invites', async (req, res) => {
    res.json(
      await signed(req, res, async (tx, me) => {
        requireOwner(me)
        await tx.q.run('DELETE FROM invites')
        await tx.audit({ actor: me.id, action: 'invite.revoke' })
        return { ok: true }
      }),
    )
  })
  api.post('/remove-member', async (req, res) => {
    res.json(
      await signed(req, res, async (tx, me) => {
        requireOwner(me)
        const { id } = z.object({ id: z.string().min(1) }).parse(req.body)
        await tx.removeMember(id)
        await tx.audit({ actor: me.id, action: 'member.remove', targets: [id] })
        return snapshot(tx, me)
      }),
    )
  })
  api.get('/audit', async (req, res) => {
    res.json(
      await signed(req, res, async (tx, me) => {
        requireOwner(me)
        const full = req.query.export === '1'
        await tx.audit({ actor: me.id, action: full ? 'audit.export' : 'audit.read' })
        return verify(tx.q, store.key, full)
      }),
    )
  })
  api.post('/csv', limit(15), async (req, res) => {
    res.json(
      await signed(req, res, async (tx, me) => {
        requireOwner(me)
        const { ids, revision } = z
          .object({ ids: z.array(z.string().max(50)).min(1).max(10000), revision: z.int() })
          .parse(req.body)
        const current = await tx.load()
        if (current.revision !== revision) throw new Problem('Workspace changed. Refresh and try again.', 409)
        const scoped = visible(current.data, me)
        const map = new Map(scoped.issues.map((i) => [i.id, i]))
        const issues = [...new Set(ids)].map((key) => {
          const i = map.get(key)
          if (!i) throw new Problem('Issue unavailable.', 404)
          return i
        })
        await tx.audit({
          actor: me.id,
          action: 'issues.csv',
          count: issues.length,
          targets: issues.map((i) => i.id),
        })
        return {
          csv: exportCSV(
            issues,
            await tx.members(),
            scoped.projects.filter((p) => issues.some((i) => i.project === p.key)),
          ),
        }
      }),
    )
  })
  api.get('/export', async (req, res) => {
    res.json(
      await signed(req, res, async (tx, me) => {
        requireOwner(me)
        const { data } = await tx.load()
        await tx.audit({ actor: me.id, action: 'workspace.export', count: data.issues.length })
        return {
          ...data,
          filters: data.filters?.filter((f) => !!f.project || f.owner === me.id),
          members: await tx.members(),
        }
      }),
    )
  })
  api.get('/files/:id', async (req, res) => {
    const { name, bytes } = await signed(req, res, (tx, me) => getFile(tx, me, req.params.id))
    res.set('Content-Security-Policy', "default-src 'none'; sandbox")
    res.attachment(name).type('application/octet-stream').send(bytes)
  })
  api.post(
    '/files',
    limit(30),
    express.raw({ type: 'multipart/form-data', limit: 4 * 1024 * 1024 + 8192 }),
    async (req, res) => {
      const { issue, revision } = z
        .object({ issue: z.string().max(50), revision: z.coerce.number().int() })
        .parse(req.query)
      res.json(
        await signed(req, res, async (tx, me) => {
          const input = req.is('application/json')
            ? z.object({ remove: z.uuid() }).parse(req.body).remove
            : await parseFile(req.get('content-type') ?? '', req.body)
          await changeFile(tx, me, issue, revision, input)
          return snapshot(tx, me)
        }),
      )
    },
  )
  api.get('/images/:id', async (req, res) => {
    const id = req.params.id
    const { mime, body } = await signed(req, res, async (tx, me) => {
      const { data } = await tx.load()
      const issue = data.issues.find((i) => i.cover && i.cover !== 'orbit' && i.cover.id === id)
      if (!issue) throw new Problem('Image unavailable.', 404)
      allowedIssue(data, issue.id, me)
      const row = await tx.q.one('SELECT body,mime FROM images WHERE id=?', id)
      if (!row) throw new Problem('Image unavailable.', 404)
      await tx.audit({ actor: me.id, action: 'image.download', targets: [issue.id, id] })
      return { mime: String(row.mime), body: tx.vault.open(row.body as Uint8Array, 'image:' + id) }
    })
    res.set('Content-Security-Policy', "default-src 'none'; sandbox")
    res.type(mime).send(body)
  })
  api.post('/images', limit(30), express.raw({ type: 'image/*', limit: '4mb' }), async (req, res) => {
    const { issue, revision } = z
      .object({ issue: z.string(), revision: z.coerce.number().int() })
      .parse(req.query)
    const image = req.body
    const remove = req.is('application/json') && req.body.remove === true
    let mime = ''
    if (!remove) {
      if (!Buffer.isBuffer(image)) throw new Problem('Choose a PNG, JPEG or WebP image.')
      const sig = image.subarray(0, 12).toString('hex')
      if (sig.startsWith('89504e470d0a1a0a')) mime = 'image/png'
      else if (sig.startsWith('ffd8ff')) mime = 'image/jpeg'
      else if (/^52494646.{8}57454250$/.test(sig)) mime = 'image/webp'
      if (!mime || !req.is(mime)) throw new Problem('Choose a PNG, JPEG or WebP image.')
    }
    res.json(
      await signed(req, res, async (tx, me) => {
        const { data } = await tx.load()
        const target = allowedIssue(data, issue, me, true)
        if (
          target.sprint &&
          !data.projects.some((p) => p.sprints.some((s) => !s.closed && s.id === target.sprint))
        )
          throw new Problem('Closed sprint issues are read-only.')
        if (target.cover && target.cover !== 'orbit')
          await tx.q.run('DELETE FROM images WHERE id=?', target.cover.id)
        if (remove) delete target.cover
        else {
          target.cover = { id: randomUUID(), name: 'Attachment' }
          await tx.q.run(
            'INSERT INTO images VALUES(?,?,?)',
            target.cover.id,
            mime,
            tx.vault.seal(image, 'image:' + target.cover.id),
          )
        }
        target.updated = Date.now()
        data.activity.unshift({
          actor: me.id,
          notified: target.watchers,
          time: target.updated,
          issue,
          title: target.title,
          recipient: target.assignee,
          message: remove ? 'removed the attached image' : 'attached an image',
        })
        data.activity = data.activity.slice(0, 600)
        await tx.save(data, revision)
        await tx.audit({ actor: me.id, action: remove ? 'image.remove' : 'image.upload', targets: [issue] })
        return snapshot(tx, me)
      }),
    )
  })
  api.post('/read', async (req, res) => {
    res.json(
      await signed(req, res, async (tx, me) => {
        const readAt = Date.now()
        await tx.q.run('UPDATE users SET "readAt"=? WHERE id=?', readAt, me.id)
        await tx.audit({ actor: me.id, action: 'inbox.clear' })
        return { readAt }
      }),
    )
  })
  function targets(a: Action): string[] {
    if (a.type === 'batch') return a.changes.flatMap(targets)
    return 'id' in a ? [a.id] : 'project' in a && a.project ? [a.project] : 'key' in a ? [a.key] : []
  }
  api.post('/action', async (req, res) => {
    res.json(
      await signed(req, res, async (tx, me) => {
        const { action, revision } = command.parse(req.body)
        const current = await tx.load()
        if (current.revision !== revision)
          throw new Problem('The workspace changed. Review the latest version and try again.', 409)
        const members = await tx.members()
        authorize(current.data, action, me, members)
        if (action.type === 'delete') {
          const entry = current.data.issues.find((i) => i.id === action.id)
          for (const file of entry?.files ?? []) await tx.q.run('DELETE FROM images WHERE id=?', file.id)
          const cover = entry?.cover
          if (cover && cover !== 'orbit') await tx.q.run('DELETE FROM images WHERE id=?', cover.id)
        }
        // Establish the earliest reliable baseline when a legacy workspace is first edited.
        for (const p of current.data.projects)
          if (!p.sprints[0].started) {
            p.sprints[0].started = Date.now()
            for (const i of current.data.issues)
              if (i.sprint === p.sprints[0].id) observe(i, p.sprints[0].started)
          }
        apply(current.data, action, me, members)
        if (action.type === 'project' && policy.hardened)
          current.data.projects.at(-1)!.access = { defaultRole: 'none', grants: {} }
        await tx.save(current.data, revision)
        const ids =
          action.type === 'create'
            ? [current.data.issues[0].id]
            : action.type === 'import'
              ? current.data.issues.slice(0, action.rows.length).map((i) => i.id)
              : action.type === 'batch'
                ? [
                    ...action.changes.flatMap((a) => (a.type === 'update' ? [a.id] : [])),
                    ...current.data.issues
                      .slice(0, action.changes.filter((a) => a.type === 'create').length)
                      .map((i) => i.id),
                  ]
                : targets(action)
        await tx.audit({
          actor: me.id,
          action: 'change.' + action.type,
          targets: ids,
          access: action.type === 'access' ? action.access : undefined,
        })
        return snapshot(tx, me)
      }),
    )
  })
  api.post('/ask', limit(30), async (req, res) => {
    const q = question.parse(req.body)
    const { revision, workspace, me, members } = await signed(req, res, async (tx, me) => {
      const { data, revision } = await tx.load()
      const project = data.projects.find((p) => p.key === q.project)
      if (role(project, me) === 'none') throw new Problem('Project unavailable.', 404)
      const workspace = visible(data, me)
      await tx.audit({ actor: me.id, action: 'agent.request', targets: [q.project] })
      return {
        revision,
        workspace,
        me,
        members: (await tx.members()).filter((m) => role(project, m) !== 'none'),
      }
    })
    const result = await ask(workspace, me, members, q, model)
    await signed(req, res, async (tx, current) => {
      if (current.id !== me.id || revision !== (await tx.load()).revision)
        throw new Problem('Access or project data changed. Ask again.', 409)
      await tx.audit({
        actor: me.id,
        action: 'agent.reply',
        targets: [q.project],
        count: result.changes.length,
        inference: result.inference,
      })
    })
    res.json({ ...result, revision })
  })
  api.use((_req, res) => {
    res.status(404).json({ error: 'Unknown endpoint.' })
  })
  api.use(async (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    let status = 500,
      message = 'Something went wrong on the server.'
    if (err instanceof z.ZodError || err instanceof SyntaxError) {
      status = 400
      message = 'Check the submitted fields.'
    } else if (err instanceof Problem) {
      status = err.status
      message = err.message
    } else if (err instanceof Error && 'status' in err && err.status === 413) {
      status = 413
      message = 'Request too large.'
    }
    const route = typeof req.route?.path === 'string' ? req.route.path : 'request'
    try {
      await store.tx((tx) =>
        tx.audit({ actor: res.locals.actor ?? 'anonymous', action: 'denied.' + route, result: status }),
      )
    } catch {
      console.error('Audit unavailable')
      status = 503
      message = 'Storage unavailable.'
    }
    res.status(status).json({ error: message })
  })
  return app
}
