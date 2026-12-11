import { storyKit as K } from '../storyCardService.js'
import { litLogo, softened } from './cinematic.js'
import { drawCutLine, metalFill, posterDateParts, textSprite } from './cinematicActs.js'
import { materialFill } from './cinematicDirection.js'
import { CURVES } from './cinematicMotion.js'

/**
 * Gala estética — Acto IV · el gran final.
 *
 * El afiche que queda, de arriba abajo:
 *
 *   COMPITO EN…        chico, espaciado, plateado (la introducción editorial)
 *   PITBULL            el protagonista: dos renglones monumentales
 *   CLASSIC
 *   ───────            un filete finísimo
 *   12 — 13            los días, con presencia
 *   DE DICIEMBRE       el mes, chico y espaciado
 *   [PLU]  [PITBULL]   los dos escudos, centrados: la firma institucional
 *
 * La coreografía (las cifras son las del video de 15 s; las otras duraciones
 * la comprimen o la estiran desde el inicio del acto y desde el golpe):
 *
 *   1. COMPITO sube enorme desde su línea, letra por letra desde el centro y
 *      cerrando el espaciado; una luz fría lo recorre. Después EN y los tres
 *      puntos, uno por uno: la pausa de anticipación.
 *   2. La misma frase vuela a su lugar: cada letra viaja, se achica y pasa de
 *      600 a 500 de peso. Nunca desaparece. Mientras vuela, el motor baja la
 *      luz y una versión gigante y translúcida del título cruza el fondo.
 *   3. Se abre una línea de luz. PITBULL sube desde ella, viniendo de más
 *      cerca. CLASSIC cae de ella con más fuerza, acelerando, y su llegada es
 *      el GRAND BOOM: el motor suelta bloom, su línea de luz y el retroceso de
 *      cámara; acá la onda expansiva refracta la bruma y empuja el polvo, el
 *      título cede apenas, hay un fleco cromático de unos cuadros y un segundo
 *      pulso de luz sobre las letras. Cada canal con su propia curva.
 *   4. El filete se abre, los días entran enteros (nunca recortados: la mitad
 *      de arriba de un 3 se lee como un 7), el guion se dibuja y el mes cierra
 *      su espaciado.
 *   5. Los escudos vuelven desde dos profundidades distintas, convergen, la luz
 *      los barre desde afuera y se asientan juntos.
 *   6. Afiche vivo: una sola luz satinada baja por toda la composición. Los
 *      últimos 0,35 s quedan quietos: el último cuadro es la imagen fija.
 *
 * El motor (cinematic.js) pone la cámara, la luz, la bruma, el bloom y la
 * viñeta, y baja la luz en [golpe − 0,75, golpe]: acá solo va el contenido.
 * Todo lo caro (texto con material, versiones desenfocadas y teñidas,
 * máscaras) se dibuja una vez en `buildFinaleAct`; por cuadro solo se compone.
 * Determinista: depende solo de `t` y de semillas fijas.
 */

const { WIDTH, CX, ICE, SAFE_TOP, SAFE_BOTTOM } = K
const { clamp01, lerp, phase, easeOutCubic, easeOutQuint, easeOutExpo, easeInOutSine } = K
const smooth = (p) => {
  const x = clamp01(p)
  return x * x * (3 - 2 * x)
}
const ZONE = 'America/Argentina/Buenos_Aires'

// ---- Composición final --------------------------------------------------------
//
// Medidas en altos de mayúscula del título (C), salvo las que dicen px. Así la
// composición conserva sus proporciones con cualquier nombre de torneo.
const POSTER = Object.freeze({
  center: 935, // centro óptico del bloque (apenas arriba del centro del cuadro)
  titleWidth: 850, // renglón más ancho del título: ~85 % de los 1000 px útiles
  titleMax: 400,
  titleMin: 130,
  maxLines: 3,
  lineRatio: 1.1, // cuánto puede crecer un renglón angosto para emparejar el bloque
  leading: 0.17, // aire entre renglones del título
  eyebrow: 0.19, // COMPITO EN…: 19 % de la mayúscula del título (pedido: 15–22 %)
  eyebrowTrack: 0.36, // espaciado, en em
  eyebrowAir: 0.42, // de COMPITO EN… al título
  ruleAir: 0.34, // del título al filete
  daysAir: 0.3, // del filete a los días
  days: 0.36, // los días: algo más de un tercio de la mayúscula del título
  daysWidth: 760, // tope de ancho de la línea de días (fechas de dos meses)
  monthAir: 0.19,
  month: 0.17, // el mes: el mismo rótulo que COMPITO EN…, apenas más chico
  monthTrack: 0.26, // en la letra editorial (más ancha que la display)
  monthWidth: 880, // tope de ancho del renglón chico, con su espaciado
  logoAir: 0.5, // del mes a los escudos
  logo: 196, // lado visible de cada escudo, px
  logoGap: 100, // px entre escudos
  // Con títulos largos la mayúscula baja y todo lo que se mide en ella también:
  // estos pisos (px de cuerpo, o de aire) sostienen la lectura y la jerarquía.
  eyebrowFloor: 32,
  daysFloor: 64,
  monthFloor: 32,
  leadingFloor: 30, // que la línea de luz no quede pegada a un renglón (subrayado)
  logoRef: 200, // mayúscula del título con la que el escudo va entero
  logoMin: 0.72, // el escudo nunca pesa más que la fecha
  ruleHalf: 0.3, // medio ancho del filete, en anchos de título
})

// Lo que tiene que quedar quieto antes del último cuadro.
const STILL = 0.6
// El golpe primario: lo que tarda CLASSIC en revelarse desde la línea (s).
const PRIMARY = 0.18
// La coreografía de referencia: la del video de 15 s.
const REF_PRE = 1.75
const REF_AFTER = 3.82

// ---- Perfiles -----------------------------------------------------------------
//
// El motor trae `scene.profile` = { id, impact, camera, bloom, blur, drift }
// (elegante · cinematico · intenso). Acá se usan impact (onda, fleco, polvo,
// cuánto cede el título), bloom (pulso y destello) y blur (estelas).
function strengthOf(scene) {
  const profile = scene.profile ?? {}
  const amount = Number.isFinite(scene.options?.impact) ? scene.options.impact : 1
  return {
    impact: (profile.impact ?? 1) * amount,
    bloom: profile.bloom ?? 1,
    blur: profile.blur ?? 1,
  }
}

// ---- Tiempos -------------------------------------------------------------------

/**
 * Los momentos del cierre dentro de su acto `{ start, impact, end }`. Antes
 * del golpe todo escala con el tiempo disponible; después, con lo que quede
 * hasta el tramo quieto. Los canales del golpe (onda, fleco, pulso) no se
 * estiran: son física, no coreografía. Con menos de 1,4 s antes del golpe la
 * frase entra entera y las fases se superponen (videos de 5 y 7 s).
 */
// Cuánto antes del final de la cuenta empieza a subir «COMPITO EN» (s, a tempo 1).
const FINALE_LEAD = 0.3

export function finaleActTimes(span, { lead = 0 } = {}) {
  const S = span.start
  const I = span.impact
  const E = span.end
  const pre = Math.max(0.5, I - S)
  const after = Math.max(0.6, E - I)
  const compact = pre < 1.4
  const kp = pre / REF_PRE
  // Más largo que el de 15 s se ralentiza hasta 1,35× (el de 20 s); lo que
  // sobra queda como afiche vivo.
  const ka = Math.min(1.35, Math.max(0.18, (after - STILL) / (REF_AFTER - STILL)))
  const before = (x) => I - x * kp
  const later = (x) => I + x * ka
  const reveal = compact
    ? {
        word1: { start: S, duration: 0.32 * pre },
        word2: { start: S, duration: 0.32 * pre },
        dots: { start: S + 0.24 * pre, step: 0.05 * pre, duration: 0.1 * pre },
        shine: null,
        travel: { start: S + 0.42 * pre, duration: 0.32 * pre },
        ghost: null,
        line: { start: S + 0.4 * pre, open: I - 0.18 * pre, out: I + 0.45 },
        first: { start: I - 0.42 * pre, duration: 0.34 * pre },
        last: { start: I, duration: PRIMARY },
        dust: { start: S + 0.45 * pre },
      }
    : {
        // Cada fase termina antes de que empiece la que la tapa: la luz y los
        // puntos antes del vuelo, el vuelo antes de que PITBULL salga de la
        // línea. Letra por letra, sin latigazo; el vuelo, largo y en sine.
        // `lead` (ronda 13): con cuenta, «COMPITO EN» empieza a subir de la
        // línea mientras el número todavía se disuelve en ella (un relevo, no
        // un cuadro con la línea sola). Termina donde terminaba.
        word1: { start: S - lead, duration: 0.7 * kp + lead },
        word2: { start: before(1.5), duration: 0.45 * kp },
        dots: { start: before(1.25), step: 0.05 * kp, duration: 0.15 * kp },
        shine: { start: before(1.3), duration: 0.3 * kp },
        travel: { start: before(0.98), duration: 0.6 * kp },
        ghost: { start: before(1.3), end: later(1.25) },
        line: { start: before(0.66), open: before(0.3), out: I + 0.55 },
        // Anticipación: PITBULL sube desde la línea y se asienta justo antes.
        first: { start: before(0.38), duration: 0.33 * kp },
        // Golpe primario: CLASSIC se revela en el golpe, en 180 ms, y frena.
        last: { start: I, duration: PRIMARY },
        dust: { start: before(1.1) },
      }
  // Las entradas duran ≥ 0,8 s en el de 15 s y se estiran con el de 20 s.
  const slow = Math.max(0.55, Math.min(1.35, ka))
  // Todo lo de después del golpe termina antes del tramo quieto (en el
  // compacto llega justo).
  const rest = E - STILL
  const hit = (start, duration) => ({
    start,
    duration: Math.max(0.05, Math.min(duration, rest - start)),
  })
  const logoStart = later(1.25)
  const stagger = 0.14 * slow
  return {
    compact,
    start: S - lead,
    impact: I,
    end: E,
    ...reveal,
    // Primario en el golpe: la cámara cede apenas y la luz se expande.
    punch: hit(I, 0.75),
    flare: hit(I, 1.2),
    // Secundario, escalonado: el fleco, la onda y el pulso de las letras.
    chroma: hit(I + 0.1, 0.28),
    shock: hit(I + 0.12, 0.95),
    pulse: hit(I + 0.2, 0.55),
    rule: hit(later(0.45), 0.9 * slow),
    day1: hit(later(0.6), 0.9 * slow),
    dash: hit(later(0.82), 0.86 * slow),
    day2: hit(later(0.9), 0.9 * slow),
    month: hit(later(1.08), 1.0 * slow),
    // Con dos escudos, el segundo entra un escalón después: los dos llegan
    // antes del tramo quieto.
    logos: {
      start: logoStart,
      duration: Math.max(0.05, Math.min(1.15 * slow, rest - logoStart - stagger)),
      stagger,
    },
    // Sin lugar para cruzar entera antes del tramo quieto, no hay luz final.
    sweep: ka >= 0.45 ? { start: later(1.9), duration: 1.25 * ka } : null,
  }
}

