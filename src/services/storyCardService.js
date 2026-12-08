import { BRAND } from '../lib/brand.js'

/**
 * Piezas para historias de Instagram (1080×1920) — PLU ARG
 *
 * Dos diseños, los dos públicos y por eso SIN QR ni número de socio (regla
 * "el QR identifica, no habilita": el QR de ingreso no va a redes):
 *
 * - `event`: "Compito en {evento}" con fecha, sede, división y categoría reales
 *   de la inscripción.
 * - `plu`:   "Soy atleta PLU Argentina", solo con la afiliación vigente.
 *
 * Lenguaje Argentine Strength: obsidiana, corriente de magnesio en diagonal
 * (la misma del cierre del sitio), regla nacional celeste-blanco-celeste y
 * titulares en Barlow. Si hay foto de perfil entra en B/N con un viraje
 * atlántico en la mitad superior.
 *
 * Canvas 2D y no html2canvas: el PNG no depende del tema ni del DOM, y la
 * vista previa del modal es el mismo PNG (lo que ves es lo que subís).
 * Las zonas que tapa Instagram (arriba ~220px, abajo ~260px) quedan libres
 * de texto.
 *
 * Imagen y video son la MISMA escena (`prepareStoryScene` + `drawStoryFrame`):
 * el PNG es el cuadro final y el video (storyVideoService) recorre la línea de
 * tiempo hasta llegar a él. Así nunca pueden decir cosas distintas.
 */

const WIDTH = 1080
const HEIGHT = 1920
const PAD = 88
const SAFE_TOP = 200
// Base del pie. Las historias de Instagram tapan los últimos ~270 px con la
// barra de "Enviar mensaje": el pie queda por encima.
const SAFE_BOTTOM = HEIGHT - 320

const SKY = '#75bfea'
const ICE = '#f5faff'
const GOLD = '#ffd23f'
const MUTED = 'rgba(245, 250, 255, 0.66)'
const TINTS = [ICE, SKY, GOLD]
const TINT_ICE = 0
const TINT_SKY = 1
const TINT_GOLD = 2

export const STORY_SIZE = Object.freeze({ width: WIDTH, height: HEIGHT })

/**
 * Línea de tiempo de la escena, en segundos de escena. El magnesio se junta
 * entre ~0.2 y ~3.4 s, el cartel se revela entre 0.7 y 3.6 s, la corriente
 * respira hasta `settle` y desde ahí queda quieta: es el PNG.
 */
const SCENE = Object.freeze({ length: 8, settle: 7.55 })

/**
 * El video dura 6 s y recorre la escena con otra velocidad por tramos (ver
 * `storySceneTime`): en una historia el primer segundo decide si alguien se
 * queda, y la escena de 8 s pasaba casi uno y medio en negro.
 */
export const STORY_TIMELINE = Object.freeze({ fps: 30, duration: 6 })

// [segundo del video, segundo de la escena]. El primer cuadro ya tiene el
// fondo iluminado y la marca entrando (WhatsApp e Instagram lo usan de
// miniatura, y al repetirse el video no corta a negro); el titular entra antes
// del primer segundo y los últimos cuadros son el PNG.
const VIDEO_TO_SCENE = [
  [0, 1],
  [0.8, 2],
  [2.8, 4.2],
  [STORY_TIMELINE.duration, SCENE.length],
]

// Cámara: el plano arranca apenas más cerca y se asienta durante todo el
// video, para que el tramo en que el cartel ya está armado no quede muerto.
// Llega a 1 en `settle`: el último cuadro sigue siendo el PNG.
const CAMERA = Object.freeze({ from: 1.035, originY: HEIGHT * 0.46 })

/** Segundo de la escena que corresponde a un segundo del video. */
export function storySceneTime(videoTime) {
  const points = VIDEO_TO_SCENE
  if (videoTime <= points[0][0]) return points[0][1]
  for (let index = 1; index < points.length; index += 1) {
    const [v1, s1] = points[index]
    if (videoTime <= v1) {
      const [v0, s0] = points[index - 1]
      return s0 + ((videoTime - v0) / (v1 - v0)) * (s1 - s0)
    }
  }
  return points[points.length - 1][1]
}

function readToken(name, fallback) {
  if (typeof document === 'undefined') return fallback
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('story_image_unavailable'))
    img.src = src
  })
}

async function ensureFonts(display, body) {
  if (typeof document === 'undefined' || !document.fonts?.load) return
  await Promise.all([
    document.fonts.load(`600 200px ${display}`),
    document.fonts.load(`500 32px ${body}`),
    document.fonts.load(`600 52px ${body}`),
    document.fonts.load(`700 26px ${body}`),
  ]).catch(() => {})
}

function makeCanvas(width = WIDTH, height = HEIGHT) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

/** PRNG con semilla: la misma pieza sale igual cada vez que se genera. */
function seeded(seedText) {
  let h = 2166136261
  for (const char of String(seedText)) {
    h ^= char.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  return () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---- Curvas de tiempo -------------------------------------------------------

const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value)
const easeOutCubic = (p) => 1 - (1 - p) ** 3
const easeOutQuint = (p) => 1 - (1 - p) ** 5
const easeInOutCubic = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2)
const easeInOutSine = (p) => -(Math.cos(Math.PI * p) - 1) / 2

/** Avance 0..1 de un tramo. Sin tiempo (`null`) es la pieza quieta: todo en 1. */
function phase(time, start, duration) {
  if (time == null) return 1
  return clamp01((time - start) / duration)
}

/**
 * "Respiración" de la corriente una vez armada: 0 al llegar, 1 en el medio
 * del reposo y otra vez 0 en `settle`, para que el último cuadro sea el PNG.
 */
