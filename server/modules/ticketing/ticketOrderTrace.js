import { ledgerIntegrityFor } from '../audit/auditLedger.js'

/**
 * ticketOrderTrace.js — PLU ARG
 *
 * La vida completa de una orden de entradas en una sola línea de tiempo:
 * compra, comprobante, pagos, decisiones del staff, mails, cambios de día,
 * cada escaneo en la puerta (con operador, puesto y si fue sin señal) y el
 * ingreso. Antes había que cruzar siete tablas para contestar "¿por qué no
 * pudo entrar?" o "¿quién lo dejó pasar?".
 *
 * Solo lee lo que ya se registra; no inventa pasos. No devuelve DNI, QR ni
 * código de puerta: con el código de la entrada alcanza para ubicarla.
 */

const SCAN_LIMIT = 300

// Acciones de `domain_audit_logs` que ya cuentan las columnas de la orden o
// `check_ins`: se usan las de la auditoría cuando existen (traen el actor) y
// las columnas solo cubren lo que la auditoría no registró.
const ORDER_COLUMN_EVENTS = [
  { column: 'created_at', type: 'order.created', audit: 'ticket_order.created' },
  { column: 'payment_proof_uploaded_at', type: 'order.proof_uploaded' },
  { column: 'approved_at', type: 'order.approved', audit: 'ticket_order.approved' },
  { column: 'rejected_at', type: 'order.rejected', audit: 'ticket_order.rejected' },
  { column: 'cancelled_at', type: 'order.cancelled', audit: 'ticket_order.cancelled' },
  { column: 'reinstated_at', type: 'order.reinstated', audit: 'ticket_order.reinstated' },
  { column: 'refund_flagged_at', type: 'order.needs_refund', audit: 'ticket_order.late_payment_needs_refund' },
  { column: 'pass_revealed_at', type: 'order.pass_revealed' },
]

const TONE_BY_TYPE = {
  'order.approved': 'success',
  'order.reinstated': 'success',
  'order.rejected': 'danger',
  'order.cancelled': 'danger',
  'order.needs_refund': 'warning',
  'ticket.checked_in': 'success',
  'ticket.checked_in_override': 'warning',
  'ticket.credential_reissued': 'warning',
}

// Un "ready" es la lectura previa a confirmar en el puesto: no es un intento
// fallido ni un ingreso, y llenaría la línea de tiempo de ruido.
const QUIET_SCAN_OUTCOMES = new Set(['ready'])
const ADMITTED_OUTCOMES = new Set(['checked_in'])

function time(value) {
  const parsed = value ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : null
}

/** `actor(req)` guarda `id:email`; para leer alcanza con el mail. */
function actorLabel(actorType, actorId) {
  const raw = String(actorId ?? '').trim()
  if (!raw) return actorType && actorType !== 'staff' ? actorType : null
  const afterColon = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1) : raw
  return afterColon.slice(0, 160)
}

function auditType(action) {
  // ticket_order.created -> order.created; ticket.day_changed -> ticket.day_changed
  return String(action ?? '').replace(/^ticket_order\./, 'order.')
}

function pick(object, keys) {
  if (!object || typeof object !== 'object') return {}
  return Object.fromEntries(keys.filter((key) => object[key] != null).map((key) => [key, object[key]]))
}

/**
 * Arma la línea de tiempo con filas ya leídas. Pura, para probar las reglas sin
 * base.
 */
