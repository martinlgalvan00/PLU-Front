import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { PEOPLE_FIELDS } from '../shared/peopleExport.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const ORG = '00000000-0000-4000-8000-000000000001'
const person = (id, full_name, extra = {}) => ({
  id,
  full_name,
  email: `${id}@plu.test`,
  document_id: `30${id}`,
  organization_id: ORG,
  ...extra,
})
const registration = (id, athlete_id, event_id, status = 'confirmada') => ({
  id,
  athlete_id,
  event_id,
  status,
  division: 'Open',
  modalities: ['full_power'],
  organization_id: ORG,
})
const TABLES = {
  athletes: [
    person('a', 'Ana', { coach_athlete_id: 'b' }),
    person('b', 'Beto', { documents_grandfathered: true }),
    person('c', 'Carla'),
    person('d', 'Dante'),
    person('x', 'Otra organización', { organization_id: 'otra' }),
  ],
  memberships: [
    {
      id: 'm1',
      athlete_id: 'a',
      status: 'activa',
      start_date: '2020-01-01',
      expiration_date: '2099-01-01',
      member_code: 'PLU-1',
      organization_id: ORG,
    },
    {
      id: 'm2',
      athlete_id: 'b',
      status: 'activa',
      start_date: '2020-01-01',
      expiration_date: '2021-01-01',
      organization_id: ORG,
    },
  ],
  events: [
    { id: 'e1', slug: 'pitbull', title: 'Pitbull Classic', organization_id: ORG },
    { id: 'e2', slug: 'barbell', title: 'Barbell Submission', organization_id: ORG },
  ],
  event_registrations: [
    registration('r1', 'a', 'e1'),
    registration('r2', 'a', 'e2', 'pendiente_pago'),
    registration('r3', 'b', 'e1'),
    registration('r4', 'c', 'e1', 'cancelada'),
    registration('r5', 'd', 'e2', 'borrador'),
  ],
  athlete_documents: [],
  email_suppressions: [{ id: 's1', email: 'B@plu.test' }],
}

function supabaseDouble({ auditError = null, shirts = null } = {}) {
  const audits = []
  return {
    audits,
    rpc: async () =>
      shirts
        ? { data: { rows: shirts }, error: null }
        : { data: null, error: { code: 'PGRST202', message: 'x' } },
    from(table) {
      if (table === 'domain_audit_logs') {
        return {
          insert: async (row) => {
            audits.push(row)
            return { data: null, error: auditError }
          },
        }
      }
      let rows = TABLES[table]
      if (!rows) throw new Error(`Tabla inesperada: ${table}`)
      const keep = (test) => {
        rows = rows.filter(test)
        return query
      }
      const query = {
        select: () => query,
        order: () => query,
        eq: (column, value) => keep((row) => row[column] === value),
        in: (column, values) => keep((row) => values.includes(row[column])),
        not: (column, _operator, list) =>
          keep((row) => !list.slice(1, -1).split(',').includes(row[column])),
        range: async (from, to) => ({ data: rows.slice(from, to + 1), error: null }),
      }
      return query
    },
  }
}

let server
function start(supabase, permissions = ['admin.exports.admin']) {
  readSessionFromRequest.mockResolvedValue({
    user: { id: 'u1', email: 'u1@plu.test', permissions },
  })
  server = listen(
    createApp({
      prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
      supabaseAdmin: supabase,
      env: { ...process.env, NODE_ENV: 'test' },
    }),
  )
}
async function post(path, body) {
  const response = await fetch(`${server.url}/api/exports/people${path}`, {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:5173',
      'Content-Type': 'application/json',
      'X-PLU-Request': 'browser',
    },
    body: JSON.stringify(body),
  })
  return { status: response.status, headers: response.headers, body: await response.json() }
}
const names = ({ body }) => body.rows.map((row) => row.fullName)

afterEach(async () => {
  await server?.close()
  vi.clearAllMocks()
})

