// @vitest-environment node
import { generateKeyPairSync, randomBytes, randomUUID, sign as nodeSign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  MAX_SIGNED_CREDENTIAL_LENGTH,
  TICKET_CREDENTIAL_PREFIX,
  decodeBase32,
  encodeBase32,
  encodeTicketCredential,
  looksLikeSignedTicketCredential,
  parseTicketCredential,
  serializeTicketClaims,
  ticketSigningInput,
} from '../shared/ticketCredential.js'
import {
  bytesToBase64Url,
  createVerificationKeyRegistry,
  verifyTicketCredential,
} from '../shared/ticketCredentialVerifier.js'

const ENV = { issuer: 'plu-arg', environment: 'test' }
const NOW = new Date('2026-12-12T15:00:00Z')
const NOW_S = Math.floor(NOW.getTime() / 1000)
const EVENT_ID = '2b1f5f3e-6d8a-4c1e-9a77-0c4d1b2e3f40'
const TICKET_ID = 'a3d9c0b2-51e4-4f7a-8c20-6b9e1d4f7a10'

function keyPair(kid = 'k1', overrides = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    kid,
    privateKey,
    entry: {
      kid,
      alg: 'Ed25519',
      status: 'active',
      issuer: 'plu-arg',
      environment: 'test',
      jwk: publicKey.export({ format: 'jwk' }),
      ...overrides,
    },
  }
}

function claims(overrides = {}) {
  return {
    kid: 'k1',
    ticketId: TICKET_ID,
    eventId: EVENT_ID,
    generation: 0,
    notBefore: NOW_S - 86400,
    expiresAt: NOW_S + 30 * 86400,
    ...overrides,
  }
}

function issue(key, overrides = {}) {
  const body = serializeTicketClaims(claims({ kid: key.kid, ...overrides }))
  const signature = new Uint8Array(nodeSign(null, Buffer.from(ticketSigningInput(body)), key.privateKey))
  return encodeTicketCredential(body, signature)
}

/** Reconstruye el QR con el cuerpo cambiado y la firma original. */
function tamper(text, mutate) {
  const bytes = decodeBase32(text.slice(TICKET_CREDENTIAL_PREFIX.length))
  mutate(bytes)
  return `${TICKET_CREDENTIAL_PREFIX}${encodeBase32(bytes)}`
}

describe('base32', () => {
  it('ida y vuelta para todos los largos', () => {
    for (let length = 0; length < 40; length += 1) {
      const bytes = new Uint8Array(randomBytes(length))
      expect(decodeBase32(encodeBase32(bytes))).toEqual(bytes)
    }
  })

  it('vectores de RFC 4648', () => {
    const vectors = { f: 'MY', fo: 'MZXQ', foo: 'MZXW6', foob: 'MZXW6YQ', fooba: 'MZXW6YTB', foobar: 'MZXW6YTBOI' }
    for (const [plain, encoded] of Object.entries(vectors)) {
      expect(encodeBase32(new TextEncoder().encode(plain))).toBe(encoded)
    }
  })

  it('es estricto: sin caracteres ajenos, sin largos imposibles, sin bits de relleno', () => {
    expect(decodeBase32('MY0')).toBeNull()
    expect(decodeBase32('M')).toBeNull()
    expect(decodeBase32('MZ')).toBeNull() // bits de relleno != 0: escritura alternativa de "f"
    expect(decodeBase32('my')).toBeNull()
  })
})

