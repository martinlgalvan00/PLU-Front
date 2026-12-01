import { describe, expect, it } from 'vitest'
import { countdownParts, revealTimeline } from '../src/lib/ticketRevealTimeline.js'

const NOW = new Date('2026-12-01T15:00:00.000Z')

describe('cuenta regresiva del QR', () => {
  it('parte lo que falta en días, horas y minutos', () => {
    // 10 días, 3 horas, 25 minutos.
    const target = new Date(NOW.getTime() + ((10 * 24 + 3) * 60 + 25) * 60 * 1000)
    expect(countdownParts(target, NOW)).toMatchObject({ done: false, days: 10, hours: 3, minutes: 25 })
  })

  it('redondea hacia arriba al minuto: nunca "faltan 0 min"', () => {
    const target = new Date(NOW.getTime() + 30 * 1000)
    expect(countdownParts(target, NOW)).toMatchObject({ done: false, days: 0, hours: 0, minutes: 1 })
  })

  it('pasada la fecha, o sin fecha, está listo', () => {
    expect(countdownParts(new Date(NOW.getTime() - 1000), NOW).done).toBe(true)
    expect(countdownParts(NOW, NOW).done).toBe(true)
    expect(countdownParts(null, NOW).done).toBe(true)
    expect(countdownParts('no-es-fecha', NOW).done).toBe(true)
  })
})

describe('línea de tiempo hoy → QR → jornada', () => {
  const day = (offset) => new Date(NOW.getTime() + offset * 24 * 60 * 60 * 1000)

  it('ubica el QR en proporción al tiempo entre hoy y la jornada', () => {
    // QR a los 5 días, jornada a los 10: justo en el medio.
    const timeline = revealTimeline({ now: NOW, revealAt: day(5), dayAt: day(10) })
    expect(timeline.revealPct).toBeCloseTo(50, 5)
    expect(timeline.nodes.map((node) => node.key)).toEqual(['now', 'reveal', 'day'])
    expect(timeline.nodes[0].pct).toBe(0)
    expect(timeline.nodes[2].pct).toBe(100)
    expect(timeline.hasDay).toBe(true)
  })

  it('no deja el hito del medio pegado a un extremo', () => {
    expect(revealTimeline({ now: NOW, revealAt: day(0.1), dayAt: day(10) }).revealPct).toBe(28)
    expect(revealTimeline({ now: NOW, revealAt: day(9.9), dayAt: day(10) }).revealPct).toBe(66)
  })

  it('sin jornada conocida cierra un día después del QR', () => {
    const timeline = revealTimeline({ now: NOW, revealAt: day(3) })
    expect(timeline.hasDay).toBe(false)
    expect(timeline.revealPct).toBeGreaterThanOrEqual(28)
  })

  it('con el QR ya habilitado no hay línea que dibujar', () => {
    expect(revealTimeline({ now: NOW, revealAt: day(-1), dayAt: day(2) })).toBeNull()
    expect(revealTimeline({ now: NOW })).toBeNull()
  })
})
