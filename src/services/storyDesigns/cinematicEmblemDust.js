import { storyKit as K } from '../storyCardService.js'
import { cubicBezier, smootherstep } from './cinematicMotion.js'

/**
 * Los escudos hechos de luz (11/12, pedido: "la animación de los escudos más
 * linda y las partículas más desarrolladas").
 *
 * Cada escudo se muestrea una vez en una grilla: cada punto guarda su lugar en
 * la cara y su color real. Con esos puntos:
 *   - Se ARMA. El del torneo llega en espiral desde un remolino amplio y cada
 *     punto aterriza en su lugar con su color; la cara aparece a medida que
 *     aterrizan. El de PLU sale del centro (de atrás del otro) como un chorro
 *     que se acomoda en su forma mientras se separa.
 *   - Se DESARMA. En la subida, una costura de luz baja por cada escudo y lo que
 *     queda arriba se suelta en polvo que sube hacia el foco y se apaga.
 *
 * Todo es función del tiempo y de semillas fijas: ningún punto depende del
 * cuadro anterior (el preview, el video y la imagen fija son iguales).
 */

const { clamp01, lerp, phase } = K

// La grilla de muestreo (px del escudo a escala 1) y cuántos puntos como tope.
const SAMPLE = Object.freeze({ cells: 54, max: 2600, minAlpha: 0.55 })
// El armado del escudo del torneo, en fracciones del tramo hasta el golpe:
// cuándo aterriza el primero y el último, cuánto viaja cada uno y desde qué
// distancia (en radios del escudo) y con cuánto giro llega (rad).
const FORM = Object.freeze({
  land: [0.04, 0.7],
  travel: [0.45, 0.75],
  from: [1.35, 2.6],
  swirl: [1.4, 2.6],
  // Después de aterrizar brillan un instante y se apagan dentro de la cara (s).
  glow: 0.22,
  // La cara: cuánto se ve en el primer cuadro y cuándo termina de aparecer.
  first: 0.5,
  face: [0.2, 0.86],
})
// El de PLU: sale de atrás del otro en el golpe (s desde el golpe, a tempo 1).
const SPROUT = Object.freeze({ land: [0.06, 0.5], travel: [0.22, 0.4], scatter: 0.35 })
// El desarme: cuánto del tramo de salida tarda la costura en bajar, cuánto
// ruido tiene el borde, cuánto viven los que se sueltan (s) y cómo suben.
const DISSOLVE = Object.freeze({
  span: 0.72,
  ragged: 0.14,
  life: [0.7, 1.35],
  rise: [70, 190],
  lift: 120,
  spread: 0.4,
  sway: [18, 46],
  edge: 0.07,
  // Solo una parte de los puntos se suelta como mota visible (con todos, la
  // costura se leía como nieve amontonada).
  emit: 0.42,
})
// Llegan frenando largo; se sueltan arrancando suave.
const LAND = cubicBezier(0.25, 0.1, 0.12, 1)
const COLD = [236, 246, 255]

/**
 * Muestrea la cara de un escudo (`pixels`: los RGBA de su lienzo de `n` px,
 * a `res` px por px del escudo). Devuelve los puntos en px del escudo
 * relativos al centro, con su color.
 */
export function sampleEmblem(pixels, n, res, size, random) {
  const step = Math.max(4, size / SAMPLE.cells) * res
  const points = []
  for (let gy = step / 2; gy < n; gy += step) {
    for (let gx = step / 2; gx < n; gx += step) {
      // Un punto por celda, corrido al azar dentro de ella (sin cuadrícula visible).
      const x = Math.min(n - 1, Math.floor(gx + (random() - 0.5) * step * 0.8))
      const y = Math.min(n - 1, Math.floor(gy + (random() - 0.5) * step * 0.8))
      const i = (y * n + x) * 4
      if (pixels[i + 3] / 255 < SAMPLE.minAlpha) continue
      points.push({
        lx: (x - n / 2) / res,
        ly: (y - n / 2) / res,
        rgb: [pixels[i], pixels[i + 1], pixels[i + 2]],
      })
    }
  }
  // Tope de puntos (los escudos grandes): se descartan parejo, no por zona.
  while (points.length > SAMPLE.max) points.splice(Math.floor(random() * points.length), 1)
  return points
}

/** Un color de la cara, aclarado (los oscuros no se verían como luz). */
function lightOf(rgb, lift) {
  return rgb.map((c, k) => Math.round(lerp(c, COLD[k], lift)))
}

const rgba = (rgb, a = 1) => `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`

