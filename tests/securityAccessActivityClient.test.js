import { describe, expect, it } from 'vitest'
import {
  REVIEW_DEVICES,
  REVIEW_SESSIONS,
  accessNeedsReview,
  buildOnboardingFunnel,
  describeDevice,
  inviteLinkMismatch,
} from '../src/services/securityAccessActivity.js'

describe('accessNeedsReview', () => {
  it('avisa con tres dispositivos o con cinco sesiones abiertas, no antes', () => {
    expect(accessNeedsReview({ activeDevices: REVIEW_DEVICES - 1, activeSessions: REVIEW_SESSIONS - 1 })).toBe(false)
    expect(accessNeedsReview({ activeDevices: REVIEW_DEVICES, activeSessions: 3 })).toBe(true)
    // Un mismo modelo de teléfono cuenta como un dispositivo: las sesiones lo cubren.
    expect(accessNeedsReview({ activeDevices: 1, activeSessions: REVIEW_SESSIONS })).toBe(true)
  })

  it('sin datos no avisa: no hay nada que decir de lo que no se leyó', () => {
    expect(accessNeedsReview(undefined)).toBe(false)
    expect(accessNeedsReview(null)).toBe(false)
  })
})

describe('describeDevice', () => {
  it.each([
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36', 'Chrome · Android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1', 'Safari · iOS'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0 Mobile Safari/604.1', 'Chrome · iOS'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0', 'Edge · Windows'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Gecko/20100101 Firefox/121.0', 'Firefox · macOS'],
  ])('reconoce %#', (userAgent, expected) => {
    expect(describeDevice(userAgent)).toBe(expected)
  })

  it('un user agent desconocido o vacío da texto vacío, para que la pantalla ponga el suyo', () => {
    expect(describeDevice('')).toBe('')
    expect(describeDevice(undefined)).toBe('')
    expect(describeDevice('curl/8.0')).toBe('')
  })
})

describe('embudo de habilitación', () => {
  const person = (id, enabled = true) => ({ enabled, user: { id, name: `Persona ${id}`, email: `${id}@x.test` } })
  const dev = { host: 'plu-git-dev.vercel.app', target: 'preview' }

  it('cuenta mails por estado, ingresos y quiénes faltan, solo entre las cuentas activas', () => {
    const byUser = new Map([
      ['a', { firstLoginAt: '2026-12-10T16:43:00Z', invite: { status: 'delivered', linkTarget: 'preview' } }],
      ['b', { firstLoginAt: null, invite: { status: 'sent', linkTarget: 'preview' } }],
      ['c', { firstLoginAt: null, invite: { status: 'failed', linkTarget: 'production' } }],
      ['d', { firstLoginAt: null, invite: null }],
      ['off', { firstLoginAt: null, invite: { status: 'failed' } }],
    ])
    const funnel = buildOnboardingFunnel({
      people: [person('a'), person('b'), person('c'), person('d'), person('off', false)],
      byUser,
      deployment: dev,
    })
    expect(funnel.total).toBe(4)
    expect(funnel.entered).toBe(1)
    expect(funnel.waiting.map((user) => user.id)).toEqual(['b', 'c', 'd'])
    expect(funnel.mail).toEqual({ delivered: 1, sent: 1, pending: 0, failed: 1, none: 1, mismatch: 1 })
  })

  it('sin datos no arma embudo, y sin registro de mails no inventa conteos de mail', () => {
    expect(buildOnboardingFunnel({ people: [person('a')], byUser: null })).toBeNull()
    const funnel = buildOnboardingFunnel({
      people: [person('a')],
      byUser: new Map([['a', { firstLoginAt: 'x' }]]),
      invitesAvailable: false,
    })
    expect(funnel.mail).toBeNull()
    expect(funnel.entered).toBe(1)
  })

  it('marca el enlace que lleva a otro despliegue solo si se conocen los dos', () => {
    expect(inviteLinkMismatch({ linkTarget: 'production' }, dev)).toBe(true)
    expect(inviteLinkMismatch({ linkTarget: 'preview' }, dev)).toBe(false)
    expect(inviteLinkMismatch({ linkTarget: null }, dev)).toBe(false)
    expect(inviteLinkMismatch({ linkTarget: 'production' }, null)).toBe(false)
    expect(inviteLinkMismatch(null, dev)).toBe(false)
  })
})