function breathEnvelope(time) {
  if (time == null) return 0
  const p = clamp01((time - 3.5) / (SCENE.settle - 3.5))
  return Math.sin(Math.PI * p)
}

// ---- Texto -------------------------------------------------------------------

function tracked(ctx, text, x, y, spacing) {
  if ('letterSpacing' in ctx) {
    ctx.letterSpacing = `${spacing}px`
    ctx.fillText(text, x, y)
    ctx.letterSpacing = '0px'
    return
  }
  ctx.fillText(text, x, y)
}

function wrapWords(ctx, text, maxWidth) {
  const words = String(text).trim().split(/\s+/).filter(Boolean)
  const lines = []
  let current = ''
  for (const word of words) {
    const next = current ? `${current} ${word}` : word
    if (ctx.measureText(next).width <= maxWidth || !current) current = next
    else {
      lines.push(current)
      current = word
    }
  }
  if (current) lines.push(current)
  return lines
}

/** Titular display: el tamaño más grande que entra en `maxLines` sin cortar palabras. */
function fitHeadline(ctx, text, { family, maxSize, minSize, maxWidth, maxLines }) {
  let size = maxSize
  let lines = []
  while (size >= minSize) {
    ctx.font = `600 ${size}px ${family}`
    lines = wrapWords(ctx, text, maxWidth)
    if (lines.length <= maxLines && lines.every((line) => ctx.measureText(line).width <= maxWidth)) {
      return { size, lines }
    }
    size -= 6
  }
  ctx.font = `600 ${minSize}px ${family}`
  return { size: minSize, lines: wrapWords(ctx, text, maxWidth) }
}

// ---- Fondo -------------------------------------------------------------------

function drawBackground(ctx, { obsidian, atlantic, midnight }) {
  ctx.fillStyle = obsidian
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  const glow = ctx.createRadialGradient(WIDTH * 0.92, HEIGHT * 0.08, 40, WIDTH * 0.92, HEIGHT * 0.08, WIDTH * 1.25)
  glow.addColorStop(0, atlantic)
  glow.addColorStop(0.5, midnight)
  glow.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
}

/** Foto de perfil en B/N con viraje atlántico, fundida a la obsidiana. */
function drawPortrait(ctx, img, { obsidian }) {
  const areaH = 1180
  const scale = Math.max(WIDTH / img.width, areaH / img.height)
  const w = img.width * scale
  const h = img.height * scale
  const x = (WIDTH - w) / 2
  const y = Math.min(0, (areaH - h) * 0.3)

  const layer = makeCanvas(WIDTH, areaH)
  const lctx = layer.getContext('2d')
  lctx.drawImage(img, x, y, w, h)
  // B/N a mano (ctx.filter no existe en todos los Safari).
  const data = lctx.getImageData(0, 0, WIDTH, areaH)
  const px = data.data
  for (let i = 0; i < px.length; i += 4) {
    const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
    const v = Math.min(255, Math.max(0, (lum - 128) * 1.12 + 118))
    px[i] = v * 0.86
    px[i + 1] = v * 0.94
    px[i + 2] = Math.min(255, v * 1.06 + 6)
  }
  lctx.putImageData(data, 0, 0)

  ctx.save()
  ctx.globalAlpha = 0.78
  ctx.drawImage(layer, 0, 0)
  ctx.restore()

  const fade = ctx.createLinearGradient(0, areaH * 0.38, 0, areaH)
  fade.addColorStop(0, 'rgba(5, 7, 10, 0)')
  fade.addColorStop(1, obsidian)
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, WIDTH, areaH)
  const top = ctx.createLinearGradient(0, 0, 0, 320)
  top.addColorStop(0, 'rgba(5, 7, 10, 0.7)')
  top.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = top
  ctx.fillRect(0, 0, WIDTH, 320)
}

// ---- Magnesio ----------------------------------------------------------------

/** Curva en S por la derecha del lienzo (la columna de texto vive a la izquierda). */
const CURVE = [
  [WIDTH * 0.7, HEIGHT * 1.04],
  [WIDTH * 1.02, HEIGHT * 0.7],
  [WIDTH * 0.42, HEIGHT * 0.42],
  [WIDTH * 0.9, HEIGHT * -0.04],
]

function bezier(t, axis) {
  const it = 1 - t
  return (
    it * it * it * CURVE[0][axis] +
    3 * it * it * t * CURVE[1][axis] +
    3 * it * t * t * CURVE[2][axis] +
    t * t * t * CURVE[3][axis]
  )
}

/** Sprites de grano: dibujar miles de `drawImage` es mucho más barato que `arc`. */
function buildSprites() {
  const dot = TINTS.map((color) => {
    const canvas = makeCanvas(32, 32)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(16, 16, 16, 0, Math.PI * 2)
    ctx.fill()
    return canvas
  })
  const bokeh = TINTS.map((color) => {
    const canvas = makeCanvas(128, 128)
    const ctx = canvas.getContext('2d')
    const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    gradient.addColorStop(0, color)
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 128, 128)
    return canvas
  })
  return { dot, bokeh }
}

/**
 * Corriente de magnesio: un halo luminoso y miles de granos sobre la curva,
 * abiertos a medida que suben. Granos finos nítidos y pocos grandes
 * desenfocados. Devuelve los datos (posición final, tamaño, tinte, alfa); el
 * movimiento de cada grano usa otro generador para que la pieza quieta no
 * dependa de él.
 */
