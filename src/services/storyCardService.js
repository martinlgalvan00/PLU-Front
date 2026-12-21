import { BRAND } from '../lib/brand.js'
import { resolveEventLogo } from '../lib/eventMark.js'
import { resolveUploadFileType } from '../lib/uploadFileUtils.js'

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
// Lo que tapa Instagram arriba (barra de progreso y avatar): sin texto ni escudos.
const SAFE_TOP = 250
const SAFE_BOTTOM = HEIGHT - 320
// Zona del cartel: debajo del encabezado y por encima del pie. El bloque se
// centra en ella.
const BLOCK_TOP = 480
const BLOCK_BOTTOM = SAFE_BOTTOM - 110
const TEXT_WIDTH = 880
// Titular en Barlow 500: firme pero sin el peso de un afiche deportivo.
const HEADLINE_WEIGHT = 500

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
 * Línea de tiempo del video, en segundos (la del de 15; ver `storyScript`):
 *
 *   0.0 – 0.2  el magnesio se junta de un tirón: desde el primer cuadro el
 *              foco ya está encendido a media luz y los escudos se ven en el
 *              centro (el primer cuadro es la miniatura que muestran WhatsApp
 *              y la galería: nunca negro). El video explota casi de entrada
 *              porque la canción la pone el atleta, casi siempre desde el
 *              estribillo: ya está arriba cuando arranca.
 *   0.2        impacto: fogonazo, onda de luz, sacudón de cámara y el polvo
 *              explota desde el centro en chispas con estela. El sello (escudo
 *              PLU y, si el torneo tiene, el suyo) entra de golpe y se asienta.
 *   1.5 – 2.45 el sello y la marca suben juntos al encabezado.
 *   2.1 – 5.5  el nombre del atleta: el polvo vuela y forma las letras, el
 *              nombre se enciende (3.2, en el pulso), lo cruza un reflejo y se
 *              deshace en polvo que se lleva el viento.
 *   5.3 – 8.7  la cuenta regresiva protagonista: el número gigante cuenta hacia
 *              atrás hasta el día real frenándose, aterriza con un golpe de luz
 *              (6.7, en el pulso), entran "FALTAN" y "DÍAS", y el número vuela
 *              achicándose hasta su lugar en el cartel (8.7, en el pulso).
 *   8.25 – ~12 el cartel se arma alrededor del número, de arriba hacia abajo;
 *              titular y nombre cierran el interletrado y la cápsula de la cuenta
 *              regresiva se cierra como remate.
 *   ~12 – fin  el cartel queda armado para leerlo y nada se detiene: la bruma
 *              sube, el haz se balancea, el polvo deriva en corrientes y un
 *              reflejo recorre cada pieza por turno.
 *
 * Todo corre sobre un pulso de 120 BPM (`PULSE`): las llegadas caen en un
 * tiempo y son golpes; en cada compás libre (2 s) el foco respira, sin golpe,
 * así no choca con un tema de otro tempo y el video nunca queda quieto.
 *
 * El de 20 s tiene el mismo guion con más aire: el nombre y el número quedan
 * más tiempo en pantalla y el cartel armado dura más. El PNG es el último
 * cuadro del video de 15 s (`STORY_STILL_TIME`); el de 20 s termina en la
 * misma pieza (solo cambia por dónde anda el polvo).
 */
// Solo las dos piezas completas (decisión del usuario, 09/12): las cortas
// apuraban todo y la historia se lee mejor con tiempo.
export const STORY_DURATIONS = Object.freeze([15, 20])
// La pieza completa (y la imagen fija, su último cuadro) es la de 15 s.
export const STORY_TIMELINE = Object.freeze({ fps: 30, duration: 15 })
// La que se ofrece primero: la de 15 s, así el video que sale por defecto
// termina en la misma imagen que el PNG.
export const STORY_DEFAULT_DURATION = 15

/** Segundo del último cuadro de un video de `duration` segundos. */
export function storyStillTime(duration = STORY_TIMELINE.duration) {
  return (Math.round(STORY_TIMELINE.fps * duration) - 1) / STORY_TIMELINE.fps
}

/** Segundo del último cuadro del video; la imagen fija es ese cuadro. */
export const STORY_STILL_TIME = storyStillTime()

/** Una duración de las ofrecidas (cualquier otro valor cae en la de base). */
export function storyDuration(value) {
  const seconds = Number(value)
  return STORY_DURATIONS.includes(seconds) ? seconds : STORY_TIMELINE.duration
}

// Cámara: el plano arranca apenas más cerca y se acerca a su lugar durante todo
// el video, para que ningún tramo quede muerto. Llega a 1 en el último cuadro.
const CAMERA = Object.freeze({ from: 1.035, originY: HEIGHT * 0.46 })

// El golpe de la apertura: foco, onda de luz y la explosión de magnesio. Antes,
// el polvo se junta en el centro. Va casi en el primer cuadro: la música la
// pone cada atleta en Instagram, casi siempre desde el estribillo, así que la
// canción ya está arriba cuando arranca el video. Los cuadros de antes son
// solo la carga (y la miniatura, que nunca es negra).
const IMPACT = 0.2

// Pulso del video. Sin audio no se puede cortar sobre los golpes de una
// canción que no conocemos, pero sí darle al video un pulso propio, que con
// casi cualquier tema se lee como golpe (y con los de ~120 BPM coincide). Las
// llegadas (el nombre que se enciende, el número que aterriza, el número que
// entra en el cartel) caen en un tiempo y son golpes; en cada compás libre
// (4 tiempos = 2 s) el foco solo respira (ver `ACCENT`).
const PULSE = Object.freeze({ beat: 0.5, bar: 2 })

/** El primer tiempo del pulso desde `time` (o `time`, si ya cae en uno). */
function onBeat(time) {
  return IMPACT + Math.ceil((time - IMPACT) / PULSE.beat - 1e-6) * PULSE.beat
}

/** El primer comienzo de compás desde `time`. */
function onBar(time) {
  return IMPACT + Math.ceil((time - IMPACT) / PULSE.bar - 1e-6) * PULSE.bar
}

// Antes del golpe la escena ya se ve: el foco a media luz, el fondo apenas
// velado y los escudos en el centro, chicos y tenues. El impacto los enciende.
const PRELIT = Object.freeze({ beam: 0.5, base: 0.62, marks: 0.6, marksScale: 0.9 })

// La apertura es un encendido, no una explosión: el foco y el fondo suben
// parejos desde el primer cuadro (light: cuánto tardan), el escudo del torneo
// se corre a su lugar sin rebote (slide) y el de PLU entra a su lado con un
// fundido (follow: cuánto después; fade: cuánto dura). Sin fogonazo, sin
// sacudón y sin chispas: el único brillo es el reflejo que cruza los escudos.
const OPENING = Object.freeze({ light: 0.9, slide: 0.55, follow: 0.25, fade: 0.45 })

// Pieza de un torneo con escudo propio (Pitbull Classic): el video abre con
// ese escudo solo, grande y casi encendido en el centro (es la miniatura y lo
// que hace que la historia sea del torneo y no una plantilla). Con el impacto
// se corre a su lugar y entra el de PLU a su lado.
const LEAD = Object.freeze({ alpha: 0.92, scale: 1.8, follow: 0.06 })

const INTRO = Object.freeze({
  // El sello sube al encabezado (cuándo empieza depende de la duración: ver
  // `SHAPES`).
  flight: { duration: 0.95 },
  // Reflejo que cruza los escudos ya encendidos, antes de subir.
  glint: { start: IMPACT + 0.52, duration: 0.66, band: 130 },
})

// Entre el sello y el cartel, el centro del cuadro es un escenario: primero el
// nombre del atleta formado con polvo y después la cuenta regresiva gigante.
const STAGE_Y = 990

// La cuenta regresiva protagonista: el número cuenta grande en el centro,
// aterriza y vuela achicándose a su lugar en el cartel.
const HERO = Object.freeze({ size: 620, roll: 1.25, flight: 0.8 })

// El guion de cada duración. Cada una cuenta la misma historia (apertura,
// atleta, cuenta, horario, cartel) con su propio ritmo: no es la de 15 s
// acelerada o estirada.
//   flight: cuándo sube el sello, desde el impacto
//   name: el tramo del atleta (o false): lit es cuándo queda armado (se lleva
//     al pulso), lead lo que tarda en entrar, hold cuánto queda a la vista y
//     gap el aire hasta la cuenta
//   hero: si el número es protagonista · roll: la anticipación antes de que
//     aparezca · hold: el número quieto antes de volar
//   holds: lo que el de 20 s le suma al número y al horario (más tiempo para
//     leer, no más cartel quieto)
//   countAt/blockAt: dónde arranca el número o el cartel cuando no hay nombre
//   tempo: qué tan rápido se arma el cartel (1 = la pieza completa)
//   schedule: si hay lugar para el tramo del horario después del golpe
// 15 s: la pieza equilibrada (golpe entre los 5 y los 7 s, donde suele caer
// el estribillo). 20 s: la inmersiva (el atleta hasta los 6 s y el horario
// con aire).
const SHAPES = Object.freeze({
  15: {
    flight: 1.3,
    name: { lit: 3.15, lead: 1.1, hold: 1.15, gap: 0.6 },
    hero: true,
    roll: HERO.roll,
    hold: 0.85,
    countAt: 2.1,
    blockAt: 1.95,
    tempo: 1,
    schedule: true,
  },
  20: {
    flight: 1.6,
    name: { lit: 3.65, lead: 1.1, hold: 2.05, gap: 0.6 },
    hero: true,
    roll: HERO.roll,
    hold: 0.85,
    holds: { count: 1, schedule: 1.6 },
    countAt: 2.1,
    blockAt: 1.95,
    tempo: 1,
    schedule: true,
  },
})

// El tramo del horario (después del golpe): cuánto después de aterrizar el
// número entra y cuánto queda encendido.
const SCHEDULE = Object.freeze({ after: 0.85, rise: 0.5, lit: 1.5 })

/**
 * Los tiempos de los tramos para una duración. `name`, `count` y `schedule`
 * dicen si la pieza tiene nombre, cuenta regresiva y horario: el tramo que
 * falta (o que no entra en esa duración) no deja hueco.
 *
 *   intro: cuándo sube el sello · tempo: velocidad del armado del cartel
 *   name:     { start, lit, out }        el polvo vuela, las letras se encienden, el viento
 *   count:    { start, roll, land, leave } entra el número, cuenta, aterriza, vuela al cartel
 *   schedule: { start, lit, out }        el horario, entre que aterriza el número y que vuela
 *   block: cuándo empieza a armarse el cartel
 *   handoff: cuándo el número llega a su lugar en el cartel
 *   drop: el golpe grande (el número que aterriza), con su subida desde `rise`
 *   hits: las llegadas, cada una en un tiempo del pulso (`PULSE`)
 */
export function storyScript(duration, { name = true, count = true, schedule = false } = {}) {
  const shape = SHAPES[storyDuration(duration)]
  const holds = { count: 0, schedule: 0, ...shape.holds }
  const script = {
    intro: IMPACT + shape.flight,
    tempo: shape.tempo,
    name: null,
    count: null,
    schedule: null,
    block: 0,
    handoff: null,
    drop: null,
    rise: null,
    hits: [],
  }
  const withName = name && shape.name
  const withCount = count && shape.hero
  const withSchedule = schedule && shape.schedule
  let at = IMPACT + (shape.countAt ?? 0)
  // Ritmo apretado a propósito: el cartel armado es lo que se lee y se
  // captura. Cada tramo se corre lo justo (menos de un tiempo) para que su
  // llegada caiga en el pulso.
  if (withName) {
    const lit = onBeat(shape.name.lit)
    script.name = { start: lit - shape.name.lead, lit, out: lit + shape.name.hold }
    script.hits.push(lit)
    at = script.name.out + (withCount ? shape.name.gap : 0.45)
  }
  if (withCount) {
    const land = onBeat(at + 0.15 + shape.roll)
    let ready = land + shape.hold + holds.count
    if (withSchedule) {
      const lit = onBeat(land + SCHEDULE.after + SCHEDULE.rise)
      // El horario se apaga justo cuando el número sale volando, y el número
      // llega al cartel en un tiempo del pulso.
      const out =
        onBeat(Math.max(ready, lit + SCHEDULE.lit + holds.schedule) + HERO.flight) - HERO.flight
      script.schedule = { start: lit - SCHEDULE.rise, lit, out }
      script.hits.push(lit)
      ready = out
    }
    const handoff = onBeat(ready + HERO.flight)
    const leave = handoff - HERO.flight
    script.count = { start: land - 0.15 - shape.roll, roll: shape.roll, land, leave }
    script.block = leave
    script.handoff = handoff
    script.drop = land
    // La subida: desde que el nombre se apaga (o entra el número) hasta el golpe.
    script.rise = script.name ? script.name.out : script.count.start
    script.hits.push(land, handoff)
  } else {
    let from = withName ? script.name.out + 0.55 : IMPACT + shape.blockAt
    if (withSchedule) {
      // Sin número, el horario ocupa su lugar en el escenario.
      const lit = onBeat(at + SCHEDULE.rise)
      script.schedule = { start: lit - SCHEDULE.rise, lit, out: lit + SCHEDULE.lit }
      script.hits.push(lit)
      from = script.schedule.out + 0.35
    }
    // Sin número, la llegada es el titular del cartel que se asienta.
    const settle = onBeat(from + TITLE_SETTLE / shape.tempo)
    script.block = settle - TITLE_SETTLE / shape.tempo
    script.hits.push(settle)
  }
  script.hits.sort((a, b) => a - b)
  return script
}

