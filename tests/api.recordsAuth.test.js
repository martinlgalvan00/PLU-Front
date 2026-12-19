import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

function supabaseDouble() {
  const rows = { data: [], error: null }
  const chain = () => {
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
      limit: () => q,
      range: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: null, error: null }),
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

async function probe(url, path, cookie) {
  const response = await fetch(`${url}${path}`, {
    headers: authHeaders(cookie),
  })
  let body = null
  try {
    body = await response.json()
  } catch {
    // sin JSON
  }
  return { status: response.status, code: body?.code ?? null }
}

describe('autorización de /api/records', () => {
  it('el padrón admin exige sesión y cierra al organizador', async () => {
    const organizer = await buildStaffUser({
      email: 'org-records@plu.test',
      eventAccess: [{ eventId: '11111111-1111-4111-8111-111111111111', eventSlug: 'torneo-a-2026' }],
    })
    const prisma = createPrismaDouble([organizer])
    const app = createApp({ prisma, supabaseAdmin: supabaseDouble() })
    const target = listen(app)

    try {
      const anonymous = await probe(target.url, '/api/records/admin', null)
      expect(anonymous.status).toBe(401)

      const { cookie } = await loginStaff(target.url, { email: organizer.email })
      const asOrganizer = await probe(target.url, '/api/records/admin', cookie)
      expect(asOrganizer.status).toBe(403)
      expect(asOrganizer.code).toBe('event_scope_denied')

      const scan = await fetch(`${target.url}/api/records/admin/from-sheet`, {
        method: 'POST',
        headers: { ...authHeaders(cookie), 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventSlug: 'torneo-a-2026' }),
      })
      expect(scan.status).toBe(403)
    } finally {
      await target.close()
    }
  })
})
