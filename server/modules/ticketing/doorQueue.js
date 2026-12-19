import { canonicalDni } from '../../../shared/stationDniCode.js'
import { referenceTail } from './orderCoverage.js'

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

function matchesAttendeeDni(row, text) {
  const dni = canonicalDni(text)
  return (
    Boolean(dni) && (row.tickets ?? []).some((ticket) => canonicalDni(ticket.attendee_dni) === dni)
  )
}

function matches(row, query, buyerAthleteIds) {
  const text = String(query ?? '').trim()
  if (!text) return true
  const tickets = row.tickets ?? []

  // El DNI de cada asistente, o el de la cuenta que compró: quien compra para
  // la familia no figura como asistente y se presenta con su propio DNI.
  if (/^[\d.\s-]+$/.test(text)) {
    return matchesAttendeeDni(row, text) || buyerAthleteIds.has(row.buyer_athlete_id)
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

function toEntry(row, query, coverage) {
  const kind = doorQueueKind(row)
  const covered = coverage?.get(row.id)
  const isDni = /^[\d.\s-]+$/.test(String(query ?? '').trim())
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
    // Todas sus personas ya tienen entrada pagada en otra compra aprobada
    // (`orderCoverage`): no se aprueba; `coveredBy` es el final de esa compra.
    ...(covered ? { alreadyCovered: true, coveredBy: referenceTail(covered.reference) || null } : {}),
    // Encontrada por el DNI de quien compró, no por el de un asistente.
    ...(isDni && !matchesAttendeeDni(row, query) ? { boughtByQuery: true } : {}),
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

const PENDING_KINDS = new Set(['proof', 'cash', 'no_proof'])

/** Qué compra: cuántas entradas de cada tipo (por credencial principal). */
function purchaseShape(row) {
  const counts = new Map()
  for (const ticket of attendeeTickets(row)) {
    const type = ticket.ticket_types?.name ?? ''
    counts.set(type, (counts.get(type) ?? 0) + 1)
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([type, count]) => `${count}×${type}`)
    .join('|')
}

function sameBuyer(a, b) {
  if (a.buyer_athlete_id && a.buyer_athlete_id === b.buyer_athlete_id) return true
  const email = foldText(a.buyer_email)
  return Boolean(email) && email === foldText(b.buyer_email)
}

/**
 * La misma compra ya aprobada para quien espera en la fila (12/12: 23 de 42
 * pendientes eran eso). Pasa cuando el comprador prueba otra vez —efectivo y
 * después transferencia, dos clics— y una de las dos se aprueba: la otra queda
 * esperando para siempre y tapa a la gente que sí está en la puerta.
 *
 * Mismo comprador (cuenta o mail) y mismas entradas. No decide: quien compra
 * de nuevo para el otro día compra lo mismo, por eso la fila muestra cuándo
 * fue la aprobada y cuántos ya entraron con ella.
 */
export function findApprovedTwin(row, approvedRows) {
  const shape = purchaseShape(row)
  if (!shape) return null
  const twin = (approvedRows ?? []).find(
    (other) =>
      other.id !== row.id &&
      other.status === 'aprobado' &&
      sameBuyer(row, other) &&
      purchaseShape(other) === shape,
  )
  if (!twin) return null
  const tickets = attendeeTickets(twin)
  return {
    reference: twin.reference ?? null,
    createdAt: twin.created_at ?? null,
    total: tickets.length,
    entered: tickets.filter((ticket) => Boolean(ticket.access_activated_at)).length,
  }
}

/**
 * @param {Array<object>} rows  filas de `ticket_orders` con `tickets(...)`
 * @param {string} [query]
 * @returns las entradas, la más reciente primero (la foto recién subida
 *   arriba: es quien está esperando ahora en la puerta).
 */
export function buildDoorQueue(
  rows,
  query = '',
  { buyerAthleteIds = [], approvedRows = [], coverage = null } = {},
) {
  const seen = new Set()
  const buyers = new Set((buyerAthleteIds ?? []).filter(Boolean))
  const entries = (rows ?? [])
    .filter((row) => {
      if (seen.has(row.id)) return false
      seen.add(row.id)
      return matches(row, query, buyers)
    })
    .map((row) => {
      const entry = toEntry(row, query, coverage)
      if (!PENDING_KINDS.has(entry.kind)) return entry
      const twin = findApprovedTwin(row, approvedRows)
      return twin ? { ...entry, duplicateOf: twin } : entry
    })
    // Las posibles duplicadas van al final: arriba, quien de verdad espera.
    .sort(
      (a, b) =>
        Number(Boolean(a.duplicateOf)) - Number(Boolean(b.duplicateOf)) || sortKey(b) - sortKey(a),
    )
  // Una compra vencida sólo explica a quien no tiene otra: si la persona
  // volvió a comprar, la vigente es la que se mira.
  const live = entries.filter((entry) => entry.kind !== 'expired')
  return live.length > 0 ? live : entries
}

/**
 * El tipo de una compra en "Todas": además de los de la fila, el pago online
 * que no terminó (la puerta no lo cobra) y lo que se cerró a mano (rechazo,
 * baja, reembolso), que se distingue de lo que venció solo.
 */
export function doorOrderKind(row) {
  if (row.status === 'aprobado') return 'approved'
  if (row.status === 'creado' || row.status === 'pendiente') {
    return row.provider === 'manual' ? doorQueueKind(row) : 'online'
  }
  if (row.status === 'cancelado' && !row.cancelled_at && !row.rejected_at) return 'expired'
  return 'closed'
}

function toOrderEntry(row, query, full, coverage) {
  const kind = doorOrderKind(row)
  const base = toEntry(row, query, coverage)
  const email = String(row.buyer_email ?? '').trim()
  const tickets = attendeeTickets(row)
  return {
    ...base,
    kind,
    status: row.status,
    channel:
      row.provider === 'manual' ? (row.manual_payment_channel ?? 'manual') : (row.provider ?? null),
    approvedAt: row.approved_at ?? null,
    // Lo que el puesto compartido no ve: el mail entero y el código para
    // dictar. El Administrador de Seguridad los necesita para resolver "no me
    // llegó" por WhatsApp.
    emailHint: email ? (full ? email : maskEmail(email)) : null,
    mailIssue: row.mailIssue ?? null,
    reinstatable: row.status === 'cancelado' && row.cancelled_from_status === 'aprobado',
    attendees: tickets.map((ticket, index) => ({
      ...base.attendees[index],
      entered: Boolean(ticket.access_activated_at),
      ...(full && ticket.gate_code ? { gateCode: ticket.gate_code } : {}),
    })),
  }
}

/**
 * "Entradas → Todas": todas las compras del evento, la más nueva primero, con
 * los mismos criterios de búsqueda que la fila. `summary` cuenta sobre todo el
 * evento, no sobre lo que filtra la búsqueda.
 */
export function buildDoorOrders(
  rows,
  query = '',
  { buyerAthleteIds = [], full = false, coverage = null } = {},
) {
  const seen = new Set()
  const unique = (rows ?? []).filter((row) => {
    if (seen.has(row.id)) return false
    seen.add(row.id)
    return true
  })
  const buyers = new Set((buyerAthleteIds ?? []).filter(Boolean))
  const entries = unique.map((row) => ({ row, entry: toOrderEntry(row, query, full, coverage) }))
  const summary = { approved: 0, pending: 0, closed: 0, mailIssues: 0, tickets: 0, entered: 0 }
  for (const { entry } of entries) {
    if (entry.kind === 'approved') {
      summary.approved += 1
      summary.tickets += entry.attendees.length
      summary.entered += entry.attendees.filter((attendee) => attendee.entered).length
      if (entry.mailIssue) summary.mailIssues += 1
    } else if (entry.kind === 'closed' || entry.kind === 'expired') {
      summary.closed += 1
    } else {
      summary.pending += 1
    }
  }
  const orders = entries
    .filter(({ row }) => matches(row, query, buyers))
    .map(({ entry }) => entry)
    .sort((a, b) => (Date.parse(b.createdAt ?? '') || 0) - (Date.parse(a.createdAt ?? '') || 0))
  return { orders, summary }
}

const OPEN_ORDER = new Set(['creado', 'pendiente'])

/**
 * Lo que una persona compró (para otros) y falta cobrar, para el puesto: al
 * buscarla por DNI ve "compró 5 entradas · efectivo pendiente $75.000". Sin
 * nombres ni mail: el puesto es compartido; los nombres están en la hoja.
 *
 * @param {Array<object>} orders  `findBuyerPendingOrders`
 * @returns {{ entries: number, amount: number|null, currency: string, channel: string } | null}
 */
export function summarizeBuyerPending(orders) {
  const open = (orders ?? []).filter(Boolean)
  if (!open.length) return null
  const entries = open.reduce(
    (sum, order) =>
      sum + attendeeTickets(order).filter((ticket) => ticket.status !== 'cancelada').length,
    0,
  )
  const currencies = new Set(open.map((order) => order.currency || 'ARS'))
  const amounts = open.map((order) => Number(order.amount))
  const channels = new Set(open.map((order) => doorQueueKind({ ...order, status: 'pendiente' })))
  return {
    entries,
    amount:
      currencies.size === 1 && amounts.every(Number.isFinite)
        ? amounts.reduce((a, b) => a + b, 0)
        : null,
    currency: [...currencies][0] ?? 'ARS',
    channel: channels.size === 1 ? [...channels][0] : 'mixed',
  }
}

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
    orderOf(ticket).provider === 'manual'
      ? orderOf(ticket).manual_payment_channel
      : orderOf(ticket).provider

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
    pick(
      'has_ticket',
      (ticket) => ticket.status === 'pagada' || orderOf(ticket).status === 'aprobado',
    ) ??
    pick('cash_pending', (ticket) => isOpen(ticket) && channelOf(ticket) === 'cash_pitbull', {
      withAmount: true,
    }) ??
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
