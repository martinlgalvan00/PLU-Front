import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'
import { RAW } from './support/eventDashboardRaw.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const headers = { Origin: 'http://localhost:5173' }

function session(permissions) {
  return { user: { id: 'u1', email: 'u1@plu.test', permissions } }
}

const TABLES = {
  events: [RAW.event],
  event_days: RAW.days.map((d) => ({ ...d, event_id: 'ev1' })),
  ticket_types: RAW.ticketTypes.map((t) => ({ ...t, event_id: 'ev1' })),
  ticket_type_days: RAW.ticketTypeDays,
  tickets: RAW.tickets.map((t) => ({ ...t, event_id: 'ev1' })),
  ticket_orders: RAW.orders.map((o) => ({ ...o, event_id: 'ev1', buyer_email: 'no-debe-salir@plu.test' })),
  check_ins: RAW.checkIns.map((c) => ({ ...c, event_id: 'ev1' })),
  event_registrations: RAW.registrations.map((r) => ({ ...r, event_id: 'ev1' })),
  event_sessions: RAW.sessions.map((s) => ({ ...s, event_id: 'ev1' })),
  athletes: RAW.athletes.map((a) => ({ ...a, email: 'atleta@plu.test', document_id: '30111222' })),
}

/** PostgREST de mentira: select/eq/in/order/range/maybeSingle sobre TABLES. */
function supabaseDouble({ auditError = null, tables = TABLES, onRead = null } = {}) {
  const audits = []
  const reads = []
  function query(table) {
    let rows = [...(tables[table] ?? [])]
    let columns = '*'
    let single = false
    let slice = null
    const orders = []
    const builder = {
      select(cols) {
        columns = cols
        return builder
      },
      eq(col, value) {
        rows = rows.filter((row) => row[col] === value)
        return builder
      },
      in(col, values) {
        rows = rows.filter((row) => values.includes(row[col]))
        return builder
      },
      gt(col, value) {
        rows = rows.filter((row) => String(row[col]) > String(value))
        return builder
      },
      order(col) {
        orders.push(col)
        return builder
      },
      limit(n) {
        slice = [0, n]
        return builder
      },
      range(from, to) {
        slice = [from, to + 1]
        return builder
      },
      maybeSingle() {
        single = true
        return builder
      },
      then(resolve, reject) {
        reads.push({ table, columns })
        onRead?.(table, tables)
        const sorted = orders.length
          ? [...rows].sort((a, b) => {
              for (const col of orders) {
                const cmp = String(a[col]).localeCompare(String(b[col]))
                if (cmp) return cmp
              }
              return 0
            })
          : rows
        const picked = columns
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean)
        const project = (row) => Object.fromEntries(picked.map((c) => [c, row[c] ?? null]))
        const data = (slice ? sorted.slice(...slice) : sorted).map(project)
        return Promise.resolve({ data: single ? (data[0] ?? null) : data, error: null }).then(resolve, reject)
      },
    }
    return builder
  }
  return {
    audits,
    reads,
    rpc: vi.fn(),
    from(table) {
      if (table === 'domain_audit_logs') {
        return {
          insert: async (row) => {
            audits.push(row)
            return { data: null, error: auditError }
          },
        }
      }
      return query(table)
    },
  }
}

async function get(supabase, path) {
  const app = createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    env: { ...process.env, NODE_ENV: 'test' },
  })
  const server = listen(app)
  try {
    const response = await fetch(`${server.url}${path}`, { headers })
    return { status: response.status, headers: response.headers, text: await response.text() }
  } finally {
    await server.close()
  }
}

afterEach(() => vi.clearAllMocks())