/**
 * Arma las partículas de un escudo. `hero`: el que abre solo (se arma antes
 * del golpe); si no, el que sale de atrás. `exitAt(h)` dice cuándo la costura
 * llega a la altura `h` (0 arriba, 1 abajo) y `stateAt(t)` dónde está el
 * escudo en `t` (para saber de dónde se suelta cada punto).
 */
export function buildEmblemDust({ points, radius, hero, act, random, exitAt, stateAt }) {
  const pre = Math.max(0.2, act.impact - act.start)
  const pick = ([from, to]) => from + random() * (to - from)
  const T = act.tempo
  return points.map((point) => {
    const r = Math.hypot(point.lx, point.ly) / radius
    const angle = Math.atan2(point.ly, point.lx)
    // Aterrizan primero los de afuera (el contorno se lee antes) con ruido.
    const order = clamp01(0.62 * (1 - r) + 0.38 * random())
    let land
    let born
    if (hero) {
      land = act.start + lerp(FORM.land[0], FORM.land[1], order) * pre
      born = land - pick(FORM.travel) * pre
    } else {
      // Ninguno sale antes del golpe: PLU espera atrás hasta ese momento.
      born = act.impact + lerp(SPROUT.land[0], SPROUT.land[1], order) * T * 0.5
      land = born + pick(SPROUT.travel) * T
    }
    // El desarme: la costura baja de arriba a abajo con el borde irregular.
    const h = clamp01((point.ly / radius + 1) / 2)
    const free = exitAt(clamp01(h * (1 - DISSOLVE.ragged) + random() * DISSOLVE.ragged))
    const anchor = stateAt(free)
    const bright = lightOf(point.rgb, 0.28)
    return {
      lx: point.lx,
      ly: point.ly,
      angle,
      r,
      land,
      born,
      from: pick(FORM.from),
      swirl: pick(FORM.swirl) * (random() < 0.5 ? 1 : 1.12),
      scatter: [(random() - 0.5) * 2, (random() - 0.5) * 2],
      size: 2.2 + random() * 1.8,
      glint: random() < 0.05,
      emit: random() < DISSOLVE.emit,
      color: rgba(bright),
      cold: rgba(lightOf(point.rgb, 0.7)),
      free,
      anchor: { x: anchor.x, y: anchor.y, scale: anchor.scale },
      life: pick(DISSOLVE.life),
      rise: pick(DISSOLVE.rise),
      sway: pick(DISSOLVE.sway) * (random() < 0.5 ? -1 : 1),
      sphase: random() * Math.PI * 2,
    }
  })
}

/** Cuánto se ve la cara del escudo del torneo mientras se arma (0..1). */
export function heroFaceAt(act, t) {
  const pre = Math.max(0.2, act.impact - act.start)
  const p = phase(t, act.start + FORM.face[0] * pre, (FORM.face[1] - FORM.face[0]) * pre)
  return lerp(FORM.first, 1, smootherstep(p))
}

/** Dónde está un punto mientras llega (null si ya aterrizó o no nació). */
function arriving(d, s, hero, source, t) {
  if (t >= d.land) return null
  const p = clamp01((t - d.born) / (d.land - d.born))
  const e = LAND(p)
  const k = s.scale
  if (hero) {
    // En espiral: el radio se cierra y el ángulo gira hasta su lugar.
    const r0 = d.from * source.radius
    const r1 = d.r * source.radius
    const rr = lerp(r0, r1, e) * k
    const a = d.angle - d.swirl * (1 - e)
    // El remolino es un disco apenas inclinado (como la órbita de la apertura).
    const tilt = lerp(0.55, 1, e)
    return { x: s.x + Math.cos(a) * rr, y: s.y + Math.sin(a) * rr * tilt, p }
  }
  // De atrás del otro escudo: salen de cerca del centro y se acomodan.
  const sx = source.x + d.scatter[0] * SPROUT.scatter * source.radius
  const sy = source.y + d.scatter[1] * SPROUT.scatter * source.radius
  const tx = s.x + d.lx * k
  const ty = s.y + d.ly * k
  const bend = Math.sin(Math.PI * e) * 0.18 * source.radius
  return { x: lerp(sx, tx, e), y: lerp(sy, ty, e) - bend * d.scatter[1], p }
}

/** Dónde está un punto suelto (null si todavía es parte de la cara o ya se apagó). */
function released(d, t) {
  const age = t - d.free
  if (age < 0 || age > d.life) return null
  const a = d.anchor
  const out = DISSOLVE.spread * age
  return {
    x:
      a.x +
      d.lx * a.scale * (1 + out) +
      d.sway * Math.sin(age * 2.4 + d.sphase) * Math.min(1, age * 2),
    y: a.y + d.ly * a.scale - d.rise * age - DISSOLVE.lift * age * age,
    age: age / d.life,
  }
}