// ---- Fecha ---------------------------------------------------------------------

function dayOf(value) {
  if (!value) return null
  const text = String(value)
  const date = new Date(text.includes('T') ? text : `${text}T12:00:00-03:00`)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * Qué fechas lleva el afiche: con día asignado, SU día ("13 DE DICIEMBRE") y no
 * los dos del torneo (el que compite el domingo leía "12 — 13"); si no, las del
 * torneo. Lo que recibe `finaleDateLines`.
 */
export function finaleDates(texts = {}) {
  const dates = texts?.dates ?? {}
  return dates.day
    ? { startsAt: dates.day, endsAt: null, dateLine: texts?.dateLine }
    : { ...dates, dateLine: texts?.dateLine }
}

/**
 * Las dos líneas de la fecha del afiche, en el idioma de la app y con el día
 * de Buenos Aires:
 *   12–13 dic → { days: ['12', '13'], month: 'DE DICIEMBRE' }
 *   12 dic    → { days: ['12'], month: 'DE DICIEMBRE' }
 *   28 nov – 2 dic → { days: ['28 NOV', '2 DIC'], month: '' }
 * En inglés el mes va solo ('DECEMBER'). Con `year`, el año al final de la
 * línea del mes ('DE DICIEMBRE DE 2026' · 'DECEMBER 2026'). Sin fecha cargada
 * usa el texto del evento ("12–13 dic 2026"); sin nada, null: no se inventa.
 */
export function finaleDateLines(
  { startsAt, endsAt, dateLine } = {},
  locale = 'es-AR',
  options = {},
) {
  const { year = false } = options
  const tag = String(locale).toLowerCase().startsWith('en') ? 'en-US' : 'es-AR'
  const start = dayOf(startsAt)
  if (!start) return dateLineParts(dateLine, tag, year)
  const format = (options, date) =>
    new Intl.DateTimeFormat(tag, { timeZone: ZONE, ...options }).format(date)
  const end = dayOf(endsAt)
  // Se comparan números aaaammdd del día de Buenos Aires: el texto del idioma
  // no ordena ('02/12' < '28/11').
  const key = (date) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: ZONE,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(date)
    const part = (type) => Number(parts.find((entry) => entry.type === type).value)
    return part('year') * 10000 + part('month') * 100 + part('day')
  }
  const multi = end && key(end) > key(start)
  const day = (date) => format({ day: 'numeric' }, date)
  if (multi && Math.floor(key(end) / 100) !== Math.floor(key(start) / 100)) {
    const short = (date) => format({ month: 'short' }, date).replace('.', '').toUpperCase()
    const yearText = year ? format({ year: 'numeric' }, end) : ''
    return { days: [`${day(start)} ${short(start)}`, `${day(end)} ${short(end)}`], month: yearText }
  }
  return {
    days: multi ? [day(start), day(end)] : [day(start)],
    month: monthLine(multi ? end : start, tag, year),
  }
}

/**
 * Sin fechas cargadas, el texto del evento ("12–13 dic 2026"): si el mes va
 * pegado al último día, sale a su línea como con fechas ('DE DICIEMBRE').
 */
function dateLineParts(dateLine, tag, year) {
  const parts = posterDateParts(dateLine)
  if (!parts.range) return null
  const days = parts.range.split(/\s*—\s*/)
  const tail = /^(\d{1,2})\s+(\p{L}+)\.?$/u.exec(days.at(-1))
  const month =
    tail && days.slice(0, -1).every((text) => /^\d{1,2}$/.test(text))
      ? monthIndex(tail[2], tag)
      : -1
  if (month < 0) return { days, month: year && parts.year ? parts.year : '' }
  const withYear = year && /^\d{4}$/.test(parts.year)
  // Mediodía de Buenos Aires: el día no se corre con la zona.
  const date = new Date(Date.UTC(withYear ? Number(parts.year) : 2026, month, 15, 15))
  return { days: [...days.slice(0, -1), tail[1]], month: monthLine(date, tag, withYear) }
}

/** El mes (completo o abreviado, con o sin tildes) en el idioma, o -1. */
function monthIndex(word, tag) {
  const clean = (text) =>
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f.]/g, '')
      .toLowerCase()
  const wanted = clean(word)
  for (let month = 0; month < 12; month += 1) {
    const date = new Date(Date.UTC(2026, month, 15, 15))
    const name = (style) =>
      clean(new Intl.DateTimeFormat(tag, { timeZone: ZONE, month: style }).format(date))
    if (wanted === name('short') || (wanted.length >= 3 && name('long').startsWith(wanted)))
      return month
  }
  return -1
}

/**
 * "DE DICIEMBRE" / "DECEMBER" (con `year`, "DE DICIEMBRE DE 2026" / "DECEMBER
 * 2026"): el conector entre el día y el mes (y el año) sale del idioma.
 */
function monthLine(last, tag, year) {
  const parts = new Intl.DateTimeFormat(tag, {
    timeZone: ZONE,
    day: 'numeric',
    month: 'long',
    ...(year ? { year: 'numeric' } : {}),
  }).formatToParts(last)
  const index = (type) => parts.findIndex((part) => part.type === type)
  const words = []
  const dayIndex = index('day')
  const monthIndex = index('month')
  if (dayIndex < monthIndex) {
    const connector = parts
      .slice(dayIndex + 1, monthIndex)
      .map((part) => part.value)
      .join('')
      .trim()
    if (connector) words.push(connector)
  }
  words.push(parts[monthIndex].value)
  if (year) {
    const yearIndex = index('year')
    const between = parts
      .slice(monthIndex + 1, yearIndex)
      .filter((part) => part.type === 'literal')
      .map((part) => part.value.replace(/[,\d]/g, '').trim())
      .filter(Boolean)
    if (between.length && yearIndex > monthIndex && dayIndex < monthIndex) words.push(...between)
    words.push(parts[yearIndex].value)
  }
  return words.join(' ').toUpperCase()
}

// ---- Medidas -------------------------------------------------------------------

function capRatio(measure, weight, family) {
  measure.font = `${weight} 100px ${family}`
  measure.letterSpacing = '0px'
  return (measure.measureText('H').actualBoundingBoxAscent || 70) / 100
}

/**
 * Cuánto vale un corte: el cuerpo al que entra (1 / renglón más ancho) por lo
 * parejo que queda (un renglón corto suelto, como «RAW», resta).
 */
function splitScore(widths) {
  const widest = Math.max(...widths)
  return (0.72 + 0.28 * (Math.min(...widths) / widest)) / widest
}

/** Las palabras en `count` renglones: el corte que mejor puntúa. */
function splitLines(measure, words, count) {
  if (count <= 1 || words.length <= 1) return [words.join(' ')]
  let best = null
  const visit = (from, left, acc) => {
    if (left === 1) {
      const lines = [...acc, words.slice(from).join(' ')]
      const score = splitScore(lines.map((line) => measure.measureText(line).width))
      if (!best || score > best.score) best = { lines, score }
      return
    }
    for (let cut = from + 1; cut <= words.length - left + 1; cut += 1)
      visit(cut, left - 1, [...acc, words.slice(from, cut).join(' ')])
  }
  visit(0, Math.min(count, words.length), [])
  return best.lines
}

/**
 * El título en el cuerpo más grande que entra, en 1 a 3 renglones parejos.
 * Los renglones angostos crecen hasta un 10 % para que el bloque quede
 * justificado (PITBULL y CLASSIC miden casi lo mismo: quedan iguales).
 */
