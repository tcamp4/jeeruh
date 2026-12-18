import { useRef, useState } from 'react'
import type { DragEvent } from 'react'
import {
  CalendarDays,
  Check,
  Columns3,
  Ellipsis,
  Filter,
  List,
  ListFilter,
  ListTodo,
  MessageSquare,
  Paperclip,
  Plus,
  Search,
  SlidersHorizontal,
  X,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  Link2,
} from 'lucide-react'
import {
  active,
  onBoard,
  blockers,
  byPriority,
  coverUrl,
  isoDay,
  kinds,
  priorities,
  shortDate,
  stages,
  config,
} from '../shared/model.ts'
import type { Issue, Status } from '../shared/model.ts'
import { Avatar, IssueKey, Labels, PriorityMark, StatusMark, useApp, useDismiss, useStored } from './ui.tsx'
import { RankArea, RankedRow } from './RankedList.tsx'
import { search as findIssues } from '../shared/search.ts'
import { Banner, BoardMode } from './Shell.tsx'

const views = [
  ['Columns', Columns3],
  ['List', List],
  ['Calendar', CalendarDays],
] as const
type View = (typeof views)[number][0]
const displayDefaults = {
  Labels: true,
  Covers: true,
  'Due dates': true,
  'Story points': false,
  'Hide done': false,
  Compact: false,
}
type Display = typeof displayDefaults
type Drop = { status: Status; before: string | null }
type Filters = {
  saved: string
  version: string
  component: string
  epic: string
  person: string
  priority: string
  kind: string
  label: string
  blocked: boolean
}
const noFilters: Filters = {
  saved: '',
  version: '',
  component: '',
  epic: '',
  person: '',
  priority: '',
  kind: '',
  label: '',
  blocked: false,
}

function IssueCard({
  issue,
  display,
  onDragStart,
  onDragEnd,
  dragging,
  before,
}: {
  issue: Issue
  display: Display
  dragging: boolean
  before: boolean
  onDragStart: (event: DragEvent) => void
  onDragEnd: () => void
}) {
  const { data, open, project } = useApp()
  const check = issue.checklist
  const due = display['Due dates'] && issue.due
  const waiting = blockers(issue, data.issues)
  return (
    <button
      className={'card' + (dragging ? ' dragging' : '') + (before ? ' before' : '')}
      data-issue={issue.id}
      draggable={project.role !== 'viewer'}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={() => open({ type: 'issue', id: issue.id })}
    >
      <span className="card-top">
        <IssueKey issue={issue} />
        <PriorityMark priority={issue.priority} />
      </span>
      {display.Covers && !display.Compact && issue.cover && (
        <img
          className="cover"
          loading="lazy"
          draggable="false"
          src={coverUrl(issue.cover)}
          alt={issue.cover === 'orbit' ? 'Orbit brand concept' : issue.cover.name}
        />
      )}
      <span className="card-title">{issue.title}</span>
      {display.Labels && !display.Compact && <Labels labels={issue.labels} />}
      <span className="card-bottom">
        {due && (
          <span className={issue.status !== 'Done' && due < isoDay() ? 'overdue' : ''}>
            <CalendarDays />
            {shortDate(due)}
          </span>
        )}
        {check.length > 0 && (
          <span title="Checklist">
            <ListTodo />
            {check.filter((c) => c.done).length}/{check.length}
          </span>
        )}
        {issue.comments.length > 0 && (
          <span title="Comments">
            <MessageSquare />
            {issue.comments.length}
          </span>
        )}
        {(issue.cover || !!issue.files?.length) && (
          <span title="Attachments">
            <Paperclip />
            {Number(!!issue.cover) + (issue.files?.length ?? 0)}
          </span>
        )}
        {waiting.length > 0 && (
          <span className="waiting" title={'Blocked by ' + waiting.map((i) => i.id).join(', ')}>
            <Link2 />
            {waiting.length}
          </span>
        )}
        {display['Story points'] && (
          <span className="points" title="Story points">
            {issue.points}
          </span>
        )}
        <Avatar person={data.members.find((m) => m.id === issue.assignee)} size={24} />
      </span>
    </button>
  )
}

