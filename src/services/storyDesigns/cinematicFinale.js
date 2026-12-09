import { storyKit as K } from '../storyCardService.js'
import { drawTextLayer, litLogo, textLayer } from './cinematic.js'

/**
 * Acto IV (el cierre) de la gala estética — versión provisoria del motor,
 * hasta que llegue la definitiva (otra sesión la está componiendo).
 * El motor (cinematic.js) pone la cámara, la luz, la bruma y el golpe.
 */

const { WIDTH, CX, HEADLINE_WEIGHT } = K
const { clamp01, phase, easeOutCubic, easeOutExpo, easeInOutSine } = K

// ---- Acto IV · el cierre ---------------------------------------------------------------

/** El título en dos renglones parejos ("PITBULL / CLASSIC"). */
function titleLines(ctx, title) {
  const words = title.split(/\s+/).filter(Boolean)
  if (words.length < 2) return [title]
  let best = [title]
  let widest = Infinity
  for (let cut = 1; cut < words.length; cut += 1) {
    const lines = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')]
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width))
    if (width < widest) {
      widest = width
      best = lines
    }
  }
  return best
}

const POSTER = Object.freeze({ title: 1010, logosY: 560, logoScale: 0.56 })

export function buildFinaleAct(scene, measure) {
  const { display } = scene.fonts
  measure.font = `${HEADLINE_WEIGHT} 320px ${display}`
  const lines = titleLines(measure, scene.texts.title)
  const size = Math.max(
    120,
    Math.min(320, ...lines.map((line) => Math.floor((320 * 920) / measure.measureText(line).width))),
  )
  const layers = lines.map((line) => textLayer(line, { family: display, size }))
  const bases = layers.map((_, index) => POSTER.title + index * size * 0.92)
  const after = bases.at(-1)
  scene.focus.finale = { fx: CX, fy: (bases[0] + after) / 2 - size * 0.4, x: CX, y: (bases[0] + after) / 2 - size * 0.35 }
  const show = scene.options.show
  return {
    layers,
    bases,
    size,
    line: bases[0] + size * 0.1,
    date: show.date ? scene.texts.posterDate : null,
    dateY: after + 140,
    signature: show.athlete ? scene.texts.athlete : '',
    signatureY: after + 238,
    display,
    body: scene.fonts.body,
  }
}

export function drawFinaleAct(ctx, scene, t) {
  const act = scene.timeline.acts.finale
  const piece = scene.finaleAct
  if (!act || !piece || t < act.start - 0.2) return
  const { impact, tempo } = act
  // La línea del horizonte, de la que salen los dos renglones.
  const grow = easeInOutSine(phase(t, act.start, Math.max(0.2, impact - act.start - 0.35)))
  const fade = 1 - easeOutCubic(phase(t, impact + 0.3, 1.2))
  if (grow > 0 && fade > 0) {
    const half = 470 * grow
    const rule = ctx.createLinearGradient(CX - half, 0, CX + half, 0)
    rule.addColorStop(0, 'rgba(150, 200, 238, 0)')
    rule.addColorStop(0.5, 'rgba(236, 246, 255, 0.95)')
    rule.addColorStop(1, 'rgba(150, 200, 238, 0)')
    ctx.save()
    ctx.globalAlpha *= fade
    ctx.fillStyle = rule
    ctx.fillRect(CX - half, piece.line - 1.5, half * 2, 3)
    ctx.restore()
  }
  // El primer renglón sube desde la línea y el segundo baja, el golpe del cierre.
  piece.layers.forEach((layer, index) => {
    const down = index > 0
    const at = down ? impact - 0.12 * tempo : impact - 0.55 * tempo
    const p = easeOutExpo(phase(t, at, 0.75 * tempo))
    if (p <= 0) return
    ctx.save()
    ctx.beginPath()
    if (down) ctx.rect(0, piece.line, WIDTH, piece.size * 1.3)
    else ctx.rect(0, piece.line - piece.size * 1.2, WIDTH, piece.size * 1.2)
    ctx.clip()
    const travel = (1 - p) * piece.size * 0.95 * (down ? -1 : 1)
    drawTextLayer(ctx, layer, CX, piece.bases[index] + travel, { alpha: clamp01(p * 1.6), blur: (1 - p) * 0.5 })
    ctx.restore()
  })
  // La fecha, los escudos y la firma, en ese orden.
  if (piece.date) {
    const p = phase(t, impact + 0.55 * tempo, 0.9 * tempo)
    ctx.save()
    ctx.globalAlpha *= easeOutCubic(p)
    ctx.font = `500 72px ${piece.display}`
    ctx.fillStyle = 'rgba(232, 242, 252, 0.94)'
    K.trackedCenter(ctx, piece.date, CX, piece.dateY, 18 + 40 * (1 - easeOutExpo(p)))
    ctx.restore()
  }
  const marks = scene.stage.marks
  scene.logos.forEach((logo, index) => {
    const p = phase(t, impact + 0.85 * tempo + index * 0.12, 0.9 * tempo)
    if (p <= 0) return
    const offset = marks.length > 1 ? (index ? 1 : -1) * scene.stage.size * POSTER.logoScale * 0.62 : 0
    litLogo(ctx, logo, CX + offset, POSTER.logosY + 24 * (1 - easeOutCubic(p)), {
      scale: POSTER.logoScale * marks[index].scale,
      alpha: easeOutCubic(clamp01(p * 1.5)),
      lit: easeInOutSine(p),
      from: 'down',
    })
  })
  if (piece.signature) {
    const p = phase(t, impact + 1.15 * tempo, 0.9 * tempo)
    ctx.save()
    ctx.globalAlpha *= easeOutCubic(p) * 0.62
    ctx.font = `600 32px ${piece.display}`
    ctx.fillStyle = 'rgb(220, 232, 244)'
    K.trackedCenter(ctx, piece.signature, CX, piece.signatureY, 10 + 14 * (1 - easeOutExpo(p)))
    ctx.restore()
  }
}
