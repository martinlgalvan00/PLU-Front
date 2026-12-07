// @vitest-environment node
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { parseTicketCredential } from '../shared/ticketCredential.js'
import {
  createTicketSigningKeys,
  runtimeCredentialEnvironment,
} from '../server/modules/ticketCredentials/ticketSigningKeys.js'
import {
  createSignedTicketResolver,
  issueTicketCredential,
  signCheckinManifest,
  ticketCredentialWindow,
} from '../server/modules/ticketCredentials/ticketCredentialService.js'
import {
  SIGNED_OFFLINE_STATE,
  acceptSignedManifest,
  evaluateSignedTicketOffline,
  indexManifestTickets,
  registryFromKeySet,
} from '../src/services/signedTicketOffline.js'

const EVENT_ID = '2b1f5f3e-6d8a-4c1e-9a77-0c4d1b2e3f40'
const NOW = new Date('2026-12-12T15:00:00Z')

function pem() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }),
  }
}

function keysFor(keyring, env = { VERCEL_ENV: 'production' }) {
  return createTicketSigningKeys({ ...env, PLU_TICKET_SIGNING_KEYS: JSON.stringify(keyring) })
}

function ticket(overrides = {}) {
  return {
    id: randomUUID(),
    event_id: EVENT_ID,
    qr_token: randomUUID(),
    credential_generation: 0,
    created_at: '2026-11-20T12:00:00Z',
    event_ends_at: '2026-12-13T23:00:00Z',
    ...overrides,
  }
}

function keySetOf(keys) {
  return { issuer: keys.issuer, environment: keys.environment, keys: keys.publicEntries() }
}

describe('runtimeCredentialEnvironment', () => {
  it('Vercel manda; si no, NODE_ENV', () => {
    expect(runtimeCredentialEnvironment({ VERCEL_ENV: 'preview', NODE_ENV: 'production' })).toBe('preview')
    expect(runtimeCredentialEnvironment({ NODE_ENV: 'production' })).toBe('production')
    expect(runtimeCredentialEnvironment({ NODE_ENV: 'test' })).toBe('test')
    expect(runtimeCredentialEnvironment({})).toBe('development')
  })
})

describe('createTicketSigningKeys', () => {
  const k1 = pem()

  it('producción sin variable: no firma, no verifica, no inventa una efímera', () => {
    const keys = createTicketSigningKeys({ VERCEL_ENV: 'production' })
    expect(keys.available).toBe(false)
    expect(keys.registry).toBeNull()
    expect(issueTicketCredential(keys, ticket())).toBeNull()
    expect(createTicketSigningKeys({ VERCEL_ENV: 'preview' }).available).toBe(false)
  })

  it('desarrollo sin variable: efímera, marcada como tal', () => {
    const keys = createTicketSigningKeys({ NODE_ENV: 'development' })
    expect(keys.ephemeral).toBe(true)
    expect(keys.environment).toBe('development')
  })

  it('claves de producción en un preview: no firma (separación de entornos)', () => {
    const keys = keysFor(
      { environment: 'production', activeKid: 'p1', issue: true, keys: { p1: { privatePem: k1.privatePem } } },
      { VERCEL_ENV: 'preview' },
    )
    expect(keys.available).toBe(false)
    expect(keys.configError).toMatch(/production/)
  })

  it('falla cerrado ante configuraciones peligrosas', () => {
    const k2 = pem()
    const base = { environment: 'production', activeKid: 'p2', issue: true }
    // Una retirada que conserva la privada.
    expect(
      keysFor({ ...base, keys: { p2: { privatePem: k2.privatePem }, p1: { privatePem: k1.privatePem } } }).available,
    ).toBe(false)
    // Activa sin privada, o marcada revocada.
    expect(keysFor({ ...base, keys: { p2: { publicPem: k2.publicPem } } }).available).toBe(false)
    expect(keysFor({ ...base, keys: { p2: { privatePem: k2.privatePem, status: 'revoked' } } }).available).toBe(false)
    // Otra curva.
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' })
    expect(keysFor({ ...base, keys: { p2: { privatePem: ec } } }).available).toBe(false)
    expect(createTicketSigningKeys({ VERCEL_ENV: 'production', PLU_TICKET_SIGNING_KEYS: '{x' }).available).toBe(false)
  })

  it('regresión: un verifyUntil inválido deja la firma no disponible en vez de tirar', () => {
    const k2 = pem()
    const keyring = {
      environment: 'production',
      activeKid: 'p2',
      issue: true,
      keys: { p2: { privatePem: k2.privatePem }, p1: { publicPem: k1.publicPem, status: 'retired', verifyUntil: 'basura' } },
    }
    let keys
    expect(() => {
      keys = keysFor(keyring)
    }).not.toThrow()
    expect(keys.available).toBe(false)
    expect(keys.canIssue).toBe(false)
    expect(keys.registry).toBeNull()
    expect(keys.configError).toMatch(/verifyUntil/)
  })

  it('issue:false verifica pero no emite (despliegue en dos pasos)', () => {
    const keys = keysFor({ environment: 'production', activeKid: 'p1', keys: { p1: { privatePem: k1.privatePem } } })
    expect(keys.available).toBe(true)
    expect(keys.canIssue).toBe(false)
    expect(issueTicketCredential(keys, ticket())).toBeNull()
  })

  it('lo publicable nunca trae la parte privada', () => {
    const keys = keysFor({ environment: 'production', activeKid: 'p1', issue: true, keys: { p1: { privatePem: k1.privatePem } } })
    const serialized = JSON.stringify(keys.publicEntries())
    expect(serialized).not.toMatch(/"d"|PRIVATE/)
    expect(keys.publicEntries()[0]).toMatchObject({ kid: 'p1', alg: 'Ed25519', status: 'active', environment: 'production' })
  })
})

