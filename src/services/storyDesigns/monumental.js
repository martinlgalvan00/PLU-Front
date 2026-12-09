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
 * Diseño "Monumental" — solo tipografía, a sangre.
 *
 * Un dato por golpe, cada uno ocupando el ancho entero: el torneo, el nombre,
 * la categoría, el número que cuenta hasta el día, el día y la hora. Entre
 * tramo y tramo, corte seco (sin fundidos); dentro del tramo, cada renglón
 * sube desde su propia ranura. Obsidiana lisa y un único acento celeste: la
 * cuenta regresiva. El cartel final apila todo justificado al mismo ancho,
 * como un afiche tipográfico.
 */

const { WIDTH, HEIGHT, CX, ICE, SKY, MUTED, HAIRLINE } = K
const LEFT = 72
const SPAN = WIDTH - LEFT * 2
const MIDDLE = 960
// Alto de la mayúscula de Barlow Condensed respecto del tamaño.
const CAP = 0.7
const WEIGHT = 600
const REVEAL = Object.freeze({ duration: 0.5, stagger: 0.07 })

// ---- Escena -----------------------------------------------------------------

export async function prepareDesignScene(data, { duration }) {
  const common = await prepareCommon(data, { duration })
  const { texts, fonts, palette, photo, script } = common
  const ctx = K.makeCanvas(8, 8).getContext('2d')
  const fit = (text, max) => fitLine(ctx, text, fonts.display, max)
  const scene = { ...common, base: buildBase(palette, photo) }

  scene.beats = buildBeats(scene, fit)
  scene.poster = buildPoster(ctx, texts, fonts)
  scene.sheen = buildTitleSheen(
    scene.poster.lines
      .filter((line) => line.title)
      .map((line) => ({
        text: line.text,
        x: LEFT,
        baseline: line.baseline,
        size: line.size,
        align: 'left',
      })),
    (size) => `${WEIGHT} ${size}px ${fonts.display}`,
  )
  scene.render = (c, t, end) => drawFrame(c, scene, t, end)
  return scene

  function buildBeats() {
    const beats = []
    const name = script.name
    const count = script.count
    const schedule = script.schedule
    const firstBeat = name?.start ?? count?.start ?? schedule?.start ?? script.block
    const intro = texts.title.split(/\s+/).filter(Boolean)
    beats.push({
      start: 0,
      end: firstBeat,
      lines: stack(
        [
          ...lineGroups(intro).map((text) => ({ text, size: fit(text, 420) })),
          texts.year && {
            text: texts.year,
            size: 46,
            body: true,
            color: MUTED,
            spacing: 18,
            gap: 56,
          },
        ].filter(Boolean),
      ),
      marks: true,
      // El primer tramo ya está armado en el primer cuadro (la miniatura).
      still: true,
    })
    if (name && texts.athlete) {
      const lines = nameLines(texts.athlete)
      beats.push({
        start: name.start,
        end: name.out,
        lines: stack(lines.map((text) => ({ text, size: fit(text, 460) }))),
      })
    }
    // Entre el nombre y la cuenta, la categoría (si hay lugar para un golpe).
    const classStart = name?.out
    const classEnd = count?.start ?? schedule?.start ?? script.block
    const cls = K.classText(texts.cls)
    if (name && cls && classEnd - classStart >= 0.45) {
      const parts = [texts.cls.weight, texts.cls.rest].filter(Boolean)
      beats.push({
        start: classStart,
        end: classEnd,
        lines: stack(
          parts.map((text, index) => ({
            text,
            size: fit(text, index ? 220 : 400),
            color: index ? MUTED : ICE,
          })),
        ),
      })
    }
    if (count && texts.countdown)
      beats.push({
        start: count.start,
        end: schedule?.start ?? count.leave,
        count: buildCount(ctx, texts.countdown, fonts),
      })
    if (schedule && texts.day) {
      const day = { text: texts.day, size: fit(texts.day, 300) }
      const time = texts.time && { text: texts.time, size: fit(texts.time, 560), at: schedule.lit }
      const turn = texts.turn && {
        text: texts.turn,
        size: fitBody(ctx, texts.turn, fonts.body, 56, 10),
        body: true,
        color: MUTED,
        spacing: 10,
        gap: 64,
        at: schedule.lit + 0.15,
      }
      beats.push({
        start: schedule.start,
        end: schedule.out,
        lines: stack([day, time, turn].filter(Boolean)),
      })
    }
    return beats
  }
}

