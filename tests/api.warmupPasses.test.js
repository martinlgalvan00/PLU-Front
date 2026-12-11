import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const headers = {
  Origin: 'http://localhost:5173',
  'Content-Type': 'application/json',
  'X-PLU-Request': 'browser',
}
const AGUS = '11111111-1111-4111-8111-111111111111'
const MARTI = '22222222-2222-4222-8222-222222222222'
const BAJA = '33333333-3333-4333-8333-333333333333'

function session(permissions, extra = {}) {
  return { user: { id: 'u1', email: 'u1@plu.test', permissions, ...extra } }
}

/** Administrador de Seguridad del Pitbull. */
const coordinator = () =>
  session(['admin.events.read', 'admin.checkin.execute', 'admin.event_team.write'], {
    eventScoped: true,
    eventAccess: [{ eventId: 'e1', eventSlug: 'pitbull' }],
  })

/** Supabase en memoria con lo que leen las rutas de habilitados. */
function supabaseDouble() {
  const audits = []
  const tables = {
    events: [{ id: 'e1', slug: 'pitbull', organization_id: 'o1' }],
    event_warmup_passes: [],
    event_registrations: [
      { athlete_id: AGUS, status: 'confirmada', event_id: 'e1', athletes: { full_name: 'Agustín Di Santo' }, event_days: { date: '2026-12-13' } },
      { athlete_id: MARTI, status: 'confirmada', event_id: 'e1', athletes: { full_name: 'Martina Gómez' }, event_days: { date: '2026-12-12' } },
      { athlete_id: BAJA, status: 'cancelada', event_id: 'e1', athletes: { full_name: 'Baja Total' }, event_days: { date: '2026-12-12' } },
    ],
  }
  function builder(table) {
    const filters = []
    let mode = 'select'
    let limit = Infinity
    const rows = () => {
      let out = tables[table].filter((row) => filters.every((f) => f(row)))
      if (mode === 'delete') {
        tables[table] = tables[table].filter((row) => !out.includes(row))
        out = []
      }
      return out.slice(0, limit)
    }
    const q = {
      select: () => q,
      order: () => q,
      eq: (col, value) => (filters.push((row) => row[col] === value), q),
      in: (col, values) => (filters.push((row) => values.includes(row[col])), q),
      ilike: (_col, pattern) => {
        const needle = pattern.replaceAll('%', '').toLowerCase()
        filters.push((row) => row.athletes.full_name.toLowerCase().includes(needle))
        return q
      },
      limit: (n) => ((limit = n), q),
      delete: () => ((mode = 'delete'), q),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolve, reject) => Promise.resolve({ data: rows(), error: null }).then(resolve, reject),
      upsert: async (row) => {
        const exists = tables[table].some((r) => r.event_id === row.event_id && r.athlete_id === row.athlete_id)
        if (!exists) tables[table].push({ ...row, created_at: new Date().toISOString() })
        return { data: null, error: null }
      },
    }
    return q
  }
  return {
    audits,
    tables,
    from(table) {
      if (table === 'domain_audit_logs') {
        return { insert: async (row) => (audits.push(row), { data: null, error: null }) }
      }
      return builder(table)
    },
  }
}

