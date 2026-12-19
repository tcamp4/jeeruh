import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'vite'
import * as icons from 'lucide-react'

const site = fileURLToPath(new URL('.', import.meta.url))
const out = site + 'dist/'
const root = site + '../'
await mkdir(out, { recursive: true })
const repo = 'https://github.com/tcamp4/backlogbear'
const { results } = JSON.parse(await readFile(root + 'docs/benchmark.json', 'utf8'))

// Ship all four comparisons as HTML so keyboard selection works without client JS.
function comparison(size) {
  const rows = results.filter((row) => row.size === size)
  const timing = (name) => rows.find((row) => row.server === name).editMs
  const baseline = timing('Node')
  const compact = timing('Rust compact')
  const max = Math.max(...rows.map((row) => row.editMs))
  const id = 'issues-' + size
  const label = size.toLocaleString('en-US')
  const bar = (name, ms) => `
    <div class="timing">
      <span>${name}</span><strong>${ms.toFixed(2)} ms</strong>
      <svg width="100%" height="10" aria-hidden="true">
        <rect width="${((ms / max) * 100).toFixed(2)}%" height="10" rx="5"/>
      </svg>
    </div>`
  return `
    <input type="radio" name="issues" id="${id}" ${size === 10000 ? 'checked' : ''}>
    <label for="${id}">${label}</label>
    <figure aria-label="Median title edit with ${label} issues">
      ${bar('Node.js · full', baseline)}
      ${bar('Rust · full', timing('Rust'))}
      ${bar('Rust · compact', compact)}
      <figcaption>Rust compact vs. Node.js <strong>${(baseline / compact).toFixed(1)}× faster</strong></figcaption>
    </figure>`
}

// Use the public, fictional Orbit fixture for the illustrated walkthrough. Only
// the fields shown in the illustrations are written to the static site.
const { data, members } = JSON.parse(await readFile(root + 'backend/assets/demo.json', 'utf8'))
const project = data.projects.find((p) => p.key === 'ORB')
const sprint = data.issues.filter((i) => i.project === project.key && i.sprint === project.sprints[0].id)
const issue = (n) => sprint.find((i) => i.id === 'ORB-' + n)
const escape = (value) => renderToStaticMarkup(value)
const face = (member) => `<i class="person face-${Number(member.avatar)}" aria-hidden="true"></i>`

function ticket(n, moving = false) {
  const item = issue(n)
  return `<div class="ticket surface${moving ? ' transfer' : ''}">
    <div class="ticket-id">${item.kind === 'Story' ? '{{Bookmark}}' : '{{SquareCheck}}'} ${escape(item.id)} {{ChartNoAxesColumnIncreasing}}</div>
    ${item.cover === 'orbit' ? '<img class="orbit-cover" src="/orbit.webp" alt="" loading="lazy">' : ''}
    <strong>${escape(item.title)}</strong>
    <div class="ticket-info"><span>${escape(item.labels[0])}</span>{{MessageSquare}} ${item.comments.length} ${face(members.find((m) => m.id === item.assignee))}</div>
    ${moving ? '<div class="hand">{{MousePointer2}}<span>Maya</span></div>' : ''}
  </div>`
}
function lane(name, numbers, delta) {
  const count = sprint.filter((i) => i.status === name).length
  return `<div class="lane">
    <div class="lane-title">${delta < 0 ? '{{CircleDashed}}' : '{{CircleDot}}'} ${name} <span>${count}</span><span>${count + delta}</span></div>
    <div class="pile">${numbers.map((n) => ticket(n)).join('')}</div>
  </div>`
}
const boardScene = `<div class="lanes">${lane('In progress', [134, 131], -1)}${lane('In review', [133, 128], 1)}${ticket(137, true)}</div>`

const open = sprint.filter((i) => i.status !== 'Done')
const points = (issues) => issues.reduce((total, i) => total + i.points, 0)
const workloads = members
  .map((member) => {
    const load = points(open.filter((i) => i.assignee === member.id))
    return `<div class="workload" data-points="${load}" data-member="${escape(member.id)}">
    ${face(member)} <span>${escape(member.name)}</span>
    <div class="measure" aria-hidden="true"><i></i><b></b></div>
    <span>${load} / 8 pts</span>
  </div>`
  })
  .join('')
