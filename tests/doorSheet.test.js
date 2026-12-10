import { describe, expect, it } from 'vitest'
import {
  assembleDoorSheet,
  loadDoorSheet,
  registrationPaperRef,
} from '../server/modules/events/doorSheet.js'
import { parsePaperRef } from '../server/modules/checkin/paperDigitization.js'

const REGISTRATION_ID = '1a2b3c4d-0000-4000-8000-000000000001'

describe('registrationPaperRef', () => {
  it('arma la misma referencia que acepta la digitalización en papel', () => {
    const ref = registrationPaperRef(REGISTRATION_ID)
    expect(ref).toBe('INS-1A2B3C4D')
    expect(parsePaperRef(ref)).toMatchObject({ kind: 'registration', prefix: '1a2b3c4d' })
    expect(registrationPaperRef(null)).toBe('')
  })
})

describe('assembleDoorSheet', () => {
  const roster = [
    {
      registrationId: REGISTRATION_ID,
      athleteId: 'a1',
      fullName: 'Martina Gómez',
      documentId: '04111222',
      status: 'confirmada',
      day: { index: 0, label: 'Día 1', date: '2026-12-12' },
    },
  ]
  const tickets = [
    {
      id: 't1',
      ticket_code: 'TCK-00012',
      gate_code: 'ABC-DEF',
      attendee_name: 'Álvaro Ruiz',
      attendee_dni: '30111222',
      status: 'pagada',
      ticket_type_id: 'one',
      access_activated_at: '2026-12-12T15:00:00Z',
    },
    {
      id: 't2',
      ticket_code: 'TCK-00013',
      gate_code: 'GHJ-KMN',
      attendee_name: null,
      attendee_dni: null,
      status: 'pendiente_pago',
      ticket_type_id: 'sat',
      order_id: 'o1',
    },
    {
      id: 't3',
      ticket_code: 'TCK-00014',
      attendee_name: '',
      status: 'pagada',
      ticket_type_id: 'all',
      credential_label: 'Cortesía',
    },
  ]
  const ticketTypes = [
    { id: 'one', name: 'Pase 1 día', qr_validity_mode: 'first_entry_day' },
    { id: 'sat', name: 'Sábado', qr_validity_mode: 'event_days' },
    { id: 'all', name: '', qr_validity_mode: 'event_days' },
  ]

  it('une competidores y entradas, ordenados por nombre tal como figura y sin nombre al final', () => {
    const rows = assembleDoorSheet({
      roster,
      tickets,
      ticketTypes,
      ticketTypeDays: [{ ticket_type_id: 'sat', event_day_id: 'd1' }],
      buyerNames: new Map([['o1', 'Zoe Paz']]),
    })
    expect(rows.map((row) => row.name)).toEqual(['Álvaro Ruiz', 'Martina Gómez', 'Zoe Paz', ''])
    const byRef = Object.fromEntries(rows.map((row) => [row.ref, row]))
    expect(byRef['INS-1A2B3C4D']).toMatchObject({
      kind: 'registration',
      documentId: '04111222',
      access: { mode: 'all' },
      competesDay: { label: 'Día 1' },
      ticketCode: '',
    })
    expect(byRef['TCK-00012']).toMatchObject({
      kind: 'ticket',
      typeName: 'Pase 1 día',
      gateCode: 'ABC-DEF',
      ticketCode: 'TCK-00012',
      access: { mode: 'one_day', lockedAt: '2026-12-12T15:00:00Z' },
    })
    expect(byRef['TCK-00013']).toMatchObject({
      name: 'Zoe Paz',
      status: 'pendiente_pago',
      access: { mode: 'days', dayIds: ['d1'] },
    })
    expect(byRef['TCK-00014']).toMatchObject({ typeName: 'Cortesía', access: { mode: 'all' } })
  })

  it('suma los ingresos de puerta de cada uno, en orden, y deja afuera la entrada en calor', () => {
    const rows = assembleDoorSheet({
      roster,
      tickets: tickets.slice(0, 1),
      ticketTypes,
      checkIns: [
        { ticket_id: 't1', scanned_at: '2026-12-13T13:00:00Z', gate: 'Puerta 2', access_window_key: 'k2' },
        { ticket_id: 't1', scanned_at: '2026-12-12T13:00:00Z', gate: 'Puerta 1', access_window_key: 'k1' },
        {
          registration_id: REGISTRATION_ID,
          scanned_at: '2026-12-12T11:00:00Z',
          gate: 'Calentamiento',
          access_window_key: 'warmup:2026-12-12',
        },
        { registration_id: REGISTRATION_ID, scanned_at: '2026-12-12T10:00:00Z', gate: 'Puerta 1' },
      ],
      athleteGateCodes: [{ athlete_id: 'a1', gate_code: 'PQR-STU' }],
    })
    const byRef = Object.fromEntries(rows.map((row) => [row.ref, row]))
    expect(byRef['TCK-00012'].checkIns).toEqual([
      { at: '2026-12-12T13:00:00Z', gate: 'Puerta 1' },
      { at: '2026-12-13T13:00:00Z', gate: 'Puerta 2' },
    ])
    expect(byRef['INS-1A2B3C4D'].checkIns).toEqual([{ at: '2026-12-12T10:00:00Z', gate: 'Puerta 1' }])
    expect(byRef['INS-1A2B3C4D'].gateCode).toBe('PQR-STU')
  })
})

