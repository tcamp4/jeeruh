const select = (selector) => document.querySelector(selector)
const nav = select('#nav')
const toggle = select('.navtoggle')
function navigation(open) {
  nav.classList.toggle('open', open)
  toggle.setAttribute('aria-expanded', String(open))
}
toggle.addEventListener('click', () => navigation(!nav.classList.contains('open')))
document.addEventListener('click', (e) => {
  if (!toggle.contains(e.target)) navigation(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && nav.classList.contains('open')) {
    navigation(false)
    toggle.focus()
  }
})

const views = [...document.querySelectorAll('[data-view]')]
const description = {
  board: 'Keep sprints and Kanban on one board. Drag issues between stages.',
  list: 'Rank issues by dragging rows or using the keyboard.',
  timeline: 'Compare deadlines and spot handoffs across the sprint.',
  reports: 'Review sprint burndown, velocity and remaining scope.',
  agent: 'Review the agent’s proposed assignments before applying them.',
  compose: 'Write a bug report with templates and rich text.',
  insights: 'Test how a change in capacity affects the sprint.',
}
let active = 0
function showView(index) {
  active = (index + views.length) % views.length
  const name = views[active].dataset.view
  views.forEach((button, i) => button.setAttribute('aria-pressed', String(i === active)))
  select('.image source').srcset = '/' + name + '-phone.png'
  select('#preview').src = '/' + name + '.webp'
  select('#preview').alt = description[name]
  select('.caption p').textContent = description[name]
}
views.forEach((button, i) => button.addEventListener('click', () => showView(i)))
document
  .querySelectorAll('[data-step]')
  .forEach((btn) => btn.addEventListener('click', () => showView(active + Number(btn.dataset.step))))
const dialog = select('dialog')
function preview(name) {
  const image = select('.zoom img')
  image.src = '/' + name + '.webp'
  image.alt = description[name]
  select('.dialogbar span').textContent = description[name]
  dialog.showModal()
  select('.zoom').scrollLeft = 0
}
document.querySelectorAll('#expand,.image,[data-shot]').forEach((btn) =>
  btn.addEventListener('click', () => {
    btn.closest('dialog')?.close()
    preview(btn.dataset.shot || views[active].dataset.view)
  }),
)
select('dialog button').addEventListener('click', () => dialog.close())
dialog.addEventListener('click', (e) => {
  if (e.target === dialog) dialog.close()
})
const commands = select('#commands')
const note = select('.note')
const initial = commands.textContent
const copy = select('#copy')
const presets = [...document.querySelectorAll('[data-preset]')]
presets.forEach((btn) =>
  btn.addEventListener('click', () => {
    presets.forEach((item) => item.setAttribute('aria-pressed', String(btn === item)))
    const ai = btn.dataset.preset === 'ai'
    commands.textContent = ai ? initial : initial.replace(' -f compose.ai.yaml', '')
    note.firstChild.textContent = ai
      ? 'The first run downloads 1.12 GB of model weights. Open '
      : 'This starts Backlog Bear without a language model. Open '
    copy.querySelector('span').textContent = 'Copy'
  }),
)
let reset
copy.addEventListener('click', async () => {
  const label = copy.querySelector('span')
  try {
    await navigator.clipboard.writeText(commands.textContent)
    label.textContent = 'Copied'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(commands)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    label.textContent = 'Selected'
  }
  clearTimeout(reset)
  reset = setTimeout(() => (label.textContent = 'Copy'), 2200)
})