describe('formato PT1', () => {
  it('es compacto y entra entero en el modo alfanumérico del QR', () => {
    const key = keyPair('t2612')
    const text = issue(key)
    expect(text).toMatch(/^PT1:[A-Z2-7]+$/)
    expect(text.length).toBeLessThanOrEqual(190)
  })

  it('serializa de forma determinista y rechaza claims fuera de rango', () => {
    expect(serializeTicketClaims(claims())).toEqual(serializeTicketClaims(claims()))
    expect(() => serializeTicketClaims(claims({ kid: 'KID-MAYUS' }))).toThrow()
    expect(() => serializeTicketClaims(claims({ kid: 'demasiado-largo' }))).toThrow()
    expect(() => serializeTicketClaims(claims({ generation: 256 }))).toThrow()
    expect(() => serializeTicketClaims(claims({ expiresAt: NOW_S - 90000 }))).toThrow()
    expect(() => serializeTicketClaims(claims({ ticketId: 'no-uuid' }))).toThrow()
  })

  it('no lleva datos personales: el cuerpo son ids, generación y fechas', () => {
    const parsed = parseTicketCredential(issue(keyPair()))
    expect(Object.keys(parsed.claims).sort()).toEqual(
      ['eventId', 'expiresAt', 'generation', 'kid', 'notBefore', 'ticketId', 'type', 'version'].sort(),
    )
  })

  it('reconoce el prefijo firmado en cualquier caja y con invisibles', () => {
    expect(looksLikeSignedTicketCredential('pt1:abc')).toBe(true)
    expect(looksLikeSignedTicketCredential('​PT9:X')).toBe(true)
    expect(looksLikeSignedTicketCredential(TICKET_ID)).toBe(false)
    expect(looksLikeSignedTicketCredential('https://plu-arg.com/?credencial=x')).toBe(false)
  })

  it('parser: tamaño, forma, versión y tipo, sin tirar nunca', () => {
    const text = issue(keyPair())
    expect(parseTicketCredential(`PT1:${'A'.repeat(MAX_SIGNED_CREDENTIAL_LENGTH)}`).reason).toBe('too_long')
    expect(parseTicketCredential('PT2:AAAA').reason).toBe('unsupported_version')
    expect(parseTicketCredential('PT1:').reason).toBe('malformed')
    expect(parseTicketCredential('PT1:0189').reason).toBe('malformed')
    expect(parseTicketCredential(null).reason).toBe('malformed')
    expect(parseTicketCredential(tamper(text, (b) => { b[0] = 2 })).reason).toBe('unsupported_version')
    expect(parseTicketCredential(tamper(text, (b) => { b[1] = 9 })).reason).toBe('unsupported_type')
    // Bytes de más al final: ambigüedad, se rechaza.
    const extra = decodeBase32(text.slice(4))
    const longer = new Uint8Array(extra.length + 5)
    longer.set(extra)
    expect(parseTicketCredential(`PT1:${encodeBase32(longer)}`).reason).toBe('malformed')
    // Minúsculas (lector que cambia la caja): mismo resultado.
    expect(parseTicketCredential(text.toLowerCase()).ok).toBe(true)
  })

  it('fuzz: 20.000 entradas aleatorias nunca tiran ni verifican', async () => {
    const key = keyPair()
    const registry = createVerificationKeyRegistry([key.entry], ENV)
    const valid = issue(key)
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567:01-_ '
    let accepted = 0
    for (let round = 0; round < 20000; round += 1) {
      let candidate
      if (round % 3 === 0) {
        // Mutación de un carácter del QR válido.
        const index = 4 + (round % (valid.length - 4))
        const replacement = alphabet[round % alphabet.length]
        candidate = valid.slice(0, index) + replacement + valid.slice(index + 1)
        if (candidate === valid) continue
      } else {
        const length = round % 260
        candidate = `PT1:${Array.from(randomBytes(length), (byte) => alphabet[byte % alphabet.length]).join('')}`
      }
      expect(() => parseTicketCredential(candidate)).not.toThrow()
      if (round % 10 === 0) {
        const result = await verifyTicketCredential(candidate, { registry, now: NOW })
        if (result.ok) accepted += 1
      }
    }
    expect(accepted).toBe(0)
  })
})