/** El tamaño con el que `text` ocupa el ancho entero (hasta `max`). */
function fitLine(ctx, text, family, max) {
  ctx.font = `${WEIGHT} 100px ${family}`
  const width = ctx.measureText(text).width || 1
  return Math.max(60, Math.min(max, Math.floor((100 * SPAN) / width)))
}

/** El tamaño (hasta `max`) con el que un texto chico con espaciado entra en el ancho. */
function fitBody(ctx, text, family, max, spacing) {
  return K.fitSize(ctx, text, {
    weight: 600,
    family,
    size: max,
    minSize: 28,
    maxWidth: SPAN,
    spacing,
  })
}

/** Palabras del torneo en renglones que no queden ni muy cortos ni muy largos. */
function lineGroups(words) {
  if (words.length <= 2) return words
  // Tres o más palabras: dos renglones lo más parejos posible.
  let best = 1
  let bestDiff = Infinity
  for (let cut = 1; cut < words.length; cut += 1) {
    const diff = Math.abs(words.slice(0, cut).join(' ').length - words.slice(cut).join(' ').length)
    if (diff < bestDiff) {
      best = cut
      bestDiff = diff
    }
  }
  return [words.slice(0, best).join(' '), words.slice(best).join(' ')]
}

/**
 * Renglones apilados y centrados en el alto: cada uno con su línea de base.
 * Las mayúsculas se separan un 18 % de su tamaño (más aire bajo un texto chico).
 */
function stack(lines, middle = MIDDLE) {
  const heights = lines.map((line) => line.size * CAP)
  const gaps = lines
    .slice(1)
    .map((line, index) => line.gap ?? Math.max(28, Math.min(line.size, lines[index].size) * 0.18))
  const total = heights.reduce((sum, h) => sum + h, 0) + gaps.reduce((sum, g) => sum + g, 0)
  let y = middle - total / 2
  return lines.map((line, index) => {
    y += heights[index]
    const out = { ...line, baseline: y }
    y += gaps[index] ?? 0
    return out
  })
}

function buildCount(ctx, countdown, { display, body }) {
  if (!countdown.value) {
    const words = countdown.text.split(/\s+/).filter(Boolean)
    return {
      words: stack(
        words.map((text, index) => ({
          text,
          size: fitLine(ctx, text, display, 520),
          color: index ? ICE : SKY,
        })),
      ),
    }
  }
  // El número a sangre: tan alto como entre (las dos cifras también caben).
  const size = Math.min(1250, fitLine(ctx, '8'.repeat(countdown.value.length), display, 1250))
  ctx.font = `${WEIGHT} ${size}px ${display}`
  const baseline = MIDDLE + (size * CAP) / 2
  return {
    size,
    baseline,
    body,
    before: countdown.before && { text: countdown.before, baseline: baseline - size * CAP - 70 },
    after: countdown.after && { text: countdown.after, baseline: baseline + 118 },
  }
}

/** Obsidiana lisa; la foto, si hay, en blanco y negro muy baja. */
function buildBase({ obsidian }, photo) {
  const canvas = K.makeCanvas()
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = obsidian
  ctx.fillRect(0, 0, WIDTH, HEIGHT)
  if (photo) {
    ctx.globalAlpha = 0.3
    ctx.drawImage(K.tonePortrait(photo, WIDTH, HEIGHT), 0, 0)
    ctx.globalAlpha = 1
    K.drawVignette(ctx)
  }
  K.ditherCanvas(ctx, K.seeded('monumental'))
  return canvas
}

/**
 * El afiche final: todos los datos justificados al mismo ancho, del rótulo a
 * la cuenta regresiva. Si no entra en el alto útil, se achica todo parejo.
 */