function buildChalk(random, motion, { dense }) {
  const gauss = () => {
    const u = Math.max(random(), 1e-6)
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random())
  }

  // Halo: la nube que se lee de lejos, antes que el grano. Va a su propia capa.
  const halo = makeCanvas()
  const hctx = halo.getContext('2d')
  hctx.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 70; i += 1) {
    const t = i / 69
    const x = bezier(t, 0) + gauss() * 30
    const y = bezier(t, 1) + gauss() * 30
    const r = 140 + t * 220
    const glow = hctx.createRadialGradient(x, y, 0, x, y, r)
    glow.addColorStop(0, 'rgba(117, 191, 234, 0.042)')
    glow.addColorStop(1, 'rgba(117, 191, 234, 0)')
    hctx.globalAlpha = dense ? 1 : 0.75
    hctx.fillStyle = glow
    hctx.fillRect(x - r, y - r, r * 2, r * 2)
  }

  const count = dense ? 7000 : 4800
  const grains = new Array(count)
  for (let i = 0; i < count; i += 1) {
    const t = random() ** 0.85
    const spread = 26 + t * 230
    const x = bezier(t, 0) + gauss() * spread
    const y = bezier(t, 1) + gauss() * spread * 0.75
    const big = random() < 0.02
    const r = big ? 7 + random() * 14 : 0.5 + random() ** 3.4 * 2.6
    const tintRoll = random()
    const tint = tintRoll > 0.994 ? TINT_GOLD : tintRoll > 0.4 ? TINT_ICE : TINT_SKY
    const alpha = big ? 0.06 + random() * 0.1 : (0.3 + random() * 0.65) * (0.45 + (1 - t) * 0.55)

    // De dónde viene en el video: polvo suelto por todo el lienzo que la
    // corriente va juntando de abajo hacia arriba, por una trayectoria curva.
    const sx = motion() * WIDTH * 1.2 - WIDTH * 0.1
    const sy = HEIGHT * (0.04 + motion() * 1.06)
    const bend = (motion() - 0.5) * 560
    const dx = x - sx
    const dy = y - sy
    const length = Math.hypot(dx, dy) || 1
    grains[i] = {
      x,
      y,
      r,
      big,
      tint,
      alpha,
      sx,
      sy,
      // Punto de control: el medio del viaje desplazado en perpendicular.
      cx: (sx + x) / 2 + (-dy / length) * bend,
      cy: (sy + y) / 2 + (dx / length) * bend,
      delay: 0.2 + t * 1.35 + motion() * 0.4,
      travel: 1.35 + motion() * 0.6,
      wave: motion() * Math.PI * 2,
      rate: 0.7 + motion() * 1.4,
      // Un tercio de los granos (y todo el bokeh) titila mientras la
      // corriente respira; el resto, una vez quieto, va a una capa fija.
      live: big || motion() < 0.32,
    }
  }
  const settledAt = grains.reduce(
    (latest, grain) => (grain.live ? latest : Math.max(latest, grain.delay + grain.travel)),
    0,
  )

  // Polvo ambiente, muy tenue, en todo el lienzo.
  const dust = new Array(420)
  for (let i = 0; i < dust.length; i += 1) {
    const alpha = 0.06 + random() * 0.18
    const tint = random() > 0.5 ? TINT_ICE : TINT_SKY
    dust[i] = {
      alpha,
      tint,
      x: random() * WIDTH,
      y: random() * HEIGHT,
      r: 0.5 + random() * 1.4,
      drift: 10 + motion() * 22,
    }
  }

  // Chispas que suben por la corriente mientras respira (sólo en el video).
  const embers = Array.from({ length: 7 }, (_, index) => ({
    start: 3.35 + index * 0.36,
    travel: 1.7 + motion() * 0.5,
    offset: (motion() - 0.5) * 120,
    tint: index === 3 ? TINT_GOLD : TINT_ICE,
    r: 5 + motion() * 4,
  }))

  return { halo, grains, dust, embers, settledAt, still: null }
}

// ---- Grano en un búfer de píxeles ---------------------------------------------
//
// Los granos finos (casi todos miden menos de 2 px) no se dibujan con un
// `drawImage` cada uno: se suman a mano en un búfer RGBA y el búfer entra al
// cuadro con un solo `drawImage` en modo `lighter`. Es la misma suma que hacía
// el lienzo (color × alfa × área del disco), pero sin 7000 llamadas por
// cuadro: era el 90 % del tiempo del video en un teléfono. El bokeh y las
// chispas, pocos y grandes, siguen como sprites.

const TINT_RGB = TINTS.map((hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
])
const OPAQUE_BLACK = 0xff000000 // RGBA (0, 0, 0, 255) leído como Uint32 little-endian

function makeGrainBuffer() {
  const canvas = makeCanvas()
  const ctx = canvas.getContext('2d')
  const image = ctx.createImageData(WIDTH, HEIGHT)
  const words = new Uint32Array(image.data.buffer)
  // Negro opaco: sumado en `lighter` no cambia nada donde no hay grano.
  words.fill(OPAQUE_BLACK)
  return { canvas, ctx, image, data: image.data, words, x0: WIDTH, y0: HEIGHT, x1: -1, y1: -1 }
}

function grainBuffer(scene) {
  if (!scene.grainBuffer) scene.grainBuffer = makeGrainBuffer()
  return scene.grainBuffer
}

function addPixel(buffer, px, py, amount, rgb) {
  if (px < 0 || py < 0 || px >= WIDTH || py >= HEIGHT || amount <= 0) return
  const index = (py * WIDTH + px) * 4
  const data = buffer.data
  data[index] += rgb[0] * amount
  data[index + 1] += rgb[1] * amount
  data[index + 2] += rgb[2] * amount
}

