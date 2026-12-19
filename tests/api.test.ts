import { startNative } from './native.ts'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Server } from 'node:http'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { TOTP, URI } from 'otpauth'
import { settings, verify } from '../server/security.ts'
import { protect } from '../server/privacy.ts'
import { appFor } from '../server/api.ts'
import { Store } from '../server/store.ts'
import type { Model } from '../server/agent.ts'
import { csvRows, previewCSV } from '../shared/csv.ts'
import { search } from '../shared/search.ts'
import { scopeAt, velocity, burndown } from '../shared/reports.ts'
import { active, onBoard, issueDefaults, config, isoDay } from '../shared/model.ts'
import type { Action, Snapshot } from '../shared/model.ts'

async function listen(t: TestContext, server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
        server.closeAllConnections()
      }),
  )
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return 'http://127.0.0.1:' + address.port
}

const account = {
  workspace: 'Studio',
  name: 'Rowan',
  email: 'owner@example.test',
  password: 'only-a-test-password',
}

async function fixture(t: TestContext, demo = true, model: Model | null = null, env: NodeJS.ProcessEnv = {}) {
  const config = settings(env)
  const binary = process.env.BACKLOGBEAR_TEST_BINARY
  const dir = binary ? await mkdtemp(join(tmpdir(), 'backlogbear-test-')) : ''
  const file = binary ? join(dir, 'test.sqlite') : ':memory:'
  const store = new Store(file, demo, config)
  let server: Awaited<ReturnType<typeof startNative>> | undefined
  t.after(async () => {
    await server?.stop()
    await store.db.close()
    if (dir) await rm(dir, { recursive: true, force: true })
  })
  await store.ready
  const launch = async () =>
    binary
      ? (server = await startNative(binary, dir, file, demo, model, env)).url
      : await listen(t, createServer(appFor(store, model, config.policy)))
  let base = await launch()
  const reload = async () => {
    if (server) {
      await server.stop()
      base = await launch()
    }
  }
  async function post(path: string, body: unknown, cookie = '', status = 200) {
    const response = await fetch(base + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-BacklogBear': '1', Cookie: cookie },
      body: JSON.stringify(body),
    })
    const data = await response.json()
    assert.equal(response.status, status, JSON.stringify(data).slice(0, 140))
    return { data, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '' }
  }
  async function read(cookie = ''): Promise<Snapshot> {
    return (await fetch(base + '/api/state', { headers: { Cookie: cookie } })).json()
  }
  const write = (revision: number, action: Action, status = 200) =>
    post('action', { revision, action }, '', status)
  return { base, post, read, write, store, reload }
}

for (const [oldName, header] of [
  ['jeeruh', 'X-Jeeruh'],
  ['vira', 'X-Vira'],
]) {
  test(
    'Backlog Bear accepts a ' + oldName + ' session and its old request header until logout',
    async (t) => {
      const { post, read, base } = await fixture(t, false)
      const { cookie } = await post('register', account)
      assert.match(cookie, /^backlogbear=/)
      const legacy = cookie.replace(/^backlogbear=/, oldName + '=')
      assert.equal((await read(legacy)).me.email, account.email)
      const logout = await fetch(base + '/api/logout', {
        method: 'POST',
        headers: { Cookie: legacy, 'Content-Type': 'application/json', [header]: '1' },
        body: '{}',
      })
      assert.equal(logout.status, 200)
      assert.ok(logout.headers.getSetCookie().some((c) => c.startsWith(oldName + '=;')))
      assert.deepEqual(await read(legacy), { screen: 'login' })
      assert.deepEqual(await read(cookie), { screen: 'login' })
    },
  )
}

test('first owner, invitation replay prevention, access and logout', async (t) => {
  const { read, post, base } = await fixture(t, false)
  assert.deepEqual(await read(), { screen: 'setup' })
  const owner = await post('register', account)
  const snapshot = await read(owner.cookie)
  assert.ok(snapshot.me.admin)
  assert.equal(snapshot.issues.length, 0)
  assert.deepEqual(await read(), { screen: 'login' })
  await post('register', account, '', 403)
  await post('action', {}, '', 401)
  const forged = await fetch(base + '/api/invite', {
    method: 'POST',
    headers: { Cookie: owner.cookie, 'Content-Type': 'application/json' },
    body: '{}',
  })
  assert.equal(forged.status, 403)
  const invite = (await post('invite', {}, owner.cookie)).data.token
  const guest = { ...account, name: 'Sky', email: 'sky@example.test', invite }
  const member = await post('register', guest)
  assert.equal((await read(member.cookie)).members.length, 2)
  await post('register', { ...guest, email: 'replay@example.test' }, '', 400)
  await post('invite', {}, member.cookie, 403)
  await post('action', { revision: 2, action: { type: 'rename', name: 'Denied' } }, member.cookie, 403)
  await post('logout', {}, member.cookie)
  assert.deepEqual(await read(member.cookie), { screen: 'login' })
  const again = await post('login', guest)
  assert.notEqual(member.cookie, again.cookie)
  assert.equal((await read(again.cookie)).me.name, 'Sky')
})

test('edits are atomic, stale revisions fail, and cycles and foreign blockers are rejected', async (t) => {
  const { read, write } = await fixture(t)
  const { revision, issues } = await read()
  await write(
    revision,
    {
      type: 'batch',
      changes: [
        { type: 'update', id: 'ORB-141', fields: { title: 'Should roll back' } },
        { type: 'update', id: 'ORB-142', fields: { blockedBy: ['ORB-138'] } },
      ],
    },
    400,
  )
  assert.deepEqual((await read()).issues, issues)
  await write(revision, { type: 'update', id: 'ORB-142', fields: { blockedBy: ['NVA-35'] } }, 400)
  await write(revision, { type: 'update', id: 'ORB-142', fields: { assignee: 'unknown' } }, 400)
  await write(revision, { type: 'move', id: 'ORB-142', status: 'In progress', before: 'ORB-134' })
  await write(revision, { type: 'delete', id: 'ORB-142' }, 409)
  const after = await read()
  const pos = after.issues.findIndex((i) => i.id === 'ORB-142')
  assert.equal(after.issues[pos].status, 'In progress')
  assert.equal(after.issues[pos + 1].id, 'ORB-134')
  await write(after.revision, { type: 'delete', id: 'ORB-142' })
  assert.deepEqual((await read()).issues.find((i) => i.id === 'ORB-138')?.blockedBy, [])
})

test('sprint rollover preserves closed history, open work, and backlog', async (t) => {
  const { read, write } = await fixture(t)
  const { projects, revision } = await read()
  const old = active(projects[0])
  await write(revision, {
    type: 'create',
    project: 'ORB',
    fields: { ...issueDefaults(old.id), title: 'Carry me' },
  })
  await write(revision + 1, {
    type: 'sprint',
    project: 'ORB',
    finish: true,
    details: { name: 'Next sprint', start: '2026-05-04', end: '2026-05-18' },
  })
  const after = await read()
  const find = (id: string) => after.issues.find((i) => i.id === id)?.sprint
  assert.equal(find('ORB-146'), active(after.projects[0]).id)
  assert.equal(find('ORB-124'), old.id)
  assert.equal(find('ORB-143'), null)
  await write(after.revision, { type: 'update', id: 'ORB-124', fields: { status: 'To do' } }, 400)
})