// Reflejos: sobre el titular una vez armado y, en el tramo armado, uno solo
// que baja por todo el cartel. El número gigante tiene el suyo al aterrizar;
// su renglón en el cartel no lleva otro (tres reflejos seguidos era adorno).
const SHEEN = Object.freeze({ delay: 1.1, duration: 1.3, band: 230 })
// El remate del tramo armado: un solo brillo que baja por todo el cartel, de
// los escudos al pie, y termina antes del último cuadro (la imagen fija no lo
// lleva). Uno y no varios por turno: el lujo es la restricción.
const FINALE = Object.freeze({ duration: 1.6, band: 150, tail: 0.5 })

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
const easeOutExpo = (p) => (p >= 1 ? 1 : 1 - 2 ** (-10 * p))
const easeInCubic = (p) => p * p * p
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
  return (
    ctx.measureText(text).width +
    ('letterSpacing' in ctx ? spacing * Math.max(0, [...text].length - 1) : 0)
  )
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
function fitHeadline(
  ctx,
  text,
  { family, maxSize, minSize, maxWidth, maxLines, maxHeight = Infinity },
) {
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

/**
 * La foto recortada a `width`×`height` (cubriendo, con la cara hacia arriba)
 * en B/N con viraje atlántico. Sirve para cualquier imagen: antes del viraje
 * se nivela sola (estira del 1 % más oscuro al 1,5 % más claro y le da una
 * curva suave), así una foto oscura, lavada o quemada queda pareja.
 */
// El viraje de la foto. `cool` (gala, nacional): blanco y negro azulado
// parejo. `split` (la Gala cinematográfica): sombras medianoche y luces plata
// casi neutras; el azul vive en las sombras y la piel no queda teñida.
// `mono` (obsidiana): plata neutra, sin viraje.
function tonePortrait(img, width, height, { focusY = 0.38, tone = 'cool' } = {}) {
  const scale = Math.max(width / img.width, height / img.height)
  const w = img.width * scale
  const h = img.height * scale
  // El recorte sigue al sujeto (no al centro de la imagen): el punto de
  // interés queda centrado a lo ancho y a `focusY` de alto, sin salirse.
  const focus = focalPoint(img)
  const x = Math.min(0, Math.max(width - w, width / 2 - focus.x * w))
  const y = Math.min(0, Math.max(height - h, height * focusY - focus.y * h))
  const layer = makeCanvas(width, height)
  // En CPU: Chrome a veces la escalaba por GPU y a veces no, y la imagen fija
  // difería del último cuadro del video en la foto (medido 09/12: hasta 8
  // niveles en ~8000 px; así, idénticos). Igual se lee entera acá abajo.
  const lctx = layer.getContext('2d', { willReadFrequently: true })
  lctx.drawImage(img, x, y, w, h)
  // Dónde quedó el sujeto en el recorte (para acercar la cámara hacia él).
  // No se llama `focus`: en un elemento del DOM pisaría su método focus() (en
  // el navegador de los tests, el de todos los elementos a la vez).
  layer.subject = { x: x + focus.x * w, y: y + focus.y * h }
  // B/N a mano (ctx.filter no existe en todos los Safari).
  const data = lctx.getImageData(0, 0, width, height)
  const px = data.data
  const lums = new Float32Array(px.length / 4)
  const histogram = new Uint32Array(256)
  for (let i = 0, j = 0; i < px.length; i += 4, j += 1) {
    const lum = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
    lums[j] = lum
    histogram[Math.min(255, lum | 0)] += 1
  }
  let low = 0
  let high = 255
  for (let level = 0, seen = 0; level < 256; level += 1) {
    seen += histogram[level]
    if (seen <= lums.length * 0.01) low = level
    if (seen <= lums.length * 0.985) high = level
  }
  // Con muy poco rango (una imagen casi lisa) no se estira de más.
  const span = Math.max(48, high - low)
  for (let i = 0, j = 0; i < px.length; i += 4, j += 1) {
    const n = clamp01((lums[j] - low) / span)
    const curve = lerp(n, n * n * (3 - 2 * n), 0.35)
    const v = 8 + curve * 236
    if (tone === 'split') {
      const k = curve * curve * (3 - 2 * curve)
      px[i] = v * lerp(0.8, 0.975, k)
      px[i + 1] = v * lerp(0.9, 0.988, k)
      px[i + 2] = Math.min(255, v * lerp(1.1, 1, k) + 9 * (1 - k))
    } else if (tone === 'mono') {
      // Obsidiana: plata neutra, apenas fría en las luces (sin viraje azul).
      const k = curve * curve * (3 - 2 * curve)
      px[i] = v * lerp(0.95, 0.975, k)
      px[i + 1] = v * lerp(0.96, 0.985, k)
      px[i + 2] = v * lerp(0.98, 1, k)
    } else {
      px[i] = v * 0.86
      px[i + 1] = v * 0.94
      px[i + 2] = Math.min(255, v * 1.06 + 6)
    }
  }
  lctx.putImageData(data, 0, 0)
  return layer
}

// El punto de interés de una imagen: donde hay más detalle (bordes), con un
// leve sesgo al centro y hacia arriba (las caras suelen estar en el tercio
// superior). Barato: se mide sobre una versión de 48 px de ancho.
const FOCUS = Object.freeze({ sample: 48, spread: 0.32, lift: 0.42 })

function focalPoint(img) {
  const w = FOCUS.sample
  const h = Math.max(1, Math.round((w * img.height) / img.width))
  const canvas = makeCanvas(w, h)
  const ctx = canvas.getContext('2d')
  if (!ctx) return { x: 0.5, y: 0.4 }
  ctx.drawImage(img, 0, 0, w, h)
  const px = ctx.getImageData(0, 0, w, h).data
  const lum = (x, y) => {
    const i = (y * w + x) * 4
    return 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]
  }
  let sum = 0
  let sx = 0
  let sy = 0
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const edge = Math.abs(lum(x + 1, y) - lum(x - 1, y)) + Math.abs(lum(x, y + 1) - lum(x, y - 1))
      const nx = x / w - 0.5
      const ny = y / h - FOCUS.lift
      const prior = Math.exp(-(nx * nx + ny * ny) / (2 * FOCUS.spread * FOCUS.spread))
      const weight = edge * edge * prior
      sum += weight
      sx += weight * (x / w)
      sy += weight * (y / h)
    }
  }
  if (!sum) return { x: 0.5, y: 0.4 }
  return { x: sx / sum, y: sy / sum }
}

/**
 * Foto de perfil en B/N con viraje atlántico, fundida a la obsidiana. Con el
 * mismo encuadre que el retrato de la apertura (cuadro completo, mismo punto
 * de interés): cuando el retrato baja a fondo cambia la luz, no la imagen.
 */
