import { createHash } from 'node:crypto'
import QRCode from 'qrcode'
import { formatTicketRevealWhen, partitionTicketsByReveal } from '../../../src/lib/ticketReveal.js'
import { SHORT_TICKETS_PATH } from '../../../src/lib/ticketsRoute.js'
import { describeTicketValidity, ticketValidityLines } from '../../../src/lib/ticketValidityCopy.js'
import es from '../../../src/i18n/locales/es.js'
import { translate } from '../../../src/i18n/translate.js'

const translateEs = (key, vars) => translate(es, key, vars)

/**
 * Mail de una entrada ya paga: un PNG por credencial y el código de puerta
 * en el cuerpo. El `qr_token` no viaja en los params (el outbox los guarda).
 * El código sí, marcado como sensible en el catálogo, así el log lo redacta.
 */

export function buildTicketScanUrl(appUrl, token, eventSlug) {
  const base = String(appUrl || 'https://www.powerliftingunited.ar').replace(/\/$/, '')
  const url = new URL(base)
  url.searchParams.set('credencial', String(token))
  if (eventSlug) url.searchParams.set('evento', String(eventSlug))
  url.searchParams.set('tipo', 'ticket')
  return url.toString()
}

/** El mail con QR ya salió, o no va a salir. Un `skipped` (Brevo apagado) no cuenta: hay que reintentar. */
export function ticketRevealMailSettled(result) {
  const status = result?.status
  return status === 'sent' || status === 'duplicate' || status === 'suppressed' || status === 'already'
}

/** Huella corta del destinatario: la clave no guarda el mail en claro. */
function recipientTag(email) {
  const normalized = String(email ?? '').trim().toLowerCase()
  return normalized ? createHash('sha256').update(normalized).digest('hex').slice(0, 12) : 'none'
}

/**
 * `resend: true` es el autoservicio del comprador: uno por compra, por día y
 * por destinatario (corregir el mail desde el panel tiene que poder reenviar
 * a la dirección nueva el mismo día). `resend: 'staff'` es el reenvío del
 * panel: no lo frena el del comprador, solo un doble clic en el mismo minuto.
 */
export function ticketConfirmationIdempotencyKey(order, { resend = false, now = new Date() } = {}) {
  if (resend) {
    const day = now.toISOString().slice(0, 10)
    const base = `email:ticket-confirmation:${order.id}:resend:${day}:${recipientTag(order.buyer_email)}`
    return resend === 'staff' ? `${base}:staff:${now.toISOString().slice(11, 16)}` : base
  }
  return `email:ticket-confirmation:${order.id}:${order.updated_at}`
}

function field(ticket, ...keys) {
  for (const key of keys) {
    const value = ticket?.[key]
    if (value != null && value !== '') return value
  }
  return null
}

export function isPrimaryTicket(ticket) {
  return ticket?.is_primary_credential !== false && ticket?.isPrimaryCredential !== false
}

/** Una compra de entrenador emite dos credenciales y sigue siendo una entrada. */
export function countBillableTickets(tickets = []) {
  const list = Array.isArray(tickets) ? tickets : []
  const primary = list.filter(isPrimaryTicket).length
  return primary || list.length
}

function attachmentName(ticketCode) {
  const code = String(ticketCode ?? 'entrada')
    .replace(/[^\w.-]+/g, '-')
    .slice(0, 60)
  return `qr-${code}.png`
}

/**
 * Todas las credenciales que se pueden mostrar, primarias primero.
 * La secundaria de un entrenador también abre una puerta: va en el mail.
 */
export function listMailablePasses(tickets = []) {
  const list = (Array.isArray(tickets) ? tickets : []).filter(
    (ticket) => ticket?.status !== 'cancelada',
  )
  return [...list].sort((left, right) => {
    const leftPrimary = isPrimaryTicket(left)
    const rightPrimary = isPrimaryTicket(right)
    if (leftPrimary === rightPrimary) return 0
    return leftPrimary ? -1 : 1
  })
}

/**
 * «La entrada dice qué vale», con los mismos textos que Mis entradas: qué
 * días vale cada QR y, en un par (puerta + entrada en calor), que es el
 * mismo día. Sin datos de vigencia en la fila, no dice nada.
 */
