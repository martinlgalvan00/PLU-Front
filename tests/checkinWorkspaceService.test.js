import { describe, expect, it, vi } from 'vitest'
import {
  applyServerAdmissions,
  buildCheckinRows,
  checkinRowDoorLabel,
  checkinRowDoorState,
  filterCheckinRows,
  formatCheckinRowDay,
  mapAllowlistToCheckinSources,
  summarizeCheckinRows,
  summarizeTicketControl,
} from '../src/services/checkinWorkspaceService.js'

const athletes = [
  { id: 'ath-1', fullName: 'Martina Rivas', documentId: '40111222' },
  { id: 'ath-2', fullName: 'Nicolás Aguirre', documentId: '36888999' },
]

const registrations = [
  { id: 'reg-1', athleteId: 'ath-1', eventSlug: 'pitbull-2026', status: 'confirmada' },
  { id: 'reg-2', athleteId: 'ath-2', eventSlug: 'otro-2026', status: 'confirmada' },
]

const eventDays = [
  { dayIndex: 0, label: 'Día 1' },
  { dayIndex: 1, label: 'Día 2' },
]

const ticketTypes = [
  { id: 'both-type', dayIndexes: [0, 1] },
  { id: 'day1-type', dayIndexes: [0] },
  { id: 'day2-type', dayIndexes: [1] },
]

const tickets = [
  {
    id: 'tkt-1',
    eventSlug: 'pitbull-2026',
    attendeeName: 'Ana',
    attendeeDni: '1',
    ticketTypeId: 'both-type',
    status: 'pagada',
  },
  {
    id: 'tkt-1b',
    eventSlug: 'pitbull-2026',
    attendeeName: 'Bruno',
    attendeeDni: '4',
    ticketTypeId: 'day1-type',
    status: 'pagada',
  },
  {
    id: 'tkt-2',
    eventSlug: 'otro-2026',
    attendeeName: 'Luis',
    attendeeDni: '2',
    ticketTypeId: 'day2-type',
    status: 'pagada',
  },
  {
    id: 'tkt-legacy',
    attendeeName: 'Sin evento',
    attendeeDni: '3',
    ticketTypeId: 'day1-type',
    status: 'pagada',
  },
]

