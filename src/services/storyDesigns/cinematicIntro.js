import { storyKit as K } from '../storyCardService.js'
import { CURVES, cubicBezier, smootherstep, speedOf } from './cinematicMotion.js'
import { drawContained } from './common.js'
import {
  buildEmblemDust,
  DISSOLVE_SPAN,
  drawEmblemDust,
  heroFaceAt,
  sampleEmblem,
} from './cinematicEmblemDust.js'

/**
 * Acto I · la co-marca — la apertura con los dos escudos.
 *
 * Una sola toma, sin cortes (11/12: vuelve a la coreografía del video viejo
 * que el usuario prefería, mejorada; reemplaza la ranura y el giro de
 * medalla, que se leían como un efecto encima de los logos):
 *   1. Solo. El escudo del torneo, solo y en el centro, ya se ve en el primer
 *      cuadro (la miniatura de WhatsApp lo muestra) y entra en foco. Un aro
 *      fino se dibuja a su alrededor con un cometa de luz en la punta y un
 *      remolino de partículas gira en un disco inclinado.
 *   2. Golpe. Una onda expansiva sale del escudo, el destello horizontal lo
 *      cruza y las partículas salen despedidas.
 *   3. Co-marca. El escudo del torneo se corre a su lugar y el de PLU sale
 *      de atrás suyo hacia el otro lado; el segundo aro se dibuja al revés,
 *      nace el filete del medio y aparece el rótulo POWERLIFTING UNITED ·
 *      ARGENTINA. Un reflejo los cruza.
 *   4. Subida. La lámina entera (escudos, aros, filete y rótulo) sube y sale
 *      por arriba: es la transición al atleta.
 *
 * La cara de cada escudo es el archivo original; el titanio está solo en el
 * canto y el filo. Todo es función del tiempo y de semillas fijas: ningún
 * estado depende del cuadro anterior, así que el preview y el video son iguales.
 */

const { WIDTH, CX } = K
const { clamp01, lerp, phase, easeOutCubic } = K

export const LOGO_Y = 900
// El de Pitbull es casi blanco y pesa más a la vista que el de PLU: un poco
// más chico los equilibra sin tocar sus colores.
const BRIGHT_MARK = 0.93

// La onda de los golpes (alcance en px y duración en s a tempo 1). La usan el
// polvo del motor y las partículas de acá: tienen que coincidir.
export const WAVE = Object.freeze({ reach: 1300, span: 1.3 })

// Resolución de trabajo de cada escudo: la de su archivo (el portal y el pase
// de cámara lo agrandan casi al doble), hasta un tope. El de Pitbull es chico y
// queda casi a 1×: no se inventa detalle que no tiene.
const MAX_RES = 2.6
// Distancia focal (px): con 14° el borde lejano se achica ~3 %.
const FOCAL = 1500
const STRIPS = 32
// Cuánto más grande que el escudo es el lienzo de la perspectiva.
const PROJ_ROOM = 1.18
// Por debajo de este giro (rad) la perspectiva es menor que un píxel: alcanza
// con el ancho (y el cambio de un camino al otro no se ve).
const FLAT = 0.003
// El canto: cuántas capas y qué espesor (en lados del escudo).
// (10/12: el canto era de 4 capas al 7 %: de canto se leían 4 monedas
// apiladas. Ahora es continuo, una capa por píxel visible, más fino y con un
// labio de luz en el borde que se acerca.)
const EDGE_STEPS = 28
const EDGE_DEPTH = 0.05
const EDGE_LIP = 0.55
// La luz de la pieza cruza siempre en la misma diagonal.
const LIGHT_DIR = Object.freeze([1 / Math.hypot(1, 0.45), 0.45 / Math.hypot(1, 0.45)])
// Las llegadas: arrancan desde quietas (sin salto de velocidad en el primer
// cuadro) y frenan largo.
const ARRIVE = cubicBezier(0.3, 0, 0.15, 1)

// El escudo del torneo solo: cuánto más grande que en la lámina, en qué
// fracción del tramo hasta el golpe termina de entrar en foco y con qué alfa
// arranca (el primer cuadro ya lo muestra).
const HERO = Object.freeze({ scale: 1.16, appear: 0.55, first: 0.4 })
// La separación después del golpe (s, a tempo 1): cuánto tarda, cuánto
// después sale PLU y desde qué tamaño (sale de atrás, más chico).
const SPLIT = Object.freeze({ duration: 0.55, delay: 0.03, from: 0.74 })
// La vitrina antes de subir (s desde el golpe, a tempo 1).
const HOLD = 0.85
// Los aros finos de cada escudo (radio en lados del escudo). El del torneo se
// dibuja antes del golpe (fracciones del tramo); el de PLU, después (s).
const HALO_RING = Object.freeze({
  radius: 0.6,
  trace: [0.1, 0.62],
  late: [0.12, 0.5],
  width: 1.6,
  alpha: 0.5,
  tail: 0.55,
})
// La onda del golpe: cuánto tarda, hasta dónde llega (anchos de cuadro) y el
// retraso del segundo aro.
const SHOCK = Object.freeze({ span: 0.95, reach: 0.95, echo: 0.09, alpha: 0.75 })
// El rótulo bajo la lámina: cuándo aparece (s desde el golpe) y su aire.
const CAPTION = Object.freeze({ at: 0.32, span: 0.42, gap: 56, height: 110 })

// La subida: arranca sin tirón y sale de cuadro acelerando (no frena: se va).
const RISE = cubicBezier(0.5, 0, 0.85, 0.45)
// Cuánto se acercan entre sí y cuánto se alejan mientras suben, y cuánto
// después sale el segundo (s, a tempo 1).
const LIFT = Object.freeze({ gather: 0.18, recede: 0.14, stagger: 0.06 })

// La salida por profundidad (11/12): la cámara avanza por el hueco entre los
// dos escudos. Cada uno se abre hacia su costado, crece (pasa cerca de la
// lente) y gira hacia afuera; acelera hasta salir de cuadro entero, nítido.
const PART = cubicBezier(0.55, 0, 0.75, 0.62)
// La salida por luz (elegante): un reflejo largo los cruza, la luz los funde
// y un puente de luz horizontal nace entre los dos y baja al atleta.
const FUSE = cubicBezier(0.4, 0, 0.6, 1)

// El bisel (11/12, la apertura): un aro de reloj con su graduación, enorme y
// nítido (vectorial: no agranda ningún archivo), inclinado en el espacio, que
// gira, se endereza y se cierra sobre el escudo del torneo hasta volverse su
// aro en el golpe. Un brillo recorre las marcas.
//   radius: de dónde arranca (fracción del ancho) · tilt: inclinación inicial
//   ticks: marcas (cada `major`, una larga) · spin: cuánto gira hasta el golpe
const BEZEL = Object.freeze({
  radius: 0.47,
  tilt: 1.08,
  ticks: 120,
  major: 10,
  spin: 1.1,
  long: 44,
  short: 18,
  first: 0.85,
  fade: 0.5,
})
// Los caminos propios de cada escudo después del golpe: el del torneo baja en
// arco hacia su lugar y el de PLU sube por arriba, girando desde el canto.
const UNFOLD = 0.95

