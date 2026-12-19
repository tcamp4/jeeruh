import { receives } from '../shared/model.ts'
import { useState } from 'react'
import { CheckCheck, GitFork, Plus, RotateCcw } from 'lucide-react'
import { active, blockers, daysBetween, isoDay, points, ripple, shortDate } from '../shared/model.ts'
import type { Issue } from '../shared/model.ts'
import { Avatar, Spark, StatusMark, liveDemo, request, useApp } from './ui.tsx'
import { IssueList } from './Board.tsx'
import { ProjectSetup } from './ProjectSetup.tsx'
import { Issues } from './Issues.tsx'
import { Releases, Reports } from './Planning.tsx'
import { RankArea } from './RankedList.tsx'
import { Banner } from './Shell.tsx'

function Backlog({ issues }: { issues: Issue[] }) {
  const { project, open, data } = useApp()
  const [query, setQuery] = useState('')
  const matches = issues.filter((i) => (i.id + ' ' + i.title).toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="page secondary">
      <div className="section-head backlog-head">
        <h2>Plan your sprint</h2>
        {data.me.admin && (
          <button className="button" onClick={() => open({ type: 'plan' })}>
            <Plus size={15} />
            Plan sprint
          </button>
        )}
        <button
          className="button"
          disabled={project.role === 'viewer'}
          onClick={() => open({ type: 'create', kind: 'Epic', backlog: true })}
        >
          Create epic
        </button>
        {!liveDemo && (
          <button
            className="button ask"
            onClick={() => open({ type: 'agent', prompt: 'Triage the backlog' })}
          >
            <Spark />
            Triage backlog
          </button>
        )}
        <input
          className="mini-search"
          type="search"
          placeholder="Filter issues…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <RankArea>
        {[active(project), ...project.sprints.filter((s) => s.planned), null].map((sprint) => {
          const backlog = !sprint
          const list = matches.filter((i) => i.sprint === (sprint?.id ?? null))
          return (
            <section className="plan-group" data-plan-id={sprint?.id ?? ''} key={sprint?.id ?? 'backlog'}>
              <div className="section-head">
                <h3>{sprint?.name ?? 'Backlog'}</h3>
                <span className="count">{list.length}</span>
                <span className="hint">{points(list)} pts</span>
                {sprint?.planned && (
                  <>
                    <span className="pill">Planned</span>
                    {data.me.admin && (
                      <button className="link" onClick={() => open({ type: 'plan', planId: sprint.id })}>
                        Edit plan
                      </button>
                    )}
                  </>
                )}
                <button
                  className="button small"
                  disabled={project.role === 'viewer'}
                  onClick={() => open({ type: 'create', backlog, sprint: sprint?.id })}
                >
                  <Plus size={16} />
                  Add issue
                </button>
              </div>
              {sprint?.goal && <p className="plan-goal">{sprint.goal}</p>}
              <IssueList issues={list} backlog={backlog} />
            </section>
          )
        })}
      </RankArea>
    </div>
  )
}

