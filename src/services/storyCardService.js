import { BRAND } from '../lib/brand.js'
import { resolveEventLogo } from '../lib/eventMark.js'

/**
 * Piezas para historias de Instagram (1080×1920) — PLU ARG
 *
 * Los diseños son públicos y por eso SIN QR ni número de socio (regla
 * "el QR identifica, no habilita": el QR de ingreso no va a redes):
 *
 * - `event`:  "Compito en {evento}" con fecha, sede, división y categoría reales
 *   de la inscripción.
 * - `ticket`: "Tengo mi entrada", con fecha y sede.
 * - `result`: "Resultado oficial", con la planilla del torneo.
 * - `plu`:    "Soy atleta PLU Argentina", solo con la afiliación vigente.
 *
 * Lenguaje: una invitación de gala. Obsidiana, un haz de luz cenital (el foco
 * sobre la tarima) con polvo de magnesio flotando en él, composición centrada
 * con mucho aire, filetes de un píxel, un marco perimetral y titulares en
 * Barlow. El oro es solo acento (un podio, alguna mota de luz). Si hay foto de
 * perfil entra en B/N con un viraje atlántico en la mitad superior.
 *
 * Canvas 2D y no html2canvas: el PNG no depende del tema ni del DOM, y la
 * vista previa del modal es el mismo PNG (lo que ves es lo que subís).
 * Las zonas que tapa Instagram (arriba ~200px, abajo ~270px) quedan libres
 * de texto.
 *
 * Imagen y video son la MISMA escena (`prepareStoryScene` + `drawStoryFrame`):
 * el PNG es el último cuadro del video. Así nunca pueden decir cosas distintas.
 */

const WIDTH = 1080
const HEIGHT = 1920
const CX = WIDTH / 2
// Base del pie. Las historias de Instagram tapan los últimos ~270 px con la
// barra de "Enviar mensaje": el pie queda por encima.
const SAFE_BOTTOM = HEIGHT - 320
// Zona del cartel: debajo del encabezado y por encima del pie. El bloque se
// centra en ella.
const BLOCK_TOP = 460
const BLOCK_BOTTOM = SAFE_BOTTOM - 110
const TEXT_WIDTH = 880
// Titular en Barlow 500: firme pero sin el peso de un afiche deportivo.
const HEADLINE_WEIGHT = 500
// Marco perimetral de un píxel.
const FRAME_INSET = 44

const SKY = '#75bfea'
const ICE = '#f5faff'
const GOLD = '#ffd23f'
const MUTED = 'rgba(245, 250, 255, 0.62)'
const HAIRLINE = 'rgba(245, 250, 255, 0.22)'
const TINTS = [ICE, SKY, GOLD]
const TINT_ICE = 0
const TINT_SKY = 1
const TINT_GOLD = 2

export const STORY_SIZE = Object.freeze({ width: WIDTH, height: HEIGHT })

/**
 * Línea de tiempo del video, en segundos:
 *
 *   0.0 – 1.3  apertura: se enciende el foco, el marco se dibuja desde arriba
 *              y el sello (escudo PLU y, si el torneo tiene, el suyo) se
 *              enciende en el centro con un anillo de luz y un reflejo.
 *   1.3 – 2.2  el sello y la marca suben juntos al encabezado.
 *   1.7 – 4.6  el cartel se arma, de arriba hacia abajo.
 *   4.6 – 7.0  el cartel queda armado; el polvo sigue flotando en la luz
 *              hasta el final y la cámara se termina de asentar.
 *
 * El PNG es el último cuadro (`STORY_STILL_TIME`): la imagen fija es
 * exactamente lo que se ve al terminar el video.
 */
export const STORY_TIMELINE = Object.freeze({ fps: 30, duration: 7 })

/** Segundo del último cuadro del video; la imagen fija es ese cuadro. */
export const STORY_STILL_TIME =
  (Math.round(STORY_TIMELINE.fps * STORY_TIMELINE.duration) - 1) / STORY_TIMELINE.fps

// Cámara: el plano arranca apenas más cerca y se acerca a su lugar durante todo
// el video, para que ningún tramo quede muerto. Llega a 1 en el último cuadro.
const CAMERA = Object.freeze({ from: 1.035, originY: HEIGHT * 0.46 })

const INTRO = Object.freeze({
  // El sello sube al encabezado.
  flight: { start: 1.3, duration: 0.95 },
  // Reflejo que cruza los escudos ya encendidos, antes de subir.
  glint: { start: 0.66, duration: 0.66, band: 130 },
})

// Reflejo sobre el titular, una vez armado, y otro breve sobre los escudos del
// encabezado mientras el cartel está quieto: la pieza no tiene tramos muertos.
const SHEEN = Object.freeze({ start: 3.05, duration: 1.3, band: 230 })
const HEADER_GLINT = Object.freeze({ start: 5.1, duration: 0.8, band: 60 })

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
    document.fonts.load(`500 200px ${display}`),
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

const TAU = Math.PI * 2
const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value)
const lerp = (a, b, p) => a + (b - a) * p
const easeOutCubic = (p) => 1 - (1 - p) ** 3
const easeOutQuint = (p) => 1 - (1 - p) ** 5
const easeInOutCubic = (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2)
const easeInOutSine = (p) => -(Math.cos(Math.PI * p) - 1) / 2

