import { storyKit as K } from '../storyCardService.js'
import { CURVES, cubicBezier, smootherstep, speedOf } from './cinematicMotion.js'
import { drawContained } from './common.js'

/**
 * Acto I · la firma de titanio — la apertura con los dos escudos.
 *
 * Una sola toma, sin cortes:
 *   1. Macro. La cámara arranca muy cerca de un detalle del escudo de PLU,
 *      en foco (el archivo original, sin halo encima), con la luz ya
 *      cruzándolo (el primer cuadro es la miniatura del video), y se abre.
 *   2. Llegada. Cada escudo viene de su plano, girado apenas en perspectiva
 *      (14° y −12°, como dos puertas que se cierran; nunca dan vueltas), y se
 *      endereza frenando justo antes del golpe. El segundo, 150 ms después.
 *   3. Carga. Las partículas llegan en espiral desde lejos (atracción), con
 *      una turbulencia que se calma al cerrarse sobre cada escudo; ahí aceleran
 *      y el polvo del aire se acerca al centro.
 *   4. Golpe, en capas: se recogen (anticipación), el filo de titanio y el
 *      halo se encienden, la onda recorre el aire (cada partícula reacciona
 *      cuando la alcanza, no todas a la vez), las de la órbita salen
 *      despedidas con la turbulencia de vuelta y saltan chispas en el borde.
 *   5. Vitrina. Medio segundo: los escudos respiran (±3°), la luz les recorre
 *      el filo y un reflejo los cruza.
 *   6. Portal. Se abren como puertas hacia los costados y salen de cuadro
 *      mientras la cámara avanza por el medio (el polvo se abre con ella); el
 *      filo de adentro se enciende y esa luz baja hasta la línea del atleta.
 *
 * La cara de cada escudo es el archivo original: el giro es una perspectiva
 * real (por franjas verticales) y el titanio está solo en el canto y el filo.
 * Todo es función del tiempo y de semillas fijas: ningún estado depende del
 * cuadro anterior, así que el preview y el video son iguales.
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

// Resolución de trabajo de cada escudo: la de su archivo (el plano macro lo
// muestra a varias veces su tamaño), hasta un tope. El de Pitbull es chico y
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
const EDGE_STEPS = 4
const EDGE_DEPTH = 0.07
// La luz de la pieza cruza siempre en la misma diagonal.
const LIGHT_DIR = Object.freeze([1 / Math.hypot(1, 0.45), 0.45 / Math.hypot(1, 0.45)])
// Macro: cuánto arranca ampliado y qué detalle mira (en lados del escudo,
// desde su centro): el arco de arriba a la izquierda.
const LENS = Object.freeze({ zoom: 3.6, detail: [-0.12, -0.26], span: 0.95 })
// Las llegadas: arrancan desde quietas (sin salto de velocidad en el primer
// cuadro) y frenan largo.
const ARRIVE = cubicBezier(0.3, 0, 0.15, 1)

// Cómo llega cada escudo: desde qué profundidad, girado cuánto y corrido
// cuánto. El primero, de más lejos; el segundo, de más cerca.
const ENTRANCES = Object.freeze([
  Object.freeze({ depth: 0.86, rot: 0.24, dx: -70, dy: 24 }),
  Object.freeze({ depth: 1.12, rot: -0.21, dx: 60, dy: -18 }),
])
// Las partículas que orbitan cada escudo. Nacen cuando la cámara ya se abrió
// (en el macro serían manchas sobre el escudo) y llegan desde `spread` veces
// su órbita, en espiral; `turbulence` ondula el radio mientras llegan y en el
// estallido, y `burst` es cuánto más lejos las despide la onda.
const ORBIT = Object.freeze({
  count: 40,
  radius: [0.56, 0.98],
  speed: [0.3, 0.7],
  size: [8, 20],
  alpha: [0.5, 0.95],
  tilt: [0.2, 0.36],
  roll: 0.4,
  birth: [0.4, 0.6],
  spread: 2.6,
  spiral: 1.6,
  turbulence: 0.16,
  burst: 0.85,
})
// El golpe en la luz: cuánto más se encienden el filo y el halo (elegido en
// el laboratorio de la apertura, 09/12: con 1 el golpe no se leía).
const FLARE = 1.35
// Chispas por escudo en el golpe.
const SPARKS = 5

/** Dónde van los escudos: un tercio del ancho cada uno, en la misma altura. */
export function logoStage(scene) {
  const size = Math.round(lerp(0.26, 0.345, scene.options.logoPresence) * WIDTH)
  const gap = Math.round(WIDTH * 0.075)
  if (scene.logos.length < 2) return { size, marks: [{ x: CX, y: LOGO_Y, scale: 1.15 }] }
  const offset = (size + gap) / 2
  return {
    size,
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
  const intro = { emblems, orbits: [] }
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
      size: 26 + ((k * 7) % 12),
    })),
  )
  intro.detail = detailPoint(scene, emblems[0])
  return intro
}

