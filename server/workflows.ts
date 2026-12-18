import { z } from 'zod'
import { config, isoDay, kinds, priorities, stages } from '../shared/model.ts'
import type { Project, Issue, Member, Workspace, Configuration, Priority } from '../shared/model.ts'
import { Problem } from './problem.ts'
import { familyVisible, role } from './permissions.ts'

const name = z.string().trim().min(1).max(60)
export const statusName = z
  .string()
  .trim()
  .min(1)
  .max(26)
  .regex(/^[\p{L}\d][\p{L}\d &._/-]*$/u, 'Use a short status name starting with a letter or number.')
export const fieldId = z.string().regex(/^f-[a-z0-9-]{1,44}$/)
export const configuration = z.strictObject({
  board: z.enum(['Sprint', 'Kanban']).optional(),
  columns: z
    .array(z.strictObject({ name: statusName, limit: z.int().min(0).max(999) }))
    .min(2)
    .max(10),
  sequential: z.boolean(),
  checkDone: z.boolean(),
  fields: z
    .array(
      z.strictObject({
        id: fieldId,
        name,
        type: z.enum(['Text', 'Number', 'Date', 'Select']),
        required: z.boolean(),
        options: z.array(name).max(30),
      }),
    )
    .max(30),
  components: z.array(name).max(100),
  rules: z
    .array(
      z.strictObject({
        name,
        enabled: z.boolean(),
        event: z.enum(['Created', 'Transition']),
        to: z.string().max(26),
        kind: z.union([z.enum(kinds), z.literal('')]),
        action: z.enum(['Add label', 'Set priority', 'Due in days', 'Assign to']),
        value: z.string().trim().min(1).max(60),
      }),
    )
    .max(30),
})

function unique(values: string[], label: string) {
  if (new Set(values.map((v) => v.toLowerCase())).size !== values.length)
    throw new Problem('Use unique ' + label + '.')
}
function validValue(field: Configuration['fields'][number], value: string) {
  switch (field.type) {
    case 'Number':
      return /^-?(?:\d+\.?\d*|\.\d+)$/.test(value) && Number.isFinite(Number(value))
    case 'Date':
      return z.iso.date().safeParse(value).success
    case 'Select':
      return field.options.includes(value)
    default:
      return true
  }
}
export function configure(data: Workspace, project: Project, next: Configuration, members: Member[]) {
  const names = next.columns.map((c) => c.name)
  if (names[0] !== 'To do' || names.at(-1) !== 'Done') throw new Problem('Keep To do first and Done last.')
  unique(names, 'status names')
  unique(next.components, 'component names')
  unique(
    next.fields.map((f) => f.name),
    'field names',
  )
  unique(
    next.fields.map((f) => f.id),
    'field identifiers',
  )
  unique(
    next.rules.map((r) => r.name),
    'rule names',
  )
  for (const f of next.fields)
    if (f.type === 'Select') {
      if (!f.options.length) throw new Problem('Add options for ' + f.name + '.')
      unique(f.options, 'choices for ' + f.name)
    }
  for (const r of next.rules) {
    if (r.event === 'Transition' && r.to && !names.includes(r.to))
      throw new Problem('Choose a valid destination in ' + r.name + '.')
    if (r.action === 'Set priority' && !priorities.includes(r.value as Priority))
      throw new Problem('Select a priority for ' + r.name + '.')
    if (r.action === 'Assign to' && !members.some((m) => m.id === r.value && role(project, m) !== 'none'))
      throw new Problem('Choose a project member in ' + r.name + '.')
    if (r.action === 'Due in days' && (!/^\d{1,3}$/.test(r.value) || Number(r.value) > 365))
      throw new Problem('Due dates must be 0–365 days from the trigger.')
    if (r.action === 'Add label' && (r.value.length > 24 || r.value.includes(',')))
      throw new Problem('Enter one label up to 24 characters.')
  }
  for (const i of data.issues.filter((i) => i.project === project.key)) {
    if (!names.includes(i.status))
      throw new Problem('Move issues out of ' + i.status + ' before removing or renaming it.')
    if (i.component && !next.components.includes(i.component))
      throw new Problem('Component in use by ' + i.id + '.')
    for (const [id, v] of Object.entries(i.custom ?? {})) {
      const field = next.fields.find((f) => f.id === id)
      if (v && (!field || !validValue(field, v)))
        throw new Problem('This change would invalidate a field on ' + i.id + '.')
    }
  }
  project.config = next
}

