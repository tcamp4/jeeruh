import { useState } from 'react'
import { ArrowUpRight, CalendarDays, Check, ChevronDown, Flag, Plus, Rocket } from 'lucide-react'
import { active, blockers, duration, isoDay, points, stages } from '../shared/model.ts'
import type { Issue, Release } from '../shared/model.ts'
import { reportRows, burndown, velocity } from '../shared/reports.ts'
import { search } from '../shared/search.ts'
import { useApp, StatusMark } from './ui.tsx'
import { IssueList } from './Board.tsx'

function ReleaseForm({ version, close }: { version?: Release; close: () => void }) {
  const { act, data, project, busy } = useApp()
  const [revision] = useState(data.revision)
  const [name, setName] = useState(version?.name ?? '')
  const [date, setDate] = useState(version?.date ?? '')
  const [notes, setNotes] = useState(version?.notes ?? '')
  const [released, setReleased] = useState(!!version?.released)
  const pending = data.issues.filter(
    (i) => i.project === project.key && i.version === version?.name && i.status !== 'Done',
  )
  return (
    <form
      className="pro-box setup"
      onSubmit={async (e) => {
        e.preventDefault()
        if (
          await act(
            {
              type: 'version',
              project: project.key,
              name,
              date: date || null,
              notes,
              released,
              create: !version,
            },
            version ? 'Release updated' : 'Version created',
            revision,
          )
        )
          close()
      }}
    >
      <h3>{version ? 'Manage release' : 'New version'}</h3>
      <div className="pro-group">
        <label>
          Version name
          <input
            required
            maxLength={60}
            disabled={!!version}
            placeholder="v1.0.0"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Target date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      <label>
        Release notes
        <textarea
          rows={3}
          maxLength={2000}
          placeholder="What’s changing for users?"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      {version && (
        <label className="check">
          <input type="checkbox" checked={released} onChange={(e) => setReleased(e.target.checked)} />
          Mark as released
        </label>
      )}
      {released && pending.length > 0 && (
        <p className="notice">{pending.length} unfinished issues will remain linked to this release.</p>
      )}
      {revision !== data.revision && <p className="error">Workspace changed. Reopen this form.</p>}
      <div className="pro-tools">
        <button className="button primary" disabled={busy || !name.trim() || revision !== data.revision}>
          {version ? 'Save release' : 'Create version'}
        </button>
        <button type="button" className="button" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  )
}
export function Releases({ issues }: { issues: Issue[] }) {
  const { data, project, open } = useApp()
  const [edit, setEdit] = useState<Release | null>()
  const versions = project.versions ?? []
  const [tab, setTab] = useState('All')
  const list = versions.filter((v) => tab === 'All' || (tab === 'Released') === !!v.released)
  return (
    <div className="page pro">
      <div className="pro-head">
        <div>
          <h2>Releases</h2>
          <p>Track scope, readiness and release notes across sprints.</p>
        </div>
        {data.me.admin && (
          <button className="button primary" onClick={() => setEdit(null)}>
            <Plus />
            New version
          </button>
        )}
      </div>
      {edit !== undefined && (
        <ReleaseForm key={edit?.name ?? ''} version={edit ?? undefined} close={() => setEdit(undefined)} />
      )}
      <div className="pro-tabs">
        {['All', 'Unreleased', 'Released'].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {!list.length && (
        <div className="empty pro-empty">
          <Rocket size={32} />
          <h3>No {tab === 'All' ? '' : tab.toLowerCase() + ' '}versions yet</h3>
          <p>
            {data.me.admin
              ? 'Create a version and choose it under Fix version on an issue.'
              : 'Versions created by the workspace owner appear here.'}
          </p>
        </div>
      )}
      {list.map((v) => {
        const rows = issues.filter((i) => i.version === v.name),
          done = rows.filter((i) => i.status === 'Done')
        const blocked = rows.filter((i) => i.status !== 'Done' && blockers(i, issues).length)
        const percent = rows.length ? Math.round((done.length / rows.length) * 100) : 0
        return (
          <section key={v.name} className="pro-box release-card">
            <div className="pro-head">
              <div>
                <h3>
                  <Rocket size={17} />
                  {v.name}
                  <span className={'pill' + (v.released ? ' good' : '')}>
                    {v.released ? 'Released' : 'Unreleased'}
                  </span>
                </h3>
                <p>
                  {v.released
                    ? 'Released ' + isoDay(0, new Date(v.released))
                    : v.date
                      ? 'Target ' + v.date
                      : 'No target date'}
                </p>
              </div>
              {!v.released && project.role === 'editor' && (
                <button
                  className="button"
                  onClick={() => open({ type: 'create', version: v.name, backlog: true })}
                >
                  <Plus />
                  Add issue
                </button>
              )}
              {data.me.admin && (
                <button className="button" onClick={() => setEdit(v)}>
                  Manage release
                </button>
              )}
            </div>
            {!!v.notes && <p className="release-notes">{v.notes}</p>}
            <div className="meter">
              <div style={{ width: percent + '%' }} />
            </div>
            <div className="pro-row">
              <b>{percent}% complete</b>
              <span>
                {done.length} / {rows.length} issues · {points(rows)} pts
              </span>
              {!!blocked.length && <span className="error">{blocked.length} blocked</span>}
            </div>
            <details>
              <summary>
                <ChevronDown size={15} />
                View scope
              </summary>
              <IssueList issues={rows} />
            </details>
          </section>
        )
      })}
    </div>
  )
}

export function Reports({ issues }: { issues: Issue[] }) {
  const { project, data, open } = useApp()
  const [id, choose] = useState(active(project).id)
  const sprints = project.sprints.filter((s) => !s.planned)
  const sprint = sprints.find((s) => s.id === id) ?? active(project)
  const rows = reportRows(sprint, issues)
  const remaining = rows.filter((i) => i.status !== 'Done')
  const closed = sprints
    .filter((s) => s.closed)
    .slice(0, 8)
    .reverse()
    .map((s) => velocity(s, issues))
  const series = burndown(sprint, issues)
  const max = Math.max(1, ...series.map((d) => d.total))
  const maxVelocity = Math.max(1, ...closed.map((s) => Math.max(s.committed ?? 0, s.completed)))
  const [metric, pick] = useState<'remaining' | 'total'>('remaining')
  const x = (n: number) => (series.length === 1 ? 500 : 20 + (480 * n) / (series.length - 1))
  const y = (n: number) => 163 - (144 * n) / max
  const path = series.map((d, n) => (n ? 'L' : 'M') + x(n) + ' ' + y(d[metric])).join(' ')
  const work = rows.flatMap((i) => i.worklog ?? []).reduce((sum, w) => sum + w.minutes, 0)
  const [status, select] = useState('')
  const cards = (data.filters ?? []).filter((f) => !f.project || f.project === project.key)
  return (
    <div className="page pro">
      <div className="pro-head">
        <div>
          <h2>Delivery reports</h2>
          <p>{sprint.goal || 'Sprint progress and team throughput for ' + project.name}</p>
        </div>
        <select aria-label="Report sprint" value={sprint.id} onChange={(e) => choose(e.target.value)}>
          {sprints.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
              {s.closed ? ' · Closed' : ''}
            </option>
          ))}
        </select>
      </div>
      <div className="pro-stats">
        {(
          [
            ['Scope', points(rows) + ' pts', rows.length + ' issues', Flag],
            [
              'Completed',
              points(rows) - points(remaining) + ' pts',
              rows.length - remaining.length + ' issues',
              Check,
            ],
            [
              'Blocked',
              remaining.filter((i) => blockers(i, issues).length).length,
              'Blocked issues',
              ArrowUpRight,
            ],
            [
              'Time logged',
              duration(work),
              'Against ' + duration(rows.reduce((n, i) => n + (i.estimate ?? 0), 0)) + ' estimated',
              CalendarDays,
            ],
          ] as const
        ).map(([label, value, note, Icon]) => (
          <div key={String(label)}>
            <span>{String(label)}</span>
            <Icon size={16} />
            <strong>{String(value)}</strong>
            <small>{String(note)}</small>
          </div>
        ))}
      </div>
      <div className="chart-grid">
        <section className="pro-box">
          <div className="pro-head">
            <div>
              <h3>Sprint burndown</h3>
              <p>Story points · daily close (UTC)</p>
            </div>
            <select
              aria-label="Chart metric"
              value={metric}
              onChange={(e) => pick(e.target.value as typeof metric)}
            >
              <option value="remaining">Remaining</option>
              <option value="total">Total scope</option>
            </select>
          </div>
          <svg
            viewBox="0 0 530 185"
            className="trend"
            role="img"
            aria-label={'Points ' + metric + ' over time'}
          >
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <path d={'M20 ' + y(f * max) + ' H500'} stroke="#e4e5ed" strokeDasharray="4 4" />
                <text x={18} y={y(f * max) - 4}>
                  {Number((f * max).toFixed(1))}
                </text>
              </g>
            ))}
            {series.length > 1 && (
              <>
                <path d={path + ' L500 163 L20 163 Z'} fill="#7045ef10" />
                <path d={path} stroke="var(--accent)" strokeWidth="2.5" fill="none" />
              </>
            )}
            {series.map((d, n) => (
              <circle key={d.day} cx={x(n)} cy={y(d[metric])} r={4} fill="var(--accent)">
                <title>
                  {d.day} · {d[metric]} pts
                </title>
              </circle>
            ))}
          </svg>
          <div className="chart-caption">
            <span>{series.length > 1 ? series[0].day : 'First observation'}</span>
            <b>
              {series.at(-1)!.day} · {series.at(-1)![metric]} pts
            </b>
          </div>
          <details>
            <summary>View daily data</summary>
            {series.map((d) => (
              <div className="pro-row" key={d.day}>
                <span>{d.day}</span>
                <b>{d.remaining} left</b>
                <span>{d.total} total</span>
              </div>
            ))}
          </details>
        </section>
        <section className="pro-box">
          <h3>Workflow breakdown</h3>
          <p>Choose a status to inspect its issues.</p>
          {stages(project).map((s) => {
            const count = rows.filter((i) => i.status === s).length
            return (
              <button
                className="stage-row"
                key={s}
                aria-pressed={s === status}
                onClick={() => select(s === status ? '' : s)}
              >
                <StatusMark status={s} />
                {s}
                <span className="meter">
                  <span
                    style={{
                      width: (rows.length ? (count / rows.length) * 100 : 0) + '%',
                      background: s === 'Done' ? '#22bd94' : undefined,
                    }}
                  />
                </span>
                <b>{count}</b>
              </button>
            )
          })}
        </section>
      </div>
      {status && <IssueList issues={rows.filter((r) => r.status === status)} />}
      <section className="pro-box">
        <h3>Velocity</h3>
        <p>Committed and delivered points across the last eight closed sprints.</p>
        {closed.map((s, n) => (
          <div className="velocity" key={n}>
            <b>{s.name}</b>
            <div>
              <div style={{ width: ((s.committed ?? 0) * 100) / maxVelocity + '%' }} />
              <div style={{ width: (s.completed * 100) / maxVelocity + '%' }} />
            </div>
            <span>
              {s.committed ?? '—'} planned · {s.completed} done
            </span>
          </div>
        ))}
        {!closed.length && <p className="hint">Your first comparison will appear when a sprint closes.</p>}
      </section>
      {!!cards.length && (
        <section className="pro-box">
          <h3>Saved filter results</h3>
          <p>Live results across all projects you can see.</p>
          {cards.map((f, index) => {
            try {
              const results = search(data, f.query)
              return (
                <details key={index}>
                  <summary>
                    {f.name} · {results.length} issues
                  </summary>
                  <p>{f.query}</p>
                  {results.slice(0, 10).map((i) => (
                    <button key={i.id} className="pro-row" onClick={() => open({ type: 'issue', id: i.id })}>
                      {i.id}
                      <b>{i.title}</b>
                      <ArrowUpRight size={15} />
                    </button>
                  ))}
                </details>
              )
            } catch {
              return <p key={index}>{f.name} · Check the saved query</p>
            }
          })}
        </section>
      )}
      <p className="hint">
        Only visible work is included. Closed sprints use recorded scope and status. Time logs and
        dependencies reflect the current issue. Historical points start at the first observation. Deleted
        issues are excluded.
      </p>
    </div>
  )
}
