import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { plainText, richDoc } from './rich.ts'
import {
  active,
  onBoard,
  duration,
  icons,
  kinds,
  priorities,
  isClosed,
  config,
  roles,
} from '../shared/model.ts'
import type { Action, Issue, Member, User, Workspace } from '../shared/model.ts'
import {
  configuration,
  statusName,
  fieldId,
  configure,
  validateFields,
  automate,
  observe,
} from './workflows.ts'
import { familyVisible } from './permissions.ts'
import { newProject } from './seed.ts'

import { Problem } from './problem.ts'
export { Problem } from './problem.ts'
export const label = z.string().trim().min(1).max(60)
const key = z
  .string()
  .regex(/^[A-Z][A-Z0-9]{1,7}$/, 'Use 2–8 uppercase letters or digits, starting with a letter.')
const id = z.string().min(1).max(50)
const date = z.iso.date()
const details = z
  .object({ name: label, start: date, end: date, goal: z.string().trim().max(240).optional() })
  .refine((s) => s.start <= s.end, 'Sprint must end on or after its start.')
export const fields = z.strictObject({
  component: z.string().trim().max(60).optional(),
  version: z.string().trim().max(60).optional(),
  custom: z.record(fieldId, z.string().trim().max(300)).optional(),
  restrictedTo: z.array(id).max(500).optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(12000),
  descriptionDoc: richDoc(12000).optional(),
  parent: id.optional(),
  links: z
    .array(z.strictObject({ id, type: z.enum(['relates', 'duplicates']) }))
    .max(40)
    .optional(),
  estimate: z.number().int().min(0).max(60000).optional(),
  status: statusName,
  kind: z.enum(kinds),
  priority: z.enum(priorities),
  labels: z.array(z.string().trim().min(1).max(24)).max(5),
  sprint: id.nullable(),
  assignee: id.nullable(),
  points: z.number().int().min(0).max(100),
  due: date.nullable(),
  blockedBy: z.array(id).max(40),
  checklist: z.array(z.object({ text: z.string().trim().min(1).max(300), done: z.boolean() })).max(100),
})
export const create = z.object({ type: z.literal('create'), project: key, fields })
const update = z.object({ type: z.literal('update'), id, fields: fields.partial() })
export const proposals = z.array(z.discriminatedUnion('type', [create, update])).max(20)
export const command = z.object({
  revision: z.number().int().nonnegative(),
  action: z.discriminatedUnion('type', [
    z.object({
      type: z.literal('access'),
      project: key,
      access: z.object({ defaultRole: z.enum(roles), grants: z.record(id, z.enum(roles)) }),
    }),
    z.object({ type: z.literal('configure'), project: key, config: configuration }),
    z.object({
      type: z.literal('plan'),
      project: key,
      details,
      planId: id.optional(),
      remove: z.boolean().optional(),
    }),
    z.object({
      type: z.literal('version'),
      project: key,
      name: label,
      date: date.nullable(),
      notes: z.string().trim().max(2000),
      released: z.boolean(),
      create: z.boolean(),
    }),
    z.object({
      type: z.literal('filter'),
      name: label,
      query: z.string().trim().max(1500),
      project: key.optional(),
      remove: z.boolean().optional(),
    }),
    z.object({
      type: z.literal('import'),
      project: key,
      rows: z
        .array(
          z.strictObject({
            key: z.string().regex(/^[A-Z][A-Z0-9_]{0,30}-\d{1,12}$/),
            parentKey: id.optional(),
            fields,
          }),
        )
        .min(1)
        .max(500),
    }),
    create,
    update,
    z.object({
      type: z.literal('batch'),
      changes: z
        .array(z.discriminatedUnion('type', [create, update]))
        .min(1)
        .max(100),
    }),
    z.object({ type: z.literal('delete'), id }),
    z.object({
      type: z.literal('rank'),
      id,
      anchor: id.nullable(),
      after: z.boolean(),
      sprint: id.nullable().optional(),
    }),
    z.object({
      type: z.literal('move'),
      id,
      status: statusName,
      before: id.nullable(),
      kanban: z.boolean().optional(),
    }),
    z.object({
      type: z.literal('comment'),
      id,
      text: z.string().trim().min(1).max(4000),
      doc: richDoc(4000).optional(),
    }),
    z.object({
      type: z.literal('editComment'),
      id,
      index: z.number().int().min(0),
      text: z.string().trim().min(1).max(4000),
      doc: richDoc(4000).optional(),
    }),
    z.object({ type: z.literal('removeComment'), id, index: z.number().int().min(0) }),
    z.object({ type: z.literal('watch'), id, enabled: z.boolean() }),
    z.object({
      type: z.literal('logWork'),
      id,
      minutes: z.number().int().min(1).max(1440),
      note: z.string().trim().max(500),
    }),
    z.object({ type: z.literal('removeWork'), id, entry: id }),
    z.object({ type: z.literal('project'), key, name: label, icon: z.enum(icons) }),
    z.object({ type: z.literal('renameProject'), project: key, name: label, icon: z.enum(icons) }),
    z.object({
      type: z.literal('sprint'),
      project: key,
      details,
      finish: z.boolean(),
      next: id.optional(),
      carryToBacklog: z.boolean().optional(),
    }),
    z.object({ type: z.literal('rename'), name: label }),
  ]),
})