function buildPoster(ctx, texts, { display, body }) {
  const cls = K.classText(texts.cls)
  const fit = (text, max) => fitLine(ctx, text, display, max)
  // Lo chico (rótulo, categoría, turno) en texto con espaciado, pegado al dato
  // grande que acompaña; entre un dato grande y el siguiente, más aire.
  const small = (text) => ({
    text,
    size: fitBody(ctx, text, body, 38, 12),
    body: true,
    color: MUTED,
    spacing: 12,
    gap: 34,
  })
  const big = (text, max, extra) => ({ text, size: fit(text, max), gap: 64, ...extra })
  const title = lineGroups(texts.title.split(/\s+/).filter(Boolean))
  const lines = [
    texts.eyebrow && { ...small(texts.eyebrow), color: MUTED },
    ...title.map((text, index) => ({ ...big(text, 300), gap: index ? 30 : 40, title: true })),
    texts.athlete && big(texts.athlete, 170),
    cls && small(cls),
    texts.date && big(texts.date, 150),
    texts.turn && small(texts.turn),
    texts.countdown && big(texts.countdown.text, 230, { color: SKY }),
  ].filter(Boolean)
  // Alto útil: debajo de la franja de Instagram y arriba del pie.
  const room = { top: 250, bottom: K.SAFE_BOTTOM - 20 }
  let laid = stack(lines, (room.top + room.bottom) / 2)
  const height = () => laid[laid.length - 1].baseline - (laid[0].baseline - laid[0].size * CAP)
  if (height() > room.bottom - room.top) {
    const scale = (room.bottom - room.top) / height()
    laid = stack(
      lines.map((line) => (line.body ? line : { ...line, size: Math.floor(line.size * scale) })),
      (room.top + room.bottom) / 2,
    )
  }
  return { lines: laid, footer: K.SAFE_BOTTOM + 40 }
}

// ---- Dibujo -----------------------------------------------------------------

function drawFrame(ctx, scene, t) {
  ctx.save()
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.drawImage(scene.base, 0, 0)
  K.drawPortraitHero(ctx, scene, t)
  // Golpe en cada acento: un empujón de escala, 0 en el último cuadro.
  // Solo los golpes mueven (los acentos de compás son respiración de luz).
  const hit = Math.min(1, K.accentLevel(t, scene.accents, { soft: false }))
  const beat = scene.beats.find((item) => t >= item.start && t < item.end)
  if (beat) drawBeat(ctx, scene, beat, t, hit)
  else if (t >= scene.script.block) {
    drawPoster(ctx, scene, t)
    drawTitleSheen(ctx, scene, t)
  }
  ctx.restore()
}

/** Cámara del tramo: se acerca despacio y salta un poco en cada acento. */
function push(ctx, beat, t, hit) {
  const p = K.phase(t, beat.start, Math.max(0.5, beat.end - beat.start))
  const scale = 1 + 0.035 * K.easeInOutSine(p) + 0.025 * hit
  ctx.translate(CX, MIDDLE)
  ctx.scale(scale, scale)
  ctx.translate(-CX, -MIDDLE)
}

function drawBeat(ctx, scene, beat, t, hit) {
  ctx.save()
  push(ctx, beat, t, hit)
  if (beat.count) drawCount(ctx, scene, beat, t)
  else
    beat.lines.forEach((line, index) =>
      drawLine(
        ctx,
        scene,
        line,
        beat.still ? 0 : (line.at ?? beat.start + index * REVEAL.stagger),
        t,
      ),
    )
  if (beat.marks) {
    // Los escudos del primer cuadro (la miniatura), chicos, sobre el título.
    const top = beat.lines[0].baseline - beat.lines[0].size * CAP - 190
    ctx.globalAlpha = 0.92
    drawMarks(ctx, scene, CX, top, 120, 40)
    ctx.globalAlpha = 1
  }
  ctx.restore()
}

/**
 * Un renglón que sube desde su ranura: el texto entra desde abajo de su línea
 * de base, recortado a su propio alto, y se frena. Antes de `from`, nada.
 */