/** Disco de radio `r` y alfa `alpha` centrado en (x, y), con borde suavizado. */
function splat(buffer, x, y, r, tint, alpha) {
  if (alpha <= 0.002) return
  const rgb = TINT_RGB[tint]
  if (r < 0.9) {
    // Más chico que un píxel: su peso (alfa × área) se reparte entre los
    // cuatro vecinos según dónde cae, como el muestreo del lienzo.
    const energy = Math.min(1, alpha) * Math.PI * r * r
    const fx = x - 0.5
    const fy = y - 0.5
    const px = Math.floor(fx)
    const py = Math.floor(fy)
    const tx = fx - px
    const ty = fy - py
    addPixel(buffer, px, py, (1 - tx) * (1 - ty) * energy, rgb)
    addPixel(buffer, px + 1, py, tx * (1 - ty) * energy, rgb)
    addPixel(buffer, px, py + 1, (1 - tx) * ty * energy, rgb)
    addPixel(buffer, px + 1, py + 1, tx * ty * energy, rgb)
    markDirty(buffer, px, py, px + 1, py + 1)
    return
  }
  const a = Math.min(1, alpha)
  const minX = Math.floor(x - r)
  const maxX = Math.ceil(x + r)
  const minY = Math.floor(y - r)
  const maxY = Math.ceil(y + r)
  for (let py = minY; py <= maxY; py += 1) {
    const dy = py + 0.5 - y
    for (let px = minX; px <= maxX; px += 1) {
      const dx = px + 0.5 - x
      const coverage = clamp01(r + 0.5 - Math.sqrt(dx * dx + dy * dy))
      if (coverage > 0) addPixel(buffer, px, py, coverage * a, rgb)
    }
  }
  markDirty(buffer, minX, minY, maxX, maxY)
}

function markDirty(buffer, x0, y0, x1, y1) {
  if (x0 < buffer.x0) buffer.x0 = Math.max(0, x0)
  if (y0 < buffer.y0) buffer.y0 = Math.max(0, y0)
  if (x1 > buffer.x1) buffer.x1 = Math.min(WIDTH - 1, x1)
  if (y1 > buffer.y1) buffer.y1 = Math.min(HEIGHT - 1, y1)
}

/** Vuelca lo sumado al cuadro (ya en `lighter`) y deja el búfer en negro. */
function flushGrainBuffer(buffer, ctx) {
  if (buffer.x1 < buffer.x0 || buffer.y1 < buffer.y0) return
  const x = buffer.x0
  const y = buffer.y0
  const w = buffer.x1 - x + 1
  const h = buffer.y1 - y + 1
  buffer.ctx.putImageData(buffer.image, 0, 0, x, y, w, h)
  ctx.globalAlpha = 1
  ctx.drawImage(buffer.canvas, x, y, w, h, x, y, w, h)
  buffer.words.fill(OPAQUE_BLACK, y * WIDTH, (y + h) * WIDTH)
  buffer.x0 = WIDTH
  buffer.y0 = HEIGHT
  buffer.x1 = -1
  buffer.y1 = -1
}

/** Capa con los granos quietos ya en su lugar: un `drawImage` en vez de miles. */
function stillLayer(chalk, sprites, buffer) {
  if (chalk.still) return chalk.still
  const layer = makeCanvas()
  const ctx = layer.getContext('2d')
  ctx.globalCompositeOperation = 'lighter'
  for (const grain of chalk.grains) {
    if (grain.live) continue
    if (grain.big) drawGrain(ctx, sprites, grain, grain.x, grain.y, grain.alpha)
    else splat(buffer, grain.x, grain.y, grain.r, grain.tint, grain.alpha)
  }
  flushGrainBuffer(buffer, ctx)
  chalk.still = layer
  return layer
}

function drawGrain(ctx, sprites, grain, x, y, alpha) {
  if (alpha <= 0.002) return
  ctx.globalAlpha = Math.min(1, alpha)
  const sprite = grain.big ? sprites.bokeh[grain.tint] : sprites.dot[grain.tint]
  const r = grain.r
  ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2)
}

function drawChalk(ctx, scene, time) {
  const { chalk, sprites } = scene
  const breath = breathEnvelope(time)
  const fieldIn = easeOutCubic(phase(time, 0, 0.5))

  ctx.save()
  ctx.globalCompositeOperation = 'lighter'

  ctx.globalAlpha = easeInOutSine(phase(time, 0.45, 2.9))
  if (ctx.globalAlpha > 0) ctx.drawImage(chalk.halo, 0, 0)

  // La imagen fija y todo cuadro posterior a la llegada usan la capa quieta;
  // así el PNG y el final del video salen del mismo dibujo.
  const useStill = time == null || time >= chalk.settledAt
  const buffer = grainBuffer(scene)
  if (useStill) {
    const layer = stillLayer(chalk, sprites, buffer)
    ctx.globalAlpha = 1
    ctx.drawImage(layer, 0, 0)
  }

  for (const grain of chalk.grains) {
    if (useStill && !grain.live) continue
    const p = easeInOutCubic(phase(time, grain.delay, grain.travel))
    let x = grain.x
    let y = grain.y
    let alpha = grain.alpha
    if (p < 1) {
      const ip = 1 - p
      x = ip * ip * grain.sx + 2 * ip * p * grain.cx + p * p * grain.x
      y = ip * ip * grain.sy + 2 * ip * p * grain.cy + p * p * grain.y
      // Suelto se ve como polvo en suspensión; al llegar toma su brillo.
      alpha *= (0.55 + 0.45 * p) * fieldIn
    }
    if (breath > 0 && grain.live) {
      const wave = Math.sin(grain.wave + time * grain.rate * Math.PI * 2)
      alpha *= 1 + 0.5 * breath * wave
      y -= breath * 7 * Math.sin(grain.wave + time * 0.9)
    }
    if (grain.big) drawGrain(ctx, sprites, grain, x, y, alpha)
    else splat(buffer, x, y, grain.r, grain.tint, alpha)
  }

  // El polvo sube despacio y se detiene exactamente en su lugar en `settle`.
  const left = time == null ? 0 : Math.max(0, SCENE.settle - time)
  const dustIn = easeOutCubic(phase(time, 0, 1))
  for (const mote of chalk.dust) {
    splat(buffer, mote.x, mote.y + left * mote.drift, mote.r, mote.tint, mote.alpha * dustIn)
  }
  flushGrainBuffer(buffer, ctx)

  if (time != null) {
    for (const ember of chalk.embers) {
      const p = phase(time, ember.start, ember.travel)
      if (p <= 0 || p >= 1) continue
      const fade = Math.sin(Math.PI * p)
      // Estela corta: la chispa y cuatro ecos detrás, cada vez más tenues.
      for (let echo = 4; echo >= 0; echo -= 1) {
        const t = clamp01(easeInOutSine(p) - echo * 0.012)
        const x = bezier(t, 0) + ember.offset * (0.4 + t)
        const y = bezier(t, 1)
        const r = ember.r * (1 - echo * 0.16)
        ctx.globalAlpha = fade * (echo === 0 ? 0.9 : 0.22 / echo)
        ctx.drawImage(sprites.bokeh[ember.tint], x - r * 2, y - r * 2, r * 4, r * 4)
      }
    }
  }
  ctx.restore()
}

