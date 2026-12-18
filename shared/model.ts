import type { JSONContent } from '@tiptap/core'

export const statuses = ['To do', 'In progress', 'In review', 'Done'] as const
export const priorities = ['Urgent', 'High', 'Medium', 'Low'] as const
export const kinds = ['Task', 'Story', 'Bug', 'Feature', 'Epic'] as const
export const icons = ['orbit', 'layers', 'box', 'zap', 'globe', 'code'] as const
export type Status = string
export type Priority = (typeof priorities)[number]
export type Kind = (typeof kinds)[number]
export type ProjectIcon = (typeof icons)[number]

export interface Member {
  id: string
  name: string
  avatar?: number
  admin: boolean
}

export interface User extends Member {
  email: string
  readAt: number
}

export interface Sprint {
  id: string
  name: string
  start: string
  end: string
  closed?: number
  goal?: string
  planned?: boolean
  started?: number
}

export type SprintDetails = Pick<Sprint, 'name' | 'start' | 'end' | 'goal'>
export const roles = ['none', 'viewer', 'editor'] as const
export type Role = (typeof roles)[number]
export type Access = { defaultRole: Role; grants: Record<string, Role> }
export interface CustomField {
  id: string
  name: string
  type: 'Text' | 'Number' | 'Date' | 'Select'
  required: boolean
  options: string[]
}
export interface Rule {
  name: string
  enabled: boolean
  event: 'Created' | 'Transition'
  to: string
  kind: Kind | ''
  action: 'Add label' | 'Set priority' | 'Due in days' | 'Assign to'
  value: string
}
export interface Configuration {
  board?: 'Sprint' | 'Kanban'
  columns: { name: string; limit: number }[]
  sequential: boolean
  checkDone: boolean
  fields: CustomField[]
  components: string[]
  rules: Rule[]
}
export interface Release {
  name: string
  date: string | null
  notes: string
  released?: number
}
export interface SavedFilter {
  owner: string
  name: string
  query: string
  project?: string
}
export function config(p: Project): Configuration {
  return (
    p.config ?? {
      columns: statuses.map((name) => ({ name, limit: 0 })),
      sequential: false,
      checkDone: false,
      fields: [],
      components: [],
      rules: [],
    }
  )
}
export function stages(p: Project) {
  return config(p).columns.map((c) => c.name)
}
export function isClosed(p: Project, sprint: string | null) {
  return !!sprint && !p.sprints.some((s) => s.id === sprint && !s.closed)
}
export interface Project {
  config?: Configuration
  versions?: Release[]
  key: string
  name: string
  icon: ProjectIcon
  sprints: Sprint[]
  sequence: number
  access?: Access
  role?: Role
}

export interface WorkLog {
  id: string
  author: string
  time: number
  minutes: number
  note: string
}

export interface IssueLink {
  id: string
  type: 'relates' | 'duplicates'
}

export interface Comment {
  doc?: JSONContent
  edited?: number
  author: string
  text: string
  time: number
}

export interface IssueFields {
  component?: string
  version?: string
  custom?: Record<string, string>
  restrictedTo?: string[]
  title: string
  description: string
  descriptionDoc?: JSONContent
  parent?: string
  links?: IssueLink[]
  estimate?: number
  status: Status
  kind: Kind
  priority: Priority
  labels: string[]
  sprint: string | null
  assignee: string | null
  points: number
  due: string | null
  blockedBy: string[]
  checklist: { text: string; done: boolean }[]
}

export interface Issue extends IssueFields {
  files?: { id: string; name: string; size: number; author: string; time: number }[]
  sourceKey?: string
  trail?: { time: number; sprint: string | null; status: string; points: number }[]
  id: string
  project: string
  author: string
  updated: number
  comments: Comment[]
  watchers?: string[]
  created?: number
  worklog?: WorkLog[]
  cover?: 'orbit' | { id: string; name: string }
}

export function coverUrl(cover: NonNullable<Issue['cover']>) {
  return cover === 'orbit' ? '/art/orbit.webp' : '/api/images/' + cover.id
}

export interface Activity {
  actor: string
  time: number
  issue: string
  title: string
  message: string
  recipient: string | null
  notified?: string[]
  changes?: string[]
}

export interface Workspace {
  name: string
  projects: Project[]
  issues: Issue[]
  activity: Activity[]
  filters?: SavedFilter[]
}

export interface IntegrationToken {
  id: string
  name: string
  project: string
  scope: 'read' | 'write'
  expires: number
}

