import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { loadDoorSheet } from '../server/modules/events/doorSheet.js'
import { documentLast4, projectStationDoorList } from '../server/modules/checkin/stationDoorList.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

vi.mock('../server/modules/events/doorSheet.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadDoorSheet: vi.fn(),
}))

/*
 * Lista de respaldo del puesto (cuarta vía, decisión del 10/12/2026): cada
 * guardia la baja en PDF al teléfono. Lo que se exige: sólo los últimos cuatro
 * del DNI, nada de mail ni teléfono, sólo habilitados de la zona de la cuenta,
 * auditada antes de responder, sin caché y con freno por cuenta.
 */

const EVENT_ID = 'a1111111-1111-4111-8111-111111111111'
const headers = { Origin: 'http://localhost:5173', 'X-PLU-Request': 'browser' }

const openEvent = {
  id: EVENT_ID,
  slug: 'torneo-a',
  ends_at: '2000-01-01T12:00:00Z',
  event_days: [{ date: '2099-12-06' }],
}

// Filas como las arma `assembleDoorSheet`, con campos de más que nunca
// tienen que llegar al teléfono.
const SHEET_ROWS = [
  {
    kind: 'ticket',
    ref: 'TCK-00012',
    name: 'Ana Ruiz',
    documentId: '30.123.456',
    email: 'ana@correo.test',
    phone: '+54 11 5555-0000',
    typeName: 'Entrada general',
    status: 'pagada',
    gateCode: 'K4M-7QP',
    ticketCode: 'TCK-00012',
    credentialScopes: ['gate_tickets'],
    access: { mode: 'all' },
    competesDay: null,
    checkIns: [{ at: '2099-12-06T13:05:00Z', gate: 'Puerta general' }],
  },
  {
    kind: 'ticket',
    ref: 'TCK-00013',
    name: 'Bruno Sosa',
    documentId: '28999111',
    typeName: 'Entrada general',
    status: 'pendiente',
    gateCode: 'R8T-2WX',
    credentialScopes: ['gate_tickets'],
    access: { mode: 'all' },
    checkIns: [],
  },
  {
    kind: 'ticket',
    ref: 'TCK-00014',
    name: 'Coach Ficticio',
    documentId: '27111222',
    typeName: 'ENTRENADOR 1 DÍA',
    status: 'pagada',
    gateCode: 'H3J-9KL',
    credentialScopes: ['athletes_coaches'],
    access: { mode: 'one_day', lockedAt: null },
    checkIns: [],
  },
  {
    kind: 'registration',
    ref: 'INS-ABCDEF12',
    name: 'Carla Díaz',
    documentId: '40111222',
    status: 'confirmada',
    gateCode: 'M5N-6PQ',
    access: { mode: 'all' },
    competesDay: { id: 'd1', label: 'Día 1', date: '2099-12-06' },
    checkIns: [],
  },
  {
    kind: 'registration',
    ref: 'INS-ABCDEF13',
    name: 'Dante Paz',
    documentId: '41222333',
    status: 'pendiente_pago',
    gateCode: '',
    access: { mode: 'all' },
    checkIns: [],
  },
]

let userSeq = 0
function securitySession(extra = {}) {
  userSeq += 1
  return {
    user: {
      id: `puesto-lista-${userSeq}`,
      email: `puesto-lista-${userSeq}@plu.test`,
      role: 'seguridad_plu_arg',
      permissions: ['admin.checkin.execute'],
      eventId: EVENT_ID,
      eventSlug: 'torneo-a',
      ...extra,
    },
  }
}

function supabaseDouble({ inserts = [], auditError = null } = {}) {
  return {
    from: (table) => {
      if (table === 'events') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: openEvent }) }) }) }
      }
      return {
        insert: async (row) => {
          inserts.push({ table, row })
          return { data: null, error: auditError }
        },
      }
    },
  }
}