// Ya asentados: la luz rasante da una vuelta entera al filo (un anillo de luz
// que lo recorre) y los escudos flotan apenas, cada uno con su ritmo.
const SHOWCASE = Object.freeze({ ring: Math.PI * 2, rim: 0.45, float: 7, rate: 1.7 })
// Las partículas que orbitan cada escudo. Nacen cuando la cámara ya se abrió
// (en el macro serían manchas sobre el escudo) y llegan desde `spread` veces
// su órbita, en espiral; `turbulence` ondula el radio mientras llegan y en el
// estallido, y `burst` es cuánto más lejos las despide la onda.
// (10/12: de una nube de 56 a pocas motas finas y lentas; con más, competían
// con los escudos justo cuando tienen que ser los protagonistas.)
// (11/12: el remolino del video viejo: un disco inclinado y más denso, que
// después del golpe se calma casi del todo.)
const ORBIT = Object.freeze({
  count: 44,
  radius: [0.66, 1.12],
  speed: [0.55, 1.05],
  size: [9, 20],
  alpha: [0.6, 1],
  tilt: [0.14, 0.26],
  roll: 0.12,
  birth: [0.12, 0.4],
  spread: 2.6,
  spiral: 1.6,
  turbulence: 0.16,
  burst: 0.5,
})
// La estela de cada partícula del remolino: cuántas muestras hacia atrás,
// cada cuánto (s) y su ancho y brillo relativos a la mota.
const ORBIT_TRAIL = Object.freeze({ steps: 7, dt: 0.022, width: 0.16, alpha: 0.55 })
// El golpe en la luz: cuánto más se encienden el filo y el halo (elegido en
// el laboratorio de la apertura, 09/12: con 1 el golpe no se leía).
const FLARE = 1.35
// Chispas por escudo en el golpe.
const SPARKS = 2

// La lámina de co-marca: en la apertura los escudos van al 90 % de su tamaño
// con aire entre ellos y un filete vertical de luz en el medio. `lockup` no
// toca las escalas de `marks`, que el afiche del cierre también usa.
// (11/12, "Signature": de 0,9 a 1, ~37 % del ancho útil cada uno: los dos
// emblemas se aprecian enteros.)
const LOCKUP = Object.freeze({ scale: 1, gap: 0.15 })
// El filete: alto en lados del escudo, cuándo nace (s desde el golpe) y
// cuánto tarda en abrirse.
const DIVIDER = Object.freeze({ height: 0.64, start: 0.28, span: 0.4 })

/** Dónde van los escudos: en la misma altura, con aire y un filete en el medio. */
export function logoStage(scene) {
  const size = Math.round(lerp(0.26, 0.345, scene.options.logoPresence) * WIDTH)
  const gap = Math.round(WIDTH * LOCKUP.gap)
  if (scene.logos.length < 2)
    return { size, lockup: LOCKUP.scale, marks: [{ x: CX, y: LOGO_Y, scale: 1.15 }] }
  const offset = (size * LOCKUP.scale + gap) / 2
  return {
    size,
    lockup: LOCKUP.scale,
    marks: [
      { x: CX - offset, y: LOGO_Y, scale: 1 },
      { x: CX + offset, y: LOGO_Y, scale: BRIGHT_MARK },
    ],
  }
}

// ---- Materiales (una vez por escena) --------------------------------------------------

/** Un lienzo que se lee en CPU: así el resultado es el mismo en cualquier corrida. */
function readable(size) {
  const canvas = K.makeCanvas(size, size)
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) }
}

/** Copia a un lienzo común (1:1, sin reescalar) para dibujarlo rápido cada cuadro. */
function settled(canvas) {
  const copy = K.makeCanvas(canvas.width, canvas.height)
  copy.getContext('2d').drawImage(canvas, 0, 0)
  return copy
}

/** Desenfoque de caja separable sobre un canal (determinista: es aritmética). */
function boxBlur(values, w, h, radius) {
  const out = new Float32Array(values.length)
  const tmp = new Float32Array(values.length)
  const span = radius * 2 + 1
  for (let y = 0; y < h; y += 1) {
    let sum = 0
    for (let x = -radius; x <= radius; x += 1)
      sum += values[y * w + Math.min(w - 1, Math.max(0, x))]
    for (let x = 0; x < w; x += 1) {
      tmp[y * w + x] = sum / span
      const add = Math.min(w - 1, x + radius + 1)
      const drop = Math.max(0, x - radius)
      sum += values[y * w + add] - values[y * w + drop]
    }
  }
  for (let x = 0; x < w; x += 1) {
    let sum = 0
    for (let y = -radius; y <= radius; y += 1) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / span
      const add = Math.min(h - 1, y + radius + 1)
      const drop = Math.max(0, y - radius)
      sum += tmp[add * w + x] - tmp[drop * w + x]
    }
  }
  return out
}

/**
 * Los materiales de un escudo para la apertura: la cara al doble de resolución
 * (del archivo original), el filo (el borde de la silueta, para la luz
 * rasante), el canto de titanio y unos puntos del filo para las chispas.
 */
function buildEmblem(logo, source, mark, index, random) {
  const natural = Math.max(
    source.image.naturalWidth || source.image.width || 0,
    source.image.naturalHeight || source.image.height || 0,
  )
  const n = Math.round(logo.side * Math.min(MAX_RES, Math.max(1, natural / logo.size)))
  const res = n / logo.side
  const pad = ((logo.side - logo.size) / 2) * res
  const face = readable(n)
  face.ctx.imageSmoothingQuality = 'high'
  if (source.square) face.ctx.drawImage(source.image, pad, pad, logo.size * res, logo.size * res)
  else drawContained(face.ctx, source.image, pad, pad, logo.size * res)
  const pixels = face.ctx.getImageData(0, 0, n, n).data
  const alpha = new Float32Array(n * n)
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = pixels[i * 4 + 3] / 255
  // El filo: donde la silueta está cerca del borde (el desenfoque baja de 1).
  const radius = Math.max(3, Math.round(logo.size * res * 0.022))
  const inner = boxBlur(boxBlur(alpha, n, n, radius), n, n, radius)
  const rim = readable(n)
  const rimData = rim.ctx.createImageData(n, n)
  const points = []
  for (let i = 0; i < alpha.length; i += 1) {
    const level = alpha[i] * clamp01((0.97 - inner[i]) / 0.4)
    rimData.data[i * 4] = 240
    rimData.data[i * 4 + 1] = 246
    rimData.data[i * 4 + 2] = 255
    rimData.data[i * 4 + 3] = Math.round(255 * level)
  }
  rim.ctx.putImageData(rimData, 0, 0)
  // Puntos del filo (para las chispas), elegidos con la semilla.
  for (let tries = 0; tries < 600 && points.length < SPARKS; tries += 1) {
    const x = Math.floor(random() * n)
    const y = Math.floor(random() * n)
    const i = y * n + x
    if (alpha[i] * clamp01((0.97 - inner[i]) / 0.4) > 0.75)
      points.push([(x - n / 2) / res, (y - n / 2) / res])
  }
  // El canto: la silueta en titanio satinado (claro arriba, acero abajo).
  const edge = K.makeCanvas(logo.side, logo.side)
  const ectx = edge.getContext('2d')
  const metal = ectx.createLinearGradient(0, 0, 0, logo.side)
  metal.addColorStop(0, 'rgb(176, 188, 202)')
  metal.addColorStop(0.5, 'rgb(96, 108, 122)')
  metal.addColorStop(1, 'rgb(38, 46, 56)')
  ectx.fillStyle = metal
  ectx.fillRect(0, 0, logo.side, logo.side)
  ectx.globalCompositeOperation = 'destination-in'
  ectx.drawImage(logo.sharp, 0, 0)
  return {
    index,
    logo,
    mark,
    res,
    samples: sampleEmblem(pixels, n, res, logo.size, random),
    face: settled(face.canvas),
    rim: settled(rim.canvas),
    edge,
    points,
    temp: K.makeCanvas(n, n),
    // Para armar la luz y, después, la perspectiva (más grande: el lado que
    // se acerca crece).
    scratch: K.makeCanvas(Math.ceil(n * PROJ_ROOM), Math.ceil(n * PROJ_ROOM)),
    edgeView: K.makeCanvas(Math.ceil(logo.side * PROJ_ROOM), Math.ceil(logo.side * PROJ_ROOM)),
  }
}

