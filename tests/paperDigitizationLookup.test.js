import { describe, expect, it } from 'vitest'
import {
  paperListStatus,
  paperMarkTiming,
  parsePaperRef,
  resolvePaperRef,
} from '../server/modules/checkin/paperDigitization.js'

/**
 * Planilla de papel (plan B sin señal): la búsqueda de cada fila y el estado
 * del listado. Si una fila de competidor no se encuentra o se confunde con
 * otra, el ingreso del papel no se carga o se carga a quien no es.
 */
function tableClient(rows, { error = null, throws = false } = {}) {
  const calls = []
  return {
    calls,
    from(table) {
      if (throws) throw new Error('pooler caído')
      calls.push(['from', table])
      let result = rows
      const query = {
        select: () => query,
        eq: (column, value) => {
          calls.push(['eq', column, value])
          if (!column.includes('->>')) result = result.filter((row) => row[column] === undefined || row[column] === value)
          return query
        },
        gte: (column, value) => (calls.push(['gte', column, value]), (result = result.filter((row) => row[column] >= value)), query),
        lte: (column, value) => (calls.push(['lte', column, value]), (result = result.filter((row) => row[column] <= value)), query),
        limit: async () => ({ data: error ? null : result, error }),
      }
      return query
    },
  }
}

const EVENT = 'e-pitbull'

describe('resolvePaperRef — competidores (INS-xxxxxxxx)', () => {
  const ref = parsePaperRef('ins-1a2b3c4d')

  it('encuentra la inscripción por el prefijo del id, dentro del evento', async () => {
    const client = tableClient([{ id: '1a2b3c4d-0000-4000-8000-000000000001', event_id: EVENT }])
    await expect(resolvePaperRef(client, EVENT, ref)).resolves.toEqual({
      status: 'found',
      kind: 'registration',
      registrationId: '1a2b3c4d-0000-4000-8000-000000000001',
    })
    expect(client.calls).toContainEqual(['eq', 'event_id', EVENT])
    expect(client.calls).toContainEqual(['gte', 'id', '1a2b3c4d-0000-0000-0000-000000000000'])
    expect(client.calls).toContainEqual(['lte', 'id', '1a2b3c4d-ffff-ffff-ffff-ffffffffffff'])
  })

  it('el prefijo de otra inscripción no la trae', async () => {
    const client = tableClient([{ id: '1a2b3c4e-0000-4000-8000-000000000001', event_id: EVENT }])
    await expect(resolvePaperRef(client, EVENT, ref)).resolves.toEqual({ status: 'not_found' })
  })

  it('dos inscripciones con el mismo prefijo: ambigua, no se elige una al azar', async () => {
    const client = tableClient([
      { id: '1a2b3c4d-0000-4000-8000-000000000001', event_id: EVENT },
      { id: '1a2b3c4d-9999-4000-8000-000000000002', event_id: EVENT },
    ])
    await expect(resolvePaperRef(client, EVENT, ref)).resolves.toEqual({ status: 'ambiguous' })
  })

  it('un error de la base se propaga: la fila no se da por inexistente', async () => {
    await expect(resolvePaperRef(tableClient([], { error: new Error('timeout') }), EVENT, ref)).rejects.toThrow('timeout')
  })
})

describe('resolvePaperRef — entradas (TCK-…)', () => {
  const ref = parsePaperRef('tck-00012')

  it('encuentra la entrada por su código y devuelve el token para la RPC', async () => {
    const client = tableClient([{ id: 't-1', qr_token: 'q-1', ticket_code: 'TCK-00012', event_id: EVENT }])
    await expect(resolvePaperRef(client, EVENT, ref)).resolves.toEqual({
      status: 'found',
      kind: 'ticket',
      ticketId: 't-1',
      qrToken: 'q-1',
    })
  })

  it('un error de la base se propaga', async () => {
    await expect(resolvePaperRef(tableClient([], { error: new Error('x') }), EVENT, ref)).rejects.toThrow('x')
  })
})

describe('paperListStatus', () => {
  it('un listado impreso sin registrar (LOCAL-) no consulta la base', async () => {
    const client = tableClient([], { throws: true })
    await expect(paperListStatus(client, 'LOCAL-123')).resolves.toBe('unregistered')
  })

  it('vigente, reemplazado por uno más nuevo, o no registrado', async () => {
    await expect(paperListStatus(tableClient([{ id: 'd', superseded_by: null }]), 'CL-1')).resolves.toBe('current')
    await expect(paperListStatus(tableClient([{ id: 'd', superseded_by: 'd2' }]), 'CL-1')).resolves.toBe('superseded')
    await expect(paperListStatus(tableClient([]), 'CL-1')).resolves.toBe('unregistered')
  })

  it('si la tabla no está o la base falla, no frena la carga ("unknown")', async () => {
    await expect(paperListStatus(tableClient([], { error: { message: 'relation does not exist' } }), 'CL-1')).resolves.toBe('unknown')
    await expect(paperListStatus(tableClient([], { throws: true }), 'CL-1')).resolves.toBe('unknown')
  })
})

describe('paperMarkTiming — el corte es la medianoche argentina', () => {
  const now = new Date('2026-12-13T02:30:00Z') // 23:30 del 12/12 en Argentina

  it('lo marcado a las 22:00 del mismo día cuenta como hoy, aunque en UTC ya sea otro día', () => {
    expect(paperMarkTiming('2026-12-13T01:00:00Z', now)).toBe('today')
  })

  it('lo marcado a las 23:59 del día anterior es otra jornada', () => {
    expect(paperMarkTiming('2026-12-12T02:59:00Z', now)).toBe('other_day')
  })

  it('hasta 5 minutos adelantado se acepta (reloj de la persona); más, es futuro', () => {
    expect(paperMarkTiming('2026-12-13T02:34:00Z', now)).toBe('today')
    expect(paperMarkTiming('2026-12-13T02:36:00Z', now)).toBe('future')
  })
})
