import { describe, expect, it } from 'vitest'
import { summarizeDoorRate } from '../src/services/commandCenterRate.js'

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
