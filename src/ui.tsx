import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode, CSSProperties } from 'react'
import {
  Bookmark,
  Box,
  Bug,
  Check,
  CheckSquare2,
  CircleDashed,
  Code2,
  Globe,
  Layers,
  UserRound,
  X,
  Zap,
} from 'lucide-react'
import type {
  Action,
  Issue,
  Kind,
  Member,
  Priority,
  Project,
  ProjectIcon,
  Snapshot,
  Status,
} from '../shared/model.ts'
import { priorities, statuses } from '../shared/model.ts'

export type Page =
  | 'Issues'
  | 'Releases'
  | 'Project settings'
  | 'Reports'
  | 'Board'
  | 'Backlog'
  | 'Timeline'
  | 'Insights'
  | 'My issues'
  | 'Inbox'
export type Overlay =
  | {
      type:
        | 'project'
        | 'sprint'
        | 'finish'
        | 'history'
        | 'team'
        | 'settings'
        | 'developer'
        | 'search'
        | 'security'
        | 'resetDemo'
    }
  | { type: 'editProject' | 'access'; project: string }
  | { type: 'plan'; planId?: string }
  | { type: 'issue'; id: string }
  | {
      type: 'create'
      status?: Status
      backlog?: boolean
      due?: string
      parent?: string
      clone?: string
      sprint?: string
      version?: string
      kind?: Kind
    }
  | { type: 'agent'; prompt?: string }
  | null

export interface Shell {
  data: Snapshot
  project: Project
  page: Page
  kanban: boolean
  switchBoard: (kanban: boolean) => void
  open: (overlay: Overlay) => void
  navigate: (project: string, page: Page) => void
  act: (action: Action, message?: string, revision?: number) => Promise<boolean>
  mutate: (path: string, body: unknown, message?: string, image?: File, files?: File[]) => Promise<boolean>
  notify: (message: string) => void
  busy: boolean
  toast: string
}

export const Context = createContext<Shell | null>(null)
// Selected by site/build.mjs at compile time, never by URL or account settings.
export const liveDemo = import.meta.env.MODE === 'playground'
export function useApp() {
  const context = useContext(Context)
  if (!context) throw new Error('Missing workspace')
  return context
}

export class RequestError extends Error {
  status: number
  constructor(status: number, text: string) {
    super(text)
    this.status = status
  }
}
export async function request<T>(path: string, body?: unknown, active = false): Promise<T> {
  if (liveDemo) {
    const { demoRequest } = await import('./demo.ts')
    return demoRequest<T>(path, body)
  }
  const response = await fetch(
    '/api/' + path,
    body === undefined
      ? active
        ? { headers: { 'X-BacklogBear-Active': '1' } }
        : {}
      : {
          method: 'POST',
          headers:
            body instanceof FormData
              ? { 'X-BacklogBear': '1' }
              : {
                  'Content-Type': body instanceof File ? body.type : 'application/json',
                  'X-BacklogBear': '1',
                },
          body: body instanceof File || body instanceof FormData ? body : JSON.stringify(body),
        },
  )
  if (response.status === 204) return null as T
  const data = await response.json()
  if (!response.ok) throw new RequestError(response.status, data.error || 'Please try again.')
  return data
}

export function useStored<T>(key: string, initial: T, persist = true) {
  persist = persist && !liveDemo
  const [value, set] = useState<T>(() => {
    try {
      if (!persist) return initial
      return JSON.parse(localStorage.getItem(key) ?? 'null') ?? initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      if (persist) localStorage.setItem(key, JSON.stringify(value))
    } catch {
      /* Browser storage disabled. */
    }
  }, [key, value, persist])
  return [value, set] as const
}

export function Brand() {
  return (
    <span className="brand">
      <img src="/backlogbear.svg" alt="" />
      Backlog Bear
    </span>
  )
}

export function Spark({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className="spark"
      aria-hidden="true"
    >
      <path d="M10.1 3.55c.29-1.11 1.89-1.11 2.18 0l.74 2.84a7.15 7.15 0 0 0 5.11 5.11l2.85.75c1.09.29 1.09 1.87 0 2.16l-2.85.74a7.15 7.15 0 0 0-5.11 5.11l-.74 2.54c-.29 1.1-1.89 1.1-2.18 0l-.73-2.54a7.15 7.15 0 0 0-5.11-5.11l-2.85-.74c-1.1-.29-1.1-1.87 0-2.16l2.85-.75a7.15 7.15 0 0 0 5.11-5.11Z" />
      <path d="M19.4.45q.37-.88.74 0c.6 2.34 1.06 2.92 3.47 3.54q.85.38 0 .73c-2.41.62-2.87 1.2-3.47 3.54q-.37.86-.74 0c-.6-2.34-1.1-2.92-3.48-3.54q-.85-.35 0-.73c2.38-.62 2.88-1.2 3.48-3.54Z" />
    </svg>
  )
}