function projectByKey(workspace: Workspace, key: string) {
  const project = workspace.projects.find((p) => p.key === key)
  if (!project) throw new Problem('Project not found.', 404)
  return project
}

function validateIssue(issue: Issue, workspace: Workspace, members: Member[], previous?: Issue) {
  const project = projectByKey(workspace, issue.project)
  if (isClosed(project, issue.sprint)) throw new Problem('Choose an open sprint or the backlog.')
  if (issue.assignee && !members.some((m) => m.id === issue.assignee)) throw new Problem('Unknown assignee.')
  if (!issue.estimate) delete issue.estimate
  issue.labels = [...new Set(issue.labels)]
  issue.blockedBy = [...new Set(issue.blockedBy)]
  const graph = new Map(workspace.issues.filter((i) => i.project === issue.project).map((i) => [i.id, i]))
  if (issue.descriptionDoc) issue.description = plainText(issue.descriptionDoc)
  if (issue.parent) {
    const parent = graph.get(issue.parent)
    if (
      !parent ||
      (parent.parent && graph.get(parent.parent)?.kind !== 'Epic') ||
      parent.id === issue.id ||
      issue.kind === 'Epic'
    )
      throw new Problem('Use an epic, a top-level issue or a direct child of an epic as the parent.')
    if (!previous && isClosed(project, parent.sprint))
      throw new Problem('Cannot add work to a closed sprint issue.')
  }
  if (
    previous?.kind === 'Epic' &&
    issue.kind !== 'Epic' &&
    [...graph.values()].some((i) => i.parent === issue.id)
  )
    throw new Problem('Keep the epic type while it has children.')
  validateFields(project, issue, graph, previous)
  if (issue.assignee && (!previous || issue.assignee !== previous.assignee)) {
    const assigned = members.find((m) => m.id === issue.assignee)
    if (!assigned || !familyVisible(project, issue, assigned, graph))
      throw new Problem('Choose an assignee who can see this work.')
  }
  const linked = new Set<string>()
  for (const link of issue.links ?? []) {
    const other = graph.get(link.id)
    if (!other || other.id === issue.id || linked.has(link.id) || other.links?.some((l) => l.id === issue.id))
      throw new Problem('Choose a different, unlinked issue in this project.')
    linked.add(link.id)
  }
  const seen = new Set(issue.blockedBy)
  for (const id of seen) {
    if (id === issue.id) throw new Problem('This would create a circular dependency.')
    const dependency = graph.get(id)
    if (!dependency) throw new Problem('Blockers must belong to the same project.')
    dependency.blockedBy.forEach((child) => seen.add(child))
  }
}

