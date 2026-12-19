/**
 * eventDashboardWorkbook.js — PLU ARG
 *
 * Arma el «Tablero en Excel» de un evento: un .xlsx (OOXML) con indicadores,
 * 8 gráficos nativos y 5 filtros desplegables, a partir de las filas de
 * `buildEventDashboardRows` (shared/eventDashboard.js).
 *
 * Pensado para Excel y Google Sheets por igual:
 * - Solo funciones de 2007 (COUNTIFS, SUMIFS, INDEX, MATCH, SEARCH, TEXT): nada
 *   de FILTER/XLOOKUP ni matrices dinámicas, sin macros.
 * - Los filtros son celdas con lista desplegable (nombres fDia, fTipo, fCanal,
 *   fSexo, fDivision). Cada hoja de datos tiene una columna «En filtro» que vale
 *   1 si la fila entra en los filtros; todo lo demás cuenta con esa columna.
 * - Cada fórmula lleva su valor ya calculado (con los filtros en «Todos») para
 *   que la vista previa de Drive o del teléfono muestre los números sin
 *   recalcular, y el libro pide recálculo completo al abrirse.
 *
 * No depende del navegador: el mismo código corre en los tests de Node.
 */
import { strToU8, zipSync } from 'fflate'

import { ALL_DAYS, BOTH_DAYS, divisionCompare, naturalCompare } from './eventDashboard.js'

// Marca PLU (src/styles/tokens/palette.css)
const NAVY = '102C49'
const BLUE = '194F91'
const SKY = '75BFEA'
const TITANIUM = 'A8B7C8'
const PLATINUM = 'DCE7F0'
const STEEL = '52667D'
const ICE = 'F5FAFF'
const FILTER_FILL = 'E4F3FC'
const RED = 'B80500'
const AMBER = '9A6700'
const GREEN = '1E7B4F'
const WARN = 'E8B34A'
const DANGER = 'D9534F'
const GRID = 'EEF3F7'
const FONT = 'Arial'

const ALL = 'Todos'
const SHEETS = {
  board: 'Tablero',
  tickets: 'Entradas',
  competitors: 'Competidores',
  scans: 'Ingresos',
  orders: 'Órdenes',
  calc: 'Cálculos',
  help: 'Cómo usar',
}
const FILTER_NAMES = { day: 'fDia', type: 'fTipo', channel: 'fCanal', sex: 'fSexo', division: 'fDivision' }

// ---------------------------------------------------------------------------
// utilidades

export function columnLetter(index) {
  let n = index
  let out = ''
  while (n > 0) {
    const rest = (n - 1) % 26
    out = String.fromCharCode(65 + rest) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Caracteres de control que XML 1.0 no admite.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
}

function quoteSheet(name) {
  return `'${name.replace(/'/g, "''")}'`
}

function fq(text) {
  return `"${String(text).replace(/"/g, '""')}"`
}

/** 'YYYY-MM-DD' (o con ' HH:mm') → número de serie de Excel. */
export function excelSerial(value) {
  if (!value) return null
  const [datePart, timePart] = String(value).split(' ')
  const [y, m, d] = datePart.split('-').map(Number)
  if (!y || !m || !d) return null
  let serial = (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000
  if (timePart) {
    const [hh, mm] = timePart.split(':').map(Number)
    serial += ((hh || 0) * 60 + (mm || 0)) / 1440
  }
  return serial
}

const thousands = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 })
const pct = (part, total) => (total ? `${Math.round((part / total) * 100)}%` : '0%')
const uniq = (values, compare = naturalCompare) =>
  [...new Set(values.filter((v) => v !== '' && v != null))].sort(compare)
const countIf = (rows, predicate) => rows.reduce((n, row) => n + (predicate(row) ? 1 : 0), 0)
const sumIf = (rows, predicate, pick) => rows.reduce((n, row) => n + (predicate(row) ? pick(row) : 0), 0)

// ---------------------------------------------------------------------------
// estilos

