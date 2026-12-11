import { storyKit as K } from '../storyCardService.js'
import { smootherstep } from './cinematicMotion.js'

/**
 * Los pases de cámara de la gala estética: lo que mueve el cuadro entero.
 *
 * El motor compone el mundo (fondo, foto, luz, polvo y los actos) y acá se
 * lo mueve como una cámara de verdad, encima de lo que ya hace cada acto:
 *
 *   · Pase entre actos. La cámara acelera hacia adentro del acto que se va
 *     (un zoom que empuja) y aterriza frenando en el que llega, con
 *     desenfoque de movimiento en el pico. El centro viaja del protagonista
 *     que sale al que entra: atravesar los escudos, subir con la línea del
 *     atleta, caer en el cierre.
 *   · Sacudida en los golpes fuertes (la cuenta y el título): dos o tres
 *     oscilaciones que se apagan; el cuadro crece apenas para que nunca se
 *     vea el borde.
 *   · Destello en el corte: la exposición sube unos cuadros en el pico del
 *     pase, donde el desenfoque es mayor.
 *
 * La firma del atleta y la viñeta no pasan por acá (van encima): el nombre se
 * lee nítido en todos los cuadros, como un rótulo de transmisión.
 *
 * Todo escala con el perfil (elegante · cinematográfico · intenso) y con el
 * tempo de cada acto. Fuera de los pases y de los golpes no hay movimiento
 * (`active` falso): el tramo quieto del final y la imagen fija no cambian.
 * Determinista: solo depende del tiempo.
 */

const { WIDTH, HEIGHT, CX, ICE } = K
const { clamp01, lerp, phase } = K

// Cada pase lleva el nombre del acto que entra.
//   zoom: cuánto empuja la cámara en el pico (1 + zoom)
//   delay: cuánto después del cruce está el pico (a tempo 1), para que lo
//   primero del acto que entra llegue mientras la cámara aterriza y no
//   después, sobre un cuadro ya quieto
//   lead: cuánto antes del pico empieza a acelerar · land: lo que tarda en
//   aterrizar · flash: el destello del corte
const PASSES = Object.freeze({
  // Los escudos suben y salen por arriba; la cámara empuja apenas detrás de
  // ellos (con un empujón grande se iban de cuadro antes de leerse la subida).
  athlete: Object.freeze({ zoom: 0.24, delay: 0, lead: 0.36, land: 0.55, flash: 0.12 }),
  // El bloque del atleta se va por la línea de luz y FALTAN nace de ella.
  count: Object.freeze({ zoom: 0.4, delay: 0.1, lead: 0.4, land: 0.55, flash: 0.14 }),
  // El número se pliega en la raya y la cámara cae en COMPITO EN…
  finale: Object.freeze({ zoom: 0.5, delay: 0.16, lead: 0.4, land: 0.65, flash: 0.18 }),
})

// Las sacudidas: amplitud en px y cuánto tardan en apagarse (s).
const SHAKES = Object.freeze({
  count: Object.freeze({ amp: 9, decay: 0.22, freq: 21 }),
  finale: Object.freeze({ amp: 14, decay: 0.3, freq: 18 }),
})

// Desenfoque de movimiento: fracción del cambio de escala de un cuadro (a
// 30 fps) que se arrastra, y su tope. Con más de eso la imagen se vuelve gris.
const SHUTTER = 0.9 / 30
const MAX_SMEAR = 0.11
// Cuántos px recorre el borde del cuadro entre una copia y la siguiente.
const SMEAR_STEP = 12
const MAX_COPIES = 8

/** Los segundos de los picos de los pases (para los cuadros clave del codificador). */
export function cameraPassTimes(timeline) {
  return timeline.order.map((name) => passOf({ timeline }, name)?.at).filter(Number.isFinite)
}

/** El tramo del pase que entra en `name`, o null si no hay pase. */
function passOf(scene, name) {
  const spec = PASSES[name]
  const act = scene.timeline.acts[name]
  if (!spec || !act || act.start <= 0) return null
  const tempo = act.tempo ?? 1
  return {
    at: act.start + spec.delay * tempo,
    lead: spec.lead * tempo,
    land: spec.land * tempo,
    zoom: spec.zoom,
    flash: spec.flash,
  }
}

/**
 * Cuánto empuja la cámara (0 a 1): acelera hacia el cruce (cúbica de entrada,
 * arranca sin salto) y frena al aterrizar (cúbica de salida, termina quieta).
 */
function pushOf(pass, t) {
  if (t <= pass.at - pass.lead || t >= pass.at + pass.land) return 0
  if (t < pass.at) return phase(t, pass.at - pass.lead, pass.lead) ** 3
  return (1 - phase(t, pass.at, pass.land)) ** 3
}

function focusOf(scene, name) {
  const focus = scene.focus?.[name]
  return { x: focus?.x ?? focus?.fx ?? CX, y: focus?.y ?? focus?.fy ?? HEIGHT / 2 }
}

/** El acto anterior a `name` en el guion. */
function previousOf(scene, name) {
  const order = scene.timeline.order
  return order[order.indexOf(name) - 1] ?? null
}