describe('emisión', () => {
  const k1 = pem()
  const keys = keysFor({ environment: 'production', activeKid: 'p1', issue: true, keys: { p1: { privatePem: k1.privatePem } } })

  it('es determinista: el mismo ticket da siempre el mismo QR', () => {
    const row = ticket()
    expect(issueTicketCredential(keys, row)).toBe(issueTicketCredential(keys, row))
  })

  it('la ventana respeta el evento y deja margen para impresos', () => {
    const window = ticketCredentialWindow({ createdAt: '2026-11-20T12:00:00Z', eventEndsAt: '2026-12-13T23:00:00Z' })
    expect(new Date(window.notBefore * 1000).toISOString()).toBe('2026-11-20T12:00:00.000Z')
    expect(new Date(window.expiresAt * 1000).toISOString()).toBe('2027-01-12T23:00:00.000Z')
    expect(ticketCredentialWindow({ createdAt: null })).toBeNull()
  })

  it('no firma el qr_token: el QR firmado no contiene la credencial vieja', () => {
    const row = ticket()
    const text = issueTicketCredential(keys, row)
    const { claims } = parseTicketCredential(text)
    expect(claims.ticketId).toBe(row.id)
    expect(text).not.toContain(row.qr_token)
    expect(JSON.stringify(claims)).not.toContain(row.qr_token)
  })
})