function buildOrbit(random, emblem) {
  const pick = ([from, to]) => from + random() * (to - from)
  const dir = emblem.mark.x <= CX ? 1 : -1
  return Array.from({ length: ORBIT.count }, () => ({
    r: pick(ORBIT.radius),
    w: pick(ORBIT.speed) * dir,
    dir,
    a0: random() * Math.PI * 2,
    size: pick(ORBIT.size),
    alpha: pick(ORBIT.alpha),
    tilt: pick(ORBIT.tilt),
    roll: (random() - 0.5) * 2 * ORBIT.roll,
    birth: pick(ORBIT.birth),
  }))
}

/**
 * Arma la apertura. `sources`: los archivos de los escudos en el mismo orden
 * que `scene.logos` ({ image, square }).
 */
export function buildIntroAct(scene, sources) {
  const act = scene.timeline.acts.intro
  if (!act || !scene.logos.length) return null
  const random = K.seeded(`cine:${scene.seed}:titanio`)
  const emblems = scene.logos.map((logo, index) =>
    buildEmblem(logo, sources[index], scene.stage.marks[index], index, random),
  )
  const intro = { emblems, orbits: [], caption: buildCaption(scene), bezel: buildBezel() }
  // Los escudos hechos de luz: cada uno se arma y se desarma con sus puntos.
  const pair = emblems.length > 1
  const times = timesOf(act)
  intro.dust = emblems.map((emblem) =>
    buildEmblemDust({
      points: emblem.samples,
      radius: emblem.logo.size / 2,
      hero: !pair || emblem.index === 1,
      act,
      random,
      exitAt: (h) => cutStart(act, times, emblem.index) + h * DISSOLVE_SPAN * times.exit.duration,
      stateAt: (t) => emblemAt(scene, emblem, t),
    }),
  )
  emblems.forEach((emblem) => {
    const particles = buildOrbit(random, emblem)
    // Cuándo la alcanza la onda: depende de dónde está en el golpe.
    particles.forEach((p) => {
      const at = orbitPoint(scene, emblem, emblemAt(scene, emblem, act.impact), p, act.impact, 0)
      const d = Math.min(WAVE.reach * 0.99, Math.hypot(at.x - CX, at.y - LOGO_Y))
      p.hitAt = act.impact + (1 - Math.cbrt(1 - d / WAVE.reach)) * WAVE.span * act.tempo
    })
    intro.orbits.push(particles)
  })
  // Las chispas: pocas por escudo, breves, solo en el golpe (cuando pasa el
  // reflejo no: un solo brillo a la vez).
  const I = act.impact
  intro.sparks = emblems.flatMap((emblem) =>
    emblem.points.slice(0, SPARKS).map((point, k) => ({
      emblem: emblem.index,
      point,
      at: I + 0.03 + k * 0.07 + emblem.index * 0.05,
      size: 18 + ((k * 7) % 8),
    })),
  )
  return intro
}

/** Las marcas del bisel: su ángulo y si es larga. */
function buildBezel() {
  return Array.from({ length: BEZEL.ticks }, (_, k) => ({
    angle: (k / BEZEL.ticks) * Math.PI * 2,
    major: k % BEZEL.major === 0,
  }))
}

/** El rótulo, rasterizado una vez (por CPU, como el resto del texto). */
function buildCaption(scene) {
  const body = scene.fonts?.body
  if (!body) return null
  const canvas = K.makeCanvas(WIDTH, CAPTION.height)
  const c = canvas.getContext('2d', { willReadFrequently: true })
  c.textBaseline = 'alphabetic'
  c.font = `600 30px ${body}`
  c.fillStyle = 'rgba(236, 244, 252, 1)'
  K.trackedCenter(c, 'POWERLIFTING UNITED', WIDTH / 2, 40, 9)
  c.font = `600 28px ${body}`
  c.fillStyle = `rgb(${(scene.material?.accent ?? [117, 191, 234]).join(', ')})`
  K.trackedCenter(c, 'ARGENTINA', WIDTH / 2, 86, 12)
  return canvas
}

// ---- El tiempo ---------------------------------------------------------------------------

/** Cuándo empieza a desarmarse cada escudo (el segundo, un instante después). */
function cutStart(act, times, index) {
  return times.exit.start + index * LIFT.stagger * act.tempo
}

function timesOf(act) {
  const pre = Math.max(0.2, act.impact - act.start)
  return {
    pre,
    // Las partículas se cargan en la anticipación.
    attract: { start: act.impact - 0.5 * pre, duration: 0.45 * pre },
    // La subida: después de la vitrina, salen por arriba justo cuando entra
    // el atleta.
    exit: {
      start: act.impact + HOLD * act.tempo,
      duration: act.end + 0.12 * act.tempo - act.impact - HOLD * act.tempo,
    },
  }
}

