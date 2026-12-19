import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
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

const html = (await readFile(site + 'index.html', 'utf8')).replace(
  '<!-- benchmark -->',
  [100, 1000, 5000, 10000].map(comparison).join(''),
)
const page = html.replaceAll('@repo', repo).replace(/\{\{(\w+)\}\}/g, (_, name) => {
  if (!Object.hasOwn(icons, name)) throw new Error('Unknown icon ' + name)
  return renderToStaticMarkup(createElement(icons[name], { size: 18, strokeWidth: 1.8, 'aria-hidden': true }))
})
await writeFile(out + 'index.html', page)
// Only marketing pages and fictional demo assets belong in the public site.
for (const file of ['site.css', 'site.js', 'sky.js', 'robots.txt', 'sitemap.xml', 'preview.png']) {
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
  ['public/third-party.txt', 'third-party.txt'],
  ['docs/board.webp', 'board.webp'],
  ['node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2', 'manrope.woff2'],
  ['node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2', 'dm-sans.woff2'],
  [
    'node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2',
    'instrument.woff2',
  ],
  ['node_modules/@fontsource/instrument-serif/LICENSE', 'instrument-license.txt'],
])
  await cp(root + from, out + to)
for (const name of ['agent', 'timeline', 'list', 'reports', 'compose', 'insights']) {
  await cp(root + 'docs/screenshots/' + name + '.webp', out + name + '.webp')
}
console.log('Public site built in site/dist')