test('agent proposals need explicit approval and run against the same revision', async (t) => {
  const { read, post, write } = await fixture(t)
  const before = await read()
  const ask = async (prompt: string) => (await post('ask', { prompt, project: 'ORB' })).data
  assert.match((await ask('Trace blockers')).answer, /ORB-142/)
  const { changes, revision } = await ask('Balance the workload')
  assert.ok(changes.length > 0)
  assert.deepEqual(await read(), before)
  await write(revision, { type: 'batch', changes })
  await write(revision, { type: 'batch', changes }, 409)
  const issues = (await read()).issues.filter((i) => i.sprint === 'ORB-24')
  assert.ok(issues.every((i) => i.assignee))
  const result = await ask('Move ORB-142 to Done')
  assert.equal(result.changes[0].fields.status, 'Done')
  const draft = await ask('Create a task to test checkout')
  assert.equal(draft.changes[0].fields.title, 'test checkout')
})

test('model integration scopes context, keeps credentials on the server and validates responses', async (t) => {
  let body = ''
  let auth = ''
  let path = ''
  let change: unknown = { fields: { title: 'New model draft', priority: 'High' } }
  const mock = createServer(async (req, res) => {
    body = ''
    for await (const chunk of req) body += chunk
    auth = req.headers.authorization ?? ''
    path = req.url || ''
    res.setHeader('Content-Type', 'application/json')
    const content = JSON.stringify({ answer: 'Review this draft.', changes: [change] })
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  const url = await listen(t, mock)
  const { read, post } = await fixture(t, true, {
    name: 'private-test',
    key: 'example-secret',
    url: url + '/v1/',
  })
  const q = { prompt: 'Draft a new issue', project: 'ORB' }
  const before = await read()
  assert.doesNotMatch(JSON.stringify(before), /example-secret/)
  const { data } = await post('ask', q)
  assert.equal(path, '/v1/chat/completions')
  assert.equal(auth, 'Bearer example-secret')
  assert.match(body, /ORB-142/)
  assert.doesNotMatch(body, /NVA-35|example-secret|@acme.studio/)
  assert.equal(data.changes[0].fields.sprint, 'ORB-24')
  assert.equal(data.changes[0].fields.priority, 'High')
  change = { id: 'NVA-35', fields: { status: 'Done' } }
  await post('ask', q, '', 400)
  change = { id: 'ORB-142', fields: { status: 'Invalid' } }
  await post('ask', q, '', 502)
  assert.deepEqual(await read(), before)
})

test('local triage uses project examples, preserves existing fields, and abstains on unrelated work', async (t) => {
  const { read, post, write } = await fixture(t)
  const { revision } = await read()
  const create = (title: string, labels: string[]) => ({
    type: 'create' as const,
    project: 'ORB',
    fields: { ...issueDefaults(null), title, labels },
  })
  await write(revision, {
    type: 'batch',
    changes: [
      create('Migrate billing webhooks to v3', ['Existing']),
      create('Unrelated garden plants', []),
      create('Publish shared color tokens', []),
    ],
  })
  const result = (await post('ask', { prompt: 'Triage the backlog', project: 'ORB' })).data
  assert.match(result.answer, /ORB-125/)
  const changes = result.changes as { id: string; fields: unknown }[]
  assert.deepEqual(changes.find((c) => c.id === 'ORB-146')?.fields, { assignee: 'demo5' })
  assert.equal(
    changes.find((c) => c.id === 'ORB-147'),
    undefined,
  )
  assert.equal(
    changes.find((c) => c.id === 'ORB-148'),
    undefined,
  )
  assert.equal((await read()).revision, revision + 1)
})

test('removing a member revokes their sessions and assignments, and unused links can be invalidated', async (t) => {
  const { read, post } = await fixture(t, false)
  const owner = await post('register', account)
  const invite = (await post('invite', {}, owner.cookie)).data.token
  const guest = { ...account, email: 'member@example.test', name: 'Guest', invite }
  const peer = await post('register', guest)
  const { me, projects, revision } = await read(peer.cookie)
  const fields = { ...issueDefaults(active(projects[0]).id), title: 'Guest task', assignee: me.id }
  await post(
    'action',
    { revision, action: { type: 'create', project: projects[0].key, fields } },
    peer.cookie,
  )
  await post('remove-member', { id: me.id }, peer.cookie, 403)
  await post('remove-member', { id: me.id }, owner.cookie)
  assert.deepEqual(await read(peer.cookie), { screen: 'login' })
  assert.equal((await read(owner.cookie)).issues[0].assignee, null)
  const unused = (await post('invite', {}, owner.cookie)).data.token
  await post('revoke-invites', {}, owner.cookie)
  await post('register', { ...guest, invite: unused }, '', 400)
})

test('image preview is private, revision checked, and deleted with its issue', async (t) => {
  const { read, post, base } = await fixture(t, false)
  const owner = await post('register', account)
  const { projects, revision } = await read(owner.cookie)
  const fields = { ...issueDefaults(active(projects[0]).id), title: 'Artwork' }
  await post(
    'action',
    { revision, action: { type: 'create', project: projects[0].key, fields } },
    owner.cookie,
  )
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=',
    'base64',
  )
  const upload = (revision: number, body: Buffer) =>
    fetch(base + '/api/images?issue=PRJ-1&revision=' + revision + '&name=image.png', {
      method: 'POST',
      headers: { 'X-BacklogBear': '1', 'Content-Type': 'image/png', Cookie: owner.cookie },
      body: new Uint8Array(body),
    })
  assert.equal((await upload(2, Buffer.from('invalid image'))).status, 400)
  assert.equal((await upload(2, image)).status, 200)
  assert.equal((await upload(2, image)).status, 409)
  const { cover } = (await read(owner.cookie)).issues[0]
  assert.ok(cover && cover !== 'orbit')
  const url = base + '/api/images/' + cover.id
  const get = () => fetch(url, { headers: { Cookie: owner.cookie } })
  assert.equal((await fetch(url)).status, 401)
  assert.deepEqual(Buffer.from(await (await get()).arrayBuffer()), image)
  await post('action', { revision: 3, action: { type: 'delete', id: 'PRJ-1' } }, owner.cookie)
  assert.equal((await get()).status, 404)
})

const guarded = {
  BACKLOGBEAR_HARDENED: 'true',
  BACKLOGBEAR_SETUP_TOKEN: '1'.repeat(32),
  BACKLOGBEAR_DATA_KEY: '2'.repeat(64),
  BACKLOGBEAR_AUDIT_KEY: '3'.repeat(64),
}

test('hardened settings reject missing controls, cloud inference and unlisted models', () => {
  for (const vars of [
    { BACKLOGBEAR_DATA_KEY: '' },
    { BACKLOGBEAR_AUDIT_KEY: guarded.BACKLOGBEAR_DATA_KEY },
    { BACKLOGBEAR_SETUP_TOKEN: 'short' },
    { BACKLOGBEAR_IDLE_MINUTES: '31' },
    { BACKLOGBEAR_AI_PRIVACY: 'off' },
    {
      BACKLOGBEAR_AI_URL: 'https://external.test/v1',
      BACKLOGBEAR_AI_MODEL: 'approved',
      BACKLOGBEAR_AI_ALLOWED_MODELS: 'approved',
    },
    {
      BACKLOGBEAR_AI_URL: 'http://model:8080/v1',
      BACKLOGBEAR_AI_MODEL: 'not-approved',
      BACKLOGBEAR_AI_ALLOWED_MODELS: 'approved',
    },
  ])
    assert.throws(() => settings({ ...guarded, ...vars }))
  const { policy, model } = settings({
    ...guarded,
    BACKLOGBEAR_AI_URL: 'http://model:8080/v1',
    BACKLOGBEAR_AI_MODEL: 'approved',
    BACKLOGBEAR_AI_ALLOWED_MODELS: 'approved',
  })
  assert.ok(policy.mfa && policy.secure && policy.isolated && model?.structured)
  assert.equal(policy.privacy, 'block')
  for (const text of [
    'MRN: A-2345',
    'DOB 02/04/2020',
    'test@example.test',
    'Patient name: Example',
    '123-45-6789',
    '(555) 222-3333',
  ]) {
    assert.throws(() => protect(text, 'block'))
    assert.equal(protect(text, 'redact'), '[REDACTED]')
  }
})

test('bootstrap, encrypted MFA, session replay, idle expiry and append-only audit', async (t) => {
  const { post, read, store, base } = await fixture(t, false, null, guarded)
  assert.deepEqual(await read(), { screen: 'bootstrap' })
  await post('register', account, '', 403)
  const first = await post('register', { ...account, setupToken: guarded.BACKLOGBEAR_SETUP_TOKEN })
  assert.equal(first.cookie, '')
  const totp = URI.parse(first.data.enroll)
  assert.ok(totp instanceof TOTP)
  assert.equal(totp.issuer, 'Backlog Bear')
  const code = totp.generate()
  const owner = await post('mfa', { challenge: first.data.challenge, code })
  assert.ok(owner.cookie)
  await post('mfa', { challenge: first.data.challenge, code }, '', 401)
  const again = await post('login', account)
  assert.equal(again.data.enroll, undefined)
  await post('mfa', { challenge: again.data.challenge, code }, '', 401)
  const state = await read(owner.cookie)
  assert.equal(state.projects[0].access?.defaultRole, 'none')
  const audit = await (
    await fetch(base + '/api/audit?export=1', { headers: { Cookie: owner.cookie } })
  ).json()
  assert.equal(audit.records.length, audit.count)
  assert.equal(audit.head, audit.records.at(-1).signature)
  assert.doesNotMatch(JSON.stringify(audit), /Rowan|owner@example|only-a-test-password/)
  await store.tx(async (tx) => {
    const body = JSON.stringify(await tx.q.rows('SELECT body,name,email,secret FROM workspace,users,factors'))
    assert.doesNotMatch(body, /Studio|Rowan|owner@example/)
    assert.ok(!body.includes(totp.secret.base32))
    await assert.rejects(verify(tx.q, Buffer.alloc(32)))
    await assert.rejects(tx.q.run("UPDATE audit_log SET event='changed'"))
    await assert.rejects(tx.q.run('DELETE FROM audit_log'))
    await tx.q.run('UPDATE logins SET last_seen=0')
  })
  assert.deepEqual(await read(owner.cookie), { screen: 'login' })
})

test('project and issue access applies to activity, dependencies, images, AI, batch writes, and exports', async (t) => {
  let forwarded = ''
  const endpoint = await listen(
    t,
    createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      forwarded = Buffer.concat(chunks).toString()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: '{"answer":"Checked","changes":[]}' } }] }))
    }),
  )
  const model: Model = { url: endpoint, name: 'test', privacy: 'redact' }
  const { post, base, read, reload } = await fixture(t, false, model)
  const owner = (await post('register', account)).cookie
  const invite = (await post('invite', {}, owner)).data.token
  const guest = (await post('register', { ...account, invite, email: 'team@example.test', name: 'Tester' }))
    .cookie
  const uid = (await read(guest)).me.id
  const state = await read(owner)
  const run = async (cookie: string, action: Action, status = 200) =>
    post('action', { revision: (await read(owner)).revision, action }, cookie, status)
  const access = async (role: 'viewer' | 'none' | 'editor') =>
    run(owner, { type: 'access', project: 'PRJ', access: { defaultRole: 'none', grants: { [uid]: role } } })
  const fields = issueDefaults(active(state.projects[0]).id)
  await run(owner, {
    type: 'create',
    project: 'PRJ',
    fields: { ...fields, title: 'Confidential project detail', restrictedTo: [state.me.id] },
  })
  const first = await read(owner)
  const id = first.issues[0].id
  const uploaded = await fetch(base + '/api/images?issue=' + id + '&revision=' + first.revision, {
    method: 'POST',
    headers: { 'X-BacklogBear': '1', 'Content-Type': 'image/png', Cookie: owner },
    body: Buffer.from('89504e470d0a1a0a112233445566', 'hex'),
  })
  assert.equal(uploaded.status, 200)
  const image = (await uploaded.json()).issues[0].cover.id
  await run(owner, {
    type: 'create',
    project: 'PRJ',
    fields: {
      ...fields,
      title: 'Shared title',
      description: 'Contact test@example.test',
      blockedBy: [id],
      restrictedTo: [],
    },
  })
  const shared = (await read(owner)).issues[0].id
  await run(owner, { type: 'comment', id: shared, text: 'Unsent comment' })
  await access('viewer')
  const redacted = await read(guest)
  assert.equal(redacted.issues.length, 1)
  assert.deepEqual(redacted.issues[0].blockedBy, [])
  assert.ok(!JSON.stringify(redacted).includes('Confidential'))
  for (const [path, status] of [
    ['images/' + image, 404],
    ['audit', 403],
    ['export', 403],
  ] as const) {
    assert.equal((await fetch(base + '/api/' + path, { headers: { Cookie: guest } })).status, status)
  }
  await run(guest, { type: 'update', id: shared, fields: { points: 10 } }, 403)
  await run(guest, { type: 'comment', id: shared, text: 'Cannot edit' }, 403)
  await run(guest, { type: 'access', project: 'PRJ', access: { defaultRole: 'editor', grants: {} } }, 403)
  await access('editor')
  await run(
    guest,
    {
      type: 'batch',
      changes: [
        { type: 'update', id: shared, fields: { points: 22 } },
        { type: 'update', id, fields: { title: 'hidden' } },
      ],
    },
    404,
  )
  await run(guest, { type: 'update', id: shared, fields: { restrictedTo: [uid] } }, 403)
  await run(guest, { type: 'update', id: shared, fields: { blockedBy: [id] } }, 404)
  await run(guest, { type: 'delete', id: shared }, 403)
  if (process.env.BACKLOGBEAR_TEST_BINARY) {
    // Populate the document with an owner read before requesting a guest delta.
    const { revision } = await read(owner)
    const { data: compact } = await post(
      'action',
      { revision, deltaFor: uid, action: { type: 'update', id: shared, fields: { points: 7 } } },
      guest,
    )
    const visible = await read(guest)
    assert.deepEqual(compact.delta, visible.issues[0])
    assert.deepEqual(compact.delta.blockedBy, [])
    // PRJ-1 is both the first sprint's ID and the hidden issue key.
    assert.equal(compact.delta.sprint, active(state.projects[0]).id)
    assert.deepEqual(compact.activity, visible.activity)
    assert.ok(visible.activity.every((event) => event.issue !== id))
    assert.doesNotMatch(JSON.stringify(compact), /Confidential project detail/)
    assert.deepEqual((await read(owner)).issues[0].blockedBy, [id])
  }
  await run(guest, { type: 'update', id: shared, fields: { blockedBy: [] } })
  assert.deepEqual((await read(owner)).issues[0].blockedBy, [id])
  const prompt = {
    project: 'PRJ',
    prompt: 'Check MRN: 1234',
    history: [{ role: 'user', text: '555-321-4567' }],
  }
  await post('ask', prompt, guest)
  assert.match(forwarded, /Shared title/)
  assert.match(forwarded, /REDACTED/)
  assert.doesNotMatch(forwarded, /Confidential|Unsent comment|test@example|MRN|555-321|Rowan|Tester/)
  assert.ok(!forwarded.includes(id))
  forwarded = ''
  model.privacy = 'block'
  await reload()
  await post('ask', prompt, guest, 422)
  assert.equal(forwarded, '')
  await access('none')
  assert.equal((await read(guest)).projects.length, 0)
  await post('ask', prompt, guest, 404)
  await run(guest, { type: 'update', id: shared, fields: { points: 25 } }, 404)
  assert.equal(forwarded, '')
})

