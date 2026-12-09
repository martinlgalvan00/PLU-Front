import { storyKit as K } from '../storyCardService.js'

/**
 * Gala cinematográfica — la firma del atleta (Persistent Athlete Signature).
 *
 * El nombre completo está en TODOS los cuadros y es un solo elemento que
 * cambia de estado, letra por letra, sin desaparecer nunca:
 *
 *   apertura   firma de una línea arriba, debajo de la zona segura. Desde el
 *              primer cuadro se lee; el interletrado se cierra y la luz sube
 *              con los escudos, que siguen siendo los protagonistas.
 *   héroe      las letras bajan al lugar del Acto II: el nombre en su renglón
 *              y el apellido chico sobre su línea de base. En el golpe el
 *              apellido crece hasta ser monumental (con estela, eco y reflejo).
 *   cuenta     vuelve a ser la firma de arriba: la cuenta es la protagonista.
 *   cierre     firma arriba de todo, con un filete finísimo debajo; el último
 *              cuadro queda quieto y limpio (es la imagen fija).
 *
 * Cada letra se dibuja una vez por tamaño (`glyph`) y por cuadro solo se
 * compone: su lugar sale de interpolar entre las posiciones de los estados,
 * con el interletrado calculado sobre el ancho real de cada prefijo (así se
 * conserva el kerning de la fuente). No se estira ninguna letra: si el nombre
 * no entra, primero se cierra el interletrado, después baja el cuerpo y recién
 * ahí pasa a dos renglones.
 *
 * La capa se dibuja después del bloom, la bruma y las motas: ningún efecto la
 * tapa. Debajo lleva una sombra difusa que le da contraste sobre la foto y
 * sobre los golpes de luz.
 */

const {
  WIDTH,
  HEIGHT,
  CX,
  ICE,
  SAFE_TOP,
  clamp01,
  lerp,
  phase,
  easeOutCubic,
  easeOutExpo,
  easeInOutCubic,
  easeInOutSine,
} = K

// ---- Estilos -------------------------------------------------------------------
//
//   weight / heroWeight: peso de la firma / del apellido monumental
//   sizes: cuerpo de la firma en la apertura, la cuenta y el cierre
//   track / minTrack: interletrado en em (el mínimo antes de achicar)
//   min: cuerpo mínimo de la firma antes de pasar a dos renglones
//   stagger: desfase entre letras en los vuelos · pace: duración de los vuelos
//   levels: nombre y apellido en dos niveles (el nombre más chico y abierto)
export const SIGNATURE_STYLES = Object.freeze(['luxury', 'bold', 'editorial'])
export const SIGNATURE_DEFAULT_STYLE = 'luxury'

const STYLES = Object.freeze({
  luxury: Object.freeze({
    weight: 500,
    heroWeight: 500,
    sizes: Object.freeze({ opening: 46, countdown: 58, finale: 54 }),
    track: 0.34,
    minTrack: 0.16,
    min: 34,
    stagger: 0.024,
    pace: 1,
    levels: false,
  }),
  bold: Object.freeze({
    weight: 700,
    heroWeight: 700,
    sizes: Object.freeze({ opening: 52, countdown: 64, finale: 60 }),
    track: 0.14,
    minTrack: 0.06,
    min: 36,
    stagger: 0.014,
    pace: 0.85,
    levels: false,
  }),
  editorial: Object.freeze({
    weight: 500,
    heroWeight: 600,
    sizes: Object.freeze({ opening: 56, countdown: 66, finale: 62 }),
    track: 0.2,
    minTrack: 0.1,
    min: 34,
    stagger: 0.05,
    pace: 1.1,
    levels: true,
    firstScale: 0.58,
    firstTrack: 0.46,
  }),
})

export function signatureStyle(value) {
  return SIGNATURE_STYLES.includes(value) ? value : SIGNATURE_DEFAULT_STYLE
}

// ---- Geometría -------------------------------------------------------------------

const SIG_WIDTH = WIDTH - 200 // la firma nunca toca los 100 px de cada costado
const SIG_BASE = 352 // línea de base de la firma de un renglón
const SIG_TWO_BASE = 322 // la del primer renglón cuando son dos
const MIN_TEXT = 28 // ningún texto de la pieza por debajo de esto

// El héroe del Acto II (el lugar que ya usaba el motor): a la izquierda, el
// apellido ajustado a 888 px y apoyado en 1420 (1480 sin datos deportivos),
// así la foto conserva la cara arriba.
const HERO_X = 96
const HERO_WIDTH = 888
const HERO_MAX = 330
const HERO_MIN = 96
const HERO_FIRST = 66
const HERO_FIRST_TRACK = 16
const HERO_LEADING = 0.86 // distancia entre renglones del apellido, en cuerpos

// ---- El nombre --------------------------------------------------------------------

// Partículas que van pegadas a la palabra que sigue ("DI SANTO", "DE LA FUENTE").
const PARTICLES = new Set([
  'DA',
  'DAL',
  'DE',
  'DEL',
  'DELLA',
  'DI',
  'DO',
  'DOS',
  'DU',
  'LA',
  'LAS',
  'LE',
  'LO',
  'LOS',
  'MAC',
  'MC',
  'SAN',
  'SANTA',
  'VAN',
  'VON',
  'Y',
])

