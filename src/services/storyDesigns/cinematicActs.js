import { storyKit as K } from '../storyCardService.js'
import { CURVES, smootherstep } from './cinematicMotion.js'

/**
 * Gala cinematográfica, modo Estético — Acto III, la cuenta regresiva.
 *
 * FALTAN / N / DÍAS, limpia y gigante. La línea de corte por la que salió el
 * apellido (Acto II) se cierra hacia el centro mientras entra FALTAN: es la
 * anticipación. En el impacto la línea destella y el número aparece ENTERO,
 * con escala, alfa y desenfoque de movimiento: nunca recortado por una
 * máscara (la mitad de arriba de un 3 se lee como un 7). Su contorno sale como
 * un eco y queda detrás, translúcido; después se asienta DÍAS. Sale con la
 * cámara atravesando el número, rumbo al cierre (cinematicFinale.js), que
 * reusa las capas y los perfiles de este archivo.
 *
 * El motor (cinematic.js) aplica la cámara, la luz, el bloom y la viñeta: acá
 * solo se dibuja el contenido. Lo pesado (texto con material, contornos,
 * versiones desenfocadas) se dibuja una vez en `build*`; por cuadro solo se
 * compone con drawImage.
 */

const {
  WIDTH,
  CX,
  ICE,
  phase,
  clamp01,
  lerp,
  easeOutCubic,
  easeOutQuint,
  easeOutExpo,
  easeInCubic,
  easeInOutSine,
} = K

// Ancho útil del texto.
const TEXT_WIDTH = 900

// La línea de corte que comparten el Acto II (el apellido sale por ella) y la
// cuenta (de ella nace el número). Es el centro del escenario.
export const CUT_Y = 1000

// ---- Perfiles ------------------------------------------------------------------
//
// Cada perfil tiene su propia coreografía, no otra velocidad del mismo video.
// Cuenta:
//   from: escala con la que entra el número · land: cuánto tarda en aterrizar
//   blur: desenfoque de movimiento al entrar y al salir · flare: destello sobre
//   la línea · echo: brillo del pulso de luz del golpe · collapse: el destello
//   de la línea cuando el número termina de irse · recede: cuánto se aleja el
//   número al salir (escala pareja, nunca se aplasta) · overshoot: el número
//   se pasa apenas y vuelve (solo intenso)
// Cierre (cinematicFinale.js):
//   rise: lo que tarda el primer renglón en subir · fall: lo que tarda el
//   último en caer · settle: escala del título al llegar · flare: destello ·
//   focus: lo que tardan los escudos en enfocarse
// Las claves son los ids de perfil del motor (`scene.profile.id`).
const PROFILES = Object.freeze({
  elegante: {
    count: {
      from: 1.07,
      land: 0.36,
      blur: 0.35,
      flare: 0.3,
      echo: 0.2,
      collapse: 0.12,
      recede: 0.08,
      overshoot: 0,
      sheen: 0.42,
    },
    finale: { rise: 0.95, fall: 0.5, settle: 1.025, flare: 0.35, focus: 0.9 },
  },
  cinematico: {
    count: {
      from: 1.18,
      land: 0.24,
      blur: 0.8,
      flare: 0.65,
      echo: 0.38,
      collapse: 0.3,
      recede: 0.12,
      overshoot: 0,
      sheen: 0.34,
    },
    finale: { rise: 0.75, fall: 0.3, settle: 1.05, flare: 0.7, focus: 0.7 },
  },
  intenso: {
    count: {
      from: 1.34,
      land: 0.15,
      blur: 1,
      flare: 0.95,
      echo: 0.55,
      collapse: 0.55,
      recede: 0.16,
      overshoot: 0.02,
      sheen: 0.24,
    },
    finale: { rise: 0.55, fall: 0.2, settle: 1.075, flare: 1, focus: 0.5 },
  },
})

/** La coreografía del perfil (`scene.profile` o su id; cinemático si no se reconoce). */
export function actProfile(profile) {
  return PROFILES[profile?.id ?? profile] ?? PROFILES.cinematico
}

// ---- Capas pre-dibujadas ------------------------------------------------------

function canvasOf(width, height) {
  return K.makeCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)))
}

/**
 * Versión desenfocada de una capa: se achica y se vuelve a agrandar. Sirve en
 * todos los navegadores (Safari no tiene `ctx.filter` en el lienzo) y cuesta
 * una vez por escena. Se achica de a mitades y se agranda de a dobles: con el
 * lienzo acelerado de Chrome (el que codifica el video) un solo salto grande
 * no promedia los píxeles y el desenfoque sale en bloques.
 */