function createStyles() {
  const fonts = []
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>']
  const numFmts = []
  const xfs = []
  const dxfs = []
  const fontIdx = new Map()
  const fillIdx = new Map()
  const borderIdx = new Map()
  const fmtIdx = new Map([
    ['General', 0],
    ['0', 1],
    ['#,##0', 3],
    ['0%', 9],
    ['@', 49],
  ])
  const xfIdx = new Map()

  function fontXml({ sz = 10, b = false, i = false, color = '000000' } = {}) {
    return `<font>${b ? '<b/>' : ''}${i ? '<i/>' : ''}<sz val="${sz}"/><color rgb="FF${color}"/><name val="${FONT}"/><family val="2"/></font>`
  }
  function font(spec) {
    const xml = fontXml(spec)
    if (!fontIdx.has(xml)) {
      fontIdx.set(xml, fonts.length)
      fonts.push(xml)
    }
    return fontIdx.get(xml)
  }
  function fill(color) {
    if (!color) return 0
    const xml = `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`
    if (!fillIdx.has(xml)) {
      fillIdx.set(xml, fills.length)
      fills.push(xml)
    }
    return fillIdx.get(xml)
  }
  function border(spec) {
    if (!spec) return 0
    const side = (name) =>
      spec[name] ? `<${name} style="${spec[name].style}"><color rgb="FF${spec[name].color}"/></${name}>` : `<${name}/>`
    const xml = `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`
    if (!borderIdx.has(xml)) {
      borderIdx.set(xml, borders.length)
      borders.push(xml)
    }
    return borderIdx.get(xml)
  }
  function numFmt(code) {
    if (!code) return 0
    if (!fmtIdx.has(code)) {
      const id = 164 + numFmts.length
      fmtIdx.set(code, id)
      numFmts.push(`<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`)
    }
    return fmtIdx.get(code)
  }
  function xf({ font: f, fill: fl, border: b, numFmt: n, align } = {}) {
    const fi = font(f)
    const fli = fill(fl)
    const bi = border(b)
    const ni = numFmt(n)
    const alignXml = align
      ? `<alignment${align.h ? ` horizontal="${align.h}"` : ''}${align.v ? ` vertical="${align.v}"` : ''}${
          align.wrap ? ' wrapText="1"' : ''
        }${align.indent ? ` indent="${align.indent}"` : ''}/>`
      : ''
    const xml = `<xf numFmtId="${ni}" fontId="${fi}" fillId="${fli}" borderId="${bi}" xfId="0"${
      ni ? ' applyNumberFormat="1"' : ''
    } applyFont="1"${fli ? ' applyFill="1"' : ''}${bi ? ' applyBorder="1"' : ''}${alignXml ? ' applyAlignment="1">' + alignXml + '</xf>' : '/>'}`
    if (!xfIdx.has(xml)) {
      xfIdx.set(xml, xfs.length)
      xfs.push(xml)
    }
    return xfIdx.get(xml)
  }
  function dxf({ color, bold }) {
    dxfs.push(`<dxf><font>${bold ? '<b/>' : ''}<color rgb="FF${color}"/></font></dxf>`)
    return dxfs.length - 1
  }

  xf({}) // 0: por defecto, Arial 10

  function xml() {
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.join('')}</numFmts>` : '') +
      `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
      `<fills count="${fills.length}">${fills.join('')}</fills>` +
      `<borders count="${borders.length}">${borders.join('')}</borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      `<dxfs count="${dxfs.length}">${dxfs.join('')}</dxfs>` +
      '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>' +
      '</styleSheet>'
    )
  }
  return { xf, dxf, xml }
}

// ---------------------------------------------------------------------------
// hojas

function createSheet(name) {
  return {
    name,
    rows: new Map(),
    cols: new Map(),
    heights: new Map(),
    merges: [],
    validations: [],
    conditional: [],
    autoFilter: null,
    freeze: null,
    showGrid: true,
    tabColor: null,
    charts: [],
    set(ref, cell) {
      const [, col, row] = /^([A-Z]+)(\d+)$/.exec(ref)
      const r = Number(row)
      if (!this.rows.has(r)) this.rows.set(r, new Map())
      this.rows.get(r).set(col, cell)
    },
  }
}

function colIndex(letters) {
  return letters.split('').reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0)
}

function sheetXml(sheet, sst) {
  const rows = [...sheet.rows.keys()].sort((a, b) => a - b)
  const sheetData = rows
    .map((r) => {
      const cells = [...sheet.rows.get(r).entries()].sort((a, b) => colIndex(a[0]) - colIndex(b[0]))
      const height = sheet.heights.get(r)
      const cellsXml = cells
        .map(([col, cell]) => {
          const ref = `${col}${r}`
          const s = cell.s ? ` s="${cell.s}"` : ''
          if (cell.f != null) {
            const v = cell.v
            if (typeof v === 'number') return `<c r="${ref}"${s}><f>${esc(cell.f)}</f><v>${v}</v></c>`
            return `<c r="${ref}"${s} t="str"><f>${esc(cell.f)}</f><v>${esc(v ?? '')}</v></c>`
          }
          if (cell.v == null || cell.v === '') return `<c r="${ref}"${s}/>`
          if (typeof cell.v === 'number') return `<c r="${ref}"${s}><v>${cell.v}</v></c>`
          return `<c r="${ref}"${s} t="s"><v>${sst(String(cell.v))}</v></c>`
        })
        .join('')
      return `<row r="${r}"${height ? ` ht="${height}" customHeight="1"` : ''}>${cellsXml}</row>`
    })
    .join('')

  const lastRow = rows.length ? rows[rows.length - 1] : 1
  const cols = [...sheet.cols.entries()].sort((a, b) => a[0] - b[0])
  const colsXml = cols.length
    ? `<cols>${cols.map(([i, w]) => `<col min="${i}" max="${i}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    : ''
  const pane = sheet.freeze
    ? `<pane xSplit="1" ySplit="1" topLeftCell="${sheet.freeze}" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="${sheet.freeze}" sqref="${sheet.freeze}"/>`
    : ''
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheetPr>${sheet.tabColor ? `<tabColor rgb="FF${sheet.tabColor}"/>` : ''}</sheetPr>` +
    `<dimension ref="A1:${columnLetter(Math.max(1, ...cols.map(([i]) => i)))}${lastRow}"/>` +
    `<sheetViews><sheetView workbookViewId="0"${sheet.showGrid ? '' : ' showGridLines="0"'}${
      sheet.selected ? ' tabSelected="1"' : ''
    }>${pane}</sheetView></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="15"/>' +
    colsXml +
    `<sheetData>${sheetData}</sheetData>` +
    (sheet.autoFilter ? `<autoFilter ref="${sheet.autoFilter}"/>` : '') +
    (sheet.merges.length
      ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      : '') +
    sheet.conditional
      .map(
        (c, i) =>
          `<conditionalFormatting sqref="${c.sqref}"><cfRule type="expression" dxfId="${c.dxf}" priority="${
            i + 1
          }"><formula>${esc(c.formula)}</formula></cfRule></conditionalFormatting>`,
      )
      .join('') +
    (sheet.validations.length
      ? `<dataValidations count="${sheet.validations.length}">${sheet.validations
          .map(
            (v) =>
              `<dataValidation type="list" allowBlank="0" showInputMessage="1" showErrorMessage="1" errorTitle="Filtro" error="Elegí una opción de la lista." sqref="${v.sqref}"><formula1>${esc(
                v.formula,
              )}</formula1></dataValidation>`,
          )
          .join('')}</dataValidations>`
      : '') +
    '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
    (sheet.landscape ? '<pageSetup orientation="landscape"/>' : '') +
    (sheet.charts.length ? '<drawing r:id="rId1"/>' : '') +
    '</worksheet>'
  )
}

// ---------------------------------------------------------------------------
// gráficos

const EMU_PER_CM = 360000

function richText(size, color, bold = false) {
  return `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}"${bold ? ' b="1"' : ''}><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="${FONT}"/></a:defRPr></a:pPr><a:endParaRPr lang="es-AR"/></a:p></c:txPr>`
}

function strCache(values) {
  return `<c:strCache><c:ptCount val="${values.length}"/>${values
    .map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`)
    .join('')}</c:strCache>`
}

function numCache(values, format = 'General') {
  return `<c:numCache><c:formatCode>${esc(format)}</c:formatCode><c:ptCount val="${values.length}"/>${values
    .map((v, i) => `<c:pt idx="${i}"><c:v>${Number(v) || 0}</c:v></c:pt>`)
    .join('')}</c:numCache>`
}

function solid(color, line = color) {
  return `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="${line}"/></a:solidFill></a:ln></c:spPr>`
}

function catXml(chart) {
  if (chart.catNumeric) {
    return `<c:cat><c:numRef><c:f>${esc(chart.catRef)}</c:f>${numCache(chart.cats, chart.catFormat)}</c:numRef></c:cat>`
  }
  return `<c:cat><c:strRef><c:f>${esc(chart.catRef)}</c:f>${strCache(chart.cats)}</c:strRef></c:cat>`
}

function seriesXml(chart, series, index) {
  const tx = `<c:tx><c:strRef><c:f>${esc(series.nameRef)}</c:f>${strCache([series.name])}</c:strRef></c:tx>`
  const val = `<c:val><c:numRef><c:f>${esc(series.valRef)}</c:f>${numCache(series.values)}</c:numRef></c:val>`
  if (chart.kind === 'pie') {
    const points = chart.cats
      .map(
        (_, i) =>
          `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/>${solid(chart.colors[i % chart.colors.length], 'FFFFFF')}</c:dPt>`,
      )
      .join('')
    const labels = `<c:dLbls>${richText(900, 'FFFFFF', true)}<c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="0"/></c:dLbls>`
    return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}${points}${labels}${catXml(chart)}${val}</c:ser>`
  }
  if (chart.kind === 'line') {
    const color = series.color
    return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>${catXml(chart)}${val}<c:smooth val="0"/></c:ser>`
  }
  const labels = chart.valueLabels
    ? `<c:dLbls>${richText(800, NAVY)}<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`
    : ''
  return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/>${tx}${solid(series.color)}<c:invertIfNegative val="0"/>${labels}${catXml(chart)}${val}</c:ser>`
}

