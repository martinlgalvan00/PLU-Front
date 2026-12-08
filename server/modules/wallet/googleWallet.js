import { createSign } from 'node:crypto'

/**
 * googleWallet.js — PLU ARG
 *
 * "Agregar a Google Wallet" para una entrada: un JWT `savetowallet` firmado con
 * la cuenta de servicio del emisor, con la clase del evento y el objeto de la
 * entrada adentro. Google crea o actualiza los dos al guardarlo; no hace falta
 * llamar a su API antes.
 *
 * Apagado si falta configuración: sin emisor real no hay botón (un pase que
 * aparenta estar integrado y no abre nada es peor que no tenerlo).
 *   GOOGLE_WALLET_ISSUER_ID         id numérico del emisor (Google Pay & Wallet Console)
 *   GOOGLE_WALLET_SERVICE_ACCOUNT   JSON de la clave de la cuenta de servicio
 *                                   (`client_email` y `private_key`)
 *
 * El código de barras es el MISMO texto que el QR de la pantalla y del PDF:
 * la puerta lo valida igual. Sin DNI: el pase vive en el teléfono de quien lo
 * agrega.
 */

const SAVE_URL = 'https://pay.google.com/gp/v/save/'
const LANGUAGE = 'es-419'
const ISSUER_NAME = 'Powerlifting United Argentina'
const BACKGROUND = '#05070a'

/** Lee la configuración. null si falta algo o la clave no es un JSON válido. */
export function readGoogleWalletConfig(env = process.env) {
  const issuerId = String(env.GOOGLE_WALLET_ISSUER_ID ?? '').trim()
  const raw = String(env.GOOGLE_WALLET_SERVICE_ACCOUNT ?? '').trim()
  if (!/^\d+$/.test(issuerId) || !raw) return null
  try {
    const account = JSON.parse(raw)
    const email = String(account?.client_email ?? '').trim()
    // En variables de entorno los saltos de línea de la PEM suelen llegar escapados.
    const privateKey = String(account?.private_key ?? '').replace(/\\n/g, '\n')
    if (!email || !privateKey.includes('PRIVATE KEY')) return null
    return { issuerId, email, privateKey }
  } catch {
    return null
  }
}

/** Ids de Wallet: `<emisor>.<sufijo>` con letras, números, punto, guion o guion bajo. */
function walletId(issuerId, suffix) {
  const clean = String(suffix ?? '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
  return `${issuerId}.${clean}`
}

function localized(value) {
  const text = String(value ?? '').trim()
  return text ? { defaultValue: { language: LANGUAGE, value: text } } : undefined
}

function isoOrNull(value) {
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
}

/** Saca las claves con valor undefined/null (Google rechaza campos vacíos). */
function compact(object) {
  return Object.fromEntries(
    Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ''),
  )
}

/**
 * Clase (evento) y objeto (entrada) para el JWT.
 * @param {{ issuerId: string }} config
 * @param {{ ticket: object, order: object, qrText: string, appUrl?: string }} input
 */
export function buildGoogleWalletPayload(config, { ticket, order, qrText, appUrl = '' }) {
  const eventSlug = order?.eventSlug || 'evento'
  const classId = walletId(config.issuerId, `plu-${eventSlug}`)
  const start = isoOrNull(order?.eventStartsAt)
  const validFrom = isoOrNull(ticket?.valid_from)
  const validUntil = isoOrNull(ticket?.valid_until)

  const eventClass = compact({
    id: classId,
    issuerName: ISSUER_NAME,
    reviewStatus: 'UNDER_REVIEW',
    eventName: localized(order?.eventTitle),
    venue: order?.eventVenue ? compact({ name: localized(order.eventVenue) }) : undefined,
    dateTime: start ? { start } : undefined,
    hexBackgroundColor: BACKGROUND,
    homepageUri: appUrl ? { uri: appUrl, description: ISSUER_NAME } : undefined,
  })

  const eventObject = compact({
    id: walletId(config.issuerId, `ticket-${ticket.id}`),
    classId,
    state: 'ACTIVE',
    ticketHolderName: ticket?.attendee_name || undefined,
    ticketNumber: ticket?.ticket_code || undefined,
    ticketType: localized(ticket?.credential_label || ticket?.ticket_type_name),
    barcode: compact({
      type: 'QR_CODE',
      value: qrText,
      // El código para dictar, bajo el QR: si la cámara no lo lee, Seguridad lo tipea.
      alternateText: ticket?.gate_code || undefined,
    }),
    validTimeInterval:
      validFrom || validUntil
        ? compact({
            start: validFrom ? { date: validFrom } : undefined,
            end: validUntil ? { date: validUntil } : undefined,
          })
        : undefined,
    hexBackgroundColor: BACKGROUND,
  })

  return { eventTicketClasses: [eventClass], eventTicketObjects: [eventObject] }
}

/**
 * URL "Guardar en Google Wallet" firmada (RS256).
 * @returns {string}
 */
export function buildGoogleWalletSaveUrl(config, input, { now = Date.now() } = {}) {
  const header = { alg: 'RS256', typ: 'JWT' }
  const claims = {
    iss: config.email,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor(now / 1000),
    ...(input.appUrl ? { origins: [input.appUrl] } : {}),
    payload: buildGoogleWalletPayload(config, input),
  }
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`
  const signature = createSign('RSA-SHA256').update(unsigned).sign(config.privateKey)
  return `${SAVE_URL}${unsigned}.${base64url(signature)}`
}