// ---- Cartel ------------------------------------------------------------------
//
// Cada pieza de texto es un ítem con su entrada en la línea de tiempo:
//   rise: sube 24px y aparece · mask: sale de abajo de su propia línea
//   wipe: la regla se dibuja de izquierda a derecha.
// Sin tiempo, todos los ítems se dibujan completos (la imagen fija).

function item(start, duration, effect, draw, extra = {}) {
  return { start, duration, effect, draw, ...extra }
}

function nationalRule(x, y) {
  const w = 64
  const h = 8
  return (ctx, p = 1) => {
    // Los tres tramos se dibujan en orden, cada uno en su tercio del avance.
    ;[SKY, ICE, SKY].forEach((color, index) => {
      const local = clamp01(p * 3 - index)
      if (local <= 0) return
      ctx.fillStyle = color
      ctx.fillRect(x + w * index, y, w * local, h)
    })
  }
}

function headerItems({ body, labels, logo }) {
  const y = SAFE_TOP
  const items = [
    item(0.7, 0.9, 'rise', (ctx) => {
      if (logo) ctx.drawImage(logo, PAD, y, 104, 104)
      ctx.textBaseline = 'alphabetic'
      ctx.fillStyle = ICE
      ctx.font = `700 26px ${body}`
      tracked(ctx, labels.brandTop, PAD + 132, y + 46, 5)
      ctx.fillStyle = SKY
      tracked(ctx, labels.brandBottom, PAD + 132, y + 84, 5)
    }),
  ]
  if (labels.season) {
    items.push(
      item(0.85, 0.9, 'rise', (ctx) => {
        ctx.textAlign = 'right'
        ctx.fillStyle = MUTED
        ctx.font = `600 24px ${body}`
        tracked(ctx, labels.season, WIDTH - PAD, y + 66, 4)
        ctx.textAlign = 'left'
      }),
    )
  }
  return items
}

function footerItems({ body, labels }, start) {
  const y = SAFE_BOTTOM
  return [
    item(start, 0.9, 'wipe', (ctx, p = 1) => {
      ctx.fillStyle = 'rgba(245, 250, 255, 0.16)'
      ctx.fillRect(PAD, y - 64, (WIDTH - PAD * 2) * p, 2)
    }),
    item(start + 0.2, 0.8, 'rise', (ctx) => {
      ctx.font = `600 28px ${body}`
      ctx.fillStyle = ICE
      tracked(ctx, labels.footerLeft, PAD, y, 2)
      ctx.textAlign = 'right'
      ctx.fillStyle = SKY
      tracked(ctx, labels.footerRight, WIDTH - PAD, y, 2)
      ctx.textAlign = 'left'
    }),
  ]
}

/** Nombre + línea de datos, desde `y` hacia abajo. */
function athleteItems(ctx, { body, name, detail }, y, start) {
  // Una entrada puede no tener nombre (la pieza del público): queda el detalle.
  if (!name) {
    if (!detail) return []
    return [
      item(start, 0.9, 'rise', (c) => {
        c.fillStyle = MUTED
        c.font = `500 32px ${body}`
        c.fillText(detail, PAD, y)
      }),
    ]
  }
  let size = 58
  ctx.font = `600 ${size}px ${body}`
  while (ctx.measureText(name).width > WIDTH - PAD * 2 && size > 38) {
    size -= 2
    ctx.font = `600 ${size}px ${body}`
  }
  const items = [
    item(start, 0.9, 'rise', (c) => {
      c.fillStyle = ICE
      c.font = `600 ${size}px ${body}`
      c.fillText(name, PAD, y)
    }),
  ]
  if (detail) {
    items.push(
      item(start + 0.14, 0.9, 'rise', (c) => {
        c.fillStyle = MUTED
        c.font = `500 32px ${body}`
        c.fillText(detail, PAD, y + 56)
      }),
    )
  }
  return items
}

/** Líneas del titular con su máscara: cada una sale de abajo de su propio renglón. */
function headlineItems(lines, { family, size, color }, firstBaseline, start) {
  return lines.map((line, index) => {
    const baseline = firstBaseline + index * size * 0.9
    const lineColor = typeof color === 'function' ? color(index) : color
    return item(
      start + index * 0.16,
      1.05,
      'mask',
      (c) => {
        c.fillStyle = lineColor
        c.font = `600 ${size}px ${family}`
        c.fillText(line, PAD, baseline)
      },
      {
        clipTop: baseline - size * 0.98,
        clipBottom: baseline + size * 0.14,
        lift: size * 0.9,
        headline: true,
      },
    )
  })
}

