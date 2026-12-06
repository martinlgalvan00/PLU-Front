import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

/**
 * Dos envíos simultáneos de la misma compra pasan los dos la búsqueda por
 * clave de idempotencia; el segundo choca con el índice único. La carrera real
 * está en tests/integration/concurrencyGuards; acá se fija el reintento sin
 * depender de que la carrera se dé.
 */
function rpcClient(responses) {
  const calls = []
  return {
    calls,
    from() {
      throw new Error('createOrder no debería leer tablas')
    },
    async rpc(name, args) {
      calls.push({ name, args })
      return responses.shift()
    },
  }
}

const order = { order: { id: 'order-1' }, tickets: [], duplicate: true }
const collision = {
  data: null,
  error: {
    code: '23505',
    message: 'duplicate key value violates unique constraint "ticket_orders_idempotency_key_uidx"',
  },
}
const input = {
  eventSlug: 'evento',
  attendees: [],
  buyer: {},
  provider: 'manual',
  idempotencyKey: 'clave-de-idempotencia-1234',
  accessToken: 'token-de-acceso',
}

describe('createOrder ante la misma compra en simultáneo', () => {
  it('reintenta una vez cuando choca la clave de idempotencia y devuelve la orden existente', async () => {
    const client = rpcClient([collision, { data: order, error: null }])
    const repository = createSupabaseTicketRepository(client)

    const result = await repository.createOrder(input)

    expect(result.order.id).toBe('order-1')
    expect(result.duplicate).toBe(true)
    expect(client.calls).toHaveLength(2)
    expect(client.calls[1].args).toEqual(client.calls[0].args)
  })

  it('no reintenta otros conflictos de unicidad', async () => {
    const other = {
      data: null,
      error: { code: '23505', message: 'duplicate key value violates unique constraint "tickets_qr_token_key"' },
    }
    const client = rpcClient([other])
    const repository = createSupabaseTicketRepository(client)

    await expect(repository.createOrder(input)).rejects.toMatchObject({ status: 409 })
    expect(client.calls).toHaveLength(1)
  })

  it('si el reintento vuelve a fallar, propaga ese error', async () => {
    const client = rpcClient([collision, collision])
    const repository = createSupabaseTicketRepository(client)

    await expect(repository.createOrder(input)).rejects.toMatchObject({ status: 409 })
    expect(client.calls).toHaveLength(2)
  })
})