export function softened(source, factor) {
  const target = {
    w: Math.max(1, Math.round(source.width / factor)),
    h: Math.max(1, Math.round(source.height / factor)),
  }
  const step = (from, w, h) => {
    const next = canvasOf(w, h)
    const nctx = next.getContext('2d')
    nctx.imageSmoothingEnabled = true
    nctx.imageSmoothingQuality = 'high'
    nctx.drawImage(from, 0, 0, w, h)
    return next
  }
  let current = source
  const sizes = []
  while (current.width / 2 >= target.w && current.height / 2 >= target.h) {
    sizes.push([current.width, current.height])
    current = step(
      current,
      Math.max(1, Math.round(current.width / 2)),
      Math.max(1, Math.round(current.height / 2)),
    )
  }
  if (current.width !== target.w || current.height !== target.h) {
    sizes.push([current.width, current.height])
    current = step(current, target.w, target.h)
  }
  // De vuelta por los mismos tamaños, al revés, hasta el original.
  while (sizes.length) {
    const [w, h] = sizes.pop()
    current = step(current, w, h)
  }
  return current
}

/**
 * Un renglón display dibujado una vez. `fill` es un color o un material
 * (función que recibe el contexto, la línea de base y el tamaño). El punto de
 * anclaje es la línea de base, centrada en x; `cap` es el alto de mayúscula.
 */
export function textSprite(
  measure,
  text,
  { weight, size, family, fill, spacing = 0, stroke = 0, pad = 0 },
) {
  const font = `${weight} ${size}px ${family}`
  measure.font = font
  measure.letterSpacing = '0px'
  const metrics = measure.measureText(text)
  const cap = measure.measureText('H').actualBoundingBoxAscent || size * 0.7
  const width = K.trackedWidth(measure, text, spacing)
  const ascent = Math.max(cap, metrics.actualBoundingBoxAscent || cap)
  const descent = Math.max(0, metrics.actualBoundingBoxDescent || 0)
  const margin = pad || Math.ceil(size * 0.12) + stroke
  const canvas = canvasOf(width + margin * 2, ascent + descent + margin * 2)
  // En CPU: Chrome rasteriza el texto por GPU o por CPU según los lienzos vivos
  // al armar la escena, y dos armados seguidos daban bytes distintos (la imagen
  // fija no coincidía con el último cuadro del video).
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const baseline = margin + ascent
  ctx.font = font
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`
  const paint = typeof fill === 'function' ? fill(ctx, baseline, size) : fill
  if (stroke) {
    ctx.lineWidth = stroke
    ctx.lineJoin = 'round'
    ctx.strokeStyle = paint
    ctx.strokeText(text, margin, baseline)
  } else {
    ctx.fillStyle = paint
    ctx.fillText(text, margin, baseline)
  }
  return { canvas, width, cap, size, baseline, left: margin }
}

export const metalFill = (color) => (ctx, baseline, size) => K.metal(ctx, color, baseline, size)

// La cifra tallada: satinado direccional (la luz entra de arriba a la izquierda,
// como la banda de reflejo de toda la pieza) y un canto en acero que asoma
// hacia abajo a la derecha, del 2 % del cuerpo. Sin biseles ni sombras duras:
// se lee como una pieza, no como un número en 3D.
const SCULPT = Object.freeze({
  stops: Object.freeze([
    [0, '#ffffff'],
    [0.36, '#f0f5f9'],
    [0.62, '#cbd8e4'],
    [1, '#8ea5b9'],
  ]),
  depth: 0.02,
  near: [96, 116, 138], // el canto junto a la cara
  far: [20, 32, 48], // el fondo del canto
})

function sculptFill(ctx, baseline, size) {
  const gradient = ctx.createLinearGradient(0, baseline - size * 0.76, size * 0.34, baseline)
  for (const [at, color] of SCULPT.stops) gradient.addColorStop(at, color)
  return gradient
}

/** Un renglón display tallado: la cara de `textSprite` sobre su canto. */
export function sculptedSprite(measure, text, options) {
  const face = textSprite(measure, text, { ...options, fill: sculptFill })
  const steps = Math.max(2, Math.round(options.size * SCULPT.depth))
  const canvas = canvasOf(face.canvas.width, face.canvas.height)
  // En CPU, como la cara (ver textSprite).
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.font = `${options.weight} ${options.size}px ${options.family}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${options.spacing ?? 0}px`
  for (let k = steps; k >= 1; k -= 1) {
    const mix = k / steps
    const [r, g, b] = SCULPT.near.map((value, i) => Math.round(lerp(value, SCULPT.far[i], mix)))
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`
    ctx.fillText(text, face.left + k * 0.5, face.baseline + k)
  }
  ctx.drawImage(face.canvas, 0, 0)
  return { ...face, canvas }
}

/**
 * Dibuja una capa con su línea de base en (x, y), escalada `scale` alrededor
 * de (ox, oy) (por defecto, el centro de su caja de mayúscula).
 */
export function drawSprite(
  ctx,
  sprite,
  x,
  y,
  { alpha = 1, scale = 1, image = sprite.canvas, ox = x, oy = y - sprite.cap / 2 } = {},
) {
  if (alpha <= 0.002) return
  ctx.save()
  ctx.globalAlpha = Math.min(1, alpha)
  if (scale !== 1) {
    ctx.translate(ox, oy)
    ctx.scale(scale, scale)
    ctx.translate(-ox, -oy)
  }
  ctx.drawImage(image, x - sprite.left - sprite.width / 2, y - sprite.baseline)
  ctx.restore()
}