function drawPortrait(ctx, img, { obsidian }) {
  const areaH = 1180
  const layer = tonePortrait(img, WIDTH, HEIGHT)

  // Solo la parte de arriba: abajo va el cartel sobre obsidiana.
  ctx.save()
  ctx.globalAlpha = 0.7
  ctx.drawImage(layer, 0, 0, WIDTH, areaH, 0, 0, WIDTH, areaH)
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

// ---- La foto, protagonista ------------------------------------------------------
//
// Con imagen (la foto de perfil o cualquiera que elija el atleta), en 15 y
// 20 s el retrato es la apertura: está desde el primer cuadro detrás de la
// ventana que se abre, sigue mientras entra el nombre, en B/N y con un
// acercamiento lento de cámara, y cuando llega la cuenta baja a su lugar de
// fondo (el que tiene en la imagen fija). Una persona real, no un efecto.

const PORTRAIT = Object.freeze({ alpha: 0.82, push: 0.07, focusY: HEIGHT * 0.36, out: 0.9 })

/** El retrato a cuadro completo, ya oscurecido donde va el texto (una vez por escena). */
function buildPortraitHero(img, { obsidian }) {
  const layer = tonePortrait(img, WIDTH, HEIGHT)
  const ctx = layer.getContext('2d')
  // Protección donde va el texto, no una veladura pareja: el sujeto (arriba)
  // queda reconocible y el tercio de abajo, donde entra el nombre, oscuro.
  ctx.fillStyle = 'rgba(5, 7, 10, 0.16)'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  const fade = ctx.createLinearGradient(0, HEIGHT * 0.44, 0, HEIGHT * 0.86)
  fade.addColorStop(0, 'rgba(5, 7, 10, 0)')
  fade.addColorStop(0.55, 'rgba(5, 7, 10, 0.62)')
  fade.addColorStop(1, obsidian)
  ctx.fillStyle = fade
  ctx.fillRect(0, HEIGHT * 0.44, WIDTH, HEIGHT * 0.56)
  // Contra el borde izquierdo, donde arranca el bloque del nombre.
  const side = ctx.createLinearGradient(0, 0, WIDTH * 0.7, 0)
  side.addColorStop(0, 'rgba(5, 7, 10, 0.4)')
  side.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = side
  ctx.fillRect(0, HEIGHT * 0.5, WIDTH * 0.7, HEIGHT * 0.5)
  const top = ctx.createLinearGradient(0, 0, 0, 480)
  top.addColorStop(0, 'rgba(5, 7, 10, 0.8)')
  top.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = top
  ctx.fillRect(0, 0, WIDTH, 480)
  return layer
}

/** Cuánto se ve el retrato protagonista en `time` (0 fuera del tramo del nombre). */
function portraitLevel(time, script) {
  const cue = script.name
  if (!cue) return 0
  const leave = script.count ? script.count.start : script.block
  return 1 - easeInOutSine(phase(time, leave - 0.2, PORTRAIT.out))
}

function drawPortraitHero(ctx, scene, time) {
  if (!scene.portraitHero) return
  const level = portraitLevel(time, scene.script)
  if (level <= 0) return
  const leave = scene.script.count ? scene.script.count.start : scene.script.block
  // El acercamiento no se detiene mientras la foto está en pantalla.
  const zoom = 1 + PORTRAIT.push * phase(time, 0, leave + PORTRAIT.out)
  // Hacia el sujeto, no hacia el centro: la cámara se acerca a él.
  const focus = scene.portraitHero.subject ?? { x: CX, y: PORTRAIT.focusY }
  ctx.save()
  ctx.globalAlpha = level * PORTRAIT.alpha
  ctx.translate(focus.x, focus.y)
  ctx.scale(zoom, zoom)
  ctx.translate(-focus.x, -focus.y)
  ctx.drawImage(scene.portraitHero, 0, 0)
  ctx.restore()
}

// ---- La apertura: de la sombra a la luz ----------------------------------------
//
// El video arranca en penumbra con un pozo de luz suave sobre los escudos, y
// la luz se abre hasta cubrir todo el cuadro: la foto (o el foco y el aire)
// aparece desde la sombra, sin bordes duros ni bandas negras. Usa la
// pantalla entera desde el primer cuadro. Cuánto tarda depende de la
// duración (`IRIS`): en 7 s es un parpadeo, en 20 s una revelación lenta.
//   from/to: radio del pozo al empezar y al terminar · shade: la penumbra

const IRIS = Object.freeze({ from: 300, to: 1500, shade: 0.86, open: { 15: 1.3, 20: 1.7 } })

function drawIris(ctx, scene, time) {
  const length = IRIS.open[scene.duration] ?? IRIS.open[15]
  const open = easeInOutSine(phase(time, 0, length))
  if (open >= 1) return
  const radius = lerp(IRIS.from, IRIS.to, open)
  const shade = IRIS.shade * (1 - open)
  const y = scene.lockup.centerY
  const pool = ctx.createRadialGradient(CX, y, radius * 0.25, CX, y, radius)
  pool.addColorStop(0, 'rgba(5, 7, 10, 0)')
  pool.addColorStop(1, `rgba(5, 7, 10, ${shade})`)
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.fillStyle = pool
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  ctx.restore()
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

/**
 * Estilos de la pieza, a elección del atleta. Todos salen de la paleta
 * Argentine Strength y cambian solo la luz (fondo, foco y bruma): textos,
 * acentos y composición son los mismos, así ninguno se lee como otra marca.
 *
 * - atlantico: el foco celeste sobre azul atlántico (el de siempre).
 * - obsidiana: negro y plata, el foco blanco; el más sobrio.
 *
 * (Un tercero en azul nacional se probó y se descartó: con más luz quemaba
 * los textos celestes de arriba y con menos se confundía con atlántico.)
 */
const STORY_LOOKS = Object.freeze({
  atlantico: { glow: null, beam: BEAM_COLOR, peak: 1, haze: ['117, 191, 234', '245, 250, 255'] },
  // --plu-cool-700 / --plu-carbon, foco platino y bruma titanio.
  obsidiana: {
    glow: { top: '#17222f', mid: '#0c1118' },
    beam: [220, 231, 240],
    peak: 0.86,
    haze: ['168, 183, 200', '245, 250, 255'],
  },
})

export const STORY_STYLES = Object.freeze(Object.keys(STORY_LOOKS))

/**
 * Diseños de la historia "Compito en". Todos usan el mismo guion
 * (storyScript, los acentos del pulso) y los mismos datos; cambian la
 * composición, la tipografía y el movimiento. "gala" es el de este archivo;
 * los demás viven en storyDesigns/ y se cargan al pedirlos. El resultado y
 * "Soy atleta PLU" siguen siempre en gala.
 *   STORY_DESIGNS: los que se pueden elegir.
 *   STORY_DESIGNS_SOON: se muestran como "Próximamente" (con su miniatura de
 *   adelanto), sin poder elegirlos todavía.
 */
export const STORY_DESIGNS = Object.freeze(['gala'])
export const STORY_DESIGNS_SOON = Object.freeze(['nacional'])

const DESIGN_MODULES = {
  nacional: () => import('./storyDesigns/national.js'),
}

// "Compito en" en gala tiene dos modos. Estético (por defecto): el tráiler
// del atleta en cuatro actos (storyDesigns/cinematic.js), con el cierre
// reducido al torneo, la fecha y los escudos. Informativo: el cartel con
// todos los datos (turno, tanda, categoría, cuenta) que se arma en este archivo.
export const STORY_MODES = Object.freeze(['estetico', 'informativo'])
export const STORY_DEFAULT_MODE = 'estetico'

/** Un modo de los ofrecidos (cualquier otro valor cae en el estético). */
export function storyMode(value) {
  return STORY_MODES.includes(value) ? value : STORY_DEFAULT_MODE
}

const CINEMATIC_MODULE = () => import('./storyDesigns/cinematic.js')

/** Un diseño de los ofrecidos (cualquier otro valor cae en gala). */
export function storyDesign(value) {
  return STORY_DESIGNS.includes(value) ? value : 'gala'
}

// Una imagen elegida por el atleta (cualquiera de su teléfono): se achica y
// se vuelve JPEG ahí mismo, nunca sale del dispositivo. El tratamiento de la
// pieza (tonePortrait) la nivela, así que una oscura o quemada queda pareja.
const STORY_IMAGE = Object.freeze({ maxBytes: 200 * 1024 * 1024, maxSide: 1600, quality: 0.88 })

/** El archivo elegido como data: URL lista para la pieza (o error si no es una imagen usable). */
export async function storyImageFromFile(file) {
  const resolvedType = resolveUploadFileType(file, { allowPdf: false })
  if (!file || !resolvedType || file.size > STORY_IMAGE.maxBytes) {
    throw new Error('story_image_invalid')
  }
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    if (!img.width || !img.height) throw new Error('story_image_invalid')
    const scale = Math.min(1, STORY_IMAGE.maxSide / Math.max(img.width, img.height))
    const canvas = makeCanvas(Math.round(img.width * scale), Math.round(img.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas_unavailable')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL('image/jpeg', STORY_IMAGE.quality)
    canvas.width = 0
    canvas.height = 0
    return dataUrl
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Si la pieza es "Compito en" (la única con diseños: la que tiene video y turno). */
export function isEventStory(data) {
  return data?.kind === 'event' && Boolean(data?.event?.title)
}

/**
 * Si la pieza es "Soy atleta PLU" (la afiliación vigente) con su titular: desde
 * el 11/12 es la misma gala cinematográfica que "Compito en", con su propio
 * guion (el escudo PLU solo, el atleta, la temporada y el afiche).
 */
export function isPluStory(data) {
  return data?.kind === 'plu' && Boolean(data?.labels?.headlineBottom)
}

/** Las piezas que son la gala cinematográfica: un solo video, sin estilos. */
export function isGalaStory(data) {
  return isEventStory(data) || isPluStory(data)
}

/** Un estilo de los ofrecidos (cualquier otro valor cae en el de base). */
// Perfiles de intensidad: el mismo guion (los tiempos no cambian, así el
// video sirve para cualquier canción sin depender de un BPM), con más o
// menos peso en los golpes. Multiplican la cámara (empujones y sacudón), la
// luz de los acentos y del drop, y el fogonazo del drop.
//   elegante: sin cámara, luz contenida · cinematico: el de siempre (por
//   defecto) · intenso: golpes más marcados, sin perder la lectura
// El modo estético tiene sus propios valores para los mismos tres nombres
// (PROFILES en storyDesigns/cinematic.js).
const STORY_INTENSITY = Object.freeze({
  elegante: Object.freeze({ camera: 0, light: 0.55, burst: 0.45 }),
  cinematico: Object.freeze({ camera: 1, light: 1, burst: 1 }),
  intenso: Object.freeze({ camera: 1.6, light: 1.3, burst: 1.5 }),
})
export const STORY_INTENSITIES = Object.freeze(Object.keys(STORY_INTENSITY))
export const STORY_DEFAULT_INTENSITY = 'cinematico'

/** Un perfil de los ofrecidos (cualquier otro valor cae en el cinematográfico). */
export function storyIntensity(value) {
  return Object.prototype.hasOwnProperty.call(STORY_INTENSITY, value)
    ? value
    : STORY_DEFAULT_INTENSITY
}

export function storyStyle(value) {
  return Object.prototype.hasOwnProperty.call(STORY_LOOKS, value) ? value : STORY_STYLES[0]
}

/** Medio ancho del cono a la altura `y`. */
const beamHalf = (y) => lerp(150, 620, clamp01((y - BEAM_TOP) / (HEIGHT - BEAM_TOP)))

/** Cuánta luz del foco hay en (x, y): 1 en el eje, 0 afuera. */
function beamAt(x, y) {
  const d = Math.abs(x - CX) / beamHalf(y)
  if (d >= 1) return 0
  const across = (1 - d * d) ** 1.4
  return across * (1 - 0.5 * clamp01(y / HEIGHT))
}

function buildBeam(random, look = STORY_LOOKS.atlantico) {
  const color = look.beam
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
      1 +
      0.09 * Math.sin(u * 23 + rays[0]) +
      0.06 * Math.sin(u * 41 + rays[1]) +
      0.05 * Math.sin(u * 67 + rays[2])
    profile[i] = across * streaks
  }

  const peak = 0.36 * look.peak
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
      px[index] = color[0] * light + random() - 0.5
      px[index + 1] = color[1] * light + random() - 0.5
      px[index + 2] = color[2] * light + random() - 0.5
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

// ---- Bruma -----------------------------------------------------------------------
//
// Humo de magnesio suspendido en el aire: nubes muy tenues dibujadas en chico
// (sale suave al agrandarlas) que se repiten de arriba abajo, así pueden subir
// sin fin. Dos capas a distinta velocidad y con vaivén opuesto: el fondo nunca
// está quieto, ni siquiera donde no hay polvo. Se agranda una sola vez al
// preparar la escena: agrandarla en cada cuadro costaba más que todo el polvo.

const HAZE_SCALE = 9
// A qué escala se guarda (y se suma) la bruma: un tercio de la final.
const HAZE_PREVIEW = 3
const HAZE_W = 136 // 1224 px: sobra a los costados para el vaivén
const HAZE_H = 214 // 1926 px: un poco más que el cuadro

function buildHaze(random, look = STORY_LOOKS.atlantico) {
  const small = makeCanvas(HAZE_W, HAZE_H)
  const ctx = small.getContext('2d')
  for (let i = 0; i < 46; i += 1) {
    const x = random() * HAZE_W
    const y = random() * HAZE_H
    const r = 10 + random() * 34
    const a = 0.05 + random() * 0.1
    const color = random() < 0.75 ? look.haze[0] : look.haze[1]
    // Repetida arriba y abajo: la capa empalma consigo misma al subir.
    for (const dy of [-HAZE_H, 0, HAZE_H]) {
      const blob = ctx.createRadialGradient(x, y + dy, 0, x, y + dy, r)
      blob.addColorStop(0, `rgba(${color}, ${a})`)
      blob.addColorStop(1, `rgba(${color}, 0)`)
      ctx.fillStyle = blob
      ctx.fillRect(x - r, y + dy - r, r * 2, r * 2)
    }
  }
  // Se guarda a un tercio de la resolución final: la bruma es un desenfoque
  // ×9 y ampliarla 3× al pegarla no se nota.
  const canvas = makeCanvas(HAZE_W * HAZE_PREVIEW, HAZE_H * HAZE_PREVIEW)
  const big = canvas.getContext('2d')
  big.imageSmoothingEnabled = true
  big.imageSmoothingQuality = 'high'
  big.drawImage(small, 0, 0, canvas.width, canvas.height)
  return canvas
}

const HAZE_LAYERS = [
  { rise: 26, sway: 46, swayRate: 0.05, phase: 0, alpha: 0.6 },
  { rise: 11, sway: -34, swayRate: 0.033, phase: 2.1, alpha: 0.45 },
]

/**
 * Las dos capas se suman en un lienzo a un tercio de resolución y entran al
 * cuadro con un solo pegado ampliado. Antes eran cuatro pegados de pantalla
 * completa por cuadro: casi la mitad del tiempo de dibujo en equipos sin GPU.
 */
function drawHaze(ctx, scene, time, level) {
  const shrink = HAZE_SCALE / HAZE_PREVIEW
  const height = HAZE_H * HAZE_PREVIEW
  const width = HAZE_W * HAZE_PREVIEW
  if (!scene.hazeBuffer)
    scene.hazeBuffer = makeCanvas(Math.ceil(WIDTH / shrink), Math.ceil(HEIGHT / shrink))
  const buffer = scene.hazeBuffer
  const bctx = buffer.getContext('2d')
  bctx.globalCompositeOperation = 'source-over'
  bctx.globalAlpha = 1
  bctx.clearRect(0, 0, buffer.width, buffer.height)
  bctx.globalCompositeOperation = 'lighter'
  HAZE_LAYERS.forEach((layer, index) => {
    const image = scene.haze[index]
    // Mismo movimiento que en pantalla completa, en coordenadas del búfer.
    const x =
      ((WIDTH - HAZE_W * HAZE_SCALE) / 2 +
        layer.sway * Math.sin(layer.phase + time * layer.swayRate * TAU)) /
      shrink
    let y = -(((layer.rise * time + index * 600) % (HAZE_H * HAZE_SCALE)) / shrink)
    bctx.globalAlpha = Math.min(1, layer.alpha * level)
    for (; y < buffer.height; y += height) bctx.drawImage(image, x, y, width, height)
  })
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  // Bilineal: sobre un desenfoque no se distingue del bicúbico y, sin GPU,
  // cuesta una fracción.
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'low'
  ctx.drawImage(buffer, 0, 0, buffer.width * shrink, buffer.height * shrink)
  ctx.restore()
}

// ---- Polvo en la luz -----------------------------------------------------------

/** Sprite de las motas de luz (el grano fino va al búfer de píxeles). */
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
  const span = HEIGHT + DRIFT_MARGIN * 2

  // Menos y más ricas: polvo finísimo al fondo y, en el medio, motas nítidas
  // de las que algunas llevan halo y otras destellan al cruzar la luz. Con el
  // doble (y todas iguales) se leía como nieve.
  const count = dense ? 1150 : 850
  const motes = []
  for (let i = 0; i < count; i += 1) {
    const far = random() < 0.5
    const tintRoll = random()
    // Concentradas en el haz, con algunas sueltas en todo el lienzo.
    const x = random() < 0.72 ? CX + gauss() * 250 : random() * WIDTH
    const roll = random()
    motes.push({
      x,
      y: random() * span,
      r: far ? 0.4 + random() * 0.5 : 0.65 + random() ** 2.4 * 1.8,
      tint: tintRoll > 0.993 ? TINT_GOLD : tintRoll > 0.36 ? TINT_ICE : TINT_SKY,
      alpha: (0.45 + random() * 0.55) * (far ? 0.5 : 1),
      depth: far ? DEPTH_FAR : DEPTH_MID,
      // Px por segundo: lento, como polvo suspendido; las corrientes ponen el
      // resto del movimiento. El plano de atrás, más lento todavía (paralaje).
      rise: far ? 8 + motion() * 14 : 16 + motion() * 28,
      sway: far ? 4 + motion() * 6 : 6 + motion() * 10,
      swayRate: 0.08 + motion() * 0.18,
      wave: motion() * TAU,
      // Un tercio titila apenas; unas pocas destellan de golpe (atrapan la
      // luz un instante) y otras llevan un halo suave.
      twinkle: motion() < 0.33 ? 0.35 : 0,
      twinkleRate: 0.3 + motion() * 0.7,
      sparkle: !far && roll < 0.1 ? 0.25 + motion() * 0.35 : 0,
      halo: !far && roll >= 0.1 && roll < 0.38,
    })
  }

  // Motas de luz: unas pocas que brillan de verdad y suben por el eje del
  // haz. Oro, una de cada siete (acento, nunca protagonista).
  const glints = Array.from({ length: 12 }, (_, index) => ({
    x: CX + gauss() * 170,
    y: random() * span,
    r: 3 + motion() * 3.5,
    tint: index % 7 === 3 ? TINT_GOLD : TINT_ICE,
    rise: 36 + motion() * 36,
    sway: 10 + motion() * 18,
    swayRate: 0.1 + motion() * 0.2,
    wave: motion() * TAU,
    pulse: 0.4 + motion() * 0.6,
  }))

  return { motes, glints }
}

/**
 * Corrientes de aire que se curvan: un campo de remolinos lentos (el rotor de
 * una suma de ondas que avanzan) desplaza cada mota en las dos direcciones.
 * Las vecinas se mueven juntas y, al subir, cruzan remolinos distintos: el
 * polvo se enrosca como humo dentro del haz, en vez de subir en fila. No se
 * integra nada: la posición sale del tiempo, así cualquier cuadro (y la
 * imagen fija) se dibuja igual cada vez.
 */
const FLOW = [
  { kx: 0.0075, ky: 0.0052, w: 0.34, p: 0.3, a: 30 },
  { kx: -0.0048, ky: 0.0094, w: -0.28, p: 2.1, a: 22 },
  { kx: 0.0118, ky: -0.0072, w: 0.45, p: 4.4, a: 12 },
].map((wave) => ({ ...wave, k: Math.hypot(wave.kx, wave.ky) }))

/** Margen fuera de cuadro donde las motas dan la vuelta (más de lo que las mueve el campo). */
const DRIFT_MARGIN = 120

function flowAt(x, y, time) {
  let dx = 0
  let dy = 0
  for (const wave of FLOW) {
    const c = Math.cos(wave.kx * x + wave.ky * y + wave.w * time + wave.p) * wave.a
    dx += (c * wave.ky) / wave.k
    dy -= (c * wave.kx) / wave.k
  }
  return { dx, dy }
}

/** Posición de una partícula que sube (enroscándose) y da la vuelta fuera de cuadro. */
function floatAt(particle, time) {
  const span = HEIGHT + DRIFT_MARGIN * 2
  let y = particle.y - particle.rise * time
  y -= Math.floor(y / span) * span
  y -= DRIFT_MARGIN
  const x = particle.x + Math.sin(particle.wave + time * particle.swayRate * TAU) * particle.sway
  const { dx, dy } = flowAt(x, y, time)
  return {
    x: x + dx,
    y:
      y +
      dy +
      Math.sin(particle.wave * 1.7 + time * particle.swayRate * 3.1) * particle.sway * 0.25,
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
// Dos planos: el de atrás (motas finas y lentas) y el del medio (el haz y las
// motas nítidas). La cámara se acerca menos al de atrás: paralaje real. En el
// último cuadro los dos quedan a escala 1.

const DEPTH_FAR = 0
const DEPTH_MID = 1
const DEPTHS = [{ zoom: 0.45 }, { zoom: 1.25 }]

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

/**
 * El foco golpea en el impacto (un fogonazo que se pasa de 1 y cae) y después
 * respira con dos ritmos que no coinciden, así nunca queda quieto.
 */
/** Cuánto después de empezar el cartel se asienta el titular (el foco late). */
const TITLE_SETTLE = 0.75

/** Cuánto se apaga el polvo una vez armado el cartel. */
const CALM = 0.7

/** Cuánto pesan los golpes de luz con una imagen de fondo (1 sin imagen). */
const TEXTURED_KICK = 0.35

function beamLevel(time, hit, script, kick = 1) {
  // Desde el primer cuadro a media luz, y se enciende parejo, sin fogonazo.
  const on = lerp(PRELIT.beam, 1, easeInOutSine(phase(time, 0, OPENING.light)))
  const breathe = 1 + 0.08 * Math.sin(time * 1.4) + 0.04 * Math.sin(time * 3.1 + 1.2)
  // En la subida al drop el foco baja de a poco; en el drop se dispara.
  let drop = 0
  let dim = 1
  if (script?.drop != null) {
    if (time < script.drop)
      dim = 1 - DROP.dim * phase(time, script.rise, script.drop - script.rise) ** 3
    else drop = DROP.light * kick * Math.exp(-(time - script.drop) * 4.5)
  }
  // En cada acento del pulso el foco late (y con él todo el polvo).
  return on * breathe * dim + drop + ACCENT.light * hit
}

/**
 * Los acentos. Dos clases:
 *   - golpes, en las llegadas del guion (apertura, nombre, drop, cartel): suben
 *     en un cuadro y se apagan en ~0,4 s, con latido del foco y empujón de
 *     cámara. Son pocos y aislados: con cualquier canción se leen como golpe.
 *   - respiraciones, en cada compás libre: solo luz, que sube y baja suave
 *     (sin ataque ni cámara). El pulso fijo de 120 BPM se corre de a poco con un
 *     tema de otro tempo; un golpe periódico a destiempo se nota, una
 *     respiración no. Así el video nunca queda quieto ni choca con la canción.
 *
 *   light: cuánto late el foco · punch: empujón de cámara · decay: caída
 *   reach: hasta dónde se dibuja un golpe · tail: ningún golpe empieza tan
 *   cerca del final (la imagen fija, que es el último cuadro, no lleva ninguno)
 *   breath: fuerza y largo de la respiración (termina antes del final)
 */
const ACCENT = Object.freeze({
  light: 0.55,
  punch: 0.024,
  decay: 7,
  reach: 0.7,
  tail: 0.75,
  breath: { strength: 0.45, width: 1.3 },
})

/** Las llegadas del guion como golpes y una respiración en cada compás libre. */
function storyAccents(script, end) {
  const accents = script.hits
    .filter((at) => at <= end - ACCENT.tail)
    .map((at) => ({ at, strength: 1 }))
  for (
    let at = onBar(IMPACT + PULSE.bar);
    at <= end - ACCENT.breath.width - 0.05;
    at += PULSE.bar
  ) {
    // Un compás pegado a una llegada no suma: serían dos golpes en uno.
    if (script.hits.some((hit) => Math.abs(hit - at) < 0.9)) continue
    // En la subida al drop, silencio: el golpe se siente por contraste.
    if (script.drop != null && at > script.rise && at < script.drop) continue
    accents.push({ at, strength: ACCENT.breath.strength, soft: true })
  }
  return accents
}

/**
 * Cuánto pesan los acentos en `time` (0 entre medio). Con `soft: false`, solo
 * los golpes (lo que mueve la cámara).
 */
function accentLevel(time, accents, { soft = true } = {}) {
  let level = 0
  for (const accent of accents) {
    const since = time - accent.at
    if (since < 0) continue
    if (accent.soft) {
      // Sube y baja como una respiración: sin ataque, no se lee como golpe.
      if (soft && since < ACCENT.breath.width)
        level += accent.strength * Math.sin((Math.PI * since) / ACCENT.breath.width) ** 2
    } else if (since < ACCENT.reach) {
      level += accent.strength * Math.exp(-since * ACCENT.decay)
    }
  }
  return level
}

/** El haz se balancea apenas, como un foco colgado: dos ritmos que no coinciden. */
function beamSway(time) {
  return 0.014 * Math.sin(time * 0.37) + 0.006 * Math.sin(time * 0.91 + 1)
}

function drawLight(ctx, scene, time, travel) {
  const { dust, sprites } = scene
  // Con imagen de fondo los golpes de luz son más suaves: un cambio de brillo
  // sobre una foto con detalle es lo que peor comprime (ver `textured`).
  const kick = (scene.textured ? TEXTURED_KICK : 1) * (scene.intensity?.light ?? 1)
  const hit = accentLevel(time, scene.accents) * kick
  const level = beamLevel(time, hit, scene.script, kick)
  // Cuando se arma el cartel el aire se asienta: el polvo baja a la mitad y
  // el texto queda limpio (también en la imagen fija, que es el último cuadro).
  const calm = 1 - CALM * easeInOutSine(phase(time, scene.script.block, 2.4))
  const buffer = grainBuffer(scene)
  const planes = DEPTHS.map((_, depth) => depthOf(depth, travel))

  ctx.save()
  ctx.globalCompositeOperation = 'lighter'

  ctx.save()
  applyDepth(ctx, planes[DEPTH_MID])
  ctx.translate(CX, BEAM_TOP)
  ctx.rotate(beamSway(time))
  ctx.translate(-CX, -BEAM_TOP)
  ctx.globalAlpha = Math.min(1, level)
  ctx.drawImage(scene.beam, 0, 0)
  // El foco ya está a pleno: el latido del acento es una segunda pasada.
  if (hit > 0.02) {
    ctx.globalAlpha = Math.min(1, ACCENT.light * hit)
    ctx.drawImage(scene.beam, 0, 0)
  }
  ctx.restore()

  drawHaze(ctx, scene, time, Math.min(1, level) * easeInOutSine(phase(time, 0, OPENING.light)))

  for (const mote of dust.motes) {
    const plane = planes[mote.depth]
    const at = floatAt(mote, time)
    const x = placeX(at.x, plane)
    const y = placeY(at.y, plane)
    // Brilla donde la toca la luz (y se ve, más tenue, en todo el cuadro).
    let alpha = mote.alpha * level * calm * (0.2 + 0.8 * beamAt(at.x, at.y))
    if (mote.twinkle)
      alpha *= 1 + mote.twinkle * Math.sin(mote.wave + time * mote.twinkleRate * TAU)
    const r = mote.r * plane.scale
    // Destello: atrapa la luz un instante (un pico corto, no un parpadeo
    // parejo) y brilla más cuanto más adentro del haz está.
    let flare = 0
    if (mote.sparkle) {
      const wave = Math.max(0, Math.sin(mote.wave * 2.3 + time * mote.sparkle * TAU))
      flare = wave ** 14 * (0.3 + 0.7 * beamAt(at.x, at.y))
    }
    splat(buffer, x, y, r * (1 + 0.5 * flare), mote.tint, alpha * (1 + 2.5 * flare))
    // Halo suave alrededor de las motas que lo llevan (y del destello).
    if (mote.halo || flare > 0.05) {
      splat(buffer, x, y, r * (3 + 3 * flare), mote.tint, alpha * (0.06 + 0.22 * flare))
    }
  }
  flushGrainBuffer(buffer, ctx)

  for (const glint of dust.glints) {
    const at = floatAt(glint, time)
    const light = 0.25 + 0.75 * beamAt(at.x, at.y)
    const pulse = 0.55 + 0.45 * Math.sin(glint.wave + time * glint.pulse * TAU)
    const x = placeX(at.x, planes[DEPTH_MID])
    const y = placeY(at.y, planes[DEPTH_MID])
    // Núcleo y halo: la mota y su resplandor.
    drawSprite(ctx, sprites, glint.tint, x, y, glint.r * 5, 0.16 * light * pulse * level * calm)
    drawSprite(ctx, sprites, glint.tint, x, y, glint.r, 0.9 * light * pulse * level * calm)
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

// y 266: arriba de 250 los tapan la barra de progreso y el avatar de Instagram.
const HEADER = Object.freeze({ size: 96, gap: 64, y: 266, wordY: 414, wordSize: 20 })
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
    // Índice del escudo del torneo, si lo hay junto al de PLU.
    lead: logo && eventLogo ? marks.length - 1 : null,
  }
}

function drawMark(ctx, image, x, y, size, isPlu) {
  if (isPlu) ctx.drawImage(image, x, y, size, size)
  else drawContained(ctx, image, x, y, size)
}

/** Los escudos en una posición dada, sin efectos (también arma las máscaras). */
function drawMarksAt(ctx, lockup, boxes) {
  ctx.imageSmoothingQuality = 'high'
  boxes.forEach((box, index) =>
    drawMark(ctx, lockup.marks[index], box.x, box.y, box.size, lockup.hasPlu && index === 0),
  )
}

function drawLockup(ctx, scene, time) {
  const { lockup, fonts, labels } = scene
  const flight = easeInOutCubic(phase(time, scene.script.intro, INTRO.flight.duration))
  const introFade = 1 - phase(time, scene.script.intro - 0.05, 0.4)

  // Halo detrás del sello mientras está en el centro.
  if (introFade > 0 && lockup.marks.length) {
    const bloom = easeOutCubic(phase(time, IMPACT, 0.5)) * introFade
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
    // Antes del golpe ya están, chicos y tenues, mientras el polvo se junta
    // sobre ellos. Con el impacto se encienden de golpe, un 26 % más grandes,
    // y se asientan a su tamaño frenando. Uno apenas después del otro.
    const leads = lockup.lead === index
    const follows = lockup.lead != null && !leads
    const at = IMPACT + (lockup.lead == null ? index * 0.07 : follows ? LEAD.follow : 0)
    const before = time < at
    const charge = clamp01(time / at)
    let lit
    let grow
    if (leads) {
      // El escudo del torneo: casi encendido desde el primer cuadro, y se
      // achica a su lugar frenando, sin rebote (deja lugar antes de que entre
      // el de PLU).
      lit = LEAD.alpha + (1 - LEAD.alpha) * easeInOutSine(phase(time, 0, OPENING.light))
      grow = lerp(LEAD.scale, 1, easeOutCubic(phase(time, at, OPENING.slide)))
    } else if (follows) {
      // El de PLU entra a su lado con un fundido, apenas desde más grande.
      const fade = phase(time, at + OPENING.follow, OPENING.fade)
      lit = easeOutCubic(fade)
      grow = 1 + 0.06 * (1 - easeOutCubic(fade))
    } else {
      lit = before
        ? PRELIT.marks * (0.85 + 0.15 * charge)
        : PRELIT.marks + (1 - PRELIT.marks) * easeOutCubic(phase(time, at, 0.16))
      grow = before
        ? PRELIT.marksScale + 0.04 * charge
        : 1 + 0.26 * (1 - easeOutExpo(phase(time, at, 0.75)))
    }
    // El que abre arranca en el centro y se corre a su lugar con el golpe.
    const home = from.x + from.size / 2
    const startX = leads ? lerp(CX, home, easeOutCubic(phase(time, at, OPENING.slide))) : home
    const size = lerp(from.size * grow, to.size, flight)
    const cx = lerp(startX, to.x + to.size / 2, flight)
    const cy = lerp(from.y + from.size / 2, to.y + to.size / 2, flight)
    return { x: cx - size / 2, y: cy - size / 2, size, alpha: lit, cx, cy }
  })

  if (introFade > 0) {
    // Filete que se abre desde el centro debajo del sello, como un horizonte.
    const open = easeOutQuint(phase(time, IMPACT + 0.21, 1))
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

  // La marca en texto: aparece debajo del filete en la apertura y se apaga
  // mientras los escudos suben (en el encabezado los escudos alcanzan, y el
  // cartel queda con un renglón menos). Sin escudos, la marca es esto: queda.
  const words =
    easeOutCubic(phase(time, IMPACT + 0.31, 0.6)) *
    (lockup.marks.length ? 1 - easeOutCubic(clamp01(flight * 1.6)) : 1)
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

  if (flight === 0)
    drawSweep(
      ctx,
      lockup.introSweep,
      phase(time, INTRO.glint.start, INTRO.glint.duration),
      INTRO.glint.band,
    )
}

/**
 * El golpe de la apertura, sobre el fondo y debajo del cartel: un fogonazo
 * celeste que nace en el sello y se apaga enseguida, y una onda de luz que
 * sale de ahí hasta pasar los bordes.
 */
function drawImpact(ctx, scene, time) {
  // El drop: el número que aterriza (la apertura ya no tiene golpe: es un
  // encendido, ver OPENING).
  const kick = (scene.textured ? TEXTURED_KICK : 1) * (scene.intensity?.burst ?? 1)
  if (scene.script.drop != null)
    drawBurst(ctx, time - scene.script.drop, CX, STAGE_Y, 300, Math.min(1, DROP.burst * kick))
}

/**
 * Un golpe: fogonazo, destello anamórfico y onda de luz que sale desde
 * `from` px del centro (x, y) hasta pasar los bordes. `since` son los
 * segundos desde el golpe; `strength` escala el brillo.
 */
function drawBurst(ctx, since, x, y, from, strength) {
  if (since < 0 || since > 1.6) return
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'

  const flash = Math.exp(-since * 7) * strength
  if (flash > 0.01) {
    const r = 760
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r)
    glow.addColorStop(0, 'rgba(245, 250, 255, 0.75)')
    glow.addColorStop(0.16, 'rgba(117, 191, 234, 0.32)')
    glow.addColorStop(0.5, 'rgba(117, 191, 234, 0.06)')
    glow.addColorStop(1, 'rgba(117, 191, 234, 0)')
    ctx.globalAlpha = Math.min(1, flash)
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
  }

  // El destello se estira desde el centro en un instante y se apaga despacio.
  // Hasta casi el medio ancho: cruzando todo el cuadro se leía como efecto.
  drawFlare(
    ctx,
    x,
    y,
    Math.exp(-since * 2.6) * strength,
    lerp(160, WIDTH * 0.42, easeOutExpo(clamp01(since / 0.35))),
  )

  ctx.restore()
}

/**
 * Destello anamórfico: una línea de luz horizontal que cruza el cuadro por
 * (x, y), con un núcleo fino y un resplandor ancho, como el reflejo de una
 * lente de cine. `strength` de 0 a 1; `reach` es el medio ancho.
 */
function drawFlare(ctx, x, y, strength, reach = WIDTH) {
  if (strength <= 0.01) return
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  const across = ctx.createLinearGradient(x - reach, 0, x + reach, 0)
  across.addColorStop(0, 'rgba(117, 191, 234, 0)')
  across.addColorStop(0.35, 'rgba(117, 191, 234, 0.35)')
  across.addColorStop(0.5, 'rgba(245, 250, 255, 1)')
  across.addColorStop(0.65, 'rgba(117, 191, 234, 0.35)')
  across.addColorStop(1, 'rgba(117, 191, 234, 0)')
  ctx.fillStyle = across
  // Resplandor ancho y tenue, después el núcleo fino.
  ctx.globalAlpha = 0.16 * strength
  ctx.fillRect(x - reach, y - 26, reach * 2, 52)
  ctx.globalAlpha = 0.32 * strength
  ctx.fillRect(x - reach, y - 7, reach * 2, 14)
  ctx.globalAlpha = 0.9 * strength
  ctx.fillRect(x - reach, y - 1.5, reach * 2, 3)
  ctx.restore()
}

/** Golpe de cámara de un golpe: el plano entra apenas más cerca y vuelve. */
function burstPunch(since, amount) {
  if (since < 0 || since > 0.7) return 0
  return amount * (1 - easeOutExpo(since / 0.7))
}

/** Sacudón de un golpe: unos cuadros de temblor que se apagan enseguida. */
function burstShake(since, amount) {
  if (since < 0 || since > 0.7) return { x: 0, y: 0 }
  const decay = Math.exp(-since * 8) * amount
  return { x: 16 * decay * Math.sin(since * 67), y: 11 * decay * Math.cos(since * 53) }
}

/**
 * El drop (el número que aterriza en 7, 15 y 20 s): el segundo golpe del
 * video, el más fuerte después de la apertura. Antes, la subida: el foco baja
 * un poco y los acentos se callan, así el golpe se siente.
 *   burst: brillo del fogonazo y la onda · punch/shake: cámara · light: foco
 *   dim: cuánto baja el foco en la subida
 */
const DROP = Object.freeze({ burst: 0.55, punch: 0.03, shake: 0.5, light: 0.8, dim: 0.28 })

// ---- El nombre ------------------------------------------------------------------
//
// La presentación del atleta, el momento más personal de la pieza. Un
// bloque editorial en el tercio inferior, alineado a la izquierda (deja ver
// la foto y rompe la simetría del resto):
//   - el nombre, chico y en celeste, con el interletrado que se cierra;
//   - el apellido, grande y en el material satinado, que sube por su línea
//     de corte apenas después (anticipa y frena, sin rebote).
// Lo cruza un reflejo dorado y sale hacia arriba por sus líneas mientras la
// cuenta entra desde abajo (el relevo: ningún cuadro queda vacío). Un nombre
// de una sola palabra va entero en el renglón grande.
//   enter: lo que tarda en subir · leave: lo que tarda en salir
//   handoff: cuánto antes de la cuenta empieza a salir (casi todo el `leave`)
//   baseline: el renglón del apellido · first: tamaño del nombre

const NAME = Object.freeze({
  enter: 0.85,
  leave: 0.45,
  handoff: 0.4,
  baseline: 1500,
  first: { size: 72, spacing: 16, open: 40, gap: 34 },
  big: { maxSize: 300, minSize: 64 },
})
const NAME_LEFT = (WIDTH - TEXT_WIDTH) / 2

// Partículas de apellido: van pegadas a la palabra que sigue ("DI SANTO",
// "DE LA FUENTE"), nunca solas al final de un renglón.
const NAME_PARTICLES = new Set([
  'DA',
  'DE',
  'DEL',
  'DI',
  'DO',
  'DOS',
  'DU',
  'LA',
  'LAS',
  'LE',
  'LOS',
  'VAN',
  'VON',
  'Y',
])

/**
 * El nombre en dos renglones parejos (nombre / apellido) y lo más grande que
 * entra: "AGUSTIN / DI SANTO", no "AGUSTIN DI / SANTO". Una sola palabra va
 * en un renglón.
 */
function fitNameLines(ctx, text, { family, maxSize, minSize, maxWidth }) {
  const units = []
  let pending = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = pending ? `${pending} ${word}` : word
    if (NAME_PARTICLES.has(word)) pending = joined
    else {
      units.push(joined)
      pending = ''
    }
  }
  if (pending) {
    if (units.length) units[units.length - 1] += ` ${pending}`
    else units.push(pending)
  }
  ctx.font = `${HEADLINE_WEIGHT} ${maxSize}px ${family}`
  const widthOf = (words) => ctx.measureText(words.join(' ')).width
  let lines = [units.join(' ')]
  if (units.length > 1) {
    let best = Infinity
    for (let cut = 1; cut < units.length; cut += 1) {
      const widest = Math.max(widthOf(units.slice(0, cut)), widthOf(units.slice(cut)))
      if (widest < best) {
        best = widest
        lines = [units.slice(0, cut).join(' '), units.slice(cut).join(' ')]
      }
    }
  }
  const widest = Math.max(...lines.map((line) => ctx.measureText(line).width))
  const size = Math.max(minSize, Math.min(maxSize, Math.floor((maxSize * maxWidth) / widest)))
  return { size, lines }
}

function buildNameReveal(name, display) {
  const text = String(name ?? '')
    .trim()
    .toUpperCase()
  if (!text) return null
  const measure = makeCanvas(8, 8).getContext('2d')
  // Nombre / apellido con el mismo corte parejo de siempre ("AGUSTÍN" /
  // "DI SANTO"); una sola palabra va toda en el renglón grande.
  const split = fitNameLines(measure, text, {
    family: display,
    maxSize: NAME.big.maxSize,
    minSize: NAME.big.minSize,
    maxWidth: TEXT_WIDTH,
  })
  const first = split.lines.length > 1 ? split.lines[0] : ''
  const last = split.lines.at(-1)
  const bigFont = (size) => `${HEADLINE_WEIGHT} ${size}px ${display}`
  measure.font = bigFont(NAME.big.maxSize)
  const size = Math.max(
    NAME.big.minSize,
    Math.min(
      NAME.big.maxSize,
      Math.floor((NAME.big.maxSize * TEXT_WIDTH) / measure.measureText(last).width),
    ),
  )
  const baseline = NAME.baseline
  const bigTop = Math.floor(baseline - size * 0.98)
  const bigBox = {
    x: 0,
    y: bigTop,
    width: WIDTH,
    height: Math.ceil(baseline + size * 0.08) - bigTop,
  }

  // El nombre chico: lo que entra en el ancho con su interletrado.
  measure.font = `600 ${NAME.first.size}px ${display}`
  const firstSize = first
    ? Math.min(
        NAME.first.size,
        Math.floor(
          (NAME.first.size * TEXT_WIDTH) / trackedWidth(measure, first, NAME.first.spacing),
        ),
      )
    : 0
  const firstBaseline = bigTop - NAME.first.gap + firstSize * 0.08

  // El apellido una vez, en su material.
  const layer = makeCanvas(WIDTH, bigBox.height)
  const lctx = layer.getContext('2d')
  lctx.translate(0, -bigBox.y)
  lctx.font = bigFont(size)
  lctx.textAlign = 'left'
  lctx.textBaseline = 'alphabetic'
  lctx.fillStyle = metal(lctx, ICE, baseline, size)
  lctx.fillText(last, NAME_LEFT, baseline)

  return {
    first,
    firstSize,
    firstBaseline,
    family: display,
    layer,
    box: bigBox,
    sweep: buildSweep((c) => {
      c.font = bigFont(size)
      c.textAlign = 'left'
      c.fillStyle = ICE
      c.fillText(last, NAME_LEFT, baseline)
    }, bigBox),
  }
}

function drawNameReveal(ctx, scene, time) {
  const reveal = scene.nameReveal
  const cue = scene.script.name
  if (!reveal || !cue || time < cue.start) return
  const count = scene.countHero && scene.script.count
  const leaveAt = count ? count.start - NAME.handoff : cue.out
  const leave = easeInCubic(phase(time, leaveAt, NAME.leave))
  if (leave >= 1) return
  const { box, layer } = reveal

  // Un empujón lento hacia la cámara mientras está a la vista.
  const push = 1 + 0.03 * easeOutCubic(phase(time, cue.lit, cue.out - cue.lit + 0.8))
  ctx.save()
  ctx.translate(NAME_LEFT, NAME.baseline)
  ctx.scale(push, push)
  ctx.translate(-NAME_LEFT, -NAME.baseline)

  // El nombre chico: aparece con el interletrado abierto y lo cierra.
  if (reveal.first) {
    const p = phase(time, cue.start, NAME.enter)
    const out = easeInCubic(phase(time, leaveAt, NAME.leave * 0.8))
    const alpha = easeOutCubic(clamp01(p * 1.5)) * (1 - out)
    if (alpha > 0) {
      ctx.save()
      ctx.globalAlpha = alpha
      ctx.font = `600 ${reveal.firstSize}px ${reveal.family}`
      ctx.fillStyle = SKY
      const spacing = NAME.first.spacing + NAME.first.open * (1 - easeOutExpo(p))
      tracked(ctx, reveal.first, NAME_LEFT, reveal.firstBaseline - out * 40, spacing)
      ctx.restore()
    }
  }

  // El apellido: entra por la línea de abajo y sale por la de arriba.
  const enter = easeOutExpo(phase(time, cue.start + 0.14, NAME.enter))
  if (enter > 0) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, box.y, WIDTH, box.height)
    ctx.clip()
    ctx.globalAlpha = easeOutCubic(clamp01(enter * 1.6)) * (1 - 0.5 * leave)
    ctx.drawImage(layer, box.x, box.y + (1 - enter) * box.height * 0.7 - leave * box.height * 0.8)
    ctx.restore()
    if (leave <= 0) drawSweep(ctx, reveal.sweep, phase(time, cue.lit + 0.2, 1.05), 150)
  }
  ctx.restore()
}

// ---- La cuenta regresiva, protagonista ---------------------------------------
//
// Cuando el nombre sale, el centro queda para el dato que más se comparte:
// cuántos días faltan. Es una frase en tres tiempos, sin cifras de relleno:
//   1. la anticipación: "FALTAN" se asienta solo arriba y debajo se abre un
//      filete despacio, la línea de la que va a salir el número;
//   2. el golpe (`land`): el número real sube desde esa línea, entero (una
//      cifra recortada se lee como otra), y cae en el tiempo; el filete se
//      apaga y entra "DÍAS";
//   3. el número quieto se acerca apenas a la cámara y toda la frase sale
//      hacia arriba, como el nombre, mientras el cartel se arma (la cuenta
//      vuelve ahí como remate, en su propio renglón).
// "ES HOY" y "ES MAÑANA" no tienen número: suben enteros desde su línea.
//   word: lo que tarda una palabra en asentarse · rise: lo que tarda el
//   número en subir · lead: cuánto antes del golpe empieza a subir (cae en el
//   tiempo ya casi entero) · exit: lo que tarda la salida
const COUNT = Object.freeze({ word: 0.95, rise: 0.55, lead: 0.12, exit: 0.4, flash: 0.32 })

function buildCountHero(ctx, countdown, { display }) {
  const text = String(countdown?.text ?? '').toUpperCase()
  if (!text) return null
  const parts = splitCountdown(text, String(countdown.value ?? ''))
  if (!parts.digits.length) {
    const fit = fitHeadline(ctx, text, {
      family: display,
      maxSize: 250,
      minSize: 120,
      maxWidth: TEXT_WIDTH,
      maxLines: 2,
    })
    const leading = fit.size * 0.92
    const first = STAGE_Y - ((fit.lines.length - 1) * leading) / 2 + fit.size * 0.36
    return { parts, fit, baselines: fit.lines.map((_, index) => first + index * leading) }
  }
  const value = parts.digits.join('')
  const size = fitSize(ctx, value, {
    weight: 600,
    family: display,
    size: HERO.size,
    minSize: 240,
    maxWidth: TEXT_WIDTH,
  })
  ctx.font = `600 ${size}px ${display}`
  const cell = ctx.measureText('0').width
  const left = CX - (cell * parts.digits.length) / 2
  const xs = parts.digits.map((_, index) => left + cell * (index + 0.5))
  // Barlow: la cifra mide ~0,7 de su cuerpo; el número queda centrado en el escenario.
  const baseline = STAGE_Y + size * 0.35
  const capTop = baseline - size * 0.7
  const before = parts.before.trim()
  const after = parts.after.trim()
  // "FALTAN" y "DÍAS" en el mismo cuerpo, uno arriba y otro abajo del número:
  // una sola frase que se lee de corrido.
  const fitWord = (word) =>
    word
      ? fitSize(ctx, word, {
          weight: 600,
          family: display,
          size: 118,
          minSize: 64,
          maxWidth: TEXT_WIDTH,
          spacing: 14,
        })
      : 118
  const wordSize = Math.min(fitWord(before), fitWord(after))
  const hero = {
    parts,
    size,
    xs,
    baseline,
    wordSize,
    before: before && { text: before, y: capTop - 44 },
    after: after && { text: after, y: baseline + wordSize + 34 },
    // La línea de la que sale el número: apenas debajo del pie de las cifras.
    line: { y: baseline + 14, half: (cell * parts.digits.length) / 2 + 70 },
    family: display,
  }
  hero.sweep = buildSweep(
    (c) => {
      c.font = `600 ${size}px ${display}`
      c.fillStyle = ICE
      c.textAlign = 'center'
      parts.digits.forEach((digit, index) => c.fillText(digit, xs[index], baseline))
    },
    { x: 0, y: capTop - 20, width: WIDTH, height: size * 0.7 + 40 },
  )
  return hero
}

/**
 * Una palabra que se asienta: entra con el interletrado abierto y un poco
 * corrida, y se cierra hasta su medida (el mismo gesto que el titular).
 * `from` es de dónde llega en y (positivo: desde abajo).
 */
function drawSettlingWord(ctx, text, y, p, { size, family, spacing, from }) {
  if (p <= 0) return
  const e = easeOutQuint(p)
  ctx.save()
  ctx.globalAlpha *= easeOutCubic(clamp01(p * 1.7))
  ctx.font = `600 ${size}px ${family}`
  ctx.fillStyle = ICE
  ctx.textAlign = 'center'
  trackedCenter(ctx, text, CX, y + (1 - e) * from, spacing + (1 - e) * 26)
  ctx.restore()
}

/** El acercamiento lento del número quieto; se congela cuando empieza a salir. */
function heroPush(time, cue) {
  return 1 + 0.035 * easeInOutSine(phase(Math.min(time, cue.leave), cue.land, cue.leave - cue.land))
}

/** Cuándo empieza a salir la cuenta: antes que el turno (va arriba) y antes de que entre el titular. */
function countExitAt(scene) {
  const cue = scene.script.count
  return cue.leave - 0.3
}

function drawCountHero(ctx, scene, time) {
  const hero = scene.countHero
  const cue = scene.script.count
  if (!hero || !cue || time < cue.start) return
  const { display } = scene.fonts
  // La salida: hacia arriba y apagándose, como el nombre y el turno.
  const away = easeInCubic(phase(time, countExitAt(scene), COUNT.exit))
  if (away >= 1) return

  // Con turno, la cuenta se achica y sube para dejarle lugar (ver heroLift).
  const { m, dy } = heroLift(time, scene.script)
  ctx.save()
  ctx.globalAlpha = 1 - away
  ctx.translate(CX, STAGE_Y + dy - away * 80)
  ctx.scale(m, m)
  ctx.translate(-CX, -STAGE_Y)

  // Sin número ("ES HOY"): cada renglón sube desde su propia línea.
  if (!hero.parts.digits.length) {
    ctx.font = `${HEADLINE_WEIGHT} ${hero.fit.size}px ${display}`
    ctx.textAlign = 'center'
    hero.fit.lines.forEach((line, index) => {
      const r = easeOutQuint(phase(time, cue.start + 0.1 + index * 0.16, COUNT.rise + 0.2))
      if (r <= 0) return
      const baseline = hero.baselines[index]
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, baseline - hero.fit.size, WIDTH, hero.fit.size * 1.12)
      ctx.clip()
      ctx.fillStyle = metal(ctx, ICE, baseline, hero.fit.size)
      ctx.fillText(line, CX, baseline + (1 - r) * hero.fit.size * 0.9)
      ctx.restore()
    })
    ctx.restore()
    return
  }

  // 1. La anticipación: "FALTAN" se asienta y el filete se abre despacio
  //    hasta el golpe.
  if (hero.before) {
    drawSettlingWord(
      ctx,
      hero.before.text,
      hero.before.y,
      phase(time, cue.start + 0.05, COUNT.word),
      {
        size: hero.wordSize,
        family: hero.family,
        spacing: 14,
        from: -16,
      },
    )
  }
  const open = easeInOutSine(phase(time, cue.start + 0.25, cue.land - cue.start - 0.25))
  const fade = 1 - easeOutCubic(phase(time, cue.land + 0.05, 0.6))
  if (open > 0 && fade > 0) {
    ctx.save()
    ctx.globalAlpha *= fade
    const w = hero.line.half * open
    const rule = ctx.createLinearGradient(CX - w, 0, CX + w, 0)
    rule.addColorStop(0, 'rgba(117, 191, 234, 0)')
    rule.addColorStop(0.5, 'rgba(245, 250, 255, 0.9)')
    rule.addColorStop(1, 'rgba(117, 191, 234, 0)')
    ctx.fillStyle = rule
    ctx.fillRect(CX - w, hero.line.y - 1, w * 2, 3)
    ctx.restore()
  }

  // 2. El golpe: el número sube desde la línea. Al pegar el tiempo ya está
  //    casi entero y se asienta en lo que queda.
  const rise = easeOutQuint(phase(time, cue.land - COUNT.lead, COUNT.rise))
  if (rise > 0) {
    const scale = heroPush(time, cue) * lerp(0.94, 1, rise)
    ctx.save()
    ctx.translate(CX, STAGE_Y)
    ctx.scale(scale, scale)
    ctx.translate(-CX, -STAGE_Y + (1 - rise) * 70)
    // Entera siempre, nunca recortada: una cifra a medias se lee como otra
    // (la mitad de arriba de un 3 es un 7). Sube poco y se enciende.
    ctx.globalAlpha *= easeOutCubic(clamp01(rise * 1.4))
    ctx.font = `600 ${hero.size}px ${display}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = metal(ctx, ICE, hero.baseline, hero.size)
    hero.parts.digits.forEach((digit, index) => ctx.fillText(digit, hero.xs[index], hero.baseline))
    // Al pegar, las cifras se encienden celestes un instante. Un halo, no un
    // fogonazo: con más el número se quema en blanco justo en el golpe.
    const since = time - cue.land
    const flash = since >= 0 ? Math.exp(-since * 5) : 0
    if (flash > 0.02) {
      ctx.globalCompositeOperation = 'lighter'
      ctx.shadowColor = SKY
      ctx.shadowBlur = 40
      ctx.globalAlpha *= COUNT.flash * flash
      hero.parts.digits.forEach((digit, index) =>
        ctx.fillText(digit, hero.xs[index], hero.baseline),
      )
    }
    ctx.restore()
    // El reflejo cruza el número ya quieto.
    ctx.save()
    ctx.translate(CX, STAGE_Y)
    ctx.scale(scale, scale)
    ctx.translate(-CX, -STAGE_Y)
    drawSweep(ctx, hero.sweep, phase(time, cue.land + 0.35, 0.95), 160)
    ctx.restore()
  }

  // 3. "DÍAS" cierra la frase después del golpe, desde abajo.
  if (hero.after) {
    drawSettlingWord(
      ctx,
      hero.after.text,
      hero.after.y,
      phase(time, cue.land + 0.14, COUNT.word * 0.8),
      {
        size: hero.wordSize,
        family: hero.family,
        spacing: 14,
        from: 16,
      },
    )
  }
  ctx.restore()
}

// ---- El turno del atleta ------------------------------------------------------
//
// Después del golpe del número, su turno: "SÁB 12 DIC · 10:30", la tanda y la
// plataforma, y su categoría. Es lo que hace que la historia sea SUYA y no la
// de cualquier inscripto. Los tiempos los da `script.schedule` ({ start, lit,
// out }); en las duraciones cortas no hay tramo y el turno queda solo en el
// cartel. Mientras dura, "FALTAN / 3 / DÍAS" se achica y sube como un bloque,
// y al terminar el número vuela al cartel desde ahí.

const LIFT = Object.freeze({ scale: 0.46, rise: -260, duration: 0.6 })

/** Cuánto se achicó (`m`) y subió (`dy`) la cuenta protagonista para dejarle lugar al turno. */
function heroLift(time, script) {
  const cue = script.schedule
  if (!cue || !script.count) return { m: 1, dy: 0 }
  const a = easeInOutCubic(phase(time, cue.start, LIFT.duration))
  return { m: lerp(1, LIFT.scale, a), dy: LIFT.rise * a }
}

/** Mide el turno una vez por escena; null si la inscripción todavía no tiene día. */
function buildScheduleHero(ctx, event, { display }, { withCount }) {
  const slot = event?.slot
  if (!slot?.day) return null
  const day = [slot.day, slot.time].filter(Boolean).join(' · ').toUpperCase()
  const sub = [slot.session, slot.platform].filter(Boolean).join(' · ').toUpperCase()
  const cls = competitorClass(event)
  const rows = [
    {
      kind: 'day',
      text: day,
      size: fitSize(ctx, day, {
        weight: 600,
        family: display,
        size: 124,
        minSize: 64,
        maxWidth: TEXT_WIDTH,
        spacing: 4,
      }),
      spacing: 4,
    },
    sub && {
      kind: 'sub',
      text: sub,
      size: fitSize(ctx, sub, {
        weight: 600,
        family: display,
        size: 56,
        minSize: 34,
        maxWidth: TEXT_WIDTH,
        spacing: 8,
      }),
      spacing: 8,
    },
    classText(cls) && {
      kind: 'class',
      text: classText(cls),
      parts: cls,
      size: fitSize(ctx, classText(cls), {
        weight: 600,
        family: display,
        size: 48,
        minSize: 30,
        maxWidth: TEXT_WIDTH,
        spacing: 5,
      }),
      spacing: 5,
    },
  ].filter(Boolean)
  // Cada renglón ocupa su cuerpo y un aire proporcional; entre el turno y la
  // categoría, un filete.
  const gapAfter = { day: 0.42, sub: 0.9, class: 0 }
  const total = rows.reduce((sum, row) => sum + row.size * (0.78 + gapAfter[row.kind]), 0)
  // Con la cuenta arriba, el turno va debajo de ella; sin cuenta, al centro.
  let y = withCount ? 960 : STAGE_Y - total / 2
  for (const row of rows) {
    row.baseline = y + row.size * 0.78
    y = row.baseline + row.size * gapAfter[row.kind]
  }
  const dayRow = rows[0]
  const classIndex = rows.findIndex((row) => row.kind === 'class')
  // El filete va a mitad de camino entre el turno y la categoría.
  const rule =
    classIndex > 0
      ? (rows[classIndex - 1].baseline + rows[classIndex].baseline - rows[classIndex].size * 0.78) /
        2
      : null
  return {
    rows,
    family: display,
    rule,
    sweep: buildSweep(
      (c) => {
        c.font = `600 ${dayRow.size}px ${display}`
        c.fillStyle = ICE
        trackedCenter(c, dayRow.text, CX, dayRow.baseline, dayRow.spacing)
      },
      { x: 0, y: dayRow.baseline - dayRow.size * 0.8, width: WIDTH, height: dayRow.size * 0.95 },
    ),
  }
}

function drawScheduleHero(ctx, scene, time) {
  const hero = scene.scheduleHero
  const cue = scene.script.schedule
  if (!hero || !cue || time < cue.start || time > cue.out + 0.5) return
  // La salida: renglón por renglón hacia arriba, el de arriba primero, apenas
  // antes de que el número salga volando al cartel (así el vuelo no cruza
  // texto y el cuadro nunca queda vacío).
  const goneAt = (index) => easeInCubic(phase(time, cue.out - 0.15 + index * 0.05, 0.32))
  const gone = goneAt(0)
  ctx.save()
  ctx.textBaseline = 'alphabetic'
  hero.rows.forEach((row, index) => {
    // Entran escalonados, cerrando el interletrado como el titular.
    const p = phase(time, cue.start + 0.4 + index * 0.12, 0.7)
    if (p <= 0) return
    const e = easeOutQuint(p)
    const away = goneAt(index)
    ctx.globalAlpha = easeOutCubic(clamp01(p * 1.6)) * (1 - away)
    if (ctx.globalAlpha <= 0) return
    ctx.font = `600 ${row.size}px ${hero.family}`
    const y = row.baseline + (1 - e) * 18 - away * 70
    const spacing = row.spacing + (1 - e) * 16
    if (row.kind === 'class') {
      drawClassLine(ctx, row.parts, y, spacing)
      return
    }
    ctx.fillStyle = row.kind === 'sub' ? SKY : ICE
    trackedCenter(ctx, row.text, CX, y, spacing)
  })
  // El filete entre el turno y la categoría se abre desde el centro.
  if (hero.rule != null) {
    const w = easeOutQuint(phase(time, cue.start + 0.35, 0.8)) * 70
    ctx.globalAlpha = 1 - gone
    ctx.fillStyle = HAIRLINE
    ctx.fillRect(CX - w, hero.rule, w * 2, 1.5)
  }
  ctx.restore()
  // En el tiempo fuerte, un reflejo cruza el día.
  drawSweep(ctx, hero.sweep, phase(time, cue.lit, 0.9), 140)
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
  // Los remates (la cuenta regresiva) entran cuando terminó el resto de la
  // pila, aunque estén en el medio: su `start` cuenta desde ese momento.
  const end = clock.t
  for (const entry of items) {
    if (entry.finale) entry.start += end + 0.25
  }
  return { items, end }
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
          c.font = `600 28px ${body}`
          trackedCenter(c, text, CX, y + 24, 9 + (1 - easeOutCubic(p)) * 10)
        }),
      ]
    },
  }
}

/**
 * El titular entra entero, con el interletrado abierto, y se cierra hasta su
 * medida (el "tracking in" de los títulos de cine): las letras nunca aparecen
 * cortadas. Mientras se cierra lo envuelve un encendido celeste que se apaga
 * al asentarse. El último cuadro dibuja el renglón entero; las letras van en
 * la posición del prefijo medido, así no hay salto al terminar.
 *
 *   open: cuánto más ancho entra el renglón · settle: lo que tarda en cerrarse
 *   glow: brillo máximo del encendido · fade: qué tan rápido se apaga
 */
const LETTERS = Object.freeze({ open: 0.26, settle: 1.15, glow: 0.36, fade: 4 })

function headlineBlock(fit, { family, color }) {
  const { size, lines } = fit
  const font = `${HEADLINE_WEIGHT} ${size}px ${family}`
  const length = LETTERS.settle + 0.4
  return {
    height: lines.length * size * 0.9 + 8,
    build: (y, clock) => {
      const start = clock.t
      clock.t += lines.length * 0.12 + 0.18
      return lines.map((line, index) => {
        const baseline = y + size * 0.8 + index * size * 0.9
        const lineColor = typeof color === 'function' ? color(index) : color
        const clipTop = baseline - size * 0.98
        const clipBottom = baseline + size * 0.14
        // Medidas y el brillo del renglón entero ya desenfocado: se arman la
        // primera vez y cada letra recorta su parte (desenfocar en cada cuadro
        // costaba 4 veces el cuadro entero).
        let glyphs = null
        let halo = null
        const pad = Math.ceil(size * 0.4)
        const layout = (c) => {
          if (glyphs) return glyphs
          const chars = [...line]
          const total = c.measureText(line).width
          const left = CX - total / 2
          glyphs = chars.map((ch, i) => {
            const x = left + c.measureText(chars.slice(0, i).join('')).width
            return { ch, x, w: c.measureText(ch).width }
          })
          halo = makeCanvas(WIDTH, Math.ceil(clipBottom - clipTop) + pad * 2)
          const hctx = halo.getContext('2d')
          if (hctx) {
            hctx.font = font
            hctx.textAlign = 'center'
            hctx.fillStyle = SKY
            hctx.shadowColor = SKY
            hctx.shadowBlur = size * 0.22
            hctx.fillText(line, CX, baseline - clipTop + pad)
          } else {
            halo = null
          }
          return glyphs
        }
        return item(
          start + index * 0.14,
          length,
          'raw',
          (c, p = 1) => {
            c.fillStyle = metal(c, lineColor, baseline, size)
            c.font = font
            if (p >= 1) {
              c.textAlign = 'center'
              c.fillText(line, CX, baseline)
              return
            }
            const t = p * length
            const q = phase(t, 0, LETTERS.settle)
            const close = easeOutQuint(q)
            // Cada letra se corre desde el centro lo que le falta cerrar.
            const spread = LETTERS.open * (1 - close)
            const lift = (1 - close) * size * 0.06
            const shift = (glyph) => (glyph.x + glyph.w / 2 - CX) * spread
            const base = c.globalAlpha
            c.textAlign = 'left'
            c.globalAlpha = base * easeOutCubic(clamp01(q * 1.8))
            for (const glyph of layout(c))
              c.fillText(glyph.ch, glyph.x + shift(glyph), baseline + lift)
            c.globalAlpha = base
            // El encendido: crece con el renglón y se apaga al asentarse.
            if (!halo) return
            const glow =
              clamp01(q * 2.5) * Math.exp(-Math.max(0, t - LETTERS.settle * 0.4) * LETTERS.fade)
            if (glow < 0.02) return
            c.save()
            c.globalCompositeOperation = 'lighter'
            c.globalAlpha = base * LETTERS.glow * glow
            for (const glyph of glyphs) {
              const sx = Math.max(0, Math.floor(glyph.x - pad / 2))
              const sw = Math.min(WIDTH, Math.ceil(glyph.x + glyph.w + pad / 2)) - sx
              c.drawImage(
                halo,
                sx,
                0,
                sw,
                halo.height,
                sx + shift(glyph),
                clipTop - pad + lift,
                sw,
                halo.height,
              )
            }
            c.restore()
          },
          { clipTop, clipBottom, lift: size * 0.9, headline: true },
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
function lineBlock(
  ctx,
  text,
  { height, offset, weight, family, size, minSize, color, spacing = 0, upper = false },
) {
  if (!text) return spacer(0)
  const value = upper ? String(text).toUpperCase() : String(text)
  const fitted = fitSize(ctx, value, {
    weight,
    family,
    size,
    minSize,
    maxWidth: TEXT_WIDTH,
    spacing,
  })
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

/** "FALTAN 4 DÍAS" → { before: 'FALTAN ', digits: ['4'], after: ' DÍAS' }. */
function splitCountdown(text, value) {
  const at = value ? text.indexOf(value) : -1
  return at >= 0
    ? { before: text.slice(0, at), digits: [...value], after: text.slice(at + value.length) }
    : { before: text, digits: [], after: '' }
}

/**
 * Cuenta regresiva del cartel: "—— FALTAN 3 DÍAS ——", el remate de la pila.
 * Entra en su turno, como los demás renglones: las palabras se acercan desde
 * los costados, los filetes se abren hacia afuera y el número sube desde su
 * línea en celeste (el mismo gesto que el número gigante). "ES HOY" o "ES
 * MAÑANA" no tienen número: entran las palabras solas.
 */
function countdownBlock(ctx, countdown, { display }) {
  const text = String(countdown?.text ?? '').toUpperCase()
  if (!text) return spacer(0)
  const parts = splitCountdown(text, String(countdown.value ?? ''))
  const spacing = 6
  const size = fitSize(ctx, text, {
    weight: 600,
    family: display,
    size: 50,
    minSize: 36,
    maxWidth: TEXT_WIDTH - 160,
    spacing,
  })
  ctx.font = `600 ${size}px ${display}`
  // Cada cifra ocupa la celda de un "0".
  const cell = ctx.measureText('0').width + spacing
  const beforeWidth = parts.before ? trackedWidth(ctx, parts.before, spacing) + spacing : 0
  const afterWidth = parts.after ? trackedWidth(ctx, parts.after, spacing) : 0
  const textWidth = beforeWidth + parts.digits.length * cell + afterWidth
  const lineHeight = Math.round(size * 1.5)

  return {
    height: lineHeight,
    build: (y, clock) => {
      const start = clock.t
      clock.t += 0.16
      const middle = y + lineHeight / 2
      const baseline = middle + size * 0.34
      const left = CX - textWidth / 2
      const xs = parts.digits.map(
        (_, index) => left + beforeWidth + index * cell + (cell - spacing) / 2,
      )
      const rule = { gap: Math.round(size * 0.75), length: Math.round(size * 1.3) }
      const drawWords = (c) => {
        c.font = `600 ${size}px ${display}`
        c.fillStyle = ICE
        c.textAlign = 'left'
        if (parts.before) tracked(c, parts.before, left, baseline, spacing)
        if (parts.after)
          tracked(
            c,
            parts.after,
            left + beforeWidth + parts.digits.length * cell,
            baseline,
            spacing,
          )
      }
      const drawDigits = (c, rise) => {
        c.font = `600 ${size}px ${display}`
        c.fillStyle = SKY
        c.textAlign = 'center'
        parts.digits.forEach((digit, index) =>
          c.fillText(digit, xs[index], baseline + (1 - rise) * size * 0.35),
        )
      }
      return [
        item(start, 1.1, 'raw', (c, p = 1) => {
          const e = easeOutQuint(p)
          const base = c.globalAlpha
          // Los filetes, hacia afuera.
          c.strokeStyle = 'rgba(117, 191, 234, 0.55)'
          c.lineWidth = 1.5
          c.globalAlpha = base * clamp01(p * 2)
          c.beginPath()
          c.moveTo(left - rule.gap, middle)
          c.lineTo(left - rule.gap - rule.length * e, middle)
          c.moveTo(left + textWidth + rule.gap, middle)
          c.lineTo(left + textWidth + rule.gap + rule.length * e, middle)
          c.stroke()
          // Las palabras se acercan al número desde los costados.
          c.globalAlpha = base * easeOutCubic(clamp01(p * 1.6))
          const near = (1 - e) * 26
          c.save()
          c.beginPath()
          c.rect(0, y, left + beforeWidth, lineHeight)
          c.clip()
          c.translate(-near, 0)
          drawWords(c)
          c.restore()
          c.save()
          c.beginPath()
          c.rect(left + beforeWidth, y, WIDTH, lineHeight)
          c.clip()
          c.translate(near, 0)
          drawWords(c)
          c.restore()
          // El número sube un poco después de las palabras, entero (una cifra
          // recortada se lee como otra).
          if (!parts.digits.length) return
          const rise = easeOutQuint(clamp01((p - 0.18) / 0.6))
          if (rise <= 0) return
          c.globalAlpha = base * easeOutCubic(clamp01(rise * 1.4))
          drawDigits(c, rise)
        }),
      ]
    },
  }
}

/**
 * El nombre del atleta, segundo en tamaño después del torneo: es su historia
 * y tiene que leerse de un vistazo. En la tipografía del titular, mayúscula y
 * con aire entre letras; entra entero y cierra el interletrado.
 */
const NAME_TRACK = 3

function nameBlock(ctx, name, { display }) {
  if (!name) return spacer(0)
  const value = String(name).toUpperCase()
  const chars = [...value]
  const font = (size) => `${HEADLINE_WEIGHT} ${size}px ${display}`
  // A lo ancho entra con su interletrado: se achica hasta que quepa.
  let size = 96
  const widthAt = (px) => {
    ctx.font = font(px)
    return ctx.measureText(value).width + NAME_TRACK * (chars.length - 1)
  }
  while (size > 56 && widthAt(size) > TEXT_WIDTH) size -= 2
  ctx.font = font(size)
  const total = widthAt(size)
  const left = CX - total / 2
  const offsets = chars.map(
    (_, index) => ctx.measureText(chars.slice(0, index).join('')).width + NAME_TRACK * index,
  )
  // Distancia de cada letra al centro: entra con el interletrado abierto y se
  // cierra, igual que el titular.
  const fromCenter = chars.map(
    (char, index) => left + offsets[index] + ctx.measureText(char).width / 2 - CX,
  )
  const duration = 1.1
  const draw = (c, baseline, spread) => {
    chars.forEach((char, index) =>
      c.fillText(char, left + offsets[index] + fromCenter[index] * spread, baseline),
    )
  }
  return {
    height: Math.round(size * 1.12),
    build: (y, clock) => {
      const start = clock.t
      clock.t += 0.3
      const baseline = y + Math.round(size * 0.92)
      return [
        item(
          start,
          duration,
          'raw',
          (c, p = 1) => {
            c.font = font(size)
            c.fillStyle = metal(c, ICE, baseline, size)
            c.textAlign = 'left'
            const base = c.globalAlpha
            c.globalAlpha = base * easeOutCubic(clamp01(p * 1.8))
            draw(c, baseline, 0.3 * (1 - easeOutQuint(p)))
            c.globalAlpha = base
          },
          { athlete: true, box: { x: 0, y: baseline - size, width: WIDTH, height: size * 1.25 } },
        ),
      ]
    },
  }
}

function athleteBlocks(ctx, fonts, name, detail) {
  const { body } = fonts
  return [
    nameBlock(ctx, name, fonts),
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

/**
 * La categoría del que compite: la clase de peso ("−83 KG") y lo demás
 * ("OPEN · RAW"), sin repetir la clase si ya venía entre las categorías.
 */
function competitorClass({ weightClass, detail } = {}) {
  const weight = String(weightClass ?? '').toUpperCase()
  const same = (text) => text.replace(/[−–-]/g, '-').replace(/\s+/g, '').toLowerCase()
  const rest = String(detail ?? '')
    .split('·')
    .map((part) => part.trim())
    .filter((part) => part && (!weight || same(part) !== same(weight)))
    .join(' · ')
    .toUpperCase()
  return { weight, rest }
}

const CLASS_JOINER = '  ·  '

/** Texto de la categoría en una línea (para medirla). */
const classText = ({ weight, rest }) => [weight, rest].filter(Boolean).join(CLASS_JOINER)

/** La categoría centrada: la clase en celeste y el resto en gris. Con la fuente ya puesta. */
function drawClassLine(c, { weight, rest }, baseline, spacing) {
  const lead = weight ? trackedWidth(c, weight, spacing) : 0
  const tailText = weight && rest ? `${CLASS_JOINER}${rest}` : rest
  const tail = tailText ? trackedWidth(c, tailText, spacing) + (weight ? spacing : 0) : 0
  const x = CX - (lead + tail) / 2
  c.textAlign = 'left'
  if (weight) {
    c.fillStyle = SKY
    tracked(c, weight, x, baseline, spacing)
  }
  if (tailText) {
    c.fillStyle = MUTED
    tracked(c, tailText, x + lead + (weight ? spacing : 0), baseline, spacing)
  }
}

/**
 * Debajo del nombre del que compite, su categoría como dato propio, en la
 * tipografía del titular. Es lo que lo distingue de los otros inscriptos.
 */
function competitorClassBlock(ctx, event, { display }) {
  const parts = competitorClass(event)
  const text = classText(parts)
  if (!text) return spacer(0)
  const spacing = 5
  const size = fitSize(ctx, text, {
    weight: 600,
    family: display,
    size: 40,
    minSize: 30,
    maxWidth: TEXT_WIDTH,
    spacing,
  })
  return {
    height: Math.round(size * 1.5),
    build: (y, clock) => {
      const start = clock.t
      clock.t += 0.13
      const baseline = y + Math.round(size * 1.05)
      return [
        item(start, 0.9, 'rise', (c) => {
          c.font = `600 ${size}px ${display}`
          drawClassLine(c, parts, baseline, spacing)
        }),
      ]
    },
  }
}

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

function eventItems(ctx, data, fonts, start) {
  const { display, body } = fonts
  const { labels, event } = data
  const { name } = splitYear(event.title)
  // Con su turno asignado, la fecha es la de SU día y su hora ("SÁB 12 DIC ·
  // 10:30") y debajo van la tanda y la plataforma. Sin turno, el torneo y su
  // sede. El año no va: la pieza se comparte días antes del torneo, y entre
  // filetes era un renglón más; el aire alrededor del titular luce más.
  const slot = event.slot
  const dateLine = slot ? [slot.day, slot.time].filter(Boolean).join(' · ') : event.dateLine
  const place = slot ? [slot.session, slot.platform].filter(Boolean).join(' · ') : event.place

  // Tres niveles, como un afiche: el torneo, quién compite (nombre y
  // categoría, juntos) y cuándo (su día y hora, la tanda). La cuenta
  // regresiva cierra la pila entre filetes: es el remate, no un dato más en
  // el medio. El aire separa los grupos; dentro de cada grupo, apretado.
  const after = [
    spacer(58),
    nameBlock(ctx, data.athleteName, fonts),
    competitorClassBlock(ctx, event, fonts),
    spacer(56),
    lineBlock(ctx, dateLine, {
      height: 72,
      offset: 54,
      weight: 600,
      family: display,
      size: 58,
      minSize: 42,
      color: ICE,
      spacing: 4,
      upper: true,
    }),
    lineBlock(ctx, place, {
      height: 50,
      offset: 36,
      weight: 600,
      family: body,
      size: 28,
      minSize: 26,
      color: MUTED,
      spacing: 4,
      upper: true,
    }),
    ...(event.countdown ? [spacer(44), countdownBlock(ctx, event.countdown, fonts)] : []),
  ]
  const eyebrow = eyebrowBlock(labels.eyebrow, fonts)
  const title = fitTitle(ctx, name, eyebrow.height + heightOf(after), {
    family: display,
    maxSize: 236,
    minSize: 120,
    maxLines: 3,
  })
  return stack([eyebrow, headlineBlock(title, { family: display, color: ICE }), ...after], start)
}

/**
 * "Resultado oficial": el torneo como titular, el puesto, los tres mejores
 * levantamientos en columnas y el total grande. Datos de la planilla oficial
 * tal cual (sin redondear ni inventar: un levantamiento sin dato no va).
 */
function resultItems(ctx, data, fonts, start) {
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
  return stack([eyebrow, headlineBlock(title, { family: display, color: ICE }), ...after], start)
}

function pluItems(ctx, data, fonts, start) {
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
  const { size, lines: bottomLines } = tryFit(1, 220, 130) ??
    tryFit(2, 220, 110) ?? { size: 110, lines: [bottom] }
  const fit = { size, lines: [top, ...bottomLines] }
  return stack(
    [
      eyebrow,
      headlineBlock(fit, { family: display, color: (index) => (index === 0 ? ICE : SKY) }),
      ...after,
    ],
    start,
  )
}

/**
 * El pie: solo la web, chica y espaciada, como el colofón de una invitación.
 * Sin "@powerlifting.united.ar": la mención se etiqueta en Instagram (el modal la ofrece para
 * copiar) y escrita en la pieza le restaba elegancia. Queda por encima de la
 * barra de respuesta de Instagram.
 */
function footerItems({ body, labels }, start) {
  const y = SAFE_BOTTOM
  const site = String(labels.footerLeft ?? '').trim()
  if (!site) return []
  return [
    item(start + 0.2, 1, 'rise', (ctx, p = 1) => {
      ctx.font = `500 28px ${body}`
      ctx.fillStyle = 'rgba(245, 250, 255, 0.42)'
      // Se asienta cerrando el espaciado, como el rótulo del cartel.
      trackedCenter(ctx, site.toUpperCase(), CX, y, 8 + (1 - easeOutCubic(p)) * 8)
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
  } else if (entry.effect === 'raw') {
    entry.draw(ctx, p)
  } else if (entry.effect === 'mask') {
    ctx.beginPath()
    ctx.rect(0, entry.clipTop, WIDTH, entry.clipBottom - entry.clipTop)
    ctx.clip()
    ctx.globalAlpha = clamp01(p * 1.8)
    ctx.translate(0, (1 - easeOutQuint(p)) * entry.lift)
    entry.draw(ctx, 1)
  } else {
    ctx.globalAlpha = easeOutCubic(p)
    ctx.translate(0, (1 - easeOutQuint(p)) * 16)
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

// El material de la tipografía display: hielo satinado (blanco arriba, plata
// azulada abajo) en vez de un blanco plano, y lo mismo en celeste. Solo en
// texto grande: en uno chico el degradé no se lee y lo ensucia.
const METAL = {
  [ICE]: ['#ffffff', '#e9f2f9', '#a9c3d8'],
  [SKY]: ['#bfe6fb', '#80c6ee', '#4d93c2'],
}

/**
 * Relleno con material para un renglón display de `size` px apoyado en
 * `baseline` (en las coordenadas actuales del lienzo). Un color sin material
 * vuelve tal cual.
 */
function metal(ctx, color, baseline, size) {
  const stops = METAL[color]
  if (!stops) return color
  const gradient = ctx.createLinearGradient(0, baseline - size * 0.74, 0, baseline + size * 0.02)
  gradient.addColorStop(0, stops[0])
  gradient.addColorStop(0.5, stops[1])
  gradient.addColorStop(1, stops[2])
  return gradient
}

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
  // `down`: la franja baja de arriba hacia abajo, apenas inclinada.
  const along = sweep.down ? sweep.height : sweep.width
  const center = -band * 2 + easeInOutSine(p) * (along + band * 4)
  const tilt = (sweep.down ? sweep.width : sweep.height) * 0.42
  const gradient = sweep.down
    ? lctx.createLinearGradient(0, center - band, tilt, center + band)
    : lctx.createLinearGradient(center - band, 0, center + band, tilt)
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

/** Máscara del cartel entero (escudos del encabezado y todos los ítems), para el brillo final. */
function finaleSweep(items, lockup) {
  const top = Math.min(
    ...lockup.header.map((box) => box.y - 20),
    ...items.map((entry) => entry.clipTop ?? Infinity),
  )
  const sweep = buildSweep(
    (c) => {
      if (lockup.header.length) drawMarksAt(c, lockup, lockup.header)
      for (const entry of items) {
        c.save()
        entry.draw(c, 1)
        c.restore()
      }
    },
    { x: 0, y: Math.max(0, top), width: WIDTH, height: SAFE_BOTTOM + 40 - Math.max(0, top) },
  )
  return sweep && { ...sweep, down: true }
}

/** El brillo final: sale en un compás del pulso y termina antes del último cuadro. */
function drawFinaleGlint(ctx, scene, time, end) {
  const { finale, holdStart } = scene
  if (!finale || time < holdStart || holdStart + FINALE.duration > end - FINALE.tail) return
  drawSweep(ctx, finale, phase(time, holdStart, FINALE.duration), FINALE.band)
}

function marksSweep(lockup, boxes) {
  if (!boxes.length) return null
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.size))
  const bottom = Math.max(...boxes.map((box) => box.y + box.size))
  return buildSweep((c) => drawMarksAt(c, lockup, boxes), {
    x,
    y,
    width: right - x,
    height: bottom - y,
  })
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
 * @param {string} [data.style]  uno de STORY_STYLES (atlantico por defecto)
 * @param {{ duration?: number }} [options]  el guion depende de la duración (15 por defecto)
 */
export async function prepareStoryScene(data, { duration } = {}) {
  // Los otros diseños tienen su propio módulo (se cargan recién al pedirlos;
  // los que vienen "Próximamente" también, para su miniatura).
  const load =
    DESIGN_MODULES[data.design] ??
    (isGalaStory(data) && storyMode(data.mode) === 'estetico' ? CINEMATIC_MODULE : null)
  if (load && isGalaStory(data)) {
    const { prepareDesignScene } = await load()
    return prepareDesignScene(data, { duration: storyDuration(duration) })
  }
  const display = readToken('--font-headline', "'Barlow Condensed', 'Arial Narrow', sans-serif")
  const body = readToken('--font-family', "'Poppins', system-ui, sans-serif")
  const fonts = { display, body }
  const look = STORY_LOOKS[storyStyle(data.style)]
  const palette = {
    obsidian: readToken('--plu-obsidian', '#05070a'),
    midnight: look.glow?.mid ?? readToken('--plu-midnight', '#101e30'),
    atlantic: look.glow?.top ?? readToken('--plu-atlantic', '#102c49'),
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

  const nameReveal = buildNameReveal(data.athleteName, display)

  // La maqueta se mide en un lienzo aparte con las fuentes ya cargadas.
  const measure = makeCanvas(8, 8).getContext('2d')
  const isEvent =
    data.kind !== 'result' &&
    (data.kind === 'event' || data.kind === 'ticket') &&
    Boolean(data.event?.title)
  const countHero =
    isEvent && data.event.countdown ? buildCountHero(measure, data.event.countdown, fonts) : null
  const scheduleHero = isEvent
    ? buildScheduleHero(measure, data.event, fonts, { withCount: Boolean(countHero) })
    : null
  const length = storyDuration(duration)
  const script = storyScript(length, {
    name: Boolean(nameReveal),
    count: Boolean(countHero),
    schedule: Boolean(scheduleHero),
  })
  const start = script.block

  const piece =
    data.kind === 'result' && data.result?.title
      ? resultItems(measure, data, fonts, start)
      : isEvent
        ? eventItems(measure, data, fonts, start)
        : pluItems(measure, data, fonts, start)
  const items = [...piece.items, ...footerItems({ body, labels: data.labels }, piece.end)]
  // En los cortos el cartel se arma más rápido: mismas entradas, comprimidas
  // desde que empieza.
  if (script.tempo !== 1) {
    for (const entry of items) {
      entry.start = start + (entry.start - start) / script.tempo
      entry.duration /= script.tempo
    }
  }
  const sheen = headlineSweep(items)
  // El tramo armado empieza cuando todo entró y pasaron los primeros reflejos.
  // Arranca en un compás: el brillo final sale con un acento del pulso.
  // En los cortos el compás siguiente puede caer después del final: se
  // adelanta lo justo para que el brillo entre, nunca antes de que todo esté.
  const ready =
    Math.max(
      ...items.map((entry) => entry.start + entry.duration),
      start + SHEEN.delay / script.tempo + SHEEN.duration,
    ) + 0.3
  const latest = storyStillTime(length) - FINALE.duration - FINALE.tail - 0.05
  const holdStart = Math.max(ready, Math.min(onBar(ready), latest))
  const finale = finaleSweep(items, lockup)

  return {
    palette,
    fonts,
    labels: data.labels,
    base,
    beam: buildBeam(seeded('haz'), look),
    haze: [buildHaze(seeded('bruma'), look), buildHaze(seeded('bruma:2'), look)],
    dust,
    lockup,
    nameReveal,
    countHero,
    scheduleHero,
    script,
    portraitHero: photo && nameReveal ? buildPortraitHero(photo, palette) : null,
    textured: Boolean(photo),
    intensity: STORY_INTENSITY[storyIntensity(data.intensity)],
    accents: storyAccents(script, storyStillTime(length)),
    duration: length,
    sprites: buildSprites(),
    items,
    blockStart: start,
    sheen,
    finale,
    holdStart,
  }
}

/**
 * Dibuja la escena en `time` segundos de un video de `duration` segundos (por
 * defecto, la duración con la que se preparó la escena). Sin `time` es la
 * pieza quieta: el último cuadro del video, idéntico al PNG.
 */
export function drawStoryFrame(ctx, scene, time = null, duration = scene.duration) {
  const end = storyStillTime(storyDuration(duration))
  const t = time == null ? end : Math.min(time, end)
  // Un diseño de storyDesigns/ se dibuja solo.
  if (scene.render) {
    scene.render(ctx, t, end)
    return
  }
  // 1 al empezar el video, 0 en el último cuadro; la cámara no se detiene antes.
  const travel = (1 - phase(t, 0, end)) ** 2
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.fillStyle = scene.palette.obsidian
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  // Sacudón del drop. Vale 0 mucho antes del último cuadro: la imagen fija no
  // lo lleva. Con imagen de fondo la cámara queda quieta (sacudón y empujones):
  // mover entera una foto con detalle deja al códec sin bits y la rompe en
  // bloques (medido 09/12: 31 dB); el golpe lo dan la luz y el número.
  const camera = scene.textured ? 0 : (scene.intensity?.camera ?? 1)
  const drop = scene.script.drop == null ? -1 : t - scene.script.drop
  const dropShake = burstShake(drop, DROP.shake * camera)
  if (dropShake.x || dropShake.y) ctx.translate(dropShake.x, dropShake.y)
  // Empujón de cámara en cada acento del pulso (y en el drop), centrado en el
  // escenario.
  const push =
    camera *
    (ACCENT.punch * accentLevel(t, scene.accents, { soft: false }) + burstPunch(drop, DROP.punch))
  if (push > 0.0005) {
    ctx.translate(CX, STAGE_Y)
    ctx.scale(1 + push, 1 + push)
    ctx.translate(-CX, -STAGE_Y)
  }

  // Antes del impacto, el fondo apenas velado.
  ctx.save()
  ctx.globalAlpha = lerp(PRELIT.base, 1, easeInOutSine(phase(t, 0, OPENING.light)))
  applyDepth(ctx, depthOf(DEPTH_FAR, travel))
  ctx.drawImage(scene.base, 0, 0)
  ctx.restore()
  drawPortraitHero(ctx, scene, t)

  drawLight(ctx, scene, t, travel)
  drawVignette(ctx)
  drawImpact(ctx, scene, t)
  drawIris(ctx, scene, t)

  ctx.save()
  applyDepth(ctx, { scale: 1 + (CAMERA.from - 1) * travel, shift: 0 })
  for (const entry of scene.items) drawItem(ctx, entry, t)
  drawSweep(
    ctx,
    scene.sheen,
    phase(t, scene.blockStart + SHEEN.delay / scene.script.tempo, SHEEN.duration),
    SHEEN.band,
  )
  drawFinaleGlint(ctx, scene, t, end)
  drawNameReveal(ctx, scene, t)
  drawCountHero(ctx, scene, t)
  drawScheduleHero(ctx, scene, t)
  drawLockup(ctx, scene, t)
  ctx.restore()
  ctx.restore()
}

/** @returns {Promise<Blob>} el PNG 1080×1920 de la pieza quieta. */
/**
 * Miniatura de una pieza (su cuadro final, chico y en JPEG), para el selector
 * de diseños del modal. Devuelve el blob.
 */
export async function renderStoryThumbnail(data, { width = 180 } = {}) {
  const scene = await prepareStoryScene(data)
  const full = makeCanvas()
  const ctx = full.getContext('2d')
  if (!ctx) throw new Error('canvas_unavailable')
  drawStoryFrame(ctx, scene, null)
  const height = Math.round((width * HEIGHT) / WIDTH)
  const thumb = makeCanvas(width, height)
  const tctx = thumb.getContext('2d')
  tctx.imageSmoothingQuality = 'high'
  tctx.drawImage(full, 0, 0, width, height)
  return new Promise((resolve, reject) => {
    thumb.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('story_thumb_failed'))),
      'image/jpeg',
      0.86,
    )
  })
}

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
  const day = (date) =>
    new Intl.DateTimeFormat(tag, { day: 'numeric', timeZone: zone }).format(date)
  const month = (date) =>
    new Intl.DateTimeFormat(tag, { month: 'short', timeZone: zone }).format(date).replace('.', '')
  const year = (date) =>
    new Intl.DateTimeFormat(tag, { year: 'numeric', timeZone: zone }).format(date)
  const sameDay = !end || (day(end) === day(start) && month(end) === month(start))
  if (sameDay) return `${day(start)} ${month(start)} ${year(start)}`
  if (month(end) === month(start)) return `${day(start)}–${day(end)} ${month(start)} ${year(start)}`
  return `${day(start)} ${month(start)} – ${day(end)} ${month(end)} ${year(end)}`
}

const STORY_ZONE = 'America/Argentina/Buenos_Aires'
const DAY_MS = 86_400_000

/** Día de calendario en Argentina, como número de días desde 1970 (o null). */
function argentineDay(value) {
  if (value == null || value === '') return null
  const text = String(value)
  const date =
    typeof value === 'number' || value instanceof Date
      ? new Date(value)
      : new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00:00-03:00` : text)
  if (Number.isNaN(date.getTime())) return null
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', {
    timeZone: STORY_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(date)
    .split('-')
    .map(Number)
  return Date.UTC(year, month - 1, day) / DAY_MS
}

/**
 * Cuántos días faltan para el torneo, contados en días de calendario de
 * Argentina el día en que se genera la pieza: el que la baja hoy ve "faltan
 * 4", el que la baja mañana ve "faltan 3". 0 = el torneo es hoy (o está en
 * curso). Sin fecha o con el torneo terminado, null: no se inventa nada.
 */
export function storyDaysUntil(startsAt, endsAt = null, now = Date.now()) {
  const start = argentineDay(startsAt)
  const today = argentineDay(now)
  if (start == null || today == null) return null
  const end = argentineDay(endsAt) ?? start
  if (today > Math.max(start, end)) return null
  return Math.max(0, start - today)
}

/**
 * Día (en Argentina) desde el que se puede compartir la historia de un
 * evento: un mes de calendario antes de que empiece (06/03 → 06/02; si el
 * mes anterior es más corto, su último día). Sin fecha, null: no se traba.
 */
export function storyShareOpensOn(startsAt) {
  const start = argentineDay(startsAt)
  if (start == null) return null
  const date = new Date(start * DAY_MS)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() - 1)
  const lastOfMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(day, lastOfMonth))
  return Math.round(date.getTime() / DAY_MS)
}

