// Optional recording tool. The static build only copies the finished media.
// Run from the project root after npm run build, with Playwright and FFmpeg installed.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { startNative } from '../tests/native.ts'

const { chromium } = createRequire(import.meta.url)('playwright')
const fps = 30
const output = 'site/demos'
const scenes = { board, compose, agent, insights, phone }
const selected = process.argv.slice(2)
const names = selected.length ? selected : Object.keys(scenes)
for (const name of names) assert(Object.hasOwn(scenes, name))

await mkdir(output, { recursive: true })
const browser = await chromium.launch()
try {
  for (const name of names) {
    const dir = await mkdtemp(join(tmpdir(), 'backlogbear-scene-'))
    let app, page
    try {
      // An empty working directory prevents .env loading. Never record an operator's workspace.
      await symlink(resolve('dist'), join(dir, 'dist'), 'dir')
      app = await startNative(
        'backend/target/release/backlogbear',
        dir,
        join(dir, 'scene.sqlite'),
        true,
        null,
        {},
      )
      page = await browser.newPage({
        viewport: name === 'phone' ? { width: 390, height: 620 } : { width: 1340, height: 940 },
        deviceScaleFactor: 2,
        reducedMotion: 'reduce',
      })
      page.setDefaultTimeout(7000)
      await page.goto(app.url + '/#ORB/' + (name === 'insights' ? 'insights' : 'board'))
      await page.locator(name === 'insights' ? '.lab' : '[data-issue="ORB-137"]').waitFor()
      if (name === 'phone') {
        await phone(page, app.url)
        continue
      }
      const frames = []
      await scenes[name](page, camera(page, name, frames))
      const file = join(output, name)
      console.log('Encoding', name, (frames.length / fps).toFixed(1), 'seconds')
      execFileSync(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-y',
          '-framerate',
          String(fps),
          '-f',
          'image2pipe',
          '-vcodec',
          'png',
          '-i',
          '-',
          '-an',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          'libvpx-vp9',
          '-row-mt',
          '1',
          '-threads',
          '4',
          '-speed',
          '4',
          '-crf',
          '22',
          '-b:v',
          '0',
          file + '.webm',
          '-an',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '18',
          '-movflags',
          '+faststart',
          file + '.mp4',
        ],
        { input: Buffer.concat(frames), stdio: ['pipe', 'ignore', 'inherit'] },
      )
    } finally {
      await page?.close()
      await app?.stop()
      await rm(dir, { recursive: true, force: true })
    }
  }
} finally {
  await browser.close()
}

// Use the actual small-screen UI instead of scaling a desktop workspace to phone width.
async function phone(page, url) {
  async function capture(name) {
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(output, name + '-phone.png'), animations: 'disabled' })
  }
  await page
    .locator('[data-issue="ORB-137"]')
    .first()
    .evaluate((issue) => issue.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' }))
  await capture('board')
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await page.locator('.issue-list').first().waitFor()
  await capture('list')
  await page.goto(url + '/#ORB/timeline')
  await page.locator('.timeline').waitFor()
  await capture('timeline')
  await page.goto(url + '/#ORB/reports')
  await page.getByRole('heading', { name: 'Delivery reports' }).waitFor()
  await capture('reports')
  await page.goto(url + '/#ORB/board')
  await page.getByRole('button', { name: 'Ask Backlog Bear', exact: true }).first().click()
  await page.getByRole('button', { name: 'Balance the workload' }).click()
  await page.locator('.proposal').first().waitFor()
  await page
    .locator('.chat')
    .evaluate((chat) => chat.scrollTo({ top: chat.scrollHeight, behavior: 'instant' }))
  await capture('agent')
}