function Column({
  status,
  issues,
  display,
  dragging,
  setDragging,
  drop,
  setDrop,
  sorted,
}: {
  status: Status
  issues: Issue[]
  display: Display
  dragging: string | null
  drop: Drop | null
  setDragging: (v: string | null) => void
  setDrop: (d: Drop | null) => void
  sorted: boolean
}) {
  const { open, act, notify, project, data, kanban } = useApp()
  const [menu, setMenu] = useState(false)
  const ref = useDismiss(() => setMenu(false))
  const limit = config(project).columns.find((c) => c.name === status)?.limit
  const total = limit
    ? data.issues.filter((i) => i.status === status && onBoard(project, i, kanban)).length
    : issues.length
  const create = () => {
    open({ type: 'create', status, backlog: kanban })
    setMenu(false)
  }
  function end() {
    setDragging(null)
    setDrop(null)
  }
  function target(e: DragEvent) {
    if (!dragging) return
    e.preventDefault()
    const cards = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-issue]:not(.dragging)'))
    const before = sorted
      ? null
      : (cards.find((card) => {
          const rect = card.getBoundingClientRect()
          return e.clientY < rect.top + rect.height * 0.5
        })?.dataset.issue ?? null)
    if (drop?.status !== status || drop?.before !== before) setDrop({ status, before })
  }
  return (
    <section
      className={'column' + (drop?.status === status ? ' hovered' : '')}
      onDragOver={target}
      onDrop={(e) => {
        e.preventDefault()
        if (dragging && drop && !(sorted && issues.some((i) => i.id === dragging))) {
          void act({ type: 'move', id: dragging, status, before: drop.before, kanban })
        }
        end()
      }}
    >
      <div className="column-head">
        <StatusMark status={status} />
        <h2>{status}</h2>
        <span
          title={limit ? 'Visible issues before filters / WIP limit' : undefined}
          className={'count' + (limit && total > limit ? ' over-limit' : '')}
        >
          {limit ? total + ' / ' + limit : issues.length}
        </span>
        <div ref={ref} className="anchor">
          <button
            disabled={project.role === 'viewer'}
            aria-label={status + ' options'}
            className="icon"
            onClick={() => setMenu(!menu)}
          >
            <Ellipsis />
          </button>
          {menu && (
            <div className="menu">
              <button disabled={project.role === 'viewer'} onClick={create}>
                <Plus />
                Create issue
              </button>
              <button
                onClick={async () => {
                  setMenu(false)
                  try {
                    await navigator.clipboard.writeText(issues.map((i) => i.id + ' ' + i.title).join('\n'))
                    notify('Issue list copied')
                  } catch {
                    notify('Clipboard is unavailable in this browser')
                  }
                }}
                disabled={!issues.length || data.security.hardened}
              >
                <List />
                Copy issue list
              </button>
            </div>
          )}
        </div>
        <button
          className="icon"
          aria-label={'Add issue to ' + status}
          disabled={project.role === 'viewer'}
          onClick={create}
        >
          <Plus />
        </button>
      </div>
      <div className="cards">
        {issues.map((i) => (
          <IssueCard
            key={i.id}
            issue={i}
            display={display}
            dragging={dragging === i.id}
            before={drop?.before === i.id}
            onDragStart={(e) => {
              setDragging(i.id)
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', i.id)
            }}
            onDragEnd={end}
          />
        ))}
        <button
          className={'column-add' + (drop?.status === status && !drop.before ? ' before' : '')}
          disabled={project.role === 'viewer'}
          onClick={create}
        >
          <Plus size={16} />
          Add issue
        </button>
      </div>
    </section>
  )
}