// ---- El tiempo ---------------------------------------------------------------------------

function timesOf(act) {
  const pre = Math.max(0.2, act.impact - act.start)
  const lead = 0.65 * act.tempo
  return {
    pre,
    // Las partículas se cargan en la anticipación.
    attract: { start: act.impact - 0.5 * pre, duration: 0.45 * pre },
    // El portal: empieza medio segundo después del golpe y se superpone ~0,5 s
    // con el atleta.
    exit: { start: act.end - lead, duration: lead + 0.5 * act.tempo },
  }
}

/** El estado de un escudo en `t`: posición, cuerpo, giro, foco, luz y alfa. */
export function emblemAt(scene, emblem, t) {
  const act = scene.timeline.acts.intro
  const { mark, index } = emblem
  const T = act.tempo
  const times = timesOf(act)
  const from = ENTRANCES[index] ?? ENTRANCES[0]
  const side = Math.sign(mark.x - CX)
  // Llegada: profundidad y posición frenan al llegar; el giro, en ida y vuelta
  // suave. Todo quieto un poco antes del golpe (la anticipación).
  const delay = index * 0.15 * T
  const q = phase(t, act.start + 0.06 * times.pre + delay, 0.84 * times.pre - delay)
  const arrive = ARRIVE(q)
  const turn = CURVES.gentle(q)
  // Portal: se abren como puertas y salen de cuadro.
  const exit = phase(t, times.exit.start, times.exit.duration)
  // Pareja (sin el pico de velocidad de `move`): recorren medio cuadro de ancho.
  const through = CURVES.gentle(exit)
  // Vitrina: respiran apenas (el giro arranca en cero: sin salto de velocidad).
  const show = smootherstep(phase(t, act.impact + 0.15, 0.5)) * (1 - through)
  const sway = 0.055 * show * Math.sin((t - act.impact) * 1.3 + index * 1.7)
  const breathe =
    1 + 0.012 * CURVES.gentle(phase(t, act.impact, Math.max(0.1, act.end - act.impact)))
  // El filo: la luz rasante gira de arriba a la izquierda hacia arriba a la
  // derecha; en el portal se va al borde de adentro (de ahí sale el puente).
  const sweep = CURVES.move(phase(t, act.start, act.end - act.start))
  const inner = side < 0 ? 0 : side > 0 ? -Math.PI : -Math.PI / 2
  const light = lerp(lerp(-2.4, -0.75, sweep), inner, through)
  // El golpe en el cuerpo: se recogen apenas en la anticipación (0,3 s), el
  // primario los empuja hacia la cámara (0,12 s) y vuelven solos (~0,6 s).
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
  // La luz ya cruza el primer cuadro (la miniatura nunca es oscura) y termina
  // de encenderlos al asentarse.
  const lit = lerp(0.42, 1, ARRIVE(phase(t, act.start + delay, 0.95 * times.pre)))
  const lens = phase(t, act.start, LENS.span * times.pre)
  // El macro enfoca el detalle del primer escudo: mientras la cámara está
  // encima, ese escudo está en foco y sin halo (si no, el primer cuadro es un
  // logo agrandado y borroso); al abrirse el plano vuelve el foco por distancia.
  const macro = index === 0 ? macroOf(scene, t) : 0
  const shine = phase(t, act.impact + (0.08 + index * 0.14) * T, 0.75 * T)
  return {
    x: mark.x + from.dx * (1 - arrive) + (mark.x - CX) * 2.3 * through,
    y: mark.y + from.dy * (1 - arrive),
    scale:
      mark.scale *
      lerp(from.depth, 1, arrive) *
      breathe *
      (1 + punch * scene.options.impact * scene.profile.impact) *
      (1 + 0.55 * through),
    // Al salir, el borde de adentro viene hacia la cámara, que pasa entre los dos.
    rotY: from.rot * (1 - turn) + sway + side * 0.42 * through,
    // Fuera de foco mientras está lejos; después, solo por velocidad.
    blur:
      Math.max(
        0.45 * (1 - ARRIVE(q)) * (1 - macro),
        0.35 * speedOf(ARRIVE, q),
        // La cámara que se abre también arrastra (poco: con 0,5 el alejamiento
        // se veía fuera de foco, no en movimiento).
        0.3 * speedOf(CURVES.gentle, lens),
        0.9 * speedOf(CURVES.gentle, exit),
      ) * scene.profile.blur,
    alpha:
      (index === 0 ? 1 : smootherstep(clamp01(q * 2.5))) *
      (1 - CURVES.gentle(clamp01((exit - 0.5) / 0.5))),
    lit,
    light,
    rim: (0.22 + 0.2 * lit + 0.9 * flare * scene.profile.bloom) * (1 - 0.3 * show) + 0.55 * through,
    halo: (0.12 + 0.3 * (1 - lit)) * (1 - 0.85 * macro) + 0.7 * flare * scene.profile.bloom,
    shine:
      shine > 0 && shine < 1
        ? {
            at: CURVES.move(shine),
            alpha: Math.sin(Math.PI * shine) * 0.85 * scene.options.impact * scene.profile.bloom,
          }
        : null,
  }
}

