import { jsPDF } from 'jspdf'
import { checkinTypeLabel } from './checkinScanService.js'
import { checkinRowDoorState, formatCheckinRowDay } from './checkinWorkspaceService.js'
import { downloadBlob } from './exportService.js'

const MARGIN = 12
const LINE_HEIGHT = 3.9
const CELL_PADDING = 2
const BRAND = 'Powerlifting United Argentina'

function pdfText(value) {
  // Helvetica de PDF admite Latin-1. Componer primero conserva las tildes y
  // la ñ aun si el nombre llegó con sus marcas Unicode descompuestas.
  return (
    String(value ?? '')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[–—]/g, '-')
      .replace(/[^\x20-\x7e\xa0-\xff]/gu, '?') || '-'
  )
}

function dateLabel(value, locale) {
  const date = value ? new Date(value) : null
  if (!date || !Number.isFinite(date.getTime())) return '-'
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
    hourCycle: 'h23',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(date)
}

function fileName(prefix, eventSlug) {
  const slug = String(eventSlug ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return `${prefix}-${slug || 'evento'}.pdf`
}

/**
 * Tabla de seguridad en A4 apaisado. `rows` admite arreglos de celdas o, para
 * la planilla de control, objetos `{ cells, mark, muted }` y separadores
 * `{ divider: 'A' }`. Con `checkbox`, la primera columna es un casillero para
 * tildar en papel: `mark: 'done'` lo dibuja tildado (ya entró) y
 * `mark: 'blocked'` lo tacha (no entra).
 */
function createSecurityTablePdf({
  title,
  event,
  columns,
  rows,
  locale,
  snapshot,
  offline,
  pendingCount,
  summary,
  notes = [],
  checkbox = false,
  footerNote = null,
  t,
}) {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true })
  const { width, height } = pdf.internal.pageSize
  const usableWidth = width - 2 * MARGIN
  pdf.setProperties({ title, subject: event, creator: BRAND })

  function drawBox(x, y, mark) {
    const size = 4.2
    const left = x + (columns[0][1] - size) / 2
    const top = y + 1.4
    pdf.setLineWidth(0.3).setDrawColor(mark === 'blocked' ? '#9aa5b1' : '#222c37')
    pdf.rect(left, top, size, size)
    if (mark === 'done') {
      pdf.setLineWidth(0.5).setDrawColor('#222c37')
      pdf.line(left + 0.8, top + 2.2, left + 1.8, top + 3.3)
      pdf.line(left + 1.8, top + 3.3, left + 3.5, top + 0.9)
    } else if (mark === 'blocked') {
      pdf.line(left, top + size, left + size, top)
    }
  }

  function drawRow(values, y, { header = false, shade = false, mark = null, muted = false } = {}) {
    pdf.setFont('helvetica', header ? 'bold' : 'normal')
    pdf.setFontSize(header ? 9 : 9.5)
    // En la planilla, el casillero y lo vacío quedan en blanco para escribir.
    const cells = columns.map(([, columnWidth], index) =>
      checkbox && (index === 0 || values[index] === '')
        ? ['']
        : pdf.splitTextToSize(pdfText(values[index]), columnWidth - 2 * CELL_PADDING),
    )
    const rowHeight = Math.max(...cells.map((cell) => cell.length)) * LINE_HEIGHT + 3
    if (y + rowHeight > height - 17) return null

    if (header || shade) {
      pdf.setFillColor(header ? '#222c37' : '#f1f4f6')
      pdf.rect(MARGIN, y, usableWidth, rowHeight, 'F')
    }
    pdf.setTextColor(header ? '#ffffff' : muted ? '#66727f' : '#222c37')
    let x = MARGIN
    cells.forEach((cell, index) => {
      if (checkbox && !header && index === 0) drawBox(x, y, mark)
      else pdf.text(cell, x + CELL_PADDING, y + 4.6, { lineHeightFactor: 1.16 })
      x += columns[index][1]
    })
    return y + rowHeight
  }

  function drawDivider(label, y) {
    const rowHeight = 6
    if (y + rowHeight + LINE_HEIGHT + 3 > height - 17) return null
    pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor('#445367')
    pdf.text(pdfText(label), MARGIN + CELL_PADDING, y + 4.4)
    pdf.setLineWidth(0.2).setDrawColor('#c9d1d9')
    pdf.line(MARGIN + 8, y + 3.2, MARGIN + usableWidth, y + 3.2)
    return y + rowHeight
  }

  function drawHeader() {
    pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor('#445367')
    pdf.text(BRAND, MARGIN, 13)
    pdf.setFont('helvetica', 'bold').setFontSize(18).setTextColor('#222c37')
    pdf.text(title, MARGIN, 23)
    pdf.setFont('helvetica', 'normal').setFontSize(11)
    const eventLines = pdf.splitTextToSize(pdfText(event).slice(0, 240), usableWidth)
    pdf.text(eventLines, MARGIN, 31)
    const dateY = 31 + eventLines.length * 5
    pdf.setFontSize(9).setTextColor('#445367')
    pdf.text(
      summary ??
        t('admin.securityPdf.summary', {
          count: rows.filter((row) => !row?.divider).length,
          date: dateLabel(snapshot ?? new Date(), locale),
        }),
      MARGIN,
      dateY,
    )
    const notices = [
      offline && t('admin.securityPdf.offline'),
      pendingCount > 0 && t('admin.securityPdf.pending', { count: pendingCount }),
      ...notes,
    ].filter(Boolean)
    const noticeLines = notices.flatMap((notice) => pdf.splitTextToSize(pdfText(notice), usableWidth))
    noticeLines.forEach((line, index) => pdf.text(line, MARGIN, dateY + (index + 1) * 4.6))
    return drawRow(
      columns.map(([label]) => label),
      dateY + noticeLines.length * 4.6 + 6,
      { header: true },
    )
  }

  let y = drawHeader()
  let shadeIndex = 0
  rows.forEach((row) => {
    if (row?.divider) {
      let nextY = drawDivider(row.divider, y)
      if (nextY === null) {
        pdf.addPage()
        y = drawHeader()
        nextY = drawDivider(row.divider, y)
      }
      y = nextY
      shadeIndex = 0
      return
    }
    const values = Array.isArray(row) ? row : row.cells
    const options = {
      shade: shadeIndex % 2 === 1,
      mark: row?.mark ?? null,
      muted: Boolean(row?.muted),
    }
    shadeIndex += 1
    let nextY = drawRow(values, y, options)
    if (nextY === null) {
      pdf.addPage()
      y = drawHeader()
      nextY = drawRow(values, y, options)
      if (nextY === null) throw new Error('A PDF row exceeds the printable page.')
    }
    y = nextY
  })

  const pageCount = pdf.getNumberOfPages()
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page).setFont('helvetica', 'normal').setFontSize(8).setTextColor('#445367')
    pdf.text(t('admin.securityPdf.internalUse'), MARGIN, height - 9)
    if (footerNote) pdf.text(pdfText(footerNote), width / 2, height - 9, { align: 'center' })
    pdf.text(`${page} / ${pageCount}`, width - MARGIN, height - 9, { align: 'right' })
  }
  return pdf
}

