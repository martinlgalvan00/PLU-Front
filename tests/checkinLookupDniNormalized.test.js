import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'
import { canonicalDni, dniStorageVariants } from '../shared/stationDniCode.js'

/**
 * El DNI tipeado y el guardado pueden diferir en puntos, espacios, guiones o
 * un cero adelante (en el Pitbull, un atleta lo tiene cargado con puntos). La
 * búsqueda de la puerta los compara normalizados de los dos lados.
 */

const EVENT = 'ev-1'

/** Supabase en memoria: select/eq/in/neq/order/limit/maybeSingle sobre filas. */
function memoryClient(tables) {
  return {
    from(table) {
      let rows = [...(tables[table] ?? [])]
      const query = {
        select: () => query,
        eq: (column, value) => ((rows = rows.filter((row) => row[column] === value)), query),
        neq: (column, value) => ((rows = rows.filter((row) => row[column] !== value)), query),
        in: (column, values) => ((rows = rows.filter((row) => values.includes(row[column]))), query),
        order: () => query,
        limit: (n) => ((rows = rows.slice(0, n)), query),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
      }
      return query
    },
  }
}

function repoWith({ tickets = [], athletes = [], registrations = [] } = {}) {
  return createSupabaseTicketRepository(
    memoryClient({ tickets, athletes, event_registrations: registrations }),
  )
}

const ticket = (attendee_dni, extra = {}) => ({
  event_id: EVENT,
  qr_token: `qr-${attendee_dni}`,
  ticket_code: 'TCK-00000001',
  attendee_name: 'Persona Ficticia',
  attendee_dni,
  status: 'pagada',
  ...extra,
})

describe('canonicalDni / dniStorageVariants', () => {
  it.each([
    ['30.123.456', '30123456'],
    ['30 123 456', '30123456'],
    ['30-123-456', '30123456'],
    ['07.123.456', '7123456'],
    ['07123456', '7123456'],
    ['7123456', '7123456'],
  ])('%s → %s', (raw, expected) => {
    expect(canonicalDni(raw)).toBe(expected)
  })

  it('no inventa un DNI de algo que no lo es', () => {
    expect(canonicalDni('')).toBeNull()
    expect(canonicalDni('123')).toBeNull()
    expect(canonicalDni('000000000')).toBeNull()
    expect(dniStorageVariants('abc')).toEqual([])
  })

  it('las formas guardadas incluyen puntos, espacios, guiones y el cero adelante', () => {
    const variants = dniStorageVariants('7123456')
    for (const stored of ['7123456', '7.123.456', '07123456', '07.123.456', '7 123 456', '7-123-456']) {
      expect(variants).toContain(stored)
    }
  })
})

describe('lookupCheckinCredentials compara el DNI normalizado', () => {
  it.each(['30.123.456', '30 123 456', '30123456'])('la entrada guardada como "%s" aparece con el DNI tipeado', async (stored) => {
    const repo = repoWith({ tickets: [ticket(stored)] })
    const matches = await repo.lookupCheckinCredentials(EVENT, { dni: '30123456' })
    expect(matches).toHaveLength(1)
  })

  it('el atleta con el DNI cargado con puntos aparece', async () => {
    const repo = repoWith({
      athletes: [{ id: 'a1', full_name: 'Atleta Ficticio', document_id: '30.123.456', credential_token: 'cred-1' }],
      registrations: [{ id: 'r1', event_id: EVENT, athlete_id: 'a1', status: 'confirmada' }],
    })
    const matches = await repo.lookupCheckinCredentials(EVENT, { dni: '30123456' })
    expect(matches.map((match) => match.kind)).toEqual(['registration'])
  })

  it('el cero adelante no separa al mismo documento', async () => {
    const repo = repoWith({ tickets: [ticket('7123456')] })
    expect(await repo.lookupCheckinCredentials(EVENT, { dni: '07123456' })).toHaveLength(1)
  })

  it('otro DNI parecido no entra', async () => {
    const repo = repoWith({ tickets: [ticket('30123457'), ticket('3012345')] })
    expect(await repo.lookupCheckinCredentials(EVENT, { dni: '30123456' })).toEqual([])
  })

  it('sólo del evento pedido', async () => {
    const repo = repoWith({ tickets: [ticket('30123456', { event_id: 'otro' })] })
    expect(await repo.lookupCheckinCredentials(EVENT, { dni: '30123456' })).toEqual([])
  })

  it('el número de compra sigue funcionando igual', async () => {
    const repo = repoWith({ tickets: [ticket('30123456', { ticket_code: 'TCK-00000412' })] })
    expect(await repo.lookupCheckinCredentials(EVENT, { ticketCode: 'TCK-00000412' })).toHaveLength(1)
  })
})

describe('lookupCheckinCredentials: las canceladas no tapan la vigente (12/12)', () => {
  it('con 12 entradas canceladas del mismo DNI (reintentos de compra), igual encuentra la pagada', async () => {
    const cancelled = Array.from({ length: 12 }, (_, index) =>
      ticket('30123456', { qr_token: `qr-cancel-${index}`, status: 'cancelada' }),
    )
    const repo = repoWith({
      tickets: [...cancelled, ticket('30123456', { qr_token: 'qr-paid', status: 'pagada' })],
    })
    const matches = await repo.lookupCheckinCredentials(EVENT, { dni: '30123456' })
    expect(matches[0]).toMatchObject({ code: 'qr-paid', status: 'pagada' })
  })

  it('las canceladas siguen apareciendo, después de las vigentes', async () => {
    const repo = repoWith({
      tickets: [
        ticket('30123456', { qr_token: 'qr-cancel', status: 'cancelada' }),
        ticket('30123456', { qr_token: 'qr-paid', status: 'pagada' }),
      ],
    })
    const matches = await repo.lookupCheckinCredentials(EVENT, { dni: '30123456' })
    expect(matches.map((match) => match.code)).toEqual(['qr-paid', 'qr-cancel'])
  })
})