test('rich text is validated, searchable and stays synchronized with plain-text edits', async (t) => {
  const { read, write, post } = await fixture(t)
  const { revision, issues } = await read()
  const id = issues[0].id
  const doc = (href: string) => ({
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Checklist' }] },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'See acceptance criteria',
            marks: [{ type: 'bold' }, { type: 'link', attrs: { href, target: '_self', style: 'ignored' } }],
          },
        ],
      },
    ],
  })
  const descriptionDoc = doc('https://example.test/docs')
  await write(revision, {
    type: 'update',
    id,
    fields: { descriptionDoc, description: 'must not override rich content' },
  })
  const current = await read()
  assert.equal(current.issues[0].description, 'Checklist\nSee acceptance criteria')
  assert.doesNotMatch(JSON.stringify(current.issues[0].descriptionDoc), /_self|ignored/)
  await write(current.revision, { type: 'comment', id, doc: descriptionDoc, text: 'plain' })
  const updated = await read()
  assert.equal(updated.issues[0].comments.at(-1)?.text, 'Checklist\nSee acceptance criteria')
  for (const document of [
    doc('javascript:alert(1)'),
    doc('data:text/html,hello'),
    { type: 'doc', content: [{ type: 'script' }] },
    { type: 'doc', content: [{ type: 'text', text: 'wrong level' }] },
  ]) {
    await post(
      'action',
      { revision: updated.revision, action: { type: 'update', id, fields: { descriptionDoc: document } } },
      '',
      400,
    )
  }
  await write(updated.revision, { type: 'update', id, fields: { description: 'Plain replacement' } })
  assert.equal((await read()).issues[0].descriptionDoc, undefined)
})

