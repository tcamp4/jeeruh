import { useState } from 'react'
import {
  Copy,
  Paperclip,
  ImagePlus,
  Trash2,
  X,
  Files,
  Eye,
  EyeOff,
  ClipboardList,
  SlidersHorizontal,
  Check,
  GitBranch,
} from 'lucide-react'
import type { JSONContent } from '@tiptap/core'
import { RichEditor } from './RichText.tsx'
import { IssueLinks } from './IssueLinks.tsx'
import { IssueActivity } from './IssueActivity.tsx'
import './editor.css'
import {
  active,
  coverUrl,
  issueDefaults,
  kinds,
  priorities,
  stages,
  config,
  isClosed,
  duration,
  parseDuration,
} from '../shared/model.ts'
import type { Issue, IssueFields } from '../shared/model.ts'
import { Avatar, IssueKey, Labels, Modal, ProjectMark, Spark, liveDemo, useApp } from './ui.tsx'
import type { Overlay } from './ui.tsx'

function values(issue: Issue): IssueFields {
  const {
    title,
    description,
    descriptionDoc,
    parent,
    links,
    estimate,
    status,
    kind,
    priority,
    labels,
    sprint,
    assignee,
    points,
    due,
    blockedBy,
    restrictedTo,
    component,
    version,
    custom,
    checklist,
  } = issue
  return {
    title,
    description,
    descriptionDoc,
    parent,
    links,
    estimate,
    status,
    kind,
    priority,
    labels,
    sprint,
    assignee,
    points,
    due,
    blockedBy,
    restrictedTo,
    component,
    version,
    custom,
    checklist,
  }
}

function Attachment({ issue, closed }: { issue: Issue; closed: boolean }) {
  const { data, busy, mutate, notify } = useApp()
  const [confirm, setConfirm] = useState(false)
  const path = 'images?issue=' + issue.id + '&revision=' + data.revision
  if (issue.cover) {
    const url = coverUrl(issue.cover)
    return (
      <div className="attachment">
        <a className="preview" href={url} target="_blank" rel="noreferrer">
          <img src={url} alt={issue.cover === 'orbit' ? 'Orbit brand concept' : issue.cover.name} />
        </a>
        {!closed &&
          (confirm ? (
            <div className="inline-actions">
              <button type="button" className="link" disabled={busy} onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="link error"
                disabled={busy}
                onClick={async () => {
                  if (await mutate(path, { remove: true }, 'Image removed')) setConfirm(false)
                }}
              >
                Remove image
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="icon"
              title="Remove image"
              aria-label="Remove image"
              onClick={() => setConfirm(true)}
            >
              <X />
            </button>
          ))}
      </div>
    )
  }
  return closed ? null : (
    <label className="upload">
      <ImagePlus size={16} />
      Attach image
      <input
        type="file"
        accept="image/png,image/webp,image/jpeg"
        aria-label="Attach image"
        disabled={busy}
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          if (file.size > 4 * 1024 * 1024) {
            notify('Choose an image under 4 MB.')
            return
          }
          try {
            const bitmap = await createImageBitmap(file)
            bitmap.close()
          } catch {
            notify('Please choose a valid image.')
            return
          }
          await mutate(path, file, 'Image attached')
        }}
      />
    </label>
  )
}

const templates = {
  Bug: ['Steps to reproduce', 'Expected behavior', 'Actual behavior', 'Environment'],
  Story: ['User story', 'Acceptance criteria', 'Out of scope'],
  Feature: ['Problem', 'Proposed solution', 'Success criteria'],
  Task: ['Context', 'Deliverables', 'Definition of done'],
}
function templateDoc(kind: keyof typeof templates): JSONContent {
  return {
    type: 'doc',
    content: templates[kind].flatMap((heading): JSONContent[] => [
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: heading }] },
      heading === 'Steps to reproduce'
        ? { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] }
        : heading === 'Acceptance criteria' || heading === 'Definition of done'
          ? {
              type: 'taskList',
              content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] }],
            }
          : { type: 'paragraph' },
    ]),
  }
}