describe('verifyTicketCredential', () => {
  const key = keyPair()
  const registry = createVerificationKeyRegistry([key.entry], ENV)

  it('firma y verifica; los claims salen sólo verificados', async () => {
    const result = await verifyTicketCredential(issue(key), { registry, expectedEventId: EVENT_ID, now: NOW })
    expect(result).toMatchObject({ ok: true, signatureValid: true, kid: 'k1' })
    expect(result.claims).toMatchObject({ ticketId: TICKET_ID, eventId: EVENT_ID, generation: 0 })
  })

  it.each([
    ['TicketId', (b) => { b[3 + 2 + 5] ^= 1 }],
    ['EventId', (b) => { b[3 + 2 + 16 + 3] ^= 1 }],
    ['generación', (b) => { b[3 + 2 + 32] = 7 }],
    ['vigencia', (b) => { b[3 + 2 + 33 + 7] ^= 0xff }],
    ['firma', (b) => { b[b.length - 1] ^= 1 }],
  ])('detecta la manipulación de %s', async (_label, mutate) => {
    const forged = tamper(issue(key), mutate)
    const result = await verifyTicketCredential(forged, { registry, now: NOW })
    expect(result.ok).toBe(false)
    expect(result.signatureValid).toBe(false)
    expect(result.claims).toBeUndefined()
  })

  it('cambiar el kid a otra clave conocida no transplanta la firma', async () => {
    const other = keyPair('k2')
    const both = createVerificationKeyRegistry([key.entry, { ...other.entry, status: 'retired' }], ENV)
    const forged = tamper(issue(key), (b) => { b[4] = '2'.charCodeAt(0) })
    expect((await verifyTicketCredential(forged, { registry: both, now: NOW })).reason).toBe('bad_signature')
  })

  it('clave incorrecta, desconocida, revocada y vencida', async () => {
    const stranger = keyPair('k1')
    expect((await verifyTicketCredential(issue(stranger), { registry, now: NOW })).reason).toBe('bad_signature')
    expect((await verifyTicketCredential(issue(keyPair('zz')), { registry, now: NOW })).reason).toBe('unknown_key')

    const revoked = createVerificationKeyRegistry([{ ...key.entry, status: 'revoked' }], ENV)
    expect((await verifyTicketCredential(issue(key), { registry: revoked, now: NOW })).reason).toBe('key_revoked')

    const expiredKey = createVerificationKeyRegistry(
      [{ ...key.entry, verifyUntil: '2026-12-01T00:00:00Z' }],
      ENV,
    )
    expect((await verifyTicketCredential(issue(key), { registry: expiredKey, now: NOW })).reason).toBe('key_expired')
  })

  it('emisor y entorno: una clave de desarrollo no verifica en producción', async () => {
    const prod = createVerificationKeyRegistry([{ ...key.entry, environment: 'development' }], {
      issuer: 'plu-arg',
      environment: 'test',
    })
    expect((await verifyTicketCredential(issue(key), { registry: prod, now: NOW })).reason).toBe('wrong_environment')
    const otherIssuer = createVerificationKeyRegistry([{ ...key.entry, issuer: 'otra' }], ENV)
    expect((await verifyTicketCredential(issue(key), { registry: otherIssuer, now: NOW })).reason).toBe('wrong_issuer')
  })

  it('evento ajeno, todavía no vigente y vencida (con tolerancia de reloj)', async () => {
    const otherEvent = randomUUID()
    expect(
      (await verifyTicketCredential(issue(key), { registry, expectedEventId: otherEvent, now: NOW })).reason,
    ).toBe('wrong_event')
    const future = issue(key, { notBefore: NOW_S + 3600, expiresAt: NOW_S + 7200 })
    expect((await verifyTicketCredential(future, { registry, now: NOW })).reason).toBe('not_yet_valid')
    const past = issue(key, { notBefore: NOW_S - 7200, expiresAt: NOW_S - 3600 })
    expect((await verifyTicketCredential(past, { registry, now: NOW })).reason).toBe('expired')
    const almost = issue(key, { notBefore: NOW_S + 120, expiresAt: NOW_S + 7200 })
    expect((await verifyTicketCredential(almost, { registry, now: NOW })).ok).toBe(true)
  })

  it('no hay algoritmo negociable: el registro sólo acepta Ed25519 públicas', () => {
    expect(() => createVerificationKeyRegistry([{ ...key.entry, alg: 'none' }], ENV)).toThrow()
    expect(() => createVerificationKeyRegistry([{ ...key.entry, alg: 'HS256' }], ENV)).toThrow()
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' })
    expect(() => createVerificationKeyRegistry([{ ...key.entry, jwk: ec }], ENV)).toThrow()
    // Algorithm confusion: los bytes de una clave pública usados como secreto HMAC.
    expect(() =>
      createVerificationKeyRegistry([{ ...key.entry, jwk: { kty: 'oct', k: key.entry.jwk.x } }], ENV),
    ).toThrow()
  })

  it('un dispositivo con sólo claves públicas no puede emitir una credencial aceptada', async () => {
    const privateJwk = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
    expect(() => createVerificationKeyRegistry([{ ...key.entry, jwk: privateJwk }], ENV)).toThrow(/privada/)
    // Con la pública no hay firma posible: lo mejor que puede hacer es
    // reusar una firma existente sobre otro cuerpo, y eso no verifica.
    const parsed = parseTicketCredential(issue(key))
    const forgedBody = serializeTicketClaims(claims({ ticketId: randomUUID() }))
    const forged = encodeTicketCredential(forgedBody, new Uint8Array(parsed.signature))
    expect((await verifyTicketCredential(forged, { registry, now: NOW })).reason).toBe('bad_signature')
  })

  it('una firma de otro contexto (sin el prefijo de dominio) no sirve', async () => {
    const body = serializeTicketClaims(claims())
    const raw = new Uint8Array(nodeSign(null, Buffer.from(body), key.privateKey))
    expect((await verifyTicketCredential(encodeTicketCredential(body, raw), { registry, now: NOW })).reason).toBe(
      'bad_signature',
    )
  })
})

