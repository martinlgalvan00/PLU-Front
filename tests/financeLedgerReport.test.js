import express from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  argentinaDate,
  argentinaDayEnd,
  argentinaDayStart,
  fetchAllRows,
  previousRange,
  summarizeLedger,
} from '../server/modules/finance/ledgerReport.js'

vi.mock('../server/middleware/auth.js', () => ({
  requirePermission: () => [
    (req, _res, next) => {
      req.auth = { user: { id: 'staff-1' } }
      next()
    },
  ],
}))
vi.mock('../server/middleware/rateLimit.js', () => ({
  staffLimiter: (_req, _res, next) => next(),
}))

const { createFinanceRoutes } = await import('../server/routes/finance.js')

/**
 * Cliente de Supabase que aplica los filtros `eq`/`in`/`not is null` sobre las
 * filas de cada tabla y pagina con `range`. Los filtros de fecha no se
 * evalúan: cada test arma solo filas del período que pide.
 */
function fakeSupabase(tables) {
  const calls = []
  return {
    calls,
    client: {
      from(table) {
        const filters = []
        let window = null
        const call = { table, ranges: [] }
        calls.push(call)
        const chain = {
          select: () => chain,
          gte: () => chain,
          lte: () => chain,
          order: () => chain,
          limit: () => chain,
          eq: (column, value) => (filters.push((row) => row[column] === value), chain),
          in: (column, values) => (filters.push((row) => values.includes(row[column])), chain),
          not: (column) => (filters.push((row) => row[column] != null), chain),
          range: (from, to) => ((window = [from, to]), call.ranges.push(window), chain),
          maybeSingle: async () => {
            const rows = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)))
            return { data: rows[0] ?? null, error: null }
          },
          then: (resolve) => {
            const source = tables[table]
            if (source && !Array.isArray(source)) return resolve(source)
            let rows = (source ?? []).filter((row) => filters.every((f) => f(row)))
            if (window) rows = rows.slice(window[0], window[1] + 1)
            return resolve({ data: rows, error: null })
          },
        }
        return chain
      },
    },
  }
}

let server
let baseUrl

afterEach(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()))
  server = undefined
})

async function start(client) {
  const app = express()
  app.use(express.json())
  app.use('/api/finance', createFinanceRoutes({ getPrisma: () => ({}), getSupabaseAdmin: () => client }))
  app.use((err, _req, res, _next) => {
    const status = Number.isInteger(err.status) ? err.status : 500
    res.status(status).json({ error: status >= 500 ? 'Error interno' : err.message })
  })
  await new Promise((resolve) => {
    server = app.listen(0, resolve)
  })
  baseUrl = `http://127.0.0.1:${server.address().port}`
}

const athleteOrder = (overrides = {}) => ({
  concept: 'registration',
  reference: 'RORD-1',
  athlete: { full_name: 'Atleta Uno' },
  event_registrations: [{ event_id: 'event-1' }],
  ...overrides,
})

describe('cortes de fecha y período anterior', () => {
  it('corta los días en hora argentina', () => {
    expect(argentinaDayStart('2026-10-01')).toBe('2026-10-01T00:00:00-03:00')
    expect(argentinaDayEnd('2026-10-31')).toBe('2026-10-31T23:59:59.999-03:00')
    // 31/10 22:30 ART es 01/11 01:30 UTC: sigue siendo octubre.
    expect(argentinaDate('2026-11-01T01:30:00Z')).toBe('2026-10-31')
    expect(argentinaDate('2026-10-05')).toBe('2026-10-05')
  })

  it('el período anterior tiene el mismo largo y termina el día antes', () => {
    expect(previousRange('2026-03-01', '2026-03-31')).toEqual({ from: '2026-01-29', to: '2026-02-28' })
    expect(previousRange('2026-10-10', '2026-10-10')).toEqual({ from: '2026-10-09', to: '2026-10-09' })
  })
})

describe('fetchAllRows', () => {
  it('pagina hasta traer todo, no se queda en las primeras 1000', async () => {
    const rows = Array.from({ length: 2345 }, (_, index) => ({ id: index }))
    const { client, calls } = fakeSupabase({ things: rows })
    const result = await fetchAllRows(() => client.from('things').select('id'))
    expect(result.data).toHaveLength(2345)
    expect(calls.map((call) => call.ranges[0])).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
  })
})