function Timeline({ issues }: { issues: Issue[] }) {
  const { project, open } = useApp()
  const period = active(project)
  const span = daysBetween(period.start, period.end) + 1
  const [week, setWeek] = useState(0)
  const start = isoDay(week, new Date(period.start))
  const days = Math.min(span - week, 21)
  const dated = issues.filter((i) => i.due).sort((a, b) => String(a.due).localeCompare(String(b.due)))
  const undated = issues.filter((i) => !i.due)
  return (
    <div className="page secondary">
      <Banner />
      <div className="section-head">
        <h2>Sprint deadlines</h2>
        {span > 21 && (
          <div className="inline-actions">
            <button className="button small" disabled={!week} onClick={() => setWeek(week - 21)}>
              Earlier
            </button>
            <button className="button small" disabled={week + 21 >= span} onClick={() => setWeek(week + 21)}>
              Later
            </button>
          </div>
        )}
      </div>
      <div className="timeline-wrap">
        <div className="timeline" style={{ minWidth: 285 + 38 * days }}>
          <div className="timeline-head">
            <span>Issue</span>
            {Array.from({ length: days }, (_, i) => {
              const date = isoDay(i, new Date(start))
              return (
                <span key={date} className={date === isoDay() ? 'now' : ''}>
                  {shortDate(date)}
                </span>
              )
            })}
          </div>
          {dated.map((issue) => {
            const due = issue.due as string
            const index = daysBetween(start, due)
            return (
              <button
                key={issue.id}
                className="time-row"
                onClick={() => open({ type: 'issue', id: issue.id })}
              >
                <span>
                  <StatusMark status={issue.status} />
                  <b>{issue.title}</b>
                </span>
                <span className="time-track" style={{ backgroundSize: 100 / days + '% 100%' }}>
                  <span
                    className={
                      'time-bar' + (issue.status === 'Done' ? ' complete' : due < isoDay() ? ' late' : '')
                    }
                    style={{ width: (Math.max(1, Math.min(index + 1, days)) / days) * 100 + '%' }}
                  />
                  <small
                    style={{
                      left: 'clamp(2px, calc(' + ((index + 1) / days) * 100 + '% - 50px), 100% - 50px)',
                    }}
                  >
                    {shortDate(due)}
                  </small>
                </span>
              </button>
            )
          })}
        </div>
      </div>
      {dated.length === 0 && <p className="empty">Set a due date on an issue to see it here.</p>}
      <div className="section-head">
        <h3>No due date</h3>
      </div>
      <IssueList issues={undated} />
    </div>
  )
}

function Insights({ issues }: { issues: Issue[] }) {
  const { data, project, open } = useApp()
  const openIssues = issues.filter((i) => i.status !== 'Done')
  const [away, setAway] = useState('')
  const [capacity, setCapacity] = useState(8)
  const owners = data.members.map((member) => {
    const work = openIssues.filter((i) => i.assignee === member.id)
    return { member, work, load: points(work), limit: member.id === away ? 0 : capacity }
  })
  const direct = openIssues.filter((i) => i.assignee === away)
  const impacted = new Set(direct.flatMap((i) => ripple(i.id, openIssues).map((d) => d.id)))
  const downstream = openIssues.filter((i) => !direct.includes(i) && impacted.has(i.id))
  const unassigned = openIssues.filter((i) => !i.assignee)
  const overflow = owners.reduce((n, p) => n + Math.max(0, p.load - p.limit), 0)
  const max = Math.max(1, ...owners.map((o) => o.load), capacity)
  const blocked = openIssues.filter((i) => blockers(i, data.issues).length)
  const remaining = owners.reduce((n, p) => n + p.limit, 0)
  return (
    <div className="page secondary">
      <div className="section-head">
        <h2>{active(project).name} insights</h2>
        {!liveDemo && (
          <button
            className="button ask"
            onClick={() => open({ type: 'agent', prompt: 'Give me a sprint brief' })}
          >
            <Spark />
            Sprint brief
          </button>
        )}
      </div>
      <div className="metrics">
        {[
          ['Issues complete', issues.length - openIssues.length + ' / ' + issues.length],
          ['Points left', points(openIssues)],
          ['Blocked issues', blocked.length],
          ['Unassigned', unassigned.length],
        ].map(([name, value]) => (
          <div key={name}>
            <span>{name}</span>
            <b>{value}</b>
          </div>
        ))}
      </div>
      <section className="lab">
        <div className="section-head">
          <h2>What if?</h2>
          <button
            className="link"
            onClick={() => {
              setCapacity(8)
              setAway('')
            }}
          >
            <RotateCcw size={14} />
            Reset
          </button>
        </div>
        <p className="hint">Simulate a change in capacity. Your assignments stay as they are.</p>
        <div className="scenario">
          <label>
            Remaining capacity per person · {capacity} pts
            <input
              type="range"
              min={0}
              max={24}
              value={capacity}
              onChange={(e) => setCapacity(+e.target.value)}
            />
          </label>
          <label>
            Unavailable teammate
            <select value={away} onChange={(e) => setAway(e.target.value)}>
              <option value="">Everyone available</option>
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="loads">
          {owners.map(({ member, limit, load }) => (
            <div key={member.id} className="load">
              <div>
                <Avatar person={member} />
                {member.name}
              </div>
              <span className="load-track">
                <i className={load > limit ? 'over' : ''} style={{ width: (load / max) * 100 + '%' }} />
                <i className="limit" style={{ left: (limit / max) * 100 + '%' }} />
              </span>
              <b>
                {load} / {limit} pts
              </b>
            </div>
          ))}
        </div>
        <div className="notice">
          <strong>
            {remaining < points(openIssues)
              ? points(openIssues) - remaining + ' pts over team capacity'
              : remaining - points(openIssues) + ' pts of spare team capacity'}
          </strong>
          <p>
            {overflow} assigned points exceed individual limits. {points(unassigned)} points still need
            owners.
          </p>
          {away && (
            <p>
              Direct assignments · {direct.length}. Additional issues depending on this work ·{' '}
              {downstream.length}.
            </p>
          )}
        </div>
        {away && (
          <IssueList issues={[...direct, ...downstream]} empty="No open work depends on this teammate." />
        )}
      </section>
      <div className="section-head">
        <h2>Blocked issues</h2>
        {!liveDemo && (
          <button
            className="button"
            onClick={() => open({ type: 'agent', prompt: 'Trace our biggest blockers' })}
          >
            <GitFork size={16} />
            Trace impact
          </button>
        )}
      </div>
      <IssueList issues={blocked} empty="Nothing is blocked." />
    </div>
  )
}

