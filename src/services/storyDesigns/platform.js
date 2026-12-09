import { storyKit as K } from '../storyCardService.js'
import {
  buildTitleSheen,
  drawMarks,
  drawTitleSheen,
  metal,
  nameLines,
  prepareCommon,
} from './common.js'

/**
 * Diseño "Plataforma" — la historia como la pantalla de la tarima.
 *
 * Arriba, las tres luces de jueces (las que validan un intento): al golpe se
 * encienden en blanco una tras otra y después laten con el pulso. Abajo, los
 * datos como el tablero de la plataforma: alineados a la izquierda, sobre
 * filetes, y cada uno entra con la barra celeste que barre y lo descubre
 * (la cortina de las transmisiones). Sin partículas: obsidiana, el piso de la
 * tarima iluminado y las luces.
 *
 * Tramos (los mismos tiempos que gala, de storyScript):
 *   apertura  escudos y torneo, las luces se encienden en el golpe
 *   nombre    ATLETA / nombre en dos renglones
 *   cuenta    el número en su visor, contando hasta el día real
 *   turno     el visor sube y entran día, hora, tanda y plataforma
 *   tablero   el cartel final: torneo y una fila por dato
 */

const { WIDTH, HEIGHT, CX, SKY, ICE, MUTED, HAIRLINE } = K
const LEFT = 92
const RIGHT = WIDTH - 92
const SPAN = RIGHT - LEFT
// Las luces debajo de la franja que tapa Instagram (barra de progreso y avatar).
const LIGHTS = Object.freeze({ y: 372, gap: 196, r: 56 })
// Cuánto dura la salida de un tramo (antes de que entre el siguiente).
const OUT = 0.3

// ---- Escena -----------------------------------------------------------------

export async function prepareDesignScene(data, { duration }) {
  const common = await prepareCommon(data, { duration })
  const { fonts, texts, palette, photo } = common
  const measure = K.makeCanvas(8, 8).getContext('2d')
  const scene = {
    ...common,
    base: buildBase(palette, photo),
    glow: buildGlow(),
    name: buildName(measure, texts.athlete, fonts),
    count: texts.countdown ? buildCount(measure, texts.countdown, fonts) : null,
    turn: buildTurn(measure, texts, fonts),
    board: buildBoard(measure, texts, fonts),
    intro: buildIntro(measure, texts, fonts),
  }
  scene.sheen = buildTitleSheen(
    scene.board.title.lines.map((text, index) => ({
      text,
      x: LEFT,
      baseline: scene.board.titleBaselines[index],
      size: scene.board.title.size,
      align: 'left',
    })),
    (size) => `${K.HEADLINE_WEIGHT} ${size}px ${fonts.display}`,
  )
  scene.render = (ctx, t, end) => drawFrame(ctx, scene, t, end)
  return scene
}

/** Obsidiana, el piso de la tarima iluminado desde arriba y la foto (si hay) muy baja. */
function buildBase({ obsidian, midnight, atlantic }, photo) {
  const canvas = K.makeCanvas()
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = obsidian
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  if (photo) {
    const layer = K.tonePortrait(photo, WIDTH, HEIGHT)
    ctx.globalAlpha = 0.28
    ctx.drawImage(layer, 0, 0)
    ctx.globalAlpha = 1
  }
  // El halo de las luces, arriba.
  const top = ctx.createRadialGradient(CX, LIGHTS.y, 20, CX, LIGHTS.y, 760)
  top.addColorStop(0, atlantic)
  top.addColorStop(0.5, 'rgba(16, 30, 48, 0.55)')
  top.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = top
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  // El piso: una elipse de luz abajo y la línea del borde de la tarima.
  ctx.save()
  ctx.translate(CX, 1700)
  ctx.scale(1, 0.22)
  const floor = ctx.createRadialGradient(0, 0, 10, 0, 0, 760)
  floor.addColorStop(0, midnight)
  floor.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = floor
  ctx.fillRect(-WIDTH, -800, WIDTH * 2, 1600)
  ctx.restore()
  ctx.fillStyle = 'rgba(117, 191, 234, 0.12)'
  ctx.fillRect(LEFT, 1640, SPAN, 1.5)
  K.drawVignette(ctx)
  K.ditherCanvas(ctx, K.seeded('plataforma'))
  return canvas
}

