import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'
import { parseDoorAthleteQuery } from '../server/modules/ticketing/doorAthletes.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

/**
 * "Entrada → Atleta" (12/12): el atleta pasa con el QR de su inscripción.
 * El puesto lo busca por DNI o nombre (`door-athletes`), le reenvía el QR o
 * confirma con motivo una inscripción pendiente u observada (`enable`).
 */

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const REG_ID = '44444444-4444-4444-8444-444444444444'
const PITBULL = 'pitbull-classic-2026'
const EVENT = {
  id: EVENT_ID,
  slug: PITBULL,
  title: 'Pitbull Classic',
  starts_at: '2026-12-12T12:00:00.000Z',
  requires_membership: true,
}

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

function stationSession({ eventSlug = PITBULL } = {}) {
  return {
    user: {
      id: 'puerta-1',
      email: 'puerta-1@plu.test',
      name: 'Puerta Uno',
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute'],
      eventId: EVENT_ID,
      eventSlug,
    },
  }
}

function registration(overrides = {}) {
  const { athlete, ...rest } = overrides
  return {
    id: REG_ID,
    status: 'confirmada',
    division: 'Open',
    category: '-83 kg',
    athlete: {
      id: 'ath-1',
      full_name: 'Valeria Núñez',
      email: 'valeria@example.com',
      status: 'activo',
      credential_token: 'tok-secreto-del-qr',
      document_id: '30.111.222',
      ...athlete,
    },
    event: EVENT,
    ...rest,
  }
}

function memoryMails() {
  const logs = new Map()
  return {
    async beginEmail(input) {
      if (logs.has(input.idempotencyKey)) {
        return { created: false, emailLog: logs.get(input.idempotencyKey) }
      }
      const emailLog = { id: input.idempotencyKey, status: 'sending', params: input.params }
      logs.set(input.idempotencyKey, emailLog)
      return { created: true, emailLog }
    },
    async completeEmail(id, patch) {
      const next = { ...logs.get(id), ...patch, id }
      logs.set(id, next)
      return next
    },
    async findSuppression() {
      return null
    },
  }
}

