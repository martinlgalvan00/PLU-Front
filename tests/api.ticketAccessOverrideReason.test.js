import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

// 13/12: diez entrenadores con el pase de 1 día usado el sábado se habilitaron
// por script. «Habilitar para hoy» lo hace el Administrador de Seguridad desde
// el rechazo en la puerta, con la misma vigencia individual del informe de
// escaneos y el motivo en la auditoría.

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const TICKET_ID = 'c3333333-3333-4333-8333-333333333333'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

function session(role, permissions) {
  return {
    user: {
      id: `${role}-1`,
      email: `${role}@plu.test`,
      role,
      permissions,
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      securityZone: { name: 'Puerta principal', scope: 'gate_tickets' },
    },
  }
}

const DOOR = session('seguridad_plu_arg', [
  'admin.checkin.execute',
  'admin.checkin.override',
  'admin.events.read',
  'admin.tickets.enable',
])
const COORDINATOR = session('coordinador_seguridad', [
  'admin.checkin.audit',
  'admin.checkin.execute',
  'admin.checkin.override',
  'admin.event_team.write',
  'admin.events.read',
  'admin.tickets.enable',
])

function appWith(repo = {}) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    ticketRepository: {
      resolveTicketById: vi.fn(async (id) => (id === TICKET_ID ? { id: TICKET_ID, event_id: EVENT_ID } : null)),
      setAccessOverride: vi.fn(async () => ({ ticket: { id: TICKET_ID } })),
      ...repo,
    },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

function enable(server, body) {
  return fetch(`${server.url}/api/tickets/${TICKET_ID}/access-override`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  })
}

const WINDOW = { enabled: true, validFrom: '2026-12-13T15:00:00.000Z', validUntil: '2026-12-14T02:59:59.999Z' }

afterEach(() => vi.clearAllMocks())

describe('vigencia individual con motivo', () => {
  it('el Administrador de Seguridad habilita y el motivo queda en el actor de la auditoría', async () => {
    readSessionFromRequest.mockResolvedValue(COORDINATOR)
    const setAccessOverride = vi.fn(async () => ({ ticket: { id: TICKET_ID } }))
    const server = listen(appWith({ setAccessOverride }))
    try {
      const response = await enable(server, { ...WINDOW, reason: '  Entrenador, pase usado el sábado  ' })
      expect(response.status).toBe(200)
      expect(setAccessOverride).toHaveBeenCalledWith(
        TICKET_ID,
        { enabled: true, validFrom: WINDOW.validFrom, validUntil: WINDOW.validUntil },
        'coordinador_seguridad-1:coordinador_seguridad@plu.test · motivo: Entrenador, pase usado el sábado',
      )
    } finally {
      await server.close()
    }
  })

  it('sin motivo el actor queda como siempre (informe de escaneos)', async () => {
    readSessionFromRequest.mockResolvedValue(COORDINATOR)
    const setAccessOverride = vi.fn(async () => ({ ticket: { id: TICKET_ID } }))
    const server = listen(appWith({ setAccessOverride }))
    try {
      expect((await enable(server, WINDOW)).status).toBe(200)
      expect(setAccessOverride.mock.calls[0][2]).toBe('coordinador_seguridad-1:coordinador_seguridad@plu.test')
    } finally {
      await server.close()
    }
  })

  it('un motivo de menos de 3 letras se rechaza sin tocar la entrada', async () => {
    readSessionFromRequest.mockResolvedValue(COORDINATOR)
    const setAccessOverride = vi.fn()
    const server = listen(appWith({ setAccessOverride }))
    try {
      expect((await enable(server, { ...WINDOW, reason: ' a ' })).status).toBe(400)
      expect(setAccessOverride).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('la cuenta de Seguridad común no puede habilitar', async () => {
    readSessionFromRequest.mockResolvedValue(DOOR)
    const setAccessOverride = vi.fn()
    const server = listen(appWith({ setAccessOverride }))
    try {
      expect((await enable(server, { ...WINDOW, reason: 'Entrenador' })).status).toBe(403)
      expect(setAccessOverride).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})