/** El resplandor de una luz encendida (una vez por escena). */
function buildGlow() {
  const size = 420
  const canvas = K.makeCanvas(size, size)
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0, 'rgba(245, 250, 255, 0.9)')
  g.addColorStop(0.18, 'rgba(225, 240, 255, 0.45)')
  g.addColorStop(0.45, 'rgba(117, 191, 234, 0.12)')
  g.addColorStop(1, 'rgba(117, 191, 234, 0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  return canvas
}

function buildIntro(ctx, texts, { display }) {
  const size = K.fitSize(ctx, texts.title, {
    weight: 600,
    family: display,
    size: 150,
    minSize: 80,
    maxWidth: SPAN,
  })
  return { size }
}

function buildName(ctx, athlete, { display }) {
  if (!athlete) return null
  const lines = nameLines(athlete)
  let size = 240
  ctx.font = `600 ${size}px ${display}`
  const widest = Math.max(...lines.map((line) => ctx.measureText(line).width))
  size = Math.max(96, Math.min(240, Math.floor((240 * SPAN) / widest)))
  return { lines, size }
}

function buildCount(ctx, countdown, { display }) {
  if (!countdown.value) {
    const fit = K.fitHeadline(ctx, countdown.text, {
      family: display,
      maxSize: 220,
      minSize: 110,
      maxWidth: SPAN,
      maxLines: 2,
    })
    return { words: true, fit }
  }
  const size = K.fitSize(ctx, countdown.value, {
    weight: 600,
    family: display,
    size: 600,
    minSize: 260,
    maxWidth: SPAN - 120,
  })
  ctx.font = `600 ${size}px ${display}`
  return { words: false, size, cell: ctx.measureText('0').width }
}

/** El turno como filas del tablero: día, hora, tanda y plataforma. */
function buildTurn(ctx, texts, { display }) {
  const rows = [texts.day, texts.time, texts.session, texts.platform].filter(Boolean)
  if (!rows.length) return null
  const size = Math.min(
    ...rows.map((text) =>
      K.fitSize(ctx, text, {
        weight: 600,
        family: display,
        size: 112,
        minSize: 60,
        maxWidth: SPAN,
      }),
    ),
  )
  return { rows, size }
}

/**
 * El tablero final: el torneo arriba y una fila por dato, cada una con lo
 * principal a la izquierda y lo secundario a la derecha (o debajo, si no
 * entra en la misma línea).
 */
function buildBoard(ctx, texts, { display, body }) {
  const title = K.fitHeadline(ctx, texts.title, {
    family: display,
    maxSize: 230,
    minSize: 110,
    maxWidth: SPAN,
    maxLines: 2,
  })
  const cls = K.classText(texts.cls)
  const rows = [
    texts.athlete && { main: texts.athlete, size: 96, color: ICE, side: cls, sideColor: SKY },
    texts.date && { main: texts.date, size: 84, color: ICE, side: texts.turn, sideColor: MUTED },
    texts.countdown && {
      main: texts.countdown.text,
      size: 84,
      color: SKY,
      side: '',
      sideColor: MUTED,
    },
  ].filter(Boolean)
  // Se arma desde 0 y después se centra entre las luces y el margen de abajo.
  let y = 0
  const layout = { eyebrow: texts.eyebrow ? y + 30 : null }
  if (texts.eyebrow) y += 70
  layout.title = title
  layout.titleBaselines = title.lines.map(
    (_, index) => y + title.size * 0.8 + index * title.size * 0.9,
  )
  y += title.lines.length * title.size * 0.9 + 46
  layout.rows = rows.map((row) => {
    const size = K.fitSize(ctx, row.main, {
      weight: 600,
      family: display,
      size: row.size,
      minSize: 40,
      maxWidth: SPAN,
    })
    ctx.font = `600 ${size}px ${display}`
    const mainWidth = K.trackedWidth(ctx, row.main, 2)
    const sideSize = Math.round(size * 0.58)
    ctx.font = `600 ${sideSize}px ${display}`
    const sideWidth = row.side ? K.trackedWidth(ctx, row.side, 4) : 0
    const inline = !row.side || mainWidth + sideWidth + 48 <= SPAN
    const top = y
    const baseline = top + 26 + size * 0.8
    const sideBaseline = inline ? baseline : baseline + sideSize * 1.25
    y = (inline ? baseline : sideBaseline) + 30
    return { ...row, size, sideSize, inline, top, baseline, sideBaseline, width: mainWidth }
  })
  layout.bottom = y
  // El bloque (con los escudos del cierre, ~150 px) al medio del espacio libre.
  const room = { top: LIGHTS.y + LIGHTS.r + 150, bottom: K.SAFE_BOTTOM }
  const shift = Math.round((room.top + room.bottom) / 2 - (layout.bottom + 150) / 2)
  if (layout.eyebrow != null) layout.eyebrow += shift
  layout.titleBaselines = layout.titleBaselines.map((value) => value + shift)
  layout.rows = layout.rows.map((row) => ({
    ...row,
    top: row.top + shift,
    baseline: row.baseline + shift,
    sideBaseline: row.sideBaseline + shift,
  }))
  layout.bottom += shift
  layout.body = body
  return layout
}

