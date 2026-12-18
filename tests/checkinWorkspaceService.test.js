import { describe, expect, it } from 'vitest'
import {
  applyServerAdmissions,
  buildCheckinRows,
  checkinRowDoorLabel,
  checkinRowDoorState,
  checkinRowStartsOn,
  filterCheckinRows,
  formatDoorDayShort,
  formatCheckinRowDay,
  mapAllowlistToCheckinSources,
  sortCheckinRows,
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

  it('busca por el mail y el nombre de quien compró (12/12)', () => {
    const rows = buildCheckinRows({
      athletes,
      registrations,
      tickets: [
        {
          id: 'tkt-mail',
          eventSlug: 'pitbull-2026',
          attendeeName: 'Bruno Acompañante',
          attendeeDni: '38111000',
          ticketCode: 'TCK-00009001',
          ticketTypeId: 'day1-type',
          status: 'pagada',
          orderId: 'order-mail',
          order: {
            id: 'order-mail',
            reference: 'TORD-ab12cd34',
            buyerName: 'Carla Compradora',
            buyerEmail: 'Carla.Compra@Example.com',
          },
        },
      ],
      eventSlug: 'pitbull-2026',
      ticketTypes,
    })

    const row = rows.find((item) => item.id === 'tkt-tkt-mail')
    expect(row).toMatchObject({
      orderReference: 'TORD-ab12cd34',
      buyerEmail: 'Carla.Compra@Example.com',
      buyerName: 'Carla Compradora',
    })
    const names = (query) => filterCheckinRows(rows, { query }).map((item) => item.name)
    expect(names('carla.compra@example.com')).toEqual(['Bruno Acompañante'])
    expect(names('carla.compra@')).toEqual(['Bruno Acompañante'])
    expect(names('compradora carla')).toEqual(['Bruno Acompañante'])
  })

  describe('búsqueda en la puerta: encuentra como lo dice la persona', () => {
    const people = [
      { id: 'a', name: 'Jonatan Chiappa', document: '36755171', type: 'espectador', status: 'usada' },
      { id: 'b', name: 'Lucía Núñez González', document: '40.123.456', type: 'atleta', status: 'habilitada' },
      { id: 'c', name: 'Martina Rivas', document: '40111222', type: 'atleta', status: 'habilitada', credentialLabel: 'ENTRENADOR' },
    ]
    const ids = (query) => filterCheckinRows(people, { query }).map((row) => row.id)

    it('sin acentos ni mayúsculas', () => {
      expect(ids('nunez')).toEqual(['b'])
      expect(ids('gonzalez')).toEqual(['b'])
      expect(ids('LUCIA')).toEqual(['b'])
      expect(ids('Núñez')).toEqual(['b'])
    })

    it('las palabras en cualquier orden, y todas tienen que estar', () => {
      expect(ids('chiappa jonatan')).toEqual(['a'])
      expect(ids('  rivas   martina ')).toEqual(['c'])
      expect(ids('nuñez gonzalez')).toEqual(['b'])
      expect(ids('martina chiappa')).toEqual([])
    })

    it('nombre y parte del DNI juntos', () => {
      expect(ids('martina 40111')).toEqual(['c'])
      expect(ids('39 111')).toEqual([])
    })

    it('el DNI sigue andando con puntos o espacios', () => {
      expect(ids('36.755.171')).toEqual(['a'])
      expect(ids('36 755 171')).toEqual(['a'])
      expect(ids('40123456')).toEqual(['b'])
    })

    it('sólo números también busca en el código de entrada y la categoría', () => {
      const coded = [
        { id: 't', name: 'Sofía López', document: '39111444', ticketCode: 'PLU-D1-001', type: 'espectador', status: 'pagada' },
        { id: 'k', name: 'Ana Peso', document: '30999888', meta: 'Raw · -83 kg', type: 'atleta', status: 'habilitada' },
      ]
      expect(filterCheckinRows(coded, { query: '001' }).map((row) => row.id)).toEqual(['t'])
      expect(filterCheckinRows(coded, { query: '83' }).map((row) => row.id)).toEqual(['k'])
    })

    it('la credencial también se busca', () => {
      expect(ids('entrenador')).toEqual(['c'])
    })

    it('un DNI entero no trae a otra persona que comparte los últimos 4', () => {
      // La lista sin señal sólo guarda `···5171`: el guardia no puede comparar
      // el resto, así que un DNI que no está no debe mostrar a otro.
      const offline = [
        { id: 'x', name: 'Otra Persona', document: '···5171', type: 'espectador', status: 'pagada' },
      ]
      expect(filterCheckinRows(offline, { query: '36755171' })).toEqual([])
      expect(filterCheckinRows(offline, { query: '36.755.171' })).toEqual([])
      expect(filterCheckinRows(offline, { query: '36755' })).toEqual([])
      expect(filterCheckinRows(offline, { query: 'tck-05171' })).toEqual([])
      expect(filterCheckinRows(offline, { query: '5171' }).map((row) => row.id)).toEqual(['x'])
    })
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
      upcoming: 0,
      unpaid: 1,
      blocked: 1,
    })
    expect(filterCheckinRows(rows, { status: 'unpaid' }).map((row) => row.type)).toEqual([
      'espectador',
      'atleta',
    ])
  })
})