export function buildTicketOrderTrace({
  order,
  tickets = [],
  payments = [],
  audits = [],
  emails = [],
  checkIns = [],
  scans = [],
}) {
  if (!order) return null
  const ticketCode = new Map(tickets.map((ticket) => [ticket.id, ticket.ticket_code ?? null]))
  const events = []
  const push = (event) => {
    const at = time(event.at)
    if (at == null) return
    events.push({ tone: TONE_BY_TYPE[event.type] ?? 'info', ...event, at: new Date(at).toISOString() })
  }

  const auditedActions = new Set(audits.map((row) => row.action))
  for (const row of audits) {
    // El ingreso se cuenta desde `check_ins`, que trae puerta y ventana.
    if (row.action === 'ticket.checked_in') continue
    const isTicket = row.entity_type === 'ticket'
    push({
      at: row.created_at,
      type: auditType(row.action),
      source: 'audit',
      ticketId: isTicket ? row.entity_id : null,
      ticketCode: isTicket ? (ticketCode.get(row.entity_id) ?? null) : null,
      actor: actorLabel(row.actor_type, row.actor_id),
      detail: pick(row.metadata, ['reason', 'from', 'to', 'status', 'channel', 'gate', 'label']),
    })
  }

  for (const entry of ORDER_COLUMN_EVENTS) {
    if (!order[entry.column]) continue
    if (entry.audit && auditedActions.has(entry.audit)) continue
    push({
      at: order[entry.column],
      type: entry.type,
      source: 'order',
      actor: null,
      detail: pick(
        {
          provider: entry.type === 'order.created' ? order.provider : null,
          channel: entry.type === 'order.created' ? order.manual_payment_channel : null,
          reason:
            entry.type === 'order.rejected'
              ? order.rejection_reason
              : entry.type === 'order.cancelled'
                ? order.cancellation_reason
                : null,
        },
        ['provider', 'channel', 'reason'],
      ),
    })
  }

  for (const payment of payments) {
    push({
      at: payment.confirmed_at ?? payment.updated_at ?? payment.created_at,
      type: `payment.${payment.status}`,
      tone: payment.status === 'aprobado' ? 'success' : payment.status === 'pendiente' ? 'info' : 'danger',
      source: 'payment',
      actor: null,
      detail: pick(payment, ['status_detail', 'amount', 'currency', 'external_payment_id']),
    })
  }

  for (const email of emails) {
    push({
      at: email.sent_at ?? email.updated_at ?? email.created_at,
      type: `email.${email.status}`,
      tone: email.status === 'failed' ? 'danger' : email.status === 'sent' ? 'info' : 'warning',
      source: 'email',
      actor: null,
      detail: pick(email, ['template_key', 'attempts_count', 'error']),
    })
  }

  for (const row of checkIns) {
    push({
      at: row.scanned_at,
      type: 'ticket.checked_in',
      tone: 'success',
      source: 'checkin',
      ticketId: row.ticket_id,
      ticketCode: ticketCode.get(row.ticket_id) ?? null,
      actor: row.scanned_by_label ?? null,
      detail: pick(row, ['gate', 'access_window_key']),
    })
  }

  const admittedTickets = new Set(checkIns.map((row) => row.ticket_id))
  for (const scan of scans) {
    if (QUIET_SCAN_OUTCOMES.has(scan.outcome)) continue
    // El ingreso confirmado ya está en `check_ins` (con su ventana).
    if (ADMITTED_OUTCOMES.has(scan.outcome) && admittedTickets.has(scan.ticket_id)) continue
    const syncLagMs = scan.offline ? (time(scan.recorded_at) ?? 0) - (time(scan.scanned_at) ?? 0) : 0
    push({
      at: scan.scanned_at,
      type: `scan.${scan.outcome}`,
      tone: ADMITTED_OUTCOMES.has(scan.outcome) ? 'success' : 'warning',
      source: 'scan',
      ticketId: scan.ticket_id ?? null,
      ticketCode: ticketCode.get(scan.ticket_id) ?? null,
      actor: scan.actor_label ?? null,
      detail: {
        ...pick(scan, ['gate', 'zone_scope', 'device_id', 'error_code', 'evidence']),
        ...(scan.offline ? { offline: true, syncLagMinutes: Math.max(0, Math.round(syncLagMs / 60_000)) } : {}),
      },
    })
  }

  events.sort((left, right) => left.at.localeCompare(right.at))

  return {
    order: {
      id: order.id,
      reference: order.reference ?? null,
      status: order.status ?? null,
      provider: order.provider ?? null,
      channel: order.manual_payment_channel ?? null,
      amount: order.amount ?? null,
      currency: order.currency ?? null,
      buyerName: order.buyer_name ?? null,
      event: order.event ? { slug: order.event.slug ?? null, title: order.event.title ?? null } : null,
    },
    tickets: tickets.map((ticket) => summarizeTicket(ticket, { checkIns, scans })),
    events,
    findings: traceFindings({ order, tickets, emails, checkIns, scans }),
  }
}