// ---- Dibujo -----------------------------------------------------------------

function drawFrame(ctx, scene, t, end) {
  const { script } = scene
  ctx.save()
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(scene.base, 0, 0)
  K.drawPortraitHero(ctx, scene, t)

  const hit = K.accentLevel(t, scene.accents)
  drawLights(ctx, scene, t, hit)

  // Los tramos del medio, cada uno en su ventana; el tablero, desde `block`.
  const nameCue = script.name
  const countCue = script.count
  const firstBeat = nameCue?.start ?? countCue?.start ?? script.block
  drawIntro(ctx, scene, t, firstBeat)
  if (nameCue && scene.name) drawName(ctx, scene, t, nameCue)
  if (countCue && scene.count) drawCount(ctx, scene, t, countCue, script.schedule)
  if (script.schedule && scene.turn) drawTurn(ctx, scene, t, script.schedule)
  drawBoard(ctx, scene, t, end)
  drawTitleSheen(ctx, scene, t)
  ctx.restore()
}

/** Las tres luces: tenues desde el primer cuadro, se encienden en el golpe y laten con el pulso. */
function drawLights(ctx, scene, t, hit) {
  // La carcasa del tablero: una barra apenas visible detrás de las tres luces.
  const half = LIGHTS.gap + LIGHTS.r + 44
  const tall = LIGHTS.r + 40
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(CX - half, LIGHTS.y - tall, half * 2, tall * 2, tall)
  ctx.fillStyle = 'rgba(245, 250, 255, 0.035)'
  ctx.fill()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = HAIRLINE
  ctx.stroke()
  ctx.restore()
  for (let index = 0; index < 3; index += 1) {
    const x = CX + (index - 1) * LIGHTS.gap
    const on = K.easeOutExpo(K.phase(t, K.IMPACT + index * 0.12, 0.18))
    // El latido: más brillo con cada acento, nunca en el último cuadro (hit = 0).
    const level = 0.22 + 0.78 * on
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = Math.min(1, level * (0.55 + 0.45 * Math.min(1, hit)))
    const glow = 380 + 60 * hit
    ctx.drawImage(scene.glow, x - glow / 2, LIGHTS.y - glow / 2, glow, glow)
    ctx.restore()
    ctx.save()
    ctx.beginPath()
    ctx.arc(x, LIGHTS.y, LIGHTS.r, 0, Math.PI * 2)
    ctx.fillStyle = `rgba(245, 250, 255, ${0.16 + 0.84 * level})`
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = 'rgba(245, 250, 255, 0.35)'
    ctx.stroke()
    ctx.restore()
  }
}

/**
 * La cortina de las transmisiones: un filo celeste fino corre de izquierda a
 * derecha y va dejando el texto detrás. `p` 0..1; con 1 queda solo el texto.
 */
function wipe(ctx, p, { x, y, w, h }, draw) {
  if (p <= 0) return
  if (p >= 1) {
    draw()
    return
  }
  const q = K.easeInOutCubic(p)
  const edge = x + (w + 24) * q
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, y - 20, edge, h + 40)
  ctx.clip()
  draw()
  ctx.restore()
  // El filo: aparece, corre y se apaga al llegar (nunca un bloque de color).
  ctx.save()
  ctx.globalAlpha *= Math.sin(Math.PI * q)
  ctx.fillStyle = SKY
  ctx.fillRect(edge, y - 6, 4, h + 12)
  ctx.restore()
}

