import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import assert from 'node:assert/strict'
import { TOTP, URI } from 'otpauth'
import { settings, verify } from '../server/security.ts'
import { protect } from '../server/privacy.ts'
import { appFor } from '../server/api.ts'
import { Store } from '../server/store.ts'
import type { Model } from '../server/agent.ts'
import { active, issueDefaults } from '../shared/model.ts'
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
  const store = new Store(':memory:', demo, config)
  t.after(() => store.db.close())
  const base = await listen(t, createServer(appFor(store, model, config.policy)))
  async function post(path: string, body: unknown, cookie = '', status = 200) {
    const response = await fetch(base + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vira': '1', Cookie: cookie },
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
  return { base, post, read, write, store }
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
      headers: { 'X-Vira': '1', 'Content-Type': 'image/png', Cookie: owner.cookie },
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
  VIRA_HARDENED: 'true',
  VIRA_SETUP_TOKEN: '1'.repeat(32),
  VIRA_DATA_KEY: '2'.repeat(64),
  VIRA_AUDIT_KEY: '3'.repeat(64),
}

test('hardened settings reject missing controls, cloud inference and unlisted models', () => {
  for (const vars of [
    { VIRA_DATA_KEY: '' },
    { VIRA_AUDIT_KEY: guarded.VIRA_DATA_KEY },
    { VIRA_SETUP_TOKEN: 'short' },
    { VIRA_IDLE_MINUTES: '31' },
    { VIRA_AI_PRIVACY: 'off' },
    {
      VIRA_AI_URL: 'https://external.test/v1',
      VIRA_AI_MODEL: 'approved',
      VIRA_AI_ALLOWED_MODELS: 'approved',
    },
    {
      VIRA_AI_URL: 'http://model:8080/v1',
      VIRA_AI_MODEL: 'not-approved',
      VIRA_AI_ALLOWED_MODELS: 'approved',
    },
  ])
    assert.throws(() => settings({ ...guarded, ...vars }))
  const { policy, model } = settings({
    ...guarded,
    VIRA_AI_URL: 'http://model:8080/v1',
    VIRA_AI_MODEL: 'approved',
    VIRA_AI_ALLOWED_MODELS: 'approved',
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
  const first = await post('register', { ...account, setupToken: guarded.VIRA_SETUP_TOKEN })
  assert.equal(first.cookie, '')
  const totp = URI.parse(first.data.enroll)
  assert.ok(totp instanceof TOTP)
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
  const { post, base, read } = await fixture(t, false, model)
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
    headers: { 'X-Vira': '1', 'Content-Type': 'image/png', Cookie: owner },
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