function timeLabel(value, locale, now = new Date()) {
  const date = value ? new Date(value) : null
  if (!date || !Number.isFinite(date.getTime())) return ''
  const zone = { timeZone: 'America/Argentina/Buenos_Aires' }
  const day = (input) => new Intl.DateTimeFormat('en-CA', { ...zone, dateStyle: 'short' }).format(input)
  const sameDay = day(date) === day(now)
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-AR', {
    ...zone,
    ...(sameDay ? {} : { day: '2-digit', month: '2-digit' }),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

function initialOf(name) {
  const letter = String(name ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .charAt(0)
    .toLocaleUpperCase('es')
  return /[A-Z]/.test(letter) ? letter : '#'
}

/**
 * Planilla de control para la puerta: la lista completa en papel, para validar
 * a mano si se corta la señal o para ir cotejando. Va de la A a la Z con un
 * separador por letra (se busca por nombre, no por estado), un casillero para
 * tildar y la hora en blanco para anotar. Quien ya entró sale tildado con su
 * hora y quien no puede entrar, tachado: el papel no deja pasar dos veces ni
 * deja pasar a quien la app frenaría. Lleva solo los 4 últimos del documento
 * (el padrón con DNI completo se baja auditado desde el panel).
 */
export function buildCheckinChecklist({ rows, eventDays, locale, t, now = new Date() }) {
  const sorted = [...rows].sort((left, right) =>
    (left.name ?? '').localeCompare(right.name ?? '', 'es', { sensitivity: 'base' }),
  )
  const counts = { done: 0, ready: 0, unpaid: 0, blocked: 0 }
  const tableRows = []
  let letter = null
  for (const row of sorted) {
    // Un ingreso hecho sin señal todavía no volvió del servidor, pero ya entró.
    const local = row.checkedInAt === 'offline'
    const state = local ? 'done' : checkinRowDoorState(row)
    counts[state] += 1
    const initial = initialOf(row.name)
    if (initial !== letter) {
      letter = initial
      tableRows.push({ divider: initial })
    }
    tableRows.push({
      mark: state === 'done' ? 'done' : state === 'ready' ? null : 'blocked',
      muted: state === 'unpaid' || state === 'blocked',
      cells: [
        '',
        row.name,
        String(row.document ?? '')
          .replace(/[^a-z0-9]/gi, '')
          .slice(-4),
        checkinTypeLabel(row, t),
        row.meta,
        formatCheckinRowDay(row, eventDays, t),
        local ? t('admin.securityPdf.localAdmission') : t(`admin.checkinApp.rowState.${state}`),
        state === 'done' && !local ? timeLabel(row.checkedInAt, locale, now) : '',
      ],
    })
  }
  return { tableRows, counts }
}

export function createCheckinListPdf({
  rows,
  eventDays,
  eventTitle,
  eventSlug,
  locale,
  snapshot,
  offline,
  pendingCount,
  t,
  now = new Date(),
}) {
  const { tableRows, counts } = buildCheckinChecklist({ rows, eventDays, locale, t, now })
  return createSecurityTablePdf({
    title: t('admin.securityPdf.entryTitle'),
    event: eventTitle || eventSlug,
    checkbox: true,
    columns: [
      ['', 10],
      [t('admin.columns.attendee'), 60],
      [t('admin.securityPdf.documentSuffix'), 22],
      [t('admin.checkin.type'), 26],
      [t('admin.columns.category'), 43],
      [t('admin.checkin.dayLabel'), 52],
      [t('admin.columns.status'), 34],
      [t('admin.securityPdf.time'), 26],
    ],
    rows: tableRows,
    summary: t('admin.securityPdf.checklistSummary', {
      count: rows.length,
      done: counts.done,
      ready: counts.ready,
      blocked: counts.unpaid + counts.blocked,
      date: dateLabel(snapshot ?? now, locale),
    }),
    notes: [t('admin.securityPdf.checklistHowTo')],
    footerNote: t('admin.securityPdf.checklistTally'),
    locale,
    offline,
    pendingCount,
    t,
  })
}

export function createSecurityRosterPdf({ users, eventTitle, eventSlug, locale, t }) {
  return createSecurityTablePdf({
    title: t('admin.securityPdf.teamTitle'),
    event: eventTitle || eventSlug,
    columns: [
      [t('admin.securityPdf.name'), 68],
      [t('admin.securityPdf.email'), 88],
      [t('admin.securityPdf.zone'), 74],
      [t('admin.columns.status'), 43],
    ],
    rows: users.map((user) => [
      user.name,
      user.email,
      user.securityZone?.name || t('admin.eventEditor.security.rosterNoZone'),
      t(
        user.status === 'active'
          ? 'admin.eventEditor.security.canEnter'
          : 'admin.eventEditor.security.cannotEnter',
      ),
    ]),
    locale,
    t,
  })
}

/**
 * Padrón de competidores para seguridad (doorRosterExport.js arma columnas y
 * filas). A diferencia de la lista de ingreso, lleva el DNI completo: es la
 * planilla para cotejar identidad sin señal.
 */
export function createAthleteRosterPdf({ columns, rows, eventTitle, locale, t }) {
  return createSecurityTablePdf({
    title: t('admin.doorRoster.pdfTitle'),
    event: eventTitle,
    columns,
    rows,
    locale,
    t,
  })
}

export function downloadCheckinListPdf(options) {
  return downloadBlob(
    createCheckinListPdf(options).output('blob'),
    fileName('lista-ingreso', options.eventSlug),
  )
}

export function downloadSecurityRosterPdf(options) {
  return downloadBlob(
    createSecurityRosterPdf(options).output('blob'),
    fileName('equipo-seguridad', options.eventSlug),
  )
}