/** Salida de un tramo: se corre a la izquierda y se apaga. */
function leaving(t, out) {
  const p = K.easeInCubic(K.phase(t, out, OUT))
  return { alpha: 1 - p, dx: -60 * p }
}

function drawIntro(ctx, scene, t, until) {
  // Se va antes de que entre el primer tramo: nunca dos titulares encimados.
  if (t > until) return
  const { texts, fonts, intro } = scene
  const { alpha, dx } = leaving(t, until - OUT)
  if (alpha <= 0) return
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(dx, 0)
  // Desde el primer cuadro: escudos y torneo (la miniatura).
  const pop = 1 + 0.05 * (1 - K.easeOutExpo(K.phase(t, K.IMPACT, 0.5)))
  ctx.translate(CX, 1000)
  ctx.scale(pop, pop)
  ctx.translate(-CX, -1000)
  drawMarks(ctx, scene, CX, 760, 190, 70)
  ctx.font = `600 ${intro.size}px ${fonts.display}`
  ctx.fillStyle = ICE
  K.trackedCenter(ctx, texts.title, CX, 1100 + intro.size * 0.3, 3)
  if (texts.year) {
    ctx.font = `600 30px ${fonts.body}`
    ctx.fillStyle = SKY
    K.trackedCenter(ctx, texts.year, CX, 1100 + intro.size * 0.3 + 74, 12)
  }
  ctx.restore()
}

function drawLabel(ctx, text, y, { body }) {
  ctx.font = `600 30px ${body}`
  ctx.fillStyle = SKY
  ctx.textAlign = 'left'
  K.tracked(ctx, text, LEFT, y, 10)
}

function drawName(ctx, scene, t, cue) {
  if (t < cue.start || t > cue.out + OUT) return
  const { name, fonts } = scene
  const { alpha, dx } = leaving(t, cue.out)
  const leading = name.size * 0.9
  const top = 1000 - (name.lines.length * leading) / 2
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(dx, 0)
  ctx.font = `600 ${name.size}px ${fonts.display}`
  ctx.textAlign = 'left'
  name.lines.forEach((line, index) => {
    const baseline = top + leading * (index + 0.82)
    const w = ctx.measureText(line).width
    const p = K.phase(t, cue.start + index * 0.14, 0.75)
    wipe(ctx, p, { x: LEFT, y: baseline - name.size * 0.74, w, h: name.size * 0.78 }, () => {
      ctx.fillStyle = metal(ctx, ICE, baseline, name.size)
      ctx.fillText(line, LEFT, baseline)
    })
  })
  // En el tiempo fuerte, el apellido se enciende celeste un instante.
  const flash = Math.exp(-Math.max(0, t - cue.lit) * 5) * (t >= cue.lit ? 1 : 0)
  if (flash > 0.02) {
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = alpha * 0.5 * flash
    ctx.fillStyle = SKY
    const last = name.lines.length - 1
    ctx.fillText(name.lines[last], LEFT, top + leading * (last + 0.82))
  }
  ctx.restore()
  ctx.save()
  ctx.globalAlpha = alpha * K.easeOutCubic(K.phase(t, cue.start, 0.4))
  drawLabel(ctx, labelFor(scene), top - 36, fonts)
  ctx.restore()
}

/** El rótulo sobre el nombre: el del cartel ("COMPITO EN") sin repetir el torneo. */
function labelFor(scene) {
  return scene.texts.eyebrow || ''
}

/** Cuenta hasta el día real con fundidos que se frenan (como gala, en el visor). */
function drawTicks(ctx, value, p, draw) {
  const steps = 6
  const travel = steps * K.easeOutCubic(p)
  const step = Math.min(steps, Math.floor(travel))
  const change = step >= steps ? 0 : K.clamp01((travel - step - 0.58) / 0.42)
  const gone = K.easeInOutCubic(K.clamp01(change / 0.6))
  const come = K.easeInOutCubic(K.clamp01((change - 0.4) / 0.6))
  const current = value + steps - step
  draw(String(current), 1 - gone, 1 + 0.12 * gone)
  if (come > 0) draw(String(current - 1), come, 0.92 + 0.08 * come)
}

