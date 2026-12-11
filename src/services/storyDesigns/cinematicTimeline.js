import { storyStillTime } from '../storyCardService.js'

/**
 * El guion de la gala estética (cinematic.js): cuándo empieza y termina cada
 * acto y dónde cae su golpe. Puro y liviano: lo usan el motor, el modal (para
 * decir desde dónde arrancar la música) y los tests.
 */

// Cada duración con su reparto: [largo del acto, segundo del golpe dentro
// del acto]. Solo las dos piezas completas (decisión del usuario, 09/12: más
// elegante y más lento). La de 15 s seguía el guion de referencia del usuario:
// escudos hasta 2,6 s, el atleta (el apellido monumental y su vuelta a firma)
// hasta 6,6, la cuenta hasta 9,1, COMPITO EN… hasta ~10,5, el golpe del título
// en 10,85 y la fecha y los escudos entre 11,8 y 13,2; el resto es el afiche
// vivo. Los actos se superponen en sus bordes (cruces de luz y salidas que
// siguen mientras entra el siguiente). La de 20 s no es la de 15 estirada:
// cada acto va ~1,33 veces más lento (`tempo`).
//
// 10/12 (pedido: "más eficiente la introducción"): los escudos llegan antes
// al golpe y salen subiendo, sin la vitrina larga ni el portal; la apertura
// pasa de 2,6 a 2,2 s (de 3,4 a 2,9 en la de 20) y ese tiempo va al atleta,
// cuyo apellido cae antes (1,05 s después de que empieza su acto, no 1,3).
// 11/12: la apertura vuelve a 2,8 s para la coreografía del video viejo
// (solo, golpe, co-marca con rótulo y subida); el tiempo sale del atleta y
// del cierre. La de 20 s no es la de 15 estirada parejo: la apertura (4,6 s)
// y la cuenta (3,6 s, con los números que ruedan) son las que más crecen, y
// el cierre deja de quedarse quieto tanto tiempo.
const PLAN = Object.freeze({
  15: { intro: [2.8, 1.05], athlete: [4.0, 1.05], count: [2.5, 0.75], finale: [5.7, 1.75] },
  20: { intro: [4.6, 1.7], athlete: [5.4, 1.45], count: [3.6, 1.6], finale: [6.4, 2.35] },
})
const ACTS = ['intro', 'athlete', 'count', 'finale']
// Lo más lento que va un acto respecto del de 15 s (11/12: de 1,35 a 1,65,
// para la apertura pausada de la de 20).
const MAX_TEMPO = 1.65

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

// El tempo del acto: la de 15 s es 1 y la de 20 s, hasta 1,35 (todo lo que
// escala con el tempo va más lento, no solo con más aire). Un acto apretado
// por un marcador va más rápido, hasta 0,45.
function tempoOf(name, length) {
  return Math.min(MAX_TEMPO, Math.max(0.45, length / PLAN[15][name][0]))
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