describe('vectores oficiales Ed25519 (RFC 8032 §7.1) por WebCrypto', () => {
  const vectors = [
    {
      publicKey: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
      message: '',
      signature:
        'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    },
    {
      publicKey: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
      message: '72',
      signature:
        '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
    },
  ]
  const hex = (value) => Uint8Array.from(value.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))

  it.each(vectors)('verifica el vector %#', async ({ publicKey, message, signature }) => {
    const registry = createVerificationKeyRegistry(
      [
        {
          kid: 'rfc',
          alg: 'Ed25519',
          status: 'active',
          ...ENV,
          jwk: { kty: 'OKP', crv: 'Ed25519', x: bytesToBase64Url(hex(publicKey)) },
        },
      ],
      ENV,
    )
    const { key } = registry.select('rfc')
    const cryptoKey = await registry.importKey(key)
    expect(await crypto.subtle.verify('Ed25519', cryptoKey, hex(signature), hex(message))).toBe(true)
    const broken = hex(signature)
    broken[0] ^= 1
    expect(await crypto.subtle.verify('Ed25519', cryptoKey, broken, hex(message))).toBe(false)
  })
})

describe('lectores de escaneo: PT1 nunca se reinterpreta', async () => {
  const { parseCredentialScan, buildCredentialUrl } = await import('../src/lib/credentialQr.js')
  const { prepareCheckinScan } = await import('../src/lib/doorSpokenCode.js')
  const text = issue(keyPair('t1'))

  it('parseCredentialScan lo marca firmado y de entrada, en mayúsculas', () => {
    expect(parseCredentialScan(` ${text.toLowerCase()} `)).toEqual({
      code: text,
      eventSlug: null,
      type: 'ticket',
      signed: true,
    })
  })

  it('prepareCheckinScan lo manda como credencial aunque la firma esté rota', () => {
    expect(prepareCheckinScan(text)).toMatchObject({ kind: 'credential', parsed: { signed: true } })
    expect(prepareCheckinScan('PT1:ABC')).toMatchObject({ kind: 'credential', parsed: { signed: true } })
    expect(prepareCheckinScan('pt9:xyz')).toMatchObject({ kind: 'credential' })
  })

  it('el QR firmado va al código tal cual, sin envolverlo en una URL', () => {
    expect(buildCredentialUrl({ code: text, eventSlug: 'pitbull', type: 'ticket' })).toBe(text)
    expect(buildCredentialUrl({ code: TICKET_ID, eventSlug: 'pitbull', type: 'ticket' })).toMatch(/credencial=/)
  })
})

// Fase 04 (H13): una "clave pública" de orden chico hace verificar una firma
// trivial (R = identidad, S = 0) para cualquier cuerpo. No entra al registro.
describe('registro: claves de orden chico', () => {
  const smallOrder = [
    '0100000000000000000000000000000000000000000000000000000000000000',
    '0100000000000000000000000000000000000000000000000000000000000080',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
    'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  ]

  it.each(smallOrder)('rechaza %s', (hex) => {
    const entry = { ...keyPair('k1').entry, jwk: { kty: 'OKP', crv: 'Ed25519', x: bytesToBase64Url(Buffer.from(hex, 'hex')) } }
    expect(() => createVerificationKeyRegistry([entry], ENV)).toThrow(/orden chico/)
  })

  it('la firma trivial con la identidad no verifica porque la clave no entra', async () => {
    const forgedBody = serializeTicketClaims(claims())
    const forged = encodeTicketCredential(forgedBody, new Uint8Array(64).fill(0).map((_, i) => (i === 0 ? 1 : 0)))
    const identity = { ...keyPair('k1').entry, jwk: { kty: 'OKP', crv: 'Ed25519', x: bytesToBase64Url(Buffer.from(smallOrder[0], 'hex')) } }
    expect(() => createVerificationKeyRegistry([identity], ENV)).toThrow()
    // Con una clave real, esa misma "firma" es inválida.
    const registry = createVerificationKeyRegistry([keyPair('k1').entry], ENV)
    const result = await verifyTicketCredential(forged, { registry, now: NOW })
    expect(result).toMatchObject({ ok: false, reason: 'bad_signature' })
  })
})

// Fase 04 (H12): las marcas invisibles que agregan lectores y apps de
// mensajería no pueden hacer que un PT1 se trate como QR viejo.
describe('PT1 con marcas invisibles adelante', () => {
  it.each(['\u2060', '\u200E', '\u200F', '\u180E', '\u200B', '\uFEFF'])('U+%s sigue siendo firmado', (mark) => {
    expect(looksLikeSignedTicketCredential(`${mark}PT1:ABCDEF`)).toBe(true)
  })
})