/** Avance 0..1 de un tramo. */
function phase(time, start, duration) {
  return clamp01((time - start) / duration)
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

/**
 * Texto centrado con espaciado: el lienzo suma el espaciado también después
 * de la última letra, así que se corre medio espaciado para que quede al medio.
 */
function trackedCenter(ctx, text, x, y, spacing) {
  ctx.textAlign = 'center'
  tracked(ctx, text, x + ('letterSpacing' in ctx ? spacing / 2 : 0), y, spacing)
}

/** Ancho de un texto con espaciado (sin el espaciado sobrante del final). */
function trackedWidth(ctx, text, spacing) {
  return ctx.measureText(text).width + ('letterSpacing' in ctx ? spacing * Math.max(0, [...text].length - 1) : 0)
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

/**
 * Titular display: el tamaño más grande que entra en `maxLines` sin cortar
 * palabras y sin pasarse de `maxHeight` (el bloque no puede invadir el pie).
 */
function fitHeadline(ctx, text, { family, maxSize, minSize, maxWidth, maxLines, maxHeight = Infinity }) {
  let size = maxSize
  let lines = []
  while (size >= minSize) {
    ctx.font = `${HEADLINE_WEIGHT} ${size}px ${family}`
    lines = wrapWords(ctx, text, maxWidth)
    if (
      lines.length <= maxLines &&
      lines.length * size * 0.9 <= maxHeight &&
      lines.every((line) => ctx.measureText(line).width <= maxWidth)
    ) {
      return { size, lines }
    }
    size -= 6
  }
  ctx.font = `${HEADLINE_WEIGHT} ${minSize}px ${family}`
  return { size: minSize, lines: wrapWords(ctx, text, maxWidth) }
}

/** El tamaño (hasta `size`) con el que una línea entra en `maxWidth`. */
function fitSize(ctx, text, { weight, family, size, minSize, maxWidth, spacing = 0 }) {
  let current = size
  ctx.font = `${weight} ${current}px ${family}`
  while (current > minSize && trackedWidth(ctx, text, spacing) > maxWidth) {
    current -= 2
    ctx.font = `${weight} ${current}px ${family}`
  }
  return current
}

/**
 * "Pitbull Classic 2026" → nombre y año por separado: el año va en su propia
 * línea chica entre filetes, como en una invitación. Sin año al final, nada.
 */
function splitYear(title) {
  const text = String(title ?? '').trim()
  const match = /^(.*\S)\s+((?:19|20)\d{2})$/.exec(text)
  return match ? { name: match[1], year: match[2] } : { name: text, year: '' }
}

// ---- Fondo -------------------------------------------------------------------

function drawBackground(ctx, { obsidian, atlantic, midnight }) {
  ctx.fillStyle = obsidian
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  // Penumbra azul que baja desde el foco.
  const glow = ctx.createRadialGradient(CX, -120, 40, CX, -120, HEIGHT * 0.95)
  glow.addColorStop(0, atlantic)
  glow.addColorStop(0.45, midnight)
  glow.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
}

/** Viñeta fija: las esquinas caen a negro y la mirada va al centro. */
function drawVignette(ctx) {
  ctx.save()
  ctx.translate(CX, HEIGHT / 2)
  ctx.scale(1, HEIGHT / WIDTH)
  const shade = ctx.createRadialGradient(0, 0, WIDTH * 0.32, 0, 0, WIDTH * 0.78)
  shade.addColorStop(0, 'rgba(5, 7, 10, 0)')
  shade.addColorStop(1, 'rgba(5, 7, 10, 0.72)')
  ctx.fillStyle = shade
  ctx.fillRect(-WIDTH, -WIDTH, WIDTH * 2, WIDTH * 2)
  ctx.restore()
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
  ctx.globalAlpha = 0.7
  ctx.drawImage(layer, 0, 0)
  ctx.restore()

  const fade = ctx.createLinearGradient(0, areaH * 0.38, 0, areaH)
  fade.addColorStop(0, 'rgba(5, 7, 10, 0)')
  fade.addColorStop(1, obsidian)
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, WIDTH, areaH)
  const top = ctx.createLinearGradient(0, 0, 0, 420)
  top.addColorStop(0, 'rgba(5, 7, 10, 0.78)')
  top.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = top
  ctx.fillRect(0, 0, WIDTH, 420)
}

// ---- Haz de luz ----------------------------------------------------------------
//
// Un foco cenital sobre el centro, como el de la tarima: un cono de luz muy
// tenue que se abre hacia abajo con rayos apenas marcados, una fuente arriba y
// el reflejo en el piso. Se calcula una vez por píxel, en coma flotante y con
// un tramado de ±½ nivel: con gradientes superpuestos de 8 bits la luz tan
// tenue salía a escalones (bandas) en la pantalla y en el video.

const BEAM_TOP = -90
const BEAM_COLOR = [140, 200, 236]

/** Medio ancho del cono a la altura `y`. */
const beamHalf = (y) => lerp(150, 620, clamp01((y - BEAM_TOP) / (HEIGHT - BEAM_TOP)))

/** Cuánta luz del foco hay en (x, y): 1 en el eje, 0 afuera. */
function beamAt(x, y) {
  const d = Math.abs(x - CX) / beamHalf(y)
  if (d >= 1) return 0
  const across = (1 - d * d) ** 1.4
  return across * (1 - 0.5 * clamp01(y / HEIGHT))
}

function buildBeam(random) {
  const beam = makeCanvas()
  const ctx = beam.getContext('2d')
  const image = ctx.createImageData(WIDTH, HEIGHT)
  const px = image.data

  // Perfil transversal del cono con sus rayos, en una tabla: `u` va de -1
  // (borde izquierdo) a 1 (borde derecho) y es constante a lo largo de cada
  // rayo, porque el cono se abre en línea recta.
  const steps = 2048
  const profile = new Float32Array(steps + 1)
  const rays = [0, 1, 2].map(() => random() * TAU)
  for (let i = 0; i <= steps; i += 1) {
    const u = (i / steps) * 2 - 1
    const across = (1 - u * u) ** 1.4
    const streaks =
      1 + 0.09 * Math.sin(u * 23 + rays[0]) + 0.06 * Math.sin(u * 41 + rays[1]) + 0.05 * Math.sin(u * 67 + rays[2])
    profile[i] = across * streaks
  }

  const peak = 0.36
  for (let y = 0; y < HEIGHT; y += 1) {
    const half = beamHalf(y)
    const fall = peak * (1 - 0.55 * clamp01((y - BEAM_TOP) / (HEIGHT - BEAM_TOP)))
    const sourceDy = y - BEAM_TOP
    const floorDy = (y - (HEIGHT - 110)) / 128
    for (let x = 0; x < WIDTH; x += 1) {
      const u = (x - CX) / half
      let light = u > -1 && u < 1 ? profile[((u + 1) * 0.5 * steps) | 0] * fall : 0
      // La fuente, arriba.
      if (sourceDy < 460) {
        const d = Math.sqrt((x - CX) ** 2 + sourceDy * sourceDy) / 460
        if (d < 1) light += 0.24 * (1 - d) ** 2
      }
      // El reflejo en el piso, abajo (zona que tapa Instagram).
      if (floorDy > -1 && floorDy < 1) {
        const e = Math.sqrt(((x - CX) / 640) ** 2 + floorDy * floorDy)
        if (e < 1) light += 0.14 * (1 - e) ** 2
      }
      const index = (y * WIDTH + x) * 4
      px[index] = BEAM_COLOR[0] * light + random() - 0.5
      px[index + 1] = BEAM_COLOR[1] * light + random() - 0.5
      px[index + 2] = BEAM_COLOR[2] * light + random() - 0.5
      px[index + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  return beam
}

/**
 * Tramado del fondo: ±½ nivel por canal. Los degradés muy oscuros tienen pocos
 * niveles de 8 bits y sin esto se ven a escalones.
 */
function ditherCanvas(ctx, random) {
  const image = ctx.getImageData(0, 0, WIDTH, HEIGHT)
  const px = image.data
  for (let i = 0; i < px.length; i += 4) {
    px[i] += random() - 0.5 + (random() - 0.5)
    px[i + 1] += random() - 0.5 + (random() - 0.5)
    px[i + 2] += random() - 0.5 + (random() - 0.5)
  }
  ctx.putImageData(image, 0, 0)
}

// ---- Polvo en la luz -----------------------------------------------------------

/** Sprites de bokeh y motas de luz (el grano fino va al búfer de píxeles). */
function buildSprites() {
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
  return { bokeh }
}

/**
 * Magnesio suspendido en el haz: miles de motas finas que flotan y suben
 * despacio sin detenerse nunca, en tres planos. Se ven donde las toca la luz
 * (en el cono brillan, afuera casi desaparecen). Cada mota guarda su lugar al
 * empezar, su velocidad y su vaivén; su posición en cualquier segundo sale de
 * esos datos, así que cualquier cuadro (y la imagen fija, que es el último)
 * se dibuja igual cada vez.
 */
function buildDust(random, motion, { dense }) {
  const gauss = () => {
    const u = Math.max(random(), 1e-6)
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * random())
  }
  const span = HEIGHT + 80

  const count = dense ? 2800 : 2000
  const motes = []
  for (let i = 0; i < count; i += 1) {
    const far = random() < 0.45
    const tintRoll = random()
    // Concentradas en el haz, con algunas sueltas en todo el lienzo.
    const x = random() < 0.72 ? CX + gauss() * 250 : random() * WIDTH
    motes.push({
      x,
      y: random() * span,
      r: far ? 0.45 + random() * 0.55 : 0.6 + random() ** 2.6 * 1.7,
      tint: tintRoll > 0.992 ? TINT_GOLD : tintRoll > 0.36 ? TINT_ICE : TINT_SKY,
      alpha: (0.4 + random() * 0.6) * (far ? 0.55 : 1),
      depth: far ? DEPTH_FAR : DEPTH_MID,
      // Px por segundo: el plano de atrás sube más lento (paralaje).
      rise: far ? 7 + motion() * 12 : 13 + motion() * 24,
      sway: far ? 4 + motion() * 8 : 7 + motion() * 18,
      swayRate: 0.07 + motion() * 0.2,
      wave: motion() * TAU,
      // Un tercio titila: atrapa la luz y la suelta.
      twinkle: motion() < 0.33 ? 0.55 : 0,
      twinkleRate: 0.35 + motion() * 0.9,
    })
  }

  // Bokeh: pocas motas grandes y desenfocadas, cerca de la cámara y hacia los
  // costados, para dar profundidad sin tapar el cartel.
  const bokeh = Array.from({ length: dense ? 26 : 18 }, () => {
    const side = random() < 0.5 ? -1 : 1
    return {
      x: CX + side * (300 + random() * 280),
      y: random() * span,
      r: 12 + random() * 26,
      tint: random() < 0.7 ? TINT_SKY : TINT_ICE,
      alpha: 0.05 + random() * 0.09,
      rise: 18 + motion() * 26,
      sway: 10 + motion() * 24,
      swayRate: 0.05 + motion() * 0.12,
      wave: motion() * TAU,
    }
  })

  // Motas de luz: unas pocas que brillan de verdad y suben más rápido por el
  // eje del haz. Una de cada cuatro es oro (acento, nunca protagonista).
  const glints = Array.from({ length: 14 }, (_, index) => ({
    x: CX + gauss() * 170,
    y: random() * span,
    r: 3 + motion() * 3.5,
    tint: index % 4 === 1 ? TINT_GOLD : TINT_ICE,
    rise: 34 + motion() * 30,
    sway: 8 + motion() * 16,
    swayRate: 0.1 + motion() * 0.2,
    wave: motion() * TAU,
    pulse: 0.5 + motion() * 0.6,
  }))

  return { motes, bokeh, glints }
}

/** Posición de una partícula que sube y da la vuelta fuera de cuadro. */
function floatAt(particle, time) {
  const span = HEIGHT + 80
  let y = particle.y - particle.rise * time
  y -= Math.floor(y / span) * span
  return {
    x: particle.x + Math.sin(particle.wave + time * particle.swayRate * TAU) * particle.sway,
    y: y - 40 + Math.sin(particle.wave * 1.7 + time * particle.swayRate * 3.1) * particle.sway * 0.25,
  }
}

// ---- Grano en un búfer de píxeles ---------------------------------------------
//
// Las motas finas (casi todas miden menos de 2 px) no se dibujan con un
// `drawImage` cada una: se suman a mano en un búfer RGBA y el búfer entra al
// cuadro con un solo `drawImage` en modo `lighter`. Es la misma suma que hacía
// el lienzo (color × alfa × área del disco), pero sin miles de llamadas por
// cuadro. El bokeh y las motas de luz, pocos y grandes, siguen como sprites.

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
  if (x < -r - 1 || y < -r - 1 || x > WIDTH + r + 1 || y > HEIGHT + r + 1) return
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

// ---- Profundidad ---------------------------------------------------------------
//
// Tres planos: el de atrás (motas finas y lentas), el del medio (el haz y las
// motas nítidas) y el de adelante (bokeh). La cámara se acerca menos al de
// atrás y más al de adelante: paralaje real. En el último cuadro todos quedan
// a escala 1.

const DEPTH_FAR = 0
const DEPTH_MID = 1
const DEPTH_NEAR = 2
const DEPTHS = [{ zoom: 0.45 }, { zoom: 1.25 }, { zoom: 2.7 }]

/** Escala y desplazamiento de un plano; `travel` es 1 al empezar y 0 al final. */
function depthOf(depth, travel) {
  const scale = 1 + (CAMERA.from - 1) * DEPTHS[depth].zoom * travel
  // Bajarlo un 85 % de lo que crece hacia arriba: nunca deja un borde vacío.
  return { scale, shift: (scale - 1) * CAMERA.originY * 0.85 }
}

function applyDepth(ctx, { scale, shift }) {
  if (scale === 1) return
  ctx.translate(CX, CAMERA.originY + shift)
  ctx.scale(scale, scale)
  ctx.translate(-CX, -CAMERA.originY)
}

function placeX(x, { scale }) {
  return CX + (x - CX) * scale
}

function placeY(y, { scale, shift }) {
  return CAMERA.originY + shift + (y - CAMERA.originY) * scale
}

function drawSprite(ctx, sprites, tint, x, y, r, alpha) {
  if (alpha <= 0.002) return
  ctx.globalAlpha = Math.min(1, alpha)
  ctx.drawImage(sprites.bokeh[tint], x - r, y - r, r * 2, r * 2)
}

/** El foco se enciende en la apertura y después respira apenas. */
function beamLevel(time) {
  const on = easeOutCubic(phase(time, 0.05, 1.2))
  return (0.5 + 0.5 * on) * (1 + 0.06 * Math.sin(time * 1.3))
}

function drawLight(ctx, scene, time, travel) {
  const { dust, sprites } = scene
  const level = beamLevel(time)
  const buffer = grainBuffer(scene)
  const planes = DEPTHS.map((_, depth) => depthOf(depth, travel))

  ctx.save()
  ctx.globalCompositeOperation = 'lighter'

  ctx.save()
  applyDepth(ctx, planes[DEPTH_MID])
  ctx.globalAlpha = Math.min(1, level)
  ctx.drawImage(scene.beam, 0, 0)
  ctx.restore()

  for (const mote of dust.motes) {
    const plane = planes[mote.depth]
    const at = floatAt(mote, time)
    const x = placeX(at.x, plane)
    const y = placeY(at.y, plane)
    // Brilla donde la toca la luz.
    let alpha = mote.alpha * level * (0.05 + 0.95 * beamAt(at.x, at.y))
    if (mote.twinkle) alpha *= 1 + mote.twinkle * Math.sin(mote.wave + time * mote.twinkleRate * TAU)
    splat(buffer, x, y, mote.r * plane.scale, mote.tint, alpha)
  }
  flushGrainBuffer(buffer, ctx)

  for (const glint of dust.glints) {
    const at = floatAt(glint, time)
    const light = 0.25 + 0.75 * beamAt(at.x, at.y)
    const pulse = 0.55 + 0.45 * Math.sin(glint.wave + time * glint.pulse * TAU)
    const x = placeX(at.x, planes[DEPTH_MID])
    const y = placeY(at.y, planes[DEPTH_MID])
    // Núcleo y halo: la mota y su resplandor.
    drawSprite(ctx, sprites, glint.tint, x, y, glint.r * 5, 0.16 * light * pulse * level)
    drawSprite(ctx, sprites, glint.tint, x, y, glint.r, 0.9 * light * pulse * level)
  }

  const near = planes[DEPTH_NEAR]
  for (const blur of dust.bokeh) {
    const at = floatAt(blur, time)
    drawSprite(ctx, sprites, blur.tint, placeX(at.x, near), placeY(at.y, near), blur.r * near.scale, blur.alpha * level)
  }
  ctx.restore()
}

// ---- Marco -----------------------------------------------------------------------

/** Filete perimetral que se dibuja desde arriba al centro hacia los dos lados. */
function drawFrame(ctx, time) {
  const p = easeInOutCubic(phase(time, 0.15, 1.5))
  if (p <= 0) return
  const right = WIDTH - FRAME_INSET
  const top = FRAME_INSET
  const bottom = HEIGHT - FRAME_INSET
  // Medio perímetro: desde arriba al centro hasta abajo al centro.
  const half = (right - CX) + (bottom - top) + (right - CX)
  ctx.save()
  ctx.strokeStyle = 'rgba(245, 250, 255, 0.16)'
  ctx.lineWidth = 1.5
  for (const side of [1, -1]) {
    ctx.save()
    if (side === -1) {
      ctx.translate(WIDTH, 0)
      ctx.scale(-1, 1)
    }
    ctx.beginPath()
    ctx.moveTo(CX, top)
    ctx.lineTo(right, top)
    ctx.lineTo(right, bottom)
    ctx.lineTo(CX, bottom)
    ctx.setLineDash([half * p, half])
    ctx.stroke()
    ctx.restore()
  }
  ctx.restore()
}

// ---- Sello (apertura) -----------------------------------------------------------
//
// El video abre con los escudos grandes en el centro: el de PLU y, en las
// piezas de un torneo con logo propio (Pitbull Classic), el del torneo a su
// lado con un filete entre los dos, y la marca en texto debajo. Se encienden
// con un anillo de luz que los rodea, los cruza un reflejo y suben juntos
// (escudos y marca) al encabezado, donde quedan para el resto del video y
// para la imagen fija.

const HEADER = Object.freeze({ size: 96, gap: 64, y: 214, wordY: 362, wordSize: 20 })
const INTRO_WORD = Object.freeze({ size: 28, spacing: 10, leading: 44 })

function lockupLayout({ logo, eventLogo }) {
  const marks = [logo, eventLogo].filter(Boolean)
  const row = (size, gap, y) => {
    const total = marks.length * size + (marks.length - 1) * gap
    return marks.map((_, index) => ({ x: CX - total / 2 + index * (size + gap), y, size }))
  }
  const big = marks.length > 1 ? 230 : 280
  const centerY = 780
  return {
    marks,
    big,
    centerY,
    header: row(HEADER.size, HEADER.gap, HEADER.y),
    intro: row(big, 100, centerY - big / 2),
    divider: marks.length > 1,
    lineY: centerY + big / 2 + 64,
  }
}

function drawMark(ctx, image, x, y, size, isPlu) {
  if (isPlu) ctx.drawImage(image, x, y, size, size)
  else drawContained(ctx, image, x, y, size)
}

/** Los escudos en una posición dada, sin efectos (también arma las máscaras). */
function drawMarksAt(ctx, lockup, boxes) {
  ctx.imageSmoothingQuality = 'high'
  boxes.forEach((box, index) => drawMark(ctx, lockup.marks[index], box.x, box.y, box.size, lockup.hasPlu && index === 0))
}

function drawLockup(ctx, scene, time) {
  const { lockup, fonts, labels } = scene
  const flight = easeInOutCubic(phase(time, INTRO.flight.start, INTRO.flight.duration))
  const introFade = 1 - phase(time, INTRO.flight.start - 0.05, 0.4)

  // Halo detrás del sello mientras está en el centro.
  if (introFade > 0 && lockup.marks.length) {
    const bloom = easeOutCubic(phase(time, 0, 0.8)) * introFade
    const r = lockup.big * 1.9
    const glow = ctx.createRadialGradient(CX, lockup.centerY, 0, CX, lockup.centerY, r)
    glow.addColorStop(0, 'rgba(117, 191, 234, 0.2)')
    glow.addColorStop(0.5, 'rgba(117, 191, 234, 0.05)')
    glow.addColorStop(1, 'rgba(117, 191, 234, 0)')
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = bloom
    ctx.fillStyle = glow
    ctx.fillRect(CX - r, lockup.centerY - r, r * 2, r * 2)
    ctx.restore()
  }

  const boxes = lockup.intro.map((from, index) => {
    const to = lockup.header[index]
    // Se encienden: de 75 % a pleno y de 93 % a su tamaño, uno tras otro.
    const lit = easeOutCubic(phase(time, index * 0.1, 0.7))
    const grow = 0.93 + 0.07 * lit
    const size = lerp(from.size * grow, to.size, flight)
    const cx = lerp(from.x + from.size / 2, to.x + to.size / 2, flight)
    const cy = lerp(from.y + from.size / 2, to.y + to.size / 2, flight)
    return { x: cx - size / 2, y: cy - size / 2, size, alpha: 0.75 + 0.25 * lit, cx, cy }
  })

  if (introFade > 0) {
    // Anillo de luz alrededor de cada escudo: se dibuja una vuelta con una
    // cabeza brillante y se apaga cuando el sello empieza a subir.
    boxes.forEach((box, index) => {
      const p = easeInOutCubic(phase(time, 0.12 + index * 0.12, 0.95))
      if (p <= 0) return
      const radius = box.size / 2 + box.size * 0.07
      const start = -Math.PI / 2
      const end = start + p * TAU
      ctx.save()
      ctx.globalAlpha = 0.45 * introFade
      ctx.strokeStyle = ICE
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(box.cx, box.cy, radius, start, end)
      ctx.stroke()
      if (p < 1) {
        ctx.globalCompositeOperation = 'lighter'
        drawSprite(ctx, scene.sprites, TINT_ICE, box.cx + Math.cos(end) * radius, box.cy + Math.sin(end) * radius, 22, 0.95 * introFade)
      }
      ctx.restore()
    })

    // Filete que se abre desde el centro debajo del sello, como un horizonte.
    const open = easeOutQuint(phase(time, 0.35, 1))
    if (open > 0) {
      const half = 280 * open
      const line = ctx.createLinearGradient(CX - half, 0, CX + half, 0)
      line.addColorStop(0, 'rgba(245, 250, 255, 0)')
      line.addColorStop(0.5, 'rgba(245, 250, 255, 0.6)')
      line.addColorStop(1, 'rgba(245, 250, 255, 0)')
      ctx.save()
      ctx.globalAlpha = introFade
      ctx.fillStyle = line
      ctx.fillRect(CX - half, lockup.lineY, half * 2, 1.5)
      ctx.restore()
    }
  }

  // La marca en texto: aparece debajo del filete y sube con los escudos hasta
  // quedar chica debajo de ellos en el encabezado.
  const words = easeOutCubic(phase(time, 0.45, 0.6))
  if (words > 0) {
    const fromY = lockup.lineY + 62
    const scale = lerp(1, HEADER.wordSize / INTRO_WORD.size, flight)
    const y = lerp(fromY, HEADER.wordY, flight) + (1 - words) * 16
    ctx.save()
    ctx.globalAlpha = words
    ctx.translate(CX, y)
    ctx.scale(scale, scale)
    ctx.textBaseline = 'alphabetic'
    ctx.font = `700 ${INTRO_WORD.size}px ${fonts.body}`
    ctx.fillStyle = ICE
    trackedCenter(ctx, labels.brandTop, 0, 0, INTRO_WORD.spacing)
    ctx.fillStyle = SKY
    trackedCenter(ctx, labels.brandBottom, 0, INTRO_WORD.leading, INTRO_WORD.spacing)
    ctx.restore()
  }

  if (!lockup.marks.length) return

  // Filete entre los dos escudos (en el centro y en el encabezado).
  if (lockup.divider) {
    const [a, b] = boxes
    const x = (a.x + a.size + b.x) / 2
    const h = lerp(lockup.big * 0.56, HEADER.size * 0.5, flight)
    ctx.save()
    ctx.globalAlpha = Math.min(a.alpha, b.alpha)
    ctx.fillStyle = 'rgba(245, 250, 255, 0.3)'
    ctx.fillRect(x - 0.75, (a.cy + b.cy) / 2 - h / 2, 1.5, h)
    ctx.restore()
  }

  ctx.save()
  ctx.imageSmoothingQuality = 'high'
  boxes.forEach((box, index) => {
    ctx.globalAlpha = box.alpha
    drawMark(ctx, lockup.marks[index], box.x, box.y, box.size, lockup.hasPlu && index === 0)
  })
  ctx.restore()

  if (flight === 0) drawSweep(ctx, lockup.introSweep, phase(time, INTRO.glint.start, INTRO.glint.duration), INTRO.glint.band)
  if (flight === 1) drawSweep(ctx, lockup.headerSweep, phase(time, HEADER_GLINT.start, HEADER_GLINT.duration), HEADER_GLINT.band)
}

/** Imagen centrada dentro de un cuadrado, sin deformarla. */
function drawContained(ctx, image, x, y, size) {
  const w = image.naturalWidth || image.width
  const h = image.naturalHeight || image.height
  if (!w || !h) return
  const scale = size / Math.max(w, h)
  const dw = w * scale
  const dh = h * scale
  ctx.drawImage(image, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh)
}

// ---- Cartel ------------------------------------------------------------------
//
// El cartel es una pila centrada de bloques (rótulo, titular, año, filete,
// datos, nombre). Cada pieza de texto es un ítem con su entrada:
//   rise: sube 24px y aparece · mask: sale de abajo de su propia línea
//   wipe: el filete se abre desde el centro.
// En el último cuadro (la imagen fija) todos están completos.

function item(start, duration, effect, draw, extra = {}) {
  return { start, duration, effect, draw, ...extra }
}

/** Arma la pila centrada en la zona del cartel; cada bloque decide sus ítems. */
function stack(blocks, start) {
  const total = blocks.reduce((sum, block) => sum + block.height, 0)
  let y = Math.max(BLOCK_TOP, (BLOCK_TOP + BLOCK_BOTTOM - total) / 2)
  const clock = { t: start }
  const items = []
  for (const block of blocks) {
    items.push(...block.build(y, clock))
    y += block.height
  }
  return { items, end: clock.t }
}

const spacer = (height) => ({ height, build: () => [] })

/**
 * Rótulo en mayúscula espaciada: entra con el espaciado abierto y se cierra
 * hasta su medida, como una marca que se asienta.
 */
function eyebrowBlock(text, { body }) {
  return {
    height: 74,
    build: (y, clock) => {
      const start = clock.t
      clock.t += 0.14
      return [
        item(start, 1, 'rise', (c, p = 1) => {
          c.fillStyle = SKY
          c.font = `600 24px ${body}`
          trackedCenter(c, text, CX, y + 24, 9 + (1 - easeOutCubic(p)) * 10)
        }),
      ]
    },
  }
}

/** Titular centrado; cada línea sale de abajo de su propio renglón. */
function headlineBlock(fit, { family, color }) {
  const { size, lines } = fit
  return {
    height: lines.length * size * 0.9 + 8,
    build: (y, clock) => {
      const start = clock.t
      clock.t += lines.length * 0.12 + 0.18
      return lines.map((line, index) => {
        const baseline = y + size * 0.8 + index * size * 0.9
        const lineColor = typeof color === 'function' ? color(index) : color
        return item(
          start + index * 0.12,
          1,
          'mask',
          (c) => {
            c.fillStyle = lineColor
            c.font = `${HEADLINE_WEIGHT} ${size}px ${family}`
            c.textAlign = 'center'
            c.fillText(line, CX, baseline)
          },
          {
            clipTop: baseline - size * 0.98,
            clipBottom: baseline + size * 0.14,
            lift: size * 0.9,
            headline: true,
          },
        )
      })
    },
  }
}

/** Línea chica entre dos filetes: "——  2026  ——" o "——  TEMPORADA 2026  ——". */
function flankedBlock(text, { body, color = ICE }) {
  return {
    height: 76,
    build: (y, clock) => {
      const start = clock.t
      clock.t += 0.16
      const baseline = y + 44
      return [
        item(start, 1, 'wipe', (c, p = 1) => {
          c.font = `600 28px ${body}`
          const half = trackedWidth(c, text, 10) / 2
          c.globalAlpha *= clamp01(p * 1.6)
          c.fillStyle = color
          trackedCenter(c, text, CX, baseline, 10)
          c.fillStyle = HAIRLINE
          const length = 96 * p
          c.fillRect(CX - half - 30 - length, baseline - 10, length, 1.5)
          c.fillRect(CX + half + 30, baseline - 10, length, 1.5)
        }),
      ]
    },
  }
}

/** Filete de un píxel con un rombo al centro; se abre desde el centro. */
function dividerBlock() {
  return {
    height: 96,
    build: (y, clock) => {
      const start = clock.t
      clock.t += 0.12
      const lineY = y + 48
      return [
        item(start, 1, 'wipe', (c, p = 1) => {
          const length = 190 * p
          c.fillStyle = HAIRLINE
          c.fillRect(CX - 16 - length, lineY, length, 1.5)
          c.fillRect(CX + 16, lineY, length, 1.5)
          const r = 5 * clamp01(p * 2)
          c.fillStyle = SKY
          c.beginPath()
          c.moveTo(CX, lineY + 0.75 - r)
          c.lineTo(CX + r, lineY + 0.75)
          c.lineTo(CX, lineY + 0.75 + r)
          c.lineTo(CX - r, lineY + 0.75)
          c.closePath()
          c.fill()
        }),
      ]
    },
  }
}

/** Una línea de texto centrada, achicada si no entra. */
function lineBlock(ctx, text, { height, offset, weight, family, size, minSize, color, spacing = 0, upper = false }) {
  if (!text) return spacer(0)
  const value = upper ? String(text).toUpperCase() : String(text)
  const fitted = fitSize(ctx, value, { weight, family, size, minSize, maxWidth: TEXT_WIDTH, spacing })
  return {
    height,
    build: (y, clock) => {
      const start = clock.t
      clock.t += 0.13
      return [
        item(start, 0.9, 'rise', (c) => {
          c.fillStyle = color
          c.font = `${weight} ${fitted}px ${family}`
          trackedCenter(c, value, CX, y + offset, spacing)
        }),
      ]
    },
  }
}

/** Nombre del atleta y su línea de datos (o solo el dato si no hay nombre). */
function athleteBlocks(ctx, { body }, name, detail) {
  return [
    lineBlock(ctx, name, { height: 70, offset: 52, weight: 600, family: body, size: 50, minSize: 34, color: ICE }),
    lineBlock(ctx, detail, {
      height: 44,
      offset: 30,
      weight: 600,
      family: body,
      size: 22,
      minSize: 16,
      color: MUTED,
      spacing: 4,
      upper: true,
    }),
  ]
}

// Tiempos del cartel (segundos del video): entra mientras el sello sube.
const BLOCK_START = 1.95

/** El titular más grande que entra en lo que deja el resto de la pila. */
function fitTitle(ctx, text, rest, { family, maxSize, minSize, maxLines }) {
  return fitHeadline(ctx, text.toUpperCase(), {
    family,
    maxSize,
    minSize,
    maxWidth: TEXT_WIDTH,
    maxLines,
    maxHeight: BLOCK_BOTTOM - BLOCK_TOP - rest - 8,
  })
}

const heightOf = (blocks) => blocks.reduce((sum, block) => sum + block.height, 0)

function eventItems(ctx, data, fonts) {
  const { display, body } = fonts
  const { labels, event } = data
  const { name, year } = splitYear(event.title)

  const after = [
    year ? flankedBlock(year, { body }) : dividerBlock(),
    spacer(18),
    lineBlock(ctx, event.dateLine, {
      height: 82,
      offset: 62,
      weight: 600,
      family: display,
      size: 66,
      minSize: 44,
      color: ICE,
      spacing: 4,
      upper: true,
    }),
    lineBlock(ctx, event.place, { height: 50, offset: 34, weight: 500, family: body, size: 28, minSize: 20, color: MUTED }),
    spacer(34),
    ...athleteBlocks(ctx, fonts, data.athleteName, event.detail),
  ]
  const eyebrow = eyebrowBlock(labels.eyebrow, fonts)
  const title = fitTitle(ctx, name, eyebrow.height + heightOf(after), {
    family: display,
    maxSize: 236,
    minSize: 120,
    maxLines: 3,
  })
  return stack([eyebrow, headlineBlock(title, { family: display, color: ICE }), ...after], BLOCK_START)
}

/**
 * "Resultado oficial": el torneo como titular, el puesto, los tres mejores
 * levantamientos en columnas y el total grande. Datos de la planilla oficial
 * tal cual (sin redondear ni inventar: un levantamiento sin dato no va).
 */
function resultItems(ctx, data, fonts) {
  const { display, body } = fonts
  const { labels, result } = data
  const { name, year } = splitYear(result.title)
  const lifts = (result.lifts ?? []).filter((lift) => lift.value).slice(0, 3)

  const liftsBlock = {
    height: lifts.length ? 150 : 0,
    build: (y, clock) => {
      const start = clock.t
      clock.t += 0.3
      const column = 300
      const first = CX - ((lifts.length - 1) * column) / 2
      return lifts.map((lift, index) => {
        const x = first + column * index
        return item(start + index * 0.1, 0.9, 'rise', (c) => {
          c.fillStyle = MUTED
          c.font = `600 20px ${body}`
          trackedCenter(c, lift.label.toUpperCase(), x, y + 32, 5)
          c.fillStyle = ICE
          c.font = `600 70px ${display}`
          c.textAlign = 'center'
          c.fillText(lift.value, x, y + 108)
          if (index > 0) {
            c.fillStyle = HAIRLINE
            c.fillRect(x - column / 2 - 0.75, y + 18, 1.5, 92)
          }
        })
      })
    },
  }

  const totalBlock = {
    height: 206,
    build: (y, clock) => {
      const start = clock.t
      clock.t += 0.22
      return [
        item(start, 1, 'rise', (c) => {
          c.fillStyle = MUTED
          c.font = `600 22px ${body}`
          trackedCenter(c, result.totalLabel.toUpperCase(), CX, y + 44, 8)
          // El oro es distinción: sólo un podio lleva el total dorado.
          c.fillStyle = result.podium ? GOLD : ICE
          c.font = `700 150px ${display}`
          c.textAlign = 'center'
          c.fillText(result.total, CX, y + 186)
        }),
      ]
    },
  }

  const after = [
    year ? flankedBlock(year, { body }) : dividerBlock(),
    spacer(18),
    lineBlock(ctx, result.placeLine, {
      height: 82,
      offset: 60,
      weight: 600,
      family: display,
      size: 64,
      minSize: 44,
      color: SKY,
      spacing: 4,
      upper: true,
    }),
    liftsBlock,
    totalBlock,
    spacer(26),
    ...athleteBlocks(ctx, fonts, data.athleteName, result.detail),
  ]
  const eyebrow = eyebrowBlock(labels.eyebrow, fonts)
  const title = fitTitle(ctx, name, eyebrow.height + heightOf(after), {
    family: display,
    maxSize: 180,
    minSize: 96,
    maxLines: 2,
  })
  return stack([eyebrow, headlineBlock(title, { family: display, color: ICE }), ...after], BLOCK_START)
}

function pluItems(ctx, data, fonts) {
  const { display } = fonts
  const { labels } = data

  const after = [
    labels.season ? flankedBlock(labels.season, { body: fonts.body }) : dividerBlock(),
    spacer(40),
    ...athleteBlocks(ctx, fonts, data.athleteName, labels.detail),
  ]
  const eyebrow = eyebrowBlock(labels.eyebrow, fonts)
  const maxHeight = BLOCK_BOTTOM - BLOCK_TOP - eyebrow.height - heightOf(after) - 8

  // Dos frases: "SOY ATLETA" en hielo y "PLU ARGENTINA" en celeste, mismo cuerpo.
  const top = labels.headlineTop.toUpperCase()
  const bottom = labels.headlineBottom.toUpperCase()
  // Primero las dos frases en una línea cada una (más sereno); si "PLU
  // Argentina" no entra ni a 130 px, se permite partirla en dos.
  const tryFit = (maxLines, from, to) => {
    for (let size = from; size >= to; size -= 6) {
      ctx.font = `${HEADLINE_WEIGHT} ${size}px ${display}`
      const lines = wrapWords(ctx, bottom, TEXT_WIDTH)
      const fits =
        ctx.measureText(top).width <= TEXT_WIDTH &&
        lines.length <= maxLines &&
        lines.every((line) => ctx.measureText(line).width <= TEXT_WIDTH) &&
        (1 + lines.length) * size * 0.9 <= maxHeight
      if (fits) return { size, lines }
    }
    return null
  }
  const { size, lines: bottomLines } = tryFit(1, 220, 130) ?? tryFit(2, 220, 110) ?? { size: 110, lines: [bottom] }
  const fit = { size, lines: [top, ...bottomLines] }
  return stack(
    [eyebrow, headlineBlock(fit, { family: display, color: (index) => (index === 0 ? ICE : SKY) }), ...after],
    BLOCK_START,
  )
}

function footerItems({ body, labels }, start) {
  const y = SAFE_BOTTOM
  return [
    item(start, 1, 'wipe', (ctx, p = 1) => {
      ctx.fillStyle = HAIRLINE
      const half = 60 * p
      ctx.fillRect(CX - half, y - 58, half * 2, 1.5)
    }),
    item(start + 0.15, 0.9, 'rise', (ctx) => {
      // "plu-arg.com  ·  @pluarg", centrado como una sola línea.
      ctx.font = `600 24px ${body}`
      const spacing = 3
      const gap = 44
      const left = trackedWidth(ctx, labels.footerLeft, spacing)
      const right = trackedWidth(ctx, labels.footerRight, spacing)
      const x = CX - (left + gap + right) / 2
      ctx.textAlign = 'left'
      ctx.fillStyle = ICE
      tracked(ctx, labels.footerLeft, x, y, spacing)
      ctx.fillStyle = MUTED
      ctx.beginPath()
      ctx.arc(x + left + gap / 2, y - 8, 2.5, 0, TAU)
      ctx.fill()
      ctx.fillStyle = SKY
      tracked(ctx, labels.footerRight, x + left + gap, y, spacing)
    }),
  ]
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
    entry.draw(ctx, p)
  }
  ctx.restore()
}

// ---- Reflejos ----------------------------------------------------------------
//
// Una franja de luz cruza una forma una sola vez, recortada a ella (como luz
// sobre metal): los escudos al encenderse, el titular una vez armado y los
// escudos del encabezado mientras el cartel está quieto. Es dorado claro y no
// blanco: sobre las letras hielo un reflejo blanco no se ve. Ninguno llega al
// último cuadro: la imagen fija no los lleva.

/** Máscara con la forma que dibuja `drawShape` dentro del recuadro (una vez por escena). */
function buildSweep(drawShape, { x, y, width, height }) {
  const left = Math.max(0, Math.floor(x))
  const top = Math.max(0, Math.floor(y))
  const w = Math.min(WIDTH, Math.ceil(x + width)) - left
  const h = Math.min(HEIGHT, Math.ceil(y + height)) - top
  if (w <= 0 || h <= 0) return null
  const mask = makeCanvas(w, h)
  const mctx = mask.getContext('2d')
  if (!mctx) return null
  mctx.translate(-left, -top)
  mctx.textAlign = 'left'
  mctx.textBaseline = 'alphabetic'
  drawShape(mctx)
  return { mask, x: left, y: top, width: w, height: h, layer: makeCanvas(w, h) }
}

function drawSweep(ctx, sweep, p, band) {
  if (!sweep || p <= 0 || p >= 1) return
  const lctx = sweep.layer.getContext('2d')
  if (!lctx) return

  // La franja va inclinada: avanza en x y baja un poco en y, como un brillo
  // que recorre el bloque en diagonal.
  const center = -band * 2 + easeInOutSine(p) * (sweep.width + band * 4)
  const tilt = sweep.height * 0.42
  const gradient = lctx.createLinearGradient(center - band, 0, center + band, tilt)
  gradient.addColorStop(0, 'rgba(255, 236, 170, 0)')
  gradient.addColorStop(0.42, 'rgba(255, 228, 140, 0.32)')
  gradient.addColorStop(0.5, 'rgba(255, 246, 214, 0.92)')
  gradient.addColorStop(0.58, 'rgba(255, 228, 140, 0.32)')
  gradient.addColorStop(1, 'rgba(255, 236, 170, 0)')

  lctx.globalCompositeOperation = 'source-over'
  lctx.clearRect(0, 0, sweep.width, sweep.height)
  lctx.fillStyle = gradient
  lctx.fillRect(0, 0, sweep.width, sweep.height)
  lctx.globalCompositeOperation = 'destination-in'
  lctx.drawImage(sweep.mask, 0, 0)

  ctx.save()
  // Entra y sale con suavidad: ni el primer ni el último cuadro del cruce
  // tienen un corte.
  ctx.globalAlpha = Math.sin(Math.PI * p)
  ctx.drawImage(sweep.layer, sweep.x, sweep.y)
  ctx.restore()
}

function headlineSweep(items) {
  const lines = items.filter((entry) => entry.headline)
  if (!lines.length) return null
  const top = Math.min(...lines.map((entry) => entry.clipTop))
  const bottom = Math.max(...lines.map((entry) => entry.clipBottom))
  return buildSweep((c) => lines.forEach((entry) => entry.draw(c, 1)), {
    x: 0,
    y: top,
    width: WIDTH,
    height: bottom - top,
  })
}

function marksSweep(lockup, boxes) {
  if (!boxes.length) return null
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.size))
  const bottom = Math.max(...boxes.map((box) => box.y + box.size))
  return buildSweep((c) => drawMarksAt(c, lockup, boxes), { x, y, width: right - x, height: bottom - y })
}