/** El estado de un escudo en `t`: posición, cuerpo, giro, foco, luz y alfa. */
export function emblemAt(scene, emblem, t) {
  const act = scene.timeline.acts.intro
  const { mark, index } = emblem
  const T = act.tempo
  const times = timesOf(act)
  const dir = scene.direction?.intro ?? DEFAULT_INTRO
  const arrive = scene.direction?.arrive ?? ARRIVE
  // Con dos escudos, el del torneo (el segundo) abre solo y el de PLU sale de
  // atrás suyo en el golpe; con uno, ese abre y se queda.
  const pair = (scene.logos?.length ?? scene.stage?.marks?.length ?? 2) > 1
  const hero = !pair || index === 1
  const q = phase(t, act.start, HERO.appear * times.pre)
  const split = phase(t, act.impact + (hero ? 0 : SPLIT.delay * T), SPLIT.duration * T)
  const settle = arrive(split)
  // Cada uno su camino: el del torneo baja en arco hacia su lugar, el de PLU
  // sube por arriba (se cruzan en profundidad, como dos órbitas) y gira desde
  // el canto hasta quedar de frente.
  const arc = pair ? Math.sin(Math.PI * settle) * dir.arc * (hero ? 1 : -1) : 0
  let x
  let grow
  let enter
  let focus
  let yaw
  if (hero) {
    x = lerp(CX, mark.x, settle)
    grow = lerp(HERO.scale, 1, settle) * lerp(1.05, 1, ARRIVE(q))
    enter = lerp(HERO.first, 1, smootherstep(q))
    focus = 0.8 * (1 - ARRIVE(q))
    yaw = pair ? -dir.yaw * Math.sin(Math.PI * settle) : 0
  } else {
    x = lerp(CX, mark.x, settle)
    grow = lerp(SPLIT.from, 1, settle)
    enter = smootherstep(phase(t, act.impact + SPLIT.delay * T, 0.3 * T))
    focus = 0.5 * (1 - settle)
    yaw = UNFOLD * (1 - settle) ** 1.6
  }
  const exit = phase(t, times.exit.start + index * LIFT.stagger * T, times.exit.duration)
  const mode = pair ? dir.exit : 'depth'
  // Por profundidad: se abren, crecen y giran hacia afuera. Por luz: casi
  // quietos, la luz los funde.
  const through = mode === 'depth' ? PART(exit) : 0
  const fuse = mode === 'light' ? FUSE(exit) : 0
  const side = Math.sign(mark.x - CX) || (index === 0 ? -1 : 1)
  // Vitrina: respiran apenas (arranca en cero: sin salto de velocidad).
  const show = smootherstep(phase(t, act.impact + SPLIT.duration * T, 0.5)) * (1 - through)
  const sway = 0.055 * show * Math.sin((t - act.impact) * 1.3 + index * 1.7)
  const breathe =
    1 + 0.012 * CURVES.gentle(phase(t, act.impact, Math.max(0.1, act.end - act.impact)))
  const sweep = CURVES.move(phase(t, act.start, act.end - act.start))
  const inner = Math.PI * 1.5
  const exitEnd = times.exit.start + times.exit.duration
  const ring =
    SHOWCASE.ring * CURVES.gentle(phase(t, act.impact + 0.1 * T, exitEnd - act.impact - 0.1 * T))
  const light = lerp(lerp(-2.4, -0.75, sweep) + ring, inner, Math.max(through, fuse))
  const hover = SHOWCASE.float * show * Math.sin((t - act.impact) * SHOWCASE.rate + index * 2.4)
  const since = t - act.impact
  const punch =
    since < 0
      ? -0.018 * CURVES.anticipation(phase(t, act.impact - 0.3, 0.3))
      : -0.018 * (1 - smootherstep(since / 0.12)) +
        0.03 * smootherstep(since / 0.12) * Math.exp(-since / 0.32)
  const flare =
    since < 0
      ? 0
      : smootherstep(since / 0.12) * Math.exp(-since / 0.45) * scene.options.impact * FLARE
  const lit = hero ? lerp(0.3, 1, ARRIVE(phase(t, act.start, 0.95 * times.pre))) : lerp(0.6, 1, settle)
  // El reflejo cruza cada escudo ya en su lugar, primero PLU. Con la salida
  // por luz, un segundo reflejo, largo, los cruza a los dos a la vez.
  const shine = phase(t, act.impact + (0.34 + index * 0.14) * T, 0.75 * T)
  const glare = mode === 'light' ? phase(t, times.exit.start - 0.1 * T, 0.8 * T) : 0
  const form = hero ? heroFaceAt(act, t) : 1
  // Lo que acompaña a los escudos (aros, filete, rótulo) se va primero.
  const fade = smootherstep(clamp01(exit / 0.45))
  // Por profundidad salen enteros de cuadro; por luz, se funden.
  const gone =
    mode === 'depth'
      ? smootherstep(clamp01((exit - 0.7) / 0.3))
      : smootherstep(clamp01((exit - 0.25) / 0.6))
  return {
    form,
    cut: 0,
    fade,
    x: x + side * dir.part * through,
    y: mark.y + arc + hover - 40 * through - 18 * fuse,
    scale:
      mark.scale *
      grow *
      breathe *
      (1 + punch * scene.options.impact * scene.profile.impact) *
      (1 + dir.grow * through + 0.04 * fuse) *
      (scene.stage?.lockup ?? 1),
    // Gira hacia afuera al pasar junto a la cámara.
    rotY: sway * (1 - through) + yaw + side * 0.6 * through,
    // El del torneo entra en foco (como un foco de cámara que se corrige);
    // después, solo el arrastre de la velocidad (poco: sale nítido).
    blur:
      Math.max(focus, 0.3 * speedOf(arrive, split), 0.12 * speedOf(PART, exit) * (mode === 'depth' ? 1 : 0)) *
      scene.profile.blur,
    alpha: Math.max(0, enter * (1 - gone)),
    lit,
    light,
    rim:
      0.22 +
      0.2 * lit +
      0.9 * flare * scene.profile.bloom +
      SHOWCASE.rim * show +
      0.5 * through +
      1.4 * Math.sin(Math.PI * clamp01(fuse * 1.2)),
    halo: 0.12 + 0.3 * (1 - lit) + 0.7 * flare * scene.profile.bloom + 0.8 * fuse * (1 - gone),
    // La luz que los funde: la cara se enciende mientras se va (no se vuelve gris).
    bleach: Math.sin(Math.PI * clamp01(fuse * 1.1)) * 0.75,
    shine:
      glare > 0 && glare < 1
        ? { at: CURVES.move(glare), alpha: Math.sin(Math.PI * glare) * 1.1 }
        : shine > 0 && shine < 1
          ? {
              at: CURVES.move(shine),
              alpha: Math.sin(Math.PI * shine) * 0.85 * scene.options.impact * scene.profile.bloom,
            }
          : null,
  }
}

const DEFAULT_INTRO = Object.freeze({ exit: 'depth', yaw: 0.42, arc: 70, part: 640, grow: 0.85, bezel: 1 })

/**
 * El aire de la apertura para el polvo del motor: la carga (el polvo se
 * acerca al centro) y el portal (el polvo se abre al avanzar la cámara).
 */
export function introAirAt(scene, t) {
  const act = scene.timeline.acts.intro
  if (!act || !scene.introAct || t > act.end + 1) return null
  const times = timesOf(act)
  const load = smootherstep(phase(t, times.attract.start, times.attract.duration))
  const release = smootherstep(phase(t, act.impact, 0.5))
  return {
    x: CX,
    y: LOGO_Y,
    lens: 1,
    pull: 70 * load * (1 - release),
    warp: 0.08 * RISE(phase(t, times.exit.start, times.exit.duration)),
  }
}

// ---- Dibujo -----------------------------------------------------------------------------

