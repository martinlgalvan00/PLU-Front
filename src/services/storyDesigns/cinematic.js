import { storyKit as K, storyIntensity, storyStyle } from '../storyCardService.js'
import { buildAthleteIdentity, drawAthleteIdentity } from './athleteIdentity.js'
import { buildCountAct, drawCountAct, drawCutLine, softened } from './cinematicActs.js'
import { buildFinaleAct, drawFinaleAct } from './cinematicFinale.js'
import {
  buildIntroAct,
  drawIntroAct,
  introAirAt,
  LOGO_Y,
  logoStage,
  WAVE,
} from './cinematicIntro.js'
import { CURVES, smootherstep } from './cinematicMotion.js'
import { COUNT_DUST, drawCountDust, planCountDust, sampleOpaque } from './cinematicCountDust.js'
import { cinematicTimeline } from './cinematicTimeline.js'
import { directionOf, materialOf, rgbaOf } from './cinematicDirection.js'
import { cameraMoveAt, cameraPassTimes, drawCameraMove } from './cinematicTransitions.js'
import { drawContained, nameLines, prepareCommon } from './common.js'

/**
 * Gala estética — el tráiler del atleta en cuatro actos.
 *
 *   I · LOS ESCUDOS    oscuridad, pistas, los dos escudos grandes y su golpe
 *   II · EL ATLETA     el nombre y, con un golpe, el apellido
 *   III · LA CUENTA    FALTAN · el número · DÍAS
 *   IV · EL CIERRE     PITBULL CLASSIC, la fecha y los escudos: un afiche
 *
 * Una sola producción: la cámara, la luz y la bruma siguen a través de los
 * actos (cada acto tiene su luz, se funden en los cruces) y los golpes se
 * construyen con anticipación (la luz baja), impacto (luz que se expande, la
 * cámara cede) y recuperación lenta. No depende de un BPM: los golpes caen
 * donde los pone el guion (`cinematicTimeline`) y se pueden correr con
 * marcadores si alguien quiere calzarlos con una canción.
 *
 * Determinista: todo se calcula a partir del tiempo y de semillas fijas.
 * El último cuadro es la imagen fija: el cierre queda quieto y limpio.
 */

const { WIDTH, HEIGHT, CX, ICE, HEADLINE_WEIGHT } = K
const { clamp01, lerp, phase, easeOutCubic, easeOutExpo, easeInCubic, easeInOutSine } = K
const smooth = (p) => {
  const x = clamp01(p)
  return x * x * (3 - 2 * x)
}

// ---- Configuración -------------------------------------------------------------
//
// Perfiles de movimiento (los mismos nombres que el modo informativo): cuánto
// pesan los golpes, cuánto cede la cámara en cada uno, cuánta luz suelta el
// impacto y cuánto desenfoque de movimiento. La identidad no cambia: cambia
// el carácter. Ninguno toca el último cuadro (la imagen fija es la misma).
export const CINEMATIC_PROFILES = Object.freeze({
  elegante: Object.freeze({ id: 'elegante', impact: 0.6, camera: 0.45, bloom: 0.6, blur: 0.6 }),
  cinematico: Object.freeze({ id: 'cinematico', impact: 1, camera: 1, bloom: 1, blur: 1 }),
  intenso: Object.freeze({ id: 'intenso', impact: 1.3, camera: 1.5, bloom: 1.25, blur: 1.25 }),
})

// Los valores por defecto del generador (decisión del usuario, 09/12):
// escudos al 100 %, impacto al 100 % y todo a la vista; la atmósfera subió
// del 55 % al 75 % el 10/12 (pedido: "el fondo más animado con partículas").
//   logoPresence: tamaño de los escudos (1 = un 34 % del ancho cada uno)
//   impact: peso global de los golpes · atmosphere: densidad de bruma y motas
//   show: qué se muestra (los datos deportivos van con el atleta, no en el cierre)
//   markers: segundos de los golpes, para calzarlos con una canción (opcional)
export const CINEMATIC_DEFAULTS = Object.freeze({
  logoPresence: 1,
  impact: 1,
  atmosphere: 0.75,
  show: Object.freeze({ date: true, athlete: true, countdown: true, sportsData: true }),
  markers: Object.freeze({}),
})

/** Las opciones de la pieza: las que trae `data.cinematic` sobre las de base. */
export function cinematicOptions(data) {
  const given = data?.cinematic ?? {}
  const unit = (value, fallback) => (Number.isFinite(value) ? clamp01(value) : fallback)
  return {
    logoPresence: unit(given.logoPresence, CINEMATIC_DEFAULTS.logoPresence),
    impact: unit(given.impact, CINEMATIC_DEFAULTS.impact),
    atmosphere: unit(given.atmosphere, CINEMATIC_DEFAULTS.atmosphere),
    show: { ...CINEMATIC_DEFAULTS.show, ...given.show },
    markers: { ...given.markers },
    // Estilo de la firma del atleta (luxury · bold · editorial; vacío = luxury).
    signature: given.signature,
  }
}

// ---- Golpes ------------------------------------------------------------------------
//
// Un golpe es anticipación, impacto y recuperación:
//   lead: cuánto antes baja la luz (la tensión) · dim: cuánto baja
//   bloom: la luz que suelta el impacto · recoil: cuánto cede la cámara
//   settle: lo que tarda en volver a quedarse quieta
// Ningún canal salta en un cuadro: la luz contenida se suelta en `RELEASE`
// mientras el destello sube en `ATTACK` (el golpe primario, ~4 cuadros), y lo
// demás se recupera con su propia curva.
// El del cierre es el más grande: es el clímax de la pieza.
const IMPACTS = Object.freeze({
  intro: { lead: 0.45, dim: 0.25, bloom: 0.8, recoil: 0.016, settle: 1.0 },
  athlete: { lead: 0.35, dim: 0.28, bloom: 0.36, recoil: 0.012, settle: 1.1 },
  count: { lead: 0.5, dim: 0.5, bloom: 0.62, recoil: 0.02, settle: 0.9 },
  finale: { lead: 0.75, dim: 0.55, bloom: 0.9, recoil: 0.024, settle: 1.6 },
})
const ATTACK = 0.18
const RELEASE = 0.4

function impactsAt(scene, t) {
  const { acts, order } = scene.timeline
  const weight = scene.options.impact * scene.profile.impact
  let dim = 0
  let bloom = 0
  let recoil = 0
  let focus = null
  let strongest = 0
  for (const name of order) {
    const spec = IMPACTS[name]
    // En 20 s la luz vuelve más despacio después de cada golpe (el tempo).
    const settle = spec.settle * Math.max(1, acts[name].tempo ?? 1)
    const since = t - acts[name].impact
    if (since > -spec.lead && since < RELEASE) {
      // La tensión se carga hasta el golpe y se suelta mientras sube la luz.
      const charge =
        since < 0 ? CURVES.anticipation(1 + since / spec.lead) : 1 - smootherstep(since / RELEASE)
      dim = Math.max(dim, spec.dim * charge * weight)
    }
    if (since >= 0 && since < settle * 3) {
      const attack = smootherstep(since / ATTACK)
      const decay = Math.exp(-Math.max(0, since - ATTACK) / (settle * 0.32))
      const glow = spec.bloom * attack * decay * scene.profile.bloom * weight
      bloom += glow
      recoil +=
        spec.recoil * attack * (1 - CURVES.recovery(since / settle)) * scene.profile.camera * weight
      if (glow > strongest) {
        strongest = glow
        focus = scene.focus[name]
      }
    }
  }
  // La recuperación nunca entra en el tramo quieto del final: en los videos
  // cortos se completa antes (y el último cuadro no depende del perfil).
  const stop = acts.finale.end - STILL
  const calm = 1 - smooth(phase(t, stop - 0.35, 0.35))
  return { dim: Math.min(0.7, dim), bloom: bloom * calm, recoil: recoil * calm, focus }
}

// ---- Cruces ------------------------------------------------------------------------
//
// Cuánto de cada acto hay en `t`: 1 dentro, y en cada cruce el que sale y
// el que entra se reparten la luz y la cámara (siempre suman 1).
const CROSS = 0.4

function actWeights(timeline, t) {
  const weights = {}
  timeline.order.forEach((name, index) => {
    const next = timeline.order[index + 1]
    const arrive = index === 0 ? 1 : smooth((t - (timeline.acts[name].start - CROSS)) / (2 * CROSS))
    const leave = next ? smooth((t - (timeline.acts[next].start - CROSS)) / (2 * CROSS)) : 0
    weights[name] = Math.max(0, arrive - leave)
  })
  return weights
}

// ---- Luz ------------------------------------------------------------------------------
//
// El rig de cada acto. Los escudos salen de la oscuridad con dos luces de
// costado que se cierran sobre ellos; el atleta tiene una luz de lado, más
// dura; la cuenta baja casi a negro y se enciende de golpe en un foco
// cerrado; el cierre es la luz más amplia y pareja, la del afiche.
//   ambient: la luz del cuarto · room: dónde está (detrás del protagonista)
//   beam: el foco (x, ángulo, apertura, nivel) · rim: las luces de costado
//   fog: cuánto se ve la bruma
function rigOf(name, act, t) {
  const before = phase(t, act.start, Math.max(0.01, act.impact - act.start))
  const after = easeOutCubic(phase(t, act.impact, 0.9 * act.tempo))
  switch (name) {
    case 'intro':
      return {
        ambient: lerp(lerp(0.12, 0.3, easeInOutSine(before)), 0.58, after),
        roomX: CX,
        roomY: 760,
        // El foco barre desde la izquierda hasta quedar encima de los escudos.
        beamX: lerp(CX - 260, CX, easeInOutSine(before)),
        beamAngle: lerp(0.22, 0, easeInOutSine(before)),
        beamSpread: lerp(0.7, 1, after),
        beam: lerp(lerp(0.1, 0.3, before), 0.55, after),
        rim: lerp(lerp(0.3, 0.75, before), 0.3, after),
        rimAngle: lerp(0.95, 0.6, easeInOutSine(before)),
        fog: lerp(0.55, 0.85, after),
      }
    case 'athlete':
      return {
        ambient: lerp(0.3, 0.5, smooth(before)),
        roomX: 420,
        roomY: 1250,
        beamX: 900,
        beamAngle: 0.3,
        beamSpread: 0.95,
        beam: lerp(0.3, 0.62, smooth(before)),
        rim: 0.12,
        rimAngle: 0.6,
        fog: 0.65,
      }
    case 'count':
      return {
        ambient: before < 1 ? lerp(0.3, 0.1, easeInCubic(before)) : lerp(0.1, 0.46, after),
        roomX: CX,
        roomY: 1000,
        beamX: CX,
        beamAngle: 0,
        beamSpread: 0.55,
        beam: before < 1 ? lerp(0.35, 0.12, before) : lerp(0.12, 0.75, after),
        rim: 0,
        rimAngle: 0.6,
        fog: 0.5,
      }
    default:
      return {
        ambient:
          lerp(lerp(0.1, 0.2, before), 0.62, after) +
          0.06 * easeInOutSine(phase(t, act.impact + 1, Math.max(0.01, act.end - act.impact - 1))),
        roomX: CX,
        roomY: 1000,
        beamX: CX,
        beamAngle: 0,
        beamSpread: lerp(0.6, 1.25, after),
        beam: lerp(0.18, 0.58, after),
        rim: lerp(0.05, 0.28, after),
        rimAngle: 0.62,
        fog: lerp(0.5, 0.95, after),
      }
  }
}

