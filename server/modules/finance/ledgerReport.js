/**
 * Armado del libro de caja: lee cada fuente de dinero, la normaliza a filas
 * del libro y resume por moneda, mes y evento. Las filas automáticas salen de
 * los ledgers de pagos (nunca se editan acá); las manuales, de
 * `financial_incomes` / `financial_expenses`.
 *
 * Reglas que este módulo sostiene:
 * - Los días se cortan en hora argentina (UTC−3, sin horario de verano desde
 *   2009): un pago del 31 a las 22:00 ART es del 31, no del 1.
 * - Cada fuente se lee paginada: PostgREST corta en silencio a las 1000 filas
 *   por pedido y un año entero de cobros lo supera.
 * - Un pago reembolsado sigue siendo ingreso en el período en que entró y
 *   suma un egreso "Reembolso" en el período en que se registró la devolución
 *   (`updated_at` del pago: la fecha en que el estado pasó a reembolsado).
 * - Los totales se separan por moneda. Sumar pesos y dólares da un número que
 *   no es ninguno de los dos.
 */

export const LEDGER_BASE_CURRENCY = 'ARS'
const PAGE_SIZE = 1000
/** Tope de seguridad: ningún período razonable llega a esto. */
const MAX_PAGES = 200
const ART_OFFSET = '-03:00'

const ATHLETE_INCOME_CATEGORY = {
  membership: 'Afiliación',
  registration: 'Inscripción',
  combo: 'Afiliación + inscripción',
}
const ATHLETE_CONCEPT_KEYS = new Set(['membership', 'registration', 'combo'])

function cleanText(value) {
  const text = String(value ?? '').trim()
  return text || null
}

export function athleteIncomeCategory(concept) {
  const key = cleanText(concept)
  if (!key) return 'Cobro'
  return ATHLETE_INCOME_CATEGORY[key] ?? key
}

/** Clave estable para filtrar en el panel sin acoplar a labels. */
export function athleteConceptKey(concept) {
  const key = cleanText(concept)
  if (key && ATHLETE_CONCEPT_KEYS.has(key)) return key
  return 'other'
}

function describe(category, party) {
  const name = cleanText(party)
  return name ? `${category} — ${name}` : category
}

/** Primer instante del día `YYYY-MM-DD` en hora argentina, como ISO. */
export function argentinaDayStart(date) {
  return `${date}T00:00:00${ART_OFFSET}`
}

/** Último instante del día `YYYY-MM-DD` en hora argentina, como ISO. */
export function argentinaDayEnd(date) {
  return `${date}T23:59:59.999${ART_OFFSET}`
}

/** Fecha `YYYY-MM-DD` en hora argentina de un timestamp (o de un date ya local). */
export function argentinaDate(value) {
  const text = String(value ?? '')
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  const time = new Date(text).getTime()
  if (Number.isNaN(time)) return text.slice(0, 10)
  return new Date(time - 3 * 3600 * 1000).toISOString().slice(0, 10)
}

function shiftDate(date, days) {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

/**
 * Período inmediatamente anterior y del mismo largo: 1–31 de marzo compara
 * contra los 31 días previos. Es la comparación que se puede leer sin
 * explicar; "mismo mes del año anterior" cambia de largo y de calendario.
 */
export function previousRange(from, to) {
  const days =
    Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1
  return { from: shiftDate(from, -days), to: shiftDate(from, -1) }
}

/**
 * Lee todas las filas de una consulta paginando con `range`. `build` devuelve
 * una consulta nueva en cada vuelta (los builders de supabase-js son de un
 * solo uso).
 */
export async function fetchAllRows(build) {
  const rows = []
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const start = page * PAGE_SIZE
    const { data, error } = await build().range(start, start + PAGE_SIZE - 1)
    if (error) return { data: null, error }
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE_SIZE) return { data: rows, error: null }
  }
  return {
    data: null,
    error: { message: 'El período tiene demasiados movimientos: acotá las fechas.' },
  }
}

const MANUAL_COLUMNS =
  'id,occurred_on,category,description,amount,currency,event_id,receipt_path,created_at'

function manualRow(kind, x) {
  return {
    id: x.id,
    kind,
    manual: true,
    occurredOn: x.occurred_on,
    category: x.category,
    conceptKey: kind === 'expense' ? 'expense' : 'manual_income',
    description: x.description,
    amount: x.amount,
    currency: x.currency ?? LEDGER_BASE_CURRENCY,
    eventId: x.event_id ?? null,
    receiptPath: x.receipt_path,
    party: null,
    reference: null,
  }
}

function firstEventId(order) {
  const registrations = order?.event_registrations
  if (Array.isArray(registrations)) {
    return registrations.find((registration) => registration?.event_id)?.event_id ?? null
  }
  return registrations?.event_id ?? null
}