describe('resolución online (anti-downgrade y reemisión)', () => {
  const k1 = pem()
  const keys = keysFor({ environment: 'production', activeKid: 'p1', issue: true, keys: { p1: { privatePem: k1.privatePem } } })

  function resolverWith(row) {
    const loadTicket = vi.fn(async (id) => (row && id === row.id ? row : null))
    return { resolver: createSignedTicketResolver({ keys, loadTicket, now: () => NOW }), loadTicket }
  }

  it('el QR firmado resuelve al mismo qr_token que el QR viejo (mismo control de consumo)', async () => {
    const row = ticket()
    const { resolver } = resolverWith(row)
    const resolved = await resolver.resolve(issueTicketCredential(keys, row))
    expect(resolved).toMatchObject({ qrToken: row.qr_token, ticketId: row.id, generation: 0 })
  })

  it('una firma inválida se rechaza sin buscar la entrada: nunca cae a legacy', async () => {
    const row = ticket()
    const { resolver, loadTicket } = resolverWith(row)
    const text = issueTicketCredential(keys, row)
    const broken = `${text.slice(0, -3)}${text.slice(-3) === 'AAA' ? 'BBB' : 'AAA'}`
    await expect(resolver.resolve(broken)).rejects.toMatchObject({
      status: 400,
      details: expect.objectContaining({ code: 'TICKET_CREDENTIAL_INVALID' }),
    })
    await expect(resolver.resolve('PT7:QUALQUIERA')).rejects.toMatchObject({ status: 400 })
    expect(loadTicket).not.toHaveBeenCalled()
  })

  it('una credencial reemplazada (generación vieja) se rechaza con motivo propio', async () => {
    const row = ticket()
    const old = issueTicketCredential(keys, row)
    const { resolver } = resolverWith({ ...row, credential_generation: 1 })
    await expect(resolver.resolve(old)).rejects.toMatchObject({
      status: 409,
      details: expect.objectContaining({ code: 'TICKET_CREDENTIAL_SUPERSEDED', reason: 'superseded' }),
    })
  })

  it('si la base dice otro evento, el QR no es de esa entrada', async () => {
    const row = ticket()
    const text = issueTicketCredential(keys, row)
    const { resolver } = resolverWith({ ...row, event_id: randomUUID() })
    await expect(resolver.resolve(text)).rejects.toMatchObject({ details: expect.objectContaining({ reason: 'wrong_event' }) })
  })

  it('evento del puesto distinto al firmado: rechazo antes de leer la base', async () => {
    const row = ticket()
    const { resolver, loadTicket } = resolverWith(row)
    await expect(
      resolver.resolve(issueTicketCredential(keys, row), { expectedEventId: randomUUID() }),
    ).rejects.toMatchObject({ details: expect.objectContaining({ reason: 'wrong_event' }) })
    expect(loadTicket).not.toHaveBeenCalled()
  })

  it('sin claves en el proceso: 503, no "aceptar sin verificar"', async () => {
    const off = createTicketSigningKeys({ VERCEL_ENV: 'production' })
    const resolver = createSignedTicketResolver({ keys: off, loadTicket: async () => ticket() })
    await expect(resolver.resolve('PT1:AAAA')).rejects.toMatchObject({ status: 503 })
  })

  it('rotación: lo firmado con la clave retirada sigue resolviendo; la revocada no', async () => {
    const k2 = pem()
    const row = ticket()
    const before = issueTicketCredential(keys, row)
    const rotated = keysFor({
      environment: 'production',
      activeKid: 'p2',
      issue: true,
      keys: { p2: { privatePem: k2.privatePem }, p1: { publicPem: k1.publicPem } },
    })
    const ok = createSignedTicketResolver({ keys: rotated, loadTicket: async () => row, now: () => NOW })
    await expect(ok.resolve(before)).resolves.toMatchObject({ qrToken: row.qr_token })
    expect(parseTicketCredential(issueTicketCredential(rotated, row)).claims.kid).toBe('p2')

    const revoked = keysFor({
      environment: 'production',
      activeKid: 'p2',
      issue: true,
      keys: { p2: { privatePem: k2.privatePem }, p1: { publicPem: k1.publicPem, status: 'revoked' } },
    })
    const no = createSignedTicketResolver({ keys: revoked, loadTicket: async () => row, now: () => NOW })
    await expect(no.resolve(before)).rejects.toMatchObject({ details: expect.objectContaining({ reason: 'key_revoked' }) })
  })
})

describe('manifiesto offline firmado', () => {
  const k1 = pem()
  const keys = keysFor({ environment: 'production', activeKid: 'p1', issue: true, keys: { p1: { privatePem: k1.privatePem } } })
  const registry = registryFromKeySet(keySetOf(keys))

  async function signedList(body, { at = NOW, revision = 'r1', slug = 'pitbull' } = {}) {
    const manifestSignature = await signCheckinManifest(keys, body, { eventSlug: slug, revision, now: at })
    return { ...body, manifestSignature }
  }

  const body = {
    tickets: [{ ticketId: randomUUID(), qrToken: randomUUID(), status: 'pagada', validFrom: new Date('2026-12-12T00:00:00Z') }],
    registrations: [],
    privacy: { version: 1, salt: 'x' },
  }

  it('acepta la lista intacta (también tras el viaje por JSON)', async () => {
    const wire = JSON.parse(JSON.stringify(await signedList(body)))
    const result = await acceptSignedManifest(wire, { registry, eventSlug: 'pitbull', now: NOW })
    expect(result.ok).toBe(true)
    expect(result.accepted.revision).toBe('r1')
  })

  it('rechaza una lista alterada, de otro evento, vencida o sin firma', async () => {
    const wire = JSON.parse(JSON.stringify(await signedList(body)))
    wire.tickets[0].status = 'pagada '
    expect((await acceptSignedManifest(wire, { registry, eventSlug: 'pitbull', now: NOW })).reason).toBe('body_mismatch')

    const added = JSON.parse(JSON.stringify(await signedList(body)))
    added.tickets.push({ ticketId: randomUUID(), status: 'pagada' })
    expect((await acceptSignedManifest(added, { registry, eventSlug: 'pitbull', now: NOW })).reason).toBe('body_mismatch')

    const header = JSON.parse(JSON.stringify(await signedList(body)))
    header.manifestSignature.header.eventSlug = 'otro'
    expect((await acceptSignedManifest(header, { registry, eventSlug: 'otro', now: NOW })).reason).toBe('bad_signature')

    const other = JSON.parse(JSON.stringify(await signedList(body)))
    expect((await acceptSignedManifest(other, { registry, eventSlug: 'otro', now: NOW })).reason).toBe('wrong_event')

    const later = new Date(NOW.getTime() + 49 * 3600 * 1000)
    expect((await acceptSignedManifest(other, { registry, eventSlug: 'pitbull', now: later })).reason).toBe('expired')

    expect((await acceptSignedManifest(body, { registry, eventSlug: 'pitbull', now: NOW })).reason).toBe('unsigned')
  })

  it('rollback: una lista más vieja que la aceptada se rechaza, salvo mismo contenido', async () => {
    const older = await signedList(body, { at: new Date(NOW.getTime() - 60000), revision: 'r0' })
    const previous = { sequence: NOW.getTime(), revision: 'r1' }
    expect((await acceptSignedManifest(older, { registry, eventSlug: 'pitbull', previous, now: NOW })).reason).toBe('rollback')
    const sameContent = await signedList(body, { at: new Date(NOW.getTime() - 500), revision: 'r1' })
    expect((await acceptSignedManifest(sameContent, { registry, eventSlug: 'pitbull', previous, now: NOW })).ok).toBe(true)
  })

  it('una clave de otro sistema no firma listas válidas', async () => {
    const intruder = keysFor({ environment: 'production', activeKid: 'p1', issue: true, keys: { p1: { privatePem: pem().privatePem } } })
    const manifestSignature = await signCheckinManifest(intruder, body, { eventSlug: 'pitbull', now: NOW })
    const result = await acceptSignedManifest({ ...body, manifestSignature }, { registry, eventSlug: 'pitbull', now: NOW })
    expect(result.reason).toBe('bad_signature')
  })
})