/** Supabase mínimo: cada tabla responde sus filas; las ausentes fallan como PostgREST. */
function fakeClient(tables, { missing = [] } = {}) {
  const calls = []
  return {
    calls,
    from(table) {
      const state = { table, filters: [] }
      const resolve = () => {
        calls.push(state)
        if (missing.includes(table)) {
          return Promise.resolve({ data: null, error: { code: '42P01', message: 'relation does not exist' } })
        }
        let rows = tables[table] ?? []
        const inFilter = state.filters.find(([kind]) => kind === 'in')
        if (inFilter) rows = rows.filter((row) => inFilter[2].includes(row[inFilter[1]]))
        for (const [kind, column, value] of state.filters) {
          if (kind === 'eq' && rows.some((row) => column in row)) rows = rows.filter((row) => row[column] === value)
          if (kind === 'neq') rows = rows.filter((row) => row[column] !== value)
        }
        if (state.range) rows = rows.slice(state.range[0], state.range[1] + 1)
        return Promise.resolve({ data: rows, error: null })
      }
      const builder = {
        select: () => builder,
        eq(column, value) {
          state.filters.push(['eq', column, value])
          return builder
        },
        neq(column, value) {
          state.filters.push(['neq', column, value])
          return builder
        },
        order: () => builder,
        in(column, values) {
          state.filters.push(['in', column, values])
          return resolve()
        },
        range(from, to) {
          state.range = [from, to]
          return resolve()
        },
        maybeSingle: () => resolve().then((result) => ({ ...result, data: result.data?.[0] ?? null })),
        then: (onFulfilled, onRejected) => resolve().then(onFulfilled, onRejected),
      }
      return builder
    },
  }
}

describe('loadDoorSheet', () => {
  const tables = {
    events: [{ id: 'e1', slug: 'pitbull', title: 'Pitbull Classic', starts_at: '2026-12-12T12:00:00Z' }],
    event_registrations: [
      { id: REGISTRATION_ID, athlete_id: 'a1', status: 'confirmada', event_id: 'e1' },
      { id: '9f9f9f9f-0000-4000-8000-000000000002', athlete_id: 'a2', status: 'cancelada', event_id: 'e1' },
    ],
    event_days: [{ id: 'd1', day_index: 0, label: 'Sábado', date: '2026-12-12', event_id: 'e1' }],
    event_sessions: [],
    athletes: [
      { id: 'a1', full_name: 'Martina Gómez', document_id: '04111222' },
      { id: 'a2', full_name: 'Cancelado', document_id: '1' },
    ],
    tickets: [
      { id: 't1', ticket_code: 'TCK-1', attendee_name: 'Ana', status: 'pagada', ticket_type_id: 'tt', event_id: 'e1' },
      { id: 't2', ticket_code: 'TCK-2', attendee_name: 'Anulada', status: 'cancelada', ticket_type_id: 'tt', event_id: 'e1' },
    ],
    ticket_types: [{ id: 'tt', name: 'General', qr_validity_mode: 'event_days', event_id: 'e1' }],
    ticket_type_days: [{ ticket_type_id: 'tt', event_day_id: 'd1' }],
    check_ins: [{ ticket_id: 't1', scanned_at: '2026-12-12T13:00:00Z', gate: 'Puerta 1', event_id: 'e1' }],
    athlete_gate_codes: [{ athlete_id: 'a1', gate_code: 'ABC-DEF' }],
  }

  it('lee todo en lote, sin cancelados, con días y conteos para la auditoría', async () => {
    const client = fakeClient(tables)
    const result = await loadDoorSheet(client, 'pitbull')
    expect(result.eventId).toBe('e1')
    expect(result.days).toEqual([{ id: 'd1', index: 0, label: 'Sábado', date: '2026-12-12' }])
    expect(result.counts).toEqual({ registrations: 1, tickets: 1 })
    expect(result.rows.map((row) => [row.name, row.ref, row.gateCode])).toEqual([
      ['Ana', 'TCK-1', ''],
      ['Martina Gómez', 'INS-1A2B3C4D', 'ABC-DEF'],
    ])
    expect(result.rows[0].access).toEqual({ mode: 'days', dayIds: ['d1'] })
    expect(result.rows[0].checkIns).toEqual([{ at: '2026-12-12T13:00:00Z', gate: 'Puerta 1' }])
  })

  it('sin la tabla de códigos de puerta de atletas sale igual, sin ese dato', async () => {
    const client = fakeClient(tables, { missing: ['athlete_gate_codes'] })
    const result = await loadDoorSheet(client, 'pitbull')
    expect(result.rows.find((row) => row.kind === 'registration').gateCode).toBe('')
  })
})