describe('checkinWorkspaceService', () => {
  it('la fila de una entrada conserva su modo de uso y su clave de jornada', () => {
    const rows = buildCheckinRows({
      athletes: [],
      memberships: [],
      registrations: [],
      tickets: [
        {
          id: 'tk-2d',
          eventSlug: 'pitbull-2026',
          ticketCode: 'TCK-2D',
          attendeeName: 'Dos Días',
          status: 'pagada',
          accessUsageMode: 'once_per_event_day',
          accessWindowKey: 'event_day:2026-12-12',
        },
      ],
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })
    // Sin esto la cola y la marca local la tomaban como `once_total`.
    expect(rows[0]).toMatchObject({
      accessUsageMode: 'once_per_event_day',
      accessWindowKey: 'event_day:2026-12-12',
    })
  })

  it('no cuenta como listo al competidor que debe afiliación', () => {
    const rows = buildCheckinRows({
      athletes,
      memberships: [],
      registrations: [
        {
          id: 'reg-1',
          athleteId: 'ath-1',
          eventSlug: 'pitbull-2026',
          status: 'confirmada',
          requiresMembership: true,
        },
      ],
      tickets: [],
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })

    expect(rows[0].status).toBe('needs_membership')
    expect(summarizeCheckinRows(rows, eventDays).ready).toBe(0)
    expect(summarizeCheckinRows(rows, eventDays).pending).toBe(1)
  })

  it('cuenta como listo al mismo competidor cuando la afiliación está vigente', () => {
    const rows = buildCheckinRows({
      athletes,
      memberships: [
        { athleteId: 'ath-1', status: 'activa', expirationDate: '2099-01-01' },
      ],
      registrations: [
        {
          id: 'reg-1',
          athleteId: 'ath-1',
          eventSlug: 'pitbull-2026',
          status: 'confirmada',
          requiresMembership: true,
        },
      ],
      tickets: [],
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })

    expect(rows[0].status).toBe('pagada')
    expect(summarizeCheckinRows(rows, eventDays).ready).toBe(1)
  })

  it('limita atletas y entradas al evento asignado', () => {
    const rows = buildCheckinRows({
      athletes,
      registrations,
      tickets,
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })

    expect(rows).toHaveLength(3)
    expect(rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(['Martina Rivas', 'Ana', 'Bruno']),
    )
    expect(rows.map((row) => row.name)).not.toContain('Sin evento')
  })

  it('la fila de una entrada lleva la credencial concreta', () => {
    const rows = buildCheckinRows({
      athletes: [],
      registrations: [],
      tickets: [
        {
          id: 'tkt-coach-a',
          eventSlug: 'pitbull-2026',
          attendeeName: 'Nora Coach',
          attendeeDni: '41333444',
          ticketTypeId: 'both-type',
          ticketTypeName: 'Entrenadores',
          credentialLabel: 'ENTRENADOR',
          status: 'pagada',
        },
      ],
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })

    expect(rows[0].credentialLabel).toBe('ENTRENADOR')
    expect(filterCheckinRows(rows, { query: 'entrenador' })).toHaveLength(1)
    expect(filterCheckinRows(rows, { type: 'coach' })).toHaveLength(1)
    expect(filterCheckinRows(rows, { credential: 'ENTRENADOR' })).toHaveLength(1)
    expect(filterCheckinRows(rows, { credential: 'VIP' })).toHaveLength(0)
  })

  it('busca por código de entrada y por DNI escrito con puntos', () => {
    const rows = buildCheckinRows({
      athletes,
      registrations,
      tickets: [
        {
          id: 'tkt-code',
          eventSlug: 'pitbull-2026',
          attendeeName: 'Sofía López',
          attendeeDni: '39111444',
          ticketCode: 'PLU-D1-001',
          ticketTypeId: 'day1-type',
          status: 'pagada',
        },
      ],
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })

    expect(filterCheckinRows(rows, { query: 'plu-d1-001' }).map((row) => row.name)).toEqual([
      'Sofía López',
    ])
    expect(filterCheckinRows(rows, { query: '39.111.444' }).map((row) => row.name)).toEqual([
      'Sofía López',
    ])
    expect(filterCheckinRows(rows, { query: '40.111.222' }).map((row) => row.name)).toEqual([
      'Martina Rivas',
    ])
  })

  it('arma atletas y entradas desde la allowlist de puerta', () => {
    const sources = mapAllowlistToCheckinSources(
      {
        tickets: [
          {
            qrToken: 'qr-1',
            ticketCode: 'T-1',
            attendeeName: 'Nora Coach',
            attendeeDni: '41333444',
            ticketTypeName: 'Entrenadores',
            ticketTypeDescription: 'Acceso de coach durante la jornada.',
            credentialLabel: 'ENTRENADOR',
            validFrom: '2026-08-15T03:00:00.000Z',
            validUntil: '2026-08-16T03:00:00.000Z',
            status: 'pagada',
          },
        ],
        registrations: [
          {
            registrationId: 'reg-9',
            athleteName: 'Martina Rivas',
            athleteDocument: '40111222',
            category: 'Raw',
            division: 'Open',
            status: 'confirmada',
          },
        ],
      },
      'pitbull-2026',
    )
    const rows = buildCheckinRows({ ...sources, eventSlug: 'pitbull-2026', ticketTypes })
    expect(rows.map((row) => row.name)).toEqual(
      expect.arrayContaining(['Martina Rivas', 'Nora Coach']),
    )
    const ticketRow = rows.find((row) => row.name === 'Nora Coach')
    expect(ticketRow).toMatchObject({
      ticketTypeDescription: 'Acceso de coach durante la jornada.',
      validFrom: '2026-08-15T03:00:00.000Z',
      validUntil: '2026-08-16T03:00:00.000Z',
    })
  })

  it('el ingreso de otro día no marca al competidor como ya ingresado', () => {
    const sources = mapAllowlistToCheckinSources(
      {
        registrations: [
          {
            registrationId: 'reg-9',
            athleteName: 'Martina Rivas',
            status: 'confirmada',
            checkedInAt: '2026-08-15T15:00:00.000Z',
            accessWindowKey: 'event_day:2026-08-15',
          },
        ],
      },
      'pitbull-2026',
    )
    const [row] = buildCheckinRows({ ...sources, eventSlug: 'pitbull-2026', ticketTypes })
    expect(row.checkedInAt).toBeNull()
    expect(row.status).toBe('pagada')
  })

  it('resuelve el día de acceso de cada ticket vía su tipo de entrada', () => {
    const rows = buildCheckinRows({
      athletes,
      registrations,
      tickets,
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })

    // Martina (inscripción de atleta) cubre todo el evento; Ana (pase ambos
    // días) matchea los dos días; Bruno (pase día 1) solo matchea el día 0.
    expect(filterCheckinRows(rows, { day: 0 })).toHaveLength(3)
    expect(filterCheckinRows(rows, { day: 1 })).toHaveLength(2)
    expect(filterCheckinRows(rows, { day: 1 }).map((row) => row.name)).not.toContain('Bruno')
  })

  it('resume personas listas, ingresadas y pendientes por día', () => {
    const rows = [
      { type: 'atleta', dayIndexes: 'all', status: 'pagada' },
      { type: 'espectador', dayIndexes: [0, 1], status: 'usada' },
      { type: 'atleta', dayIndexes: 'all', status: 'pendiente_pago' },
    ]
    const summary = summarizeCheckinRows(rows, eventDays)

    expect(summary).toMatchObject({
      total: 3,
      ready: 1,
      done: 1,
      pending: 1,
      athletes: 2,
      spectators: 1,
      byDay: { 0: 3, 1: 3 },
    })
  })

  it('clasifica una entrada vencida como sin habilitar, no como lista', () => {
    const rows = [
      {
        type: 'espectador',
        dayIndexes: [0],
        status: 'pagada',
        validFrom: '2000-01-01T03:00:00.000Z',
        validUntil: '2000-01-02T03:00:00.000Z',
      },
    ]

    expect(summarizeCheckinRows(rows, eventDays)).toMatchObject({ ready: 0, pending: 1 })
    expect(filterCheckinRows(rows, { status: 'ready' })).toHaveLength(0)
    expect(filterCheckinRows(rows, { status: 'pending' })).toHaveLength(1)
    expect(filterCheckinRows(rows, { status: 'blocked' })).toHaveLength(1)
  })

  it('separa las entradas que seguridad tiene que controlar', () => {
    const rows = [
      { type: 'espectador', status: 'pagada' },
      { type: 'espectador', status: 'usada' },
      { type: 'espectador', status: 'pendiente_pago' },
      {
        type: 'espectador',
        status: 'pagada',
        validFrom: '2000-01-01T03:00:00.000Z',
        validUntil: '2000-01-02T03:00:00.000Z',
      },
      { type: 'atleta', status: 'pendiente_pago' },
    ]

    expect(summarizeTicketControl(rows)).toEqual({
      total: 4,
      ready: 1,
      inside: 1,
      unpaid: 1,
      cancelled: 0,
      blocked: 1,
    })
    expect(filterCheckinRows(rows, { status: 'unpaid' }).map((row) => row.type)).toEqual([
      'espectador',
      'atleta',
    ])
  })
})

