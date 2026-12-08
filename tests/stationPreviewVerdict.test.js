import { describe, expect, it } from 'vitest'
import { stationPreviewVerdict } from '../server/modules/checkin/stationPreviewVerdict.js'

/** check_ins mínimo: filtra por entrada y por las claves pedidas. */
function clientWith(rows) {
  return {
    from: () => {
      let result = rows
      const query = {
        select: () => query,
        eq: (column, value) => ((result = result.filter((row) => row[column] === value)), query),
        in: (column, values) => ((result = result.filter((row) => values.includes(row[column]))), query),
        limit: async () => ({ data: result, error: null }),
      }
      return query
    },
  }
}

const now = new Date('2026-12-12T15:00:00Z')
const target = { ticketId: 't-1', holder: null }
const paid = { status: 'pagada' }

describe('stationPreviewVerdict — entradas', () => {
  it('una entrada de un solo uso que ya ingresó no abre la ficha', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-1', access_window_key: 'once_total' }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, now })).resolves.toEqual({
      outcome: 'already_used',
      errorCode: 'PLU06',
    })
  })

  it('un pase por día que entró hoy tampoco', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-1', access_window_key: 'event_day:2026-12-12' }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, now })).resolves.toMatchObject({
      outcome: 'already_used',
    })
  })

  it('el ingreso de ayer de un pase por día no lo frena hoy', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-1', access_window_key: 'event_day:2026-12-11' }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, now })).resolves.toBeNull()
  })

  it('el ingreso de otra entrada no cuenta', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-2', access_window_key: 'once_total' }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, now })).resolves.toBeNull()
  })
})
