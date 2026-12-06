import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { createDocumentSigner } from '../server/lib/documentSigning.js'
import { HttpError } from '../server/lib/errors.js'
import { readSessionFromRequest } from '../server/services/sessionService.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

vi.mock('../server/services/sessionService.js', () => ({
  readSessionFromRequest: vi.fn(),
  extendSessionIfActive: vi.fn(),
}))

const mutation = {
  Origin: 'http://localhost:5173',
  'Content-Type': 'application/json',
  'X-PLU-Request': 'browser',
}

const EVENT = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'pitbull-classic',
  title: 'Pitbull Classic',
  starts_at: '2026-01-10T12:00:00Z',
  ends_at: '2026-01-11T23:00:00Z',
  venue: 'Club',
  location: 'CABA',
}
const MINE = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'

/** Repositorio en memoria con la misma semántica de emisión que la RPC. */
function memoryRepository() {
  const documents = []
  let serial = 0
  const registrations = [
    { id: MINE, athlete_id: 'a1', event_id: EVENT.id, status: 'confirmada', division: 'Open', category: '-63' },
    { id: OTHER, athlete_id: 'a2', event_id: EVENT.id, status: 'confirmada', division: 'Open', category: '-72' },
  ]
  const audits = []
  return {
    documents,
    audits,
    registrations,
    findEventBySlug: async (slug) => (slug === EVENT.slug ? EVENT : null),
    findAthlete: async (id) => ({ id, full_name: 'Martina Gómez', document_id: '40111222' }),
    findRegistration: async (id) => registrations.find((row) => row.id === id) ?? null,
    listAthleteRegistrations: async (athleteId) => registrations.filter((row) => row.athlete_id === athleteId),
    listEventsByIds: async (ids) => (ids.includes(EVENT.id) ? [EVENT] : []),
    firstCheckIns: async (ids) =>
      new Map(ids.filter((id) => id === MINE).map((id) => [id, { registration_id: id, scanned_at: '2026-01-10T13:00:00Z' }])),
    findCurrentMembership: async () => [],
    findMembership: async () => null,
    findByCode: async (code) => documents.find((row) => row.verification_code === code) ?? null,
    findById: async (id) => documents.find((row) => row.id === id) ?? null,
    findActive: async (kind, subject) =>
      documents.find((row) => row.kind === kind && row.subject_key === subject && !row.revoked_at) ?? null,
    listForAthlete: async (athleteId) => documents.filter((row) => row.athlete_id === athleteId && !row.revoked_at),
    listForEvent: async (eventId) => documents.filter((row) => row.event_id === eventId),
    async issue(row, mode) {
      const active = await this.findActive(row.kind, row.subject_key)
      if (active && mode === 'reuse') return { reused: true, document: active }
      if (row.version !== (active?.version ?? 0) + 1) {
        throw new HttpError(409, 'conflicto', { code: 'PLU_DOC_CONFLICT' })
      }
      serial += 1
      const document = { ...row, serial, revoked_at: null, revoked_reason: null, revoked_by: null, superseded_by: null }
      if (active) Object.assign(active, { revoked_at: 'now', revoked_reason: 'Reemplazado', revoked_by: row.issued_by, superseded_by: row.id })
      documents.push(document)
      return { reused: false, document }
    },
    async revoke(id, { reason, actor }) {
      const row = documents.find((doc) => doc.id === id && !doc.revoked_at)
      if (!row) return null
      Object.assign(row, { revoked_at: new Date().toISOString(), revoked_reason: reason, revoked_by: actor })
      return row
    },
    audit: async (entry) => {
      audits.push(entry)
    },
  }
}

function appWith({ athleteId = 'a1', repository = memoryRepository() } = {}) {
  const app = createApp({
    prisma: { securityZone: { findUnique: vi.fn().mockResolvedValue(null) } },
    documentRepository: repository,
    documentSigner: createDocumentSigner({ NODE_ENV: 'test' }),
    requireDocumentAthlete: async () => {
      if (!athleteId) throw new HttpError(401, 'No autenticado.')
      return { athleteId }
    },
    env: { ...process.env, NODE_ENV: 'test', APP_URL: 'https://plu.test' },
  })
  return { server: listen(app), repository }
}

function staff(permissions) {
  readSessionFromRequest.mockResolvedValue({
    user: { id: 'u1', email: 'u1@plu.test', role: 'admin', permissions },
  })
}