/**
 * Dibuja las partículas de un escudo en `t`. `s`: su estado (emblemAt);
 * `source`: de dónde vienen ({ x, y, radius } en px del escudo para el del
 * torneo; en px del cuadro para el de PLU).
 */
export function drawEmblemDust(ctx, scene, dust, s, t, { hero, source, alpha = 1 }) {
  if (!dust?.length) return
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  const mute = scene.photo ? 0.85 : 1
  for (const d of dust) {
    // Llegando: un trazo corto en la dirección del movimiento.
    if (t >= d.born && t < d.land + FORM.glow) {
      const now = arriving(d, s, hero, source, t)
      if (now) {
        const before = arriving(d, s, hero, source, Math.max(d.born, t - 0.02))
        const fade = smootherstep(clamp01(now.p / 0.25))
        const a = alpha * mute * fade * (0.22 + 0.33 * now.p)
        if (a > 0.01) {
          ctx.globalAlpha = a
          ctx.strokeStyle = d.color
          ctx.lineWidth = d.size * s.scale * (0.55 + 0.3 * now.p)
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(before ? before.x : now.x, before ? before.y : now.y)
          ctx.lineTo(now.x + 0.01, now.y)
          ctx.stroke()
          if (d.glint) {
            const g = 18 * s.scale
            ctx.globalAlpha = a * 0.7
            ctx.drawImage(scene.mote, now.x - g / 2, now.y - g / 2, g, g)
          }
        }
      } else {
        // Recién aterrizado: un destello en su lugar que se apaga en la cara.
        const p = (t - d.land) / FORM.glow
        const a = alpha * mute * (1 - p) ** 2 * 0.32
        if (a > 0.01) {
          const x = s.x + d.lx * s.scale
          const y = s.y + d.ly * s.scale
          const z = d.size * s.scale * (0.8 + 0.5 * p)
          ctx.globalAlpha = a
          ctx.fillStyle = d.color
          ctx.fillRect(x - z / 2, y - z / 2, z, z)
        }
      }
    }
    // Suelto: sube hacia el foco y se enfría mientras se apaga.
    const free = d.emit ? released(d, t) : null
    if (free) {
      const a = 0.62 * mute * (1 - free.age) ** 1.6 * smootherstep(clamp01(free.age / 0.08))
      if (a <= 0.01) continue
      const z = d.size * d.anchor.scale * (0.85 - 0.4 * free.age)
      ctx.globalAlpha = a
      ctx.fillStyle = free.age < 0.35 ? d.color : d.cold
      ctx.fillRect(free.x - z / 2, free.y - z / 2, z, z)
      if (d.glint) {
        const g = 22 * d.anchor.scale * (1 - 0.4 * free.age)
        ctx.globalAlpha = a * 0.8
        ctx.drawImage(scene.mote, free.x - g / 2, free.y - g / 2, g, g)
      }
    }
  }
  ctx.restore()
}

/**
 * La costura del desarme sobre la cara ya compuesta (`c`, lienzo de `n` px):
 * borra lo que quedó arriba con un borde suave y enciende una franja de luz
 * justo en el borde, solo sobre el escudo. `level`: 0 entero, 1 desarmado.
 */
export function cutFace(c, n, level) {
  if (level <= 0) return
  const edge = DISSOLVE.edge * n
  const y = lerp(-edge, n + edge, level)
  c.save()
  // La franja encendida (solo donde hay escudo).
  c.globalCompositeOperation = 'source-atop'
  const seam = c.createLinearGradient(0, y - edge * 1.4, 0, y + edge * 1.6)
  seam.addColorStop(0, 'rgba(230, 244, 255, 0)')
  seam.addColorStop(0.45, 'rgba(246, 251, 255, 0.95)')
  seam.addColorStop(1, 'rgba(160, 210, 245, 0)')
  c.fillStyle = seam
  c.fillRect(0, y - edge * 1.4, n, edge * 3)
  // Lo de arriba de la costura ya se soltó.
  c.globalCompositeOperation = 'destination-out'
  const cut = c.createLinearGradient(0, y - edge, 0, y + edge * 0.3)
  cut.addColorStop(0, 'rgba(0, 0, 0, 1)')
  cut.addColorStop(1, 'rgba(0, 0, 0, 0)')
  c.fillStyle = cut
  c.fillRect(0, 0, n, Math.max(0, y + edge * 0.3))
  c.restore()
}

/** Qué fracción del tramo de salida tarda la costura en cruzar el escudo. */
export const DISSOLVE_SPAN = DISSOLVE.span
