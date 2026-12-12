import { describe, expect, it } from 'vitest'
import { buildDoorQueue, maskDni } from '../server/modules/ticketing/doorQueue.js'

/**
 * "Cargadas desde el celular": compras por transferencia con comprobante que
 * esperan en la puerta. El puesto es una cuenta compartida, así que el DNI
 * llega enmascarado; la búsqueda se hace del lado del servidor.
 */

function row(overrides = {}) {
  return {
    id: 'o-1',
    reference: 'TORD-AB12CD',
    buyer_name: 'Camila Rearte',
    buyer_email: 'camila@example.com',
    amount: 20000,
    currency: 'ARS',
    created_at: '2026-12-12T12:00:00.000Z',
    payment_proof_uploaded_at: '2026-12-12T12:01:00.000Z',
    tickets: [
      {
        attendee_name: 'Camila Rearte',
        attendee_dni: '30111222',
        ticket_types: { name: 'PÚBLICO GENERAL 2 DÍAS' },
      },
    ],
    ...overrides,
  }
}

describe('maskDni', () => {
  it('deja ver solo los últimos tres dígitos', () => {
    expect(maskDni('30111222')).toBe('•••222')
    expect(maskDni('30.111.222')).toBe('•••222')
    expect(maskDni('')).toBe('')
    expect(maskDni(null)).toBe('')
  })
})

describe('buildDoorQueue', () => {
  it('arma la fila sin mail ni DNI completo', () => {
    const [entry] = buildDoorQueue([row()], '')
    expect(entry).toEqual({
      id: 'o-1',
      reference: 'TORD-AB12CD',
      buyerName: 'Camila Rearte',
      amount: 20000,
      currency: 'ARS',
      proofUploadedAt: '2026-12-12T12:01:00.000Z',
      attendees: [
        { name: 'Camila Rearte', dniTail: '•••222', ticketType: 'PÚBLICO GENERAL 2 DÍAS' },
      ],
    })
    expect(JSON.stringify(entry)).not.toContain('30111222')
    expect(JSON.stringify(entry)).not.toContain('camila@example.com')
  })

  it('busca por DNI completo, con o sin puntos', () => {
    const rows = [
      row(),
      row({ id: 'o-2', tickets: [{ attendee_name: 'Otro', attendee_dni: '40999888' }] }),
    ]
    expect(buildDoorQueue(rows, '30111222').map((e) => e.id)).toEqual(['o-1'])
    expect(buildDoorQueue(rows, '30.111.222').map((e) => e.id)).toEqual(['o-1'])
  })

  it('un pedazo corto de DNI no alcanza: evita recorrer DNI ajenos de a dígitos', () => {
    expect(buildDoorQueue([row()], '222')).toEqual([])
  })

  it('busca por nombre sin tildes ni mayúsculas, de quien asiste o de quien compró', () => {
    const rows = [
      row({ tickets: [{ attendee_name: 'José Núñez', attendee_dni: '1' }], buyer_name: 'Ana Paz' }),
    ]
    expect(buildDoorQueue(rows, 'jose nunez')).toHaveLength(1)
    expect(buildDoorQueue(rows, 'ana')).toHaveLength(1)
    expect(buildDoorQueue(rows, 'pedro')).toHaveLength(0)
  })

  it('busca por el código de la compra que la persona muestra en su pantalla', () => {
    expect(buildDoorQueue([row()], 'ab12cd')).toHaveLength(1)
    expect(buildDoorQueue([row()], 'TORD-AB12CD')).toHaveLength(1)
  })
})
