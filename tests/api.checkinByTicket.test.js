import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * POST /api/tickets/checkin/by-ticket/:ticketId — la cola sin señal del panel
 * (lista offline v2, sin el token del QR) sincroniza por id de entrada. Si
 * esta ruta se rompe, los ingresos guardados sin señal se cierran como
 * "entrada no encontrada" y se pierden.
 */

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const TICKET_ID = 'c3333333-3333-4333-8333-333333333333'
const QR_TOKEN = 'b2222222-2222-4222-8222-222222222222'

function session(permissions = ['admin.checkin.execute', 'admin.checkin.override']) {
  return { user: { id: 'puerta-1', email: 'puerta-1@plu.test', permissions } }
}

function appWith(repo = {}) {
  const checkIn = vi.fn(async (token) => ({ ticket: { qr_token: token }, checkIn: { id: 'in-1' } }))
  const app = createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    ticketRepository: {
      findQrTokenByTicketId: vi.fn(async (id) => (id === TICKET_ID ? QR_TOKEN : null)),
      verify: vi.fn(async () => ({ ticket: { id: TICKET_ID, event_id: EVENT_ID, status: 'pagada' } })),
      checkIn,
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
  return { app, checkIn }
}

function post(server, path, body) {
  return fetch(`${server.url}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-PLU-Request': 'browser' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
}

async function withServer(app, run) {
  const server = listen(app)
  try {
    await run(server)
  } finally {
    await server.close()
  }
}

afterEach(() => vi.clearAllMocks())

describe('POST /api/tickets/checkin/by-ticket/:ticketId', () => {
  it('busca el token de la entrada y registra el ingreso con la misma RPC que el QR', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const { app, checkIn } = appWith()
    await withServer(app, async (server) => {
      const response = await post(server, `/api/tickets/checkin/by-ticket/${TICKET_ID}`)
      expect(response.status).toBe(200)
      expect(checkIn).toHaveBeenCalledTimes(1)
      expect(checkIn.mock.calls[0][0]).toBe(QR_TOKEN)
    })
  })

  it('un id que no es UUID responde 400 sin tocar la base', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const findQrTokenByTicketId = vi.fn()
    const { app, checkIn } = appWith({ findQrTokenByTicketId })
    await withServer(app, async (server) => {
      const response = await post(server, '/api/tickets/checkin/by-ticket/no-es-un-uuid')
      expect(response.status).toBe(400)
      expect(findQrTokenByTicketId).not.toHaveBeenCalled()
      expect(checkIn).not.toHaveBeenCalled()
    })
  })

  it('una entrada que no existe responde 404 PLU02 (la cola la cierra como no encontrada)', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const { app, checkIn } = appWith()
    await withServer(app, async (server) => {
      const response = await post(server, '/api/tickets/checkin/by-ticket/d4444444-4444-4444-8444-444444444444')
      expect(response.status).toBe(404)
      expect(await response.json()).toMatchObject({ code: 'PLU02' })
      expect(checkIn).not.toHaveBeenCalled()
    })
  })

  it('no admite ingreso forzado, aunque la cuenta tenga permiso de excepción', async () => {
    readSessionFromRequest.mockResolvedValue(session())
    const { app, checkIn } = appWith()
    await withServer(app, async (server) => {
      const response = await post(server, `/api/tickets/checkin/by-ticket/${TICKET_ID}`, {
        force: 'validity',
        reason: 'Vino el día equivocado',
      })
      expect(response.status).toBe(400)
      expect(checkIn).not.toHaveBeenCalled()
    })
  })

  it('sin permiso de puerta responde 403', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.payments.read']))
    const { app, checkIn } = appWith()
    await withServer(app, async (server) => {
      const response = await post(server, `/api/tickets/checkin/by-ticket/${TICKET_ID}`)
      expect(response.status).toBe(403)
      expect(checkIn).not.toHaveBeenCalled()
    })
  })
})
