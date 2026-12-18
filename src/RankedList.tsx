import { createContext, useContext, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { GripVertical } from 'lucide-react'
import { stages } from '../shared/model.ts'
import type { Action, Issue } from '../shared/model.ts'
import { StatusMark, useApp } from './ui.tsx'

const Ranking = createContext(false)
type Drag = { id: string; revision: number; touch?: number }
type Destination = { node: HTMLElement; style: string; action: Action }
function destination(target: Element | null, y: number, source: Drag): Destination | null {
  const id = source.id
  const status = target?.closest<HTMLElement>('[data-drop-status]')
  if (status)
    return {
      node: status,
      style: 'drop-into',
      action: { type: 'update', id, fields: { status: status.dataset.dropStatus } },
    }
  const group = target?.closest<HTMLElement>('[data-plan-id]')
  const row = target?.closest<HTMLElement>('[data-rank-row]')
  const sprint = group ? group.dataset.planId || null : undefined
  if (row) {
    if (row.dataset.rankRow === id) return null
    const rect = row.getBoundingClientRect()
    const delta = y - rect.top - rect.height / 2
    const after =
      Math.abs(delta) < 3
        ? rect.top >
          (row.closest('.rank-area')?.querySelector('.rank-source')?.getBoundingClientRect().top ?? 0)
        : delta > 0
    return {
      node: row,
      style: after ? 'rank-after' : 'rank-before',
      action: { type: 'rank', id, anchor: row.dataset.rankRow!, after, sprint },
    }
  }
  if (group)
    return {
      node: group,
      style: 'drop-into',
      action: { type: 'rank', id, anchor: null, after: true, sprint },
    }
  return null
}
export function RankArea({
  children,
  issues,
  manual,
}: {
  children: ReactNode
  issues?: Issue[]
  manual?: () => void
}) {
  const { act, project, data, busy } = useApp()
  const pressed = useRef<Element | null>(null)
  const drag = useRef<Drag | null>(null)
  const container = useRef<HTMLDivElement>(null)
  const previous = useRef<Destination | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const point = useRef({ x: 0, y: 0 })
  const enabled = project.role === 'editor'
  function indicate(next: Destination | null) {
    const last = previous.current
    if (last?.node !== next?.node || last?.style !== next?.style) {
      last?.node.classList.remove(last.style)
      next?.node.classList.add(next.style)
    }
    previous.current = next
  }
  function reset() {
    if (timer.current !== undefined) window.cancelAnimationFrame(timer.current)
    timer.current = undefined
    indicate(null)
    drag.current = null
    pressed.current = null
    container.current?.querySelector('.rank-source')?.classList.remove('rank-source')
    container.current?.classList.remove('ranking')
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') reset()
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', reset)
    return () => {
      reset()
      window.removeEventListener('blur', reset)
      window.removeEventListener('keydown', escape)
    }
  }, [])
  if (!enabled) return <>{children}</>
  function start(target: Element, touch?: number) {
    const row = target.closest<HTMLElement>('[data-rank-row]')
    if (!row || !row.dataset.rankRow || busy) return false
    drag.current = { id: row.dataset.rankRow, revision: data.revision, touch }
    container.current?.classList.add('ranking')
    row.classList.add('rank-source')
    return true
  }
  function at(x: number, y: number) {
    const el = document.elementFromPoint(x, y)
    return el && container.current?.contains(el) && drag.current ? destination(el, y, drag.current) : null
  }
  function touchScroll() {
    if (drag.current?.touch === undefined) return
    const page = container.current?.closest('.page')
    const { x, y } = point.current
    if (page) {
      const bounds = page.getBoundingClientRect()
      if (y > bounds.bottom - 55) page.scrollTop += 9
      else if (y < bounds.top + 55) page.scrollTop -= 9
    }
    indicate(at(x, y))
    timer.current = window.requestAnimationFrame(touchScroll)
  }
  async function finish(dest: Destination | null) {
    const source = drag.current
    reset()
    if (!source || !dest) return
    if (
      await act(
        dest.action,
        dest.action.type === 'rank' ? 'Issue order saved' : 'Status updated',
        source.revision,
      )
    ) {
      if (dest.action.type === 'rank') manual?.()
    }
  }
  return (
    <Ranking.Provider value={true}>
      <div
        ref={container}
        className="rank-area"
        onMouseDownCapture={(e) => {
          pressed.current = (e.target as Element).closest('[data-rank-row]')
        }}
        onMouseUpCapture={() => {
          pressed.current = null
        }}
        onDragStart={(e) => {
          if (
            !(e.target as Element).closest('[data-rank-row]') ||
            !start(pressed.current ?? (e.target as Element))
          ) {
            e.preventDefault()
            return
          }
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('application/x-backlogbear-rank', 'move')
        }}
        onDragOver={(e) => {
          if (!drag.current) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          indicate(destination(e.target as Element, e.clientY, drag.current))
        }}
        onDrop={(e) => {
          if (!drag.current) return
          e.preventDefault()
          void finish(destination(e.target as Element, e.clientY, drag.current))
        }}
        onDragEnd={reset}
        onDragLeave={(e) => {
          if (!container.current?.contains(e.relatedTarget as Node | null)) indicate(null)
        }}
        onPointerDown={(e) => {
          if (e.pointerType === 'mouse' || !(e.target as Element).closest('.rank-handle')) return
          if (!start(e.target as Element, e.pointerId)) return
          e.currentTarget.setPointerCapture(e.pointerId)
          point.current = { x: e.clientX, y: e.clientY }
          touchScroll()
        }}
        onPointerMove={(e) => {
          if (drag.current?.touch === e.pointerId) point.current = { x: e.clientX, y: e.clientY }
        }}
        onPointerUp={(e) => {
          if (drag.current?.touch === e.pointerId) void finish(at(e.clientX, e.clientY))
        }}
        onPointerCancel={(e) => {
          if (drag.current?.touch === e.pointerId) reset()
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.touch === e.pointerId) reset()
        }}
        onKeyDown={(e) => {
          const row = (e.target as Element).closest<HTMLElement>('[data-rank-row]')
          if (!row || !e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return
          e.preventDefault()
          const down = e.key === 'ArrowDown'
          const neighbor = down ? row.nextElementSibling : row.previousElementSibling
          const anchor = neighbor?.getAttribute('data-rank-row')
          if (!anchor) return
          void act({ type: 'rank', id: row.dataset.rankRow!, anchor, after: down }, 'Issue order saved').then(
            (ok) => {
              if (ok) {
                manual?.()
                row.querySelector('button')?.focus()
              }
            },
          )
        }}
      >
        {issues && !!issues.length && (
          <div className="rank-stages">
            <span className="rank-instruction">Drag to reorder or change status</span>
            {stages(project).map((s) => (
              <span key={s} data-drop-status={s}>
                <StatusMark status={s} />
                {s}
                <b>{issues.filter((i) => i.status === s).length}</b>
              </span>
            ))}
          </div>
        )}
        {children}
      </div>
    </Ranking.Provider>
  )
}
export function RankedRow({ issue, children }: { issue: Issue; children: ReactNode }) {
  const active = useContext(Ranking)
  return (
    <div className="list-item" draggable={active} data-rank-row={active ? issue.id : undefined}>
      {active && (
        <button
          type="button"
          className="rank-handle"
          title="Drag to reorder, or use Alt + ↑ / ↓"
          aria-label={'Reorder ' + issue.id}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          onClick={(e) => e.currentTarget.focus()}
        >
          <GripVertical size={16} />
        </button>
      )}
      {children}
    </div>
  )
}
