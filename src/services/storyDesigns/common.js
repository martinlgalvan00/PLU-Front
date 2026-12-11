import { BRAND } from '../../lib/brand.js'
import { resolveEventLogo } from '../../lib/eventMark.js'
import { storyKit as K, storyPosterDate, storyStillTime } from '../storyCardService.js'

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
export async function prepareCommon(data, { duration, portrait = true }) {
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
  const membership = data.kind === 'plu' ? membershipTexts(data) : null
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
    // La fecha del torneo tal como la trae el evento ("12–13 dic 2026").
    dateLine: String(event.dateLine ?? ''),
    // Las fechas crudas (ISO), para el que las compone a su manera.
    dates: {
      startsAt: event.startsAt ?? null,
      endsAt: event.endsAt ?? null,
      day: slot?.date ?? null,
    },
    // El idioma de la app, para el que compone fechas con Intl.
    locale: data.locale === 'en' ? 'en-US' : 'es-AR',
    // En números, como un afiche: SU día si ya tiene turno, si no el torneo.
    posterDate: slot?.date
      ? storyPosterDate(slot.date)
      : storyPosterDate(event.startsAt, event.endsAt),
    // Las líneas del afiche debajo del filete, cuando la pieza no es un torneo
    // (la afiliación): { days: [renglón grande], month: renglón chico }.
    poster: null,
    ...membership,
  }

  const script = K.storyScript(duration, {
    name: Boolean(athleteName),
    count: Boolean(texts.countdown),
    schedule: Boolean(slot),
  })
  const end = storyStillTime(duration)
  return {
    fonts,
    palette,
    photo,
    // Con foto, la misma de gala: protagonista a cuadro completo durante el
    // nombre (K.drawPortraitHero) y de vuelta al fondo cuando entra la cuenta.
    // `portrait: false` para un diseño que trata la foto por su cuenta.
    portraitHero: photo && portrait ? K.buildPortraitHero(photo, palette) : null,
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

/**
 * La afiliación ("Soy atleta PLU") contada como la gala de un torneo:
 *
 *   I · el escudo PLU solo (no hay escudo de torneo)
 *   II · el atleta
 *   III · TEMPORADA / 2026 — el año ocupa el lugar del número de la cuenta
 *   IV · SOY ATLETA… / PLU ARGENTINA, y debajo del filete el año y hasta
 *        cuándo vale ("2026" · "VIGENTE HASTA EL 31 DE ENERO DE 2027").
 *
 * Sin año de temporada no hay acto III y el afiche dice AFILIACIÓN ACTIVA;
 * sin vencimiento, va solo el año. Nada se inventa.
 */
export function membershipTexts(data) {
  const labels = data.labels ?? {}
  const upper = (value) => String(value ?? '').trim().toUpperCase()
  const season = upper(labels.season)
  const year = String(data.membership?.season ?? /\d{4}/.exec(season)?.[0] ?? '')
  const countdown =
    season && year && season.includes(year)
      ? (() => {
          const parts = K.splitCountdown(season, year)
          return {
            text: season,
            value: year,
            before: parts.before.trim(),
            after: parts.after.trim(),
          }
        })()
      : null
  // Debajo del filete, el año en cifras (como los días de un torneo: el
  // afiche es la imagen fija y tiene que decir la temporada sin el acto III);
  // sin año, el estado ("AFILIACIÓN ACTIVA").
  const lead = year || upper(labels.eyebrow)
  const validity = validityLine(data)
  return {
    eyebrow: upper(labels.headlineTop),
    title: upper(labels.headlineBottom),
    year: '',
    countdown,
    poster: lead ? { days: [lead], month: validity.text, monthLead: validity.lead } : null,
  }
}

/**
 * { text: "VIGENTE HASTA EL 31 DE ENERO DE 2027", lead: "VIGENTE HASTA EL" } ·
 * { text: "VALID THROUGH JANUARY 31, 2027", lead: "VALID THROUGH" }. `lead` es
 * el rótulo (el afiche lo pinta más tenue que la fecha); '' sin fecha cruda.
 */
function validityLine(data) {
  const label = String(data.labels?.validThrough ?? '').trim()
  const raw = data.membership?.validUntil
  const date = raw ? new Date(String(raw).includes('T') ? raw : `${raw}T12:00:00-03:00`) : null
  if (label && date && !Number.isNaN(date.getTime())) {
    const english = data.locale === 'en'
    const text = new Intl.DateTimeFormat(english ? 'en-US' : 'es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(date)
    const lead = `${label}${english ? '' : ' el'}`.toUpperCase()
    return { text: `${lead} ${text.toUpperCase()}`, lead }
  }
  // Sin fecha cruda, el texto ya armado de la credencial ("Vigente hasta 31 ene 2027").
  return { text: String(data.labels?.detail ?? '').trim().toUpperCase(), lead: '' }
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

/** El material de los titulares (el mismo de gala): ver `metal` en storyCardService. */
export function metal(ctx, color, baseline, size) {
  return K.metal(ctx, color, baseline, size)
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