describe('summarizeLedger', () => {
  it('separa monedas y desglosa en pesos por mes y por evento', () => {
    const summary = summarizeLedger(
      [
        { kind: 'income', amount: 1000, currency: 'ARS', occurredOn: '2026-10-05T15:00:00Z', eventId: 'e1' },
        { kind: 'expense', amount: 300, currency: 'ARS', occurredOn: '2026-11-02', eventId: 'e1' },
        { kind: 'income', amount: 50, currency: 'USD', occurredOn: '2026-10-06T15:00:00Z', eventId: 'e1' },
        { kind: 'income', amount: 200, currency: 'ARS', occurredOn: '2026-10-07T15:00:00Z', eventId: null },
      ],
      { e1: 'Pitbull' },
    )
    expect(summary.totals).toMatchObject({ income: 1200, expense: 300, balance: 900 })
    expect(summary.totalsByCurrency.USD).toMatchObject({ income: 50, balance: 50 })
    expect(summary.byMonth.map((m) => [m.month, m.balance])).toEqual([
      ['2026-10', 1200],
      ['2026-11', -300],
    ])
    expect(summary.byEvent.find((e) => e.eventId === 'e1')).toMatchObject({
      title: 'Pitbull',
      income: 1000,
      expense: 300,
    })
    expect(summary.byEvent.find((e) => e.eventId === null)).toMatchObject({ income: 200 })
  })
})

