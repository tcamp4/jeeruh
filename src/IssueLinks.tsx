import { useState } from 'react'
import { ChevronRight, GitBranch, Link2, ListChecks, Plus, X } from 'lucide-react'
import type { Issue, IssueFields } from '../shared/model.ts'
import { IssueKey, StatusMark, useApp } from './ui.tsx'

interface Props {
  issue?: Issue
  draft: IssueFields
  other: Issue[]
  disabled: boolean
  dirty: boolean
  patch: (changes: Partial<IssueFields>) => void
}
export function IssueLinks({ issue, draft, other, disabled, dirty, patch }: Props) {
  const { open, notify } = useApp()
  const [checkText, setText] = useState('')
  const [relation, setRelation] = useState<'blockedBy' | 'relates' | 'duplicates'>('blockedBy')
  const links = draft.links ?? []
  const incoming = other.flatMap((i) => {
    const link = issue && i.links?.find((l) => l.id === issue.id)
    return link ? [{ id: i.id, label: link.type === 'relates' ? 'Related to' : 'Duplicated by' }] : []
  })
  const rows: { id: string; label: string; remove?: () => void }[] = [
    ...draft.blockedBy.map((id) => ({
      id,
      label: 'Blocked by',
      remove: () => patch({ blockedBy: draft.blockedBy.filter((v) => v !== id) }),
    })),
    ...links.map((link) => ({
      id: link.id,
      label: link.type === 'relates' ? 'Related to' : 'Duplicates',
      remove: () => patch({ links: links.filter((l) => l.id !== link.id) }),
    })),
    ...incoming,
    ...other
      .filter((i) => issue && i.blockedBy.includes(issue.id))
      .map((i) => ({ id: i.id, label: 'Blocks' })),
  ]
  const [expand, setExpand] = useState({ checks: !!draft.checklist.length, links: !!rows.length })
  const children = other.filter((i) => issue && i.parent === issue.id)
  const completed = draft.checklist.filter((item) => item.done).length
  function jump(id: string) {
    if (dirty) notify('Save changes before opening another issue.')
    else open({ type: 'issue', id })
  }
  function addCheck() {
    if (!checkText.trim()) return
    patch({ checklist: [...draft.checklist, { text: checkText.trim(), done: false }] })
    setText('')
  }
  return (
    <div className="issue-links">
      {issue && (!issue.parent || other.find((i) => i.id === issue.parent)?.kind === 'Epic') && (
        <section>
          <div className="relation-title">
            <GitBranch size={15} />
            {issue.kind === 'Epic' ? 'Child issues' : 'Subtasks'}{' '}
            <small>
              {children.filter((c) => c.status === 'Done').length} / {children.length}
            </small>
            {!disabled && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  if (dirty) return notify('Save changes before creating a subtask.')
                  open({ type: 'create', parent: issue.id })
                }}
              >
                <Plus size={14} />
                {issue.kind === 'Epic' ? 'Add child issue' : 'Add subtask'}
              </button>
            )}
          </div>
          {children.map((child) => (
            <button type="button" className="relation-row" key={child.id} onClick={() => jump(child.id)}>
              <IssueKey issue={child} />
              <span>{child.title}</span>
              <StatusMark status={child.status} />
              {child.status}
            </button>
          ))}
        </section>
      )}
      <section>
        <button
          type="button"
          className="relation-title"
          aria-expanded={expand.checks}
          onClick={() => setExpand({ ...expand, checks: !expand.checks })}
        >
          <ListChecks size={16} />
          Checklist{' '}
          {draft.checklist.length > 0 && (
            <>
              <small>
                {completed} / {draft.checklist.length}
              </small>
              <progress value={completed} max={draft.checklist.length} />
            </>
          )}
          <ChevronRight className="fold" size={15} />
        </button>
        {expand.checks && (
          <div className="relation-items">
            {draft.checklist.map((c, n) => (
              <div key={n} className="check-row">
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={c.done}
                    onChange={() =>
                      patch({
                        checklist: draft.checklist.map((v, i) => (n === i ? { ...c, done: !c.done } : v)),
                      })
                    }
                  />
                  <span className={c.done ? 'completed' : ''}>{c.text}</span>
                </label>
                {!disabled && (
                  <button
                    type="button"
                    className="icon"
                    aria-label="Remove task"
                    onClick={() => patch({ checklist: draft.checklist.filter((_, i) => n !== i) })}
                  >
                    <X />
                  </button>
                )}
              </div>
            ))}
            {!disabled ? (
              <div className="check-row">
                <input
                  value={checkText}
                  maxLength={300}
                  placeholder="Add a checklist item"
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addCheck()
                    }
                  }}
                />
                <button
                  type="button"
                  className="button small"
                  disabled={!checkText.trim()}
                  aria-label="Add checklist item"
                  onClick={addCheck}
                >
                  <Plus size={15} />
                  Add
                </button>
              </div>
            ) : (
              !draft.checklist.length && <span className="hint">No items</span>
            )}
          </div>
        )}
      </section>
      <section>
        <button
          type="button"
          className="relation-title"
          aria-expanded={expand.links}
          onClick={() => setExpand({ ...expand, links: !expand.links })}
        >
          <Link2 size={16} />
          Linked issues <small>{rows.length || ''}</small>
          <ChevronRight size={15} className="fold" />
        </button>
        {expand.links && (
          <div className="relation-items">
            {rows.map((r, n) => {
              const linked = other.find((i) => i.id === r.id)
              return (
                linked && (
                  <div key={n} className="relation-row">
                    <small>{r.label}</small>
                    <button type="button" onClick={() => jump(linked.id)}>
                      <IssueKey issue={linked} />
                      {linked.title}
                    </button>
                    <StatusMark status={linked.status} />
                    {!disabled && r.remove && (
                      <button type="button" className="icon" aria-label={'Unlink ' + r.id} onClick={r.remove}>
                        <X />
                      </button>
                    )}
                  </div>
                )
              )
            })}
            {!disabled ? (
              <div className="link-select">
                <select
                  aria-label="Link type"
                  value={relation}
                  onChange={(e) => setRelation(e.target.value as typeof relation)}
                >
                  <option value="blockedBy">Blocked by</option>
                  <option value="relates">Related to</option>
                  <option value="duplicates">Duplicates</option>
                </select>
                <select
                  value=""
                  aria-label="Link an issue"
                  onChange={(e) => {
                    const id = e.target.value
                    if (!id) return
                    if (relation === 'blockedBy') patch({ blockedBy: [...draft.blockedBy, id] })
                    else patch({ links: [...links, { id, type: relation }] })
                  }}
                >
                  <option value="">Link an issue…</option>
                  {other
                    .filter((i) =>
                      relation === 'blockedBy'
                        ? !draft.blockedBy.includes(i.id)
                        : !links.some((l) => l.id === i.id) && !incoming.some((l) => l.id === i.id),
                    )
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.id} · {i.title}
                      </option>
                    ))}
                </select>
              </div>
            ) : (
              !rows.length && <span className="hint">No linked issues</span>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