function blendRig(scene, t, weights) {
  const rig = {
    ambient: 0,
    roomX: 0,
    roomY: 0,
    beamX: 0,
    beamAngle: 0,
    beamSpread: 0,
    beam: 0,
    rim: 0,
    rimAngle: 0,
    fog: 0,
  }
  for (const name of scene.timeline.order) {
    const w = weights[name]
    if (!w) continue
    const values = rigOf(name, scene.timeline.acts[name], t)
    for (const key of Object.keys(rig)) rig[key] += values[key] * w
  }
  return rig
}

// ---- Cámara ---------------------------------------------------------------------------
//
// Una cámara para toda la pieza: se acerca despacio a los escudos, se corre
// apenas de costado con el atleta, retrocede antes de la cuenta (la tensión)
// y en el cierre arranca cerca, se abre para revelar el título y vuelve a
// acercarse muy lento, hasta 0,6 s antes del final (el último cuadro es la
// imagen fija: queda quieto en cualquier duración). Cada plano la sigue según
// su profundidad: el fondo casi no se mueve, la bruma un poco, el texto entero.
function camOf(name, act, t, scene) {
  const span = Math.max(0.01, act.end - act.start)
  const before = phase(t, act.start, Math.max(0.01, act.impact - act.start))
  const after = phase(t, act.impact, Math.max(0.01, act.end - act.impact))
  const { fx, fy } = scene.focus[name]
  switch (name) {
    case 'intro':
      return { zoom: 0.035 * easeInOutSine(phase(t, act.start, span)), x: 0, y: 0, fx, fy }
    case 'athlete':
      return {
        zoom: 0.015 + 0.035 * easeInOutSine(phase(t, act.start, span)),
        x: lerp(16, -16, phase(t, act.start, span)),
        y: 0,
        fx,
        fy,
      }
    case 'count':
      return {
        zoom: 0.03 * (1 - easeInOutSine(before)) + 0.02 * easeInOutSine(after),
        x: 0,
        y: 0,
        fx,
        fy,
      }
    default: {
      const settle = phase(t, act.impact, Math.max(0.3, act.end - STILL - act.impact))
      return {
        zoom: 0.05 * (1 - easeOutCubic(before)) + 0.028 * easeInOutSine(settle),
        x: 0,
        y: 0,
        fx,
        fy,
      }
    }
  }
}

// Lo que queda quieto antes del último cuadro (la imagen fija).
const STILL = 0.6

function cameraAt(scene, t, weights, hit) {
  const cam = { zoom: 0, x: 0, y: 0, fx: 0, fy: 0 }
  for (const name of scene.timeline.order) {
    const w = weights[name]
    if (!w) continue
    const values = camOf(name, scene.timeline.acts[name], t, scene)
    cam.zoom += values.zoom * w
    cam.x += values.x * w
    cam.y += values.y * w
    cam.fx += values.fx * w
    cam.fy += values.fy * w
  }
  cam.zoom = 1 + cam.zoom + hit.recoil
  return cam
}

/** Dibuja `draw` con la cámara, a la profundidad del plano (0 quieto, 1 el texto). */
function withCamera(ctx, cam, depth, draw) {
  ctx.save()
  const zoom = 1 + (cam.zoom - 1) * depth
  ctx.translate(cam.fx + cam.x * depth, cam.fy + cam.y * depth)
  ctx.scale(zoom, zoom)
  ctx.translate(-cam.fx, -cam.fy)
  draw()
  ctx.restore()
}

// ---- Materiales (una vez por escena) --------------------------------------------------

// El desenfoque (`softened`) y la línea de luz (`drawCutLine`) son los de
// cinematicActs.js: una sola copia para toda la pieza.
export { softened }

/**
 * Un renglón display ya dibujado (con su material), para moverlo, escalarlo
 * y desenfocarlo sin volver a componer el texto en cada cuadro.
 * { canvas, width, ax, ay, size }: (ax, ay) es el inicio de la línea de base.
 */
export function textLayer(
  text,
  { family, weight = HEADLINE_WEIGHT, size, spacing = 0, fill = ICE, plain = false },
) {
  const measure = K.makeCanvas(8, 8).getContext('2d')
  const font = `${weight} ${size}px ${family}`
  measure.font = font
  const width = Math.ceil(K.trackedWidth(measure, text, spacing))
  const pad = Math.ceil(size * 0.3)
  const ascent = Math.ceil(size * 1.02)
  const descent = Math.ceil(size * 0.3)
  const canvas = K.makeCanvas(width + pad * 2 + Math.ceil(spacing), ascent + descent + pad * 2)
  const ctx = canvas.getContext('2d')
  ctx.font = font
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  const baseline = pad + ascent
  ctx.fillStyle = plain ? fill : K.metal(ctx, fill, baseline, size)
  K.tracked(ctx, text, pad, baseline, spacing)
  return { canvas, width, ax: pad, ay: baseline, size, text }
}

/** El desenfoque de una capa de texto (se arma la primera vez que se pide). */
export function blurOf(layer, factor = 9) {
  if (!layer.blur) layer.blur = softened(layer.canvas, factor)
  return layer.blur
}

/**
 * Dibuja una capa de texto con su línea de base en (x, baseline).
 * align: 'left' | 'center' | 'right' · blur: 0..1 (mezcla con el desenfoque)
 */
export function drawTextLayer(
  ctx,
  layer,
  x,
  baseline,
  { align = 'center', scale = 1, alpha = 1, blur = 0 } = {},
) {
  if (!layer || alpha <= 0.002) return
  const left = align === 'center' ? -layer.width / 2 : align === 'right' ? -layer.width : 0
  ctx.save()
  ctx.translate(x, baseline)
  if (scale !== 1) ctx.scale(scale, scale)
  const base = ctx.globalAlpha * alpha
  if (blur < 0.98) {
    ctx.globalAlpha = base * (1 - blur)
    ctx.drawImage(layer.canvas, left - layer.ax, -layer.ay)
  }
  if (blur > 0.02) {
    ctx.globalAlpha = base * Math.min(1, blur * 1.2)
    ctx.drawImage(blurOf(layer), left - layer.ax, -layer.ay)
  }
  ctx.restore()
}

/**
 * Estela de movimiento: copias desenfocadas detrás de la capa, en la
 * dirección en la que viene (dx, dy en px). Solo en los cuadros rápidos.
 */
export function drawSmear(
  ctx,
  layer,
  x,
  baseline,
  dx,
  dy,
  { align = 'center', scale = 1, alpha = 1, samples = 4 } = {},
) {
  if (!layer || alpha <= 0.01 || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) return
  for (let index = 1; index <= samples; index += 1) {
    const k = index / samples
    drawTextLayer(ctx, layer, x + dx * k, baseline + dy * k, {
      align,
      scale,
      alpha: alpha * (1 - k) * 0.5,
      blur: 1,
    })
  }
}

function buildLogo(image, size, { square }) {
  const pad = Math.round(size * 0.14)
  const side = size + pad * 2
  const sharp = K.makeCanvas(side, side)
  const sctx = sharp.getContext('2d')
  sctx.imageSmoothingQuality = 'high'
  if (square) sctx.drawImage(image, pad, pad, size, size)
  else drawContained(sctx, image, pad, pad, size)
  // La silueta: el escudo en penumbra, reconocible (el primer cuadro es la
  // miniatura del video en WhatsApp e Instagram: nunca oscuro).
  const dark = K.makeCanvas(side, side)
  const dctx = dark.getContext('2d')
  dctx.drawImage(sharp, 0, 0)
  dctx.globalCompositeOperation = 'source-atop'
  dctx.fillStyle = 'rgba(7, 12, 20, 0.42)'
  dctx.fillRect(0, 0, side, side)
  // El halo: su forma en luz fría, desenfocada (el borde que agarra la luz).
  const glow = K.makeCanvas(side, side)
  const gctx = glow.getContext('2d')
  gctx.drawImage(sharp, 0, 0)
  gctx.globalCompositeOperation = 'source-in'
  gctx.fillStyle = 'rgb(150, 200, 238)'
  gctx.fillRect(0, 0, side, side)
  return {
    sharp,
    dark,
    halo: softened(glow, 7),
    blur: softened(sharp, 9),
    side,
    size,
    temp: K.makeCanvas(side, side),
  }
}

/** Degradé de barrido: opaco detrás del frente de luz, transparente delante. */
function wipeGradient(c, side, lit, from, soft = 0.35) {
  const front = lerp(-soft, 1, lit)
  const p0 = clamp01(front)
  const p1 = Math.max(p0, clamp01(front + soft))
  const ends = {
    left: [0, 0, side, 0],
    right: [side, 0, 0, 0],
    up: [0, side, 0, 0],
    down: [0, 0, 0, side],
  }[from]
  const gradient = c.createLinearGradient(...ends)
  gradient.addColorStop(0, 'rgba(0, 0, 0, 1)')
  gradient.addColorStop(p0, 'rgba(0, 0, 0, 1)')
  gradient.addColorStop(p1, 'rgba(0, 0, 0, 0)')
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
  return gradient
}

/**
 * Un escudo en (x, y): la silueta y, detrás del frente de luz, el escudo
 * real (lit 0..1 desde `from`). halo: el borde encendido · blur: desenfoque.
 */
export function litLogo(
  ctx,
  logo,
  x,
  y,
  { scale = 1, alpha = 1, lit = 1, from = 'left', blur = 0, halo = 0, rotate = 0 } = {},
) {
  if (!logo || alpha <= 0.002) return
  const half = logo.side / 2
  ctx.save()
  ctx.globalAlpha *= alpha
  ctx.translate(x, y)
  if (rotate) ctx.rotate(rotate)
  if (scale !== 1) ctx.scale(scale, scale)
  if (halo > 0.01) {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha *= Math.min(1, halo)
    ctx.drawImage(logo.halo, -half, -half)
    ctx.restore()
  }
  if (lit < 0.999) ctx.drawImage(logo.dark, -half, -half)
  if (lit > 0.001) {
    // El escudo nítido y su desenfoque, mezclados según `blur` y, mientras se
    // enciende, recortados por el frente de luz (nunca aparece entero de golpe).
    const b = clamp01(blur)
    const target = lit >= 0.999 ? ctx : logo.temp.getContext('2d')
    const at = lit >= 0.999 ? -half : 0
    if (target !== ctx) {
      target.globalCompositeOperation = 'source-over'
      target.globalAlpha = 1
      target.clearRect(0, 0, logo.side, logo.side)
    }
    const base = target.globalAlpha
    if (b < 0.98) {
      target.globalAlpha = base * (1 - b)
      target.drawImage(logo.sharp, at, at)
    }
    if (b > 0.02) {
      target.globalAlpha = base * Math.min(1, b * 1.25)
      target.drawImage(logo.blur, at, at)
    }
    target.globalAlpha = base
    if (target !== ctx) {
      target.globalCompositeOperation = 'destination-in'
      target.fillStyle = wipeGradient(target, logo.side, lit, from)
      target.fillRect(0, 0, logo.side, logo.side)
      ctx.drawImage(logo.temp, -half, -half)
    }
  }
  ctx.restore()
}

