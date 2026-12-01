import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

function createClient() {
  const probes = []

  function query(columns) {
    const filters = []
    const builder = {
      eq(column, value) {
        filters.push(`${column}=${value}`)
        return builder
      },
      in(column, value) {
        filters.push(`${column} in ${value.join(',')}`)
        return builder
      },
      is(column, value) {
        filters.push(`${column} is ${value}`)
        return builder
      },
      not(column, operator, value) {
        filters.push(`${column} ${operator} ${value}`)
        return builder
      },
      limit() {
        return builder
      },
      then(onFulfilled, onRejected) {
        const asksForCancelledAt = filters.some((filter) => filter.startsWith('cancelled_at'))
        probes.push({ columns, asksForCancelledAt })
        const result = asksForCancelledAt
          ? { status: 400, error: { message: '' }, data: null, count: null }
          : {
              status: 200,
              error: null,
              data: columns === 'amount' ? [{ amount: 1500 }] : null,
              count: 4,
            }
        return Promise.resolve(result).then(onFulfilled, onRejected)
      },
    }
    return builder
  }

  return {
    probes,
    from() {
      return {
        select(columns) {
          return query(columns)
        },
      }
    },
  }
}

describe('orderCounts', () => {
  it('reintenta el conteo de comprobantes retenidos cuando el HEAD no trae el error de la columna', async () => {
    const client = createClient()
    const counts = await createSupabaseTicketRepository(client).orderCounts()

    expect(counts.heldProof).toBe(4)
    expect(counts.pending).toBe(4)
    expect(counts.openAmount).toBe(1500)
    expect(client.probes.filter((probe) => probe.asksForCancelledAt)).toHaveLength(1)
    expect(client.probes.filter((probe) => probe.columns === 'id' && !probe.asksForCancelledAt).length).toBeGreaterThan(1)
  })
})
