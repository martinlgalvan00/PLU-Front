/**
 * peoplePdf.js — PLU ARG
 *
 * PDF del exportador a medida. Se acomoda a los datos elegidos: tabla vertical,
 * tabla horizontal o, si no entran en el ancho, una ficha por persona.
 * Uso interno: puede llevar DNI, mail y teléfono.
 */
import { jsPDF } from 'jspdf'
import { BRAND, COLOR, formatTimestamp } from './affiliatesPdf.js'
import { MEMBERSHIP_SHIRT_SIZES } from './membershipShirt.js'
import { withPdfSafeText } from './pdfSafeText.js'
import {
  describePeopleGroups,
  formatPeopleValue,
  PEOPLE_NAME_FIELD,
  PEOPLE_ORDER_WIDTH,
  peopleField,
  peopleFieldLabel,
  preparePeopleRows,
  resolvePeopleColumns,
  resolvePeopleLayout,
} from './peopleExport.js'

const MARGIN = 12
const FOOTER = 15
const CELL_PAD = 1.6
const LINE_HEIGHT = 3.5
const FONT_SIZE = 7.8
const MIN_FONT_SIZE = 6
const MAX_LINES = 6
const BAND_HEIGHT = 6.4
const CARD_COLUMNS = 4
const CARD_GAP = 4

const COPY = Object.freeze({
  es: {
    title: 'Listado de personas',
    updated: 'Datos al',
    people: 'Personas',
    members: 'Afiliados vigentes',
    sizes: 'Remeras por talle',
    noGroup: 'Sin dato',
    continued: '(cont.)',
    footer: 'Powerlifting United Argentina · Uso interno, contiene datos personales',
    pageOf: (page, total) => `Página ${page} de ${total}`,
  },
  en: {
    title: 'People list',
    updated: 'Data as of',
    people: 'People',
    members: 'Current members',
    sizes: 'T-shirts by size',
    noGroup: 'No data',
    continued: '(cont.)',
    footer: 'Powerlifting United Argentina · Internal use, contains personal data',
    pageOf: (page, total) => `Page ${page} of ${total}`,
  },
})

/** Cuántas remeras de cada talle hay en el listado, con las que faltan al final. */
export function countShirtSizes(rows, locale = 'es') {
  const counts = new Map()
  for (const row of rows) {
    for (const item of [row.shirtSize ?? []].flat()) {
      const size = typeof item === 'object' ? item.value : item
      counts.set(size, (counts.get(size) ?? 0) + 1)
    }
  }
  return [...MEMBERSHIP_SHIRT_SIZES, 'missing']
    .filter((size) => counts.has(size))
    .map((size) => ({
      size: formatPeopleValue('shirtSize', size, locale),
      count: counts.get(size),
    }))
}

