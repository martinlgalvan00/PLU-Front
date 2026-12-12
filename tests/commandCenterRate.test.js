import { describe, expect, it } from 'vitest'
import { summarizeDoorRate, summarizeRejections } from '../src/services/commandCenterRate.js'

const at = (minute) => `2026-12-12T13:${String(minute).padStart(2, '0')}:00.000Z`

describe('summarizeDoorRate', () => {
  it('sin serie no inventa ritmo', () => {
    expect(summarizeDoorRate([])).toEqual({ lastMinute: 0, perMinute: 0, current: 0 })
    expect(summarizeDoorRate(undefined)).toEqual({ lastMinute: 0, perMinute: 0, current: 0 })
  })

  it('el minuto en curso no es "el último minuto" ni entra al promedio', () => {
    // 12 ingresos por minuto y el minuto en curso recién empezado (0): antes
    // el tablero mostraba 0 en "último minuto" y bajaba el promedio a 10,9.
    const series = [...Array.from({ length: 11 }, (_, index) => ({ minute: at(index), count: 12 })), {
      minute: at(11),
      count: 0,
    }]
    expect(summarizeDoorRate(series)).toEqual({ lastMinute: 12, perMinute: 12, current: 0 })
  })

  it('promedia los últimos 10 minutos completos', () => {
    const counts = [100, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 3]
    const series = counts.map((count, index) => ({ minute: at(index), count }))
    // Completos: 100, 1..10 → los últimos 10 son 1..10 (promedio 5,5).
    expect(summarizeDoorRate(series)).toEqual({ lastMinute: 10, perMinute: 5.5, current: 3 })
  })

  it('con un solo punto (el minuto en curso) no hay minuto completo todavía', () => {
    expect(summarizeDoorRate([{ minute: at(0), count: 4 }])).toEqual({
      lastMinute: 0,
      perMinute: 0,
      current: 4,
    })
  })
})

describe('summarizeRejections', () => {
  it('suma los rechazos sobre los intentos reales y elige el motivo más frecuente', () => {
    expect(
      summarizeRejections({ admitted: 90, previewed: 40, alreadyUsed: 6, invalid: 2, notEligible: 1, deniedByStaff: 1 }),
    ).toEqual({ rejected: 10, attempts: 100, percent: 10, top: 'alreadyUsed' })
  })

  it('sin rechazos no hay motivo, y sin intentos no divide por cero', () => {
    expect(summarizeRejections({ admitted: 5 })).toEqual({ rejected: 0, attempts: 5, percent: 0, top: null })
    expect(summarizeRejections({})).toEqual({ rejected: 0, attempts: 0, percent: 0, top: null })
    expect(summarizeRejections(undefined)).toEqual({ rejected: 0, attempts: 0, percent: 0, top: null })
  })

  it('con la función vieja (sin deniedByStaff) no inventa nada', () => {
    expect(summarizeRejections({ admitted: 3, invalid: 1 })).toMatchObject({ rejected: 1, top: 'invalid' })
  })
})

describe('minutesSince', () => {
  it('cuenta minutos enteros y no da negativo con un reloj adelantado', async () => {
    const { minutesSince } = await import('../src/services/commandCenterRate.js')
    const now = Date.parse('2026-12-12T15:00:00Z')
    expect(minutesSince('2026-12-12T14:52:30Z', now)).toBe(7)
    expect(minutesSince('2026-12-12T15:00:40Z', now)).toBe(0)
    expect(minutesSince('no-es-fecha', now)).toBeNull()
  })
})
