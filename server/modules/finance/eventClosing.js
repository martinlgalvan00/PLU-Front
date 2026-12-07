import {
  LEDGER_BASE_CURRENCY,
  fetchAllRows,
  isManualAthleteIncome,
  isManualTicketIncome,
  isMissingSchema,
  normalizeCategory,
} from './ledgerReport.js'

/**
 * Cierre de UN evento: cuánta gente se inscribió, cuántas entradas se
 * emitieron, cuánta plata entró y salió, y el resultado. Junta en una sola
 * lectura lo que hoy está repartido entre Inscripciones, Entradas, Cobros y el
 * libro de caja.
 *
 * - Los cobros salen de los ledgers de pagos (`athlete_payments`,
 *   `ticket_payments`), igual que el libro: lo que cuenta es la plata que
 *   entró, no el monto de la orden. La excepción son las órdenes (entradas e
 *   inscripciones) aprobadas por el staff, que no dejan pago: cuentan por el
 *   monto de la orden aprobada (mismo criterio que `isManualTicketIncome` e
 *   `isManualAthleteIncome` en el libro).
 * - Las inscripciones cobradas incluyen combos (afiliación + inscripción): la
 *   orden es una sola y el pago no se puede partir sin inventar un criterio.
 * - Los reembolsos restan; los asientos manuales con este evento suman o
 *   restan según su tipo.
 * - Todo separado por moneda.
 */

const ID_CHUNK = 150

function chunk(ids) {
  const parts = []
  for (let index = 0; index < ids.length; index += ID_CHUNK) parts.push(ids.slice(index, index + ID_CHUNK))
  return parts
}

async function fetchByIds(ids, build) {
  const rows = []
  for (const part of chunk(ids)) {
    const result = await fetchAllRows(() => build(part))
    if (result.error) return result
    rows.push(...result.data)
  }
  return { data: rows, error: null }
}

function countBy(rows, key = 'status') {
  const counts = {}
  for (const row of rows) {
    const value = row?.[key] ?? 'sin_estado'
    counts[value] = (counts[value] ?? 0) + 1
  }
  return counts
}

/** Órdenes por estado, con cantidad y monto por moneda. */
function ordersByStatus(rows) {
  const result = {}
  for (const row of rows) {
    const bucket = (result[row.status] ??= { count: 0, amounts: {} })
    const currency = row.currency ?? LEDGER_BASE_CURRENCY
    bucket.count += 1
    bucket.amounts[currency] = (bucket.amounts[currency] ?? 0) + (Number(row.amount) || 0)
  }
  return result
}

function emptyMoney() {
  return {
    registrations: 0,
    tickets: 0,
    manualIncome: 0,
    refunds: 0,
    expenses: 0,
    income: 0,
    outflow: 0,
    result: 0,
  }
}

function assertOk(result, label) {
  if (result.error) throw new Error(`${label}: ${result.error.message}`)
  return result.data
}

