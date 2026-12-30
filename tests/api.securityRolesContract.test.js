import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { concretePath, listRoutes } from './helpers/expressRoutes.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * CONTRATO DE LOS ROLES DE SEGURIDAD SOBRE TODAS LAS RUTAS.
 *
 * Recorre cada ruta del API con una sesión de puerta (`seguridad_plu_arg`) y con
 * una de Administrador de Seguridad (`coordinador_seguridad`). Cuenta como
 * "alcanzada" toda ruta protegida por sesión de staff que no responde 401 ni 403
 * (un 400 o un 404 del handler quiere decir que el guard ya dejó pasar).
 *
 * Las listas de abajo son exactas: si una ruta nueva se abre para estos roles
 * sin pasar por acá, el test falla; si una de la lista se cierra, también, para
 * que la lista no quede vieja. Es el complemento de api.eventScopeContract
 * (organizador) para las dos cuentas que el día del evento tienen los guardias.
 */
const EVENT = { eventId: '11111111-1111-4111-8111-111111111111', eventSlug: 'torneo-a-2026' }

// El teléfono del guardia: el puesto, su foto, la cola sin señal, el estado de
// una operación idempotente y las claves públicas para validar QR firmados.
const DOOR_ALLOWED = [
  'GET /api/ticket-credentials/keys',
  'GET /api/tickets/checkin/operations/:key',
  'GET /api/tickets/checkin/station/:eventSlug',
  'GET /api/tickets/checkin/station/:eventSlug/allowlist',
  // Lista de respaldo en PDF (feat/puesto-lista-pdf): sólo su evento y su
  // zona, últimos 4 del DNI, 6 descargas cada 10 min y auditada antes de salir.
  'GET /api/tickets/checkin/station/:eventSlug/door-list',
  'GET /api/tickets/checkin/station/portrait',
  'POST /api/tickets/checkin/station',
  'POST /api/tickets/checkin/station/sync',
  // Venta en puerta (12/12): vender, habilitar con comprobante y descartar,
  // siempre sobre el evento asignado (tests/api.doorSale.test.js).
  'POST /api/tickets/orders/:orderId/door-approve',
  'POST /api/tickets/orders/:orderId/door-discard',
  'POST /api/tickets/orders/manual',
  // Aprobar QRs (12/12): la fila de compras manuales de su evento, la foto,
  // aprobar, reenviar el QR y corregir el mail (tests/api.doorQueue.test.js).
  'GET /api/tickets/door-queue/:eventSlug',
  'GET /api/tickets/orders/:orderId/door-proof',
  'POST /api/tickets/orders/:orderId/door-enable',
  'POST /api/tickets/orders/:orderId/door-proof-upload',
  'POST /api/tickets/orders/:orderId/door-resend',
  'POST /api/tickets/orders/:orderId/door-email',
  // Compartir entrada (12/12): los pases de una compra aprobada, auditado.
  'POST /api/tickets/orders/:orderId/door-passes',
  // Dar de baja (12/12, pedido del usuario): rechazar una compra pendiente,
  // anular una entrada aprobada y deshacerlo, sobre su evento.
  'POST /api/tickets/orders/:orderId/door-reject',
  'POST /api/tickets/orders/:orderId/door-cancel',
  'POST /api/tickets/orders/:orderId/door-reinstate',
  // Alta sin cargo de entrenador o espectador, también sobre su evento.
  'POST /api/tickets/orders/door-courtesy',
  // Entrada → Atleta: buscar al competidor, reenviarle el QR o confirmar su
  // inscripción con motivo, sobre su evento (tests/api.doorAthletes.test.js).
  'GET /api/tickets/door-athletes/:eventSlug',
  'GET /api/tickets/door-person/:eventSlug',
  'POST /api/tickets/door-athletes/:eventSlug/:registrationId/enable',
  // Pulso "¿Está todo OK?" cada 40 min: contesta y lee el último pedido; no ve el tablero.
  'POST /api/tickets/checkin/pulse',
  'GET /api/tickets/checkin/pulse/:eventSlug/request',
]

