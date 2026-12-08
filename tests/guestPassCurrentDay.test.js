import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'
import { guestStatus } from '../src/services/guestListService.js'

/**
 * Cortesía de 2 días (12 y 13/12): el primer ingreso no la agota. La puerta
 * consume una llave por jornada (`check_ins.access_window_key =
 * event_day:<día AR>`, ver `resolve_ticket_type_access_window`), así que un
 * ingreso del sábado no la invalida para el domingo. Antes el panel descartaba
 * la entrada ante CUALQUIER ingreso: el domingo no había forma de volver a
 * bajar el PDF de quien ya había entrado el sábado.
 */

const DAY_1 = { id: 'day-1', label: 'Día 1', date: '2026-12-12', day_index: 1 }
const DAY_2 = { id: 'day-2', label: 'Día 2', date: '2026-12-13', day_index: 2 }

// 10:00 del sábado 12 en Argentina (UTC−3).
const SATURDAY_ENTRY = {
  id: 'ci-1',
  scanned_at: '2026-12-12T13:00:00.000Z',
  gate: 'Puerta principal',
  access_window_key: 'event_day:2026-12-12',
}
// Sábado 21:00 AR (00:00Z del 13): sigue siendo la jornada del sábado.
const SATURDAY_NIGHT = new Date('2026-12-13T00:00:00.000Z')
// Domingo 09:00 AR.
const SUNDAY_MORNING = new Date('2026-12-13T12:00:00.000Z')

function guestTicket(overrides = {}) {
  return {
    id: 'ticket-1',
    ticket_code: 'TCK-00000042',
    gate_code: 'K4M-7QP',
    qr_token: 'tok-1',
    attendee_name: 'Ana Pérez',
    attendee_dni: '30111222',
    status: 'pagada',
    credential_label: 'Invitado especial',
    credential_scopes: ['gate_tickets'],
    is_primary_credential: true,
    qr_validity_mode: 'event_days',
    chosen_event_day_id: null,
    access_activated_at: null,
    check_ins: [],
    ticket_types: {
      name: 'PÚBLICO GENERAL 2 DÍAS',
      ticket_type_days: [{ event_days: DAY_1 }, { event_days: DAY_2 }],
    },
    ...overrides,
  }
}

function guestOrderRow(ticketOverrides = {}) {
  return {
    id: 'order-1',
    buyer_name: 'Ana Pérez',
    buyer_email: null,
    status: 'aprobado',
    reference: 'PLU-1',
    courtesy_label: 'Invitado especial',
    created_at: '2026-12-01T12:00:00.000Z',
    cancelled_at: null,
    cancellation_reason: null,
    tickets: [guestTicket(ticketOverrides)],
  }
}

function clientReturning(rows) {
  const calls = []
  const builder = {
    select(columns) {
      calls.push({ select: columns })
      return builder
    },
    eq: () => builder,
    in: () => builder,
    order: () => builder,
    limit: () => builder,
    then(onFulfilled, onRejected) {
      return Promise.resolve({ data: rows, error: null }).then(onFulfilled, onRejected)
    },
  }
  return { calls, from: () => builder }
}

async function passesAt(now, ticketOverrides) {
  vi.setSystemTime(now)
  const client = clientReturning([guestOrderRow(ticketOverrides)])
  const passes = await createSupabaseTicketRepository(client).listGuestPasses('event-1', ['order-1'])
  return { passes, client }
}

async function guestAt(now, ticketOverrides) {
  vi.setSystemTime(now)
  const client = clientReturning([guestOrderRow(ticketOverrides)])
  const [guest] = await createSupabaseTicketRepository(client).listGuestOrders('event-1')
  return guest
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('listGuestPasses: el ingreso cuenta sólo para su jornada', () => {
  it('lee la llave de la jornada de cada ingreso', async () => {
    const { client } = await passesAt(SUNDAY_MORNING, {})
    expect(client.calls[0].select).toMatch(/check_ins\([^)]*access_window_key/)
  })

  it('el domingo vuelve a entregar el QR de quien entró el sábado', async () => {
    const { passes } = await passesAt(SUNDAY_MORNING, { check_ins: [SATURDAY_ENTRY] })
    expect(passes).toHaveLength(1)
    expect(passes[0]).toMatchObject({ orderId: 'order-1', qrToken: 'tok-1', gateCode: 'K4M-7QP' })
  })

  it('el mismo día del ingreso no lo entrega (ya entró hoy), aunque sea de noche', async () => {
    const { passes } = await passesAt(SATURDAY_NIGHT, { check_ins: [SATURDAY_ENTRY] })
    expect(passes).toEqual([])
  })

  it('un ingreso que quemó la entrada entera (`once_total`) la deja usada cualquier día', async () => {
    const { passes } = await passesAt(SUNDAY_MORNING, {
      check_ins: [{ ...SATURDAY_ENTRY, access_window_key: 'once_total' }],
    })
    expect(passes).toEqual([])
  })

  it('un pase de 1 día a elección queda agotado con su primer ingreso, aunque haya sido ayer', async () => {
    const { passes } = await passesAt(SUNDAY_MORNING, {
      qr_validity_mode: 'first_entry_day',
      access_activated_at: SATURDAY_ENTRY.scanned_at,
      check_ins: [SATURDAY_ENTRY],
    })
    expect(passes).toEqual([])
  })
})

describe('listGuestOrders: el panel marca «ingresó» sólo por la jornada vigente', () => {
  it('el domingo, quien entró el sábado vuelve a estar vigente (y se puede bajar su PDF)', async () => {
    const guest = await guestAt(SUNDAY_MORNING, { check_ins: [SATURDAY_ENTRY] })
    expect(guest.checkedInAt).toBeNull()
    expect(guestStatus(guest)).toBe('active')
  })

  it('el sábado figura como ingresado, con la hora y la puerta de ese ingreso', async () => {
    const guest = await guestAt(SATURDAY_NIGHT, { check_ins: [SATURDAY_ENTRY] })
    expect(guest).toMatchObject({
      checkedInAt: SATURDAY_ENTRY.scanned_at,
      checkedInGate: SATURDAY_ENTRY.gate,
    })
    expect(guestStatus(guest)).toBe('checked_in')
  })
})