describe('GET /api/finance', () => {
  it('suma tienda, muestra el reembolso como egreso y no mezcla dólares en el saldo', async () => {
    const { client } = fakeSupabase({
      athlete_payments: [
        {
          id: 'p1',
          amount: 30000,
          currency: 'ARS',
          status: 'aprobado',
          confirmed_at: '2026-10-05T15:00:00Z',
          athlete_payment_orders: athleteOrder(),
        },
        {
          id: 'p2',
          amount: 20000,
          currency: 'ARS',
          status: 'reembolsado',
          confirmed_at: '2026-10-06T15:00:00Z',
          updated_at: '2026-10-20T15:00:00Z',
          athlete_payment_orders: athleteOrder({ reference: 'RORD-2' }),
        },
      ],
      ticket_payments: [
        {
          id: 't1',
          amount: 40,
          currency: 'USD',
          status: 'aprobado',
          confirmed_at: '2026-10-07T15:00:00Z',
          ticket_orders: { reference: 'TORD-1', buyer_name: 'Comprador', event_id: 'event-1' },
        },
      ],
      shop_orders: [
        {
          id: 's1',
          amount: 15000,
          currency: 'ARS',
          status: 'aprobado',
          approved_at: '2026-10-08T15:00:00Z',
          reference: 'SHOP-1',
          buyer_name: 'Cliente',
        },
      ],
      events: [{ id: 'event-1', title: 'Pitbull Classic' }],
    })
    await start(client)

    const response = await fetch(`${baseUrl}/api/finance?from=2026-10-01&to=2026-10-31`)
    expect(response.status).toBe(200)
    const body = await response.json()

    const byId = Object.fromEntries(body.rows.map((row) => [row.id, row]))
    expect(byId['income-p2']).toMatchObject({ kind: 'income', amount: 20000, refunded: true })
    expect(byId['refund-p2']).toMatchObject({ kind: 'expense', conceptKey: 'refund', amount: 20000 })
    expect(byId['shop-s1']).toMatchObject({ kind: 'income', conceptKey: 'shop' })
    expect(byId['income-p1'].eventId).toBe('event-1')
    // Pesos: 30000 + 20000 + 15000 entran, 20000 sale.
    expect(body.totals).toMatchObject({ income: 65000, expense: 20000, balance: 45000 })
    expect(body.totalsByCurrency.USD).toMatchObject({ income: 40 })
    expect(body.byEvent.find((e) => e.eventId === 'event-1').title).toBe('Pitbull Classic')
  })

  it('cuenta las entradas aprobadas por el staff, que no dejan pago, una sola vez', async () => {
    const { client } = fakeSupabase({
      domain_audit_logs: [
        { id: 'l1', action: 'ticket_order.approved', entity_type: 'ticket_order', entity_id: 'to-manual', created_at: '2026-10-09T15:00:00Z' },
        { id: 'l2', action: 'ticket_order.approved', entity_type: 'ticket_order', entity_id: 'to-mp', created_at: '2026-10-09T15:00:00Z' },
        { id: 'l3', action: 'ticket_order.approved', entity_type: 'ticket_order', entity_id: 'to-guest', created_at: '2026-10-09T15:00:00Z' },
        { id: 'l4', action: 'ticket_order.approved', entity_type: 'ticket_order', entity_id: 'to-cancelled', created_at: '2026-10-09T15:00:00Z' },
      ],
      ticket_orders: [
        { id: 'to-manual', status: 'aprobado', amount: 6000, currency: 'ARS', reference: 'TORD-M', buyer_name: 'Dani', event_id: 'event-1', manual_payment_channel: 'bank_transfer', ticket_payments: [] },
        // Ya tiene pago aprobado: lo cuenta `ticket_payments`, no se duplica.
        { id: 'to-mp', status: 'aprobado', amount: 5000, currency: 'ARS', event_id: 'event-1', ticket_payments: [{ status: 'aprobado' }] },
        { id: 'to-guest', status: 'aprobado', amount: 0, currency: 'ARS', manual_payment_channel: 'courtesy', ticket_payments: [] },
        { id: 'to-cancelled', status: 'cancelado', amount: 7000, currency: 'ARS', ticket_payments: [] },
      ],
      events: [{ id: 'event-1', title: 'Pitbull Classic' }],
    })
    await start(client)

    const body = await (await fetch(`${baseUrl}/api/finance?from=2026-10-01&to=2026-10-31`)).json()
    expect(body.rows).toHaveLength(1)
    expect(body.rows[0]).toMatchObject({
      id: 'ticket-manual-to-manual',
      kind: 'income',
      conceptKey: 'ticket',
      amount: 6000,
      eventId: 'event-1',
      occurredOn: '2026-10-09T15:00:00Z',
    })
  })

  it('cuenta las inscripciones aprobadas a mano, que no dejan asiento en athlete_payments, una sola vez', async () => {
    const audit = (id, entityId, createdAt) => ({
      id,
      action: 'payment.approved_manually',
      entity_type: 'athlete_payment_order',
      entity_id: entityId,
      created_at: createdAt,
    })
    const { client } = fakeSupabase({
      domain_audit_logs: [
        audit('l1', 'o-transfer', '2026-10-09T15:00:00Z'),
        // Reaprobada: vale la última constancia del período.
        audit('l2', 'o-transfer', '2026-10-10T15:00:00Z'),
        audit('l3', 'o-usd', '2026-10-11T15:00:00Z'),
        audit('l4', 'o-forced', '2026-10-11T15:00:00Z'),
        audit('l5', 'o-free', '2026-10-11T15:00:00Z'),
        audit('l6', 'o-annulled', '2026-10-11T15:00:00Z'),
      ],
      athlete_payment_orders: [
        { id: 'o-transfer', status: 'aprobado', amount: 75000, currency: 'ARS', ...athleteOrder({ reference: 'RORD-T' }), athlete_payments: [] },
        { id: 'o-usd', status: 'aprobado', amount: 70, currency: 'USD', ...athleteOrder({ concept: 'membership' }), athlete_payments: [] },
        // Acreditación forzada: ya tiene asiento y lo cuenta athlete_payments.
        { id: 'o-forced', status: 'aprobado', amount: 50000, currency: 'ARS', ...athleteOrder(), athlete_payments: [{ status: 'aprobado' }] },
        { id: 'o-free', status: 'aprobado', amount: 0, currency: 'ARS', ...athleteOrder(), athlete_payments: [] },
        { id: 'o-annulled', status: 'rechazado', amount: 30000, currency: 'ARS', ...athleteOrder(), athlete_payments: [] },
      ],
      events: [{ id: 'event-1', title: 'Pitbull Classic' }],
    })
    await start(client)

    const body = await (await fetch(`${baseUrl}/api/finance?from=2026-10-01&to=2026-10-31`)).json()
    const byId = Object.fromEntries(body.rows.map((row) => [row.id, row]))
    expect(Object.keys(byId).sort()).toEqual(['athlete-manual-o-transfer', 'athlete-manual-o-usd'])
    expect(byId['athlete-manual-o-transfer']).toMatchObject({
      kind: 'income',
      amount: 75000,
      currency: 'ARS',
      reference: 'RORD-T',
      eventId: 'event-1',
      occurredOn: '2026-10-10T15:00:00Z',
    })
    expect(body.totals).toMatchObject({ income: 75000 })
    expect(body.totalsByCurrency.USD).toMatchObject({ income: 70 })
  })

  it('rechaza un período inválido o invertido', async () => {
    const { client } = fakeSupabase({})
    await start(client)
    expect((await fetch(`${baseUrl}/api/finance?from=ayer`)).status).toBe(400)
    expect((await fetch(`${baseUrl}/api/finance?from=2026-10-31&to=2026-10-01`)).status).toBe(400)
  })

  it('con compare=previous trae los totales del período anterior', async () => {
    const { client } = fakeSupabase({})
    await start(client)
    const body = await (
      await fetch(`${baseUrl}/api/finance?from=2026-10-01&to=2026-10-31&compare=previous`)
    ).json()
    expect(body.previous).toMatchObject({ from: '2026-08-31', to: '2026-09-30' })
    expect(body.previous.totals).toMatchObject({ income: 0, expense: 0 })
  })
})

describe('GET /api/finance/categories', () => {
  it('agrupa rubros sin distinguir mayúsculas ni espacios y ordena por uso', async () => {
    const { client } = fakeSupabase({
      financial_expenses: [
        { category: 'Logística' },
        { category: 'logística ' },
        { category: 'Logística' },
        { category: 'Jueces' },
      ],
      financial_incomes: [{ category: 'Sponsor' }],
    })
    await start(client)
    const body = await (await fetch(`${baseUrl}/api/finance/categories`)).json()
    expect(body.categories[0]).toEqual({ kind: 'expense', category: 'Logística', count: 3 })
    expect(body.categories.map((c) => c.category)).toEqual(['Logística', 'Jueces', 'Sponsor'])
  })
})