function axesXml(chart) {
  const reversed = chart.kind === 'bar' && chart.horizontal
  const line = `<c:spPr><a:ln><a:solidFill><a:srgbClr val="${PLATINUM}"/></a:solidFill></a:ln></c:spPr>`
  const catAx = `<c:${chart.catNumeric ? 'dateAx' : 'catAx'}><c:axId val="10"/><c:scaling><c:orientation val="${
    reversed ? 'maxMin' : 'minMax'
  }"/></c:scaling><c:delete val="0"/><c:axPos val="${chart.horizontal ? 'l' : 'b'}"/>${
    chart.catNumeric ? `<c:numFmt formatCode="${esc(chart.catFormat)}" sourceLinked="0"/>` : ''
  }<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${line}${richText(
    800,
    STEEL,
  )}<c:crossAx val="100"/><c:crosses val="autoZero"/>${
    // El esquema de <c:dateAx> no admite tickLblSkip ni noMultiLvlLbl (Excel
    // pide reparar el archivo): ahí el salto de rótulos va por majorUnit.
    chart.catNumeric
      ? `<c:auto val="1"/><c:lblOffset val="100"/><c:baseTimeUnit val="days"/>${
          chart.tickSkip ? `<c:majorUnit val="${chart.tickSkip}"/><c:majorTimeUnit val="days"/>` : ''
        }`
      : `<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>${
          chart.tickSkip ? `<c:tickLblSkip val="${chart.tickSkip}"/>` : ''
        }<c:noMultiLvlLbl val="0"/>`
  }</c:${
    chart.catNumeric ? 'dateAx' : 'catAx'
  }>`
  const valAx = `<c:valAx><c:axId val="100"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="${
    chart.horizontal ? 'b' : 'l'
  }"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="${GRID}"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${line}${richText(
    800,
    STEEL,
  )}<c:crossAx val="10"/><c:crosses val="${reversed ? 'max' : 'autoZero'}"/><c:crossBetween val="between"/></c:valAx>`
  return catAx + valAx
}

function chartXml(chart) {
  const series = chart.series.map((s, i) => seriesXml(chart, s, i)).join('')
  let plot
  if (chart.kind === 'pie') {
    plot = `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`
  } else if (chart.kind === 'line') {
    plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/><c:axId val="10"/><c:axId val="100"/></c:lineChart>${axesXml(chart)}`
  } else {
    plot = `<c:barChart><c:barDir val="${chart.horizontal ? 'bar' : 'col'}"/><c:grouping val="${
      chart.stacked ? 'stacked' : 'clustered'
    }"/><c:varyColors val="0"/>${series}<c:gapWidth val="60"/>${
      chart.stacked ? '<c:overlap val="100"/>' : ''
    }<c:axId val="10"/><c:axId val="100"/></c:barChart>${axesXml(chart)}`
  }
  const legend = chart.legend
    ? `<c:legend><c:legendPos val="${chart.legend}"/><c:overlay val="0"/>${richText(800, STEEL)}</c:legend>`
    : ''
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<c:date1904 val="0"/><c:lang val="es-AR"/><c:roundedCorners val="0"/>' +
    `<c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1100" b="1"><a:solidFill><a:srgbClr val="${NAVY}"/></a:solidFill><a:latin typeface="${FONT}"/></a:defRPr></a:pPr><a:r><a:rPr lang="es-AR" sz="1100" b="1"><a:solidFill><a:srgbClr val="${NAVY}"/></a:solidFill><a:latin typeface="${FONT}"/></a:rPr><a:t>${esc(
      chart.title,
    )}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` +
    `<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>` +
    `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="${PLATINUM}"/></a:solidFill></a:ln></c:spPr>` +
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr><a:latin typeface="${FONT}"/></a:defRPr></a:pPr><a:endParaRPr lang="es-AR"/></a:p></c:txPr>` +
    '</c:chartSpace>'
  )
}

function drawingXml(charts) {
  const anchors = charts
    .map(
      (chart, i) =>
        `<xdr:oneCellAnchor><xdr:from><xdr:col>${chart.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${chart.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${Math.round(
          chart.width * EMU_PER_CM,
        )}" cy="${Math.round(chart.height * EMU_PER_CM)}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${
          i + 2
        }" name="${esc(chart.title)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${
          i + 1
        }"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`,
    )
    .join('')
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    anchors +
    '</xdr:wsDr>'
  )
}

// ---------------------------------------------------------------------------
// libro

/**
 * @param {ReturnType<import('./eventDashboard.js').buildEventDashboardRows>} data
 * @returns {Uint8Array} el .xlsx
 */
