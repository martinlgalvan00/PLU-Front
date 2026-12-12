import { describe, expect, it } from 'vitest'
import { buildXlsxSheets, xlsxSheetName } from '../src/services/exportService.js'

describe('buildXlsxSheets: Excel real (.xlsx) que abren Sheets, Drive y el teléfono', () => {
  const rows = [
    { Asistente: 'Ana Pérez', Documento: '01234567', Monto: 15000, Ingresó: '' },
    { Asistente: 'Bruno Díaz', Documento: '30111222', Monto: 0, Ingresó: null },
  ]

  it('el encabezado sale en negrita, blanco sobre oscuro, y queda fijo', () => {
    const [sheet] = buildXlsxSheets(rows, 'Lista')
    const header = sheet.data[0]
    expect(header.map((cell) => cell.value)).toEqual(['Asistente', 'Documento', 'Monto', 'Ingresó'])
    for (const cell of header) {
      expect(cell).toMatchObject({ type: String, fontWeight: 'bold', textColor: '#FFFFFF' })
      expect(cell.backgroundColor).toMatch(/^#[0-9A-F]{6}$/i)
    }
    expect(sheet.stickyRowsCount).toBe(1)
    expect(sheet.sheet).toBe('Lista')
  })

  it('el DNI queda como texto (con su cero) y los montos como número', () => {
    const [sheet] = buildXlsxSheets(rows, 'Lista')
    const [ana, bruno] = sheet.data.slice(1)
    expect(ana[1]).toMatchObject({ type: String, value: '01234567' })
    expect(ana[2]).toMatchObject({ type: Number, value: 15000 })
    expect(bruno[2]).toMatchObject({ type: Number, value: 0 })
    // Vacío es celda vacía, no el texto "null".
    expect(ana[3].value).toBeNull()
    expect(bruno[3].value).toBeNull()
  })

  it('cada columna tiene el ancho de su contenido, con tope', () => {
    const long = { Nota: 'x'.repeat(300), C: 'a' }
    const [sheet] = buildXlsxSheets([long], 'Hoja')
    const [nota, c] = sheet.columns.map((column) => column.width)
    expect(nota).toBeLessThanOrEqual(60)
    expect(c).toBeGreaterThanOrEqual(8)
    const [lista] = buildXlsxSheets(rows, 'Lista')
    expect(lista.columns[0].width).toBeGreaterThan('Bruno Díaz'.length)
  })

  it('suma hojas extra y deja afuera las vacías', () => {
    const sheets = buildXlsxSheets(rows, 'Lista', {
      extraSheets: [
        { sheetName: 'Resumen', rows: [{ Dato: 'Evento', Valor: 'Pitbull' }] },
        { sheetName: 'Vacía', rows: [] },
      ],
    })
    expect(sheets.map((sheet) => sheet.sheet)).toEqual(['Lista', 'Resumen'])
  })

  it('sin filas no hay libro', () => {
    expect(buildXlsxSheets([], 'Lista')).toBeNull()
    expect(buildXlsxSheets(null, 'Lista')).toBeNull()
  })

  it('el nombre de la hoja respeta lo que acepta Excel', () => {
    expect(xlsxSheetName('Cobros: 01/12 [todo]?')).toBe('Cobros- 01-12 -todo--')
    expect(xlsxSheetName('x'.repeat(40))).toHaveLength(31)
    expect(xlsxSheetName('')).toBe('Hoja1')
  })
})