function Inbox({ refresh }: { refresh: () => Promise<void> }) {
  const { data, open, notify } = useApp()
  const messages = data.activity.filter((e) => receives(e, data.me.id))
  return (
    <div className="page secondary">
      <div className="section-head">
        <h2>Notifications</h2>
        <button
          className="button"
          disabled={!messages.some((e) => e.time > data.me.readAt)}
          onClick={async () => {
            try {
              await request('read', {})
              await refresh()
            } catch (e) {
              notify((e as Error).message)
            }
          }}
        >
          <CheckCheck size={17} />
          Mark all as read
        </button>
      </div>
      {messages.length === 0 && <div className="empty">You’re all caught up.</div>}
      {messages.map((e, i) => {
        const actor = data.members.find((m) => m.id === e.actor)
        return (
          <button
            className="notification"
            key={i}
            disabled={!data.issues.some((issue) => issue.id === e.issue)}
            onClick={() => open({ type: 'issue', id: e.issue })}
          >
            <Avatar person={actor} size={33} />
            <span>
              <b>{actor?.name ?? 'Former member'}</b> {e.message}
              <small>
                {e.issue} · {e.title}
              </small>
            </span>
            {e.time > data.me.readAt && <i />}
            <small>{new Date(e.time).toLocaleDateString()}</small>
          </button>
        )
      })}
    </div>
  )
}

export function Views({ refresh }: { refresh: () => Promise<void> }) {
  const { page, data, project } = useApp()
  const projectIssues = data.issues.filter((i) => i.project === project.key)
  const sprint = projectIssues.filter((i) => i.sprint === active(project).id)
  const mine = data.issues.filter((i) => i.assignee === data.me.id)
  switch (page) {
    case 'Issues':
      return <Issues />
    case 'Project settings':
      return data.me.admin ? <ProjectSetup /> : <div className="empty">Owner access required.</div>
    case 'Releases':
      return <Releases issues={projectIssues} />
    case 'Reports':
      return <Reports issues={projectIssues} />
    case 'Backlog':
      return <Backlog issues={projectIssues} />
    case 'Timeline':
      return <Timeline issues={sprint} />
    case 'Insights':
      return <Insights issues={sprint} />
    case 'Inbox':
      return <Inbox refresh={refresh} />
    default:
      return (
        <div className="page secondary">
          {['Open', 'Done'].map((label) => {
            const list = mine.filter((i) => (i.status === 'Done') === (label === 'Done'))
            return (
              <div key={label}>
                <div className="section-head">
                  <h2>{label}</h2>
                  <span className="count">{list.length}</span>
                </div>
                <IssueList issues={list} empty="No assigned issues." />
              </div>
            )
          })}
        </div>
      )
  }
}