/**
 * Pedido del 11/12: la historia de un evento («Compito en», «Tengo mi
 * entrada») se habilita un mes antes, aunque la inscripción o la entrada
 * sean de mucho antes; anunciarlo con meses de anticipación no tenía sentido.
 * Sin fecha conocida no se traba (no se puede saber cuándo abre).
 */
export function storyShareOpen(startsAt, now = Date.now()) {
  const opens = storyShareOpensOn(startsAt)
  const today = argentineDay(now)
  if (opens == null || today == null) return true
  return today >= opens
}

/**
 * La fecha del cartel en números, como en un afiche: "12.12.26", un torneo
 * de dos días "12–13.12.26" y uno que cruza de mes "30.11–01.12.26" (en días
 * de Argentina). Sin fecha, null: no se inventa.
 */
export function storyPosterDate(startsAt, endsAt = null) {
  const start = argentineDay(startsAt)
  if (start == null) return null
  const end = argentineDay(endsAt)
  const parts = (day) => {
    const date = new Date(day * DAY_MS)
    return [date.getUTCDate(), date.getUTCMonth() + 1, date.getUTCFullYear() % 100].map((value) =>
      String(value).padStart(2, '0'),
    )
  }
  const [d1, m1, y1] = parts(start)
  if (end == null || end <= start) return `${d1}.${m1}.${y1}`
  const [d2, m2, y2] = parts(end)
  if (y1 !== y2) return `${d1}.${m1}.${y1}–${d2}.${m2}.${y2}`
  if (m1 !== m2) return `${d1}.${m1}–${d2}.${m2}.${y2}`
  return `${d1}–${d2}.${m2}.${y2}`
}