/** Cuánto del macro queda: 1 en el primer cuadro, 0 con el plano entero. */
function macroOf(scene, t) {
  return clamp01((lensAt(scene, t).zoom - 1) / (LENS.zoom - 1))
}

/** El detalle donde arranca el macro: el arco de arriba del primer escudo. */
function detailPoint(scene, emblem) {
  const start = emblemAt(scene, emblem, scene.timeline.acts.intro.start)
  const size = emblem.logo.size * start.scale
  return { x: start.x + LENS.detail[0] * size, y: start.y + LENS.detail[1] * size }
}

/** La cámara de la apertura: del detalle al plano entero, sin tocar la firma. */
export function lensAt(scene, t) {
  const act = scene.timeline.acts.intro
  const intro = scene.introAct
  if (!act || !intro?.detail) return { zoom: 1, fx: CX, fy: LOGO_Y }
  const times = timesOf(act)
  // En escala logarítmica: el ritmo del acercamiento es parejo a la vista.
  const c = CURVES.gentle(phase(t, act.start, LENS.span * times.pre))
  return {
    zoom: Math.exp(lerp(Math.log(LENS.zoom), 0, c)),
    fx: lerp(intro.detail.x, CX, c),
    fy: lerp(intro.detail.y, LOGO_Y, c),
  }
}

/**
 * El aire de la apertura para el polvo del motor: la cámara macro (parallax:
 * cada plano se amplía según su profundidad), la carga (el polvo se acerca al
 * centro) y el portal (el polvo se abre al avanzar la cámara).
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
    lens: lensAt(scene, t).zoom,
    pull: 70 * load * (1 - release),
    warp: 0.22 * CURVES.gentle(phase(t, times.exit.start, times.exit.duration)),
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
    ctx.globalAlpha *= Math.min(1, s.halo)
    const w = logo.side * s.scale
    ctx.drawImage(logo.halo, s.x - (w * cos) / 2, s.y - w / 2, w * cos, w)
    ctx.restore()
  }
  // El canto: asoma del lado que se acerca (como el lomo de un libro que se
  // gira), solo mientras está girado.
  const turn = Math.sin(s.rotY)
  if (Math.abs(turn) > 0.02) {
    const edge = projected(emblem.edge, emblem.edgeView, s, 1)
    for (let j = EDGE_STEPS; j >= 1; j -= 1) {
      const off = -(j / EDGE_STEPS) * EDGE_DEPTH * logo.size * s.scale * turn
      drawCentered(ctx, edge, s.x + off, s.y)
    }
  }
  composeFace(emblem, s)
  drawCentered(ctx, projected(emblem.temp, emblem.scratch, s, emblem.res), s.x, s.y)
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
  const calm = 1 - 0.55 * smootherstep(phase(t, act.impact + 0.35, 0.9))
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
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
      // Estela: dos muestras de antes, solo cuando van rápido (la carga).
      const before = orbitPoint(scene, emblem, s, p, t - 0.03, release)
      if (Math.hypot(at.x - before.x, at.y - before.y) > 5) {
        for (const [k, weight] of [
          [1, 0.3],
          [2, 0.14],
        ]) {
          const ghost = orbitPoint(scene, emblem, s, p, t - 0.03 * k, release)
          ctx.globalAlpha = alpha * weight
          ctx.drawImage(scene.mote, ghost.x - size / 2, ghost.y - size / 2, size, size)
        }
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
  if (!intro || !act || t > act.end + 0.8) return
  const states = intro.emblems.map((emblem) => emblemAt(scene, emblem, t))
  if (states.every((s) => s.alpha <= 0.002)) return
  const lens = lensAt(scene, t)
  ctx.save()
  if (lens.zoom > 1.0005) {
    ctx.translate(CX, LOGO_Y)
    ctx.scale(lens.zoom, lens.zoom)
    ctx.translate(-lens.fx, -lens.fy)
  }
  drawOrbits(ctx, scene, states, t, false)
  intro.emblems.forEach((emblem, index) => drawEmblem(ctx, emblem, states[index]))
  drawOrbits(ctx, scene, states, t, true)
  drawSparks(ctx, scene, states, t)
  ctx.restore()
}
