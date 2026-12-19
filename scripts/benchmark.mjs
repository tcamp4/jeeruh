// Compare the same title edit through both HTTP servers against disposable
// SQLite databases. Measures receipt of the response and decoding separately.
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Store } from '../server/store.ts'
import { appFor } from '../server/api.ts'
import { settings } from '../server/security.ts'
import { startNative } from '../tests/native.ts'

const target = resolve(process.env.CARGO_TARGET_DIR || 'backend/target')
const binary = resolve(target, 'release', process.platform === 'win32' ? 'backlogbear.exe' : 'backlogbear')
const median = (xs) => Number(xs.toSorted((a, b) => a - b)[xs.length >> 1].toFixed(2))
const results = []
async function run(size, server) {
  const cfg = settings({})
  const dir = await mkdtemp(join(tmpdir(), 'bb-bench-'))
  const file = join(dir, 'synthetic.sqlite')
  const store = new Store(file, true, cfg)
  let stop
  try {
    await store.tx(async (tx) => {
      const { data, revision } = await tx.load()
      const project = data.projects.find((p) => p.key === 'ORB')
      const seed = data.issues.find((i) => i.id === 'ORB-142')
      while (data.issues.length < size) {
        const n = ++project.sequence
        data.issues.push({
          ...seed,
          id: 'ORB-' + n,
          title: 'Example backlog work item ' + n,
          sprint: null,
          blockedBy: [],
          comments: [],
          watchers: [],
          links: [],
        })
      }
      await tx.save(data, revision)
    })
    let url
    if (server === 'Node') {
      const http = createServer(appFor(store, null, cfg.policy))
      http.listen(0, '127.0.0.1')
      await once(http, 'listening')
      url = 'http://127.0.0.1:' + http.address().port
      stop = () => {
        http.closeAllConnections()
        http.close()
      }
    } else {
      const native = await startNative(binary, dir, file, true, null, {})
      url = native.url
      stop = native.stop
    }
    const reads = [],
      edits = [],
      parse = [],
      bytes = []
    for (let round = -3; round < 11; round++) {
      const start = performance.now()
      const get = await fetch(url + '/api/state')
      const state = await get.arrayBuffer()
      const read = performance.now() - start
      assert.equal(get.status, 200)
      const { issues, revision, me } = JSON.parse(Buffer.from(state).toString())
      assert.equal(issues.length, size)
      const title = 'Test edit number ' + (round + 100)
      const compact = server === 'Rust compact'
      const opts = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BacklogBear': '1' },
        body: JSON.stringify({
          revision,
          deltaFor: compact ? me.id : undefined,
          action: { type: 'update', id: 'ORB-142', fields: { title } },
        }),
      }
      const t = performance.now()
      const edit = await fetch(url + '/api/action', opts)
      const buf = await edit.arrayBuffer()
      const end = performance.now()
      const result = JSON.parse(Buffer.from(buf).toString())
      const decoded = performance.now()
      assert.equal(edit.status, 200, JSON.stringify(result.error))
      assert.equal(result.revision, revision + 1)
      assert.equal((compact ? result.delta : result.issues.find((i) => i.id === 'ORB-142')).title, title)
      if (round >= 0) {
        reads.push(read)
        edits.push(end - t)
        parse.push(decoded - end)
        bytes.push(buf.byteLength)
      }
    }
    const row = {
      size,
      server,
      readMs: median(reads),
      editMs: median(edits),
      parseMs: median(parse),
      responseBytes: median(bytes),
    }
    results.push(row)
    console.log(JSON.stringify(row))
  } finally {
    await stop?.()
    await store.db.close()
    await rm(dir, { recursive: true, force: true })
  }
}

console.log(
  'Local HTTP, single client, file-backed SQLite, 3 warmups and 11 measured samples per case. Byte counts are after decompression.',
)
for (const size of [100, 1000, 5000, 10000]) {
  for (const server of ['Node', 'Rust', 'Rust compact']) await run(size, server)
}
console.table(results)
