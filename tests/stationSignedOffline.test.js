// @vitest-environment node
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// El QR firmado (PT1) en el puesto de Seguridad sin señal: claves y
// manifiesto verificados al bajar la lista, juicio contra la lista guardada,
// cola con el PT1 y sincronización que lo manda al servidor. Claves reales.

const memory = vi.hoisted(() => new Map())
vi.mock('idb-keyval', () => ({
  createStore: () => 'store',
  get: async (key) => memory.get(key),
  set: async (key, value) => {
    memory.set(key, structuredClone(value))
  },
  del: async (key) => {
    memory.delete(key)
  },
  keys: async () => [...memory.keys()],
}))

const apiRequest = vi.hoisted(() => vi.fn())
const apiGetMeta = vi.hoisted(() => vi.fn())
vi.mock('../src/lib/api.js', () => ({
  apiRequest: (...args) => apiRequest(...args),
  apiGetMeta: (...args) => apiGetMeta(...args),
}))

const db = vi.hoisted(() => ({ allowlist: null, enqueue: vi.fn(), find: vi.fn() }))
vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  getAllowlist: vi.fn(async () => db.allowlist),
  findInAllowlist: (...args) => db.find(...args),
  enqueueCheckin: (...args) => db.enqueue(...args),
  // Sin juegos en esta lista: el hallazgo sale tal cual.
  withBundleSibling: (_allowlist, found) => found,
}))

const { createTicketSigningKeys } = await import('../server/modules/ticketCredentials/ticketSigningKeys.js')
const { issueTicketCredential, signCheckinManifest } = await import(
  '../server/modules/ticketCredentials/ticketCredentialService.js'
)
const { acceptStationManifest, forgetStationSignedOffline, judgeSignedTicketOffline } = await import(
  '../src/services/stationSignedOffline.js'
)
const { STATION_SYNC_API, loadStationAllowlist, scanStationOffline } = await import(
  '../src/services/securityStation.js'
)

const SLUG = 'torneo-a'
const EVENT_ID = '2b1f5f3e-6d8a-4c1e-9a77-0c4d1b2e3f40'
const LIST_AT = new Date().toISOString()

function keysFor(kid = 'p1') {
  const { privateKey } = generateKeyPairSync('ed25519')
  return createTicketSigningKeys({
    VERCEL_ENV: 'production',
    PLU_TICKET_SIGNING_KEYS: JSON.stringify({
      environment: 'production',
      activeKid: kid,
      issue: true,
      keys: { [kid]: { privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }) } },
    }),
  })
}

const keySetOf = (keys) => ({ issuer: keys.issuer, environment: keys.environment, keys: keys.publicEntries() })

function ticket(overrides = {}) {
  return {
    id: randomUUID(),
    event_id: EVENT_ID,
    qr_token: randomUUID(),
    credential_generation: 0,
    created_at: '2026-01-10T12:00:00Z',
    event_ends_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    ...overrides,
  }
}

// Fila de la lista v2: huella e id, nunca el token.
function row(t, extra = {}) {
  return {
    ticketId: t.id,
    credentialGeneration: t.credential_generation,
    qrHash: 'a'.repeat(64),
    ticketCode: 'TCK-00012',
    attendeeName: 'Persona Ficticia',
    ticketTypeName: 'Entrada general',
    credentialScopes: [],
    status: 'pagada',
    validFrom: '2020-01-01T03:00:00Z',
    validUntil: '2099-01-01T03:00:00Z',
    ...extra,
  }
}

async function signedList(keys, tickets, { revision = 'r1', now } = {}) {
  const body = { tickets, registrations: [], privacy: { version: 2, salt: 's' }, serverNow: LIST_AT }
  const manifestSignature = await signCheckinManifest(keys, body, { eventSlug: SLUG, revision, now })
  return { ...body, manifestSignature }
}

/** Baja la lista "con señal" por la ruta real del puesto. */
async function download(keys, list) {
  apiRequest.mockImplementation(async (path) => {
    if (path === '/api/ticket-credentials/keys') return keySetOf(keys)
    throw new Error(`ruta inesperada ${path}`)
  })
  apiGetMeta.mockResolvedValue({ notModified: false, etag: 'W/"1"', data: list })
  await loadStationAllowlist(SLUG)
  db.allowlist = { downloadedAt: LIST_AT, tickets: list.tickets, registrations: [] }
}

