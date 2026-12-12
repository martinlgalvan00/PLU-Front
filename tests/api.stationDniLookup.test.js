import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

/*
 * Búsqueda por DNI en el puesto de Seguridad (decisión del 10/12/2026): la
 * tercera vía cuando el QR no se lee y el código XXX-XXX tampoco. Lo que se
 * exige acá son los resguardos: DNI completo, sólo el evento del puesto, la
 * misma ficha que un escaneo (sin DNI ni token ni lista de candidatos), el
 * mismo control de uso único al confirmar, freno por cuenta y un rastro con
 * huella con clave, nunca el número.
 */

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const GATE_TOKEN = 'b2222222-2222-4222-8222-222222222222'
const WARMUP_TOKEN = 'b3333333-3333-4333-8333-333333333333'
const DNI = '30123456'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

const openEvent = {
  id: EVENT_ID,
  slug: 'torneo-a',
  ends_at: '2000-01-01T12:00:00Z',
  event_days: [{ date: '2099-12-06' }, { date: '2099-12-05' }],
}

let userSeq = 0
function securitySession(extra = {}) {
  userSeq += 1
  return {
    user: {
      // Una cuenta por test: el freno por cuenta vive en memoria del proceso.
      id: `puesto-dni-${userSeq}`,
      email: `puesto-dni-${userSeq}@plu.test`,
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      ...extra,
    },
  }
}

/** Supabase mínimo: lecturas de check_ins/eventos y captura de la telemetría. */
function supabaseDouble({ existingCheckIn = null, inserts = [] } = {}) {
  const checkIns = {
    select: () => checkIns,
    eq: () => checkIns,
    in: () => checkIns,
    like: () => checkIns,
    not: () => checkIns,
    order: () => checkIns,
    limit: async () => ({ data: existingCheckIn ? [existingCheckIn] : [], error: null }),
  }
  return {
    from: (table) => {
      if (table === 'check_ins') return checkIns
      if (table === 'events') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: openEvent }) }) }) }
      }
      return {
        upsert: (row) => {
          inserts.push(...(Array.isArray(row) ? row : [row]))
          return { select: async () => ({ data: [], error: null }) }
        },
        insert: async (row) => {
          inserts.push(row)
          return { data: null, error: null }
        },
      }
    },
  }
}

const coachTickets = {
  [GATE_TOKEN]: {
    id: 'ticket-gate',
    event_id: EVENT_ID,
    status: 'pagada',
    holder: {
      attendee_name: 'Coach Ficticio',
      credential_label: 'Espectador',
      ticket_type_name: 'ENTRENADOR 1 DÍA',
      credential_scopes: ['gate_tickets'],
    },
  },
  [WARMUP_TOKEN]: {
    id: 'ticket-warmup',
    event_id: EVENT_ID,
    status: 'pagada',
    holder: {
      attendee_name: 'Coach Ficticio',
      credential_label: 'ENTRENADOR',
      ticket_type_name: 'ENTRENADOR 1 DÍA',
      credential_scopes: ['athletes_coaches'],
    },
  },
}

