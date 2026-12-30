import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const ATHLETE_ID = '11111111-1111-4111-8111-111111111111'
const SHIRT_ID = '22222222-2222-4222-8222-222222222222'
const staffHeaders = {
  Origin: 'http://localhost:5173',
  'Content-Type': 'application/json',
  'X-PLU-Request': 'browser',
}
const athleteHeaders = { ...staffHeaders, Cookie: 'plu_athlete_session=shirt-session' }
const SHIRT = { id: SHIRT_ID, season: '2027', scheduled: false, size: 'L', deliveredAt: null }

function supabaseDouble({ rpc, auditError = null } = {}) {
  const audits = []
  return {
    audits,
    rpc: vi.fn(rpc ?? (async () => ({ data: SHIRT, error: null }))),
    from(table) {
      if (table === 'athlete_sessions') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 's1',
                  athlete_id: ATHLETE_ID,
                  expires_at: '2099-01-01T00:00:00Z',
                  revoked_at: null,
                  last_seen_at: new Date().toISOString(),
                },
                error: null,
              }),
            }),
          }),
        }
      }
      if (table === 'domain_audit_logs') {
        return {
          insert: async (row) => {
            audits.push(row)
            return { data: null, error: auditError }
          },
        }
      }
      throw new Error(`Tabla inesperada: ${table}`)
    },
  }
}