export function buildEventDashboardWorkbook(data) {
  const styles = createStyles()
  const st = {
    head: styles.xf({
      font: { b: true, color: 'FFFFFF' },
      fill: NAVY,
      align: { v: 'center', wrap: true },
    }),
    headFilter: styles.xf({ font: { sz: 9, b: true, color: 'FFFFFF' }, fill: STEEL, align: { v: 'center', wrap: true } }),
    body: styles.xf({ border: { bottom: { style: 'thin', color: PLATINUM } } }),
    filterCol: styles.xf({ font: { sz: 9, color: STEEL }, border: { bottom: { style: 'thin', color: PLATINUM } } }),
  }
  const bodyFmt = new Map()
  const body = (numFmt) => {
    if (!numFmt) return st.body
    if (!bodyFmt.has(numFmt)) {
      bodyFmt.set(numFmt, styles.xf({ numFmt, border: { bottom: { style: 'thin', color: PLATINUM } } }))
    }
    return bodyFmt.get(numFmt)
  }
  const dx = {
    red: styles.dxf({ color: RED, bold: true }),
    amber: styles.dxf({ color: AMBER, bold: true }),
    green: styles.dxf({ color: GREEN, bold: true }),
    blue: styles.dxf({ color: BLUE, bold: true }),
  }

  const board = createSheet(SHEETS.board)
  const tickets = createSheet(SHEETS.tickets)
  const competitors = createSheet(SHEETS.competitors)
  const scans = createSheet(SHEETS.scans)
  const orders = createSheet(SHEETS.orders)
  const calc = createSheet(SHEETS.calc)
  const help = createSheet(SHEETS.help)
  board.selected = true

  const F = FILTER_NAMES

  // -------------------------------------------------------------- datos
  function dataSheet(sheet, rows, columns, filterFormula) {
    const all = [...columns, { header: 'En filtro', width: 9 }]
    all.forEach((col, i) => {
      const letter = columnLetter(i + 1)
      sheet.cols.set(i + 1, col.width ?? 14)
      sheet.set(`${letter}1`, { v: col.header, s: i === columns.length ? st.headFilter : st.head })
    })
    rows.forEach((row, index) => {
      const r = index + 2
      columns.forEach((col, i) => {
        const raw = col.value(row)
        let v = raw
        if (col.date) v = excelSerial(raw)
        sheet.set(`${columnLetter(i + 1)}${r}`, { v, s: body(col.numFmt) })
      })
      sheet.set(`${columnLetter(columns.length + 1)}${r}`, { f: filterFormula(r), v: 1, s: st.filterCol })
    })
    const last = Math.max(rows.length + 1, 2)
    sheet.heights.set(1, 30)
    sheet.freeze = 'B2'
    sheet.autoFilter = `A1:${columnLetter(all.length)}${last}`
    return last
  }

  function statusColors(sheet, col, last, rules) {
    for (const [value, dxf] of rules) {
      sheet.conditional.push({ sqref: `${col}2:${col}${last}`, formula: `$${col}2=${fq(value)}`, dxf })
    }
  }

  const yesNo = (value) => (value ? 'Sí' : 'No')

  // Entradas: A Código B Asistente C Comprador D Tipo E Día F Canal G Estado H Precio
  //           I Compra J Pago K Ingresó L Primer ingreso M Puerta N Escaneos
  //           O Días que ingresó P En filtro
  const nT = dataSheet(
    tickets,
    data.tickets,
    [
      { header: 'Código', width: 13, value: (r) => r.code },
      { header: 'Asistente', width: 26, value: (r) => r.attendee },
      { header: 'Comprador', width: 24, value: (r) => r.buyer },
      { header: 'Tipo de entrada', width: 22, value: (r) => r.type },
      { header: 'Día', width: 22, value: (r) => r.day },
      { header: 'Canal', width: 16, value: (r) => r.channel },
      { header: 'Estado', width: 17, value: (r) => r.status },
      { header: 'Precio (ARS)', width: 12, value: (r) => r.price, numFmt: '"$" #,##0' },
      { header: 'Fecha de compra', width: 12, value: (r) => r.boughtOn, date: true, numFmt: 'dd/mm/yyyy' },
      { header: 'Fecha de pago', width: 12, value: (r) => r.paidOn, date: true, numFmt: 'dd/mm/yyyy' },
      { header: 'Ingresó', width: 9, value: (r) => yesNo(r.entered) },
      { header: 'Primer ingreso', width: 13, value: (r) => r.firstEntryAt, date: true, numFmt: 'dd/mm hh:mm' },
      { header: 'Puerta', width: 16, value: (r) => r.gate },
      { header: 'Escaneos', width: 9, value: (r) => r.scans, numFmt: '0' },
      { header: 'Días que ingresó', width: 30, value: (r) => (r.enteredDays ?? []).join(' / ') },
    ],
    (r) =>
      `(OR(${F.day}="${ALL}",E${r}=${fq(ALL_DAYS)},E${r}=${fq(BOTH_DAYS)},ISNUMBER(SEARCH(${F.day},E${r}))))` +
      `*OR(${F.type}="${ALL}",D${r}=${F.type})*OR(${F.channel}="${ALL}",F${r}=${F.channel})`,
  )
  statusColors(tickets, 'G', nT, [
    ['Cancelada', dx.red],
    ['Pendiente de pago', dx.amber],
    ['Válida', dx.green],
  ])
  statusColors(tickets, 'K', nT, [['Sí', dx.blue]])

  // Competidores: A Atleta B Sexo C División D Modalidad E Cat. peso F Día G Tanda H Estado
  //   I Gimnasio J Provincia K Primer torneo L Peso M Ingresó N Primer ingreso O En filtro
  const nC = dataSheet(
    competitors,
    data.competitors,
    [
      { header: 'Atleta', width: 28, value: (r) => r.name },
      { header: 'Sexo', width: 11, value: (r) => r.sex },
      { header: 'División', width: 12, value: (r) => r.division },
      { header: 'Modalidad', width: 15, value: (r) => r.modality },
      { header: 'Categoría de peso', width: 11, value: (r) => r.weightClass },
      { header: 'Día', width: 18, value: (r) => r.day },
      { header: 'Tanda', width: 12, value: (r) => r.session },
      { header: 'Estado', width: 16, value: (r) => r.status },
      { header: 'Gimnasio', width: 18, value: (r) => r.gym },
      { header: 'Provincia', width: 15, value: (r) => r.province },
      { header: 'Primer torneo', width: 9, value: (r) => yesNo(r.firstMeet) },
      { header: 'Peso en balanza (kg)', width: 10, value: (r) => r.bodyweight, numFmt: '0.0' },
      { header: 'Ingresó', width: 9, value: (r) => yesNo(r.entered) },
      { header: 'Primer ingreso', width: 13, value: (r) => r.firstEntryAt, date: true, numFmt: 'dd/mm hh:mm' },
    ],
    (r) =>
      `OR(${F.day}="${ALL}",F${r}=${F.day})*OR(${F.sex}="${ALL}",B${r}=${F.sex})*OR(${F.division}="${ALL}",C${r}=${F.division})`,
  )
  statusColors(competitors, 'H', nC, [
    ['Cancelada', dx.red],
    ['Pendiente de pago', dx.amber],
    ['Observada', dx.amber],
    ['Confirmada', dx.green],
  ])
  statusColors(competitors, 'M', nC, [['Sí', dx.blue]])

  // Ingresos: A Fecha B Día C Hora D Franja E Tipo F Entrada G Puerta H Operador I En filtro
  const nS = dataSheet(
    scans,
    data.scans,
    [
      { header: 'Fecha', width: 12, value: (r) => r.date, date: true, numFmt: 'dd/mm/yyyy' },
      { header: 'Día', width: 18, value: (r) => r.day },
      { header: 'Hora', width: 8, value: (r) => r.time },
      { header: 'Franja (hora)', width: 9, value: (r) => r.hour, numFmt: '0' },
      { header: 'Tipo', width: 12, value: (r) => r.kind },
      { header: 'Entrada', width: 22, value: (r) => r.ticketType },
      { header: 'Puerta', width: 18, value: (r) => r.gate },
      { header: 'Operador', width: 18, value: (r) => r.operator },
    ],
    (r) => `OR(${F.day}="${ALL}",B${r}=${F.day})*OR(${F.type}="${ALL}",F${r}=${F.type})`,
  )

  // Órdenes: A Referencia B Comprador C Compra D Pago E Canal F Estado G Entradas H Monto I Moneda J En filtro
  const nO = dataSheet(
    orders,
    data.orders,
    [
      { header: 'Referencia', width: 18, value: (r) => r.reference },
      { header: 'Comprador', width: 26, value: (r) => r.buyer },
      { header: 'Fecha de compra', width: 12, value: (r) => r.boughtOn, date: true, numFmt: 'dd/mm/yyyy' },
      { header: 'Fecha de pago', width: 12, value: (r) => r.paidOn, date: true, numFmt: 'dd/mm/yyyy' },
      { header: 'Canal', width: 16, value: (r) => r.channel },
      { header: 'Estado', width: 17, value: (r) => r.status },
      { header: 'Entradas', width: 9, value: (r) => r.tickets, numFmt: '0' },
      { header: 'Monto', width: 12, value: (r) => r.amount, numFmt: '#,##0' },
      { header: 'Moneda', width: 8, value: (r) => r.currency },
    ],
    (r) => `OR(${F.channel}="${ALL}",E${r}=${F.channel})*1`,
  )
  statusColors(orders, 'F', nO, [
    ['Cancelada', dx.red],
    ['Rechazada', dx.red],
    ['Reembolsada', dx.red],
    ['A validar', dx.amber],
    ['Pendiente de pago', dx.amber],
    ['Pagada', dx.green],
  ])

  const range = (sheet, last) => (col) => `${quoteSheet(sheet.name)}!$${col}$2:$${col}$${last}`
  const T = range(tickets, nT)
  const C = range(competitors, nC)
  const S = range(scans, nS)
  const O = range(orders, nO)

  // -------------------------------------------------------------- listas y cálculos
  calc.tabColor = TITANIUM
  calc.cols.set(1, 26)
  for (let i = 2; i <= 8; i += 1) calc.cols.set(i, 14)
  const calcNote = styles.xf({ font: { sz: 9, i: true, color: STEEL } })
  const calcTitle = styles.xf({ font: { sz: 11, b: true, color: NAVY } })
  const calcHead = styles.xf({ font: { sz: 9, b: true, color: NAVY }, fill: PLATINUM })
  const calcInt = styles.xf({ numFmt: '#,##0' })
  const calcMoney = styles.xf({ numFmt: '"$" #,##0' })
  const calcDate = styles.xf({ numFmt: 'dd/mm' })
  calc.set('A1', { v: 'Cálculos del tablero. No editar: todo sale de las hojas de datos y de los filtros.', s: calcNote })

  const lists = {
    day: data.days.length
      ? data.days
      : uniq([...data.competitors.map((r) => r.day), ...data.scans.map((r) => r.day)].filter((d) => d !== 'Sin día')),
    type: uniq(data.tickets.map((r) => r.type)),
    channel: uniq([...data.tickets.map((r) => r.channel), ...data.orders.map((r) => r.channel)]),
    sex: uniq(data.competitors.map((r) => r.sex)),
    division: uniq(data.competitors.map((r) => r.division), divisionCompare),
  }
  const listRef = {}
  Object.entries(lists).forEach(([key, values], i) => {
    const col = columnLetter(10 + i)
    calc.cols.set(10 + i, 20)
    calc.set(`${col}3`, { v: `Lista: ${{ day: 'Día', type: 'Tipo de entrada', channel: 'Canal', sex: 'Sexo', division: 'División' }[key]}`, s: calcHead })
    const all = [ALL, ...values]
    all.forEach((value, j) => calc.set(`${col}${4 + j}`, { v: value }))
    listRef[key] = `${quoteSheet(calc.name)}!$${col}$4:$${col}$${3 + all.length}`
  })

  let row = 3
  /**
   * Una tabla de Cálculos. columns: [{ header, formula(r, label), value(label), style }]
   * Devuelve { head, first, last, labels, values: [[...por columna]] }.
   */
  function block(title, labelHeader, labels, columns, { labelStyle, labelValue } = {}) {
    calc.set(`A${row}`, { v: title, s: calcTitle })
    row += 1
    const head = row
    calc.set(`A${row}`, { v: labelHeader, s: calcHead })
    columns.forEach((col, i) => calc.set(`${columnLetter(i + 2)}${row}`, { v: col.header, s: calcHead }))
    const values = columns.map(() => [])
    const shown = labels.length ? labels : [null]
    shown.forEach((label, index) => {
      row += 1
      if (label == null) {
        calc.set(`A${row}`, { v: 'Sin datos' })
        columns.forEach((_, i) => {
          calc.set(`${columnLetter(i + 2)}${row}`, { v: 0 })
          values[i].push(0)
        })
        return
      }
      calc.set(`A${row}`, { v: labelValue ? labelValue(label) : label, s: labelStyle })
      columns.forEach((col, i) => {
        const v = col.value(label, values)
        values[i].push(v)
        calc.set(`${columnLetter(i + 2)}${row}`, { f: col.formula(row, label, index), v, s: col.style ?? calcInt })
      })
    })
    const first = head + 1
    const last = row
    row += 2
    return { head, first, last, labels: shown.map((l) => (l == null ? 'Sin datos' : l)), values }
  }

  const valid = (r) => r.status === 'Válida'
  const confirmed = (r) => r.status === 'Confirmada'

  // 1) Venta acumulada por fecha de compra
  const boughtDates = data.tickets.map((r) => r.boughtOn).filter(Boolean).sort()
  const dates = []
  if (boughtDates.length) {
    const start = excelSerial(boughtDates[0])
    const end = excelSerial(boughtDates[boughtDates.length - 1])
    for (let s = start; s <= end; s += 1) dates.push(s)
  }
  const perDate = new Map()
  for (const r of data.tickets) {
    if (!valid(r) || !r.boughtOn) continue
    const s = excelSerial(r.boughtOn)
    perDate.set(s, (perDate.get(s) ?? 0) + 1)
  }
  let running = 0
  const sales = block(
    'Entradas válidas por fecha de compra',
    'Fecha',
    dates,
    [
      {
        header: 'Del día',
        formula: (r) => `COUNTIFS(${T('I')},A${r},${T('G')},"Válida",${T('P')},1)`,
        value: (d) => perDate.get(d) ?? 0,
      },
      {
        header: 'Acumulado',
        formula: (r, _date, index) => (index === 0 ? `B${r}` : `C${r - 1}+B${r}`),
        value: (d) => {
          running += perDate.get(d) ?? 0
          return running
        },
      },
    ],
    { labelStyle: calcDate },
  )

  // 2) Entradas por tipo y estado
  const ticketStates = ['Válida', 'Pendiente de pago', 'Cancelada']
  const byType = block(
    'Entradas por tipo y estado',
    'Tipo',
    lists.type,
    ticketStates.map((status) => ({
      header: status,
      formula: (r) => `COUNTIFS(${T('D')},A${r},${T('G')},${fq(status)},${T('P')},1)`,
      value: (type) => countIf(data.tickets, (t) => t.type === type && t.status === status),
    })),
  )

  // 3) Canal de pago
  const byChannel = block('Canal de pago (entradas válidas)', 'Canal', lists.channel, [
    {
      header: 'Entradas',
      formula: (r) => `COUNTIFS(${T('F')},A${r},${T('G')},"Válida",${T('P')},1)`,
      value: (channel) => countIf(data.tickets, (t) => t.channel === channel && valid(t)),
    },
    {
      header: 'Recaudado (ARS)',
      style: calcMoney,
      formula: (r) => `SUMIFS(${T('H')},${T('F')},A${r},${T('G')},"Válida",${T('P')},1)`,
      value: (channel) => sumIf(data.tickets, (t) => t.channel === channel && valid(t), (t) => t.price),
    },
  ])

  // 4) Ingresos por hora
  const hoursSeen = data.scans.map((r) => r.hour).filter((h) => Number.isInteger(h))
  const hours = []
  const fromHour = hoursSeen.length ? Math.min(...hoursSeen) : 8
  const toHour = hoursSeen.length ? Math.max(...hoursSeen) : 20
  for (let h = fromHour; h <= toHour; h += 1) hours.push(h)
  const kinds = uniq(data.scans.map((r) => r.kind))
  const scanKinds = kinds.length ? kinds : ['Público']
  const byHour = block(
    'Ingresos a la puerta por hora',
    'Franja',
    hours,
    [
      ...scanKinds.map((kind) => ({
        header: kind,
        formula: (r) => `COUNTIFS(${S('D')},VALUE(LEFT(A${r},2)),${S('E')},${fq(kind)},${S('I')},1)`,
        value: (h) => countIf(data.scans, (s) => s.hour === h && s.kind === kind),
      })),
      {
        header: 'Total',
        formula: (r) => `SUM(B${r}:${columnLetter(1 + scanKinds.length)}${r})`,
        value: (h) => countIf(data.scans, (s) => s.hour === h),
      },
    ],
    { labelValue: (h) => `${String(h).padStart(2, '0')}:00` },
  )
  const hourTotalCol = columnLetter(2 + scanKinds.length)

  // 5) Competidores por tanda
  const sessions = uniq(data.competitors.filter(confirmed).map((r) => r.session))
  const bySession = block('Competidores confirmados por tanda', 'Tanda', sessions, [
    {
      header: 'Confirmados',
      formula: (r) => `COUNTIFS(${C('G')},A${r},${C('H')},"Confirmada",${C('O')},1)`,
      value: (s) => countIf(data.competitors, (c) => c.session === s && confirmed(c)),
    },
    {
      header: 'Acreditados',
      formula: (r) => `COUNTIFS(${C('G')},A${r},${C('H')},"Confirmada",${C('M')},"Sí",${C('O')},1)`,
      value: (s) => countIf(data.competitors, (c) => c.session === s && confirmed(c) && c.entered),
    },
  ])

  // 6) Competidores por división y sexo
  const sexes = lists.sex.length ? lists.sex : ['Sin dato']
  const byDivision = block(
    'Competidores confirmados por división',
    'División',
    lists.division,
    sexes.map((sex) => ({
      header: sex,
      formula: (r) => `COUNTIFS(${C('C')},A${r},${C('B')},${fq(sex)},${C('H')},"Confirmada",${C('O')},1)`,
      value: (division) => countIf(data.competitors, (c) => c.division === division && c.sex === sex && confirmed(c)),
    })),
  )

  // 7) Acreditación por día
  const competitorDays = lists.day.filter((d) => data.competitors.some((c) => c.day === d))
  const byDay = block('Acreditación de competidores por día', 'Día', competitorDays.length ? competitorDays : lists.day, [
    {
      header: 'Acreditados',
      formula: (r) => `COUNTIFS(${C('F')},A${r},${C('H')},"Confirmada",${C('M')},"Sí",${C('O')},1)`,
      value: (d) => countIf(data.competitors, (c) => c.day === d && confirmed(c) && c.entered),
    },
    {
      header: 'Por acreditar',
      formula: (r) => `COUNTIFS(${C('F')},A${r},${C('H')},"Confirmada",${C('M')},"No",${C('O')},1)`,
      value: (d) => countIf(data.competitors, (c) => c.day === d && confirmed(c) && !c.entered),
    },
  ])

  // 8) Ingresos por puerta
  const gates = uniq(data.scans.map((r) => r.gate))
  const byGate = block('Ingresos por puerta', 'Puerta', gates, [
    {
      header: 'Ingresos',
      formula: (r) => `COUNTIFS(${S('G')},A${r},${S('I')},1)`,
      value: (g) => countIf(data.scans, (s) => s.gate === g),
    },
  ])

  // 9) Órdenes por estado (solo filtro de canal; montos en ARS)
  block('Órdenes por estado (solo filtro de canal)', 'Estado', ['Pagada', 'A validar', 'Pendiente de pago', 'Rechazada', 'Cancelada', 'Reembolsada'], [
    {
      header: 'Órdenes',
      formula: (r) => `COUNTIFS(${O('F')},A${r},${O('J')},1)`,
      value: (s) => countIf(data.orders, (o) => o.status === s),
    },
    {
      header: 'Monto (ARS)',
      style: calcMoney,
      formula: (r) => `SUMIFS(${O('H')},${O('F')},A${r},${O('I')},"ARS",${O('J')},1)`,
      value: (s) => sumIf(data.orders, (o) => o.status === s && o.currency === 'ARS', (o) => o.amount),
    },
  ])

  // -------------------------------------------------------------- Tablero
  board.showGrid = false
  board.tabColor = BLUE
  board.landscape = true
  board.cols.set(1, 2.5)
  for (let i = 2; i <= 17; i += 1) board.cols.set(i, 11.5)
  const ev = data.event
  board.heights.set(1, 34)
  board.set('B1', { v: `${ev.title} · Tablero`, s: styles.xf({ font: { sz: 20, b: true, color: NAVY } }) })
  board.set('B2', {
    v: `Datos al ${ev.cutoffLabel} (hora argentina) · Fuente: plataforma PLU. Para tener datos nuevos, volvé a descargarlo desde el panel.`,
    s: styles.xf({ font: { sz: 9, color: STEEL } }),
  })
  board.set('B4', { v: 'FILTROS', s: styles.xf({ font: { sz: 9, b: true, color: STEEL } }) })
  board.set('D4', { v: 'Elegí en las celdas celestes. «Todos» = sin filtro.', s: styles.xf({ font: { sz: 9, i: true, color: STEEL } }) })

  const filterLabel = styles.xf({ font: { b: true, color: NAVY } })
  const side = { style: 'medium', color: SKY }
  const filterLeft = styles.xf({
    font: { sz: 11, b: true, color: BLUE },
    fill: FILTER_FILL,
    border: { top: side, bottom: side, left: side },
    align: { h: 'left', v: 'center', indent: 1 },
  })
  const filterRight = styles.xf({ fill: FILTER_FILL, border: { top: side, bottom: side, right: side } })
  const filterScope = styles.xf({ font: { sz: 8, i: true, color: STEEL } })
  const filters = [
    ['day', 'Día', 'entradas · competidores · ingresos'],
    ['type', 'Tipo de entrada', 'entradas · ingresos'],
    ['channel', 'Canal', 'entradas · órdenes'],
    ['sex', 'Sexo', 'competidores'],
    ['division', 'División', 'competidores'],
  ]
  const definedNames = []
  filters.forEach(([key, label, scope], k) => {
    const c0 = 2 + k * 3
    const a = columnLetter(c0)
    const b = columnLetter(c0 + 1)
    board.merges.push(`${a}5:${b}5`, `${a}6:${b}6`, `${a}7:${columnLetter(c0 + 2)}7`)
    board.set(`${a}5`, { v: label, s: filterLabel })
    board.set(`${a}6`, { v: ALL, s: filterLeft })
    board.set(`${b}6`, { s: filterRight })
    board.set(`${a}7`, { v: `aplica a ${scope}`, s: filterScope })
    board.validations.push({ sqref: `${a}6`, formula: listRef[key] })
    definedNames.push([FILTER_NAMES[key], `${quoteSheet(board.name)}!$${a}$6`])
  })
  board.heights.set(6, 24)

  // Indicadores (fila 9: rótulo, 10: valor, 11: aclaración)
  const validCount = countIf(data.tickets, valid)
  const enteredCount = countIf(data.tickets, (t) => valid(t) && t.entered)
  const confirmedCount = countIf(data.competitors, confirmed)
  const accreditedCount = countIf(data.competitors, (c) => confirmed(c) && c.entered)
  const hourTotals = byHour.values[byHour.values.length - 1]
  const peak = Math.max(0, ...hourTotals)
  const peakHour = byHour.labels[hourTotals.indexOf(peak)]
  const peakLabel = peak > 0 ? `${String(peakHour).padStart(2, '0')}:00` : '—'
  const hourTotalRange = `${quoteSheet(calc.name)}!$${hourTotalCol}$${byHour.first}:$${hourTotalCol}$${byHour.last}`
  const hourLabelRange = `${quoteSheet(calc.name)}!$A$${byHour.first}:$A$${byHour.last}`
  const kpis = [
    {
      label: 'Entradas válidas',
      f: `COUNTIFS(${T('G')},"Válida",${T('P')},1)`,
      v: validCount,
      fmt: '#,##0',
      sub: [`"de "&TEXT(COUNTIFS(${T('P')},1),"#,##0")&" emitidas"`, `de ${thousands.format(data.tickets.length)} emitidas`],
    },
    {
      label: 'Recaudado',
      f: `SUMIFS(${T('H')},${T('G')},"Válida",${T('P')},1)`,
      v: sumIf(data.tickets, valid, (t) => t.price),
      fmt: '"$" #,##0',
      sub: [null, 'suma de entradas válidas (ARS)'],
    },
    {
      label: 'Pendientes de pago',
      f: `COUNTIFS(${T('G')},"Pendiente de pago",${T('P')},1)`,
      v: countIf(data.tickets, (t) => t.status === 'Pendiente de pago'),
      fmt: '#,##0',
      accent: RED,
      sub: [
        `"+ "&COUNTIFS(${T('G')},"Cancelada",${T('P')},1)&" canceladas"`,
        `+ ${countIf(data.tickets, (t) => t.status === 'Cancelada')} canceladas`,
      ],
    },
    {
      label: 'Público que ingresó',
      // Con un día elegido, cuenta a quien ingresó ESE día (un abono de 2 días
      // que vino solo el sábado no suma al domingo).
      f: `IF(${F.day}="${ALL}",COUNTIFS(${T('G')},"Válida",${T('K')},"Sí",${T('P')},1),COUNTIFS(${T('G')},"Válida",${T('O')},"*"&${F.day}&"*",${T('P')},1))`,
      v: enteredCount,
      fmt: '#,##0',
      sub: [`IFERROR(TEXT(H10/B10,"0%"),"0%")&" de las válidas"`, `${pct(enteredCount, validCount)} de las válidas`],
    },
    {
      label: 'Competidores confirmados',
      f: `COUNTIFS(${C('H')},"Confirmada",${C('O')},1)`,
      v: confirmedCount,
      fmt: '#,##0',
      sub: [
        `"+ "&COUNTIFS(${C('H')},"<>Confirmada",${C('H')},"<>Cancelada",${C('O')},1)&" sin confirmar"`,
        `+ ${countIf(data.competitors, (c) => c.status !== 'Confirmada' && c.status !== 'Cancelada')} sin confirmar`,
      ],
    },
    {
      label: 'Competidores acreditados',
      f: `COUNTIFS(${C('H')},"Confirmada",${C('M')},"Sí",${C('O')},1)`,
      v: accreditedCount,
      fmt: '#,##0',
      sub: [`IFERROR(TEXT(L10/J10,"0%"),"0%")&" de los confirmados"`, `${pct(accreditedCount, confirmedCount)} de los confirmados`],
    },
    {
      label: 'Escaneos en puerta',
      f: `COUNTIFS(${S('I')},1)`,
      v: data.scans.length,
      fmt: '#,##0',
      sub: [null, 'ingresos registrados'],
    },
    {
      label: 'Hora pico',
      f: `IF(MAX(${hourTotalRange})=0,"—",INDEX(${hourLabelRange},MATCH(MAX(${hourTotalRange}),${hourTotalRange},0)))`,
      v: peakLabel,
      fmt: '@',
      sub: [
        `IF(MAX(${hourTotalRange})=0,"sin ingresos",MAX(${hourTotalRange})&" ingresos en esa hora")`,
        peak > 0 ? `${peak} ingresos en esa hora` : 'sin ingresos',
      ],
    },
  ]
  const tileSub = styles.xf({ font: { sz: 8, color: STEEL }, fill: ICE, align: { v: 'top', wrap: true, indent: 1 } })
  const tileFill = styles.xf({ fill: ICE })
  kpis.forEach((kpi, k) => {
    const c0 = 2 + k * 2
    const a = columnLetter(c0)
    const b = columnLetter(c0 + 1)
    const top = { top: { style: 'thick', color: kpi.accent ?? BLUE } }
    for (const r of [9, 10, 11]) board.merges.push(`${a}${r}:${b}${r}`)
    board.set(`${a}9`, { v: kpi.label, s: styles.xf({ font: { sz: 9, b: true, color: STEEL }, fill: ICE, border: top, align: { v: 'bottom', wrap: true, indent: 1 } }) })
    board.set(`${b}9`, { s: styles.xf({ fill: ICE, border: top }) })
    board.set(`${a}10`, {
      f: kpi.f,
      v: kpi.v,
      s: styles.xf({ font: { sz: 18, b: true, color: NAVY }, fill: ICE, numFmt: kpi.fmt, align: { h: 'left', v: 'center', indent: 1 } }),
    })
    board.set(`${b}10`, { s: tileFill })
    const [subFormula, subValue] = kpi.sub
    board.set(`${a}11`, subFormula ? { f: subFormula, v: subValue, s: tileSub } : { v: subValue, s: tileSub })
    board.set(`${b}11`, { s: tileFill })
  })
  board.heights.set(9, 28)
  board.heights.set(10, 30)
  board.heights.set(11, 26)
  board.set('B12', { v: 'GRÁFICOS · responden a los filtros', s: styles.xf({ font: { sz: 9, b: true, color: STEEL } }) })

  // Gráficos
  const calcRef = (col, a, b) => `${quoteSheet(calc.name)}!$${col}$${a}${b ? `:$${col}$${b}` : ''}`
  function seriesFor(tbl, count, colors) {
    return Array.from({ length: count }, (_, i) => {
      const col = columnLetter(i + 2)
      return {
        name: String(calc.rows.get(tbl.head)?.get(col)?.v ?? ''),
        nameRef: calcRef(col, tbl.head),
        valRef: calcRef(col, tbl.first, tbl.last),
        values: tbl.values[i],
        color: colors[i % colors.length],
      }
    })
  }
  function catsFor(tbl, valueOf = (l) => l) {
    return { catRef: calcRef('A', tbl.first, tbl.last), cats: tbl.labels.map(valueOf) }
  }

  const charts = [
    {
      kind: 'line',
      title: 'Venta de entradas: acumulado por fecha de compra',
      ...catsFor(sales),
      catNumeric: dates.length > 0,
      catFormat: 'dd/mm',
      cats: dates.length ? dates : ['Sin datos'],
      tickSkip: Math.max(1, Math.round(dates.length / 10)),
      series: [seriesFor(sales, 2, [BLUE])[1]],
    },
    {
      kind: 'bar',
      horizontal: true,
      stacked: true,
      title: 'Entradas por tipo y estado',
      ...catsFor(byType),
      series: seriesFor(byType, 3, [BLUE, WARN, DANGER]),
      legend: 'b',
    },
    {
      kind: 'pie',
      title: 'Entradas válidas por canal de pago',
      ...catsFor(byChannel),
      colors: [BLUE, SKY, NAVY, TITANIUM, '489FD8', STEEL, '99D2F2'],
      series: seriesFor(byChannel, 1, [BLUE]),
      legend: 'r',
    },
    {
      kind: 'bar',
      stacked: true,
      title: 'Ingresos a la puerta por hora',
      ...catsFor(byHour, (h) => `${String(h).padStart(2, '0')}:00`),
      series: seriesFor(byHour, scanKinds.length, [NAVY, SKY, BLUE, TITANIUM]),
      legend: 'b',
    },
    {
      kind: 'bar',
      title: 'Competidores por tanda: confirmados y acreditados',
      ...catsFor(bySession),
      series: seriesFor(bySession, 2, [TITANIUM, BLUE]),
      legend: 'b',
    },
    {
      kind: 'bar',
      stacked: true,
      title: 'Competidores confirmados por división',
      ...catsFor(byDivision),
      series: seriesFor(byDivision, sexes.length, [SKY, BLUE, NAVY]),
      legend: 'b',
    },
    {
      kind: 'bar',
      horizontal: true,
      stacked: true,
      title: 'Acreditación de competidores por día',
      ...catsFor(byDay),
      series: seriesFor(byDay, 2, [BLUE, PLATINUM]),
      legend: 'b',
    },
    {
      kind: 'bar',
      horizontal: true,
      title: 'Ingresos por puerta',
      ...catsFor(byGate),
      series: seriesFor(byGate, 1, [BLUE]),
      valueLabels: true,
    },
  ]
  charts.forEach((chart, k) => {
    chart.col = k % 2 === 0 ? 1 : 9
    chart.row = 12 + Math.floor(k / 2) * 18
    chart.width = 17.6
    chart.height = 8.4
  })
  board.charts = charts

  // -------------------------------------------------------------- Cómo usar
  help.showGrid = false
  help.cols.set(1, 2.5)
  help.cols.set(2, 110)
  const helpTitle = styles.xf({ font: { sz: 16, b: true, color: NAVY } })
  const helpHead = styles.xf({ font: { sz: 11, b: true, color: BLUE } })
  const helpText = styles.xf({ align: { v: 'top', wrap: true } })
  const lines = [
    ['title', 'Cómo usar este archivo'],
    ['h', 'Filtros'],
    ['', 'En «Tablero», elegí Día, Tipo de entrada, Canal, Sexo o División en las celdas celestes. Indicadores y gráficos se recalculan solos. «Todos» quita el filtro.'],
    ['', 'Cada filtro dice debajo a qué datos se aplica. Por ejemplo, Sexo y División solo cambian los números de competidores.'],
    ['', 'En Entradas, Competidores, Ingresos y Órdenes cada encabezado tiene la flecha de filtro para buscar u ordenar personas puntuales. Esos filtros no cambian el tablero.'],
    ['', 'La última columna de cada hoja, «En filtro», vale 1 si la fila entra en los filtros del tablero. No la borres.'],
    ['h', 'Google Drive'],
    ['', 'Subí el archivo a Drive y abrilo con Hojas de cálculo de Google. Para trabajarlo de lleno, Archivo → Guardar como Hojas de cálculo de Google: desplegables, fórmulas y gráficos siguen funcionando.'],
    ['', 'Sin conexión también se abre en Excel: son fórmulas comunes (CONTAR.SI.CONJUNTO, SUMAR.SI.CONJUNTO), sin macros.'],
    ['h', 'Qué cuenta cada cosa'],
    ['', 'Entradas: una fila por persona. Un juego de 2 QR cuenta una vez. «Válida» = pagada; «Pendiente de pago» = todavía no se acreditó el pago; «Cancelada» = anulada.'],
    ['', 'Recaudado: suma del precio de las entradas válidas (las cortesías van en $0). Lo cobrado orden por orden está en la hoja Órdenes, columna Monto, en la moneda de la columna Moneda.'],
    ['', 'Día de las entradas: «Ambos días» o «Todos los días» = el tipo de entrada vale para todo el evento. Una entrada de 1 día que todavía no eligió día también aparece así. Al filtrar un día se ven las de ese día y las que valen todo el evento.'],
    ['', 'Ingresó / Primer ingreso: primer escaneo aceptado en la puerta. Escaneos: cuántas veces pasó. Días que ingresó: en qué jornadas pasó. Con un día elegido, «Público que ingresó» cuenta solo a quien entró ese día.'],
    ['', 'Ingresos: un escaneo aceptado por fila, en hora argentina. Si un puesto escaneó sin señal, cuenta la hora en que sincronizó. Los escaneos anteriores al primer día del torneo son pruebas de la puerta y no se cuentan, y tampoco el acceso a la zona de calor (no es un ingreso al evento).'],
    ['', 'Competidores: «Confirmada» = inscripción habilitada. Acreditado = tiene al menos un ingreso. Modalidad = Raw, Raw With Wraps, etc. Categoría de peso = la oficial del pesaje si ya está cargada; si no, la declarada (vacía si no hay ninguna).'],
    ['h', 'Datos'],
    ['', `Evento: ${ev.title}${ev.slug ? ` (${ev.slug})` : ''}. Foto de los datos: ${ev.cutoffLabel}. El archivo no se actualiza solo: para tener datos nuevos, descargalo de nuevo desde el panel (Eventos → evento → Resumen → Tablero en Excel).`],
    ['', 'Por privacidad no incluye DNI, mails ni teléfonos. Compartilo solo con el equipo del evento.'],
  ]
  let hr = 2
  for (const [kind, value] of lines) {
    if (kind === 'h') hr += 1
    help.set(`B${hr}`, { v: value, s: kind === 'title' ? helpTitle : kind === 'h' ? helpHead : helpText })
    if (!kind) help.heights.set(hr, value.length > 120 ? 30 : 16)
    hr += kind === 'title' ? 2 : 1
  }

  tickets.tabColor = SKY
  competitors.tabColor = SKY
  scans.tabColor = SKY
  orders.tabColor = SKY

  // -------------------------------------------------------------- empaquetado
  const sheets = [board, tickets, competitors, scans, orders, calc, help]
  const strings = []
  const stringIndex = new Map()
  const sst = (value) => {
    if (!stringIndex.has(value)) {
      stringIndex.set(value, strings.length)
      strings.push(value)
    }
    return stringIndex.get(value)
  }
  const files = {}
  sheets.forEach((sheet, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sheet, sst)
  })
  files['xl/worksheets/_rels/sheet1.xml.rels'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>'
  files['xl/drawings/drawing1.xml'] = drawingXml(charts)
  files['xl/drawings/_rels/drawing1.xml.rels'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    charts
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${i + 1}.xml"/>`,
      )
      .join('') +
    '</Relationships>'
  charts.forEach((chart, i) => {
    files[`xl/charts/chart${i + 1}.xml`] = chartXml(chart)
  })
  files['xl/sharedStrings.xml'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">` +
    strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('') +
    '</sst>'
  files['xl/styles.xml'] = styles.xml()
  files['xl/workbook.xml'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<bookViews><workbookView activeTab="0"/></bookViews>' +
    `<sheets>${sheets
      .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets>` +
    `<definedNames>${[
      ...definedNames.map(([name, ref]) => `<definedName name="${name}">${esc(ref)}</definedName>`),
      ...[
        [tickets, nT, 15],
        [competitors, nC, 15],
        [scans, nS, 9],
        [orders, nO, 10],
      ].map(
        ([sheet, last, cols], i) =>
          `<definedName name="_xlnm._FilterDatabase" localSheetId="${i + 1}" hidden="1">${esc(
            `${quoteSheet(sheet.name)}!$A$1:$${columnLetter(cols)}$${last}`,
          )}</definedName>`,
      ),
    ].join('')}</definedNames>` +
    '<calcPr calcId="191029" fullCalcOnLoad="1"/>' +
    '</workbook>'
  files['xl/_rels/workbook.xml.rels'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join('') +
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    '</Relationships>'
  files['_rels/.rels'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>'
  files['docProps/core.xml'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${esc(`${ev.title} · Tablero`)}</dc:title><dc:creator>PLU Argentina</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${esc(ev.cutoff)}</dcterms:created></cp:coreProperties>`
  files['docProps/app.xml'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>PLU Argentina</Application></Properties>'
  files['[Content_Types].xml'] =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join('') +
    '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' +
    charts
      .map(
        (_, i) =>
          `<Override PartName="/xl/charts/chart${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
      )
      .join('') +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    '</Types>'

  // Orden de las partes: [Content_Types].xml primero, como lo escribe Excel.
  const ordered = { '[Content_Types].xml': files['[Content_Types].xml'] }
  for (const [path, xml] of Object.entries(files)) if (path !== '[Content_Types].xml') ordered[path] = xml
  const zipped = {}
  for (const [path, xml] of Object.entries(ordered)) zipped[path] = strToU8(xml)
  return zipSync(zipped, { level: 6, mtime: new Date(ev.cutoff || Date.now()) })
}

export function eventDashboardFileName(event, now = new Date()) {
  const stamp = now.toISOString().slice(0, 10)
  return `tablero-${event?.slug || 'evento'}-${stamp}.xlsx`
}