type EditorPanel = Extract<NonNullable<Overlay>, { type: 'issue' | 'create' }>
export function IssueEditor({ panel }: { panel: EditorPanel }) {
  const [cycle, setCycle] = useState(0)
  return <IssueForm key={cycle} panel={panel} again={() => setCycle((n) => n + 1)} />
}

function IssueForm({ panel, again }: { panel: EditorPanel; again: () => void }) {
  const { project, data, page, open, act, mutate, notify, busy, navigate } = useApp()
  const issue = panel.type === 'issue' ? data.issues.find((i) => i.id === panel.id) : undefined
  const source = panel.type === 'create' ? data.issues.find((i) => i.id === panel.clone) : undefined
  const parent = panel.type === 'create' ? data.issues.find((i) => i.id === panel.parent) : undefined
  const [target, setTarget] = useState(issue?.project ?? parent?.project ?? source?.project ?? project.key)
  const current = data.projects.find((p) => p.key === target) ?? project
  const sprint = active(current)
  const [original] = useState(() => (issue ? values(issue) : null))
  const [draft, setDraft] = useState<IssueFields>(() => {
    if (original) return original
    if (source)
      return {
        ...values(source),
        title: ('Copy of ' + source.title).slice(0, 200),
        version: current.versions?.some((v) => v.name === source.version && v.released) ? '' : source.version,
        status: 'To do',
        assignee: null,
        due: null,
        sprint: sprint.id,
        checklist: source.checklist.map((c) => ({ ...c, done: false })),
        links: [{ id: source.id, type: 'relates' }],
        blockedBy: [],
      }
    if (panel.type === 'create')
      return {
        ...issueDefaults(
          parent ? parent.sprint : (panel.sprint ?? (panel.backlog ? null : sprint.id)),
          panel.status,
        ),
        version:
          panel.version ??
          (current.versions?.some((v) => v.name === parent?.version && !v.released)
            ? parent?.version
            : undefined),
        component: parent?.component,
        kind: panel.kind ?? 'Task',
        parent: parent?.id,
        due: panel.due ?? null,
        assignee: page === 'My issues' ? data.me.id : null,
      }
    return issueDefaults(sprint.id)
  })
  const [confirm, setConfirm] = useState<'delete' | 'discard' | null>(null)
  const [labelText, setLabelText] = useState(draft.labels.join(', '))
  const [estimate, setEstimate] = useState(draft.estimate ? duration(draft.estimate) : '')
  const [files, setFiles] = useState<File[]>([])
  const [removeFile, setRemoveFile] = useState('')
  const [image, setImage] = useState<File>()
  const [serial, setSerial] = useState(0)
  const [another, setAnother] = useState(false)
  const viewer = current.role === 'viewer'
  const closed = viewer || isClosed(current, issue?.sprint ?? null)
  const available = data.members.filter(
    (m) => m.admin || (current.access?.grants[m.id] ?? current.access?.defaultRole) !== 'none',
  )
  const restricted =
    !!draft.restrictedTo?.length || (!!issue?.restrictedTo && draft.restrictedTo === original?.restrictedTo)
  const scope = draft.restrictedTo ?? []
  const patch = (changes: Partial<IssueFields>) => setDraft((d) => ({ ...d, ...changes }))
  const labels = [
    ...new Set(
      labelText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ]
  const others = data.issues.filter((i) => i.project === target && i.id !== issue?.id)
  const stale = issue && JSON.stringify(original) !== JSON.stringify(values(issue))
  const minutes = estimate.trim() ? parseDuration(estimate) : 0
  const fields = { ...draft, labels, estimate: minutes || undefined }
  const dirty = issue
    ? JSON.stringify(fields) !== JSON.stringify(original) || minutes === null
    : !!(
        draft.title.trim() ||
        draft.description ||
        draft.checklist.length ||
        draft.links?.length ||
        draft.blockedBy.length ||
        draft.component ||
        draft.version ||
        Object.keys(draft.custom ?? {}).length ||
        image ||
        files.length ||
        labelText ||
        estimate
      )
  const dismiss = () => {
    if (!closed && dirty && !confirm) setConfirm('discard')
    else open(null)
  }
  const watching = issue?.watchers?.includes(data.me.id) ?? false
  const invalid =
    closed ||
    !!stale ||
    busy ||
    !draft.title.trim() ||
    draft.description.length > 12000 ||
    (!!issue && !dirty)
  async function save() {
    if (invalid || (panel.type === 'issue' && !issue)) return
    if (minutes === null) return notify('Enter an estimate like 2h 30m, or minutes.')
    if (labels.length > 5 || labels.some((l) => l.length > 24))
      return notify('Use up to five labels, each 24 characters or fewer.')
    const ok = issue
      ? await act({ type: 'update', id: issue.id, fields: { ...fields, estimate: minutes ?? 0 } })
      : await mutate(
          'action',
          { revision: data.revision, action: { type: 'create', project: target, fields } },
          undefined,
          image,
          files,
        )
    if (!ok) return
    if (!issue && another) {
      again()
      notify('Issue created. Ready for the next one.')
      return
    }
    open(null)
    if (!issue && target !== project.key) navigate(target, draft.sprint ? 'Board' : 'Backlog')
    if (!issue && parent) open({ type: 'issue', id: parent.id })
    notify(
      issue
        ? 'Changes saved'
        : 'Issue created in ' + (current.sprints.find((s) => s.id === draft.sprint)?.name ?? 'backlog'),
    )
  }
  function template(kind: keyof typeof templates) {
    if (!kind) return
    const doc = templateDoc(kind)
    const hasText = !!draft.description.trim()
    if (hasText) {
      notify('Clear the description to apply a template.')
      return
    }
    patch({ kind, descriptionDoc: doc, description: templates[kind].join('\n') })
    setSerial((n) => n + 1)
  }
  if (panel.type === 'issue' && !issue)
    return (
      <Modal label="Issue unavailable">
        <div className="stack pad">
          Issue unavailable.
          <button className="button" onClick={() => open(null)}>
            Close
          </button>
        </div>
      </Modal>
    )
  const author = issue ? data.members.find((m) => m.id === issue.author) : data.me
  return (
    <Modal label={issue ? 'Edit ' + issue.id : 'Create issue'} className="editor" close={dismiss}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) {
            e.preventDefault()
            void save()
          }
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
        }}
      >
        <div className="modal-title">
          {issue ? (
            <>
              <ProjectMark icon={current.icon} />
              <span className="editor-project">{current.name} /</span>
              <IssueKey issue={issue} />
              {!liveDemo && (
                <button
                  type="button"
                  className="icon copy-issue"
                  title="Copy issue link"
                  aria-label="Copy issue link"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(location.href)
                      notify('Link copied')
                    } catch {
                      notify('Copy the issue URL from your browser.')
                    }
                  }}
                >
                  <Copy />
                </button>
              )}
              <div className="editor-tools">
                {!viewer && (
                  <button
                    type="button"
                    className="icon"
                    title={watching ? 'Stop watching' : 'Watch issue'}
                    aria-label={watching ? 'Stop watching' : 'Watch issue'}
                    aria-pressed={watching}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        { type: 'watch', id: issue.id, enabled: !watching },
                        watching ? 'Stopped watching' : 'You will receive updates in Inbox',
                      )
                    }
                  >
                    {watching ? <Eye /> : <EyeOff />}
                  </button>
                )}
                {data.me.admin && !closed && (
                  <button
                    type="button"
                    className="icon"
                    disabled={dirty}
                    aria-label="Clone issue"
                    title="Clone issue"
                    onClick={() => open({ type: 'create', clone: issue.id })}
                  >
                    <Files />
                  </button>
                )}
                {!liveDemo && (
                  <button
                    type="button"
                    className="link issue-agent"
                    disabled={dirty}
                    onClick={() => {
                      navigate(current.key, 'Board')
                      open({ type: 'agent', prompt: 'What depends on ' + issue.id + '?' })
                    }}
                  >
                    <Spark size={15} />
                    Trace impact
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <h2>
                <ProjectMark icon={current.icon} />
                {parent?.kind === 'Epic'
                  ? 'Create child issue'
                  : parent
                    ? 'Create subtask'
                    : source
                      ? 'Clone issue'
                      : 'Create issue'}
              </h2>
              <div className="template-select">
                <ClipboardList size={15} />
                Templates
                <select
                  aria-label="Issue template"
                  value=""
                  onChange={(e) => template(e.target.value as keyof typeof templates)}
                >
                  <option value="" disabled>
                    Choose template
                  </option>
                  <option value="Bug">Bug report</option>
                  <option value="Story">User story</option>
                  <option value="Feature">Feature request</option>
                  <option value="Task">Task</option>
                </select>
              </div>
            </>
          )}
          <button type="button" className="icon close" aria-label="Close" onClick={dismiss}>
            <X />
          </button>
        </div>
        {stale && (
          <div className="notice">
            Someone edited this issue. Reopen it to see their changes before saving.
          </div>
        )}
        {closed && (
          <div className="notice">
            {viewer
              ? 'You have read-only access to this project.'
              : 'This sprint is complete. You can still add comments.'}
          </div>
        )}
        <div className="edit-body">
          <main className="issue-content">
            {draft.parent && (
              <button
                type="button"
                className="parent-link"
                disabled={!issue || dirty}
                onClick={() => open({ type: 'issue', id: draft.parent! })}
              >
                <GitBranch size={14} />
                {draft.parent} · {others.find((i) => i.id === draft.parent)?.title}
              </button>
            )}
            <textarea
              rows={1}
              aria-label="Issue title"
              data-focus={!issue ? '' : undefined}
              className="issue-title"
              disabled={closed || !!stale}
              value={draft.title}
              maxLength={200}
              required
              placeholder={parent ? 'Name this subtask' : 'What needs to happen?'}
              onChange={(e) => patch({ title: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                  e.preventDefault()
                  e.currentTarget.closest('form')?.querySelector<HTMLElement>('.tiptap')?.focus()
                }
              }}
            />
            <h3 className="description-label">Description</h3>
            <RichEditor
              key={serial}
              label="Description"
              text={draft.description}
              initial={draft.descriptionDoc}
              disabled={closed || !!stale}
              onSubmit={() => void save()}
              onChange={(description, descriptionDoc) => patch({ description, descriptionDoc })}
            />
            {issue ? (
              <Attachment issue={issue} closed={liveDemo || closed || !!stale} />
            ) : liveDemo ? null : image ? (
              <div className="chosen-file">
                <ImagePlus size={16} />
                {image.name}
                <button
                  type="button"
                  className="icon"
                  aria-label="Remove image"
                  onClick={() => setImage(undefined)}
                >
                  <X />
                </button>
              </div>
            ) : (
              <label className="upload">
                <ImagePlus size={16} />
                Attach image
                <input
                  aria-label="Attach image"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (!file) return
                    if (file.size > 4194304 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
                      return notify('Choose a PNG, JPEG or WebP image up to 4 MB.')
                    try {
                      const bitmap = await createImageBitmap(file)
                      bitmap.close()
                      setImage(file)
                    } catch {
                      notify('Choose a valid image.')
                    }
                  }}
                />
              </label>
            )}
            <div className="issue-files">
              {issue?.files?.map((f) => (
                <div className="document-row" key={f.id}>
                  <Paperclip size={14} />
                  <a download={f.name} href={'/api/files/' + f.id}>
                    {f.name}
                  </a>
                  <span>{Math.ceil(f.size / 1024)} KB</span>
                  {!closed &&
                    !stale &&
                    (data.me.admin || data.me.id === f.author) &&
                    (removeFile === f.id ? (
                      <>
                        <button type="button" className="link" onClick={() => setRemoveFile('')}>
                          Keep
                        </button>
                        <button
                          type="button"
                          className="link error"
                          disabled={busy}
                          onClick={() =>
                            void mutate(
                              'files?issue=' + issue.id + '&revision=' + data.revision,
                              { remove: f.id },
                              'File removed',
                            )
                          }
                        >
                          Remove
                        </button>
                      </>
                    ) : (
                      <button
                        className="icon"
                        type="button"
                        aria-label={'Remove ' + f.name}
                        onClick={() => setRemoveFile(f.id)}
                      >
                        <X size={14} />
                      </button>
                    ))}
                </div>
              ))}
              {files.map((f, n) => (
                <div className="document-row" key={n}>
                  <Paperclip size={14} />
                  <b>{f.name}</b>
                  <span>{Math.ceil(f.size / 1024)} KB</span>
                  <button
                    className="icon"
                    type="button"
                    aria-label={'Remove ' + f.name}
                    onClick={() => setFiles(files.filter((_, i) => n !== i))}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
              {!liveDemo && !closed && !stale && (issue?.files?.length ?? files.length) < 10 && (
                <label className="upload">
                  <Paperclip size={15} />
                  Attach {issue ? 'file' : 'files'}
                  <span>PDF, TXT, LOG or images · 4 MB each</span>
                  <input
                    disabled={busy}
                    type="file"
                    multiple={!issue}
                    aria-label="Attach files"
                    accept=".pdf,.log,.txt,.png,.jpg,.jpeg,.webp"
                    onChange={async (e) => {
                      const chosen = [...(e.target.files ?? [])]
                      e.target.value = ''
                      if (!chosen.length) return
                      if (files.length + chosen.length > 10) return notify('Attach up to ten files.')
                      if (
                        chosen.some(
                          (f) =>
                            !f.size || f.size > 4194304 || !/[.](pdf|txt|log|png|jpe?g|webp)$/i.test(f.name),
                        )
                      )
                        return notify('Use PDF, text, log, PNG, JPEG or WebP files up to 4 MB each.')
                      if (!issue) {
                        setFiles([...files, ...chosen])
                        return
                      }
                      const form = new FormData()
                      form.set('file', chosen[0])
                      await mutate(
                        'files?issue=' + issue.id + '&revision=' + data.revision,
                        form,
                        'File attached',
                      )
                    }}
                  />
                </label>
              )}
            </div>
            <IssueLinks
              issue={issue}
              draft={draft}
              other={others}
              disabled={closed || !!stale}
              dirty={dirty}
              patch={patch}
            />
            {issue && <IssueActivity issue={issue} closed={closed} viewer={viewer} />}
          </main>
          <aside className="issue-meta">
            <h3>
              <SlidersHorizontal size={15} />
              Details
            </h3>
            <fieldset disabled={closed || !!stale} className="field-grid">
              {!issue && (
                <label>
                  Project
                  <select
                    value={target}
                    disabled={!!parent || !!source}
                    onChange={(e) => {
                      const selected = data.projects.find((p) => p.key === e.target.value)
                      if (selected) {
                        setTarget(selected.key)
                        patch({
                          parent: undefined,
                          status: 'To do',
                          component: '',
                          version: '',
                          custom: {},
                          links: undefined,
                          blockedBy: [],
                          restrictedTo: undefined,
                          assignee: null,
                          sprint: draft.sprint ? active(selected).id : null,
                        })
                      }
                    }}
                  >
                    {data.projects
                      .filter((p) => p.role !== 'viewer')
                      .map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Type
                <select
                  value={draft.kind}
                  onChange={(e) =>
                    patch({
                      kind: e.target.value as IssueFields['kind'],
                      parent: e.target.value === 'Epic' ? undefined : draft.parent,
                    })
                  }
                >
                  {kinds
                    .filter((k) => k !== 'Epic' || !(parent || issue?.parent))
                    .map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                </select>
              </label>
              <label>
                Status
                <select
                  value={draft.status}
                  onChange={(e) => patch({ status: e.target.value as IssueFields['status'] })}
                >
                  {stages(current).map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label>
                Priority
                <select
                  value={draft.priority}
                  onChange={(e) => patch({ priority: e.target.value as IssueFields['priority'] })}
                >
                  {priorities.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label>
                Assignee
                <select
                  value={draft.assignee ?? ''}
                  onChange={(e) => patch({ assignee: e.target.value || null })}
                >
                  <option value="">Unassigned</option>
                  {available
                    .filter((m) => !restricted || m.admin || scope.includes(m.id))
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>
              {!closed && draft.assignee !== data.me.id && (
                <button
                  type="button"
                  className="link assign-me"
                  onClick={() => patch({ assignee: data.me.id })}
                >
                  Assign to me
                </button>
              )}
              <label>
                Sprint
                <select
                  value={draft.sprint ?? ''}
                  onChange={(e) => patch({ sprint: e.target.value || null })}
                >
                  <option value="">Backlog</option>
                  {current.sprints
                    .filter((s) => !s.closed || s.id === draft.sprint)
                    .map((s) => (
                      <option value={s.id} key={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </label>
              {!issue && !parent && !source && draft.kind !== 'Epic' && (
                <label>
                  Parent
                  <select
                    value={draft.parent ?? ''}
                    onChange={(e) => patch({ parent: e.target.value || undefined })}
                  >
                    <option value="">None</option>
                    {others
                      .filter(
                        (i) =>
                          (!i.parent || others.some((p) => p.id === i.parent && p.kind === 'Epic')) &&
                          !isClosed(current, i.sprint),
                      )
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.id} · {i.title}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Due date
                <input
                  type="date"
                  value={draft.due ?? ''}
                  onChange={(e) => patch({ due: e.target.value || null })}
                />
              </label>
              <label>
                Story points
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={draft.points}
                  onChange={(e) => patch({ points: Number(e.target.value) })}
                />
              </label>
              <label>
                Estimate
                <input
                  placeholder="2h 30m"
                  value={estimate}
                  maxLength={12}
                  aria-invalid={minutes === null}
                  onChange={(e) => setEstimate(e.target.value)}
                />
              </label>
              <label>
                Labels
                <input
                  value={labelText}
                  placeholder="Design, UX"
                  onChange={(e) => setLabelText(e.target.value)}
                />
              </label>
              {!!labels.length && <Labels labels={labels} />}
              {!!config(current).components.length && (
                <label>
                  Component
                  <select
                    value={draft.component ?? ''}
                    onChange={(e) => patch({ component: e.target.value })}
                  >
                    <option value="">None</option>
                    {config(current).components.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
              )}
              {!!current.versions?.length && (
                <label>
                  Fix version
                  <select value={draft.version ?? ''} onChange={(e) => patch({ version: e.target.value })}>
                    <option value="">None</option>
                    {current.versions
                      .filter((v) => !v.released || v.name === draft.version)
                      .map((v) => (
                        <option key={v.name}>{v.name}</option>
                      ))}
                  </select>
                </label>
              )}
              {config(current).fields.map((f) => {
                const value = draft.custom?.[f.id] ?? ''
                const set = (v: string) => patch({ custom: { ...draft.custom, [f.id]: v } })
                return (
                  <label key={f.id}>
                    {f.name}
                    {f.required ? ' *' : ''}
                    {f.type === 'Select' ? (
                      <select required={f.required} value={value} onChange={(e) => set(e.target.value)}>
                        <option value="">Select…</option>
                        {f.options.map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    ) : (
                      <input
                        required={f.required}
                        type={f.type.toLowerCase()}
                        step={f.type === 'Number' ? 'any' : undefined}
                        maxLength={300}
                        value={value}
                        onChange={(e) => set(e.target.value)}
                      />
                    )}
                  </label>
                )
              })}
              {issue?.sourceKey && (
                <label>
                  Imported from<b>{issue.sourceKey}</b>
                </label>
              )}
              {data.me.admin && (
                <div className="visibility">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={restricted}
                      onChange={(e) => {
                        const selected = e.target.checked
                          ? [data.me.id, ...(draft.assignee ? [draft.assignee] : [])]
                          : []
                        patch({ restrictedTo: [...new Set(selected)] })
                      }}
                    />
                    Restrict issue visibility
                  </label>
                  {restricted && (
                    <>
                      <p className="hint">
                        Only owners and selected members with project access can see this issue.
                      </p>
                      {available
                        .filter((m) => !m.admin)
                        .map((m) => (
                          <label className="check" key={m.id}>
                            <input
                              type="checkbox"
                              checked={scope.includes(m.id)}
                              onChange={(e) => {
                                const ids = e.target.checked
                                  ? [...scope, m.id]
                                  : scope.filter((id) => id !== m.id)
                                patch({
                                  restrictedTo: [...new Set([data.me.id, ...ids])],
                                  assignee:
                                    !e.target.checked && draft.assignee === m.id ? null : draft.assignee,
                                })
                              }}
                            />
                            {m.name}
                          </label>
                        ))}
                    </>
                  )}
                </div>
              )}
            </fieldset>
            <div className="reporter">
              Reporter <Avatar person={author} size={21} />
              <span>{author?.name ?? 'Former member'}</span>
            </div>
            {issue && (
              <div className="timestamps">
                {issue.created && <p>Created {new Date(issue.created).toLocaleDateString()}</p>}Updated{' '}
                {new Date(issue.updated).toLocaleString()}
              </div>
            )}
          </aside>
        </div>
        <div className="modal-foot">
          {confirm ? (
            <>
              <span>
                {confirm === 'delete' ? 'Delete ' + issue?.id + ' permanently?' : 'Discard unsaved changes?'}
              </span>
              <button type="button" className="button" onClick={() => setConfirm(null)}>
                {confirm === 'delete' ? 'Cancel' : 'Keep editing'}
              </button>
              <button
                type="button"
                className="button danger"
                disabled={busy}
                onClick={async () => {
                  if (confirm === 'delete' && issue) {
                    if (await act({ type: 'delete', id: issue.id })) {
                      open(null)
                      notify('Issue deleted')
                    }
                  } else open(null)
                }}
              >
                {confirm === 'delete' ? 'Delete' : 'Discard'}
              </button>
            </>
          ) : (
            <>
              {data.me.admin && issue && !closed && (
                <button
                  type="button"
                  className="icon delete"
                  aria-label="Delete issue"
                  onClick={() => setConfirm('delete')}
                >
                  <Trash2 />
                </button>
              )}
              {!issue && !parent && !source && draft.kind !== 'Epic' && (
                <label className="check create-another">
                  <input type="checkbox" checked={another} onChange={(e) => setAnother(e.target.checked)} />
                  Create another
                </label>
              )}
              <button type="button" className="button" onClick={dismiss}>
                {closed ? 'Close' : 'Cancel'}
              </button>
              {!closed && (
                <button
                  className="button primary"
                  type="submit"
                  disabled={invalid}
                  title="Save with ⌘ / Ctrl + Enter"
                >
                  <Check size={16} />
                  {issue
                    ? 'Save changes'
                    : parent?.kind === 'Epic'
                      ? 'Create child issue'
                      : parent
                        ? 'Create subtask'
                        : 'Create issue'}
                </button>
              )}
            </>
          )}
        </div>
      </form>
    </Modal>
  )
}
