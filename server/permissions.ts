import type { Action, Issue, Member, Project, Role, Workspace } from '../shared/model.ts'
import { Problem } from './problem.ts'
import { isClosed } from '../shared/model.ts'

export function role(p: Project | undefined, me: Member): Role {
  if (!p) return 'none'
  if (me.admin) return 'editor'
  return p.access?.grants[me.id] ?? p.access?.defaultRole ?? 'editor'
}
export function canSee(project: Project | undefined, issue: Issue, person: Member) {
  return (
    role(project, person) !== 'none' &&
    (person.admin || !issue.restrictedTo || issue.restrictedTo.includes(person.id))
  )
}
// All ancestors must be visible. The supported hierarchy is epic, issue, subtask.
export function familyVisible(
  project: Project | undefined,
  issue: Issue,
  person: Member,
  graph: Map<string, Issue>,
) {
  let row: Issue | undefined = issue
  for (let level = 0; level < 3 && row; level++) {
    if (row.project !== project?.key || !canSee(project, row, person)) return false
    if (!row.parent) return true
    row = graph.get(row.parent)
  }
  return false
}
export function visible(data: Workspace, me: Member): Workspace {
  const projects = data.projects
    .filter((p) => role(p, me) !== 'none')
    .map((p) => ({ ...p, role: role(p, me), access: me.admin ? p.access : undefined }))
  const byKey = new Map(data.projects.map((p) => [p.key, p]))
  const graph = new Map(data.issues.map((i) => [i.id, i]))
  const issues = data.issues.filter((i) => familyVisible(byKey.get(i.project), i, me, graph))
  const ids = new Set(issues.map((i) => i.id))
  return {
    name: data.name,
    filters: data.filters?.filter((f) =>
      f.project ? projects.some((p) => p.key === f.project) : f.owner === me.id,
    ),
    projects,
    issues: issues.map((i) => ({
      ...i,
      links: i.links?.filter((l) => ids.has(l.id)),
      watchers: i.watchers?.filter((uid) => uid === me.id),
      restrictedTo: me.admin ? i.restrictedTo : undefined,
      blockedBy: i.blockedBy.filter((id) => ids.has(id)),
    })),
    activity: data.activity
      .filter((a) => me.admin || ids.has(a.issue))
      .map((a) => ({ ...a, notified: a.notified?.filter((uid) => uid === me.id) })),
  }
}
export function requireOwner(me: Member) {
  if (!me.admin) throw new Problem('Owner access required.', 403)
}
export function allowedIssue(data: Workspace, id: string, me: Member, write = false) {
  const issue = data.issues.find((i) => i.id === id)
  const project = data.projects.find((p) => p.key === issue?.project)
  if (!issue || !canSee(project, issue, me)) throw new Problem('Issue unavailable.', 404)
  if (issue.parent && !familyVisible(project, issue, me, new Map(data.issues.map((i) => [i.id, i]))))
    throw new Problem('Issue unavailable.', 404)
  if (write && role(project, me) !== 'editor') throw new Problem('Read-only project.', 403)
  return issue
}
// Authorize against the original document, even for bulk or model-proposed changes.
export function authorize(data: Workspace, action: Action, me: Member, members: Member[]) {
  if (action.type === 'batch') {
    for (const item of action.changes) authorize(data, item, me, members)
    return
  }
  if (action.type === 'filter' && action.project) requireOwner(me)
  if (
    [
      'configure',
      'import',
      'version',
      'plan',
      'project',
      'sprint',
      'rename',
      'renameProject',
      'delete',
      'access',
    ].includes(action.type)
  )
    requireOwner(me)
  const issue = 'id' in action ? allowedIssue(data, action.id, me, true) : undefined
  if (action.type === 'rank') {
    if (action.anchor) allowedIssue(data, action.anchor, me, true)
    if (action.sprint !== undefined && action.sprint !== issue?.sprint)
      authorize(data, { type: 'update', id: action.id, fields: { sprint: action.sprint } }, me, members)
  }
  if (action.type === 'move' && action.before) allowedIssue(data, action.before, me, true)
  if (action.type !== 'create' && action.type !== 'update') return
  const project = data.projects.find(
    (p) => p.key === (action.type === 'create' ? action.project : issue?.project),
  )
  if (role(project, me) !== 'editor') throw new Problem('No write access.', 403)
  const f = action.fields
  const parentId = f.parent ?? issue?.parent
  const parent = parentId ? allowedIssue(data, parentId, me) : undefined
  if (parent && action.type === 'create' && project && isClosed(project, parent.sprint))
    throw new Problem('Cannot add a subtask in a closed sprint.')
  if (f.links) {
    f.links.forEach((link) => allowedIssue(data, link.id, me))
    if (issue && !me.admin) {
      const shown = new Set(visible(data, me).issues.map((i) => i.id))
      f.links.push(...(issue.links ?? []).filter((link) => !shown.has(link.id)))
    }
  }
  if (f.restrictedTo) {
    requireOwner(me)
    if (f.restrictedTo.some((uid) => !members.some((m) => m.id === uid && role(project, m) !== 'none')))
      throw new Problem('Share only with members of this project.')
  }
  const access =
    f.restrictedTo === undefined ? issue?.restrictedTo : f.restrictedTo.length ? f.restrictedTo : undefined
  const assignee = f.assignee === undefined ? issue?.assignee : f.assignee
  if (
    assignee &&
    !members.some(
      (m) =>
        m.id === assignee &&
        (!parent || familyVisible(project, parent, m, new Map(data.issues.map((i) => [i.id, i])))) &&
        role(project, m) !== 'none' &&
        (m.admin || !access || access.includes(m.id)),
    )
  )
    throw new Problem('Choose an assignee who can view this issue.')
  if (f.blockedBy) {
    f.blockedBy.forEach((id) => allowedIssue(data, id, me))
    if (issue && !me.admin) {
      const shown = new Set(visible(data, me).issues.map((i) => i.id))
      f.blockedBy.push(...issue.blockedBy.filter((id) => !shown.has(id)))
    }
  }
}
