import { active, isoDay, issueDefaults } from '../shared/model.ts'
import type { Issue, IssueFields, Member, Project, ProjectIcon, Workspace } from '../shared/model.ts'

export function newProject(key: string, name: string, icon: ProjectIcon, number = 1): Project {
  return {
    key,
    name,
    icon,
    sequence: 0,
    sprints: [
      {
        id: key + '-' + number,
        name: 'Sprint ' + number,
        started: Date.now(),
        start: isoDay(),
        end: isoDay(13),
      },
    ],
  }
}

export const demoMembers: Member[] = [
  'Maya Chen',
  'Alex Morgan',
  'Zoe Brooks',
  'James Park',
  'Lily Hart',
  'Miles Davis',
].map((name, index) => ({ id: 'demo' + index, name, avatar: index, admin: index === 1 }))

export function demoWorkspace(): Workspace {
  const orbit = newProject('ORB', 'Orbit', 'orbit', 24)
  Object.assign(active(orbit), { start: isoDay(-8), end: isoDay(5) })
  const nova = newProject('NVA', 'Nova Mobile', 'zap', 8)
  const design = newProject('DS', 'Design System', 'layers', 12)
  const issues: Issue[] = []
  const now = Date.now()
  const user = (index: number) => demoMembers[index].id
  function add(
    project: Project,
    number: number,
    title: string,
    status: Issue['status'],
    owner: number | null,
    priority: Issue['priority'],
    labels: string[],
    description: string,
    extra: Partial<IssueFields> = {},
    comments: string[] = [],
  ) {
    const issue: Issue = {
      ...issueDefaults(active(project).id, status),
      id: project.key + '-' + number,
      project: project.key,
      title,
      author: user(0),
      updated: now - number * 60000,
      assignee: owner === null ? null : user(owner),
      priority,
      labels,
      description,
      ...extra,
      comments: comments.map((text, i) => ({
        author: user(((owner ?? 0) + i + 1) % demoMembers.length),
        text,
        time: now - (comments.length - i) * 3600000,
      })),
    }
    project.sequence = Math.max(project.sequence, number)
    issues.push(issue)
    return issue
  }

  add(
    orbit,
    142,
    'Build command palette for quick actions',
    'To do',
    1,
    'High',
    ['Frontend', 'UX'],
    'Open the palette with ⌘K or Ctrl+K. Search across destinations and recent actions. The user should be able to complete an action without leaving the keyboard.',
    { points: 5, kind: 'Feature', due: isoDay(2) },
    ['Can we surface recently visited projects too?', 'Yes, I added those to the keyboard flows.'],
  )
  add(
    orbit,
    141,
    'Fix session timeout on token refresh',
    'To do',
    3,
    'Urgent',
    ['Bug', 'Backend'],
    'Users with multiple tabs open sometimes get logged out after refreshing an expired access token. Coordinate simultaneous refreshes across tabs.',
    { points: 3, kind: 'Bug' },
    [
      'Reproduced in Safari with two tabs.',
      'I can reproduce this on Chrome too.',
      'The second request invalidates the first session.',
    ],
  )
  add(
    orbit,
    139,
    'Write API integration guide',
    'To do',
    4,
    'Medium',
    ['Docs'],
    'Include a quickstart for API tokens, a working example and error codes.',
    { points: 3, due: isoDay(3), blockedBy: ['ORB-133'] },
  )
  add(
    orbit,
    138,
    'Add keyboard shortcuts to the editor',
    'To do',
    null,
    'Low',
    ['Frontend'],
    'Support save, cancel and formatting shortcuts on macOS and Windows.',
    { points: 2, blockedBy: ['ORB-142'] },
  )
  add(
    orbit,
    136,
    'Set up weekly usage reports',
    'To do',
    null,
    'Medium',
    ['Analytics'],
    'Summarize weekly feature engagement with a breakdown by plan.',
    { points: 3, kind: 'Story', blockedBy: ['ORB-134'] },
  )

  const hero = add(
    orbit,
    137,
    'Redesign the landing page hero',
    'In progress',
    0,
    'High',
    ['Design'],
    'Bring the new Orbit identity to the homepage. Check the responsive crop on smaller screens and share the final assets with the web team.',
    { kind: 'Story', points: 5, due: isoDay(1) },
    [
      'The new direction looks great. Can we try a lighter background?',
      'Added the lavender version.',
      'The wordmark reads better now.',
      'Let’s use this version for the release.',
    ],
  )
  hero.cover = 'orbit'
  add(
    orbit,
    134,
    'Implement real-time notifications',
    'In progress',
    5,
    'High',
    ['Backend', 'API'],
    'Stream account events to all open clients. Handle reconnects and deliver pending events in order.',
    {
      points: 8,
      due: isoDay(2),
      checklist: [
        { text: 'Define the event schema', done: true },
        { text: 'Add subscription endpoint', done: true },
        { text: 'Reconnect on network changes', done: false },
        { text: 'Test delivery order', done: false },
      ],
    },
    ['We can reuse the existing event queue.'],
  )
  add(
    orbit,
    131,
    'Improve dashboard load time',
    'In progress',
    1,
    'Medium',
    ['Performance'],
    'Defer below-the-fold data fetching and measure time to interactive.',
    { points: 3, due: isoDay(4) },
  )
  add(
    orbit,
    129,
    'Add team permission presets',
    'In progress',
    2,
    'Medium',
    ['Frontend'],
    'Allow admins to create permission presets for new members.',
    { kind: 'Feature', points: 5, blockedBy: ['ORB-141'] },
  )

  add(
    orbit,
    133,
    'Add OAuth support for GitHub',
    'In review',
    3,
    'High',
    ['Backend', 'Auth'],
    'Allow users to sign in with GitHub. Handle revoked permissions and duplicate emails.',
    { points: 5, kind: 'Story', due: isoDay(1) },
    [
      'I tested a new account and an existing account.',
      'Can we include the denied permissions case?',
      'Added a regression test.',
    ],
  )
  add(
    orbit,
    128,
    'Empty states for new workspaces',
    'In review',
    2,
    'Medium',
    ['Design', 'UX'],
    'Review copy and illustrations for the first project, empty activity and search with no results.',
    {
      kind: 'Story',
      points: 3,
      checklist: [
        { text: 'Review onboarding', done: true },
        { text: 'Check zero results', done: true },
        { text: 'Update illustrations', done: true },
      ],
    },
    ['The search flow is ready.', 'Thanks, updating the last illustration now.'],
  )
  add(
    orbit,
    125,
    'Migrate billing webhooks to v2',
    'In review',
    5,
    'Low',
    ['API'],
    'Run both versions against fixtures and verify that customer balances match.',
    { points: 3, due: isoDay(3) },
  )

  add(
    orbit,
    124,
    'Set up CI/CD pipeline',
    'Done',
    5,
    'Medium',
    ['DevOps'],
    'Run type checks, tests and a production build on pull requests.',
    { points: 3, due: isoDay(-2) },
    ['All checks passed.'],
  )
  add(
    orbit,
    122,
    'Create reusable button components',
    'Done',
    4,
    'High',
    ['Design', 'Frontend'],
    'Cover loading, disabled, focused and destructive states. Document usage for developers.',
    { points: 3, kind: 'Story' },
    ['All variants are in the library.', 'Focus rings are visible in both themes.'],
  )
  add(
    orbit,
    120,
    'Resolve timezone offset in reports',
    'Done',
    1,
    'Urgent',
    ['Bug'],
    'Reports now use the timezone configured on the workspace.',
    { points: 2, kind: 'Bug', due: isoDay(-3) },
  )
  add(
    orbit,
    118,
    'Add CSV export to analytics',
    'Done',
    3,
    'Medium',
    ['Analytics'],
    'Export the visible date range with active filters.',
    { points: 2 },
  )
  add(
    orbit,
    115,
    'Audit color contrast',
    'Done',
    2,
    'Low',
    ['UX'],
    'Test focus, hover and default states of shared controls.',
    { points: 1 },
  )
  add(
    orbit,
    111,
    'Improve search suggestions',
    'Done',
    0,
    'Low',
    ['Frontend'],
    'Group result types and emphasize recent documents.',
    { points: 2, kind: 'Feature' },
  )
  add(
    orbit,
    143,
    'Support custom domains',
    'To do',
    null,
    'High',
    ['Backend'],
    'Let admins verify a domain and set a custom URL.',
    { sprint: null, kind: 'Feature', points: 8 },
  )
  add(
    orbit,
    144,
    'Add dark mode to settings',
    'To do',
    0,
    'Low',
    ['Design'],
    'Check all settings controls against the dark palette.',
    { sprint: null, points: 3 },
  )
  add(
    orbit,
    145,
    'Push notifications for mobile',
    'To do',
    null,
    'Medium',
    ['API'],
    'Deliver important account updates to mobile devices.',
    { sprint: null, points: 5, blockedBy: ['ORB-134'] },
  )
  add(
    orbit,
    109,
    'Retry failed billing webhooks',
    'To do',
    null,
    'High',
    [],
    'Replay undelivered billing events until acknowledged.',
    { sprint: null, points: 3 },
  )
  add(
    nova,
    35,
    'Add offline reading',
    'To do',
    1,
    'High',
    ['Mobile'],
    'Cache recently opened articles on the device.',
    { points: 5 },
  )
  add(
    nova,
    32,
    'Update the tab bar icons',
    'In progress',
    4,
    'Medium',
    ['Design'],
    'Align tab icons to the new grid.',
  )
  add(
    nova,
    30,
    'Fix swipe to dismiss',
    'In review',
    3,
    'Medium',
    ['Bug'],
    'Support dragging from the edge.',
    { kind: 'Bug' },
  )
  add(nova, 27, 'Refresh the splash screen', 'Done', 2, 'Low', ['Mobile'], 'Use the approved product logo.')
  add(
    design,
    76,
    'Document typography scale',
    'To do',
    0,
    'High',
    ['Docs'],
    'Add mobile and desktop examples.',
  )
  add(
    design,
    72,
    'Publish shared color tokens',
    'In progress',
    2,
    'High',
    ['Design'],
    'Export tokens for all surfaces.',
  )
  add(
    design,
    68,
    'Align icon sizing',
    'Done',
    1,
    'Medium',
    ['Frontend'],
    'Unify default size and stroke width.',
  )
  // Fictional status changes for the sample workspace only.
  for (const p of [orbit, nova, design]) {
    const sprint = active(p)
    sprint.started = Date.parse(sprint.start)
    const span = now - sprint.started
    const rows = issues.filter((i) => i.sprint === sprint.id)
    for (const [index, i] of rows.entries()) {
      const start = { sprint: i.sprint, time: sprint.started, status: 'To do', points: i.points }
      i.trail = [start]
      if (i.status !== 'To do') {
        const fraction = (((index * 7) % rows.length) + 1) / (rows.length + 1)
        i.trail.push({ ...start, status: i.status, time: start.time + Math.floor(span * fraction) })
      }
    }
  }
  return {
    name: 'Acme Studio',
    projects: [orbit, nova, design],
    issues,
    activity: [142, 131, 120].map((n, i) => ({
      actor: user([0, 3, 2][i]),
      time: now - [12, 60, 260][i] * 60000,
      issue: 'ORB-' + n,
      title: issues.find((x) => x.id === 'ORB-' + n)?.title ?? '',
      message: ['assigned this issue to you', 'moved this issue to In progress', 'marked this issue as Done'][
        i
      ],
      recipient: user(1),
    })),
  }
}
