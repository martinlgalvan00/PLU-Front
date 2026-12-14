// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { encodeTicketCredential, serializeTicketClaims } from '../shared/ticketCredential.js'
import { stationRejection, stationScanFormat } from '../src/services/stationRejection.js'

const TOKEN = 'a3d9c0b2-51e4-4f7a-8c20-6b9e1d4f7a10'

// La forma del QR firmado no depende de la firma: alcanza con 64 bytes.
const SIGNED = encodeTicketCredential(
  serializeTicketClaims({
    kid: 'k1',
    ticketId: TOKEN,
    eventId: '2b1f5f3e-6d8a-4c1e-9a77-0c4d1b2e3f40',
    generation: 0,
    notBefore: 1_800_000_000,
    expiresAt: 1_800_100_000,
  }),
  new Uint8Array(64),
)

describe('stationScanFormat', () => {
  it.each([
    ['el token pelado', TOKEN],
    ['el token en mayúsculas y con espacios', `  ${TOKEN.toUpperCase()}  `],
    ['el link de la credencial', `https://www.powerliftingunited.ar/credencial?credencial=${TOKEN}&tipo=ticket`],
    ['el QR firmado entero', SIGNED],
    ['un código de puerta', 'K4M-7QP'],
  ])('%s es de PLU', (_, code) => {
    expect(stationScanFormat(code)).toBe('plu')
  })

  it.each([
    ['el QR firmado cortado', SIGNED.slice(0, SIGNED.length - 9)],
    ['el token cortado', TOKEN.slice(0, 20)],
    ['el link con el token cortado', `https://www.powerliftingunited.ar/credencial?credencial=${TOKEN.slice(0, 13)}`],
    ['una lectura vacía', '   '],
  ])('%s no se leyó bien', (_, code) => {
    expect(stationScanFormat(code)).toBe('unreadable')
  })

  it.each([
    ['un link de otro sitio', 'https://example.com/promo'],
    ['un link de PLU que no es una entrada', 'https://www.powerliftingunited.ar/entradas'],
    ['un QR de wifi', 'WIFI:S:Estadio;T:WPA;P:clave123;;'],
    ['texto suelto', 'Hola, gracias por venir'],
    ['un número corto', '12ab'],
    ['un QR firmado de otra versión', 'PT9:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
  ])('%s no es de PLU', (_, code) => {
    expect(stationScanFormat(code)).toBe('not_plu')
  })
})

describe('stationRejection', () => {
  it('otro evento lo dice el servidor, sin mirar la forma', () => {
    expect(stationRejection({ outcome: 'other_event' })).toBe('other_event')
  })

  it('el QR reemplazado gana, con o sin señal', () => {
    expect(stationRejection({ outcome: 'offline_credential_invalid', replaced: true, format: 'plu' })).toBe('replaced')
    expect(stationRejection({ outcome: 'invalid', replaced: true, format: 'plu' })).toBe('replaced')
  })

  it.each(['not_found', 'invalid', 'offline_not_found', 'offline_credential_invalid'])(
    'con %s, la forma decide «no es de PLU» y «no se leyó»',
    (outcome) => {
      expect(stationRejection({ outcome, format: 'not_plu' })).toBe('not_plu')
      expect(stationRejection({ outcome, format: 'unreadable' })).toBe('unreadable')
    },
  )

  it('con forma de PLU y sin nada en la base: entrada no encontrada', () => {
    expect(stationRejection({ outcome: 'not_found', format: 'plu' })).toBe('not_found')
    expect(stationRejection({ outcome: 'invalid', format: 'plu' })).toBe('not_found')
    // La firma no verifica contra la lista: no es reemplazo, no se encontró.
    expect(stationRejection({ outcome: 'offline_credential_invalid', format: 'plu' })).toBe('not_found')
  })

  it('sin señal y con forma de PLU queda «No está en la lista»: no se sabe si existe', () => {
    expect(stationRejection({ outcome: 'offline_not_found', format: 'plu' })).toBeNull()
  })

  it('no toca los rechazos con ficha ni la búsqueda por DNI', () => {
    for (const outcome of ['already_used', 'expired', 'not_yet_valid', 'wrong_zone', 'not_ready', 'checked_in']) {
      expect(stationRejection({ outcome, format: 'not_plu' })).toBeNull()
    }
    expect(stationRejection({ outcome: 'not_found', format: 'plu', viaDni: true })).toBeNull()
  })

  it('sin la forma de lo escaneado deja el texto de siempre', () => {
    expect(stationRejection({ outcome: 'not_found' })).toBeNull()
    expect(stationRejection(null)).toBeNull()
  })
})
