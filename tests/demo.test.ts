import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDemo } from '../src/demo.ts'
import { active, issueDefaults } from '../shared/model.ts'
import type { Action, Snapshot } from '../shared/model.ts'

function tab() {
  const items = new Map([['unrelated', 'keep']])
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  }
}

type Demo = ReturnType<typeof createDemo>
const state = (demo: Demo) => demo('state') as Promise<Snapshot>
const edit = (demo: Demo, revision: number, action: Action) =>
  demo('action', { revision, action }) as Promise<Snapshot>

test('demo edits survive a reload but stay in one tab and reset only that workspace', async () => {
  const store = tab()
  const demo = createDemo(store)
  const initial = await state(demo)
  const moved = await edit(demo, initial.revision, {
    type: 'move',
    id: 'ORB-137',
    status: 'In review',
    before: 'ORB-133',
  })
  const status = (s: Snapshot) => s.issues.find((i) => i.id === 'ORB-137')?.status
  assert.equal(status(moved), 'In review')
  const reloaded = createDemo(store)
  assert.equal(status(await state(reloaded)), 'In review')
  assert.equal(status(await state(createDemo(tab()))), 'In progress')
  await reloaded('reset')
  assert.equal(status(await state(createDemo(store))), 'In progress')
  assert.equal(store.getItem('unrelated'), 'keep')
})

test('demo supports rich issues, comments and local exports without browser storage', async () => {
  const demo = createDemo()
  const { projects, revision } = await state(demo)
  const project = projects[0]
  const created = await edit(demo, revision, {
    type: 'create',
    project: project.key,
    fields: {
      ...issueDefaults(active(project).id),
      title: 'Check the new board',
      descriptionDoc: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'First step', marks: [{ type: 'bold' }] }] },
        ],
      },
    },
  })
  const issue = created.issues[0]
  assert.equal(issue.description, 'First step')
  const updated = await edit(demo, created.revision, { type: 'comment', id: issue.id, text: 'Checked' })
  assert.equal(updated.issues[0].comments[0].text, 'Checked')
  const output = await demo('csv', { revision: updated.revision, ids: [issue.id] })
  assert.ok(output && 'csv' in output && typeof output.csv === 'string')
  assert.match(output.csv, /Check the new board/)
})

test('failed batches, stale edits and storage errors leave the demo unchanged', async () => {
  const store = tab()
  const demo = createDemo(store)
  const initial = await state(demo)
  const update = { type: 'update', id: 'ORB-137', fields: { title: 'Unsaved' } } as const
  await assert.rejects(
    edit(demo, initial.revision, {
      type: 'batch',
      changes: [update, { type: 'update', id: 'ORB-137', fields: { blockedBy: ['ORB-137'] } }],
    }),
    /circular dependency/,
  )
  await assert.rejects(edit(demo, initial.revision - 1, update), /demo changed/)
  store.setItem = () => {
    throw new Error('full')
  }
  await assert.rejects(edit(demo, initial.revision, update), /out of storage/)
  assert.deepEqual(await state(demo), initial)
})

test('public demo denies agent, model, account, upload and integration requests', async () => {
  const demo = createDemo()
  const before = await state(demo)
  assert.equal(before.model, null)
  assert.deepEqual(before.models, [])
  assert.equal(before.personalKeyOrigin, null)
  assert.equal(before.security.integrations, false)
  for (const path of [
    'ask',
    'ask?model=test',
    'chat/completions',
    'tokens',
    'invite',
    'register',
    'files',
    'images',
    'audit',
    'unknown',
  ]) {
    await assert.rejects(demo(path, { project: 'ORB', prompt: 'Give me a sprint brief' }), { status: 403 })
  }
  assert.deepEqual(await state(demo), before)
})