function appWith(supabase) {
  return createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    ticketRepository: { resolveEventIdBySlug: vi.fn(async () => EVENT_ID) },
    env: { ...process.env, NODE_ENV: 'test' },
  })
}

function sheet() {
  loadDoorSheet.mockResolvedValue({
    eventId: EVENT_ID,
    event: { slug: 'torneo-a', title: 'Torneo A', startsAt: null },
    days: [{ id: 'd1', label: 'Día 1', date: '2099-12-06', index: 0 }],
    rows: SHEET_ROWS,
  })
}

function download(server, slug = 'torneo-a') {
  return fetch(`${server.url}/api/tickets/checkin/station/${slug}/door-list`, { headers })
}

afterEach(() => {
  vi.clearAllMocks()
})

describe('lista de respaldo del puesto: proyección', () => {
  it('del documento quedan sólo los últimos cuatro dígitos', () => {
    expect(documentLast4('30.123.456')).toBe('3456')
    expect(documentLast4('123')).toBe('')
    expect(documentLast4(null)).toBe('')
  })

  it('sin zona: todos los habilitados, nadie pendiente', () => {
    const names = projectStationDoorList(SHEET_ROWS).map((row) => row.name)
    expect(names).toEqual(['Ana Ruiz', 'Coach Ficticio', 'Carla Díaz'])
  })

  it('con zona: sólo quien abre esa puerta', () => {
    expect(projectStationDoorList(SHEET_ROWS, { zoneScope: 'athletes_coaches' }).map((row) => row.name)).toEqual([
      'Coach Ficticio',
      'Carla Díaz',
    ])
    expect(projectStationDoorList(SHEET_ROWS, { zoneScope: 'athletes_only' }).map((row) => row.name)).toEqual([
      'Carla Díaz',
    ])
    expect(projectStationDoorList(SHEET_ROWS, { zoneScope: 'staff_only' })).toEqual([])
  })
})