// La luz de la escena en dos colores: el acero del ambiente y el frío de los
// brillos. El estilo "obsidiana" la vuelve más plateada.
const LIGHTS = Object.freeze({
  atlantico: {
    steel: [38, 74, 112],
    cold: [140, 196, 236],
    mid: [10, 21, 34],
    low: [26, 38, 52],
  },
  // Obsidiana (11/12): grafito y titanio neutros, sin azul; la luz es plata.
  obsidiana: {
    steel: [40, 42, 46],
    cold: [222, 226, 232],
    mid: [12, 13, 15],
    low: [30, 31, 34],
  },
})

function buildBase(random, { steel, mid, low: floor }) {
  const canvas = K.makeCanvas()
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#030508'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  // Dos planos de profundidad, no un degradado parejo: un azul medianoche
  // alto, de donde viene la luz, y un acero muy bajo al pie.
  const high = ctx.createRadialGradient(CX, 260, 60, CX, 260, 1250)
  high.addColorStop(0, `rgba(${steel.join(', ')}, 0.55)`)
  high.addColorStop(0.5, `rgba(${mid.join(', ')}, 0.55)`)
  high.addColorStop(1, 'rgba(3, 5, 8, 0)')
  ctx.fillStyle = high
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  const low = ctx.createRadialGradient(CX * 0.7, HEIGHT + 120, 40, CX * 0.7, HEIGHT + 120, 900)
  low.addColorStop(0, `rgba(${floor.join(', ')}, 0.55)`)
  low.addColorStop(1, 'rgba(3, 5, 8, 0)')
  ctx.fillStyle = low
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  // Grano fijo: sin él los degradados oscuros se escalonan en el video.
  K.ditherCanvas(ctx, random)
  return canvas
}

// ---- Sin foto: materiales abstractos ---------------------------------------------------
//
// (11/12) Sin imagen, la pieza no es "la de foto sin foto": tiene su propio
// mundo. Dos láminas de metal satinado, enormes, cruzan el cuadro en diagonal
// a distinta profundidad (paralaje), con un filo de luz fino en un borde; la
// luz las recorre despacio. Nada de esto es texto: no compite con el apellido.
//   angle: inclinación · planes: [ancho, alto, profundidad, x, y, deriva, filo]
const SATIN = Object.freeze({
  angle: -0.42,
  planes: Object.freeze([
    Object.freeze({ w: 2200, h: 520, depth: 0.45, x: 300, y: 1260, drift: 90, edge: 1 }),
    Object.freeze({ w: 2000, h: 300, depth: 0.85, x: 820, y: 560, drift: -130, edge: -1 }),
  ]),
})

function buildSatin({ cold }) {
  return SATIN.planes.map((plane) => {
    const canvas = K.makeCanvas(plane.w, plane.h)
    const ctx = canvas.getContext('2d')
    // El satinado: luz que sube hacia un filo y cae suave del otro lado.
    const across = ctx.createLinearGradient(0, 0, 0, plane.h)
    const c = cold.join(', ')
    const stops =
      plane.edge > 0
        ? [
            [0, 0],
            [0.55, 0.05],
            [0.9, 0.16],
            [0.97, 0.34],
            [1, 0],
          ]
        : [
            [0, 0],
            [0.03, 0.34],
            [0.1, 0.16],
            [0.45, 0.05],
            [1, 0],
          ]
    for (const [at, a] of stops) across.addColorStop(at, `rgba(${c}, ${a})`)
    ctx.fillStyle = across
    ctx.fillRect(0, 0, plane.w, plane.h)
    // Los extremos se apagan (no hay bordes de lámina en el cuadro).
    ctx.globalCompositeOperation = 'destination-in'
    const along = ctx.createLinearGradient(0, 0, plane.w, 0)
    along.addColorStop(0, 'rgba(0, 0, 0, 0)')
    along.addColorStop(0.25, 'rgba(0, 0, 0, 1)')
    along.addColorStop(0.75, 'rgba(0, 0, 0, 1)')
    along.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = along
    ctx.fillRect(0, 0, plane.w, plane.h)
    return canvas
  })
}

/** Las láminas: viven sin foto, con más presencia en el atleta y la cuenta. */
function drawSatin(ctx, scene, cam, weights, air, light) {
  if (scene.photo || !scene.satin) return
  const presence =
    0.35 * (weights.intro ?? 0) +
    1 * (weights.athlete ?? 0) +
    0.8 * (weights.count ?? 0) +
    0.35 * (weights.finale ?? 0)
  const level = presence * clamp01(0.45 + light)
  if (level <= 0.01) return
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  SATIN.planes.forEach((plane, index) => {
    const sprite = scene.satin[index]
    // Deriva lenta con el reloj del aire (frena al final: imagen fija quieta).
    const shift = plane.drift * Math.sin(air * 0.11 + index * 1.9)
    withCamera(ctx, cam, plane.depth, () => {
      ctx.save()
      ctx.translate(plane.x + shift, plane.y - shift * 0.4)
      ctx.rotate(SATIN.angle)
      ctx.globalAlpha = level
      ctx.drawImage(sprite, -plane.w / 2, -plane.h / 2)
      ctx.restore()
    })
  })
  ctx.restore()
}

function buildVignette() {
  const canvas = K.makeCanvas()
  const ctx = canvas.getContext('2d')
  ctx.translate(CX, HEIGHT / 2)
  ctx.scale(1, HEIGHT / WIDTH)
  const shade = ctx.createRadialGradient(0, 0, WIDTH * 0.3, 0, 0, WIDTH * 0.8)
  shade.addColorStop(0, 'rgba(3, 5, 8, 0)')
  shade.addColorStop(0.7, 'rgba(3, 5, 8, 0.38)')
  shade.addColorStop(1, 'rgba(3, 5, 8, 0.86)')
  ctx.fillStyle = shade
  ctx.fillRect(-WIDTH, -WIDTH, WIDTH * 2, WIDTH * 2)
  return canvas
}