test('subtasks inherit privacy and restricted links disappear without losing the stored relationship', async (t) => {
  const { read, post } = await fixture(t, false)
  const owner = (await post('register', account)).cookie
  const invite = (await post('invite', {}, owner)).data.token
  const other = (await post('register', { ...account, email: 'teammate@example.test', name: 'Mel', invite }))
    .cookie
  const send = async (cookie: string, action: Action, status = 200) =>
    post('action', { revision: (await read(owner)).revision, action }, cookie, status)
  const ownerId = (await read(owner)).me.id
  const add = async (title: string, parent?: string) => {
    const state = await read(owner)
    await send(owner, {
      type: 'create',
      project: 'PRJ',
      fields: { ...issueDefaults(active(state.projects[0]).id), title, parent },
    })
    return (await read(owner)).issues[0].id
  }
  const parent = await add('General project work')
  const child = await add('Private child issue', parent)
  const sibling = await add('Visible')
  await send(other, { type: 'update', id: sibling, fields: { links: [{ type: 'relates', id: child }] } })
  await send(owner, { type: 'delete', id: parent }, 400)
  await send(owner, { type: 'update', id: parent, fields: { restrictedTo: [ownerId] } })
  const guest = await read(other)
  assert.equal(guest.issues.length, 1)
  assert.ok(!JSON.stringify(guest).includes(child))
  assert.ok(!JSON.stringify(guest).includes('Private child issue'))
  await send(other, { type: 'watch', id: child, enabled: true }, 404)
  await send(other, { type: 'comment', id: child, text: 'No access' }, 404)
  await send(other, { type: 'update', id: sibling, fields: { links: [] } })
  assert.equal((await read(owner)).issues.find((i) => i.id === sibling)?.links?.[0].id, child)
  await send(
    other,
    { type: 'update', id: sibling, fields: { links: [{ type: 'duplicates', id: child }] } },
    404,
  )
  await send(owner, { type: 'update', id: parent, fields: { parent: child } }, 400)
  await send(owner, { type: 'delete', id: child })
  assert.deepEqual((await read(owner)).issues.find((i) => i.id === sibling)?.links, [])
})

test('watch notifications, mentions, work log ownership and comment editing', async (t) => {
  const { read, post } = await fixture(t, false)
  const owner = (await post('register', account)).cookie
  const invite = (await post('invite', {}, owner)).data.token
  const member = (await post('register', { ...account, email: 'member@example.test', name: 'Sky', invite }))
    .cookie
  const run = async (cookie: string, action: Action, status = 200) =>
    post('action', { revision: (await read(owner)).revision, action }, cookie, status)
  await run(owner, {
    type: 'create',
    project: 'PRJ',
    fields: { ...issueDefaults(null), title: 'Plan deployment', estimate: 120 },
  })
  const id = (await read(owner)).issues[0].id
  const uid = (await read(member)).me.id
  await run(member, { type: 'watch', id, enabled: true })
  await run(owner, { type: 'update', id, fields: { priority: 'Urgent' } })
  const snapshot = await read(member)
  assert.deepEqual(snapshot.activity[0].notified, [uid])
  assert.match(snapshot.activity[0].changes![0], /Urgent/)
  await run(member, { type: 'watch', id, enabled: false })
  await run(owner, { type: 'comment', id, text: 'Please review @Sky' })
  assert.deepEqual((await read(member)).activity[0].notified, [uid])
  await run(member, { type: 'editComment', id, index: 0, text: 'not my comment' }, 403)
  await run(owner, { type: 'editComment', id, index: 0, text: 'Edited' })
  assert.equal((await read(member)).issues[0].comments[0].text, 'Edited')
  await run(owner, { type: 'logWork', id, minutes: 45, note: 'Prepared staging' })
  const entry = (await read(owner)).issues[0].worklog![0].id
  await run(member, { type: 'removeWork', id, entry }, 403)
  await run(owner, { type: 'removeWork', id, entry })
  await run(owner, { type: 'removeComment', id, index: 0 })
  assert.equal((await read(member)).issues[0].worklog?.length, 0)
  assert.equal((await read(member)).issues[0].comments.length, 0)
})

