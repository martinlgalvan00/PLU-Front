import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const TOKEN = 'd4444444-4444-4444-8444-444444444444'
const REGISTRATION_ID = 'c3333333-3333-4333-8333-333333333333'

const headers = { Origin: 'http://localhost:5173' }

function doorSession() {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      permissions: ['admin.checkin.execute'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
    },
  }
}

function credential({ registration = true } = {}) {
  return {
    athlete: {
      id: 'a1',
      full_name: 'Martina Gómez',
      document_id: '40111222',
      birth_date: '1998-05-10',
      photo_path: 'a1/photo.jpg',
    },
    membership: null,
    registration: registration
      ? {
          id: REGISTRATION_ID,
          status: 'confirmada',
          event_slug: 'torneo-a',
          event_title: 'Torneo A',
        }
      : null,
    registrations: [],
  }
}

function appWith({ staffCredential, registrationCoaches, registrationDoorWindow }) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: { from: () => ({}) },
    ticketRepository: {
      ...(registrationCoaches ? { registrationCoaches } : {}),
      ...(registrationDoorWindow ? { registrationDoorWindow } : {}),
      getRegistrationEventId: vi.fn(async () => EVENT_ID),
    },
    athleteRepository: { staffCredential },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

afterEach(() => vi.clearAllMocks())

describe('credencial de competidor en la puerta', () => {
  it('suma quién lo entrena', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const registrationCoaches = vi.fn(async () => ({
      validated: ['Ana Ruiz'],
      declared: 'Ana Ruiz',
      self_coached: false,
    }))
    const server = listen(
      appWith({ staffCredential: vi.fn(async () => credential()), registrationCoaches }),
    )
    try {
      const response = await fetch(
        `${server.url}/api/tickets/credentials/${TOKEN}?eventSlug=torneo-a`,
        { headers },
      )
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(registrationCoaches).toHaveBeenCalledWith(REGISTRATION_ID)
      expect(body.registration.coaches).toEqual({
        validated: ['Ana Ruiz'],
        declared: 'Ana Ruiz',
        self_coached: false,
      })
      expect(body.athlete.document_id).toBe('40111222')
    } finally {
      await server.close()
    }
  })

  it('si leer el entrenador falla, la credencial sale igual', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const server = listen(
      appWith({
        staffCredential: vi.fn(async () => credential()),
        registrationCoaches: vi.fn(async () => {
          throw new Error('caído')
        }),
      }),
    )
    try {
      const response = await fetch(
        `${server.url}/api/tickets/credentials/${TOKEN}?eventSlug=torneo-a`,
        { headers },
      )
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.registration.coaches).toBeUndefined()
    } finally {
      await server.close()
    }
  })
})

describe('fechas del torneo en la credencial de la puerta', () => {
  it('suma en qué días abre la puerta', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const doorWindow = {
      valid_from: '2026-12-12T03:00:00+00:00',
      valid_until: '2026-12-14T03:00:00+00:00',
      first_day: '2026-12-12',
      last_day: '2026-12-13',
    }
    const registrationDoorWindow = vi.fn(async () => doorWindow)
    const server = listen(
      appWith({ staffCredential: vi.fn(async () => credential()), registrationDoorWindow }),
    )
    try {
      const response = await fetch(
        `${server.url}/api/tickets/credentials/${TOKEN}?eventSlug=torneo-a`,
        { headers },
      )
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(registrationDoorWindow).toHaveBeenCalledWith(REGISTRATION_ID)
      expect(body.registration.door_window).toEqual(doorWindow)
    } finally {
      await server.close()
    }
  })

  it('si leer las fechas falla, la credencial sale igual (decide el check-in)', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const server = listen(
      appWith({
        staffCredential: vi.fn(async () => credential()),
        registrationDoorWindow: vi.fn(async () => {
          throw new Error('caído')
        }),
      }),
    )
    try {
      const response = await fetch(
        `${server.url}/api/tickets/credentials/${TOKEN}?eventSlug=torneo-a`,
        { headers },
      )
      expect(response.status).toBe(200)
      expect((await response.json()).registration.door_window).toBeUndefined()
    } finally {
      await server.close()
    }
  })

  it('sin inscripción en el evento no se consultan', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const registrationDoorWindow = vi.fn()
    const server = listen(
      appWith({
        staffCredential: vi.fn(async () => credential({ registration: false })),
        registrationDoorWindow,
      }),
    )
    try {
      const response = await fetch(
        `${server.url}/api/tickets/credentials/${TOKEN}?eventSlug=torneo-a`,
        { headers },
      )
      expect(response.status).toBe(200)
      expect(registrationDoorWindow).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})

describe('foto del competidor para la puerta', () => {
  it('exige el evento del puesto', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const staffCredential = vi.fn(async () => credential())
    const server = listen(appWith({ staffCredential }))
    try {
      const response = await fetch(`${server.url}/api/tickets/credentials/${TOKEN}/portrait`, {
        headers,
      })
      expect(response.status).toBe(400)
      expect(staffCredential).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('no entrega fotos de otro evento', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const staffCredential = vi.fn(async () => credential())
    const server = listen(appWith({ staffCredential }))
    try {
      const response = await fetch(
        `${server.url}/api/tickets/credentials/${TOKEN}/portrait?eventSlug=torneo-b`,
        { headers },
      )
      expect(response.status).toBe(403)
      expect(staffCredential).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('sin inscripción en el evento del puesto no hay foto', async () => {
    readSessionFromRequest.mockResolvedValue(doorSession())
    const server = listen(
      appWith({ staffCredential: vi.fn(async () => credential({ registration: false })) }),
    )
    try {
      const response = await fetch(
        `${server.url}/api/tickets/credentials/${TOKEN}/portrait?eventSlug=torneo-a`,
        { headers },
      )
      expect(response.status).toBe(404)
    } finally {
      await server.close()
    }
  })
})