/**
 * Error de tabla/función ausente: migración sin aplicar en ese entorno. Lo usa
 * el libro para seguir sirviendo lo que sí existe.
 */
export function isMissingSchema(error) {
  return ['PGRST205', 'PGRST202', '42P01', '42883'].includes(error?.code)
}

const ID_CHUNK = 150
const SETTLED_PAYMENT_STATUSES = ['aprobado', 'reembolsado']

/**
 * Una orden de entradas aprobada por el staff (transferencia, efectivo, Wise)
 * no deja fila en `ticket_payments`: `staff_approve_ticket_order` cambia el
 * estado y deja constancia en `domain_audit_logs`. Esa constancia fecha el
 * cobro. Cuenta solo si la orden sigue aprobada, cobró algo, no es invitación
 * y no tiene ya un pago registrado (que el libro cuenta por su lado).
 */
export function isManualTicketIncome(order) {
  if (!order || order.status !== 'aprobado') return false
  if (!(Number(order.amount) > 0)) return false
  if (order.manual_payment_channel === 'courtesy') return false
  const payments = Array.isArray(order.ticket_payments) ? order.ticket_payments : []
  return !payments.some((payment) => SETTLED_PAYMENT_STATUSES.includes(payment?.status))
}

/**
 * Lo mismo para atletas: `approve_athlete_payment_order` (transferencia,
 * efectivo, Wise) aprueba la orden sin escribir `athlete_payments` y deja
 * `payment.approved_manually` en la auditoría. Si la orden ya tiene un cobro
 * registrado (acreditación forzada de MP), lo cuenta `athlete_payments`.
 */
export function isManualAthleteIncome(order) {
  if (!order || order.status !== 'aprobado') return false
  if (!(Number(order.amount) > 0)) return false
  const payments = Array.isArray(order.athlete_payments) ? order.athlete_payments : []
  return !payments.some((payment) => SETTLED_PAYMENT_STATUSES.includes(payment?.status))
}

/**
 * Órdenes aprobadas por el staff dentro del período, fechadas por la
 * constancia de auditoría (la última por orden) y filtradas por `keep`.
 */
async function loadManualApprovals(client, start, end, { action, entityType, table, columns, keep }) {
  const logs = await fetchAllRows(() =>
    client
      .from('domain_audit_logs')
      .select('id,entity_id,created_at')
      .eq('action', action)
      .eq('entity_type', entityType)
      .gte('created_at', start)
      .lte('created_at', end)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
  )
  if (logs.error) return logs
  // Una aprobación por orden: la última del período.
  const approvedAt = new Map()
  for (const log of logs.data) if (log.entity_id) approvedAt.set(log.entity_id, log.created_at)
  const ids = [...approvedAt.keys()]
  const orders = []
  for (let index = 0; index < ids.length; index += ID_CHUNK) {
    const part = ids.slice(index, index + ID_CHUNK)
    const result = await fetchAllRows(() =>
      client.from(table).select(columns).in('id', part).order('id', { ascending: true }),
    )
    if (result.error) return result
    orders.push(...result.data)
  }
  return {
    data: orders.filter(keep).map((order) => ({ ...order, approved_at: approvedAt.get(order.id) })),
    error: null,
  }
}

function loadManualTicketApprovals(client, start, end) {
  return loadManualApprovals(client, start, end, {
    action: 'ticket_order.approved',
    entityType: 'ticket_order',
    table: 'ticket_orders',
    columns:
      'id,amount,currency,status,reference,buyer_name,event_id,manual_payment_channel,ticket_payments(status)',
    keep: isManualTicketIncome,
  })
}

function loadManualAthleteApprovals(client, start, end) {
  return loadManualApprovals(client, start, end, {
    action: 'payment.approved_manually',
    entityType: 'athlete_payment_order',
    table: 'athlete_payment_orders',
    columns:
      'id,amount,currency,status,concept,reference,athlete:athletes(full_name),event_registrations(event_id),athlete_payments(status)',
    keep: isManualAthleteIncome,
  })
}

/**
 * Filas del libro para el período `[from, to]` (días ART, inclusive). Devuelve
 * `{ rows, warnings }`; un error de una fuente obligatoria se lanza.
 */