// Headless screenshots don't include OS cursors, native menus or the drag image.
// Draw those over the real controls. Every position is in CSS pixels.
function camera(page, name, frames) {
  let clip, x, y
  const shot = async (count = 1) => {
    const image = await page.screenshot({ clip, caret: 'initial' })
    for (let i = 0; i < count; i++) frames.push(image)
  }
  const poster = () => page.screenshot({ clip, path: join(output, name + '.jpg'), quality: 96 })
  async function frame(selector, width, height, css = '', pad = 0) {
    await page.addStyleTag({
      content: `
      *,*::before,*::after { animation:none!important;transition:none!important;scrollbar-width:none }
      .modal,.lab{border-radius:0!important}
      .film-pointer{position:fixed;pointer-events:none;z-index:9999;filter:drop-shadow(0 2px 3px #24153355)}
      .film-pointer::before{content:"";position:absolute;inset:-15px auto auto -15px;width:34px;height:34px;
        border-radius:50%;background:#ff703022;box-shadow:0 0 0 2px #db532a88;opacity:var(--press,0)}
      .film-menu{position:fixed;z-index:9998;background:white;box-shadow:0 12px 32px #1b142b2b,0 0 0 1px #15152a1a;
        border-radius:12px;padding:5px;min-width:168px;pointer-events:none}
      .film-menu div{padding:6px 11px;font-size:14px;font-weight:530;border-radius:7px}
      .film-menu .selected{background:#ffede3;color:#ad3f22}
      ${css}
    `,
    })
    await page.evaluate(() => document.fonts.ready)
    const rect = await page.locator(selector).first().boundingBox()
    clip = { x: Math.round(rect.x) - pad, y: Math.round(rect.y) - pad, width, height }
    x = clip.x + width - 40
    y = clip.y + height - 30
    await page.evaluate(() => {
      const el = document.createElement('div')
      el.className = 'film-pointer'
      el.innerHTML =
        '<svg width="30" height="32" viewBox="0 0 30 32"><path fill="#231e2a" stroke="white" stroke-width="2.2" stroke-linejoin="round" d="M2 2 26 17 15 19 9 29Z"/></svg>'
      ;(document.querySelector('dialog[open]') || document.body).append(el)
    })
    await draw(x, y, 0)
  }
  async function draw(left, top, opacity = 1, press = 0) {
    x = left
    y = top
    await page.evaluate(
      ({ x, y, opacity, press }) => {
        const el = document.querySelector('.film-pointer')
        el.style.cssText = `left:${x - 2}px;top:${y - 2}px;opacity:${opacity};--press:${press};transform-origin:2px 2px;transform:scale(${1 - press * 0.12})`
      },
      { x, y, opacity, press },
    )
  }
  const tween = async (length, update) => {
    for (let i = 1; i <= length; i++) {
      const t = i / length
      await update(t * t * (3 - 2 * t), t)
      await shot()
    }
  }
  const move = async (target, ratioX = 0.62, ratioY = 0.55, length = 20) => {
    const b = await page.locator(target).first().boundingBox()
    const startX = x,
      startY = y
    await tween(length, async (t, u) => {
      await draw(
        startX + (b.x + b.width * ratioX - startX) * t,
        startY + (b.y + b.height * ratioY - startY) * t - 12 * Math.sin(Math.PI * t),
        Math.min(1, 4 * u),
      )
      await page.mouse.move(x, y)
    })
  }
  const tap = async () => {
    await tween(7, (_, t) => draw(x, y, 1, Math.sin(t * Math.PI)))
  }
  const hide = async () => {
    const startX = x,
      startY = y
    await tween(11, (t) => draw(startX + t * 24, startY + t * 18, 1 - t))
  }
  const choose = async (selector, value) => {
    await move(selector, 0.74)
    await tap()
    const control = page.locator(selector)
    await control.evaluate((select) => {
      const menu = document.createElement('div')
      menu.className = 'film-menu'
      const rect = select.getBoundingClientRect()
      for (const option of select.options) {
        if (option.disabled) continue
        const row = document.createElement('div')
        row.textContent = option.label
        row.dataset.value = option.value
        menu.append(row)
      }
      ;(select.closest('dialog') || document.body).append(menu)
      menu.style.cssText = `top:${rect.bottom + 4}px;left:${rect.right - Math.max(menu.offsetWidth, rect.width)}px;width:${Math.max(menu.offsetWidth, rect.width)}px`
    })
    await shot(8)
    const choice = '.film-menu [data-value="' + value + '"]'
    await move(choice, 0.53, 0.5, 15)
    await page.locator(choice).evaluate((el) => el.classList.add('selected'))
    await shot(10)
    await tap()
    await control.selectOption(value)
    await page.locator('.film-menu').evaluate((el) => el.remove())
  }
  return { frame, shot, poster, draw, move, tap, hide, tween, choose }
}

