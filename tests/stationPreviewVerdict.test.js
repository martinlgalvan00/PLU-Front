import { describe, expect, it } from 'vitest'
import { stationPreviewVerdict } from '../server/modules/checkin/stationPreviewVerdict.js'

/** check_ins mínimo: filtra por entrada y por las claves pedidas. */
function clientWith(rows) {
  return {
    from: () => {
      let result = rows
      const query = {
        select: () => query,
        eq: (column, value) => ((result = result.filter((row) => row[column] === value)), query),
        in: (column, values) => ((result = result.filter((row) => values.includes(row[column]))), query),
        limit: async () => ({ data: result, error: null }),
      }
      return query
    },
  }
}

const now = new Date('2026-12-12T15:00:00Z')
const target = { ticketId: 't-1', holder: null }
const paid = { status: 'pagada' }

describe('stationPreviewVerdict — entradas', () => {
  it('una entrada de un solo uso que ya ingresó no abre la ficha', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-1', access_window_key: 'once_total' }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, now })).resolves.toEqual({
      outcome: 'already_used',
      errorCode: 'PLU06',
    })
  })

  it('un pase por día que entró hoy tampoco', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-1', access_window_key: 'event_day:2026-12-12' }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, now })).resolves.toMatchObject({
      outcome: 'already_used',
    })
  })

  it('el ingreso de ayer de un pase por día no lo frena hoy', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-1', access_window_key: 'event_day:2026-12-11' }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, now })).resolves.toBeNull()
  })

  it('el ingreso de otra entrada no cuenta', async () => {
    const client = clientWith([{ id: 'c', ticket_id: 't-2', access_window_key: 'once_total' }])
    await expect(stationPreviewVerdict(client, { target, ticket: paid, now })).resolves.toBeNull()
  })
})

const athlete = { registrationId: 'r-1' }
const WARMUP = 'athletes_coaches'

describe('stationPreviewVerdict — competidores (día del torneo)', () => {
  it('un competidor que ya entró hoy por la puerta general no abre la ficha', async () => {
    const client = clientWith([{ id: 'c', registration_id: 'r-1', access_window_key: 'event_day:2026-12-12' }])
    await expect(stationPreviewVerdict(client, { target: athlete, zoneScope: 'gate_tickets', now })).resolves.toEqual({
      outcome: 'already_used',
      errorCode: 'PLU06',
    })
  })

  it('en la entrada en calor cuenta su propio ingreso, no el de la puerta general', async () => {
    const gateOnly = clientWith([{ id: 'c', registration_id: 'r-1', access_window_key: 'event_day:2026-12-12' }])
    await expect(stationPreviewVerdict(gateOnly, { target: athlete, zoneScope: WARMUP, now })).resolves.toBeNull()

    const warmedUp = clientWith([{ id: 'c', registration_id: 'r-1', access_window_key: 'warmup:event_day:2026-12-12' }])
    await expect(stationPreviewVerdict(warmedUp, { target: athlete, zoneScope: WARMUP, now })).resolves.toMatchObject({
      outcome: 'already_used',
    })
  })

  it('el ingreso del día 1 no frena al competidor el día 2', async () => {
    const client = clientWith([{ id: 'c', registration_id: 'r-1', access_window_key: 'event_day:2026-12-12' }])
    const dayTwo = new Date('2026-12-13T15:00:00Z')
    await expect(stationPreviewVerdict(client, { target: athlete, zoneScope: 'gate_tickets', now: dayTwo })).resolves.toBeNull()
  })

  it('sin turno hoy, la entrada en calor lo frena en ámbar sin leer la base', async () => {
    const client = { from: () => { throw new Error('no debería consultar') } }
    const person = { warmup: { allowed: false, reason: 'not_today' } }
    await expect(stationPreviewVerdict(client, { target: athlete, zoneScope: WARMUP, person, now })).resolves.toEqual({
      outcome: 'wrong_zone',
      errorCode: 'PLU16',
    })
  })

  it('sin turno hoy igual entra por la puerta general (la regla es sólo de la entrada en calor)', async () => {
    const person = { warmup: { allowed: false, reason: 'not_today' } }
    await expect(
      stationPreviewVerdict(clientWith([]), { target: athlete, zoneScope: 'gate_tickets', person, now }),
    ).resolves.toBeNull()
  })

  it('a las 23:30 de Argentina todavía es el mismo día (UTC ya cambió)', async () => {
    const client = clientWith([{ id: 'c', registration_id: 'r-1', access_window_key: 'event_day:2026-12-12' }])
    const lateNight = new Date('2026-12-13T02:30:00Z')
    await expect(stationPreviewVerdict(client, { target: athlete, zoneScope: 'gate_tickets', now: lateNight })).resolves.toMatchObject({
      outcome: 'already_used',
    })
  })
})