function appWith(repo, { supabase = supabaseDouble() } = {}) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    athleteRepository: { staffCredential: async () => null },
    ticketRepository: {
      resolveEventIdBySlug: vi.fn(async (slug) => (slug === 'torneo-a' ? EVENT_ID : null)),
      lookupCheckinCredentials: vi.fn(async () => [
        { kind: 'ticket', code: GATE_TOKEN, status: 'pagada' },
        { kind: 'ticket', code: WARMUP_TOKEN, status: 'pagada' },
      ]),
      locateTicketForCheckIn: vi.fn(async (token) => coachTickets[token] ?? null),
      verify: vi.fn(async (token) => ({ ticket: coachTickets[token]?.holder ?? null })),
      checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

// La pestaña DNI manda la marca de tipeado; los tests de búsqueda la llevan.
function scan(server, code, extra = {}) {
  const typed = String(code).startsWith('DNI:') ? { dniEntry: 'typed' } : {}
  return fetch(`${server.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'torneo-a', code, ...typed, ...extra }),
  })
}

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', 'secreto-de-prueba-para-huellas')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('puesto de Seguridad: búsqueda por DNI', () => {
  it('identifica con la misma ficha que un QR, sin DNI, token ni candidatos', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Puerta general', scope: 'gate_tickets' },
    }))
    const inserts = []
    const lookupCheckinCredentials = vi.fn(async () => [
      { kind: 'ticket', code: GATE_TOKEN, status: 'pagada' },
      { kind: 'ticket', code: WARMUP_TOKEN, status: 'pagada' },
    ])
    const checkIn = vi.fn()
    const server = listen(appWith({ lookupCheckinCredentials, checkIn }, { supabase: supabaseDouble({ inserts }) }))
    try {
      const response = await scan(server, 'DNI:30.123.456', { mode: 'preview' })
      expect(response.status).toBe(200)
      const text = await response.text()
      expect(text).not.toContain(DNI)
      expect(text).not.toContain(GATE_TOKEN)
      expect(text).not.toContain(WARMUP_TOKEN)
      const body = JSON.parse(text)
      expect(body).toMatchObject({
        outcome: 'identified',
        person: { kind: 'ticket', name: 'Coach Ficticio', credential: 'Espectador' },
      })
      expect(body).not.toHaveProperty('matches')
      expect(body).not.toHaveProperty('candidates')
      // Sólo dentro del evento del puesto y con el número completo, normalizado.
      expect(lookupCheckinCredentials).toHaveBeenCalledWith(EVENT_ID, { dni: DNI })
      // El preview no escribe nada.
      expect(checkIn).not.toHaveBeenCalled()
      expect(inserts).toEqual([])
    } finally {
      await server.close()
    }
  })

  it('resuelve las credenciales del DNI en paralelo, no una detrás de otra (12/12)', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' },
    }))
    let inFlight = 0
    let maxInFlight = 0
    const locateTicketForCheckIn = vi.fn(async (token) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await new Promise((resolve) => setTimeout(resolve, 20))
      inFlight -= 1
      return coachTickets[token] ?? null
    })
    const server = listen(appWith({ locateTicketForCheckIn }))
    try {
      const body = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      // El resultado es el mismo que en serie: la de ENTRENADOR en la entrada en calor.
      expect(body).toMatchObject({ outcome: 'identified', person: { credential: 'ENTRENADOR' } })
      expect(maxInFlight).toBe(2)
    } finally {
      await server.close()
    }
  })

  it('en la entrada en calor elige la credencial de ENTRENADOR del mismo DNI', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' },
    }))
    const server = listen(appWith({}))
    try {
      const body = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(body).toMatchObject({ outcome: 'identified', person: { credential: 'ENTRENADOR' } })
    } finally {
      await server.close()
    }
  })

  it('confirmar registra el ingreso de esa credencial y deja el rastro con huella, no el DNI', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Puerta general', scope: 'gate_tickets' },
    }))
    const inserts = []
    const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } }))
    const server = listen(appWith({ checkIn }, { supabase: supabaseDouble({ inserts }) }))
    try {
      const body = await (await scan(server, `DNI:${DNI}`, { mode: 'commit' })).json()
      expect(body.outcome).toBe('checked_in')
      // El mismo camino que el QR: el ingreso es el de la entrada de tribuna.
      expect(checkIn).toHaveBeenCalledOnce()
      expect(checkIn.mock.calls[0][0]).toBe(GATE_TOKEN)
      const rows = inserts.filter((row) => row?.outcome === 'checked_in')
      expect(rows).toHaveLength(1)
      expect(rows[0].metadata.lookup).toEqual({ via: 'dni_typed', fingerprint: expect.stringMatching(/^[0-9a-f]{32}$/) })
      expect(JSON.stringify(inserts)).not.toContain(DNI)
    } finally {
      await server.close()
    }
  })

  it('una entrada ya usada sale "ya ingresó", igual que con el QR', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Puerta general', scope: 'gate_tickets' },
    }))
    const supabase = supabaseDouble({
      existingCheckIn: { scanned_at: '2099-12-05T13:20:00Z', gate: 'Puerta general', scanned_by_label: 'otra:x@plu.test', access_window_key: 'once_total' },
    })
    const server = listen(appWith({}, { supabase }))
    try {
      const body = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(body.outcome).toBe('already_used')
    } finally {
      await server.close()
    }
  })

  it('un DNI que no está en el evento sale "no encontrada" y no busca en otros eventos', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    const lookupCheckinCredentials = vi.fn(async () => [])
    const locateTicketForCheckIn = vi.fn()
    const server = listen(appWith({ lookupCheckinCredentials, locateTicketForCheckIn }))
    try {
      const body = await (await scan(server, 'DNI:29999999', { mode: 'preview' })).json()
      expect(body.outcome).toBe('not_found')
      expect(lookupCheckinCredentials).toHaveBeenCalledWith(EVENT_ID, { dni: '29999999' })
      expect(locateTicketForCheckIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('no hay búsquedas parciales: menos de 7 dígitos no consulta nada', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    const lookupCheckinCredentials = vi.fn(async () => [])
    const server = listen(appWith({ lookupCheckinCredentials }))
    try {
      for (const code of ['DNI:3012', 'DNI:301234567', 'DNI:Pérez']) {
        const response = await scan(server, code, { mode: 'preview' })
        const body = await response.json().catch(() => ({}))
        expect(['invalid', undefined]).toContain(body.outcome)
      }
      // Un número suelto sigue sin buscar por DNI (lo exige doorPrivacyRoutes).
      await scan(server, DNI, { mode: 'preview' })
      expect(lookupCheckinCredentials).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('frena a la cuenta que prueba DNI al azar', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    const lookupCheckinCredentials = vi.fn(async () => [])
    const server = listen(appWith({ lookupCheckinCredentials }))
    try {
      const statuses = []
      for (let index = 0; index < 9; index += 1) {
        const response = await scan(server, `DNI:2000000${index}`, { mode: 'preview' })
        statuses.push(response.status)
      }
      expect(statuses.slice(0, 8).every((status) => status === 200)).toBe(true)
      expect(statuses[8]).toBe(429)
      // Trabada, ya ni consulta la base.
      expect(lookupCheckinCredentials).toHaveBeenCalledTimes(8)
    } finally {
      await server.close()
    }
  })
})

describe('puesto de Seguridad: el DNI sólo vale tipeado', () => {
  const gateZone = { securityZone: { name: 'Puerta general', scope: 'gate_tickets' } }

  it.each(['preview', 'commit', 'deny'])(
    'un DNI sin la marca de tipeado (%s) no busca a nadie, no ingresa y queda auditado',
    async (mode) => {
      readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
      const inserts = []
      const lookupCheckinCredentials = vi.fn()
      const checkIn = vi.fn()
      const server = listen(appWith({ lookupCheckinCredentials, checkIn }, { supabase: supabaseDouble({ inserts }) }))
      try {
        // Como lo mandaría una pestaña vieja que leyó con la cámara un QR impreso con el número.
        const response = await fetch(`${server.url}/api/tickets/checkin/station`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ eventSlug: 'torneo-a', code: `DNI:${DNI}`, mode }),
        })
        expect(response.status).toBe(200)
        const text = await response.text()
        const body = JSON.parse(text)
        expect(body.outcome).toBe('invalid')
        expect(body).not.toHaveProperty('person')
        expect(text).not.toContain(DNI)
        expect(lookupCheckinCredentials).not.toHaveBeenCalled()
        expect(checkIn).not.toHaveBeenCalled()
        const rows = inserts.filter((row) => row?.outcome === 'invalid')
        expect(rows).toHaveLength(1)
        expect(rows[0].error_code ?? rows[0].errorCode ?? JSON.stringify(rows[0])).toContain('dni_not_typed')
        expect(JSON.stringify(inserts)).not.toContain(DNI)
      } finally {
        await server.close()
      }
    },
  )

  it('una marca distinta de "typed" se rechaza por validación', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const lookupCheckinCredentials = vi.fn()
    const server = listen(appWith({ lookupCheckinCredentials }))
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/station`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ eventSlug: 'torneo-a', code: `DNI:${DNI}`, dniEntry: 'camera', mode: 'preview' }),
      })
      expect(response.status).toBe(400)
      expect(lookupCheckinCredentials).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('un QR común no necesita la marca', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const server = listen(appWith({}))
    try {
      const response = await fetch(`${server.url}/api/tickets/checkin/station`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ eventSlug: 'torneo-a', code: GATE_TOKEN, mode: 'preview' }),
      })
      expect((await response.json()).outcome).toBe('identified')
    } finally {
      await server.close()
    }
  })
})

