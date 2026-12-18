import { isoDay, daysBetween, points } from './model.ts'
import type { Issue, Sprint } from './model.ts'

// Use the visible issue histories, including work that left a sprint. Never invent a past estimate.
function observation(i: Issue, sprint: Sprint, time: number) {
  return i.trail?.findLast(
    (r) =>
      r.time <= time &&
      (!sprint.closed || r.time < sprint.closed || (r.time === sprint.closed && r.sprint === sprint.id)),
  )
}
export function reportRows(sprint: Sprint, issues: Issue[]) {
  if (!sprint.closed || !sprint.started) return issues.filter((i) => i.sprint === sprint.id)
  const rows: Issue[] = []
  for (const i of issues) {
    const state = observation(i, sprint, sprint.closed)
    if (state?.sprint === sprint.id)
      rows.push({ ...i, sprint: state.sprint, points: state.points, status: state.status })
  }
  return rows
}
export function scopeAt(sprint: Sprint, issues: Issue[], time: number) {
  let total = 0,
    done = 0,
    count = 0
  for (const i of issues) {
    const state = observation(i, sprint, time)
    if (state?.sprint !== sprint.id) continue
    total += state.points
    count++
    if (state.status === 'Done') done += state.points
  }
  return { total, done, remaining: total - done, count }
}
export function velocity(sprint: Sprint, issues: Issue[]) {
  const rows = issues.filter((i) => i.sprint === sprint.id)
  return {
    name: sprint.name,
    completed: points(rows.filter((i) => i.status === 'Done')),
    committed: sprint.started ? scopeAt(sprint, issues, sprint.started).total : null,
  }
}
export function burndown(sprint: Sprint, issues: Issue[], now = Date.now()) {
  const last = Math.min(now, sprint.closed ?? now)
  const today = isoDay(0, new Date(last))
  const start = sprint.started ? isoDay(0, new Date(sprint.started)) : today
  const first = start > today ? today : start
  // Sample at most 90 intervals, keeping the first and final observations.
  const span = daysBetween(first, today)
  const step = Math.max(1, Math.ceil(span / 90))
  const result = []
  if (!sprint.started) {
    const rows = issues.filter((i) => i.sprint === sprint.id)
    const total = points(rows),
      done = points(rows.filter((i) => i.status === 'Done'))
    return [{ day: today, total, done, remaining: total - done, count: rows.length }]
  }
  for (let n = 0; ; n = Math.min(n + step, span)) {
    const day = isoDay(n, new Date(first))
    result.push({ day, ...scopeAt(sprint, issues, Math.min(Date.parse(day) + 86400000 - 1, last)) })
    if (n === span) break
  }
  return result
}
