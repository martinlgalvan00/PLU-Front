import { describe, expect, it } from 'vitest'
import { getFutureEventsByDate, getUpcomingEventsByDate } from '../src/lib/eventNavigation.js'

const pitbull = {
  id: 'pitbull',
  status: 'publicado',
  dateISO: '2026-12-12',
  endsAt: '2026-12-13T20:00:00-03:00',
}
const later = { id: 'nacional', status: 'publicado', dateISO: '2027-03-20' }
const sunday = new Date('2026-12-13T10:00:00-03:00')
const monday = new Date('2026-12-14T10:00:00-03:00')
const ids = (events) => events.map((event) => event.id)

describe('getUpcomingEventsByDate con un evento de varios días', () => {
  it('el segundo día del torneo sigue entre los próximos aunque haya otro evento futuro', () => {
    expect(ids(getUpcomingEventsByDate([later, pitbull], sunday))).toEqual(['pitbull', 'nacional'])
  })

  it('al día siguiente de terminar ya no cuenta como próximo', () => {
    expect(ids(getUpcomingEventsByDate([later, pitbull], monday))).toEqual(['nacional'])
  })

  it('sin fecha de fin se comporta como antes (solo la fecha de inicio)', () => {
    const { endsAt: _endsAt, ...noEnd } = pitbull
    expect(ids(getUpcomingEventsByDate([later, noEnd], sunday))).toEqual(['nacional'])
  })

  it('getFutureEventsByDate no cambia: lo que ya empezó no invita a inscribirse', () => {
    expect(ids(getFutureEventsByDate([later, pitbull], sunday))).toEqual(['nacional'])
  })
})
