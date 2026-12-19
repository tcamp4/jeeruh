const one = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const panel = one('.tour-panel')
const chapters = all('.chapters-list button')
const scenes = chapters.map((button) => document.getElementById(button.getAttribute('aria-controls')))
const [previous, toggle, next] = all('.transport button')
const progress = toggle.querySelector('circle')
const record = one('.walkthrough .watch')
const duration = [7200, 8800, 8500]
const pointer = one('.transfer')
const fields = all('.typed li, .typed p').map((el) => [el, el.textContent])
const slider = one('#points')
const rows = all('.workload')
const load = Number(one('.workloads').dataset.total)
const maxLoad = Math.max(...rows.map((row) => Number(row.dataset.points)))
const animations = []
let chapter = 0
let elapsed = 0
let lastTick = 0
let raf = 0
let playing = !reduced.matches
let visible = false
let guided = true

// Keep each detail on a single clock so pausing freezes the entire scene.
function track(selector, frames, delay, length, easing = 'cubic-bezier(.22,.72,.29,1)') {
  const animation = one(selector).animate(frames, { delay, duration: length, fill: 'both', easing })
  animation.pause()
  animations.push(animation)
}
function handoff() {
  const end = 'translateX(calc(100% + var(--gap)))'
  track(
    '.hand',
    [
      { opacity: 0, transform: 'translate(36px, 41px)' },
      { opacity: 1, transform: 'translate(0, 0)', offset: 0.2 },
      { opacity: 1, transform: 'translate(0, 0)', offset: 0.87 },
      { opacity: 0, transform: 'translate(17px, 21px)' },
    ],
    450,
    4300,
    'linear',
  )
  track(
    '.transfer',
    [
      { transform: 'none' },
      { transform: 'translateY(-6px) rotate(-2.6deg) scale(1.03)', offset: 0.15 },
      { transform: 'translate(calc(47% + var(--gap) / 2), -13px) rotate(-3deg) scale(1.04)', offset: 0.46 },
      { transform: end + ' translateY(-4px) rotate(1deg) scale(1.02)', offset: 0.88 },
      { transform: end },
    ],
    1490,
    2480,
    'cubic-bezier(.45,0,.2,1)',
  )
  track(
    '.transfer',
    [
      { boxShadow: '0 6px 10px #0002' },
      { boxShadow: '0 20px 48px #000b,0 0 0 1px #ffb48599', offset: 0.22 },
      { boxShadow: '0 15px 28px #0009,0 0 0 1px #ffb48599', offset: 0.82 },
      { boxShadow: '0 6px 10px #0002' },
    ],
    1490,
    2600,
    'linear',
  )
  const down = 'translateY(var(--distance))'
  track('.lane:first-child .pile', [{ transform: down }, { transform: 'none' }], 2720, 650)
  track('.lane:nth-child(2) .pile', [{ transform: 'none' }, { transform: down }], 2110, 700)
}
function measure() {
  if (!scenes[0].hidden) one('.lanes').style.setProperty('--distance', pointer.offsetHeight + 13 + 'px')
}
new ResizeObserver(measure).observe(pointer)

function typeReport(ms) {
  const start = [620, 1880, 3320, 4750]
  fields.forEach(([node, text], i) => {
    const count = Math.max(0, Math.floor((ms - start[i]) / 39))
    const typed = text.slice(0, count)
    if (node.textContent !== typed) node.textContent = typed
    node.classList.toggle('typing', count > 0 && count <= text.length)
  })
}
function capacity(points, away) {
  const max = Math.max(maxLoad, points)
  const remaining = points * (rows.length - Number(away)) - load
  slider.value = points
  slider.setAttribute('aria-valuetext', points + ' points')
  one('.points-control b').textContent = points + ' pts'
  one('.planner-head span').hidden = !away
  for (const row of rows) {
    const work = Number(row.dataset.points)
    const limit = away && row.dataset.member === 'demo1' ? 0 : points
    row.querySelector('.measure i').style.width = (100 * work) / max + '%'
    row.querySelector('.measure b').style.left = (100 * limit) / max + '%'
    row.lastElementChild.textContent = work + ' / ' + limit + ' pts'
  }
  one('.capacity-total').textContent =
    remaining === 0
      ? 'Work matches team capacity'
      : Math.abs(remaining) + ' pts ' + (remaining < 0 ? 'over team capacity' : 'of spare team capacity')
}
let capacityStep = -1
function draw() {
  progress.setAttribute('stroke-dashoffset', String(100 * (1 - elapsed / duration[chapter])))
  for (const animation of animations) animation.currentTime = elapsed
  if (chapter === 0) scenes[0].classList.toggle('dropped', elapsed >= 3750)
  if (chapter === 1) typeReport(elapsed)
  if (chapter === 2) {
    const step = [1650, 4900, 5440].filter((mark) => elapsed >= mark).length
    if (step !== capacityStep) capacity([8, 8, 9, 10][step], step > 0)
    capacityStep = step
  }
}