describe('entradas pagas para otro día', () => {
  // La víspera del torneo: todas las entradas pagas valen desde el día 1.
  const VISPERA = new Date('2999-12-11T20:00:00Z')
  const DIA_1 = new Date('2999-12-12T15:00:00Z')
  const twoDays = {
    id: 'tkt-2d',
    type: 'espectador',
    status: 'pagada',
    dayIndexes: [0, 1],
    validFrom: '2999-12-12T03:00:00.000Z',
    validUntil: '2999-12-14T03:00:00.000Z',
  }
  const dayTwo = {
    id: 'tkt-d2',
    type: 'espectador',
    status: 'pagada',
    dayIndexes: [1],
    validFrom: '2999-12-13T03:00:00.000Z',
    validUntil: '2999-12-14T03:00:00.000Z',
  }
  const t = (key, params = {}) =>
    Object.entries(params).reduce((text, [name, value]) => text.replace(`{{${name}}}`, value), key)

  // Decisión del usuario (11/12): antes de su día ya dicen "Habilitado"; la
  // fecha va aparte (`checkinRowStartsOn`) y el escaneo espera su vigencia.
  it('antes de su día ya cuentan como habilitadas, no como "sin habilitar"', () => {
    const rows = [twoDays, dayTwo]
    expect(rows.map((row) => checkinRowDoorState(row, VISPERA))).toEqual(['ready', 'ready'])
    expect(summarizeCheckinRows(rows, eventDays, VISPERA)).toMatchObject({
      ready: 2,
      upcoming: 0,
      pending: 0,
    })
    expect(summarizeTicketControl(rows, VISPERA)).toMatchObject({ ready: 2, upcoming: 0, blocked: 0 })
    // Fechas lejanas: el filtro (que mira la hora real) da lo mismo.
    expect(filterCheckinRows(rows, { status: 'ready' })).toHaveLength(2)
    expect(filterCheckinRows(rows, { status: 'pending' })).toHaveLength(0)
    expect(filterCheckinRows(rows, { status: 'blocked' })).toHaveLength(0)
    expect(checkinRowStartsOn(dayTwo, { now: VISPERA })).toMatch(/^\S+ 13\/12$/)
  })

  it('el día 1 las dos dicen "Habilitado"; solo la del día 2 conserva su fecha', () => {
    expect(checkinRowDoorState(twoDays, DIA_1)).toBe('ready')
    expect(checkinRowDoorState(dayTwo, DIA_1)).toBe('ready')
    expect(checkinRowStartsOn(twoDays, { now: DIA_1 })).toBeNull()
    expect(checkinRowStartsOn(dayTwo, { now: DIA_1 })).toMatch(/13\/12$/)
  })

  it('dice desde qué día vale, en la hora del evento', () => {
    const label = (key, params) => (key === 'admin.checkinApp.rowStateFrom' ? `Desde ${params.date}` : key)
    expect(checkinRowDoorLabel(dayTwo, label, { now: VISPERA })).toMatch(/^Desde \S+ 13\/12$/)
    expect(checkinRowDoorLabel(twoDays, label, { now: VISPERA })).toMatch(/^Desde \S+ 12\/12$/)
    // Sin fecha de inicio legible: el rótulo genérico.
    expect(checkinRowDoorLabel({ ...dayTwo, validFrom: 'x' }, label, { state: 'upcoming' })).toBe(
      'admin.checkinApp.rowState.upcoming',
    )
  })

  it('arma "sáb 12/12" con barra y sin punto, en la hora del evento', () => {
    // 12/12/2026 00:00 en Argentina es sábado; 03:00 UTC.
    expect(formatDoorDayShort('2026-12-12T03:00:00.000Z')).toBe('sáb 12/12')
    expect(formatDoorDayShort('2026-12-13T03:00:00.000Z', 'en')).toBe('Sun 13/12')
    // 02:59 UTC del 12 todavía es viernes 11 en Argentina.
    expect(formatDoorDayShort('2026-12-12T02:59:00.000Z')).toBe('vie 11/12')
    expect(formatDoorDayShort('no es fecha')).toBe('')
  })

  it('una vencida sigue sin poder entrar y se rotula como vencida', () => {
    const expired = { ...dayTwo, validFrom: '2000-01-01T03:00:00.000Z', validUntil: '2000-01-02T03:00:00.000Z' }
    expect(checkinRowDoorState(expired)).toBe('expired')
    expect(filterCheckinRows([expired], { status: 'blocked' })).toHaveLength(1)
    expect(summarizeTicketControl([expired])).toMatchObject({ blocked: 1, upcoming: 0 })
  })

  it('una entrada cancelada no figura en la lista de la puerta', () => {
    const rows = buildCheckinRows({
      tickets: [
        { id: 't-ok', eventSlug: 'pitbull-2026', status: 'pagada', attendeeName: 'A' },
        { id: 't-x', eventSlug: 'pitbull-2026', status: 'cancelada', attendeeName: 'B' },
      ],
      eventSlug: 'pitbull-2026',
    })
    expect(rows.map((row) => row.id)).toEqual(['tkt-t-ok'])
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
})

describe('últimas vendidas', () => {
  const tickets = [
    { id: 'a', eventSlug: 'pitbull-2026', status: 'pagada', attendeeName: 'Ana', createdAt: '2026-12-09T10:00:00Z' },
    { id: 'b', eventSlug: 'pitbull-2026', status: 'pagada', attendeeName: 'Beto', createdAt: '2026-12-11T20:00:00Z' },
    { id: 'c', eventSlug: 'pitbull-2026', status: 'pagada', attendeeName: 'Ceci' },
    { id: 'd', eventSlug: 'pitbull-2026', status: 'pagada', attendeeName: 'Dani', createdAt: '2026-12-10T12:00:00Z' },
  ]
  const rows = buildCheckinRows({ tickets, eventSlug: 'pitbull-2026' })

  it('A–Z deja el orden alfabético de siempre', () => {
    expect(sortCheckinRows(rows, 'name').map((row) => row.name)).toEqual(['Ana', 'Beto', 'Ceci', 'Dani'])
  })

  it('"recent" pone primero la última comprada; sin fecha, al final', () => {
    expect(sortCheckinRows(rows, 'recent').map((row) => row.name)).toEqual(['Beto', 'Dani', 'Ana', 'Ceci'])
  })

  it('la fecha llega desde la lista de la puerta', () => {
    const sources = mapAllowlistToCheckinSources(
      { tickets: [{ ticketId: 't1', ticketCode: 'TCK-1', attendeeName: 'Eva', status: 'pagada', createdAt: '2026-12-11T20:00:00Z' }] },
      'pitbull-2026',
    )
    const [row] = buildCheckinRows({ ...sources, eventSlug: 'pitbull-2026' })
    expect(row.purchasedAt).toBe('2026-12-11T20:00:00Z')
  })
})