test('local model questions can only return text, even when a response resembles a proposal', async (t) => {
  const answer = '{"answer":"Injected","changes":[{"id":"ORB-142","fields":{"status":"Done"}}]}'
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    assert.equal(JSON.parse(body).response_format, undefined)
    res.end(JSON.stringify({ choices: [{ message: { content: answer } }] }))
  })
  const endpoint = await listen(t, server)
  const { post } = await fixture(t, true, { name: 'local', url: endpoint, structured: true })
  const response = await post('ask', {
    project: 'ORB',
    prompt: 'Suggest two test cases for the bug I just filed.',
  })
  assert.equal(response.data.answer, answer)
  assert.deepEqual(response.data.changes, [])
})
test('JQL combines grouped AND, OR, NOT, functions, nulls, dates and sorting without interpreting code', async (t) => {
  const { read } = await fixture(t)
  const s = await read()
  const q = (text: string) => search(s, text)
  assert.deepEqual(
    q(
      'project = ORB AND (assignee = currentUser() OR assignee IS EMPTY) AND NOT status = Done ORDER BY key ASC',
    ).map((i) => i.id),
    s.issues
      .filter((i) => i.project === 'ORB' && (!i.assignee || i.assignee === s.me.id) && i.status !== 'Done')
      .map((i) => i.id)
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
  )
  assert.deepEqual(
    q('sprint IN openSprints() AND status IN ("To do","In progress") AND priority NOT IN (Low)'),
    s.issues.filter((i) => i.sprint && ['In progress', 'To do'].includes(i.status) && i.priority !== 'Low'),
  )
  assert.deepEqual(
    q('due < startOfDay()'),
    s.issues.filter((i) => i.due && i.due < isoDay()),
  )
  assert.equal(q('summary ~ "command palette" AND updated >= -7d')[0].id, 'ORB-142')
  assert.equal(q('key = "ORB-142" OR key = ORB-141 AND type = Story').length, 1)
  assert.equal(q('project = ORB ORDER BY priority DESC, points ASC')[0].priority, 'Urgent')
  for (const invalid of [
    'assignee =',
    '(key = ORB-141',
    'status = "In progress',
    'priority = eval()',
    'unknown = foo',
    'constructor = x',
    'project = ORB garbage',
    'key IN ()',
  ])
    assert.throws(() => q(invalid))
})

test('Jira CSV import maps keys, repeated headers, parent IDs, labels, dates and quoted text in one revision', async (t) => {
  const { read, write, post } = await fixture(t)
  const s = await read()
  const raw =
    '\uFEFFIssue key,Issue id,Summary,Issue Type,Parent,Status,Assignee,Description,Labels,Labels,Due Date,Component/s,Fix Version/s,Original Estimate\r\n' +
    'ABC-3,13,"Check, then ship",Sub-task,12,Open,,Steps,First,Second,03/Apr/26,API,June,5400\r\n' +
    'ABC-2,12,=formula,Bug,11,QA,River,"first\n""other""",,,,,,\n' +
    'ABC-1,11,Onboarding,Epic,,Open,,,,,,,,'
  const base = previewCSV(raw, s.projects[0], s)
  assert.equal(base.errors.length, 2)
  const result = previewCSV(
    raw,
    s.projects[0],
    s,
    new Map([
      ['s:QA', 'In review'],
      ['u:River', s.me.id],
    ]),
  )
  assert.deepEqual(result.errors, [])
  assert.deepEqual(
    result.rows.map((r) => r.key),
    ['ABC-1', 'ABC-2', 'ABC-3'],
  )
  const action: Action = { type: 'import', project: 'ORB', rows: result.rows }
  await write(s.revision, action)
  const after = await read()
  assert.equal(after.revision, s.revision + 1)
  const [sub, bug, epic] = after.issues
  assert.equal(sub.parent, bug.id)
  assert.equal(bug.parent, epic.id)
  assert.equal(epic.kind, 'Epic')
  assert.equal(bug.description, 'first\n"other"')
  assert.equal(bug.assignee, s.me.id)
  assert.equal(sub.due, '2026-04-03')
  assert.equal(sub.estimate, 90)
  assert.deepEqual(sub.labels, ['First', 'Second'])
  assert.ok(after.projects[0].versions?.some((v) => v.name === 'June'))
  assert.deepEqual(search(after, 'component = API AND fixVersion = June AND source = ABC-3'), [sub])
  await write(after.revision, action, 400)
  assert.equal((await read()).revision, after.revision)
  const csv = (await post('csv', { revision: after.revision, ids: [sub.id, bug.id] })).data.csv
  const rows = csvRows(csv)
  assert.equal(rows.length, 3)
  assert.equal(rows[2][1], "'=formula")
  assert.equal(rows[2][2], bug.description)
  await post('csv', { revision: after.revision - 1, ids: [sub.id] }, '', 409)
})

test('CSV rejects unsafe or malformed rows and rolls back a failing batch including new versions', async (t) => {
  const { read, write } = await fixture(t)
  const s = await read()
  const check = (text: string) => previewCSV(text, s.projects[0], s)
  assert.throws(() => check('Issue key,Summary\nABC-1,"incomplete'))
  assert.throws(() => check('Issue key,Summary,Parent\nABC-1,Alpha,ABC-2\nABC-2,Beta,ABC-1'))
  assert.ok(check('Issue key,Summary,Security Level\nABC-1,Restricted,Staff').errors.length)
  const rows = check(
    'Issue key,Summary,Fix Version/s\nNEW-1,First,Test version\nNEW-2,Second,Next version',
  ).rows
  rows[1].parentKey = 'MISSING-1'
  await write(s.revision, { type: 'import', project: 'ORB', rows }, 400)
  assert.deepEqual(await read(), s)
})

test('transition rules apply to drag, update, atomic batches and agent previews, with typed fields and automation', async (t) => {
  const { read, post, write } = await fixture(t)
  const s = await read()
  const setup = config(s.projects[0])
  setup.columns.splice(2, 0, { name: 'Testing', limit: 2 })
  setup.sequential = true
  setup.checkDone = true
  setup.rules = [
    {
      name: 'Route for testing',
      enabled: true,
      event: 'Transition',
      to: 'Testing',
      kind: '',
      action: 'Add label',
      value: 'QA',
    },
  ]
  setup.fields = [{ id: 'f-risk', type: 'Number', name: 'Risk', required: false, options: [] }]
  await write(s.revision, { type: 'configure', project: 'ORB', config: setup })
  const run = async (a: Action, status = 200) => write((await read()).revision, a, status)
  const id = 'ORB-142'
  await run({ type: 'update', id, fields: { status: 'Done' } }, 400)
  await run({ type: 'move', id, status: 'Testing', before: null }, 400)
  await run({ type: 'update', id, fields: { custom: { 'f-risk': 'NaN' } } }, 400)
  await post('ask', { project: 'ORB', prompt: 'Move ORB-142 to Done' }, '', 400)
  await run(
    {
      type: 'batch',
      changes: [
        { type: 'update', id, fields: { title: 'Wrong' } },
        { type: 'update', id, fields: { status: 'Invalid' } },
      ],
    },
    400,
  )
  assert.notEqual((await read()).issues.find((i) => i.id === id)?.title, 'Wrong')
  await run({ type: 'move', id, status: 'In progress', before: null })
  await run({ type: 'update', id, fields: { status: 'Testing', custom: { 'f-risk': '8' } } })
  const after = await read()
  assert.deepEqual(
    search(after, 'status = Testing AND labels = QA AND Risk >= 6').map((i) => i.id),
    [id],
  )
  assert.ok(after.activity[0].changes?.includes('Automation · Route for testing'))
  await run({ type: 'configure', project: 'ORB', config: config(s.projects[0]) }, 400)
  await run({
    type: 'update',
    id,
    fields: { status: 'In review', checklist: [{ text: 'Verify', done: false }] },
  })
  await run({ type: 'move', id, status: 'Done', before: null }, 400)
  await run({ type: 'update', id, fields: { status: 'Done', checklist: [{ text: 'Verify', done: true }] } })
})