export function buildPeoplePdf(
  dataset,
  {
    fields,
    groupBy = null,
    selection,
    title = '',
    locale = 'es',
    logoDataUrl = null,
    compress = true,
  },
) {
  const lang = locale === 'en' ? 'en' : 'es'
  const copy = COPY[lang]
  const heading = title.trim() || copy.title
  const layout = resolvePeopleLayout(fields)
  const rows = preparePeopleRows(dataset.rows, { fields, groupBy, locale: lang })
  const groupTotals = new Map()
  for (const row of rows) groupTotals.set(row.group, (groupTotals.get(row.group) ?? 0) + 1)
  const eventTitles = Object.fromEntries(
    dataset.summary.events.map((event) => [event.slug, event.title]),
  )

  const pdf = withPdfSafeText(
    new jsPDF({ orientation: layout.orientation, unit: 'mm', format: 'a4', compress }),
  )
  pdf.setProperties({ title: heading, subject: `${BRAND} - ${heading}`, creator: BRAND })
  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  const usable = pageWidth - MARGIN * 2
  const right = pageWidth - MARGIN
  const bottom = pageHeight - FOOTER
  const updated = `${copy.updated} ${formatTimestamp(dataset.generatedAt, lang)}`
  const columns = layout.kind === 'table' ? resolvePeopleColumns(fields, usable) : []

  const type = (size, color, style = 'normal') =>
    pdf.setFont('helvetica', style).setFontSize(size).setTextColor(color)

  /** Un mail o un código no se cortan al medio: se achican hasta entrar en un renglón. */
  function fit(text, width) {
    let size = FONT_SIZE
    pdf.setFontSize(size)
    if (!text.includes(' ')) {
      const needed = (size * width) / Math.max(pdf.getTextWidth(text), width)
      size = Math.max(MIN_FONT_SIZE, Math.floor(needed * 20) / 20)
      pdf.setFontSize(size)
    }
    const lines = pdf.splitTextToSize(text, width)
    if (lines.length <= MAX_LINES) return { size, lines }
    return {
      size,
      lines: [...lines.slice(0, MAX_LINES - 1), `${lines[MAX_LINES - 1].slice(0, -3)}...`],
    }
  }

  function drawTableHeader(y) {
    type(7.6, '#ffffff', 'bold')
    const labels = columns.map((column) =>
      pdf.splitTextToSize(peopleFieldLabel(column.key, lang), column.width - CELL_PAD * 2),
    )
    const height = Math.max(...labels.map((lines) => lines.length)) * LINE_HEIGHT + 3.6
    pdf.setFillColor(COLOR.midnight).rect(MARGIN, y, usable, height, 'F')
    pdf.text(lang === 'en' ? '#' : 'N.º', MARGIN + CELL_PAD, y + 4.6)
    labels.forEach((lines, index) => {
      pdf.text(lines, MARGIN + columns[index].x + CELL_PAD, y + 4.6)
    })
    return y + height
  }

  function drawStats(y) {
    const stats = [
      [copy.people, dataset.total],
      [copy.members, dataset.summary.members],
      ...dataset.summary.events.map((event) => [event.title, event.total]),
    ].slice(0, 5)
    const width = usable / Math.max(stats.length, 3)
    pdf.setDrawColor(COLOR.rule).setLineWidth(0.25)
    pdf.line(MARGIN, y, right, y)
    stats.forEach(([label, value], index) => {
      const x = MARGIN + index * width
      type(15, COLOR.ink, 'bold')
      pdf.text(String(value), x, y + 8)
      type(7.6, COLOR.muted)
      pdf.text(pdf.splitTextToSize(label, width - 4)[0], x, y + 12.4)
    })
    y += 15.6
    pdf.line(MARGIN, y, right, y)

    const sizes = fields.includes('shirtSize') ? countShirtSizes(dataset.rows, lang) : []
    if (sizes.length === 0) return y + 5
    type(7.6, COLOR.muted)
    pdf.text(copy.sizes, MARGIN, y + 5.4)
    let x = MARGIN + pdf.getTextWidth(copy.sizes) + 6
    for (const { size, count } of sizes) {
      type(8.4, COLOR.muted)
      pdf.text(size, x, y + 5.4)
      x += pdf.getTextWidth(size) + 1.4
      type(8.4, COLOR.ink, 'bold')
      pdf.text(String(count), x, y + 5.4)
      x += pdf.getTextWidth(String(count)) + 5
    }
    pdf.line(MARGIN, y + 8.4, right, y + 8.4)
    return y + 13
  }

  function drawFirstHeader() {
    // El logo oficial es blanco y oro: necesita el fondo medianoche.
    const height = 25
    pdf.setFillColor(COLOR.midnight).rect(0, 0, pageWidth, height, 'F')
    pdf.setFillColor(COLOR.celeste).rect(0, height, pageWidth, 0.8, 'F')
    let hasLogo = false
    if (logoDataUrl) {
      try {
        pdf.addImage(logoDataUrl, 'PNG', MARGIN, 7, 37.8, 11)
        hasLogo = true
      } catch {
        // Sin canvas el logo puede fallar: el encabezado sigue con texto.
      }
    }
    if (!hasLogo) {
      type(10, '#ffffff', 'bold')
      pdf.text(BRAND, MARGIN, 14)
    }
    type(8, '#ffffff')
    pdf.text(updated, right, 14, { align: 'right' })

    let y = height + 11
    type(17, COLOR.ink, 'bold')
    const titleLines = pdf.splitTextToSize(heading, usable)
    pdf.text(titleLines, MARGIN, y)
    y += titleLines.length * 6.6 - 1
    type(8.6, COLOR.muted)
    const scope = pdf.splitTextToSize(describePeopleGroups(selection, lang, eventTitles), usable)
    pdf.text(scope, MARGIN, y)
    return drawStats(y + scope.length * 3.8 + 1)
  }

  function nextPage() {
    pdf.addPage('a4', layout.orientation)
    pdf.setFillColor(COLOR.midnight).rect(0, 0, pageWidth, 2, 'F')
    type(9, COLOR.ink, 'bold')
    pdf.text(pdf.splitTextToSize(heading, usable - 60)[0], MARGIN, MARGIN)
    type(7.6, COLOR.muted)
    pdf.text(updated, right, MARGIN, { align: 'right' })
    const y = MARGIN + 4
    return layout.kind === 'table' ? drawTableHeader(y) : y
  }

  function drawBand(group, y, continued = false) {
    pdf.setFillColor(COLOR.band).rect(MARGIN, y, usable, BAND_HEIGHT, 'F')
    type(8.8, COLOR.midnight, 'bold')
    const label = group || copy.noGroup
    pdf.text(continued ? `${label} ${copy.continued}` : label, MARGIN + CELL_PAD, y + 4.4)
    type(8, COLOR.muted)
    pdf.text(String(groupTotals.get(group)), right - CELL_PAD, y + 4.4, { align: 'right' })
    return y + BAND_HEIGHT
  }

  function measureTableRow(row) {
    const cells = columns.map((column) => {
      const isName = column.key === PEOPLE_NAME_FIELD
      type(FONT_SIZE, COLOR.ink, isName ? 'bold' : 'normal')
      return fit(row.values[column.key] || '-', column.width - CELL_PAD * 2)
    })
    const lines = Math.max(...cells.map((cell) => cell.lines.length))
    return { cells, height: lines * LINE_HEIGHT + 2.9 }
  }

  function drawTableRow({ cells, height }, order, y) {
    type(FONT_SIZE - 0.6, COLOR.faint)
    pdf.text(String(order), MARGIN + PEOPLE_ORDER_WIDTH - CELL_PAD, y + 4.2, { align: 'right' })
    cells.forEach(({ size, lines }, index) => {
      const { key, x } = columns[index]
      const empty = lines.length === 1 && lines[0] === '-'
      type(size, empty ? COLOR.faint : COLOR.ink, key === PEOPLE_NAME_FIELD ? 'bold' : 'normal')
      lines.forEach((line, lineIndex) => {
        pdf.text(line, MARGIN + x + CELL_PAD, y + 4.2 + lineIndex * LINE_HEIGHT)
      })
    })
    pdf.setDrawColor(COLOR.rule).setLineWidth(0.15)
    pdf.line(MARGIN, y + height, right, y + height)
  }

  // Ficha: el nombre arriba y el resto en cuatro columnas, rótulo sobre valor.
  const cardFields = fields.filter((key) => key !== PEOPLE_NAME_FIELD)
  const cardCell = (usable - CARD_GAP * (CARD_COLUMNS - 1)) / CARD_COLUMNS

  function measureCard(row) {
    type(FONT_SIZE, COLOR.ink)
    const bands = []
    let used = CARD_COLUMNS
    for (const key of cardFields) {
      // Los datos largos (mail, dirección) ocupan dos columnas.
      const span = peopleField(key).width > cardCell - CARD_GAP ? 2 : 1
      if (used + span > CARD_COLUMNS) {
        bands.push({ cells: [], lines: 1 })
        used = 0
      }
      const band = bands.at(-1)
      const width = cardCell * span + CARD_GAP * (span - 1)
      const { size, lines } = fit(row.values[key] || '-', width)
      band.cells.push({ key, x: used * (cardCell + CARD_GAP), size, lines })
      band.lines = Math.max(band.lines, lines.length)
      used += span
    }
    const height = bands.reduce((total, band) => total + band.lines * LINE_HEIGHT + 4.6, 9)
    return { bands, height, name: row.name }
  }

  function drawCard({ bands, height, name }, order, y) {
    type(10.4, COLOR.ink, 'bold')
    pdf.text(pdf.splitTextToSize(name, usable - 14)[0], MARGIN, y + 5.6)
    type(7.6, COLOR.faint)
    pdf.text(String(order), right, y + 5.6, { align: 'right' })
    let top = y + 10.4
    for (const band of bands) {
      for (const { key, x, size, lines } of band.cells) {
        type(6.4, COLOR.muted)
        pdf.text(peopleFieldLabel(key, lang), MARGIN + x, top)
        type(size, lines[0] === '-' ? COLOR.faint : COLOR.ink)
        lines.forEach((line, index) => {
          pdf.text(line, MARGIN + x, top + 3.4 + index * LINE_HEIGHT)
        })
      }
      top += band.lines * LINE_HEIGHT + 4.6
    }
    pdf.setDrawColor(COLOR.rule).setLineWidth(0.25)
    pdf.line(MARGIN, y + height, right, y + height)
  }

  const [measure, draw] =
    layout.kind === 'table' ? [measureTableRow, drawTableRow] : [measureCard, drawCard]

  let y = drawFirstHeader()
  if (layout.kind === 'table') y = drawTableHeader(y)
  let current = null
  rows.forEach((row, index) => {
    const measured = measure(row)
    const opens = groupBy !== null && row.group !== current
    if (y + measured.height + (opens ? BAND_HEIGHT : 0) > bottom) {
      y = nextPage()
      if (groupBy !== null && !opens) y = drawBand(row.group, y, true)
    }
    if (opens) {
      current = row.group
      y = drawBand(current, y)
    }
    draw(measured, index + 1, y)
    y += measured.height
  })

  const pages = pdf.getNumberOfPages()
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page)
    type(7.4, COLOR.faint)
    pdf.text(copy.footer, MARGIN, pageHeight - 8)
    pdf.text(copy.pageOf(page, pages), right, pageHeight - 8, { align: 'right' })
  }
  return pdf
}