beforeEach(async () => {
  memory.clear()
  apiRequest.mockReset()
  apiGetMeta.mockReset()
  db.enqueue.mockReset()
  db.find.mockReset()
  db.find.mockResolvedValue(null)
  db.allowlist = null
  await forgetStationSignedOffline(SLUG)
})

describe('PT1 sin señal en el puesto', () => {
  it('entrada vigente de la lista firmada: se encola con el PT1, sin token', async () => {
    const keys = keysFor()
    const t = ticket()
    await download(keys, await signedList(keys, [row(t)]))
    db.enqueue.mockResolvedValue({ localId: 'x' })

    const code = issueTicketCredential(keys, t)
    const result = await scanStationOffline({ eventSlug: SLUG, code: code.toLowerCase(), zoneScope: 'gate_tickets' })

    expect(result.outcome).toBe('queued_offline')
    expect(db.find).not.toHaveBeenCalled()
    expect(db.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'ticket',
        qrToken: null,
        ticketId: t.id,
        qrHash: 'a'.repeat(64),
        signedCredential: code,
      }),
    )
  })

  it('firma alterada: credencial no válida, nunca la búsqueda de siempre', async () => {
    const keys = keysFor()
    const t = ticket()
    await download(keys, await signedList(keys, [row(t)]))
    const code = issueTicketCredential(keys, t)
    const tampered = code.slice(0, -2) + (code.at(-2) === 'A' ? 'B' : 'A') + code.at(-1)

    const result = await scanStationOffline({ eventSlug: SLUG, code: tampered })
    expect(result.outcome).toBe('offline_credential_invalid')
    expect(db.find).not.toHaveBeenCalled()
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('firmada con otra clave: no válida', async () => {
    const keys = keysFor()
    const other = keysFor('p9')
    const t = ticket()
    await download(keys, await signedList(keys, [row(t)]))
    const result = await scanStationOffline({ eventSlug: SLUG, code: issueTicketCredential(other, t) })
    expect(result.outcome).toBe('offline_credential_invalid')
  })

  it('auténtica pero posterior a la lista (u otro evento): se deriva, no pasa', async () => {
    const keys = keysFor()
    await download(keys, await signedList(keys, [row(ticket())]))
    const result = await scanStationOffline({ eventSlug: SLUG, code: issueTicketCredential(keys, ticket()) })
    expect(result.outcome).toBe('offline_not_found')
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('credencial reemplazada (generación vieja): no válida', async () => {
    const keys = keysFor()
    const t = ticket()
    const code = issueTicketCredential(keys, t)
    await download(keys, await signedList(keys, [row(t, { credentialGeneration: 1 })]))
    const result = await scanStationOffline({ eventSlug: SLUG, code })
    expect(result.outcome).toBe('offline_credential_invalid')
  })

  it('reemitida después de bajar la lista (generación nueva): se deriva como desconocida, no "no válida"', async () => {
    const keys = keysFor()
    const t = ticket()
    await download(keys, await signedList(keys, [row(t, { credentialGeneration: 0 })]))
    const reissued = issueTicketCredential(keys, { ...t, credential_generation: 1 })
    const result = await scanStationOffline({ eventSlug: SLUG, code: reissued })
    expect(result.outcome).toBe('offline_not_found')
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('cancelada o ya usada: el mismo veredicto que cualquier entrada', async () => {
    const keys = keysFor()
    const cancelled = ticket()
    const used = ticket()
    await download(
      keys,
      await signedList(keys, [
        row(cancelled, { status: 'cancelada' }),
        row(used, { checkedInAt: '2026-12-12T12:00:00Z' }),
      ]),
    )
    const a = await scanStationOffline({ eventSlug: SLUG, code: issueTicketCredential(keys, cancelled) })
    const b = await scanStationOffline({ eventSlug: SLUG, code: issueTicketCredential(keys, used) })
    expect(a.outcome).not.toBe('queued_offline')
    expect(b.outcome).toBe('already_used')
    expect(db.enqueue).not.toHaveBeenCalled()
  })

  it('lista sin firma: el PT1 se deriva aunque la fila esté (falla cerrado)', async () => {
    const keys = keysFor()
    const t = ticket()
    const { manifestSignature: _sig, ...unsigned } = await signedList(keys, [row(t)])
    await download(keys, unsigned)
    const result = await scanStationOffline({ eventSlug: SLUG, code: issueTicketCredential(keys, t) })
    expect(result.outcome).toBe('offline_not_found')
  })

  it('una lista firmada más vieja de otra revisión (retroceso) apaga el PT1 sin señal', async () => {
    const keys = keysFor()
    const t = ticket()
    const older = await signedList(keys, [row(t)], { revision: 'r0', now: new Date(Date.now() - 60_000) })
    await download(keys, await signedList(keys, [row(t)], { revision: 'r1' }))
    expect(await acceptStationManifest(SLUG, older)).toMatchObject({ ok: false, reason: 'rollback' })
    const judged = await judgeSignedTicketOffline(SLUG, issueTicketCredential(keys, t), db.allowlist)
    expect(judged.outcome).toBe('offline_not_found')
  })

  it('regresión: reenviar el mismo manifiesto viejo dos veces (o tras uno sin firma) sigue siendo retroceso', async () => {
    const keys = keysFor()
    const t = ticket()
    const older = await signedList(keys, [row(t, { status: 'cancelada' })], {
      revision: 'r0',
      now: new Date(Date.now() - 60_000),
    })
    const current = await signedList(keys, [row(t)], { revision: 'r1' })
    await download(keys, current)
    expect(await acceptStationManifest(SLUG, older)).toMatchObject({ ok: false, reason: 'rollback' })
    // Antes el primer rechazo borraba la marca de agua y este segundo entraba.
    expect(await acceptStationManifest(SLUG, older)).toMatchObject({ ok: false, reason: 'rollback' })
    const { manifestSignature: _sig, ...unsigned } = current
    expect(await acceptStationManifest(SLUG, unsigned)).toMatchObject({ ok: false, reason: 'unsigned' })
    expect(await acceptStationManifest(SLUG, older)).toMatchObject({ ok: false, reason: 'rollback' })
    // Una lista nueva legítima vuelve a habilitar el PT1 sin señal.
    expect(await acceptStationManifest(SLUG, await signedList(keys, [row(t)], { revision: 'r2' }))).toMatchObject({
      ok: true,
    })
  })

  it('la lista firmada vencida (48 h) ya no habilita el PT1', async () => {
    const keys = keysFor()
    const t = ticket()
    await download(keys, await signedList(keys, [row(t)], { now: new Date(Date.now() - 49 * 3_600_000) }))
    const judged = await judgeSignedTicketOffline(SLUG, issueTicketCredential(keys, t), db.allowlist)
    expect(judged.outcome).toBe('offline_not_found')
  })

  it('sin red para las claves se usan las guardadas; un 503 las borra', async () => {
    const keys = keysFor()
    const t = ticket()
    await download(keys, await signedList(keys, [row(t)]))
    apiRequest.mockRejectedValue(Object.assign(new Error('sin red'), { status: 0 }))
    expect(await acceptStationManifest(SLUG, await signedList(keys, [row(t)], { revision: 'r2' }))).toMatchObject({
      ok: true,
    })
    apiRequest.mockRejectedValue(Object.assign(new Error('apagado'), { status: 503 }))
    expect(await acceptStationManifest(SLUG, await signedList(keys, [row(t)], { revision: 'r3' }))).toMatchObject({
      ok: false,
      reason: 'no_keys',
    })
  })
})

describe('sincronización del PT1 encolado', () => {
  it('sin token manda el PT1; con token, sólo el token', async () => {
    apiRequest.mockResolvedValue({ ok: true })
    const base = { localId: randomUUID(), kind: 'ticket', registrationId: null }
    await STATION_SYNC_API.ticket(
      { ...base, qrToken: null, ticketId: randomUUID(), signedCredential: 'PT1:ABC' },
      { eventSlug: SLUG, timeoutMs: 8000 },
    )
    await STATION_SYNC_API.ticket(
      { ...base, qrToken: 'b2222222-2222-4222-8222-222222222222', signedCredential: 'PT1:ABC' },
      { eventSlug: SLUG, timeoutMs: 8000 },
    )
    const first = JSON.parse(apiRequest.mock.calls[0][1].body)
    const second = JSON.parse(apiRequest.mock.calls[1][1].body)
    expect(first).toMatchObject({ qrToken: null, signedCredential: 'PT1:ABC' })
    expect(second.signedCredential).toBeUndefined()
  })
})
