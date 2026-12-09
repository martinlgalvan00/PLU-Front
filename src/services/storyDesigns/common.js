import { BRAND } from '../../lib/brand.js'
import { resolveEventLogo } from '../../lib/eventMark.js'
import { storyKit as K, storyStillTime } from '../storyCardService.js'

/**
 * Lo que comparten los diseños de la historia "Compito en" (storyDesigns/):
 * fuentes, paleta, escudos, foto, el guion con sus acentos y los textos ya
 * armados. Cada diseño decide cómo se ve; acá no se dibuja nada.
 *
 * Reglas de todos los diseños (las mismas que gala):
 * - El último cuadro es la imagen fija: todo efecto vale 0 al final.
 * - El primer cuadro es la miniatura de WhatsApp y la galería: nunca negro.
 * - Las zonas que tapa Instagram (arriba ~200 px, abajo ~270 px) van sin texto.
 * - Datos reales tal cual: lo que falta no se inventa, se omite.
 */
export async function prepareCommon(data, { duration }) {
  const display = K.readToken('--font-headline', "'Barlow Condensed', 'Arial Narrow', sans-serif")
  const body = K.readToken('--font-family', "'Poppins', system-ui, sans-serif")
  const fonts = { display, body }
  const palette = {
    obsidian: K.readToken('--plu-obsidian', '#05070a'),
    midnight: K.readToken('--plu-midnight', '#101e30'),
    atlantic: K.readToken('--plu-atlantic', '#102c49'),
  }
  // Sólo logos del bundle: una URL de otro origen mancharía el lienzo.
  const eventLogoSrc = resolveEventLogo({ slug: data.eventSlug, title: data.event?.title })
  const [photo, logo, eventLogo] = await Promise.all([
    data.photoDataUrl ? K.loadImage(data.photoDataUrl).catch(() => null) : null,
    K.loadImage(BRAND.logoArgentinaUrl).catch(() => null),
    eventLogoSrc ? K.loadImage(eventLogoSrc).catch(() => null) : null,
    K.ensureFonts(display, body),
  ])

  const event = data.event ?? {}
  const { name: title, year } = K.splitYear(event.title)
  const slot = event.slot?.day ? event.slot : null
  const countdown = String(event.countdown?.text ?? '').trim()
    ? (() => {
        const text = String(event.countdown.text).toUpperCase()
        const parts = K.splitCountdown(text, String(event.countdown.value ?? ''))
        return {
          text,
          value: parts.digits.join(''),
          before: parts.before.trim(),
          after: parts.after.trim(),
        }
      })()
    : null
  const athleteName = String(data.athleteName ?? '')
    .trim()
    .toUpperCase()
  const texts = {
    eyebrow: String(data.labels?.eyebrow ?? '').toUpperCase(),
    title: title.toUpperCase(),
    year,
    // Con turno asignado, SU día y hora; si no, las fechas del torneo.
    date: (slot
      ? [slot.day, slot.time].filter(Boolean).join(' · ')
      : String(event.dateLine ?? '')
    ).toUpperCase(),
    day: slot ? slot.day.toUpperCase() : '',
    time: slot?.time ?? '',
    turn: slot ? [slot.session, slot.platform].filter(Boolean).join(' · ').toUpperCase() : '',
    session: slot?.session ? slot.session.toUpperCase() : '',
    platform: slot?.platform ? slot.platform.toUpperCase() : '',
    place: String(event.place ?? ''),
    athlete: athleteName,
    cls: K.competitorClass(event),
    countdown,
    site: String(data.labels?.footerLeft ?? '').toUpperCase(),
  }

  const script = K.storyScript(duration, {
    name: Boolean(athleteName),
    count: Boolean(countdown),
    schedule: Boolean(slot),
  })
  const end = storyStillTime(duration)
  return {
    fonts,
    palette,
    photo,
    // Con foto, la misma de gala: protagonista a cuadro completo durante el
    // nombre (K.drawPortraitHero) y de vuelta al fondo cuando entra la cuenta.
    portraitHero: photo ? K.buildPortraitHero(photo, palette) : null,
    logo,
    eventLogo,
    texts,
    script,
    accents: K.storyAccents(script, end),
    duration,
    end,
    seed: `${data.kind}:${data.athleteName}`,
  }
}

