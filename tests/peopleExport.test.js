import { describe, expect, it } from 'vitest'
import {
  formatPeopleValue,
  PEOPLE_FIELD_PRESETS,
  PEOPLE_FIELDS,
  preparePeopleRows,
  resolvePeopleColumns,
  resolvePeopleLayout,
} from '../shared/peopleExport.js'
import { buildPeoplePdf, countShirtSizes } from '../shared/peoplePdf.js'
import { inspectPdf } from './helpers/inspectPdf.js'

const dataset = (rows) => ({
  generatedAt: '2026-12-30T15:00:00Z',
  total: rows.length,
  summary: { members: 1, events: [{ slug: 'pitbull', title: 'Pitbull Classic', total: 2 }] },
  rows,
})
const build = (rows, options) =>
  inspectPdf(
    buildPeoplePdf(dataset(rows), {
      selection: { groups: ['members', 'event:pitbull'], match: 'any' },
      compress: false,
      ...options,
    }).output('arraybuffer'),
  )

describe('valores del exportador', () => {
  it.each([
    ['birthDate', '1995-04-09', '09/04/1995'],
    ['membershipStatus', 'none', 'Sin afiliación'],
    ['registrationStatus', ['confirmada', 'pendiente_pago'], 'Confirmada / Pago pendiente'],
    ['registrationStatus', ['confirmada', 'confirmada'], 'Confirmada'],
    ['modalities', ['full_power+bench'], 'Full Power + Banco'],
    ['shirtSize', ['missing'], 'Sin talle'],
    [
      'shirtSize',
      [
        { season: '2026', value: 'M' },
        { season: '2027', value: 'missing' },
      ],
      '2026: M / 2027: Sin talle',
    ],
    ['weightClass', ['82.5'], '82,5'],
    ['age', 0, '0'],
    ['phone', null, ''],
  ])('%s: %j', (key, value, expected) => {
    expect(formatPeopleValue(key, value)).toBe(expected)
  })

  it('ordena por nombre, agrupa por talle real y deja al final a quien no tiene dato', () => {
    const rows = [
      { fullName: 'Zoe', shirtSize: ['S'] },
      { fullName: 'Ángel', shirtSize: ['XL'] },
      { fullName: 'Bruno', shirtSize: ['S'] },
      { fullName: 'Caro', shirtSize: [] },
    ]
    const order = (groupBy) =>
      preparePeopleRows(rows, { fields: ['fullName'], groupBy }).map((row) => row.name)
    expect(order(null)).toEqual(['Ángel', 'Bruno', 'Caro', 'Zoe'])
    expect(order('shirtSize')).toEqual(['Bruno', 'Zoe', 'Ángel', 'Caro'])
  })
})

describe('formato del PDF', () => {
  it('elige vertical, horizontal o fichas según lo que entra', () => {
    expect(resolvePeopleLayout(PEOPLE_FIELD_PRESETS.contact).orientation).toBe('portrait')
    expect(resolvePeopleLayout(PEOPLE_FIELD_PRESETS.accreditation)).toEqual({
      kind: 'table',
      orientation: 'landscape',
    })
    expect(resolvePeopleLayout(PEOPLE_FIELDS).kind).toBe('cards')
  })

  it('las columnas ocupan todo el ancho sin pasarse', () => {
    for (const fields of [PEOPLE_FIELD_PRESETS.contact, ['fullName'], ['fullName', 'age']]) {
      const last = resolvePeopleColumns(fields, 186).at(-1)
      expect(last.x + last.width).toBeCloseTo(186)
    }
  })

  it('cuenta las remeras por talle, con las que faltan al final', () => {
    const rows = [
      { shirtSize: ['missing'] },
      { shirtSize: ['XL'] },
      {
        shirtSize: [
          { season: '2026', value: 'S' },
          { season: '2027', value: 'XL' },
        ],
      },
      { shirtSize: [] },
    ]
    expect(countShirtSizes(rows)).toEqual([
      { size: 'S', count: 1 },
      { size: 'XL', count: 2 },
      { size: 'Sin talle', count: 1 },
    ])
  })

  it('escribe tabla y fichas con título, alcance y numeración', () => {
    const rows = Array.from({ length: 120 }, (_, index) => ({
      fullName: `Persona Ñandú ${String(index).padStart(3, '0')}`,
      email: `persona-con-un-mail-larguisimo-${index}@example.test`,
      province: index % 2 ? 'Córdoba' : '',
    }))
    const table = build(rows, {
      fields: ['fullName', 'email', 'province'],
      groupBy: 'province',
      title: 'Listado de prueba',
    })
    expect(table.ok).toBe(true)
    expect(table.garbled).toEqual([])
    expect(table.pages).toBeGreaterThan(1)
    expect(table.text).toContain('Listado de prueba')
    expect(table.text).toContain('Afiliados vigentes o Pitbull Classic')
    expect(table.text).toContain('Sin dato')
    expect(table.text).toContain(`Página ${table.pages} de ${table.pages}`)

    // Un mail largo no se corta en dos renglones.
    expect(table.lines).toContain('persona-con-un-mail-larguisimo-119@example.test')

    const cards = build(rows, { fields: PEOPLE_FIELDS })
    expect(cards.ok).toBe(true)
    expect(cards.garbled).toEqual([])
    expect(cards.lines.filter((line) => line.startsWith('Persona '))).toHaveLength(120)
  })
})
