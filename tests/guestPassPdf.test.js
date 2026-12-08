import { describe, expect, it } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'
import { guestPassPdfItem } from '../src/lib/guestPassPdf.js'

/**
 * PDF de una cortesía: la hoja tiene que decir lo mismo que la del comprador.
 * Antes, la bajada desde la lista (`/guests/:slug/passes`) no traía el DNI ni
 * las jornadas, y la hoja salía sin documento ni "Día 1 · Día 2".
 */

const EVENT = { slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026', venue: 'Club Ejemplo' }
const DAY_1 = { id: 'day-1', label: 'Día 1', date: '2026-12-12', day_index: 1 }
const DAY_2 = { id: 'day-2', label: 'Día 2', date: '2026-12-13', day_index: 2 }

function guestOrderRow(ticketOverrides = {}) {
  return {
    id: 'order-1',
    status: 'aprobado',
    courtesy_label: 'Familia',
    tickets: [
      {
        id: 'ticket-1',
        ticket_code: 'TCK-00000042',
        gate_code: 'K4M-7QP',
        qr_token: 'tok-1',
        attendee_name: 'Ana Pérez',
        attendee_dni: '30111222',
        status: 'pagada',
        credential_label: 'Público general 2 días',
        credential_scopes: ['gate_tickets'],
        is_primary_credential: true,
        qr_validity_mode: 'event_days',
        chosen_event_day_id: null,
        access_activated_at: null,
        check_ins: [],
        ticket_types: {
          name: 'PÚBLICO GENERAL 2 DÍAS',
          ticket_type_days: [{ event_days: DAY_2 }, { event_days: DAY_1 }],
        },
        ...ticketOverrides,
      },
    ],
  }
}

function clientReturning(rows) {
  const calls = []
  const builder = {
    select(columns) {
      calls.push({ select: columns })
      return builder
    },
    eq(column, value) {
      calls.push({ eq: [column, value] })
      return builder
    },
    in(column, value) {
      calls.push({ in: [column, value] })
      return builder
    },
    then(onFulfilled, onRejected) {
      return Promise.resolve({ data: rows, error: null }).then(onFulfilled, onRejected)
    },
  }
  return { calls, from: () => builder }
}

describe('listGuestPasses', () => {
  it('devuelve el DNI y las jornadas del tipo, en orden', async () => {
    const client = clientReturning([guestOrderRow()])
    const repo = createSupabaseTicketRepository(client)

    const [pass] = await repo.listGuestPasses('event-1', ['order-1'])

    expect(pass).toMatchObject({
      orderId: 'order-1',
      attendeeName: 'Ana Pérez',
      attendeeDni: '30111222',
      gateCode: 'K4M-7QP',
      qrToken: 'tok-1',
      ticketTypeName: 'PÚBLICO GENERAL 2 DÍAS',
      validityMode: 'event_days',
      label: 'Familia',
    })
    expect(pass.accessDays.map((day) => day.date)).toEqual(['2026-12-12', '2026-12-13'])
  })

  it('con jornada elegida, sólo esa', async () => {
    const client = clientReturning([guestOrderRow({ chosen_event_day_id: 'day-2' })])
    const repo = createSupabaseTicketRepository(client)

    const [pass] = await repo.listGuestPasses('event-1', ['order-1'])

    expect(pass.accessDays).toEqual([{ label: 'Día 2', date: '2026-12-13', dayIndex: 2 }])
  })

  it('un QR ya usado no se vuelve a entregar', async () => {
    const client = clientReturning([guestOrderRow({ check_ins: [{ id: 'ci-1' }] })])
    const repo = createSupabaseTicketRepository(client)

    expect(await repo.listGuestPasses('event-1', ['order-1'])).toEqual([])
  })
})

describe('guestPassPdfItem', () => {
  const pass = {
    orderId: 'order-1',
    ticketId: 'ticket-1',
    attendeeName: 'Bruno Díaz',
    attendeeDni: '30111333',
    ticketCode: 'TCK-00000042',
    gateCode: 'K4M-7QP',
    qrToken: 'tok-1',
    ticketTypeName: 'PÚBLICO GENERAL 2 DÍAS',
    validityMode: 'event_days',
    accessDays: [
      { label: 'Día 1', date: '2026-12-12', dayIndex: 1 },
      { label: 'Día 2', date: '2026-12-13', dayIndex: 2 },
    ],
  }

  it('imprime el DNI enmascarado, nunca el completo', () => {
    const item = guestPassPdfItem(pass, EVENT, 'es')
    expect(item.props.holderDocument).toBe('••••1333')
    expect(JSON.stringify(item.props)).not.toContain('30111333')
  })

  it('un pase de 2 días lista las dos jornadas', () => {
    const { dayLabel } = guestPassPdfItem(pass, EVENT, 'es').props
    expect(dayLabel).toContain('Día 1')
    expect(dayLabel).toContain('Día 2')
    expect(dayLabel).not.toMatch(/ o /)
  })

  it('un pase de 1 día a elección las ofrece como alternativa', () => {
    const { dayLabel } = guestPassPdfItem({ ...pass, validityMode: 'first_entry_day' }, EVENT, 'es').props
    expect(dayLabel).toMatch(/Día\s1.* o Día\s2/)
  })

  it('sin jornadas (pase viejo o recién emitido) no inventa ninguna', () => {
    const { accessDays: _omit, ...bare } = pass
    expect(guestPassPdfItem(bare, EVENT, 'es').props.dayLabel).toBe('')
  })

  it('cada jornada de un pase de varios días va en su renglón; uno a elección, no', () => {
    expect(guestPassPdfItem(pass, EVENT, 'es').props.dayLines).toHaveLength(2)
    expect(
      guestPassPdfItem({ ...pass, validityMode: 'first_entry_day' }, EVENT, 'es').props.dayLines,
    ).toEqual([])
  })

  it('la fecha sale de las jornadas, con año', () => {
    expect(guestPassPdfItem(pass, EVENT, 'es').props.date).toBe('Sáb 12 y dom 13 dic 2026')
  })

  it('el rótulo de la cortesía va en el sello y el acceso dice el tipo, sin repetirlo', () => {
    const props = guestPassPdfItem(
      { ...pass, label: 'Invitado especial', credentialLabel: 'Invitado especial' },
      EVENT,
      'es',
    ).props
    expect(props.seal).toBe('Invitado especial')
    expect(props.accessTitle).not.toMatch(/invitado/i)
    expect(props.accessTitle).toMatch(/2 d[ií]as/i)
  })

  it('sin rótulo no hay sello: queda "Entrada oficial"', () => {
    expect(guestPassPdfItem(pass, EVENT, 'es').props.seal).toBe('')
  })

  it('el QR lleva el token y el evento, como la entrada en pantalla', () => {
    const item = guestPassPdfItem(pass, EVENT, 'es')
    expect(item.qrText).toContain('credencial=tok-1')
    expect(item.qrText).toContain('evento=pitbull-classic-2026')
  })
})

describe('formatEventDateRange', () => {
  it('dos jornadas del mismo mes, con año', async () => {
    const { formatEventDateRange } = await import('../src/lib/ticketPdf.js')
    expect(formatEventDateRange(['2026-12-13', '2026-12-12'])).toBe('Sáb 12 y dom 13 dic 2026')
    expect(formatEventDateRange(['2026-12-12'])).toBe('Sáb 12 dic 2026')
    expect(formatEventDateRange(['2026-12-12', '2026-12-13', '2026-12-14'])).toBe('12 al 14 dic 2026')
    expect(formatEventDateRange(['2026-12-31', '2027-01-01'])).toBe('Jue 31 dic 2026 y vie 1 ene 2027')
    expect(formatEventDateRange(['no-es-fecha'])).toBe('')
  })
})