// Nombres de pila frecuentes (sin tildes). Solo deciden dónde termina el nombre
// cuando hay más de dos palabras: "JUAN IGNACIO / FERNÁNDEZ GONZÁLEZ" y
// "AGUSTINA / PÉREZ GARCÍA". La última palabra siempre es apellido.
const GIVEN = new Set(
  `AARON ABRIL ADRIAN AGUSTIN AGUSTINA AILEN ALAN ALBERTO ALDANA ALEJANDRA ALEJANDRO ALEXIS ALFREDO ALICIA ALMA
  ALVARO AMPARO ANA ANDREA ANDRES ANGEL ANGELES ANGELA ANTONELLA ANTONIO ARIEL AUGUSTO AURORA AXEL BAUTISTA BEATRIZ
  BELEN BENJAMIN BIANCA BRENDA BRUNO CAMILA CANDELA CARLA CARLOS CARMEN CAROLINA CATALINA CECILIA CELESTE CESAR
  CLARA CLAUDIA CLAUDIO CONSTANZA CRISTIAN CRISTINA DAMIAN DANIEL DANIELA DANTE DARIO DAVID DELFINA DIANA DIEGO
  DOLORES EDUARDO ELENA ELIAS EMANUEL EMILIA EMILIANO EMILIO ENRIQUE ESTEBAN ESTEFANIA EUGENIA EVA EZEQUIEL FABIAN
  FACUNDO FATIMA FEDERICO FELIPE FERNANDA FERNANDO FLORENCIA FRANCISCO FRANCO GABRIEL GABRIELA GASTON GERMAN
  GERONIMO GISELA GONZALO GRACIELA GUADALUPE GUIDO GUILLERMO GUSTAVO HECTOR HERNAN HORACIO HUGO IAN IGNACIO INES
  IRENE ISABEL ISIDRO IVAN JAVIER JAZMIN JESUS JOAQUIN JORGE JOSE JOSEFINA JUAN JUANA JULIA JULIAN JULIETA JULIO
  KAREN LAURA LAUTARO LEANDRO LEO LEON LEONARDO LORENA LORENZO LOURDES LUCAS LUCIA LUCIANA LUCIANO LUCIO LUIS LUJAN
  LUZ MAGDALENA MANUEL MANUELA MARCELA MARCELO MARCO MARCOS MARIA MARIANA MARIANO MARINA MARIO MARTA MARTIN MARTINA
  MATEO MATIAS MAURICIO MAXIMILIANO MAXIMO MELANIE MERCEDES MICAELA MIGUEL MILAGROS MILENA MONICA NAHUEL NATALIA
  NAZARENO NICOLAS NOELIA NORA OCTAVIO OLIVIA OMAR OSCAR PABLO PAOLA PATRICIA PATRICIO PAULA PAULINA PEDRO PILAR
  PRISCILA RAFAEL RAMIRO RAMON RAUL REBECA RENATA RICARDO ROBERTO ROCIO RODRIGO ROMAN ROMINA ROSA ROSARIO RUBEN
  SABRINA SALVADOR SAMUEL SANTIAGO SANTINO SARA SEBASTIAN SERGIO SILVIA SIMON SOFIA SOL SOLEDAD SONIA TADEO TAMARA
  TERESA THIAGO TIAGO TOBIAS TOMAS URIEL VALENTIN VALENTINA VALERIA VANESA VERONICA VICENTE VICTOR VICTORIA
  VIRGINIA XIMENA YAMILA YANINA ZOE`.split(/\s+/),
)

const plain = (word) => word.normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Palabras agrupadas con sus partículas: "DE LA FUENTE" es una sola unidad. */
function nameUnits(text) {
  const units = []
  let pending = ''
  for (const word of text.split(' ').filter(Boolean)) {
    const joined = pending ? `${pending} ${word}` : word
    if (PARTICLES.has(plain(word))) pending = joined
    else {
      units.push(joined)
      pending = ''
    }
  }
  if (pending) {
    if (units.length) units[units.length - 1] += ` ${pending}`
    else units.push(pending)
  }
  return units
}

/** Una unidad es nombre de pila si su última palabra lo es ("DE LOS ÁNGELES", "DEL CARMEN"). */
function isGiven(unit) {
  const words = unit.split(' ')
  return GIVEN.has(plain(words[words.length - 1]))
}

/**
 * El nombre del atleta listo para la firma: en mayúsculas, sin espacios de
 * más y partido en nombre(s) y apellido(s). Sin nombre, null.
 *   "Agustín Di Santo"                → AGUSTÍN · DI SANTO
 *   "Juan Ignacio Fernández González" → JUAN IGNACIO · FERNÁNDEZ GONZÁLEZ
 *   "María de los Ángeles Pérez del Río" → MARÍA DE LOS ÁNGELES · PÉREZ DEL RÍO
 *   "Ana"                             → · ANA (una sola palabra es el apellido)
 */
