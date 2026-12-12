import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { findBundleSiblingForZone } from '../server/modules/checkin/stationBundleSibling.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

// 12/12: los entrenadores mostraban en la puerta principal el QR de ENTRENADOR
// (sólo entrada en calor) y salía "otra zona". El puesto ahora escanea la
// credencial de su juego que abre esa zona.

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const COACH_TOKEN = 'b2222222-2222-4222-8222-222222222222'
const SPECTATOR_TOKEN = 'c3333333-3333-4333-8333-333333333333'
const BUNDLE = 'd4444444-4444-4444-8444-444444444444'
const TYPE = 'e5555555-5555-4555-8555-555555555555'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

const MAIN_GATE = { name: 'Puerta principal', scope: 'gate_tickets' }
const WARMUP = { name: 'Entrada en calor', scope: 'athletes_coaches' }

function doorSession(securityZone) {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      securityZone,
    },
  }
}

const coachTicket = {
  id: 'ticket-coach',
  event_id: EVENT_ID,
  status: 'pagada',
  holder: {
    attendee_name: 'Entrenador Ficticio',
    credential_label: 'ENTRENADOR',
    credential_scopes: ['athletes_coaches'],
  },
}
const spectatorTicket = {
  id: 'ticket-spectator',
  event_id: EVENT_ID,
  status: 'pagada',
  holder: {
    attendee_name: 'Entrenador Ficticio',
    credential_label: 'Espectador',
    credential_scopes: ['gate_tickets'],
  },
}

const bundleRows = [
  {
    id: 'ticket-spectator',
    bundle_id: BUNDLE,
    ticket_type_id: TYPE,
    qr_token: SPECTATOR_TOKEN,
    credential_label: 'Espectador',
    credential_scopes: ['gate_tickets'],
    status: 'pagada',
  },
  {
    id: 'ticket-coach',
    bundle_id: BUNDLE,
    ticket_type_id: TYPE,
    qr_token: COACH_TOKEN,
    credential_label: 'ENTRENADOR',
    credential_scopes: ['athletes_coaches'],
    status: 'pagada',
  },
]

/** Consulta encadenable de Supabase que resuelve con las filas filtradas por `eq`/`in`. */
function query(rows) {
  const filters = []
  const chain = {
    select: () => chain,
    eq: (column, value) => {
      filters.push((row) => !(column in row) || row[column] === value)
      return chain
    },
    in: (column, values) => {
      filters.push((row) => !(column in row) || values.includes(row[column]))
      return chain
    },
    neq: () => chain,
    like: () => chain,
    not: () => chain,
    order: () => chain,
    gte: () => chain,
    limit: async () => ({
      data: rows.filter((row) => filters.every((keep) => keep(row))),
      error: null,
    }),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
  }
  return chain
}

function supabaseDouble({ tickets = bundleRows } = {}) {
  const event = {
    id: EVENT_ID,
    slug: 'torneo-a',
    ends_at: '2099-01-01T12:00:00Z',
    event_days: [{ date: '2099-01-01' }],
  }
  return {
    from: (table) => {
      if (table === 'tickets') return query(tickets)
      if (table === 'check_ins') return query([])
      if (table === 'events') return query([event])
      return {
        upsert: () => ({ select: async () => ({ data: [], error: null }) }),
        insert: async () => ({ data: null, error: null }),
      }
    },
  }
}

function appWith({ checkIn, supabase = supabaseDouble(), locate } = {}) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    ticketRepository: {
      locateTicketForCheckIn: vi.fn(
        locate ??
          (async (token) =>
            token === COACH_TOKEN
              ? coachTicket
              : token === SPECTATOR_TOKEN
                ? spectatorTicket
                : null),
      ),
      checkIn:
        checkIn ??
        vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } })),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

function scan(server, code, extra = {}) {
  return fetch(`${server.url}/api/tickets/checkin/station`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventSlug: 'torneo-a', code, ...extra }),
  })
}

afterEach(() => vi.clearAllMocks())

