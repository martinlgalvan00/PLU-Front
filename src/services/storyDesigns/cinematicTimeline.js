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

/**
 * Los actos de una duración: { acts: { intro: { start, end, impact, tempo }, … },
 * order, impacts, climax }. Sin atleta o sin cuenta, su tiempo se reparte en
 * los demás (como aire, no como cámara lenta). `markers` corre el golpe de un
 * acto ({ intro: 1.8 }) dentro de su tramo.
 */
export function cinematicTimeline(duration, { athlete = true, count = true, markers = {} } = {}) {
  const plan = PLAN[duration] ?? PLAN[15]
  const order = ACTS.filter(
    (name) => plan[name] && (name !== 'athlete' || athlete) && (name !== 'count' || count),
  )
  const planned = order.reduce((sum, name) => sum + plan[name][0], 0)
  const extra = Math.max(0, duration - planned)
  const acts = {}
  let at = 0
  for (const name of order) {
    const [length, hit] = plan[name]
    const span = length + (extra * length) / planned
    const start = at
    const end = at + span
    let impact = start + hit
    const marker = markers?.[name]
    if (Number.isFinite(marker)) impact = Math.min(end - 0.5, Math.max(start + 0.3, marker))
    // El tempo del acto: la de 15 s es 1; las cortas van más rápido y la de
    // 20 s apenas más lenta (lo demás es aire, no cámara lenta).
    const reference = PLAN[15][name][0]
    acts[name] = { start, end, impact, tempo: Math.min(1.15, Math.max(0.45, length / reference)) }
    at = end
  }
  acts.finale.end = storyStillTime(duration)
  const impacts = order.map((name) => acts[name].impact)
  return { acts, order, impacts, climax: acts.finale.impact }
}
