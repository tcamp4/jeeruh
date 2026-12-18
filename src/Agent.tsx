import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  ChartNoAxesColumn,
  Check,
  GitFork,
  Layers,
  ListTodo,
  RotateCcw,
  Scale,
  X,
} from 'lucide-react'
import { active } from '../shared/model.ts'
import type { AgentReply, IssueFields, Proposal } from '../shared/model.ts'
import { Modal, Spark, request, useApp } from './ui.tsx'

interface Exchange {
  prompt: string
  reply?: AgentReply
  error?: string
  result?: string
}

const starters = [
  ['Give me a sprint brief', ChartNoAxesColumn],
  ['Trace our biggest blockers', GitFork],
  ['Balance the workload', Scale],
  ['Triage the backlog', Layers],
  ['What should I do next?', ListTodo],
] as const

function ProposalPreview({ change }: { change: Proposal }) {
  const { data } = useApp()
  const [issue] = useState(() =>
    change.type === 'update' ? data.issues.find((i) => i.id === change.id) : null,
  )
  function display(field: string, value: unknown) {
    if (field === 'assignee') return data.members.find((p) => p.id === value)?.name ?? 'Unassigned'
    if (field === 'sprint')
      return data.projects.flatMap((p) => p.sprints).find((s) => s.id === value)?.name ?? 'Backlog'
    return Array.isArray(value) ? value.join(', ') || 'None' : String(value ?? 'None')
  }
  return (
    <div className="proposal">
      <b>{issue ? issue.id + ' · ' + issue.title : 'Create · ' + change.fields.title}</b>
      {Object.entries(change.fields).map(([field, value]) => {
        if (!issue && (field === 'title' || !value || (Array.isArray(value) && !value.length))) return null
        const old = issue?.[field as keyof IssueFields]
        return (
          <div key={field}>
            <span>{field === 'blockedBy' ? 'Blocked by' : field}</span>
            {issue && <>{display(field, old)} → </>}
            {display(field, value)}
          </div>
        )
      })}
    </div>
  )
}

export function Agent({ prompt }: { prompt?: string }) {
  const { data, project, open, act, busy } = useApp()
  const [thread, setThread] = useState<Exchange[]>([])
  const [input, setInput] = useState('')
  const [waiting, setWaiting] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const started = useRef(false)
  async function send(text: string) {
    if (waiting || !text.trim()) return
    const prompt = text.trim()
    setInput('')
    setWaiting(true)
    setThread([...thread, { prompt }])
    try {
      const history = thread
        .filter((t) => t.reply)
        .slice(-4)
        .flatMap((t) => [
          { role: 'user', text: t.prompt },
          { role: 'assistant', text: (t.reply?.answer ?? '').slice(0, 6000) },
        ])
      const reply = await request<AgentReply>('ask', { project: project.key, history, prompt })
      setThread([...thread, { prompt, reply }])
    } catch (e) {
      setThread([...thread, { prompt, error: (e as Error).message }])
    } finally {
      setWaiting(false)
      box.current?.focus()
    }
  }
  useEffect(() => {
    if (prompt && !started.current) {
      started.current = true
      void send(prompt)
    }
  }, [prompt])
  useEffect(() => {
    const last = scroll.current?.querySelector<HTMLElement>('.exchange:last-child')
    if (scroll.current && last) scroll.current.scrollTop = last.offsetTop - 16
  }, [thread])

  function finish(result: string) {
    setThread((current) =>
      current.map((item, index) => (index === current.length - 1 ? { ...item, result } : item)),
    )
  }

  return (
    <Modal label="Jeeruh AI" className="drawer">
      <div className="modal-title">
        <h2>
          <Spark size={21} />
          Jeeruh AI
        </h2>
        <button
          className="icon"
          disabled={waiting || busy}
          onClick={() => setThread([])}
          title="New chat"
          aria-label="New chat"
        >
          <RotateCcw />
        </button>
        <button className="icon" aria-label="Close" onClick={() => open(null)}>
          <X />
        </button>
      </div>
      <div className="agent-context">
        <span>{project.name}</span>
        <span>/</span>
        <b>{active(project).name}</b>
      </div>
      <div className="chat" ref={scroll}>
        {thread.length === 0 && (
          <div className="starters">
            <div className="agent-orb">
              <Spark size={35} />
            </div>
            <h2>How can I help?</h2>
            <p>Explore {project.name}, plan the sprint or draft changes. You review every edit.</p>
            {starters.map(([label, Icon]) => (
              <button key={label} onClick={() => void send(label)}>
                <Icon />
                {label}
                <ArrowUpRight />
              </button>
            ))}
          </div>
        )}
        {thread.map(({ prompt, reply, error, result }, index) => (
          <div key={index} className="exchange">
            <div className="bubble">{prompt}</div>
            <div className="response">
              <Spark size={17} />
              Jeeruh
            </div>
            {error ? (
              <div className="error">{error}</div>
            ) : reply ? (
              <>
                <div className="answer">
                  {reply.answer.split(/(\b[A-Z][A-Z0-9]{1,7}-\d+\b)/g).map((text, i) =>
                    data.issues.some((issue) => issue.id === text) ? (
                      <button className="link" key={i} onClick={() => open({ type: 'issue', id: text })}>
                        {text}
                      </button>
                    ) : (
                      text
                    ),
                  )}
                </div>
                {reply.changes.length > 0 && (
                  <div className="proposal-list">
                    {reply.changes.map((change, n) => (
                      <ProposalPreview key={n} change={change} />
                    ))}
                    {result ? (
                      <p className="proposal-result">{result}</p>
                    ) : (
                      index === thread.length - 1 &&
                      (project.role === 'viewer' ? (
                        <p className="hint">This project is read-only. Ask an editor to apply updates.</p>
                      ) : reply.revision !== data.revision ? (
                        <p className="hint">The workspace changed. Ask again for a fresh proposal.</p>
                      ) : (
                        <div className="inline-actions">
                          <button
                            className="button small"
                            disabled={busy}
                            onClick={() => finish('Dismissed')}
                          >
                            Dismiss
                          </button>
                          <button
                            className="button primary small"
                            disabled={busy}
                            onClick={async () => {
                              if (
                                await act(
                                  { type: 'batch', changes: reply.changes },
                                  undefined,
                                  reply.revision,
                                )
                              )
                                finish('Changes applied')
                            }}
                          >
                            <Check size={15} />
                            Apply {reply.changes.length === 1 ? 'change' : reply.changes.length + ' changes'}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </>
            ) : (
              <span className="thinking">Reviewing your project…</span>
            )}
          </div>
        ))}
      </div>
      <div className="compose">
        <div className="prompt">
          <textarea
            ref={box}
            rows={2}
            maxLength={3000}
            data-focus=""
            placeholder="Ask Jeeruh anything…"
            aria-label="Ask Jeeruh a question"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                if (!busy) void send(input)
              }
            }}
          />
          <button
            className="button primary"
            aria-label="Send prompt"
            disabled={!input.trim() || waiting || busy}
            onClick={() => void send(input)}
          >
            <ArrowUp size={18} />
          </button>
        </div>
        <button className="agent-mode" onClick={() => open({ type: 'settings' })}>
          {data.model
            ? (data.security.isolated ? 'On-premises · ' : 'Configured · ') + data.model
            : 'Local mode · Connect a language model'}
          <ArrowUpRight size={13} />
        </button>
      </div>
    </Modal>
  )
}