// Administrador de Seguridad del evento. Todo filtra por el evento asignado
// (api.eventScopeContract, api.eventScopeTeam, coordinatorEventScope).
const COORDINATOR_ALLOWED = [
  // Cuenta propia.
  'GET /api/tickets/mine',
  'POST /api/auth/athlete-session',
  'POST /api/auth/me/email',
  'POST /api/auth/me/password',
  // Panel del evento: resumen, estructura y vendidas (sin montos: c80b0a90).
  'GET /api/events/',
  'GET /api/platform-settings/',
  'GET /api/tickets/',
  // Equipo de puerta: cuentas, links, actividad y zonas.
  'GET /api/auth/security-users',
  'GET /api/auth/security-users/:userId/access-link',
  'GET /api/auth/security-users/access-activity',
  'PATCH /api/auth/security-users/:userId/profile',
  'PATCH /api/auth/security-users/:userId/status',
  'POST /api/auth/security-users',
  'POST /api/auth/security-users/:userId/access-link',
  'POST /api/auth/security-users/bulk',
  'POST /api/auth/security-users/deactivate-all',
  'GET /api/security-zones/',
  'POST /api/security-zones/',
  'POST /api/security-zones/preset',
  'PATCH /api/security-zones/:zoneId',
  'DELETE /api/security-zones/:zoneId',
  'PATCH /api/security-zones/members/:userId',
  // Puerta y su control: escaneo, búsqueda, código de atleta, planilla, rastro e incidentes.
  'GET /api/tickets/credentials/:code/portrait',
  'POST /api/tickets/checkin/:qrToken',
  'POST /api/tickets/checkin/:qrToken/addons/:addonId/redeem',
  'POST /api/tickets/checkin/by-ticket/:ticketId',
  'POST /api/tickets/checkin/incidents',
  'POST /api/tickets/checkin/lookup',
  // Pulso del equipo: contesta, mira el tablero de Métricas y cierra problemas.
  'POST /api/tickets/checkin/pulse',
  'GET /api/tickets/checkin/pulse/:eventSlug',
  'GET /api/tickets/checkin/pulse/:eventSlug/request',
  'POST /api/tickets/checkin/pulse/:eventSlug/request',
  'POST /api/tickets/checkin/pulse/:eventSlug/:pulseId/resolve',
  'POST /api/tickets/checkin/paper',
  'POST /api/tickets/checkin/preview',
  'POST /api/tickets/checkin/scan-events',
  'POST /api/tickets/checkin/trail',
  'POST /api/tickets/door-code/athlete',
  // Venta en puerta (12/12): vender, habilitar con comprobante y descartar,
  // siempre sobre el evento asignado (tests/api.doorSale.test.js).
  'POST /api/tickets/orders/:orderId/door-approve',
  'POST /api/tickets/orders/:orderId/door-discard',
  'POST /api/tickets/orders/manual',
  // Aprobar QRs (12/12): la fila de compras manuales de su evento, la foto,
  // aprobar, reenviar el QR y corregir el mail (tests/api.doorQueue.test.js).
  'GET /api/tickets/door-queue/:eventSlug',
  'GET /api/tickets/orders/:orderId/door-proof',
  'POST /api/tickets/orders/:orderId/door-enable',
  'POST /api/tickets/orders/:orderId/door-proof-upload',
  'POST /api/tickets/orders/:orderId/door-resend',
  'POST /api/tickets/orders/:orderId/door-email',
  // Compartir entrada (12/12): los pases de una compra aprobada, auditado.
  'POST /api/tickets/orders/:orderId/door-passes',
  // Dar de baja (12/12, pedido del usuario): rechazar una compra pendiente,
  // anular una entrada aprobada y deshacerlo, sobre su evento.
  'POST /api/tickets/orders/:orderId/door-reject',
  'POST /api/tickets/orders/:orderId/door-cancel',
  'POST /api/tickets/orders/:orderId/door-reinstate',
  // Alta sin cargo de entrenador o espectador, también sobre su evento.
  'POST /api/tickets/orders/door-courtesy',
  // Entrada → Atleta: buscar al competidor, reenviarle el QR o confirmar su
  // inscripción con motivo, sobre su evento (tests/api.doorAthletes.test.js).
  'GET /api/tickets/door-athletes/:eventSlug',
  'GET /api/tickets/door-person/:eventSlug',
  'POST /api/tickets/door-athletes/:eventSlug/:registrationId/enable',
  // Habilitar entradas (12/12, migración 20280126120000): lo mismo que el
  // puesto sobre una orden de su evento -- acreditar, rechazar, reabrir,
  // saldar y ver el comprobante. Cobros sigue afuera
  // (tests/api.securityAdminPermissions.test.js).
  'GET /api/tickets/orders/:orderId/proof',
  'GET /api/tickets/orders/:orderId/proof-url',
  'POST /api/tickets/orders/:orderId/approve',
  'POST /api/tickets/orders/:orderId/reject',
  'POST /api/tickets/orders/:orderId/reopen',
  'POST /api/tickets/orders/:orderId/settle',
  // Reenviar el QR desde «Vendidas» (12/12, pedido del usuario). Corregir el
  // mail y dar de baja desde el panel siguen siendo de Finanzas.
  'POST /api/tickets/orders/:orderId/resend',
  'POST /api/tickets/registrations/:registrationId/checkin',
  // Control del evento: lista sin señal, tablero, informe de escaneos y planilla (#184).
  'GET /api/tickets/allowlist/:eventSlug',
  'GET /api/tickets/checkin/command-center/:eventSlug',
  'GET /api/tickets/checkin/scan-report/:eventSlug',
  'GET /api/events/:eventSlug/door-sheet',
  // Habilitados de la entrada en calor de SU evento (admin.event_team.write,
  // assertEventAccess del slug: tests/api.warmupPasses.test.js).
  'GET /api/events/:eventSlug/warmup-passes',
  'GET /api/events/:eventSlug/warmup-passes/candidates',
  'PUT /api/events/:eventSlug/warmup-passes/:athleteId',
  'DELETE /api/events/:eventSlug/warmup-passes/:athleteId',
  // Vigencia de una entrada puntual (admin.checkin.override).
  'PUT /api/tickets/:ticketId/access-override',
  // Sin plata (10/12, decisión del usuario): comprobantes y aprobar, rechazar,
  // reabrir o saldar órdenes quedan en Finanzas. Si alguna vuelve a esta lista,
  // es porque alguien le devolvió admin.tickets.enable al rol.
]

