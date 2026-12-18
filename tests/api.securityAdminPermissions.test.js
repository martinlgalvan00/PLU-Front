import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

/**
 * "Administrador de Seguridad" (coordinador_seguridad) tal como quedó en la
 * base real el 12/12/2026: auditoría de la puerta y habilitar entradas de SU
 * evento, como el puesto (todo Seguridad aprueba QRs, decisión del usuario).
 * Sigue sin Finanzas: no lista órdenes ni ve su traza en Cobros. Los permisos
 * son los de la fila del rol en la base (src/lib/permissions.js los alinea;
 * migración 20280126120000).
 */
const ROLE_PERMISSIONS_IN_PRODUCTION = [
  'admin.checkin.audit',
  'admin.checkin.execute',
  'admin.checkin.override',
  'admin.event_team.write',
  'admin.events.read',
  'admin.tickets.enable',
]

const EVENT_ID = 'e1111111-1111-4111-8111-111111111111'
const ORDER_ID = 'f2222222-2222-4222-8222-222222222222'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

function securityAdmin() {
  return {
    user: {
      id: 'coord-1',
      email: 'coord@plu.test',
      role: 'operador_plu_arg',
      roleLabel: 'Administrador de Seguridad',
      permissions: ROLE_PERMISSIONS_IN_PRODUCTION,
      eventScoped: true,
      eventAccess: [{ eventId: EVENT_ID, eventSlug: 'pitbull' }],
    },
  }
}

/** Supabase que contesta vacío a todo: lo que se prueba es la autorización. */
function emptySupabase() {
  const builder = {}
  const result = Promise.resolve({ data: [], error: null })
  for (const name of ['select', 'eq', 'neq', 'in', 'is', 'not', 'gte', 'lte', 'order', 'limit', 'range', 'like', 'ilike']) {
    builder[name] = () => builder
  }
  builder.maybeSingle = async () => ({ data: null, error: null })
  builder.single = async () => ({ data: null, error: null })
  builder.then = (resolve, reject) => result.then(resolve, reject)
  return {
    from: () => builder,
    rpc: async () => ({ data: null, error: null }),
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) },
  }
}

async function request(method, path, body) {
  const server = listen(
    createApp({
      prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
      supabaseAdmin: emptySupabase(),
      ticketRepository: {
        resolveEventIdBySlug: async (slug) => (slug === 'pitbull' ? EVENT_ID : null),
      },
      env: { ...process.env, NODE_ENV: 'test' },
    }),
  )
  try {
    const response = await fetch(`${server.url}${path}`, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    return response.status
  } finally {
    await server.close()
  }
}

afterEach(() => vi.clearAllMocks())

describe('Administrador de Seguridad: puerta y entradas de su evento sí, Finanzas no', () => {
  it.each([
    ['tablero', '/api/tickets/checkin/command-center/pitbull'],
    ['informe de escaneos', '/api/tickets/checkin/scan-report/pitbull'],
    ['planilla de puerta', '/api/events/pitbull/door-sheet'],
  ])('pasa la autorización del %s de su evento', async (_name, path) => {
    readSessionFromRequest.mockResolvedValue(securityAdmin())
    const status = await request('GET', path)
    expect(status).not.toBe(401)
    expect(status).not.toBe(403)
  })

  it.each([
    ['tablero', '/api/tickets/checkin/command-center/otro-evento'],
    ['informe de escaneos', '/api/tickets/checkin/scan-report/otro-evento'],
    ['planilla de puerta', '/api/events/otro-evento/door-sheet'],
  ])('no ve el %s de otro evento', async (_name, path) => {
    readSessionFromRequest.mockResolvedValue(securityAdmin())
    expect(await request('GET', path)).toBe(403)
  })

  it.each([
    ['acreditar una orden', 'POST', `/api/tickets/orders/${ORDER_ID}/approve`, {}],
    ['ver el comprobante', 'GET', `/api/tickets/orders/${ORDER_ID}/proof`],
    ['abrir el link del comprobante', 'GET', `/api/tickets/orders/${ORDER_ID}/proof-url`],
  ])('puede %s, como el puesto', async (_name, method, path, body) => {
    readSessionFromRequest.mockResolvedValue(securityAdmin())
    const status = await request(method, path, body)
    expect(status).not.toBe(401)
    expect(status).not.toBe(403)
  })

  it.each([
    ['listar las órdenes de Cobros', '/api/tickets/orders'],
    ['ver la traza de una orden', `/api/tickets/orders/${ORDER_ID}/trace`],
  ])('no puede %s: Finanzas sigue cerrada', async (_name, path) => {
    readSessionFromRequest.mockResolvedValue(securityAdmin())
    expect(await request('GET', path)).toBe(403)
  })

  it('sin admin.tickets.enable no acredita: el permiso es lo que lo abre', async () => {
    const session = securityAdmin()
    session.user.permissions = ROLE_PERMISSIONS_IN_PRODUCTION.filter(
      (key) => key !== 'admin.tickets.enable',
    )
    readSessionFromRequest.mockResolvedValue(session)
    expect(await request('POST', `/api/tickets/orders/${ORDER_ID}/approve`, {})).toBe(403)
  })
})