describe('POST /api/exports/people', () => {
  it('exige el permiso de exportar', async () => {
    start(supabaseDouble(), ['admin.memberships.read'])
    expect((await post('', { groups: ['all'], format: 'csv' })).status).toBe(403)
    expect((await post('/count', { groups: ['all'] })).status).toBe(403)
  })

  it('rechaza grupos, campos y eventos que no existen', async () => {
    const supabase = supabaseDouble()
    start(supabase)
    for (const body of [
      { groups: [], format: 'csv' },
      { groups: ['otro'], format: 'csv' },
      { groups: ['all'], fields: ['email_otp_hash'], format: 'csv' },
      { groups: ['all'], groupBy: 'email', format: 'csv' },
      { groups: ['all'], format: 'exe' },
    ]) {
      expect((await post('', body)).status).toBe(400)
    }
    expect((await post('', { groups: ['event:fantasma'], format: 'csv' })).status).toBe(404)
    expect(supabase.audits).toEqual([])
  })

  it('suma o cruza grupos, sin borradores, canceladas ni otra organización', async () => {
    start(supabaseDouble())
    const get = (groups, match) => post('', { groups, match, format: 'csv' }).then(names)
    expect(await get(['all'])).toEqual(['Ana', 'Beto', 'Carla', 'Dante'])
    expect(await get(['members'])).toEqual(['Ana'])
    expect(await get(['any_membership'])).toEqual(['Ana', 'Beto'])
    expect(await get(['non_members'])).toEqual(['Beto', 'Carla', 'Dante'])
    expect(await get(['event:pitbull', 'event:barbell'])).toEqual(['Ana', 'Beto'])
    expect(await get(['event:pitbull', 'event:barbell'], 'all')).toEqual(['Ana'])
    expect(await get(['event:pitbull', 'non_members'], 'all')).toEqual(['Beto'])
  })

  it('entrega solo los campos pedidos y audita cuáles salieron', async () => {
    const supabase = supabaseDouble()
    start(supabase)
    const response = await post('', {
      groups: ['event:pitbull'],
      fields: ['events', 'coach'],
      groupBy: 'membershipStatus',
      format: 'pdf',
    })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.body.rows).toEqual([
      { fullName: 'Ana', events: ['Pitbull Classic'], coach: 'Beto', membershipStatus: 'activa' },
      { fullName: 'Beto', events: ['Pitbull Classic'], coach: '', membershipStatus: 'vencida' },
    ])
    expect(response.body.summary).toEqual({
      members: 1,
      events: [{ slug: 'pitbull', title: 'Pitbull Classic', total: 2 }],
    })
    expect(supabase.audits).toEqual([
      expect.objectContaining({
        action: 'people.exported',
        actor_id: 'u1:u1@plu.test',
        metadata: expect.objectContaining({
          format: 'pdf',
          rows: 2,
          fields: ['fullName', 'events', 'coach', 'membershipStatus'],
        }),
      }),
    ])
  })

  it('los mails salen solos y sin los rebotados', async () => {
    start(supabaseDouble())
    const { body } = await post('', { groups: ['event:pitbull'], format: 'emails' })
    expect(body.rows).toEqual([{ email: 'a@plu.test' }])
  })

  it('contar no entrega datos personales ni audita', async () => {
    const supabase = supabaseDouble()
    start(supabase)
    const { body } = await post('/count', { groups: ['event:pitbull'] })
    expect(body.total).toBe(2)
    expect(JSON.stringify(body)).not.toMatch(/Ana|plu\.test/)
    expect(supabase.audits).toEqual([])
  })

  it('sin la migración de remeras exporta igual; filtrar por talle avisa', async () => {
    start(supabaseDouble())
    const full = await post('', { groups: ['all'], fields: PEOPLE_FIELDS, format: 'pdf' })
    expect(full.status).toBe(200)
    expect(full.body.rows[0].shirtSize).toEqual([])
    expect((await post('/count', { groups: ['missing_shirt'] })).status).toBe(503)
  })

  it('con dos temporadas de remera cada talle dice la suya', async () => {
    const shirt = (season, size, eligible = true) => ({ athleteId: 'a', season, size, eligible })
    start(
      supabaseDouble({
        shirts: [shirt('2026', 'M'), shirt('2027', null), shirt('2025', 'S', false)],
      }),
    )
    const { body } = await post('', {
      groups: ['missing_shirt'],
      fields: ['shirtSize'],
      format: 'xlsx',
    })
    expect(body.rows).toEqual([
      {
        fullName: 'Ana',
        shirtSize: [
          { season: '2026', value: 'M' },
          { season: '2027', value: 'missing' },
        ],
      },
    ])
  })

  it('no entrega datos si la auditoría falla', async () => {
    start(supabaseDouble({ auditError: { message: 'down' } }))
    const response = await post('', { groups: ['all'], fields: ['email'], format: 'csv' })
    expect(response.status).toBeGreaterThanOrEqual(500)
    expect(JSON.stringify(response.body)).not.toContain('a@plu.test')
  })
})