describe('GET /api/tickets/checkin/station/:slug/door-list', () => {
  it('responde sin DNI completo, mail ni teléfono, sin caché y auditada', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    sheet()
    const inserts = []
    const server = listen(appWith(supabaseDouble({ inserts })))
    try {
      const response = await download(server)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('no-store')
      const body = await response.json()
      expect(body.rows.map((row) => row.name)).toEqual(['Ana Ruiz', 'Coach Ficticio', 'Carla Díaz'])
      expect(body.rows[0]).toEqual({
        kind: 'ticket',
        name: 'Ana Ruiz',
        typeName: 'Entrada general',
        // Sólo la primera mitad: el código entero abre la puerta dictado.
        gateCode: 'K4M-•••',
        documentLast4: '3456',
        access: { mode: 'all' },
        competesDay: null,
        entered: { at: '2099-12-06T13:05:00Z', gate: 'Puerta general' },
      })
      const text = JSON.stringify(body)
      for (const secret of ['30123456', '30.123.456', '40111222', '@correo', '5555', 'TCK-', 'INS-', '7QP', '2WX', '6PQ']) {
        expect(text).not.toContain(secret)
      }
      expect(inserts).toEqual([
        expect.objectContaining({
          table: 'domain_audit_logs',
          row: expect.objectContaining({
            action: 'event.station_door_list_exported',
            entity_id: EVENT_ID,
            metadata: { eventSlug: 'torneo-a', rows: 3, zoneScope: null },
          }),
        }),
      ])
    } finally {
      server.close()
    }
  })

  it('la cuenta con zona sólo ve a quien abre su puerta', async () => {
    readSessionFromRequest.mockResolvedValue(
      securitySession({ securityZone: { name: 'Entrada en calor', scope: 'athletes_coaches' } }),
    )
    sheet()
    const server = listen(appWith(supabaseDouble()))
    try {
      const body = await (await download(server)).json()
      expect(body.zoneName).toBe('Entrada en calor')
      expect(body.rows.map((row) => row.name)).toEqual(['Coach Ficticio', 'Carla Díaz'])
    } finally {
      server.close()
    }
  })

  it('si la auditoría falla, no hay lista', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    sheet()
    const server = listen(appWith(supabaseDouble({ auditError: { message: 'caído' } })))
    try {
      const response = await download(server)
      expect(response.status).toBe(503)
      expect(await response.text()).not.toContain('Ana Ruiz')
    } finally {
      server.close()
    }
  })

  it('seis descargas cada 10 minutos por cuenta', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    sheet()
    const server = listen(appWith(supabaseDouble()))
    try {
      for (let index = 0; index < 6; index += 1) {
        expect((await download(server)).status).toBe(200)
      }
      expect((await download(server)).status).toBe(429)
      expect(loadDoorSheet).toHaveBeenCalledTimes(6)
    } finally {
      server.close()
    }
  })

  // 12/12, Pitbull: la lista se cuenta antes de cargarla, así que una base
  // lenta (503) gastaba una de las seis bajadas sin entregar nada.
  it('una bajada que falla no gasta una de las seis', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    const server = listen(appWith(supabaseDouble()))
    try {
      loadDoorSheet.mockRejectedValueOnce({ status: 503, message: 'base ocupada' })
      loadDoorSheet.mockRejectedValueOnce({ status: 503, message: 'base ocupada' })
      expect((await download(server)).status).toBe(503)
      expect((await download(server)).status).toBe(503)
      sheet()
      for (let index = 0; index < 6; index += 1) {
        expect((await download(server)).status).toBe(200)
      }
      expect((await download(server)).status).toBe(429)
    } finally {
      server.close()
    }
  })

  // Auditoría 13/12: el tope se chequeaba antes y se contaba después de
  // entregar, así que una ráfaga de la misma cuenta pasaba entera.
  it('diez pedidos simultáneos de la misma cuenta: seis listas y cuatro 429', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    loadDoorSheet.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return {
        eventId: EVENT_ID,
        event: { slug: 'torneo-a', title: 'Torneo A', startsAt: null },
        days: [],
        rows: SHEET_ROWS,
      }
    })
    const inserts = []
    const server = listen(appWith(supabaseDouble({ inserts })))
    try {
      const statuses = await Promise.all(Array.from({ length: 10 }, () => download(server).then((r) => r.status)))
      expect(statuses.filter((status) => status === 200)).toHaveLength(6)
      expect(statuses.filter((status) => status === 429)).toHaveLength(4)
      expect(loadDoorSheet).toHaveBeenCalledTimes(6)
      expect(inserts).toHaveLength(6)
    } finally {
      loadDoorSheet.mockReset()
      server.close()
    }
  })

  it('una ráfaga con la base caída no gasta lugares', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    loadDoorSheet.mockRejectedValue({ status: 503, message: 'base ocupada' })
    const server = listen(appWith(supabaseDouble()))
    try {
      const statuses = await Promise.all(Array.from({ length: 8 }, () => download(server).then((r) => r.status)))
      expect(statuses.every((status) => status === 503 || status === 429)).toBe(true)
      expect(statuses.filter((status) => status === 503).length).toBeGreaterThanOrEqual(6)
      sheet()
      for (let index = 0; index < 6; index += 1) {
        expect((await download(server)).status).toBe(200)
      }
      expect((await download(server)).status).toBe(429)
    } finally {
      server.close()
    }
  })

  it('no baja la lista de otro evento ni la baja una cuenta que no es de puerta', async () => {
    readSessionFromRequest.mockResolvedValue(securitySession())
    sheet()
    const server = listen(appWith(supabaseDouble()))
    try {
      expect((await download(server, 'torneo-b')).status).toBe(403)
      readSessionFromRequest.mockResolvedValue({
        user: { id: 'atleta-1', email: 'a@plu.test', role: 'atleta', permissions: [] },
      })
      expect([401, 403]).toContain((await download(server)).status)
      expect(loadDoorSheet).not.toHaveBeenCalled()
    } finally {
      server.close()
    }
  })
})