const proposals = [
  [136, 4],
  [138, 0],
]
  .map(([number, index]) => {
    const item = issue(number)
    const member = members[index]
    return `<div class="suggestion">
    <div>${item.kind === 'Story' ? '{{Bookmark}}' : '{{SquareCheck}}'} ${escape(item.id)} <span>${item.points} pts</span></div>
    <strong>${escape(item.title)}</strong>
    <div class="assignment"><span>Unassigned {{ArrowRight}}</span> ${face(member)} ${escape(member.name)}</div>
  </div>`
  })
  .join('')
for (const id of ['board', 'compose', 'insights', 'agent']) {
  for (const ext of ['jpg', 'mp4', 'webm']) {
    await cp(site + 'demos/' + id + '.' + ext, out + 'demo-' + id + '.' + ext)
  }
}

const html = (await readFile(site + 'index.html', 'utf8'))
  .replace('<!-- benchmark -->', [100, 1000, 5000, 10000].map(comparison).join(''))
  .replace('<!-- board scene -->', boardScene)
  .replace(
    '<!-- workloads -->',
    '<div class="workloads" data-total="' + points(open) + '">' + workloads + '</div>',
  )
  .replace('<!-- proposals -->', proposals)
const page = html.replaceAll('@repo', repo).replace(/\{\{(\w+)\}\}/g, (_, name) => {
  if (!Object.hasOwn(icons, name)) throw new Error('Unknown icon ' + name)
  return renderToStaticMarkup(createElement(icons[name], { size: 18, strokeWidth: 1.8, 'aria-hidden': true }))
})
await writeFile(out + 'index.html', page)
// Only marketing pages and fictional demo assets belong in the public site.
for (const file of [
  'site.css',
  'site.js',
  'tour.css',
  'tour.js',
  'robots.txt',
  'sitemap.xml',
  'preview.png',
]) {
  await cp(site + file, out + file)
}
// Keep the original site's links live while DNS and TLS move to Backlog Bear.
await mkdir(out + 'legacy/', { recursive: true })
for (const file of ['index.html', 'robots.txt', 'sitemap.xml']) {
  const content = await readFile(out + file, 'utf8')
  await writeFile(
    out + 'legacy/' + file,
    content.replaceAll('https://backlogbear.com/', 'https://jeeruh.com/'),
  )
}
for (const [from, to] of [
  ['public/backlogbear.svg', 'backlogbear.svg'],
  ['public/art/team.webp', 'team.webp'],
  ['public/art/orbit.webp', 'orbit.webp'],
  ['public/third-party.txt', 'third-party.txt'],
  ['docs/board.webp', 'board.webp'],
  ['node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2', 'manrope.woff2'],
  ['node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2', 'dm-sans.woff2'],
  ['node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2', 'geist.woff2'],
  ['node_modules/@fontsource-variable/geist/LICENSE', 'geist-license.txt'],
])
  await cp(root + from, out + to)
for (const name of ['agent', 'timeline', 'list', 'reports', 'compose', 'insights']) {
  await cp(root + 'docs/screenshots/' + name + '.webp', out + name + '.webp')
}
for (const name of ['board', 'list', 'timeline', 'reports', 'agent']) {
  await cp(site + 'demos/' + name + '-phone.png', out + name + '-phone.png')
}
// Compile the real React workspace separately. Keep the homepage light and
// isolate the public demo from the normal client, .env files and the Rust API.
await build({
  root: site + 'demo',
  configFile: false,
  envDir: false,
  publicDir: false,
  mode: 'playground',
  base: '/demo/',
  plugins: [
    {
      name: 'exclude-demo-ai',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          for (const [id, mod] of Object.entries(chunk.modules)) {
            if (mod.renderedLength && /\/(src\/Agent\.tsx|server\/(agent|triage)\.ts)$/.test(id))
              this.error('AI must stay out of the public demo: ' + id)
          }
        }
      },
    },
  ],
  build: {
    outDir: out + 'demo',
    emptyOutDir: true,
    modulePreload: { polyfill: false },
  },
})
for (const image of ['orbit.webp', 'team.webp']) {
  await cp(root + 'public/art/' + image, out + 'art/' + image)
}
console.log('Public site built in site/dist')
