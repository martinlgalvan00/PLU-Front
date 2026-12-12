import { describe, expect, it } from 'vitest'
import {
  formatManualScanInput,
  gateCodeUtterance,
  chooseSpokenDoorCode,
  prepareCheckinScan,
  publicSpokenName,
} from '../src/lib/doorSpokenCode.js'

describe('código de puerta cantado', () => {
  it('arma el XXX-XXX desde lo que se canta', () => {
    const prepared = prepareCheckinScan('ka cuatro eme, siete cu pe')
    expect(prepared.kind).toBe('door')
    expect(prepared.display).toBe('K4M-7QP')
    expect(prepared.repairs).toEqual(['speech'])
  })

  it('acomoda lo tipeado con espacios y minúsculas', () => {
    expect(prepareCheckinScan('k4m 7qp')).toMatchObject({ kind: 'door', display: 'K4M-7QP' })
    expect(formatManualScanInput('k4m7qp')).toBe('K4M-7QP')
  })

  it('lo tipeado en minúscula se ve en mayúscula y con guion desde la primera tecla', () => {
    // El campo reformatea en cada tecla. Antes quedaba «Ph», «Phus»… hasta la
    // sexta y la guía de seis marcas desaparecía: parecía que sólo andaba en mayúscula.
    let value = ''
    const steps = []
    for (const key of 'phusua') {
      value = formatManualScanInput(value + key)
      steps.push(value)
    }
    expect(steps).toEqual(['P', 'PH', 'PHU', 'PHU-S', 'PHU-SU', 'PHU-SUA'])
    expect(formatManualScanInput('Ab2c')).toBe('AB2-C')
    expect(formatManualScanInput('phu s')).toBe('PHU-S')
  })

  it('con lo que había antes, el guion aparece en la tercera tecla y se puede borrar (12/12)', () => {
    let value = ''
    const steps = []
    for (const key of 'phusua') {
      value = formatManualScanInput(value + key, value)
      steps.push(value)
    }
    expect(steps).toEqual(['P', 'PH', 'PHU-', 'PHU-S', 'PHU-SU', 'PHU-SUA'])
    // Borrar el guion no lo vuelve a poner; seguir tipeando sí.
    expect(formatManualScanInput('PHU', 'PHU-')).toBe('PHU')
    expect(formatManualScanInput('PH', 'PHU')).toBe('PH')
    expect(formatManualScanInput('PHUs', 'PHU')).toBe('PHU-S')
    // El guion tipeado a mano no se duplica ni desaparece.
    expect(formatManualScanInput('phu-', 'PHU')).toBe('PHU-')
    expect(formatManualScanInput('PHU--', 'PHU-')).toBe('PHU-')
    // Un DNI o un número no se toca.
    expect(formatManualScanInput('301', '30')).toBe('30 1')
  })

  it('un código de compra de 7 u 8 no se corta en 6', () => {
    // doorShortCode alarga el código hasta que tenga una letra: ~6 % de las compras.
    expect(formatManualScanInput('a1234567')).toBe('A1234567')
    expect(formatManualScanInput('E1234567')).toBe('E1234567')
    expect(formatManualScanInput('k4m7qp')).toBe('K4M-7QP')
  })

  it('lo que no puede ser un código queda como se escribió', () => {
    expect(formatManualScanInput('ka cuatro eme')).toBe('ka cuatro eme')
    expect(formatManualScanInput('https://plu.test/?credencial=abc')).toBe('https://plu.test/?credencial=abc')
    expect(formatManualScanInput('TCK-00000001')).toBe('TCK-00000001')
  })

  it('rechaza I, L, O, 0 y 1 en vez de adivinarlos', () => {
    expect(prepareCheckinScan('K4I-7QP').reason).toBe('ambiguous')
    expect(prepareCheckinScan('ele cuatro eme siete cu pe').reason).toBe('ambiguous')
    expect(prepareCheckinScan('123456').reason).toBe('ambiguous')
  })

  it('no trata un QR ni un TCK como código de puerta', () => {
    const token = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
    expect(prepareCheckinScan(token).kind).toBe('credential')
    expect(prepareCheckinScan('TCK-00000001').kind).toBe('credential')
    expect(prepareCheckinScan('https://plu.test/?credencial=abc').kind).toBe('credential')
  })

  it('entre varias escuchas se queda con el código que cierra y lo manda a validar', () => {
    const chosen = chooseSpokenDoorCode([
      'el código de la entrada por favor',
      'ka cuatro eme siete cu pe',
    ])
    expect(chosen).toMatchObject({ kind: 'door', display: 'K4M-7QP' })
  })

  it('pide los seis signos si la frase quedó corta', () => {
    const prepared = prepareCheckinScan('ka cuatro eme')
    expect(prepared.kind).toBe('malformed')
    expect(prepared.reason).toBe('length')
    expect(prepared.heard).toBe(3)
  })

  it('canta la credencial como año y serial, sin pisar el código de entrada', () => {
    expect(prepareCheckinScan('26 865')).toMatchObject({
      kind: 'member',
      display: '26 865',
    })
    expect(prepareCheckinScan('dos seis, ocho seis cinco')).toMatchObject({
      kind: 'member',
      display: '26 865',
      repairs: ['speech'],
    })
    expect(prepareCheckinScan('26 2345').kind).toBe('member')
    expect(prepareCheckinScan('262345').kind).toBe('door')
    expect(formatManualScanInput('26865')).toBe('26 865')
    expect(chooseSpokenDoorCode(['dos seis, ocho seis cinco'])).toMatchObject({
      kind: 'member',
      display: '26 865',
    })
  })

  it('canta el código en dos grupos y el nombre sin el documento', () => {
    expect(gateCodeUtterance('K4M-7QP')).toBe('ka cuatro eme. siete cu pe')
    expect(publicSpokenName('Ana Pérez 30111222')).toBe('Ana')
  })
})

describe('token crudo del QR', () => {
  it('un UUID siempre es una credencial, nunca un código de puerta mal dictado', async () => {
    const { randomUUID } = await import('node:crypto')
    for (let index = 0; index < 2000; index += 1) {
      const token = randomUUID()
      const prepared = prepareCheckinScan(token)
      expect(prepared.kind, token).toBe('credential')
      expect(prepared.parsed?.code, token).toBe(token)
    }
  })
})

// Auditoría 09/12 (A-09): las tablas de palabras eran objetos comunes y
// "doble constructor" rompía con TypeError (un 500 en la ruta del puesto).
describe('palabras que son propiedades del prototipo', () => {
  it('no rompen ni se cuelan como signos del código', () => {
    for (const phrase of [
      'doble constructor',
      'triple constructor',
      'double toString',
      'constructor',
      'socio constructor',
      'valueOf hasOwnProperty',
    ]) {
      expect(() => prepareCheckinScan(phrase), phrase).not.toThrow()
      const prepared = prepareCheckinScan(phrase)
      expect(['malformed', 'credential'], phrase).toContain(prepared.kind)
      expect(JSON.stringify(prepared), phrase).not.toContain('native code')
    }
  })
})
