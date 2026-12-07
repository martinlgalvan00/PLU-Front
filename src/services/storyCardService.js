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
 */

const WIDTH = 1080
const HEIGHT = 1920
const PAD = 88
const SAFE_TOP = 200
const SAFE_BOTTOM = HEIGHT - 250

const SKY = '#75bfea'
const ICE = '#f5faff'
const GOLD = '#ffd23f'
const MUTED = 'rgba(245, 250, 255, 0.66)'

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

  const layer = document.createElement('canvas')
  layer.width = WIDTH
  layer.height = areaH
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

/**
 * Corriente de magnesio: un halo luminoso y miles de granos sobre una curva en
 * S por la derecha del lienzo (la columna de texto vive a la izquierda),
 * abiertos a medida que suben. Granos finos nítidos y pocos grandes
 * desenfocados.
 */
function drawChalk(ctx, random, { dense }) {
  const p0 = [WIDTH * 0.7, HEIGHT * 1.04]
  const p1 = [WIDTH * 1.02, HEIGHT * 0.7]
  const p2 = [WIDTH * 0.42, HEIGHT * 0.42]
  const p3 = [WIDTH * 0.9, HEIGHT * -0.04]
  const bezier = (t, i) => {
    const it = 1 - t
    return (
      it * it * it * p0[i] + 3 * it * it * t * p1[i] + 3 * it * t * t * p2[i] + t * t * t * p3[i]
    )
  }
  const gauss = () => {
    const u = Math.max(random(), 1e-6)
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random())
  }

  ctx.save()
  ctx.globalCompositeOperation = 'lighter'

  // Halo: la nube que se lee de lejos, antes que el grano.
  for (let i = 0; i < 70; i += 1) {
    const t = i / 69
    const x = bezier(t, 0) + gauss() * 30
    const y = bezier(t, 1) + gauss() * 30
    const r = 140 + t * 220
    const halo = ctx.createRadialGradient(x, y, 0, x, y, r)
    halo.addColorStop(0, 'rgba(117, 191, 234, 0.042)')
    halo.addColorStop(1, 'rgba(117, 191, 234, 0)')
    ctx.globalAlpha = dense ? 1 : 0.75
    ctx.fillStyle = halo
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }

  const count = dense ? 7000 : 4800
  for (let i = 0; i < count; i += 1) {
    const t = Math.pow(random(), 0.85)
    const spread = 26 + t * 230
    const x = bezier(t, 0) + gauss() * spread
    const y = bezier(t, 1) + gauss() * spread * 0.75
    const big = random() < 0.02
    const r = big ? 7 + random() * 14 : 0.5 + Math.pow(random(), 3.4) * 2.6
    const tint = random()
    const color = tint > 0.994 ? GOLD : tint > 0.4 ? ICE : SKY
    if (big) {
      const bokeh = ctx.createRadialGradient(x, y, 0, x, y, r)
      bokeh.addColorStop(0, color)
      bokeh.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.globalAlpha = 0.06 + random() * 0.1
      ctx.fillStyle = bokeh
    } else {
      ctx.globalAlpha = (0.3 + random() * 0.65) * (0.45 + (1 - t) * 0.55)
      ctx.fillStyle = color
    }
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
  }

  // Polvo ambiente, muy tenue, en todo el lienzo.
  for (let i = 0; i < 420; i += 1) {
    ctx.globalAlpha = 0.06 + random() * 0.18
    ctx.fillStyle = random() > 0.5 ? ICE : SKY
    ctx.beginPath()
    ctx.arc(random() * WIDTH, random() * HEIGHT, 0.5 + random() * 1.4, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/** Regla nacional: celeste · blanco · celeste. */
function drawNationalRule(ctx, x, y) {
  const w = 64
  const h = 8
  ctx.fillStyle = SKY
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = ICE
  ctx.fillRect(x + w, y, w, h)
  ctx.fillStyle = SKY
  ctx.fillRect(x + w * 2, y, w, h)
}

async function drawHeader(ctx, { body, labels }) {
  const y = SAFE_TOP
  try {
    const logo = await loadImage(BRAND.logoArgentinaUrl)
    ctx.drawImage(logo, PAD, y, 104, 104)
  } catch {
    // Sin emblema queda la marca en texto.
  }
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = ICE
  ctx.font = `700 26px ${body}`
  tracked(ctx, labels.brandTop, PAD + 132, y + 46, 5)
  ctx.fillStyle = SKY
  tracked(ctx, labels.brandBottom, PAD + 132, y + 84, 5)

  if (labels.season) {
    ctx.textAlign = 'right'
    ctx.fillStyle = MUTED
    ctx.font = `600 24px ${body}`
    tracked(ctx, labels.season, WIDTH - PAD, y + 66, 4)
    ctx.textAlign = 'left'
  }
}

function drawFooter(ctx, { body, labels }) {
  const y = SAFE_BOTTOM
  ctx.fillStyle = 'rgba(245, 250, 255, 0.16)'
  ctx.fillRect(PAD, y - 64, WIDTH - PAD * 2, 2)
  ctx.font = `600 28px ${body}`
  ctx.fillStyle = ICE
  tracked(ctx, labels.footerLeft, PAD, y, 2)
  ctx.textAlign = 'right'
  ctx.fillStyle = SKY
  tracked(ctx, labels.footerRight, WIDTH - PAD, y, 2)
  ctx.textAlign = 'left'
}

/** Nombre + línea de datos, desde `y` hacia abajo. Devuelve la y final. */
function drawAthlete(ctx, { body, name, detail }, y) {
  ctx.fillStyle = ICE
  let size = 58
  ctx.font = `600 ${size}px ${body}`
  while (ctx.measureText(name).width > WIDTH - PAD * 2 && size > 38) {
    size -= 2
    ctx.font = `600 ${size}px ${body}`
  }
  ctx.fillText(name, PAD, y)
  if (detail) {
    ctx.fillStyle = MUTED
    ctx.font = `500 32px ${body}`
    ctx.fillText(detail, PAD, y + 56)
    return y + 56
  }
  return y
}

function drawEventPiece(ctx, data, fonts) {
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

  drawNationalRule(ctx, PAD, y)
  y += 70
  ctx.fillStyle = SKY
  ctx.font = `700 30px ${body}`
  tracked(ctx, labels.eyebrow, PAD, y, 7)
  y += 30

  ctx.fillStyle = ICE
  ctx.font = `600 ${title.size}px ${display}`
  for (const line of title.lines) {
    y += title.size * 0.9
    ctx.fillText(line, PAD, y)
  }

  if (event.dateLine) {
    y += 116
    ctx.fillStyle = ICE
    ctx.font = `600 76px ${display}`
    tracked(ctx, event.dateLine.toUpperCase(), PAD, y, 3)
  }
  if (event.place) {
    y += 54
    ctx.fillStyle = MUTED
    ctx.font = `500 32px ${body}`
    ctx.fillText(event.place, PAD, y)
  }

  y += 112
  drawAthlete(ctx, { body, name: data.athleteName, detail: event.detail }, y)
}

function drawPluPiece(ctx, data, fonts) {
  const { display, body } = fonts
  const { labels } = data
  const maxWidth = WIDTH - PAD * 2

  ctx.font = `600 230px ${display}`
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
  const blockHeight = 60 + 50 + (1 + bottomLines.length) * size * 0.9 + 110 + 56 + 120
  let y = Math.max(SAFE_TOP + 300, SAFE_BOTTOM - 120 - blockHeight)

  drawNationalRule(ctx, PAD, y)
  y += 70
  ctx.fillStyle = SKY
  ctx.font = `700 30px ${body}`
  tracked(ctx, labels.eyebrow, PAD, y, 7)
  y += 30

  ctx.font = `600 ${size}px ${display}`
  y += size * 0.9
  ctx.fillStyle = ICE
  ctx.fillText(labels.headlineTop.toUpperCase(), PAD, y)
  ctx.fillStyle = SKY
  for (const line of bottomLines) {
    y += size * 0.9
    ctx.fillText(line, PAD, y)
  }

  y += 110
  drawAthlete(ctx, { body, name: data.athleteName, detail: labels.detail }, y)
}

/**
 * @param {object} data
 * @param {'event' | 'plu'} data.kind
 * @param {string} data.athleteName
 * @param {string | null} [data.photoDataUrl]  foto ya inlineada (data: URL)
 * @param {{ title: string, dateLine?: string, place?: string, detail?: string }} [data.event]
 * @param {object} data.labels  textos ya traducidos
 * @returns {Promise<Blob>}
 */
export async function renderStoryCard(data) {
  const display = readToken('--font-headline', "'Barlow Condensed', 'Arial Narrow', sans-serif")
  const body = readToken('--font-family', "'Poppins', system-ui, sans-serif")
  const palette = {
    obsidian: readToken('--plu-obsidian', '#05070a'),
    midnight: readToken('--plu-midnight', '#101e30'),
    atlantic: readToken('--plu-atlantic', '#102c49'),
  }

  const [photo] = await Promise.all([
    data.photoDataUrl ? loadImage(data.photoDataUrl).catch(() => null) : null,
    ensureFonts(display, body),
  ])

  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas_unavailable')

  drawBackground(ctx, palette)
  if (photo) drawPortrait(ctx, photo, palette)
  drawChalk(ctx, seeded(`${data.kind}:${data.athleteName}`), { dense: !photo })
  await drawHeader(ctx, { body, labels: data.labels })
  if (data.kind === 'event' && data.event?.title) drawEventPiece(ctx, data, { display, body })
  else drawPluPiece(ctx, data, { display, body })
  drawFooter(ctx, { body, labels: data.labels })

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
  const parts = ['plu-arg', 'historia', kind === 'event' ? safe(eventSlug) : 'atleta', safe(athleteName)]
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