function fitTitle(measure, title, family) {
  const words = title.split(/\s+/).filter(Boolean)
  measure.font = `600 100px ${family}`
  measure.letterSpacing = '0px'
  let best = null
  for (let count = 1; count <= Math.min(POSTER.maxLines, words.length); count += 1) {
    const lines = splitLines(measure, words, count)
    const widths = lines.map((line) => measure.measureText(line).width)
    const common = Math.min(POSTER.titleMax, (POSTER.titleWidth / Math.max(...widths)) * 100)
    const sizes = widths.map((width) =>
      Math.min(common * POSTER.lineRatio, (POSTER.titleWidth / width) * 100, POSTER.titleMax),
    )
    // Un renglón más solo si gana de verdad (cuerpo y parejo, juntos).
    const score = Math.min(POSTER.titleMax / 100, splitScore(widths) * POSTER.titleWidth)
    if (!best || score > best.score * 1.08) best = { lines, sizes, common, score }
  }
  return best
}

/** Las alturas del afiche, de arriba abajo, con el título a escala `f`. */
function layoutOf(fit, f, { cap600, cap500, eyebrow, date, logos }) {
  const sizes = fit.sizes.map((size) => Math.max(POSTER.titleMin, size * f))
  const caps = sizes.map((size) => size * cap600)
  const C = caps[0]
  const out = { sizes, caps, C }
  let y = 0
  const cap = (ratio, floor) => Math.max(C * ratio, floor * cap500)
  if (eyebrow) {
    const eyebrowCap = cap(POSTER.eyebrow, POSTER.eyebrowFloor)
    out.eyebrowSize = eyebrowCap / cap500
    y += eyebrowCap
    out.eyebrowBase = y
    y += C * POSTER.eyebrowAir
  }
  out.baselines = []
  caps.forEach((cap, index) => {
    if (index > 0) y += Math.max(C * POSTER.leading, POSTER.leadingFloor)
    y += cap
    out.baselines.push(y)
  })
  const n = caps.length
  out.titleTop = out.baselines[0] - caps[0]
  out.titleBase = y
  // La línea de luz: entre el anteúltimo renglón y el último (o bajo el único).
  out.cutY = n > 1 ? (out.baselines[n - 2] + out.baselines[n - 1] - caps[n - 1]) / 2 : y + 3
  if (date) {
    y += C * POSTER.ruleAir
    out.ruleY = y
    y += C * POSTER.daysAir
    const daysCap = cap(POSTER.days, POSTER.daysFloor)
    out.daysSize = daysCap / cap500
    y += daysCap
    out.daysBase = y
    if (date.month) {
      y += C * POSTER.monthAir
      const monthCap = cap(POSTER.month, POSTER.monthFloor)
      out.monthSize = monthCap / cap500
      y += monthCap
      out.monthBase = y
    }
  }
  out.logoSide = POSTER.logo * Math.min(1, Math.max(POSTER.logoMin, C / POSTER.logoRef))
  if (logos) {
    y += C * (date ? POSTER.logoAir : 0.6)
    out.logoY = y + out.logoSide / 2
    y += out.logoSide
  }
  out.height = y
  out.fixed = logos ? out.logoSide : 0
  return out
}

function shift(layout, dy) {
  const moved = { ...layout, baselines: layout.baselines.map((y) => y + dy) }
  for (const key of [
    'eyebrowBase',
    'titleTop',
    'titleBase',
    'cutY',
    'ruleY',
    'daysBase',
    'monthBase',
    'logoY',
  ]) {
    if (Number.isFinite(layout[key])) moved[key] = layout[key] + dy
  }
  return moved
}

// ---- Capas pre-dibujadas ------------------------------------------------------

/** Una copia de la capa teñida de un color (para el fleco cromático). */
function tinted(source, color) {
  const canvas = K.makeCanvas(source.width, source.height)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(source, 0, 0)
  ctx.globalCompositeOperation = 'source-in'
  ctx.fillStyle = color
  ctx.fillRect(0, 0, source.width, source.height)
  return canvas
}

/** `source` a w×h achicando de a mitades (de un solo paso, Chrome no promedia). */
function resized(source, w, h) {
  let current = source
  while (current.width > w * 2 || current.height > h * 2) {
    const next = K.makeCanvas(
      Math.max(w, Math.round(current.width / 2)),
      Math.max(h, Math.round(current.height / 2)),
    )
    const nctx = next.getContext('2d')
    nctx.imageSmoothingQuality = 'high'
    nctx.drawImage(current, 0, 0, next.width, next.height)
    current = next
  }
  const out = K.makeCanvas(w, h)
  const octx = out.getContext('2d')
  octx.imageSmoothingQuality = 'high'
  octx.drawImage(current, 0, 0, w, h)
  return out
}

/**
 * El escudo del motor ya al tamaño del afiche: en reposo se dibuja 1:1 y queda
 * nítido en la imagen fija (achicarlo al dibujar lo escalonaba).
 */
function posterLogo(logo, scale) {
  const side = Math.max(2, 2 * Math.round((logo.side * scale) / 2))
  return {
    sharp: resized(logo.sharp, side, side),
    dark: resized(logo.dark, side, side),
    halo: resized(logo.halo, side, side),
    blur: resized(logo.blur, side, side),
    side,
    size: logo.size * scale,
    temp: K.makeCanvas(side, side),
  }
}

/** Dibuja una capa de `textSprite` con su línea de base centrada en (x, y). */
function drawLine(ctx, sprite, x, y, { alpha = 1, image = sprite.canvas, crisp = false } = {}) {
  if (alpha <= 0.002) return
  ctx.globalAlpha = Math.min(1, alpha)
  let left = x - sprite.left - sprite.width / 2
  let top = y - sprite.baseline
  if (crisp) {
    left = Math.round(left)
    top = Math.round(top)
  }
  ctx.drawImage(image, left, top)
}

/** Una letra suelta: su origen (izquierda, línea de base) en (x, y), a `scale`. */
function drawGlyph(ctx, sprite, image, x, y, scale, alpha) {
  if (alpha <= 0.002) return
  ctx.globalAlpha = Math.min(1, alpha)
  if (scale === 1) {
    ctx.drawImage(image, Math.round(x - sprite.left), Math.round(y - sprite.baseline))
    return
  }
  const m = ctx.getTransform()
  // Origen en coordenadas del cuadro, a través de la transformación de cámara.
  ctx.setTransform(
    m.a * scale,
    m.b * scale,
    m.c * scale,
    m.d * scale,
    m.a * x + m.c * y + m.e,
    m.b * x + m.d * y + m.f,
  )
  ctx.drawImage(image, -sprite.left, -sprite.baseline)
  ctx.setTransform(m)
}

/**
 * COMPITO EN… letra por letra, con dos tipografías del mismo dibujo: la grande
 * (600, para la entrada) y la del afiche (500, espaciada). Cada letra sabe
 * dónde está en cada una; el vuelo interpola posición, cuerpo y peso.
 */
function buildEyebrow(measure, label, family, layout, cap600, compact, lineY, material) {
  const words = label.split(/\s+/).filter(Boolean)
  if (!words.length) return null
  const head = words.length > 1 ? words.slice(0, -1).join(' ') : words[0]
  const tail = words.length > 1 ? words[words.length - 1] : ''
  const dots = '...'
  const full = tail ? `${head} ${tail}${dots}` : `${head}${dots}`
  const group = (index) => (index < head.length ? 0 : index >= full.length - dots.length ? 2 : 1)

  // Afiche: un renglón, 500, espaciado amplio (los puntos, juntos).
  const small = layout.eyebrowSize
  const smallTrack = small * POSTER.eyebrowTrack
  const dotTrack = small * 0.08
  measure.font = `500 ${small}px ${family}`
  measure.letterSpacing = '0px'
  const trackOf = (index) => (group(index) === 2 || group(index + 1) === 2 ? dotTrack : smallTrack)
  const smallX = []
  let extra = 0
  for (let index = 0; index < full.length; index += 1) {
    smallX.push(measure.measureText(full.slice(0, index)).width + extra)
    extra += index < full.length - 1 ? trackOf(index) : 0
  }
  const smallWidth = measure.measureText(full).width + extra
  const smallLeft = CX - smallWidth / 2

  // Entrada: la frase grande en el mismo renglón que el afiche, así viaja
  // como un solo bloque (posición, cuerpo y espaciado) sin cambiar de layout.
  const bigTrack = 0.015
  measure.font = `600 100px ${family}`
  const lineWidth = (text) =>
    measure.measureText(text).width + Math.max(0, text.length - 1) * bigTrack * 100
  const big = Math.min(compact ? 150 : 200, (900 / lineWidth(full)) * 100)
  const bigCap = big * cap600
  const lines = [full]
  const gap = bigCap * 0.3
  const blockHeight = bigCap * lines.length + gap * (lines.length - 1)
  // Si la cuenta dejó su línea encendida, COMPITO nace de esa misma línea.
  const firstBase = Number.isFinite(lineY)
    ? Math.max(800, Math.min(1060, lineY - 4))
    : 960 - blockHeight / 2 + bigCap
  measure.font = `600 ${big}px ${family}`
  const bigPos = []
  const rowHalf = []
  let offset = 0
  lines.forEach((line, row) => {
    const width = measure.measureText(line).width + Math.max(0, line.length - 1) * bigTrack * big
    rowHalf.push(width / 2)
    const left = CX - width / 2
    for (let index = 0; index < line.length; index += 1) {
      bigPos[offset + index] = {
        x: left + measure.measureText(line.slice(0, index)).width + index * bigTrack * big,
        y: firstBase + row * (bigCap + gap),
      }
    }
    offset += line.length + 1 // el espacio que separa los renglones en `full`
  })

  const letters = []
  for (let index = 0; index < full.length; index += 1) {
    const ch = full[index]
    if (ch === ' ' || !bigPos[index]) continue
    const bigSprite = textSprite(measure, ch, {
      weight: 600,
      size: big,
      family,
      fill: materialFill(material, metalFill(ICE)),
    })
    const smallSprite = textSprite(measure, ch, {
      weight: 500,
      size: small,
      family,
      fill: materialFill(material, metalFill(ICE)),
    })
    bigSprite.soft = softened(bigSprite.canvas, 7)
    letters.push({
      ch,
      group: group(index),
      big: bigPos[index],
      small: { x: smallLeft + smallX[index], y: layout.eyebrowBase },
      bigSprite,
      smallSprite,
    })
  }
  // Orden de entrada: de izquierda a derecha, en una ola corta. (Desde el
  // centro hacia afuera, a mitad de camino se leían letras sueltas: «MPI».)
  for (const g of [0, 1]) {
    const members = letters.filter((letter) => letter.group === g)
    members.forEach((letter, index) => {
      letter.order = index / Math.max(1, members.length - 1)
    })
  }
  letters
    .filter((letter) => letter.group === 2)
    .forEach((letter, index) => {
      letter.order = index
    })

  const center = { x: CX, y: firstBase - bigCap + blockHeight / 2 }
  const shine = K.buildSweep(
    (c) =>
      letters.forEach((letter) =>
        c.drawImage(
          letter.bigSprite.canvas,
          letter.big.x - letter.bigSprite.left,
          letter.big.y - letter.bigSprite.baseline,
        ),
      ),
    { x: 0, y: center.y - blockHeight / 2 - 40, width: WIDTH, height: blockHeight + 80 },
  )
  return {
    letters,
    big,
    small,
    bigCap,
    rows: lines.map((_, row) => firstBase + row * (bigCap + gap)),
    rowHalf,
    center,
    shine,
  }
}