// ---- Escena ------------------------------------------------------------------

/**
 * Prepara una vez todo lo que no cambia entre cuadros: fuentes, foto, fondo,
 * haz, polvo, el sello y la maqueta del cartel.
 *
 * @param {object} data
 * @param {'event' | 'ticket' | 'result' | 'plu'} data.kind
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

  // Sólo logos del bundle: una URL de otro origen mancharía el lienzo y no
  // se podría exportar.
  const eventLogoSrc =
    data.kind === 'plu'
      ? null
      : resolveEventLogo({ slug: data.eventSlug, title: data.event?.title ?? data.result?.title })
  const [photo, logo, eventLogo] = await Promise.all([
    data.photoDataUrl ? loadImage(data.photoDataUrl).catch(() => null) : null,
    // Sin emblema queda la marca en texto.
    loadImage(BRAND.logoArgentinaUrl).catch(() => null),
    eventLogoSrc ? loadImage(eventLogoSrc).catch(() => null) : null,
    ensureFonts(display, body),
  ])

  const base = makeCanvas()
  const bctx = base.getContext('2d')
  if (!bctx) throw new Error('canvas_unavailable')
  drawBackground(bctx, palette)
  if (photo) drawPortrait(bctx, photo, palette)
  ditherCanvas(bctx, seeded('fondo'))

  const seed = `${data.kind}:${data.athleteName}`
  const dust = buildDust(seeded(seed), seeded(`${seed}:motion`), { dense: !photo })

  const lockup = { ...lockupLayout({ logo, eventLogo }), hasPlu: Boolean(logo) }
  lockup.introSweep = marksSweep(lockup, lockup.intro)
  lockup.headerSweep = marksSweep(lockup, lockup.header)

  // La maqueta se mide en un lienzo aparte con las fuentes ya cargadas.
  const measure = makeCanvas(8, 8).getContext('2d')
  const piece =
    data.kind === 'result' && data.result?.title
      ? resultItems(measure, data, fonts)
      : (data.kind === 'event' || data.kind === 'ticket') && data.event?.title
        ? eventItems(measure, data, fonts)
        : pluItems(measure, data, fonts)
  const items = [...piece.items, ...footerItems({ body, labels: data.labels }, piece.end + 0.2)]

  return {
    palette,
    fonts,
    labels: data.labels,
    base,
    beam: buildBeam(seeded('haz')),
    dust,
    lockup,
    sprites: buildSprites(),
    items,
    sheen: headlineSweep(items),
  }
}

/**
 * Dibuja la escena en `time` segundos del video. Sin `time` es la pieza
 * quieta: el último cuadro del video, idéntico al PNG.
 */
