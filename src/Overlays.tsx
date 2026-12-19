import { SecurityLink, SecurityPanel, AccessPanel, download } from './Security.tsx'
import { ResetDemo } from './DemoBar.tsx'
import { lazy, Suspense, useState } from 'react'
import { Check, ChevronRight, Copy, Download, Plus, Search, UserRoundPlus, Users, X } from 'lucide-react'
import { active, icons, isoDay, shortDate } from '../shared/model.ts'
import type { Project, ProjectIcon } from '../shared/model.ts'
import { Avatar, IssueKey, Modal, ModalTitle, ProjectMark, Spark, liveDemo, request, useApp } from './ui.tsx'
import type { Overlay } from './ui.tsx'
import { DeveloperAccess, DeveloperLink } from './DeveloperAccess.tsx'
import { Agent } from './Agent.tsx'
const IssueEditor = lazy(() => import('./IssueEditor.tsx').then((m) => ({ default: m.IssueEditor })))
import { IssueList } from './Board.tsx'

function ProjectForm({ project }: { project?: Project }) {
  const { open, act, navigate, busy } = useApp()
  const [name, setName] = useState(project?.name ?? '')
  const [key, setKey] = useState(project?.key ?? '')
  const [icon, setIcon] = useState<ProjectIcon>(project?.icon ?? 'box')
  const edit = !!project
  const title = edit ? 'Edit project' : 'New project'
  return (
    <Modal label={title}>
      <ModalTitle>{title}</ModalTitle>
      <form
        className="stack pad"
        onSubmit={async (e) => {
          e.preventDefault()
          const ok = await act(
            edit ? { type: 'renameProject', project: key, name, icon } : { type: 'project', name, key, icon },
          )
          if (ok) {
            open(null)
            if (!edit) navigate(key, 'Board')
          }
        }}
      >
        <label>
          Project name
          <input
            required
            data-focus=""
            placeholder="Website"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Issue key
          <input
            required
            disabled={edit}
            placeholder="WEB"
            value={key}
            maxLength={8}
            pattern="[A-Z][A-Z0-9]{1,7}"
            title="2–8 letters or digits, starting with a letter"
            onChange={(e) => setKey(e.target.value.toUpperCase())}
          />
        </label>
        <div className="icon-options">
          {icons.map((i) => (
            <button type="button" key={i} aria-label={i} aria-pressed={icon === i} onClick={() => setIcon(i)}>
              <ProjectMark icon={i} size={28} />
            </button>
          ))}
        </div>
        <button disabled={busy} className="button primary">
          {edit ? 'Save project' : 'Create project'}
        </button>
        {edit && (
          <button type="button" className="link" onClick={() => navigate(key, 'Project settings')}>
            Workflow, fields and automation
          </button>
        )}
      </form>
    </Modal>
  )
}