/** Mapa de alfa en chico, agrandado una vez con suavizado (sale suave). */
function fromAlpha(w, h, scale, rgb, alphaAt) {
  const small = K.makeCanvas(w, h)
  const sctx = small.getContext('2d')
  const image = sctx.createImageData(w, h)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4
      image.data[i] = rgb[0]
      image.data[i + 1] = rgb[1]
      image.data[i + 2] = rgb[2]
      image.data[i + 3] = Math.round(255 * clamp01(alphaAt(x, y)))
    }
  }
  sctx.putImageData(image, 0, 0)
  const canvas = K.makeCanvas(Math.round(w * scale), Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(small, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** El foco: un cono de luz que se abre hacia abajo, sin bordes duros. */
function buildBeam({ cold }) {
  const w = 240
  const h = 520
  return fromAlpha(w, h, 4, cold, (x, y) => {
    const v = y / h
    const half = lerp(0.12, 0.46, v) * w
    const d = (x - w / 2) / half
    return Math.exp(-d * d * 2.4) * (1 - v) ** 1.5 * smooth(v * 5) * 0.8
  })
}

/** Un resplandor redondo (el bloom de los golpes y las motas). */
function buildGlow({ cold }) {
  const canvas = K.makeCanvas(512, 512)
  const ctx = canvas.getContext('2d')
  const glow = ctx.createRadialGradient(256, 256, 0, 256, 256, 256)
  glow.addColorStop(0, `rgba(${cold.join(', ')}, 1)`)
  glow.addColorStop(0.18, `rgba(${cold.join(', ')}, 0.42)`)
  glow.addColorStop(0.55, `rgba(${cold.join(', ')}, 0.08)`)
  glow.addColorStop(1, `rgba(${cold.join(', ')}, 0)`)
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 512, 512)
  return canvas
}

/** Una línea de luz horizontal, fina en el centro y apagada en las puntas. */
function buildStreak({ cold }) {
  const w = 300
  const h = 24
  return fromAlpha(w, h, 4, cold, (x, y) => {
    const across = Math.exp(-(((y - h / 2) / 3.2) ** 2))
    return across * (1 - Math.abs(x - w / 2) / (w / 2)) ** 1.6
  })
}

/** Bruma: ruido de valores en dos octavas, agrandado (nubes muy suaves). */
function buildFog(random, { steel }) {
  const w = 60
  const h = 108
  const grid = (cells) => {
    const cw = cells
    const ch = Math.round((cells * h) / w)
    const values = Array.from({ length: (cw + 1) * (ch + 1) }, () => random())
    return (x, y) => {
      const gx = (x / w) * cw
      const gy = (y / h) * ch
      const x0 = Math.floor(gx)
      const y0 = Math.floor(gy)
      const fx = smooth(gx - x0)
      const fy = smooth(gy - y0)
      const at = (i, j) => values[Math.min(ch, j) * (cw + 1) + Math.min(cw, i)]
      return lerp(
        lerp(at(x0, y0), at(x0 + 1, y0), fx),
        lerp(at(x0, y0 + 1), at(x0 + 1, y0 + 1), fx),
        fy,
      )
    }
  }
  const coarse = grid(5)
  const fine = grid(11)
  const tint = steel.map((value) => Math.min(255, value * 2.2))
  return fromAlpha(w, h, 9, tint, (x, y) => {
    const n = coarse(x, y) * 0.68 + fine(x, y) * 0.32
    return smooth((n - 0.38) / 0.5) ** 1.5 * 0.5
  })
}

/** Motas de polvo en el aire: pocas, chicas, lentas y a distinta profundidad. */
// ---- Partículas -------------------------------------------------------------------
//
// El polvo en el aire de la sala, en tres planos que la cámara mueve distinto
// (parallax): lejos, polvo fino casi quieto; en el medio, motas; cerca, pocas
// motas grandes y desenfocadas que pasan delante. Todas suben despacio y se
// mecen apenas: sin parpadeos, sin puntos duros y ninguna cruza rápido. Las
// cantidades son las de la densidad atmosférica 1; el brillo sigue la luz de
// cada acto y la onda del golpe del cierre las empuja.
// Subida en px/s y vaivén en px. Hasta el 10/12 subían a 2–20 px/s (en todo
// el video una mota recorría menos de un décimo del alto: el fondo se leía
// quieto); ahora el aire se mueve, más rápido cuanto más cerca.
const DUST = Object.freeze({
  far: { count: 300, depth: 0.55, size: [3, 7], rise: [8, 22], sway: 12, alpha: [0.18, 0.4] },
  mid: { count: 120, depth: 1.25, size: [9, 22], rise: [26, 62], sway: 30, alpha: [0.26, 0.55] },
  near: { count: 18, depth: 1.9, size: [80, 170], rise: [34, 70], sway: 46, alpha: [0.1, 0.2] },
})

// Las chispas: pocas, chicas y rápidas, con una estela corta hacia abajo
// (la dirección de donde vienen) y un titileo lento; una de cada siete, oro.
// Viven en el plano del texto, entre el polvo del medio y el de cerca.
// (11/12: subían en línea recta con una estela recta hacia abajo y se leían
// como lluvia. Ahora siguen las corrientes del aire (CURRENT) y la estela es
// el camino curvo que hicieron, afinándose.)
const EMBERS = Object.freeze({
  count: 52,
  depth: 1.1,
  size: [9, 18],
  rise: [45, 105],
  sway: 22,
  alpha: [0.5, 0.95],
  trail: { steps: 6, dt: 0.045, width: 0.2 },
  gold: 7,
})

// Las corrientes del aire: un campo suave y continuo que corre a todas las
// partículas del fondo según dónde están. Vecinas se mueven parecido (se lee
// aire que circula, no puntos que tiemblan cada uno por su lado).
const CURRENT = Object.freeze({ amp: [30, 13], freq: [0.0042, 0.011], rate: [0.42, 0.75] })

function currentAt(x, y, t) {
  return (
    CURRENT.amp[0] * Math.sin(y * CURRENT.freq[0] + t * CURRENT.rate[0] + x * 0.0011) +
    CURRENT.amp[1] * Math.sin(y * CURRENT.freq[1] - t * CURRENT.rate[1] + x * 0.003)
  )
}

/**
 * El carácter de las partículas según el perfil (11/12): cuántas chispas,
 * cuánta turbulencia en el aire y cuánto las empuja una onda. Converge al
 * valor común antes del tramo quieto: el último cuadro (la imagen fija) es el
 * mismo para todos los perfiles.
 */
function vigorAt(scene, t) {
  const p = scene.direction?.particles ?? {}
  const end = scene.timeline.acts.finale.end - STILL
  const settle = smooth(phase(t, end - 1.4, 1.4))
  return {
    embers: lerp(p.embers ?? 1, 1, settle),
    turbulence: lerp(p.turbulence ?? 1, 1, settle),
    shock: p.shock ?? 1,
  }
}

function buildEmbers(random, density, most = 1) {
  const pick = ([from, to]) => from + random() * (to - from)
  // Las de más (intenso) se agregan al final: las primeras son siempre las
  // mismas (la misma semilla), así el cuadro final no cambia.
  return Array.from({ length: Math.round(EMBERS.count * density * Math.max(1, most)) }, (_, index) => ({
    x: random() * WIDTH,
    y: random() * HEIGHT,
    size: pick(EMBERS.size),
    rise: pick(EMBERS.rise),
    sway: 0.4 + random() * 0.6,
    phase: random() * Math.PI * 2,
    twinkle: 1.2 + random() * 2.2,
    alpha: pick(EMBERS.alpha),
    gold: index % EMBERS.gold === 3,
  }))
}

function buildDust(random, density) {
  const pick = ([from, to]) => from + random() * (to - from)
  const layers = {}
  for (const [name, spec] of Object.entries(DUST)) {
    layers[name] = Array.from({ length: Math.round(spec.count * density) }, () => ({
      x: random() * WIDTH,
      y: random() * HEIGHT,
      size: pick(spec.size),
      rise: pick(spec.rise),
      sway: 0.12 + random() * 0.3,
      phase: random() * Math.PI * 2,
      alpha: pick(spec.alpha),
      // El titileo: lento y distinto en cada una (sin parpadeos).
      twinkle: 0.5 + random() * 1.4,
    }))
  }
  return layers
}

/** Una mota: un centro suave que se apaga hacia afuera (nunca un punto duro). */
function buildMote({ cold }) {
  const canvas = K.makeCanvas(64, 64)
  const ctx = canvas.getContext('2d')
  const dot = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  dot.addColorStop(0, 'rgba(236, 246, 255, 1)')
  dot.addColorStop(0.28, `rgba(${cold.join(', ')}, 0.6)`)
  dot.addColorStop(0.62, `rgba(${cold.join(', ')}, 0.14)`)
  dot.addColorStop(1, `rgba(${cold.join(', ')}, 0)`)
  ctx.fillStyle = dot
  ctx.fillRect(0, 0, 64, 64)
  return canvas
}

/**
 * Un disco de bokeh: lo que deja una luz fuera de foco en una lente, con el
 * borde apenas más encendido que el centro (no una mancha difusa).
 */
function buildBokeh({ cold }) {
  const canvas = K.makeCanvas(128, 128)
  const ctx = canvas.getContext('2d')
  const disc = ctx.createRadialGradient(64, 64, 0, 64, 64, 62)
  disc.addColorStop(0, `rgba(${cold.join(', ')}, 0.26)`)
  disc.addColorStop(0.72, `rgba(${cold.join(', ')}, 0.3)`)
  disc.addColorStop(0.9, 'rgba(236, 246, 255, 0.4)')
  disc.addColorStop(0.97, `rgba(${cold.join(', ')}, 0.12)`)
  disc.addColorStop(1, `rgba(${cold.join(', ')}, 0)`)
  ctx.fillStyle = disc
  ctx.fillRect(0, 0, 128, 128)
  return canvas
}

// ---- Atmósfera -------------------------------------------------------------------------

function drawRoom(ctx, scene, rig, light) {
  // La luz del cuarto: un plano frío detrás del protagonista de cada acto,
  // que sube y baja con él y se corre de uno a otro en los cruces.
  const size = 1900
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = clamp01(light * 0.42)
  ctx.drawImage(scene.glow, rig.roomX - size / 2, rig.roomY - size / 2, size, size)
  ctx.restore()
}

/**
 * El reloj del aire (bruma y polvo): corre con el video y, al final, frena con
 * velocidad continua hasta detenerse `STILL` antes del último cuadro, como el
 * polvo del cierre. Así la imagen fija es un momento quieto, no un corte.
 * Termina siempre en `AIR_AT_END`, dure lo que dure el video: la imagen fija
 * se arma con el guion de 15 s y tiene que ser también el último cuadro del de
 * 20 s (el polvo y la bruma, en el mismo lugar).
 */
const AIR_AT_END = 13.7666667 // el valor con que terminaba en 15 s (no cambia ese video)

function airClock(scene, t) {
  const stop = scene.timeline.acts.finale.end - STILL
  const ramp = Math.min(1.2, Math.max(0.3, stop * 0.25))
  const from = stop - ramp
  const end = from + ramp / 2
  if (t <= from) return t - end + AIR_AT_END
  const u = Math.min(1, (t - from) / ramp)
  return from + ramp * (u - (u * u) / 2) - end + AIR_AT_END
}

function drawFog(ctx, scene, t, layer, alpha) {
  if (alpha <= 0.004) return
  const fog = scene.fog[layer]
  const dx = Math.sin(t * 0.09 + layer * 2) * 55 + (layer ? -1 : 1) * t * 2.2
  const dy = -t * (layer ? 5.5 : 3.5)
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = alpha
  ctx.drawImage(fog, -108 + dx, -150 + dy + layer * 60, fog.width * 2.4, fog.height * 2.4)
  ctx.restore()
}

// Los rayos dentro del foco (11/12, del video viejo: la luz de escenario se
// lee por sus haces, no por un cono liso). Dos capas de rayos finos que se
// mecen apenas en sentidos contrarios y respiran fuera de fase: los haces se
// mueven sin que nada parpadee. `alpha` es sobre el nivel del foco.
const RAYS = Object.freeze({ alpha: 0.85, sway: 0.03, rate: 0.33, breathe: 0.35, pulse: 0.7 })

/** Una capa de rayos: haces finos que nacen arriba del cuadro y se abren. */
function buildRays(cold, seed) {
  const random = K.seeded(seed)
  const waves = Array.from({ length: 7 }, (_, k) => ({
    f: 28 + k * 19 + random() * 14,
    phase: random() * Math.PI * 2,
    weight: 0.6 + random() * 0.6,
  }))
  const total = waves.reduce((sum, w) => sum + w.weight, 0)
  const w = 300
  const h = 520
  const apex = 70
  return fromAlpha(w, h, 4, cold, (x, y) => {
    const v = y / h
    const theta = Math.atan2(x - w / 2, y + apex)
    let stripes = 0
    for (const wave of waves)
      stripes += wave.weight * (0.5 + 0.5 * Math.sin(theta * wave.f + wave.phase))
    const shaft = (stripes / total) ** 4
    const cone = Math.exp(-((theta / 0.36) ** 2))
    return shaft * cone * (1 - v) ** 1.25 * smooth(v * 4) * 1.6
  })
}

function drawRays(ctx, scene, rig, light, t) {
  const level = clamp01(rig.beam * (0.45 + light * 0.75)) * RAYS.alpha
  if (level <= 0.01 || !scene.rays) return
  scene.rays.forEach((rays, k) => {
    const side = k ? -1 : 1
    ctx.save()
    ctx.globalAlpha =
      level * (1 - RAYS.breathe + RAYS.breathe * Math.sin(t * RAYS.pulse + k * Math.PI))
    ctx.translate(rig.beamX, -160)
    ctx.rotate(rig.beamAngle + side * RAYS.sway * Math.sin(t * RAYS.rate + k * 1.3))
    ctx.scale(rig.beamSpread, 1)
    ctx.drawImage(rays, -rays.width / 2, 0)
    ctx.restore()
  })
}

function drawBeams(ctx, scene, rig, light, t) {
  const { beam } = scene
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  // El foco.
  if (rig.beam > 0.01) {
    ctx.save()
    ctx.globalAlpha = clamp01(rig.beam * (0.45 + light * 0.75)) * 0.7
    ctx.translate(rig.beamX, -140)
    ctx.rotate(rig.beamAngle)
    ctx.scale(rig.beamSpread, 1)
    ctx.drawImage(beam, -beam.width / 2, 0)
    ctx.restore()
    drawRays(ctx, scene, rig, light, t)
  }
  // Las luces de costado, desde las esquinas de arriba hacia el centro.
  if (rig.rim > 0.01) {
    for (const side of [-1, 1]) {
      ctx.save()
      ctx.globalAlpha = clamp01(rig.rim) * 0.42
      ctx.translate(CX + side * (CX + 60), -120)
      ctx.rotate(-side * rig.rimAngle)
      ctx.scale(0.62, 1.05)
      ctx.drawImage(beam, -beam.width / 2, 0)
      ctx.restore()
    }
  }
  ctx.restore()
}

function drawDust(ctx, scene, t, name, light, shock, air) {
  const spec = DUST[name]
  const level = clamp01(0.3 + light)
  const motes = scene.dust[name]
  if (!motes.length || level <= 0.01) return
  // Las de cerca son grandes y fuera de foco: el brillo del cuarto, no la mota.
  const sprite = name === 'near' ? scene.bokeh : scene.mote
  // Cuánto los lleva la corriente: más a los de cerca (paralaje).
  const drift = name === 'far' ? 0.45 : name === 'mid' ? 1 : 1.4
  const margin = spec.size[1]
  const span = HEIGHT + margin * 2
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const mote of motes) {
    let y = ((((mote.y - t * mote.rise) % span) + span) % span) - margin
    let x =
      mote.x +
      Math.sin(t * mote.sway + mote.phase) * spec.sway +
      drift * currentAt(mote.x, y, t) * (scene.vigor?.turbulence ?? 1)
    let size = mote.size
    if (air) {
      // La apertura: el macro amplía más los planos de cerca (parallax), la
      // carga los acerca al centro y el portal los abre al pasar la cámara.
      const grow = (1 + (air.lens - 1) * 0.5 * spec.depth) * (1 + air.warp * spec.depth)
      const dx = x - air.x
      const dy = y - air.y
      const d = Math.hypot(dx, dy) || 1
      const pull = (air.pull * spec.depth * Math.min(1, d / 260)) / d
      x = air.x + dx * (grow - pull)
      y = air.y + dy * (grow - pull)
      size *= Math.sqrt(grow)
    }
    if (shock) {
      // El frente de la onda las aparta y, cuando pasa, vuelven a su deriva.
      const dx = x - shock.x
      const dy = y - shock.y
      const d = Math.hypot(dx, dy) || 1
      const push =
        shock.fade *
        Math.exp(-(((d - shock.radius) / 180) ** 2)) *
        70 *
        spec.depth *
        (scene.vigor?.shock ?? 1)
      x += (dx / d) * push
      y += (dy / d) * push
    }
    const twinkle = name === 'near' ? 1 : 0.62 + 0.38 * Math.sin(t * mote.twinkle + mote.phase * 2)
    // En el afiche, la columna del texto (fecha y escudos) queda sin bokeh
    // grande: los círculos de cerca se apartan hacia los bordes.
    const calm =
      name === 'near' && scene.posterCalm > 0
        ? 1 -
          0.85 *
            scene.posterCalm *
            (1 - smooth((Math.abs(x - CX) - 300) / 200)) *
            (1 - smooth((Math.abs(y - 1300) - 420) / 200))
        : 1
    ctx.globalAlpha = mote.alpha * level * twinkle * (name === 'near' ? 0.55 : 1) * calm
    ctx.drawImage(sprite, x - size / 2, y - size / 2, size, size)
  }
  ctx.restore()
}

