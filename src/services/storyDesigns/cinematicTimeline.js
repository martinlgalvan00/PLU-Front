import { storyStillTime } from '../storyCardService.js'

/**
 * El guion de la gala estética (cinematic.js): cuándo empieza y termina cada
 * acto y dónde cae su golpe. Puro y liviano: lo usan el motor, el modal (para
 * decir desde dónde arrancar la música) y los tests.
 */

// Cada duración con su reparto: [largo del acto, segundo del golpe dentro
// del acto]. La de 20 s no es la de 15 estirada: la anticipación de los
// escudos y la del cierre son más largas y el atleta respira más; la de 7 s
// cuenta lo mismo a la mitad del tempo. La de 5 s es la condensada: los
// escudos y el gran final, sin atleta ni cuenta (decisión del usuario).
const PLAN = Object.freeze({
  5: { intro: [1.6, 0.85], finale: [3.4, 1.15] },
  7: { intro: [1.3, 0.7], athlete: [1.7, 0.6], count: [1.4, 0.5], finale: [2.6, 1.0] },
  15: { intro: [2.8, 1.5], athlete: [3.8, 1.25], count: [2.8, 0.75], finale: [5.6, 1.75] },
  20: { intro: [3.8, 2.1], athlete: [4.8, 1.5], count: [3.9, 1.0], finale: [7.5, 2.3] },
})
const ACTS = ['intro', 'athlete', 'count', 'finale']

// Lo mínimo que necesita cada acto para leerse, partido en antes y después
// de su golpe: antes, su anticipación (la del cierre lleva la frase «COMPITO
// EN…» hasta el golpe en el título); después, lo que tarda en asentarse (el
// cierre, además, para quedar quieto antes del último cuadro, que es la imagen
// fija). Si el guion de una duración ya trae menos, manda el guion.
const READ = Object.freeze({
  intro: { pre: 0.6, post: 0.6 },
  athlete: { pre: 0.6, post: 0.8 },
  count: { pre: 0.4, post: 0.7 },
  finale: { pre: 1.0, post: 1.6 },
})
// Lo más que se estira un tramo respecto del guion: más que eso ya no es aire,
// es cámara lenta.
const STRETCH = 1.8

/**
 * Los actos de una duración: { acts: { intro: { start, end, impact, tempo }, … },
 * order, impacts, climax }. Sin atleta o sin cuenta, su tiempo se reparte en
 * los demás (como aire, no como cámara lenta).
 *
 * `markers` pone el golpe de un acto en un segundo del video ({ finale: 12 }),
 * para calzarlo con una canción. No lo mueve solo dentro de su acto: corre el
 * acto entero y reparte la diferencia entre los tramos de antes y de después
 * (cada uno en proporción a su largo), sin bajar de los mínimos de lectura
 * (`READ`) ni estirar ninguno más de `STRETCH` veces. La duración total no
 * cambia y el resultado es siempre el mismo para los mismos datos. Un
 * marcador que no entra queda en el segundo posible más cercano. Sin
 * marcadores, el guion es exactamente el de `PLAN`.
 */
export function cinematicTimeline(duration, { athlete = true, count = true, markers = {} } = {}) {
  const { acts, order, lengths } = planActs(duration, { athlete, count })
  acts.finale.end = storyStillTime(duration)
  const marked = order.filter((name) => Number.isFinite(markers?.[name]))
  if (marked.length) placeMarkers(acts, order, lengths, markers, marked)
  const impacts = order.map((name) => acts[name].impact)
  return { acts, order, impacts, climax: acts.finale.impact }
}

/** El guion sin marcadores: los actos de `PLAN` uno detrás del otro. */
function planActs(duration, { athlete, count }) {
  const plan = PLAN[duration] ?? PLAN[15]
  const order = ACTS.filter(
    (name) => plan[name] && (name !== 'athlete' || athlete) && (name !== 'count' || count),
  )
  const planned = order.reduce((sum, name) => sum + plan[name][0], 0)
  const extra = Math.max(0, duration - planned)
  const acts = {}
  const lengths = {}
  let at = 0
  for (const name of order) {
    const [length, hit] = plan[name]
    const span = length + (extra * length) / planned
    const start = at
    const end = at + span
    acts[name] = { start, end, impact: start + hit, tempo: tempoOf(name, length) }
    lengths[name] = length
    at = end
  }
  return { acts, order, lengths }
}