function summarizeTicket(ticket, { checkIns, scans }) {
  const entries = checkIns.filter((row) => row.ticket_id === ticket.id)
  const own = scans.filter((row) => row.ticket_id === ticket.id && !QUIET_SCAN_OUTCOMES.has(row.outcome))
  const firstEntry = entries.map((row) => row.scanned_at).sort()[0] ?? null
  return {
    id: ticket.id,
    ticketCode: ticket.ticket_code ?? null,
    attendeeName: ticket.attendee_name ?? null,
    label: ticket.credential_label ?? ticket.ticket_types?.name ?? null,
    status: ticket.status ?? null,
    entries: entries.length,
    firstEntryAt: firstEntry,
    rejectedScans: own.filter((row) => !ADMITTED_OUTCOMES.has(row.outcome)).length,
  }
}

/**
 * Lo que conviene mirar primero, solo con datos registrados. Cada hallazgo es
 * una clave que el panel traduce; nada se infiere más allá de las filas.
 */
function traceFindings({ order, tickets, emails, checkIns, scans }) {
  const findings = []
  const admitted = new Map()
  for (const row of checkIns) {
    const at = time(row.scanned_at)
    const previous = admitted.get(row.ticket_id)
    if (at != null && (previous == null || at < previous)) admitted.set(row.ticket_id, at)
  }
  // Intentos rechazados DESPUÉS de haber ingresado: la señal de un QR copiado.
  const repeats = scans.filter((row) => {
    const entry = admitted.get(row.ticket_id)
    const at = time(row.scanned_at)
    return entry != null && at != null && at > entry && row.outcome === 'already_used'
  }).length
  if (repeats > 0) findings.push({ key: 'repeat_after_entry', count: repeats, tone: 'warning' })

  const offline = scans.filter((row) => row.offline && ADMITTED_OUTCOMES.has(row.outcome)).length
  if (offline > 0) findings.push({ key: 'offline_entries', count: offline, tone: 'info' })

  const failedEmails = emails.filter((row) => row.status === 'failed').length
  if (failedEmails > 0) findings.push({ key: 'email_failed', count: failedEmails, tone: 'danger' })

  const paidTickets = tickets.filter((ticket) => ticket.status === 'pagada')
  if (order.status === 'aprobado' && paidTickets.length > 0) {
    const pending = paidTickets.filter((ticket) => !admitted.has(ticket.id)).length
    findings.push(
      pending === 0
        ? { key: 'all_entered', count: paidTickets.length, tone: 'success' }
        : { key: 'not_entered', count: pending, tone: 'info' },
    )
  }
  if (order.needs_refund) findings.push({ key: 'needs_refund', count: 1, tone: 'warning' })
  return findings
}

async function readRows(promise) {
  const result = await promise
  // Una fuente que falla (o una columna que aún no existe en esta base) no
  // deja sin traza al resto: se informa vacía.
  if (result?.error || !Array.isArray(result?.data)) return { rows: [], failed: Boolean(result?.error) }
  return { rows: result.data, failed: false }
}

/**
 * Lee todas las fuentes de una orden. `null` si la orden no existe.
 * @returns {Promise<{ trace: object, eventId: string } | null>}
 */
const TRACE_ORDER_COLUMNS =
  'id, event_id, reference, status, provider, manual_payment_channel, amount, currency, buyer_name, ' +
  'created_at, payment_proof_uploaded_at, approved_at, rejected_at, rejection_reason, cancelled_at, ' +
  'cancellation_reason, reinstated_at, pass_revealed_at, event:events(slug,title)'
