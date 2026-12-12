import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'

/**
 * Cobros > Entradas y la Caja marcan la compra acreditada cuyo mail con las
 * entradas no llegó a la casilla que tiene hoy (12/12: tres compradores sin
 * QR y nadie lo veía). La marca es apoyo: si no se puede leer, la lista sale.
 */
function createClient({ orders = [], logs = [], logError = null } = {}) {
  const queries = []
  function query(table) {
    const record = { table, filters: [] }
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
        let result = { data: [], error: null }
        if (table === 'ticket_orders') result = { data: orders, error: null }
        if (table === 'transactional_email_logs') {
          result = logError ? { data: null, error: logError } : { data: logs, error: null }
        }
        return Promise.resolve(result).then(onFulfilled, onRejected)
      },
    }
    return builder
  }
  return { queries, from: (table) => ({ select: () => query(table) }) }
}

const approved = (id, email, extra = {}) => ({
  id,
  status: 'aprobado',
  buyer_email: email,
  tickets: [],
  ...extra,
})

describe('aviso de mail con entradas que no llegó', () => {
  it('marca la compra cuyo último mail a su casilla rebotó', async () => {
    const client = createClient({
      orders: [approved('order-1', 'Ana@Example.com'), approved('order-2', 'beto@example.com')],
      logs: [
        { entity_id: 'order-1', recipient_email: 'ana@example.com', status: 'bounced', created_at: '2026-12-12T10:00:00Z' },
        { entity_id: 'order-2', recipient_email: 'beto@example.com', status: 'delivered', created_at: '2026-12-12T10:00:00Z' },
      ],
    })
    const rows = await createSupabaseTicketRepository(client).listOrders({})

    expect(rows[0].mailIssue).toEqual({ status: 'bounced', at: '2026-12-12T10:00:00Z' })
    expect(rows[1].mailIssue).toBeUndefined()
    const logQuery = client.queries.find((entry) => entry.table === 'transactional_email_logs')
    expect(logQuery.filters).toEqual(
      expect.arrayContaining(['entity_type=ticket_order', 'template_key=ticket_confirmation']),
    )
  })

  it('con el mail corregido y entregado, ya no avisa', async () => {
    const client = createClient({
      orders: [approved('order-1', 'ana.nueva@example.com')],
      logs: [
        { entity_id: 'order-1', recipient_email: 'ana.nueva@example.com', status: 'delivered', created_at: '2026-12-12T11:00:00Z' },
        { entity_id: 'order-1', recipient_email: 'ana@exmaple.com', status: 'bounced', created_at: '2026-12-12T10:00:00Z' },
      ],
    })
    const [row] = await createSupabaseTicketRepository(client).listOrders({})
    expect(row.mailIssue).toBeUndefined()
  })

  it('el reenvío posterior que salió bien tapa el rebote anterior a la misma casilla', async () => {
    const client = createClient({
      orders: [approved('order-1', 'ana@example.com')],
      logs: [
        { entity_id: 'order-1', recipient_email: 'ana@example.com', status: 'sent', created_at: '2026-12-12T12:00:00Z' },
        { entity_id: 'order-1', recipient_email: 'ana@example.com', status: 'suppressed', created_at: '2026-12-12T10:00:00Z' },
      ],
    })
    const [row] = await createSupabaseTicketRepository(client).listOrders({})
    expect(row.mailIssue).toBeUndefined()
  })

  it('no consulta mails si no hay compras acreditadas', async () => {
    const client = createClient({ orders: [{ id: 'order-1', status: 'pendiente', buyer_email: 'a@b.com', tickets: [] }] })
    const [row] = await createSupabaseTicketRepository(client).listOrders({})
    expect(row.mailIssue).toBeUndefined()
    expect(client.queries.some((entry) => entry.table === 'transactional_email_logs')).toBe(false)
  })

  it('si no puede leer los mails, la lista sale igual y sin marca', async () => {
    const client = createClient({
      orders: [approved('order-1', 'ana@example.com')],
      logError: { message: 'timeout' },
    })
    const [row] = await createSupabaseTicketRepository(client).listOrders({})
    expect(row.order.id).toBe('order-1')
    expect(row.mailIssue).toBeUndefined()
  })
})