async function board(page, film) {
  // Two adjacent sprint lanes. Drag the design above ORB-133 in review.
  const item = page.locator('[data-issue="ORB-137"]')
  await item.locator('img').evaluate((img) => img.decode())
  await film.frame('.column:nth-child(2)', 540, 360, '.board{grid-auto-columns:252px;gap:12px}', 12)
  await film.shot(18)
  await film.move('[data-issue="ORB-137"]', 0.65, 0.7, 29)
  await film.tap()
  const from = await item.boundingBox()
  const to = await page.locator('[data-issue="ORB-133"]').boundingBox()
  await item.evaluate((card) => {
    const rect = card.getBoundingClientRect()
    const copy = card.cloneNode(true)
    copy.removeAttribute('data-issue')
    copy.classList.add('film-drag')
    copy.style.cssText = `position:fixed;left:${rect.x}px;top:${rect.y}px;width:${rect.width}px;z-index:9997;pointer-events:none;box-shadow:0 10px 30px #29204238;border-color:#e26c42`
    document.body.append(copy)
  })
  const transfer = await page.evaluateHandle(() => new DataTransfer())
  await item.dispatchEvent('dragstart', { dataTransfer: transfer })
  const lane = page.locator('.column').nth(2)
  await film.tween(54, async (t, u) => {
    const arc = Math.sin(t * Math.PI)
    const left = (to.x - from.x) * t
    const top = -3 * arc
    await page.locator('.film-drag').evaluate(
      (ghost, { left, top, arc }) => {
        ghost.style.transform = `translate(${left}px,${top}px) rotate(${-3 * arc}deg) scale(${1 + 0.035 * arc})`
      },
      { left, top, arc },
    )
    await film.draw(from.x + left + from.width * 0.65, from.y + top + from.height * 0.7)
    if (u > 0.51)
      await lane.dispatchEvent('dragover', {
        dataTransfer: transfer,
        clientY: to.y + 25,
        clientX: to.x + 100,
      })
    if (u === 0.5) await film.poster()
  })
  await lane.dispatchEvent('drop', { dataTransfer: transfer, clientY: to.y + 25, clientX: to.x + 100 })
  await lane.locator('[data-issue="ORB-137"]').waitFor()
  await page.locator('.film-drag').evaluate((el) => el.remove())
  await film.shot(10)
  await film.hide()
  await film.shot(42)
  assert.equal(await lane.locator('.card').first().getAttribute('data-issue'), 'ORB-137')
}

async function compose(page, film) {
  await page.getByRole('button', { name: 'Create issue', exact: true }).first().click()
  await film.frame(
    '.editor',
    460,
    350,
    `
    .modal.editor{width:460px;margin:36px auto 0;height:840px}
    .editor .edit-body {grid-template-columns:1fr}
    .editor .modal-title{min-height:54px;padding:8px 14px 8px 20px}
    .issue-meta{display:none}
    .issue-content{padding:11px 20px 20px}
    .editor .issue-title{font-size:21px;margin-bottom:4px;min-height:35px}
    .editor .prose .tiptap{padding:8px 13px;line-height:1.35}
    .editor .prose h3{margin:5px 0 2px}
    .editor .prose ol{margin-block:0}
    .format-bar{flex-wrap:nowrap}
    .format-bar button{width:23px;min-width:0}
    .format-bar > :nth-last-child(-n+3){display:none}
    .format-bar i{margin:0 3px}
  `,
  )
  const type = async (text) => {
    for (let i = 0; i < text.length; i += 2) {
      await page.keyboard.insertText(text.slice(i, i + 2))
      await film.shot(2)
    }
  }
  await page.locator('.issue-title').focus()
  await film.shot(12)
  await type('Sign-in expires in a second tab')
  await film.shot(8)
  await film.choose('.template-select select', 'Bug')
  const step = '.tiptap li p'
  await film.move(step, 0.13, 0.5, 17)
  await page.locator(step).first().click()
  await film.hide()
  await type('Open the board in two tabs.')
  await page.keyboard.press('Enter')
  await type('Refresh the first tab.')
  await page.locator('.tiptap h3 + p').first().click()
  await type('Both tabs stay signed in.')
  await page.locator('.tiptap h3 + p').nth(1).click()
  await type('The second tab signs me out.')
  await film.poster()
  await film.shot(39)
  assert.match(await page.locator('.tiptap').innerText(), /The second tab signs me out/)
}

