import { describe, expect, it } from 'vitest'
import { compactAccessDaysLabel, describeBuyerTicketDays } from '../src/lib/buyerTicketDays.js'

const days = [
  { id: 'd1', label: 'Día 1', date: '2026-12-12', dayIndex: 0 },
  { id: 'd2', label: 'Día 2', date: '2026-12-13', dayIndex: 1 },
]
const plain = (text) => text.replace(/\u00a0/g, ' ')

describe('jornadas de un pase de 1 día a elección', () => {
  it('se leen como alternativas, no como un pase de dos días', () => {
    const described = describeBuyerTicketDays({ validityMode: 'first_entry_day', accessDays: days })
    expect(described.pickOne).toBe(true)
    expect(plain(described.label)).toBe('Día 1 · sáb, 12 dic o Día 2 · dom, 13 dic')
    expect(compactAccessDaysLabel(described)).toBe('sáb, 12 dic o dom, 13 dic')
  })

  it('con el día fijado por un ingreso (propio o del par) queda sólo ese día', () => {
    const described = describeBuyerTicketDays({
      validityMode: 'first_entry_day',
      // 13/12 21:30 en Argentina
      accessActivatedAt: '2026-12-14T00:30:00.000Z',
      accessDays: days,
    })
    expect(described.pickOne).toBe(false)
    expect(described.days.map((day) => day.date)).toEqual(['2026-12-13'])
  })

  it('un pase de dos días sigue sumando jornadas', () => {
    const described = describeBuyerTicketDays({ validityMode: 'event_days', accessDays: days })
    expect(described.pickOne).toBe(false)
    expect(described.label).toBe('Día 1 · sáb, 12 dic · Día 2 · dom, 13 dic')
  })
})
