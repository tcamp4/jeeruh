#!/usr/bin/env node
// Run on a trusted verification host. The optional checkpoint must come from
// an independent read-only archive, not from the export under examination.
import { readFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'

const [file, prior] = process.argv.slice(2)
const keyFile = process.env.BACKLOGBEAR_AUDIT_KEY_FILE || process.env.JEERUH_AUDIT_KEY_FILE || process.env.VIRA_AUDIT_KEY_FILE
if (!file || !keyFile) {
  console.error('Usage: BACKLOGBEAR_AUDIT_KEY_FILE=/path/to/key node scripts/verify-audit.mjs export.json [previous-checkpoint.json]')
  process.exit(2)
}
const key = readFileSync(keyFile, 'utf8').trim()
assert.match(key, /^[a-fA-F0-9]{64}$/, 'Expected a 32-byte hex key')
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const { records, count, head } = json(file)
assert.ok(Array.isArray(records) && records.length === count && count > 0, 'Expected a complete, nonempty export')
let previous = 'GENESIS'
for (const [index, row] of records.entries()) {
  const seq = index + 1
  assert.ok(Number(row.seq) === seq && row.previous === previous && typeof row.event === 'string', 'Broken chain at record ' + seq)
  previous = createHmac('sha256', Buffer.from(key, 'hex')).update(seq + '|' + previous + '|' + row.event).digest('hex')
  assert.ok(previous === row.signature, 'Invalid signature at record ' + seq)
}
assert.ok(previous === head, 'Incorrect final hash')
if (prior) {
  const saved = json(prior)
  assert.ok(Number.isSafeInteger(saved.count) && saved.count > 0 && saved.count <= count &&
    records[saved.count - 1].signature === saved.head, 'Export does not extend the trusted checkpoint')
}
console.log(JSON.stringify({ count, head }))
