import { useMemo, useState } from 'react'
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  ListFilter,
  PenLine,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { config, isClosed, isoDay, priorities, stages, shortDate } from '../shared/model.ts'
import type { Issue, IssueFields, Proposal } from '../shared/model.ts'
import { previewCSV } from '../shared/csv.ts'
import { search } from '../shared/search.ts'
import { Avatar, IssueKey, Modal, PriorityMark, StatusMark, request, useApp } from './ui.tsx'
type Close = () => void
function Heading({ title, close }: { title: string; close: Close }) {
  return (
    <div className="modal-title">
      <h2>{title}</h2>
      <button className="icon" type="button" aria-label="Close" onClick={close}>
        <X />
      </button>
    </div>
  )
}
function ImportDialog({ close, done }: { close: Close; done: Close }) {
  const { data, project, act, notify, busy } = useApp()
  const [text, setText] = useState('')
  const [mapping, setMapping] = useState(new Map<string, string>())
  const [checked, setChecked] = useState<number>()
  const confirmed = checked === data.revision
  const confirm = (v: boolean) => setChecked(v ? data.revision : undefined)
  const result = useMemo(() => {
    if (!text) return
    try {
      return previewCSV(text, project, data, mapping)
    } catch (e) {
      return (e as Error).message
    }
  }, [text, project, data, mapping])
  const map = (key: string, value: string) => {
    confirm(false)
    setMapping(new Map(mapping).set(key, value))
  }
  return (
    <Modal label="Import Jira CSV" className="wide-sheet" close={close}>
      <Heading title={'Import Jira CSV into ' + project.name} close={close} />
      <div className="pad stack">
        <p className="hint">
          Export a UTF-8 CSV with Issue key and Summary. Select up to 500 rows. The file is parsed in your
          browser. Only mapped fields are submitted.
        </p>
        <label>
          Jira CSV file
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              setText('')
              setMapping(new Map())
              confirm(false)
              if (!file) return
              if (file.size > 5 * 1024 * 1024) return notify('Select a CSV smaller than 5 MB.')
              try {
                const source = await file.text()
                if (!source.trim()) throw new Error()
                setText(source)
              } catch {
                notify('Choose a readable CSV file.')
              }
            }}
          />
        </label>
        {typeof result === 'string' ? (
          <p className="error">{result}</p>
        ) : (
          result && (
            <>
              <div className="pro-group">
                {result.statuses.map((s) => (
                  <label key={'s' + s}>
                    Status · {s}
                    <select
                      value={result.resolved.get('s:' + s) ?? ''}
                      onChange={(e) => map('s:' + s, e.target.value)}
                    >
                      <option value="" disabled>
                        Choose status…
                      </option>
                      {stages(project).map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                ))}
                {result.users.map((u) => (
                  <label key={'u' + u}>
                    Assignee · {u}
                    <select
                      value={result.resolved.get('u:' + u) ?? '-'}
                      onChange={(e) => map('u:' + u, e.target.value)}
                    >
                      <option disabled value="-">
                        Choose member…
                      </option>
                      <option value="">Unassigned</option>
                      {data.members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {result.errors.length > 0 && (
                <div role="alert" className="error">
                  {result.errors.slice(0, 6).map((e) => (
                    <div key={e}>{e}</div>
                  ))}
                  {result.errors.length > 6 && 'And ' + (result.errors.length - 6) + ' more.'}
                </div>
              )}
              {result.warnings.length > 0 && (
                <div className="notice">
                  {result.warnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              )}
              <div className="preview-list">
                {result.rows.map((r) => (
                  <div className="pro-row" key={r.key}>
                    <span>
                      {r.key}
                      {r.parentKey ? ' ↳ ' + r.parentKey : ''}
                    </span>
                    <b>{r.fields.title}</b>
                    <span>{data.members.find((m) => m.id === r.fields.assignee)?.name ?? 'Unassigned'}</span>
                    <span>{r.fields.status || 'Map status'}</span>
                  </div>
                ))}
              </div>
              <p className="hint">
                New backlog issues get Backlog Bear IDs. Original keys stay searchable. New components and
                versions are created as needed. Creation rules run on import. Comments, attachments, sprint
                history and permissions are excluded.
              </p>
              <label className="check">
                <input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />I
                checked the mappings and every row may be shared with all members of {project.name}.
              </label>
              <button
                className="button primary"
                disabled={!confirmed || busy || !!result.errors.length || !result.rows.length}
                onClick={async () => {
                  if (
                    await act(
                      { type: 'import', project: project.key, rows: result.rows },
                      result.rows.length + ' issues imported',
                    )
                  )
                    done()
                }}
              >
                <FileUp />
                Import {result.rows.length} issues
              </button>
            </>
          )
        )}
      </div>
    </Modal>
  )
}

function BulkDialog({ close, done, issues }: { close: Close; done: Close; issues: Issue[] }) {
  const { data, busy, act } = useApp()
  const [revision] = useState(data.revision)
  const [rows] = useState(issues)
  const [field, setField] = useState('Priority')
  const [value, setValue] = useState('')
  const [review, setReview] = useState(false)
  const projects = data.projects.filter((p) => rows.some((i) => i.project === p.key))
  const project = projects[0]
  const choices: Record<string, { name: string; value: string }[]> = {}
  const options = (xs: string[]) => xs.map((name) => ({ name, value: name }))
  choices.Priority = options([...priorities])
  choices.Status = options(stages(project).filter((s) => projects.every((p) => stages(p).includes(s))))
  choices.Assignee = [
    { value: '-', name: 'Unassigned' },
    ...data.members.map((m) => ({ value: m.id, name: m.name })),
  ]
  if (projects.length === 1) {
    choices.Sprint = [
      { value: '-', name: 'Backlog' },
      ...project.sprints.filter((s) => !s.closed).map((s) => ({ name: s.name, value: s.id })),
    ]
    if (config(project).components.length)
      choices.Component = [{ value: '-', name: 'None' }, ...options(config(project).components)]
    if (project.versions?.length)
      choices['Fix version'] = [
        { value: '-', name: 'None' },
        ...options(project.versions.filter((v) => !v.released).map((v) => v.name)),
      ]
  }
  const stale = data.revision !== revision
  const changes: Proposal[] = rows.map((i) => {
    const key = (
      {
        Priority: 'priority',
        Assignee: 'assignee',
        Status: 'status',
        Sprint: 'sprint',
        Component: 'component',
        'Fix version': 'version',
        'Due date': 'due',
      } as Record<string, string>
    )[field]
    const fields: Partial<IssueFields> =
      field === 'Add label'
        ? { labels: [...new Set([...i.labels, value.trim()])] }
        : { [key]: value === '-' ? (['component', 'version'].includes(key) ? '' : null) : value }
    return { type: 'update', id: i.id, fields }
  })
  return (
    <Modal label="Bulk edit" close={close}>
      <Heading title={'Edit ' + rows.length + ' issues'} close={close} />
      <div className="pad stack">
        <label>
          Field
          <select
            value={field}
            disabled={review}
            onChange={(e) => {
              setField(e.target.value)
              setValue('')
            }}
          >
            {[...Object.keys(choices), 'Add label', 'Due date'].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label>
          New value
          {choices[field] ? (
            <select disabled={review} value={value} onChange={(e) => setValue(e.target.value)}>
              <option value="">Choose…</option>
              {choices[field].map((c) => (
                <option key={c.value} value={c.value}>
                  {c.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              disabled={review}
              type={field === 'Due date' ? 'date' : 'text'}
              maxLength={24}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
        </label>
        {review && (
          <>
            <p className="hint">
              Review these issues. If any edit fails, the entire selection stays unchanged.
            </p>
            <div className="preview-list">
              {rows.map((r) => (
                <div key={r.id} className="pro-row">
                  <IssueKey issue={r} />
                  <b>{r.title}</b>
                </div>
              ))}
            </div>
          </>
        )}
        {stale && <p className="error">The workspace changed. Close and review the selection again.</p>}
        {review ? (
          <div className="pro-tools">
            <button className="button" onClick={() => setReview(false)}>
              Back
            </button>
            <button
              disabled={busy || stale}
              className="button primary"
              onClick={async () => {
                if (await act({ type: 'batch', changes }, 'Updated ' + rows.length + ' issues', revision))
                  done()
              }}
            >
              Apply changes
            </button>
          </div>
        ) : (
          <button
            className="button primary"
            disabled={stale || !value.trim()}
            onClick={() => setReview(true)}
          >
            Review changes
          </button>
        )}
      </div>
    </Modal>
  )
}
export function Issues() {
  const { data, project, act, busy, open, notify } = useApp()
  const here = 'project = ' + project.key
  const [query, setQuery] = useState(here + ' ORDER BY updated DESC')
  const [selection, select] = useState<string[]>([])
  const [dialog, setDialog] = useState('')
  const [page, setPage] = useState(0)
  const [name, setName] = useState('')
  const [share, setShare] = useState(false)
  const [help, setHelp] = useState(false)
  const [saving, setSaving] = useState(false)
  const result = useMemo(() => {
    try {
      return { rows: search(data, query), error: '' }
    } catch (e) {
      return { rows: [] as Issue[], error: (e as Error).message }
    }
  }, [data, query])
  const size = 40
  const pages = Math.max(1, Math.ceil(result.rows.length / size))
  const index = Math.min(page, pages - 1)
  const visible = result.rows.slice(index * size, (index + 1) * size)
  const editable = (i: Issue) => {
    const p = data.projects.find((p) => p.key === i.project)
    return p?.role === 'editor' && !isClosed(p, i.sprint)
  }
  const selected = result.rows.filter((i) => selection.includes(i.id) && editable(i))
  const selectable = visible.filter(editable).map((i) => i.id)
  const all = !!selectable.length && selectable.every((id) => selection.includes(id))
  const close = () => setDialog('')
  const done = () => {
    close()
    select([])
  }
  const change = (s: string) => {
    setQuery(s)
    setPage(0)
    select([])
    setSaving(false)
  }
  const filters = (data.filters ?? []).filter((f) => !f.project || f.project === project.key)
  const presets = [
    ['All projects', 'ORDER BY updated DESC'],
    [project.name, here + ' ORDER BY updated DESC'],
    ['My open work', 'assignee = currentUser() AND status != Done'],
    ['Overdue', 'due < startOfDay() AND status != Done ORDER BY due'],
    ['Blocked', 'blocked = true AND status != Done'],
    ['Epics', here + ' AND type = Epic'],
    ['Watching', 'watcher = currentUser()'],
  ]
  const exportRows = selected.length ? selected : result.rows
  async function download() {
    try {
      const { csv } = await request<{ csv: string }>('csv', {
        ids: exportRows.map((i) => i.id),
        revision: data.revision,
      })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      a.download = 'backlogbear-issues-' + isoDay() + '.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    } catch (e) {
      notify((e as Error).message)
    }
  }
  return (
    <div className="page pro">
      <div className="pro-head">
        <div>
          <h2>Issue navigator</h2>
          <p>Search the projects you can access. Select up to 100 editable issues.</p>
        </div>
        {data.me.admin && (
          <>
            <button className="button" onClick={() => setDialog('import')}>
              <FileUp />
              Import Jira CSV
            </button>
            <button className="button" onClick={() => setDialog('export')} disabled={!exportRows.length}>
              <Download />
              Export CSV
            </button>
          </>
        )}
      </div>
      <div className="search-box">
        <div className="query">
          <Search size={17} />
          <input
            spellCheck={false}
            aria-label="Advanced query"
            maxLength={1500}
            placeholder={'project = ' + project.key + ' AND status != Done'}
            value={query}
            onChange={(e) => change(e.target.value)}
          />
          {query && (
            <button className="icon" aria-label="Clear query" onClick={() => change('')}>
              <X />
            </button>
          )}
          <button className="link" onClick={() => setHelp(!help)}>
            Syntax
          </button>
        </div>
        <button className="button primary" disabled={!!result.error} onClick={() => setSaving(!saving)}>
          <Bookmark />
          Save filter
        </button>
      </div>
      {help && (
        <div className="pro-box help-query">
          <h3>JQL subset</h3>
          <p>
            Use AND, OR, NOT, parentheses and ORDER BY. Match with =, !=, ~, !~, IN, NOT IN, IS EMPTY or IS
            NOT EMPTY. Compare dates and numbers with &gt;, &lt;, &gt;= and &lt;=. Quote multi-word values.
          </p>
          <p>
            Fields include key, source, project, text, summary, status, statusCategory, type, priority,
            labels, assignee, reporter, watcher, sprint, component, fixVersion, points, parent, due, created,
            updated, blocked, timeSpent (minutes) and “custom.Field name”.
          </p>
          {[
            'type = Bug AND priority IN (High, Urgent) ORDER BY updated DESC',
            'sprint IN openSprints() AND assignee IS EMPTY',
            'updated >= -7d AND text ~ "sign in"',
          ].map((q) => (
            <button key={q} className="link" onClick={() => change(q)}>
              {q}
            </button>
          ))}
        </div>
      )}
      {saving && (
        <form
          className="pro-tools save-filter"
          onSubmit={async (e) => {
            e.preventDefault()
            if (
              await act(
                { type: 'filter', name, query, project: share ? project.key : undefined },
                'Filter saved',
              )
            ) {
              setSaving(false)
              setName('')
              setShare(false)
            }
          }}
        >
          <input
            required
            aria-label="Filter name"
            maxLength={60}
            placeholder="Name this filter"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {data.me.admin && (
            <label className="check">
              <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
              Share query with {project.name}
            </label>
          )}
          <button className="button" disabled={busy || !!result.error || !name.trim()}>
            {filters.some((f) => f.owner === data.me.id && f.name === name.trim() && !!f.project === share)
              ? 'Replace filter'
              : 'Save'}
          </button>
        </form>
      )}
      <div className="filter-presets">
        {presets.map(([title, q]) => (
          <button key={q} aria-pressed={query === q} onClick={() => change(q)}>
            {title}
          </button>
        ))}
      </div>
      {!!filters.length && (
        <div className="filter-presets">
          <Bookmark size={15} />
          {filters.map((f) => (
            <div className="pro-tools" key={JSON.stringify([f.owner, f.project, f.name])}>
              <button aria-pressed={query === f.query} onClick={() => change(f.query)}>
                {f.name}
                {f.project ? ' · Team' : ''}
              </button>
              {f.owner === data.me.id && (
                <button
                  title={'Remove ' + f.name}
                  onClick={() =>
                    void act(
                      { type: 'filter', name: f.name, query: f.query, project: f.project, remove: true },
                      'Filter removed',
                    )
                  }
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {result.error ? (
        <div className="notice" role="alert">
          {result.error}
        </div>
      ) : (
        <>
          <div className="result-head">
            <ListFilter size={16} />
            <b>{result.rows.length} issues</b>
            {selected.length > 0 && (
              <>
                <span>{selected.length} selected</span>
                <button className="button primary small" onClick={() => setDialog('bulk')}>
                  <PenLine />
                  Bulk edit
                </button>
                <button className="link" onClick={() => select([])}>
                  Clear
                </button>
              </>
            )}
            {pages > 1 && (
              <div className="pro-tools">
                <button
                  className="icon"
                  title="Previous page"
                  disabled={!index}
                  onClick={() => setPage(index - 1)}
                >
                  <ChevronLeft />
                </button>
                {index + 1} / {pages}
                <button
                  className="icon"
                  title="Next page"
                  disabled={index === pages - 1}
                  onClick={() => setPage(index + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
            )}
          </div>
          {!!visible.length ? (
            <div className="issue-table">
              <div className="result-row result-label">
                <input
                  type="checkbox"
                  aria-label="Select editable issues on page"
                  checked={all}
                  disabled={!selectable.length}
                  onChange={() =>
                    select(
                      all
                        ? selection.filter((id) => !selectable.includes(id))
                        : [...new Set([...selection, ...selectable])].slice(0, 100),
                    )
                  }
                />
                <span>Key</span>
                <span>Summary</span>
                <span>Status</span>
                <span>Assignee</span>
                <span>Due</span>
              </div>
              {visible.map((i) => {
                const checked = selected.includes(i),
                  person = data.members.find((m) => m.id === i.assignee)
                return (
                  <div key={i.id} className={'result-row' + (checked ? ' checked' : '')}>
                    <input
                      aria-label={'Select ' + i.id}
                      type="checkbox"
                      disabled={!editable(i) || (!checked && selected.length >= 100)}
                      checked={checked}
                      onChange={() =>
                        select(checked ? selection.filter((id) => id !== i.id) : [...selection, i.id])
                      }
                    />
                    <button onClick={() => open({ type: 'issue', id: i.id })}>
                      <IssueKey issue={i} />
                      <b>
                        <PriorityMark priority={i.priority} />
                        {i.title}
                      </b>
                      <span>
                        <StatusMark status={i.status} />
                        {i.status}
                      </span>
                      <span>
                        <Avatar person={person} size={22} />
                        {person?.name ?? 'Unassigned'}
                      </span>
                      <span>{i.due ? shortDate(i.due) : '—'}</span>
                    </button>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="empty">No issues match this search.</div>
          )}
        </>
      )}
      {dialog === 'bulk' && selected.length > 0 && <BulkDialog issues={selected} close={close} done={done} />}
      {dialog === 'export' && (
        <Modal label="Export CSV" close={close}>
          <Heading title="Export CSV" close={close} />
          <div className="pad stack">
            <p>
              Download {exportRows.length} issues including descriptions and custom fields. This unencrypted
              file may contain restricted information. Store it securely.
            </p>
            <button
              className="button primary"
              onClick={() => {
                close()
                void download()
              }}
            >
              <Check />
              Download CSV
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'import' && (
        <ImportDialog
          close={close}
          done={() => {
            done()
            change(here + ' AND source IS NOT EMPTY ORDER BY updated DESC')
          }}
        />
      )}
    </div>
  )
}