describe('GET /api/finance/events/:eventId/closing', () => {
  const EVENT = '11111111-1111-4111-8111-111111111111'

  it('junta inscripciones, entradas, cobros, reembolsos y egresos del evento', async () => {
    const { client } = fakeSupabase({
      events: [{ id: EVENT, slug: 'pitbull', title: 'Pitbull', starts_at: '2026-11-01' }],
      event_registrations: [
        { id: 'r1', event_id: EVENT, status: 'confirmada', payment_order_id: 'o1' },
        { id: 'r2', event_id: EVENT, status: 'pendiente_pago', payment_order_id: 'o2' },
      ],
      tickets: [
        { id: 'k1', event_id: EVENT, status: 'pagada' },
        { id: 'k2', event_id: EVENT, status: 'pagada' },
        { id: 'k3', event_id: EVENT, status: 'cancelada' },
      ],
      ticket_orders: [{ id: 'to1', event_id: EVENT, status: 'aprobado', amount: 20000, currency: 'ARS' }],
      athlete_payment_orders: [
        { id: 'o1', status: 'aprobado', amount: 50000, currency: 'ARS', concept: 'combo' },
        { id: 'o2', status: 'pendiente', amount: 30000, currency: 'ARS', concept: 'registration' },
      ],
      athlete_payments: [{ id: 'ap1', order_id: 'o1', status: 'aprobado', amount: 50000, currency: 'ARS' }],
      ticket_payments: [
        { id: 'tp1', order_id: 'to1', status: 'reembolsado', amount: 20000, currency: 'ARS' },
      ],
      financial_expenses: [
        { id: 'x1', event_id: EVENT, category: 'Sede', amount: 10000, currency: 'ARS' },
        { id: 'x2', event_id: EVENT, category: 'sede ', amount: 5000, currency: 'ARS' },
      ],
      financial_incomes: [{ id: 'i1', event_id: EVENT, category: 'Sponsor', amount: 8000, currency: 'ARS' }],
    })
    await start(client)

    const response = await fetch(`${baseUrl}/api/finance/events/${EVENT}/closing`)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.registrations).toEqual({ total: 2, byStatus: { confirmada: 1, pendiente_pago: 1 } })
    expect(body.tickets.byStatus).toEqual({ pagada: 2, cancelada: 1 })
    expect(body.combos).toBe(1)
    expect(body.money.ARS).toMatchObject({
      registrations: 50000,
      tickets: 20000,
      manualIncome: 8000,
      refunds: 20000,
      expenses: 15000,
      income: 78000,
      outflow: 35000,
      result: 43000,
    })
    expect(body.expensesByCategory).toEqual([
      { category: 'Sede', currency: 'ARS', amount: 15000, count: 2 },
    ])
  })

  it('suma las inscripciones aprobadas a mano sin duplicar las que tienen asiento', async () => {
    const { client } = fakeSupabase({
      events: [{ id: EVENT, slug: 'pitbull', title: 'Pitbull', starts_at: '2026-11-01' }],
      event_registrations: [
        { id: 'r1', event_id: EVENT, status: 'confirmada', payment_order_id: 'o-mp' },
        { id: 'r2', event_id: EVENT, status: 'confirmada', payment_order_id: 'o-transfer' },
        { id: 'r3', event_id: EVENT, status: 'cancelada', payment_order_id: 'o-rejected' },
      ],
      athlete_payment_orders: [
        { id: 'o-mp', status: 'aprobado', amount: 50000, currency: 'ARS', concept: 'registration' },
        { id: 'o-transfer', status: 'aprobado', amount: 45000, currency: 'ARS', concept: 'registration' },
        { id: 'o-rejected', status: 'rechazado', amount: 45000, currency: 'ARS', concept: 'registration' },
      ],
      athlete_payments: [{ id: 'ap1', order_id: 'o-mp', status: 'aprobado', amount: 50000, currency: 'ARS' }],
    })
    await start(client)

    const body = await (await fetch(`${baseUrl}/api/finance/events/${EVENT}/closing`)).json()
    expect(body.money.ARS).toMatchObject({ registrations: 95000, income: 95000 })
  })

  it('404 si el evento no existe y 400 con un id inválido', async () => {
    const { client } = fakeSupabase({ events: [] })
    await start(client)
    expect((await fetch(`${baseUrl}/api/finance/events/${EVENT}/closing`)).status).toBe(404)
    expect((await fetch(`${baseUrl}/api/finance/events/nope/closing`)).status).toBe(400)
  })
})
