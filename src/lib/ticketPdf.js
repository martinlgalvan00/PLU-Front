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
  const digits = String(value ?? '').replace(/\D/g, '')
  if (digits.length < 5) return ''
  return `••••${digits.slice(-4)}`
}
