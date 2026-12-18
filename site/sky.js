// A pair of fine line drawings with a shared vanishing point behind the board.
const canvas = document.querySelector('.sky canvas')
const sky = canvas.getContext('2d')
function drawSky() {
  const { clientWidth: w, clientHeight: h } = canvas
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2, 3000 / w)
  canvas.width = Math.round(w * pixelRatio)
  canvas.height = Math.round(h * pixelRatio)
  const small = w < 730
  sky.setTransform((pixelRatio * w) / 1600, 0, 0, (pixelRatio * h) / 1120, 0, 0)
  let seed = 19304
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  function glow(x, y, r, color) {
    const fill = sky.createRadialGradient(x, y, 0, x, y, r)
    fill.addColorStop(0, color)
    fill.addColorStop(1, 'transparent')
    sky.fillStyle = fill
    sky.fillRect(x - r, y - r, r * 2, r * 2)
  }
  sky.globalCompositeOperation = 'screen'
  glow(145, 470, 370, '#a637125a')
  glow(1470, 450, 350, '#bb224538')
  glow(790, 725, 670, '#992d2860')
  for (let i = 0; i < (small ? 165 : 510); i++) {
    const x = random() * 1600,
      y = random() * 820
    const size = 0.28 + random() ** 6 * 1.15
    sky.fillStyle = 'rgba(255,224,205,' + (0.12 + random() * 0.57) + ')'
    sky.beginPath()
    sky.ellipse(x, y, (size * 1600 * h) / (w * 1120), size, 0, 0, Math.PI * 2)
    sky.fill()
  }
  function weave(a, b, colors, opacity, thickness) {
    const count = small ? 96 : 156
    for (let j = 0; j < count; j++) {
      const t = j / count
      const p = a.map((v, k) => v + (b[k] - v) * t)
      const g = sky.createLinearGradient(0, 0, 790, 0)
      colors.forEach((col, i) => g.addColorStop(i / (colors.length - 1), col))
      sky.beginPath()
      sky.moveTo(p[0], p[1])
      sky.bezierCurveTo(...p.slice(2, 8))
      sky.bezierCurveTo(...p.slice(8))
      sky.lineWidth = thickness * (small ? 1.9 : 1) * (0.7 + random() * 0.65)
      sky.globalAlpha = opacity * (0.35 + 0.65 * Math.sin(t * 3.05) ** 2) * (0.65 + 0.35 * random())
      sky.strokeStyle = g
      sky.stroke()
    }
  }
  for (const right of [false, true]) {
    sky.save()
    if (right) {
      sky.translate(1600, 0)
      sky.scale(-1, 1)
    }
    if (small) {
      sky.translate(-125, 94)
      sky.scale(0.92, 0.92)
    }
    const rainbow = right
      ? ['#d63d74', '#f35c80', '#ff845d', '#ffd994', '#f6798f', '#f7789e05']
      : ['#b93522', '#ff722b', '#ffd196', '#f55323', '#ff934b', '#ff823905']
    const offset = right ? 50 : 0
    const wave = right ? -46 : 0
    weave(
      [-100, 174 + offset, 100, 43, 204, 280 + wave, 310, 470, 425, 693, 546, 695, 815, 790],
      [-100, 585, 137, 590, 119, 408, 303, 514, 461, 619, 574, 675, 815, 790],
      rainbow,
      0.145,
      1.08,
    )
    weave(
      [-100, 236 + offset, 147, 147 + wave, 129, 464, 377, 561, 517, 616, 666, 661, 845, 795],
      [-100, 416, 157, 546, 174, 228 + offset, 399, 565, 542, 780, 669, 630, 845, 795],
      rainbow,
      0.2,
      1,
    )
    weave(
      [-100, 749, 81, 587, 176, 561, 314, 659, 467, 769, 677, 628, 800, 757],
      [-100, 475, 44, 624, 272, 334, 415, 565, 562, 770, 745, 749, 800, 778],
      rainbow,
      0.115,
      1.15,
    )
    sky.restore()
  }
  sky.globalAlpha = 1
  for (const [x, y, r] of [
    [378, 282, 5.6],
    [1342, 375, 6.7],
    [1180, 177, 3],
    [226, 541, 4],
    [986, 100, 2.7],
    [540, 486, 2.6],
  ]) {
    if (small) continue
    glow(x, y, r * 4, '#ffa45f44')
    sky.fillStyle = '#ffe3c7'
    sky.beginPath()
    sky.moveTo(x, y - r * 1.45)
    for (let i = 0; i < 4; i++) {
      let theta = i * Math.PI * 0.5
      sky.quadraticCurveTo(x, y, x + Math.cos(theta) * r, y + Math.sin(theta) * r * 1.45)
    }
    sky.fill()
  }
}
drawSky()
let resized
window.addEventListener('resize', () => {
  clearTimeout(resized)
  resized = setTimeout(drawSky, 120)
})