function eventItems(ctx, data, fonts) {
  const { display, body } = fonts
  const { labels, event } = data
  const maxWidth = WIDTH - PAD * 2

  const title = fitHeadline(ctx, event.title.toUpperCase(), {
    family: display,
    maxSize: 300,
    minSize: 150,
    maxWidth,
    maxLines: 3,
  })
  const titleBlock = title.lines.length * title.size * 0.9
  // El bloque se apoya sobre el pie; el aire de arriba es del magnesio/foto.
  const blockHeight = 60 + 50 + titleBlock + 116 + 54 + 112 + 56
  let y = Math.max(SAFE_TOP + 300, SAFE_BOTTOM - 120 - blockHeight)

  const items = [item(1.3, 0.75, 'wipe', nationalRule(PAD, y))]
  y += 70
  const eyebrowY = y
  items.push(
    item(1.5, 0.8, 'rise', (c) => {
      c.fillStyle = SKY
      c.font = `700 30px ${body}`
      tracked(c, labels.eyebrow, PAD, eyebrowY, 7)
    }),
  )
  y += 30

  const titleStart = 1.7
  items.push(
    ...headlineItems(title.lines, { family: display, size: title.size, color: ICE }, y + title.size * 0.9, titleStart),
  )
  y += titleBlock
  let next = titleStart + title.lines.length * 0.16 + 0.35

  if (event.dateLine) {
    y += 116
    const dateY = y
    items.push(
      item(next, 0.9, 'rise', (c) => {
        c.fillStyle = ICE
        c.font = `600 76px ${display}`
        tracked(c, event.dateLine.toUpperCase(), PAD, dateY, 3)
      }),
    )
    next += 0.14
  }
  if (event.place) {
    y += 54
    const placeY = y
    items.push(
      item(next, 0.9, 'rise', (c) => {
        c.fillStyle = MUTED
        c.font = `500 32px ${body}`
        c.fillText(event.place, PAD, placeY)
      }),
    )
    next += 0.14
  }

  y += 112
  items.push(...athleteItems(ctx, { body, name: data.athleteName, detail: event.detail }, y, next + 0.12))
  return { items, footerStart: next + 0.4 }
}

/**
 * "Resultado oficial": el torneo como titular, el puesto, los tres mejores
 * levantamientos en columnas y el total grande. Datos de la planilla oficial
 * tal cual (sin redondear ni inventar: un levantamiento sin dato no va).
 */
function resultItems(ctx, data, fonts) {
  const { display, body } = fonts
  const { labels, result } = data
  const maxWidth = WIDTH - PAD * 2

  const title = fitHeadline(ctx, result.title.toUpperCase(), {
    family: display,
    maxSize: 220,
    minSize: 120,
    maxWidth,
    maxLines: 2,
  })
  const titleBlock = title.lines.length * title.size * 0.9
  const lifts = (result.lifts ?? []).filter((lift) => lift.value)
  const blockHeight =
    60 + 50 + titleBlock + 100 + (lifts.length ? 150 : 0) + 190 + 112 + 56
  let y = Math.max(SAFE_TOP + 260, SAFE_BOTTOM - 120 - blockHeight)

  const items = [item(1.3, 0.75, 'wipe', nationalRule(PAD, y))]
  y += 70
  const eyebrowY = y
  items.push(
    item(1.5, 0.8, 'rise', (c) => {
      c.fillStyle = SKY
      c.font = `700 30px ${body}`
      tracked(c, labels.eyebrow, PAD, eyebrowY, 7)
    }),
  )
  y += 30

  const titleStart = 1.7
  items.push(
    ...headlineItems(
      title.lines,
      { family: display, size: title.size, color: ICE },
      y + title.size * 0.9,
      titleStart,
    ),
  )
  y += titleBlock
  let next = titleStart + title.lines.length * 0.16 + 0.35

  if (result.placeLine) {
    y += 100
    const placeY = y
    items.push(
      item(next, 0.9, 'rise', (c) => {
        c.fillStyle = SKY
        c.font = `600 72px ${display}`
        tracked(c, result.placeLine.toUpperCase(), PAD, placeY, 3)
      }),
    )
    next += 0.14
  }

  if (lifts.length) {
    y += 150
    const liftY = y
    const column = maxWidth / 3
    lifts.slice(0, 3).forEach((lift, index) => {
      const x = PAD + column * index
      items.push(
        item(next + index * 0.1, 0.9, 'rise', (c) => {
          c.fillStyle = MUTED
          c.font = `600 24px ${body}`
          tracked(c, lift.label.toUpperCase(), x, liftY - 74, 4)
          c.fillStyle = ICE
          c.font = `600 76px ${display}`
          c.fillText(lift.value, x, liftY)
        }),
      )
    })
    next += 0.3
  }

  y += 190
  const totalY = y
  items.push(
    item(next, 1, 'rise', (c) => {
      c.fillStyle = MUTED
      c.font = `600 26px ${body}`
      tracked(c, result.totalLabel.toUpperCase(), PAD, totalY - 132, 5)
      // El oro es distinción: sólo un podio lleva el total dorado.
      c.fillStyle = result.podium ? GOLD : ICE
      c.font = `700 150px ${display}`
      c.fillText(result.total, PAD, totalY)
    }),
  )
  next += 0.2

  y += 112
  items.push(...athleteItems(ctx, { body, name: data.athleteName, detail: result.detail }, y, next + 0.12))
  return { items, footerStart: next + 0.4 }
}