/** El título gigante, solo contorno, a media resolución (cruza el fondo). */
function buildGhost(measure, title, family, size) {
  const half = size / 2
  measure.font = `600 ${half}px ${family}`
  measure.letterSpacing = '0px'
  const width = measure.measureText(title).width
  const cap = half * 0.72
  const pad = 12
  const canvas = K.makeCanvas(Math.ceil(width + pad * 2), Math.ceil(cap + pad * 2))
  const ctx = canvas.getContext('2d')
  ctx.font = `600 ${half}px ${family}`
  ctx.textBaseline = 'alphabetic'
  ctx.lineWidth = 1.6
  ctx.strokeStyle = 'rgb(190, 222, 246)'
  ctx.strokeText(title, pad, pad + cap)
  return { canvas, scale: 2, width: canvas.width * 2, height: canvas.height * 2 }
}

/**
 * Polvo fino alrededor del título: lo atrae la tensión, lo empuja la onda y
 * después queda suspendido en la luz hasta el final, subiendo muy despacio.
 * Tres tamaños (z): el lejano es chico y tenue, el cercano más grande y suave.
 */
function buildDust(random, cx, cy, count) {
  const dust = []
  for (let index = 0; index < count; index += 1) {
    const angle = random() * Math.PI * 2
    const radius = 150 + random() ** 0.65 * 600
    const z = 0.3 + random() * 0.7
    dust.push({
      x: cx + Math.cos(angle) * radius * 1.15,
      y: cy + Math.sin(angle) * radius * 0.95,
      r: 0.45 + random() * 1.15,
      z,
      alpha: 0.35 + random() * 0.55,
      sway: 0.35 + random() * 0.8,
      phase: random() * Math.PI * 2,
      rise: (5 + random() * 12) * z, // px/s, los cercanos suben más rápido (parallax)
    })
  }
  return dust
}

/**
 * Bokeh: pocas luces grandes y muy desenfocadas en primer plano, que aparecen
 * con el golpe y derivan despacio hasta el final (la profundidad del afiche).
 */
function buildBokeh(random, count, avoid) {
  // El título ocupa casi todo el ancho: su franja (con aire) queda libre.
  const top = 300
  const span = 1300 - (avoid.bottom - avoid.top)
  const bokeh = []
  for (let index = 0; index < count; index += 1) {
    const side = index % 2 === 0 ? -1 : 1
    const along = random() * span
    bokeh.push({
      // Fuera de la columna del texto: a los costados y en las esquinas.
      // Bien afuera de la columna: la fecha y los escudos quedan limpios.
      x: CX + side * (380 + random() * 170),
      y: top + along < avoid.top ? top + along : top + along + (avoid.bottom - avoid.top),
      // Desenfoque de lente chico (polvo fuera de foco), no manchas: con
      // 60–170 px se leían como círculos decorativos alrededor de la fecha.
      size: 26 + random() * 44,
      alpha: 0.06 + random() * 0.07,
      dx: (random() - 0.5) * 14, // px/s
      dy: -(4 + random() * 10),
      phase: random() * Math.PI * 2,
    })
  }
  return bokeh
}

