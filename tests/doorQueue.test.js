import { describe, expect, it } from 'vitest'
import {
  buildDoorQueue,
  describeDoorDni,
  doorQueueKind,
  maskDni,
  maskEmail,
} from '../server/modules/ticketing/doorQueue.js'

/**
 * "Cargadas desde el celular": compras por transferencia con comprobante que
 * esperan en la puerta. El puesto es una cuenta compartida, así que el DNI
 * llega enmascarado; la búsqueda se hace del lado del servidor.
 */

function row(overrides = {}) {
  return {
    id: 'o-1',
    reference: 'TORD-AB12CD',
    status: 'pendiente',
    provider: 'manual',
    manual_payment_channel: 'bank_transfer',
    payment_proof_path: 'o-1/comprobante.jpg',
    buyer_name: 'Camila Rearte',
    buyer_email: 'camila@example.com',
    amount: 20000,
    currency: 'ARS',
    created_at: '2026-12-12T12:00:00.000Z',
    payment_proof_uploaded_at: '2026-12-12T12:01:00.000Z',
    tickets: [
      {
        ticket_code: 'TCK-00001441',
        attendee_name: 'Camila Rearte',
        attendee_dni: '30111222',
        is_primary_credential: true,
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
      kind: 'proof',
      reference: 'TORD-AB12CD',
      buyerName: 'Camila Rearte',
      amount: 20000,
      currency: 'ARS',
      createdAt: '2026-12-12T12:00:00.000Z',
      proofUploadedAt: '2026-12-12T12:01:00.000Z',
      emailHint: null,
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

describe('Aprobar QRs', () => {
  it('clasifica cada compra por lo que la puerta tiene que hacer', () => {
    expect(doorQueueKind(row())).toBe('proof')
    expect(doorQueueKind(row({ payment_proof_path: null }))).toBe('no_proof')
    expect(
      doorQueueKind(row({ manual_payment_channel: 'cash_pitbull', payment_proof_path: null })),
    ).toBe('cash')
    expect(doorQueueKind(row({ status: 'aprobado' }))).toBe('approved')
  })

  it('de una aprobada muestra solo una pista del mail', () => {
    const [entry] = buildDoorQueue([row({ status: 'aprobado' })], '')
    expect(entry.emailHint).toBe('ca•••@example.com')
    expect(JSON.stringify(entry)).not.toContain('camila@example.com')
  })

  it('maskEmail deja ver dos letras y el dominio', () => {
    expect(maskEmail('pablo.insaurralde@outlook.com.ar')).toBe('pa•••@outlook.com.ar')
    expect(maskEmail('a@b.co')).toBe('a•••@b.co')
    expect(maskEmail('')).toBe('')
    expect(maskEmail('sin-arroba')).toBe('')
  })

  it('busca por el código de la entrada que muestra el puesto (TCK-…)', () => {
    expect(buildDoorQueue([row()], 'TCK-00001441')).toHaveLength(1)
    expect(buildDoorQueue([row()], 'tck00001441')).toHaveLength(1)
    expect(buildDoorQueue([row()], 'TCK-00009999')).toHaveLength(0)
  })

  it('Espectador + ENTRENADOR: la persona aparece una vez, por su credencial principal', () => {
    const [entry] = buildDoorQueue(
      [
        row({
          tickets: [
            { attendee_name: 'Ana', attendee_dni: '30111222', is_primary_credential: true },
            { attendee_name: 'Ana', attendee_dni: '30111222', is_primary_credential: false },
          ],
        }),
      ],
      '',
    )
    expect(entry.attendees).toHaveLength(1)
  })

  it('una compra repetida (pendiente y aprobada en la misma búsqueda) va una sola vez', () => {
    expect(buildDoorQueue([row(), row()], '')).toHaveLength(1)
  })

  it('la más reciente primero: la foto recién subida, después lo viejo', () => {
    const rows = [
      row({ id: 'viejo', payment_proof_uploaded_at: null, created_at: '2026-12-10T10:00:00.000Z' }),
      row({ id: 'nuevo', payment_proof_uploaded_at: '2026-12-12T13:00:00.000Z' }),
    ]
    expect(buildDoorQueue(rows, '').map((entry) => entry.id)).toEqual(['nuevo', 'viejo'])
  })
})

/**
 * El DNI no está en la fila: la puerta tiene que saber por qué, no leer "no hay
 * una compra" de alguien que compró para pagar en efectivo o que no subió la
 * foto (12/12: 50 pendientes del Pitbull no aparecían en la fila).
 */
describe('describeDoorDni', () => {
  function ticket({ status = 'pendiente_pago', name = 'Lucía Paz', order = {} } = {}) {
    return {
      status,
      attendee_name: name,
      ticket_orders: {
        status: 'pendiente',
        provider: 'manual',
        manual_payment_channel: 'cash_pitbull',
        payment_proof_path: null,
        amount: 25000,
        currency: 'ARS',
        ...order,
      },
    }
  }

  it('compra para pagar en efectivo en el lugar: se cobra en la puerta, con el monto', () => {
    expect(describeDoorDni([ticket()])).toEqual({
      status: 'cash_pending',
      name: 'Lucía Paz',
      amount: 25000,
      currency: 'ARS',
    })
  })

  it('transferencia sin la foto del comprobante', () => {
    const rows = [ticket({ order: { manual_payment_channel: 'bank_transfer' } })]
    expect(describeDoorDni(rows)).toMatchObject({
      status: 'transfer_no_proof',
      name: 'Lucía Paz',
      amount: 25000,
    })
  })

  it('con la entrada ya pagada no hay nada que habilitar, aunque tenga otra compra abierta', () => {
    const rows = [
      ticket(),
      ticket({
        status: 'pagada',
        order: { status: 'aprobado', provider: 'mercado_pago', manual_payment_channel: null },
      }),
    ]
    expect(describeDoorDni(rows)).toEqual({ status: 'has_ticket', name: 'Lucía Paz' })
  })

  it('una cortesía aprobada también es entrada', () => {
    const rows = [
      ticket({
        status: 'pagada',
        order: { status: 'aprobado', manual_payment_channel: 'courtesy' },
      }),
    ]
    expect(describeDoorDni(rows).status).toBe('has_ticket')
  })

  it('Mercado Pago empezado y sin pagar', () => {
    const rows = [
      ticket({
        order: { status: 'creado', provider: 'mercado_pago', manual_payment_channel: null },
      }),
    ]
    expect(describeDoorDni(rows)).toMatchObject({ status: 'unpaid', name: 'Lucía Paz' })
  })

  it('solo compras cerradas: cancelada, rechazada o reembolsada', () => {
    const rows = [
      ticket({ status: 'cancelada', order: { status: 'cancelado' } }),
      ticket({ status: 'cancelada', order: { status: 'reembolsado', provider: 'mercado_pago' } }),
    ]
    expect(describeDoorDni(rows)).toEqual({ status: 'closed', name: 'Lucía Paz' })
  })

  it('el efectivo pendiente gana a una compra vieja cancelada', () => {
    const rows = [ticket({ status: 'cancelada', order: { status: 'cancelado' } }), ticket()]
    expect(describeDoorDni(rows).status).toBe('cash_pending')
  })

  it('sin entradas pero inscripto: es competidor', () => {
    expect(describeDoorDni([], { athlete: { full_name: 'Tomás Gil' } })).toEqual({
      status: 'athlete',
      name: 'Tomás Gil',
    })
  })

  it('nadie con ese DNI', () => {
    expect(describeDoorDni([])).toEqual({ status: 'none' })
    expect(describeDoorDni(null)).toEqual({ status: 'none' })
  })

  it('no devuelve mail, DNI ni datos de la orden más allá del monto', () => {
    const raw = JSON.stringify(
      describeDoorDni([
        {
          ...ticket(),
          attendee_dni: '30111222',
          attendee_email: 'x@y.z',
          ticket_orders: { ...ticket().ticket_orders, buyer_email: 'x@y.z', reference: 'TORD-1' },
        },
      ]),
    )
    expect(raw).not.toContain('30111222')
    expect(raw).not.toContain('x@y.z')
    expect(raw).not.toContain('TORD-1')
  })
})