/** Las chispas que suben: un punto de luz con su estela. */
function drawEmbers(ctx, scene, t, light, shock, air, motion = 1) {
  const embers = scene.embers
  const level = clamp01(0.35 + light)
  if (!embers?.length || level <= 0.01) return
  const margin = 80
  const span = HEIGHT + margin * 2
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'
  const where = (ember, at) => {
    let y = ((((ember.y - at * ember.rise) % span) + span) % span) - margin
    let x =
      ember.x +
      Math.sin(at * ember.sway + ember.phase) * EMBERS.sway +
      currentAt(ember.x, y, at) * 1.2 * (scene.vigor?.turbulence ?? 1)
    if (air) {
      const dx = x - air.x
      const dy = y - air.y
      const d = Math.hypot(dx, dy) || 1
      const grow = 1 + air.warp * EMBERS.depth
      const pull = (air.pull * EMBERS.depth * Math.min(1, d / 260)) / d
      x = air.x + dx * (grow - pull)
      y = air.y + dy * (grow - pull)
    }
    if (shock) {
      const dx = x - shock.x
      const dy = y - shock.y
      const d = Math.hypot(dx, dy) || 1
      const push =
        shock.fade * Math.exp(-(((d - shock.radius) / 180) ** 2)) * 90 * (scene.vigor?.shock ?? 1)
      x += (dx / d) * push
      y += (dy / d) * push
    }
    return { x, y }
  }
  // Cuántas se ven ahora (el perfil): la que está en el borde, a medias.
  const shown = (scene.emberBase ?? embers.length) * (scene.vigor?.embers ?? 1)
  for (let index = 0; index < embers.length; index += 1) {
    const ember = embers[index]
    const share = clamp01(shown - index)
    if (share <= 0) continue
    const { x, y } = where(ember, t)
    const glow = 0.6 + 0.4 * Math.sin(t * ember.twinkle + ember.phase * 3)
    const alpha = ember.alpha * glow * level * share
    if (alpha <= 0.01) continue
    // La estela: el camino curvo de los últimos instantes, afinándose. (Con el
    // reloj del aire quieto al final, no hay estela: la imagen fija es limpia.)
    ctx.strokeStyle = ember.gold
      ? rgbaOf(scene.material.ember)
      : scene.material.mono
        ? 'rgb(222, 228, 236)'
        : 'rgb(200, 228, 250)'
    let prev = { x, y }
    const { steps, dt, width } = EMBERS.trail
    for (let k = 1; k <= steps && motion > 0.02; k += 1) {
      const back = where(ember, t - dt * motion * k)
      if (Math.abs(back.y - prev.y) > 120) break
      const fade = 1 - k / (steps + 1)
      ctx.globalAlpha = alpha * 0.5 * fade
      ctx.lineWidth = Math.max(0.7, ember.size * width * fade)
      ctx.beginPath()
      ctx.moveTo(prev.x, prev.y)
      ctx.lineTo(back.x, back.y)
      ctx.stroke()
      prev = back
    }
    ctx.globalAlpha = alpha
    const sprite = ember.gold ? scene.goldMote : scene.mote
    ctx.drawImage(sprite, x - ember.size / 2, y - ember.size / 2, ember.size, ember.size)
  }
  ctx.restore()
}

function drawBloom(ctx, scene, hit) {
  if (hit.bloom <= 0.01 || !hit.focus) return
  const { x, y } = hit.focus
  const size = 1300 * (0.75 + 0.35 * Math.min(1.5, hit.bloom))
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = clamp01(hit.bloom * 0.5)
  ctx.drawImage(scene.glow, x - size / 2, y - size / 2, size, size)
  // Una línea de luz corta, contenida (nunca cruza todo el cuadro).
  ctx.globalAlpha = clamp01(hit.bloom * 0.35)
  const reach = WIDTH * 0.42 * Math.min(1, 0.6 + hit.bloom * 0.4)
  ctx.drawImage(scene.streak, x - reach, y - 40, reach * 2, 80)
  ctx.restore()
}

// ---- La foto --------------------------------------------------------------------------
//
// Con imagen, el atleta es el protagonista del acto II: aparece con la luz,
// la cámara se acerca a él (su punto de interés) y la parte donde va el
// texto queda protegida. Durante los escudos no está; en la cuenta baja; en
// el cierre queda como un fondo oscuro detrás del afiche.
// La foto, tratada como en gala, se funde con el fondo desde la mitad de
// abajo: el texto del atleta tiene un piso oscuro limpio y las marcas de agua
// que suelen traer las fotos de los torneos (abajo) no se ven nunca.
const PHOTO_FADE = Object.freeze({ from: 1080, to: 1480 })

function buildPhoto(image, material, direction) {
  const toned = K.tonePortrait(image, WIDTH, HEIGHT, { tone: material?.mono ? 'mono' : 'split' })
  // La luz del atleta (11/12): la misma foto con más contraste local y una
  // luz de costado (de arriba a la derecha, donde está el foco del acto) que
  // cae hacia el otro lado. Se calcula una vez, en CPU, y se funde con la
  // base solo durante su acto (la imagen fija no la usa).
  toned.key = keyLight(toned, direction?.photo ?? { contrast: 1.12, key: 0.55 })
  toned.key.subject = toned.subject
  for (const layer of [toned, toned.key]) {
    const ctx = layer.getContext('2d')
    const fade = ctx.createLinearGradient(0, PHOTO_FADE.from, 0, PHOTO_FADE.to)
    fade.addColorStop(0, 'rgba(0, 0, 0, 1)')
    fade.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.globalCompositeOperation = 'destination-in'
    ctx.fillStyle = fade
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
    ctx.clearRect(0, PHOTO_FADE.to, WIDTH, HEIGHT - PHOTO_FADE.to)
  }
  return toned
}

/**
 * La foto con su luz de acto: curva S (contraste local, sin quemar: las luces
 * se comprimen) y una ganancia que sube del lado de la luz y baja del otro.
 * No toca formas ni caras: solo cuánta luz tiene cada píxel.
 */
function keyLight(source, { contrast, key }) {
  const canvas = K.makeCanvas(WIDTH, HEIGHT)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(source, 0, 0)
  const data = ctx.getImageData(0, 0, WIDTH, HEIGHT)
  const px = data.data
  // La dirección de la luz: de arriba a la derecha hacia abajo a la izquierda.
  const lx = 0.62
  const ly = -0.78
  for (let y = 0, i = 0; y < HEIGHT; y += 1) {
    const ny = y / HEIGHT - 0.38
    for (let x = 0; x < WIDTH; x += 1, i += 4) {
      const nx = x / WIDTH - 0.5
      const side = clamp01(0.5 + (nx * lx + ny * ly) * 1.15)
      const gain = lerp(1 - 0.38 * key, 1 + 0.3 * key, side)
      for (let c = 0; c < 3; c += 1) {
        const v = px[i + c] / 255
        // Curva S alrededor del medio tono, con hombro en las luces.
        const s = 0.5 + (v - 0.5) * contrast
        const lit = clamp01(s) * gain
        px[i + c] = Math.round(255 * (lit > 0.85 ? 0.85 + (lit - 0.85) * 0.45 : lit))
      }
    }
  }
  ctx.putImageData(data, 0, 0)
  return canvas
}

// ---- Sin foto ----------------------------------------------------------------------------
//
// Sin imagen, el acto del atleta queda en el cuarto: el foco, la bruma y el
// polvo, sin otra figura detrás del apellido. (Hasta el 10/12 iba el apellido
// enorme en contorno en el tercio de abajo; recortado por los bordes, se leía
// como un error y no como forma.)