/** Una mota: núcleo nítido y halo corto (se lee como un punto de luz, no como bruma). */
function buildMoteSprite() {
  const canvas = K.makeCanvas(64, 64)
  const ctx = canvas.getContext('2d')
  const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  glow.addColorStop(0, 'rgba(246, 251, 255, 1)')
  glow.addColorStop(0.1, 'rgba(232, 244, 255, 0.95)')
  glow.addColorStop(0.28, 'rgba(176, 214, 244, 0.32)')
  glow.addColorStop(0.6, 'rgba(140, 192, 236, 0.07)')
  glow.addColorStop(1, 'rgba(140, 192, 236, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 64, 64)
  return canvas
}

/** Un bokeh: un disco desenfocado, apenas más claro en el borde (como en una lente). */
function buildBokehSprite() {
  const canvas = K.makeCanvas(256, 256)
  const ctx = canvas.getContext('2d')
  const disc = ctx.createRadialGradient(128, 128, 0, 128, 128, 128)
  disc.addColorStop(0, 'rgba(150, 200, 240, 0.55)')
  disc.addColorStop(0.72, 'rgba(160, 208, 244, 0.7)')
  disc.addColorStop(0.86, 'rgba(186, 222, 250, 0.85)')
  disc.addColorStop(0.95, 'rgba(160, 208, 244, 0.25)')
  disc.addColorStop(1, 'rgba(150, 200, 240, 0)')
  ctx.fillStyle = disc
  ctx.fillRect(0, 0, 256, 256)
  return softened(canvas, 4)
}

/** Cuánto ilumina la franja satinada al punto (x, y): el polvo también la refleja. */
function sweepLight(sweep, p, band, x, y) {
  if (!sweep || p <= 0 || p >= 1) return 0
  const along = sweep.height
  const center = -band * 2 + easeInOutSine(p) * (along + band * 4)
  const tilt = sweep.width * 0.3
  const px = x - sweep.x
  const py = y - sweep.y - (center - band)
  const k = (px * tilt + py * 2 * band) / (tilt * tilt + 4 * band * band)
  return Math.max(0, 1 - Math.abs(k - 0.5) / 0.14) * Math.sin(Math.PI * p) ** 0.6
}

// ---- Construcción ----------------------------------------------------------------

/**
 * Prepara el cierre: mide y ubica todo, dibuja las capas y fija dónde suelta
 * el motor el bloom del golpe. Sin título no hay cierre.
 */
export function buildFinaleAct(scene, measure) {
  const title = String(scene.texts?.title ?? '')
    .trim()
    .toUpperCase()
  const span = scene.timeline?.acts?.finale
  if (!title || !span) return null
  const family = scene.fonts.display
  // Con cuenta, «COMPITO EN» releva al número en la línea (ronda 13).
  const count = scene.timeline?.acts?.count
  const times = finaleActTimes(span, { lead: count ? FINALE_LEAD * (count.tempo ?? 1) : 0 })
  const cap600 = capRatio(measure, 600, family)
  const cap500 = capRatio(measure, 500, family)
  const show = scene.options?.show ?? {}
  const label = String(scene.texts?.eyebrow ?? '').trim()
  // Una pieza que no es un torneo (la afiliación) trae sus propias líneas.
  const date = scene.texts?.poster
    ? scene.texts.poster
    : show.date === false
      ? null
      : finaleDateLines(
          finaleDates(scene.texts),
          scene.texts?.locale,
          { year: show.year === true },
        )
  const marks = (scene.logos ?? [])
    .map((logo, index) => ({ logo, scale: scene.stage?.marks?.[index]?.scale ?? 1 }))
    .filter((mark) => mark.logo?.sharp)

  // El bloque entero tiene que entrar en la zona segura: si no entra, se achica
  // el título (y con él todo lo que se mide en su mayúscula).
  // Con la firma del atleta (capa del motor, arriba de todo) el afiche empieza
  // debajo de su franja y se centra en lo que queda.
  const band = scene.signatureBand
  const ceiling = Math.max(SAFE_TOP + 40, Number.isFinite(band?.bottom) ? band.bottom + 44 : 0)
  const floor = SAFE_BOTTOM - 24
  const fit = fitTitle(measure, title, family)
  const room = floor - ceiling
  const needs = { cap600, cap500, eyebrow: Boolean(label), date, logos: marks.length }
  let f = 1
  let layout = layoutOf(fit, f, needs)
  for (let pass = 0; pass < 6 && layout.height > room; pass += 1) {
    f *= Math.max(0.8, (room - layout.fixed) / (layout.height - layout.fixed))
    layout = layoutOf(fit, f, needs)
  }
  const center = ceiling > SAFE_TOP + 40 ? (ceiling + floor) / 2 : POSTER.center
  const top = Math.max(ceiling, Math.min(center - layout.height / 2, floor - layout.height))
  layout = shift(layout, top)

  // El título: material satinado, versión desenfocada (estelas, pulso) y dos
  // copias teñidas (el fleco cromático del golpe).
  const lines = fit.lines.map((text, index) => {
    const sprite = textSprite(measure, text, {
      weight: 600,
      size: layout.sizes[index],
      family,
      fill: materialFill(scene.material, metalFill(ICE)),
    })
    sprite.soft = softened(sprite.canvas, 12)
    sprite.cyan = tinted(sprite.canvas, 'rgb(80, 196, 255)')
    sprite.warm = tinted(sprite.canvas, 'rgb(255, 120, 96)')
    return sprite
  })
  const titleWidth = Math.max(...lines.map((sprite) => sprite.width))

  // La fecha: los días como capas (entran enteros), el mes se escribe en vivo
  // mientras cierra su espaciado. Va en la letra editorial (la del cuerpo), no
  // en la del título: el mismo alto de mayúscula que tendría en la display,
  // con dígitos de peso medio que contrastan con el título condensado.
  let dateAct = null
  if (date && layout.daysSize) {
    const editorial = scene.fonts.body
    const toEditorial = cap500 / capRatio(measure, 500, editorial)
    layout = {
      ...layout,
      daysSize: layout.daysSize * toEditorial,
      monthSize: layout.monthSize ? layout.monthSize * toEditorial : layout.monthSize,
    }
    measure.font = `500 ${layout.daysSize}px ${editorial}`
    const naturalGap = layout.daysSize * 0.24
    const dashLength = layout.daysSize * 0.42
    const raw = date.days.map((text) => measure.measureText(text).width)
    const rawWidth =
      raw.reduce((sum, width) => sum + width, 0) +
      (date.days.length > 1 ? dashLength + naturalGap * 2 : 0)
    const daysSize =
      rawWidth > POSTER.daysWidth
        ? (layout.daysSize * POSTER.daysWidth) / rawWidth
        : layout.daysSize
    const k = daysSize / layout.daysSize
    const days = date.days.map((text) => {
      const sprite = textSprite(measure, text, {
        weight: 500,
        size: daysSize,
        family: editorial,
        fill: materialFill(scene.material, metalFill(ICE)),
      })
      sprite.soft = softened(sprite.canvas, 8)
      return sprite
    })
    const gapPx = naturalGap * k
    const dash = date.days.length > 1 ? dashLength * k : 0
    const total =
      days.reduce((sum, sprite) => sum + sprite.width, 0) + (dash ? dash + gapPx * 2 : 0)
    let x = CX - total / 2
    const centers = days.map((sprite, index) => {
      const center = x + sprite.width / 2
      x += sprite.width + (index === 0 && dash ? dash + gapPx * 2 : 0)
      return center
    })
    const daysCap = (daysSize * cap500) / toEditorial
    // El renglón chico nunca se sale del ancho útil (la vigencia de la
    // afiliación es más larga que un mes) ni del renglón más ancho del título:
    // el bloque cierra como una columna.
    let monthSize = layout.monthSize
    if (date.month && monthSize) {
      measure.font = `500 ${monthSize}px ${editorial}`
      const width =
        measure.measureText(date.month).width + date.month.length * monthSize * POSTER.monthTrack
      const limit = Math.min(POSTER.monthWidth, titleWidth || POSTER.monthWidth)
      if (width > limit) monthSize *= limit / width
    }
    dateAct = {
      days,
      centers,
      dash: dash
        ? {
            x: CX - total / 2 + days[0].width + gapPx + dash / 2,
            half: dash / 2,
            y: layout.daysBase - daysCap * 0.5,
            width: Math.max(2, daysCap * 0.06),
          }
        : null,
      month: date.month,
      monthLead: date.monthLead && date.month?.startsWith(`${date.monthLead} `) ? date.monthLead : '',
      monthSize,
      ruleHalf: titleWidth * POSTER.ruleHalf,
    }
  }

  // Los escudos, en fila y centrados, con su lado visible fijo.
  const logoRow = marks.map((mark, index) => {
    const scale = (layout.logoSide / mark.logo.size) * mark.scale
    const offset =
      marks.length > 1 ? (index === 0 ? -1 : 1) * ((layout.logoSide + POSTER.logoGap) / 2) : 0
    return {
      logo: posterLogo(mark.logo, scale),
      x: CX + offset,
      y: layout.logoY,
      side: index === 0 ? -1 : 1,
    }
  })

  // La línea que dejó la cuenta al plegarse el número (si la hay y empalma).
  const exit = scene.countAct?.exitLine
  const handover =
    exit && Number.isFinite(exit.y) && Math.abs((exit.at ?? span.start) - span.start) < 0.05
      ? exit
      : null
  const eyebrow = label
    ? buildEyebrow(measure, label, family, layout, cap600, times.compact, handover?.y, scene.material)
    : null

  // Una sola luz satinada para todo el afiche (título, fecha, escudos).
  const bottom = Number.isFinite(layout.logoY)
    ? layout.logoY + layout.logoSide / 2
    : (layout.monthBase ?? layout.daysBase ?? layout.titleBase)
  const sweepTop = (layout.eyebrowBase ?? layout.titleTop) - 80
  const sweep = times.sweep
    ? K.buildSweep(
        (c) => {
          lines.forEach((sprite, index) =>
            c.drawImage(
              sprite.canvas,
              Math.round(CX - sprite.left - sprite.width / 2),
              Math.round(layout.baselines[index] - sprite.baseline),
            ),
          )
          if (dateAct) {
            dateAct.days.forEach((sprite, index) =>
              c.drawImage(
                sprite.canvas,
                Math.round(dateAct.centers[index] - sprite.left - sprite.width / 2),
                Math.round(layout.daysBase - sprite.baseline),
              ),
            )
          }
          for (const mark of logoRow) {
            c.globalAlpha = 0.6
            c.drawImage(
              mark.logo.sharp,
              Math.round(mark.x - mark.logo.side / 2),
              Math.round(mark.y - mark.logo.side / 2),
            )
            c.globalAlpha = 1
          }
        },
        { x: 0, y: sweepTop, width: WIDTH, height: bottom - sweepTop + 60 },
      )
    : null

  const act = {
    times,
    layout,
    thread: buildThread(
      times,
      layout,
      eyebrow,
      handover,
      Math.max(...lines.map((sprite) => sprite.width)),
    ),
    lines,
    titleWidth,
    eyebrow,
    date: dateAct,
    logos: logoRow,
    ghost: times.ghost ? buildGhost(measure, title, family, layout.sizes[0] * 2.3) : null,
    dust: buildDust(
      K.seeded(`finale:${scene.seed ?? ''}`),
      CX,
      layout.cutY,
      times.compact ? 52 : 110,
    ),
    bokeh: buildBokeh(K.seeded(`finale:bokeh:${scene.seed ?? ''}`), times.compact ? 6 : 10, {
      top: layout.titleTop - 110,
      bottom: layout.titleBase + 110,
    }),
    moteSprite: buildMoteSprite(),
    bokehSprite: buildBokehSprite(),
    sweep,
    // Para el motor: la onda del GRAND BOOM en coordenadas de composición
    // (antes de la cámara), o null fuera de ella. Sus motas la siguen.
    shockAt: (t) => {
      const shock = shockAt(times, t)
      return shock && { x: CX, y: layout.cutY, radius: shock.radius, fade: shock.fade }
    },
  }
  // El golpe es CLASSIC: el bloom y la línea de luz del motor salen de la
  // línea entre renglones; la cámara mira al centro del afiche.
  const compositionCenter = top + layout.height / 2
  scene.focus.finale = { fx: CX, fy: compositionCenter, x: CX, y: layout.cutY }
  return act
}

// ---- Cuadro ----------------------------------------------------------------------

/**
 * El reloj del polvo: corre normal y frena con velocidad continua hasta
 * detenerse donde empieza la fija, así el último tramo queda quieto y
 * coincide con el PNG.
 */
function settled(times, t) {
  const rest = times.end - STILL
  const w = Math.max(0.2, Math.min(1, (rest - times.impact) / 2))
  const from = rest - w
  if (t <= from) return t
  const u = Math.min(1, (t - from) / w)
  return from + w * (u - (u * u) / 2)
}

/** La onda expansiva: radio y fuerza a `since` segundos del golpe. */
function shockAt(times, t) {
  const p = phase(t, times.shock.start, times.shock.duration)
  if (p <= 0 || p >= 1) return null
  return { radius: easeOutCubic(p) * 1550, fade: (1 - p) ** 1.4, p }
}

/**
 * Refracción: tres bandas concéntricas del cuadro ya dibujado, apenas
 * agrandadas, recortadas en anillos. La bruma y la foto se ondulan al pasar la
 * onda; lo que se dibuja después (el texto) queda nítido.
 */
function drawShock(ctx, act, shock, strength) {
  const m = ctx.getTransform()
  const cx = m.a * CX + m.c * act.layout.cutY + m.e
  const cy = m.b * CX + m.d * act.layout.cutY + m.f
  const zoom = Math.hypot(m.a, m.b)
  const radius = shock.radius * zoom
  const canvas = ctx.canvas
  const bands = [
    { offset: -46, width: 26, k: 0.006 },
    { offset: 0, width: 30, k: 0.016 },
    { offset: 42, width: 26, k: 0.007 },
  ]
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  for (const band of bands) {
    const inner = Math.max(0, radius + (band.offset - band.width) * zoom)
    const outer = radius + (band.offset + band.width) * zoom
    if (outer <= 1) continue
    const k = band.k * shock.fade * strength.impact
    if (k < 0.0008) continue
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, outer, 0, Math.PI * 2)
    ctx.arc(cx, cy, inner, 0, Math.PI * 2, true)
    ctx.clip()
    ctx.translate(cx, cy)
    ctx.scale(1 + k, 1 + k)
    ctx.translate(-cx, -cy)
    const x0 = Math.max(0, Math.floor(cx - outer))
    const y0 = Math.max(0, Math.floor(cy - outer))
    const x1 = Math.min(canvas.width, Math.ceil(cx + outer))
    const y1 = Math.min(canvas.height, Math.ceil(cy + outer))
    if (x1 > x0 && y1 > y0)
      ctx.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0)
    ctx.restore()
  }
  // El frente de la onda: un borde de luz casi invisible.
  const edge = 0.028 * shock.fade * strength.impact
  if (edge > 0.004 && radius > 8) {
    ctx.globalCompositeOperation = 'lighter'
    const ring = ctx.createRadialGradient(
      cx,
      cy,
      Math.max(0, radius - 22 * zoom),
      cx,
      cy,
      radius + 22 * zoom,
    )
    ring.addColorStop(0, 'rgba(150, 205, 245, 0)')
    ring.addColorStop(0.5, `rgba(205, 232, 252, ${edge})`)
    ring.addColorStop(1, 'rgba(150, 205, 245, 0)')
    ctx.fillStyle = ring
    ctx.fillRect(cx - radius - 30, cy - radius - 30, (radius + 30) * 2, (radius + 30) * 2)
  }
  ctx.restore()
}

