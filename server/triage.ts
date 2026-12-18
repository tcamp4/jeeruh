import type { Issue, IssueFields, Proposal } from '../shared/model.ts'

// A small, per-project nearest-neighbor model. Rebuild on demand so deleted
// content is never kept in a second index. Titles carry more weight than prose.
const stop = new Set(
  'a an the of be and for in as from can to it is by or on into are this with when after at has have new use for add let set'.split(
    ' ',
  ),
)

function terms(value: string) {
  return (
    value
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]{2,}/gu) ?? []
  ).filter((word) => !stop.has(word))
}

function frequencies(issue: Pick<IssueFields, 'title' | 'description'>) {
  const counts = new Map<string, number>()
  for (const word of terms(issue.description.slice(0, 1500))) counts.set(word, (counts.get(word) ?? 0) + 1)
  for (const word of terms(issue.title)) counts.set(word, (counts.get(word) ?? 0) + 3)
  return counts
}

function fit(issues: Issue[]) {
  const docs = issues.map((issue) => ({ issue, counts: frequencies(issue) }))
  const df = new Map<string, number>()
  for (const doc of docs) {
    for (const word of doc.counts.keys()) df.set(word, (df.get(word) ?? 0) + 1)
  }
  function normalize(counts: Map<string, number>) {
    const vector = new Map<string, number>()
    let sum = 0
    for (const [word, count] of counts) {
      const weight = (1 + Math.log(count)) * (1 + Math.log((docs.length + 1) / (1 + (df.get(word) ?? 0))))
      vector.set(word, weight)
      sum += weight ** 2
    }
    for (const [word, weight] of vector) vector.set(word, weight / Math.sqrt(sum))
    return vector
  }
  const vectors = docs.map(({ issue, counts }) => ({ issue, vector: normalize(counts) }))
  return (query: Pick<IssueFields, 'title' | 'description'>) => {
    const target = normalize(frequencies(query))
    const title = new Set(terms(query.title))
    return vectors
      .map(({ issue, vector }) => {
        let similarity = 0
        let overlap = 0
        for (const [term, value] of target) {
          if (vector.has(term)) overlap++
          similarity += value * (vector.get(term) ?? 0)
        }
        const sharedTitle = new Set(terms(issue.title).filter((word) => title.has(word))).size
        return { issue, similarity, overlap, sharedTitle }
      })
      .filter((n) => n.similarity >= 0.16 && (n.sharedTitle >= 2 || n.overlap >= 3 || n.similarity >= 0.45))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 3)
  }
}

export function triage(projectIssues: Issue[]) {
  const queue = projectIssues.filter(
    (i) => !i.sprint && i.status !== 'Done' && (!i.assignee || !i.labels.length),
  )
  const training = projectIssues.filter((i) => i.sprint && (i.assignee || i.labels.length))
  const neighbors = fit(training)
  const changes: Proposal[] = []
  const sources: string[] = []
  for (const item of queue) {
    const matches = neighbors(item)
    if (!matches.length) continue
    const scores = new Map<string, number>()
    for (const { issue, similarity } of matches) {
      if (issue.assignee) scores.set(issue.assignee, (scores.get(issue.assignee) ?? 0) + similarity)
    }
    const [assignee, score] = [...scores.entries()].sort((a, b) => b[1] - a[1])[0] ?? []
    const total = [...scores.values()].reduce((a, b) => a + b, 0)
    const fields: Partial<IssueFields> = {}
    if (!item.assignee && assignee && score > total / 2) fields.assignee = assignee
    if (!item.labels.length && matches[0].issue.labels.length) fields.labels = matches[0].issue.labels
    if (!Object.keys(fields).length) continue
    changes.push({ type: 'update', id: item.id, fields })
    sources.push(item.id + ' resembles ' + matches.map((m) => m.issue.id).join(', '))
    if (changes.length === 12) break
  }
  const answer = changes.length
    ? 'I compared backlog titles and descriptions with sprint work in this project. Here are the closest matches for each suggestion.\n\n' +
      sources.join('\n') +
      '\n\nI left existing owners and labels alone. Check availability before assigning.'
    : queue.length
      ? 'I couldn’t find close enough matches. Assigning owners and labels to similar sprint issues will give me more examples.'
      : 'Every open backlog issue already has an owner and labels, or the backlog is empty.'
  return { answer, changes }
}
