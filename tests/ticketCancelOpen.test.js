import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

/*
 * Rechazo desde la puerta sin comprobante (auditoría 13/12): la ruta lee
 * `pendiente` y después cancela. Si otro guardia la aprueba en el medio, la
 * cancelación no puede anular la entrada cobrada. `cancelOpen` llama a
 * staff_cancel_ticket_order sin motivo, y la RPC (con la fila trabada) se
 * niega a cancelar una aprobada sin motivo. Acá la RPC se simula con esa
 * misma regla sobre una orden en memoria.
 */

const ORDER_ID = 'b2222222-2222-4222-8222-222222222222'

function fakeDb(status) {
  const order = { id: ORDER_ID, status, cancellation_reason: null }
  const calls = { rpc: [], updates: [] }
  const client = {
    rpc: async (fn, args) => {
      calls.rpc.push({ fn, args })
      if (order.status === 'aprobado' && args.p_reason == null) {
        return {
          data: null,
          error: { code: 'PLU01', message: 'Indicá el motivo: el comprador lo recibe por mail.' },
        }
      }
      if (!['creado', 'pendiente', 'aprobado'].includes(order.status)) {
        return {
          data: null,
          error: { code: 'PLU03', message: 'La orden ya está cerrada y no se puede cancelar.' },
        }
      }
      order.status = 'cancelado'
      order.cancellation_reason = args.p_reason
      return { data: { order: { ...order }, tickets: [], duplicate: false }, error: null }
    },
    from: (table) => {
      const filters = []
      let patch = null
      const builder = {
        update: (values) => {
          patch = values
          return builder
        },
        eq: (column, value) => {
          filters.push([column, value])
          return builder
        },
        is: (column, value) => {
          filters.push([column, value])
          return builder
        },
        select: () => builder,
        maybeSingle: async () => {
          calls.updates.push({ table, patch, filters })
          const matches = filters.every(([column, value]) => order[column] === value)
          if (!matches) return { data: null, error: null }
          Object.assign(order, patch)
          return { data: { cancellation_reason: order.cancellation_reason }, error: null }
        },
      }
      return builder
    },
  }
  return { client, order, calls }
}

describe('cancelOpen: sólo cancela una compra todavía abierta', () => {
  it('pendiente: la cancela y guarda el motivo sobre esa orden', async () => {
    const { client, order, calls } = fakeDb('pendiente')
    const result = await createSupabaseTicketRepository(client).cancelOpen(
      ORDER_ID,
      ' No vino a pagar ',
      'puerta-1',
    )
    expect(calls.rpc).toEqual([
      {
        fn: 'staff_cancel_ticket_order',
        args: { p_order_id: ORDER_ID, p_reason: null, p_actor: 'puerta-1' },
      },
    ])
    expect(order).toMatchObject({ status: 'cancelado', cancellation_reason: 'No vino a pagar' })
    expect(calls.updates[0].filters).toEqual([
      ['id', ORDER_ID],
      ['status', 'cancelado'],
      ['cancellation_reason', null],
    ])
    expect(result.reasonSaved).toBe(true)
    expect(result.order.cancellation_reason).toBe('No vino a pagar')
  })

  it('aprobada entre la lectura y la cancelación: 409 y la entrada sigue aprobada', async () => {
    const { client, order, calls } = fakeDb('pendiente')
    const repo = createSupabaseTicketRepository(client)
    // Otro guardia la aprueba después de que la ruta leyó `pendiente`.
    order.status = 'aprobado'
    await expect(repo.cancelOpen(ORDER_ID, 'No vino a pagar', 'puerta-1')).rejects.toMatchObject({
      status: 409,
      message: 'Esta compra ya no está pendiente.',
    })
    expect(order).toMatchObject({ status: 'aprobado', cancellation_reason: null })
    expect(calls.updates).toEqual([])
  })

  it('rechazada en el medio: también 409', async () => {
    const { client, order } = fakeDb('rechazado')
    await expect(
      createSupabaseTicketRepository(client).cancelOpen(ORDER_ID, 'No vino a pagar', 'puerta-1'),
    ).rejects.toMatchObject({ status: 409 })
    expect(order.status).toBe('rechazado')
  })

  it('una base caída no se disfraza de conflicto', async () => {
    const client = {
      rpc: async () => ({ data: null, error: { code: '57014', message: 'timeout' } }),
    }
    await expect(
      createSupabaseTicketRepository(client).cancelOpen(ORDER_ID, 'No vino a pagar', 'puerta-1'),
    ).rejects.toMatchObject({ status: 503 })
  })
})
