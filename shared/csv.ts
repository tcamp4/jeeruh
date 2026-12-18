import { config, issueDefaults, kinds, priorities, stages } from './model.ts'
import type { ImportRow, Issue, Member, Project, Snapshot } from './model.ts'

// Quoted multi-line text, escaped quotes, repeated Jira headers and UTF-8 BOM.
export function csvRows(input: string) {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const delimiter = text.split('\n', 1)[0].includes(',') ? ',' : ';'
  const result: string[][] = []
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false
  for (let n = 0; n <= text.length; n++) {
    const ch = text[n] ?? '\n'
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (text[n + 1] === '"') {
        cell += '"'
        n++
      } else {
        quoted = false
        closed = true
      }
    } else if (ch === delimiter || ch === '\n') {
      row.push(cell.trim())
      cell = ''
      closed = false
      if (row.length > 2000) throw new Error('Too many CSV columns. Export only the needed fields.')
      if (ch === '\n') {
        if (row.some(Boolean)) result.push(row)
        if (result.length > 501) throw new Error('Import up to 500 issues at a time.')
        row = []
      }
    } else if (ch === '"' && !cell.trim() && !closed) {
      quoted = true
      cell = ''
    } else if (closed && ch !== ' ') throw new Error('Unexpected character after a quoted value.')
    else cell += ch
  }
  if (quoted) throw new Error('Unclosed quote in CSV file.')
  if (result.length < 2) throw new Error('Include a header and at least one issue.')
  return result
}
function dateOf(val: string) {
  if (!val) return null
  let value = val.split(' ')[0]
  const jira = /^(\d{1,2})\/([a-z]{3})\/(\d{2}|\d{4})$/i.exec(value)
  if (jira) {
    const month =
      'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(jira[2].toLowerCase()) + 1
    value = jira[3].padStart(4, '20') + '-' + String(month).padStart(2, '0') + '-' + jira[1].padStart(2, '0')
  }
  if (
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  )
    return value
  throw new Error('Use YYYY-MM-DD or 3/Apr/26 for the due date.')
}
const norm = (s: string) => s.trim().toLowerCase()
const byName = <T extends string>(items: readonly T[], key: string) =>
  items.find((i) => norm(i) === norm(key))