function supabaseDouble() {
  const rows = { data: [], error: null }
  const eventRow = {
    id: EVENT.eventId,
    slug: EVENT.eventSlug,
    title: 'Torneo A',
    status: 'published',
    // Relativo al reloj: con fechas fijas, el puesto quedaba cerrado al
    // terminar el evento (410 security_event_closed) y el test fallaba solo.
    starts_at: new Date(Date.now() - 24 * 3600_000).toISOString(),
    ends_at: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
  }
  const chain = (table) => {
    const q = {
      select: () => q,
      order: () => q,
      eq: () => q,
      in: () => q,
      is: () => q,
      or: () => q,
      not: () => q,
      gte: () => q,
      lte: () => q,
      like: () => q,
      limit: () => q,
      range: () => q,
      maybeSingle: async () => ({ data: table === 'events' ? eventRow : null, error: null }),
      single: async () => ({ data: table === 'events' ? eventRow : null, error: null }),
      then: (resolve, reject) => Promise.resolve(rows).then(resolve, reject),
    }
    return q
  }
  return {
    from: vi.fn(chain),
    rpc: vi.fn(async () => ({ data: null, error: null })),
    storage: { from: () => ({ list: async () => ({ data: [], error: null }) }) },
  }
}

// Los parámetros del evento van con el evento ASIGNADO: con un slug inventado,
// toda ruta por evento daría 403 por "otro evento" y el contrato no vería si el
// permiso alcanza. El resto de los parámetros quedan de ejemplo (404 del handler).
function assignedEvent(path) {
  return path.replace(/:(eventSlug|slug)\b/g, EVENT.eventSlug).replace(/:eventId\b/g, EVENT.eventId)
}

