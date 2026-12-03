import { describe, expect, it } from 'vitest'
import { ticketSwitcherLabels } from '../src/lib/buyerTicketLabels.js'

function ticket(id, overrides = {}) {
  return {
    id,
    attendeeName: 'Agustin Di Santo',
    ticketTypeName: 'PÚBLICO GENERAL 1 DÍA',
    credentialLabel: null,
    bundleId: id,
    isPrimaryCredential: true,
    ...overrides,
  }
}

const coachPair = [
  ticket('c1', {
    ticketTypeName: 'ENTRENADOR 1 DÍA',
    credentialLabel: 'ENTRENADOR',
    bundleId: 'b-coach',
  }),
  ticket('c2', {
    ticketTypeName: 'ENTRENADOR 1 DÍA',
    credentialLabel: 'Espectador',
    bundleId: 'b-coach',
    isPrimaryCredential: false,
  }),
]

describe('ticketSwitcherLabels', () => {
  it('un entrenador con dos credenciales se distingue por el tipo, no por el nombre repetido', () => {
    const labels = ticketSwitcherLabels(coachPair)
    expect(labels.get('c1')).toEqual({ primary: 'Entrenador', secondary: '' })
    expect(labels.get('c2')).toEqual({ primary: 'Espectador', secondary: '' })
  })

  it('varios titulares con el mismo tipo se distinguen por el nombre', () => {
    const labels = ticketSwitcherLabels([
      ticket('a', { attendeeName: 'Camila Rearte' }),
      ticket('b', { attendeeName: 'Lucía Pérez' }),
    ])
    expect(labels.get('a')).toEqual({ primary: 'Camila Rearte', secondary: '' })
    expect(labels.get('b')).toEqual({ primary: 'Lucía Pérez', secondary: '' })
  })

  it('entrenador más un espectador de otra persona: nombre arriba y tipo debajo', () => {
    const labels = ticketSwitcherLabels([
      ...coachPair,
      ticket('s1', { attendeeName: 'Camila Rearte' }),
    ])
    expect(labels.get('c1')).toEqual({ primary: 'Agustin Di Santo', secondary: 'Entrenador' })
    expect(labels.get('c2')).toEqual({ primary: 'Agustin Di Santo', secondary: 'Espectador' })
    expect(labels.get('s1')).toEqual({ primary: 'Camila Rearte', secondary: 'Público General 1 Día' })
  })

  it('la misma persona con el mismo tipo en dos compras: se numeran', () => {
    const labels = ticketSwitcherLabels([ticket('a'), ticket('b')])
    expect(labels.get('a').primary).toBe('Agustin Di Santo · 1')
    expect(labels.get('b').primary).toBe('Agustin Di Santo · 2')
  })

  it('una sola entrada se rotula con el titular', () => {
    expect(ticketSwitcherLabels([ticket('a')]).get('a')).toEqual({
      primary: 'Agustin Di Santo',
      secondary: '',
    })
  })
})