function drawGhost(ctx, act, t, shock) {
  const ghost = act.ghost
  const window = act.times.ghost
  if (!ghost || t <= window.start || t >= window.end) return
  const p = phase(t, window.start, window.end - window.start)
  // Mientras COMPITO EN… vuela por delante, el fantasma se retira a medias.
  const flying = Math.sin(Math.PI * phase(t, act.times.travel.start, act.times.travel.duration))
  const envelope =
    smooth(phase(t, window.start, 0.45)) *
    (1 - smooth(phase(t, window.end - 0.7, 0.7))) *
    (1 - 0.6 * flying)
  const pushed = shock ? easeOutCubic(shock.p) : t > act.times.impact ? 1 : 0
  const scale = 1 + 0.14 * pushed
  const x = lerp(CX + 560, CX - 560, easeInOutSine(p))
  const y = act.layout.cutY + ghost.height * 0.06
  ctx.save()
  ctx.globalAlpha = 0.085 * envelope * (1 - 0.6 * pushed)
  ctx.translate(x, y)
  ctx.scale(scale * ghost.scale, scale * ghost.scale)
  ctx.drawImage(ghost.canvas, -ghost.canvas.width / 2, -ghost.canvas.height / 2)
  ctx.restore()
}

// La deriva del polvo y del bokeh termina igual en 15 y en 20 s: la imagen
// fija se arma con el guion de 15 s y tiene que ser también el último cuadro
// del de 20. El vaivén termina en el mismo valor de su reloj y la subida
// recorre lo mismo (en 20 s, más despacio). Son los valores con que terminaban
// en 15 s: ese video no cambia.
const DRIFT_AT_END = Object.freeze({ clock: 13.8666667, since: 3.0166667 })

function drawDust(ctx, act, now, shock) {
  const window = act.times.dust
  if (now <= window.start) return
  const t = settled(act.times, now)
  const I = act.times.impact
  const last = settled(act.times, act.times.end)
  const clock = t - last + DRIFT_AT_END.clock
  const drift = Math.max(0, t - I) * (DRIFT_AT_END.since / Math.max(0.5, last - I))
  const cx = CX
  const cy = act.layout.cutY
  const since = Math.max(0, t - I)
  const gather = smooth(phase(t, window.start, I - window.start))
  // Entra con la tensión, brilla en el golpe y queda a media luz, suspendido.
  const envelope = smooth(phase(t, window.start, 0.4)) * lerp(1, 0.8, smooth((since - 0.5) / 1.4))
  if (envelope <= 0.01) return
  const radius = shock ? shock.radius : t > I ? 1550 : 0
  const sweepP = act.times.sweep ? phase(now, act.times.sweep.start, act.times.sweep.duration) : 0
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const mote of act.dust) {
    // La tensión los acerca a la línea; la onda los empuja hacia afuera cuando
    // los alcanza y se frenan; después flotan. Nada depende del perfil: la
    // posición del último cuadro es la misma en los tres (el PNG es uno).
    let x = mote.x + (cx - mote.x) * 0.24 * gather * mote.z
    let y = mote.y + (cy - mote.y) * 0.24 * gather * mote.z
    const dx = x - cx
    const dy = y - cy
    const distance = Math.hypot(dx, dy) || 1
    const reached = smooth((radius - distance) / 180)
    const push = reached * 170 * mote.z * (1 - Math.exp(-since / 0.35))
    x += (dx / distance) * push + Math.sin(clock * mote.sway + mote.phase) * 9 * mote.z
    y +=
      (dy / distance) * push +
      Math.cos(clock * mote.sway * 0.8 + mote.phase) * 6 * mote.z -
      mote.rise * drift
    const lit = 1 + 1.6 * sweepLight(act.sweep, sweepP, 150, x, y)
    const size = (5 + mote.r * mote.z * 14) * (1 + 0.5 * reached * (1 - smooth(since / 0.6)))
    ctx.globalAlpha = Math.min(1, mote.alpha * (0.35 + 0.65 * mote.z) * envelope * 0.8 * lit)
    ctx.drawImage(act.moteSprite, x - size / 2, y - size / 2, size, size)
  }
  // El bokeh nace con el golpe (la onda lo enciende) y queda.
  const bloom = smooth(since / 0.8)
  if (bloom > 0.01) {
    for (const light of act.bokeh) {
      const x = light.x + light.dx * drift + Math.sin(clock * 0.4 + light.phase) * 10
      const y = light.y + light.dy * drift
      ctx.globalAlpha = light.alpha * bloom
      ctx.drawImage(act.bokehSprite, x - light.size / 2, y - light.size / 2, light.size, light.size)
    }
  }
  ctx.restore()
}

function drawEyebrow(ctx, act, t, strength) {
  const eyebrow = act.eyebrow
  if (!eyebrow) return
  const times = act.times
  const travel = phase(t, times.travel.start, times.travel.duration)
  // Respira apenas mientras está quieto, grande (el empujón de cámara del texto).
  const hold = easeInOutSine(phase(t, times.word1.start, times.travel.start - times.word1.start))
  const breathe = 1 + 0.022 * hold
  ctx.save()
  for (const letter of eyebrow.letters) {
    // Entrada (desde su línea, desde el centro de la palabra, cerrando espaciado).
    let rise = 1
    let alpha = 1
    let spread = 1
    if (letter.group === 2) {
      const q = phase(t, times.dots.start + letter.order * times.dots.step, times.dots.duration)
      if (q <= 0) continue
      alpha = easeOutCubic(q)
    } else {
      const window = letter.group === 0 ? times.word1 : times.word2
      // Escalonado chico y cada letra lenta: la palabra sube entera, como una
      // ola que la recorre, y se lee desde el primer cuadro.
      const delay = letter.order * window.duration * 0.18
      const q = phase(t, window.start + delay, window.duration * 0.82)
      if (q <= 0) continue
      rise = CURVES.reveal(q)
      alpha = clamp01(q * 2.2)
      spread = lerp(1.14, 1, easeOutCubic(phase(t, window.start, window.duration)))
    }
    // Vuelo: posición y cuerpo interpolados, el peso se cruza a mitad de camino.
    // EN… viaja en arco: primero se corre a la derecha y después sube, así no
    // cruza a COMPITO, que se achica en su renglón.
    // Vuelo: toda la frase con la misma curva, un bloque que se achica.
    const q = easeInOutSine(travel)
    const bigX = eyebrow.center.x + (letter.big.x - eyebrow.center.x) * spread * breathe
    const bigY = eyebrow.center.y + (letter.big.y - eyebrow.center.y) * breathe
    const x = lerp(bigX, letter.small.x, q)
    const y = lerp(bigY, letter.small.y, q)
    // Asentada, exactamente su cuerpo: así se dibuja 1:1 y queda nítida en la fija.
    const size =
      travel >= 1
        ? eyebrow.small
        : Math.exp(lerp(Math.log(eyebrow.big * breathe), Math.log(eyebrow.small), q))
    const weight = smooth((travel - 0.25) / 0.5)
    // Mientras sube desde su línea (solo antes del vuelo), la línea la recorta.
    const rising = rise < 1 && travel <= 0
    if (rising) {
      const row = letter.group === 0 ? eyebrow.rows[0] : eyebrow.rows[eyebrow.rows.length - 1]
      const lineY = eyebrow.center.y + (row - eyebrow.center.y) * breathe + 4
      ctx.save()
      ctx.beginPath()
      ctx.rect(-WIDTH, -WIDTH, WIDTH * 3, lineY + WIDTH)
      ctx.clip()
    }
    const drop = (1 - rise) * eyebrow.bigCap * 1.05
    const bigScale = size / eyebrow.big
    if (weight < 1) {
      drawGlyph(
        ctx,
        letter.bigSprite,
        letter.bigSprite.canvas,
        x,
        y + drop,
        bigScale,
        alpha * (1 - weight),
      )
      // Estela vertical: al subir desde la línea y al volar.
      const speed = rising ? 1 - rise : Math.sin(Math.PI * clamp01(travel)) * (travel > 0 ? 1 : 0)
      if (speed > 0.05 && strength.blur > 0) {
        const direction = rising ? 1 : 1
        for (let sample = 1; sample <= 3; sample += 1) {
          const k = sample / 3
          drawGlyph(
            ctx,
            letter.bigSprite,
            letter.bigSprite.soft,
            x,
            y + drop + direction * k * 40 * speed,
            bigScale,
            alpha * (1 - weight) * (1 - k) * 0.4 * speed * strength.blur,
          )
        }
      }
    }
    if (weight > 0)
      drawGlyph(
        ctx,
        letter.smallSprite,
        letter.smallSprite.canvas,
        x,
        y,
        size / eyebrow.small,
        alpha * weight,
      )
    if (rising) ctx.restore()
  }
  ctx.globalAlpha = 1
  // Una luz fría recorre COMPITO EN… mientras está grande.
  if (times.shine && eyebrow.shine) {
    const p = phase(t, times.shine.start, times.shine.duration)
    if (p > 0 && p < 1 && travel <= 0) {
      ctx.save()
      ctx.translate(eyebrow.center.x, eyebrow.center.y)
      ctx.scale(breathe, breathe)
      ctx.translate(-eyebrow.center.x, -eyebrow.center.y)
      drawColdSweep(ctx, eyebrow.shine, p, 110, 0.9, false)
      ctx.restore()
    }
  }
  ctx.restore()
}