export function previewCSV(
  text: string,
  project: Project,
  data: Snapshot,
  mapping = new Map<string, string>(),
) {
  const [headers, ...records] = csvRows(text)
  const keys = headers.map((s) => norm(s).replace(/^custom field \((.*)\)$/, '$1'))
  const columns = (...names: string[]) => keys.flatMap((k, n) => (names.includes(k) ? [n] : []))
  if (!columns('summary', 'title').length || !columns('issue key', 'work item key', 'key').length)
    throw new Error('Include Issue key and Summary in the CSV header.')
  const imports = new Map<string, ImportRow>(),
    ids = new Map<string, string>()
  const done = new Set(
    data.issues.filter((i) => i.project === project.key && i.sourceKey).map((i) => i.sourceKey!),
  )
  const errors: string[] = [],
    warnings = new Set<string>()
  const resolved = new Map<string, string>()
  const statuses = new Set<string>(),
    users = new Set<string>()
  const used = new Set<number>()
  for (const [index, record] of records.entries()) {
    const get = (...names: string[]) =>
      columns(...names)
        .map((n) => {
          used.add(n)
          return record[n]
        })
        .filter(Boolean)
    const first = (...names: string[]) => get(...names)[0] ?? ''
    const key = first('issue key', 'work item key', 'key').toUpperCase()
    try {
      if (record.length !== headers.length) throw new Error('Column count differs from the header.')
      if (!/^[A-Z][A-Z0-9_]{0,30}-\d{1,12}$/.test(key)) throw new Error('Invalid Jira key.')
      if (imports.has(key) || done.has(key)) throw new Error('Duplicate or already imported key.')
      if (first('security', 'security level', 'issue security level', 'work item security level'))
        throw new Error('Restricted row. Migrate access rules separately before importing.')
      const id = first('issue id', 'work item id')
      if (id && ids.has(id)) throw new Error('Duplicate numeric ID.')
      if (id) ids.set(id, key)
      const parent = (first('parent key') || first('parent') || first('epic link')).toUpperCase()
      const row: ImportRow = { key, parentKey: parent || undefined, fields: issueDefaults(null) }
      const f = row.fields
      f.title = first('title', 'summary')
      if (!f.title || f.title.length > 200) throw new Error('Summary must have 1–200 characters.')
      f.description = first('description')
      if (f.description.length > 12000) throw new Error('Description exceeds 12,000 characters.')
      const kind = first('issue type', 'work type', 'type', 'work item type')
      f.kind = byName(kinds, kind) ?? 'Task'
      if (kind && !byName(kinds, kind)) warnings.add(kind + ' → Task')
      const status = first('status') || 'To do'
      statuses.add(status)
      const suggested =
        byName(stages(project), status) ??
        (/^(closed|resolved|complete|completed)$/i.test(status)
          ? 'Done'
          : /^(new|open|backlog|todo|selected for development)$/i.test(status)
            ? 'To do'
            : undefined)
      f.status = mapping.get('s:' + status) ?? suggested ?? ''
      resolved.set('s:' + status, f.status)
      if (!f.status) errors.push('Map the status “' + status + '”.')
      const priority = first('priority')
      f.priority =
        byName(priorities, priority) ??
        (/highest|blocker|critical/i.test(priority)
          ? 'Urgent'
          : /lowest|minor|trivial/i.test(priority)
            ? 'Low'
            : 'Medium')
      if (priority && !byName(priorities, priority)) warnings.add(priority + ' → ' + f.priority)
      const user = first('assignee', 'assignee id')
      if (user && norm(user) !== 'unassigned') {
        users.add(user)
        const match = data.members.filter((m) => norm(m.name) === norm(user) || m.id === user)
        const mapped = mapping.get('u:' + user) ?? (match.length === 1 ? match[0].id : undefined)
        if (mapped === undefined) errors.push('Map the assignee “' + user + '” or select Unassigned.')
        if (mapped !== undefined) resolved.set('u:' + user, mapped)
        f.assignee = mapped || null
      }
      f.labels = [
        ...new Set(
          get('labels', 'label').flatMap((v) =>
            v
              .split(/[,;]+/)
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        ),
      ]
      if (f.labels.length > 5 || f.labels.some((l) => l.length > 24))
        throw new Error('Use at most 5 labels of 24 characters each.')
      f.due = dateOf(first('due', 'due date'))
      f.points = Number(first('story points', 'story point estimate', 'points') || 0)
      if (!Number.isInteger(f.points) || f.points < 0 || f.points > 100)
        throw new Error('Story points must be 0–100 whole points.')
      const seconds = first('original estimate')
      if (seconds) {
        f.estimate = Math.ceil(Number(seconds) / 60)
        if (!Number.isFinite(f.estimate) || f.estimate < 0 || f.estimate > 60000)
          throw new Error('Original estimate must be seconds, up to 1,000 hours.')
      }
      const components = get('component/s', 'component', 'components'),
        versions = get('fix version/s', 'fix versions', 'fix version')
      if (components.length > 1 || versions.length > 1)
        warnings.add('Only the first component and fix version are kept.')
      f.component = components[0] ?? ''
      f.version = versions[0] ?? ''
      for (const custom of config(project).fields) {
        const v = first('custom.' + norm(custom.name), norm(custom.name))
        if (v) (f.custom ??= {})[custom.id] = v
        else if (custom.required) throw new Error('Missing required field ' + custom.name + '.')
      }
      imports.set(key, row)
    } catch (e) {
      errors.push('Row ' + (index + 2) + ' ' + key + ' · ' + (e as Error).message)
    }
  }
  const rows: ImportRow[] = []
  const visiting = new Set<string>()
  function add(row: ImportRow) {
    if (done.has(row.key)) return
    if (visiting.has(row.key)) throw new Error('Circular parent reference at ' + row.key + '.')
    visiting.add(row.key)
    if (row.parentKey) {
      row.parentKey = ids.get(row.parentKey) ?? row.parentKey
      if (!done.has(row.parentKey)) {
        const parent = imports.get(row.parentKey)
        if (!parent) throw new Error('Missing parent ' + row.parentKey + ' for ' + row.key + '.')
        add(parent)
      }
    }
    done.add(row.key)
    rows.push(row)
  }
  for (const item of imports.values()) add(item)
  const ignored = headers.filter((_, n) => !used.has(n) && records.some((row) => !!row[n]))
  if (ignored.length) warnings.add('Skipped columns · ' + [...new Set(ignored)].join(', '))
  if (JSON.stringify(rows).length > 480000 || new TextEncoder().encode(JSON.stringify(rows)).length > 510000)
    errors.push('Split this import into smaller batches to fit the request limit.')
  return {
    rows,
    errors: [...new Set(errors)],
    warnings: [...warnings],
    resolved,
    statuses: [...statuses],
    users: [...users],
  }
}
function cell(value: string | number | undefined | null) {
  const text = String(value ?? '')
  const safe = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}
export function exportCSV(issues: Issue[], members: Member[], projects: Project[]) {
  const people = new Map(members.map((m) => [m.id, m.name]))
  const customs = [...new Set(projects.flatMap((p) => config(p).fields.map((f) => f.name)))]
  const headers = [
    'Issue key',
    'Summary',
    'Description',
    'Issue Type',
    'Status',
    'Priority',
    'Assignee',
    'Parent key',
    'Story Points',
    'Original Estimate',
    'Due Date',
    'Component/s',
    'Fix Version/s',
    ...Array(5).fill('Labels'),
    'Source key',
    'Sprint',
    ...customs.map((c) => 'custom.' + c),
  ]
  const rows = issues.map((i) => {
    const project = projects.find((p) => p.key === i.project)!
    return [
      i.id,
      i.title,
      i.description,
      i.kind,
      i.status,
      i.priority,
      people.get(i.assignee ?? ''),
      i.parent,
      i.points,
      i.estimate ? i.estimate * 60 : '',
      i.due,
      i.component,
      i.version,
      ...Array.from({ length: 5 }, (_, n) => i.labels[n]),
      i.sourceKey,
      project.sprints.find((s) => s.id === i.sprint)?.name,
      ...customs.map((c) => i.custom?.[config(project).fields.find((f) => f.name === c)?.id ?? '']),
    ]
  })
  return '\uFEFF' + [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')
}
