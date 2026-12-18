import { randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { active, blockers, issueDefaults, points, stages } from '../shared/model.ts'
import type { Action, IntegrationToken, Issue, User } from '../shared/model.ts'
import { search } from '../shared/search.ts'
import { role, visible } from './permissions.ts'
import { Problem } from './problem.ts'
import { digest } from './store.ts'
import type { Tx } from './store.ts'
import type { Policy } from './security.ts'
import { catalog } from './catalog.ts'
import type { ToolName } from './catalog.ts'
import { commitAction } from './changes.ts'

const tokenInput = z.strictObject({
  project: z.string().max(8),
  name: z.string().trim().min(1).max(50),
  scope: z.enum(['read', 'write']).default('read'),
  days: z.union([z.literal(1), z.literal(7), z.literal(30)]).default(7),
})
export async function listTokens(tx: Tx, me: User): Promise<IntegrationToken[]> {
  const rows = await tx.q.rows(
    'SELECT id,project,name,scope,expires FROM integration_tokens WHERE uid=? AND expires>? ORDER BY expires',
    me.id,
    Date.now(),
  )
  return rows.map((row) => ({
    id: String(row.id),
    project: String(row.project),
    name: tx.vault.decrypt(String(row.name), 'integration:' + row.id),
    scope: row.scope === 'write' ? 'write' : 'read',
    expires: Number(row.expires),
  }))
}

export async function createToken(tx: Tx, me: User, body: unknown) {
  const { name, project, scope, days } = tokenInput.parse(body)
  const { data } = await tx.load()
  const access = role(
    data.projects.find((p) => p.key === project),
    me,
  )
  if (access === 'none' || (scope === 'write' && access !== 'editor'))
    throw new Problem('Insufficient project access.', 403)
  await tx.q.run('DELETE FROM integration_tokens WHERE expires<=?', Date.now())
  const count = await tx.q.one('SELECT COUNT(*) AS n FROM integration_tokens WHERE uid=?', me.id)
  if (Number(count?.n) >= 20) throw new Problem('Revoke an existing token before creating another.')
  const id = randomUUID(),
    token = 'jrh_' + randomBytes(32).toString('hex'),
    expires = Date.now() + days * 86400000
  await tx.q.run(
    'INSERT INTO integration_tokens(id,digest,uid,project,name,scope,expires) VALUES(?,?,?,?,?,?,?)',
    id,
    digest(token),
    me.id,
    project,
    tx.vault.encrypt(name, 'integration:' + id),
    scope,
    expires,
  )
  await tx.audit({ actor: me.id, action: 'integration.issue.' + scope, targets: [id, project] })
  return { token, record: { id, name, project, scope, expires } }
}

export async function revokeToken(tx: Tx, me: User, body: unknown) {
  const { id } = z.strictObject({ id: z.uuid() }).parse(body)
  if (!(await tx.q.run('DELETE FROM integration_tokens WHERE uid=? AND id=?', me.id, id)))
    throw new Problem('Token unavailable.', 404)
  await tx.audit({ actor: me.id, action: 'integration.revoke', targets: [id] })
  return { ok: true }
}

export async function callIntegration(
  tx: Tx,
  policy: Policy,
  token: string,
  name: string,
  input: unknown,
  identify: (id: string) => void,
) {
  const grant = await tx.q.one(
    'SELECT id,uid,project,scope FROM integration_tokens WHERE digest=? AND expires>?',
    digest(token),
    Date.now(),
  )
  if (!grant) throw new Problem('Token expired or revoked.', 401)
  const me = await tx.account(String(grant.uid))
  if (!me) throw new Problem('Account unavailable.', 401)
  identify(me.id)
  if (!Object.hasOwn(catalog, name)) throw new Problem('Unknown tool.', 404)
  const tool = name as ToolName
  const current = await tx.load()
  const { data, revision } = current
  const project = data.projects.find((p) => p.key === grant.project)
  const access = role(project, me)
  if (!project || access === 'none') throw new Problem('Project unavailable.', 403)
  if (catalog[tool].write && (grant.scope !== 'write' || access !== 'editor'))
    throw new Problem('Write access required.', 403)
  const issues = visible(
    { ...data, projects: [project], issues: data.issues.filter((i) => i.project === project.key) },
    me,
  ).issues
  const members = (await tx.members()).filter((m) => role(project, m) !== 'none')
  const display = (id: string | null) => members.find((m) => m.id === id)?.name ?? null
  const sprint = active(project)
  const summary = (i: Issue) => ({
    id: i.id,
    title: i.title,
    kind: i.kind,
    status: i.status,
    priority: i.priority,
    assignee: display(i.assignee),
    points: i.points,
    due: i.due,
    labels: i.labels,
    sprint: project.sprints.find((s) => s.id === i.sprint)?.name ?? null,
  })
  function find(id: string) {
    const issue = issues.find((i) => i.id === id)
    if (!issue) throw new Problem('Issue unavailable.', 404)
    return issue
  }
  const record = (ids: string[]) =>
    tx.audit({
      actor: me.id,
      action: 'integration.' + tool,
      targets: [String(grant.id), project.key],
      issues: ids,
      count: ids.length,
    })
  async function write(version: number, action: Action) {
    const saved = await commitAction(tx, me!, policy, { revision: version, action }, current)
    await record(saved.ids)
    return { revision: saved.revision, id: saved.ids[0], applied: true }
  }
  switch (tool) {
    case 'get_project': {
      catalog[tool].input.parse(input)
      await record([])
      return {
        revision,
        key: project.key,
        name: project.name,
        columns: stages(project),
        activeSprint: sprint.name,
        write: grant.scope === 'write' && access === 'editor',
      }
    }
    case 'get_sprint': {
      catalog[tool].input.parse(input)
      const rows = issues.filter((i) => i.sprint === sprint.id)
      const done = rows.filter((i) => i.status === 'Done')
      await record(rows.map((i) => i.id))
      return {
        revision,
        project: project.key,
        name: sprint.name,
        goal: sprint.goal,
        start: sprint.start,
        end: sprint.end,
        total: rows.length,
        done: done.length,
        points: points(rows),
        completedPoints: points(done),
        columns: stages(project).map((status) => ({
          status,
          count: rows.filter((i) => i.status === status).length,
        })),
        blocked: rows.filter((i) => i.status !== 'Done' && blockers(i, issues).length).map((i) => i.id),
      }
    }
    case 'search_issues': {
      const { query = '', offset = 0, limit = 20 } = catalog[tool].input.parse(input)
      let results: Issue[]
      try {
        results = search({ me, members, projects: [project], issues }, query)
      } catch {
        throw new Problem('Check your Backlog Bear query syntax.')
      }
      const page = results.slice(offset, offset + limit)
      await record(page.map((i) => i.id))
      return { revision, total: results.length, offset, issues: page.map(summary) }
    }
    case 'get_issue': {
      const { id, includeComments } = catalog[tool].input.parse(input)
      const i = find(id)
      await record([id])
      return {
        revision,
        ...summary(i),
        description: i.description,
        parent: i.parent,
        blockedBy: i.blockedBy,
        version: i.version,
        component: i.component,
        comments: includeComments
          ? i.comments.slice(-10).map((c) => ({ author: display(c.author), text: c.text, time: c.time }))
          : undefined,
      }
    }
    case 'create_issue': {
      const { revision: version, sprint: target, ...fields } = catalog[tool].input.parse(input)
      return write(version, {
        type: 'create',
        project: project.key,
        fields: { ...issueDefaults(target === 'active' ? sprint.id : null), ...fields },
      })
    }
    case 'update_issue': {
      const { revision: version, id, fields } = catalog[tool].input.parse(input)
      find(id)
      if (!Object.keys(fields).length) throw new Problem('Choose fields to change.')
      return write(version, { type: 'update', id, fields })
    }
    case 'add_comment': {
      const { revision: version, id, text } = catalog[tool].input.parse(input)
      find(id)
      return write(version, { type: 'comment', id, text })
    }
  }
}