describe('formatCheckinRowDay', () => {
  const t = (key) =>
    ({
      'admin.checkin.bothDays': 'Ambos',
    })[key] ?? key

  it('el competidor entra los dos días y la grilla queda como dato de levantamiento', () => {
    expect(formatCheckinRowDay({ type: 'atleta', dayIndexes: 'all' }, eventDays, t)).toBe('Ambos')
    expect(
      formatCheckinRowDay(
        {
          type: 'atleta',
          dayIndexes: 'all',
          schedule: { dayIndex: 0, sessionName: 'Tanda A' },
        },
        eventDays,
        t,
      ),
    ).toBe('Ambos · Día 1 · Tanda A')
    expect(formatCheckinRowDay({ type: 'espectador', dayIndexes: [0, 1] }, eventDays, t)).toBe(
      'Día 1 · Día 2',
    )
  })
})

describe('applyServerAdmissions', () => {
  it('marca en la lista a quien otro puesto ya acreditó', () => {
    const rows = buildCheckinRows({
      athletes,
      registrations,
      tickets: [
        ...tickets,
        {
          id: 'tkt-ana',
          eventSlug: 'pitbull-2026',
          attendeeName: 'Ana Puerta',
          attendeeDni: '9',
          qrToken: 'qr-ana',
          ticketTypeId: 'day1-type',
          status: 'pagada',
        },
      ],
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })
    const next = applyServerAdmissions(rows, {
      registrations: [{ id: 'reg-1', checkedInAt: '2026-10-30T18:00:00.000Z' }],
      tickets: [{ qrToken: 'qr-ana', checkedInAt: '2026-10-30T18:01:00.000Z' }],
    })

    expect(next.find((row) => row.registrationId === 'reg-1')).toMatchObject({
      status: 'usada',
      checkedInAt: '2026-10-30T18:00:00.000Z',
    })
    expect(next.find((row) => row.qrToken === 'qr-ana')).toMatchObject({
      status: 'usada',
      checkedInAt: '2026-10-30T18:01:00.000Z',
    })
    expect(next.find((row) => row.name === 'Bruno')?.status).not.toBe('usada')
  })

  it('no toma la marca local de un teléfono sin señal ni reabre un ingreso', () => {
    const rows = buildCheckinRows({
      athletes,
      registrations: [
        ...registrations,
        {
          id: 'reg-dentro',
          athleteId: 'ath-1',
          eventSlug: 'pitbull-2026',
          status: 'confirmada',
          checkedInAt: '2026-10-30T12:00:00.000Z',
        },
      ],
      tickets,
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })
    const next = applyServerAdmissions(rows, {
      registrations: [
        { id: 'reg-1', checkedInAt: 'offline' },
        { id: 'reg-dentro', checkedInAt: null },
      ],
      tickets: [],
    })

    expect(next.find((row) => row.registrationId === 'reg-1')?.status).not.toBe('usada')
    expect(next.find((row) => row.registrationId === 'reg-dentro')?.status).toBe('usada')
  })

  it('la víspera, las pagas de mañana ya dicen "Habilitado" (con la fecha), no "sin habilitar"', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-11T15:00:00-03:00'))
    try {
      const window = { validFrom: '2026-12-12T03:00:00Z', validUntil: '2026-12-14T03:00:00Z' }
      const rows = [
        { type: 'espectador', status: 'pagada', ...window },
        { type: 'espectador', status: 'pagada', validFrom: '2026-12-13T03:00:00Z', validUntil: '2026-12-14T03:00:00Z' },
        { type: 'espectador', status: 'cancelada', ...window },
        { type: 'espectador', status: 'pendiente_pago', ...window },
        // Vencida: sigue siendo "sin habilitar".
        { type: 'espectador', status: 'pagada', validFrom: '2026-12-08T03:00:00Z', validUntil: '2026-12-09T03:00:00Z' },
      ]
      expect(rows.map((row) => checkinRowDoorState(row))).toEqual([
        'ready',
        'ready',
        'cancelled',
        'unpaid',
        'blocked',
      ])
      const t = (key, params) => (params ? `${key} ${params.date}` : key)
      expect(checkinRowDoorLabel(rows[0], t)).toBe('admin.checkinApp.rowState.readyFrom sáb 12/12')
      expect(checkinRowDoorLabel(rows[1], t)).toBe('admin.checkinApp.rowState.readyFrom dom 13/12')
      expect(checkinRowDoorLabel(rows[0], t, { locale: 'en' })).toBe('admin.checkinApp.rowState.readyFrom Sat 12/12')
      expect(checkinRowDoorLabel(rows[2], t)).toBe('admin.checkinApp.rowState.cancelled')
      expect(summarizeCheckinRows(rows, [])).toMatchObject({ ready: 2, cancelled: 1, pending: 2 })
      expect(filterCheckinRows(rows, { status: 'ready' })).toHaveLength(2)
      expect(filterCheckinRows(rows, { status: 'pending' })).toHaveLength(2)
      expect(summarizeTicketControl(rows)).toMatchObject({ ready: 2, cancelled: 1, unpaid: 1, blocked: 1 })
      // El sábado la de dos días dice "Habilitado" a secas; la del domingo, con su fecha.
      vi.setSystemTime(new Date('2026-12-12T09:00:00-03:00'))
      expect(checkinRowDoorLabel(rows[0], t)).toBe('admin.checkinApp.rowState.ready')
      expect(checkinRowDoorLabel(rows[1], t)).toBe('admin.checkinApp.rowState.readyFrom dom 13/12')
    } finally {
      vi.useRealTimers()
    }
  })
})