describe('stationPreviewVerdict — nunca un falso rechazo', () => {
  it('una entrada sin pago acreditado sale en "no habilitado" antes de mirar ingresos', async () => {
    await expect(
      stationPreviewVerdict(clientWith([]), { target, ticket: { status: 'pendiente_pago' }, now }),
    ).resolves.toEqual({ outcome: 'not_ready', errorCode: 'PLU05' })
  })

  it('una entrada general en la entrada en calor sale en ámbar', async () => {
    const holderTarget = { ticketId: 't-1', holder: { credential_scopes: ['gate_tickets'] } }
    await expect(
      stationPreviewVerdict(clientWith([]), { target: holderTarget, ticket: paid, zoneScope: WARMUP, now }),
    ).resolves.toEqual({ outcome: 'wrong_zone', errorCode: 'PLU16' })
  })

  it('si la base falla (error o excepción) no rechaza: el commit decide', async () => {
    const failing = {
      from: () => {
        const query = { select: () => query, eq: () => query, in: () => query, limit: async () => ({ data: null, error: { message: 'timeout' } }) }
        return query
      },
    }
    const throwing = { from: () => { throw new Error('pooler caído') } }
    for (const client of [failing, throwing]) {
      await expect(stationPreviewVerdict(client, { target, ticket: paid, now })).resolves.toBeNull()
      await expect(stationPreviewVerdict(client, { target: athlete, zoneScope: WARMUP, now })).resolves.toBeNull()
    }
  })

  it('sin credencial identificada no hay veredicto', async () => {
    await expect(stationPreviewVerdict(clientWith([]), { target: null, now })).resolves.toBeNull()
  })
})

/** Base mínima por tabla: tickets (con juego) y check_ins. */
function bundleClient({ tickets, checkIns }) {
  return {
    from: (table) => {
      let result = table === 'tickets' ? tickets : checkIns
      const query = {
        select: () => query,
        eq: (column, value) => ((result = result.filter((row) => row[column] === value)), query),
        in: (column, values) => ((result = result.filter((row) => values.includes(row[column]))), query),
        limit: async () => ({ data: result, error: null }),
      }
      return query
    },
  }
}