/** La misma capa nítida y desenfocada, mezcladas según `blur` (0 nítida, 1 desenfocada). */
export function drawFocused(ctx, sprite, x, y, { alpha, scale, blur, ox, oy }) {
  const b = clamp01(blur)
  if (b < 0.98) drawSprite(ctx, sprite, x, y, { alpha: alpha * (1 - b), scale, ox, oy })
  if (b > 0.02 && sprite.soft)
    drawSprite(ctx, sprite, x, y, { alpha: alpha * b, scale, image: sprite.soft, ox, oy })
}

// ---- Fechas --------------------------------------------------------------------

/**
 * "12–13 dic 2026" → { range: '12—13 DIC', year: '2026' }; "28 nov – 2 dic
 * 2026" → { range: '28 NOV — 2 DIC', year: '2026' }. Sin año en la fecha usa
 * `fallbackYear` (el del título). Sin fecha, todo vacío: no se inventa.
 */
export function posterDateParts(dateLine, fallbackYear = '') {
  const text = String(dateLine ?? '')
    .trim()
    .toUpperCase()
  const match = /^(.*?)[\s,]*((?:19|20)\d{2})$/.exec(text)
  const body = (match ? match[1] : text).trim()
  const range = body
    .replace(/(\d)\s*[–—-]\s*(\d)/g, '$1—$2')
    .replace(/\s+[–—-]\s+/g, ' — ')
    .replace(/\s+/g, ' ')
  return { range, year: match ? match[2] : String(fallbackYear ?? '').trim() }
}

// ---- Acto III · La cuenta regresiva ------------------------------------------

// Medidas: el número es el protagonista del escenario; FALTAN y DÍAS son su
// marco, a la misma distancia de él.
const COUNT = Object.freeze({
  size: 1100, // tope del cuerpo del número (un 3 mide ~770 px de alto)
  width: 900, // ancho máximo de las cifras
  word: 60, // cuerpo de FALTAN / DÍAS
  wordTrack: 16, // espaciado asentado de las palabras
  wordSpread: 1.14, // la palabra entra abierta y se cierra hasta su espaciado
  gap: 72, // aire entre el número y cada palabra
  echo: 1.22, // escala hasta la que se abre el pulso de luz del golpe
  push: 0.045, // lo que la cámara se acerca al número mientras está quieto
  exit: 0.8, // lo que tarda la salida (el número se aleja y se disuelve hacia la línea)
  handoff: 0.3, // medio ancho de la línea que recibe el cierre, en anchos de cuadro
  textOnly: 300, // tope del cuerpo de "ES HOY" / "ES MAÑANA"
})

// La revelación del número (11/12, reemplaza los números que rodaban en la
// de 20 s: mostraban cifras que no eran la cuenta). Siempre es el número
// verdadero: primero su contorno, en profundidad, que una luz recorre; después
// la cara maciza que la luz direccional va llenando y que queda entera justo
// en el golpe. `outline`: grosor del contorno · `from`: de qué escala llega el
// contorno · `fill`: cuánto antes del golpe empieza a llenarse (s, tempo 1) ·
// `edge`: ancho del frente de luz (px).
const REVEAL = Object.freeze({ outline: 3, from: 1.12, fill: 0.42, edge: 70, run: 0.32 })

// Lo que tarda la línea de un acto en reemplazar a la del anterior (el
// anterior la apaga en ese mismo tramo).
const LINE_HANDOVER = 0.15

// FALTAN / DÍAS: una capa por letra, porque entran como el «COMPITO EN…» del
// cierre (un solo lenguaje en todo el video): cada letra sube desde su línea
// de base, empezando por las del centro, mientras la palabra entera se cierra.
function countWord(measure, text, fonts) {
  if (!text) return null
  const font = `500 ${COUNT.word}px ${fonts.display}`
  const chars = Array.from(text)
  const sprites = chars.map((char) =>
    char.trim()
      ? textSprite(measure, char, {
          weight: 500,
          size: COUNT.word,
          family: fonts.display,
          fill: ICE,
        })
      : null,
  )
  measure.font = font
  measure.letterSpacing = '0px'
  const cap = measure.measureText('H').actualBoundingBoxAscent || COUNT.word * 0.7
  const edge = (index) =>
    measure.measureText(chars.slice(0, index).join('')).width + index * COUNT.wordTrack
  const left = CX - (edge(chars.length) - COUNT.wordTrack) / 2
  // De izquierda a derecha: desde el centro hacia afuera, a mitad de camino
  // FALTAN se leía «ALTA» (otra palabra) y DÍAS, «ÍA».
  const letters = sprites
    .map((sprite, index) =>
      sprite
        ? {
            sprite,
            soft: softened(sprite.canvas, 7),
            x: left + edge(index) + sprite.width / 2,
            order: index / Math.max(1, chars.length - 1),
          }
        : null,
    )
    .filter(Boolean)
  return { text, cap, letters }
}

