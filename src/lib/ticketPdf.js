import { buildCredentialUrl } from './credentialQr.js'
import { HOLDER_CREDENTIAL_STATE, holderCredentialState } from './ticketHolderState.js'

/**
 * ticketPdf.js — PLU ARG
 *
 * Reglas puras del PDF de entradas (qué se puede exportar y cómo se llama el
 * archivo). El dibujo vive en `ticketPdfService.js` y la hoja en
 * `TicketPdfSheet.jsx`; acá no hay DOM.
 */

/**
 * Lo que va DENTRO del QR: byte a byte lo mismo que el pase en pantalla
 * (`TicketPassPreview`): la credencial firmada si existe, si no el token dentro
 * de la URL de verificación de la entrada. Si difirieran, el PDF y la pantalla
 * serían dos códigos distintos para la misma entrada.
 */
export function ticketQrText(ticket, fallbackEventSlug = '') {
  const code = ticket?.signedCredential ?? ticket?.qrToken
  if (!code) return ''
  return buildCredentialUrl({
    code: String(code),
    eventSlug: ticket.eventSlug || fallbackEventSlug || 'preview',
    type: 'ticket',
  })
}

/**
 * ¿Esta entrada puede ir a un PDF? Solo si hoy muestra un QR vivo: sin token
 * (sellada hasta el revelado, bloqueada) o ya usada/vencida el PDF sería una
 * hoja con un código que no abre nada. Misma condición que `qrLive` de la
 * billetera.
 */
export function isPdfExportable(ticket, now = new Date()) {
  if (!ticket?.qrToken) return false
  const state = ticket.credentialState || holderCredentialState(ticket, now)
  return state === HOLDER_CREDENTIAL_STATE.LIVE
}

function slug(value, max) {
  return String(value ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '')
}

/**
 * `entrada-<evento>-<titular>.pdf` para una, `entradas-<evento>.pdf` para
 * varias: el titular sale del nombre porque es lo que ve quien lo recibe por
 * WhatsApp.
 */
export function ticketPdfFilename({ eventSlug = '', holders = [], code = '' } = {}) {
  const event = slug(eventSlug, 32) || 'evento'
  if (holders.length === 1) {
    // Con varias entradas a nombre de la misma persona, el código las distingue.
    const parts = [`entrada-${event}`, slug(holders[0], 30), slug(code, 16)].filter(Boolean)
    return `${parts.join('-')}.pdf`
  }
  return `entradas-${event}.pdf`
}

/**
 * Tamaño del título de la portada según su largo: una línea corta crece, una
 * larga cabe en dos o tres renglones sin que la portada la corte.
 */
export function pdfTitleSize(title) {
  const length = String(title ?? '').trim().length
  if (length <= 14) return 76
  if (length <= 22) return 66
  if (length <= 34) return 54
  if (length <= 46) return 44
  return 38
}

/**
 * El documento del titular, enmascarado: los últimos cuatro dígitos alcanzan
 * para que seguridad lo coteje con el DNI en mano, y el número completo no
 * queda circulando en los chats por donde se reenvía el PDF.
 */
export function maskDocument(value) {
  // Ya enmascarado por el servidor (`••••1222`): se imprime tal cual.
  if (/^•+\d{3,4}$/.test(String(value ?? '').trim())) return String(value).trim()
  const digits = String(value ?? '').replace(/\D/g, '')
  if (digits.length < 5) return ''
  return `••••${digits.slice(-4)}`
}

const ARGENTINA_NOON = 'T15:00:00.000Z'

function dateParts(isoDate, locale) {
  // Mediodía en Argentina: el día de semana no depende del huso de quien baja el PDF.
  const date = new Date(`${isoDate}${ARGENTINA_NOON}`)
  if (Number.isNaN(date.getTime())) return null
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'America/Argentina/Buenos_Aires',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value.replace(/\.$/, '')]),
  )
  return { weekday: parts.weekday, day: parts.day, month: parts.month, year: parts.year }
}

/**
 * La fecha del encabezado, sacada de las jornadas de la entrada: «Sáb 12 y
 * dom 13 dic 2026». Con más de dos jornadas, «12 al 14 dic 2026». Con año:
 * el PDF se guarda y se reenvía, y «12 dic» solo no dice de qué año es.
 * @param {string[]} isoDates fechas YYYY-MM-DD, en cualquier orden.
 */
export function formatEventDateRange(isoDates = [], locale = 'es') {
  const dates = [
    ...new Set(isoDates.filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value)))),
  ].sort()
  const parts = dates.map((iso) => dateParts(iso, locale)).filter(Boolean)
  if (parts.length === 0) return ''
  const en = locale === 'en'
  const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1)
  const first = parts[0]
  const last = parts[parts.length - 1]
  const sameMonth = first.month === last.month && first.year === last.year
  const sameYear = first.year === last.year
  if (parts.length === 1) return cap(`${first.weekday} ${first.day} ${first.month} ${first.year}`)
  if (parts.length === 2) {
    const head = sameMonth
      ? `${first.weekday} ${first.day}`
      : `${first.weekday} ${first.day} ${first.month}${sameYear ? '' : ` ${first.year}`}`
    return cap(`${head} ${en ? '&' : 'y'} ${last.weekday} ${last.day} ${last.month} ${last.year}`)
  }
  const head = sameMonth
    ? first.day
    : `${first.day} ${first.month}${sameYear ? '' : ` ${first.year}`}`
  return `${head} ${en ? 'to' : 'al'} ${last.day} ${last.month} ${last.year}`
}