/**
 * Una imagen girada sobre su eje vertical, en perspectiva: franjas verticales,
 * cada una con su ancho y su alto según su profundidad. La cara no se deforma:
 * es la misma imagen vista de costado. Las franjas van a un lienzo propio con
 * los bordes en píxeles enteros (sin costuras ni solapes) y ese lienzo pasa
 * al cuadro de una vez. Devuelve qué dibujar y de qué tamaño (en px del
 * cuadro), centrado en el escudo.
 */
function projected(image, proj, s, res) {
  const w = image.width
  const h = image.height
  const k = s.scale / res
  const cos = Math.cos(s.rotY)
  if (Math.abs(s.rotY) < FLAT) return { image, w: w * k * cos, h: h * k }
  const sin = Math.sin(s.rotY)
  const side = proj.width
  const p = proj.getContext('2d')
  p.globalCompositeOperation = 'source-over'
  p.globalAlpha = 1
  p.clearRect(0, 0, side, side)
  const strip = w / STRIPS
  let x0 = 0
  let f0 = 1
  for (let i = 0; i <= STRIPS; i += 1) {
    const a = (i / STRIPS - 0.5) * w
    const f = FOCAL / (FOCAL + a * k * sin)
    const x1 = Math.round(side / 2 + a * cos * f)
    if (i > 0 && x1 > x0) {
      const height = (h * (f0 + f)) / 2
      p.drawImage(image, (i - 1) * strip, 0, strip, h, x0, (side - height) / 2, x1 - x0, height)
    }
    x0 = x1
    f0 = f
  }
  return { image: proj, w: side * k, h: side * k }
}

function drawCentered(ctx, view, x, y) {
  ctx.drawImage(view.image, x - view.w / 2, y - view.h / 2, view.w, view.h)
}

/** La cara del escudo con su luz, armada en su propio lienzo (sin girar). */
function composeFace(emblem, s) {
  const { face, rim, temp, scratch, logo } = emblem
  const n = temp.width
  const c = temp.getContext('2d')
  c.globalCompositeOperation = 'source-over'
  c.globalAlpha = 1
  c.clearRect(0, 0, n, n)
  // Nítido y desenfocado se cruzan sin que la cara se vuelva transparente.
  const b = clamp01(s.blur)
  if (b < 0.98) {
    c.globalAlpha = clamp01(1.6 * (1 - b))
    c.drawImage(face, 0, 0)
  }
  if (b > 0.02) {
    c.globalAlpha = clamp01(1.6 * b)
    c.drawImage(logo.blur, 0, 0, n, n)
  }
  c.globalAlpha = 1
  c.globalCompositeOperation = 'source-atop'
  // Penumbra delante del frente de luz (lo que todavía no iluminó).
  if (s.lit < 0.999) {
    const [dx, dy] = LIGHT_DIR
    const reach = n * (dx + dy)
    const front = lerp(-0.3, 1, s.lit) * reach
    const shade = c.createLinearGradient(
      dx * front,
      dy * front,
      dx * (front + 0.3 * reach),
      dy * (front + 0.3 * reach),
    )
    shade.addColorStop(0, 'rgba(6, 10, 18, 0)')
    shade.addColorStop(1, 'rgba(6, 10, 18, 0.42)')
    c.fillStyle = shade
    c.fillRect(0, 0, n, n)
  }
  // El lado que se aleja, más oscuro.
  const turn = Math.abs(Math.sin(s.rotY))
  if (turn > 0.01) {
    const away =
      s.rotY > 0 ? c.createLinearGradient(0, 0, n, 0) : c.createLinearGradient(n, 0, 0, 0)
    away.addColorStop(0, 'rgba(6, 10, 18, 0)')
    away.addColorStop(1, `rgba(6, 10, 18, ${Math.min(0.5, turn * 1.8)})`)
    c.fillStyle = away
    c.fillRect(0, 0, n, n)
  }
  const k = scratch.getContext('2d')
  // El filo de titanio: luz rasante sobre el borde, del lado de donde viene.
  if (s.rim > 0.01) {
    k.globalCompositeOperation = 'source-over'
    k.globalAlpha = 1
    k.clearRect(0, 0, scratch.width, scratch.height)
    const dx = (Math.cos(s.light) * n) / 2
    const dy = (Math.sin(s.light) * n) / 2
    const glint = k.createLinearGradient(n / 2 - dx, n / 2 - dy, n / 2 + dx, n / 2 + dy)
    glint.addColorStop(0, 'rgba(232, 242, 252, 0.05)')
    glint.addColorStop(0.55, 'rgba(232, 242, 252, 0.2)')
    glint.addColorStop(1, 'rgba(246, 251, 255, 1)')
    k.fillStyle = glint
    k.fillRect(0, 0, n, n)
    k.globalCompositeOperation = 'destination-in'
    k.drawImage(rim, 0, 0)
    c.globalCompositeOperation = 'lighter'
    c.globalAlpha = clamp01(s.rim)
    c.drawImage(scratch, 0, 0)
  }
  // El reflejo: una franja diagonal que cruza la cara, solo sobre ella.
  if (s.shine && s.shine.alpha > 0.01) {
    const [dx, dy] = LIGHT_DIR
    const band = n * 0.17
    const center = lerp(-band, n * (dx + dy) + band, clamp01(s.shine.at))
    const stripe = k.createLinearGradient(
      dx * (center - band),
      dy * (center - band),
      dx * (center + band),
      dy * (center + band),
    )
    stripe.addColorStop(0, 'rgba(214, 236, 252, 0)')
    stripe.addColorStop(0.32, 'rgba(214, 236, 252, 0.35)')
    stripe.addColorStop(0.5, 'rgba(246, 251, 255, 1)')
    stripe.addColorStop(0.68, 'rgba(214, 236, 252, 0.35)')
    stripe.addColorStop(1, 'rgba(214, 236, 252, 0)')
    k.globalCompositeOperation = 'source-over'
    k.globalAlpha = 1
    k.clearRect(0, 0, scratch.width, scratch.height)
    k.fillStyle = stripe
    k.fillRect(0, 0, n, n)
    k.globalCompositeOperation = 'destination-in'
    k.drawImage(face, 0, 0)
    c.globalCompositeOperation = 'lighter'
    c.globalAlpha = clamp01(s.shine.alpha)
    c.drawImage(scratch, 0, 0)
  }
  c.globalCompositeOperation = 'source-over'
  c.globalAlpha = 1
}