function drawCount(ctx, scene, t, cue, schedule) {
  if (t < cue.start || t > cue.leave + OUT) return
  const { count, fonts, texts } = scene
  const { alpha, dx } = leaving(t, cue.leave)
  // Con turno, el visor se achica y sube para dejarle lugar.
  const lift = schedule ? K.easeInOutCubic(K.phase(t, schedule.start, 0.5)) : 0
  const m = K.lerp(1, 0.5, lift)
  const cy = K.lerp(1010, 640, lift)
  const enter = K.easeOutCubic(K.phase(t, cue.start, 0.3))
  ctx.save()
  ctx.globalAlpha = alpha * enter
  ctx.translate(dx, 0)
  ctx.translate(CX, cy)
  ctx.scale(m, m)
  ctx.translate(-CX, -1010)
  ctx.font = `${count.words ? K.HEADLINE_WEIGHT : 600} ${count.words ? count.fit.size : count.size}px ${fonts.display}`
  ctx.fillStyle = ICE
  ctx.textAlign = 'center'
  if (count.words) {
    const leading = count.fit.size * 0.9
    const first = 1010 - ((count.fit.lines.length - 1) * leading) / 2 + count.fit.size * 0.36
    count.fit.lines.forEach((line, index) => ctx.fillText(line, CX, first + index * leading))
  } else {
    const baseline = 1010 + count.size * 0.35
    ctx.fillStyle = metal(ctx, ICE, baseline, count.size)
    const roll = K.phase(t, cue.start + 0.1, cue.roll ?? 1)
    const value = Number(texts.countdown.value)
    // Al aterrizar, el número entra un poco más grande y se asienta.
    const punch =
      1 + 0.06 * (1 - K.easeOutExpo(K.phase(t, cue.land, 0.5))) * (t >= cue.land ? 1 : 0)
    const base = ctx.globalAlpha
    const draw = (text, a, s) => {
      if (a <= 0.01) return
      ctx.save()
      ctx.globalAlpha = base * a
      ctx.translate(CX, 1010)
      ctx.scale(s * punch, s * punch)
      ctx.translate(-CX, -1010)
      ctx.fillText(text, CX, baseline)
      ctx.restore()
    }
    if (roll < 1) drawTicks(ctx, value, roll, draw)
    else draw(texts.countdown.value, 1, 1)
    // El visor: dos filetes y las palabras, que entran cuando aterriza.
    const words = K.easeOutCubic(K.phase(t, cue.land - 0.05, 0.4))
    ctx.globalAlpha = base * words
    ctx.fillStyle = HAIRLINE
    const capTop = baseline - count.size * 0.7
    ctx.fillRect(LEFT, capTop - 60, SPAN * words, 1.5)
    ctx.fillRect(RIGHT - SPAN * words, baseline + 60, SPAN * words, 1.5)
    ctx.font = `600 34px ${fonts.body}`
    ctx.fillStyle = SKY
    ctx.textAlign = 'left'
    if (texts.countdown.before) K.tracked(ctx, texts.countdown.before, LEFT, capTop - 84, 12)
    ctx.textAlign = 'right'
    if (texts.countdown.after) K.tracked(ctx, texts.countdown.after, RIGHT - 12, baseline + 110, 12)
  }
  ctx.restore()
}

function drawTurn(ctx, scene, t, cue) {
  if (t < cue.start || t > cue.out + OUT) return
  const { turn, fonts } = scene
  const { alpha, dx } = leaving(t, cue.out)
  const leading = turn.size * 1.16
  const top = scene.count ? 900 : 1000 - (turn.rows.length * leading) / 2
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(dx, 0)
  ctx.font = `600 ${turn.size}px ${fonts.display}`
  ctx.textAlign = 'left'
  turn.rows.forEach((text, index) => {
    const baseline = top + leading * index + turn.size * 0.8
    const p = K.phase(t, cue.start + 0.3 + index * 0.12, 0.7)
    // Un filete por fila, como el tablero.
    ctx.fillStyle = HAIRLINE
    ctx.fillRect(LEFT, baseline - turn.size * 0.95, SPAN * K.easeOutQuint(K.clamp01(p * 1.6)), 1.5)
    const w = K.trackedWidth(ctx, text, 3)
    wipe(ctx, p, { x: LEFT, y: baseline - turn.size * 0.74, w, h: turn.size * 0.78 }, () => {
      ctx.fillStyle = metal(ctx, index === 1 ? SKY : ICE, baseline, turn.size)
      K.tracked(ctx, text, LEFT, baseline, 3)
    })
  })
  ctx.restore()
}

