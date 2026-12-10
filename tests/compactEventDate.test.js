import { describe, expect, it } from 'vitest'
import { compactEventDate } from '../src/lib/format.js'

const barbell = {
  dateISO: '2027-03-06',
  eventDays: [
    { dayIndex: 1, date: '2027-03-07' },
    { dayIndex: 0, date: '2027-03-06' },
  ],
}

describe('compactEventDate', () => {
  it('respeta la fecha editorial cuando el evento la trae', () => {
    expect(compactEventDate({ ...barbell, date: '12-13 Dic' })).toBe('12-13 Dic')
  })

  it('arma el rango con las jornadas de la base en vez de "a confirmar"', () => {
    expect(compactEventDate(barbell, 'es')).toBe('6–7 mar')
    expect(compactEventDate(barbell, 'en')).toBe('Mar 6–7')
  })

  it('con una sola jornada o solo dateISO muestra ese día', () => {
    expect(compactEventDate({ dateISO: '2027-03-06' }, 'es')).toBe('6 mar')
  })

  it('sin datos devuelve vacío para que la pantalla use su respaldo', () => {
    expect(compactEventDate({})).toBe('')
    expect(compactEventDate(null)).toBe('')
  })
})
