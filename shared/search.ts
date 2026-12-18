import { config, isoDay, priorities } from './model.ts'
import type { Issue, Snapshot } from './model.ts'

interface Token {
  text: string
  quoted: boolean
}
type Read = (i: Issue) => string[]
type Test = (i: Issue) => boolean
function tokenize(source: string) {
  if (source.length > 1500) throw new Error('Use a query of 1,500 characters or fewer.')
  const tokens: Token[] = []
  const pattern = /\s+|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|!=|!~|>=|<=|[=~><(),]|[^\s=~<>()!,'"]+/gy
  while (pattern.lastIndex < source.length) {
    const match = pattern.exec(source)
    if (!match) throw new Error('Check your quotes and comparison operators.')
    if (!match[0].trim()) continue
    const quoted = /^['"]/.test(match[0])
    const text = quoted ? match[0].slice(1, -1).replace(/\\(.)/g, '$1') : match[0]
    tokens.push({ text, quoted })
  }
  return tokens
}
const lower = (s: string) => s.toLowerCase()
const values = (...xs: (string | undefined | null)[]) => xs.filter((v): v is string => !!v)
const quote = (s: string) => JSON.stringify(s)
export function search(
  data: Pick<Snapshot, 'issues' | 'members' | 'projects' | 'me'>,
  source: string,
): Issue[] {
  const members = new Map(data.members.map((m) => [m.id, m.name]))
  const projects = new Map(data.projects.map((p) => [p.key, p]))
  const sprints = new Map(data.projects.flatMap((p) => p.sprints.map((s) => [s.id, s] as const)))
  const people = (id: string | null) => (id ? values(id, members.get(id)) : [])
  const byId = new Map(data.issues.map((i) => [i.id, i]))
  const reads: Record<string, Read> = {
    key: (i) => [i.id],
    source: (i) => values(i.sourceKey),
    project: (i) => values(i.project, projects.get(i.project)?.name),
    summary: (i) => [i.title],
    description: (i) => values(i.description),
    text: (i) =>
      values(i.id, i.sourceKey, i.title, i.description, ...i.labels, ...i.comments.map((c) => c.text)),
    status: (i) => [i.status],
    statuscategory: (i) => [i.status === 'Done' ? 'Done' : i.status === 'To do' ? 'To do' : 'In progress'],
    priority: (i) => [i.priority],
    type: (i) => [i.kind],
    assignee: (i) => people(i.assignee),
    reporter: (i) => people(i.author),
    labels: (i) => i.labels,
    sprint: (i) => (i.sprint ? values(i.sprint, sprints.get(i.sprint)?.name) : []),
    fixversion: (i) => values(i.version),
    component: (i) => values(i.component),
    parent: (i) => values(i.parent),
    points: (i) => [String(i.points)],
    due: (i) => values(i.due),
    created: (i) => (i.created ? [isoDay(0, new Date(i.created))] : []),
    updated: (i) => [isoDay(0, new Date(i.updated))],
    blocked: (i) => [String(i.blockedBy.some((k) => byId.get(k)?.status !== 'Done'))],
    watcher: (i) => i.watchers ?? [],
    timespent: (i) => [String(i.worklog?.reduce((n, w) => n + w.minutes, 0) ?? 0)],
  }
  const aliases = new Map(
    Object.entries({
      issuekey: 'key',
      id: 'key',
      issuetype: 'type',
      kind: 'type',
      label: 'labels',
      title: 'summary',
      duedate: 'due',
      version: 'fixversion',
      storypoints: 'points',
      components: 'component',
      author: 'reporter',
    }),
  )
  const tokens = tokenize(source.trim())
  let pos = 0
  const peek = (s: string) => !!tokens[pos] && !tokens[pos].quoted && tokens[pos].text.toLowerCase() === s
  function take(s: string) {
    if (!peek(s)) return false
    pos++
    return true
  }
  function expect(s: string) {
    if (!take(s)) throw new Error('Expected ' + quote(s) + ' near item ' + (pos + 1) + '.')
  }
  function word() {
    const t = tokens[pos++]
    if (!t || (!t.quoted && /^[(),=~!<>]/.test(t.text)))
      throw new Error('Expected a field or value near item ' + pos + '.')
    return t
  }
  function field() {
    const raw = word().text
    const key = lower(raw).replaceAll(' ', '')
    const name = aliases.get(key) ?? key
    if (Object.hasOwn(reads, name)) return { name, read: reads[name] }
    const ids = new Map<string, string>()
    let numeric = true
    for (const p of data.projects)
      for (const f of config(p).fields)
        if (lower(f.name) === lower(raw.replace(/^custom\./i, ''))) {
          ids.set(p.key, f.id)
          if (f.type !== 'Number') numeric = false
        }
    if (!ids.size) throw new Error('Unknown field ' + quote(raw) + '. Quote field names that include spaces.')
    return {
      name: numeric ? 'points' : 'custom',
      read: (i: Issue) => values(i.custom?.[ids.get(i.project) ?? '']),
    }
  }
  function value() {
    const token = word()
    if (token.quoted) return [lower(token.text)]
    const val = lower(token.text)
    if (val === '@me') return [lower(data.me.id)]
    if (!take('(')) {
      if (/^[+-]?\d{1,4}[dw]$/.test(val)) return [isoDay(parseInt(val) * (val.endsWith('w') ? 7 : 1))]
      return [val]
    }
    expect(')')
    if (val === 'currentuser') return [lower(data.me.id)]
    if (['now', 'startofday', 'endofday'].includes(val)) return [isoDay()]
    if (['opensprints', 'closedsprints', 'futuresprints'].includes(val))
      return [...sprints.values()]
        .filter((s) =>
          val === 'opensprints' ? !s.closed && !s.planned : val === 'closedsprints' ? s.closed : s.planned,
        )
        .map((s) => lower(s.id))
    throw new Error('Unknown function ' + val + '().')
  }
  function compare(name: string, a: string, b: string) {
    if (name === 'points' || name === 'timespent') return Number(a) - Number(b)
    if (name === 'priority')
      return priorities.findIndex((p) => lower(p) === b) - priorities.findIndex((p) => lower(p) === a)
    return a.localeCompare(b, 'en', { numeric: true })
  }
  function clause(): Test {
    const { read, name } = field()
    if (take('is')) {
      const not = take('not')
      if (!take('empty') && !take('null')) throw new Error('Use IS EMPTY or IS NOT EMPTY.')
      return (i) => Boolean(read(i).length) === not
    }
    const negative = take('not')
    if (take('in')) {
      const list = take('(')
      const options = value()
      if (list) {
        while (take(',')) options.push(...value())
        expect(')')
      }
      const set = new Set(options)
      return (i) => {
        const xs = read(i)
        return xs.length > 0 && xs.some((x) => set.has(lower(x))) !== negative
      }
    }
    if (negative) throw new Error('Use NOT IN with a list of values.')
    const op = tokens[pos++]
    if (!op || op.quoted || !['=', '!=', '~', '!~', '>', '<', '>=', '<='].includes(op.text))
      throw new Error('Choose an operator such as =, ~, IN or IS EMPTY.')
    const options = value()
    if (options.length !== 1) throw new Error('Use IN with a list or sprint function.')
    const want = options[0]
    if ((name === 'points' || name === 'timespent') && !Number.isFinite(Number(want)))
      throw new Error('Enter a numeric value.')
    return (i) => {
      const xs = read(i).map(lower)
      if (!xs.length) return false
      if (op.text === '!=') return !xs.includes(want)
      if (op.text === '!~') return xs.every((x) => !x.includes(want))
      return xs.some((x) => {
        const n = compare(name, x, want)
        switch (op.text) {
          case '=':
            return x === want
          case '~':
            return x.includes(want)
          case '>':
            return n > 0
          case '<':
            return n < 0
          case '>=':
            return n >= 0
          default:
            return n <= 0
        }
      })
    }
  }
  function atom(): Test {
    if (take('not')) {
      const test = atom()
      return (i) => !test(i)
    }
    if (take('(')) {
      const test = or()
      expect(')')
      return test
    }
    return clause()
  }
  function and(): Test {
    const tests = [atom()]
    while (take('and')) tests.push(atom())
    return (i) => tests.every((t) => t(i))
  }
  function or(): Test {
    const tests = [and()]
    while (take('or')) tests.push(and())
    return (i) => tests.some((t) => t(i))
  }
  const test: Test = !tokens.length || peek('order') ? () => true : or()
  const sorters: ((a: Issue, b: Issue) => number)[] = []
  if (take('order')) {
    expect('by')
    do {
      const { read, name } = field()
      const direction = take('desc') ? -1 : 1
      if (direction === 1) take('asc')
      sorters.push((a, b) => {
        const x = read(a)[0],
          y = read(b)[0]
        if (!x || !y) return Number(!!y) - Number(!!x)
        return direction * compare(name, lower(x), lower(y))
      })
    } while (take(','))
  }
  if (pos < tokens.length)
    throw new Error(
      'Unexpected ' +
        quote(tokens[pos].text) +
        '. Quote multi-word values and separate clauses with AND or OR.',
    )
  const result = data.issues.filter(test)
  if (sorters.length)
    result.sort((a, b) => {
      for (const sort of sorters) {
        const n = sort(a, b)
        if (n) return n
      }
      return 0
    })
  return result
}