function drawEmblem(ctx, emblem, s) {
  if (s.alpha <= 0.002) return
  const { logo } = emblem
  ctx.save()
  ctx.globalAlpha *= s.alpha
  const cos = Math.cos(s.rotY)
  if (s.halo > 0.01) {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    // El halo se va antes que la cara: sin él, lo desarmado no deja un disco gris.
    ctx.globalAlpha *= Math.min(1, s.halo) * (s.form ?? 1)
    const w = logo.side * s.scale
    ctx.drawImage(logo.halo, s.x - (w * cos) / 2, s.y - w / 2, w * cos, w)
    ctx.restore()
  }
  // El canto: asoma del lado que se acerca (como el lomo de un libro que se
  // gira), solo mientras está girado.
  const turn = Math.sin(s.rotY)
  // El canto es la silueta entera detrás de la cara: mientras la cara se arma
  // o se desarma se vería como un disco gris, así que se apaga.
  const solid = (s.form ?? 1) ** 3
  if (Math.abs(turn) > 0.02 && solid > 0.01) {
    ctx.save()
    ctx.globalAlpha *= solid
    const edge = projected(emblem.edge, emblem.edgeView, s, 1)
    const depth = EDGE_DEPTH * logo.size * s.scale * turn
    // Una capa por píxel visible: el canto se lee macizo, no en escalones.
    const steps = Math.max(2, Math.min(EDGE_STEPS, Math.ceil(Math.abs(depth))))
    for (let j = steps; j >= 1; j -= 1) drawCentered(ctx, edge, s.x - (j / steps) * depth, s.y)
    // El labio: la luz rasante agarra el borde de adelante del canto.
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha *= EDGE_LIP * Math.min(1, Math.abs(turn) * 1.6)
    drawCentered(ctx, edge, s.x - depth / steps, s.y)
    ctx.restore()
    ctx.restore()
  }
  composeFace(emblem, s)
  ctx.globalAlpha *= s.form ?? 1
  const view = projected(emblem.temp, emblem.scratch, s, emblem.res)
  drawCentered(ctx, view, s.x, s.y)
  if (s.bleach > 0.01) {
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha *= s.bleach
    drawCentered(ctx, view, s.x, s.y)
  }
  ctx.restore()
}

/** Dónde está una partícula de la órbita: relativa al escudo, que la arrastra. */
export function orbitPoint(scene, emblem, s, p, t, release) {
  const act = scene.timeline.acts.intro
  const times = timesOf(act)
  const load = smootherstep(phase(t, times.attract.start, times.attract.duration))
  const reach = emblem.logo.size * s.scale
  // Llegan desde lejos en espiral; se cierran y aceleran en la carga; la onda
  // las despide más lejos. La turbulencia vive mientras llegan y en el
  // estallido (release·(1 − release) es 0 antes del golpe y al asentarse).
  const far = 1 - ARRIVE(phase(t, act.start, 0.85 * times.pre))
  const turb = ORBIT.turbulence * (far + 2.5 * release * (1 - release))
  const r =
    p.r *
    reach *
    lerp(1, 0.7, load) *
    (1 + ORBIT.burst * release) *
    (1 + (ORBIT.spread - 1) * far) *
    (1 + turb * Math.sin(t * 2.6 + p.a0 * 3.1))
  const angle =
    p.a0 + p.w * (t - act.start) + p.dir * (2 * load + 1.2 * release + ORBIT.spiral * far)
  const lx = Math.cos(angle) * r
  const ly = Math.sin(angle) * r * p.tilt
  return {
    x: s.x + lx * Math.cos(p.roll) - ly * Math.sin(p.roll),
    y: s.y + lx * Math.sin(p.roll) + ly * Math.cos(p.roll),
    z: Math.sin(angle),
  }
}

function drawOrbits(ctx, scene, states, t, front) {
  const intro = scene.introAct
  const act = scene.timeline.acts.intro
  const calm = 1 - 0.75 * smootherstep(phase(t, act.impact + 0.3, 0.9))
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.strokeStyle = 'rgb(200, 228, 250)'
  ctx.lineCap = 'round'
  intro.emblems.forEach((emblem, index) => {
    const s = states[index]
    if (s.alpha <= 0.01) return
    for (const p of intro.orbits[index]) {
      const release = easeOutCubic(phase(t, p.hitAt, 0.8))
      const at = orbitPoint(scene, emblem, s, p, t, release)
      if (at.z >= 0 !== front) continue
      const born = smootherstep(phase(t, act.start + p.birth * timesOf(act).pre, 0.35))
      const alpha = p.alpha * born * calm * s.alpha * (0.45 + 0.55 * (at.z + 1) * 0.5)
      if (alpha <= 0.01) continue
      const size = p.size * (1 + 0.3 * at.z) * s.scale
      // Estela: el arco que recorrió recién, cada vez más fino y tenue (el
      // remolino se lee como trazos de luz curvos, no como puntos sueltos).
      let prev = at
      for (let k = 1; k <= ORBIT_TRAIL.steps; k += 1) {
        const ghost = orbitPoint(scene, emblem, s, p, t - ORBIT_TRAIL.dt * k, release)
        const fade = 1 - k / (ORBIT_TRAIL.steps + 1)
        ctx.globalAlpha = alpha * ORBIT_TRAIL.alpha * fade
        ctx.lineWidth = Math.max(0.8, size * ORBIT_TRAIL.width * fade)
        ctx.beginPath()
        ctx.moveTo(prev.x, prev.y)
        ctx.lineTo(ghost.x, ghost.y)
        ctx.stroke()
        prev = ghost
      }
      ctx.globalAlpha = alpha
      ctx.drawImage(scene.mote, at.x - size / 2, at.y - size / 2, size, size)
    }
  })
  ctx.restore()
}

/** Una chispa: un punto de luz con una cruz fina, más larga en horizontal. */
function drawSparks(ctx, scene, states, t) {
  const intro = scene.introAct
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const spark of intro.sparks) {
    const p = phase(t, spark.at, 0.24)
    if (p <= 0 || p >= 1) continue
    const s = states[spark.emblem]
    const x = s.x + spark.point[0] * s.scale * Math.cos(s.rotY)
    const y = s.y + spark.point[1] * s.scale
    const alpha = Math.sin(Math.PI * p) ** 1.5 * s.alpha * scene.options.impact
    const size = spark.size * (0.7 + 0.3 * Math.sin(Math.PI * p))
    ctx.globalAlpha = alpha * 0.9
    ctx.drawImage(scene.mote, x - size * 0.3, y - size * 0.3, size * 0.6, size * 0.6)
    const across = ctx.createLinearGradient(x - size, 0, x + size, 0)
    across.addColorStop(0, 'rgba(220, 238, 255, 0)')
    across.addColorStop(0.5, 'rgba(250, 252, 255, 1)')
    across.addColorStop(1, 'rgba(220, 238, 255, 0)')
    ctx.fillStyle = across
    ctx.fillRect(x - size, y - 0.9, size * 2, 1.8)
    const down = ctx.createLinearGradient(0, y - size * 0.55, 0, y + size * 0.55)
    down.addColorStop(0, 'rgba(220, 238, 255, 0)')
    down.addColorStop(0.5, 'rgba(250, 252, 255, 1)')
    down.addColorStop(1, 'rgba(220, 238, 255, 0)')
    ctx.fillStyle = down
    ctx.fillRect(x - 0.7, y - size * 0.55, 1.4, size * 1.1)
  }
  ctx.restore()
}

