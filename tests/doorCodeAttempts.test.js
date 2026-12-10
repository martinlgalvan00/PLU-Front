import { describe, expect, it } from 'vitest'
import { createDoorCodeAttemptGuard } from '../server/lib/doorCodeAttempts.js'

describe('freno del código de puerta', () => {
  it('traba la cuenta después de varios fallos y la suelta al vencer la traba', () => {
    let clock = 1_000
    const guard = createDoorCodeAttemptGuard({
      now: () => clock,
      maxFailures: 3,
      windowMs: 60_000,
      lockMs: 30_000,
    })

    expect(guard.record('puesto', false).ok).toBe(true)
    expect(guard.record('puesto', false).ok).toBe(true)
    expect(guard.record('puesto', false).ok).toBe(false)
    expect(guard.check('puesto').ok).toBe(false)

    clock += 30_000
    expect(guard.check('puesto').ok).toBe(true)

    guard.record('puesto', false)
    guard.record('puesto', true)
    expect(guard.record('puesto', false).ok).toBe(true)
  })

  // Auditoría 09/12 (A-08): con un acierto que perdonaba un fallo, alternar un
  // código válido conocido con cada intento no trababa nunca.
  it('alternar un código válido con cada fallo no evita la traba', () => {
    const guard = createDoorCodeAttemptGuard({ now: () => 1_000 })
    const results = []
    for (let round = 0; round < 12; round += 1) {
      results.push(guard.record('puesto', false).ok)
      guard.record('puesto', true)
    }
    expect(results.filter((ok) => !ok)).toHaveLength(1)
    expect(guard.check('puesto').ok).toBe(false)
  })

  it('los fallos vencen solos: un typo cada tanto no acumula hacia la traba', () => {
    let clock = 1_000
    const guard = createDoorCodeAttemptGuard({ now: () => clock })
    for (let round = 0; round < 40; round += 1) {
      expect(guard.record('puesto', false).ok).toBe(true)
      clock += 10_000
    }
    expect(guard.check('puesto').ok).toBe(true)
  })

  it('intercalar un acierto cada tantos fallos no evita la traba', () => {
    const guard = createDoorCodeAttemptGuard({ now: () => 1_000, maxFailures: 4, windowMs: 60_000 })
    const results = []
    for (let round = 0; round < 3; round += 1) {
      results.push(guard.record('puesto', false).ok, guard.record('puesto', false).ok)
      guard.record('puesto', true)
    }
    expect(results).toContain(false)
    expect(guard.check('puesto').ok).toBe(false)
  })
})