function tick(now) {
  if (lastTick) elapsed = Math.min(duration[chapter], elapsed + now - lastTick)
  lastTick = now
  draw()
  if (elapsed < duration[chapter]) raf = requestAnimationFrame(tick)
  else if (guided && chapter < scenes.length - 1) show(chapter + 1, true)
  else {
    playing = false
    sync()
  }
}
function sync() {
  cancelAnimationFrame(raf)
  lastTick = 0
  const action = playing ? 'Pause' : elapsed === duration[chapter] ? 'Replay' : 'Play'
  toggle.dataset.action = action.toLowerCase()
  toggle.setAttribute('aria-label', action + ' walkthrough')
  toggle.title = action
  if (visible && playing && !document.hidden && !one('dialog[open]')) raf = requestAnimationFrame(tick)
}
const recordings = {
  board: 'board',
  compose: 'editor',
  insights: 'capacity',
  agent: 'AI',
}
function show(index, auto = false) {
  chapter = (index + scenes.length) % scenes.length
  guided = auto
  playing = !reduced.matches
  elapsed = playing ? 0 : duration[chapter]
  for (const a of animations.splice(0)) a.cancel()
  for (const [i, scene] of scenes.entries()) {
    scene.hidden = i !== chapter
    chapters[i].setAttribute('aria-pressed', String(i === chapter))
  }
  const { time, caption, clip, place } = scenes[chapter].dataset
  one('.place').textContent = place
  one('.tour-foot time').textContent = time
  one('.tour-foot strong').textContent = caption
  record.dataset.movie = clip
  record.lastChild.textContent = ' Watch the ' + recordings[clip] + ' recording'
  if (chapter !== 0)
    track(
      '.scene:not([hidden]) > .surface',
      [
        { opacity: 0.35, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      0,
      365,
    )
  if (chapter === 0) {
    measure()
    handoff()
  }
  if (chapter === 2) capacityStep = -1
  draw()
  sync()
}
chapters.forEach((button, i) => button.addEventListener('click', () => show(i)))
previous.addEventListener('click', () => show(chapter - 1))
next.addEventListener('click', () => show(chapter + 1))
toggle.addEventListener('click', () => {
  if (elapsed === duration[chapter]) {
    if (guided) show(0, true)
    elapsed = 0
    capacityStep = -1
    playing = true
  } else playing = !playing
  sync()
})
slider.addEventListener('input', () => {
  guided = false
  playing = false
  elapsed = duration[chapter]
  progress.setAttribute('stroke-dashoffset', '0')
  capacity(Number(slider.value), true)
  sync()
})
show(0, true)
const observer = new IntersectionObserver(
  ([entry]) => {
    visible = entry.isIntersecting && entry.intersectionRatio >= 0.35
    sync()
  },
  { threshold: [0, 0.35] },
)
observer.observe(panel)
document.addEventListener('visibilitychange', sync)
reduced.addEventListener('change', () => {
  if (reduced.matches) show(chapter)
})

// This proposal is a local illustration. No API calls or workspace writes.
const agent = one('.agent-panel')
const choices = agent.querySelector('.choices')
const outcome = agent.querySelector('.outcome')
const exampleNote = one('.example-note').textContent
function answer(result) {
  agent.dataset.result = result
  outcome.hidden = !result
  choices.hidden = !!result
  outcome.querySelector('span').textContent =
    result === 'applied' ? '2 changes applied' : result ? 'Proposal dismissed' : ''
  one('.example-note').textContent = result ? 'Only this example changed.' : exampleNote
  ;(result ? outcome : choices).querySelector('button').focus({ preventScroll: true })
}
choices.children[0].addEventListener('click', () => answer('dismissed'))
choices.children[1].addEventListener('click', () => answer('applied'))
outcome.querySelector('button').addEventListener('click', () => answer(''))
if (!reduced.matches) agent.classList.add('waiting')
const arrival = new IntersectionObserver(
  ([entry]) => {
    if (!entry.isIntersecting) return
    arrival.disconnect()
    agent.classList.remove('waiting')
    if (!reduced.matches)
      all('.question,.reply,.suggestion,.choices').forEach((element, i) => {
        element.animate(
          [
            { opacity: 0, transform: 'translateY(10px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 500, delay: i * 505, fill: 'backwards', easing: 'cubic-bezier(.2,.72,.24,1)' },
        )
      })
  },
  { threshold: 0.4 },
)
arrival.observe(agent)

const movie = one('.recording')
const video = movie.querySelector('video')
for (const button of all('[data-movie]')) {
  button.addEventListener('click', () => {
    const id = button.dataset.movie
    movie.querySelector('.dialogbar span').textContent = 'Backlog Bear · ' + recordings[id] + ' recording'
    movie.querySelector('.textlink').dataset.shot = id
    video.poster = '/demo-' + id + '.jpg'
    video.src = '/demo-' + id + (video.canPlayType('video/mp4') ? '.mp4' : '.webm')
    movie.showModal()
    sync()
    video.play().catch(() => {}) // Native controls handle browsers requiring a second tap.
  })
}
movie.querySelector('.dialogbar button').addEventListener('click', () => movie.close())
movie.addEventListener('click', (e) => {
  if (e.target === movie) movie.close()
})
movie.addEventListener('close', () => {
  video.pause()
  video.removeAttribute('src')
  video.load()
  sync()
})
one('dialog').addEventListener('toggle', sync)
