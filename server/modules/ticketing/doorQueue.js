import { canonicalDni } from '../../../shared/stationDniCode.js'

/**
 * "Aprobar QRs" (12/12): las compras de un evento que la puerta puede resolver.
 * - Pendientes manuales: transferencia con comprobante (la persona la cargó
 *   desde el link), transferencia sin comprobante, o efectivo "en el lugar".
 * - Aprobadas (solo buscando): para reenviar el QR o corregir el mail.
 *
 * El puesto es una cuenta compartida: la fila no lleva mail, DNI completo ni
 * QR. Del mail de una aprobada va una pista enmascarada para confirmarlo con
 * la persona. Se busca por el DNI entero (el que la persona muestra), por
 * nombre, por el código de la compra o por el de la entrada (`TCK-…`, el que
 * la tarjeta "Sin pagar" del puesto muestra); un pedazo de DNI no alcanza,
 * para que no se pueda recorrer documentos ajenos de a dígitos.
 */

const MIN_NAME_QUERY = 3
const MIN_CODE_QUERY = 6

export function maskDni(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '')
  return digits ? `•••${digits.slice(-3)}` : ''
}

/** `pablo.insaurralde@outlook.com.ar` → `pa•••@outlook.com.ar`. */
export function maskEmail(raw) {
  const email = String(raw ?? '').trim()
  const at = email.lastIndexOf('@')
  if (at <= 0) return ''
  return `${email.slice(0, Math.min(2, at))}•••${email.slice(at)}`
}