// Partículas que van pegadas al apellido ("DI SANTO", "DE LA FUENTE").
const NAME_PARTICLES = new Set([
  'DA',
  'DE',
  'DEL',
  'DI',
  'DO',
  'DOS',
  'DU',
  'LA',
  'LAS',
  'LE',
  'LOS',
  'VAN',
  'VON',
  'Y',
])

/**
 * Nombre(s) y apellido en dos renglones: "JUAN PABLO / PEREZ", "AGUSTÍN /
 * DI SANTO". El apellido es la última palabra con sus partículas.
 */
export function nameLines(name) {
  const words = name.split(/\s+/).filter(Boolean)
  if (words.length < 2) return [name]
  let cut = words.length - 1
  while (cut > 1 && NAME_PARTICLES.has(words[cut - 1])) cut -= 1
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')]
}

// El material de los titulares: hielo satinado (blanco arriba, plata azulada
// abajo) en vez de un blanco plano, y lo mismo en celeste. Solo en tipografía
// grande: en un texto chico el degradé no se lee y lo ensucia.
const METAL = {
  [K.ICE]: ['#ffffff', '#e9f2f9', '#a9c3d8'],
  [K.SKY]: ['#bfe6fb', '#80c6ee', '#4d93c2'],
}

/**
 * Relleno con material para un renglón de tipografía display de `size` px
 * apoyado en `baseline` (en las coordenadas actuales del lienzo). Un color sin
 * material vuelve tal cual.
 */
export function metal(ctx, color, baseline, size) {
  const stops = METAL[color]
  if (!stops) return color
  const gradient = ctx.createLinearGradient(0, baseline - size * 0.74, 0, baseline + size * 0.02)
  gradient.addColorStop(0, stops[0])
  gradient.addColorStop(0.5, stops[1])
  gradient.addColorStop(1, stops[2])
  return gradient
}

// El reflejo del cartel: una sola franja dorada clara cruza el título ya
// armado, como luz sobre metal (la misma de gala). Termina antes del último
// cuadro: la imagen fija no la lleva.
const SHEEN = Object.freeze({ after: 1.5, duration: 1.5, band: 150, tail: 0.4 })

/**
 * La máscara del título del cartel final, una vez por escena. `lines`:
 * [{ text, x, baseline, size, align }] tal como se dibujan.
 */
export function buildTitleSheen(lines, font) {
  if (!lines.length) return null
  const top = Math.min(...lines.map((line) => line.baseline - line.size * 0.8))
  const bottom = Math.max(...lines.map((line) => line.baseline + line.size * 0.1))
  return K.buildSweep(
    (c) => {
      c.fillStyle = '#fff'
      lines.forEach((line) => {
        c.font = font(line.size)
        c.textAlign = line.align
        c.fillText(line.text, line.x, line.baseline)
      })
    },
    { x: 0, y: top, width: K.WIDTH, height: bottom - top },
  )
}

/** El cruce del reflejo, un rato después de que se arma el cartel (si entra antes del final). */
export function drawTitleSheen(ctx, scene, t) {
  if (!scene.sheen) return
  const start = scene.script.block + SHEEN.after / (scene.script.tempo ?? 1)
  if (start + SHEEN.duration > scene.end - SHEEN.tail) return
  K.drawSweep(ctx, scene.sheen, K.phase(t, start, SHEEN.duration), SHEEN.band)
}

/** Imagen centrada dentro de un cuadrado, sin deformarla. */
export function drawContained(ctx, image, x, y, size) {
  const w = image.naturalWidth || image.width
  const h = image.naturalHeight || image.height
  if (!w || !h) return
  const scale = size / Math.max(w, h)
  ctx.drawImage(image, x + (size - w * scale) / 2, y + (size - h * scale) / 2, w * scale, h * scale)
}

/** Los escudos (PLU y, si tiene, el del torneo) en fila, centrados en `cx`. */
export function drawMarks(ctx, { logo, eventLogo }, cx, y, size, gap) {
  const marks = [logo, eventLogo].filter(Boolean)
  const total = marks.length * size + (marks.length - 1) * gap
  marks.forEach((image, index) => {
    const x = cx - total / 2 + index * (size + gap)
    if (image === logo) ctx.drawImage(image, x, y, size, size)
    else drawContained(ctx, image, x, y, size)
  })
}