/** La apertura entera, dentro de la cámara del motor (plano del texto). */
export function drawIntroAct(ctx, scene, t) {
  const intro = scene.introAct
  const act = scene.timeline.acts.intro
  if (!intro || !act || t > act.end + 1.6) return
  const states = intro.emblems.map((emblem) => emblemAt(scene, emblem, t))
  drawShock(ctx, scene, t)
  if (states.every((s) => s.alpha <= 0.002)) {
    // Lo último que se soltó sigue subiendo después de que los escudos se fueron.
    drawDust(ctx, scene, states, t)
    return
  }
  drawBezel(ctx, scene, states, t)
  drawOrbits(ctx, scene, states, t, false)
  drawHaloRings(ctx, scene, states, t)
  drawDivider(ctx, scene, states, t)
  intro.emblems.forEach((emblem, index) => drawEmblem(ctx, emblem, states[index]))
  drawDust(ctx, scene, states, t)
  drawOrbits(ctx, scene, states, t, true)
  drawSparks(ctx, scene, states, t)
  drawCaption(ctx, scene, states, t)
}

/** Las partículas de cada escudo: el armado, el chorro de PLU y el desarme. */
function drawDust(ctx, scene, states, t) {
  const intro = scene.introAct
  if (!intro.dust) return
  const pair = states.length > 1
  const heroIndex = pair ? 1 : 0
  intro.emblems.forEach((emblem, index) => {
    const hero = index === heroIndex
    const from = states[heroIndex]
    const source = hero
      ? { radius: emblem.logo.size / 2 }
      : { x: from.x, y: from.y, radius: (emblem.logo.size / 2) * from.scale }
    drawEmblemDust(ctx, scene, intro.dust[index], states[index], t, { hero, source })
  })
}

/** El radio del aro de un escudo, en px del cuadro. */
function ringRadius(scene, s) {
  return HALO_RING.radius * (scene.stage?.size ?? 372) * (scene.stage?.lockup ?? 1) * s.scale
}

/**
 * Los aros finos: el del torneo se dibuja antes del golpe desde arriba, con
 * un cometa de luz en la punta; el de PLU, después, desde abajo (al revés).
 */
function drawHaloRings(ctx, scene, states, t) {
  const act = scene.timeline.acts.intro
  const pre = Math.max(0.2, act.impact - act.start)
  const pair = states.length > 1
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'
  states.forEach((s, index) => {
    if (s.alpha <= 0.01) return
    const hero = !pair || index === 1
    const [from, span] = hero
      ? [act.start + HALO_RING.trace[0] * pre, HALO_RING.trace[1] * pre]
      : [act.impact + HALO_RING.late[0] * act.tempo, HALO_RING.late[1] * act.tempo]
    const handoff = hero && scene.introAct.bezel
    const p = handoff ? 1 : phase(t, from, span)
    if (p <= 0) return
    const sweep = Math.PI * 2 * ARRIVE(p)
    const appear = handoff ? smootherstep(phase(t, act.impact - 0.06, 0.3 * act.tempo)) : 1
    if (appear <= 0.01) return
    const start = hero ? -Math.PI / 2 : Math.PI / 2
    const r = ringRadius(scene, s)
    const squash = Math.cos(s.rotY)
    const keep = 1 - (s.fade ?? 0)
    if (keep <= 0.01) return
    const ringRgb = scene.material?.ring ?? [190, 224, 248]
    ctx.strokeStyle = `rgb(${ringRgb.join(', ')})`
    ctx.lineWidth = HALO_RING.width
    ctx.globalAlpha = HALO_RING.alpha * s.alpha * keep * appear
    ctx.beginPath()
    ctx.ellipse(s.x, s.y, r * squash, r, 0, start, start + sweep)
    ctx.stroke()
    // El cometa: una cola más brillante detrás de la punta, que se apaga al
    // cerrar el aro.
    const head = handoff ? 0 : 1 - smootherstep(phase(t, from + span * 0.82, 0.3 * act.tempo))
    if (head <= 0.01) return
    const tip = start + sweep
    const tail = Math.min(sweep, HALO_RING.tail)
    for (let k = 0; k < 6; k += 1) {
      const a0 = tip - tail * ((k + 1) / 6)
      const a1 = tip - tail * (k / 6)
      ctx.globalAlpha = s.alpha * head * 0.9 * (1 - k / 6)
      ctx.lineWidth = 3.2 - k * 0.35
      ctx.beginPath()
      ctx.ellipse(s.x, s.y, r * squash, r, 0, a0, a1)
      ctx.stroke()
    }
    const hx = s.x + Math.cos(tip) * r * squash
    const hy = s.y + Math.sin(tip) * r
    const size = 34
    ctx.globalAlpha = s.alpha * head
    ctx.drawImage(scene.mote, hx - size / 2, hy - size / 2, size, size)
  })
  ctx.restore()
}

/**
 * El bisel de la apertura: un aro graduado enorme, inclinado, que gira y se
 * cierra sobre el escudo del torneo hasta ser su aro en el golpe. Las marcas
 * de atrás (las que se alejan) van más tenues; un brillo las recorre.
 */