async function call(supabase, method, path, body) {
  const app = createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    supabaseAdmin: supabase,
    env: { ...process.env, NODE_ENV: 'test' },
  })
  const server = listen(app)
  try {
    const response = await fetch(`${server.url}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : null }
  } finally {
    await server.close()
  }
}

afterEach(() => vi.clearAllMocks())

describe('habilitados de la entrada en calor', () => {
  it('el Administrador de Seguridad habilita, lista y quita; queda auditado', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const supabase = supabaseDouble()

    const empty = await call(supabase, 'GET', '/api/events/pitbull/warmup-passes')
    expect(empty).toEqual({ status: 200, body: { passes: [] } })

    const granted = await call(supabase, 'PUT', `/api/events/pitbull/warmup-passes/${AGUS}`, { note: ' entrenador ' })
    expect(granted.status).toBe(200)
    expect(granted.body.passes).toEqual([
      expect.objectContaining({
        athleteId: AGUS,
        name: 'Agustín Di Santo',
        competesDay: '2026-12-13',
        confirmed: true,
        note: 'entrenador',
        createdBy: 'u1:u1@plu.test',
      }),
    ])

    // Repetirlo no duplica.
    await call(supabase, 'PUT', `/api/events/pitbull/warmup-passes/${AGUS}`, {})
    expect(supabase.tables.event_warmup_passes).toHaveLength(1)

    const revoked = await call(supabase, 'DELETE', `/api/events/pitbull/warmup-passes/${AGUS}`)
    expect(revoked).toEqual({ status: 200, body: { passes: [] } })
    expect(supabase.audits.map((a) => a.action)).toEqual([
      'warmup_pass.granted',
      'warmup_pass.granted',
      'warmup_pass.revoked',
    ])
    expect(supabase.audits[0]).toMatchObject({
      entity_id: 'e1',
      actor_id: 'u1:u1@plu.test',
      metadata: { athleteId: AGUS, eventSlug: 'pitbull', note: 'entrenador' },
    })
  })

  it('solo habilita competidores confirmados del evento', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const supabase = supabaseDouble()
    const response = await call(supabase, 'PUT', `/api/events/pitbull/warmup-passes/${BAJA}`, {})
    expect(response.status).toBe(422)
    expect(supabase.tables.event_warmup_passes).toEqual([])
    expect(supabase.audits).toEqual([])
  })

  it('busca entre los competidores confirmados, no entre las bajas', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const supabase = supabaseDouble()
    // Menos de 2 letras no busca.
    const short = await call(supabase, 'GET', '/api/events/pitbull/warmup-passes/candidates?q=m')
    expect(short.body.candidates).toEqual([])
    const found = await call(supabase, 'GET', '/api/events/pitbull/warmup-passes/candidates?q=mart')
    expect(found.body.candidates).toEqual([
      { athleteId: MARTI, name: 'Martina Gómez', competesDay: '2026-12-12' },
    ])
    const baja = await call(supabase, 'GET', '/api/events/pitbull/warmup-passes/candidates?q=baja')
    expect(baja.body.candidates).toEqual([])
  })

  it('un id que no es de atleta responde 400 sin tocar nada', async () => {
    readSessionFromRequest.mockResolvedValue(coordinator())
    const supabase = supabaseDouble()
    expect((await call(supabase, 'PUT', '/api/events/pitbull/warmup-passes/no-es-uuid', {})).status).toBe(400)
    expect(supabase.audits).toEqual([])
  })

  it('el Administrador de Seguridad de OTRO evento recibe 403', async () => {
    readSessionFromRequest.mockResolvedValue(
      session(['admin.event_team.write'], {
        eventScoped: true,
        eventAccess: [{ eventId: 'e2', eventSlug: 'otro' }],
      }),
    )
    const supabase = supabaseDouble()
    expect((await call(supabase, 'GET', '/api/events/pitbull/warmup-passes')).status).toBe(403)
    expect((await call(supabase, 'PUT', `/api/events/pitbull/warmup-passes/${AGUS}`, {})).status).toBe(403)
    expect(supabase.tables.event_warmup_passes).toEqual([])
  })

  it('la cuenta del puesto no puede habilitar a nadie', async () => {
    readSessionFromRequest.mockResolvedValue(
      session(['admin.events.read', 'admin.checkin.execute', 'admin.checkin.override'], { eventSlug: 'pitbull' }),
    )
    const supabase = supabaseDouble()
    expect((await call(supabase, 'PUT', `/api/events/pitbull/warmup-passes/${AGUS}`, {})).status).toBe(403)
    expect(supabase.tables.event_warmup_passes).toEqual([])
  })

  it('el Administrador general lo maneja en cualquier evento', async () => {
    readSessionFromRequest.mockResolvedValue(session(['admin.users.write']))
    const supabase = supabaseDouble()
    expect((await call(supabase, 'PUT', `/api/events/pitbull/warmup-passes/${MARTI}`, {})).status).toBe(200)
  })
})
