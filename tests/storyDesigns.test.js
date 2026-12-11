import { describe, expect, it } from 'vitest'
import { nameLines } from '../src/services/storyDesigns/common.js'

describe('storyDesigns: nombre en dos renglones', () => {
  it('nombre(s) arriba y apellido abajo', () => {
    expect(nameLines('JUAN PABLO PEREZ')).toEqual(['JUAN PABLO', 'PEREZ'])
    expect(nameLines('MARÍA GÓMEZ')).toEqual(['MARÍA', 'GÓMEZ'])
  })

  it('las partículas van con el apellido', () => {
    expect(nameLines('AGUSTÍN DI SANTO')).toEqual(['AGUSTÍN', 'DI SANTO'])
    expect(nameLines('ANA DE LA FUENTE')).toEqual(['ANA', 'DE LA FUENTE'])
  })

  it('una sola palabra queda en un renglón', () => {
    expect(nameLines('MESSI')).toEqual(['MESSI'])
  })
})
