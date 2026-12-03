import { describe, expect, it } from 'vitest'
import {
  availableTicketTemplates,
  buildTicketTypeFromTemplate,
  ticketTemplatePatch,
} from '../src/lib/ticketTypeTemplates.js'

const TWO_DAYS = [
  { dayIndex: 0, label: 'Día 1' },
  { dayIndex: 1, label: 'Día 2' },
]

const find = (list, audience, scope, dayIndex) =>
  list.find((t) => t.audience === audience && t.scope === scope && t.dayIndex === dayIndex)

describe('availableTicketTemplates', () => {
  it('sin jornadas no ofrece plantillas (sólo queda el tipo en blanco)', () => {
    expect(availableTicketTemplates([])).toEqual([])
    expect(availableTicketTemplates(undefined)).toEqual([])
  })

  it('con una sola jornada ofrece "todo el evento" para público y entrenador', () => {
    const list = availableTicketTemplates([{ dayIndex: 0, label: 'Día 1' }])
    expect(list.map((t) => `${t.audience}:${t.scope}`)).toEqual(['general:all', 'coach:all'])
  })

  it('con dos jornadas ofrece a elección, todos los días y cada día, por audiencia', () => {
    const list = availableTicketTemplates(TWO_DAYS)
    expect(list).toHaveLength(8)
    expect(find(list, 'general', 'choice')).toBeTruthy()
    expect(find(list, 'coach', 'day', 1)?.dayLabel).toBe('Día 2')
  })
})

describe('ticketTemplatePatch', () => {
  it('"1 día a elección" cubre todas las jornadas con acceso de una sola vez', () => {
    const patch = ticketTemplatePatch({ audience: 'general', scope: 'choice' }, TWO_DAYS)
    expect(patch).toMatchObject({
      validityMode: 'first_entry_day',
      dayIndexes: [0, 1],
      accessUsageMode: 'once_total',
    })
    expect(patch.credentials).toEqual([{ label: 'Entrada general', zoneScopes: ['gate_tickets'] }])
  })

  it('"todos los días" entra una vez por jornada', () => {
    const patch = ticketTemplatePatch({ audience: 'general', scope: 'all' }, TWO_DAYS)
    expect(patch).toMatchObject({
      validityMode: 'event_days',
      dayIndexes: [0, 1],
      accessUsageMode: 'once_per_event_day',
    })
  })

  it('"solo un día" fija esa jornada y se consume una sola vez', () => {
    const patch = ticketTemplatePatch({ audience: 'general', scope: 'day', dayIndex: 1 }, TWO_DAYS)
    expect(patch).toMatchObject({ validityMode: 'event_days', dayIndexes: [1], accessUsageMode: 'once_total' })
  })

  it('entrenador emite las dos credenciales (tribuna + entrada en calor)', () => {
    const patch = ticketTemplatePatch({ audience: 'coach', scope: 'all' }, TWO_DAYS)
    expect(patch.credentials).toEqual([
      { label: 'Espectador', zoneScopes: ['gate_tickets'] },
      { label: 'ENTRENADOR', zoneScopes: ['athletes_coaches'] },
    ])
  })

  it('no aplica una plantilla que no corresponde al evento', () => {
    expect(ticketTemplatePatch({ audience: 'general', scope: 'choice' }, [{ dayIndex: 0 }])).toBeNull()
    expect(ticketTemplatePatch({ audience: 'general', scope: 'day', dayIndex: 5 }, TWO_DAYS)).toBeNull()
    expect(ticketTemplatePatch({ audience: 'general', scope: 'all' }, [])).toBeNull()
  })
})

describe('buildTicketTypeFromTemplate', () => {
  it('arma un tipo completo, activo, sin precio y heredando medios de pago', () => {
    const type = buildTicketTypeFromTemplate(
      { audience: 'coach', scope: 'choice' },
      { eventDays: TWO_DAYS, index: 3, copy: { name: 'Entrenador 1 Día', description: 'x' } },
    )
    expect(type).toMatchObject({
      name: 'Entrenador 1 Día',
      price: 0,
      active: true,
      sortOrder: 3,
      paymentChannels: null,
      validityMode: 'first_entry_day',
    })
    expect(type.credentials).toHaveLength(2)
  })

  it('devuelve null si la plantilla no aplica', () => {
    expect(buildTicketTypeFromTemplate({ audience: 'general', scope: 'choice' }, { eventDays: [], index: 0 })).toBeNull()
  })
})