export function IssueList({
  issues,
  backlog,
  empty = 'No issues here.',
}: {
  issues: Issue[]
  backlog?: boolean
  empty?: string
}) {
  const { data, open, project, act } = useApp()
  if (!issues.length) return <div className="empty">{empty}</div>
  return (
    <div className="issue-list">
      {issues.map((i) => (
        <RankedRow issue={i} key={i.id}>
          <button className="issue-row" onClick={() => open({ type: 'issue', id: i.id })}>
            <PriorityMark priority={i.priority} />
            <StatusMark status={i.status} />
            <IssueKey issue={i} />
            <b>{i.title}</b>
            <Labels labels={i.labels} />
            {i.due && <span className="row-date">{shortDate(i.due)}</span>}
            <span className="points">{i.points}</span>
            <Avatar person={data.members.find((m) => m.id === i.assignee)} />
          </button>
          {project.role !== 'viewer' && backlog !== undefined && project.sprints.some((s) => s.planned) ? (
            <select
              className="plan-move"
              aria-label={'Move ' + i.id + ' to sprint'}
              value={i.sprint ?? ''}
              onChange={(e) =>
                void act(
                  { type: 'update', id: i.id, fields: { sprint: e.target.value || null } },
                  'Sprint updated',
                )
              }
            >
              <option value="">Backlog</option>
              {project.sprints
                .filter((s) => !s.closed)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          ) : (
            project.role !== 'viewer' &&
            backlog !== undefined && (
              <button
                className="button small"
                onClick={() =>
                  void act(
                    { type: 'update', id: i.id, fields: { sprint: backlog ? active(project).id : null } },
                    backlog ? 'Added to sprint' : 'Moved to backlog',
                  )
                }
              >
                <ArrowUpRight size={14} />
                {backlog ? 'To sprint' : 'To backlog'}
              </button>
            )
          )}
        </RankedRow>
      ))}
    </div>
  )
}

function Calendar({ issues }: { issues: Issue[] }) {
  const { project, open, kanban } = useApp()
  const [cursor, setCursor] = useState(new Date(active(project).start))
  const month = cursor.getUTCMonth()
  const first = new Date(Date.UTC(cursor.getUTCFullYear(), month, 1))
  const offset = (first.getUTCDay() + 6) % 7
  const step = (delta: number) => setCursor(new Date(Date.UTC(first.getUTCFullYear(), month + delta, 1)))
  const undated = issues.filter((i) => !i.due)
  return (
    <div className="calendar">
      <div className="section-head">
        <h2>{first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2>
        <button className="icon" onClick={() => step(-1)} aria-label="Previous month">
          <ChevronLeft />
        </button>
        <button className="icon" onClick={() => step(1)} aria-label="Next month">
          <ChevronRight />
        </button>
      </div>
      <div className="calendar-grid">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
          <strong key={day}>{day}</strong>
        ))}
        {Array.from({ length: 42 }, (_, n) => {
          const day = isoDay(n - offset, first)
          return (
            <div
              key={day}
              className={day === isoDay() ? 'today' : new Date(day).getUTCMonth() !== month ? 'other' : ''}
            >
              <button
                className="cal-day"
                onClick={() => open({ type: 'create', due: day, backlog: kanban })}
                title="Create issue for this date"
              >
                {Number(day.slice(-2))}
              </button>
              {issues
                .filter((i) => i.due === day)
                .map((i) => (
                  <button
                    key={i.id}
                    title={i.title}
                    className="cal-issue"
                    onClick={() => open({ type: 'issue', id: i.id })}
                  >
                    {i.id} · {i.title}
                  </button>
                ))}
            </div>
          )
        })}
      </div>
      {undated.length > 0 && (
        <>
          <h3>No due date</h3>
          <IssueList issues={undated} />
        </>
      )}
    </div>
  )
}

