import { describe, expect, it } from 'vitest'
import { venueTitleWithoutLocality } from '../src/lib/eventVenueName.js'

const locality = 'B1832 Banfield, Provincia de Buenos Aires'

describe('venueTitleWithoutLocality', () => {
  it('saca la localidad repetida al final del nombre cargado en el panel', () => {
    expect(venueTitleWithoutLocality('La Troupé multieventos - Banfield', locality)).toBe(
      'La Troupé multieventos',
    )
    expect(venueTitleWithoutLocality('La Troupé multieventos – banfield', locality)).toBe(
      'La Troupé multieventos',
    )
  })

  it('deja el nombre entero si el último tramo no es la localidad', () => {
    expect(venueTitleWithoutLocality('Gimnasio Norte - Sede 2', locality)).toBe('Gimnasio Norte - Sede 2')
    expect(venueTitleWithoutLocality('Virtus fitness', locality)).toBe('Virtus fitness')
    // Un tramo corto no se borra por aparecer dentro de otra palabra.
    expect(venueTitleWithoutLocality('Gimnasio Norte - B', locality)).toBe('Gimnasio Norte - B')
    expect(venueTitleWithoutLocality('Sala - Aires', 'Ciudad Autónoma de BuenosAires')).toBe('Sala - Aires')
  })

  it('sin nombre devuelve vacío para que el llamador use su respaldo', () => {
    expect(venueTitleWithoutLocality('', locality)).toBe('')
    expect(venueTitleWithoutLocality(null, locality)).toBe('')
  })
})
