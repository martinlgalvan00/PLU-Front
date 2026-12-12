import { describe, expect, it } from 'vitest'
import { buildPurchaseScan, parsePurchaseScan } from '../src/lib/purchaseScan.js'

describe('QR de compra: identifica la compra para «Aprobar QRs»', () => {
  it('arma el texto con el prefijo y la referencia', () => {
    expect(buildPurchaseScan('TORD-2d32bc7e3c09e1ee')).toBe('PLUCOMPRA:TORD-2d32bc7e3c09e1ee')
  })

  it('sin referencia no hay QR', () => {
    expect(buildPurchaseScan('')).toBe('')
    expect(buildPurchaseScan(null)).toBe('')
  })

  it('lee lo que arma, también con espacios o en minúsculas', () => {
    expect(parsePurchaseScan('PLUCOMPRA:TORD-2d32bc7e3c09e1ee')).toEqual({
      reference: 'TORD-2d32bc7e3c09e1ee',
    })
    expect(parsePurchaseScan('  plucompra:TORD-2d32bc7e3c09e1ee \n')).toEqual({
      reference: 'TORD-2d32bc7e3c09e1ee',
    })
  })

  it('devuelve la referencia como la guarda la base: TORD- y hex en minúscula', () => {
    // Un lector que pasa todo a mayúsculas no puede romper la búsqueda exacta de la fila.
    expect(parsePurchaseScan('PLUCOMPRA:TORD-2D32BC7E3C09E1EE')).toEqual({
      reference: 'TORD-2d32bc7e3c09e1ee',
    })
    expect(parsePurchaseScan('plucompra:tord-2d32bc7e3c09e1ee')).toEqual({
      reference: 'TORD-2d32bc7e3c09e1ee',
    })
  })

  it('una entrada, un DNI, un código de puerta, una URL o basura no son compras', () => {
    expect(parsePurchaseScan('a1b2c3d4-e5f6-7890-abcd-ef1234567890')).toBeNull()
    expect(parsePurchaseScan('30111222')).toBeNull()
    expect(parsePurchaseScan('PHU-SUA')).toBeNull()
    // Sin el prefijo, ni siquiera una referencia válida: eso lo decide la fila, no el escáner.
    expect(parsePurchaseScan('TORD-2d32bc7e3c09e1ee')).toBeNull()
    expect(parsePurchaseScan('https://www.powerliftingunited.ar/verificar?c=X')).toBeNull()
    expect(parsePurchaseScan('PLUCOMPRA:')).toBeNull()
    expect(parsePurchaseScan('PLUCOMPRA:TORD-')).toBeNull()
    expect(parsePurchaseScan('PLUCOMPRA:TORD-2d32bc7e3c09e1eg')).toBeNull()
    expect(parsePurchaseScan('PLUCOMPRA:TORD-<script>')).toBeNull()
    expect(parsePurchaseScan('PLUCOMPRA:TORD-2d32 bc7e')).toBeNull()
    expect(parsePurchaseScan(undefined)).toBeNull()
    expect(parsePurchaseScan(42)).toBeNull()
  })

  it('no acepta una referencia desmedida (el texto lo escribe cualquiera)', () => {
    expect(parsePurchaseScan(`PLUCOMPRA:TORD-${'a'.repeat(80)}`)).toBeNull()
  })
})
