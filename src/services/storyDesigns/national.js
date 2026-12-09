import flagUrl from '../../assets/atmosphere/flag-of-argentina.svg?url'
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
 * Diseño "Nacional" — ceremonial, celeste y blanco con el sol en oro.
 *
 * Sobre obsidiana: el Sol de Mayo de la bandera (el mismo dibujo, sin las
 * franjas) sale detrás de un horizonte en la apertura, queda como emblema
 * arriba y gira muy lento; en la cuenta regresiva se agranda detrás del número
 * y se enciende cuando aterriza. La firma es una franja celeste-blanca-celeste
 * fina bajo el torneo. Todo el texto va en blanco sobre obsidiana: un estilo
 * azul nacional probado el 08/12 quemaba los textos celestes, acá el celeste
 * no lleva texto encima ni texto celeste sobre azul.
 */

const { WIDTH, HEIGHT, CX, ICE, SKY, MUTED, HAIRLINE } = K
const SPAN = 880
const SUN = Object.freeze({ y: 430, size: 230, turn: 0.025 })
const HORIZON = 1010
const OUT = 0.35
// Celeste de la bandera (la franja) y su blanco.
const FLAG_SKY = '#74acdf'
const FLAG_WHITE = '#f5faff'

// ---- Escena -----------------------------------------------------------------

export async function prepareDesignScene(data, { duration }) {
  const [common, sun] = await Promise.all([
    prepareCommon(data, { duration }),
    loadSun().catch(() => null),
  ])
  const { fonts, texts, palette, photo } = common
  const ctx = K.makeCanvas(8, 8).getContext('2d')
  const scene = {
    ...common,
    sun,
    base: buildBase(palette, photo),
    intro: buildTitle(ctx, texts, fonts, 190),
    name: texts.athlete ? buildName(ctx, texts.athlete, fonts) : null,
    count: texts.countdown ? buildCount(ctx, texts.countdown, fonts) : null,
    turn: buildTurn(ctx, texts, fonts),
    card: buildCard(ctx, texts, fonts),
  }
  scene.sheen = buildTitleSheen(
    scene.card.rows
      .filter((row) => row.kind === 'title')
      .map((row) => ({ text: row.text, x: CX, baseline: row.y, size: row.size, align: 'center' })),
    (size) => `${K.HEADLINE_WEIGHT} ${size}px ${fonts.display}`,
  )
  scene.render = (c, t, end) => drawFrame(c, scene, t, end)
  return scene
}

/**
 * El sol de la bandera solo: el SVG del proyecto sin sus dos franjas, con la
 * vista recortada al sol y rasterizado una vez en grande (nítido al escalar).
 */
