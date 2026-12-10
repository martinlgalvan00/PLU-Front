import { describe, expect, it } from 'vitest'
import {
  buildStationDniCode,
  formatDni,
  normalizeDni,
  parseStationDniCode,
} from '../shared/stationDniCode.js'

describe('código de búsqueda por DNI del puesto', () => {
  it('acepta solo el número completo, con o sin puntos', () => {
    expect(normalizeDni('30.123.456')).toBe('30123456')
    expect(normalizeDni(' 7 654 321 ')).toBe('7654321')
    for (const partial of ['3012', '301234567', 'Pérez', '30123456a', '', null]) {
      expect(normalizeDni(partial)).toBeNull()
    }
  })

  it('arma y lee el código que viaja por la ruta del escaneo', () => {
    expect(buildStationDniCode('30.123.456')).toBe('DNI:30123456')
    expect(buildStationDniCode('30123456', 'barcode')).toBe('DNI:30123456:barcode')
    expect(buildStationDniCode('123')).toBeNull()
    expect(parseStationDniCode('DNI:30123456')).toEqual({ dni: '30123456', via: 'typed' })
    expect(parseStationDniCode('dni:30.123.456:barcode')).toEqual({ dni: '30123456', via: 'barcode' })
  })

  it('un número suelto, un QR o un código de puerta no son búsquedas por DNI', () => {
    for (const raw of ['30123456', 'K4M-7QP', 'DNI:3012', 'DNI:', 'b2222222-2222-4222-8222-222222222222']) {
      expect(parseStationDniCode(raw)).toBeNull()
    }
  })

  it('pone los puntos mientras se tipea', () => {
    expect(formatDni('30123456')).toBe('30.123.456')
    expect(formatDni('7654321')).toBe('7.654.321')
    expect(formatDni('30.1234')).toBe('301.234')
    expect(formatDni('123456789')).toBe('12.345.678')
  })
})