// El tempo del acto: la de 15 s es 1; las cortas van más rápido y la de 20 s
// apenas más lenta (lo demás es aire, no cámara lenta).
function tempoOf(name, length) {
  return Math.min(1.15, Math.max(0.45, length / PLAN[15][name][0]))
}

/**
 * Corre los golpes marcados y reparte el tiempo. La línea de tiempo se piensa
 * como tramos (antes y después del golpe de cada acto); los golpes marcados
 * quedan fijos y los tramos entre dos fijos se escalan juntos para llenar ese
 * hueco, cada uno entre su mínimo y su máximo.
 */
function placeMarkers(acts, order, lengths, markers, marked) {
  const pieces = order.flatMap((name) => {
    const act = acts[name]
    const read = READ[name]
    return [bounds(act.impact - act.start, read.pre), bounds(act.end - act.impact, read.post)]
  })
  const total = acts[order.at(-1)].end
  const sum = (from, to, key) => pieces.slice(from, to).reduce((acc, piece) => acc + piece[key], 0)

  // Los fijos: el comienzo, cada golpe marcado (después del tramo "antes" de
  // su acto) y el final. Cada marcador se acota para que lo de antes y lo de
  // después entren entre sus mínimos y sus máximos.
  const anchors = [{ index: 0, at: 0 }]
  for (const name of marked) {
    const index = order.indexOf(name) * 2 + 1
    const previous = anchors.at(-1)
    const lo = Math.max(
      previous.at + sum(previous.index, index, 'min'),
      total - sum(index, pieces.length, 'max'),
    )
    const hi = Math.min(
      previous.at + sum(previous.index, index, 'max'),
      total - sum(index, pieces.length, 'min'),
    )
    const at = lo <= hi ? Math.min(hi, Math.max(lo, markers[name])) : (lo + hi) / 2
    anchors.push({ index, at })
  }
  anchors.push({ index: pieces.length, at: total })

  const sizes = []
  for (let k = 1; k < anchors.length; k += 1) {
    const from = anchors[k - 1]
    const to = anchors[k]
    sizes.push(...fill(pieces.slice(from.index, to.index), to.at - from.at))
  }

  let at = 0
  order.forEach((name, index) => {
    const start = at
    const impact = start + sizes[index * 2]
    const end = impact + sizes[index * 2 + 1]
    // Un acto que se achica va más rápido; uno que se estira no va más lento
    // (el tiempo que gana es aire, como en el guion).
    const squeeze = Math.min(1, (end - start) / (acts[name].end - acts[name].start))
    acts[name] = { start, end, impact, tempo: tempoOf(name, lengths[name] * squeeze) }
    at = end
  })
}

/** Un tramo del guion con su mínimo de lectura y su máximo de estiramiento. */
function bounds(nominal, read) {
  return { nominal, min: Math.min(nominal, read), max: Math.max(nominal * STRETCH, read) }
}

/**
 * Los largos de `pieces` escalados por un mismo factor para que sumen `span`,
 * cada uno acotado a su mínimo y su máximo (si uno toca su borde, los demás
 * absorben el resto). El último absorbe el error de redondeo.
 */
function fill(pieces, span) {
  if (!pieces.length) return []
  const sized = (factor) =>
    pieces.map((piece) => Math.min(piece.max, Math.max(piece.min, piece.nominal * factor)))
  const total = (factor) => sized(factor).reduce((acc, size) => acc + size, 0)
  let low = 0
  let high = Math.max(...pieces.map((piece) => piece.max / piece.nominal))
  for (let step = 0; step < 60; step += 1) {
    const mid = (low + high) / 2
    if (total(mid) < span) low = mid
    else high = mid
  }
  const sizes = sized((low + high) / 2)
  sizes[sizes.length - 1] += span - sizes.reduce((acc, size) => acc + size, 0)
  return sizes
}