async function agent(page, film) {
  await page.getByRole('button', { name: 'Ask Backlog Bear', exact: true }).first().click()
  await film.frame(
    '.drawer',
    460,
    350,
    `
    .modal.drawer{width:460px;height:350px;max-height:350px}
    .drawer .modal-title{min-height:52px;padding:8px 16px 8px 20px;border-bottom:1px solid var(--border)}
    .drawer .agent-context,.drawer .compose{display:none}
    .chat{padding:12px 20px 16px}
    .starters{padding-top:12px;max-width:none}
    .agent-bear{width:50px;height:50px;float:left;margin:2px 14px 0 -2px}
    .starters h2{font-size:22px;line-height:1.3}
    .starters p{margin:2px 0 18px;font-size:13.5px}
    .starters button:nth-of-type(n+4){display:none}
    .starters button{padding:12px 14px;margin:5px 0}
    .exchange{padding-bottom:0}
    .proposal-list{gap:10px}
    .proposal{padding:12px}
  `,
  )
  await film.poster()
  await film.shot(14)
  await film.move('.starters button:nth-of-type(3)', 0.63, 0.56, 26)
  await film.tap()
  await page.getByRole('button', { name: 'Balance the workload' }).click()
  await page.locator('.proposal').first().waitFor()
  await film.hide()
  await film.shot(37)
  const chat = page.locator('.chat')
  await film.tween(37, (t) =>
    chat.evaluate((el, t) => {
      el.scrollTop = (el.scrollHeight - el.clientHeight) * t
    }, t),
  )
  await film.shot(42)
  await film.move('.proposal-list .primary', 0.67, 0.62, 23)
  await film.tap()
  await page.getByRole('button', { name: 'Apply 2 changes' }).click()
  await page.getByText('Changes applied', { exact: true }).first().waitFor()
  await chat.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await film.hide()
  await film.shot(44)
}

async function insights(page, film) {
  await film.frame(
    '.lab',
    540,
    360,
    `
    .lab{width:540px;padding:12px 18px 0}
    .lab .section-head{margin:0}
    .lab .hint,.lab .notice p:first-of-type{display:none}
    .scenario{grid-template-columns:1.13fr 1fr;gap:18px;margin:9px 0}
    .scenario label{gap:2px}
    .loads{gap:4px;margin:8px 0}
    .load>div{flex-basis:145px;font-size:14px}
    .load>b{font-size:13.5px}
    .lab .notice{padding:6px 11px;min-height:55px}
    .lab .notice strong{margin:0}
    .lab .issue-list{margin-top:35px}
  `,
  )
  await film.shot(22)
  await film.choose('.scenario select', 'demo1')
  await film.hide()
  await page.getByText('8 pts over team capacity', { exact: true }).waitFor()
  await film.poster()
  await film.shot(45)
  const slider = page.locator('.scenario input')
  await film.move('.scenario input', 0.344, 0.5, 24)
  await film.tap()
  const b = await slider.boundingBox()
  const x = (pts) => b.x + 8 + (pts / 24) * (b.width - 16)
  await page.mouse.move(x(8), b.y + b.height / 2)
  await page.mouse.down()
  await film.tween(24, async (t) => {
    const left = x(8 + 2 * t)
    await page.mouse.move(left, b.y + b.height / 2)
    await film.draw(left, b.y + b.height / 2)
  })
  await page.mouse.up()
  assert.equal(await slider.inputValue(), '10')
  await film.hide()
  await film.shot(42)
}
