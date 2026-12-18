import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

const ORDER_ID = '22222222-2222-4222-8222-222222222222'
const TOKEN = 'a'.repeat(64)

/** Cliente que responde por tabla y registra qué tablas se leyeron. */
function scriptedClient(orderStatus) {
  const tables = []
  function builder(table) {
    tables.push(table)
    const result = () => {
      if (table === 'ticket_orders') {
        return { id: ORDER_ID, status: orderStatus, reference: 'TORD-1', event: { title: 'Pitbull' } }
      }
      if (table === 'tickets') return [{ id: 't1', order_id: ORDER_ID, status: 'pagada' }]
      return null
    }
    const api = {
      select: () => api,
      eq: () => api,
      ilike: () => api,
      order: () => api,
      maybeSingle: () => Promise.resolve({ data: result(), error: null }),
      then: (resolve, reject) =>
        Promise.resolve({ data: result(), error: null }).then(resolve, reject),
    }
    return api
  }
  return { tables, from: (table) => builder(table) }
}

describe('pase del comprador (GET /orders/:id/pass)', () => {
  it('con la orden sin acreditar no lee las entradas', async () => {
    const client = scriptedClient('pendiente')
    const found = await createSupabaseTicketRepository(client).findOrderForBuyer(ORDER_ID, TOKEN)
    expect(found.order.status).toBe('pendiente')
    expect(found.tickets).toEqual([])
    expect(client.tables).not.toContain('tickets')
  })

  it('acreditada, trae las entradas', async () => {
    const client = scriptedClient('aprobado')
    const found = await createSupabaseTicketRepository(client).findOrderForBuyer(ORDER_ID, TOKEN)
    expect(found.tickets).toHaveLength(1)
    expect(client.tables).toContain('tickets')
  })

  it('la confirmación (mail, staff) sigue leyendo las entradas en cualquier estado', async () => {
    const client = scriptedClient('pendiente')
    const found = await createSupabaseTicketRepository(client).findOrderForConfirmation({
      orderId: ORDER_ID,
    })
    expect(found.tickets).toHaveLength(1)
  })
})
