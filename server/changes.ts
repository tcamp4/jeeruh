import { command, apply, Problem } from './actions.ts'
import { authorize } from './permissions.ts'
import { observe } from './workflows.ts'
import type { Action, User } from '../shared/model.ts'
import type { Policy } from './security.ts'
import type { Tx } from './store.ts'

function targets(a: Action): string[] {
  if (a.type === 'batch') return a.changes.flatMap(targets)
  return 'id' in a ? [a.id] : 'project' in a && a.project ? [a.project] : 'key' in a ? [a.key] : []
}

// Browser and developer integrations use the same revision, access and workflow checks.
export async function commitAction(
  tx: Tx,
  me: User,
  policy: Policy,
  body: unknown,
  loaded?: Awaited<ReturnType<Tx['load']>>,
) {
  const { action, revision } = command.parse(body)
  const current = loaded ?? (await tx.load())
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
      for (const i of current.data.issues) if (i.sprint === p.sprints[0].id) observe(i, p.sprints[0].started)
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

  return { revision: revision + 1, ids }
}
