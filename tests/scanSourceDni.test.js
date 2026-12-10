import { describe, expect, it } from 'vitest'
import { isCameraReadDni } from '../src/lib/scanSourceDni.js'
import { practiceQrText } from '../src/lib/practiceQr.js'

/**
 * Un DNI no es secreto: si lo que lee la cámara con forma de documento abriera
 * una búsqueda, un QR impreso con el número de otra persona entraba con su
 * entrada. Sólo lo tipeado (o dictado) busca.
 */
describe('isCameraReadDni', () => {
  it.each([
    '30111222',
    '3011122',
    '30.111.222',
    '30 111 222',
    'DNI:30111222',
    'dni:30111222',
    'DNI:30.111.222',
    'DNI:30111222:typed',
    'DNI:30111222:barcode',
    '  30111222  ',
  ])('la cámara con "%s" no busca', (raw) => {
    expect(isCameraReadDni(raw, 'camera')).toBe(true)
  })

  it('sin origen se toma como cámara', () => {
    expect(isCameraReadDni('30111222')).toBe(true)
    expect(isCameraReadDni('DNI:30111222', undefined)).toBe(true)
  })

  it('lo tipeado sí busca', () => {
    expect(isCameraReadDni('30111222', 'manual')).toBe(false)
    expect(isCameraReadDni('DNI:30111222', 'manual')).toBe(false)
  })

  it.each([
    '6f1c1e0e-8f6b-4d7a-9a63-1d3b7b2a9c11',
    'https://powerliftingunited.ar/evento/x/credencial?credencial=abc',
    'ABC-123',
    'TCK-00000412',
    '412',
    '',
    null,
  ])('la credencial común "%s" sigue su camino', (raw) => {
    expect(isCameraReadDni(raw, 'camera')).toBe(false)
  })

  it('la hoja de práctica no se bloquea', () => {
    expect(isCameraReadDni(practiceQrText('spectator', 1), 'camera')).toBe(false)
  })
})