test('future sprint starts with the planned work, optional backlog return and historical observations', async (t) => {
  const { read, write } = await fixture(t)
  const s = await read(),
    project = 'ORB'
  const run = async (a: Action, status = 200) => write((await read()).revision, a, status)
  const details = { name: 'June', goal: 'Improve quality', start: isoDay(1), end: isoDay(15) }
  await run({ type: 'plan', project, details })
  const future = (await read()).projects[0].sprints.find((s) => s.planned)!
  await run({ type: 'update', id: 'ORB-142', fields: { sprint: future.id, points: 5 } })
  await run({ type: 'plan', project, details, planId: future.id, remove: true }, 400)
  await run({ type: 'sprint', project, finish: true, details, next: future.id, carryToBacklog: true })
  const next = await read()
  assert.equal(active(next.projects[0]).id, future.id)
  assert.equal(next.issues.find((i) => i.id === 'ORB-141')?.sprint, null)
  assert.equal(next.issues.find((i) => i.id === 'ORB-124')?.sprint, active(s.projects[0]).id)
  const current = active(next.projects[0])
  assert.equal(velocity(current, next.issues).committed, 5)
  await run({ type: 'update', id: 'ORB-142', fields: { points: 8, status: 'Done' } })
  const later = await read()
  assert.equal(velocity(current, later.issues).completed, 8)
  assert.equal(scopeAt(current, later.issues, current.started!).total, 5)
  assert.equal(burndown(current, later.issues).at(-1)?.remaining, 0)
})

test('private filters, epic descendants, configuration, imports, CSV and releases respect access', async (t) => {
  const { post, read } = await fixture(t, false)
  const owner = (await post('register', account)).cookie
  const invite = (await post('invite', {}, owner)).data.token
  const guest = (await post('register', { ...account, email: 'guest@example.test', name: 'Guest', invite }))
    .cookie
  const s = await read(owner)
  const project = s.projects[0].key
  const run = async (cookie: string, a: Action, status = 200) =>
    post('action', { revision: (await read(owner)).revision, action: a }, cookie, status)
  const filter = { type: 'filter' as const, name: 'Private', query: 'summary ~ "sensitive"' }
  await run(guest, filter)
  assert.equal((await read(owner)).filters?.length, 0)
  assert.equal((await read(guest)).filters?.length, 1)
  await run(guest, { ...filter, project }, 403)
  await run(owner, { ...filter, name: 'Team', project, query: 'status != Done' })
  assert.equal((await read(guest)).filters?.length, 2)
  assert.doesNotMatch(JSON.stringify((await read(owner)).filters), /sensitive/)
  const setup = config(s.projects[0])
  setup.rules = [
    {
      name: 'Assign guest',
      event: 'Created',
      kind: '',
      to: '',
      enabled: true,
      action: 'Assign to',
      value: (await read(guest)).me.id,
    },
  ]
  await run(guest, { type: 'configure', project, config: setup }, 403)
  await run(owner, { type: 'configure', project, config: setup })
  const fields = { ...issueDefaults(null), title: 'Internal work' }
  await run(guest, { type: 'import', project, rows: [{ key: 'IN-2', fields }] }, 403)
  await run(owner, { type: 'create', project, fields: { ...fields, kind: 'Epic', restrictedTo: [s.me.id] } })
  await run(owner, { type: 'create', project, fields: { ...fields, parent: 'PRJ-1' } })
  await run(owner, { type: 'create', project, fields: { ...fields, parent: 'PRJ-2' } })
  assert.equal((await read(owner)).issues[0].assignee, null)
  await run(owner, { type: 'create', project, fields: { ...fields, parent: 'PRJ-3' } }, 400)
  assert.equal((await read(guest)).issues.length, 0)
  await run(guest, { type: 'update', id: 'PRJ-3', fields: { priority: 'High' } }, 404)
  await post('csv', { ids: ['PRJ-3'], revision: (await read(owner)).revision }, guest, 403)
  const v = {
    type: 'version' as const,
    project,
    name: 'July',
    date: null,
    notes: '',
    released: true,
    create: true,
  }
  await run(guest, v, 403)
  await run(owner, v)
  await run(owner, { type: 'update', id: 'PRJ-2', fields: { version: 'July' } }, 400)
  await run(owner, { ...v, create: false, released: false })
  await run(owner, { type: 'update', id: 'PRJ-2', fields: { version: 'July' } })
  await run(owner, { type: 'access', project, access: { defaultRole: 'none', grants: {} } })
  assert.equal((await read(guest)).filters?.length, 1)
})
test('board defaults preserve the sprint and Kanban drops rank across active and backlog items', async (t) => {
  const { read, write } = await fixture(t)
  const start = await read()
  const p = start.projects[0]
  const ids = (s: Snapshot, kanban: boolean) =>
    s.issues.filter((i) => onBoard(s.projects[0], i, kanban) && i.status === 'To do').map((i) => i.id)
  const inSprint = ids(start, false)
  const all = ids(start, true)
  assert.ok(all.length > inSprint.length)
  await write(start.revision, {
    type: 'configure',
    project: p.key,
    config: { ...config(p), board: 'Kanban' },
  })
  const board = await read()
  assert.equal(board.projects[0].config?.board, 'Kanban')
  assert.deepEqual(ids(board, true), all)
  assert.deepEqual(ids(board, false), inSprint)
  const [id, ...rest] = all
  const drop = { type: 'move' as const, id, status: 'To do', kanban: true, before: null }
  await write(board.revision, drop)
  const after = await read()
  assert.deepEqual(ids(after, true), [...rest, id])
  assert.deepEqual(ids(after, false), [...inSprint.slice(1), id])
  assert.equal(after.issues.find((i) => i.id === id)?.sprint, active(p).id)
  await write(after.revision, { ...drop, before: all.at(-1)!, kanban: false }, 400)
  await write(after.revision, { ...drop, before: all.at(-1)! })
  assert.equal(ids(await read(), true).at(-2), id)
})

test('list ranks survive a reload, reject stale and cross-project drops, and transfer between sprint and backlog', async (t) => {
  const { read, write } = await fixture(t)
  const s = await read()
  const rank = { type: 'rank' as const, id: 'ORB-142', anchor: 'ORB-141', after: true }
  await write(s.revision, rank)
  await write(s.revision, rank, 409)
  const ordered = await read()
  const ids = ordered.issues.map((i) => i.id)
  assert.equal(ids.indexOf('ORB-142'), ids.indexOf('ORB-141') + 1)
  await write(ordered.revision, { ...rank, anchor: 'NVA-35' }, 400)
  await write(ordered.revision, { ...rank, sprint: null }, 400)
  assert.deepEqual(await read(), ordered)
  await write(ordered.revision, { ...rank, anchor: null, sprint: null })
  const moved = await read()
  assert.equal(moved.issues.find((i) => i.id === rank.id)?.sprint, null)
  await write(moved.revision, { ...rank, after: false, sprint: active(moved.projects[0]).id })
  assert.deepEqual(
    (await read()).issues.map((i) => i.id),
    s.issues.map((i) => i.id),
  )
})
test('supporting files are bound to their issue, download only, and removed with the issue', async (t) => {
  const { read, post, base } = await fixture(t, false)
  const owner = (await post('register', account)).cookie
  const invite = (await post('invite', {}, owner)).data.token
  const member = (
    await post('register', { ...account, name: 'Tester', email: 'tester@example.test', invite })
  ).cookie
  const s = await read(owner)
  const create = {
    type: 'create',
    project: 'PRJ',
    fields: { ...issueDefaults(null), title: 'Report', restrictedTo: [s.me.id] },
  }
  await post('action', { revision: s.revision, action: create }, owner)
  const rev = (await read(owner)).revision
  const upload = (name: string, text: string, revision = rev, cookie = owner) => {
    const body = new FormData()
    body.append('file', new File([text], name))
    return fetch(base + '/api/files?issue=PRJ-1&revision=' + revision, {
      method: 'POST',
      headers: { Cookie: cookie, 'X-BacklogBear': '1' },
      body,
    })
  }
  assert.equal((await upload('test.log', 'example', rev, member)).status, 404)
  assert.equal((await upload('report.pdf', 'not-a-pdf')).status, 400)
  assert.equal((await upload('report.html', 'test')).status, 400)
  assert.equal((await upload('report.txt', 'ok')).status, 200)
  assert.equal((await upload('report.txt', 'oops')).status, 409)
  assert.equal((await upload('trace.log', 'log', rev + 1)).status, 200)
  const row = (await read(owner)).issues[0]
  const files = row.files!
  assert.equal(files.length, 2)
  const get = (n: number, cookie: string) =>
    fetch(base + '/api/files/' + files[n].id, { headers: { Cookie: cookie } })
  assert.equal((await get(0, member)).status, 404)
  const file = await get(0, owner)
  assert.match(file.headers.get('content-disposition') ?? '', /^attachment/)
  assert.equal(file.headers.get('content-type'), 'application/octet-stream')
  assert.equal(await file.text(), 'ok')
  await post('files?issue=PRJ-1&revision=' + (rev + 2), { remove: files[0].id }, owner)
  assert.equal((await get(0, owner)).status, 404)
  await post('action', { revision: rev + 3, action: { type: 'delete', id: row.id } }, owner)
  assert.equal((await get(1, owner)).status, 404)
})