// Callers work on a freshly decoded snapshot and commit only after the whole action succeeds.
export function apply(workspace: Workspace, action: Action, me: User, members: Member[]) {
  function record(
    issue: Issue,
    message: string,
    recipient = issue.assignee,
    changes?: string[],
    mentions: string[] = [],
  ) {
    issue.updated = Date.now()
    workspace.activity.unshift({
      issue: issue.id,
      title: issue.title,
      actor: me.id,
      time: issue.updated,
      message,
      recipient,
      changes,
      notified: [...new Set([...(issue.watchers ?? []), ...mentions])],
    })
    workspace.activity = workspace.activity.slice(0, 600)
  }
  switch (action.type) {
    case 'filter': {
      if (action.project) {
        if (!me.admin) throw new Problem('Owner access required.', 403)
        projectByKey(workspace, action.project)
      }
      const filters = workspace.filters ?? []
      const rest = filters.filter(
        (f) => f.owner !== me.id || f.name !== action.name || f.project !== action.project,
      )
      if (!action.remove) {
        if (rest.filter((f) => f.owner === me.id).length >= 100)
          throw new Problem('Remove an existing saved filter first.')
        rest.push({ owner: me.id, name: action.name, query: action.query, project: action.project })
      }
      workspace.filters = rest
      return
    }
    case 'configure':
      configure(workspace, projectByKey(workspace, action.project), action.config, members)
      return
    case 'version': {
      const project = projectByKey(workspace, action.project)
      const versions = (project.versions ??= [])
      const index = versions.findIndex((v) => v.name.toLowerCase() === action.name.toLowerCase())
      if (action.create && index >= 0) throw new Problem('This version already exists.')
      if (!action.create && (index < 0 || versions[index].name !== action.name))
        throw new Problem('Unknown version.')
      const version = {
        name: action.name,
        date: action.date,
        notes: action.notes,
        released: action.released ? (versions[index]?.released ?? Date.now()) : undefined,
      }
      if (index < 0) versions.unshift(version)
      else versions[index] = version
      return
    }
    case 'plan': {
      const p = projectByKey(workspace, action.project)
      const future = p.sprints.find((s) => s.id === action.planId && s.planned)
      if (action.planId && !future) throw new Problem('Select a future sprint.')
      if (action.remove) {
        if (!future || workspace.issues.some((i) => i.sprint === future.id))
          throw new Problem('Move issues out before deleting a planned sprint.')
        p.sprints = p.sprints.filter((s) => s.id !== future.id)
      } else if (future) Object.assign(future, action.details)
      else p.sprints.push({ ...action.details, id: randomUUID(), planned: true })
      return
    }
    case 'import': {
      const project = projectByKey(workspace, action.project)
      const imported = new Map(
        workspace.issues
          .filter((i) => i.project === project.key && i.sourceKey)
          .map((i) => [i.sourceKey!, i.id]),
      )
      const settings = (project.config ??= config(project))
      const versions = (project.versions ??= [])
      for (const row of action.rows) {
        if (imported.has(row.key)) throw new Problem('Already imported ' + row.key + '.')
        if (
          row.fields.parent ||
          row.fields.restrictedTo ||
          row.fields.blockedBy.length ||
          row.fields.links?.length ||
          row.fields.sprint
        )
          throw new Problem('Import to the backlog using source parent keys.')
        const parent = row.parentKey ? imported.get(row.parentKey) : undefined
        if (row.parentKey && !parent) throw new Problem('Import the parent of ' + row.key + ' first.')
        if (row.fields.component && !settings.components.includes(row.fields.component)) {
          if (
            settings.components.length >= 100 ||
            settings.components.some((c) => c.toLowerCase() === row.fields.component?.toLowerCase())
          )
            throw new Problem('Check components on ' + row.key + '.')
          settings.components.push(row.fields.component)
        }
        if (row.fields.version && !versions.some((v) => v.name === row.fields.version)) {
          if (versions.some((v) => v.name.toLowerCase() === row.fields.version?.toLowerCase()))
            throw new Problem('Check release name on ' + row.key + '.')
          versions.push({ name: row.fields.version, date: null, notes: '' })
        }
        try {
          apply(
            workspace,
            { type: 'create', project: project.key, fields: { ...row.fields, parent } },
            me,
            members,
          )
        } catch (e) {
          if (e instanceof Problem) throw new Problem(row.key + ' · ' + e.message)
          throw e
        }
        const created = workspace.issues[0]
        created.sourceKey = row.key
        imported.set(row.key, created.id)
      }
      return
    }
    case 'access': {
      if (!me.admin) throw new Problem('Owner access required.', 403)
      const project = projectByKey(workspace, action.project)
      if (Object.keys(action.access.grants).some((id) => !members.some((m) => m.id === id)))
        throw new Problem('Unknown team member')
      project.access = action.access
      return
    }
    case 'batch':
      for (const change of action.changes) apply(workspace, change, me, members)
      return
    case 'rename':
      if (!me.admin) throw new Problem('Only the workspace owner can rename the workspace.', 403)
      workspace.name = action.name
      return
    case 'project':
      if (workspace.projects.some((p) => p.key === action.key))
        throw new Problem('This project key is already taken.')
      workspace.projects.push(newProject(action.key, action.name, action.icon))
      return
    case 'renameProject': {
      const project = projectByKey(workspace, action.project)
      project.name = action.name
      project.icon = action.icon
      return
    }
    case 'sprint': {
      const project = projectByKey(workspace, action.project)
      const current = active(project)
      if (action.finish) {
        current.closed = Date.now()
        const planned = project.sprints.find((s) => s.id === action.next && s.planned)
        if (action.next && !planned) throw new Problem('Planned sprint not found.')
        const next = { id: planned?.id ?? randomUUID(), ...action.details, started: current.closed }
        project.sprints = [next, ...project.sprints.filter((s) => s !== planned)]
        for (const issue of workspace.issues) {
          if (issue.sprint === current.id && issue.status !== 'Done') {
            observe(issue, current.closed - 1)
            issue.sprint = action.carryToBacklog ? null : next.id
            record(
              issue,
              action.carryToBacklog
                ? 'returned this issue to the backlog'
                : 'carried this issue into ' + next.name,
            )
            observe(issue, current.closed)
          } else if (issue.sprint === next.id || issue.sprint === current.id) observe(issue, current.closed)
        }
      } else Object.assign(current, action.details)
      return
    }
    case 'create': {
      const project = projectByKey(workspace, action.project)
      const issue: Issue = {
        ...action.fields,
        project: project.key,
        id: project.key + '-' + ++project.sequence,
        author: me.id,
        comments: [],
        created: Date.now(),
        updated: Date.now(),
      }
      if (issue.restrictedTo?.length === 0) delete issue.restrictedTo
      const rules = automate(workspace, project, issue, members)
      validateIssue(issue, workspace, members)
      observe(issue)
      workspace.issues.unshift(issue)
      record(issue, 'created this issue', issue.assignee, rules.length ? rules : undefined)
      return
    }
  }

  const issue = workspace.issues.find((i) => i.id === action.id)
  if (!issue) throw new Problem('Issue not found.', 404)
  if (action.type === 'watch') {
    const others = (issue.watchers ?? []).filter((uid) => uid !== me.id)
    issue.watchers = action.enabled ? [...others, me.id] : others
    return
  }
  if (action.type === 'comment' || action.type === 'editComment' || action.type === 'removeComment') {
    if (action.type !== 'comment') {
      const prev = issue.comments[action.index]
      if (!prev) throw new Problem('Comment unavailable.', 404)
      if (prev.author !== me.id && !(me.admin && action.type === 'removeComment'))
        throw new Problem('You cannot change this comment.', 403)
      if (action.type === 'removeComment') {
        issue.comments.splice(action.index, 1)
        record(issue, 'removed a comment')
        return
      }
    }
    const text = action.doc ? plainText(action.doc).trim() : action.text
    if (!text) throw new Problem('Enter a comment.')
    if (action.type === 'comment')
      issue.comments.push({ author: me.id, text, doc: action.doc, time: Date.now() })
    else
      issue.comments[action.index] = {
        ...issue.comments[action.index],
        text,
        doc: action.doc,
        edited: Date.now(),
      }
    const mentions = members.filter((m) => text.includes('@' + m.name)).map((m) => m.id)
    record(
      issue,
      action.type === 'comment' ? 'commented on this issue' : 'edited a comment',
      issue.assignee === me.id ? issue.author : (issue.assignee ?? issue.author),
      undefined,
      mentions,
    )
    return
  }
  const project = projectByKey(workspace, issue.project)
  if (isClosed(project, issue.sprint)) {
    throw new Problem('Closed sprint issues are read-only.')
  }
  switch (action.type) {
    case 'logWork':
      issue.worklog ??= []
      issue.worklog.unshift({
        id: randomUUID(),
        time: Date.now(),
        author: me.id,
        minutes: action.minutes,
        note: action.note,
      })
      record(issue, 'logged ' + duration(action.minutes))
      return
    case 'removeWork': {
      const entry = issue.worklog?.find((w) => w.id === action.entry)
      if (!entry || (!me.admin && entry.author !== me.id))
        throw new Problem('You cannot remove this work entry.', 403)
      issue.worklog = issue.worklog!.filter((w) => w.id !== action.entry)
      record(issue, 'removed a ' + duration(entry.minutes) + ' work entry')
      return
    }
    case 'delete':
      if (workspace.issues.some((i) => i.parent === issue.id))
        throw new Problem('Delete the subtasks before deleting this issue.')
      for (const other of workspace.issues)
        if (other.links) other.links = other.links.filter((l) => l.id !== issue.id)
      workspace.issues = workspace.issues.filter((i) => i.id !== issue.id)
      for (const other of workspace.issues) other.blockedBy = other.blockedBy.filter((id) => id !== issue.id)
      record(issue, 'deleted this issue')
      break
    case 'update': {
      observe(issue)
      const previous = { ...issue }
      if (action.fields.parent !== undefined && action.fields.parent !== issue.parent)
        throw new Problem('Choose a parent when creating a subtask.')
      if (
        action.fields.description !== undefined &&
        !action.fields.descriptionDoc &&
        action.fields.description !== issue.description
      )
        delete issue.descriptionDoc
      Object.assign(issue, action.fields)
      if (action.fields.restrictedTo?.length === 0) delete issue.restrictedTo
      const changes = automate(workspace, project, issue, members, previous)
      validateIssue(issue, workspace, members, previous)
      observe(issue)
      const changed = (key: keyof Issue) => JSON.stringify(issue[key]) !== JSON.stringify(previous[key])
      const person = (uid: string | null) => members.find((m) => m.id === uid)?.name ?? 'Unassigned'
      if (changed('assignee'))
        changes.push('Assignee · ' + person(previous.assignee) + ' → ' + person(issue.assignee))
      for (const key of ['status', 'priority', 'kind', 'points', 'due'] as const) {
        if (changed(key))
          changes.push(
            { status: 'Status', priority: 'Priority', kind: 'Type', points: 'Points', due: 'Due date' }[key] +
              ' · ' +
              (previous[key] ?? 'None') +
              ' → ' +
              (issue[key] ?? 'None'),
          )
      }
      if (changed('estimate'))
        changes.push('Estimate · ' + duration(previous.estimate ?? 0) + ' → ' + duration(issue.estimate ?? 0))
      if (changed('description') || changed('descriptionDoc')) changes.push('Description updated')
      for (const [key, label] of Object.entries({
        title: 'Summary',
        labels: 'Labels',
        checklist: 'Checklist',
        blockedBy: 'Dependencies',
        links: 'Links',
        restrictedTo: 'Visibility',
        sprint: 'Sprint',
        component: 'Component',
        version: 'Fix version',
        custom: 'Custom fields',
      }))
        if (changed(key as keyof Issue)) changes.push(label + ' updated')
      const message =
        previous.status !== issue.status
          ? 'moved this issue to ' + issue.status
          : previous.assignee !== issue.assignee
            ? 'changed the assignee'
            : previous.sprint !== issue.sprint
              ? issue.sprint
                ? 'added this issue to the sprint'
                : 'moved this issue to the backlog'
              : 'updated this issue'
      record(issue, message, issue.assignee, changes)
      break
    }
    case 'rank': {
      const rest = workspace.issues.filter((i) => i !== issue)
      const target = action.sprint === undefined ? issue.sprint : action.sprint
      if (isClosed(project, target)) throw new Problem('Choose the backlog or an open sprint.')
      const index = action.anchor
        ? rest.findIndex(
            (i) =>
              i.id === action.anchor &&
              i.project === issue.project &&
              !isClosed(project, i.sprint) &&
              (action.sprint === undefined || i.sprint === target),
          )
        : rest.length
      if (index < 0) throw new Problem('Invalid ranking target.')
      if (target !== issue.sprint)
        apply(workspace, { type: 'update', id: issue.id, fields: { sprint: target } }, me, members)
      rest.splice(index + Number(action.after), 0, issue)
      workspace.issues = rest
      return
    }
    case 'move': {
      const rest = workspace.issues.filter((i) => i.id !== issue.id)
      const matches = (i: Issue) =>
        i.status === action.status &&
        i.project === issue.project &&
        (action.kanban ? onBoard(project, i, true) : i.sprint === issue.sprint)
      const index = action.before
        ? rest.findIndex((i) => i.id === action.before && matches(i))
        : rest.findLastIndex(matches) + 1
      if (index < 0) throw new Problem('Invalid drop target.')
      if (issue.status !== action.status)
        apply(workspace, { type: 'update', id: issue.id, fields: { status: action.status } }, me, members)
      rest.splice(index, 0, issue)
      workspace.issues = rest
    }
  }
}