export async function loadLedgerRows(client, { from, to }) {
  const start = argentinaDayStart(from)
  const end = argentinaDayEnd(to)

  const [
    expenses,
    manualIncomes,
    athletePayments,
    athleteRefunds,
    ticketPayments,
    ticketRefunds,
    shopOrders,
    manualTickets,
    manualAthletes,
  ] = await Promise.all([
      fetchAllRows(() =>
        client
          .from('financial_expenses')
          .select(MANUAL_COLUMNS)
          .gte('occurred_on', from)
          .lte('occurred_on', to)
          .order('occurred_on', { ascending: false }),
      ),
      fetchAllRows(() =>
        client
          .from('financial_incomes')
          .select(MANUAL_COLUMNS)
          .gte('occurred_on', from)
          .lte('occurred_on', to)
          .order('occurred_on', { ascending: false }),
      ),
      fetchAllRows(() =>
        client
          .from('athlete_payments')
          .select(
            'id,amount,currency,status,confirmed_at,order_id,athlete_payment_orders!inner(concept,reference,athlete:athletes(full_name),event_registrations(event_id))',
          )
          .in('status', ['aprobado', 'reembolsado'])
          .gte('confirmed_at', start)
          .lte('confirmed_at', end)
          .order('confirmed_at', { ascending: true }),
      ),
      fetchAllRows(() =>
        client
          .from('athlete_payments')
          .select(
            'id,amount,currency,confirmed_at,updated_at,order_id,athlete_payment_orders!inner(concept,reference,athlete:athletes(full_name),event_registrations(event_id))',
          )
          .eq('status', 'reembolsado')
          .not('confirmed_at', 'is', null)
          .gte('updated_at', start)
          .lte('updated_at', end)
          .order('updated_at', { ascending: true }),
      ),
      fetchAllRows(() =>
        client
          .from('ticket_payments')
          .select(
            'id,amount,currency,status,confirmed_at,order_id,ticket_orders!inner(reference,buyer_name,event_id)',
          )
          .in('status', ['aprobado', 'reembolsado'])
          .gte('confirmed_at', start)
          .lte('confirmed_at', end)
          .order('confirmed_at', { ascending: true }),
      ),
      fetchAllRows(() =>
        client
          .from('ticket_payments')
          .select(
            'id,amount,currency,confirmed_at,updated_at,order_id,ticket_orders!inner(reference,buyer_name,event_id)',
          )
          .eq('status', 'reembolsado')
          .not('confirmed_at', 'is', null)
          .gte('updated_at', start)
          .lte('updated_at', end)
          .order('updated_at', { ascending: true }),
      ),
      fetchAllRows(() =>
        client
          .from('shop_orders')
          .select('id,amount,currency,approved_at,reference,buyer_name')
          .eq('status', 'aprobado')
          .gte('approved_at', start)
          .lte('approved_at', end)
          .order('approved_at', { ascending: true }),
      ),
      loadManualTicketApprovals(client, start, end),
      loadManualAthleteApprovals(client, start, end),
    ])

  const warnings = []
  // Ingresos manuales y tienda son migraciones posteriores al libro: si no
  // están en ese entorno, el libro sigue con el resto y lo dice.
  const optional = [
    [manualIncomes, 'manual_incomes'],
    [shopOrders, 'shop'],
  ]
  for (const [result, key] of optional) {
    if (result.error && isMissingSchema(result.error)) {
      warnings.push(key)
      result.error = null
      result.data = []
    }
  }
  const failed = [
    expenses,
    manualIncomes,
    athletePayments,
    athleteRefunds,
    ticketPayments,
    ticketRefunds,
    shopOrders,
    manualTickets,
    manualAthletes,
  ].find((result) => result.error)
  if (failed) throw new Error(failed.error.message)

  const athleteRow = (x, refund) => {
    const order = x.athlete_payment_orders
    const party = cleanText(order?.athlete?.full_name)
    const category = refund ? 'Reembolso' : athleteIncomeCategory(order?.concept)
    return {
      id: `${refund ? 'refund' : 'income'}-${x.id}`,
      kind: refund ? 'expense' : 'income',
      occurredOn: refund ? x.updated_at : x.confirmed_at,
      category,
      conceptKey: refund ? 'refund' : athleteConceptKey(order?.concept),
      description: describe(category, party),
      amount: x.amount,
      currency: x.currency ?? LEDGER_BASE_CURRENCY,
      reference: order?.reference ?? null,
      party,
      eventId: firstEventId(order),
      refunded: !refund && x.status === 'reembolsado',
    }
  }

  const manualAthleteRow = (order) => {
    const party = cleanText(order.athlete?.full_name)
    const category = athleteIncomeCategory(order.concept)
    return {
      id: `athlete-manual-${order.id}`,
      kind: 'income',
      occurredOn: order.approved_at,
      category,
      conceptKey: athleteConceptKey(order.concept),
      description: describe(category, party),
      amount: order.amount,
      currency: order.currency ?? LEDGER_BASE_CURRENCY,
      reference: order.reference ?? null,
      party,
      eventId: firstEventId(order),
    }
  }

  const ticketRow = (x, refund) => {
    const order = x.ticket_orders
    const party = cleanText(order?.buyer_name)
    const category = refund ? 'Reembolso' : 'Entrada'
    return {
      id: `${refund ? 'refund' : 'income'}-${x.id}`,
      kind: refund ? 'expense' : 'income',
      occurredOn: refund ? x.updated_at : x.confirmed_at,
      category,
      conceptKey: refund ? 'refund' : 'ticket',
      description: describe(category, party),
      amount: x.amount,
      currency: x.currency ?? LEDGER_BASE_CURRENCY,
      reference: order?.reference ?? null,
      party,
      eventId: order?.event_id ?? null,
      refunded: !refund && x.status === 'reembolsado',
    }
  }

  const manualTicketRow = (order) => {
    const party = cleanText(order.buyer_name)
    return {
      id: `ticket-manual-${order.id}`,
      kind: 'income',
      occurredOn: order.approved_at,
      category: 'Entrada',
      conceptKey: 'ticket',
      description: describe('Entrada', party),
      amount: order.amount,
      currency: order.currency ?? LEDGER_BASE_CURRENCY,
      reference: order.reference ?? null,
      party,
      eventId: order.event_id ?? null,
    }
  }

  const shopRow = (x) => {
    const party = cleanText(x.buyer_name)
    return {
      id: `shop-${x.id}`,
      kind: 'income',
      occurredOn: x.approved_at,
      category: 'Tienda',
      conceptKey: 'shop',
      description: describe('Tienda', party),
      amount: x.amount,
      currency: x.currency ?? LEDGER_BASE_CURRENCY,
      reference: x.reference ?? null,
      party,
      eventId: null,
    }
  }

  const rows = [
    ...athletePayments.data.map((x) => athleteRow(x, false)),
    ...athleteRefunds.data.map((x) => athleteRow(x, true)),
    ...ticketPayments.data.map((x) => ticketRow(x, false)),
    ...ticketRefunds.data.map((x) => ticketRow(x, true)),
    ...manualAthletes.data.map(manualAthleteRow),
    ...manualTickets.data.map(manualTicketRow),
    ...shopOrders.data.map(shopRow),
    ...manualIncomes.data.map((x) => manualRow('income', x)),
    ...expenses.data.map((x) => manualRow('expense', x)),
  ]
  return { rows, warnings }
}