async function withApp(run, { session = stationSession(), rows = [registration()], current = true } = {}) {
  readSessionFromRequest.mockResolvedValue(session)
  const send = vi.fn().mockResolvedValue({ messageId: 'brevo-1' })
  const state = { rows }
  const credentials = {
    findEventBySlug: vi.fn(async (slug) => (slug === PITBULL ? EVENT : null)),
    searchEventRegistrations: vi.fn(async () => state.rows),
    findDoorRegistration: vi.fn(async (id) => state.rows.find((row) => row.id === id) ?? null),
    findRegistration: vi.fn(async (id) => state.rows.find((row) => row.id === id) ?? null),
    listMemberships: vi.fn(async (ids) =>
      current
        ? ids.map((id) => ({
            athlete_id: id,
            status: 'activa',
            start_date: '2026-01-01',
            expiration_date: '2027-12-31',
            member_code: 'PLU-1',
          }))
        : [],
    ),
  }
  const athleteRepository = {
    findEventSummary: async () => null,
    setRegistrationStatus: vi.fn(async (id, status) => {
      state.rows = state.rows.map((row) => (row.id === id ? { ...row, status } : row))
      return { id, status }
    }),
  }
  const app = createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    notificationRepository: memoryMails(),
    supabaseAdmin: null,
    ticketRepository: { resolveEventIdBySlug: vi.fn(async () => EVENT_ID) },
    athleteRepository,
    eventCredentialRepository: credentials,
    platformSettingsRepository: { get: async () => ({}) },
    brevo: { send, configured: true },
    env: { ...process.env, NODE_ENV: 'test', VITE_APP_URL: 'https://plu.test' },
  })
  const server = listen(app)
  try {
    const request = (method) => (path, body) =>
      fetch(`${server.url}/api/tickets${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    await run({
      get: request('GET'),
      post: request('POST'),
      send,
      credentials,
      athletes: athleteRepository,
    })
  } finally {
    await server.close()
  }
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('parseDoorAthleteQuery', () => {
  it('un DNI entero busca por sus variantes; uno corto no busca', () => {
    const parsed = parseDoorAthleteQuery('30.111.222')
    expect(parsed.kind).toBe('dni')
    expect(parsed.dniVariants).toContain('30111222')
    expect(parsed.dniVariants).toContain('30.111.222')
    expect(parseDoorAthleteQuery('301').kind).toBe('short')
  })

  it('el nombre acepta tildes y eñes sin que el puesto las tipee', () => {
    expect(parseDoorAthleteQuery('Valeria nunez')).toMatchObject({
      kind: 'name',
      words: ['valeria', 'nunez'],
      namePattern: '%v_l_r__%____z%',
    })
    expect(parseDoorAthleteQuery('va').kind).toBe('short')
    expect(parseDoorAthleteQuery('50%_x').kind).toBe('short')
  })
})

describe('GET /door-athletes/:eventSlug', () => {
  it('encuentra por nombre sin tildes y no expone DNI, mail ni el QR', async () => {
    await withApp(async ({ get, credentials }) => {
      const response = await get(`/door-athletes/${PITBULL}?q=${encodeURIComponent('valeria nunez')}`)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('no-store')
      const body = await response.json()
      expect(credentials.searchEventRegistrations).toHaveBeenCalledWith(
        EVENT_ID,
        expect.objectContaining({ kind: 'name' }),
      )
      expect(body.athletes).toEqual([
        {
          registrationId: REG_ID,
          fullName: 'Valeria Núñez',
          dniTail: '222',
          division: 'Open',
          category: '-83 kg',
          status: 'confirmada',
          membershipOk: true,
          hasEmail: true,
          emailHint: 'va•••@example.com',
        },
      ])
      const raw = JSON.stringify(body)
      expect(raw).not.toContain('30111222')
      expect(raw).not.toContain('valeria@example.com')
      expect(raw).not.toContain('tok-secreto-del-qr')
    })
  })

  it('el patrón amplio de la base se vuelve a filtrar: "val" no trae a otro apellido', async () => {
    await withApp(
      async ({ get }) => {
        const body = await (await get(`/door-athletes/${PITBULL}?q=valeria%20nunez`)).json()
        expect(body.athletes.map((row) => row.fullName)).toEqual(['Valeria Núñez'])
      },
      {
        rows: [
          registration(),
          registration({ id: 'reg-2', athlete: { id: 'ath-2', full_name: 'Valeria Nazar' } }),
        ],
      },
    )
  })

  it('una búsqueda corta no consulta la base', async () => {
    await withApp(async ({ get, credentials }) => {
      const body = await (await get(`/door-athletes/${PITBULL}?q=va`)).json()
      expect(body.athletes).toEqual([])
      expect(credentials.searchEventRegistrations).not.toHaveBeenCalled()
    })
  })

  it('el puesto de otro evento no busca en este', async () => {
    await withApp(
      async ({ get, credentials }) => {
        const response = await get(`/door-athletes/${PITBULL}?q=30111222`)
        expect(response.status).toBe(403)
        expect(credentials.searchEventRegistrations).not.toHaveBeenCalled()
      },
      { session: stationSession({ eventSlug: 'otro-evento' }) },
    )
  })
})

describe('POST /door-athletes/:eventSlug/:registrationId/enable', () => {
  it('confirmada: reenvía el QR por mail sin tocar la inscripción', async () => {
    await withApp(async ({ post, send, athletes }) => {
      const response = await post(`/door-athletes/${PITBULL}/${REG_ID}/enable`, {})
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.mail).toBe('sent')
      expect(body.athlete.status).toBe('confirmada')
      expect(athletes.setRegistrationStatus).not.toHaveBeenCalled()
      expect(send).toHaveBeenCalledTimes(1)
      expect(send.mock.calls[0][0].to).toBe('valeria@example.com')

      // El mismo día no se manda dos veces.
      const again = await (await post(`/door-athletes/${PITBULL}/${REG_ID}/enable`, {})).json()
      expect(again.mail).toBe('already')
      expect(send).toHaveBeenCalledTimes(1)
    })
  })

  it('observada: exige motivo, la confirma con responsable y manda el QR', async () => {
    await withApp(
      async ({ post, send, athletes }) => {
        const noReason = await post(`/door-athletes/${PITBULL}/${REG_ID}/enable`, {})
        expect(noReason.status).toBe(400)
        expect(athletes.setRegistrationStatus).not.toHaveBeenCalled()

        const response = await post(`/door-athletes/${PITBULL}/${REG_ID}/enable`, {
          reason: 'Mostró el pago de la inscripción',
        })
        expect(response.status).toBe(200)
        expect(athletes.setRegistrationStatus).toHaveBeenCalledWith(
          REG_ID,
          'confirmada',
          'Habilitada en la puerta: Mostró el pago de la inscripción',
          'Puerta Uno · puerta-1@plu.test',
        )
        expect((await response.json()).mail).toBe('sent')
        expect(send).toHaveBeenCalledTimes(1)
      },
      { rows: [registration({ status: 'observada' })] },
    )
  })

  it('sin afiliación vigente no se habilita: la puerta lo rechazaría igual', async () => {
    await withApp(
      async ({ post, athletes, send }) => {
        const response = await post(`/door-athletes/${PITBULL}/${REG_ID}/enable`, {
          reason: 'Dice que pagó',
        })
        expect(response.status).toBe(409)
        expect((await response.json()).code).toBe('membership_required')
        expect(athletes.setRegistrationStatus).not.toHaveBeenCalled()
        expect(send).not.toHaveBeenCalled()
      },
      { rows: [registration({ status: 'observada' })], current: false },
    )
  })

  it('cancelada no se reabre desde la puerta', async () => {
    await withApp(
      async ({ post, athletes }) => {
        const response = await post(`/door-athletes/${PITBULL}/${REG_ID}/enable`, {
          reason: 'Vino igual',
        })
        expect(response.status).toBe(409)
        expect(athletes.setRegistrationStatus).not.toHaveBeenCalled()
      },
      { rows: [registration({ status: 'cancelada' })] },
    )
  })

  it('una inscripción de otro evento no existe para este puesto', async () => {
    await withApp(
      async ({ post, athletes }) => {
        const response = await post(`/door-athletes/${PITBULL}/${REG_ID}/enable`, {})
        expect(response.status).toBe(404)
        expect(athletes.setRegistrationStatus).not.toHaveBeenCalled()
      },
      { rows: [registration({ event: { ...EVENT, id: 'otro', slug: 'otro-evento' } })] },
    )
  })

  it('sin mail cargado la habilita igual y avisa que no hubo envío', async () => {
    await withApp(
      async ({ post, send }) => {
        const body = await (
          await post(`/door-athletes/${PITBULL}/${REG_ID}/enable`, { reason: 'Pagó en efectivo' })
        ).json()
        expect(body.mail).toBe('skipped')
        expect(body.athlete).toMatchObject({ status: 'confirmada', hasEmail: false, emailHint: '' })
        expect(send).not.toHaveBeenCalled()
      },
      { rows: [registration({ status: 'pendiente_pago', athlete: { email: null } })] },
    )
  })
})
