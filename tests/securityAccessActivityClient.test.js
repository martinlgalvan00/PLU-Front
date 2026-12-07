import { describe, expect, it } from 'vitest'
import {
  REVIEW_DEVICES,
  REVIEW_SESSIONS,
  accessNeedsReview,
  describeDevice,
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