async function loadSun() {
  const source = await (await fetch(flagUrl)).text()
  const svg = source
    .replace(/<rect[^>]*\/>/g, '')
    .replace(/width="800"/, 'width="720"')
    .replace(/height="500"/, 'height="720"')
    .replace('<svg ', '<svg viewBox="326 176 148 148" ')
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const image = await K.loadImage(url)
    const canvas = K.makeCanvas(720, 720)
    canvas.getContext('2d').drawImage(image, 0, 0, 720, 720)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Obsidiana con un cielo atlántico arriba, muy bajo; la foto, si hay, apenas. */
function buildBase({ obsidian, atlantic }, photo) {
  const canvas = K.makeCanvas()
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = obsidian
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  if (photo) {
    ctx.globalAlpha = 0.24
    ctx.drawImage(K.tonePortrait(photo, WIDTH, HEIGHT), 0, 0)
    ctx.globalAlpha = 1
  }
  const sky = ctx.createRadialGradient(CX, SUN.y, 40, CX, SUN.y, 980)
  sky.addColorStop(0, atlantic)
  sky.addColorStop(0.55, 'rgba(16, 44, 73, 0.35)')
  sky.addColorStop(1, 'rgba(5, 7, 10, 0)')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  K.drawVignette(ctx)
  K.ditherCanvas(ctx, K.seeded('nacional'))
  return canvas
}

/** El torneo centrado en hasta dos renglones (y el año, chico). */
function buildTitle(ctx, texts, { display }, maxSize) {
  const fit = K.fitHeadline(ctx, texts.title, {
    family: display,
    maxSize,
    minSize: 96,
    maxWidth: SPAN,
    maxLines: 2,
  })
  return { ...fit, year: texts.year }
}

function buildName(ctx, athlete, { display }) {
  const lines = nameLines(athlete)
  const size = Math.min(
    ...lines.map((line) =>
      K.fitSize(ctx, line, {
        weight: 600,
        family: display,
        size: 210,
        minSize: 90,
        maxWidth: SPAN,
        spacing: 6,
      }),
    ),
  )
  return { lines, size }
}

function buildCount(ctx, countdown, { display }) {
  if (!countdown.value) {
    const fit = K.fitHeadline(ctx, countdown.text, {
      family: display,
      maxSize: 240,
      minSize: 120,
      maxWidth: SPAN,
      maxLines: 2,
    })
    return { words: true, fit }
  }
  const size = K.fitSize(ctx, countdown.value, {
    weight: 600,
    family: display,
    size: 560,
    minSize: 280,
    maxWidth: SPAN,
  })
  return { words: false, size }
}

function buildTurn(ctx, texts, { display, body }) {
  if (!texts.day) return null
  return {
    day: {
      text: texts.day,
      size: K.fitSize(ctx, texts.day, {
        weight: 600,
        family: display,
        size: 170,
        minSize: 80,
        maxWidth: SPAN,
        spacing: 4,
      }),
    },
    time: texts.time ? { text: texts.time, size: 260 } : null,
    turn: texts.turn
      ? {
          text: texts.turn,
          size: K.fitSize(ctx, texts.turn, {
            weight: 600,
            family: body,
            size: 40,
            minSize: 28,
            maxWidth: SPAN,
            spacing: 10,
          }),
        }
      : null,
  }
}

/**
 * El cartel final, centrado como una invitación: el sol, el rótulo, el
 * torneo, la franja, el nombre y la categoría, el día y el turno, la cuenta.
 */
function buildCard(ctx, texts, { display, body }) {
  const title = buildTitle(ctx, texts, { display }, 170)
  const cls = K.classText(texts.cls)
  const rows = []
  let y = 0
  const push = (row, height, gapAfter) => {
    rows.push({ ...row, y: y + height })
    y += height + gapAfter
  }
  if (texts.eyebrow) push({ kind: 'small', text: texts.eyebrow, color: MUTED }, 30, 34)
  title.lines.forEach((line, index) =>
    push(
      { kind: 'title', text: line, size: title.size },
      title.size * 0.72,
      index < title.lines.length - 1 ? title.size * 0.16 : 52,
    ),
  )
  push({ kind: 'band' }, 24, 60)
  if (texts.athlete) {
    const size = K.fitSize(ctx, texts.athlete, {
      weight: 600,
      family: display,
      size: 104,
      minSize: 56,
      maxWidth: SPAN,
      spacing: 4,
    })
    push({ kind: 'big', text: texts.athlete, size, color: ICE }, size * 0.72, 26)
  }
  if (cls)
    push(
      {
        kind: 'medium',
        text: cls,
        size: K.fitSize(ctx, cls, {
          weight: 600,
          family: display,
          size: 54,
          minSize: 36,
          maxWidth: SPAN,
          spacing: 6,
        }),
        color: SKY,
      },
      40,
      56,
    )
  if (texts.date) {
    const size = K.fitSize(ctx, texts.date, {
      weight: 600,
      family: display,
      size: 84,
      minSize: 48,
      maxWidth: SPAN,
      spacing: 4,
    })
    push({ kind: 'big', text: texts.date, size, color: ICE }, size * 0.72, 24)
  }
  if (texts.turn)
    push(
      {
        kind: 'small',
        text: texts.turn,
        color: MUTED,
        size: K.fitSize(ctx, texts.turn, {
          weight: 600,
          family: body,
          size: 30,
          minSize: 28,
          maxWidth: SPAN,
          spacing: 10,
        }),
      },
      26,
      56,
    )
  if (texts.countdown) {
    const size = K.fitSize(ctx, texts.countdown.text, {
      weight: 600,
      family: display,
      size: 96,
      minSize: 56,
      maxWidth: SPAN,
      spacing: 6,
    })
    push({ kind: 'big', text: texts.countdown.text, size, color: ICE, count: true }, size * 0.72, 0)
  }
  // Debajo del sol, centrado en lo que queda hasta el pie.
  const top = SUN.y + SUN.size / 2 + 90
  const bottom = K.SAFE_BOTTOM - 40
  const shift = Math.max(top, (top + bottom) / 2 - y / 2)
  return { rows: rows.map((row) => ({ ...row, y: row.y + shift })), title }
}

// ---- Dibujo -----------------------------------------------------------------

function drawFrame(ctx, scene, t) {
  const { script } = scene
  ctx.save()
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(scene.base, 0, 0)
  K.drawPortraitHero(ctx, scene, t)
  // Solo los golpes mueven (los acentos de compás son respiración de luz).
  const hit = Math.min(1, K.accentLevel(t, scene.accents, { soft: false }))
  const firstBeat =
    script.name?.start ?? script.count?.start ?? script.schedule?.start ?? script.block
  drawSunScene(ctx, scene, t, hit, firstBeat)
  drawIntro(ctx, scene, t, firstBeat)
  if (script.name && scene.name) drawName(ctx, scene, t, script.name)
  if (script.count && scene.count) drawCount(ctx, scene, t, script.count)
  if (script.schedule && scene.turn) drawTurn(ctx, scene, t, script.schedule)
  if (t >= script.block) {
    drawCard(ctx, scene, t)
    drawTitleSheen(ctx, scene, t)
  }
  ctx.restore()
}

/**
 * El sol: en la apertura sale detrás del horizonte y sube a su lugar; en la
 * cuenta regresiva se agranda detrás del número (y se enciende al aterrizar);
 * el resto del tiempo es el emblema de arriba, girando muy lento.
 */
function drawSunScene(ctx, scene, t, hit, firstBeat) {
  if (!scene.sun) return
  const cue = scene.script.count
  // Sale: del horizonte (medio sol) al emblema, con el golpe del impacto.
  const rise = K.easeInOutCubic(K.phase(t, K.IMPACT, Math.max(0.6, firstBeat - K.IMPACT)))
  let y = K.lerp(HORIZON - 60, SUN.y, rise)
  let size = K.lerp(520, SUN.size, rise)
  let alpha = 0.92
  // Durante la cuenta, se agranda detrás del número y vuelve al irse.
  if (cue && scene.count && !scene.count.words) {
    // Vuelve a ser emblema cuando entra el turno (o cuando el número se va).
    const back = scene.script.schedule?.start ?? cue.leave
    const grow =
      K.easeInOutCubic(K.phase(t, cue.start, 0.7)) * (1 - K.easeInOutCubic(K.phase(t, back, 0.6)))
    y = K.lerp(y, 1010, grow)
    size = K.lerp(size, 1000, grow)
    // Un halo tenue detrás del número; al aterrizar se enciende un instante.
    const flare = t >= cue.land ? Math.exp(-(t - cue.land) * 3) : 0
    alpha = K.lerp(alpha, 0.16 + 0.22 * flare, grow)
  }
  size *= 1 + 0.03 * hit
  ctx.save()
  // Antes de subir del todo, el horizonte lo recorta (sol naciente).
  if (rise < 1) {
    ctx.beginPath()
    ctx.rect(0, 0, WIDTH, HORIZON)
    ctx.clip()
  }
  ctx.globalAlpha = alpha
  ctx.translate(CX, y)
  ctx.rotate(t * SUN.turn * Math.PI * 2 * 0.1)
  ctx.drawImage(scene.sun, -size / 2, -size / 2, size, size)
  ctx.restore()
  if (rise < 1) {
    // La línea del horizonte, que se apaga cuando el sol termina de subir.
    ctx.save()
    ctx.globalAlpha = 1 - rise
    ctx.fillStyle = HAIRLINE
    ctx.fillRect(CX - SPAN / 2, HORIZON, SPAN, 1.5)
    ctx.restore()
  }
}

/** La franja celeste-blanca-celeste, que se abre desde el centro (`p` 0..1). */
function drawBand(ctx, y, width, p) {
  const half = (width / 2) * K.easeOutQuint(p)
  if (half <= 0) return
  const stripe = 6
  ;[FLAG_SKY, FLAG_WHITE, FLAG_SKY].forEach((color, index) => {
    ctx.fillStyle = color
    ctx.fillRect(CX - half, y + index * (stripe + 3), half * 2, stripe)
  })
}

/**
 * Un renglón centrado que se descubre desde el centro hacia los costados
 * (como una bandera que se despliega) y sube apenas.
 */
function unfurl(ctx, p, y, height, draw) {
  if (p <= 0) return
  const q = K.easeOutQuint(p)
  ctx.save()
  if (q < 1) {
    ctx.beginPath()
    ctx.rect(CX - (WIDTH / 2) * q, y - height * 1.2, WIDTH * q, height * 1.6)
    ctx.clip()
  }
  ctx.globalAlpha *= Math.min(1, p * 2.5)
  ctx.translate(0, (1 - q) * 16)
  draw()
  ctx.restore()
}

function leaving(t, out) {
  const p = K.easeInCubic(K.phase(t, out, OUT))
  return { alpha: 1 - p, dy: -40 * p }
}

function drawIntro(ctx, scene, t, until) {
  // Se va antes de que entre el primer tramo: nunca dos titulares encimados.
  if (t > until) return
  const { intro, fonts } = scene
  const { alpha, dy } = leaving(t, until - OUT)
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(0, dy)
  const leading = intro.size * 0.9
  const top = 1130
  ctx.font = `${K.HEADLINE_WEIGHT} ${intro.size}px ${fonts.display}`
  ctx.textAlign = 'center'
  intro.lines.forEach((line, index) => {
    const baseline = top + intro.size * 0.72 + index * leading
    ctx.fillStyle = metal(ctx, ICE, baseline, intro.size)
    ctx.fillText(line, CX, baseline)
  })
  const after = top + intro.size * 0.72 + (intro.lines.length - 1) * leading
  drawBand(ctx, after + 44, 240, 1)
  if (intro.year) {
    ctx.font = `600 34px ${fonts.body}`
    ctx.fillStyle = MUTED
    K.trackedCenter(ctx, intro.year, CX, after + 130, 16)
  }
  // Los escudos chicos, abajo.
  drawMarks(ctx, scene, CX, after + 200, 96, 32)
  ctx.restore()
}

function drawName(ctx, scene, t, cue) {
  if (t < cue.start || t > cue.out + OUT) return
  const { name, fonts } = scene
  const { alpha, dy } = leaving(t, cue.out)
  const leading = name.size * 0.92
  const first = 1080 - ((name.lines.length - 1) * leading) / 2
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(0, dy)
  ctx.font = `600 ${name.size}px ${fonts.display}`
  ctx.fillStyle = ICE
  name.lines.forEach((line, index) => {
    const baseline = first + index * leading + name.size * 0.36
    unfurl(ctx, K.phase(t, cue.start + index * 0.16, 0.8), baseline, name.size * 0.72, () => {
      ctx.font = `600 ${name.size}px ${fonts.display}`
      ctx.fillStyle = metal(ctx, ICE, baseline, name.size)
      K.trackedCenter(ctx, line, CX, baseline, 6)
    })
  })
  // En el tiempo fuerte, la franja se abre debajo del nombre.
  const last = first + (name.lines.length - 1) * leading + name.size * 0.36
  drawBand(ctx, last + 60, 300, K.phase(t, cue.lit - 0.1, 0.7))
  ctx.restore()
}

function drawCount(ctx, scene, t, cue) {
  if (t < cue.start || t > cue.leave + OUT) return
  const { count, texts, fonts, script } = scene
  const { alpha, dy } = leaving(t, cue.leave)
  // Con turno, el número se achica y sube para dejarle lugar.
  const lift = script.schedule ? K.easeInOutCubic(K.phase(t, script.schedule.start, 0.55)) : 0
  const m = K.lerp(1, 0.42, lift)
  const cy = K.lerp(1010, 640, lift)
  ctx.save()
  ctx.globalAlpha = alpha * K.easeOutCubic(K.phase(t, cue.start, 0.35))
  ctx.translate(0, dy)
  ctx.translate(CX, cy)
  ctx.scale(m, m)
  ctx.translate(-CX, -1010)
  ctx.textAlign = 'center'
  ctx.fillStyle = ICE
  if (count.words) {
    ctx.font = `${K.HEADLINE_WEIGHT} ${count.fit.size}px ${fonts.display}`
    const leading = count.fit.size * 0.9
    const first = 1010 - ((count.fit.lines.length - 1) * leading) / 2 + count.fit.size * 0.36
    count.fit.lines.forEach((line, index) => ctx.fillText(line, CX, first + index * leading))
  } else {
    const value = Number(texts.countdown.value)
    const steps = 6
    const roll = K.phase(t, cue.start + 0.1, cue.roll ?? 1)
    const travel = steps * K.easeOutCubic(roll)
    const step = Math.min(steps, Math.floor(travel))
    const shown = roll >= 1 ? value : value + steps - step
    // Entre número y número, un fundido corto (el último pesa: se frena).
    const change = roll >= 1 || step >= steps ? 0 : K.clamp01((travel - step - 0.6) / 0.4)
    const baseline = 1010 + count.size * 0.36
    const base = ctx.globalAlpha
    ctx.font = `600 ${count.size}px ${fonts.display}`
    ctx.fillStyle = metal(ctx, ICE, baseline, count.size)
    ctx.globalAlpha = base * (1 - change)
    ctx.fillText(String(shown), CX, baseline)
    if (change > 0) {
      ctx.globalAlpha = base * change
      ctx.fillText(String(shown - 1), CX, baseline)
    }
    ctx.globalAlpha = base * K.easeOutCubic(K.phase(t, cue.land - 0.05, 0.45))
    ctx.fillStyle = ICE
    ctx.font = `600 44px ${fonts.body}`
    if (texts.countdown.before)
      K.trackedCenter(ctx, texts.countdown.before, CX, baseline - count.size * 0.72 - 64, 20)
    if (texts.countdown.after) K.trackedCenter(ctx, texts.countdown.after, CX, baseline + 100, 20)
  }
  ctx.restore()
}

function drawTurn(ctx, scene, t, cue) {
  if (t < cue.start || t > cue.out + OUT) return
  const { turn, fonts } = scene
  const { alpha, dy } = leaving(t, cue.out)
  const top = scene.count ? 980 : 900
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(0, dy)
  const rows = [
    {
      ...turn.day,
      family: fonts.display,
      color: ICE,
      spacing: 4,
      height: turn.day.size * 0.72,
      at: cue.start + 0.25,
    },
    turn.time && {
      ...turn.time,
      family: fonts.display,
      color: ICE,
      spacing: 2,
      height: turn.time.size * 0.72,
      at: cue.lit,
    },
    turn.turn && {
      ...turn.turn,
      family: fonts.body,
      color: MUTED,
      spacing: 10,
      height: 30,
      at: cue.lit + 0.15,
    },
  ].filter(Boolean)
  let y = top
  rows.forEach((row) => {
    y += row.height
    const baseline = y
    unfurl(ctx, K.phase(t, row.at, 0.7), baseline, row.height, () => {
      ctx.font = `600 ${row.size}px ${row.family}`
      ctx.fillStyle =
        row.family === fonts.display ? metal(ctx, row.color, baseline, row.size) : row.color
      K.trackedCenter(ctx, row.text, CX, baseline, row.spacing)
    })
    y += 44
  })
  ctx.restore()
}

function drawCard(ctx, scene, t) {
  const { card, script, fonts } = scene
  const tempo = script.tempo ?? 1
  ctx.save()
  card.rows.forEach((row, index) => {
    const p = K.phase(t, script.block + (index * 0.1) / tempo, 0.75 / tempo)
    if (row.kind === 'band') {
      drawBand(ctx, row.y - 24, 260, p)
      return
    }
    const height = row.kind === 'small' ? 26 : row.size * 0.72
    unfurl(ctx, p, row.y, height, () => {
      if (row.kind === 'small') {
        ctx.font = `600 ${row.size ?? 30}px ${fonts.body}`
        ctx.fillStyle = row.color
        K.trackedCenter(ctx, row.text, CX, row.y, 10)
      } else if (row.kind === 'title') {
        ctx.font = `${K.HEADLINE_WEIGHT} ${row.size}px ${fonts.display}`
        ctx.fillStyle = metal(ctx, ICE, row.y, row.size)
        ctx.textAlign = 'center'
        ctx.fillText(row.text, CX, row.y)
      } else {
        ctx.font = `600 ${row.size}px ${fonts.display}`
        ctx.fillStyle = metal(ctx, row.color, row.y, row.size)
        K.trackedCenter(ctx, row.text, CX, row.y, row.kind === 'medium' ? 6 : 4)
      }
    })
  })
  // El pie: la web, chica.
  const close = K.easeOutCubic(
    K.phase(t, script.block + (card.rows.length * 0.1 + 0.2) / tempo, 0.6),
  )
  if (close > 0 && scene.texts.site) {
    ctx.globalAlpha = close
    ctx.font = `500 28px ${fonts.body}`
    ctx.fillStyle = MUTED
    K.trackedCenter(ctx, scene.texts.site, CX, K.SAFE_BOTTOM + 40, 8)
  }
  ctx.restore()
}