function drawBezel(ctx, scene, states, t) {
  const bezel = scene.introAct.bezel
  const act = scene.timeline.acts.intro
  if (!bezel || t > act.impact + BEZEL.fade * act.tempo + 0.05) return
  const pair = states.length > 1
  const s = states[pair ? 1 : 0]
  const pre = Math.max(0.2, act.impact - act.start)
  const weight = scene.direction?.intro?.bezel ?? 1
  const p = phase(t, act.start, pre)
  // Se queda monumental la primera mitad y se cierra en la anticipación.
  const close = smootherstep(p) ** 1.25
  const target = ringRadius(scene, s)
  const r = lerp(WIDTH * BEZEL.radius, target, close)
  const tilt = BEZEL.tilt * (1 - close)
  const squash = Math.cos(tilt)
  const spin = BEZEL.spin * (1 - close) * weight
  // Aparece ya en el primer cuadro y, en el golpe, se vuelve el aro fino.
  const after = phase(t, act.impact, BEZEL.fade * act.tempo)
  const alpha = lerp(BEZEL.first, 1, smootherstep(p)) * (1 - smootherstep(after))
  if (alpha <= 0.01) return
  // Las marcas se achican con el aro (no se amontonan al cerrarse) y se
  // recogen hacia el aro al final.
  const scale = lerp(1, 0.42, close) * (1 - 0.7 * smootherstep(after))
  // El brillo: da una vuelta mientras se cierra.
  const head = -Math.PI / 2 + Math.PI * 2.2 * CURVES.move(p) + spin
  const rgb = scene.material?.ring ?? [190, 224, 248]
  const cx = s.x
  const cy = s.y
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'
  // El aro y su contracara, apenas.
  ctx.strokeStyle = `rgb(${rgb.join(', ')})`
  ctx.lineWidth = 1.5
  ctx.globalAlpha = 0.5 * alpha
  ctx.beginPath()
  ctx.ellipse(cx, cy, r, r * squash, 0, 0, Math.PI * 2)
  ctx.stroke()
  ctx.globalAlpha = 0.16 * alpha
  ctx.beginPath()
  ctx.ellipse(cx, cy, r + 14 * scale, (r + 14 * scale) * squash, 0, 0, Math.PI * 2)
  ctx.stroke()
  for (const tick of bezel) {
    const a = tick.angle + spin
    const ca = Math.cos(a)
    const sa = Math.sin(a)
    // Distancia al brillo (envuelta) y si la marca está del lado lejano.
    const d = Math.atan2(Math.sin(a - head), Math.cos(a - head))
    const glow = Math.exp(-(d * d) / 0.09)
    const far = sa < 0 ? lerp(1, 0.45, (1 - squash) * Math.min(1, -sa * 1.4)) : 1
    const level = (tick.major ? 0.85 : 0.42) + 0.9 * glow
    const len = (tick.major ? BEZEL.long : BEZEL.short) * scale
    ctx.globalAlpha = Math.min(1, alpha * level * far)
    ctx.lineWidth = tick.major ? 3 : 1.6
    ctx.beginPath()
    ctx.moveTo(cx + ca * r, cy + sa * r * squash)
    ctx.lineTo(cx + ca * (r - len), cy + sa * (r - len) * squash)
    ctx.stroke()
  }
  // El satinado: el tramo del aro cerca del brillo se enciende, en degradé.
  for (let k = 0; k < 8; k += 1) {
    const a0 = head - 0.5 + (k / 8) * 1
    ctx.globalAlpha = alpha * 0.85 * Math.sin(Math.PI * ((k + 0.5) / 8))
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.ellipse(cx, cy, r, r * squash, 0, a0, a0 + 1 / 8)
    ctx.stroke()
  }
  // Un segundo aro adentro, que gira al revés (el mecanismo, no un adorno):
  // se apaga antes de que el escudo termine de armarse.
  const inner = r - (BEZEL.long + 26) * scale
  const keep = alpha * (1 - smootherstep(phase(p, 0.55, 0.35)))
  if (keep > 0.01 && inner > target * 0.6) {
    ctx.lineWidth = 1.2
    ctx.globalAlpha = 0.32 * keep
    ctx.setLineDash([2, 10])
    ctx.lineDashOffset = -spin * 260
    ctx.beginPath()
    ctx.ellipse(cx, cy, inner, inner * squash, 0, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
  }
  // El brillo como un punto de luz sobre el aro.
  const size = 46 * lerp(1, 0.7, close)
  ctx.globalAlpha = alpha * 0.95
  ctx.drawImage(
    scene.mote,
    cx + Math.cos(head) * r - size / 2,
    cy + Math.sin(head) * r * squash - size / 2,
    size,
    size,
  )
  ctx.restore()
}

/** La onda del golpe: dos aros finos que salen del escudo y se apagan. */
function drawShock(ctx, scene, t) {
  const act = scene.timeline.acts.intro
  const start = (scene.stage?.size ?? 372) * (scene.stage?.lockup ?? 1) * HALO_RING.radius * HERO.scale
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  for (const [delay, weight] of [
    [0, 1],
    [SHOCK.echo, 0.5],
  ]) {
    const p = phase(t, act.impact + delay * act.tempo, SHOCK.span * act.tempo)
    if (p <= 0 || p >= 1) continue
    const r = lerp(start, WIDTH * SHOCK.reach, easeOutCubic(p))
    const alpha = (1 - p) ** 1.6 * SHOCK.alpha * weight * scene.options.impact
    // Un frente de luz con cuerpo: una banda suave que se ensancha al
    // alejarse (el aire que empuja) y un filo fino adelante.
    const band = lerp(18, 90, p)
    const inner = Math.max(0, r - band)
    const glow = ctx.createRadialGradient(CX, LOGO_Y, inner, CX, LOGO_Y, r + 2)
    const tint = (scene.material?.ring ?? [150, 205, 240]).join(', ')
    glow.addColorStop(0, `rgba(${tint}, 0)`)
    glow.addColorStop(0.75, `rgba(${tint}, 0.22)`)
    glow.addColorStop(0.97, 'rgba(225, 241, 255, 0.55)')
    glow.addColorStop(1, 'rgba(225, 241, 255, 0)')
    ctx.globalAlpha = alpha
    ctx.fillStyle = glow
    ctx.beginPath()
    ctx.arc(CX, LOGO_Y, r + 2, 0, Math.PI * 2)
    ctx.arc(CX, LOGO_Y, inner, 0, Math.PI * 2, true)
    ctx.fill()
    ctx.strokeStyle = 'rgb(230, 244, 255)'
    ctx.globalAlpha = alpha * 0.8
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.arc(CX, LOGO_Y, r, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
}

/** El rótulo bajo la lámina: aparece subiendo apenas y se va con los escudos. */
function drawCaption(ctx, scene, states, t) {
  const caption = scene.introAct.caption
  if (!caption) return
  const act = scene.timeline.acts.intro
  const show = smootherstep(phase(t, act.impact + CAPTION.at * act.tempo, CAPTION.span * act.tempo))
  const gone = Math.max(...states.map((s) => s.fade ?? 0))
  const alpha = show * Math.min(...states.map((s) => s.alpha)) * (1 - gone)
  if (alpha <= 0.01) return
  const lift = states.reduce((sum, s, i) => sum + s.y - scene.introAct.emblems[i].mark.y, 0) / states.length
  const mark = scene.introAct.emblems[0].mark
  const top =
    mark.y + ((scene.stage?.size ?? 372) * (scene.stage?.lockup ?? 1) * mark.scale) / 2 + CAPTION.gap
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.drawImage(caption, 0, top + lift + 14 * (1 - show))
  ctx.restore()
}

/**
 * El filete entre los dos escudos: una línea vertical de luz que nace en el
 * medio y se abre hacia arriba y abajo cuando terminan de girar; viaja con
 * ellos (también en la subida) y se apaga con ellos.
 */
function drawDivider(ctx, scene, states, t) {
  if (states.length < 2) return
  const act = scene.timeline.acts.intro
  const grow = CURVES.reveal(
    phase(t, act.impact + DIVIDER.start * act.tempo, DIVIDER.span * act.tempo),
  )
  const alpha =
    grow *
    Math.min(states[0].alpha, states[1].alpha) *
    (1 - Math.max(states[0].fade ?? 0, states[1].fade ?? 0))
  if (alpha <= 0.01) return
  const [a, b] = states
  const x = (a.x + b.x) / 2
  const y = (a.y + b.y) / 2
  const size = scene.stage?.size ?? 372
  const half = (DIVIDER.height * size * (scene.stage?.lockup ?? 1) * Math.min(a.scale, b.scale)) / 2
  const reach = half * grow
  if (reach <= 1) return
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  const along = ctx.createLinearGradient(0, y - reach, 0, y + reach)
  const tint = (scene.material?.accent ?? [117, 191, 234]).join(', ')
  along.addColorStop(0, `rgba(${tint}, 0)`)
  along.addColorStop(0.5, 'rgba(245, 250, 255, 1)')
  along.addColorStop(1, `rgba(${tint}, 0)`)
  ctx.fillStyle = along
  ctx.globalAlpha = 0.8 * alpha
  ctx.fillRect(x - 1, y - reach, 2, reach * 2)
  ctx.globalAlpha = 0.16 * alpha
  ctx.fillRect(x - 6, y - reach, 12, reach * 2)
  ctx.restore()
}