function SprintForm({ finish, plan, planId }: { finish: boolean; plan?: boolean; planId?: string }) {
  const { project, data, open, act, busy } = useApp()
  const [revision] = useState(data.revision)
  const sprint = active(project)
  const nextName = sprint.name.match(/\d+$/)
    ? sprint.name.replace(/\d+$/, (n) => String(Number(n) + 1))
    : 'Sprint ' + (project.sprints.length + 1)
  const future = project.sprints.filter((s) => s.planned)
  const planned = future.find((s) => s.id === planId)
  const [next, choose] = useState(finish ? (future[0]?.id ?? '') : '')
  const previous = future.at(-1) ?? sprint
  const base = plan ? planned : finish ? future[0] : sprint
  const [name, setName] = useState(base?.name ?? (plan && future.length ? '' : nextName))
  const [start, setStart] = useState(base?.start ?? (plan ? isoDay(1, new Date(previous.end)) : isoDay()))
  const [end, setEnd] = useState(base?.end ?? (plan ? isoDay(14, new Date(previous.end)) : isoDay(13)))
  const [goal, setGoal] = useState(base?.goal ?? '')
  const [backlog, setBacklog] = useState(false)
  const title = plan
    ? planned
      ? 'Edit planned sprint'
      : 'Plan sprint'
    : finish
      ? 'Complete ' + sprint.name
      : 'Edit sprint'
  const carry = data.issues.filter((i) => i.sprint === sprint.id && i.status !== 'Done').length
  return (
    <Modal label={title}>
      <ModalTitle>{title}</ModalTitle>
      <form
        className="pad stack"
        onSubmit={async (e) => {
          e.preventDefault()
          if (
            await act(
              plan
                ? { type: 'plan', project: project.key, details: { name, start, end, goal }, planId }
                : {
                    type: 'sprint',
                    finish,
                    next: next || undefined,
                    carryToBacklog: backlog,
                    project: project.key,
                    details: { name, start, end, goal },
                  },
              undefined,
              revision,
            )
          )
            open(null)
        }}
      >
        {finish && (
          <p className="notice">
            Completed issues will move to sprint history. Choose where to move the {carry} unfinished issues.
            Completing a sprint is permanent.
          </p>
        )}
        {finish && (
          <>
            {!!future.length && (
              <label>
                Start next
                <select
                  value={next}
                  onChange={(e) => {
                    const s = future.find((s) => s.id === e.target.value)
                    choose(e.target.value)
                    setName(s?.name ?? nextName)
                    setGoal(s?.goal ?? '')
                    setStart(s?.start ?? isoDay())
                    setEnd(s?.end ?? isoDay(13))
                  }}
                >
                  {future.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  <option value="">Create a new sprint</option>
                </select>
              </label>
            )}
            <label>
              Move unfinished issues to
              <select
                value={backlog ? 'backlog' : 'next'}
                onChange={(e) => setBacklog(e.target.value === 'backlog')}
              >
                <option value="next">Next sprint</option>
                <option value="backlog">Backlog</option>
              </select>
            </label>
          </>
        )}
        <label>
          {finish ? 'Next sprint name' : 'Sprint name'}
          <input
            data-focus=""
            required
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Sprint goal
          <textarea
            placeholder="What should the team accomplish?"
            value={goal}
            maxLength={240}
            onChange={(e) => setGoal(e.target.value)}
          />
        </label>
        <div className="date-fields">
          <label>
            Start
            <input required type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            End
            <input required type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        {revision !== data.revision && (
          <p className="notice">The workspace has changed. Reopen the sprint to review the new issues.</p>
        )}
        <button disabled={busy || revision !== data.revision} className="button primary">
          {finish ? 'Complete and start next sprint' : 'Save sprint'}
        </button>
        {planned && !data.issues.some((i) => i.sprint === planned.id) && (
          <button
            type="button"
            className="link error"
            onClick={async () => {
              if (
                await act(
                  {
                    type: 'plan',
                    project: project.key,
                    planId,
                    details: { name: planned.name, start: planned.start, end: planned.end },
                    remove: true,
                  },
                  'Empty sprint removed',
                  revision,
                )
              )
                open(null)
            }}
          >
            Remove empty sprint
          </button>
        )}
        {!finish && !plan && (
          <button type="button" className="link" onClick={() => open({ type: 'finish' })}>
            Complete sprint
          </button>
        )}
      </form>
    </Modal>
  )
}

function Team() {
  const { data, notify, mutate, busy } = useApp()
  const [url, setUrl] = useState('')
  const [removing, setRemoving] = useState('')
  const [pending, setPending] = useState(false)
  return (
    <Modal label="Members">
      <ModalTitle>Members</ModalTitle>
      <div className="pad stack">
        {liveDemo && (
          <p className="hint">
            These are sample teammates. You can assign them issues and try different workloads. Invitations
            are available when you self-host.
          </p>
        )}
        {data.members.map((p) => (
          <div key={p.id}>
            <div className="member">
              <Avatar person={p} size={31} />
              {p.name}
              {data.me.id === p.id && ' (you)'}
              <small>{p.admin ? 'Owner' : 'Member'}</small>
              {!liveDemo && data.me.admin && !p.admin && (
                <button
                  className="icon"
                  aria-label={'Remove ' + p.name}
                  title="Remove member"
                  onClick={() => setRemoving(p.id)}
                >
                  <X />
                </button>
              )}
            </div>
            {removing === p.id && (
              <div className="notice">
                <p>
                  Remove {p.name} from all projects? They will be signed out and their issues unassigned.
                  Their comments will remain.
                </p>
                <div className="inline-actions">
                  <button className="button small" disabled={busy} onClick={() => setRemoving('')}>
                    Cancel
                  </button>
                  <button
                    className="button small error"
                    disabled={busy}
                    onClick={async () => {
                      if (await mutate('remove-member', { id: p.id }, 'Access removed')) setRemoving('')
                    }}
                  >
                    Remove member
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
        {!liveDemo && data.me.admin && !data.security.sso && (
          <>
            <div className="divider" />
            <p className="hint">
              Create a single-use invitation. Each project's default role applies. The link expires after 48
              hours.
            </p>
            {data.demo && (
              <p className="hint">
                Demo links only work on this computer. Open the link in a private window to try another
                account.
              </p>
            )}
            {url && (
              <div className="invite">
                <input aria-label="Invitation link" readOnly value={url} onFocus={(e) => e.target.select()} />
                <button
                  className="icon"
                  aria-label="Copy link"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(url)
                      notify('Invite link copied')
                    } catch {
                      notify('Select and copy the link above.')
                    }
                  }}
                >
                  <Copy />
                </button>
              </div>
            )}
            <button
              className="button primary"
              disabled={pending}
              onClick={async () => {
                setPending(true)
                try {
                  const { token } = await request<{ token: string }>('invite', {})
                  setUrl(location.origin + '/#invite=' + token)
                } catch (e) {
                  notify((e as Error).message)
                } finally {
                  setPending(false)
                }
              }}
            >
              <UserRoundPlus size={16} />
              {url ? 'Create another link' : 'Create invite link'}
            </button>
            <button
              className="link"
              disabled={pending}
              onClick={async () => {
                try {
                  await request('revoke-invites', {})
                  setUrl('')
                  notify('Unused links revoked')
                } catch (e) {
                  notify((e as Error).message)
                }
              }}
            >
              Revoke unused links
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}

function Settings() {
  const { data, open, act, busy, notify } = useApp()
  const [name, setName] = useState(data.name)
  return (
    <Modal label="Workspace settings">
      <ModalTitle>Workspace settings</ModalTitle>
      <div className="pad stack settings">
        {liveDemo ? (
          <p className="notice">
            This demo runs in your tab with sample data. Reset the demo to discard your edits. Self-host to
            invite teammates, attach files and use Backlog Bear AI.
          </p>
        ) : (
          data.demo && (
            <p className="notice">
              Local demo · Data is stored in a separate demo database. Start the production server to set up a
              private workspace.
            </p>
          )
        )}
        <form
          className="workspace-name"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act({ type: 'rename', name })) notify('Workspace updated')
          }}
        >
          <label>
            Workspace
            <input
              required
              disabled={!data.me.admin}
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {data.me.admin && (
            <button className="button" disabled={busy || data.name === name}>
              Save
            </button>
          )}
        </form>
        <section className="security-links">
          <button onClick={() => open({ type: 'team' })}>
            <Users />
            <span>
              <b>Members</b>
              <small>People in this workspace</small>
            </span>
            <ChevronRight />
          </button>
          {!liveDemo && <SecurityLink />}
          {!liveDemo && data.security.integrations && <DeveloperLink />}
        </section>
        {!liveDemo && (
          <>
            <h3>
              <Spark />
              Backlog Bear AI
            </h3>
            {data.model ? (
              <p className="hint">
                Configured for {data.model}. Asking Backlog Bear sends the current project context and recent
                chat to the configured model.
              </p>
            ) : (
              <p className="hint">
                Backlog Bear learns from similar issues to suggest backlog owners and labels. Local rules
                handle sprint summaries, dependency tracing and edits. For open-ended requests, set{' '}
                <code>BACKLOGBEAR_AI_URL</code> and <code>BACKLOGBEAR_AI_MODEL</code> in the server
                environment and restart. Use a private OpenAI-compatible endpoint to keep prompts on your
                infrastructure.
              </p>
            )}
          </>
        )}
        <div className="divider" />
        {data.me.admin && (
          <>
            <h3>Workspace data</h3>
            <p className="hint">
              Includes all projects and restricted issues. Store the unencrypted download securely. File
              attachments and sign-in credentials are excluded.
            </p>
            <button
              className="button"
              onClick={() =>
                void download('export', 'backlogbear-' + isoDay() + '.json').catch((e) => notify(e.message))
              }
            >
              <Download size={16} />
              Export JSON
            </button>
          </>
        )}
      </div>
    </Modal>
  )
}

function SearchPanel() {
  const { data, navigate, open } = useApp()
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const term = query.trim().toLowerCase()
  const results = [
    ...data.projects
      .filter((p) => (p.name + ' ' + p.key).toLowerCase().includes(term))
      .map((p) => ({
        id: p.key,
        icon: <ProjectMark icon={p.icon} />,
        title: p.name,
        run: () => navigate(p.key, 'Board'),
      })),
    ...data.issues
      .filter((i) => [i.id, i.title, i.description, ...i.labels].join(' ').toLowerCase().includes(term))
      .map((i) => ({
        id: i.id,
        icon: <IssueKey issue={i} />,
        title: i.title,
        run: () => open({ type: 'issue', id: i.id }),
      })),
  ].slice(0, 60)
  return (
    <Modal label="Search" className="search-modal">
      <div className="search-bar">
        <Search size={20} />
        <input
          data-focus=""
          aria-label="Search issues and projects"
          placeholder="Search issues and projects…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setHighlight(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') results[highlight]?.run()
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const index = Math.max(
                0,
                Math.min(results.length - 1, highlight + (e.key === 'ArrowDown' ? 1 : -1)),
              )
              setHighlight(index)
              document.getElementById('result-' + index)?.scrollIntoView({ block: 'nearest' })
            }
          }}
        />
        <button className="icon" aria-label="Close" onClick={() => open(null)}>
          <X />
        </button>
      </div>
      <div className="search-results">
        {results.map((r, n) => (
          <button
            id={'result-' + n}
            key={r.id}
            className={highlight === n ? 'picked' : ''}
            onMouseMove={() => setHighlight(n)}
            onClick={r.run}
          >
            {r.icon}
            <span>{r.title}</span>
            {highlight === n && <Check size={15} />}
          </button>
        ))}
        {!results.length && <p className="empty">No matching issues or projects.</p>}
      </div>
      <div className="modal-foot">
        <button className="link" onClick={() => open({ type: 'create' })}>
          <Plus size={15} />
          Create issue
        </button>
      </div>
    </Modal>
  )
}