export function athleteNameParts(name) {
  const full = String(name ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleUpperCase('es-AR')
  if (!full) return null
  const units = nameUnits(full)
  if (units.length < 2) return { full, first: '', last: full }
  // El nombre es la primera unidad y las que siguen mientras sean nombres de
  // pila; siempre queda al menos una para el apellido.
  let cut = 1
  while (cut < units.length - 1 && isGiven(units[cut])) cut += 1
  return { full, first: units.slice(0, cut).join(' '), last: units.slice(cut).join(' ') }
}

// ---- Medir y ajustar -------------------------------------------------------------------
//
// Los anchos se miden una vez a 100 px y se escalan: el mismo texto con la
// misma fuente mide proporcional a su cuerpo. `prefix[i]` es el ancho de las
// primeras i letras (con el kerning de la fuente).
const REF = 100

function measureLine(measure, text, { family, weight }) {
  const chars = Array.from(text)
  measure.font = `${weight} ${REF}px ${family}`
  if ('letterSpacing' in measure) measure.letterSpacing = '0px'
  const prefix = chars.map((_, index) => measure.measureText(chars.slice(0, index).join('')).width)
  return { text, chars, prefix, width: measure.measureText(text).width, weight }
}

/** Ancho de un renglón medido a `size` px con `track` em entre letras. */
function lineWidth(line, size, track) {
  return (line.width * size) / REF + Math.max(0, line.chars.length - 1) * track * size
}

/**
 * El cuerpo y el interletrado con los que un renglón entra en `maxWidth`:
 * primero se cierra el interletrado hasta `minTrack`, después se achica el
 * cuerpo hasta `min`. `fits: false` si ni así entra (el que llama decide).
 */
export function fitLine(line, { size, track, minTrack, min, maxWidth }) {
  if (lineWidth(line, size, track) <= maxWidth) return { size, track, fits: true }
  const gaps = Math.max(1, line.chars.length - 1)
  const closed = (maxWidth / size - line.width / REF) / gaps
  if (closed >= minTrack) return { size, track: closed, fits: true }
  const fitted = maxWidth / (line.width / REF + (line.chars.length - 1) * minTrack)
  if (fitted >= min) return { size: fitted, track: minTrack, fits: true }
  return { size: Math.max(MIN_TEXT, fitted), track: minTrack, fits: false }
}

/** Dónde arranca cada letra de un renglón (x de la pluma), alineado en `anchor`. */
function placeLine(line, size, track, anchor, align) {
  const width = lineWidth(line, size, track)
  const left = align === 'center' ? anchor - width / 2 : anchor
  return line.prefix.map((p, index) => left + (p * size) / REF + index * track * size)
}

// ---- Los estados -----------------------------------------------------------------------
//
// Un estado es, para cada letra del nombre, { x, y, size }: x es la pluma
// (el comienzo de la letra), y la línea de base. Las letras se cuentan sobre
// "NOMBRE APELLIDO" sin los espacios.

/**
 * La firma (apertura, cuenta y cierre): uno o dos renglones centrados arriba.
 * Devuelve { slots(name, extraTrack), lines, oneLine } para cada estado.
 */
function buildSignatureStates(measure, parts, style, family) {
  const st = STYLES[style]
  const full = [parts.first, parts.last].filter(Boolean).join(' ')
  const lineFull = measureLine(measure, full, { family, weight: st.weight })
  const lineFirst = parts.first
    ? measureLine(measure, parts.first, { family, weight: st.weight })
    : null
  const lineLast = measureLine(measure, parts.last, { family, weight: st.weight })
  const firstCount = lineFirst ? lineFirst.chars.filter((c) => c !== ' ').length : 0

  // ¿Entra en un renglón en el cuerpo más grande (la cuenta)? Si no, dos
  // renglones en los tres estados, así la firma no cambia de forma entre actos.
  const probe = fitLine(lineFull, {
    size: st.sizes.countdown,
    track: st.track,
    minTrack: st.minTrack,
    min: st.min,
    maxWidth: SIG_WIDTH,
  })
  const oneLine = !st.levels && (probe.fits || !lineFirst)

  const states = {}
  for (const [name, nominal] of Object.entries(st.sizes)) {
    if (oneLine) {
      const fit = fitLine(lineFull, {
        size: nominal,
        track: st.track,
        minTrack: st.minTrack,
        min: st.min,
        maxWidth: SIG_WIDTH,
      })
      states[name] = { kind: 'one', fit, base: SIG_BASE }
      continue
    }
    // Dos renglones: nombre arriba y apellido abajo. En editorial el nombre
    // va más chico y abierto; en los otros, los dos con el mismo cuerpo.
    const firstSize = st.levels ? nominal * st.firstScale : nominal
    const firstTrack = st.levels ? st.firstTrack : st.track
    const fitLast = fitLine(lineLast, {
      size: nominal,
      track: st.track,
      minTrack: st.minTrack,
      min: st.min * 0.85,
      maxWidth: SIG_WIDTH,
    })
    let fitFirst = lineFirst
      ? fitLine(lineFirst, {
          size: firstSize,
          track: firstTrack,
          minTrack: st.minTrack,
          min: Math.max(MIN_TEXT, firstSize * 0.7),
          maxWidth: SIG_WIDTH,
        })
      : null
    if (!st.levels && fitFirst) {
      // Mismo cuerpo en los dos: el menor de los dos ajustes.
      const size = Math.min(fitFirst.size, fitLast.size)
      fitFirst = { ...fitFirst, size }
      fitLast.size = size
    }
    const firstBase = SIG_TWO_BASE - (st.levels ? 8 : 0)
    const gap = st.levels ? fitLast.size * 1.12 : fitLast.size * 1.28
    states[name] = { kind: 'two', fitFirst, fitLast, firstBase, lastBase: firstBase + gap }
  }

  // El interletrado de más (la apertura respira) nunca saca el renglón de los márgenes.
  const roomy = (line, fit, extra) => {
    if (!extra) return fit.track
    const gaps = Math.max(1, line.chars.length - 1)
    const widest = (SIG_WIDTH / fit.size - line.width / REF) / gaps
    return Math.max(fit.track, Math.min(fit.track + extra, widest))
  }

  /** Las posiciones de las letras en un estado (extraTrack: em de más, para respirar). */
  function slots(name, extraTrack = 0) {
    const state = states[name]
    const out = []
    if (state.kind === 'one') {
      const { size } = state.fit
      const track = roomy(lineFull, state.fit, extraTrack)
      const xs = placeLine(lineFull, size, track, CX, 'center')
      lineFull.chars.forEach((c, index) => {
        if (c !== ' ') out.push({ x: xs[index], y: state.base, size })
      })
      return out
    }
    if (lineFirst) {
      const { size } = state.fitFirst
      const xs = placeLine(
        lineFirst,
        size,
        roomy(lineFirst, state.fitFirst, extraTrack),
        CX,
        'center',
      )
      lineFirst.chars.forEach((c, index) => {
        if (c !== ' ') out.push({ x: xs[index], y: state.firstBase, size })
      })
    }
    const { size } = state.fitLast
    const xs = placeLine(lineLast, size, roomy(lineLast, state.fitLast, extraTrack), CX, 'center')
    lineLast.chars.forEach((c, index) => {
      if (c !== ' ') out.push({ x: xs[index], y: state.lastBase, size })
    })
    return out
  }

  return { states, slots, oneLine, firstCount, lineFirst, lineLast }
}

/**
 * El héroe del Acto II: el nombre en su renglón y el apellido monumental,
 * a la izquierda. Un apellido de varias unidades que quedaría chico en un
 * renglón ("FERNÁNDEZ GONZÁLEZ") pasa a dos, más grandes.
 */
function buildHeroStates(measure, parts, style, family, { sports }) {
  const st = STYLES[style]
  const lastUnits = nameUnits(parts.last)
  const base = sports ? 1420 : 1480
  const one = measureLine(measure, parts.last, { family, weight: st.heroWeight })
  const fitOne = Math.min(HERO_MAX, (HERO_WIDTH * REF) / one.width)
  let surname = [{ line: one, size: fitOne }]
  if (lastUnits.length > 1 && fitOne < 230) {
    // El corte más parejo entre unidades.
    let best = null
    for (let cut = 1; cut < lastUnits.length; cut += 1) {
      const top = measureLine(measure, lastUnits.slice(0, cut).join(' '), {
        family,
        weight: st.heroWeight,
      })
      const bottom = measureLine(measure, lastUnits.slice(cut).join(' '), {
        family,
        weight: st.heroWeight,
      })
      const size = Math.min(HERO_MAX * 0.8, (HERO_WIDTH * REF) / Math.max(top.width, bottom.width))
      if (!best || size > best.size) best = { top, bottom, size }
    }
    if (best && best.size > fitOne * 1.3) {
      surname = [
        { line: best.top, size: best.size },
        { line: best.bottom, size: best.size },
      ]
    }
  }
  const size = Math.max(HERO_MIN, surname[0].size)
  const bases = surname.map((_, index) => base - (surname.length - 1 - index) * size * HERO_LEADING)

  const first = parts.first
    ? measureLine(measure, parts.first, { family, weight: st.weight })
    : null
  const firstFit = first
    ? fitLine(first, {
        size: HERO_FIRST,
        track: HERO_FIRST_TRACK / HERO_FIRST,
        minTrack: 0.08,
        min: 40,
        maxWidth: HERO_WIDTH,
      })
    : null
  const firstBase = bases[0] - size * 0.78 - 40
  // El apellido chico, antes del golpe: en el renglón de abajo del nombre,
  // con el cuerpo del nombre (crece desde su línea de base).
  const smallSize = firstFit ? firstFit.size : HERO_FIRST
  const smallLine = measureLine(measure, parts.last, { family, weight: st.weight })
  const smallFit = fitLine(smallLine, {
    size: smallSize * 1.08,
    track: HERO_FIRST_TRACK / HERO_FIRST,
    minTrack: 0.06,
    min: 40,
    maxWidth: HERO_WIDTH,
  })

  const firstSlots = []
  if (first) {
    const xs = placeLine(first, firstFit.size, firstFit.track, HERO_X, 'left')
    first.chars.forEach((c, index) => {
      if (c !== ' ') firstSlots.push({ x: xs[index], y: firstBase, size: firstFit.size })
    })
  }
  const rowLast = []
  {
    const xs = placeLine(smallLine, smallFit.size, smallFit.track, HERO_X, 'left')
    smallLine.chars.forEach((c, index) => {
      if (c !== ' ') rowLast.push({ x: xs[index], y: bases[0], size: smallFit.size })
    })
  }
  // Antes del golpe el nombre baja ENTERO y se apoya en un renglón (se lee
  // durante todo el viaje); en el golpe el apellido se desprende y crece. Si el
  // nombre completo no entra ni chico, el apellido espera en su propio renglón.
  const rowLine = measureLine(measure, [parts.first, parts.last].filter(Boolean).join(' '), {
    family,
    weight: st.weight,
  })
  const rowFit = fitLine(rowLine, {
    size: HERO_FIRST,
    track: HERO_FIRST_TRACK / HERO_FIRST,
    minTrack: 0.08,
    min: 34,
    maxWidth: HERO_WIDTH,
  })
  let row = [...firstSlots, ...rowLast]
  if (rowFit.fits) {
    const xs = placeLine(rowLine, rowFit.size, rowFit.track, HERO_X, 'left')
    row = []
    rowLine.chars.forEach((c, index) => {
      if (c !== ' ') row.push({ x: xs[index], y: firstBase, size: rowFit.size })
    })
  }
  const heroLast = []
  surname.forEach(({ line }, row) => {
    const track = 0.01
    const xs = placeLine(line, size, track, HERO_X, 'left')
    line.chars.forEach((c, index) => {
      if (c !== ' ') heroLast.push({ x: xs[index], y: bases[row], size })
    })
  })
  const widest = Math.max(...surname.map(({ line }) => lineWidth(line, size, 0.01)))
  return {
    row,
    hero: [...firstSlots, ...heroLast],
    info: {
      x: HERO_X,
      align: 'left',
      surnameBase: bases[bases.length - 1],
      surnameSize: size,
      surnameLines: surname.length,
      surnameWidth: widest,
      top: first ? firstBase - firstFit.size * 0.8 : bases[0] - size * 0.78,
      firstBase,
      firstSize: firstFit?.size ?? 0,
    },
  }
}

// ---- El plan -----------------------------------------------------------------------------
//
// Los estados en el tiempo: [{ state, from, at, duration, order, ease }]. La
// firma está siempre en un estado o viajando entre dos. Todo sale de los actos
// del motor (`scene.timeline.acts`), no de segundos fijos.

/** Los viajes de la firma para una línea de tiempo de actos. */
export function signaturePlan(acts, style = SIGNATURE_DEFAULT_STYLE) {
  const st = STYLES[signatureStyle(style)]
  const { athlete: A, count: C, finale: F } = acts
  const moves = []
  let current = 'opening'
  const go = (to, at, duration, kind) => {
    moves.push({ from: current, to, at, duration, kind })
    current = to
  }
  if (A) {
    const t = A.tempo
    go('hero-row', A.start - 0.35 * t, 0.95 * t * st.pace, 'travel')
    go('hero', A.impact - 0.06 * t, 0.62 * t * st.pace, 'impact')
    // La salida en dos tiempos: el apellido se recoge en el renglón del nombre
    // y el nombre entero sube a la firma.
    go('hero-row', A.end - 1.02 * t * st.pace, 0.4 * t * st.pace, 'gather')
    go(C ? 'countdown' : 'finale', A.end - 0.6 * t * st.pace, 0.85 * t * st.pace, 'travel')
  } else if (C) {
    go('countdown', C.start - 0.2, 0.7, 'settle')
  }
  if (current !== 'finale') go('finale', F.start - 0.1, 0.7, 'settle')
  return moves
}

/** El estado (o el viaje) de la firma en `t`, para el QA y para depurar. */
export function signatureStateAt(plan, t) {
  let state = plan[0]?.from ?? 'opening'
  for (const move of plan) {
    if (t < move.at) return state
    if (t < move.at + move.duration) return `${move.from}→${move.to}`
    state = move.to
  }
  return state
}

// ---- Letras pre-dibujadas ----------------------------------------------------------------

function canvasOf(width, height) {
  return K.makeCanvas(Math.max(2, Math.ceil(width)), Math.max(2, Math.ceil(height)))
}

/** Una letra con su material plateado, una vez por cuerpo y peso. */
function glyph(ch, { family, weight, size }) {
  const probe = canvasOf(8, 8).getContext('2d')
  probe.font = `${weight} ${size}px ${family}`
  const m = probe.measureText(ch)
  const ascent = Math.max(size * 0.98, (m.actualBoundingBoxAscent || 0) + 2)
  const descent = Math.max(size * 0.26, (m.actualBoundingBoxDescent || 0) + 2)
  const pad = Math.ceil(size * 0.22)
  const left = Math.max(0, m.actualBoundingBoxLeft || 0)
  const width = Math.max(m.width, (m.actualBoundingBoxRight || 0) + left)
  const canvas = canvasOf(width + pad * 2 + left, ascent + descent + pad * 2)
  const ctx = canvas.getContext('2d')
  const ox = pad + left
  const baseline = pad + ascent
  ctx.font = `${weight} ${size}px ${family}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = K.metal(ctx, ICE, baseline, size)
  ctx.fillText(ch, ox, baseline)
  return { canvas, ox, oy: baseline, size }
}

/** Un desenfoque portable (Safari no tiene ctx.filter): achicar y agrandar. */
function blurred(source, factor) {
  const small = canvasOf(source.width / factor, source.height / factor)
  const sctx = small.getContext('2d')
  sctx.imageSmoothingQuality = 'high'
  sctx.drawImage(source, 0, 0, small.width, small.height)
  const out = canvasOf(source.width, source.height)
  const octx = out.getContext('2d')
  octx.imageSmoothingQuality = 'high'
  octx.drawImage(small, 0, 0, source.width, source.height)
  return out
}

// ---- La capa ------------------------------------------------------------------------------

/**
 * La firma del atleta para una escena de la Gala cinematográfica, o null si no
 * hay nombre o el atleta está oculto. Va después de buildAthleteAct: pisa
 * `scene.focus.athlete` con el centro del apellido monumental.
 */
export function buildAthleteIdentity(scene, measure) {
  if (scene.options?.show?.athlete === false) return null
  const parts = athleteNameParts(scene.texts?.athlete)
  if (!parts) return null
  const style = signatureStyle(scene.options?.signature)
  const st = STYLES[style]
  const family = scene.fonts.display
  const acts = scene.timeline.acts
  const sports = Boolean(scene.options?.show?.sportsData && (scene.texts.cls || scene.texts.day))

  const sig = buildSignatureStates(measure, parts, style, family)
  const hero = acts.athlete ? buildHeroStates(measure, parts, style, family, { sports }) : null
  const letters = Array.from([parts.first, parts.last].filter(Boolean).join(' ')).filter(
    (c) => c !== ' ',
  )
  // A qué palabra pertenece cada letra: en los vuelos viajan por palabra,
  // así el nombre se sigue leyendo mientras cruza el cuadro.
  const words = []
  ;[parts.first, parts.last]
    .filter(Boolean)
    .join(' ')
    .split(' ')
    .forEach((word, index) => Array.from(word).forEach(() => words.push(index)))
  const firstCount = sig.firstCount

  const states = {
    opening: sig.slots('opening'),
    countdown: sig.slots('countdown'),
    finale: sig.slots('finale'),
    ...(hero ? { 'hero-row': hero.row, hero: hero.hero } : {}),
  }
  const plan = signaturePlan(acts, style)

  // Cada letra en los cuerpos que va a necesitar: el de la firma (el mayor de
  // sus estados), el del renglón del héroe y, para el apellido, el monumental.
  const sprites = letters.map((ch, index) => {
    const wanted = new Map()
    const sigSize = Math.max(
      states.opening[index].size,
      states.countdown[index].size,
      states.finale[index].size,
    )
    wanted.set(Math.round(sigSize), st.weight)
    if (hero) {
      wanted.set(Math.round(states['hero-row'][index].size), st.weight)
      if (index >= firstCount) wanted.set(Math.round(states.hero[index].size), st.heroWeight)
    }
    return [...wanted.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([size, weight]) => glyph(ch, { family, weight, size }))
  })

  // El apellido monumental ya armado (para el eco y el reflejo del golpe).
  let surname = null
  if (hero) {
    const slots = states.hero.slice(firstCount)
    const size = hero.info.surnameSize
    const top = Math.min(...slots.map((s) => s.y)) - size * 1.05
    const bottom = Math.max(...slots.map((s) => s.y)) + size * 0.3
    const canvas = canvasOf(WIDTH, bottom - top)
    const cctx = canvas.getContext('2d')
    slots.forEach((slot, offset) => {
      const sprite = sprites[firstCount + offset][sprites[firstCount + offset].length - 1]
      cctx.drawImage(sprite.canvas, slot.x - sprite.ox, slot.y - top - sprite.oy)
    })
    surname = { canvas, top, glow: blurred(canvas, 10), sheen: canvasOf(WIDTH, bottom - top) }
    // La luz del golpe sale del centro del apellido.
    if (scene.focus?.athlete) {
      scene.focus.athlete.fx = HERO_X + Math.min(hero.info.surnameWidth, HERO_WIDTH) / 2
      scene.focus.athlete.fy = hero.info.surnameBase - size * 0.4
    }
  }

  const layer = {
    style,
    parts,
    letters,
    words,
    firstCount,
    states,
    plan,
    sprites,
    surname,
    hero: hero?.info ?? null,
    band: bandOf(sig),
    photo: Boolean(scene.photo),
    // Lienzos de trabajo, reusados en cada cuadro.
    work: canvasOf(WIDTH, HEIGHT),
    shine: canvasOf(WIDTH, HEIGHT),
    small: canvasOf(WIDTH / 6, HEIGHT / 6),
    hidden: false,
    extraOpening: (extra) => sig.slots('opening', extra),
    stateAt: (t) => signatureStateAt(plan, t),
    boxAt: (t) => boxOf(lettersAt(layer, scene, t)),
  }
  return layer
}

function bandOf(sig) {
  let bottom = 0
  for (const state of Object.values(sig.states)) {
    const base = state.kind === 'one' ? state.base : state.lastBase
    const size = state.kind === 'one' ? state.fit.size : state.fitLast.size
    bottom = Math.max(bottom, base + size * 0.26)
  }
  // El filete del cierre va 26 px debajo de la última línea de base.
  return { top: SAFE_TOP, bottom: Math.ceil(bottom + 40) }
}

/**
 * La franja de arriba que la firma ocupa en la cuenta y en el cierre: los
 * actos III y IV no dibujan ahí. Sin firma, la franja por defecto.
 */
export function signatureBand(scene) {
  return scene?.identity?.band ?? { top: SAFE_TOP, bottom: 420 }
}

// ---- Movimiento ---------------------------------------------------------------------------

const EASES = {
  travel: easeInOutCubic,
  impact: easeOutExpo,
  gather: easeInOutCubic,
  settle: easeInOutSine,
}

/** Las letras en `t`: [{ x, y, size, index }] (sin cámara). */
function lettersAt(layer, scene, t) {
  const { plan, states, letters, firstCount } = layer
  const st = STYLES[layer.style]
  const acts = scene.timeline.acts
  const n = letters.length
  let move = null
  let state = plan[0]?.from ?? 'opening'
  for (const candidate of plan) {
    if (t < candidate.at) break
    if (t < candidate.at + candidate.duration) {
      move = candidate
      break
    }
    state = candidate.to
  }

  // La apertura respira: el interletrado se cierra mientras se encienden los escudos.
  const openingSlots = (time) => {
    const I = acts.intro
    const close = easeOutCubic(phase(time, 0, Math.max(0.3, I.impact)))
    return layer.extraOpening(0.16 * (1 - close))
  }
  const slotsOf = (name, time) => (name === 'opening' ? openingSlots(time) : states[name])

  if (!move) {
    const slots = slotsOf(state, t)
    return slots.map((s, index) => ({ ...s, index }))
  }

  const from = slotsOf(move.from, move.at)
  const to = states[move.to] ?? slotsOf(move.to, t)
  const ease = EASES[move.kind] ?? easeInOutCubic
  // En el golpe solo se mueve el apellido, letra por letra. En los viajes se
  // mueven las palabras (cada una entera, apenas escalonada por dentro), así
  // el nombre se lee durante todo el cruce.
  const { words } = layer
  let delays
  if (move.kind === 'impact' || move.kind === 'gather') {
    const movers = n - firstCount
    const spread = Math.min(st.stagger * Math.max(0, movers - 1), move.duration * 0.35)
    delays = words.map((_, index) =>
      index < firstCount || movers < 2 ? 0 : (spread * (index - firstCount)) / (movers - 1),
    )
  } else {
    const perWord = st.levels ? 0.09 : 0.06
    const inside = 0.006
    let firstOfWord = 0
    delays = words.map((word, index) => {
      if (index > 0 && words[index - 1] !== word) firstOfWord = index
      return word * perWord + (index - firstOfWord) * inside
    })
    const widest = Math.max(...delays)
    const cap = move.duration * 0.3
    if (widest > cap) delays = delays.map((d) => (d * cap) / widest)
  }
  const spread = Math.max(...delays)
  const each = move.duration - spread
  const travel = move.kind === 'travel'
  const list = from.map((a, index) => {
    const b = to[index]
    const local = phase(t, move.at + delays[index], each)
    const p = ease(local)
    // En los viajes x va un poco adelante de y: la trayectoria se curva.
    const px = travel ? easeOutCubic(local) * 0.35 + p * 0.65 : p
    const size = Math.exp(lerp(Math.log(a.size), Math.log(b.size), p))
    return { x: lerp(a.x, b.x, px), y: lerp(a.y, b.y, p), size, index, p }
  })
  if (!travel) return list
  // A mitad de camino cada palabra se acerca a cámara (crece desde su centro):
  // profundidad sin 3D falso, y las letras no se pisan.
  const centers = new Map()
  for (const l of list) {
    const word = words[l.index]
    const c = centers.get(word) ?? { x0: Infinity, x1: -Infinity, y: 0, n: 0 }
    c.x0 = Math.min(c.x0, l.x)
    c.x1 = Math.max(c.x1, l.x + l.size * 0.5)
    c.y += l.y
    c.n += 1
    centers.set(word, c)
  }
  return list.map((l) => {
    const c = centers.get(words[l.index])
    const depth = 1 + 0.18 * Math.sin(Math.PI * l.p)
    const cx = (c.x0 + c.x1) / 2
    const cy = c.y / c.n
    return {
      x: cx + (l.x - cx) * depth,
      y: cy + (l.y - cy) * depth,
      size: l.size * depth,
      index: l.index,
    }
  })
}

function boxOf(list) {
  if (!list.length) return { x: 0, y: 0, w: 0, h: 0 }
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const l of list) {
    x0 = Math.min(x0, l.x - l.size * 0.1)
    x1 = Math.max(x1, l.x + l.size * 0.75)
    y0 = Math.min(y0, l.y - l.size * 1.0)
    y1 = Math.max(y1, l.y + l.size * 0.25)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

// ---- Luz ----------------------------------------------------------------------------------

/** El destello de la firma en cada golpe (0..1): sube rápido y se apaga en ~1 s. */
function flareAt(scene, t) {
  const { intro: I, count: C, finale: F } = scene.timeline.acts
  const power = (scene.options?.impact ?? 1) * (scene.profile?.bloom ?? 1)
  let level = 0
  for (const [at, weight] of [
    [I?.impact, 0.5],
    [C?.impact, 0.45],
    [F?.impact, 0.75],
  ]) {
    if (!Number.isFinite(at)) continue
    const since = t - at
    if (since < 0 || since > 1.2) continue
    const fade = 1 - clamp01((since - 0.8) / 0.4)
    level = Math.max(level, weight * Math.min(1, since / 0.05) * Math.exp(-since / 0.45) * fade)
  }
  return clamp01(level * power)
}

/** Los barridos de luz: [inicio, duración]. Terminan antes del último cuadro. */
function sweepsOf(layer, scene) {
  const { intro: I, finale: F } = scene.timeline.acts
  const first = layer.plan[0]
  const out = []
  const introEnd = first ? first.at - 0.05 : F.start
  const introLength = Math.min(0.8, introEnd - I.impact)
  if (introLength > 0.3) out.push([I.impact, introLength])
  const finaleStart = F.impact + 0.45
  const finaleLength = Math.min(1, F.end - 0.35 - finaleStart)
  if (finaleLength > 0.35) out.push([finaleStart, finaleLength])
  return out
}

// ---- Dibujo -------------------------------------------------------------------------------

/** Dibuja una letra en (x, y) con cuerpo `size`, mezclando sus dos versiones más cercanas. */
function drawLetter(ctx, sprites, x, y, size, alpha) {
  let upper = sprites.findIndex((s) => s.size >= size - 0.5)
  if (upper < 0) upper = sprites.length - 1
  const big = sprites[upper]
  const low = upper > 0 ? sprites[upper - 1] : null
  // Siempre se achica la versión de arriba (nítida); la de abajo solo
  // acompaña un tramo corto para que un cambio de peso no salte.
  const mix = low ? clamp01((size / low.size - 1) / 0.18) : 1
  const put = (sprite, a) => {
    if (a <= 0.003) return
    const k = size / sprite.size
    ctx.globalAlpha = alpha * a
    ctx.drawImage(
      sprite.canvas,
      x - sprite.ox * k,
      y - sprite.oy * k,
      sprite.canvas.width * k,
      sprite.canvas.height * k,
    )
  }
  if (low && mix < 1) put(low, 1 - mix)
  put(big, mix)
}

/**
 * La firma en el cuadro `t`. Va dentro de la cámara del texto (profundidad 1),
 * después del bloom, la bruma y las motas, y antes de la viñeta.
 */
export function drawAthleteIdentity(ctx, scene, t) {
  const layer = scene.identity
  if (!layer || layer.hidden) return
  const { work, shine, small, sprites } = layer
  const list = lettersAt(layer, scene, t)
  const box = boxOf(list)
  const pad = 40
  const bx = Math.max(0, Math.floor(box.x - pad))
  const by = Math.max(0, Math.floor(box.y - pad))
  const bw = Math.min(WIDTH, Math.ceil(box.x + box.w + pad)) - bx
  const bh = Math.min(HEIGHT, Math.ceil(box.y + box.h + pad)) - by
  if (bw <= 0 || bh <= 0) return

  // 1 · las letras, con su estela cuando viajan rápido
  const wctx = work.getContext('2d')
  wctx.save()
  wctx.globalCompositeOperation = 'source-over'
  // Todo el lienzo: lo que quedó de cuadros anteriores fuera del recuadro se
  // filtraría al achicarlo (y el último cuadro dejaría de ser igual al PNG).
  wctx.clearRect(0, 0, WIDTH, HEIGHT)
  wctx.imageSmoothingQuality = 'high'
  const before = lettersAt(layer, scene, t - 1 / 30)
  let samples = null
  const opening = layer.stateAt(t) === 'opening'
  const lit = opening
    ? lerp(0.82, 1, easeOutCubic(phase(t, 0, Math.max(0.3, scene.timeline.acts.intro.impact))))
    : 1
  list.forEach((l, index) => {
    const prev = before[index]
    const travel = Math.hypot(l.x - prev.x, l.y - prev.y) + Math.abs(l.size - prev.size) * 1.5
    if (travel > 6) {
      // Desenfoque de movimiento: muestras dentro del mismo cuadro, pegadas
      // entre sí (se leen como estela, no como copias).
      samples = samples ?? [1, 2, 3, 4].map((k) => lettersAt(layer, scene, t - k / 150))
      const strength = Math.min(1, travel / 30)
      samples.forEach((list, k) => {
        const sample = list[index]
        drawLetter(
          wctx,
          sprites[l.index],
          sample.x,
          sample.y,
          sample.size,
          (0.2 - k * 0.04) * strength,
        )
      })
    }
    drawLetter(wctx, sprites[l.index], l.x, l.y, l.size, lit)
  })
  wctx.restore()

  // 2 · la sombra difusa debajo: contraste sobre la foto y sobre los golpes de luz
  const flare = flareAt(scene, t)
  const sctx = small.getContext('2d')
  const k = small.width / WIDTH
  sctx.save()
  sctx.globalCompositeOperation = 'source-over'
  sctx.clearRect(0, 0, small.width, small.height)
  sctx.imageSmoothingQuality = 'high'
  sctx.drawImage(work, bx, by, bw, bh, bx * k, by * k, bw * k, bh * k)
  sctx.globalCompositeOperation = 'source-in'
  sctx.fillStyle = 'rgb(2, 5, 10)'
  sctx.fillRect(0, 0, small.width, small.height)
  sctx.restore()
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.imageSmoothingQuality = 'high'
  ctx.globalAlpha = Math.min(0.75, (layer.photo ? 0.58 : 0.3) + flare * 0.15)
  ctx.drawImage(small, bx * k, by * k, bw * k, bh * k, bx - 6, by - 2, bw + 12, bh + 10)

  // 3 · las letras
  ctx.globalAlpha = 1
  ctx.drawImage(work, bx, by, bw, bh, bx, by, bw, bh)

  // 4 · el destello de los golpes: un halo de la misma firma
  if (flare > 0.01) {
    sctx.save()
    sctx.globalCompositeOperation = 'source-over'
    sctx.clearRect(0, 0, small.width, small.height)
    sctx.drawImage(work, bx, by, bw, bh, bx * k, by * k, bw * k, bh * k)
    sctx.restore()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = flare * 0.9
    ctx.drawImage(small, bx * k, by * k, bw * k, bh * k, bx - 8, by - 8, bw + 16, bh + 16)
  }

  // 5 · barridos de luz: apertura (con los escudos) y cierre (después del gran golpe)
  for (const [start, length] of sweepsOf(layer, scene)) {
    const p = phase(t, start, length)
    if (p <= 0 || p >= 1) continue
    drawSweepOver(ctx, work, shine, { bx, by, bw, bh }, p, 0.75)
  }

  ctx.restore()

  // 6 · el héroe: eco y reflejo del apellido monumental
  if (layer.surname && scene.timeline.acts.athlete) drawHeroLight(ctx, scene, layer, t)

  // 7 · el filete del cierre
  drawFinaleRule(ctx, scene, layer, t)
}

/** Una franja de luz que cruza las letras de izquierda a derecha, solo sobre ellas. */
function drawSweepOver(ctx, source, shine, { bx, by, bw, bh }, p, strength) {
  const hctx = shine.getContext('2d')
  hctx.save()
  hctx.globalCompositeOperation = 'source-over'
  hctx.clearRect(0, 0, shine.width, shine.height)
  hctx.drawImage(source, bx, by, bw, bh, bx, by, bw, bh)
  hctx.globalCompositeOperation = 'source-in'
  const front = bx + lerp(-0.2, 1.2, easeInOutSine(p)) * bw
  const band = hctx.createLinearGradient(front - 140, by, front + 140, by + bh * 0.35)
  band.addColorStop(0, 'rgba(200, 230, 255, 0)')
  band.addColorStop(0.5, 'rgba(246, 251, 255, 0.95)')
  band.addColorStop(1, 'rgba(200, 230, 255, 0)')
  hctx.fillStyle = band
  hctx.fillRect(bx, by, bw, bh)
  hctx.restore()
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = strength * Math.sin(Math.PI * p)
  ctx.drawImage(shine, bx, by, bw, bh, bx, by, bw, bh)
}

function drawHeroLight(ctx, scene, layer, t) {
  const A = scene.timeline.acts.athlete
  const { surname } = layer
  const impact = (scene.options?.impact ?? 1) * (scene.profile?.bloom ?? 1)
  // Solo mientras el apellido está quieto en su lugar.
  const state = layer.stateAt(t)
  if (state !== 'hero') return
  const echo = phase(t, A.impact, 0.8)
  if (echo > 0 && echo < 1) {
    const grow = 1 + 0.18 * easeOutCubic(echo)
    const cx = layer.hero.x + Math.min(layer.hero.surnameWidth, HERO_WIDTH) / 2
    const cy = layer.hero.surnameBase - layer.hero.surnameSize * 0.36
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = 0.34 * (1 - echo) ** 1.6 * impact
    ctx.translate(cx, cy)
    ctx.scale(grow, grow)
    ctx.drawImage(surname.glow, -cx, surname.top - cy)
    ctx.restore()
  }
  const p = phase(t, A.impact + 0.5 * A.tempo, 0.9 * A.tempo)
  if (p > 0 && p < 1) {
    // El lienzo del apellido empieza en `surname.top`.
    ctx.save()
    ctx.translate(0, surname.top)
    drawSweepOver(
      ctx,
      surname.canvas,
      surname.sheen,
      { bx: 0, by: 0, bw: WIDTH, bh: surname.canvas.height },
      p,
      0.55,
    )
    ctx.restore()
  }
}

/** El filete finísimo debajo de la firma en el cierre: se abre desde el centro. */
function drawFinaleRule(ctx, scene, layer, t) {
  const F = scene.timeline.acts.finale
  const move = layer.plan[layer.plan.length - 1]
  const start = move?.to === 'finale' ? move.at + move.duration * 0.5 : F.start
  const p = easeOutCubic(phase(t, start, 0.9))
  if (p <= 0) return
  const slots = layer.states.finale
  const last = slots[slots.length - 1]
  const y = Math.round(last.y + last.size * 0.26 + 22) + 0.5
  const half = Math.min(220, (layer.band.bottom - layer.band.top) * 1.6) * p
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  const line = ctx.createLinearGradient(CX - half, 0, CX + half, 0)
  line.addColorStop(0, 'rgba(214, 230, 244, 0)')
  line.addColorStop(0.5, 'rgba(214, 230, 244, 0.55)')
  line.addColorStop(1, 'rgba(214, 230, 244, 0)')
  ctx.fillStyle = line
  ctx.fillRect(CX - half, y - 0.5, half * 2, 1.2)
  ctx.restore()
}