async function issue(server, body) {
  return fetch(`${server.url}/api/documents/me`, { method: 'POST', headers: mutation, body: JSON.stringify(body) })
}

afterEach(() => vi.clearAllMocks())

describe('/api/documents — atleta', () => {
  it('lista inscripciones con lo que puede emitir', async () => {
    const { server } = appWith()
    try {
      const response = await fetch(`${server.url}/api/documents/me`)
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toContain('no-store')
      const body = await response.json()
      expect(body.events).toHaveLength(1)
      expect(body.events[0].eligibility.participation_certificate.ok).toBe(true)
    } finally {
      await server.close()
    }
  })

  it('emite una vez: pedirlo de nuevo devuelve el mismo documento', async () => {
    const { server, repository } = appWith()
    try {
      const first = await issue(server, { kind: 'accreditation_certificate', registrationId: MINE })
      expect(first.status).toBe(201)
      const created = (await first.json()).document
      expect(created.verifyUrl).toMatch(/^https:\/\/plu\.test\/verificar\/[0-9A-HJKMNP-TV-Z]{16}$/)
      expect(created.serial).toBe('000001')
      const again = await issue(server, { kind: 'accreditation_certificate', registrationId: MINE })
      expect(again.status).toBe(200)
      expect((await again.json()).document.id).toBe(created.id)
      expect(repository.documents).toHaveLength(1)
      expect(repository.audits.map((entry) => entry.action)).toEqual(['official_document.issued'])
    } finally {
      await server.close()
    }
  })

  it('la inscripción de otra persona da 404 y no emite', async () => {
    const { server, repository } = appWith()
    try {
      const response = await issue(server, { kind: 'registration_certificate', registrationId: OTHER })
      expect(response.status).toBe(404)
      expect(repository.documents).toHaveLength(0)
    } finally {
      await server.close()
    }
  })

  it('sin inscripción confirmada no hay certificado', async () => {
    const repository = memoryRepository()
    repository.registrations[0].status = 'pendiente_pago'
    const { server } = appWith({ repository })
    try {
      const response = await issue(server, { kind: 'registration_certificate', registrationId: MINE })
      expect(response.status).toBe(409)
      expect((await response.json()).code).toBe('DOCUMENT_NOT_CONFIRMED')
    } finally {
      await server.close()
    }
  })

  it('sin sesión 401; cuerpo con campos de más 400', async () => {
    const anonymous = appWith({ athleteId: null })
    const logged = appWith()
    try {
      expect((await fetch(`${anonymous.server.url}/api/documents/me`)).status).toBe(401)
      const extra = await issue(logged.server, {
        kind: 'registration_certificate',
        registrationId: MINE,
        athleteId: 'a2',
      })
      expect(extra.status).toBe(400)
    } finally {
      await anonymous.server.close()
      await logged.server.close()
    }
  })
})

describe('/api/documents/verify — público', () => {
  it('verifica sin exponer datos de más y no confunde códigos', async () => {
    const { server } = appWith()
    try {
      const created = (await (await issue(server, { kind: 'registration_certificate', registrationId: MINE })).json())
        .document
      const response = await fetch(`${server.url}/api/documents/verify/${created.verificationCode.toLowerCase()}`)
      expect(response.status).toBe(200)
      const view = await response.json()
      expect(view).toMatchObject({ status: 'valid', kind: 'registration_certificate', holder: { name: 'Martina G.' } })
      const text = JSON.stringify(view)
      expect(text).not.toContain('40111222')
      expect(text).not.toContain('Gómez')
      expect(text).not.toContain(MINE)

      expect((await fetch(`${server.url}/api/documents/verify/ZZZZZZZZZZZZZZZZ`)).status).toBe(404)
      expect((await fetch(`${server.url}/api/documents/verify/${'%27'.repeat(30)}`)).status).toBe(404)
    } finally {
      await server.close()
    }
  })

  it('una inscripción cancelada después de emitir se ve como "cambió"', async () => {
    const { server, repository } = appWith()
    try {
      const created = (await (await issue(server, { kind: 'registration_certificate', registrationId: MINE })).json())
        .document
      repository.registrations[0].status = 'cancelada'
      const view = await (await fetch(`${server.url}/api/documents/verify/${created.verificationCode}`)).json()
      expect(view.status).toBe('subject_changed')
    } finally {
      await server.close()
    }
  })

  it('publica las claves públicas, nunca la privada', async () => {
    const { server } = appWith()
    try {
      const { keys } = await (await fetch(`${server.url}/api/documents/keys`)).json()
      expect(keys[0]).toMatchObject({ alg: 'Ed25519', jwk: { kty: 'OKP', crv: 'Ed25519' } })
      expect(keys[0].jwk.d).toBeUndefined()
    } finally {
      await server.close()
    }
  })
})

