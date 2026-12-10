// El apellido arma el número (ronda 14, 10/12, pedido: "seguir mejorando
// todo"). Cuando el apellido monumental se recoge en la firma de arriba,
// suelta su luz: motas que salen de sus letras, viajan en un arco y se posan
// en las formas de la cifra de la cuenta, que aterriza a través de ellas en el
// golpe. Es el mismo hilo de la ronda 13 (el logo se vuelve el apellido):
// logo → apellido → número. Llena el tramo en que solo viajaba la firma y
// quedaba la línea sola (6,5–7,0 s en la de 15).
//
// Todo depende del tiempo y de una semilla: cuadro a cuadro determinista, y
// fuera del tramo no dibuja nada (la imagen fija, el último cuadro, no cambia).

import { smootherstep } from './cinematicMotion.js'

const clamp01 = (v) => Math.min(1, Math.max(0, v))
const lerp = (a, b, t) => a + (b - a) * t

// `count`: motas; `shed`, en qué parte de la recogida (0–1) se sueltan;
// `arrive`, cuánto antes del golpe empiezan a llegar (s); `settle`, lo que
// tardan en apagarse dentro de la cifra; `bend`, cuánto se abre el arco (px);
// `photo`, cuánto se apagan sobre una foto (compiten con la cara).
export const COUNT_DUST = Object.freeze({
  count: 420,
  step: 6,
  threshold: 160,
  shed: 0.6,
  arrive: 0.34,
  settle: 0.3,
  bend: 150,
  size: [6, 12],
  alpha: [0.5, 0.95],
  photo: 0.72,
})

/**
 * Los puntos opacos de una imagen (RGBA), en una grilla de `step` px:
 * [[x, y], …] en coordenadas de la imagen.
 */
export function sampleOpaque(
  data,
  width,
  height,
  step = COUNT_DUST.step,
  threshold = COUNT_DUST.threshold,
) {
  const spots = []
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (data[(y * width + x) * 4 + 3] > threshold) spots.push([x, y])
    }
  }
  return spots
}

/**
 * Planea las motas: salen de `from` (puntos del apellido, en el cuadro)
 * mientras dura la recogida `gather` ({ at, duration }) y llegan a `to`
 * (puntos de la cifra, en el cuadro) justo antes de `impact`. Vacío si falta
 * algo: sin apellido, sin cifra o sin recogida no hay puente.
 */
export function planCountDust({ from, to, gather, impact, random }) {
  if (!from?.length || !to?.length || !gather || !Number.isFinite(impact)) return []
  const pick = ([a, b]) => a + random() * (b - a)
  const shedEnd = gather.at + gather.duration * COUNT_DUST.shed
  // Nunca salen después de que haya tiempo de viajar (al menos 0,35 s).
  const lastBorn = Math.min(shedEnd, impact - 0.02 - COUNT_DUST.arrive - 0.35)
  const firstBorn = Math.min(gather.at, lastBorn)
  return Array.from({ length: COUNT_DUST.count }, () => {
    const [x0, y0] = from[Math.floor(random() * from.length)]
    const [tx, ty] = to[Math.floor(random() * to.length)]
    // Las de la izquierda abren el arco a la izquierda, y al revés: el número
    // se arma desde los dos lados, sin cruzarse en el centro.
    const side = tx < x0 ? -1 : 1
    return {
      x0,
      y0,
      tx,
      ty,
      born: lerp(firstBorn, lastBorn, random() ** 0.9),
      arrive: impact - 0.02 - random() * COUNT_DUST.arrive,
      bend: side * COUNT_DUST.bend * (0.4 + 0.6 * random()),
      size: pick(COUNT_DUST.size),
      alpha: pick(COUNT_DUST.alpha),
    }
  })
}

/** Dónde está una mota a la fracción `p` (0–1) de su viaje. */
export function countDustAt(p, d) {
  const e = smootherstep(clamp01(p))
  const arc = Math.sin(Math.PI * e)
  return {
    x: lerp(d.x0, d.tx, e) + d.bend * arc,
    y: lerp(d.y0, d.ty, e) - Math.abs(d.bend) * 0.35 * arc,
  }
}

/** Brillo de una mota en `t` (0 fuera de su vida). */
export function countDustAlpha(t, d) {
  if (t < d.born || t > d.arrive + COUNT_DUST.settle) return 0
  const p = clamp01((t - d.born) / Math.max(0.01, d.arrive - d.born))
  const out = clamp01((t - d.arrive) / COUNT_DUST.settle)
  // Nacen sin salto, viajan parejas y al llegar se encienden y se apagan.
  return d.alpha * smootherstep(clamp01(p / 0.25)) * (1 - out) * (1 + 0.9 * Math.sin(Math.PI * out))
}

export function drawCountDust(ctx, dust, mote, t, mute = 1) {
  if (!dust?.length || !mote) return
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const d of dust) {
    const alpha = countDustAlpha(t, d) * mute
    if (alpha <= 0.01) continue
    const span = Math.max(0.01, d.arrive - d.born)
    const p = clamp01((t - d.born) / span)
    const out = clamp01((t - d.arrive) / COUNT_DUST.settle)
    const size = d.size * (1 + 0.6 * out)
    const at = countDustAt(p, d)
    if (p < 1) {
      // Estela corta del propio camino (no una raya recta).
      for (const [k, weight] of [
        [1, 0.34],
        [2, 0.16],
      ]) {
        const ghost = countDustAt(clamp01((t - 0.028 * k - d.born) / span), d)
        ctx.globalAlpha = Math.min(1, alpha * weight)
        ctx.drawImage(mote, ghost.x - size / 2, ghost.y - size / 2, size, size)
      }
    }
    ctx.globalAlpha = Math.min(1, alpha)
    ctx.drawImage(mote, at.x - size / 2, at.y - size / 2, size, size)
  }
  ctx.restore()
}
