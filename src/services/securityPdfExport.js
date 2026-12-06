import { jsPDF } from 'jspdf'
import { getStatusMeta } from '../lib/status.js'
import { checkinTypeLabel } from './checkinScanService.js'
import { formatCheckinRowDay } from './checkinWorkspaceService.js'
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

function createSecurityTablePdf({ title, event, columns, rows, locale, snapshot, offline, pendingCount, t }) {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true })
  const { width, height } = pdf.internal.pageSize
  const usableWidth = width - 2 * MARGIN
  pdf.setProperties({ title, subject: event, creator: BRAND })

  function drawRow(values, y, { header = false, shade = false } = {}) {
    pdf.setFont('helvetica', header ? 'bold' : 'normal')
    pdf.setFontSize(header ? 9 : 9.5)
    const cells = columns.map(([, columnWidth], index) =>
      pdf.splitTextToSize(pdfText(values[index]), columnWidth - 2 * CELL_PADDING),
    )
    const rowHeight = Math.max(...cells.map((cell) => cell.length)) * LINE_HEIGHT + 3
    if (y + rowHeight > height - 17) return null

    if (header || shade) {
      pdf.setFillColor(header ? '#222c37' : '#f1f4f6')
      pdf.rect(MARGIN, y, usableWidth, rowHeight, 'F')
    }
    pdf.setTextColor(header ? '#ffffff' : '#222c37')
    let x = MARGIN
    cells.forEach((cell, index) => {
      pdf.text(cell, x + CELL_PADDING, y + 4.6, { lineHeightFactor: 1.16 })
      x += columns[index][1]
    })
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
      t('admin.securityPdf.summary', {
        count: rows.length,
        date: dateLabel(snapshot ?? new Date(), locale),
      }),
      MARGIN,
      dateY,
    )
    const notices = [
      offline && t('admin.securityPdf.offline'),
      pendingCount > 0 && t('admin.securityPdf.pending', { count: pendingCount }),
    ].filter(Boolean)
    notices.forEach((notice, index) => pdf.text(notice, MARGIN, dateY + (index + 1) * 5))
    return drawRow(
      columns.map(([label]) => label),
      dateY + (notices.length + 1) * 5,
      { header: true },
    )
  }

  let y = drawHeader()
  rows.forEach((row, index) => {
    const options = { shade: index % 2 === 1 }
    let nextY = drawRow(row, y, options)
    if (nextY === null) {
      pdf.addPage()
      y = drawHeader()
      nextY = drawRow(row, y, options)
      if (nextY === null) throw new Error('A PDF row exceeds the printable page.')
    }
    y = nextY
  })

  const pageCount = pdf.getNumberOfPages()
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page).setFont('helvetica', 'normal').setFontSize(8).setTextColor('#445367')
    pdf.text(t('admin.securityPdf.internalUse'), MARGIN, height - 9)
    pdf.text(`${page} / ${pageCount}`, width - MARGIN, height - 9, { align: 'right' })
  }
  return pdf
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
}) {
  return createSecurityTablePdf({
    title: t('admin.securityPdf.entryTitle'),
    event: eventTitle || eventSlug,
    columns: [
      [t('admin.columns.attendee'), 62],
      [t('admin.securityPdf.documentSuffix'), 26],
      [t('admin.checkin.type'), 27],
      [t('admin.columns.category'), 63],
      [t('admin.checkin.dayLabel'), 37],
      [t('admin.columns.status'), 30],
      [t('admin.checkinApp.admitted'), 28],
    ],
    rows: rows.map((row) => [
      row.name,
      String(row.document ?? '')
        .replace(/[^a-z0-9]/gi, '')
        .slice(-4),
      checkinTypeLabel(row, t),
      row.meta,
      formatCheckinRowDay(row, eventDays, t),
      row.checkedInAt === 'offline' ? t('admin.securityPdf.localAdmission') : getStatusMeta(row.status, t).label,
      dateLabel(row.checkedInAt, locale),
    ]),
    locale,
    snapshot,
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