function drawLine(ctx, { fonts }, line, from, t) {
  const p = from <= 0 ? 1 : K.easeOutExpo(K.phase(t, from, REVEAL.duration))
  if (p <= 0) return
  const capHeight = line.size * CAP
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, line.baseline - capHeight - line.size * 0.12, WIDTH, capHeight + line.size * 0.3)
  ctx.clip()
  ctx.translate(0, (1 - p) * capHeight * 1.2)
  ctx.font = line.body
    ? `600 ${line.size}px ${fonts.body}`
    : `${WEIGHT} ${line.size}px ${fonts.display}`
  ctx.fillStyle = line.body
    ? (line.color ?? ICE)
    : metal(ctx, line.color ?? ICE, line.baseline, line.size)
  ctx.textAlign = 'left'
  K.tracked(ctx, line.text, LEFT, line.baseline, line.spacing ?? 0)
  ctx.restore()
}

/**
 * La cuenta a sangre: cada número aparece de golpe (corte seco) y el último,
 * el del día real, se queda en celeste. Arriba y abajo, las palabras.
 */
function drawCount(ctx, scene, beat, t) {
  const { texts, fonts, script } = scene
  const { count } = beat
  if (count.words) {
    count.words.forEach((line, index) =>
      drawLine(ctx, scene, line, beat.start + index * REVEAL.stagger, t),
    )
    return
  }
  const cue = script.count
  const value = Number(texts.countdown.value)
  const steps = 6
  const roll = K.phase(t, cue.start + 0.1, cue.roll ?? 1)
  const shown =
    roll >= 1 ? value : value + steps - Math.min(steps, Math.floor(steps * K.easeOutCubic(roll)))
  const landed = t >= cue.land
  ctx.font = `${WEIGHT} ${count.size}px ${fonts.display}`
  ctx.textAlign = 'center'
  ctx.fillStyle = metal(ctx, landed ? SKY : ICE, count.baseline, count.size)
  // Al aterrizar, un corte a un poco más grande que se asienta.
  const punch = landed ? 1 + 0.08 * (1 - K.easeOutExpo(K.phase(t, cue.land, 0.45))) : 1
  ctx.save()
  ctx.translate(CX, MIDDLE)
  ctx.scale(punch, punch)
  ctx.translate(-CX, -MIDDLE)
  ctx.fillText(String(shown), CX, count.baseline)
  ctx.restore()
  for (const words of [count.before, count.after]) {
    if (!words) continue
    const p = K.easeOutExpo(K.phase(t, cue.land - 0.1, 0.5))
    if (p <= 0) continue
    ctx.save()
    ctx.globalAlpha = p
    ctx.font = `600 64px ${fonts.body}`
    ctx.fillStyle = ICE
    K.trackedCenter(ctx, words.text, CX, words.baseline + (1 - p) * 30, 22)
    ctx.restore()
  }
}

function drawPoster(ctx, scene, t) {
  const { poster, script, fonts } = scene
  const tempo = script.tempo ?? 1
  poster.lines.forEach((line, index) =>
    drawLine(ctx, scene, line, script.block + (index * 0.09) / tempo, t),
  )
  // El pie: los escudos a la izquierda y la web a la derecha, con un filete.
  const p = K.easeOutCubic(
    K.phase(t, script.block + (poster.lines.length * 0.09 + 0.2) / tempo, 0.6),
  )
  if (p <= 0) return
  ctx.save()
  ctx.globalAlpha = p
  ctx.fillStyle = HAIRLINE
  ctx.fillRect(LEFT, poster.footer - 70, SPAN * p, 1.5)
  const marks = [scene.logo, scene.eventLogo].filter(Boolean).length
  drawMarks(ctx, scene, LEFT + (marks * 84 + (marks - 1) * 24) / 2, poster.footer - 36, 84, 24)
  if (scene.texts.site) {
    ctx.font = `500 28px ${fonts.body}`
    ctx.fillStyle = MUTED
    ctx.textAlign = 'right'
    K.tracked(ctx, scene.texts.site, WIDTH - LEFT - 8, poster.footer + 16, 8)
  }
  ctx.restore()
}