describe('puesto de Seguridad: el DNI elige la entrada vigente hoy', () => {
  const gateZone = { securityZone: { name: 'Puerta general', scope: 'gate_tickets' } }
  const SUNDAY = 'b4444444-4444-4444-8444-444444444444'
  const SATURDAY = 'b5555555-5555-4555-8555-555555555555'
  const hour = 3_600_000
  const iso = (ms) => new Date(Date.now() + ms).toISOString()
  const spectator = (id, from, until) => ({
    id,
    event_id: EVENT_ID,
    status: 'pagada',
    valid_from: from,
    valid_until: until,
    holder: {
      attendee_name: 'Espectador Ficticio',
      credential_label: 'Espectador',
      ticket_type_name: id,
      credential_scopes: ['gate_tickets'],
    },
  })

  function twoDays(sunday, saturday) {
    const tickets = { [SUNDAY]: sunday, [SATURDAY]: saturday }
    return {
      // La del domingo se compró primero: antes salía elegida aunque no abra hoy.
      lookupCheckinCredentials: vi.fn(async () => [
        { kind: 'ticket', code: SUNDAY, status: 'pagada' },
        { kind: 'ticket', code: SATURDAY, status: 'pagada' },
      ]),
      locateTicketForCheckIn: vi.fn(async (token) => tickets[token] ?? null),
      checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
    }
  }

  it('compró primero la del domingo: el sábado entra con la del sábado', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const repo = twoDays(
      spectator('domingo', iso(20 * hour), iso(30 * hour)),
      spectator('sabado', iso(-2 * hour), iso(6 * hour)),
    )
    const server = listen(appWith(repo))
    try {
      const preview = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(preview.outcome).toBe('identified')
      expect(preview.person.detail).toBe('sabado')

      await scan(server, `DNI:${DNI}`)
      expect(repo.checkIn).toHaveBeenCalledTimes(1)
      expect(repo.checkIn.mock.calls[0][0]).toBe(SATURDAY)
    } finally {
      await server.close()
    }
  })

  it('la del sábado ya venció: el domingo entra con la del domingo', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const repo = twoDays(
      spectator('domingo', iso(-1 * hour), iso(8 * hour)),
      spectator('sabado', iso(-26 * hour), iso(-18 * hour)),
    )
    const server = listen(appWith(repo))
    try {
      await scan(server, `DNI:${DNI}`)
      expect(repo.checkIn.mock.calls[0][0]).toBe(SUNDAY)
    } finally {
      await server.close()
    }
  })

  it('si ninguna abre hoy, igual se elige una y decide la confirmación', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const repo = twoDays(
      spectator('domingo', iso(20 * hour), iso(30 * hour)),
      spectator('sabado', iso(44 * hour), iso(54 * hour)),
    )
    const server = listen(appWith(repo))
    try {
      const preview = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(preview.outcome).toBe('identified')
      expect(preview.person.detail).toBe('domingo')
    } finally {
      await server.close()
    }
  })
})