function photoLevel(name, act, t) {
  switch (name) {
    case 'intro':
      return 0.1 * smooth(phase(t, act.end - 1, 1))
    case 'athlete':
      return lerp(0.15, 0.9, easeInOutSine(phase(t, act.start - 0.3, 1.2 * act.tempo)))
    case 'count':
      return 0.3
    default:
      return lerp(0.1, 0.3, easeOutCubic(phase(t, act.impact, 1.2)))
  }
}

/**
 * La cámara sobre la foto, como un plano filmado y no una diapositiva: entra
 * abierta y corrida con el atleta, avanza hacia la cara durante todo su acto
 * (con un golpe de acercamiento cuando cae el apellido), sigue entrando muy
 * despacio detrás de la cuenta y el cierre, y queda quieta en el tramo del
 * final. Los valores van antes de la profundidad del plano (0,6).
 */
const PHOTO_MOVE = Object.freeze({ push: 0.2, tail: 0.08, punch: 0.07, pan: 40 })

function photoDrift(scene, t) {
  const athlete = scene.timeline.acts.athlete
  const still = scene.timeline.acts.finale.end - STILL
  if (!athlete) return { zoom: PHOTO_MOVE.tail * easeInOutSine(phase(t, 0, still)), x: 0 }
  const span = Math.max(0.01, athlete.end - athlete.start)
  const push = easeInOutSine(phase(t, athlete.start - 0.4, span + 0.4))
  const tail = easeInOutSine(phase(t, athlete.end, Math.max(0.01, still - athlete.end)))
  // El golpe del apellido: acerca de un tirón y suelta despacio.
  const since = t - athlete.impact
  const punch =
    since > 0 ? smootherstep(since / 0.1) * Math.exp(-since / 0.55) * scene.options.impact : 0
  return {
    zoom:
      PHOTO_MOVE.push * push +
      PHOTO_MOVE.tail * tail +
      PHOTO_MOVE.punch * punch * scene.profile.camera,
    // Se corre con el acercamiento (nunca más que el margen que da el zoom:
    // el borde de la foto no se ve).
    x: -PHOTO_MOVE.pan * push,
  }
}

function drawPhoto(ctx, scene, t, weights, cam, hit) {
  const photo = scene.photo
  if (!photo) return
  let level = 0
  for (const name of scene.timeline.order) {
    if (weights[name]) level += weights[name] * photoLevel(name, scene.timeline.acts[name], t)
  }
  level *= 1 - hit.dim * 0.6
  if (level <= 0.005) return
  const focus = photo.subject ?? { x: CX, y: HEIGHT * 0.38 }
  // La cámara se acerca a la persona, no al centro del cuadro.
  const drift = photoDrift(scene, t)
  const photoCam = {
    ...cam,
    fx: focus.x,
    fy: focus.y,
    x: cam.x + drift.x,
    zoom: cam.zoom + drift.zoom,
  }
  ctx.save()
  ctx.globalAlpha = level
  withCamera(ctx, photoCam, 0.6, () => ctx.drawImage(photo, 0, 0))
  // La luz del atleta: entra con su acto y se va con él.
  const keyed = (weights.athlete ?? 0) * (photo.key ? 1 : 0)
  if (keyed > 0.01) {
    ctx.globalAlpha = level * keyed
    withCamera(ctx, photoCam, 0.6, () => ctx.drawImage(photo.key, 0, 0))
  }
  ctx.restore()
  // La cuenta: baja el contraste detrás del número (un velo redondo), la foto
  // sigue a la vista en los bordes; la bruma le da profundidad.
  const count = weights.count ?? 0
  if (count > 0.01 && scene.countAct) {
    const y = scene.countAct.lineY
    const veil = ctx.createRadialGradient(CX, y, 60, CX, y, 640)
    veil.addColorStop(0, 'rgba(3, 5, 8, 0.62)')
    veil.addColorStop(0.6, 'rgba(3, 5, 8, 0.38)')
    veil.addColorStop(1, 'rgba(3, 5, 8, 0)')
    ctx.save()
    ctx.globalAlpha = level * count
    ctx.fillStyle = veil
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
    ctx.restore()
  }
  // Protección donde va el texto del atleta, y un velo parejo en el resto.
  const band = scene.athleteAct?.band
  const athlete = weights.athlete ?? 0
  ctx.save()
  ctx.globalAlpha = level
  if (band && athlete > 0) {
    const shade = ctx.createLinearGradient(0, band.top - 320, 0, band.bottom)
    shade.addColorStop(0, 'rgba(3, 5, 8, 0)')
    shade.addColorStop(0.5, 'rgba(3, 5, 8, 0.62)')
    shade.addColorStop(1, 'rgba(3, 5, 8, 0.86)')
    ctx.globalAlpha = level * athlete
    ctx.fillStyle = shade
    ctx.fillRect(0, band.top - 320, WIDTH, band.bottom - band.top + 320)
  }
  ctx.globalAlpha = level * (1 - athlete) * 0.55
  ctx.fillStyle = 'rgb(3, 5, 8)'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  ctx.restore()
}

// ---- Acto I · los escudos -------------------------------------------------------------
//
// La apertura (macro, llegada en perspectiva, carga, golpe, vitrina y portal)
// vive en cinematicIntro.js. Acá quedan la onda que comparte con el polvo y
// el puente de luz que la une con el atleta.

// La onda de los golpes de los escudos y de la cuenta: aparta el polvo del
// aire desde el protagonista, sin tocar el texto. La del cierre es de su acto
// (refracta además la bruma). Cada golpe, su fuerza: la cuenta, menos.
const SHOCKS = Object.freeze([
  ['intro', 0.6],
  ['count', 0.45],
])

function shockAt(scene, t) {
  for (const [name, weight] of SHOCKS) {
    const act = scene.timeline.acts[name]
    const focus = scene.focus[name]
    if (!act || !focus) continue
    const p = phase(t, act.impact, WAVE.span * act.tempo)
    if (p <= 0 || p >= 1) continue
    const strength = weight * scene.options.impact * scene.profile.impact
    return {
      x: focus.x,
      y: focus.y,
      radius: easeOutCubic(p) * WAVE.reach,
      fade: (1 - p) ** 1.4 * strength,
    }
  }
  return null
}

/**
 * El puente de luz entre los escudos y el atleta: cuando la cámara los
 * atraviesa y se abren, la luz que estaba detrás pasa por el hueco y baja
 * hasta la línea donde se va a posar el apellido. Llega cuando esa línea
 * (la de la firma) empieza a encenderse y le deja el lugar: es la misma luz.
 * Sin atleta no hay adónde ir y no se dibuja.
 */
function drawBridge(ctx, scene, t) {
  const act = scene.timeline.acts.intro
  const layer = scene.identity
  const arrive = layer?.plan?.find((move) => move.to === 'hero-row')
  const lineY = layer?.hero?.surnameBases?.at(-1)
  if (!arrive || !Number.isFinite(lineY)) return
  const { tempo } = act
  const exitAt = act.end - 0.65 * tempo
  const handoff = arrive.at + arrive.duration * 0.5
  if (t < exitAt || t > handoff + 0.5) return
  const birth = CURVES.reveal(phase(t, exitAt + 0.1 * tempo, 0.45 * tempo))
  const travel = CURVES.move(phase(t, exitAt + 0.3 * tempo, handoff - exitAt - 0.3 * tempo))
  const fade = smootherstep(phase(t, handoff, 0.45))
  // Con la salida por luz (elegante), el puente es la transición: más fuerte.
  const bridge = scene.direction?.intro?.exit === 'light'
  const mute = (scene.photo ? (bridge ? 0.8 : 0.35) : 1) * scene.options.impact
  const strength = (bridge ? 0.7 : 0.45) * birth * (1 - fade) * mute
  if (strength <= 0.01) return
  // Ancha como el hueco entre los escudos; al llegar, del ancho con que nace
  // la línea de la firma.
  const reach = lerp(WIDTH * (bridge ? 0.55 : 0.3), 140, travel) * birth
  K.drawFlare(ctx, CX, lerp(LOGO_Y, lineY + 10, travel), strength, reach)
}

// El apellido que se arma con motas (11/12, del video viejo): cuando la
// lámina de los escudos sube, caen motas de luz desde arriba que se juntan en
// las formas de las letras del apellido y se encienden y se apagan cuando el
// apellido sube a su lugar. `step`: grilla (px) donde se buscan los puntos de
// las letras; `spread`, de cuán lejos (en x) cae cada una; `settle`, lo que
// tardan en apagarse al llegar (s).
//
// Ronda 13 (pedido: "seguir mejorando"): con escudos, las motas NACEN en los
// escudos. Cada una es un punto de la cara que se suelta en la costura de luz
// y que no sube como polvo (`emit` falso: antes se apagaba sin verse); sale
// con su color, sube apenas (sigue el impulso de la subida) y viaja a su
// letra. El logo se convierte en el apellido: entre la salida de los escudos
// y el golpe del atleta ya no queda el cuadro vacío. `fromEmblems`: cuántas
// de las motas salen de los escudos; `lift`, cuánto suben antes de caer (px).
const NAME_DUST = Object.freeze({
  count: 260,
  fromEmblems: 380,
  lift: 150,
  step: 5,
  size: [7, 14],
  alpha: [0.55, 1],
  spread: 560,
  sway: 70,
  settle: 0.38,
  photo: 0.7,
})

/** Los puntos de las letras del apellido monumental, en el cuadro ([[x, y], …]). */
function surnameSpots(hero) {
  if (!hero?.surnameGlyphs?.length || !hero.surnameFont) return []
  const top = Math.floor(Math.min(...hero.surnameBases) - hero.surnameSize)
  const height = Math.ceil(Math.max(...hero.surnameBases) - top + hero.surnameSize * 0.1)
  const canvas = K.makeCanvas(WIDTH, height)
  const c = canvas.getContext('2d', { willReadFrequently: true })
  c.font = hero.surnameFont
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  c.fillStyle = '#fff'
  for (const glyph of hero.surnameGlyphs) c.fillText(glyph.ch, glyph.x, glyph.y - top)
  const data = c.getImageData(0, 0, WIDTH, height).data
  return sampleOpaque(data, WIDTH, height, NAME_DUST.step).map(([x, y]) => [x, y + top])
}

function buildNameDust(scene) {
  const hero = scene.identity?.hero
  const { intro, athlete } = scene.timeline.acts
  if (!athlete || !intro) return null
  const spots = surnameSpots(hero)
  if (!spots.length) return null
  const random = K.seeded(`cine:${scene.seed}:nombre`)
  const pick = ([from, to]) => from + random() * (to - from)
  // Empiezan a caer cuando la lámina ya sube; las últimas salen casi un
  // segundo antes del golpe del apellido y todas llegan con él.
  const from = intro.impact + 0.95 * intro.tempo
  const land = athlete.impact
  const last = Math.max(from + 0.2, land - 0.9 * athlete.tempo)
  const fromEmblems = emblemNameDust(scene, spots, random, pick, land)
  if (fromEmblems.length) return fromEmblems
  return Array.from({ length: NAME_DUST.count }, () => {
    const [tx, ty] = spots[Math.floor(random() * spots.length)]
    return {
      tx,
      ty,
      x0: tx + (random() - 0.5) * NAME_DUST.spread,
      y0: -80 + random() * 380,
      born: lerp(from, last, random() ** 0.8),
      arrive: land - 0.14 + random() * 0.12,
      sway: (random() - 0.5) * 2 * NAME_DUST.sway,
      size: pick(NAME_DUST.size),
      alpha: pick(NAME_DUST.alpha),
    }
  })
}

