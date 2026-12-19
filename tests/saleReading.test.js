import { describe, expect, it } from 'vitest'
import { saleReading } from '../src/lib/saleReading.js'

describe('saleReading', () => {
  it('junta los estados que ya otorgaron el derecho', () => {
    expect(saleReading('confirmada')).toBe('confirmed')
    expect(saleReading('pagada')).toBe('confirmed')
    expect(saleReading('aprobado')).toBe('confirmed')
    expect(saleReading('acreditado')).toBe('confirmed')
  })

  it('junta lo que hay que mirar', () => {
    expect(saleReading('observada')).toBe('observed')
    expect(saleReading('validacion_manual')).toBe('observed')
    expect(saleReading('en_revision')).toBe('observed')
  })

  it('junta la orden que todavía espera el pago', () => {
    expect(saleReading('pendiente_pago')).toBe('pending')
    expect(saleReading('pendiente')).toBe('pending')
    expect(saleReading('creado')).toBe('pending')
    expect(saleReading('esperando_pago')).toBe('pending')
  })

  it('junta lo cerrado', () => {
    expect(saleReading('cancelada')).toBe('closed')
    expect(saleReading('cancelado')).toBe('closed')
    expect(saleReading('rechazado')).toBe('closed')
    expect(saleReading('reembolsada')).toBe('closed')
  })

  it('deja pasar un estado que no es una venta', () => {
    expect(saleReading('inscripcion_abierta')).toBeNull()
    expect(saleReading('')).toBeNull()
  })
})