/**
 * Prepara la cuenta. Devuelve null sin cuenta regresiva (torneo sin fecha o ya
 * jugado): el acto no existe y el motor no le da lugar.
 */
export function buildCountAct(scene, measure) {
  const countdown = scene.texts?.countdown
  if (!countdown || !String(countdown.text ?? '').trim()) return null
  const { display } = scene.fonts
  const value = String(countdown.value ?? '').trim()
  // El número nace en la línea por la que salió el apellido (en el centro del
  // escenario si el Acto II no la expone o si cae lejos de él).
  const lineY = Math.round(Math.min(1100, Math.max(880, scene.athleteAct?.exit?.y ?? CUT_Y)))
  // El bloom y el retroceso de cámara del golpe salen del centro del número.
  scene.focus ??= {}
  scene.focus.count = { fx: CX, fy: lineY, x: CX, y: lineY }

  if (!value) {
    // "ES HOY" / "MAÑANA COMPITO": las palabras son el protagonista, enteras.
    // Si la frase no entra en una línea ("COMPITO EL DOMINGO"), la última
    // palabra queda de protagonista y el resto va arriba, chico, como FALTAN.
    const full = String(countdown.text).toUpperCase().trim()
    const fit = (text) =>
      K.fitSize(measure, text, {
        weight: 600,
        family: display,
        size: COUNT.textOnly,
        minSize: 120,
        maxWidth: TEXT_WIDTH,
        spacing: 4,
      })
    const fits = (text, size) => {
      measure.font = `600 ${size}px ${display}`
      measure.letterSpacing = '4px'
      const width = measure.measureText(text).width
      measure.letterSpacing = '0px'
      return width <= TEXT_WIDTH
    }
    const cut = full.lastIndexOf(' ')
    const split = cut > 0 && !fits(full, fit(full))
    const text = split ? full.slice(cut + 1) : full
    const size = fit(text)
    const hero = sculptedSprite(measure, text, {
      weight: 600,
      size,
      family: display,
      spacing: 4,
    })
    hero.soft = softened(hero.canvas, 14)
    hero.glow = softened(hero.canvas, 36)
    hero.sheen = canvasOf(hero.canvas.width, hero.canvas.height)
    const baseline = lineY + hero.cap / 2
    return {
      hero,
      before: split ? countWord(measure, full.slice(0, cut).trim(), scene.fonts) : null,
      after: null,
      lineY,
      baseline,
      beforeY: baseline - hero.cap - COUNT.gap,
      exitLine: exitLine(scene, lineY),
    }
  }

  const size = K.fitSize(measure, value, {
    weight: 600,
    family: display,
    size: COUNT.size,
    minSize: 300,
    maxWidth: COUNT.width,
  })
  const hero = sculptedSprite(measure, value, {
    weight: 600,
    size,
    family: display,
  })
  // Dos desenfoques: uno corto para el movimiento y uno ancho para el pulso
  // de luz del golpe (con el corto, el pulso se leía como una copia corrida).
  hero.soft = softened(hero.canvas, 16)
  hero.glow = softened(hero.canvas, 40)
  hero.sheen = canvasOf(hero.canvas.width, hero.canvas.height)
  const baseline = lineY + hero.cap / 2
  hero.outline = outlinedSprite(hero, value, { weight: 600, size, family: display })
  const before = countWord(
    measure,
    String(countdown.before ?? '')
      .trim()
      .toUpperCase(),
    scene.fonts,
  )
  const after = countWord(
    measure,
    String(countdown.after ?? '')
      .trim()
      .toUpperCase(),
    scene.fonts,
  )
  return {
    hero,
    before,
    after,
    lineY,
    baseline,
    beforeY: baseline - hero.cap - COUNT.gap,
    afterY: baseline + COUNT.gap + (after?.cap ?? 0),
    exitLine: exitLine(scene, lineY),
  }
}