export interface Snapshot extends Workspace {
  security: {
    integrations: boolean
    hardened: boolean
    isolated: boolean
    mfa: boolean
    sso: boolean
    encrypted: boolean
    privacy: string
    idle: number
    postgres: boolean
  }
  revision: number
  members: Member[]
  me: User
  demo: boolean
  models: string[]
  personalKeyOrigin: string | null
  model: string | null
}

export type Proposal =
  | { type: 'create'; project: string; fields: IssueFields }
  | { type: 'update'; id: string; fields: Partial<IssueFields> }

export interface ImportRow {
  key: string
  parentKey?: string
  fields: IssueFields
}
export type Action =
  | { type: 'configure'; project: string; config: Configuration }
  | {
      type: 'version'
      project: string
      name: string
      date: string | null
      notes: string
      released: boolean
      create: boolean
    }
  | { type: 'filter'; name: string; query: string; project?: string; remove?: boolean }
  | { type: 'import'; project: string; rows: ImportRow[] }
  | { type: 'plan'; project: string; details: SprintDetails; planId?: string; remove?: boolean }
  | Proposal
  | { type: 'access'; project: string; access: Access }
  | { type: 'batch'; changes: Proposal[] }
  | { type: 'delete'; id: string }
  | { type: 'rank'; id: string; anchor: string | null; after: boolean; sprint?: string | null }
  | { type: 'move'; id: string; status: Status; before: string | null; kanban?: boolean }
  | { type: 'comment'; id: string; text: string; doc?: JSONContent }
  | { type: 'editComment'; id: string; index: number; text: string; doc?: JSONContent }
  | { type: 'removeComment'; id: string; index: number }
  | { type: 'watch'; id: string; enabled: boolean }
  | { type: 'logWork'; id: string; minutes: number; note: string }
  | { type: 'removeWork'; id: string; entry: string }
  | { type: 'project'; key: string; name: string; icon: ProjectIcon }
  | { type: 'renameProject'; project: string; name: string; icon: ProjectIcon }
  | {
      type: 'sprint'
      project: string
      details: SprintDetails
      finish: boolean
      next?: string
      carryToBacklog?: boolean
    }
  | { type: 'rename'; name: string }

export interface AgentReply {
  answer: string
  changes: Proposal[]
  revision: number
}

export function active(project: Project) {
  return project.sprints[0]
}

export function onBoard(project: Project, issue: Issue, kanban: boolean) {
  return (
    issue.project === project.key &&
    (issue.sprint === active(project).id || (kanban && issue.sprint === null))
  )
}

export function issueDefaults(sprint: string | null, status: Status = 'To do'): IssueFields {
  return {
    title: '',
    description: '',
    status,
    kind: 'Task',
    priority: 'Medium',
    labels: [],
    sprint,
    assignee: null,
    points: 1,
    due: null,
    blockedBy: [],
    checklist: [],
  }
}

export function isoDay(offset = 0, base = new Date()) {
  const date = new Date(base)
  date.setUTCDate(date.getUTCDate() + offset)
  return date.toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000)
}

const dayFormatter = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
export function shortDate(day: string) {
  return dayFormatter.format(new Date(day))
}

export function points(issues: Issue[]) {
  return issues.reduce((sum, i) => sum + i.points, 0)
}

export function blockers(issue: Issue, all: Issue[]) {
  return all.filter((i) => issue.blockedBy.includes(i.id) && i.status !== 'Done')
}

// Follow open dependencies downstream, counting each affected issue only once.
export function ripple(source: string, all: Issue[]) {
  const reached = new Set([source])
  for (const id of reached) {
    for (const issue of all) {
      if (issue.status !== 'Done' && issue.blockedBy.includes(id)) reached.add(issue.id)
    }
  }
  reached.delete(source)
  return all.filter((i) => reached.has(i.id))
}

export const priorityRank = (issue: Issue) => priorities.indexOf(issue.priority)
export const byPriority = (a: Issue, b: Issue) => priorityRank(a) - priorityRank(b)

export function receives(event: Activity, uid: string) {
  return event.actor !== uid && (event.recipient === uid || !!event.notified?.includes(uid))
}
export function duration(minutes: number) {
  const hours = Math.floor(minutes / 60)
  return (
    [hours ? hours + 'h' : '', minutes % 60 ? (minutes % 60) + 'm' : ''].filter(Boolean).join(' ') || '0m'
  )
}
export function parseDuration(value: string) {
  const match = /^(?:(\d+)h\s*)?(?:(\d+)m?)?$/i.exec(value.trim())
  if (!match || (!match[1] && !match[2])) return null
  const minutes = Number(match[1] || 0) * 60 + Number(match[2] || 0)
  return minutes > 0 && minutes <= 60000 ? minutes : null
}
