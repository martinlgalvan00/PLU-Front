import { describe, expect, it } from 'vitest'
import { ticketStoryDesigns } from '../src/services/ticketStoryService.js'

const t = (key, params = {}) =>
  `${key}${Object.keys(params).length ? `:${Object.values(params).join('|')}` : ''}`
const NOW = Date.parse('2026-12-08T12:00:00-03:00')

function wallet(
  event,
  tickets = [{ ticketTypeName: 'Entrada general', qrToken: 'secreto', gateCode: '123-456' }],
) {
  return { key: event.slug, event, tickets }
}

const pitbull = {
  slug: 'pitbull-classic-2026',
  title: 'Pitbull Classic',
  date: '2026-12-12T09:00:00-03:00',
  venue: 'La Troupe',
}

describe('historia "Tengo mi entrada"', () => {
  it('arma una pieza por evento con fecha, sede y tipo de entrada, sin QR ni código', () => {
    const [design, ...rest] = ticketStoryDesigns([wallet(pitbull), wallet(pitbull)], {
      events: [
        { slug: 'pitbull-classic-2026', endsAt: '2026-12-13T20:00:00-03:00', location: 'Banfield' },
      ],
      holderName: 'Ana Gómez',
      t,
      now: NOW,
    })
    expect(rest).toHaveLength(0)
    expect(design.data.kind).toBe('ticket')
    expect(design.data.athleteName).toBe('Ana Gómez')
    expect(design.data.event).toEqual({
      title: 'Pitbull Classic',
      dateLine: '12–13 dic 2026',
      place: 'La Troupe · Banfield',
      detail: 'Entrada general',
      // 8/12 → 12/12: faltan cuatro días.
      countdown: { text: 'shareStory.countdownDays:4', value: '4' },
    })
    expect(design.filename).toBe('plu-arg-historia-entrada-pitbull-classic-2026-ana-gomez.png')
    expect(JSON.stringify(design)).not.toMatch(/secreto|123-456/)
  })

  it('no ofrece un evento que ya pasó', () => {
    const past = {
      ...pitbull,
      slug: 'viejo',
      title: 'Torneo viejo',
      date: '2026-10-01T09:00:00-03:00',
    }
    expect(ticketStoryDesigns([wallet(past)], { t, now: NOW })).toEqual([])
  })

  it('un evento a más de un mes todavía no se ofrece; el del mes, sí', () => {
    const barbell = {
      slug: 'barbell-submission-2027',
      title: 'Barbell Submission',
      date: '2027-03-06T14:41:00-03:00',
    }
    const designs = ticketStoryDesigns([wallet(barbell), wallet(pitbull)], { t, now: NOW })
    expect(designs.map((design) => design.data.eventSlug)).toEqual(['pitbull-classic-2026'])
    const february = Date.parse('2027-02-06T10:00:00-03:00')
    expect(ticketStoryDesigns([wallet(barbell)], { t, now: february })).toHaveLength(1)
  })
})
