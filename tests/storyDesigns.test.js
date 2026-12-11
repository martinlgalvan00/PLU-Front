import { describe, expect, it } from 'vitest'
import { membershipTexts, nameLines } from '../src/services/storyDesigns/common.js'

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

describe('storyDesigns: la afiliación contada como gala', () => {
  const labels = {
    eyebrow: 'Afiliación activa',
    headlineTop: 'Soy atleta',
    headlineBottom: 'PLU Argentina',
    season: 'TEMPORADA 2026',
    validThrough: 'Vigente hasta',
    detail: 'Vigente hasta 31 ene 2027',
  }

  it('SOY ATLETA… PLU ARGENTINA, la temporada como acto III y la vigencia en el afiche', () => {
    const texts = membershipTexts({
      kind: 'plu',
      labels,
      locale: 'es',
      membership: { season: '2026', validUntil: '2027-01-31' },
    })
    expect(texts.eyebrow).toBe('SOY ATLETA')
    expect(texts.title).toBe('PLU ARGENTINA')
    expect(texts.countdown).toEqual({
      text: 'TEMPORADA 2026',
      value: '2026',
      before: 'TEMPORADA',
      after: '',
    })
    expect(texts.poster).toEqual({
      days: ['2026'],
      month: 'VIGENTE HASTA EL 31 DE ENERO DE 2027',
      monthLead: 'VIGENTE HASTA EL',
    })
  })

  it('en inglés el año va antes y la fecha en su orden', () => {
    const texts = membershipTexts({
      kind: 'plu',
      labels: { ...labels, season: '2026 SEASON', validThrough: 'Valid through' },
      locale: 'en',
      membership: { season: '2026', validUntil: '2027-01-31' },
    })
    expect(texts.countdown).toMatchObject({ value: '2026', before: '', after: 'SEASON' })
    expect(texts.poster.month).toBe('VALID THROUGH JANUARY 31, 2027')
    expect(texts.poster.monthLead).toBe('VALID THROUGH')
  })

  it('sin fecha cruda usa el texto de la credencial; sin año no hay acto III', () => {
    const texts = membershipTexts({
      kind: 'plu',
      labels: { ...labels, season: '' },
      locale: 'es',
    })
    expect(texts.countdown).toBeNull()
    expect(texts.poster).toEqual({
      days: ['AFILIACIÓN ACTIVA'],
      month: 'VIGENTE HASTA 31 ENE 2027',
      monthLead: '',
    })
  })
})
