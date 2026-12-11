import { describe, expect, it } from 'vitest'
import { SCAN_COOLDOWN_MS, shouldAcceptScan, scanHoldActive } from '../src/lib/checkinScanCooldown.js'

describe('cooldown del escáner de puerta', () => {
  it('un Verificar a mano pasa aunque el mismo QR esté en cooldown', () => {
    expect(
      shouldAcceptScan({
        value: 'token-1',
        source: 'manual',
        lastValue: 'token-1',
        lastAt: 1_000,
        now: 1_200,
        cooldownMs: SCAN_COOLDOWN_MS,
      }),
    ).toBe(true)
  })

  it('la cámara ignora el mismo QR dentro del cooldown y acepta otro distinto', () => {
    expect(
      shouldAcceptScan({
        value: 'token-1',
        source: 'camera',
        lastValue: 'token-1',
        lastAt: 1_000,
        now: 1_200,
      }),
    ).toBe(false)
    expect(
      shouldAcceptScan({
        value: 'token-2',
        source: 'camera',
        lastValue: 'token-1',
        lastAt: 1_000,
        now: 1_200,
      }),
    ).toBe(true)
  })

  it('no escanea vacío, ocupado o deshabilitado', () => {
    expect(shouldAcceptScan({ value: '', source: 'manual' })).toBe(false)
    expect(shouldAcceptScan({ value: 'token-1', busy: true, source: 'manual' })).toBe(false)
    expect(shouldAcceptScan({ value: 'token-1', disabled: true, source: 'camera' })).toBe(false)
  })

  it('con el resultado abierto, la cámara no relee el mismo QR aunque pase el cooldown', () => {
    const base = { value: 'token-1', source: 'camera', lastValue: 'token-1', lastAt: 1_000 }
    expect(shouldAcceptScan({ ...base, now: 1_000 + SCAN_COOLDOWN_MS * 3, hold: true })).toBe(false)
    expect(shouldAcceptScan({ ...base, now: 1_000 + SCAN_COOLDOWN_MS * 3, hold: false })).toBe(true)
    // La persona siguiente sí entra, y Verificar a mano también.
    expect(shouldAcceptScan({ ...base, value: 'token-2', now: 1_100, hold: true })).toBe(true)
    expect(shouldAcceptScan({ ...base, source: 'manual', now: 1_100, hold: true })).toBe(true)
  })
})

// Lo que hace AdminQrScanner con un QR quieto en el recuadro del puesto: lo ve
// cada ~110 ms. Devuelve cuándo lo vuelve a leer (o null en 10 s).
function rereadWhileStill({ rescanReady }) {
  let last = { value: 'qr', at: 0 }
  for (let now = 110; now <= 10_000; now += 110) {
    const hold = scanHoldActive({ holdRepeat: true, privateStation: true, rescanReady, now, lastAt: last.at })
    if (shouldAcceptScan({ value: 'qr', source: 'camera', lastValue: last.value, lastAt: last.at, now, hold })) {
      return now
    }
    if (hold) last = { value: 'qr', at: now }
  }
  return null
}

describe('puesto: QR quieto en el recuadro', () => {
  it('con su resultado en pantalla no se relee (no reabre la ficha ni vuelve a registrar)', () => {
    expect(rereadWhileStill({ rescanReady: false })).toBeNull()
  })

  it('si el resultado pide volver a escanearlo (escaneo en duda), se relee solo al pasar el cooldown', () => {
    const at = rereadWhileStill({ rescanReady: true })
    expect(at).not.toBeNull()
    expect(at).toBeGreaterThanOrEqual(SCAN_COOLDOWN_MS)
    expect(at).toBeLessThan(SCAN_COOLDOWN_MS + 200)
  })
})