/**
 * Las motas del apellido que nacen en los escudos: puntos de la cara que se
 * sueltan sin subir como polvo, repartidos entre los dos escudos. Cada una
 * sale donde se soltó su punto, con su color, en el instante en que se suelta.
 * Vacío si no hay escudos de luz (sin logos o sin apertura): ahí caen desde
 * arriba, como antes.
 */
function emblemNameDust(scene, spots, random, pick, land) {
  const sources = (scene.introAct?.dust ?? []).map((dust) =>
    dust.filter((d) => !d.emit && Number.isFinite(d.free) && d.free < land - 0.45),
  )
  const total = sources.reduce((sum, list) => sum + list.length, 0)
  if (!total) return []
  const out = []
  for (let i = 0; i < NAME_DUST.fromEmblems; i += 1) {
    // Alternan entre escudos (en proporción a cuántos puntos tiene cada uno).
    let k = Math.floor(random() * total)
    let list = sources[0]
    for (const candidate of sources) {
      if (k < candidate.length) {
        list = candidate
        break
      }
      k -= candidate.length
    }
    const d = list[Math.floor(random() * list.length)]
    const [tx, ty] = spots[Math.floor(random() * spots.length)]
    const born = d.free
    out.push({
      tx,
      ty,
      x0: d.anchor.x + d.lx * d.anchor.scale,
      y0: d.anchor.y + d.ly * d.anchor.scale,
      born,
      arrive: land - 0.14 + random() * 0.12,
      sway: (random() - 0.5) * 2 * NAME_DUST.sway * 0.6,
      lift: NAME_DUST.lift * (0.6 + 0.8 * random()),
      size: pick(NAME_DUST.size) * 0.85,
      alpha: pick(NAME_DUST.alpha),
      color: d.color,
    })
  }
  return out
}

/**
 * Las motas que el apellido suelta al recogerse y que arman la cifra de la
 * cuenta (ver cinematicCountDust.js). Sin la recogida de la firma, sin cifra
 * o con los números que ruedan (la de 20 s ya llena ese tramo), no hay.
 */
function buildCountDust(scene) {
  const act = scene.countAct
  const span = scene.timeline.acts.count
  const gather = scene.identity?.plan?.find((move) => move.kind === 'gather')
  if (!act?.hero?.canvas || act.roll || !span || !gather) return null
  const from = surnameSpots(scene.identity.hero)
  const { hero } = act
  const { width, height } = hero.canvas
  const data = hero.canvas
    .getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, width, height).data
  const ox = CX - hero.left - hero.width / 2
  const oy = act.baseline - hero.baseline
  const to = sampleOpaque(data, width, height).map(([x, y]) => [x + ox, y + oy])
  const dust = planCountDust({
    from,
    to,
    gather,
    impact: span.impact,
    random: K.seeded(`cine:${scene.seed}:cuenta`),
  })
  return dust.length ? dust : null
}

function nameDustAt(p, d) {
  const e = smootherstep(p)
  // Las que salen de un escudo siguen subiendo un instante (el impulso de la
  // subida) y caen a su letra en un solo arco, sin quiebre.
  const arc = d.lift ? d.lift * Math.sin(Math.PI * Math.min(1, p * 1.6)) * (1 - p) : 0
  return {
    x: lerp(d.x0, d.tx, e) + d.sway * Math.sin(Math.PI * p),
    y: lerp(d.y0, d.ty, e) - arc,
  }
}

function drawNameDust(ctx, scene, t) {
  const dust = scene.nameDust
  if (!dust) return
  const mute = (scene.photo ? NAME_DUST.photo : 1) * scene.options.impact
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const d of dust) {
    if (t < d.born || t > d.arrive + NAME_DUST.settle) continue
    const span = d.arrive - d.born
    const p = clamp01((t - d.born) / span)
    const out = phase(t, d.arrive, NAME_DUST.settle)
    // Al llegar se encienden un instante y se apagan dentro de la letra.
    const alpha =
      d.alpha *
      mute *
      smootherstep(clamp01(p / 0.2)) *
      (1 - out) *
      (1 + 0.8 * Math.sin(Math.PI * out))
    if (alpha <= 0.01) continue
    const size = d.size * (1 + 0.5 * out)
    const at = nameDustAt(p, d)
    if (p < 1) {
      for (const [k, weight] of [
        [1, 0.32],
        [2, 0.14],
      ]) {
        const ghost = nameDustAt(clamp01((t - 0.03 * k - d.born) / span), d)
        ctx.globalAlpha = Math.min(1, alpha * weight)
        ctx.drawImage(scene.mote, ghost.x - size / 2, ghost.y - size / 2, size, size)
      }
    }
    ctx.globalAlpha = Math.min(1, alpha)
    ctx.drawImage(scene.mote, at.x - size / 2, at.y - size / 2, size, size)
    // Las que nacen en un escudo salen con su color y se enfrían en el viaje.
    if (d.color && p < 0.6) {
      ctx.globalAlpha = Math.min(1, alpha * (1 - p / 0.6))
      ctx.fillStyle = d.color
      ctx.fillRect(at.x - 1.5, at.y - 1.5, 3, 3)
    }
  }
  ctx.restore()
}

// ---- Acto II · el atleta -----------------------------------------------------------------
//
// Editorial, a la izquierda y en el tercio de abajo (con foto, la cara queda
// libre). El nombre aparece primero, chico, cerrando el interletrado; una
// pausa; el apellido sube desde su línea con el golpe del acto y deja un eco
// de luz que se abre (el único gesto de luz del acto). Los datos deportivos
// llegan al final, discretos. Sale hacia arriba: una línea de luz
// se lo come y queda encendida para la cuenta.
// (Se probaron también el apellido centrado encendido por una franja de luz
// y el cruce nombre/apellido desde los costados: el editorial pesa más, deja
// ver la foto y conecta con la cuenta por la línea.)
const NAME_X = 96

function splitName(name) {
  const lines = nameLines(String(name ?? '').trim())
  return lines.length > 1 ? [lines[0], lines[1]] : ['', lines[0] ?? '']
}

function buildAthleteAct(scene, measure, athlete) {
  const [first, last] = splitName(athlete)
  if (!last) return null
  const { display, body } = scene.fonts
  measure.font = `600 330px ${display}`
  const size = Math.max(
    96,
    Math.min(330, Math.floor((330 * 888) / measure.measureText(last).width)),
  )
  const surname = textLayer(last, { family: display, weight: 600, size })
  measure.font = `500 60px ${display}`
  const firstSize = first
    ? Math.min(60, Math.floor((60 * 860) / K.trackedWidth(measure, first, 16)))
    : 0
  const sports = scene.options.show.sportsData ? sportsLines(scene.texts) : []
  const base = sports.length ? 1420 : 1480
  const top = base - size * 0.78 - (first ? firstSize + 40 : 0)
  const band = { top, bottom: base + 40 + sports.length * 50 }
  // La salida: todo el bloque sube y se lo come una línea de luz, la misma
  // por la que entra la cuenta (su acto la toma encendida en su comienzo).
  const act = scene.timeline.acts.athlete
  const span = 0.6 * act.tempo
  const exit = { y: Math.min(1000, Math.round(top - 50)), start: act.end - span, duration: span }
  scene.focus.athlete = { fx: NAME_X + Math.min(surname.width, 888) / 2, fy: base - size * 0.4 }
  return {
    first,
    firstSize,
    firstBase: base - size * 0.78 - 40,
    surname,
    sports,
    base,
    band,
    exit,
    body,
    display,
  }
}

/** Las líneas de los datos deportivos: la categoría y el turno. */
// En el modo estético, solo la división y la categoría (la identidad
// deportiva). El día, el horario, la tanda y la plataforma son datos de la
// credencial: en el afiche ensuciaban la composición (decisión del 09/12). El
// modo Informativo los sigue mostrando.
function sportsLines(texts) {
  const cls = K.classText(texts.cls ?? {})
  return cls ? [cls] : []
}

function drawAthlete(ctx, scene, t) {
  const act = scene.timeline.acts.athlete
  const piece = scene.athleteAct
  if (!act || !piece || t < act.start - 0.6 || t > act.end + 0.5) return
  const { impact, tempo } = act
  const { base, surname } = piece
  drawExitLine(ctx, scene, piece, t)
  const out = easeInCubic(phase(t, piece.exit.start, piece.exit.duration))
  if (out >= 1) return
  ctx.save()
  if (out > 0) {
    ctx.beginPath()
    ctx.rect(0, piece.exit.y, WIDTH, HEIGHT - piece.exit.y)
    ctx.clip()
    ctx.translate(0, -out * (piece.band.bottom + 80 - piece.exit.y))
  }

  // El nombre: aparece mientras los escudos se van y se asienta cerrando el
  // interletrado. Después, la pausa.
  if (piece.first && !scene.identity) {
    const lead = Math.min(0.9 * tempo, (impact - act.start) * 0.8)
    const p = phase(t, act.start, lead)
    const e = easeOutExpo(p)
    ctx.save()
    ctx.globalAlpha *= easeOutCubic(clamp01(p * 1.4))
    ctx.font = `500 ${piece.firstSize}px ${piece.display}`
    ctx.fillStyle = ICE
    ctx.globalAlpha *= 0.92
    ctx.textAlign = 'left'
    K.tracked(ctx, piece.first, NAME_X - 24 * (1 - e), piece.firstBase, 16 + 34 * (1 - e))
    ctx.restore()
  }

  // El apellido sube desde su línea con el golpe (la máscara es la línea de base).
  const rise = easeOutExpo(phase(t, impact - 0.08 * tempo, 0.6 * tempo))
  if (rise > 0 && !scene.identity) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, base - surname.size * 1.06, WIDTH, surname.size * 1.2)
    ctx.clip()
    drawTextLayer(ctx, surname, NAME_X, base + (1 - rise) * surname.size * 0.95, {
      align: 'left',
      alpha: clamp01(rise * 1.6),
      blur: (1 - rise) * 0.5 * scene.profile.blur,
    })
    ctx.restore()
  }

  // El eco del golpe: una copia desenfocada que se abre y se apaga.
  const echo = phase(t, impact, 0.8)
  if (!scene.identity && echo > 0 && echo < 1) {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const grow = 1 + 0.2 * easeOutCubic(echo)
    ctx.translate(NAME_X + surname.width / 2, base - surname.size * 0.36)
    ctx.scale(grow, grow)
    drawTextLayer(ctx, surname, 0, surname.size * 0.36, {
      alpha: 0.32 * (1 - echo) ** 1.6 * scene.options.impact,
      blur: 1,
    })
    ctx.restore()
  }

  // Los datos deportivos, cuando el apellido ya se asentó. Con la firma
  // persistente van debajo de su apellido (que puede ocupar dos renglones) y
  // se apagan cuando el apellido se recoge, para no quedar sueltos.
  if (piece.sports.length) {
    const p = phase(t, impact + 0.75 * tempo, tempo)
    const gather = scene.identity?.plan?.find((move) => move.kind === 'gather')
    const gone = gather ? easeInCubic(phase(t, gather.at - 0.1, gather.duration)) : 0
    if (p > 0 && gone < 1) {
      const top = scene.identity?.hero?.surnameBase ?? base
      ctx.save()
      ctx.globalAlpha *= easeOutCubic(p) * (1 - gone)
      const centered = scene.identity?.hero?.align === 'center'
      ctx.textAlign = 'left'
      piece.sports.forEach((line, index) => {
        // (11/12: de 34 a 44 px; a 34 la división y la categoría casi no se leían.)
        ctx.font = `${index ? 500 : 600} ${index ? 30 : 44}px ${index ? piece.body : piece.display}`
        ctx.fillStyle = index ? 'rgba(214, 230, 244, 0.72)' : rgbaOf(scene.material.accent)
        const y = top + 74 + index * 50 + 12 * (1 - easeOutCubic(p))
        const spacing = (index ? 3 : 9) + 10 * (1 - easeOutCubic(p))
        if (centered) K.trackedCenter(ctx, line, CX, y, spacing)
        else K.tracked(ctx, line, NAME_X, y, spacing)
      })
      ctx.restore()
    }
  }
  ctx.restore()
}

