import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LABEL,
  eventHeroPath,
  headerDateFromDays,
  parseIssueArgs,
} from '../scripts/guest-passes/options.mjs'

/**
 * `npm run guests:passes`: emite cortesías contra la base del .env (producción).
 * Lo que se prueba acá es lo que decide QUÉ se escribe: a quién, con qué tipo
 * y si es ensayo. Sin --confirm nunca escribe.
 */

const TYPE = '56f79972-fddc-477c-b23f-aa4a77c8a129'
const base = ['--event', 'torneo-a', '--type', TYPE]

describe('parseIssueArgs', () => {
  it('sin --confirm es un ensayo', () => {
    const options = parseIssueArgs([...base, '--guest', 'Ana Pérez, 30111222'])
    expect(options.errors).toEqual([])
    expect(options.confirm).toBe(false)
    expect(options.guests).toEqual([{ fullName: 'Ana Pérez', dni: '30111222', email: '' }])
    expect(options.label).toBe(DEFAULT_LABEL)
  })

  it('lee varios --guest con DNI con puntos y mail opcional, como la planilla del panel', () => {
    const options = parseIssueArgs([
      ...base,
      '--guest',
      'Ana Pérez, 30.111.222',
      '--guest',
      'Bruno Díaz; 30111333; bruno@example.com',
      '--confirm',
    ])
    expect(options.errors).toEqual([])
    expect(options.confirm).toBe(true)
    expect(options.guests).toEqual([
      { fullName: 'Ana Pérez', dni: '30111222', email: '' },
      { fullName: 'Bruno Díaz', dni: '30111333', email: 'bruno@example.com' },
    ])
  })

  it('lee un archivo con encabezado y descarta el DNI repetido como error', () => {
    const file = 'nombre,dni\nAna Pérez,30111222\nAna P.,30111222\n'
    const options = parseIssueArgs([...base, '--file', 'x.csv'], { readFile: () => file })
    expect(options.guests).toHaveLength(1)
    expect(options.errors.join(' ')).toMatch(/duplicate/)
  })

  it('rechaza un invitado sin DNI válido en vez de emitir a medias', () => {
    const options = parseIssueArgs([...base, '--guest', 'Ana Pérez, 123'])
    expect(options.errors.length).toBeGreaterThan(0)
  })

  it('exige evento, tipo con formato de id e invitados', () => {
    expect(parseIssueArgs([]).errors.join(' ')).toMatch(/--event/)
    expect(parseIssueArgs(['--event', 'x', '--type', 'pase-2-dias', '--guest', 'Ana Pérez, 30111222']).errors.join(' ')).toMatch(
      /no es un id/,
    )
    expect(parseIssueArgs(base).errors.join(' ')).toMatch(/Faltan invitados/)
  })

  it('--list-types no pide tipo ni invitados', () => {
    expect(parseIssueArgs(['--event', 'torneo-a', '--list-types']).errors).toEqual([])
  })

  it('el rótulo se recorta al largo que acepta la base', () => {
    const options = parseIssueArgs([...base, '--guest', 'Ana Pérez, 30111222', '--label', 'x'.repeat(80)])
    expect(options.label).toHaveLength(60)
  })
})

describe('headerDateFromDays', () => {
  it('dos jornadas del mismo mes: "12 y 13 dic"', () => {
    expect(headerDateFromDays([{ date: '2026-12-13' }, { date: '2026-12-12' }])).toBe('12 y 13 dic')
  })

  it('una jornada, o ninguna', () => {
    expect(headerDateFromDays([{ date: '2026-12-12' }])).toBe('12 dic')
    expect(headerDateFromDays([])).toBe('')
  })
})

describe('eventHeroPath', () => {
  it('la portada sale de rules.landing, como en el catálogo de eventos', () => {
    expect(eventHeroPath({ rules: { landing: { slots: { heroImagePath: 'ev/hero.webp' } } } })).toBe('ev/hero.webp')
    expect(eventHeroPath({ rules: {} })).toBeNull()
  })
})