function drawTitle(ctx, act, t, strength) {
  const times = act.times
  const { layout, lines } = act
  const I = times.impact
  const since = t - I
  // Cuánto cede el título en el golpe (y vuelve, sin rebote).
  const punch =
    since >= 0
      ? 0.022 *
        strength.impact *
        (1 - easeOutQuint(phase(t, times.punch.start, times.punch.duration)))
      : 0
  const scale = 1 + punch
  ctx.save()
  if (scale !== 1) {
    ctx.translate(CX, layout.cutY)
    ctx.scale(scale, scale)
    ctx.translate(-CX, -layout.cutY)
  }
  const last = lines.length - 1
  lines.forEach((sprite, index) => {
    const baseline = layout.baselines[index]
    const falling = lines.length > 1 && index === last
    const window = falling ? times.last : times.first
    // Con tres renglones, los de arriba suben escalonados.
    const lag = !falling && lines.length > 2 ? (last - 1 - index) * 0.08 : 0
    const raw = phase(t, window.start + lag, window.duration)
    if (raw <= 0) return
    const settled = raw >= 1
    if (settled) {
      drawLine(ctx, sprite, CX, baseline, { crisp: scale === 1 })
      return
    }
    ctx.save()
    ctx.beginPath()
    // La máscara es la línea de luz: arriba de ella lo que sube, abajo lo que cae.
    if (falling) ctx.rect(0, layout.cutY, WIDTH, 4000)
    else ctx.rect(0, -2000, WIDTH, layout.cutY + 2000)
    ctx.clip()
    if (falling) {
      // CLASSIC sale de la línea en el golpe y frena hasta asentarse: en
      // ~5 cuadros, repartido (una curva más brusca lo revela en uno). Estela.
      const q = easeOutCubic(raw)
      const travel = (1 - q) * layout.caps[index] * 1.08
      const speed = 2 * (1 - q)
      drawLine(ctx, sprite, CX, baseline - travel, { alpha: clamp01(raw * 6) })
      if (strength.blur > 0) {
        for (let sample = 1; sample <= 3; sample += 1) {
          const k = sample / 3
          drawLine(ctx, sprite, CX, baseline - travel - k * 46 * speed, {
            image: sprite.soft,
            alpha: 0.36 * (1 - k) * strength.blur * Math.min(1, speed),
          })
        }
      }
    } else {
      // PITBULL sube desde la línea viniendo de más cerca, con aceleración
      // controlada: arranca rápido y frena antes de asentarse.
      const q = easeOutCubic(raw)
      const travel = (1 - q) * layout.caps[index] * 0.95
      const depth = lerp(1.09, 1, easeOutCubic(raw))
      ctx.translate(CX, baseline - layout.caps[index] / 2)
      ctx.scale(depth, depth)
      ctx.translate(-CX, -(baseline - layout.caps[index] / 2))
      const blur = (1 - raw) * 0.75 * strength.blur
      drawLine(ctx, sprite, CX, baseline + travel, { alpha: clamp01(raw * 2.4) * (1 - blur * 0.6) })
      if (blur > 0.02)
        drawLine(ctx, sprite, CX, baseline + travel, {
          image: sprite.soft,
          alpha: clamp01(raw * 2.4) * blur,
        })
    }
    ctx.restore()
  })
  ctx.globalAlpha = 1

  // El golpe sobre las letras: un fleco cromático de unos cuadros y, apenas
  // después, el segundo pulso (las letras sueltan luz y se apagan).
  if (since >= 0) {
    // Solo dentro de su ventana (arranca después del golpe, en el secundario).
    const chroma =
      t >= times.chroma.start ? 1 - phase(t, times.chroma.start, times.chroma.duration) : 0
    if (chroma > 0.01) {
      const k = chroma ** 2 * strength.impact
      ctx.globalCompositeOperation = 'lighter'
      lines.forEach((sprite, index) => {
        drawLine(ctx, sprite, CX - 5 * k, layout.baselines[index], {
          image: sprite.cyan,
          alpha: 0.3 * k,
        })
        drawLine(ctx, sprite, CX + 5 * k, layout.baselines[index], {
          image: sprite.warm,
          alpha: 0.22 * k,
        })
      })
      ctx.globalCompositeOperation = 'source-over'
    }
    const pulseSince = t - times.pulse.start
    if (pulseSince > 0 && pulseSince < times.pulse.duration) {
      const envelope = pulseSince < 0.07 ? pulseSince / 0.07 : Math.exp(-(pulseSince - 0.07) / 0.15)
      const level = 0.34 * envelope * strength.bloom
      if (level > 0.005) {
        ctx.globalCompositeOperation = 'lighter'
        lines.forEach((sprite, index) =>
          drawLine(ctx, sprite, CX, layout.baselines[index], { image: sprite.soft, alpha: level }),
        )
        ctx.globalCompositeOperation = 'source-over'
      }
    }
  }
  ctx.globalAlpha = 1
  ctx.restore()
}

/**
 * El hilo de luz del acto: la línea que dejó la cuenta (mismo lugar, mismo
 * ancho) pasa a ser la línea de la que nace COMPITO, baja para que nazca EN…,
 * se recoge mientras la frase vuela y se abre entre los renglones del título,
 * donde destella en el golpe. Una sola línea, nunca un corte.
 */
function buildThread(times, layout, eyebrow, handover, titleWidth) {
  const S = times.start
  const I = times.impact
  const keys = []
  const key = (t, y, half, alpha) => keys.push({ t, y, half, alpha })
  if (eyebrow) {
    const clip1 = eyebrow.rows[0] + 4
    const half1 = eyebrow.rowHalf[0] * 1.06
    if (handover) {
      key(S, handover.y, handover.half, 0)
      key(S + (handover.handover ?? 0.15), handover.y, handover.half, 1)
    } else {
      key(S, clip1, 24, 0)
      key(S + 0.15, clip1, half1 * 0.7, 1)
    }
    key(times.word1.start + times.word1.duration, clip1, half1, 0.9)
    if (eyebrow.rows.length > 1) {
      const clip2 = eyebrow.rows[1] + 4
      const half2 = Math.max(eyebrow.rowHalf[1] * 1.15, 120)
      key(Math.max(keys[keys.length - 1].t + 0.02, times.word2.start - 0.08), clip1, half1, 0.85)
      key(times.word2.start + 0.08, clip2, half2, 0.85)
      key(times.travel.start, clip2, half2, 0.55)
    } else {
      key(times.travel.start, clip1, half1, 0.55)
    }
    key(times.travel.start + times.travel.duration * 0.55, layout.cutY, 30, 0.2)
  } else {
    key(times.line.start, layout.cutY, 12, 0)
  }
  key(Math.max(keys[keys.length - 1].t + 0.02, times.line.open), layout.cutY, titleWidth * 0.56, 1)
  key(Math.max(keys[keys.length - 1].t + 0.01, I), layout.cutY, titleWidth * 0.56, 1)
  return keys
}

function threadAt(keys, t) {
  if (!keys.length || t < keys[0].t) return null
  for (let index = 1; index < keys.length; index += 1) {
    const b = keys[index]
    if (t <= b.t) {
      const a = keys[index - 1]
      const q = easeInOutSine(phase(t, a.t, b.t - a.t))
      return {
        y: lerp(a.y, b.y, q),
        half: lerp(a.half, b.half, q),
        alpha: lerp(a.alpha, b.alpha, q),
      }
    }
  }
  return keys[keys.length - 1]
}

