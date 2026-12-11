import { describe, expect, it } from 'vitest'
import es from '../src/i18n/locales/es.js'
import adminEs from '../src/i18n/locales/admin.es.js'
import { translate } from '../src/i18n/translate.js'
import {
  buildStationDoorListPdf,
  listLetter,
  listTypeLabel,
  shortDaysText,
  stationDoorListFileName,
  stationDoorListRows,
} from '../src/services/stationDoorListPdf.js'

function merge(target, source) {
  for (const [key, value] of Object.entries(source)) {
    target[key] =
      value && typeof value === 'object' && !Array.isArray(value)
        ? merge({ ...(target[key] ?? {}) }, value)
        : value
  }
  return target
}
const messages = merge(merge({}, es), { admin: adminEs })
const t = (key, vars) => translate(messages, key, vars)

const DATA = {
  event: { slug: 'torneo-a', title: 'Torneo A' },
  zoneName: 'Puerta general',
  generatedAt: '2026-12-12T12:00:00Z',
  days: [{ id: 'd1', label: 'Día 1', date: '2026-12-12', index: 0 }],
  rows: [
    {
      kind: 'ticket',
      name: 'Ána Ruiz',
      typeName: 'Entrada general',
      gateCode: 'K4M-7QP',
      documentLast4: '3456',
      access: { mode: 'all' },
      competesDay: null,
      entered: { at: '2026-12-12T13:05:00Z', gate: 'Puerta general' },
    },
    {
      kind: 'registration',
      name: 'Carla Díaz',
      typeName: null,
      gateCode: '',
      documentLast4: '1222',
      access: { mode: 'all' },
      competesDay: { id: 'd1', label: 'Día 1', date: '2026-12-12' },
      entered: null,
    },
  ],
}