test('LiteLLM aliases and personal keys are scoped per request and stay out of messages, audit and workspace', async (t) => {
  const calls: { auth: string | undefined; body: string; path: string | undefined }[] = []
  const gateway = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    calls.push({ auth: req.headers.authorization, body, path: req.url })
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ answer: 'Ready.', changes: [] }) } }],
      }),
    )
  })
  const url = await listen(t, gateway)
  const env = {
    BACKLOGBEAR_AI_URL: url + '/v1',
    BACKLOGBEAR_AI_MODEL: 'standard',
    BACKLOGBEAR_AI_KEY: 'workspace-example',
    BACKLOGBEAR_AI_ALLOWED_MODELS: 'standard, private',
    BACKLOGBEAR_AI_PERSONAL_KEYS: 'true',
  }
  const { post, store, read } = await fixture(t, true, settings(env).model, env)
  const q = { project: 'ORB', prompt: 'Draft a test plan' }
  const state = await read()
  assert.deepEqual(state.models, ['standard', 'private'])
  assert.equal(state.personalKeyOrigin, url)
  await post('ask', { ...q, apiKey: 'member-example', keyOrigin: 'https://old.example.org' }, '', 409)
  await post('ask', { ...q, apiKey: 'member-example', keyOrigin: state.personalKeyOrigin, model: 'private' })
  await post('ask', q)
  assert.equal(calls[0].auth, 'Bearer member-example')
  assert.equal(calls[0].path, '/v1/chat/completions')
  assert.equal(JSON.parse(calls[0].body).model, 'private')
  assert.equal(calls[1].auth, 'Bearer workspace-example')
  assert.equal(JSON.parse(calls[1].body).model, 'standard')
  await post('ask', { ...q, model: 'unknown' }, '', 403)
  await post('ask', { ...q, apiKey: 'bad\nkey' }, '', 400)
  const locked = await fixture(t, true, settings({ ...env, BACKLOGBEAR_AI_PERSONAL_KEYS: 'false' }).model)
  await locked.post('ask', { ...q, apiKey: 'member-example' }, '', 403)
  assert.equal(calls.length, 2)
  const audit = await store.tx((tx) => verify(tx.q, store.key, true))
  assert.doesNotMatch(
    JSON.stringify([calls.map((c) => c.body), audit, state]),
    /workspace-example|member-example/,
  )
  assert.throws(() => settings({ ...env, BACKLOGBEAR_AIR_GAP: 'true' }), /isolated/)
  assert.throws(() => settings({ ...env, BACKLOGBEAR_AI_URL: 'http:\/\/gateway.example.test' }), /HTTPS/)
})

test('developer tokens are scoped, digest-only, expire, and respect membership and live issue visibility', async (t) => {
  const { post, read, base, store } = await fixture(t, false)
  const owner = (await post('register', account)).cookie
  const invite = (await post('invite', {}, owner)).data.token
  const member = (await post('register', { ...account, email: 'member@example.test', invite })).cookie
  const user = (await read(member)).me
  const change = async (action: Action) =>
    post('action', { action, revision: (await read(owner)).revision }, owner)
  const hidden = { ...issueDefaults(null), title: 'restricted', restrictedTo: [(await read(owner)).me.id] }
  await change({ type: 'create', project: 'PRJ', fields: hidden })
  await change({
    type: 'create',
    project: 'PRJ',
    fields: { ...issueDefaults(null), parent: 'PRJ-1', title: 'child' },
  })
  await change({ type: 'project', key: 'OUT', icon: 'orbit', name: 'Another project' })
  await change({ type: 'create', project: 'OUT', fields: { ...issueDefaults(null), title: 'Outside' } })
  const tokenRequest = { name: 'Local helper', project: 'PRJ' }
  const { token, record } = (await post('tokens', tokenRequest, member)).data
  assert.equal(record.scope, 'read')
  const tool = (name: string, body: unknown, credential = token) =>
    fetch(base + '/api/v1/tools/' + name, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + credential,
        'X-BacklogBear': '1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  assert.equal((await tool('get_project', {}, 'invalid')).status, 401)
  assert.equal((await tool('get_issue', { id: 'OUT-1' })).status, 404)
  assert.equal((await tool('get_issue', { id: 'PRJ-2' })).status, 404)
  assert.equal((await (await tool('search_issues', {})).json()).total, 0)
  assert.equal((await tool('create_issue', { title: 'Attempt', revision: 1 })).status, 403)
  await post('tokens/revoke', { id: record.id }, owner, 404)
  const all = await (await fetch(base + '/api/tokens', { headers: { Cookie: member } })).json()
  const storage = await store.tx(async (tx) => [
    await tx.q.rows('SELECT * FROM integration_tokens'),
    await verify(tx.q, store.key, true),
  ])
  assert.equal(all.length, 1)
  assert.ok(!JSON.stringify([storage, all, await read(owner)]).includes(token))
  const writable = (await post('tokens', { ...tokenRequest, scope: 'write' }, member)).data
  const access = async (r: 'none' | 'viewer') =>
    change({ type: 'access', project: 'PRJ', access: { defaultRole: r, grants: {} } })
  await access('viewer')
  await post('tokens', { ...tokenRequest, scope: 'write' }, member, 403)
  assert.equal((await tool('add_comment', { id: 'PRJ-1', text: 'Test' }, writable.token)).status, 403)
  await store.tx((tx) => tx.q.run('UPDATE integration_tokens SET expires=1 WHERE id=?', record.id))
  assert.equal((await tool('get_project', {})).status, 401)
  await access('none')
  assert.equal((await tool('get_project', {}, writable.token)).status, 403)
  await post('remove-member', { id: user.id }, owner)
  assert.equal((await tool('get_project', {}, writable.token)).status, 401)
  const disabled = await fixture(t, true, null, { BACKLOGBEAR_INTEGRATIONS: 'false' })
  await disabled.post('tokens', tokenRequest, '', 404)
  assert.equal((await fetch(disabled.base + '/api/v1/openapi.json')).status, 404)
  assert.equal(settings(guarded).policy.integrations, false)
})

test(
  'MCP stdio discovery, JQL, tool writes, stale revisions, project scope and revocation',
  { timeout: 25000 },
  async (t) => {
    const { base, post, read } = await fixture(t)
    const { token, record } = (await post('tokens', { name: 'MCP test', project: 'ORB', scope: 'write' }))
      .data
    const connect = async (write = false) => {
      const client = new Client({ name: 'backlogbear-tests', version: '1.0.0' })
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: ['--experimental-strip-types', 'server/mcp.ts'],
        env: write
          ? { BACKLOGBEAR_URL: base, BACKLOGBEAR_TOKEN: token, BACKLOGBEAR_MCP_WRITE: 'true' }
          : { JEERUH_URL: base, JEERUH_TOKEN: token },
      })
      t.after(() => client.close())
      await client.connect(transport)
      return client
    }
    const reader = await connect()
    const names = (await reader.listTools()).tools.map((t) => t.name)
    assert.deepEqual(names.sort(), ['get_issue', 'get_project', 'get_sprint', 'search_issues'])
    const client = await connect(true)
    const tools = await client.listTools()
    assert.equal(tools.tools.length, 7)
    const spec = await (await fetch(base + '/api/v1/openapi.json')).json()
    assert.deepEqual(Object.keys(spec.paths).sort(), tools.tools.map((t) => '/api/v1/tools/' + t.name).sort())
    const create = spec.paths['/api/v1/tools/create_issue'].post
    assert.deepEqual(create.requestBody.content['application/json'].schema.required.sort(), [
      'revision',
      'title',
    ])
    assert.ok((await client.listPrompts()).prompts.some((p) => p.name === 'sprint_checkin'))
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = await client.callTool({ name, arguments: args })
      const structuredContent = r.structuredContent
      if (!r.isError) assert.ok(structuredContent && typeof structuredContent === 'object')
      return { ...r, structuredContent: structuredContent as Record<string, unknown> | undefined }
    }
    const start = await call('get_project')
    assert.equal(start.structuredContent?.key, 'ORB', JSON.stringify(start))
    const sprint = await call('get_sprint')
    assert.equal(sprint.structuredContent?.total, 18)
    const search = await call('search_issues', { query: 'key = ORB-142' })
    assert.equal(search.structuredContent?.total, 1)
    assert.equal((await call('get_issue', { id: 'NVA-35' })).isError, true)
    const revision = start.structuredContent?.revision
    const created = await call('create_issue', { title: 'MCP example', revision })
    assert.ok(!created.isError, JSON.stringify(created))
    const id = created.structuredContent?.id
    assert.equal((await call('update_issue', { id, fields: { priority: 'Low' }, revision })).isError, true)
    const updated = await call('update_issue', {
      id,
      fields: { priority: 'High' },
      revision: created.structuredContent?.revision,
    })
    assert.ok(!updated.isError, JSON.stringify(updated))
    await call('add_comment', { id, text: 'Checked', revision: updated.structuredContent?.revision })
    const detail = await call('get_issue', { id, includeComments: true })
    assert.match(JSON.stringify(detail.structuredContent), /Checked/)
    assert.equal((await read()).issues[0].priority, 'High')
    assert.equal((await read()).issues[0].sprint, null)
    await post('tokens/revoke', { id: record.id })
    assert.equal((await call('get_project')).isError, true)
  },
)