function drawCut(ctx, act, t, strength) {
  const times = act.times
  const { line } = times
  if (t > line.out) return
  const state = threadAt(act.thread, Math.min(t, times.impact))
  if (state) {
    const gone = 1 - easeOutCubic(phase(t, times.impact, line.out - times.impact))
    drawCutLine(ctx, state.y, state.half, state.alpha * gone)
  }
  const since = t - times.impact
  if (since >= 0 && since < times.flare.duration) {
    K.drawFlare(
      ctx,
      CX,
      act.layout.cutY,
      // Ataque corto: la luz se enciende en ~2 cuadros, no en uno.
      smooth(since / 0.08) * Math.exp(-since * 3.2) * 0.42 * strength.bloom,
      lerp(150, WIDTH * 0.44, easeOutExpo(clamp01(since / 0.3))),
    )
  }
}

function drawDate(ctx, scene, act, t) {
  const date = act.date
  if (!date) return
  const { layout, times } = act
  // El filete: se abre desde el centro, finísimo.
  const rule = easeInOutSine(phase(t, times.rule.start, times.rule.duration))
  if (rule > 0 && layout.ruleY) {
    const half = date.ruleHalf * rule
    const fade = ctx.createLinearGradient(CX - half, 0, CX + half, 0)
    fade.addColorStop(0, 'rgba(200, 222, 240, 0)')
    fade.addColorStop(0.5, 'rgba(220, 234, 246, 0.62)')
    fade.addColorStop(1, 'rgba(200, 222, 240, 0)')
    ctx.globalAlpha = 1
    ctx.fillStyle = fade
    ctx.fillRect(CX - half, Math.round(layout.ruleY) - 0.75, half * 2, 1.5)
  }
  // Los días: enteros, con alfa, foco y poco recorrido (nunca recortados).
  const windows = [times.day1, times.day2]
  date.days.forEach((sprite, index) => {
    const raw = phase(t, windows[index].start, windows[index].duration)
    if (raw <= 0) return
    const q = easeOutCubic(raw)
    const y = layout.daysBase + (1 - q) * 16
    const blur = 1 - smooth(raw * 1.3)
    drawLine(ctx, sprite, date.centers[index], y, { alpha: q * (1 - blur * 0.7), crisp: raw >= 1 })
    if (blur > 0.02)
      drawLine(ctx, sprite, date.centers[index], y, { image: sprite.soft, alpha: q * blur })
  })
  ctx.globalAlpha = 1
  // El guion se dibuja desde el centro.
  if (date.dash) {
    const q = easeInOutSine(phase(t, times.dash.start, times.dash.duration))
    if (q > 0) {
      ctx.fillStyle = 'rgba(226, 236, 246, 0.9)'
      const half = date.dash.half * q
      ctx.fillRect(date.dash.x - half, date.dash.y - date.dash.width / 2, half * 2, date.dash.width)
    }
  }
  // El mes cierra su espaciado y sube apenas.
  if (date.month && layout.monthBase) {
    const raw = phase(t, times.month.start, times.month.duration)
    if (raw > 0) {
      const q = easeOutCubic(raw)
      ctx.save()
      ctx.globalAlpha = q
      ctx.font = `500 ${date.monthSize}px ${scene.fonts.body}`
      ctx.textBaseline = 'alphabetic'
      const track = date.monthSize * lerp(POSTER.monthTrack + 0.32, POSTER.monthTrack, q)
      const base = Math.round(layout.monthBase + (1 - q) * 9)
      if (date.monthLead) drawValidity(ctx, date, base, track)
      else {
        ctx.fillStyle = MONTH_INK
        K.trackedCenter(ctx, date.month, CX, base, track)
      }
      ctx.restore()
    }
  }
}

const MONTH_INK = 'rgba(214, 226, 238, 0.86)'
// La vigencia de la afiliación en dos tintas: el rótulo ("VIGENTE HASTA EL")
// plateado y tenue, la fecha en blanco: se lee primero el dato.
const LEAD_INK = 'rgba(168, 188, 210, 0.6)'
const VALUE_INK = 'rgba(240, 246, 252, 0.96)'

/**
 * El renglón se escribe entero una vez por tinta y el corte va por recorte, en
 * el medio del espacio entre el rótulo y la fecha: espaciado y centrado quedan
 * idénticos a los del renglón de una sola tinta.
 */
function drawValidity(ctx, date, base, track) {
  const spacing = 'letterSpacing' in ctx ? track : 0
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px'
  const width = (text) => ctx.measureText(text).width + spacing * [...text].length
  const left = CX + spacing / 2 - width(date.month) / 2
  const cut = left + width(date.monthLead) + width(' ') / 2
  const top = base - date.monthSize * 1.2
  const tall = date.monthSize * 1.6
  for (const [x, w, ink] of [
    [0, cut, LEAD_INK],
    [cut, WIDTH - cut, VALUE_INK],
  ]) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, top, w, tall)
    ctx.clip()
    ctx.fillStyle = ink
    K.trackedCenter(ctx, date.month, CX, base, track)
    ctx.restore()
  }
}

function drawLogos(ctx, act, t, strength) {
  const { logos, times } = act
  if (!logos.length) return
  logos.forEach((mark, index) => {
    const start = times.logos.start + index * times.logos.stagger
    const raw = phase(t, start, times.logos.duration)
    if (raw <= 0) return
    const q = easeInOutSine(raw)
    // Cada uno desde su plano: el primero de más lejos, el segundo de más
    // cerca; convergen, se enderezan y la luz los barre desde afuera.
    const depth = mark.side < 0 ? lerp(0.84, 1, q) : lerp(1.16, 1, q)
    const drift = (1 - q) * 46 * mark.side
    litLogo(
      ctx,
      mark.logo,
      raw >= 1 ? Math.round(mark.x) : mark.x + drift,
      raw >= 1 ? Math.round(mark.y) : mark.y + (1 - q) * 10,
      {
        scale: depth,
        alpha: clamp01(raw * 2.2),
        lit: easeInOutSine(clamp01(raw / 0.7)),
        from: mark.side < 0 ? 'left' : 'right',
        blur: (1 - q) * strength.blur,
        halo: 0.3 * (1 - q),
        rotate: (1 - q) * 0.035 * mark.side,
      },
    )
  })
  // Un filete vertical finísimo entre los dos: la firma conjunta.
  if (logos.length > 1) {
    const q = easeOutQuint(
      phase(t, times.logos.start + times.logos.duration * 0.45, times.logos.duration * 0.6),
    )
    if (q > 0) {
      const half = act.layout.logoSide * 0.26 * q
      ctx.globalAlpha = 0.34
      ctx.fillStyle = 'rgb(206, 224, 240)'
      ctx.fillRect(CX - 0.6, Math.round(logos[0].y) - half, 1.2, half * 2)
      ctx.globalAlpha = 1
    }
  }
}

/**
 * Una franja de luz fría que recorre la máscara (de arriba abajo, inclinada).
 * Entra y sale con suavidad: ni el primer ni el último cuadro tienen corte.
 */
function drawColdSweep(ctx, sweep, p, band, strength = 1, down = true) {
  if (!sweep || p <= 0 || p >= 1) return
  const lctx = sweep.layer.getContext('2d')
  if (!lctx) return
  const along = down ? sweep.height : sweep.width
  const center = -band * 2 + easeInOutSine(p) * (along + band * 4)
  const tilt = (down ? sweep.width : sweep.height) * 0.3
  const gradient = down
    ? lctx.createLinearGradient(0, center - band, tilt, center + band)
    : lctx.createLinearGradient(center - band, 0, center + band, tilt)
  gradient.addColorStop(0, 'rgba(180, 216, 244, 0)')
  gradient.addColorStop(0.42, 'rgba(196, 226, 250, 0.26)')
  gradient.addColorStop(0.5, 'rgba(240, 248, 255, 0.8)')
  gradient.addColorStop(0.58, 'rgba(196, 226, 250, 0.26)')
  gradient.addColorStop(1, 'rgba(180, 216, 244, 0)')
  lctx.globalCompositeOperation = 'source-over'
  lctx.clearRect(0, 0, sweep.width, sweep.height)
  lctx.fillStyle = gradient
  lctx.fillRect(0, 0, sweep.width, sweep.height)
  lctx.globalCompositeOperation = 'destination-in'
  lctx.drawImage(sweep.mask, 0, 0)
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = strength * Math.sin(Math.PI * p) ** 0.6
  ctx.drawImage(sweep.layer, sweep.x, sweep.y)
  ctx.restore()
}

export function drawFinaleAct(ctx, scene, t) {
  const act = scene.finaleAct
  if (!act || t < act.times.start - 0.02) return
  const strength = strengthOf(scene)
  const shock = shockAt(act.times, t)
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  drawGhost(ctx, act, t, shock)
  drawDust(ctx, act, t, shock)
  if (shock) drawShock(ctx, act, shock, strength)
  drawCut(ctx, act, t, strength)
  drawEyebrow(ctx, act, t, strength)
  drawTitle(ctx, act, t, strength)
  drawDate(ctx, scene, act, t)
  drawLogos(ctx, act, t, strength)
  if (act.sweep && act.times.sweep)
    drawColdSweep(
      ctx,
      act.sweep,
      phase(t, act.times.sweep.start, act.times.sweep.duration),
      150,
      0.7,
    )
  ctx.restore()
}