describe('puesto: la credencial del juego que abre la zona', () => {
  it('QR de ENTRENADOR en la puerta principal: entra con su Espectador y el puesto avisa cuál mostró', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession(MAIN_GATE))
    const checkIn = vi.fn(async (token) => ({
      ticket: { qr_token: token },
      checkIn: { id: 'in-1' },
    }))
    const server = listen(appWith({ checkIn }))
    try {
      const body = await (await scan(server, COACH_TOKEN)).json()
      expect(body).toMatchObject({
        outcome: 'checked_in',
        shownCredential: 'ENTRENADOR',
        admitted: { ticketId: 'ticket-spectator' },
      })
      expect(checkIn).toHaveBeenCalledWith(
        SPECTATOR_TOKEN,
        'Puerta principal',
        expect.any(String),
        'gate_tickets',
      )
    } finally {
      await server.close()
    }
  })

  it('preview: identifica en vez de "otra zona", sin registrar el ingreso', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession(MAIN_GATE))
    const checkIn = vi.fn()
    const server = listen(appWith({ checkIn }))
    try {
      const body = await (await scan(server, COACH_TOKEN, { mode: 'preview' })).json()
      expect(body).toMatchObject({ outcome: 'identified', shownCredential: 'ENTRENADOR' })
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('y al revés: el Espectador en la entrada en calor entra con su ENTRENADOR', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession(WARMUP))
    const checkIn = vi.fn(async (token) => ({
      ticket: { qr_token: token },
      checkIn: { id: 'in-1' },
    }))
    const server = listen(appWith({ checkIn }))
    try {
      const body = await (await scan(server, SPECTATOR_TOKEN)).json()
      expect(body).toMatchObject({ outcome: 'checked_in', shownCredential: 'Espectador' })
      expect(checkIn).toHaveBeenCalledWith(
        COACH_TOKEN,
        'Entrada en calor',
        expect.any(String),
        'athletes_coaches',
      )
    } finally {
      await server.close()
    }
  })

  it('sin otra credencial en su juego que abra la zona: sigue siendo "otra zona"', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession(MAIN_GATE))
    const checkIn = vi.fn()
    const server = listen(
      appWith({ checkIn, supabase: supabaseDouble({ tickets: [bundleRows[1]] }) }),
    )
    try {
      const body = await (await scan(server, COACH_TOKEN, { mode: 'preview' })).json()
      expect(body.outcome).toBe('wrong_zone')
      expect(body.shownCredential).toBeUndefined()
      expect(checkIn).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('un juego vencido no cambia de credencial: sigue "otra zona"', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession(MAIN_GATE))
    const checkIn = vi.fn()
    const expired = {
      ...spectatorTicket,
      valid_from: '2020-01-01T03:00:00Z',
      valid_until: '2020-01-02T03:00:00Z',
    }
    const server = listen(
      appWith({
        checkIn,
        locate: async (token) =>
          token === COACH_TOKEN ? coachTicket : token === SPECTATOR_TOKEN ? expired : null,
      }),
    )
    try {
      const body = await (await scan(server, COACH_TOKEN, { mode: 'preview' })).json()
      expect(body.outcome).toBe('wrong_zone')
      expect(body.shownCredential).toBeUndefined()
    } finally {
      await server.close()
    }
  })

  it('el QR que ya abre la zona no busca nada más', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession(MAIN_GATE))
    const checkIn = vi.fn(async (token) => ({
      ticket: { qr_token: token },
      checkIn: { id: 'in-1' },
    }))
    const server = listen(appWith({ checkIn }))
    try {
      const body = await (await scan(server, SPECTATOR_TOKEN)).json()
      expect(body.outcome).toBe('checked_in')
      expect(body.shownCredential).toBeUndefined()
      expect(checkIn).toHaveBeenCalledWith(
        SPECTATOR_TOKEN,
        'Puerta principal',
        expect.any(String),
        'gate_tickets',
      )
    } finally {
      await server.close()
    }
  })
})

describe('findBundleSiblingForZone', () => {
  const client = supabaseDouble()

  it('devuelve la otra credencial del juego que abre la zona', async () => {
    await expect(findBundleSiblingForZone(client, 'ticket-coach', 'gate_tickets')).resolves.toEqual(
      {
        qrToken: SPECTATOR_TOKEN,
        credentialLabel: 'Espectador',
      },
    )
  })

  it('ignora la cancelada, la misma credencial y los datos que faltan', async () => {
    const cancelled = supabaseDouble({
      tickets: [{ ...bundleRows[0], status: 'cancelada' }, bundleRows[1]],
    })
    await expect(
      findBundleSiblingForZone(cancelled, 'ticket-coach', 'gate_tickets'),
    ).resolves.toBeNull()
    await expect(
      findBundleSiblingForZone(client, 'ticket-spectator', 'gate_tickets'),
    ).resolves.toBeNull()
    await expect(findBundleSiblingForZone(client, 'ticket-coach', null)).resolves.toBeNull()
    await expect(findBundleSiblingForZone(null, 'ticket-coach', 'gate_tickets')).resolves.toBeNull()
  })

  it('una lectura que falla no rechaza: devuelve null', async () => {
    const broken = {
      from: () => {
        throw new Error('caída')
      },
    }
    await expect(
      findBundleSiblingForZone(broken, 'ticket-coach', 'gate_tickets'),
    ).resolves.toBeNull()
  })
})