describe('/api/documents/admin', () => {
  it('revocar exige permiso de escritura y motivo, y queda auditado', async () => {
    const { server, repository } = appWith()
    try {
      const created = (await (await issue(server, { kind: 'registration_certificate', registrationId: MINE })).json())
        .document
      staff(['admin.registrations.read'])
      const denied = await fetch(`${server.url}/api/documents/admin/${created.id}/revoke`, {
        method: 'POST',
        headers: mutation,
        body: JSON.stringify({ reason: 'Inscripción mal cargada' }),
      })
      expect(denied.status).toBe(403)

      staff(['admin.registrations.write'])
      const noReason = await fetch(`${server.url}/api/documents/admin/${created.id}/revoke`, {
        method: 'POST',
        headers: mutation,
        body: JSON.stringify({ reason: '' }),
      })
      expect(noReason.status).toBe(400)
      const ok = await fetch(`${server.url}/api/documents/admin/${created.id}/revoke`, {
        method: 'POST',
        headers: mutation,
        body: JSON.stringify({ reason: 'Inscripción mal cargada' }),
      })
      expect(ok.status).toBe(200)
      const twice = await fetch(`${server.url}/api/documents/admin/${created.id}/revoke`, {
        method: 'POST',
        headers: mutation,
        body: JSON.stringify({ reason: 'Otra vez' }),
      })
      expect(twice.status).toBe(409)
      expect(repository.audits.at(-1)).toMatchObject({ action: 'official_document.revoked', actorType: 'staff' })

      const view = await (await fetch(`${server.url}/api/documents/verify/${created.verificationCode}`)).json()
      expect(view).toMatchObject({ status: 'revoked', revokedReason: 'Inscripción mal cargada' })
    } finally {
      await server.close()
    }
  })

  it('el listado de contingencia nuevo reemplaza al anterior de la misma partición', async () => {
    const { server, repository } = appWith()
    const body = {
      partition: { from: 'A', to: 'M' },
      rowCount: 120,
      digest: 'a'.repeat(64),
      cutoffAt: '2026-01-10T10:00:00.000Z',
    }
    try {
      staff(['admin.checkin.execute'])
      const url = `${server.url}/api/documents/admin/events/${EVENT.slug}/contingency-lists`
      const first = await (await fetch(url, { method: 'POST', headers: mutation, body: JSON.stringify(body) })).json()
      expect(first).toMatchObject({ reference: 'LST-PITBULL-CLASSIC-AM-v1', version: 1, replacedVersion: null })
      const second = await (await fetch(url, { method: 'POST', headers: mutation, body: JSON.stringify(body) })).json()
      expect(second).toMatchObject({ reference: 'LST-PITBULL-CLASSIC-AM-v2', replacedVersion: 1 })

      const old = await (await fetch(`${server.url}/api/documents/verify/${first.document.verificationCode}`)).json()
      expect(old.status).toBe('superseded')
      const current = await (await fetch(`${server.url}/api/documents/verify/${second.document.verificationCode}`)).json()
      expect(current).toMatchObject({ status: 'valid', list: { partition: 'A-M', rowCount: 120 } })
      expect(repository.documents.filter((doc) => !doc.revoked_at)).toHaveLength(1)

      const bad = await fetch(url, {
        method: 'POST',
        headers: mutation,
        body: JSON.stringify({ ...body, partition: { from: 'Z', to: 'A' } }),
      })
      expect(bad.status).toBe(400)
    } finally {
      await server.close()
    }
  })

  it('sin permisos de padrón ni de puerta no registra listados', async () => {
    const { server } = appWith()
    try {
      staff(['admin.events.read'])
      const response = await fetch(`${server.url}/api/documents/admin/events/${EVENT.slug}/contingency-lists`, {
        method: 'POST',
        headers: mutation,
        body: JSON.stringify({ rowCount: 1, digest: 'b'.repeat(64), cutoffAt: '2026-01-10T10:00:00.000Z' }),
      })
      expect(response.status).toBe(403)
    } finally {
      await server.close()
    }
  })
})
