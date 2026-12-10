import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { createSupabaseTicketRepository } from '../server/modules/ticketing/supabaseTicketRepository.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Verificación por código en la puerta (`POST /api/tickets/checkin/lookup`) y
 * la forma del token en las rutas del QR. La búsqueda no decide nada: devuelve
 * la credencial para que el cliente siga por el carril del escaneo.
 */

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const MATCH = {
  kind: 'ticket',
  code: '6f1c1e0e-8f6b-4d7a-9a63-1d3b7b2a9c11',
  ticketCode: 'TCK-00000412',
  name: 'Ana Torres',
  document: '30111222',
  label: 'Entrada general',
  status: 'pagada',
}

async function withApp(run, { role = 'admin_maximal', repository = {} } = {}) {
  const staff = await buildStaffUser({ role, email: `${role}@lookup.test` })
  const repo = {
    resolveEventIdBySlug: vi.fn().mockResolvedValue(EVENT_ID),
    lookupCheckinCredentials: vi.fn().mockResolvedValue([MATCH]),
    verify: vi.fn(),
    checkIn: vi.fn(),
    ...repository,
  }
  const server = listen(
    createApp({
      prisma: createPrismaDouble([staff]),
      supabaseAdmin: null,
      ticketRepository: repo,
      platformSettingsRepository: { get: async () => ({}) },
      env: { ...process.env, NODE_ENV: 'test' },
    }),
  )
  try {
    const { cookie } = await loginStaff(server.url, { email: staff.email })
    const post = (path, body = {}) =>
      fetch(`${server.url}${path}`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify(body),
      })
    await run({ post, repo, server })
  } finally {
    await server.close()
  }
}

describe('POST /api/tickets/checkin/lookup', () => {
  it('el staff autorizado busca por número de entrada dentro del evento', async () => {
    await withApp(async ({ post, repo }) => {
      const response = await post('/api/tickets/checkin/lookup', {
        eventSlug: 'pitbull-classic-2026',
        ticketCode: 'tck-00000412',
      })
      expect(response.status).toBe(200)
      expect((await response.json()).matches).toEqual([MATCH])
      expect(repo.lookupCheckinCredentials).toHaveBeenCalledWith(EVENT_ID, {
        ticketCode: 'TCK-00000412',
        dni: null,
      })
    })
  })

  it('normaliza el DNI con puntos', async () => {
    await withApp(async ({ post, repo }) => {
      const response = await post('/api/tickets/checkin/lookup', {
        eventSlug: 'pitbull-classic-2026',
        dni: '30.111.222',
      })
      expect(response.status).toBe(200)
      expect(repo.lookupCheckinCredentials).toHaveBeenCalledWith(EVENT_ID, {
        ticketCode: null,
        dni: '30111222',
      })
    })
  })

  it.each([
    ['sin código ni DNI', { eventSlug: 'pitbull-classic-2026' }],
    [
      'con los dos a la vez',
      { eventSlug: 'pitbull-classic-2026', ticketCode: 'TCK-00000412', dni: '30111222' },
    ],
    ['un código mal formado', { eventSlug: 'pitbull-classic-2026', ticketCode: '412' }],
    ['un DNI corto', { eventSlug: 'pitbull-classic-2026', dni: '123' }],
  ])('rechaza %s sin consultar la base', async (_label, body) => {
    await withApp(async ({ post, repo }) => {
      const response = await post('/api/tickets/checkin/lookup', body)
      expect(response.status).toBe(400)
      expect(repo.lookupCheckinCredentials).not.toHaveBeenCalled()
    })
  })

  it('no responde a una cuenta sin permiso de puerta', async () => {
    await withApp(
      async ({ post, repo }) => {
        const response = await post('/api/tickets/checkin/lookup', {
          eventSlug: 'pitbull-classic-2026',
          dni: '30111222',
        })
        expect(response.status).toBe(403)
        expect(repo.lookupCheckinCredentials).not.toHaveBeenCalled()
      },
      { role: 'operador_plu_arg' },
    )
  })

  it('no devuelve el código dictado, y los números que no existen suman al freno (auditoría 10/12)', async () => {
    const lookupCheckinCredentials = vi.fn().mockResolvedValue([{ ...MATCH, gateCode: 'K4M-7QP' }])
    await withApp(
      async ({ post }) => {
        const found = await post('/api/tickets/checkin/lookup', { eventSlug: 'pitbull-classic-2026', ticketCode: 'TCK-00000412' })
        expect(found.status).toBe(200)
        expect((await found.json()).matches[0]).not.toHaveProperty('gateCode')

        lookupCheckinCredentials.mockResolvedValue([])
        const statuses = []
        for (let index = 0; index < 13; index += 1) {
          const miss = await post('/api/tickets/checkin/lookup', {
            eventSlug: 'pitbull-classic-2026',
            ticketCode: `TCK-${String(90000 + index).padStart(8, '0')}`,
          })
          statuses.push(miss.status)
        }
        expect(statuses.slice(0, 12).every((status) => status === 200)).toBe(true)
        expect(statuses[12]).toBe(429)
      },
      // Último del archivo: el freno es por cuenta y dura 30 s.
      { repository: { lookupCheckinCredentials } },
    )
  })
})

describe('forma del token del QR (repositorio)', () => {
  it('un código que no es UUID es "no encontrada" y no llega a la base', async () => {
    const rpc = vi.fn()
    const from = vi.fn()
    const repo = createSupabaseTicketRepository({ rpc, from })
    await expect(repo.verify('TCK-00000412')).rejects.toMatchObject({ status: 404 })
    expect(await repo.locateTicketForCheckIn('30111222')).toBeNull()
    expect(rpc).not.toHaveBeenCalled()
    expect(from).not.toHaveBeenCalled()
  })
})