/** Título de cada evento que aparece en las filas, para nombrar el desglose. */
export async function loadEventTitles(client, rows) {
  const ids = [...new Set(rows.map((row) => row.eventId).filter(Boolean))]
  if (!ids.length) return {}
  const { data, error } = await client.from('events').select('id,title,starts_at').in('id', ids)
  if (error) return {}
  return Object.fromEntries((data ?? []).map((event) => [event.id, event.title]))
}

export function filterLedgerRows(rows, term) {
  const needle = String(term ?? '')
    .trim()
    .toLowerCase()
  if (!needle) return rows
  return rows.filter((row) =>
    `${row.category} ${row.description} ${row.reference ?? ''} ${row.party ?? ''}`
      .toLowerCase()
      .includes(needle),
  )
}

export function sortLedgerRows(rows) {
  return [...rows].sort((a, b) => String(b.occurredOn).localeCompare(String(a.occurredOn)))
}

function emptyTotals() {
  return { income: 0, expense: 0, balance: 0, count: 0 }
}

function add(bucket, row) {
  const amount = Number(row.amount) || 0
  if (row.kind === 'income') bucket.income += amount
  else bucket.expense += amount
  bucket.balance = bucket.income - bucket.expense
  bucket.count += 1
}

/**
 * Totales separados por moneda y desgloses del resultado. `totals` es la
 * moneda base (pesos), que es la que el libro muestra en grande; el resto va
 * en `totalsByCurrency`.
 */
export function summarizeLedger(rows, eventTitles = {}) {
  const totalsByCurrency = {}
  const months = new Map()
  const events = new Map()
  for (const row of rows) {
    const currency = row.currency ?? LEDGER_BASE_CURRENCY
    totalsByCurrency[currency] ??= emptyTotals()
    add(totalsByCurrency[currency], row)
    if (currency !== LEDGER_BASE_CURRENCY) continue

    const month = argentinaDate(row.occurredOn).slice(0, 7)
    if (!months.has(month)) months.set(month, { month, ...emptyTotals() })
    add(months.get(month), row)

    const eventKey = row.eventId ?? null
    const mapKey = eventKey ?? '__none__'
    if (!events.has(mapKey)) {
      events.set(mapKey, {
        eventId: eventKey,
        title: eventKey ? (eventTitles[eventKey] ?? null) : null,
        ...emptyTotals(),
      })
    }
    add(events.get(mapKey), row)
  }
  return {
    totals: totalsByCurrency[LEDGER_BASE_CURRENCY] ?? emptyTotals(),
    totalsByCurrency,
    byMonth: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    byEvent: [...events.values()].sort((a, b) => b.income + b.expense - (a.income + a.expense)),
  }
}

/** Unifica la grafía de un rubro: sin espacios de más. */
export function normalizeCategory(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
}