export function passValidityLines(ticket, tickets = [], now = new Date()) {
  const bundleId = field(ticket, 'bundle_id', 'bundleId')
  const bundle = bundleId
    ? tickets.filter((item) => field(item, 'bundle_id', 'bundleId') === bundleId)
    : [ticket]
  return ticketValidityLines(describeTicketValidity(ticket, { now, bundle }), {
    t: translateEs,
    locale: 'es',
    // La regla del primer ingreso ya va en el aviso «Entrada de 1 día a elección».
    withRule: false,
  }).map((line) => line.text)
}

async function renderQrPng(text) {
  return QRCode.toBuffer(text, { errorCorrectionLevel: 'H', margin: 2, width: 640 })
}

function passIdentity(ticket) {
  const name = field(ticket, 'attendee_name', 'attendeeName')
  const type =
    field(ticket, 'credential_label', 'credentialLabel') ||
    ticket?.ticket_types?.name ||
    field(ticket, 'ticket_type_name', 'ticketTypeName') ||
    null
  return { name: name ?? '', type: type ?? '' }
}

export async function buildTicketConfirmationDelivery({
  order,
  tickets = [],
  event = null,
  appUrl,
  resend = false,
  now = new Date(),
  openKey = null,
  idempotencyKey = null,
  renderQr = renderQrPng,
} = {}) {
  if (!order?.buyer_email) return null

  const slug = event?.slug ?? null
  const mailable = listMailablePasses(tickets)
  const split = partitionTicketsByReveal(mailable, event, now)
  const rendered = await Promise.all(
    split.visible.map(async ({ ticket }) => {
      const qrToken = field(ticket, 'qr_token', 'qrToken')
      const gateCode = field(ticket, 'gate_code', 'gateCode')
      const identity = passIdentity(ticket)
      const ticketCode = field(ticket, 'ticket_code', 'ticketCode') || field(ticket, 'id')
      const png = qrToken ? await renderQr(buildTicketScanUrl(appUrl, qrToken, slug)) : null
      return {
        file: png
          ? { name: attachmentName(ticketCode), content: Buffer.from(png).toString('base64') }
          : null,
        pass:
          identity.name || identity.type || gateCode
            ? {
                ...identity,
                gateCode: gateCode ?? '',
                validity: passValidityLines(ticket, mailable, now),
              }
            : null,
      }
    }),
  )
  const attachment = []
  const passes = []
  for (const item of rendered) {
    if (item.file) attachment.push(item.file)
    if (item.pass) passes.push(item.pass)
  }
  for (const { ticket } of split.sealed) {
    const identity = passIdentity(ticket)
    if (identity.name || identity.type) passes.push({ ...identity, gateCode: '' })
  }

  const reference = order.reference ?? ''
  const origin = String(appUrl || '').replace(/\/$/, '')
  const sealed = split.visible.length === 0 && split.sealed.length > 0
  // Pase de 1 día a elección: el comprador tiene que saber que el primer
  // ingreso fija el día y que el otro queda vencido.
  const pickOneDay = listMailablePasses(tickets).some(
    (ticket) => field(ticket, 'qr_validity_mode', 'qrValidityMode') === 'first_entry_day',
  )

  return {
    to: order.buyer_email,
    toName: order.buyer_name,
    entityType: 'ticket_order',
    entityId: order.id,
    revealComplete: split.revealComplete,
    idempotencyKey:
      idempotencyKey ?? ticketConfirmationIdempotencyKey(order, { resend, now }),
    attachment,
    params: {
      name: order.buyer_name,
      eventTitle: event?.title ?? 'PLU ARG',
      eventDate: event?.starts_at ?? event?.eventDate ?? null,
      venue: event?.venue ?? null,
      quantity: String(countBillableTickets(tickets)),
      reference,
      sealed,
      pickOneDay,
      revealWhen: split.sealed.length > 0 ? formatTicketRevealWhen(split.revealAt, 'es') : '',
      ticketUrl: reference
        ? `${origin}${SHORT_TICKETS_PATH}?ref=${encodeURIComponent(reference)}${
            openKey ? `&k=${encodeURIComponent(openKey)}` : ''
          }`
        : '',
      passes,
    },
  }
}
