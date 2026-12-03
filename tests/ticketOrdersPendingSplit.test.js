import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

/** Cliente de Supabase que sólo anota qué filtros recibe cada consulta. */
function createRecordingClient({ count = 3 } = {}) {
  const queries = []
  function query(columns) {
    const filters = []
    const record = { columns, filters }
    queries.push(record)
    const add = (text) => {
      filters.push(text)
      return builder
    }
    const builder = {
      eq: (column, value) => add(`${column}=${value}`),
      in: (column, value) => add(`${column} in ${value.join(',')}`),
      is: (column, value) => add(`${column} is ${value}`),
      not: (column, operator, value) => add(`${column} not ${operator} ${value}`),
      or: (expression) => add(`or(${expression})`),
      order: () => builder,
      limit: () => builder,
      then(onFulfilled, onRejected) {
        return Promise.resolve({
          error: null,
          data: columns === 'amount' ? [{ amount: 1000 }] : [],
          count,
        }).then(onFulfilled, onRejected)
      },
    }
    return builder
  }
  return { queries, from: () => ({ select: (columns) => query(columns) }) }
}

describe('Cobros de entradas · Por validar vs Pendientes', () => {
  it('"con comprobante" pide sólo las que ya tienen archivo (Por validar)', async () => {
    const client = createRecordingClient()
    const repo = createSupabaseTicketRepository(client)
    await repo.listOrders({ proof: 'with', includeHeldProof: true, sort: 'aging' })

    const list = client.queries[0].filters
    expect(list).toContain('payment_proof_path not is null')
    expect(list).not.toContain('payment_proof_path is null')
  })

  it('"sin comprobante" pide las abiertas que todavía no pagaron (Pendientes)', async () => {
    const client = createRecordingClient()
    const repo = createSupabaseTicketRepository(client)
    await repo.listOrders({ proof: 'without', statuses: ['creado', 'pendiente'] })

    const list = client.queries[0].filters
    expect(list).toContain('payment_proof_path is null')
    expect(list).toContain('status in creado,pendiente')
  })

  it('sin el parámetro no filtra por comprobante (Todas, Aprobadas…)', async () => {
    const client = createRecordingClient()
    const repo = createSupabaseTicketRepository(client)
    await repo.listOrders({ statuses: ['aprobado'] })

    expect(client.queries[0].filters.some((filter) => filter.startsWith('payment_proof_path'))).toBe(false)
  })

  it('los contadores separan abiertas con comprobante y abiertas sin él', async () => {
    const client = createRecordingClient()
    const repo = createSupabaseTicketRepository(client)
    const counts = await repo.orderCounts({})

    const open = 'status in creado,pendiente'
    const countQueries = client.queries.filter((q) => q.columns === 'id')
    expect(
      countQueries.some(
        (q) => q.filters.includes(open) && q.filters.includes('payment_proof_path not is null'),
      ),
    ).toBe(true)
    expect(
      countQueries.some((q) => q.filters.includes(open) && q.filters.includes('payment_proof_path is null')),
    ).toBe(true)
    expect(counts).toMatchObject({ pendingWithProof: 3, awaitingProof: 3, pending: 3 })
  })
})
