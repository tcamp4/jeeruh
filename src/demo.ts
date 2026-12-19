import { z } from 'zod'
import { Problem } from '../server/problem.ts'
import { authorize, visible } from '../server/permissions.ts'
import { demoMembers, demoWorkspace } from '../server/seed.ts'
import { exportCSV } from '../shared/csv.ts'
import type { Snapshot, Workspace } from '../shared/model.ts'

// Only loaded by the static website's playground build. There is deliberately
// no HTTP fallback, real account, model endpoint or shared workspace here.
const key = 'backlogbear.demo.v1'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Session = { data: Workspace; revision: number; readAt: number }

function restore(store?: Store): Session {
  try {
    const saved = store?.getItem(key)
    if (saved) {
      const session: Session = JSON.parse(saved)
      if (session.data.projects.length && Number.isSafeInteger(session.revision)) return session
    }
  } catch {
    // Storage can be unavailable in private browsing.
  }
  return { data: demoWorkspace(), revision: 1, readAt: 0 }
}

export function createDemo(store?: Store) {
  let session = restore(store)
  const owner = demoMembers.find((m) => m.admin)!
  const user = () => ({ ...owner, email: 'alex@example.com', readAt: session.readAt })
  function snapshot(): Snapshot {
    const me = user()
    return {
      ...visible(session.data, me),
      me,
      members: demoMembers,
      revision: session.revision,
      demo: true,
      model: null,
      models: [],
      personalKeyOrigin: null,
      security: {
        integrations: false,
        hardened: false,
        isolated: true,
        mfa: false,
        sso: false,
        encrypted: false,
        privacy: 'off',
        idle: 0,
        postgres: false,
      },
    }
  }

  function commit(data: Workspace, readAt = session.readAt) {
    const next = { data, revision: session.revision + 1, readAt }
    try {
      store?.setItem(key, JSON.stringify(next))
    } catch {
      // Keep the last saved revision intact if an import exceeds the tab's quota.
      throw new Problem('This tab is out of storage. Try a smaller change or reset the demo.')
    }
    session = next
  }

  function checkRevision(revision: number) {
    if (revision !== session.revision) throw new Problem('The demo changed. Review it and try again.', 409)
  }
  return async function dispatch(path: string, body?: unknown) {
    const { data } = session
    const me = user()
    switch (path) {
      case 'state':
        return snapshot()
      case 'action': {
        // Keep the editor schema and its dependencies off the initial board load.
        const { apply, command } = await import('../server/actions.ts')
        // Match JSON transport (omit undefined fields) and make failed batches atomic.
        const edit = command.parse(JSON.parse(JSON.stringify(body)))
        checkRevision(edit.revision)
        const draft = structuredClone(data)
        authorize(draft, edit.action, me, demoMembers)
        apply(draft, edit.action, me, demoMembers)
        commit(draft)
        return snapshot()
      }
      case 'read':
        commit(data, Date.now())
        return null
      case 'csv': {
        const input = z.object({ ids: z.array(z.string()), revision: z.int() }).parse(body)
        checkRevision(input.revision)
        const byId = new Map(data.issues.map((issue) => [issue.id, issue]))
        const issues = input.ids.map((id) => {
          const issue = byId.get(id)
          if (!issue) throw new Problem('Issue unavailable.', 404)
          return issue
        })
        const projects = data.projects.filter((p) => issues.some((i) => i.project === p.key))
        return { csv: exportCSV(issues, demoMembers, projects) }
      }
      case 'export':
        return { ...data, members: demoMembers }
      case 'reset':
        store?.removeItem(key)
        session = restore()
        return null
      default:
        throw new Problem('This feature requires a self-hosted workspace.', 403)
    }
  }
}

function tabStorage() {
  try {
    const storage = window.sessionStorage
    const probe = key + '.test'
    storage.setItem(probe, '')
    storage.removeItem(probe)
    return storage
  } catch {
    return undefined
  }
}

let dispatch: ReturnType<typeof createDemo> | undefined
export async function demoRequest<T>(path: string, body?: unknown): Promise<T> {
  if (!dispatch) {
    // Configure Zod before loading the action schemas. The site forbids eval.
    z.config({ jitless: true })
    dispatch = createDemo(tabStorage())
  }
  try {
    return (await dispatch(path, body)) as T
  } catch (e) {
    if (e instanceof z.ZodError) throw new Error(e.issues[0].message)
    throw e
  }
}