describe('stationPreviewVerdict — juego Espectador + ENTRENADOR (una persona en la puerta general)', () => {
  // b-1: Pitbull (el ENTRENADOR sólo abre el calor). b-3: un ENTRENADOR que
  // además abre la puerta general. b-4: credencial vieja sin scopes.
  const tickets = [
    { id: 'spec', bundle_id: 'b-1', ticket_type_id: 'tt', credential_label: 'Espectador', credential_scopes: ['gate_tickets'] },
    { id: 'coach', bundle_id: 'b-1', ticket_type_id: 'tt', credential_label: 'ENTRENADOR', credential_scopes: ['athletes_coaches'] },
    { id: 'otro', bundle_id: 'b-2', ticket_type_id: 'tt', credential_label: 'Espectador', credential_scopes: ['gate_tickets'] },
    { id: 'spec3', bundle_id: 'b-3', ticket_type_id: 'tt', credential_label: 'Espectador', credential_scopes: ['gate_tickets'] },
    {
      id: 'coach3',
      bundle_id: 'b-3',
      ticket_type_id: 'tt',
      credential_label: 'ENTRENADOR',
      credential_scopes: ['gate_tickets', 'athletes_coaches'],
    },
    { id: 'spec4', bundle_id: 'b-4', ticket_type_id: 'tt', credential_label: 'Espectador', credential_scopes: ['gate_tickets'] },
    { id: 'legacy4', bundle_id: 'b-4', ticket_type_id: 'tt', credential_label: 'Acompañante', credential_scopes: null },
  ]
  const spectator = { ticketId: 'spec', holder: { credential_scopes: ['gate_tickets'] } }
  const spectator3 = { ticketId: 'spec3', holder: { credential_scopes: ['gate_tickets'] } }
  const spectator4 = { ticketId: 'spec4', holder: { credential_scopes: ['gate_tickets'] } }
  const coach = { ticketId: 'coach', holder: { credential_scopes: ['athletes_coaches'] } }

  it('10/12: el ENTRENADOR (sólo calor) ya entró hoy: el Espectador sigue abriendo la ficha en la puerta general', async () => {
    for (const key of ['once_total', 'event_day:2026-12-12']) {
      const client = bundleClient({ tickets, checkIns: [{ ticket_id: 'coach', access_window_key: key }] })
      await expect(
        stationPreviewVerdict(client, { target: spectator, ticket: paid, zoneScope: 'gate_tickets', now }),
      ).resolves.toBeNull()
      await expect(
        stationPreviewVerdict(client, { target: spectator, ticket: paid, zoneScope: null, now }),
      ).resolves.toBeNull()
    }
  })

  it('un ENTRENADOR que también abre la puerta general sí cuenta, aunque haya entrado por el calor', async () => {
    const client = bundleClient({ tickets, checkIns: [{ ticket_id: 'coach3', access_window_key: 'once_total' }] })
    await expect(
      stationPreviewVerdict(client, { target: spectator3, ticket: paid, zoneScope: 'gate_tickets', now }),
    ).resolves.toEqual({ outcome: 'already_used', errorCode: 'PLU06', siblingCredential: 'ENTRENADOR' })
  })

  it('sin puesto asignado cuenta como puerta general (mismo criterio que el SQL)', async () => {
    const client = bundleClient({
      tickets,
      checkIns: [{ ticket_id: 'coach3', access_window_key: 'event_day:2026-12-12' }],
    })
    await expect(
      stationPreviewVerdict(client, { target: spectator3, ticket: paid, zoneScope: null, now }),
    ).resolves.toMatchObject({ outcome: 'already_used', errorCode: 'PLU06' })
  })

  it('una credencial sin scopes cuenta como de puerta general (coalesce del SQL)', async () => {
    const client = bundleClient({ tickets, checkIns: [{ ticket_id: 'legacy4', access_window_key: 'once_total' }] })
    await expect(
      stationPreviewVerdict(client, { target: spectator4, ticket: paid, zoneScope: 'gate_tickets', now }),
    ).resolves.toEqual({ outcome: 'already_used', errorCode: 'PLU06', siblingCredential: 'Acompañante' })
  })

  it('el Espectador ya entró: el ENTRENADOR en la entrada en calor sigue abriendo la ficha', async () => {
    const client = bundleClient({ tickets, checkIns: [{ ticket_id: 'spec', access_window_key: 'once_total' }] })
    await expect(
      stationPreviewVerdict(client, { target: coach, ticket: paid, zoneScope: 'athletes_coaches', now }),
    ).resolves.toBeNull()
  })

  it('el ingreso de ayer de la otra credencial (pase por día) no lo frena hoy', async () => {
    const client = bundleClient({
      tickets,
      checkIns: [{ ticket_id: 'coach3', access_window_key: 'event_day:2026-12-11' }],
    })
    await expect(
      stationPreviewVerdict(client, { target: spectator3, ticket: paid, zoneScope: 'gate_tickets', now }),
    ).resolves.toBeNull()
  })

  // 12/12: el ENTRENADOR mostrado en la puerta general entra con su Espectador.
  const coachAtGate = { ticketId: 'coach', holder: { credential_label: 'ENTRENADOR', credential_scopes: ['athletes_coaches'] } }

  it('12/12: ENTRENADOR en la general con el Espectador libre: identificado vía la hermana', async () => {
    const client = bundleClient({ tickets, checkIns: [] })
    await expect(
      stationPreviewVerdict(client, { target: coachAtGate, ticket: paid, zoneScope: 'gate_tickets', now }),
    ).resolves.toEqual({ outcome: 'identified', admitVia: { credentialLabel: 'Espectador', scannedLabel: 'ENTRENADOR' } })
  })

  it('12/12: ENTRENADOR en la general con el Espectador ya usado hoy: ya ingresó', async () => {
    const client = bundleClient({ tickets, checkIns: [{ ticket_id: 'spec', access_window_key: 'once_total' }] })
    await expect(
      stationPreviewVerdict(client, { target: coachAtGate, ticket: paid, zoneScope: 'gate_tickets', now }),
    ).resolves.toEqual({ outcome: 'already_used', errorCode: 'PLU06', siblingCredential: 'Espectador' })
  })

  it('12/12: el ENTRENADOR que ya entró hoy al calor igual entra por la general con su Espectador', async () => {
    const client = bundleClient({ tickets, checkIns: [{ ticket_id: 'coach', access_window_key: 'once_total' }] })
    await expect(
      stationPreviewVerdict(client, { target: coachAtGate, ticket: paid, zoneScope: 'gate_tickets', now }),
    ).resolves.toMatchObject({ outcome: 'identified' })
  })

  it('12/12: una credencial de calor sin juego sigue en otra zona en la general', async () => {
    const solo = { ticketId: 'solo', holder: { credential_label: 'ENTRENADOR', credential_scopes: ['athletes_coaches'] } }
    const client = bundleClient({
      tickets: [...tickets, { id: 'solo', bundle_id: null, ticket_type_id: 'tt', credential_label: 'ENTRENADOR', credential_scopes: ['athletes_coaches'] }],
      checkIns: [],
    })
    await expect(
      stationPreviewVerdict(client, { target: solo, ticket: paid, zoneScope: 'gate_tickets', now }),
    ).resolves.toEqual({ outcome: 'wrong_zone', errorCode: 'PLU16' })
  })

  it('12/12: el Espectador en la entrada en calor sigue en otra zona', async () => {
    const client = bundleClient({ tickets, checkIns: [] })
    await expect(
      stationPreviewVerdict(client, { target: spectator, ticket: paid, zoneScope: 'athletes_coaches', now }),
    ).resolves.toEqual({ outcome: 'wrong_zone', errorCode: 'PLU16' })
  })

  it('el ingreso de una credencial de OTRO juego no cuenta', async () => {
    const client = bundleClient({ tickets, checkIns: [{ ticket_id: 'otro', access_window_key: 'once_total' }] })
    await expect(
      stationPreviewVerdict(client, { target: spectator, ticket: paid, zoneScope: 'gate_tickets', now }),
    ).resolves.toBeNull()
  })
})