/**
 * Texto de la cuenta regresiva ya traducido, con el número aparte para que el
 * video lo haga rodar: { text: 'FALTAN 4 DÍAS', value: '4' }.
 */
export function storyCountdown(startsAt, endsAt, { t, now = Date.now() }) {
  const days = storyDaysUntil(startsAt, endsAt, now)
  if (days == null) return null
  if (days === 0) return { text: t('shareStory.countdownToday'), value: '' }
  if (days === 1) return { text: t('shareStory.countdownTomorrow'), value: '' }
  return { text: t('shareStory.countdownDays', { count: days }), value: String(days) }
}

/**
 * Las piezas de este archivo que reusan los diseños de storyDesigns/ (los
 * tiempos, el pulso, el texto y los reflejos), para que todos se muevan con
 * el mismo guion y midan el texto igual. Al final del archivo: las funciones
 * ya existen cuando se arma.
 */
export const storyKit = Object.freeze({
  WIDTH,
  HEIGHT,
  CX,
  SAFE_TOP,
  SAFE_BOTTOM,
  TEXT_WIDTH,
  IMPACT,
  PULSE,
  SKY,
  ICE,
  GOLD,
  MUTED,
  HAIRLINE,
  HEADLINE_WEIGHT,
  easeOutCubic,
  easeOutQuint,
  easeOutExpo,
  easeInCubic,
  easeInOutCubic,
  easeInOutSine,
  phase,
  clamp01,
  lerp,
  onBeat,
  storyScript,
  storyAccents,
  accentLevel,
  tracked,
  trackedCenter,
  trackedWidth,
  fitSize,
  fitHeadline,
  wrapWords,
  splitYear,
  splitCountdown,
  competitorClass,
  classText,
  drawClassLine,
  drawFlare,
  buildSweep,
  drawSweep,
  metal,
  drawVignette,
  ditherCanvas,
  tonePortrait,
  buildPortraitHero,
  drawPortraitHero,
  makeCanvas,
  loadImage,
  readToken,
  seeded,
  ensureFonts,
})
