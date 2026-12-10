import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { canonicalJson, createDocumentSigner } from '../server/lib/documentSigning.js'

function pem() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }),
  }
}

function signerWith(keys, activeKid) {
  return createDocumentSigner({
    NODE_ENV: 'production',
    PLU_SIGNING_KEYS: JSON.stringify({ activeKid, keys }),
  })
}

describe('canonicalJson', () => {
  it('ordena claves: el mismo dato da los mismos bytes', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 0 }], c: null } })).toBe(
      '{"a":{"c":null,"d":[2,{"y":0,"z":1}]},"b":1}',
    )
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}')
  })
})

describe('createDocumentSigner', () => {
  const k1 = pem()

  it('firma y verifica con la clave activa', () => {
    const signer = signerWith({ k1: { privatePem: k1.privatePem } }, 'k1')
    const { token, kid } = signer.sign({ id: 'x', n: 1 })
    expect(kid).toBe('k1')
    expect(token.startsWith('v1.k1.')).toBe(true)
    expect(signer.verify(token)).toEqual({ ok: true, kid: 'k1', payload: { id: 'x', n: 1 } })
  })

  it('rechaza un payload alterado, una firma ajena y un kid cambiado', () => {
    const signer = signerWith({ k1: { privatePem: k1.privatePem } }, 'k1')
    const [v, kid, body, sig] = signer.sign({ id: 'x', role: 'spectator' }).token.split('.')
    const forged = Buffer.from(JSON.stringify({ id: 'x', role: 'competitor' })).toString(
      'base64url',
    )
    expect(signer.verify([v, kid, forged, sig].join('.')).reason).toBe('bad_signature')

    const other = signerWith({ k9: { privatePem: pem().privatePem } }, 'k9')
    const foreign = other.sign({ id: 'x' }).token.replace('v1.k9.', 'v1.k1.')
    expect(signer.verify(foreign).reason).toBe('bad_signature')
    expect(signer.verify([v, 'k2', body, sig].join('.')).reason).toBe('unknown_key')
  })

  it('no tira con basura: malformado, versión desconocida, demasiado largo', () => {
    const signer = signerWith({ k1: { privatePem: k1.privatePem } }, 'k1')
    expect(signer.verify(null).reason).toBe('malformed')
    expect(signer.verify('a.b.c').reason).toBe('malformed')
    expect(signer.verify('v2.k1.e30.AA').reason).toBe('unsupported_version')
    expect(signer.verify(`v1.k1.${'A'.repeat(5000)}.AA`).reason).toBe('malformed')
    expect(signer.verify('v1.k1.<script>.AA').reason).toBe('malformed')
  })

  it('rotación: lo firmado con la clave retirada sigue verificando, lo nuevo usa la activa', () => {
    const k2 = pem()
    const before = signerWith({ k1: { privatePem: k1.privatePem } }, 'k1')
    const old = before.sign({ id: 'viejo' }).token
    const after = signerWith(
      { k1: { publicPem: k1.publicPem }, k2: { privatePem: k2.privatePem } },
      'k2',
    )
    expect(after.verify(old).ok).toBe(true)
    expect(after.sign({ id: 'nuevo' }).kid).toBe('k2')
    expect(after.publicKeys().map(({ kid, active }) => ({ kid, active }))).toEqual([
      { kid: 'k1', active: false },
      { kid: 'k2', active: true },
    ])
    // Sacar una clave comprometida invalida todo lo que firmó.
    const purged = signerWith({ k2: { privatePem: k2.privatePem } }, 'k2')
    expect(purged.verify(old).reason).toBe('unknown_key')
  })

  it('en producción sin PLU_SIGNING_KEYS deriva una clave estable de AUTH_SECRET', () => {
    const env = { NODE_ENV: 'production', AUTH_SECRET: 'secreto-de-produccion-para-test' }
    const signer = createDocumentSigner(env)
    expect(signer.available).toBe(true)
    expect(signer.ephemeral).toBe(false)
    expect(signer.activeKid).toMatch(/^auth-[0-9a-f]{12}$/)

    // Mismo AUTH_SECRET, otro proceso (otro deploy): verifica lo ya firmado.
    const { token } = signer.sign({ certificado: 'CERT-1' })
    const otherDeploy = createDocumentSigner({ ...env })
    expect(otherDeploy.activeKid).toBe(signer.activeKid)
    expect(otherDeploy.verify(token)).toMatchObject({
      ok: true,
      payload: { certificado: 'CERT-1' },
    })

    // Otro AUTH_SECRET: otra clave, y lo anterior deja de verificar.
    const rotated = createDocumentSigner({ ...env, AUTH_SECRET: 'otro-secreto' })
    expect(rotated.activeKid).not.toBe(signer.activeKid)
    expect(rotated.verify(token).reason).toBe('unknown_key')

    const [published] = signer.publicKeys()
    expect(published).toMatchObject({
      kid: signer.activeKid,
      alg: 'Ed25519',
      active: true,
      ephemeral: false,
    })
    expect(published.jwk.d).toBeUndefined()
  })

  it('PLU_SIGNING_KEYS sigue mandando sobre la clave derivada', () => {
    const signer = createDocumentSigner({
      NODE_ENV: 'production',
      AUTH_SECRET: 'secreto-de-produccion-para-test',
      PLU_SIGNING_KEYS: JSON.stringify({
        activeKid: 'k9',
        keys: { k9: { privatePem: pem().privatePem } },
      }),
    })
    expect(signer.activeKid).toBe('k9')
    expect(signer.publicKeys().map((key) => key.kid)).toEqual(['k9'])
  })

  it('en producción, sin claves no firma (503) y no inventa una efímera', () => {
    const signer = createDocumentSigner({ NODE_ENV: 'production' })
    expect(signer.available).toBe(false)
    expect(() => signer.sign({})).toThrow(/PLU_SIGNING_KEYS/)
    expect(signer.publicKeys()).toEqual([])
  })

  it('una configuración inválida no firma ni cae en la efímera', () => {
    const signer = createDocumentSigner({ NODE_ENV: 'development', PLU_SIGNING_KEYS: '{nope' })
    expect(signer.available).toBe(false)
    const notEd = createDocumentSigner({
      NODE_ENV: 'development',
      PLU_SIGNING_KEYS: JSON.stringify({
        activeKid: 'r',
        keys: {
          r: {
            privatePem: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({
              type: 'pkcs8',
              format: 'pem',
            }),
          },
        },
      }),
    })
    expect(notEd.available).toBe(false)
  })

  it('fuera de producción y sin claves usa una efímera marcada como tal', () => {
    const signer = createDocumentSigner({ NODE_ENV: 'development' })
    expect(signer.ephemeral).toBe(true)
    expect(signer.verify(signer.sign({ a: 1 }).token).ok).toBe(true)
  })
})