/**
 * La línea de la salida: nace en el centro un poco antes, se abre a lo ancho
 * mientras el bloque sube y queda encendida al empezar el acto siguiente
 * (la cuenta la toma desde ahí; si no hay cuenta, se apaga sola).
 */
function drawExitLine(ctx, scene, piece, t) {
  const { y, start, duration } = piece.exit
  const open = easeOutCubic(phase(t, start - 0.2, duration * 0.7))
  if (open <= 0) return
  // El relevo: encendida en el comienzo del acto siguiente, se apaga en 0,15 s
  // mientras el que entra enciende la suya encima (sin acto siguiente, en 0,5).
  const off = phase(t, start + duration, scene.timeline.acts.count ? 0.15 : 0.5)
  if (off >= 1) return
  drawCutLine(ctx, y, WIDTH * 0.42 * open, 1 - off)
}

// ---- Escena -------------------------------------------------------------------------------

export { cinematicTimeline }

export async function prepareDesignScene(data, { duration }) {
  const common = await prepareCommon(data, { duration, portrait: false })
  const options = cinematicOptions(data)
  const profile = CINEMATIC_PROFILES[storyIntensity(data.intensity)]
  const light = LIGHTS[storyStyle(data.style)] ?? LIGHTS.atlantico
  const { texts } = common
  const timeline = cinematicTimeline(duration, {
    athlete: options.show.athlete && Boolean(texts.athlete),
    count: options.show.countdown && Boolean(texts.countdown),
    markers: options.markers,
  })
  const stageSize = Math.round(lerp(0.26, 0.345, options.logoPresence) * WIDTH)
  const marks = []
  if (common.logo) marks.push({ image: common.logo, square: true })
  if (common.eventLogo) marks.push({ image: common.eventLogo, square: false })
  const logos = marks.map((mark) => buildLogo(mark.image, stageSize, mark))
  const seed = `cine:${common.seed}`
  const scene = {
    ...common,
    options,
    profile,
    // Cómo se mueve (perfil) y con qué materiales se ve (estilo).
    direction: directionOf(profile.id),
    material: materialOf(storyStyle(data.style)),
    timeline,
    base: buildBase(K.seeded('cine:fondo'), light),
    vignette: buildVignette(),
    beam: buildBeam(light),
    rays: [buildRays(light.cold, 'cine:rayos:a'), buildRays(light.cold, 'cine:rayos:b')],
    glow: buildGlow(light),
    streak: buildStreak(light),
    fog: [buildFog(K.seeded(`${seed}:bruma`), light), buildFog(K.seeded(`${seed}:bruma:2`), light)],
    satin: common.photo ? null : buildSatin(light),
    mote: buildMote(light),
    bokeh: buildBokeh(light),
    dust: buildDust(K.seeded(`${seed}:polvo`), options.atmosphere),
    embers: buildEmbers(
      K.seeded(`${seed}:chispas`),
      options.atmosphere,
      directionOf(profile.id).particles.embers,
    ),
    emberBase: Math.round(EMBERS.count * options.atmosphere),
    goldMote: buildMote({ cold: materialOf(storyStyle(data.style)).ember }),
    logos,
    photo: common.photo
      ? buildPhoto(common.photo, materialOf(storyStyle(data.style)), directionOf(profile.id))
      : null,
    // Dónde mira la cámara y dónde suelta la luz cada golpe.
    focus: {
      intro: { fx: CX, fy: LOGO_Y, x: CX, y: LOGO_Y },
      athlete: { fx: CX, fy: 1150 },
      count: { fx: CX, fy: 960 },
      finale: { fx: CX, fy: 1080 },
    },
    // Para el encoder: un cuadro clave en cada golpe (el del cierre es el
    // drop) y en el pico de cada pase de cámara, donde el cuadro entero cambia.
    script: {
      hits: [...timeline.impacts, ...cameraPassTimes(timeline)],
      drop: timeline.climax,
    },
  }
  scene.stage = logoStage(scene)
  scene.introAct = buildIntroAct(scene, marks)
  const measure = K.makeCanvas(8, 8).getContext('2d')
  scene.athleteAct = timeline.acts.athlete ? buildAthleteAct(scene, measure, texts.athlete) : null
  // La firma del atleta: el nombre completo, legible en todos los cuadros, que
  // muta entre firma y protagonista. El cierre arma su afiche debajo de ella.
  scene.identity = buildAthleteIdentity(scene, measure)
  scene.nameDust = buildNameDust(scene)
  scene.signatureBand = scene.identity?.band ?? null
  scene.countAct = timeline.acts.count ? buildCountAct(scene, measure) : null
  scene.countDust = buildCountDust(scene)
  scene.finaleAct = buildFinaleAct(scene, measure)
  // El bloom sale donde está el protagonista de cada golpe.
  for (const name of Object.keys(scene.focus)) {
    const focus = scene.focus[name]
    focus.x = focus.x ?? focus.fx
    focus.y = focus.y ?? focus.fy
  }
  scene.render = (ctx, t) => drawFrame(ctx, scene, t)
  return scene
}

function drawFrame(ctx, scene, t) {
  // El carácter de las partículas en este cuadro (lo leen el polvo y las chispas).
  scene.vigor = vigorAt(scene, t)
  const weights = actWeights(scene.timeline, t)
  scene.posterCalm = weights.finale ?? 0
  const rig = blendRig(scene, t, weights)
  const hit = impactsAt(scene, t)
  const cam = cameraAt(scene, t, weights, hit)
  // Los pases y las sacudidas mueven el mundo entero: se compone aparte y se
  // pasa al cuadro con el movimiento. Fuera de ellos se dibuja directo.
  const move = cameraMoveAt(scene, t)
  if (move.active) {
    scene.cameraBuffer ??= K.makeCanvas(WIDTH, HEIGHT)
    const world = scene.cameraBuffer.getContext('2d')
    drawWorld(world, scene, t, { weights, rig, hit, cam })
    drawCameraMove(ctx, scene.cameraBuffer, move)
  } else {
    drawWorld(ctx, scene, t, { weights, rig, hit, cam })
  }
  ctx.save()
  // La firma va encima del bloom, la bruma, las motas y los pases de cámara
  // (nunca la tapan ni la desenfocan) y se mueve poco con la cámara.
  withCamera(ctx, cam, 0.35, () => {
    drawBridge(ctx, scene, t)
    drawNameDust(ctx, scene, t)
    drawAthleteIdentity(ctx, scene, t)
  })
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.drawImage(scene.vignette, 0, 0)
  ctx.restore()
}

/** El mundo: todo menos la firma y la viñeta. */
function drawWorld(ctx, scene, t, { weights, rig, hit, cam }) {
  const light = clamp01(rig.ambient * (1 - hit.dim))
  const atmosphere = scene.options.atmosphere
  const air = airClock(scene, t)
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
  ctx.drawImage(scene.base, 0, 0)
  drawPhoto(ctx, scene, t, weights, cam, hit)
  withCamera(ctx, cam, 0.3, () => {
    drawRoom(ctx, scene, rig, light)
    drawFog(ctx, scene, air, 0, rig.fog * atmosphere * (0.35 + light) * 0.55)
  })
  drawSatin(ctx, scene, cam, weights, air, light)
  // Los rayos se mecen con el reloj del aire: frenan con el polvo y terminan
  // igual en 15 y 20 s (la imagen fija es el último cuadro de los dos).
  withCamera(ctx, cam, 0.5, () => drawBeams(ctx, scene, rig, light * (1 - hit.dim), air))
  const shock = scene.finaleAct?.shockAt?.(t) ?? shockAt(scene, t)
  const opening = introAirAt(scene, t)
  withCamera(ctx, cam, DUST.far.depth, () =>
    drawDust(ctx, scene, air, 'far', light, shock, opening),
  )
  withCamera(ctx, cam, 1, () => {
    drawIntroAct(ctx, scene, t)
    drawAthlete(ctx, scene, t)
    drawCountAct(ctx, scene, t)
    drawCountDust(
      ctx,
      scene.countDust,
      scene.mote,
      t,
      (scene.photo ? COUNT_DUST.photo : 1) * scene.options.impact,
    )
    drawFinaleAct(ctx, scene, t)
  })
  withCamera(ctx, cam, 1.25, () => {
    drawFog(ctx, scene, air, 1, rig.fog * atmosphere * (0.2 + light) * 0.22)
    drawDust(ctx, scene, air, 'mid', light, shock, opening)
  })
  // Cuánto corre el aire en este momento (frena a 0 antes del último cuadro).
  const motion = clamp01((air - airClock(scene, t - 0.02)) / 0.02)
  withCamera(ctx, cam, EMBERS.depth, () =>
    drawEmbers(ctx, scene, air, light, shock, opening, motion),
  )
  withCamera(ctx, cam, DUST.near.depth, () =>
    drawDust(ctx, scene, air, 'near', light, shock, opening),
  )
  withCamera(ctx, cam, 1, () => drawBloom(ctx, scene, hit))
  ctx.restore()
}
