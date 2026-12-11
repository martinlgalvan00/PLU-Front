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
 *   cierre     firma arriba de todo; debajo, el COMPITO EN… del cierre se lee
 *              con ella como una frase. El último cuadro queda quieto y limpio
 *              (es la imagen fija).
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
    heroWeight: 600,
    finaleWeight: 600,
    // Interletrado de firma, no de rótulo: con 0,34 em el nombre se leía letra
    // por letra (auditoría del 09/12).
    finaleTrack: 0.13,
    sizes: Object.freeze({ opening: 50, countdown: 66, finale: 88 }),
    track: 0.2,
    minTrack: 0.1,
    // Un nombre excepcional pasa a dos renglones antes de quedar diminuto.
    min: 44,
    stagger: 0.012,
    pace: 1,
    levels: false,
  }),
  bold: Object.freeze({
    weight: 700,
    heroWeight: 700,
    finaleWeight: 700,
    finaleTrack: 0.12,
    sizes: Object.freeze({ opening: 56, countdown: 72, finale: 90 }),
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
    finaleWeight: 600,
    finaleTrack: 0.16,
    sizes: Object.freeze({ opening: 60, countdown: 74, finale: 92 }),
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

// El héroe del Acto II: el apellido monumental centrado (hasta el 85 % del
// ancho), apoyado en 1420 (1480 sin datos deportivos) para que la foto
// conserve la cara arriba; el nombre va arriba como rótulo espaciado.
const HERO_WIDTH = Math.round(WIDTH * 0.85)
const HERO_MAX = 330
const HERO_LEADING = 0.86 // distancia entre renglones del apellido, en cuerpos
const HERO_LABEL = 0.9 // el rótulo del nombre, en cuerpos de la firma de la cuenta
const OPTICAL = 0.47 // el centro óptico del cuadro, en alto, para el héroe sin foto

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
  ALVARO AMPARO ANA BARTOLOME BAUTISTA ANDREA ANDRES ANGEL ANGELES ANGELA ANTONELLA ANTONIO ARIEL AUGUSTO AURORA AXEL BEATRIZ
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

const plain = (word) => word.normalize('NFD').replace(/[\u0300-\u036f]/g, '')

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
 * Devuelve { states, slots(name, extraTrack), oneLine }.
 */
export function buildSignatureStates(measure, parts, style, family) {
  const st = STYLES[style]
  const full = [parts.first, parts.last].filter(Boolean).join(' ')
  // Los dos renglones de la firma: en editorial, nombre y apellido; en los
  // otros estilos, el corte entre unidades que deja los renglones más parejos.
  let topText = parts.first
  let bottomText = parts.last
  // Cuántas unidades del nombre van en el primer renglón cuando son dos.
  const firstUnits = parts.first ? nameUnits(parts.first).length : 0
  let cut = firstUnits
  if (!st.levels) {
    const units = nameUnits(full)
    let widest = Infinity
    // El corte nunca parte el nombre de pila: así el apellido monumental del
    // Acto II puede cortar en el mismo lugar y, al volver, cada palabra solo
    // viaja hacia su renglón (ninguna cruza a otra).
    for (let at = Math.max(1, firstUnits); at < units.length; at += 1) {
      const a = measureLine(measure, units.slice(0, at).join(' '), { family, weight: st.weight })
      const b = measureLine(measure, units.slice(at).join(' '), { family, weight: st.weight })
      const w = Math.max(lineWidth(a, REF, st.minTrack), lineWidth(b, REF, st.minTrack))
      if (w < widest) {
        widest = w
        topText = a.text
        bottomText = b.text
        cut = at
      }
    }
  }
  // Cada peso mide sus renglones (el cierre firma más pesado que la cuenta).
  const lineCache = new Map()
  const linesOf = (weight) => {
    if (!lineCache.has(weight)) {
      lineCache.set(weight, {
        full: measureLine(measure, full, { family, weight }),
        first: topText ? measureLine(measure, topText, { family, weight }) : null,
        last: measureLine(measure, bottomText, { family, weight }),
      })
    }
    return lineCache.get(weight)
  }

  // ¿Entra en un renglón en el cuerpo de la cuenta? Si no, dos renglones en
  // todos los estados, así la firma no cambia de forma entre actos.
  const base = linesOf(st.weight)
  const probe = fitLine(base.full, {
    size: st.sizes.countdown,
    track: st.track,
    minTrack: st.minTrack,
    min: st.min,
    maxWidth: SIG_WIDTH,
  })
  const oneLine = !st.levels && (probe.fits || !base.first)

  const states = {}
  for (const [name, size] of Object.entries(st.sizes)) {
    const finale = name === 'finale'
    const lines = linesOf(finale ? st.finaleWeight : st.weight)
    const track = finale ? st.finaleTrack : st.track
    const minTrack = Math.min(track, st.minTrack)
    if (oneLine) {
      const fit = fitLine(lines.full, { size, track, minTrack, min: st.min, maxWidth: SIG_WIDTH })
      states[name] = { kind: 'one', lines, fit, base: SIG_BASE }
      continue
    }
    // Dos renglones: nombre arriba y apellido abajo. En editorial el nombre
    // va más chico y abierto; en los otros, los dos con el mismo cuerpo. En el
    // cierre, un poco más chicos: dos renglones grandes empujarían el afiche.
    const nominal = finale ? size * 0.88 : size
    const firstSize = st.levels ? nominal * st.firstScale : nominal
    const firstTrack = st.levels ? st.firstTrack : track
    const fitLast = fitLine(lines.last, {
      size: nominal,
      track,
      minTrack,
      min: st.min * 0.85,
      maxWidth: SIG_WIDTH,
    })
    let fitFirst = lines.first
      ? fitLine(lines.first, {
          size: firstSize,
          track: firstTrack,
          minTrack,
          min: Math.max(MIN_TEXT, firstSize * 0.7),
          maxWidth: SIG_WIDTH,
        })
      : null
    if (!st.levels && fitFirst) {
      // Mismo cuerpo en los dos: el menor de los dos ajustes.
      const same = Math.min(fitFirst.size, fitLast.size)
      fitFirst = { ...fitFirst, size: same }
      fitLast.size = same
    }
    const firstBase = SIG_TWO_BASE - (st.levels ? 8 : 0)
    const gap = st.levels ? fitLast.size * 1.12 : fitLast.size * (finale ? 1.2 : 1.28)
    states[name] = { kind: 'two', lines, fitFirst, fitLast, firstBase, lastBase: firstBase + gap }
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
    const { lines } = state
    if (state.kind === 'one') {
      const { size } = state.fit
      return lineSlots(
        lines.full,
        size,
        roomy(lines.full, state.fit, extraTrack),
        CX,
        'center',
        state.base,
      )
    }
    const out = []
    if (lines.first) {
      const { size } = state.fitFirst
      out.push(
        ...lineSlots(
          lines.first,
          size,
          roomy(lines.first, state.fitFirst, extraTrack),
          CX,
          'center',
          state.firstBase,
        ),
      )
    }
    const { size } = state.fitLast
    out.push(
      ...lineSlots(
        lines.last,
        size,
        roomy(lines.last, state.fitLast, extraTrack),
        CX,
        'center',
        state.lastBase,
      ),
    )
    return out
  }

  return { states, slots, oneLine, cut: oneLine ? null : cut, firstUnits }
}

/** Las letras (sin espacios) de un renglón ubicado: [{ x, y, size }]. */
function lineSlots(line, size, track, anchor, align, y) {
  const xs = placeLine(line, size, track, anchor, align)
  const out = []
  line.chars.forEach((c, index) => {
    if (c !== ' ') out.push({ x: xs[index], y, size })
  })
  return out
}

/**
 * El héroe del Acto II. Tres estados para las mismas letras:
 *   hero-row   el nombre entero chico y espaciado, centrado donde va el rótulo
 *              (la firma bajó hasta ahí sin cambiar de forma)
 *   hero-line  el apellido chico y espaciado, posado sobre la línea de luz
 *              (de ahí nace); el nombre ya en su rótulo
 *   hero       el apellido monumental, centrado, crecido desde esa línea
 * Un apellido de varias unidades que quedaría chico en un renglón
 * ("FERNÁNDEZ GONZÁLEZ") pasa a dos o tres, más grandes, cada uno con su línea.
 */
export function buildHeroStates(measure, parts, style, family, { sports, sig, photo }) {
  const st = STYLES[style]
  const lastUnits = nameUnits(parts.last)
  // Con foto, abajo: la parte de arriba es de la cara. Sin foto se centra más
  // abajo (ver `OPTICAL`).
  let base = sports ? 1420 : 1480
  // El apellido en 1, 2 o 3 renglones (cortando entre unidades, lo más parejo
  // posible): gana el más grande, y un renglón más solo si agranda de verdad.
  // Nunca más ancho que HERO_WIDTH: si no entra, el cuerpo baja.
  const options = []
  const splits = (units, rows) => {
    if (rows === 1) return [[units.join(' ')]]
    const out = []
    for (let cut = 1; cut <= units.length - rows + 1; cut += 1) {
      for (const rest of splits(units.slice(cut), rows - 1))
        out.push([units.slice(0, cut).join(' '), ...rest])
    }
    return out
  }
  // Si la firma va en dos renglones y corta dentro del apellido, el apellido
  // monumental corta (también) ahí.
  const mustBreak = sig?.cut ? sig.cut - sig.firstUnits : 0
  const breaksAt = (texts) => {
    let count = 0
    return texts.slice(0, -1).some((text) => (count += nameUnits(text).length) === mustBreak)
  }
  for (let rows = 1; rows <= Math.min(3, lastUnits.length); rows += 1) {
    let best = null
    for (const texts of splits(lastUnits, rows)) {
      if (mustBreak > 0 && !breaksAt(texts)) continue
      const lines = texts.map((text) =>
        measureLine(measure, text, { family, weight: st.heroWeight }),
      )
      const cap = rows === 1 ? HERO_MAX : HERO_MAX * (rows === 2 ? 0.8 : 0.6)
      const size = Math.min(cap, (HERO_WIDTH * REF) / Math.max(...lines.map((l) => l.width)))
      if (!best || size > best.size) best = { lines, size }
    }
    if (best) options.push(best)
  }
  let pick = options[0]
  for (const option of options.slice(1)) {
    if (pick.size < 230 && option.size > pick.size * 1.3) pick = option
  }
  const size = pick.size
  const labelSize = st.sizes.countdown * HERO_LABEL
  if (!photo) {
    // Sin foto, el bloque entero (rótulo, apellido y datos) en el centro
    // óptico del cuadro, un poco arriba del geométrico: nada de un cuadro con
    // todo abajo y la mitad de arriba vacía.
    const top = base - (pick.lines.length - 1) * size * HERO_LEADING - size * 0.78 - 46
    const block = [top - labelSize * 0.72, base + (sports ? 110 : 0)]
    base += Math.round(OPTICAL * HEIGHT - (block[0] + block[1]) / 2)
  }
  const bases = pick.lines.map(
    (_, index) => base - (pick.lines.length - 1 - index) * size * HERO_LEADING,
  )

  // El rótulo: el cuerpo y el interletrado de la firma.
  const firstBase = bases[0] - size * 0.78 - 46
  const firstLine = parts.first
    ? measureLine(measure, parts.first, { family, weight: st.weight })
    : null
  const firstFit = firstLine
    ? fitLine(firstLine, {
        size: labelSize,
        track: st.track,
        minTrack: st.minTrack,
        min: st.min,
        maxWidth: SIG_WIDTH,
      })
    : null
  const label = firstLine
    ? lineSlots(firstLine, firstFit.size, firstFit.track, CX, 'center', firstBase)
    : []

  // El renglón: el nombre entero, como la firma, apoyado en la base del rótulo
  // (si no entra en uno, en dos parejos y el de abajo en esa base).
  const full = [parts.first, parts.last].filter(Boolean).join(' ')
  const rowLine = measureLine(measure, full, { family, weight: st.weight })
  const rowFit = fitLine(rowLine, {
    size: labelSize,
    track: st.track,
    minTrack: st.minTrack,
    min: st.min,
    maxWidth: SIG_WIDTH,
  })
  let row
  if (rowFit.fits) row = lineSlots(rowLine, rowFit.size, rowFit.track, CX, 'center', firstBase)
  else {
    const units = nameUnits(full)
    let best = null
    const cuts = sig?.cut
      ? [sig.cut]
      : Array.from({ length: units.length - 1 }, (_, index) => index + 1)
    for (const cut of cuts) {
      const a = measureLine(measure, units.slice(0, cut).join(' '), { family, weight: st.weight })
      const b = measureLine(measure, units.slice(cut).join(' '), { family, weight: st.weight })
      const fa = fitLine(a, {
        size: labelSize,
        track: st.track,
        minTrack: st.minTrack,
        min: MIN_TEXT,
        maxWidth: SIG_WIDTH,
      })
      const fb = fitLine(b, {
        size: labelSize,
        track: st.track,
        minTrack: st.minTrack,
        min: MIN_TEXT,
        maxWidth: SIG_WIDTH,
      })
      const small = Math.min(fa.size, fb.size)
      if (!best || small > best.small) best = { a, b, fa, fb, small }
    }
    row = [
      ...lineSlots(best.a, best.small, best.fa.track, CX, 'center', firstBase - best.small * 1.28),
      ...lineSlots(best.b, best.small, best.fb.track, CX, 'center', firstBase),
    ]
  }

  // El apellido chico sobre su línea de luz, y el monumental.
  const lineSmall = []
  const hero = []
  // Cada letra del apellido monumental (pluma y línea de base): las motas
  // del puente desde los escudos se juntan en sus formas.
  const glyphs = []
  pick.lines.forEach((line, index) => {
    const small = measureLine(measure, line.text, { family, weight: st.weight })
    const fit = fitLine(small, {
      size: labelSize,
      track: st.track,
      minTrack: st.minTrack,
      min: MIN_TEXT,
      maxWidth: SIG_WIDTH,
    })
    lineSmall.push(...lineSlots(small, fit.size, fit.track, CX, 'center', bases[index]))
    hero.push(...lineSlots(line, size, 0.01, CX, 'center', bases[index]))
    const xs = placeLine(line, size, 0.01, CX, 'center')
    line.chars.forEach((ch, k) => {
      if (ch !== ' ') glyphs.push({ ch, x: xs[k], y: bases[index] })
    })
  })
  const widest = Math.max(...pick.lines.map((line) => lineWidth(line, size, 0.01)))
  return {
    row,
    line: [...label, ...lineSmall],
    hero: [...label, ...hero],
    info: {
      x: CX,
      align: 'center',
      surnameBase: bases[bases.length - 1],
      surnameBases: bases,
      surnameSize: size,
      surnameLines: pick.lines.length,
      surnameWidth: widest,
      surnameGlyphs: glyphs,
      surnameFont: `${st.heroWeight} ${size}px ${family}`,
      top: (firstLine ? firstBase - firstFit.size : bases[0] - size * 0.78) - 10,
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

// En el golpe: qué parte del tramo es posarse en la línea (el resto es crecer).
const RISE_SPLIT = 0.3

/** Los viajes de la firma para una línea de tiempo de actos. */
export function signaturePlan(acts, style = SIGNATURE_DEFAULT_STYLE, { photo = false } = {}) {
  const st = STYLES[signatureStyle(style)]
  const { athlete: A, count: C, finale: F } = acts
  const moves = []
  let current = 'opening'
  const go = (to, at, duration, kind, via = null, split = 0) => {
    moves.push({ from: current, to, at, duration, kind, via, split })
    current = to
  }
  if (A) {
    const t = A.tempo
    const pace = t * st.pace
    // Las duraciones van de lo mínimo (lo que entra en un Acto II corto) a lo
    // lento y amplio que pide la Gala: el apellido monumental siempre queda
    // quieto al menos 0,9·tempo, y lo que sobre de ventana se reparte en
    // movimientos más lentos.
    const slow = { rise: (photo ? 1.25 : 1.15) * pace, recover: (photo ? 1.3 : 1.1) * pace }
    const quick = { rise: photo ? Math.max(0.6, pace) : 0.8 * pace, recover: 0.85 * pace }
    const hold = 0.9 * t
    // La vuelta a la firma termina apenas después del acto (nunca encima del
    // golpe del acto siguiente).
    const leaveBy = Math.min(A.end + 0.2 * t, C ? C.impact - 0.4 : F.start + 0.3)
    const need = (k) =>
      (1 - RISE_SPLIT) * lerp(quick.rise, slow.rise, k) + lerp(quick.recover, slow.recover, k)
    const room = leaveBy - A.impact - hold
    const k = clamp01((room - need(0)) / (need(1) - need(0)))
    const arriveAt = A.start + 0.05 * t
    // El apellido se posa en la línea de luz justo en A.impact (sin comerle
    // tiempo a la bajada: al menos 0,8 s) y de ahí crece letra por letra.
    const rise = Math.min(lerp(quick.rise, slow.rise, k), (A.impact - arriveAt - 0.84) / RISE_SPLIT)
    const recover = lerp(quick.recover, slow.recover, k)
    const riseAt = A.impact - RISE_SPLIT * rise
    // Baja entera cuando los escudos ya pasaron: un viaje vertical y legible.
    go('hero-row', arriveAt, Math.min(1.05 * pace, riseAt - 0.04 - arriveAt), 'travel')
    go('hero', riseAt, rise, 'impact', 'hero-line', RISE_SPLIT)
    // La vuelta: un solo movimiento continuo del apellido monumental a la
    // firma de arriba (posición, cuerpo e interletrado juntos, con velocidad y
    // aceleración cero en los extremos). Se llama 'gather': el motor apaga
    // los datos deportivos con él.
    go(C ? 'countdown' : 'finale', leaveBy - recover, recover, 'gather')
  } else if (C) {
    go('countdown', C.start - 0.2, 0.85 * C.tempo, 'settle')
  }
  if (current !== 'finale') go('finale', F.start - 0.15, 0.95 * F.tempo, 'settle')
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

// Las letras ya dibujadas y los lienzos de trabajo se comparten entre escenas
// (la vista previa, el video y la imagen fija arman cada una la suya): menos
// lienzos vivos en la GPU. Los de trabajo se limpian enteros en cada cuadro y
// el dibujo es sincrónico, así que compartirlos es seguro.
const GLYPHS = new Map()
const GLYPHS_MAX = 800
let scratch = null

function scratchCanvases() {
  scratch ??= {
    work: canvasOf(WIDTH, HEIGHT),
    shine: canvasOf(WIDTH, HEIGHT),
    small: canvasOf(WIDTH / 6, HEIGHT / 6),
  }
  return scratch
}

/** Una letra con su material plateado, una vez por cuerpo, peso y familia. */
function glyph(ch, options) {
  const key = `${options.family}|${options.weight}|${options.size}|${ch}`
  let sprite = GLYPHS.get(key)
  if (!sprite) {
    if (GLYPHS.size >= GLYPHS_MAX) GLYPHS.clear()
    sprite = drawGlyph(ch, options)
    GLYPHS.set(key, sprite)
  }
  return sprite
}

function drawGlyph(ch, { family, weight, size }) {
  const probe = canvasOf(8, 8).getContext('2d')
  probe.font = `${weight} ${size}px ${family}`
  const m = probe.measureText(ch)
  const ascent = Math.max(size * 0.98, (m.actualBoundingBoxAscent || 0) + 2)
  const descent = Math.max(size * 0.26, (m.actualBoundingBoxDescent || 0) + 2)
  const pad = Math.ceil(size * 0.22)
  const left = Math.max(0, m.actualBoundingBoxLeft || 0)
  const width = Math.max(m.width, (m.actualBoundingBoxRight || 0) + left)
  const canvas = canvasOf(width + pad * 2 + left, ascent + descent + pad * 2)
  // Siempre por CPU: Chrome rasteriza el texto por GPU o por CPU según cuántos
  // lienzos haya vivos, y el video y la imagen fija darían bytes distintos.
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const ox = pad + left
  const baseline = pad + ascent
  ctx.font = `${weight} ${size}px ${family}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = K.metal(ctx, ICE, baseline, size)
  ctx.fillText(ch, ox, baseline)
  return { canvas, ox, oy: baseline, size }
}

/** El contorno de una letra (para el apellido delineado antes del golpe). */
function outlineGlyph(ch, { family, weight, size }) {
  const face = glyph(ch, { family, weight, size })
  const canvas = canvasOf(face.canvas.width, face.canvas.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.font = `${weight} ${size}px ${family}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = 'rgb(236, 246, 255)'
  ctx.lineWidth = Math.max(2, size * 0.011)
  ctx.strokeText(ch, face.ox, face.oy)
  return { canvas, ox: face.ox, oy: face.oy, size }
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
  // Solo la línea de división y categoría (ver sportsLines en cinematic.js).
  const sports = Boolean(scene.options?.show?.sportsData && K.classText(scene.texts.cls ?? {}))

  const sig = buildSignatureStates(measure, parts, style, family)
  const hero = acts.athlete
    ? buildHeroStates(measure, parts, style, family, { sports, sig, photo: Boolean(scene.photo) })
    : null
  const letters = Array.from([parts.first, parts.last].filter(Boolean).join(' ')).filter(
    (c) => c !== ' ',
  )
  // A qué palabra pertenece cada letra: en los vuelos viajan por palabra,
  // así el nombre se sigue leyendo mientras cruza el cuadro.
  const firstCount = Array.from(parts.first).filter((c) => c !== ' ').length
  const words = []
  ;[parts.first, parts.last]
    .filter(Boolean)
    .join(' ')
    .split(' ')
    .forEach((word, index) => Array.from(word).forEach(() => words.push(index)))

  const states = {
    opening: sig.slots('opening'),
    countdown: sig.slots('countdown'),
    finale: sig.slots('finale'),
    ...(hero ? { 'hero-row': hero.row, 'hero-line': hero.line, hero: hero.hero } : {}),
  }
  const plan = signaturePlan(acts, style, { photo: Boolean(scene.photo) })

  // Cada letra en los cuerpos que va a necesitar: el de la firma (el mayor de
  // sus estados), el del renglón del héroe y, para el apellido, el monumental.
  const sprites = letters.map((ch, index) => {
    const wanted = new Map()
    wanted.set(
      Math.round(Math.max(states.opening[index].size, states.countdown[index].size)),
      st.weight,
    )
    wanted.set(Math.round(states.finale[index].size), st.finaleWeight)
    if (hero) {
      wanted.set(Math.round(states['hero-row'][index].size), st.weight)
      wanted.set(Math.round(states['hero-line'][index].size), st.weight)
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
    // El contorno del apellido monumental, en su lugar exacto: se dibuja con
    // luz antes del golpe y las letras lo llenan al llegar (11/12).
    const outline = canvasOf(WIDTH, bottom - top)
    const octx = outline.getContext('2d')
    slots.forEach((slot, offset) => {
      const index = firstCount + offset
      const sprite = sprites[index][sprites[index].length - 1]
      cctx.drawImage(sprite.canvas, slot.x - sprite.ox, slot.y - top - sprite.oy)
      const line = outlineGlyph(letters[index], {
        family,
        weight: st.heroWeight,
        size: Math.round(states.hero[index].size),
      })
      octx.drawImage(line.canvas, slot.x - line.ox, slot.y - top - line.oy)
    })
    surname = {
      canvas,
      top,
      outline,
      glow: blurred(canvas, 10),
      sheen: canvasOf(WIDTH, bottom - top),
    }
    // La luz del golpe sale del centro del apellido.
    if (scene.focus?.athlete) {
      scene.focus.athlete.fx = CX
      scene.focus.athlete.fy = hero.info.surnameBase - size * 0.4
    }
  }

  const layer = {
    outlineWindow: null,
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
    // Lienzos de trabajo, reusados en cada cuadro (y entre escenas).
    ...scratchCanvases(),
    hidden: false,
    extraOpening: (extra) => sig.slots('opening', extra),
    stateAt: (t) => signatureStateAt(plan, t),
    boxAt: (t) => boxOf(lettersAt(layer, scene, t)),
  }
  layer.outlineWindow = outlineWindow(scene, layer)
  return layer
}

function bandOf(sig) {
  let bottom = 0
  for (const state of Object.values(sig.states)) {
    const base = state.kind === 'one' ? state.base : state.lastBase
    const size = state.kind === 'one' ? state.fit.size : state.fitLast.size
    bottom = Math.max(bottom, base + size * 0.26)
  }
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

// Velocidad y aceleración cero en los dos extremos (Perlin): los cambios de
// estado de un elemento compartido nunca arrancan ni frenan de golpe.
const smootherstep = (p) => p * p * p * (p * (p * 6 - 15) + 10)

// Curvas suaves: la sine tiene la mitad del pico de velocidad de la cúbica
// (los viajes se leen calmos y sin estela larga). El único latigazo es el del
// golpe del apellido, y aun ese es quint, no expo.
const EASES = {
  travel: smootherstep,
  impact: easeOutCubic,
  gather: smootherstep,
  settle: smootherstep,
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
  // Sobre la foto, la vuelta con sine: el mismo arranque y frenado suaves con
  // un pico de velocidad 16 % menor (menos cambio por cuadro para el códec).
  const ease =
    move.kind === 'gather' && layer.photo ? easeInOutSine : (EASES[move.kind] ?? easeInOutCubic)
  // En el golpe solo se mueve el apellido, letra por letra. En los viajes se
  // mueven las palabras (cada una entera, apenas escalonada por dentro), así
  // el nombre se lee durante todo el cruce.
  const { words } = layer
  const via = move.via ? states[move.via] : null
  let delays
  if (move.kind === 'impact' || move.kind === 'gather') {
    // Al recogerse, el apellido se achica entero (escalonado se pisaban letras).
    const movers = n - firstCount
    const stagger = move.kind === 'gather' ? 0 : st.stagger
    const room = via ? move.duration * (1 - move.split) * 0.45 : move.duration * 0.35
    const spread = Math.min(stagger * Math.max(0, movers - 1), room)
    delays = words.map((_, index) =>
      index < firstCount || movers < 2 ? 0 : (spread * (index - firstCount)) / (movers - 1),
    )
  } else {
    // Los viajes: la firma viaja rígida, como un bloque (todas las letras con
    // el mismo tiempo), así la frase se lee entera durante todo el cruce.
    delays = words.map(() => 0)
  }
  const spread = Math.max(...delays)
  const each = move.duration - spread
  const travel = move.kind === 'travel'
  const arc = travel || move.kind === 'gather'
  const logLerp = (a, b, q) => Math.exp(lerp(Math.log(a), Math.log(b), q))
  if (via) {
    // Dos tiempos: todas juntas hasta la línea de luz (la palabra se sigue
    // leyendo) y de ahí, letra por letra, al destino. En el golpe el segundo
    // tiempo es el que pega; con foto, sin el latigazo final.
    const landAt = move.at + move.split * move.duration
    const grow = Math.max(0.05, move.duration * (1 - move.split) - spread)
    // El crecimiento: poderoso pero no agresivo (cúbica, sin latigazo).
    const second = move.kind === 'impact' ? easeOutCubic : smootherstep
    return from.map((a, index) => {
      const m = via[index]
      const b = to[index]
      if (t < landAt) {
        // Del renglón a los renglones del apellido: primero se separan en
        // vertical y después se acomodan en horizontal (ninguna palabra roza a
        // la de al lado mientras cambia de renglón).
        const local = phase(t, move.at, move.split * move.duration)
        const qy = smootherstep(clamp01(local / 0.8))
        const qx = smootherstep(clamp01((local - 0.2) / 0.8))
        return {
          x: lerp(a.x, m.x, qx),
          y: lerp(a.y, m.y, qy),
          size: logLerp(a.size, m.size, qx),
          index,
        }
      }
      const q = second(phase(t, landAt + delays[index], grow))
      return { x: lerp(m.x, b.x, q), y: lerp(m.y, b.y, q), size: logLerp(m.size, b.size, q), index }
    })
  }
  const list = from.map((a, index) => {
    const b = to[index]
    const local = phase(t, move.at + delays[index], each)
    const p = ease(local)
    // En los viajes, un arco suave: x arranca antes y y llega después.
    // En los viajes y en la vuelta, el cuerpo va con x: el interletrado nunca
    // se aprieta ni se abre de más, y los renglones se acomodan antes de subir
    // o bajar (no se pisan).
    const lead = travel ? 0.2 : 0.12
    const px = arc ? ease(clamp01(local / (1 - lead))) : p
    const py = arc ? ease(clamp01((local - lead) / (1 - lead))) : p
    return {
      x: lerp(a.x, b.x, px),
      y: lerp(a.y, b.y, py),
      size: logLerp(a.size, b.size, arc ? px : p),
      index,
      p,
    }
  })
  if (!travel) return list
  // A mitad de camino la firma entera se acerca apenas a cámara (crece desde
  // su centro): profundidad sin 3D falso, y los espacios crecen con ella.
  let x0 = Infinity
  let x1 = -Infinity
  let ySum = 0
  for (const l of list) {
    x0 = Math.min(x0, l.x)
    x1 = Math.max(x1, l.x + l.size * 0.5)
    ySum += l.y
  }
  const cx = (x0 + x1) / 2
  const cy = ySum / list.length
  return list.map((l) => {
    const depth = 1 + 0.08 * Math.sin(Math.PI * l.p)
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

// El halo de base de la firma: constante (también en la imagen fija).
const GLOW = 0.14

/** El destello de la firma en cada golpe (0..1): sube rápido y se apaga en ~1 s. */
function flareAt(scene, t) {
  const { intro: I, count: C, finale: F } = scene.timeline.acts
  const power = (scene.options?.impact ?? 1) * (scene.profile?.bloom ?? 1)
  let level = 0
  for (const [at, weight] of [
    [I?.impact, 0.5],
    [C?.impact, 0.45],
    // el del cierre, un instante después del golpe del afiche (que va en fases)
    [F ? F.impact + 0.1 : NaN, 0.75],
  ]) {
    if (!Number.isFinite(at)) continue
    // Se apaga del todo en 1,2 s, y siempre antes del tramo quieto del final.
    const span = Math.min(1.2, F.end - STILL_TAIL - at)
    const since = t - at
    if (span <= 0 || since < 0 || since > span) continue
    const fade = 1 - clamp01((since - span * 0.66) / (span * 0.34))
    level = Math.max(level, weight * Math.min(1, since / 0.05) * Math.exp(-since / 0.45) * fade)
  }
  return clamp01(level * power)
}

const SWEEP_NORM = Math.hypot(1, 0.45)

// Los últimos 0,6 s quedan quietos (el motor frena todo ahí): el último cuadro
// es la imagen fija.
const STILL_TAIL = 0.6

/** Los barridos de luz: [inicio, duración]. Terminan antes del último cuadro. */
function sweepsOf(layer, scene) {
  const { intro: I, count: C, finale: F } = scene.timeline.acts
  const first = layer.plan[0]
  const out = []
  // Apertura: con el golpe de los escudos, antes de que la firma viaje.
  const introEnd = first ? first.at - 0.05 : F.start
  const introLength = Math.min(0.8, introEnd - I.impact)
  if (introLength > 0.3) out.push([I.impact, introLength])
  // Cuenta: la luz cruza el nombre y termina en C.impact + 0,6, donde la toma
  // el satinado del número (Acto III): una sola pasada que baja a la cifra.
  if (C) {
    const countStart = C.impact + 0.25
    const countLength = Math.min(0.35, C.end - 0.2 - countStart)
    if (countLength > 0.25) out.push([countStart, countLength])
  }
  // Cierre: después del gran golpe, una pasada lenta que termina antes de que
  // el barrido frío del afiche (Acto IV, F.impact + 1,9·tempo) baje por él.
  const finaleStart = F.impact + 0.3 * F.tempo
  const finaleLength = Math.min(1.4 * F.tempo, F.end - STILL_TAIL - finaleStart)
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
  const opening = layer.stateAt(t) === 'opening'
  const lit = opening
    ? lerp(0.82, 1, easeOutCubic(phase(t, 0, Math.max(0.3, scene.timeline.acts.intro.impact))))
    : 1
  const travels = list.map((l, index) => {
    const prev = before[index]
    return Math.hypot(l.x - prev.x, l.y - prev.y) + Math.abs(l.size - prev.size) * 1.5
  })
  // Desenfoque de movimiento: medio cuadro de obturador, con tantas muestras
  // como hagan falta para que queden a menos de 4 px entre sí (una estela
  // continua, nunca copias sueltas).
  const fastest = Math.max(0, ...travels)
  const count = fastest > 6 ? Math.min(12, Math.ceil(fastest / 8)) : 0
  const samples = Array.from({ length: count }, (_, k) =>
    lettersAt(layer, scene, t - (k + 1) / count / 60),
  )
  const shown = surnameShown(scene, layer, t)
  list.forEach((l, index) => {
    const travel = travels[index]
    // La estela le quita luz a la letra en vez de sumarle: una letra que
    // viaja no brilla más que quieta (como en un obturador de verdad).
    const keep = l.index >= layer.firstCount ? shown : 1
    if (keep <= 0.003) return
    let own = lit * keep
    if (travel > 6) {
      const strength = Math.min(1, travel / 30)
      own = lit * (1 - 0.35 * strength)
      samples.forEach((sampleList, k) => {
        const sample = sampleList[index]
        const alpha = (keep * strength * 1.1 * (1 - k / count)) / (count + 1)
        drawLetter(wctx, sprites[l.index], sample.x, sample.y, sample.size, alpha)
      })
    }
    drawLetter(wctx, sprites[l.index], l.x, l.y, l.size, own)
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
  // Sobre la foto, la sombra de las letras grandes es un velo que además
  // calma la textura que dejan al moverse (la compresión lo agradece).
  const meanSize = list.reduce((sum, l) => sum + l.size, 0) / Math.max(1, list.length)
  const big = layer.photo ? clamp01((meanSize - 90) / 150) : 0
  ctx.globalAlpha = Math.min(0.8, (layer.photo ? 0.58 : 0.3) + flare * 0.15 + 0.2 * big)
  ctx.drawImage(small, bx * k, by * k, bw * k, bh * k, bx - 6, by - 2, bw + 12, bh + 10)

  // 3 · las letras
  ctx.globalAlpha = 1
  ctx.drawImage(work, bx, by, bw, bh, bx, by, bw, bh)

  // 4 · un halo de la misma firma: siempre apenas encendido (la luz de la
  // sala la toca) y más fuerte en los golpes
  const halo = Math.max(flare, GLOW)
  if (halo > 0.01) {
    sctx.save()
    sctx.globalCompositeOperation = 'source-over'
    sctx.clearRect(0, 0, small.width, small.height)
    sctx.drawImage(work, bx, by, bw, bh, bx * k, by * k, bw * k, bh * k)
    sctx.restore()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = halo * 0.9
    ctx.drawImage(small, bx * k, by * k, bw * k, bh * k, bx - 8, by - 8, bw + 16, bh + 16)
  }

  // 5 · barridos de luz: apertura (con los escudos) y cierre (después del gran golpe)
  for (const [start, length] of sweepsOf(layer, scene)) {
    const p = phase(t, start, length)
    if (p <= 0 || p >= 1) continue
    drawSweepOver(ctx, work, shine, { bx, by, bw, bh }, p, 0.75)
  }

  ctx.restore()

  // 6 · el héroe: el contorno que espera, la línea de luz, el destello al
  // asentarse, el eco y el reflejo
  if (layer.surname && scene.timeline.acts.athlete) {
    drawHeroOutline(ctx, scene, layer, t)
    drawHeroLine(ctx, scene, layer, t)
    drawHeroLight(ctx, scene, layer, t)
  }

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
  // La misma luz que el satinado del número de la cuenta: una banda diagonal
  // que avanza a la derecha y baja (dirección 1 : 0,45), de 0,22 del ancho.
  const front = bx + lerp(-0.2, 1.2, easeInOutSine(p)) * bw
  const cy = by + bh / 2
  const half = (0.22 * bw) / 2
  const dx = half / SWEEP_NORM
  const dy = (half * 0.45) / SWEEP_NORM
  const band = hctx.createLinearGradient(front - dx, cy - dy, front + dx, cy + dy)
  band.addColorStop(0, 'rgba(235, 245, 255, 0)')
  band.addColorStop(0.5, 'rgba(235, 245, 255, 0.95)')
  band.addColorStop(1, 'rgba(235, 245, 255, 0)')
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
  const impact =
    (scene.options?.impact ?? 1) * (scene.profile?.bloom ?? 1) * (layer.photo ? 0.3 : 1)
  // Solo mientras el apellido está quieto en su lugar, desde que se asienta.
  const state = layer.stateAt(t)
  if (state !== 'hero') return
  const rise = layer.plan.find((move) => move.kind === 'impact')
  const settled = rise ? rise.at + rise.duration : A.impact
  // El eco: nace con el apellido ya quieto (antes aparecía a mitad de camino
  // en un cuadro), crece y se apaga en una curva sin bordes.
  const echo = phase(t, settled, 1.1 * A.tempo)
  if (echo > 0 && echo < 1) {
    const grow = 1 + 0.16 * smootherstep(echo)
    const cx = layer.hero.x
    const cy = layer.hero.surnameBase - layer.hero.surnameSize * 0.36
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = 0.34 * Math.sin(Math.PI * echo) ** 2 * impact
    ctx.translate(cx, cy)
    ctx.scale(grow, grow)
    ctx.drawImage(surname.glow, -cx, surname.top - cy)
    ctx.restore()
  }
  const p = phase(t, settled + 0.1, 0.9 * A.tempo)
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

/**
 * El apellido monumental delineado (11/12, "Identity 3.0"): antes del golpe,
 * su contorno aparece en el lugar exacto donde va a caer (nunca detrás de otro
 * texto: no hay doble lectura) y una luz lo recorre; las letras crecen hasta
 * llenarlo y el contorno se apaga. Elegante: el contorno respira con su luz,
 * sin recorrido. Intenso: aparece tarde, de golpe, como un destello.
 */
function outlineWindow(scene, layer) {
  const A = scene.timeline.acts.athlete
  const rise = layer.plan.find((move) => move.kind === 'impact')
  if (!A || !layer.surname?.outline || !rise) return null
  const mode = scene.direction?.reveal ?? 'sculpt'
  const land = rise.at + rise.duration
  const grow = rise.at + rise.duration * rise.split
  const lead = (mode === 'slam' ? 0.35 : 0.85) * A.tempo
  return { mode, from: grow - lead, grow, land }
}

/**
 * Cuánto se ven las letras del apellido mientras su contorno espera: el
 * apellido chico se funde en el contorno grande (el nombre se lee una sola
 * vez, nunca dos) y vuelve macizo al crecer hasta llenarlo.
 */
function surnameShown(scene, layer, t) {
  const w = layer.outlineWindow
  if (!w || t < w.from || t > w.land) return 1
  if (t < w.grow) return 1 - smootherstep(phase(t, w.from, Math.min(0.4, w.grow - w.from)))
  return smootherstep(phase(t, w.grow, Math.max(0.08, (w.land - w.grow) * 0.45)))
}

function drawHeroOutline(ctx, scene, layer, t) {
  const { surname } = layer
  const w = layer.outlineWindow
  if (!w) return
  const { mode, from, land } = w
  if (t < from || t > land + 0.5) return
  const q = phase(t, from, land - from)
  const gone = smootherstep(phase(t, land - 0.12, 0.5))
  const appear = smootherstep(clamp01(q / (mode === 'slam' ? 0.25 : 0.4)))
  const strength = (mode === 'slam' ? 0.95 : mode === 'light' ? 0.38 : 0.6) * appear * (1 - gone)
  if (strength <= 0.01) return
  // Llega apenas más grande (de la cámara hacia su lugar) y se asienta.
  const grow = lerp(mode === 'slam' ? 1.06 : 1.03, 1, moveCurve(q))
  const cx = layer.hero.x
  const cy = layer.hero.surnameBase - layer.hero.surnameSize * 0.36
  ctx.save()
  ctx.translate(cx, cy)
  ctx.scale(grow, grow)
  ctx.translate(-cx, -cy)
  ctx.globalAlpha = strength
  ctx.drawImage(surname.outline, 0, surname.top)
  if (mode === 'light') {
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = 0.25 * Math.sin(Math.PI * q) * (1 - gone)
    ctx.drawImage(surname.glow, 0, surname.top)
  } else {
    // La luz que recorre el contorno: una franja diagonal que cruza el apellido.
    const run = phase(q, 0.1, 0.75)
    if (run > 0 && run < 1) {
      const h = surname.canvas.height
      const at = lerp(-0.2, 1.2, moveCurve(run)) * (WIDTH + h * 0.45) - h * 0.45
      ctx.beginPath()
      ctx.moveTo(at, surname.top + h)
      ctx.lineTo(at + h * 0.45, surname.top)
      ctx.lineTo(at + h * 0.45 + 150, surname.top)
      ctx.lineTo(at + 150, surname.top + h)
      ctx.closePath()
      ctx.clip()
      ctx.globalCompositeOperation = 'lighter'
      ctx.globalAlpha = Math.min(1, strength * 1.7) * Math.sin(Math.PI * run)
      ctx.drawImage(surname.outline, 0, surname.top)
      ctx.drawImage(surname.outline, 0, surname.top)
    }
  }
  ctx.restore()
}

/** Avanza parejo y frena largo (la misma curva que los recorridos del motor). */
function moveCurve(p) {
  const x = clamp01(p)
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
}

/**
 * El filete finísimo debajo de la firma en el cierre: se abre desde el centro
 * cuando la firma se asienta. Corto, para que la firma y el COMPITO EN… de
 * abajo se sigan leyendo como una frase.
 */
function drawFinaleRule(ctx, scene, layer, t) {
  const F = scene.timeline.acts.finale
  const move = layer.plan[layer.plan.length - 1]
  const start = move?.to === 'finale' ? move.at + move.duration * 0.6 : F.start
  const p = easeOutCubic(phase(t, start, 0.9))
  if (p <= 0) return
  const slots = layer.states.finale
  const last = slots[slots.length - 1]
  const y = Math.round(last.y + last.size * 0.26 + 20) + 0.5
  const half = 92 * p
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  const line = ctx.createLinearGradient(CX - half, 0, CX + half, 0)
  line.addColorStop(0, 'rgba(214, 230, 244, 0)')
  line.addColorStop(0.5, 'rgba(214, 230, 244, 0.6)')
  line.addColorStop(1, 'rgba(214, 230, 244, 0)')
  ctx.fillStyle = line
  ctx.fillRect(CX - half, y - 0.5, half * 2, 1.2)
  ctx.restore()
}

/**
 * La línea de luz del Acto II: se abre debajo del rótulo cuando la firma
 * llega, late cuando el apellido se posa, suelta un destello anamórfico al
 * asentarse y se apaga. Vuelve a encenderse apenas cuando el apellido se
 * recoge sobre ella. Con foto, a un tercio.
 */
function drawHeroLine(ctx, scene, layer, t) {
  const rise = layer.plan.find((move) => move.kind === 'impact')
  const arrive = layer.plan.find((move) => move.to === 'hero-row')
  if (!rise || !arrive) return
  const landAt = rise.at + rise.split * rise.duration
  const settled = rise.at + rise.duration
  const open = easeOutCubic(phase(t, arrive.at + arrive.duration * 0.5, 0.6))
  const fade = phase(t, settled, 0.9)
  let strength = 0.42 * open * (1 - fade)
  // Los destellos nacen y se apagan en varios cuadros (nada aparece de golpe).
  const swell = (since, length) =>
    since <= 0 || since >= length ? 0 : Math.sin(Math.PI * (since / length)) ** 2
  strength += 0.5 * swell(t - landAt + 0.1, 0.8)
  const burst = swell(t - settled + 0.35, 1.2) * 0.85
  const mute = (layer.photo ? 0.35 : 1) * (scene.options?.impact ?? 1)
  if ((strength + burst) * mute <= 0.01) return
  const reach = lerp(140, Math.min(WIDTH * 0.48, layer.hero.surnameWidth * 0.62), open)
  for (const base of layer.hero.surnameBases) {
    if (strength > 0.01) K.drawFlare(ctx, CX, base + 10, strength * mute, reach)
    // El destello anamórfico: más ancho y más breve.
    if (burst > 0.01)
      K.drawFlare(
        ctx,
        CX,
        base - layer.hero.surnameSize * 0.36,
        burst * 0.75 * mute * (scene.profile?.bloom ?? 1),
        WIDTH * 0.62,
      )
  }
}