test(
  'the standup example reads a project using a token file and the stdio adapter',
  { timeout: 20000 },
  async (t) => {
    const { post, base } = await fixture(t)
    const { token } = (await post('tokens', { name: 'Standup', project: 'ORB' })).data
    const dir = await mkdtemp(join(tmpdir(), 'backlogbear-test-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const path = join(dir, 'backlogbear.token')
    await writeFile(path, token + '\n', { mode: 0o600 })
    const { stdout, stderr } = await promisify(execFile)(process.execPath, ['examples/standup.mjs'], {
      env: { BACKLOGBEAR_URL: base, BACKLOGBEAR_TOKEN_FILE: path },
      timeout: 15000,
    })
    assert.match(stdout, /ORB · Sprint 24/)
    assert.match(stdout, /6\/18 issues/)
    assert.ok(!(stdout + stderr).includes(token))
  },
)

test('an encrypted legacy workspace, its owner password, live session and audit chain survive upgrade', async (t) => {
  const { firstWorkspace, passwordHash } = await import('../server/store.ts')
  const env = { BACKLOGBEAR_DATA_KEY: 'a'.repeat(64), BACKLOGBEAR_AUDIT_KEY: 'b'.repeat(64) }
  const { store, read, post, reload } = await fixture(t, false, null, env)
  const hash = await passwordHash(account.password)
  const token = await store.tx(async (tx) => {
    await tx.init(firstWorkspace(account.workspace, false))
    await tx.addUser({ name: account.name, id: 'first', admin: true }, account.email, hash)
    await tx.audit({ actor: 'first', action: 'workspace.create' })
    return tx.newSession('first', settings(env).policy)
  })
  await reload()
  const legacy = await read('vira=' + token)
  assert.equal(legacy.me.email, account.email)
  const { cookie } = await post('login', { email: account.email, password: account.password })
  await post(
    'action',
    {
      revision: legacy.revision,
      action: {
        type: 'create',
        project: 'PRJ',
        fields: { ...issueDefaults(null), title: 'New work after upgrade' },
      },
    },
    cookie,
  )
  const saved = await store.tx((tx) => tx.load())
  assert.equal(saved.data.issues[0].title, 'New work after upgrade')
  assert.ok((await store.tx((tx) => verify(tx.q, store.key, true))).count > 1)
  await reload()
  assert.equal((await read(cookie)).issues[0].id, 'PRJ-1')
})

if (process.env.BACKLOGBEAR_TEST_BINARY) {
  test('compact edits match the full state and always fall back on visibility or account changes', async (t) => {
    const { post, read } = await fixture(t)
    const before = await read()
    const change = { type: 'update', id: 'ORB-142', fields: { title: 'Change this one issue' } }
    const args = { revision: before.revision, action: change, deltaFor: before.me.id }
    const { data } = await post('action', args)
    assert.equal(data.issues, undefined)
    assert.equal(data.delta.id, change.id)
    const after = await read()
    assert.deepEqual(
      {
        ...before,
        activity: data.activity,
        me: data.me,
        revision: data.revision,
        issues: before.issues.map((i) => (i.id === change.id ? data.delta : i)),
      },
      after,
    )
    await post('action', args, '', 409)
    const other = await post('action', { ...args, revision: after.revision, deltaFor: 'different' })
    assert.deepEqual(other.data, await read())
    const restricted = await post('action', {
      ...args,
      revision: other.data.revision,
      action: { ...change, fields: { restrictedTo: [before.me.id] } },
    })
    assert.deepEqual(restricted.data, await read())
  })
}

if (process.env.BACKLOGBEAR_TEST_BINARY) {
  test('a newer database revision invalidates the parsed document before an edit', async (t) => {
    const { store, read, post } = await fixture(t)
    const before = await read()
    await store.tx(async (tx) => {
      const { data, revision } = await tx.load()
      data.name = 'External revision'
      await tx.save(data, revision)
    })
    const action = { type: 'update', id: 'ORB-142', fields: { title: 'Overlapping change' } }
    await post('action', { revision: before.revision, action, deltaFor: before.me.id }, '', 409)
    const after = await read()
    assert.equal(after.name, 'External revision')
    assert.equal(after.revision, before.revision + 1)
    assert.deepEqual(after.issues, before.issues)
  })
}