function pluItems(ctx, data, fonts) {
  const { display, body } = fonts
  const { labels } = data
  const maxWidth = WIDTH - PAD * 2

  const top = fitHeadline(ctx, labels.headlineTop.toUpperCase(), {
    family: display,
    maxSize: 230,
    minSize: 140,
    maxWidth,
    maxLines: 1,
  })
  const bottom = fitHeadline(ctx, labels.headlineBottom.toUpperCase(), {
    family: display,
    maxSize: 230,
    minSize: 120,
    maxWidth,
    maxLines: 2,
  })
  const size = Math.min(top.size, bottom.size)
  ctx.font = `600 ${size}px ${display}`
  const bottomLines = wrapWords(ctx, labels.headlineBottom.toUpperCase(), maxWidth)
  const lines = [labels.headlineTop.toUpperCase(), ...bottomLines]
  const blockHeight = 60 + 50 + lines.length * size * 0.9 + 110 + 56 + 120
  let y = Math.max(SAFE_TOP + 300, SAFE_BOTTOM - 120 - blockHeight)

  const items = [item(1.3, 0.75, 'wipe', nationalRule(PAD, y))]
  y += 70
  const eyebrowY = y
  items.push(
    item(1.5, 0.8, 'rise', (c) => {
      c.fillStyle = SKY
      c.font = `700 30px ${body}`
      tracked(c, labels.eyebrow, PAD, eyebrowY, 7)
    }),
  )
  y += 30

  const titleStart = 1.7
  items.push(
    ...headlineItems(
      lines,
      { family: display, size, color: (index) => (index === 0 ? ICE : SKY) },
      y + size * 0.9,
      titleStart,
    ),
  )
  y += lines.length * size * 0.9
  const next = titleStart + lines.length * 0.16 + 0.35

  y += 110
  items.push(...athleteItems(ctx, { body, name: data.athleteName, detail: labels.detail }, y, next))
  return { items, footerStart: next + 0.4 }
}

function drawItem(ctx, entry, time) {
  const p = phase(time, entry.start, entry.duration)
  if (p <= 0) return
  ctx.save()
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  if (p >= 1) {
    entry.draw(ctx, 1)
  } else if (entry.effect === 'wipe') {
    entry.draw(ctx, easeOutQuint(p))
  } else if (entry.effect === 'mask') {
    ctx.beginPath()
    ctx.rect(0, entry.clipTop, WIDTH, entry.clipBottom - entry.clipTop)
    ctx.clip()
    ctx.globalAlpha = clamp01(p * 1.8)
    ctx.translate(0, (1 - easeOutQuint(p)) * entry.lift)
    entry.draw(ctx, 1)
  } else {
    ctx.globalAlpha = easeOutCubic(p)
    ctx.translate(0, (1 - easeOutQuint(p)) * 24)
    entry.draw(ctx, 1)
  }
  ctx.restore()
}

// ---- Reflejo -----------------------------------------------------------------
//
// Cierre del video: con el cartel ya armado, una franja de luz cruza el titular
// una sola vez, recortada a la forma de las letras (como luz sobre metal). Es
// dorado claro y no blanco: sobre las letras hielo un reflejo blanco no se ve.
// Termina mucho antes de `settle`: la imagen fija y el último cuadro no lo
// llevan.

const SHEEN = Object.freeze({ start: 3.7, duration: 1.35, width: 230 })

/** Máscara con la forma del titular (una vez por escena). */
function buildSheen(items) {
  const lines = items.filter((entry) => entry.headline)
  if (!lines.length) return null
  const top = Math.floor(Math.min(...lines.map((entry) => entry.clipTop)))
  const bottom = Math.ceil(Math.max(...lines.map((entry) => entry.clipBottom)))
  const height = bottom - top
  const mask = makeCanvas(WIDTH, height)
  const mctx = mask.getContext('2d')
  if (!mctx) return null
  mctx.translate(0, -top)
  mctx.textAlign = 'left'
  mctx.textBaseline = 'alphabetic'
  for (const entry of lines) entry.draw(mctx, 1)
  return { mask, top, height, layer: makeCanvas(WIDTH, height) }
}

function drawSheen(ctx, scene, time) {
  const sheen = scene.sheen
  if (!sheen || time == null) return
  const p = (time - SHEEN.start) / SHEEN.duration
  if (p <= 0 || p >= 1) return
  const lctx = sheen.layer.getContext('2d')
  if (!lctx) return

  // La franja va inclinada: avanza en x y baja un poco en y, como un brillo
  // que recorre el bloque en diagonal.
  const travel = easeInOutSine(p)
  const half = SHEEN.width
  const center = -half * 2 + travel * (WIDTH + half * 4)
  const tilt = sheen.height * 0.42
  const gradient = lctx.createLinearGradient(center - half, 0, center + half, tilt)
  gradient.addColorStop(0, 'rgba(255, 236, 170, 0)')
  gradient.addColorStop(0.42, 'rgba(255, 228, 140, 0.32)')
  gradient.addColorStop(0.5, 'rgba(255, 246, 214, 0.92)')
  gradient.addColorStop(0.58, 'rgba(255, 228, 140, 0.32)')
  gradient.addColorStop(1, 'rgba(255, 236, 170, 0)')

  lctx.globalCompositeOperation = 'source-over'
  lctx.clearRect(0, 0, WIDTH, sheen.height)
  lctx.fillStyle = gradient
  lctx.fillRect(0, 0, WIDTH, sheen.height)
  lctx.globalCompositeOperation = 'destination-in'
  lctx.drawImage(sheen.mask, 0, 0)

  ctx.save()
  // Entra y sale con suavidad: ni el primer ni el último cuadro del cruce
  // tienen un corte.
  ctx.globalAlpha = Math.sin(Math.PI * p)
  ctx.drawImage(sheen.layer, 0, sheen.top)
  ctx.restore()
}

// ---- Escena ------------------------------------------------------------------