let server
function start(supabase) {
  server = listen(
    createApp({
      prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
      supabaseAdmin: supabase,
      env: { ...process.env, NODE_ENV: 'test' },
    }),
  )
}
const call = (path, { headers = staffHeaders, body } = {}) =>
  fetch(`${server.url}/api/athletes${path}`, {
    method: body ? 'PUT' : 'GET',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
const staff = (...permissions) =>
  readSessionFromRequest.mockResolvedValue({
    user: { id: 'u1', email: 'u1@plu.test', permissions },
  })

afterEach(async () => {
  await server?.close()
  vi.clearAllMocks()
})

describe('API de remeras de afiliados', () => {
  it('exige sesión de atleta', async () => {
    start(supabaseDouble())
    expect((await call('/me/membership-shirts')).status).toBe(401)
  })

  it('guarda el talle del atleta de la sesión, ignorando otro id en el cuerpo', async () => {
    const supabase = supabaseDouble()
    start(supabase)
    const response = await call('/me/membership-shirts', {
      headers: athleteHeaders,
      body: { season: '2027', size: 'L', athleteId: SHIRT_ID },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect((await response.json()).shirt).not.toHaveProperty('id')
    expect(supabase.rpc).toHaveBeenCalledWith(
      'set_membership_shirt_size',
      expect.objectContaining({ p_athlete_id: ATHLETE_ID, p_actor_type: 'athlete', p_size: 'L' }),
    )
  })

  it('rechaza un talle fuera de la lista', async () => {
    const supabase = supabaseDouble()
    start(supabase)
    const response = await call('/me/membership-shirts', {
      headers: athleteHeaders,
      body: { season: '2027', size: 'XLL' },
    })
    expect(response.status).toBe(400)
    expect(supabase.rpc).not.toHaveBeenCalled()
  })

  it('traduce los conflictos de la base', async () => {
    start(
      supabaseDouble({
        rpc: async () => ({ data: null, error: { code: 'PLU04', message: 'Ya entregada.' } }),
      }),
    )
    const response = await call('/me/membership-shirts', {
      headers: athleteHeaders,
      body: { season: '2027', size: 'L' },
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'Ya entregada.',
      code: 'MEMBERSHIP_SHIRT_DELIVERED',
    })
  })

  it('sin migración avisa que no está disponible', async () => {
    start(
      supabaseDouble({
        rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'x' } }),
      }),
    )
    const response = await call('/me/membership-shirts', { headers: athleteHeaders })
    expect(await response.json()).toEqual({ available: false, shirts: [] })
  })

  it('una falla transitoria o interna no se disfraza de migración faltante', async () => {
    for (const error of [
      { code: 'PGRST002', message: 'Could not query the database for the schema cache.' },
      { code: '42883', message: 'function plu_private.otra() does not exist' },
    ]) {
      start(supabaseDouble({ rpc: async () => ({ data: null, error }) }))
      const response = await call('/me/membership-shirts', { headers: athleteHeaders })
      expect(response.status).toBeGreaterThanOrEqual(500)
      await server.close()
    }
  })

  it('el DNI solo viaja con permiso para ver atletas', async () => {
    const row = { fullName: 'Ana', documentId: '30111222', gym: 'Club' }
    start(supabaseDouble({ rpc: async () => ({ data: { rows: [row] }, error: null }) }))
    staff('admin.memberships.read')
    expect((await (await call('/admin/membership-shirts')).json()).rows[0]).toEqual({
      fullName: 'Ana',
      documentId: null,
      gym: null,
    })
    staff('admin.memberships.read', 'admin.athletes.read')
    expect((await (await call('/admin/membership-shirts')).json()).rows[0]).toEqual(row)
  })

  it('respeta los permisos del panel', async () => {
    const supabase = supabaseDouble()
    start(supabase)
    staff('admin.payments.read')
    expect((await call('/admin/membership-shirts')).status).toBe(403)
    staff('admin.memberships.read')
    expect((await call('/admin/membership-shirts/export?season=2027')).status).toBe(403)
    const delivery = await call(`/admin/membership-shirts/${SHIRT_ID}/delivery`, {
      body: { delivered: true, size: 'L' },
    })
    expect(delivery.status).toBe(403)
    expect(supabase.rpc).not.toHaveBeenCalled()
  })

  it('registra la entrega con el actor del staff', async () => {
    const supabase = supabaseDouble()
    start(supabase)
    staff('admin.memberships.write')
    const path = `/admin/membership-shirts/${SHIRT_ID}/delivery`
    expect((await call(path, { body: { delivered: true } })).status).toBe(400)
    expect((await call(path, { body: { delivered: true, size: 'L' } })).status).toBe(200)
    expect(supabase.rpc).toHaveBeenCalledWith(
      'staff_set_membership_shirt_delivery',
      expect.objectContaining({ p_shirt_id: SHIRT_ID, p_actor: 'u1:u1@plu.test', p_size: 'L' }),
    )
  })

  it('lista y exporta todas las temporadas juntas', async () => {
    const rpc = async () => ({
      data: { season: null, allSeasons: true, rows: [{ season: '2027' }], truncated: false },
      error: null,
    })
    const supabase = supabaseDouble({ rpc })
    start(supabase)
    staff('admin.memberships.read', 'admin.exports.admin')
    expect((await call('/admin/membership-shirts?scope=otro')).status).toBe(400)
    expect((await call('/admin/membership-shirts?scope=all&season=2027')).status).toBe(400)
    expect((await call('/admin/membership-shirts/export')).status).toBe(400)
    expect(supabase.rpc).not.toHaveBeenCalled()

    expect((await call('/admin/membership-shirts?scope=all')).status).toBe(200)
    expect(supabase.rpc).toHaveBeenLastCalledWith(
      'staff_list_membership_shirts',
      expect.objectContaining({ p_season: null, p_all_seasons: true, p_include_contact: false }),
    )
    expect((await call('/admin/membership-shirts/export?scope=all')).status).toBe(200)
    expect(supabase.rpc).toHaveBeenLastCalledWith(
      'staff_list_membership_shirts',
      expect.objectContaining({ p_season: null, p_all_seasons: true, p_include_contact: true }),
    )
    expect(supabase.audits[0].metadata).toMatchObject({ season: null, allSeasons: true })
  })

  it('audita la exportación y no entrega datos si la auditoría falla', async () => {
    const rpc = async () => ({
      data: { season: '2027', rows: [{ email: 'ana@plu.test' }], truncated: false },
      error: null,
    })
    staff('admin.memberships.read', 'admin.exports.admin')
    const supabase = supabaseDouble({ rpc })
    start(supabase)
    expect((await call('/admin/membership-shirts/export?season=2027')).status).toBe(200)
    expect(supabase.audits[0]).toMatchObject({
      action: 'membership_shirts.exported',
      metadata: { season: '2027', rows: 1 },
    })
    await server.close()

    start(supabaseDouble({ rpc, auditError: { message: 'down' } }))
    const failed = await call('/admin/membership-shirts/export?season=2027')
    expect(failed.status).toBeGreaterThanOrEqual(500)
    expect(await failed.text()).not.toContain('ana@plu.test')
  })
})
