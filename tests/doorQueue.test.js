import { describe, expect, it } from 'vitest'
import {
  buildDoorQueue,
  describeDoorDni,
  doorQueueKind,
  findApprovedTwin,
  maskDni,
  maskEmail,
  summarizeBuyerPending,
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

/**
 * 12/12: seguridad no encontraba a quien ya compró. Las transferencias sin
 * foto vencen solas a las ~24 h y quedaban fuera de la búsqueda; y no se
 * podía buscar por mail.
 */
describe('compras que la puerta no encontraba', () => {
  const expiredRow = (overrides = {}) =>
    row({
      id: 'o-vencida',
      status: 'cancelado',
      payment_proof_path: null,
      payment_proof_uploaded_at: null,
      ...overrides,
    })

  it('busca por el mail completo, sin mayúsculas, y no por pedazos', () => {
    expect(buildDoorQueue([row()], ' Camila@Example.com ')).toHaveLength(1)
    expect(buildDoorQueue([row()], 'camila@')).toHaveLength(0)
    expect(buildDoorQueue([row()], 'otra@example.com')).toHaveLength(0)
  })

  it('una transferencia vencida aparece buscando, marcada como vencida y con su canal', () => {
    const [entry] = buildDoorQueue([expiredRow()], 'Camila')
    expect(doorQueueKind(expiredRow())).toBe('expired')
    expect(entry).toMatchObject({ kind: 'expired', channel: 'bank_transfer', emailHint: null })
  })

  it('si la persona tiene otra compra viva, la vencida no aparece', () => {
    const entries = buildDoorQueue([expiredRow(), row({ id: 'o-viva' })], '30111222')
    expect(entries.map((entry) => entry.id)).toEqual(['o-viva'])
  })

  it('el canal sólo viaja en las vencidas', () => {
    expect(buildDoorQueue([row()], 'Camila')[0]).not.toHaveProperty('channel')
  })

  it('DNI con una transferencia que venció sola: puede estar pagada, se carga con la foto', () => {
    const rows = [
      {
        status: 'cancelada',
        attendee_name: 'Lucía Paz',
        ticket_orders: {
          status: 'cancelado',
          provider: 'manual',
          manual_payment_channel: 'bank_transfer',
          payment_proof_path: null,
          cancelled_at: null,
          amount: 25000,
          currency: 'ARS',
        },
      },
    ]
    expect(describeDoorDni(rows)).toEqual({
      status: 'expired_transfer',
      name: 'Lucía Paz',
      amount: 25000,
      currency: 'ARS',
    })
  })

  it('DNI con una transferencia que canceló el staff: sigue cerrada', () => {
    const rows = [
      {
        status: 'cancelada',
        attendee_name: 'Lucía Paz',
        ticket_orders: {
          status: 'cancelado',
          provider: 'manual',
          manual_payment_channel: 'bank_transfer',
          payment_proof_path: 'o/foto.jpg',
          cancelled_at: '2026-12-09T13:47:00.000Z',
        },
      },
    ]
    expect(describeDoorDni(rows).status).toBe('closed')
  })

  it('DNI con efectivo vencido: no pagó nada, sigue cerrada', () => {
    const rows = [
      {
        status: 'cancelada',
        attendee_name: 'Lucía Paz',
        ticket_orders: {
          status: 'cancelado',
          provider: 'manual',
          manual_payment_channel: 'cash_pitbull',
          cancelled_at: null,
        },
      },
    ]
    expect(describeDoorDni(rows).status).toBe('closed')
  })
})

// 12/12, caso real: una persona compró 5 entradas en efectivo para su familia y se
// presentó con su DNI, que no figura en ninguna entrada. La compra no aparecía.
describe('DNI de quien compró', () => {
  const family = row({
    id: 'o-familia',
    manual_payment_channel: 'cash_pitbull',
    payment_proof_path: null,
    buyer_name: 'Bruno Ferreyra',
    buyer_athlete_id: 'athlete-comprador',
    amount: 75000,
    tickets: ['Lucía Ferreyra', 'Ana Rossi', 'Tomás Ferreyra'].map((name, index) => ({
      ticket_code: `TCK-0000900${index}`,
      attendee_name: name,
      attendee_dni: `3122233${index}`,
      is_primary_credential: true,
      ticket_types: { name: 'PÚBLICO GENERAL 1 DÍA' },
    })),
  })

  it('el DNI de la cuenta que compró encuentra la compra, marcada como suya', () => {
    const [entry] = buildDoorQueue([family, row()], '30.999.888', { buyerAthleteIds: ['athlete-comprador'] })
    expect(entry).toMatchObject({ id: 'o-familia', kind: 'cash', boughtByQuery: true, buyerName: 'Bruno Ferreyra' })
    expect(entry.attendees).toHaveLength(3)
  })

  it('sin la cuenta del comprador, su DNI sigue sin encontrar nada', () => {
    expect(buildDoorQueue([family], '30999888')).toEqual([])
  })

  it('encontrada por el DNI de un asistente no lleva la marca de comprador', () => {
    const [entry] = buildDoorQueue([family], '31222331', { buyerAthleteIds: ['athlete-comprador'] })
    expect(entry.id).toBe('o-familia')
    expect(entry).not.toHaveProperty('boughtByQuery')
  })

  it('la cuenta del comprador no se usa para buscar por nombre ni código', () => {
    expect(buildDoorQueue([row()], 'zzz', { buyerAthleteIds: ['athlete-comprador'] })).toEqual([])
  })
})

describe('summarizeBuyerPending', () => {
  const order = (overrides = {}) => ({
    amount: 75000,
    currency: 'ARS',
    manual_payment_channel: 'cash_pitbull',
    payment_proof_path: null,
    tickets: [
      { status: 'pendiente_pago', is_primary_credential: true },
      { status: 'pendiente_pago', is_primary_credential: true },
    ],
    ...overrides,
  })

  it('suma entradas y monto, y dice el canal', () => {
    expect(summarizeBuyerPending([order()])).toEqual({ entries: 2, amount: 75000, currency: 'ARS', channel: 'cash' })
  })

  it('cuenta una vez a quien tiene Espectador + ENTRENADOR', () => {
    const coach = order({
      tickets: [
        { status: 'pendiente_pago', is_primary_credential: true },
        { status: 'pendiente_pago', is_primary_credential: false },
      ],
    })
    expect(summarizeBuyerPending([coach]).entries).toBe(1)
  })

  it('canales distintos: mixed; monedas distintas: sin monto', () => {
    const transfer = order({ manual_payment_channel: 'bank_transfer', payment_proof_path: 'x.jpg', currency: 'USD' })
    expect(summarizeBuyerPending([order(), transfer])).toMatchObject({ entries: 4, amount: null, channel: 'mixed' })
  })

  it('nada pendiente: null', () => {
    expect(summarizeBuyerPending([])).toBeNull()
    expect(summarizeBuyerPending(null)).toBeNull()
  })
})

describe('posible duplicada (13/12)', () => {
  const approved = (overrides = {}) =>
    row({
      id: 'o-aprobada',
      reference: 'TORD-APROBADA1',
      status: 'aprobado',
      buyer_athlete_id: 'ath-1',
      created_at: '2026-12-11T18:00:00.000Z',
      tickets: [
        {
          is_primary_credential: true,
          access_activated_at: '2026-12-12T10:00:00.000Z',
          ticket_types: { name: 'PÚBLICO GENERAL 2 DÍAS' },
        },
      ],
      ...overrides,
    })

  it('misma cuenta y mismas entradas: la marca con la aprobada y cuántos entraron', () => {
    const pending = row({ buyer_athlete_id: 'ath-1' })
    expect(findApprovedTwin(pending, [approved()])).toEqual({
      reference: 'TORD-APROBADA1',
      createdAt: '2026-12-11T18:00:00.000Z',
      total: 1,
      entered: 1,
    })
  })

  it('por mail, sin importar mayúsculas, si no hay cuenta', () => {
    const pending = row({ buyer_athlete_id: null, buyer_email: 'Camila@Example.com ' })
    expect(findApprovedTwin(pending, [approved({ buyer_athlete_id: null })])?.reference).toBe(
      'TORD-APROBADA1',
    )
  })

  it('otras entradas u otro comprador: no es duplicada', () => {
    const pending = row({ buyer_athlete_id: 'ath-1' })
    const otherType = approved({
      tickets: [{ is_primary_credential: true, ticket_types: { name: 'ENTRENADOR 2 DÍAS' } }],
    })
    const twoTickets = approved({
      tickets: [
        { is_primary_credential: true, ticket_types: { name: 'PÚBLICO GENERAL 2 DÍAS' } },
        { is_primary_credential: true, ticket_types: { name: 'PÚBLICO GENERAL 2 DÍAS' } },
      ],
    })
    const otherBuyer = approved({ buyer_athlete_id: 'ath-2', buyer_email: 'otra@example.com' })
    expect(findApprovedTwin(pending, [otherType, twoTickets, otherBuyer])).toBeNull()
    expect(findApprovedTwin(pending, [approved({ status: 'cancelado' })])).toBeNull()
  })

  it('la fila las manda al final y deja arriba a quien de verdad espera', () => {
    const duplicate = row({
      id: 'o-dup',
      buyer_athlete_id: 'ath-1',
      payment_proof_uploaded_at: '2026-12-13T12:00:00.000Z',
    })
    const waiting = row({
      id: 'o-real',
      buyer_name: 'Juan Pérez',
      buyer_athlete_id: 'ath-9',
      buyer_email: 'juan@example.com',
      payment_proof_uploaded_at: '2026-12-13T09:00:00.000Z',
    })
    const entries = buildDoorQueue([duplicate, waiting], '', { approvedRows: [approved()] })
    expect(entries.map((entry) => entry.id)).toEqual(['o-real', 'o-dup'])
    expect(entries[1].duplicateOf?.reference).toBe('TORD-APROBADA1')
    expect(entries[0].duplicateOf).toBeUndefined()
  })
})