/**
 * Prepara una vez todo lo que no cambia entre cuadros: fuentes, foto, fondo,
 * halo, granos y la maqueta del cartel.
 *
 * @param {object} data
 * @param {'event' | 'plu'} data.kind
 * @param {string} data.athleteName
 * @param {string | null} [data.photoDataUrl]  foto ya inlineada (data: URL)
 * @param {{ title: string, dateLine?: string, place?: string, detail?: string }} [data.event]
 * @param {object} data.labels  textos ya traducidos
 */
export async function prepareStoryScene(data) {
  const display = readToken('--font-headline', "'Barlow Condensed', 'Arial Narrow', sans-serif")
  const body = readToken('--font-family', "'Poppins', system-ui, sans-serif")
  const fonts = { display, body }
  const palette = {
    obsidian: readToken('--plu-obsidian', '#05070a'),
    midnight: readToken('--plu-midnight', '#101e30'),
    atlantic: readToken('--plu-atlantic', '#102c49'),
  }

  const [photo, logo] = await Promise.all([
    data.photoDataUrl ? loadImage(data.photoDataUrl).catch(() => null) : null,
    // Sin emblema queda la marca en texto.
    loadImage(BRAND.logoArgentinaUrl).catch(() => null),
    ensureFonts(display, body),
  ])

  const base = makeCanvas()
  const bctx = base.getContext('2d')
  if (!bctx) throw new Error('canvas_unavailable')
  drawBackground(bctx, palette)
  if (photo) drawPortrait(bctx, photo, palette)

  const seed = `${data.kind}:${data.athleteName}`
  const chalk = buildChalk(seeded(seed), seeded(`${seed}:motion`), { dense: !photo })

  // La maqueta se mide en un lienzo aparte con las fuentes ya cargadas.
  const measure = makeCanvas(8, 8).getContext('2d')
  const piece =
    data.kind === 'result' && data.result?.title
      ? resultItems(measure, data, fonts)
      : (data.kind === 'event' || data.kind === 'ticket') && data.event?.title
        ? eventItems(measure, data, fonts)
        : pluItems(measure, data, fonts)
  const items = [
    ...headerItems({ body, labels: data.labels, logo }),
    ...piece.items,
    ...footerItems({ body, labels: data.labels }, piece.footerStart),
  ]

  return { palette, base, chalk, sprites: buildSprites(), items, sheen: buildSheen(items) }
}

/**
 * Dibuja la escena en `time` segundos de la línea de tiempo. Con `time`
 * `null` (o pasado `settle`) es la pieza quieta, idéntica al PNG.
 */
export function drawStoryFrame(ctx, scene, time = null) {
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.fillStyle = scene.palette.obsidian
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  const zoom = 1 + (CAMERA.from - 1) * (1 - easeOutCubic(phase(time, 0, SCENE.settle)))
  if (zoom !== 1) {
    ctx.translate(WIDTH / 2, CAMERA.originY)
    ctx.scale(zoom, zoom)
    ctx.translate(-WIDTH / 2, -CAMERA.originY)
  }
  ctx.save()
  ctx.globalAlpha = easeOutCubic(phase(time, 0, 1.2))
  ctx.drawImage(scene.base, 0, 0)
  ctx.restore()

  drawChalk(ctx, scene, time)
  for (const entry of scene.items) drawItem(ctx, entry, time)
  drawSheen(ctx, scene, time)
  ctx.restore()
}

/** @returns {Promise<Blob>} el PNG 1080×1920 de la pieza quieta. */
export async function renderStoryCard(data) {
  const scene = await prepareStoryScene(data)
  const canvas = makeCanvas()
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas_unavailable')
  drawStoryFrame(ctx, scene, null)

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('story_card_failed'))),
      'image/png',
    )
  })
}

export function storyCardFilename(kind, athleteName = '', eventSlug = '') {
  const safe = (value) =>
    String(value)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32)
  const subject =
    kind === 'event'
      ? safe(eventSlug)
      : kind === 'ticket'
        ? `entrada-${safe(eventSlug)}`
        : kind === 'result'
          ? `resultado-${safe(eventSlug)}`
          : 'atleta'
  const parts = ['plu-arg', 'historia', subject, safe(athleteName)]
  return `${parts.filter(Boolean).join('-')}.png`
}

/**
 * Fecha de la pieza: "12–13 dic 2026" si el meet dura dos días del mismo mes,
 * "12 dic 2026" si es uno. Sin fecha cargada, nada (no se inventa).
 */
export function formatStoryDateRange(startsAt, endsAt, locale = 'es') {
  const parse = (value) => {
    if (!value) return null
    const text = String(value)
    const date = new Date(text.includes('T') ? text : `${text}T12:00:00`)
    return Number.isNaN(date.getTime()) ? null : date
  }
  const start = parse(startsAt)
  if (!start) return ''
  const end = parse(endsAt)
  const tag = locale === 'en' ? 'en-US' : 'es-AR'
  const zone = 'America/Argentina/Buenos_Aires'
  const day = (date) => new Intl.DateTimeFormat(tag, { day: 'numeric', timeZone: zone }).format(date)
  const month = (date) =>
    new Intl.DateTimeFormat(tag, { month: 'short', timeZone: zone }).format(date).replace('.', '')
  const year = (date) => new Intl.DateTimeFormat(tag, { year: 'numeric', timeZone: zone }).format(date)
  const sameDay = !end || day(end) === day(start) && month(end) === month(start)
  if (sameDay) return `${day(start)} ${month(start)} ${year(start)}`
  if (month(end) === month(start)) return `${day(start)}–${day(end)} ${month(start)} ${year(start)}`
  return `${day(start)} ${month(start)} – ${day(end)} ${month(end)} ${year(end)}`
}
