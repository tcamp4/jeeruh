// Generate GitHub media from the same self-hosted page and app recordings.
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { preview } from 'vite'

const { chromium } = createRequire(import.meta.url)('playwright')
const dir = 'docs/demos'
await mkdir(dir, { recursive: true })

function encode(name, input, filter, frames) {
  execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-y',
      ...input,
      '-an',
      '-vf',
      filter,
      '-c:v',
      'libwebp_anim',
      '-quality',
      '86',
      '-compression_level',
      '5',
      '-loop',
      '0',
      dir + '/' + name + '.webp',
    ],
    { input: frames, stdio: ['pipe', 'ignore', 'inherit'] },
  )
}

const server = await preview({ configFile: false, root: 'site', preview: { host: '127.0.0.1', port: 0 } })
const browser = await chromium.launch()
async function walkthrough(width, suffix) {
  const page = await browser.newPage({ viewport: { width, height: 940 } })
  // Step the site's animation clock one frame at a time, regardless of capture speed.
  const start = new Date('2026-01-01T00:00:00Z')
  await page.clock.install({ time: start })
  await page.clock.pauseAt(new Date(start.getTime() + 10000))
  await page.goto(server.resolvedUrls.local[0])
  await page.addStyleTag({
    content: `
    /* Keep the website's typography and art. Navigation stays in Markdown. */
    :root {scroll-behavior:auto; --wide:100%; background:transparent}
    nav, .source, .actions, .hero p, .chapters .textlink, .transport, .watch { display:none }
    .hero, .walkthrough { background:var(--bg); border-radius:22px }
    .hero { padding:36px 0 42px }
    .hero .brand {justify-content:center;font-size:28px;margin-bottom:20px}
    .brand img {width:42px;height:42px}
    h1 {font-size:67px}
    .walkthrough {grid-template-columns:37% 1fr;gap:3%; padding:30px 32px 30px 49px}
    .chapters h2 {font-size:62px}
    .chapters-list { margin:32px 0 0 }
    .chapters-list button {font-size:20px;gap:15px}
    .chapters-list small {font-size:16px}
    .tour-top {height:68px}
    .tour-foot {min-height:78px}
    .tour-foot strong {font-size:18px}
    .tour-foot time {font-size:14px}
    * {transition:none!important}
    @media (max-width: 600px) {
      .hero { padding:24px 0 30px }
      .hero .brand {font-size:29px;margin-bottom:13px}
      h1 {font-size:41px;max-width:none}
      .walkthrough {grid-template-columns:100%;gap:0;padding:30px 22px 22px}
      .chapters h2 {font-size:44px}
      .chapters-list {margin:18px 0 22px}
      .chapters-list button {font-size:17px;gap:8px}
    }
  `,
  })
  await page.evaluate(async () => {
    document.querySelector('.hero').prepend(document.querySelector('header .brand'))
    document.querySelector('header').remove()
    await document.fonts.ready
    await Promise.all([...document.querySelectorAll('.brand img, .orbit-cover')].map((i) => i.decode()))
  })
  const snap = async (selector, path) =>
    page.screenshot({ clip: await page.locator(selector).boundingBox(), omitBackground: true, path })
  await snap('.hero', 'docs/masthead' + suffix + '.png')
  await page.locator('#demos').evaluate((el) => el.scrollIntoView())
  const clip = await page.locator('#demos').boundingBox()
  const frames = []
  for (let n = 0; n < 15 * 26; n++) {
    await page.clock.fastForward(Math.round(((n + 1) * 1000) / 15) - Math.round((n * 1000) / 15))
    const image = await page.screenshot({ clip, omitBackground: true })
    frames.push(image)
    if (n === 39) await snap('#demos', dir + '/sprint' + suffix + '.png')
  }
  await page.locator('.toggle[data-action="replay"]').waitFor({ state: 'attached', timeout: 2000 })
  await page.close()
  encode(
    'sprint' + suffix,
    ['-framerate', '15', '-f', 'image2pipe', '-i', '-'],
    'format=bgra',
    Buffer.concat(frames),
  )
}
try {
  await walkthrough(560, '-phone')
  await walkthrough(1050, '')
} finally {
  await browser.close()
  await server.close()
}

for (const name of ['board', 'compose', 'insights', 'agent']) {
  encode(name, ['-i', 'site/demos/' + name + '.mp4'], 'fps=15,scale=720:-2:flags=lanczos')
}
