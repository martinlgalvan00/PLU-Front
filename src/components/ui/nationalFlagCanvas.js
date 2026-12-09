/**
 * Bandera flameando sin WebGL: la red de seguridad del modo "Estética".
 *
 * Si la persona eligió "Estética" la bandera tiene que moverse aunque el equipo
 * no tenga WebGL o la GPU pierda el contexto. Esta versión toma el cuadro
 * quieto (la misma imagen que ya está en pantalla) y lo dibuja en tiras
 * verticales desplazadas por una onda que crece desde el asta hacia el extremo
 * libre, con una sombra suave en los valles. Canvas 2D: unas 200 copias de
 * imagen por cuadro, que cualquier equipo sostiene.
 *
 * - Arranca desde la calma: el primer cuadro es idéntico al cuadro quieto, así
 *   el fundido no muestra dos banderas.
 * - El himno suma viento, igual que en la escena WebGL.
 * - Misma interfaz que `createNationalFlagScene`: play, pause, resize,
 *   setScroll, setTier y dispose.
 */

const TAU = Math.PI * 2
// Ancho de cada tira en px de pantalla: más fino = onda más suave.
const STRIP_PX = { high: 4, mid: 6, low: 8 }
const MAX_PIXEL_RATIO = { high: 1.5, mid: 1.25, low: 1 }
// Dónde está la tela dentro del cuadro (0..1 del ancho): el mástil y la vaina
// no se mueven, el extremo libre es lo que más flamea. Medido sobre los
// cuadros quietos (COMPOSITION de nationalFlagCloth.js): si se mueve la
// bandera, volver a medir.
const CLOTH = {
  landscape: { hoist: 0.57, fly: 0.97 },
  portrait: { hoist: 0.18, fly: 0.78 },
}
const WIND_IN = 2
const MIN_FRAME_MS = 10

function smoothstep(edge0, edge1, value) {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/**
 * @param {object} options
 * @param {HTMLElement} options.stage   Contenedor del cuadro (16:9 o 9:16).
 * @param {HTMLImageElement} options.image  El cuadro quieto ya montado.
 * @param {'landscape'|'portrait'} options.layout
 * @param {'high'|'mid'|'low'} options.tier
 * @param {() => ({level: number, bass: number} | undefined)} [options.getAudio]
 */
export async function createNationalFlagCanvas({ stage, image, layout, tier, getAudio }) {
  if (!image.complete || !image.naturalWidth) await image.decode()
  const context = document.createElement('canvas').getContext('2d', { alpha: true })
  if (!context) throw new Error('Sin canvas 2D')
  const canvas = context.canvas
  canvas.className = 'national-flag__canvas'
  canvas.setAttribute('aria-hidden', 'true')

  const cloth = CLOTH[layout] ?? CLOTH.landscape
  let level = STRIP_PX[tier] ? tier : 'mid'
  let width = 0
  let height = 0
  let running = false
  let disposed = false
  let frame = 0
  let last = 0
  let life = 0
  let phase = 0
  let gust = 0

  function draw() {
    if (!width || !height) return
    const sourceW = image.naturalWidth
    const sourceH = image.naturalHeight
    const strip = Math.max(2, Math.round(STRIP_PX[level] * (canvas.width / width)))
    const calm = smoothstep(0, WIND_IN, life)
    const amplitude = canvas.height * 0.022 * calm * (1 + gust * 0.8)
    context.clearRect(0, 0, canvas.width, canvas.height)
    for (let x = 0; x < canvas.width; x += strip) {
      const u = x / canvas.width
      const weight = smoothstep(cloth.hoist, cloth.fly, u)
      // Dos ondas: una larga que viaja hacia el extremo y una corta encima.
      const wave = Math.sin(u * 9 - phase) * 0.8 + Math.sin(u * 23 - phase * 1.7 + 1.3) * 0.2
      const dy = wave * amplitude * weight
      const sx = (x / canvas.width) * sourceW
      const sw = (strip / canvas.width) * sourceW
      context.drawImage(image, sx, 0, sw, sourceH, x, dy, strip, canvas.height)
      // Valle de la onda = pliegue en sombra.
      const shade = Math.max(0, -Math.cos(u * 9 - phase)) * 0.28 * weight * calm
      if (shade > 0.01) {
        context.fillStyle = `rgba(0, 0, 0, ${shade.toFixed(3)})`
        context.fillRect(x, dy, strip, canvas.height)
      }
    }
  }

  function tick(now) {
    frame = requestAnimationFrame(tick)
    if (now - last < MIN_FRAME_MS) return
    const delta = Math.min(0.05, (now - last) / 1000)
    last = now
    life += delta
    const audio = getAudio?.()
    const target = audio ? Math.min(1, audio.level * 0.6 + audio.bass * 0.6) : 0
    gust += (target - gust) * (1 - Math.exp(-delta * (target > gust ? 3 : 0.9)))
    phase = (phase + delta * TAU * 0.32 * (1 + gust * 0.5)) % (TAU * 1000)
    draw()
  }

  function resize() {
    width = stage.clientWidth
    height = stage.clientHeight
    if (!width || !height) return
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO[level])
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    draw()
  }

  function play() {
    if (running || disposed) return
    running = true
    last = performance.now() - 1000 / 60
    frame = requestAnimationFrame(tick)
  }

  function pause() {
    running = false
    cancelAnimationFrame(frame)
  }

  function setTier(next) {
    if (!STRIP_PX[next] || next === level) return
    level = next
    resize()
  }

  function dispose() {
    if (disposed) return
    disposed = true
    pause()
    canvas.remove()
  }

  stage.append(canvas)
  resize()

  return { play, pause, resize, setScroll() {}, setTier, dispose }
}
