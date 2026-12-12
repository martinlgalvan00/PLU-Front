import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

/**
 * El buscador de Cobros > Entradas encuentra la orden también por lo que la
 * persona tiene en la mano: código de entrada, código de puerta (con o sin
 * guion) o el nombre del asistente, que no siempre es el comprador.
 */
function createClient({ ticketRows = [], ticketError = null } = {}) {
  const queries = []
  function query(table, columns) {
    const record = { table, columns, filters: [] }
    queries.push(record)
    const add = (text) => {
      record.filters.push(text)
      return builder
    }
    const builder = {
      eq: (column, value) => add(`${column}=${value}`),
      in: (column, value) => add(`${column} in ${value.join(',')}`),
      is: (column, value) => add(`${column} is ${value}`),
      not: (column, operator, value) => add(`${column} not ${operator} ${value}`),
      or: (expression) => add(`or(${expression})`),
      gte: (column, value) => add(`${column}>=${value}`),
      lte: (column, value) => add(`${column}<=${value}`),
      order: () => builder,
      limit: () => builder,
      then(onFulfilled, onRejected) {
        const result =
          table === 'tickets' ? { data: ticketError ? null : ticketRows, error: ticketError } : { data: [], error: null }
        return Promise.resolve(result).then(onFulfilled, onRejected)
      },
    }
    return builder
  }
  return { queries, from: (table) => ({ select: (columns) => query(table, columns) }) }
}

const orderQuery = (client) => client.queries.find((entry) => entry.table === 'ticket_orders')
const ticketQuery = (client) => client.queries.find((entry) => entry.table === 'tickets')

describe('búsqueda de órdenes por entrada', () => {
  it('un código de puerta sin guion busca el normalizado y trae su orden', async () => {
    const client = createClient({ ticketRows: [{ order_id: 'order-9' }, { order_id: 'order-9' }] })
    await createSupabaseTicketRepository(client).listOrders({ query: 'r8t2wx', eventId: 'event-1' })
    expect(ticketQuery(client).filters).toEqual(
      expect.arrayContaining([
        'or(ticket_code.ilike.%r8t2wx%,attendee_name.ilike.%r8t2wx%,gate_code.eq.R8T-2WX)',
        'event_id=event-1',
      ]),
    )
    expect(orderQuery(client).filters).toContain(
      'or(reference.ilike.%r8t2wx%,buyer_name.ilike.%r8t2wx%,buyer_email.ilike.%r8t2wx%,id.in.(order-9))',
    )
  })

  it('un nombre que no es código de puerta no lo consulta por igualdad', async () => {
    const client = createClient()
    await createSupabaseTicketRepository(client).listOrders({ query: 'Lucía' })
    expect(ticketQuery(client).filters[0]).toBe('or(ticket_code.ilike.%Lucía%,attendee_name.ilike.%Lucía%)')
    // Sin coincidencias en entradas, la búsqueda sigue como siempre.
    expect(orderQuery(client).filters).toContain(
      'or(reference.ilike.%Lucía%,buyer_name.ilike.%Lucía%,buyer_email.ilike.%Lucía%)',
    )
  })

  it('un DNI busca la entrada por igualdad, en las formas en que pudo guardarse', async () => {
    const client = createClient({ ticketRows: [{ order_id: 'order-3' }] })
    await createSupabaseTicketRepository(client).listOrders({ query: '44.207.968', eventId: 'event-1' })
    const [condition] = ticketQuery(client).filters
    expect(condition).toContain('attendee_dni.in.(')
    expect(condition).toContain('"44207968"')
    expect(condition).toContain('"44.207.968"')
    expect(orderQuery(client).filters.at(-1)).toContain('id.in.(order-3)')
  })

  it('un texto con letras no se busca como DNI', async () => {
    const client = createClient()
    await createSupabaseTicketRepository(client).listOrders({ query: 'ana 4420' })
    expect(ticketQuery(client).filters[0]).not.toContain('attendee_dni')
  })

  it('si la lectura de entradas falla, no rompe la lista', async () => {
    const client = createClient({ ticketError: { message: 'boom' } })
    await expect(createSupabaseTicketRepository(client).listOrders({ query: 'TCK-1' })).resolves.toEqual([])
  })

  it('sin texto no consulta entradas', async () => {
    const client = createClient()
    await createSupabaseTicketRepository(client).listOrders({ statuses: ['aprobado'] })
    expect(ticketQuery(client)).toBeUndefined()
  })
})