export async function loadEventClosing(client, eventId) {
  const event = assertOk(
    await client.from('events').select('id,slug,title,starts_at,ends_at').eq('id', eventId).maybeSingle(),
    'No se pudo leer el evento',
  )
  if (!event) return null

  const [registrations, tickets, ticketOrders, expenses, manualIncomes] = await Promise.all([
    fetchAllRows(() =>
      client
        .from('event_registrations')
        .select('id,status,payment_order_id')
        .eq('event_id', eventId)
        .order('id', { ascending: true }),
    ),
    fetchAllRows(() =>
      client.from('tickets').select('id,status').eq('event_id', eventId).order('id', { ascending: true }),
    ),
    fetchAllRows(() =>
      client
        .from('ticket_orders')
        .select('id,status,amount,currency,manual_payment_channel')
        .eq('event_id', eventId)
        .order('id', { ascending: true }),
    ),
    fetchAllRows(() =>
      client
        .from('financial_expenses')
        .select('id,category,amount,currency')
        .eq('event_id', eventId)
        .order('id', { ascending: true }),
    ),
    fetchAllRows(() =>
      client
        .from('financial_incomes')
        .select('id,category,amount,currency')
        .eq('event_id', eventId)
        .order('id', { ascending: true }),
    ),
  ])
  if (manualIncomes.error && isMissingSchema(manualIncomes.error)) {
    manualIncomes.error = null
    manualIncomes.data = []
  }
  const registrationRows = assertOk(registrations, 'No se pudieron leer las inscripciones')
  const ticketRows = assertOk(tickets, 'No se pudieron leer las entradas')
  const ticketOrderRows = assertOk(ticketOrders, 'No se pudieron leer las órdenes de entradas')
  const expenseRows = assertOk(expenses, 'No se pudieron leer los egresos')
  const manualIncomeRows = assertOk(manualIncomes, 'No se pudieron leer los ingresos manuales')

  const athleteOrderIds = [
    ...new Set(registrationRows.map((row) => row.payment_order_id).filter(Boolean)),
  ]
  const ticketOrderIds = ticketOrderRows.map((row) => row.id)

  const [athleteOrders, athletePayments, ticketPayments] = await Promise.all([
    fetchByIds(athleteOrderIds, (ids) =>
      client
        .from('athlete_payment_orders')
        .select('id,status,amount,currency,concept')
        .in('id', ids)
        .order('id', { ascending: true }),
    ),
    fetchByIds(athleteOrderIds, (ids) =>
      client
        .from('athlete_payments')
        .select('id,order_id,status,amount,currency')
        .in('order_id', ids)
        .in('status', ['aprobado', 'reembolsado'])
        .order('id', { ascending: true }),
    ),
    fetchByIds(ticketOrderIds, (ids) =>
      client
        .from('ticket_payments')
        .select('id,order_id,status,amount,currency')
        .in('order_id', ids)
        .in('status', ['aprobado', 'reembolsado'])
        .order('id', { ascending: true }),
    ),
  ])
  const athleteOrderRows = assertOk(athleteOrders, 'No se pudieron leer las órdenes de inscripción')
  const athletePaymentRows = assertOk(athletePayments, 'No se pudieron leer los cobros de inscripción')
  const ticketPaymentRows = assertOk(ticketPayments, 'No se pudieron leer los cobros de entradas')

  const money = {}
  const bucket = (currency) => (money[currency ?? LEDGER_BASE_CURRENCY] ??= emptyMoney())

  // Un pago reembolsado entró y después salió: suma al cobro y suma al reembolso.
  for (const payment of athletePaymentRows) {
    const target = bucket(payment.currency)
    target.registrations += Number(payment.amount) || 0
    if (payment.status === 'reembolsado') target.refunds += Number(payment.amount) || 0
  }
  const paymentsByAthleteOrder = new Map()
  for (const payment of athletePaymentRows) {
    const list = paymentsByAthleteOrder.get(payment.order_id) ?? []
    list.push(payment)
    paymentsByAthleteOrder.set(payment.order_id, list)
  }
  for (const order of athleteOrderRows) {
    const withPayments = { ...order, athlete_payments: paymentsByAthleteOrder.get(order.id) ?? [] }
    if (isManualAthleteIncome(withPayments)) bucket(order.currency).registrations += Number(order.amount) || 0
  }
  for (const payment of ticketPaymentRows) {
    const target = bucket(payment.currency)
    target.tickets += Number(payment.amount) || 0
    if (payment.status === 'reembolsado') target.refunds += Number(payment.amount) || 0
  }
  const paymentsByTicketOrder = new Map()
  for (const payment of ticketPaymentRows) {
    const list = paymentsByTicketOrder.get(payment.order_id) ?? []
    list.push(payment)
    paymentsByTicketOrder.set(payment.order_id, list)
  }
  for (const order of ticketOrderRows) {
    const withPayments = { ...order, ticket_payments: paymentsByTicketOrder.get(order.id) ?? [] }
    if (isManualTicketIncome(withPayments)) bucket(order.currency).tickets += Number(order.amount) || 0
  }
  for (const income of manualIncomeRows) bucket(income.currency).manualIncome += Number(income.amount) || 0

  const expensesByCategory = new Map()
  for (const expense of expenseRows) {
    const currency = expense.currency ?? LEDGER_BASE_CURRENCY
    bucket(currency).expenses += Number(expense.amount) || 0
    const category = normalizeCategory(expense.category) || 'Sin rubro'
    const key = `${currency}:${category.toLocaleLowerCase('es')}`
    const current = expensesByCategory.get(key) ?? { category, currency, amount: 0, count: 0 }
    current.amount += Number(expense.amount) || 0
    current.count += 1
    expensesByCategory.set(key, current)
  }

  for (const value of Object.values(money)) {
    value.income = value.registrations + value.tickets + value.manualIncome
    value.outflow = value.refunds + value.expenses
    value.result = value.income - value.outflow
  }

  return {
    event: {
      id: event.id,
      slug: event.slug,
      title: event.title,
      startsAt: event.starts_at,
      endsAt: event.ends_at,
    },
    registrations: { total: registrationRows.length, byStatus: countBy(registrationRows) },
    tickets: { total: ticketRows.length, byStatus: countBy(ticketRows) },
    ticketOrders: ordersByStatus(ticketOrderRows),
    registrationOrders: ordersByStatus(athleteOrderRows),
    combos: athleteOrderRows.filter((row) => row.concept === 'combo').length,
    money,
    expensesByCategory: [...expensesByCategory.values()].sort((a, b) => b.amount - a.amount),
  }
}