export function Board() {
  const { data, project, open, kanban } = useApp()
  const [view, setView] = useState<View>('Columns')
  const [menu, setMenu] = useState('')
  const [filters, setFilters] = useState(noFilters)
  const [query, setQuery] = useState('')
  const [showSearch, setSearch] = useState(false)
  const [display, setDisplay] = useStored('display', displayDefaults)
  const [sort, setSort] = useStored('sort', 'Manual')
  const [dragging, setDragging] = useState<string | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  const ref = useDismiss(() => setMenu(''))
  const search = useRef<HTMLInputElement>(null)
  const toggleMenu = (name: string) => setMenu(menu === name ? '' : name)
  const sprint = data.issues.filter((i) => onBoard(project, i, kanban))
  const epics = data.issues.filter((i) => i.project === project.key && i.kind === 'Epic')
  const byId = new Map(data.issues.map((i) => [i.id, i]))
  const presets = (data.filters ?? []).filter((f) => !f.project || f.project === project.key)
  const saved = presets.find((f) => JSON.stringify([f.project, f.owner, f.name]) === filters.saved)
  let ids: Set<string> | undefined
  let invalid = false
  if (saved)
    try {
      ids = new Set(findIssues(data, saved.query).map((i) => i.id))
    } catch {
      invalid = true
    }

  const labels = [...new Set(sprint.flatMap((i) => i.labels))]
  const members = data.members
  const people = members.slice(0, members.length > 5 ? 4 : 5)
  const issues = sprint.filter(
    (i) =>
      (!display['Hide done'] || i.status !== 'Done') &&
      (!ids || ids.has(i.id)) &&
      !invalid &&
      (!filters.version || i.version === filters.version) &&
      (!filters.component || i.component === filters.component) &&
      (!filters.epic ||
        i.id === filters.epic ||
        i.parent === filters.epic ||
        byId.get(i.parent ?? '')?.parent === filters.epic) &&
      [i.id, i.title, i.sourceKey, i.component, i.version, i.description, ...i.labels]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase().trim()) &&
      (!filters.priority || i.priority === filters.priority) &&
      (!filters.kind || i.kind === filters.kind) &&
      (!filters.label || i.labels.includes(filters.label)) &&
      (!filters.person || (i.assignee ?? 'none') === filters.person) &&
      (!filters.blocked || blockers(i, data.issues).length > 0),
  )
  if (sort === 'Priority') issues.sort(byPriority)
  if (sort === 'Due date') issues.sort((a, b) => (a.due ?? 'z').localeCompare(b.due ?? 'z'))
  if (sort === 'Recently updated') issues.sort((a, b) => b.updated - a.updated)
  const nFilters = Object.values(filters).filter(Boolean).length
  const filter = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters({ ...filters, [key]: value })
  const selectPerson = (id: string) => filter('person', filters.person === id ? '' : id)
  const clear = () => {
    setQuery('')
    setFilters(noFilters)
    setSearch(false)
  }
  return (
    <div className="page board-page">
      {kanban ? (
        <div className="sprint-header">
          <div className="sprint-info">
            <div className="sprint-title">
              <h2>Continuous flow</h2>
              <span className="count">{sprint.length}</span>
            </div>
            <p className="hint">Active sprint and backlog · New work starts in the backlog</p>
          </div>
          <div className="sprint-buttons">
            <BoardMode />
          </div>
        </div>
      ) : (
        <Banner />
      )}
      <div className="toolbar">
        <div className="view-tabs">
          {views.map(([name, Icon]) => (
            <button key={name} aria-pressed={view === name} onClick={() => setView(name)}>
              <Icon />
              {name}
            </button>
          ))}
        </div>
        <div className="tools" ref={ref}>
          {!showSearch && (
            <div className="avatar-group">
              {people.map((p) => (
                <button
                  title={'Filter by ' + p.name}
                  key={p.id}
                  onClick={() => selectPerson(p.id)}
                  className={filters.person === p.id ? 'picked' : ''}
                >
                  <Avatar size={28} person={p} />
                </button>
              ))}
              {members.length > people.length && (
                <button className="more-people" title="All assignees" onClick={() => toggleMenu('people')}>
                  +{members.length - people.length}
                </button>
              )}
              {menu === 'people' && (
                <div className="menu left">
                  {members.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        selectPerson(p.id)
                        setMenu('')
                      }}
                    >
                      <Avatar person={p} />
                      {p.name}
                      {filters.person === p.id && <Check />}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      setMenu('')
                      open({ type: 'team' })
                    }}
                  >
                    <Plus />
                    Team members
                  </button>
                </div>
              )}
            </div>
          )}
          {!showSearch && <span className="tools-divider" />}
          {showSearch ? (
            <div className="board-search">
              <Search size={16} />
              <input
                ref={search}
                aria-label="Search board"
                placeholder="Search board…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setQuery('')
                    setSearch(false)
                  }
                }}
              />
              <button
                className="icon"
                aria-label="Close board search"
                onClick={() => {
                  setQuery('')
                  setSearch(false)
                }}
              >
                <X />
              </button>
            </div>
          ) : (
            <button
              className="icon board-search-open"
              title="Search board"
              aria-label="Search board"
              onClick={() => {
                setSearch(true)
                requestAnimationFrame(() => search.current?.focus())
              }}
            >
              <Search />
            </button>
          )}
          <div className="anchor">
            <button
              className={'tool' + (nFilters || menu === 'filter' ? ' active' : '')}
              aria-label="Filter"
              onClick={() => toggleMenu('filter')}
            >
              <ListFilter />
              <span>Filter</span>
              {nFilters > 0 && <b>{nFilters}</b>}
            </button>
            {menu === 'filter' && (
              <div className="menu form-menu">
                <div className="section-head">
                  <h3>Filter issues</h3>
                  <button className="link" onClick={clear}>
                    Reset
                  </button>
                </div>
                <label>
                  Assignee
                  <select value={filters.person} onChange={(e) => filter('person', e.target.value)}>
                    <option value="">Everyone</option>
                    <option value="none">Unassigned</option>
                    {members.map((p) => (
                      <option value={p.id} key={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                {(
                  [
                    ['priority', 'Priority', priorities],
                    ['kind', 'Type', kinds],
                    ['label', 'Label', labels],
                    ['version', 'Fix version', (project.versions ?? []).map((v) => v.name)],
                    ['component', 'Component', config(project).components],
                  ] as const
                )
                  .filter(([key, , values]) => !['version', 'component'].includes(key) || values.length)
                  .map(([key, text, values]) => (
                    <label key={key}>
                      {text}
                      <select value={filters[key]} onChange={(e) => filter(key, e.target.value)}>
                        <option value="">All</option>
                        {values.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                  ))}
                {!!epics.length && (
                  <label>
                    Epic
                    <select value={filters.epic} onChange={(e) => filter('epic', e.target.value)}>
                      <option value="">All</option>
                      {epics.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.id} · {i.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!!presets.length && (
                  <label>
                    Saved filter
                    <select value={filters.saved} onChange={(e) => filter('saved', e.target.value)}>
                      <option value="">All</option>
                      {presets.map((f) => (
                        <option
                          key={JSON.stringify([f.project, f.owner, f.name])}
                          value={JSON.stringify([f.project, f.owner, f.name])}
                        >
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="check">
                  <input
                    type="checkbox"
                    checked={filters.blocked}
                    onChange={(e) => filter('blocked', e.target.checked)}
                  />
                  Blocked only
                </label>
                <button className="button primary" onClick={() => setMenu('')}>
                  Show {issues.length} issues
                </button>
              </div>
            )}
          </div>
          <div className="anchor">
            <button
              className={'tool' + (menu === 'display' ? ' active' : '')}
              onClick={() => toggleMenu('display')}
              aria-label="Display"
            >
              <SlidersHorizontal />
              <span>Display</span>
            </button>
            {menu === 'display' && (
              <div className="menu form-menu display-menu">
                <label>
                  Order by
                  <select value={sort} onChange={(e) => setSort(e.target.value)}>
                    {['Manual', 'Priority', 'Due date', 'Recently updated'].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                {(Object.keys(displayDefaults) as (keyof Display)[]).map((key) => (
                  <label key={key} className="check">
                    <input
                      type="checkbox"
                      checked={display[key]}
                      onChange={() => setDisplay({ ...display, [key]: !display[key] })}
                    />
                    {key}
                  </label>
                ))}
                <button
                  className="link"
                  onClick={() => {
                    setDisplay(displayDefaults)
                    setSort('Manual')
                  }}
                >
                  Restore defaults
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      {(nFilters > 0 || query) && (
        <div className="active-filters">
          <Filter size={14} />
          Showing {issues.length} of {sprint.length}
          {saved && ' · ' + saved.name}
          {invalid && ' · Check saved query'}
          {filters.person && ' · ' + (members.find((m) => m.id === filters.person)?.name ?? 'Unassigned')}
          <button className="link" onClick={clear}>
            Clear all <X size={14} />
          </button>
        </div>
      )}
      {view === 'Columns' ? (
        <div className={'board-scroll' + (stages(project).length > 4 ? ' expanded-board' : '')}>
          <div className={'board' + (display.Compact ? ' compact' : '')}>
            {stages(project)
              .filter((s) => s !== 'Done' || !display['Hide done'])
              .map((status) => (
                <Column
                  key={status}
                  status={status}
                  issues={issues.filter((i) => i.status === status)}
                  display={display}
                  dragging={dragging}
                  setDragging={setDragging}
                  drop={drop}
                  setDrop={setDrop}
                  sorted={sort !== 'Manual'}
                />
              ))}
          </div>
        </div>
      ) : view === 'List' ? (
        <RankArea issues={issues} manual={() => setSort('Manual')}>
          <IssueList issues={issues} />
        </RankArea>
      ) : (
        <Calendar issues={issues} />
      )}
    </div>
  )
}