describe('stationPreviewVerdict — inscripción sin confirmar', () => {
  /** event_registrations con un estado; check_ins vacío. */
  const withRegistration = (status) => ({
    from: (table) => {
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: table === 'event_registrations' ? { status } : null, error: null }),
      }
      return query
    },
  })
  const registration = { registrationId: 'r-9' }

  it('pendiente o cancelada: "no habilitado" en la lectura, sin abrir la ficha', async () => {
    for (const status of ['pendiente_pago', 'pendiente', 'cancelada']) {
      await expect(
        stationPreviewVerdict(withRegistration(status), { target: registration, zoneScope: 'gate_tickets', now }),
      ).resolves.toEqual({ outcome: 'not_ready', errorCode: 'PLU05' })
    }
  })

  it('confirmada sigue a la ficha', async () => {
    await expect(
      stationPreviewVerdict(withRegistration('confirmada'), { target: registration, zoneScope: 'gate_tickets', now }),
    ).resolves.toBeNull()
  })

  it('si no se puede leer el estado no rechaza: el commit decide', async () => {
    const failing = {
      from: () => {
        const query = {
          select: () => query,
          eq: () => query,
          in: () => query,
          limit: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({ data: null, error: { message: 'timeout' } }),
        }
        return query
      },
    }
    await expect(stationPreviewVerdict(failing, { target: registration, zoneScope: 'gate_tickets', now })).resolves.toBeNull()
  })
})

/** Base mínima por tabla para la afiliación del competidor. */
function membershipClient({
  requiresMembership = true,
  memberships = [],
  checkIns = [],
  failOn = null,
  registrationStatus = 'confirmada',
} = {}) {
  const tables = {
    event_registrations: [{ id: 'r-1', athlete_id: 'a-1', event_id: 'e-1', status: registrationStatus }],
    events: [{ id: 'e-1', requires_membership: requiresMembership }],
    memberships: memberships.map((row) => ({ athlete_id: 'a-1', status: 'activa', ...row })),
    check_ins: checkIns,
  }
  return {
    from: (table) => {
      if (table === failOn) throw new Error('pooler caído')
      let result = tables[table] ?? []
      const query = {
        select: () => query,
        eq: (column, value) => ((result = result.filter((row) => row[column] === value)), query),
        in: (column, values) => ((result = result.filter((row) => values.includes(row[column]))), query),
        limit: async () => ({ data: result, error: null }),
        maybeSingle: async () => ({ data: result[0] ?? null, error: null }),
      }
      return query
    },
  }
}