describe('lista de respaldo del puesto en PDF', () => {
  it('la letra del separador ignora tildes y manda lo raro a #', () => {
    expect(listLetter('Ána')).toBe('A')
    expect(listLetter('ñandú')).toBe('N')
    expect(listLetter('4 Hermanos')).toBe('#')
    expect(listLetter('')).toBe('#')
  })

  it('cada renglón trae tipo, días, los últimos 4 del DNI y el ingreso previo', () => {
    const rows = stationDoorListRows(DATA, { locale: 'es', t })
    // Aunque llegue entero (servidor viejo), la lista imprime sólo la mitad.
    expect(rows[0]).toMatchObject({ letter: 'A', name: 'Ána Ruiz', code: 'K4M-•••' })
    expect(rows[0].detail).toContain('Entrada general')
    expect(rows[0].detail).toContain('Todos los días')
    expect(rows[0].detail).toContain('DNI termina en 3456')
    expect(rows[0].entered).toMatch(/^Ya ingresó: .*10:05.* · Puerta general$/)
    expect(rows[1].detail).toContain('Competidor')
    expect(rows[1].detail).toContain('compite Día 1')
    expect(rows[1].entered).toBe('')
    // Columnas del listado.
    expect(rows[0]).toMatchObject({ type: 'Entrada general', dni: '…3456', hasEntered: true })
    expect(rows[0].enteredShort).toMatch(/^Ya ingresó .*10:05.* · Puerta general$/)
    expect(rows[1]).toMatchObject({ type: 'Competidor', hasEntered: false, enteredShort: '' })
    expect(rows[1].days).toContain('compite Día 1')
    for (const row of rows) expect(JSON.stringify(row)).not.toMatch(/securityGate|admin\./)
  })

  it('arma un listado A4 con columnas y texto buscable', () => {
    // Sin comprimir sólo para leer el texto en el test.
    const pdf = buildStationDoorListPdf(DATA, { locale: 'es', t, compress: false })
    const page = pdf.internal.pageSize
    expect(Math.round(page.getWidth())).toBe(210)
    expect(Math.round(page.getHeight())).toBe(297)
    const text = pdf.output()
    for (const expected of ['Lista de puerta', 'Torneo A', 'Puesto: Puerta general', 'K4M-', '3456', 'Entró', 'N.º', 'Nombre', 'DNI', 'Código', 'Tipo', 'Días', 'Hora', '2 personas', '1 ya ingresaron', '10:05', 'Competidor · compite Día 1']) {
      expect(text).toContain(expected)
    }
    expect(text).not.toContain('7QP')
  })

  it('con muchas personas pasa de página y numera', () => {
    const many = {
      ...DATA,
      rows: Array.from({ length: 120 }, (_, index) => ({ ...DATA.rows[1], name: `Persona ${String(index).padStart(3, '0')}` })),
    }
    const pdf = buildStationDoorListPdf(many, { locale: 'es', t })
    // Un renglón por persona: ~40 por hoja. Antes, con el tipo y los días en
    // tres renglones, 120 personas ocupaban más de cuatro hojas.
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1)
    expect(pdf.getNumberOfPages()).toBeLessThanOrEqual(4)
    const text = buildStationDoorListPdf(many, { locale: 'es', t, compress: false }).output()
    expect(text).toContain('Lista de puerta · Torneo A · continúa')
    // La hoja que arranca en medio de la P repite la letra.
    expect(text).toContain('P · sigue')
  })

  it('es un listado: ordenado por nombre, numerado y con columnas de una línea', () => {
    const days = [
      { id: 'd1', label: 'Día 1', date: '2026-12-12', index: 0 },
      { id: 'd2', label: 'Día 2', date: '2026-12-13', index: 1 },
    ]
    const rows = stationDoorListRows(
      {
        generatedAt: '2026-12-13T12:00:00Z',
        days,
        rows: [
          { kind: 'ticket', name: 'Zoe Paz', typeName: 'PÚBLICO GENERAL 1 DÍA (Incluye el ingreso solamente para un día)', access: { mode: 'one_day', lockedAt: '2026-12-12T13:05:00Z' }, entered: { at: '2026-12-12T13:05:00Z', gate: 'Puerta' } },
          { kind: 'ticket', name: 'Ana Sol', typeName: 'ENTRENADOR 2 DÍAS (Incluye el ingreso los dos días del evento)', access: { mode: 'all' }, entered: { at: '2026-12-13T11:40:00Z', gate: 'Puerta' } },
          { kind: 'registration', name: 'Bruno Díaz', competesDay: days[1], access: { mode: 'all' }, entered: null },
        ],
      },
      { locale: 'es', t },
    )
    expect(rows.map((row) => [row.order, row.name])).toEqual([[1, 'Ana Sol'], [2, 'Bruno Díaz'], [3, 'Zoe Paz']])
    // Pase de 2 días que entró el último día: la hora va con el día y la
    // casilla sale tildada (no le quedan días).
    expect(rows[0]).toMatchObject({ typeShort: 'Entrenador 2 días', daysShort: 'Todos los días', time: 'Día 2 08:40', checked: true })
    // El competidor entra todos los días: el día en que compite va en el tipo.
    expect(rows[1]).toMatchObject({ typeShort: 'Competidor · compite Día 2', daysShort: 'Todos los días', time: '', checked: false })
    // Entrada de 1 día ya usada: tildada, con el día.
    expect(rows[2]).toMatchObject({ typeShort: 'Público general 1 día', daysShort: '1 día: Día 1', time: 'Día 1 10:05', checked: true })
  })

  it('tilda sólo si no le queda ningún día habilitado después del ingreso', () => {
    const days = [
      { id: 'd1', label: 'Día 1', date: '2026-12-12', index: 0 },
      { id: 'd2', label: 'Día 2', date: '2026-12-13', index: 1 },
    ]
    const d1 = { at: '2026-12-12T13:05:00Z', gate: 'Puerta' }
    const d2 = { at: '2026-12-13T13:05:00Z', gate: 'Puerta' }
    const checked = (row) =>
      stationDoorListRows({ generatedAt: d2.at, days, rows: [{ name: 'X', ...row }] }, { locale: 'es', t })[0].checked
    // Pase de 2 días / competidor: libre si entró el D1, tildado si entró el D2.
    expect(checked({ kind: 'ticket', access: { mode: 'all' }, entered: d1 })).toBe(false)
    expect(checked({ kind: 'ticket', access: { mode: 'all' }, entered: d2 })).toBe(true)
    expect(checked({ kind: 'registration', competesDay: days[0], access: { mode: 'all' }, entered: d1 })).toBe(false)
    expect(checked({ kind: 'registration', competesDay: days[0], access: { mode: 'all' }, entered: d2 })).toBe(true)
    // Días puntuales: entrada del D2 que entró el D2, o D1+D2 que entró el D2.
    expect(checked({ kind: 'ticket', access: { mode: 'days', dayIds: ['d2'] }, entered: d2 })).toBe(true)
    expect(checked({ kind: 'ticket', access: { mode: 'days', dayIds: ['d1', 'd2'] }, entered: d1 })).toBe(false)
    expect(checked({ kind: 'ticket', access: { mode: 'days', dayIds: ['d1'] }, entered: d1 })).toBe(true)
    // 1 día se gasta al entrar; ventana no se sabe; sin ingreso, nunca.
    expect(checked({ kind: 'ticket', access: { mode: 'one_day', lockedAt: d1.at }, entered: d1 })).toBe(true)
    expect(checked({ kind: 'ticket', access: { mode: 'window' }, entered: d1 })).toBe(false)
    expect(checked({ kind: 'ticket', access: { mode: 'all' }, entered: null })).toBe(false)
    // Ingreso sin hora: la de 1 día igual está gastada; la de 2 días, no se sabe.
    expect(checked({ kind: 'ticket', access: { mode: 'one_day' }, entered: { at: null, gate: '' } })).toBe(true)
    expect(checked({ kind: 'ticket', access: { mode: 'all' }, entered: { at: null, gate: '' } })).toBe(false)
    // Evento de una jornada: el ingreso la gasta.
    const oneDay = stationDoorListRows(
      { generatedAt: d1.at, days: [days[0]], rows: [{ name: 'X', kind: 'ticket', access: { mode: 'all' }, entered: d1 }] },
      { locale: 'es', t },
    )
    expect(oneDay[0]).toMatchObject({ checked: true, time: '10:05' })
  })

  it('los días van cortos y el tipo sin paréntesis ni mayúsculas', () => {
    const days = [
      { id: 'd1', label: 'Día 1', date: '2026-12-12', index: 0 },
      { id: 'd2', label: 'Día 2', date: '2026-12-13', index: 1 },
    ]
    expect(shortDaysText({ kind: 'ticket', access: { mode: 'one_day' } }, days, t)).toBe('1 día a elección')
    expect(shortDaysText({ kind: 'ticket', access: { mode: 'days', dayIds: ['d2'] } }, days, t)).toBe('Día 2')
    expect(shortDaysText({ kind: 'ticket', access: { mode: 'days', dayIds: ['d1', 'd2'] } }, days, t)).toBe('Todos los días')
    expect(shortDaysText({ kind: 'ticket', access: { mode: 'window' } }, days, t)).toBe('Según vigencia')
    // Días que no son del evento: en papel, consultar (no "todos los días").
    expect(shortDaysText({ kind: 'ticket', access: { mode: 'days', dayIds: ['otro'] } }, days, t)).toBe('Consultar al supervisor')
    expect(shortDaysText({ kind: 'registration', competesDay: days[1], access: { mode: 'all' } }, days, t)).toBe('Todos los días')
    expect(listTypeLabel('PÚBLICO GENERAL 2 DÍAS (Incluye el ingreso los dos días del evento)')).toBe('Público general 2 días')
    expect(listTypeLabel('Entrada general')).toBe('Entrada general')
    expect(listTypeLabel('VIP')).toBe('Vip')
  })

  it('el nombre del archivo lleva el evento y la hora argentina', () => {
    expect(stationDoorListFileName('torneo-a', new Date('2026-12-12T13:05:00Z'))).toBe(
      'lista-puerta-torneo-a-202612121005.pdf',
    )
  })
})
