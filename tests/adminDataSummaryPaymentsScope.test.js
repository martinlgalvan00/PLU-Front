import { describe, expect, it } from 'vitest'
import { createSupabaseAthleteRepository } from '../server/modules/athletes/supabaseAthleteRepository.js'

/**
 * La ruta del panel arma el alcance con `paymentOrders` (como adminData y
 * adminDataRevision), pero el resumen leía `scope.payments`, que nunca llegaba:
 * los conteos y montos de cobros se calculaban y viajaban aun a roles sin
 * admin.payments.read.
 */

function countingClient() {
  const tables = []
  const chain = {
    select: () => chain,
    eq: () => chain,
    lte: () => chain,
    in: () => chain,
    order: () => chain,
    range: () => chain,
    limit: () => chain,
    not: () => chain,
    gte: () => chain,
    lt: () => chain,
    neq: () => chain,
    is: () => chain,
    or: () => chain,
    then: (resolve) => resolve({ data: [], error: null, count: 0 }),
  }
  const client = {
    from(table) {
      tables.push(table)
      return chain
    },
    rpc: async () => ({ data: null, error: null }),
  }
  return { client, tables }
}

describe('resumen del panel según el permiso de cobros', () => {
  it('sin permiso de cobros no lee ni devuelve los cobros', async () => {
    const { client, tables } = countingClient()
    const repo = createSupabaseAthleteRepository(client)

    const summary = await repo.adminDataSummary({
      athletes: true,
      memberships: true,
      registrations: true,
      paymentOrders: false,
    })

    expect(summary.payments).toBeNull()
    expect(tables).not.toContain('athlete_payment_orders')
  })

  it('con permiso de cobros sí los calcula', async () => {
    const { client, tables } = countingClient()
    const repo = createSupabaseAthleteRepository(client)

    await repo.adminDataSummary({
      athletes: true,
      memberships: true,
      registrations: true,
      paymentOrders: true,
    })

    expect(tables).toContain('athlete_payment_orders')
  })
})