function drawBoard(ctx, scene, t) {
  const { script, board, fonts } = scene
  const start = script.block
  if (t < start) return
  const tempo = script.tempo ?? 1
  const at = (delay) => start + delay / tempo
  ctx.save()
  ctx.textAlign = 'left'
  // Rótulo y torneo.
  if (board.eyebrow != null) {
    ctx.globalAlpha = K.easeOutCubic(K.phase(t, at(0), 0.5))
    ctx.font = `600 30px ${fonts.body}`
    ctx.fillStyle = SKY
    K.tracked(ctx, scene.texts.eyebrow, LEFT, board.eyebrow, 10)
  }
  ctx.globalAlpha = 1
  ctx.font = `${K.HEADLINE_WEIGHT} ${board.title.size}px ${fonts.display}`
  board.title.lines.forEach((line, index) => {
    const baseline = board.titleBaselines[index]
    const w = ctx.measureText(line).width
    wipe(
      ctx,
      K.phase(t, at(0.08 + index * 0.12), 0.75 / tempo),
      { x: LEFT, y: baseline - board.title.size * 0.74, w, h: board.title.size * 0.78 },
      () => {
        ctx.font = `${K.HEADLINE_WEIGHT} ${board.title.size}px ${fonts.display}`
        ctx.fillStyle = metal(ctx, ICE, baseline, board.title.size)
        ctx.fillText(line, LEFT, baseline)
      },
    )
  })
  // Una fila por dato, con su filete.
  board.rows.forEach((row, index) => {
    const p = K.phase(t, at(0.45 + index * 0.16), 0.75 / tempo)
    if (p <= 0) return
    ctx.globalAlpha = 1
    ctx.fillStyle = HAIRLINE
    ctx.fillRect(LEFT, row.top, SPAN * K.easeOutQuint(K.clamp01(p * 1.6)), 1.5)
    wipe(
      ctx,
      p,
      { x: LEFT, y: row.baseline - row.size * 0.74, w: row.width, h: row.size * 0.78 },
      () => {
        ctx.font = `600 ${row.size}px ${fonts.display}`
        ctx.fillStyle = metal(ctx, row.color, row.baseline, row.size)
        ctx.textAlign = 'left'
        K.tracked(ctx, row.main, LEFT, row.baseline, 2)
      },
    )
    if (row.side) {
      ctx.globalAlpha = K.easeOutCubic(K.clamp01((p - 0.55) / 0.45))
      ctx.font = `600 ${row.sideSize}px ${fonts.display}`
      ctx.fillStyle = row.sideColor
      if (row.inline) {
        ctx.textAlign = 'right'
        K.tracked(ctx, row.side, RIGHT - 4, row.baseline, 4)
      } else {
        ctx.textAlign = 'left'
        K.tracked(ctx, row.side, LEFT, row.sideBaseline, 4)
      }
    }
  })
  // Cierre: los escudos chicos y la web.
  const close = K.easeOutCubic(K.phase(t, at(0.45 + board.rows.length * 0.16 + 0.2), 0.6 / tempo))
  ctx.globalAlpha = close
  ctx.fillStyle = HAIRLINE
  ctx.fillRect(LEFT, board.bottom, SPAN, 1.5)
  const marks = [scene.logo, scene.eventLogo].filter(Boolean).length
  drawMarks(ctx, scene, LEFT + (marks * 100 + (marks - 1) * 30) / 2, board.bottom + 40, 100, 30)
  if (scene.texts.site) {
    ctx.font = `500 28px ${fonts.body}`
    ctx.fillStyle = MUTED
    ctx.textAlign = 'right'
    K.tracked(ctx, scene.texts.site, RIGHT - 8, board.bottom + 100, 8)
  }
  ctx.restore()
}