describe('puesto de Seguridad: DNI con varias credenciales o con fallas', () => {
  const gateZone = { securityZone: { name: 'Puerta general', scope: 'gate_tickets' } }

  it('una entrada cancelada del mismo DNI no se considera: identifica la vigente', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const locateTicketForCheckIn = vi.fn(async (token) => coachTickets[token] ?? null)
    const lookupCheckinCredentials = vi.fn(async () => [
      { kind: 'ticket', code: 'c9999999-9999-4999-8999-999999999999', status: 'cancelada' },
      { kind: 'ticket', code: GATE_TOKEN, status: 'pagada' },
    ])
    const server = listen(appWith({ lookupCheckinCredentials, locateTicketForCheckIn }))
    try {
      const body = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(body).toMatchObject({ outcome: 'identified', person: { credential: 'Espectador' } })
      expect(locateTicketForCheckIn.mock.calls.map(([token]) => token)).not.toContain(
        'c9999999-9999-4999-8999-999999999999',
      )
    } finally {
      await server.close()
    }
  })

  it('una credencial que ya no existe (reemitida o borrada) no frena a la otra del mismo DNI', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const STALE = 'c8888888-8888-4888-8888-888888888888'
    const lookupCheckinCredentials = vi.fn(async () => [
      { kind: 'ticket', code: STALE, status: 'pagada' },
      { kind: 'ticket', code: GATE_TOKEN, status: 'pagada' },
    ])
    const server = listen(appWith({ lookupCheckinCredentials }))
    try {
      const response = await scan(server, `DNI:${DNI}`, { mode: 'preview' })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ outcome: 'identified', person: { credential: 'Espectador' } })
    } finally {
      await server.close()
    }
  })

  it('si la base falla al ubicar una credencial, el puesto no recibe "no encontrada"', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const locateTicketForCheckIn = vi.fn(async () => {
      throw Object.assign(new Error('supabase caído'), { status: 503 })
    })
    const server = listen(appWith({ locateTicketForCheckIn }))
    try {
      const response = await scan(server, `DNI:${DNI}`, { mode: 'preview' })
      const body = await response.json().catch(() => ({}))
      // Una caída se reintenta o se valida con la lista; "no está" mandaría a la persona afuera.
      expect(response.status).toBeGreaterThanOrEqual(500)
      expect(body.outcome).not.toBe('not_found')
    } finally {
      await server.close()
    }
  })

  it('si solo tiene la credencial de otra zona, dice "otra zona" y no "no encontrada"', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession({
      securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' },
    }))
    const lookupCheckinCredentials = vi.fn(async () => [{ kind: 'ticket', code: GATE_TOKEN, status: 'pagada' }])
    const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } }))
    const server = listen(appWith({ lookupCheckinCredentials, checkIn }))
    try {
      const preview = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(preview.outcome).toBe('wrong_zone')
      // Confirmado igual, la zona del puesto viaja a la RPC, que es la que la hace cumplir.
      await scan(server, `DNI:${DNI}`, { mode: 'commit' })
      expect(checkIn).toHaveBeenCalledOnce()
      expect(checkIn.mock.calls[0][3]).toBe('athletes_coaches')
    } finally {
      await server.close()
    }
  })
})