// La marca de reembolso llegó con 20271211: sin esa migración la traza se
// arma igual, sin ese hito, en vez de responder 500.
const TRACE_REFUND_COLUMNS = ', refund_flagged_at, needs_refund'

function isMissingColumn(error) {
  return (
    error?.code === '42703' ||
    error?.code === 'PGRST204' ||
    /column .* does not exist/i.test(String(error?.message ?? ''))
  )
}

export async function fetchTicketOrderTrace(client, orderId) {
  const readOrder = (columns) =>
    client.from('ticket_orders').select(columns).eq('id', orderId).maybeSingle()
  let orderResult = await readOrder(TRACE_ORDER_COLUMNS + TRACE_REFUND_COLUMNS)
  if (orderResult?.error && isMissingColumn(orderResult.error)) {
    orderResult = await readOrder(TRACE_ORDER_COLUMNS)
  }
  if (orderResult?.error) throw orderResult.error
  const order = orderResult?.data
  if (!order) return null

  const ticketsRead = await readRows(
    client
      .from('tickets')
      .select('id, ticket_code, attendee_name, status, credential_label, ticket_types(name)')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true }),
  )
  const ticketIds = ticketsRead.rows.map((ticket) => ticket.id)
  const none = Promise.resolve({ data: [], error: null })

  const [payments, orderAudits, ticketAudits, emails, checkIns, scans] = await Promise.all([
    readRows(
      client
        .from('ticket_payments')
        .select('status, status_detail, amount, currency, external_payment_id, created_at, updated_at, confirmed_at')
        .eq('order_id', orderId),
    ),
    readRows(
      client
        .from('domain_audit_logs')
        .select('action, entity_type, entity_id, actor_type, actor_id, metadata, created_at')
        .eq('entity_type', 'ticket_order')
        .eq('entity_id', orderId),
    ),
    readRows(
      ticketIds.length
        ? client
            .from('domain_audit_logs')
            .select('action, entity_type, entity_id, actor_type, actor_id, metadata, created_at')
            .eq('entity_type', 'ticket')
            .in('entity_id', ticketIds)
        : none,
    ),
    readRows(
      client
        .from('transactional_email_logs')
        .select('template_key, status, attempts_count, error, sent_at, created_at, updated_at')
        .eq('entity_type', 'ticket_order')
        .eq('entity_id', orderId),
    ),
    readRows(
      ticketIds.length
        ? client
            .from('check_ins')
            .select('*')
            .in('ticket_id', ticketIds)
        : none,
    ),
    readRows(
      ticketIds.length
        ? client
            .from('checkin_scan_events')
            .select('*')
            .in('ticket_id', ticketIds)
            // Los más recientes primero: si un QR copiado se escaneó cientos de
            // veces, lo que importa son los últimos intentos, no los primeros.
            .order('scanned_at', { ascending: false })
            .limit(SCAN_LIMIT)
        : none,
    ),
  ])

  // Vuelven en orden cronológico para la línea de tiempo.
  scans.rows = [...scans.rows].reverse()
  const scansTruncated = scans.rows.length >= SCAN_LIMIT
  const trace = buildTicketOrderTrace({
    order,
    tickets: ticketsRead.rows,
    payments: payments.rows,
    audits: [...orderAudits.rows, ...ticketAudits.rows],
    emails: emails.rows,
    checkIns: checkIns.rows,
    scans: scans.rows,
  })
  const partial =
    scansTruncated ||
    [ticketsRead, payments, orderAudits, ticketAudits, emails, checkIns, scans].some((read) => read.failed)
  // Las filas completas solo se usan acá, para cruzarlas con el libro; a la
  // traza llegan los campos que `buildTicketOrderTrace` elige.
  let integrity = null
  try {
    integrity = await ledgerIntegrityFor(client, [
      ...checkIns.rows.map((row) => ({ source: 'check_in', row })),
      ...scans.rows.map((row) => ({ source: 'scan', row })),
    ])
  } catch {
    integrity = null
  }
  return { trace: { ...trace, partial, integrity }, eventId: order.event_id }
}
