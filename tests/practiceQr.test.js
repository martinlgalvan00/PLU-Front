import { describe, expect, it } from 'vitest'
import {
  PRACTICE_DNIS,
  PRACTICE_DOOR_CODES,
  PRACTICE_KINDS,
  parsePracticeScan,
  practicePerson,
  practiceQrText,
} from '../src/lib/practiceQr.js'
import { prepareCheckinScan } from '../src/lib/doorSpokenCode.js'

const COPY = {
  names: { athlete: 'Atleta de práctica', coach: 'Entrenador de práctica', spectator: 'Espectador de práctica' },
  credentials: { coach: 'ENTRENADOR', spectator: 'Entrada general' },
  details: { athlete: 'Raw · Open', coach: 'ENTRENADOR 1 DÍA', spectator: 'PÚBLICO GENERAL 1 DÍA' },
}

describe('QR de práctica', () => {
  it('cada tipo y copia se lee de vuelta', () => {
    for (const kind of PRACTICE_KINDS) {
      for (const copy of [1, 7, 12]) {
        expect(parsePracticeScan(practiceQrText(kind, copy))).toEqual({ kind, copy })
      }
    }
    expect(practiceQrText('coach', 3)).toBe('PLU-PRACTICA:entrenador:03')
  })

  it('el código para tipear se reconoce con o sin guion y en minúsculas', () => {
    expect(parsePracticeScan('PRA-ESP')).toEqual({ kind: 'spectator', copy: 0 })
    expect(parsePracticeScan('praate')).toEqual({ kind: 'athlete', copy: 0 })
    expect(parsePracticeScan(' pra ent ')).toEqual({ kind: 'coach', copy: 0 })
  })

  it('los códigos para tipear usan el alfabeto del XXX-XXX y la puerta los arma igual', () => {
    for (const code of Object.values(PRACTICE_DOOR_CODES)) {
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}$/)
      // Lo que el campo manual le pasa al puesto es el mismo texto.
      const prepared = prepareCheckinScan(code)
      expect(prepared.kind === 'door' ? prepared.display : code).toBe(code)
    }
  })

  it('los DNI de práctica se reconocen en la pestaña DNI y tipeados en Código', () => {
    expect(parsePracticeScan(`DNI:${PRACTICE_DNIS.athlete}`)).toEqual({ kind: 'athlete', copy: 0, dni: true })
    expect(parsePracticeScan('00.000.002')).toEqual({ kind: 'coach', copy: 0, dni: true })
    expect(parsePracticeScan(`DNI:${PRACTICE_DNIS.spectator}:barcode`)).toEqual({ kind: 'spectator', copy: 0, dni: true })
    // Ningún DNI real empieza con ceros: un documento cualquiera no es práctica.
    expect(parsePracticeScan('DNI:30123456')).toBeNull()
    expect(parsePracticeScan('30123456')).toBeNull()
  })

  it('nada real se toma por práctica', () => {
    for (const raw of [
      'K4M-7QP',
      'https://www.pluarg.com/verificar/a1111111-1111-4111-8111-111111111111',
      'PLU-PRACTICA:juez:01',
      'PLU-PRACTICA:atleta',
      '30111222',
      '',
      null,
    ]) {
      expect(parsePracticeScan(raw)).toBeNull()
    }
  })

  it('la ficha tiene la forma de la del servidor y se marca como práctica', () => {
    expect(practicePerson('athlete', COPY)).toMatchObject({ kind: 'athlete', name: 'Atleta de práctica', practice: true })
    expect(practicePerson('coach', COPY)).toMatchObject({
      kind: 'ticket',
      credential: 'ENTRENADOR',
      warmup: { allowed: true, reason: 'credential' },
    })
    expect(practicePerson('spectator', COPY).warmup).toEqual({ allowed: false, reason: 'not_included' })
  })
})
