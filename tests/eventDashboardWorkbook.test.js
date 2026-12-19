import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'

import { buildEventDashboardRows } from '../shared/eventDashboard.js'
import {
  buildEventDashboardWorkbook,
  columnLetter,
  eventDashboardFileName,
  excelSerial,
} from '../shared/eventDashboardWorkbook.js'
import { RAW } from './support/eventDashboardRaw.js'

const NOW = new Date('2026-12-12T16:30:00Z')

function open(bytes) {
  const files = unzipSync(bytes)
  const text = Object.fromEntries(Object.entries(files).map(([name, data]) => [name, strFromU8(data)]))
  return text
}

function parse(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
  return doc
}

function cell(sheetXml, ref) {
  const match = new RegExp(`<c r="${ref}"[^>]*?(?:/>|>(.*?)</c>)`).exec(sheetXml)
  if (!match) return null
  const inner = match[1] ?? ''
  return {
    f: /<f>(.*?)<\/f>/.exec(inner)?.[1] ?? null,
    v: /<v>(.*?)<\/v>/.exec(inner)?.[1] ?? null,
  }
}

describe('buildEventDashboardWorkbook', () => {
  const data = buildEventDashboardRows(RAW, { now: NOW })
  const files = open(buildEventDashboardWorkbook(data))

  it('es un paquete OOXML completo y bien formado', () => {
    const names = Object.keys(files)
    expect(names[0]).toBe('[Content_Types].xml')
    for (const part of [
      'xl/workbook.xml',
      'xl/styles.xml',
      'xl/sharedStrings.xml',
      'xl/drawings/drawing1.xml',
      'xl/worksheets/_rels/sheet1.xml.rels',
      'docProps/core.xml',
    ]) {
      expect(names).toContain(part)
    }
    expect(names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))).toHaveLength(7)
    expect(names.filter((n) => /^xl\/charts\/chart\d+\.xml$/.test(n))).toHaveLength(8)
    for (const [name, xml] of Object.entries(files)) {
      if (name.endsWith('.xml') || name.endsWith('.rels')) parse(xml)
    }
  })

  it('nombra las hojas y los filtros, y pide recálculo al abrir', () => {
    const wb = files['xl/workbook.xml']
    expect([...wb.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'Tablero',
      'Entradas',
      'Competidores',
      'Ingresos',
      'Órdenes',
      'Cálculos',
      'Cómo usar',
    ])
    for (const name of ['fDia', 'fTipo', 'fCanal', 'fSexo', 'fDivision']) {
      expect(wb).toContain(`<definedName name="${name}">'Tablero'!$`)
    }
    expect(wb).toContain('fullCalcOnLoad="1"')
  })

  it('pone 5 desplegables con «Todos» y listas en Cálculos', () => {
    const board = files['xl/worksheets/sheet1.xml']
    expect(board.match(/<dataValidation /g)).toHaveLength(5)
    expect(board).toContain("<formula1>'Cálculos'!$J$4:$J$6</formula1>") // Todos + 2 días
    const strings = [...files['xl/sharedStrings.xml'].matchAll(/<t xml:space="preserve">(.*?)<\/t>/g)].map((m) => m[1])
    expect(strings).toContain('Todos')
    expect(strings).toContain('Sáb 12/12 · Día 1')
  })

  it('guarda los indicadores ya calculados', () => {
    const board = files['xl/worksheets/sheet1.xml']
    expect(cell(board, 'B10')).toEqual({
      f: expect.stringContaining('COUNTIFS('),
      v: '2', // Ana (juego de 2 QR) + la de Ana Compradora
    })
    expect(cell(board, 'D10').v).toBe('40000')
    expect(cell(board, 'F10').v).toBe('1')
    expect(cell(board, 'H10')).toEqual({
      // Con un día elegido cuenta a quien ingresó ESE día (columna O).
      f: expect.stringContaining("'Entradas'!$O$2:$O$5,&quot;*&quot;&amp;fDia&amp;&quot;*&quot;,'Entradas'!$P$2:$P$5,1"),
      v: '1',
    })
    expect(cell(board, 'H11').v).toBe('50% de las válidas')
    expect(cell(board, 'J10').v).toBe('2')
    expect(cell(board, 'L10').v).toBe('1')
    expect(cell(board, 'N10').v).toBe('3')
    expect(cell(board, 'P10').v).toBe('07:00')
  })

  it('cada fila de datos tiene su «En filtro» con fórmula y valor 1', () => {
    const tickets = files['xl/worksheets/sheet2.xml']
    expect(cell(tickets, 'O1').v).not.toBeNull()
    const filter = cell(tickets, 'P2')
    expect(filter.v).toBe('1')
    expect(filter.f).toContain('SEARCH(fDia,E2)')
    expect(filter.f).toContain('E2=&quot;Ambos días&quot;')
    expect(tickets).toContain('<autoFilter ref="A1:P5"/>')
    // Fechas como número de serie con formato, no como texto.
    expect(cell(tickets, 'I2').v).toBe(String(excelSerial('2026-12-01')))
  })

  it('no usa funciones que Google Sheets o Excel 2010 no tengan', () => {
    const all = Object.values(files).join('')
    expect(all).not.toMatch(/XLOOKUP|FILTER\(|UNIQUE\(|SORT\(|SEQUENCE\(|LET\(|_xlfn/)
  })

  it('los gráficos apuntan a Cálculos y traen sus valores', () => {
    const pie = files['xl/charts/chart3.xml']
    expect(pie).toContain('<c:pieChart>')
    expect(pie).toContain("<c:f>'Cálculos'!$B$")
    const bars = files['xl/charts/chart2.xml']
    expect(bars).toContain('<c:barDir val="bar"/>')
    expect(bars).toContain('<c:grouping val="stacked"/>')
    const line = files['xl/charts/chart1.xml']
    expect(line).toContain('<c:lineChart>')
    // <c:dateAx> no admite tickLblSkip ni noMultiLvlLbl: Excel pediría reparar.
    const dateAx = /<c:dateAx>.*<\/c:dateAx>/s.exec(line)[0]
    expect(dateAx).not.toMatch(/tickLblSkip|noMultiLvlLbl/)
    expect(dateAx).toContain('<c:majorTimeUnit val="days"/>')
  })

  it('escapa nombres con caracteres de XML', () => {
    const tricky = buildEventDashboardRows(
      { ...RAW, event: { ...RAW.event, title: 'R&D <Open> "2026"' } },
      { now: NOW },
    )
    const out = open(buildEventDashboardWorkbook(tricky))
    parse(out['xl/sharedStrings.xml'])
    expect(out['xl/sharedStrings.xml']).toContain('R&amp;D &lt;Open&gt; &quot;2026&quot; · Tablero')
  })

  it('arma un libro válido aunque el evento no tenga datos', () => {
    const empty = buildEventDashboardRows({ event: { slug: 'vacio', title: 'Vacío' } }, { now: NOW })
    const out = open(buildEventDashboardWorkbook(empty))
    for (const [name, xml] of Object.entries(out)) {
      if (name.endsWith('.xml')) parse(xml)
    }
    expect(cell(out['xl/worksheets/sheet1.xml'], 'P10').v).toBe('—')
  })
})

describe('ayudas del libro', () => {
  it('letras de columna', () => {
    expect([1, 26, 27, 52, 703].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AZ', 'AAA'])
  })

  it('número de serie de Excel', () => {
    expect(excelSerial('1900-03-01')).toBe(61)
    expect(excelSerial('2026-12-12 12:00')).toBe(46368.5)
    expect(excelSerial('')).toBeNull()
  })

  it('nombre del archivo', () => {
    expect(eventDashboardFileName({ slug: 'pitbull-classic-2026' }, NOW)).toBe('tablero-pitbull-classic-2026-2026-12-12.xlsx')
  })
})