/** El contorno del número, en una capa del tamaño de su cara (misma caja). */
function outlinedSprite(face, text, { weight, size, family }) {
  const canvas = canvasOf(face.canvas.width, face.canvas.height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.font = `${weight} ${size}px ${family}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = 'rgb(236, 246, 255)'
  ctx.lineWidth = REVEAL.outline
  ctx.strokeText(text, face.left, face.baseline)
  return canvas
}

/**
 * La línea que el número deja al plegarse: el cierre la toma encendida en
 * `at` (el comienzo de su acto) y la apaga la cuenta en los 0,15 s siguientes.
 */
function exitLine(scene, y) {
  const at = scene.timeline?.acts?.count?.end ?? null
  return { y, half: Math.round(WIDTH * COUNT.handoff), at, handover: LINE_HANDOVER }
}

/**
 * Los momentos de la cuenta dentro de su acto `{ start, impact, end }`, para el
 * perfil dado. Puros: los usan el dibujo y los tests.
 */
export function countActTimes(act, profile = 'cinematico') {
  const p = actProfile(profile).count
  const pre = Math.max(0.2, act.impact - act.start)
  const after = Math.max(0.4, act.end - act.impact)
  const land = Math.min(p.land, pre * 0.6)
  // En 20 s (tempo > 1) las entradas, el pulso, el satinado y la salida van
  // más lentos; el aterrizaje no: es el golpe.
  const k = Math.max(1, act.tempo ?? 1)
  // La salida es una transición de escena (~0,7 s), nunca menos de 0,45 s:
  // irse en pocos cuadros es un salto de luz fuera de golpe.
  const exit = Math.min(COUNT.exit * k, Math.max(0.45, after * 0.42))
  // El barrido satinado: una sola pasada mientras el número está quieto; puede
  // seguir en el primer tramo de la salida, cuando la cifra apenas se aleja.
  // Si no hay tiempo, no hay barrido.
  // Arranca cuando se apagó el pulso del golpe y DÍAS ya va por la mitad.
  const settled =
    act.impact +
    Math.max(
      Math.min(0.6 * k, after * 0.4),
      Math.min(0.2, after * 0.12) + Math.min(0.25, after * 0.15),
    )
  const sheenSpan = Math.min(1.2 * k, act.end - exit * 0.6 - settled)
  return {
    words: { start: act.start, duration: Math.min(0.55 * k, pre * 0.85) },
    line: { start: act.start, end: act.impact },
    land: { start: act.impact - land, end: act.impact },
    // La revelación del número verdadero: desde que FALTAN va por la mitad
    // hasta el golpe (en la de 20 s, más larga: más tiempo de contorno).
    reveal: { start: act.start + Math.min(0.55 * k, pre * 0.85) * 0.5, end: act.impact },
    after: {
      start: act.impact + Math.min(0.2, after * 0.12),
      duration: Math.min(0.5 * k, after * 0.3),
    },
    echo: { start: act.impact, duration: Math.min(0.6 * k, after * 0.4) },
    exit: { start: act.end - exit, end: act.end },
    sheen: sheenSpan >= 0.45 ? { start: settled, duration: sheenSpan } : null,
  }
}

/** La línea de corte que se cierra hacia el centro y destella en el golpe. */
export function drawCutLine(ctx, y, half, alpha) {
  if (alpha <= 0.01 || half <= 1) return
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  const across = ctx.createLinearGradient(CX - half, 0, CX + half, 0)
  across.addColorStop(0, 'rgba(117, 191, 234, 0)')
  across.addColorStop(0.5, 'rgba(245, 250, 255, 1)')
  across.addColorStop(1, 'rgba(117, 191, 234, 0)')
  ctx.fillStyle = across
  ctx.globalAlpha = 0.85 * alpha
  ctx.fillRect(CX - half, y - 1, half * 2, 2)
  ctx.globalAlpha = 0.18 * alpha
  ctx.fillRect(CX - half, y - 6, half * 2, 12)
  ctx.restore()
}

export function drawCountAct(ctx, scene, t) {
  const act = scene.countAct
  const span = scene.timeline?.acts?.count
  if (!act || !span || t < span.start) return
  // Pasado el acto solo queda la línea, que se apaga mientras el cierre
  // enciende la suya en el mismo lugar.
  if (t > span.end) {
    const gone = phase(t, span.end, LINE_HANDOVER)
    if (gone < 1) drawCutLine(ctx, act.lineY, act.exitLine.half, 1 - gone)
    return
  }
  const p = actProfile(scene.profile).count
  const times = countActTimes(span, scene.profile)
  const { hero } = act
  const y = act.baseline

  // La salida: las palabras se cierran hacia la línea y se apagan; el número
  // se aleja en profundidad (escala pareja: nunca se aplasta) mientras se
  // disuelve en la bruma de arriba hacia abajo, y en su base queda la línea
  // encendida, que se abre: de esa misma línea nace el título del cierre. Es
  // distinta de la salida de los escudos (la cámara los atraviesa): dos
  // salidas seguidas iguales se leían como plantilla.
  const u = phase(t, times.exit.start, times.exit.end - times.exit.start)
  const depth = u > 0 ? CURVES.gentle(u) : 0
  const words = CURVES.gentle(clamp01(u / 0.6))
  const fade = 1 - words

  // Anticipación: la línea del apellido (la apaga el Acto II en sus primeros
  // 0,15 s; esta entra encima en el mismo tramo) se cierra hacia el centro,
  // cada vez más rápido y más brillante, y destella en el golpe.
  const closing = phase(t, times.line.start, times.line.end - times.line.start)
  if (t < span.impact) {
    const handover = phase(t, span.start, LINE_HANDOVER)
    drawCutLine(
      ctx,
      act.lineY,
      lerp(WIDTH * 0.42, 18, easeInCubic(closing)),
      handover * lerp(0.6, 1, closing),
    )
  }
  const since = t - span.impact
  if (since >= 0 && since < 0.9) {
    K.drawFlare(
      ctx,
      CX,
      act.lineY,
      Math.exp(-since * 4.5) * p.flare,
      lerp(140, WIDTH * 0.44, easeOutExpo(clamp01(since / 0.3))),
    )
  }

  // Las palabras: FALTAN se asienta cerrando el espaciado durante la
  // anticipación; DÍAS, después del golpe.
  drawCountWord(ctx, act.before, act.beforeY, times.words, t, fade, -words)
  drawCountWord(ctx, act.after, act.afterY, times.after, t, fade, words)

  // Antes del golpe, la revelación: contorno en profundidad y la cara que
  // la luz llena (intenso: el contorno destella y el número cae de golpe).
  const mode = scene.direction?.count ?? 'sculpt'
  if (hero.outline && t < span.impact + 0.35) drawReveal(ctx, scene, hero, y, times.reveal, t, mode)
  if (hero.outline && mode !== 'slam' && t < span.impact) {
    drawFill(ctx, scene, hero, y, span, t, mode)
    return
  }

  // El número: entra entero en el aterrizaje (escala, alfa y desenfoque de
  // movimiento), se queda acercándose apenas y sale plegándose en la línea.
  const landing =
    hero.outline && mode !== 'slam'
      ? 1
      : phase(t, times.land.start, times.land.end - times.land.start)
  if (landing <= 0) return
  const settle = easeOutQuint(phase(t, span.impact, 0.5))
  let scale = lerp(p.from, 1, easeOutExpo(landing))
  // Intenso: se pasa apenas al aterrizar y vuelve.
  if (p.overshoot && landing >= 1)
    scale = 1 - p.overshoot * Math.sin(Math.PI * Math.min(1, settle * 1.4)) * (1 - settle)
  const hold = easeInOutSine(phase(t, span.impact, times.exit.start - span.impact))
  scale *= 1 + COUNT.push * hold
  const alpha = clamp01(landing * 1.6)
  // Desenfocado mientras viaja; nítido del todo en el golpe (es el cuadro más
  // limpio del acto) y otra vez apenas desenfocado mientras se aleja.
  const blur = Math.max(p.blur * (1 - clamp01(landing / 0.7)), depth * 0.6 * p.blur)
  const away = scale * lerp(1, 1 - p.recede, depth)

  if (u <= 0) drawFocused(ctx, hero, CX, y, { alpha, scale, blur, ox: CX, oy: y - hero.cap / 2 })
  else drawReceding(ctx, act, { scale: away, u, blur, p })
  if (times.sheen) {
    const s = phase(t, times.sheen.start, times.sheen.duration)
    if (s > 0 && s < 1) drawSheen(ctx, hero, y, away, s, p.sheen * (1 - CURVES.move(u)))
  }

  // El eco: en el golpe, un pulso de luz con la forma de la cifra se abre
  // desde ella y se apaga (la onda del impacto es el número, no un aro). Un
  // contorno fino quieto detrás se leía como error de impresión.
  const e = phase(t, times.echo.start, times.echo.duration)
  if (since >= 0 && e < 1) {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    drawSprite(ctx, hero, CX, y, {
      alpha: p.echo * (1 - easeOutCubic(e)) * (1 - depth),
      scale: scale * lerp(1, COUNT.echo, easeOutCubic(e)),
      image: hero.glow,
      ox: CX,
      oy: y - hero.cap / 2,
    })
    ctx.restore()
  }
}

/**
 * El contorno del número verdadero: llega en profundidad (de `REVEAL.from` a
 * su escala) y una luz lo recorre en diagonal; se apaga cuando la cara lo
 * llena. Intenso: un destello corto del contorno justo antes de que caiga.
 */
function drawReveal(ctx, scene, hero, y, span, t, mode) {
  const q = phase(t, span.start, span.end - span.start)
  if (q <= 0) return
  const slam = mode === 'slam'
  const after = phase(t, span.end, 0.35)
  const fill = slam ? smootherstep(clamp01((q - 0.7) / 0.3)) : clamp01(q)
  const alpha =
    (slam ? 0.85 * smootherstep(clamp01(q / 0.15)) : 0.55 * smootherstep(clamp01(q / 0.3))) *
    (1 - smootherstep(after)) *
    (slam ? 1 - 0.6 * fill : 1 - 0.5 * fill)
  if (alpha <= 0.01) return
  const scale = lerp(REVEAL.from, 1, CURVES.move(q))
  const box = spriteBox(hero, CX, y)
  ctx.save()
  ctx.translate(CX, y - hero.cap / 2)
  ctx.scale(scale, scale)
  ctx.translate(-CX, -(y - hero.cap / 2))
  ctx.globalAlpha = alpha
  ctx.drawImage(hero.outline, box.x, box.y)
  // La luz que lo recorre: una franja diagonal que cruza la cifra.
  const run = phase(q, 0.05, slam ? 0.6 : 0.8)
  if (run > 0 && run < 1) {
    ctx.beginPath()
    diagonalBand(ctx, box, lerp(-0.25, 1.25, CURVES.move(run)), REVEAL.run)
    ctx.clip()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = Math.min(1, alpha * 1.8) * Math.sin(Math.PI * run)
    ctx.drawImage(hero.outline, box.x, box.y)
    ctx.drawImage(hero.outline, box.x, box.y)
  }
  ctx.restore()
}

/**
 * La cara del número que la luz llena antes del golpe: un frente diagonal
 * (de abajo a la izquierda hacia arriba a la derecha, la dirección de la luz
 * de toda la pieza) con un filo encendido. Elegante: la cara aparece por
 * luz, sin frente. En el golpe, entera y nítida.
 */
function drawFill(ctx, scene, hero, y, span, t, mode) {
  const k = Math.max(1, span.tempo ?? 1)
  const f = phase(t, span.impact - REVEAL.fill * k, REVEAL.fill * k)
  if (f <= 0) return
  const box = spriteBox(hero, CX, y)
  const scale = lerp(1.025, 1, CURVES.move(f))
  ctx.save()
  ctx.translate(CX, y - hero.cap / 2)
  ctx.scale(scale, scale)
  ctx.translate(-CX, -(y - hero.cap / 2))
  if (mode === 'light') {
    ctx.globalAlpha = smootherstep(f)
    ctx.drawImage(hero.canvas, box.x, box.y)
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = 0.5 * Math.sin(Math.PI * f)
    ctx.drawImage(hero.glow, box.x, box.y, hero.canvas.width, hero.canvas.height)
    ctx.restore()
    return
  }
  // La cara entera se enciende a la vez (un frente que la recorta a medias
  // mostraba otra cifra: la mitad de arriba de un 3 se lee como un 7) y un
  // filo de luz diagonal la cruza mientras se llena.
  ctx.globalAlpha = smootherstep(f)
  ctx.drawImage(hero.canvas, box.x, box.y)
  const run = phase(f, 0.1, 0.9)
  if (run > 0 && run < 1) {
    ctx.beginPath()
    diagonalBand(ctx, box, lerp(-0.2, 1.2, CURVES.move(run)), REVEAL.edge / (box.w + 0.5 * box.h))
    ctx.clip()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = 0.85 * Math.sin(Math.PI * run) * smootherstep(f)
    ctx.drawImage(hero.canvas, box.x, box.y)
    ctx.drawImage(hero.glow, box.x, box.y, hero.canvas.width, hero.canvas.height)
  }
  ctx.restore()
}

/** La caja de una capa con su línea de base en (x, y). */
function spriteBox(sprite, x, y) {
  return {
    x: x - sprite.left - sprite.width / 2,
    y: y - sprite.baseline,
    w: sprite.canvas.width,
    h: sprite.canvas.height,
  }
}

/**
 * Una franja diagonal sobre la caja (paralela a la luz: inclinada hacia la
 * derecha arriba), centrada en `at` (0 a 1 del recorrido) y de ancho `width`
 * (fracción del recorrido). Agrega el camino; quien llama hace el clip.
 */
function diagonalBand(ctx, box, at, width) {
  const slope = 0.5 * box.h
  const travel = box.w + slope
  const a = box.x - slope + (at - width / 2) * travel
  const b = box.x - slope + (at + width / 2) * travel
  ctx.moveTo(a, box.y + box.h)
  ctx.lineTo(a + slope, box.y)
  ctx.lineTo(b + slope, box.y)
  ctx.lineTo(b, box.y + box.h)
  ctx.closePath()
}

/**
 * Una palabra de la cuenta entrando como el «COMPITO EN…» del cierre: cada
 * letra sube desde su línea de base (recortada ahí, como si saliera de una
 * ranura de luz), las del centro primero, con una estela desenfocada que se
 * apaga al llegar; la palabra entera se cierra de `wordSpread` a su espaciado.
 * `exit` (0 a 1) la acerca a la línea del número al salir: FALTAN baja y DÍAS
 * sube (el signo dice hacia dónde).
 */
function drawCountWord(ctx, word, y, { start, duration }, t, fade, exit) {
  if (!word) return
  const spread = lerp(COUNT.wordSpread, 1, easeOutCubic(phase(t, start, duration)))
  const baseline = y + exit * -46
  for (const letter of word.letters) {
    // Una ola corta: la palabra sube casi entera y se lee desde el comienzo.
    const q = phase(t, start + letter.order * duration * 0.2, duration * 0.8)
    const alpha = clamp01(q * 3) * fade * 0.92
    if (alpha <= 0.002) continue
    const rise = CURVES.reveal(q)
    const x = CX + (letter.x - CX) * spread
    const drop = (1 - rise) * word.cap * 1.05
    ctx.save()
    if (rise < 1) {
      ctx.beginPath()
      ctx.rect(
        x - letter.sprite.width,
        baseline - word.cap * 2,
        letter.sprite.width * 2,
        word.cap * 2 + 4,
      )
      ctx.clip()
      for (const k of [1 / 3, 2 / 3]) {
        drawSprite(ctx, letter.sprite, x, baseline + drop + k * 40 * (1 - rise), {
          alpha: alpha * 0.4 * (1 - k) * (1 - rise),
          image: letter.soft,
        })
      }
    }
    drawSprite(ctx, letter.sprite, x, baseline + drop, { alpha })
    ctx.restore()
  }
}

/**
 * El barrido satinado: una franja de luz en diagonal que recorre la cifra una
 * sola vez mientras está quieta (recortada a su forma; entra y sale sin
 * corte). Es el brillo del metal, no un destello: no cambia la luz del cuadro.
 */
function drawSheen(ctx, hero, y, scale, s, strength) {
  const layer = hero.sheen
  const lctx = layer?.getContext('2d')
  if (!lctx || strength <= 0) return
  const { width: w, height: h } = layer
  const dx = 1 / Math.hypot(1, 0.45)
  const dy = 0.45 * dx
  const band = w * 0.22
  const center = lerp(-band, w * dx + h * dy + band, easeInOutSine(s))
  const gradient = lctx.createLinearGradient(
    (center - band) * dx,
    (center - band) * dy,
    (center + band) * dx,
    (center + band) * dy,
  )
  gradient.addColorStop(0, 'rgba(235, 245, 255, 0)')
  gradient.addColorStop(0.5, 'rgba(235, 245, 255, 1)')
  gradient.addColorStop(1, 'rgba(235, 245, 255, 0)')
  lctx.globalCompositeOperation = 'source-over'
  lctx.clearRect(0, 0, w, h)
  lctx.fillStyle = gradient
  lctx.fillRect(0, 0, w, h)
  lctx.globalCompositeOperation = 'destination-in'
  lctx.drawImage(hero.canvas, 0, 0)
  ctx.save()
  ctx.globalCompositeOperation = 'lighter'
  drawSprite(ctx, hero, CX, y, {
    alpha: strength * Math.sin(Math.PI * s),
    scale,
    image: layer,
    ox: CX,
    oy: y - hero.cap / 2,
  })
  ctx.restore()
}

/**
 * El número yéndose: se aleja (escala pareja, la cifra nunca se deforma) y se
 * disuelve de arriba hacia abajo con un borde suave; la línea se enciende en
 * su base y se abre hasta el ancho que recibe el cierre.
 */
function drawReceding(ctx, act, { scale, u, blur, p }) {
  const { hero } = act
  const layer = hero.sheen
  const lctx = layer?.getContext('2d')
  const oy = act.baseline - hero.cap / 2
  if (lctx) {
    // El borde de la disolución baja por la cifra (en coordenadas de la capa):
    // arriba ya es bruma, abajo sigue entera.
    const softness = hero.cap * 0.5
    const top = hero.baseline - hero.cap - softness / 2
    const edge = lerp(top, hero.baseline + softness / 2, CURVES.move(u))
    const b = clamp01(blur)
    lctx.globalCompositeOperation = 'source-over'
    lctx.globalAlpha = 1
    lctx.clearRect(0, 0, layer.width, layer.height)
    lctx.globalAlpha = 1 - b
    lctx.drawImage(hero.canvas, 0, 0)
    if (hero.soft && b > 0.02) {
      lctx.globalAlpha = b
      lctx.drawImage(hero.soft, 0, 0)
    }
    lctx.globalAlpha = 1
    const mask = lctx.createLinearGradient(0, edge - softness / 2, 0, edge + softness / 2)
    mask.addColorStop(0, 'rgba(0, 0, 0, 0)')
    mask.addColorStop(1, 'rgba(0, 0, 0, 1)')
    lctx.globalCompositeOperation = 'destination-in'
    lctx.fillStyle = mask
    lctx.fillRect(0, 0, layer.width, layer.height)
    lctx.globalCompositeOperation = 'source-over'
    drawSprite(ctx, hero, CX, act.baseline, { scale, image: layer, ox: CX, oy })
  }

  // La línea: se enciende en la base de la cifra mientras la disolución baja
  // y se abre hasta el ancho que recibe el cierre (llega entera al final).
  const lit = CURVES.gentle(clamp01((u - 0.15) / 0.45))
  const spread = CURVES.shared(phase(u, 0.45, 0.55))
  const from = (hero.width / 2) * scale
  drawCutLine(ctx, act.lineY, lerp(from, act.exitLine.half, spread), lit)
  const flash = Math.sin(Math.PI * spread) * p.collapse * 0.6
  if (flash > 0.01) K.drawFlare(ctx, CX, act.lineY, flash, lerp(120, WIDTH * 0.34, spread))
}