describe('evaluateSignedTicketOffline', () => {
  const k1 = pem()
  const keys = keysFor({ environment: 'production', activeKid: 'p1', issue: true, keys: { p1: { privatePem: k1.privatePem } } })
  const registry = registryFromKeySet(keySetOf(keys))
  const row = ticket()
  const code = issueTicketCredential(keys, row)
  const entry = { ticketId: row.id, qrToken: row.qr_token, status: 'pagada', validityStatus: 'valid', credentialGeneration: 0 }
  const context = (rows) => ({ registry, eventId: EVENT_ID, manifestIndex: indexManifestTickets(rows), now: NOW, statusAsOf: '2026-12-12T14:00:00Z' })

  it('firma válida + en la lista + pagada = elegible, nunca "acreditado"', async () => {
    const result = await evaluateSignedTicketOffline(code, context([entry]))
    expect(result).toMatchObject({
      state: SIGNED_OFFLINE_STATE.ELIGIBLE,
      signatureValid: true,
      statusKnown: true,
      eligible: true,
      identityChecked: false,
      localAdmission: false,
      globalConfirmed: false,
    })
    expect(result.entry.qrToken).toBe(row.qr_token)
  })

  it('firma válida pero fuera de la última lista: a revisión, no verde', async () => {
    const result = await evaluateSignedTicketOffline(code, context([]))
    expect(result).toMatchObject({ state: SIGNED_OFFLINE_STATE.SIGNED_UNKNOWN, signatureValid: true, eligible: false })
  })

  it('cancelada, fuera de día, ya ingresada o reemplazada', async () => {
    expect((await evaluateSignedTicketOffline(code, context([{ ...entry, status: 'cancelada' }]))).state).toBe('not_eligible')
    expect((await evaluateSignedTicketOffline(code, context([{ ...entry, validityStatus: 'not_available_today' }]))).state).toBe('not_eligible')
    expect((await evaluateSignedTicketOffline(code, context([{ ...entry, checkedInAt: '2026-12-12T13:00:00Z' }]))).state).toBe('already_in')
    expect((await evaluateSignedTicketOffline(code, context([{ ...entry, credentialGeneration: 1 }]))).state).toBe('superseded')
  })

  it('firma alterada u otro evento: inválida aunque el ticketId esté en la lista', async () => {
    const broken = `${code.slice(0, 20)}${code[20] === 'A' ? 'B' : 'A'}${code.slice(21)}`
    expect((await evaluateSignedTicketOffline(broken, context([entry]))).state).toBe('invalid')
    const otherEvent = { ...context([entry]), eventId: randomUUID() }
    expect((await evaluateSignedTicketOffline(code, otherEvent)).reason).toBe('wrong_event')
  })

  it('el registro del dispositivo no acepta claves privadas', () => {
    const privateJwk = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
    const keySet = keySetOf(keys)
    keySet.keys[0].jwk = privateJwk
    expect(() => registryFromKeySet(keySet)).toThrow(/privada/)
  })
})