describe('stationPreviewVerdict — afiliación del competidor', () => {
  // 12/12 a las 12:00 de Argentina.
  const noon = new Date('2026-12-12T15:00:00Z')
  const lapsed = { outcome: 'not_ready', errorCode: 'PLU05', reason: 'membership_lapsed' }

  it('afiliación vencida ayer: la ficha sale en "no habilitado", no en "Cotejá y confirmá"', async () => {
    const client = membershipClient({ memberships: [{ start_date: '2026-01-01', expiration_date: '2026-12-11' }] })
    await expect(stationPreviewVerdict(client, { target: athlete, now: noon })).resolves.toEqual(lapsed)
  })

  it('afiliación vigente hoy: no frena', async () => {
    const client = membershipClient({ memberships: [{ start_date: '2026-01-01', expiration_date: '2026-12-12' }] })
    await expect(stationPreviewVerdict(client, { target: athlete, now: noon })).resolves.toBeNull()
  })

  it('una inactiva no cuenta aunque las fechas den', async () => {
    const client = membershipClient({
      memberships: [{ status: 'cancelada', start_date: '2026-01-01', expiration_date: '2027-12-31' }],
    })
    await expect(stationPreviewVerdict(client, { target: athlete, now: noon })).resolves.toEqual(lapsed)
  })

  it('sin fecha de vencimiento no vale (como el SQL)', async () => {
    const client = membershipClient({ memberships: [{ start_date: '2026-01-01', expiration_date: null }] })
    await expect(stationPreviewVerdict(client, { target: athlete, now: noon })).resolves.toEqual(lapsed)
  })

  it('una que empieza mañana todavía no vale; sin fecha de inicio, sí', async () => {
    const future = membershipClient({ memberships: [{ start_date: '2026-12-13', expiration_date: '2027-12-31' }] })
    await expect(stationPreviewVerdict(future, { target: athlete, now: noon })).resolves.toEqual(lapsed)
    const open = membershipClient({ memberships: [{ start_date: null, expiration_date: '2027-12-31' }] })
    await expect(stationPreviewVerdict(open, { target: athlete, now: noon })).resolves.toBeNull()
  })

  it('evento que no exige afiliación: no la mira', async () => {
    const client = membershipClient({ requiresMembership: false, memberships: [] })
    await expect(stationPreviewVerdict(client, { target: athlete, now: noon })).resolves.toBeNull()
  })

  it('requires_membership nulo cuenta como que la exige (coalesce true del SQL)', async () => {
    const client = membershipClient({ requiresMembership: null, memberships: [] })
    await expect(stationPreviewVerdict(client, { target: athlete, now: noon })).resolves.toEqual(lapsed)
  })

  it('el último día a las 23:30 de Argentina todavía vale (UTC ya es el día siguiente)', async () => {
    const lateNight = new Date('2026-12-13T02:30:00Z')
    const client = membershipClient({ memberships: [{ start_date: '2026-01-01', expiration_date: '2026-12-12' }] })
    await expect(stationPreviewVerdict(client, { target: athlete, now: lateNight })).resolves.toBeNull()
  })

  it('vencida y además ya entró hoy: gana la afiliación, como en el commit', async () => {
    const client = membershipClient({
      memberships: [{ start_date: '2026-01-01', expiration_date: '2026-12-11' }],
      checkIns: [{ registration_id: 'r-1', access_window_key: 'event_day:2026-12-12' }],
    })
    await expect(stationPreviewVerdict(client, { target: athlete, now: noon })).resolves.toEqual(lapsed)
  })

  it('sin confirmar y además vencida: sale por la inscripción, como en el SQL (estado antes que afiliación)', async () => {
    const client = membershipClient({
      registrationStatus: 'pendiente_pago',
      memberships: [{ start_date: '2026-01-01', expiration_date: '2026-12-11' }],
    })
    await expect(stationPreviewVerdict(client, { target: athlete, now: noon })).resolves.toEqual({
      outcome: 'not_ready',
      errorCode: 'PLU05',
    })
  })

  it('si falla la lectura de la afiliación no rechaza: decide el commit', async () => {
    for (const failOn of ['event_registrations', 'events', 'memberships']) {
      const client = membershipClient({ memberships: [], failOn })
      await expect(stationPreviewVerdict(client, { target: athlete, now: noon })).resolves.toBeNull()
    }
  })
})