export function ProjectMark({ icon, size = 22 }: { icon: ProjectIcon; size?: number }) {
  const Icon = { layers: Layers, box: Box, zap: Zap, globe: Globe, code: Code2, orbit: Globe }[icon]
  return (
    <span className={'project-mark ' + icon} style={{ width: size, height: size }} aria-hidden="true">
      {icon === 'orbit' ? (
        <svg width="86%" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <circle cx="12" cy="12" r="7.4" />
          <ellipse cx="12" cy="12" rx="11.5" ry="3.25" transform="rotate(-32 12 12)" />
        </svg>
      ) : (
        <Icon size={size * 0.68} strokeWidth={2.3} fill={icon === 'zap' ? 'currentColor' : 'none'} />
      )}
    </span>
  )
}

export function Avatar({ person, size = 25 }: { person?: Member; size?: number }) {
  const a = person?.avatar
  const style: CSSProperties = { width: size, height: size, fontSize: size * 0.4 }
  if (a !== undefined) {
    style.backgroundImage = "url('/art/team.webp')"
    style.backgroundPosition = (a % 3) * 50 + '% ' + Math.floor(a / 3) * 100 + '%'
  }
  return (
    <span
      role="img"
      aria-label={person?.name ?? 'Unassigned'}
      title={person?.name ?? 'Unassigned'}
      style={style}
      className={'avatar' + (person ? '' : ' unassigned')}
    >
      {a === undefined &&
        (person ? (
          person.name
            .split(/\s+/)
            .slice(0, 2)
            .map((s) => s[0])
            .join('')
            .toUpperCase()
        ) : (
          <UserRound size={size * 0.62} />
        ))}
    </span>
  )
}

export function StatusMark({ status }: { status: Status }) {
  return (
    <span
      title={status}
      className={
        'status-mark s' +
        (statuses.findIndex((s) => s === status) < 0 ? 1 : statuses.findIndex((s) => s === status))
      }
      role="img"
      aria-label={status}
    >
      {status === 'To do' ? (
        <CircleDashed size={17} strokeWidth={2.5} />
      ) : status === 'Done' ? (
        <Check size={11} strokeWidth={3.4} />
      ) : null}
    </span>
  )
}

export function KindMark({ kind }: { kind: Kind }) {
  const Icon = { Task: CheckSquare2, Story: Bookmark, Feature: Zap, Epic: Layers, Bug }[kind]
  return (
    <span aria-label={kind} role="img" className={'kind ' + kind} title={kind}>
      <Icon size={15} strokeWidth={2.2} fill={kind === 'Feature' ? 'currentColor' : 'none'} />
    </span>
  )
}

export function PriorityMark({ priority }: { priority: Priority }) {
  const rank = priorities.indexOf(priority)
  return (
    <span
      role="img"
      aria-label={priority + ' priority'}
      title={priority + ' priority'}
      className={'priority p' + rank}
    >
      {rank === 0 ? (
        <b>!</b>
      ) : (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
          {[0, 1, 2].map((v) => (
            <rect
              key={v}
              x={v * 5 + 1.5}
              y={10 - 4 * v}
              width="3.1"
              height={4 + 4 * v}
              rx="1"
              fill={v <= 3 - rank ? 'currentColor' : '#dfe1e9'}
            />
          ))}
        </svg>
      )}
    </span>
  )
}

const labelColors: Record<string, string> = {
  frontend: 'blue',
  design: 'purple',
  ux: 'pink',
  backend: 'mint',
  bug: 'red',
  api: 'orange',
  auth: 'amber',
  devops: 'cyan',
  docs: 'amber',
  analytics: 'blue',
  performance: 'orange',
  mobile: 'purple',
}
export function Labels({ labels }: { labels: string[] }) {
  return labels.length ? (
    <span className="tags">
      {labels.map((l) => (
        <span className={'tag ' + (labelColors[l.toLowerCase()] ?? 'gray')} key={l}>
          {l}
        </span>
      ))}
    </span>
  ) : null
}

export function IssueKey({ issue }: { issue: Issue }) {
  return (
    <span className="issue-key">
      <KindMark kind={issue.kind} />
      {issue.id}
    </span>
  )
}

export function useDismiss(close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [close])
  return ref
}

export function Modal({
  children,
  label,
  className = '',
  close,
}: {
  children: ReactNode
  label: string
  className?: string
  close?: () => void
}) {
  const { open, toast } = useApp()
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = close ?? (() => open(null))
  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    el?.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => el?.close()
  }, [])
  return (
    <dialog
      aria-label={label}
      ref={dialog}
      className={'modal ' + className}
      onCancel={(e) => {
        e.preventDefault()
        dismiss()
      }}
      onMouseDown={(e) => {
        if (e.target === dialog.current) dismiss()
      }}
    >
      <div className="modal-inner">
        {children}
        {toast && (
          <div className="toast" role="status">
            {toast}
          </div>
        )}
      </div>
    </dialog>
  )
}

export function ModalTitle({ children }: { children: ReactNode }) {
  const { open } = useApp()
  return (
    <div className="modal-title">
      <h2>{children}</h2>
      <button type="button" className="icon" aria-label="Close" onClick={() => open(null)}>
        <X />
      </button>
    </div>
  )
}