function foldText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function compactCode(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

/**
 * Una persona con Espectador + ENTRENADOR tiene dos credenciales en la misma
 * compra: en la fila va una vez, por su credencial principal.
 */
function attendeeTickets(row) {
  const tickets = row.tickets ?? []
  const primary = tickets.filter((ticket) => ticket.is_primary_credential === true)
  return primary.length
    ? primary
    : tickets.filter((ticket) => ticket.is_primary_credential !== false)
}

export function doorQueueKind(row) {
  if (row.status === 'aprobado') return 'approved'
  // Sólo llegan buscando: transferencias y efectivo que vencieron sin que nadie
  // del staff las cancelara (`listDoorQueue`).
  if (row.status === 'cancelado') return 'expired'
  if (row.manual_payment_channel === 'cash_pitbull') return 'cash'
  const hasProof =
    typeof row.payment_proof_path === 'string' && row.payment_proof_path.trim() !== ''
  return hasProof ? 'proof' : 'no_proof'
}

function matches(row, query) {
  const text = String(query ?? '').trim()
  if (!text) return true
  const tickets = row.tickets ?? []

  if (/^[\d.\s-]+$/.test(text)) {
    const dni = canonicalDni(text)
    return Boolean(dni) && tickets.some((ticket) => canonicalDni(ticket.attendee_dni) === dni)
  }

  // El mail entero: el que puso al comprar. No se busca por pedazos para no
  // listar compradores ajenos con una letra.
  if (text.includes('@')) {
    return foldText(row.buyer_email) === foldText(text)
  }

  const code = compactCode(text)
  if (code.length >= MIN_CODE_QUERY) {
    const reference = compactCode(row.reference)
    if (reference && reference.endsWith(code)) return true
    if (tickets.some((ticket) => compactCode(ticket.ticket_code) === code)) return true
  }

  const name = foldText(text)
  if (name.length < MIN_NAME_QUERY) return false
  return [row.buyer_name, ...tickets.map((ticket) => ticket.attendee_name)].some((value) =>
    foldText(value).includes(name),
  )
}

function toEntry(row) {
  const kind = doorQueueKind(row)
  return {
    id: row.id,
    kind,
    reference: row.reference ?? null,
    buyerName: row.buyer_name ?? '',
    amount: row.amount ?? null,
    currency: row.currency ?? 'ARS',
    createdAt: row.created_at ?? null,
    proofUploadedAt: row.payment_proof_uploaded_at ?? null,
    emailHint: kind === 'approved' ? maskEmail(row.buyer_email) : null,
    // Una vencida se explica distinto si era transferencia (pudo pagarla) o
    // efectivo (no pagó nada).
    ...(kind === 'expired' ? { channel: row.manual_payment_channel ?? null } : {}),
    attendees: attendeeTickets(row).map((ticket) => ({
      name: ticket.attendee_name ?? '',
      dniTail: maskDni(ticket.attendee_dni),
      ticketType: ticket.ticket_types?.name ?? null,
    })),
  }
}

function sortKey(entry) {
  return Date.parse(entry.proofUploadedAt ?? entry.createdAt ?? '') || 0
}

/**
 * @param {Array<object>} rows  filas de `ticket_orders` con `tickets(...)`
 * @param {string} [query]
 * @returns las entradas, la más reciente primero (la foto recién subida
 *   arriba: es quien está esperando ahora en la puerta).
 */
export function buildDoorQueue(rows, query = '') {
  const seen = new Set()
  const entries = (rows ?? [])
    .filter((row) => {
      if (seen.has(row.id)) return false
      seen.add(row.id)
      return matches(row, query)
    })
    .map(toEntry)
    .sort((a, b) => sortKey(b) - sortKey(a))
  // Una compra vencida sólo explica a quien no tiene otra: si la persona
  // volvió a comprar, la vigente es la que se mira.
  const live = entries.filter((entry) => entry.kind !== 'expired')
  return live.length > 0 ? live : entries
}

const OPEN_ORDER = new Set(['creado', 'pendiente'])

/**
 * Qué pasa con un DNI entero que no está en la fila, para que la puerta sepa a
 * dónde mandar a la persona en vez de leer "no hay una compra". En orden: con
 * entrada ya vale (no hay nada que habilitar); efectivo en el lugar se cobra
 * en la caja; transferencia sin foto tiene que subirla; Mercado Pago sin pagar
 * no vale; una transferencia que venció sola (sin decisión del staff) puede
 * estar pagada y se carga desde «Entrada» con la foto; lo demás cerrado no vale. Sin compras, si está inscripto es competidor.
 *
 * Sólo nombre y, para lo que falta pagar, el monto: el puesto es compartido.
 *
 * @param {Array<object>} tickets  `tickets` con `ticket_orders(...)` de ese DNI
 * @param {{ athlete?: { full_name?: string } | null }} [options]
 */
export function describeDoorDni(tickets, { athlete = null } = {}) {
  const rows = (tickets ?? []).filter(Boolean)
  const orderOf = (ticket) => ticket.ticket_orders ?? {}
  const isOpen = (ticket) => OPEN_ORDER.has(orderOf(ticket).status) && ticket.status !== 'cancelada'
  const channelOf = (ticket) =>
    orderOf(ticket).provider === 'manual' ? orderOf(ticket).manual_payment_channel : orderOf(ticket).provider

  const pick = (status, predicate, { withAmount = false } = {}) => {
    const ticket = rows.find(predicate)
    if (!ticket) return null
    const order = orderOf(ticket)
    return {
      status,
      name: ticket.attendee_name ?? null,
      ...(withAmount ? { amount: order.amount ?? null, currency: order.currency ?? 'ARS' } : {}),
    }
  }

  return (
    pick('has_ticket', (ticket) => ticket.status === 'pagada' || orderOf(ticket).status === 'aprobado') ??
    pick('cash_pending', (ticket) => isOpen(ticket) && channelOf(ticket) === 'cash_pitbull', { withAmount: true }) ??
    pick(
      'transfer_no_proof',
      (ticket) =>
        isOpen(ticket) &&
        ['bank_transfer', 'wise_transfer'].includes(channelOf(ticket)) &&
        !orderOf(ticket).payment_proof_path,
      { withAmount: true },
    ) ??
    pick('unpaid', isOpen) ??
    pick(
      'expired_transfer',
      (ticket) =>
        orderOf(ticket).status === 'cancelado' &&
        !orderOf(ticket).cancelled_at &&
        orderOf(ticket).provider === 'manual' &&
        ['bank_transfer', 'wise_transfer'].includes(channelOf(ticket)),
      { withAmount: true },
    ) ??
    pick('closed', () => true) ??
    (athlete ? { status: 'athlete', name: athlete.full_name ?? null } : { status: 'none' })
  )
}