describe('GET /api/exports/events/:slug/dashboard', () => {
  it('entrega las filas del tablero sin caché y deja auditoría', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const supabase = supabaseDouble()
    const response = await get(supabase, '/api/exports/events/pitbull-classic-2026/dashboard')

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = JSON.parse(response.text)
    expect(body.event).toMatchObject({ slug: 'pitbull-classic-2026', title: 'Pitbull Classic' })
    expect(body.days).toEqual(['Sáb 12/12 · Día 1', 'Dom 13/12 · Día 2'])
    expect(body.tickets).toHaveLength(4)
    expect(body.competitors).toHaveLength(3)
    expect(body.scans).toHaveLength(3)
    expect(body.truncated).toBe(false)
    expect(supabase.rpc).not.toHaveBeenCalled()
    expect(supabase.audits).toEqual([
      expect.objectContaining({
        action: 'event.dashboard_exported',
        entity_id: 'ev1',
        actor_id: 'u1:u1@plu.test',
        metadata: expect.objectContaining({ eventSlug: 'pitbull-classic-2026', tickets: 4, competitors: 3, scans: 3, orders: 3 }),
      }),
    ])
  })

  it('no lee ni devuelve datos de contacto', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const supabase = supabaseDouble()
    const response = await get(supabase, '/api/exports/events/pitbull-classic-2026/dashboard')
    expect(response.text).not.toMatch(/@plu\.test|30111222|@example\.com/)
    for (const { columns } of supabase.reads) {
      expect(columns).not.toMatch(/email|phone|document|dni/)
    }
  })

  it('si no se puede auditar, no entrega los datos', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const response = await get(supabaseDouble({ auditError: { message: 'caído' } }), '/api/exports/events/pitbull-classic-2026/dashboard')
    expect(response.status).toBeGreaterThanOrEqual(500)
    expect(response.text).not.toContain('Martina')
  })

  it('404 si el evento no existe y 400 si el slug es inválido', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    expect((await get(supabaseDouble(), '/api/exports/events/otro-evento/dashboard')).status).toBe(404)
    expect((await get(supabaseDouble(), '/api/exports/events/Mal%20Slug/dashboard')).status).toBe(400)
  })

  it('sin permiso de exportar responde 403 y no lee nada', async () => {
    for (const permissions of [['admin.checkin.execute', 'admin.events.read'], ['admin.payments.read']]) {
      readSessionFromRequest.mockResolvedValue(session(permissions))
      const supabase = supabaseDouble()
      const response = await get(supabase, '/api/exports/events/pitbull-classic-2026/dashboard')
      expect(response.status).toBe(403)
      expect(supabase.reads).toEqual([])
    }
  })

  it('pagina las tablas grandes de a 1 000 filas', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const many = Array.from({ length: 2500 }, (_, i) => ({
      id: `t${i}`,
      event_id: 'ev1',
      ticket_code: `T-${String(i).padStart(4, '0')}`,
      order_id: 'o1',
      ticket_type_id: 'tt3',
      status: 'pagada',
      unit_price: 1000,
      is_primary_credential: true,
    }))
    const response = await get(
      supabaseDouble({ tables: { ...TABLES, tickets: many } }),
      '/api/exports/events/pitbull-classic-2026/dashboard',
    )
    const body = JSON.parse(response.text)
    expect(body.tickets).toHaveLength(2500)
  })

  it('un escaneo que entra entre dos páginas no repite ni pierde filas', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.exports.admin']))
    const id = (i) => `c${String(i).padStart(5, '0')}`
    const scans = Array.from({ length: 1500 }, (_, i) => ({
      id: id(i + 10),
      event_id: 'ev1',
      registration_id: 'r1',
      attendee_kind: 'athlete',
      gate: 'Atletas',
      scanned_at: '2026-12-12T12:00:00Z',
    }))
    let reads = 0
    const tables = { ...TABLES, check_ins: scans }
    const response = await get(
      supabaseDouble({
        tables,
        // Después de leer la primera página entra un escaneo con id menor.
        onRead: (table, current) => {
          if (table !== 'check_ins' || ++reads !== 1) return
          current.check_ins.push({ ...scans[0], id: id(1) })
        },
      }),
      '/api/exports/events/pitbull-classic-2026/dashboard',
    )
    expect(JSON.parse(response.text).scans).toHaveLength(1500)
  })
})
