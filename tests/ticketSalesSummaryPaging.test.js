import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

/**
 * PostgREST corta cada lectura en 1000 filas. El análisis de ventas leía las
 * entradas del evento de una sola vez: pasado ese número, "vendidas" y "cupo
 * restante" salían mal sin aviso. Este doble responde como PostgREST (páginas
 * de a lo sumo 1000 según `range`) para fijar que se lea todo.
 */

const PAGE = 1000

function fakeClient(tables) {
  const ranges = []
  const client = {
    from(table) {
      const rows = tables[table] ?? []
      let window = null
      const result = () => {
        const sliced = window ? rows.slice(window[0], window[1] + 1) : rows.slice(0, PAGE)
        return { data: sliced, error: null }
      }
      const chain = {
        select: () => chain,
        eq: () => chain,
        gte: () => chain,
        lt: () => chain,
        order: () => chain,
        range(from, to) {
          window = [from, to]
          ranges.push({ table, from, to })
          return chain
        },
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        then: (resolve, reject) => Promise.resolve(result()).then(resolve, reject),
      }
      return chain
    },
  }
  return { client, ranges }
}

function tickets(count, status = 'pagada') {
  return Array.from({ length: count }, (_, index) => ({
    ticket_type_id: 'tt-general',
    status,
    created_at: new Date(Date.UTC(2026, 11, 1, 12, 0, index % 60)).toISOString(),
  }))
}

describe('análisis de ventas con más de 1000 entradas', () => {
  it('cuenta todas las vendidas, no solo la primera página', async () => {
    const { client, ranges } = fakeClient({
      ticket_types: [{ id: 'tt-general', name: 'General', quota: 5000 }],
      event_capacity_rules: [{ limit_count: 5000 }],
      tickets: tickets(2350),
    })
    const repo = createSupabaseTicketRepository(client)

    const capacity = await repo.capacitySummary('event-1')

    expect(capacity.totals.sold).toBe(2350)
    expect(capacity.totals.remaining).toBe(5000 - 2350)
    expect(ranges.filter((call) => call.table === 'tickets')).toHaveLength(3)
  })

  it('suma lo recaudado de todas las órdenes aprobadas', async () => {
    const orders = Array.from({ length: 1500 }, () => ({
      provider: 'mercado_pago',
      manual_payment_channel: null,
      currency: 'ARS',
      amount: 1000,
      created_at: '2026-12-01T12:00:00.000Z',
    }))
    const { client } = fakeClient({ ticket_orders: orders })
    const repo = createSupabaseTicketRepository(client)

    const revenue = await repo.revenueSummary('event-1')

    const ars = revenue.byCurrency.find((row) => row.currency === 'ARS')
    expect(ars.amount).toBe(1_500_000)
  })
})
