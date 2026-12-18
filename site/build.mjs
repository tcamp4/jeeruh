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
const html = await readFile(site + 'index.html', 'utf8')
const page = html.replaceAll('@repo', repo).replace(/\{\{(\w+)\}\}/g, (_, name) => {
  if (!Object.hasOwn(icons, name)) throw new Error('Unknown icon ' + name)
  return renderToStaticMarkup(createElement(icons[name], { size: 18, strokeWidth: 1.8, 'aria-hidden': true }))
})
await writeFile(out + 'index.html', page)
// Only marketing pages and fictional demo assets belong in the public site.
for (const file of ['site.css', 'site.js', 'sky.js', 'robots.txt', 'sitemap.xml', 'preview.png']) {
  await cp(site + file, out + file)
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