export function drawStoryFrame(ctx, scene, time = null) {
  const t = time == null ? STORY_STILL_TIME : Math.min(time, STORY_STILL_TIME)
  // 1 al empezar el video, 0 en el último cuadro; la cámara no se detiene antes.
  const travel = (1 - phase(t, 0, STORY_STILL_TIME)) ** 2
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.fillStyle = scene.palette.obsidian
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  ctx.save()
  applyDepth(ctx, depthOf(DEPTH_FAR, travel))
  ctx.drawImage(scene.base, 0, 0)
  ctx.restore()

  drawLight(ctx, scene, t, travel)
  drawVignette(ctx)

  // Apertura: todo un poco más oscuro mientras se enciende el sello; se abre a
  // medida que entra el cartel.
  const dim = 1 - easeInOutSine(phase(t, 0.3, 1.9))
  if (dim > 0) {
    ctx.globalAlpha = dim * 0.35
    ctx.fillStyle = scene.palette.obsidian
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
    ctx.globalAlpha = 1
  }

  drawFrame(ctx, t)

  ctx.save()
  applyDepth(ctx, { scale: 1 + (CAMERA.from - 1) * travel, shift: 0 })
  for (const entry of scene.items) drawItem(ctx, entry, t)
  drawSweep(ctx, scene.sheen, phase(t, SHEEN.start, SHEEN.duration), SHEEN.band)
  drawLockup(ctx, scene, t)
  ctx.restore()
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