// Cada pedido sale de una IP distinta. El recorrido manda cientos de requests y
// con una sola IP agotaba el cupo de escritura: el 429 no es ni 401 ni 403, así
// que una ruta podía figurar como alcanzada sin serlo, y las siguientes se
// salteaban sin revisar.
let probeCount = 0
function nextClientIp() {
  probeCount += 1
  return `10.${(probeCount >> 16) & 255}.${(probeCount >> 8) & 255}.${probeCount & 255}`
}

async function probe(baseUrl, route, cookie) {
  const response = await fetch(`${baseUrl}${concretePath(assignedEvent(route.path))}`, {
    method: route.method,
    headers: { ...authHeaders(cookie), 'x-vercel-forwarded-for': nextClientIp() },
    body: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(route.method) ? '{}' : undefined,
    redirect: 'manual',
  })
  let body = null
  try {
    body = await response.json()
  } catch {
    // sin JSON
  }
  return { status: response.status, code: body?.code ?? null }
}

/** Rutas protegidas por sesión de staff a las que la cuenta llega (ni 401 ni 403). */
async function reachableRoutes(user) {
  const prisma = createPrismaDouble([user])
  const app = createApp({ prisma, supabaseAdmin: supabaseDouble() })
  const { routes, unmatched } = listRoutes(app)
  const target = listen(app)
  try {
    expect(unmatched).toEqual([])
    const { cookie } = await loginStaff(target.url, {
      email: user.email,
      eventSlug: EVENT.eventSlug,
    })
    const reached = []
    let protectedCount = 0
    for (const route of routes) {
      const anonymous = await probe(target.url, route, null)
      expect(anonymous.status, `${route.method} ${route.path} sin cupo`).not.toBe(429)
      if (anonymous.status !== 401) continue
      const result = await probe(target.url, route, cookie)
      expect(result.status, `${route.method} ${route.path} sin cupo`).not.toBe(429)
      if (result.status === 401) continue
      protectedCount += 1
      if (result.status !== 403) reached.push(`${route.method} ${route.path}`)
    }
    return { reached: reached.sort(), protectedCount }
  } finally {
    await target.close()
  }
}

describe('contrato de los roles de Seguridad sobre TODAS las rutas', () => {
  it('la cuenta de puerta solo llega a las rutas del puesto', async () => {
    const door = await buildStaffUser({
      role: 'seguridad_plu_arg',
      email: 'puerta-contrato@plu.test',
      ...EVENT,
    })
    const { reached, protectedCount } = await reachableRoutes(door)
    expect(protectedCount).toBeGreaterThan(200)
    expect(reached).toEqual([...DOOR_ALLOWED].sort())
  }, 240_000)

  it('el Administrador de Seguridad solo llega a la lista revisada', async () => {
    const coordinator = await buildStaffUser({
      email: 'coord-contrato@plu.test',
      eventAccess: [EVENT],
      accessRoleKey: 'coordinador_seguridad',
      accessRoleName: 'Administrador de Seguridad',
    })
    const { reached, protectedCount } = await reachableRoutes(coordinator)
    expect(protectedCount).toBeGreaterThan(200)
    expect(reached).toEqual([...COORDINATOR_ALLOWED].sort())
  }, 240_000)
})