export function validateFields(p: Project, i: Issue, graph: Map<string, Issue>, previous?: Issue) {
  const settings = config(p)
  const names = stages(p)
  if (!names.includes(i.status)) throw new Problem('Choose a status on this project’s board.')
  if (
    settings.sequential &&
    names.indexOf(i.status) > names.indexOf(previous?.status ?? 'To do') + (previous ? 1 : 0)
  )
    throw new Problem(
      previous ? 'Move through each workflow stage in order.' : 'New work must start in To do.',
    )
  if (i.status === 'Done' && previous?.status !== 'Done' && settings.checkDone) {
    if (
      i.checklist.some((c) => !c.done) ||
      i.blockedBy.some((k) => graph.get(k)?.status !== 'Done') ||
      Array.from(graph.values()).some((child) => child.parent === i.id && child.status !== 'Done')
    )
      throw new Problem('Resolve all blockers, child issues and checklist items before moving to Done.')
  }
  if (i.component && !settings.components.includes(i.component))
    throw new Problem('Choose an existing component.')
  if (i.version && !p.versions?.some((v) => v.name === i.version))
    throw new Problem('Choose an existing release.')
  if (
    i.version &&
    i.version !== previous?.version &&
    p.versions?.some((v) => v.name === i.version && v.released)
  )
    throw new Problem('Reopen the release before adding more issues.')
  for (const id of Object.keys(i.custom ?? {})) {
    if (!settings.fields.some((f) => f.id === id)) throw new Problem('Unknown custom field.')
    if (!i.custom![id]) delete i.custom![id]
  }
  for (const f of settings.fields) {
    const value = i.custom?.[f.id]
    if (f.required && !value) throw new Problem(f.name + ' is required.')
    if (value && !validValue(f, value)) throw new Problem('Invalid value for ' + f.name + '.')
  }
}

export function automate(data: Workspace, p: Project, i: Issue, members: Member[], previous?: Issue) {
  if (previous?.status === i.status) return []
  const log: string[] = []
  for (const rule of p.config?.rules ?? []) {
    if (
      !rule.enabled ||
      rule.event !== (previous ? 'Transition' : 'Created') ||
      (previous && rule.to && i.status !== rule.to) ||
      (rule.kind && i.kind !== rule.kind)
    )
      continue
    const value = rule.value
    if (rule.action === 'Set priority') i.priority = value as Priority
    if (rule.action === 'Due in days') i.due = isoDay(Number(value))
    if (rule.action === 'Add label' && !i.labels.includes(value)) {
      if (i.labels.length >= 5) throw new Problem('Free a label slot for rule “' + rule.name + '”.')
      i.labels = [...i.labels, value]
    }
    if (rule.action === 'Assign to') {
      const member = members.find((m) => m.id === value)
      if (!member || !familyVisible(p, i, member, new Map(data.issues.map((row) => [row.id, row])))) {
        log.push('Skipped ' + rule.name + ' · assignee has no access')
        continue
      }
      i.assignee = value
    }
    log.push('Automation · ' + rule.name)
  }
  return log
}

// Store only real observations on the issue so access changes also cover report data.
export function observe(i: Issue, time = Date.now()) {
  const last = i.trail?.at(-1)
  if (last && last.status === i.status && last.points === i.points && last.sprint === i.sprint) return
  i.trail ??= []
  i.trail.push({ time, sprint: i.sprint, status: i.status, points: i.points })
}
