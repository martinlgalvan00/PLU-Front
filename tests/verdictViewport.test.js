import { describe, expect, it } from 'vitest'
import { verdictScrollDelta } from '../src/lib/verdictViewport.js'

const base = { viewportHeight: 844, headerBottom: 100, margin: 12 }

describe('verdictScrollDelta', () => {
  it('no mueve nada si el veredicto ya se ve entero', () => {
    expect(verdictScrollDelta({ ...base, top: 126, bottom: 520 })).toBe(0)
  })

  it('sube si el veredicto quedó tapado por el encabezado o fuera de pantalla', () => {
    expect(verdictScrollDelta({ ...base, top: -200, bottom: 180 })).toBe(-312)
    expect(verdictScrollDelta({ ...base, top: 60, bottom: 400 })).toBe(-52)
  })

  it('baja lo justo para mostrar los botones de la ficha', () => {
    expect(verdictScrollDelta({ ...base, top: 400, bottom: 900 })).toBe(68)
  })

  it('si no entra entero, manda el borde de arriba', () => {
    expect(verdictScrollDelta({ ...base, top: 300, bottom: 1400 })).toBe(188)
  })

  it('sin medidas válidas no desplaza', () => {
    expect(verdictScrollDelta({ ...base, top: Number.NaN, bottom: 10 })).toBe(0)
  })
})