export function Overlays({ panel }: { panel: NonNullable<Overlay> }) {
  const { project, data } = useApp()
  switch (panel.type) {
    case 'resetDemo':
      return liveDemo ? <ResetDemo /> : null
    case 'access':
    case 'editProject': {
      const target = data.projects.find((p) => p.key === panel.project)
      if (!target || !data.me.admin) return null
      return panel.type === 'access' ? <AccessPanel project={target} /> : <ProjectForm project={target} />
    }
    case 'security':
      return liveDemo ? null : <SecurityPanel />
    case 'issue':
    case 'create':
      return (
        <Suspense
          fallback={
            <Modal label="Opening issue">
              <div className="pad">Opening issue…</div>
            </Modal>
          }
        >
          <IssueEditor panel={panel} />
        </Suspense>
      )
    case 'agent':
      return liveDemo ? null : <Agent prompt={panel.prompt} />
    case 'search':
      return <SearchPanel />
    case 'team':
      return <Team />
    case 'developer':
      return liveDemo ? null : <DeveloperAccess />
    case 'settings':
      return <Settings />
    case 'project':
      return <ProjectForm />
    case 'plan':
      return <SprintForm finish={false} plan planId={panel.planId} />
    case 'sprint':
    case 'finish':
      return <SprintForm finish={panel.type === 'finish'} />
    case 'history':
      return (
        <Modal label="Sprint history" className="history">
          <ModalTitle>Sprint history</ModalTitle>
          <div className="pad stack">
            {!project.sprints.some((s) => s.closed) && (
              <p className="empty">Completed sprints will appear here.</p>
            )}
            {project.sprints
              .filter((s) => s.closed)
              .map((s) => (
                <div key={s.id}>
                  <h3>
                    {s.name} · {shortDate(s.start)} – {shortDate(s.end)}
                  </h3>
                  <IssueList issues={data.issues.filter((i) => i.sprint === s.id)} />
                </div>
              ))}
          </div>
        </Modal>
      )
  }
}
