import { useState } from 'react'
import { Clock3, History, MessageSquare, Pencil, Trash2 } from 'lucide-react'
import type { JSONContent } from '@tiptap/core'
import type { Issue } from '../shared/model.ts'
import { duration, parseDuration } from '../shared/model.ts'
import { Avatar, useApp } from './ui.tsx'
import { RichEditor, RichRead } from './RichText.tsx'

function date(time: number) {
  return new Date(time).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function Discussion({ issue, readOnly }: { issue: Issue; readOnly: boolean }) {
  const { data, act, busy } = useApp()
  const [text, write] = useState('')
  const [doc, setDoc] = useState<JSONContent>()
  const [editing, setEditing] = useState<number>()
  const [serial, setSerial] = useState(0)
  const [confirm, setConfirm] = useState<number>()
  const [version, setVersion] = useState(data.revision)
  function reset(index?: number) {
    setEditing(index)
    const comment = index === undefined ? undefined : issue.comments[index]
    write(comment?.text ?? '')
    setDoc(comment?.doc)
    setSerial((n) => n + 1)
    setVersion(data.revision)
    setConfirm(undefined)
  }
  async function send() {
    if (!text.trim() || text.length > 4000 || busy) return
    const action =
      editing === undefined
        ? { type: 'comment' as const, id: issue.id, text, doc }
        : { type: 'editComment' as const, id: issue.id, text, doc, index: editing }
    if (await act(action, undefined, editing === undefined ? undefined : version)) reset()
  }
  return (
    <>
      {!readOnly && (
        <div className="write-comment">
          <Avatar person={data.me} size={28} />
          <div>
            <RichEditor
              key={serial}
              label={editing === undefined ? 'Add a comment' : 'Edit comment'}
              text={text}
              initial={doc}
              compact
              members={data.members.filter((m) => m.id !== data.me.id)}
              onChange={(t, d) => {
                write(t)
                setDoc(d)
              }}
              onSubmit={() => void send()}
            />
            {(text.trim() || editing !== undefined) && (
              <div className="issue-actions">
                <small>⌘ / Ctrl + Enter to send</small>
                <button type="button" className="link" onClick={() => reset()}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="button primary small"
                  onClick={send}
                  disabled={busy || !text.trim() || text.length > 4000}
                >
                  {editing === undefined ? 'Post comment' : 'Update comment'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      {issue.comments
        .map((c, i) => {
          const author = data.members.find((m) => m.id === c.author)
          const mine = c.author === data.me.id
          return (
            <div key={i} className="comment">
              <Avatar person={author} size={28} />
              <div className="comment-content">
                <b>{author?.name ?? 'Former member'}</b>
                <small>
                  {date(c.time)}
                  {c.edited ? ' · edited' : ''}
                </small>
                {c.doc ? <RichRead doc={c.doc} /> : <p>{c.text}</p>}
                {!readOnly && editing === undefined && (mine || data.me.admin) && (
                  <div className="comment-tools">
                    {confirm === i ? (
                      <>
                        <span>Remove this comment?</span>
                        <button type="button" className="link" onClick={() => setConfirm(undefined)}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="link error"
                          disabled={busy}
                          onClick={async () => {
                            if (
                              await act({ type: 'removeComment', id: issue.id, index: i }, undefined, version)
                            )
                              reset()
                          }}
                        >
                          Remove
                        </button>
                      </>
                    ) : (
                      <>
                        {mine && (
                          <button type="button" disabled={!!text} onClick={() => reset(i)}>
                            <Pencil size={12} />
                            Edit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setConfirm(i)
                            setVersion(data.revision)
                          }}
                          disabled={!!text}
                        >
                          <Trash2 size={12} />
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          )
        })
        .reverse()}
      {readOnly && !issue.comments.length && <p className="hint">No comments yet.</p>}
    </>
  )
}

function Work({ issue, closed }: { issue: Issue; closed: boolean }) {
  const { data, busy, act, notify } = useApp()
  const [elapsed, setElapsed] = useState('')
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState('')
  const spent = issue.worklog?.reduce((sum, item) => sum + item.minutes, 0) ?? 0
  const allocated = issue.estimate ?? 0
  return (
    <div className="worklog">
      <div className="spent">
        <Clock3 size={16} />
        <b>{duration(spent)} logged</b>
        {allocated > 0 && (
          <>
            <progress value={Math.min(spent, allocated)} max={allocated} />
            <span>
              {duration(Math.abs(allocated - spent))} {spent > allocated ? 'over estimate' : 'remaining'}
            </span>
          </>
        )}
      </div>
      {!closed && (
        <div className="work-entry">
          <input
            aria-label="Time spent"
            placeholder="1h 30m"
            value={elapsed}
            onChange={(e) => setElapsed(e.target.value)}
          />
          <input
            aria-label="Work note"
            maxLength={500}
            placeholder="What did you work on?"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <button
            type="button"
            className="button primary small"
            disabled={!elapsed || busy}
            onClick={async () => {
              const minutes = parseDuration(elapsed)
              if (!minutes || minutes > 1440) return notify('Use a duration of up to 24h. Try 1h 30m.')
              if (await act({ type: 'logWork', id: issue.id, minutes, note })) {
                setElapsed('')
                setNote('')
              }
            }}
          >
            Log time
          </button>
        </div>
      )}
      {issue.worklog?.map((item) => {
        const author = data.members.find((m) => m.id === item.author)
        return (
          <div className="comment" key={item.id}>
            <Avatar person={author} size={28} />
            <div className="comment-content">
              <b>
                {author?.name ?? 'Former member'} · {duration(item.minutes)}
              </b>
              <small>{date(item.time)}</small>
              <p>{item.note}</p>
            </div>
            {!closed &&
              (item.author === data.me.id || data.me.admin) &&
              (confirm === item.id ? (
                <>
                  <button type="button" className="link" onClick={() => setConfirm('')}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="link error"
                    disabled={busy}
                    onClick={() => void act({ type: 'removeWork', entry: item.id, id: issue.id })}
                  >
                    Remove
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="icon"
                  aria-label="Remove work entry"
                  onClick={() => setConfirm(item.id)}
                >
                  <Trash2 />
                </button>
              ))}
          </div>
        )
      })}
    </div>
  )
}

export function IssueActivity({ issue, closed, viewer }: { issue: Issue; closed: boolean; viewer: boolean }) {
  const { data } = useApp()
  const [tab, setTab] = useState('Comments')
  const history = data.activity.filter((e) => e.issue === issue.id)
  return (
    <section className="comments">
      <div className="activity-tabs">
        {(['Comments', 'History', 'Work log'] as const).map((label, i) => {
          const Icon = [MessageSquare, History, Clock3][i]
          return (
            <button type="button" key={label} aria-pressed={tab === label} onClick={() => setTab(label)}>
              <Icon size={15} />
              {label}
              {i === 0 && <span>{issue.comments.length}</span>}
            </button>
          )
        })}
      </div>
      <div hidden={tab !== 'Comments'} className="discussion">
        <Discussion issue={issue} readOnly={viewer} />
      </div>
      {tab === 'History' &&
        (history.length ? (
          history.map((e, i) => {
            const user = data.members.find((m) => m.id === e.actor)
            return (
              <div key={i} className="comment">
                <Avatar person={user} size={28} />
                <div>
                  <b>{user?.name ?? 'Former member'}</b> {e.message}
                  <small>{date(e.time)}</small>
                  {e.changes?.map((change, k) => (
                    <p key={k}>{change}</p>
                  ))}
                </div>
              </div>
            )
          })
        ) : (
          <p className="hint">No recent activity for this issue.</p>
        ))}
      <div hidden={tab !== 'Work log'}>
        <Work issue={issue} closed={closed} />
      </div>
    </section>
  )
}