describe('puesto de Seguridad: lo que entra por DNI vuelve con su fila', () => {
  const gateZone = { securityZone: { name: 'Puerta general', scope: 'gate_tickets' } }

  it('el ingreso por DNI devuelve el id de la entrada, sin token ni documento', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const server = listen(appWith({}))
    try {
      const response = await scan(server, `DNI:${DNI}`)
      const text = await response.text()
      const body = JSON.parse(text)
      expect(body.outcome).toBe('checked_in')
      expect(body.admitted).toEqual({ ticketId: 'ticket-gate' })
      expect(text).not.toContain(GATE_TOKEN)
      expect(text).not.toContain(DNI)
    } finally {
      await server.close()
    }
  })

  it('el QR común no la necesita y la vista previa tampoco', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const server = listen(appWith({}))
    try {
      const qr = await (await scan(server, GATE_TOKEN)).json()
      expect(qr.outcome).toBe('checked_in')
      expect(qr).not.toHaveProperty('admitted')
      const preview = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(preview.outcome).toBe('identified')
      expect(preview).not.toHaveProperty('admitted')
    } finally {
      await server.close()
    }
  })
})

describe('puesto de Seguridad: un DNI de personas distintas va a la mesa', () => {
  const gateZone = { securityZone: { name: 'Puerta general', scope: 'gate_tickets' } }
  const OTHER = 'b6666666-6666-4666-8666-666666666666'
  const holder = (name) => ({
    attendee_name: name,
    credential_label: 'Espectador',
    ticket_type_name: 'GENERAL',
    credential_scopes: ['gate_tickets'],
  })
  function withNames(first, second) {
    const tickets = {
      [GATE_TOKEN]: { id: 'ticket-a', event_id: EVENT_ID, status: 'pagada', holder: holder(first) },
      [OTHER]: { id: 'ticket-b', event_id: EVENT_ID, status: 'pagada', holder: holder(second) },
    }
    return {
      lookupCheckinCredentials: vi.fn(async () => [
        { kind: 'ticket', code: GATE_TOKEN, status: 'pagada' },
        { kind: 'ticket', code: OTHER, status: 'pagada' },
      ]),
      locateTicketForCheckIn: vi.fn(async (token) => tickets[token] ?? null),
      checkIn: vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
    }
  }

  it('nombres sin ninguna palabra en común: ni ficha ni ingreso, y queda en el rastro', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const inserts = []
    const repo = withNames('Nicolás López', 'María Benítez')
    const server = listen(appWith(repo, { supabase: supabaseDouble({ inserts }) }))
    try {
      const preview = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(preview.outcome).toBe('dni_ambiguous')
      expect(preview).not.toHaveProperty('person')
      const commit = await (await scan(server, `DNI:${DNI}`)).json()
      expect(commit.outcome).toBe('dni_ambiguous')
      expect(repo.checkIn).not.toHaveBeenCalled()
      const rows = inserts.filter((row) => JSON.stringify(row).includes('dni_ambiguous'))
      expect(rows.length).toBeGreaterThan(0)
      expect(JSON.stringify(inserts)).not.toContain('López')
    } finally {
      await server.close()
    }
  })

  it('la misma persona escrita distinto sigue de largo', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    const repo = withNames('Ana Pérez', 'ANA B. PEREZ')
    const server = listen(appWith(repo))
    try {
      const preview = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(preview.outcome).toBe('identified')
    } finally {
      await server.close()
    }
  })

  it('si sólo una de las dos abre esta zona, no hay ambigüedad', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession(gateZone))
    // La de "María" es de la entrada en calor: en la puerta general no cuenta.
    const repo = withNames('Nicolás López', 'María Benítez')
    const warmupOnly = { ...holder('María Benítez'), credential_scopes: ['athletes_coaches'] }
    const base = repo.locateTicketForCheckIn
    repo.locateTicketForCheckIn = vi.fn(async (token) => {
      const ticket = await base(token)
      return token === 'b6666666-6666-4666-8666-666666666666' ? { ...ticket, holder: warmupOnly } : ticket
    })
    const server = listen(appWith(repo))
    try {
      const preview = await (await scan(server, `DNI:${DNI}`, { mode: 'preview' })).json()
      expect(preview.outcome).toBe('identified')
      expect(preview.person.name).toBe('Nicolás López')
    } finally {
      await server.close()
    }
  })
})