function shakeOf(scene, t, strength) {
  let x = 0
  let y = 0
  let amount = 0
  for (const [name, spec] of Object.entries(SHAKES)) {
    const act = scene.timeline.acts[name]
    if (!act) continue
    const since = t - act.impact
    if (since < 0 || since > spec.decay * 5) continue
    // Sube en dos cuadros (sin salto) y se apaga en exponencial.
    const envelope = smootherstep(since / 0.06) * Math.exp(-since / spec.decay)
    const a = spec.amp * envelope * strength
    const w = spec.freq * Math.PI * 2
    x += a * Math.sin(w * since + 0.7)
    y += a * 0.8 * Math.sin(w * 1.31 * since + 2.1)
    amount = Math.max(amount, a)
  }
  return { x, y, amount }
}

/**
 * El movimiento del cuadro en `t`:
 * { active, scale, cx, cy, dx, dy, smear, flash }.
 * `smear` es el arrastre de escala (desenfoque radial) y `flash` la
 * exposición extra del corte, de 0 a ~0,15.
 */
export function cameraMoveAt(scene, t) {
  const profile = scene.profile ?? {}
  const impact = Number.isFinite(scene.options?.impact) ? scene.options.impact : 1
  const camera = (profile.camera ?? 1) * impact
  const blur = profile.blur ?? 1
  const bloom = profile.bloom ?? 1
  // El tramo quieto del final no se mueve nunca.
  const still = (scene.timeline.acts.finale?.end ?? scene.end ?? Infinity) - 0.6
  const calm = t >= still ? 0 : 1

  let scale = 1
  let cx = CX
  let cy = HEIGHT / 2
  let smear = 0
  let flash = 0
  for (const name of scene.timeline.order) {
    const pass = passOf(scene, name)
    if (!pass) continue
    const push = pushOf(pass, t)
    if (push <= 0) continue
    // El zoom de los perfiles suaves baja menos que el de los fuertes: un
    // pase elegante sigue siendo un pase.
    const zoom = pass.zoom * Math.min(1.35, 0.55 + 0.45 * camera)
    // El centro viaja del protagonista que sale al que entra.
    const from = focusOf(scene, previousOf(scene, name) ?? name)
    const to = focusOf(scene, name)
    const travel = smootherstep(phase(t, pass.at - pass.lead, pass.lead + pass.land))
    scale = 1 + zoom * push
    cx = lerp(from.x, to.x, travel)
    cy = lerp(from.y, to.y, travel)
    // Velocidad del empuje (derivada numérica de la misma curva).
    const dt = 1 / 120
    const speed = Math.abs(pushOf(pass, t + dt) - pushOf(pass, t - dt)) / (2 * dt)
    smear = Math.min(MAX_SMEAR, zoom * speed * SHUTTER * blur)
    // El destello vive en el pico: unos cuadros a cada lado del cruce.
    flash = pass.flash * bloom * Math.exp(-Math.abs(t - pass.at) / 0.06) * impact
  }

  const shake = shakeOf(scene, t, Math.min(1.6, camera))
  // Lo justo para que la sacudida no muestre el borde.
  const margin = (2.2 * shake.amount) / WIDTH
  scale = Math.max(scale, 1 + margin)

  const active = calm > 0 && (scale > 1.0005 || smear > 0.0005 || flash > 0.002)
  return {
    active,
    scale,
    cx,
    cy,
    dx: shake.x,
    dy: shake.y,
    smear: active ? smear : 0,
    flash: active ? clamp01(flash) : 0,
  }
}

/**
 * Pasa `source` (el mundo ya compuesto, del tamaño del cuadro) a `ctx` con el
 * movimiento: escala alrededor de (cx, cy), desplazamiento y, si hay
 * arrastre, copias a escalas crecientes promediadas (desenfoque radial
 * hacia afuera, que es hacia donde va la cámara). Ninguna copia queda por
 * debajo de 1: el borde del cuadro nunca se ve.
 */
export function drawCameraMove(ctx, source, move) {
  const { scale, cx, cy, dx, dy, smear, flash } = move
  const reach = smear * Math.hypot(WIDTH, HEIGHT) * 0.5
  const copies = smear > 0 ? Math.min(MAX_COPIES, Math.max(2, Math.ceil(reach / SMEAR_STEP))) : 1
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  for (let i = 0; i < copies; i += 1) {
    // Centradas en la escala del cuadro: la mitad detrás, la mitad delante.
    const offset = copies === 1 ? 0 : i / (copies - 1) - 0.5
    const s = Math.max(1, scale * (1 + smear * offset))
    // Promedio parejo acumulado: la copia i pesa 1/(i+1).
    ctx.globalAlpha = 1 / (i + 1)
    ctx.setTransform(s, 0, 0, s, cx + dx - cx * s, cy + dy - cy * s)
    ctx.drawImage(source, 0, 0)
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (flash > 0) {
    // Luz que sale de donde mira la cámara y se abre hasta los bordes (un
    // relleno parejo se leía como un velo gris, no como un golpe de luz).
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, HEIGHT * 0.62)
    glow.addColorStop(0, ICE)
    glow.addColorStop(0.35, 'rgba(190, 220, 246, 0.45)')
    glow.addColorStop(1, 'rgba(190, 220, 246, 0)')
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = flash
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
  }
  ctx.restore()
}

// Para los tests: los pases y las sacudidas tal como los usa el motor.
export const CAMERA_PASSES = PASSES
export const CAMERA_SHAKES = SHAKES
