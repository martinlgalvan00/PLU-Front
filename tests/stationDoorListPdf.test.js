import { describe, expect, it } from 'vitest'
import es from '../src/i18n/locales/es.js'
import adminEs from '../src/i18n/locales/admin.es.js'
import { translate } from '../src/i18n/translate.js'
import {
  buildStationDoorListPdf,
  listLetter,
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
    for (const expected of ['Lista de puerta', 'Torneo A', 'Puesto: Puerta general', 'K4M-', '3456', 'Entró', 'Nombre', 'DNI', 'Código', 'Tipo', 'Días', '2 personas', '1 ya ingresaron', 'Ya ingresó']) {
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
    // A4 con ~30 renglones por hoja: 120 personas no entran en tres.
    expect(pdf.getNumberOfPages()).toBeGreaterThan(3)
  })

  it('el nombre del archivo lleva el evento y la hora argentina', () => {
    expect(stationDoorListFileName('torneo-a', new Date('2026-12-12T13:05:00Z'))).toBe(
      'lista-puerta-torneo-a-202612121005.pdf',
    )
  })
})
