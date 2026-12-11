import { describe, expect, it } from 'vitest'
import { doorCodeProgress } from '../src/lib/doorCodeField.js'
import { formatManualScanInput } from '../src/lib/doorSpokenCode.js'

const progress = (typed) => doorCodeProgress(formatManualScanInput(typed))

describe('doorCodeProgress', () => {
  it('vacío: la guía se muestra sin marcas llenas', () => {
    expect(doorCodeProgress('')).toEqual({ codeLike: true, filled: 0, complete: false })
  })

  it('cuenta los caracteres del código mientras se escribe', () => {
    expect(progress('k4')).toEqual({ codeLike: true, filled: 2, complete: false })
    expect(progress('k4m7')).toEqual({ codeLike: true, filled: 4, complete: false })
    expect(progress('k4m7qp')).toEqual({ codeLike: true, filled: 6, complete: true })
    expect(progress('K4M-7QP')).toEqual({ codeLike: true, filled: 6, complete: true })
  })

  it('un código de seis números también es código', () => {
    expect(progress('301234')).toEqual({ codeLike: true, filled: 6, complete: true })
  })

  it('DNI, número de compra o enlace: sin guía', () => {
    expect(progress('30123456').codeLike).toBe(false)
    expect(progress('TCK-00000412').codeLike).toBe(false)
    expect(progress('https://plu.ar/c?credencial=abc').codeLike).toBe(false)
  })
})
