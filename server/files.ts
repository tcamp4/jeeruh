import { randomUUID } from 'node:crypto'
import type { Tx } from './store.ts'
import type { User } from '../shared/model.ts'
import { isClosed } from '../shared/model.ts'
import { allowedIssue } from './permissions.ts'
import { Problem } from './problem.ts'

const max = 4 * 1024 * 1024
function validate(file: File, body: Buffer) {
  if (!body.length || body.length > max) throw new Problem('Choose a nonempty file up to 4 MiB.')
  if (
    !/^[^./\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069][^/\\:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]{0,118}\.[a-z]{2,4}$/i.test(
      file.name,
    )
  )
    throw new Problem('Use a short, plain filename.')
  const ext = file.name.split('.').at(-1)!.toLowerCase()
  const sig = body.subarray(0, 12).toString('hex')
  if (ext === 'png' && sig.startsWith('89504e470d0a1a0a')) return 'image/png'
  if (['jpg', 'jpeg'].includes(ext) && sig.startsWith('ffd8ff')) return 'image/jpeg'
  if (ext === 'webp' && /^52494646.{8}57454250$/.test(sig)) return 'image/webp'
  if (ext === 'pdf' && body.subarray(0, 5).toString() === '%PDF-' && body.subarray(-1024).includes('%%EOF'))
    return 'application/pdf'
  if (['txt', 'log'].includes(ext) && !body.includes(0)) {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(body)
      return 'text/plain'
    } catch {
      throw new Problem('Text files must use UTF-8.')
    }
  }
  throw new Problem('Choose a PDF, PNG, JPEG, WebP, text or log file with the correct extension.')
}
export async function parseFile(contentType: string, body: Buffer) {
  try {
    const form = await new Response(new Uint8Array(body), {
      headers: { 'Content-Type': contentType },
    }).formData()
    const file = form.get('file')
    if (file instanceof File && [...form.keys()].length === 1) return file
  } catch {
    throw new Problem('Invalid upload.')
  }
  throw new Problem('Choose one file.')
}
export async function changeFile(tx: Tx, me: User, issue: string, revision: number, input: string | File) {
  const current = await tx.load()
  if (current.revision !== revision)
    throw new Problem('The workspace changed. Review the latest version and try again.', 409)
  const { data } = current
  const row = allowedIssue(data, issue, me, true)
  const project = data.projects.find((p) => p.key === row.project)!
  if (isClosed(project, row.sprint)) throw new Problem('Closed sprint issues are read-only.')
  const files = (row.files ??= [])
  const id = typeof input === 'string' ? input : randomUUID()
  const action = typeof input === 'string' ? 'remove' : 'upload'
  if (typeof input === 'string') {
    const file = files.find((f) => f.id === id)
    if (!file) throw new Problem('File unavailable.', 404)
    if (!me.admin && file.author !== me.id)
      throw new Problem('Only the uploader or owner can remove this file.', 403)
    await tx.q.run('DELETE FROM images WHERE id=?', id)
    row.files = files.filter((f) => f.id !== id)
  } else {
    if (files.length >= 10) throw new Problem('An issue can have up to ten files plus a cover.')
    const bytes = Buffer.from(await input.arrayBuffer())
    const mime = validate(input, bytes)
    await tx.q.run('INSERT INTO images VALUES(?,?,?)', id, mime, tx.vault.seal(bytes, 'file:' + id))
    files.push({ id, name: input.name, size: bytes.length, author: me.id, time: Date.now() })
  }
  row.updated = Date.now()
  data.activity.unshift({
    actor: me.id,
    time: row.updated,
    title: row.title,
    issue,
    notified: row.watchers,
    recipient: row.assignee,
    message: action === 'remove' ? 'removed a file' : 'attached a file',
  })
  data.activity = data.activity.slice(0, 600)
  await tx.save(data, revision)
  await tx.audit({ actor: me.id, action: 'file.' + action, targets: [issue, id] })
}
export async function getFile(tx: Tx, me: User, id: string) {
  const { data } = await tx.load()
  const issue = data.issues.find((i) => i.files?.some((f) => f.id === id))
  if (!issue) throw new Problem('File unavailable.', 404)
  allowedIssue(data, issue.id, me)
  const file = issue.files!.find((f) => f.id === id)!
  const record = await tx.q.one('SELECT body FROM images WHERE id=?', id)
  if (!record) throw new Problem('File unavailable.', 404)
  await tx.audit({ actor: me.id, action: 'file.download', targets: [issue.id, id] })
  return { name: file.name, bytes: tx.vault.open(record.body as Uint8Array, 'file:' + id) }
}
