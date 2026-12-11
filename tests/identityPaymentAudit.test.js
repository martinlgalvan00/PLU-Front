import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  anonymousIdentityId,
  recordOperationalAuditEvent,
  requestAppHost,
  requestAuditMetadata,
} from '../server/modules/audit/operationalAuditWriter.js'

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/20260811140000_identity_payment_audit.sql'),
  'utf8',
)

describe('auditoria de identidad y pagos', () => {
  it('registra altas, sesiones y cada estado canonico del ledger', () => {
    expect(migration).toContain("check (source in ('email', 'payment', 'identity'))")
    expect(migration).toContain('athlete_account_operational_audit')
    expect(migration).toContain('athlete_session_operational_audit')
    expect(migration).toContain('athlete_payment_ledger_operational_audit')
    expect(migration).toContain('ticket_payment_ledger_operational_audit')
    expect(migration).toContain("'payment.' || new.status")
    expect(migration).toContain("new.status in ('rechazado', 'reembolsado')")
  })

  it('persiste solo metadata operativa y fingerprints para identidades anonimas', async () => {
    const insert = vi.fn(async () => ({ error: null }))
    const client = { from: vi.fn(() => ({ insert })) }
    const request = {
      ip: '203.0.113.10',
      get: vi.fn(() => 'Browser/1.0'),
    }

    await recordOperationalAuditEvent(client, {
      source: 'identity',
      action: 'auth.login_failed',
      entityType: 'staff_user',
      entityId: anonymousIdentityId('email', 'ana@example.com'),
      actorType: 'anonymous',
      status: 'failed',
      severity: 'warning',
      metadata: requestAuditMetadata(request, { method: 'password' }),
    })

    const row = insert.mock.calls[0][0]
    expect(row.entity_id).not.toContain('ana@example.com')
    expect(row.metadata.ipHash).not.toBe('203.0.113.10')
    expect(row.metadata).not.toHaveProperty('password')
    expect(row.metadata).not.toHaveProperty('cardToken')
  })

  // DEV y producción comparten la base: el ingreso tiene que decir por cuál entró.
  it('dice por qué dominio y en qué entorno entró la persona', () => {
    const headers = (values) => ({ ip: '203.0.113.10', get: (name) => values[name.toLowerCase()] })

    const dev = requestAuditMetadata(
      headers({ 'x-forwarded-host': 'PLU-git-dev-x.vercel.app', host: 'interno.vercel.app' }),
      {},
      { VERCEL: '1', VERCEL_ENV: 'preview' },
    )
    expect(dev).toMatchObject({ appHost: 'plu-git-dev-x.vercel.app', deployment: 'preview' })

    const prod = requestAuditMetadata(
      headers({ host: 'www.powerliftingunited.ar' }),
      {},
      { VERCEL: '1', VERCEL_ENV: 'production' },
    )
    expect(prod).toMatchObject({ appHost: 'www.powerliftingunited.ar', deployment: 'production' })

    expect(requestAuditMetadata(headers({ host: 'localhost:3001' }), {}, {})).toMatchObject({
      appHost: 'localhost:3001',
      deployment: 'development',
    })
  })

  it('no guarda una ruta ni basura como dominio', () => {
    const get = (value) => ({ get: (name) => (name === 'host' ? value : undefined) })
    expect(requestAppHost(get('evil.com/?code=ABC123'))).toBeNull()
    expect(requestAppHost(get('a.example.com, b.example.com'))).toBe('a.example.com')
    expect(requestAppHost({})).toBeNull()
  })
})

describe('huellas con clave de valores que se adivinan (auditoría 10/12)', () => {
  it('la IP y el código de acceso no se invierten con un sha256 sin clave', async () => {
    const { createHash } = await import('node:crypto')
    const { keyedAuditFingerprint } = await import('../server/modules/audit/operationalAuditWriter.js')
    const plain = (value) => createHash('sha256').update(value).digest('hex')
    const env = { AUTH_SECRET: 'secreto-de-prueba' }

    const ipHash = requestAuditMetadata({ ip: '203.0.113.10', get: () => '' }, {}, env).ipHash
    expect(ipHash).toBeTruthy()
    expect(ipHash).not.toBe(plain('203.0.113.10'))

    expect(keyedAuditFingerprint('access_code', 'AB2-K4M', 'secreto-de-prueba')).not.toBe(plain('ab2-k4m'))
    // Estable con la misma clave (sirve para correlacionar) y distinta con otra.
    expect(keyedAuditFingerprint('access_code', 'AB2-K4M', 'secreto-de-prueba')).toBe(
      keyedAuditFingerprint('access_code', 'ab2-k4m', 'secreto-de-prueba'),
    )
    expect(keyedAuditFingerprint('access_code', 'AB2-K4M', 'otra')).not.toBe(
      keyedAuditFingerprint('access_code', 'AB2-K4M', 'secreto-de-prueba'),
    )
  })
})
