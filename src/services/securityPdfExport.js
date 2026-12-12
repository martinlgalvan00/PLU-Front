import { jsPDF } from 'jspdf'
import { checkinTypeLabel } from './checkinScanService.js'
import {
  checkinRowDoorLabel,
  checkinRowDoorState,
  formatCheckinRowDay,
} from './checkinWorkspaceService.js'
import { downloadBlob } from './exportService.js'
import { paperTypeLabel } from '../lib/paperTypeLabel.js'
import { pdfCharFallback, withPdfSafeText } from '../lib/pdfSafeText.js'

export { paperTypeLabel }

const MARGIN = 12
const LINE_HEIGHT = 3.9
const CELL_PADDING = 2
const BRAND = 'Powerlifting United Argentina'

function pdfText(value) {
  // Helvetica de PDF admite Latin-1. Componer primero conserva las tildes y
  // la ñ aun si el nombre llegó con sus marcas Unicode descompuestas; lo que
  // igual queda afuera se aproxima (Ł → L, Ş → S) en vez de volverse "?".
  return (
    String(value ?? '')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[–—−]/g, '-')
      .replace(/…/g, '...')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[^\x20-\x7e\xa0-\xff]/gu, (char) => {
        const fallback = pdfCharFallback(char)
        return /^[\x20-\x7e\xa0-\xff]*$/.test(fallback) ? fallback : '?'
      })
      .trim() || '-'
  )
}

// Una celda nunca pasa de este alto (~12 cm): un texto que no entraría en una
// hoja entera cortaba la descarga completa con "A PDF row exceeds the
// printable page". Se recorta con puntos suspensivos.
const MAX_CELL_LINES = 30

function clampCellLines(lines) {
  if (lines.length <= MAX_CELL_LINES) return lines
  const kept = lines.slice(0, MAX_CELL_LINES)
  kept[MAX_CELL_LINES - 1] = `${String(kept[MAX_CELL_LINES - 1]).slice(0, -3).trimEnd()}...`
  return kept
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
  badge = null,
  footerRef = null,
  blankTable = null,
  strongColumn = null,
  t,
}) {
  const pdf = withPdfSafeText(new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true }))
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

  function drawRow(
    values,
    y,
    { header = false, shade = false, mark = null, muted = false, cols = columns, boxed = checkbox, minHeight = 0 } = {},
  ) {
    // La columna que se busca (el nombre) va en negrita: el ojo la recorre
    // primero. Se mide con la misma fuente con la que se dibuja.
    const fontFor = (index) => (header || index === strongColumn ? 'bold' : 'normal')
    pdf.setFontSize(header ? 9 : 9.5)
    // En la planilla, el casillero y lo vacío quedan en blanco para escribir.
    const cells = cols.map(([, columnWidth], index) => {
      if (boxed && (index === 0 || values[index] === '')) return ['']
      pdf.setFont('helvetica', fontFor(index))
      return clampCellLines(pdf.splitTextToSize(pdfText(values[index]), columnWidth - 2 * CELL_PADDING))
    })
    const rowHeight = Math.max(minHeight, Math.max(...cells.map((cell) => cell.length)) * LINE_HEIGHT + 3)
    if (y + rowHeight > height - 17) return null

    if (header || shade) {
      pdf.setFillColor(header ? '#222c37' : '#f1f4f6')
      pdf.rect(MARGIN, y, usableWidth, rowHeight, 'F')
    }
    pdf.setTextColor(header ? '#ffffff' : muted ? '#66727f' : '#222c37')
    let x = MARGIN
    cells.forEach((cell, index) => {
      if (boxed && !header && index === 0) drawBox(x, y, mark)
      else {
        pdf.setFont('helvetica', fontFor(index))
        pdf.text(cell, x + CELL_PADDING, y + 4.6, { lineHeightFactor: 1.16 })
      }
      x += cols[index][1]
    })
    // Planilla para escribir: filas con línea de base, para que la letra no se cruce.
    if (minHeight > 0 && !header) {
      pdf.setLineWidth(0.15).setDrawColor('#c9d1d9')
      pdf.line(MARGIN, y + rowHeight, MARGIN + usableWidth, y + rowHeight)
    }
    return y + rowHeight
  }

  // Separador por inicial: una banda con la letra grande, para encontrar el
  // apellido hojeando sin leer fila por fila.
  function drawDivider(label, y) {
    const rowHeight = 7
    // Sin lugar para la letra y dos renglones debajo, la letra pasa a la hoja
    // siguiente: una inicial sola al pie no sirve.
    if (y + rowHeight + 2 * LINE_HEIGHT + 3 > height - 17) return null
    pdf.setFillColor('#e3e8ee')
    pdf.rect(MARGIN, y + 0.6, usableWidth, rowHeight - 1.2, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(11).setTextColor('#222c37')
    pdf.text(pdfText(label), MARGIN + CELL_PADDING, y + 5)
    return y + rowHeight
  }

  // Recuadro de identificación arriba a la derecha, en todas las hojas:
  // número de listado, versión, corte y QR de verificación.
  const badgeWidth = badge ? 100 : 0
  function drawBadge() {
    if (!badge) return
    const qrSize = badge.qrDataUrl ? 24 : 0
    if (qrSize) {
      try {
        pdf.addImage(badge.qrDataUrl, 'PNG', width - MARGIN - qrSize, 7, qrSize, qrSize)
      } catch {
        // Sin QR el listado sigue sirviendo: el código va impreso igual.
      }
    }
    const right = width - MARGIN - (qrSize ? qrSize + 3 : 0)
    badge.lines.forEach((line, index) => {
      pdf
        .setFont('helvetica', index === 0 ? 'bold' : 'normal')
        .setFontSize(index === 0 ? 10 : 8)
        .setTextColor(index === 0 ? '#222c37' : '#445367')
      pdf.text(pdfText(line), right, 11 + index * 4.2, { align: 'right' })
    })
  }

  // De la segunda hoja en adelante, una sola línea (título, evento y
  // referencia) y las columnas: repetir las instrucciones en cada hoja se
  // comía un cuarto de la página.
  function drawContinuationHeader() {
    pdf.setFont('helvetica', 'bold').setFontSize(11).setTextColor('#222c37')
    pdf.text(pdfText(title), MARGIN, 14)
    const titleWidth = pdf.getTextWidth(pdfText(title))
    pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor('#445367')
    const reference = badge?.lines?.[0] ? pdfText(badge.lines[0]) : ''
    const referenceWidth = reference ? pdf.getTextWidth(reference) + 6 : 0
    const eventLine = pdf.splitTextToSize(
      pdfText(event),
      Math.max(20, usableWidth - titleWidth - referenceWidth - 6),
    )[0]
    pdf.text(eventLine, MARGIN + titleWidth + 4, 14)
    if (reference) {
      pdf.setFont('helvetica', 'bold').setTextColor('#222c37')
      pdf.text(reference, width - MARGIN, 14, { align: 'right' })
    }
    return drawRow(
      columns.map(([label]) => label),
      19,
      { header: true },
    )
  }

  function drawHeader() {
    drawBadge()
    pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor('#445367')
    pdf.text(BRAND, MARGIN, 13)
    pdf.setFont('helvetica', 'bold').setFontSize(18).setTextColor('#222c37')
    pdf.text(title, MARGIN, 23)
    pdf.setFont('helvetica', 'normal').setFontSize(11)
    const eventLines = pdf.splitTextToSize(pdfText(event).slice(0, 240), usableWidth - badgeWidth)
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
      Math.max(dateY + noticeLines.length * 4.6 + 6, badge ? 36 : 0),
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
        y = drawContinuationHeader()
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
      y = drawContinuationHeader()
      nextY = drawRow(values, y, options)
      if (nextY === null) throw new Error('A PDF row exceeds the printable page.')
    }
    y = nextY
  })

  // Hoja final para anotar a mano (incidencias y excepciones), con renglones.
  if (blankTable) {
    pdf.addPage()
    drawBadge()
    pdf.setFont('helvetica', 'bold').setFontSize(16).setTextColor('#222c37')
    pdf.text(pdfText(blankTable.title), MARGIN, 23)
    pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor('#445367')
    const lead = pdf.splitTextToSize(pdfText(blankTable.lead), usableWidth - badgeWidth)
    pdf.text(lead, MARGIN, 30)
    let blankY = drawRow(
      blankTable.columns.map(([label]) => label),
      Math.max(30 + lead.length * 4.2 + 4, badge ? 36 : 0),
      { header: true, cols: blankTable.columns, boxed: false },
    )
    const empty = blankTable.columns.map(() => '')
    for (;;) {
      const next = drawRow(empty, blankY, { cols: blankTable.columns, boxed: false, minHeight: 9 })
      if (next === null) break
      blankY = next
    }
  }

  const pageCount = pdf.getNumberOfPages()
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page).setFont('helvetica', 'normal').setFontSize(8).setTextColor('#445367')
    pdf.text(t('admin.securityPdf.internalUse'), MARGIN, height - 9)
    if (footerNote) pdf.text(pdfText(footerNote), width / 2, height - 9, { align: 'center' })
    const pageLabel = footerRef ? `${pdfText(footerRef)} · ${page} / ${pageCount}` : `${page} / ${pageCount}`
    pdf.text(pageLabel, width - MARGIN, height - 9, { align: 'right' })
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

/** Referencia por fila que no abre la puerta: ticket_code o el prefijo de la inscripción. */
export function checklistRowReference(row) {
  if (row?.ticketCode) return String(row.ticketCode)
  const registrationId = String(row?.id ?? '').replace(/^reg-/, '')
  const prefix = registrationId.replace(/[^0-9a-f]/gi, '').slice(0, 8)
  return row?.type === 'atleta' && prefix.length === 8 ? `INS-${prefix.toUpperCase()}` : ''
}

/**
 * ¿La fila entra en la partición A–Z pedida? Lo que no empieza con letra
 * (`#`) va con la partición que arranca en A, para que nadie quede fuera de
 * todos los listados.
 */
export function inChecklistPartition(row, partition) {
  if (!partition?.from || !partition?.to) return true
  const initial = initialOf(row.name)
  if (initial === '#') return partition.from === 'A'
  return initial >= partition.from && initial <= partition.to
}

/**
 * Planilla de control para la puerta: la lista completa en papel, para validar
 * a mano si se corta la señal o para ir cotejando. Va de la A a la Z con un
 * separador por letra (se busca por nombre, no por estado), un casillero para
 * tildar, número de orden, referencia de la fila (ticket o inscripción, nunca
 * el QR ni el código de puerta) y la hora, iniciales del operador y
 * observaciones en blanco para anotar. Quien ya entró sale tildado con su
 * hora y quien no puede entrar, tachado: el papel no deja pasar dos veces ni
 * deja pasar a quien la app frenaría. Lleva solo los 4 últimos del documento
 * (el padrón con DNI completo se baja auditado desde el panel).
 *
 * Celdas: 0 casillero · 1 N.º · 2 nombre · 3 ref. · 4 doc. · 5 tipo ·
 * 6 categoría · 7 día · 8 estado · 9 hora · 10 iniciales · 11 observaciones.
 */
export function buildCheckinChecklist({ rows, eventDays, locale, t, now = new Date(), partition = null }) {
  const sorted = rows
    .filter((row) => inChecklistPartition(row, partition))
    .sort((left, right) =>
      (left.name ?? '').localeCompare(right.name ?? '', 'es', { sensitivity: 'base' }),
    )
  const counts = { done: 0, ready: 0, upcoming: 0, unpaid: 0, expired: 0, blocked: 0 }
  const tableRows = []
  const digestRows = []
  let letter = null
  let order = 0
  for (const row of sorted) {
    // Un ingreso hecho sin señal todavía no volvió del servidor, pero ya entró.
    const local = row.checkedInAt === 'offline'
    // Se evalúa a la hora de generar: una entrada que vale otro día dice
    // desde cuándo ("Vale desde 12/12"), así la lista bajada la noche
    // anterior no la tacha ni la pinta de rojo.
    const state = local ? 'done' : checkinRowDoorState(row, now)
    counts[state] += 1
    const initial = initialOf(row.name)
    if (initial !== letter) {
      letter = initial
      tableRows.push({ divider: initial })
    }
    order += 1
    const reference = checklistRowReference(row)
    const documentTail = String(row.document ?? '')
      .replace(/[^a-z0-9]/gi, '')
      .slice(-4)
    const open = state === 'ready' || state === 'upcoming'
    tableRows.push({
      state,
      mark: state === 'done' ? 'done' : open ? null : 'blocked',
      muted: !open && state !== 'done',
      cells: [
        '',
        String(order),
        row.name,
        reference,
        // Impreso con los puntos adelante, como en la credencial: se lee
        // solo que son los últimos cuatro (la huella usa el número pelado).
        documentTail ? `···${documentTail}` : '',
        paperTypeLabel(checkinTypeLabel(row, t)),
        row.meta,
        formatCheckinRowDay(row, eventDays, t),
        local ? t('admin.securityPdf.localAdmission') : checkinRowDoorLabel(row, t, { now, state, locale }),
        state === 'done' && !local ? timeLabel(row.checkedInAt, locale, now) : '',
        '',
        '',
      ],
    })
    digestRows.push([order, row.name ?? '', reference, documentTail, state].join('\t'))
  }
  return { tableRows, counts, digestRows, total: order }
}

/** SHA-256 en hex de las filas impresas: permite comprobar después que una copia no se editó. */
export async function checklistDigest(digestRows) {
  const bytes = new TextEncoder().encode(digestRows.join('\n'))
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function stampForReference(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${value.year}${value.month}${value.day}${value.hour}${value.minute}`
}

/**
 * Referencia de un listado que no se pudo registrar (sin señal): se imprime
 * igual, marcada como local, para no dejar a la puerta sin papel.
 */
export function localListReference({ eventSlug, partition, now = new Date() }) {
  const slug = String(eventSlug ?? 'evento')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
  const part = partition?.from && partition?.to ? `${partition.from}${partition.to}` : 'AZ'
  return `LOCAL-${slug}-${part}-${stampForReference(now)}`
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
  partition = null,
  listMeta = null,
  t,
  now = new Date(),
}) {
  const { tableRows, counts, total } = buildCheckinChecklist({ rows, eventDays, locale, t, now, partition })
  const cutoff = snapshot ?? now
  const rangeLabel = partition?.from && partition?.to ? `${partition.from}-${partition.to}` : 'A-Z'
  const badge = listMeta
    ? {
        qrDataUrl: listMeta.qrDataUrl ?? null,
        lines: [
          listMeta.reference,
          listMeta.registered
            ? t('admin.securityPdf.listVersion', { version: listMeta.version, range: rangeLabel })
            : t('admin.securityPdf.listUnregistered', { range: rangeLabel }),
          t('admin.securityPdf.listGenerated', { date: dateLabel(now, locale) }),
          t('admin.securityPdf.listCutoff', { date: dateLabel(cutoff, locale) }),
          listMeta.verificationCode
            ? t('admin.securityPdf.listCode', { code: listMeta.verificationCode })
            : t('admin.securityPdf.listCodeMissing'),
        ],
      }
    : null
  return createSecurityTablePdf({
    title: listMeta ? t('admin.securityPdf.officialListTitle') : t('admin.securityPdf.entryTitle'),
    event: eventTitle || eventSlug,
    checkbox: true,
    // Anchos (273 mm) medidos con Helvetica 9,5 para que códigos, DNI, hora,
    // estado y categoría entren en un renglón sin cortarse a mitad de palabra:
    // con filas de un renglón entra el doble de personas por hoja. El nombre,
    // que es lo que se busca, va en negrita.
    strongColumn: 2,
    columns: [
      ['', 8],
      [t('admin.securityPdf.order'), 9],
      [t('admin.columns.attendee'), 46],
      [t('admin.securityPdf.reference'), 28.5],
      [t('admin.securityPdf.documentSuffix'), 15],
      [t('admin.checkin.type'), 24],
      [t('admin.columns.category'), 37],
      [t('admin.checkin.dayLabel'), 30],
      [t('admin.columns.status'), 23.5],
      [t('admin.securityPdf.time'), 14],
      [t('admin.securityPdf.initials'), 11],
      [t('admin.securityPdf.observations'), 27],
    ],
    rows: tableRows,
    summary: t('admin.securityPdf.checklistSummary', {
      count: total,
      done: counts.done,
      ready: counts.ready,
      upcoming: counts.upcoming,
      blocked: counts.unpaid + counts.expired + counts.blocked,
      date: dateLabel(cutoff, locale),
    }),
    notes: [
      t('admin.securityPdf.checklistHowTo'),
      listMeta ? t('admin.securityPdf.listRestricted') : null,
    ].filter(Boolean),
    footerNote: t('admin.securityPdf.checklistTally'),
    footerRef: listMeta?.reference ?? null,
    badge,
    blankTable: listMeta
      ? {
          title: t('admin.securityPdf.incidentsTitle'),
          lead: t('admin.securityPdf.incidentsLead'),
          columns: [
            [t('admin.securityPdf.time'), 18],
            [t('admin.securityPdf.reference'), 34],
            [t('admin.columns.attendee'), 52],
            [t('admin.securityPdf.incidentType'), 40],
            [t('admin.securityPdf.incidentDetail'), 77],
            [t('admin.securityPdf.incidentSupervisor'), 52],
          ],
        }
      : null,
    locale,
    offline,
    pendingCount,
    t,
  })
}

/*
 * Listado para el teléfono. El A4 apaisado, abierto en un celular, queda con
 * letra de 6 px y hay que hacer zoom y moverse de costado. Esta versión tiene
 * el ancho de una pantalla (90 mm): el lector la ajusta al ancho y la letra
 * queda del tamaño de la de una app.
 *
 * Se diseña como una pantalla, no como una hoja: portada con las tres cifras
 * que importan en la puerta y un índice de letras que se tocan para saltar;
 * después, una tarjeta por persona con una franja del color de su estado, el
 * nombre grande y el estado en una pastilla; cada letra abre con su
 * encabezado y un enlace para volver al índice. Mismas filas, orden, registro
 * y huella que el A4: sólo cambia cómo se dibuja.
 */
// 90 × 190 mm: la proporción de una pantalla, así cada hoja es una pantalla.
const PHONE = Object.freeze({ width: 90, height: 190, margin: 5 })
const PT = 0.3528
// Colores de la paleta Argentine Strength (palette.css), en hex porque el PDF
// no lee CSS.
const PHONE_COLOR = Object.freeze({
  midnight: '#101e30',
  celeste: '#75bfea',
  glacier: '#b9e3fa',
  national: '#194f91',
  ink: '#16202b',
  muted: '#4a5868',
  faint: '#7b8794',
  rule: '#d5dbe3',
  card: '#f4f6f9',
  refCard: '#f2f9ff',
})
// Estado de cada persona: franja, pastilla y cifra de la portada.
const PHONE_STATE = Object.freeze({
  ready: { stripe: '#1f8a4c', pill: '#e3f3e9', text: '#17663a' },
  done: { stripe: '#7b8794', pill: '#e6ebf1', text: '#16202b' },
  // Paga, para otro día: celeste de la marca. Ni verde (hoy no pasa) ni rojo.
  upcoming: { stripe: '#4a8fc9', pill: '#e4f0fa', text: '#1d5687' },
  blocked: { stripe: '#c0392b', pill: '#fbe9e9', text: '#a12a2a' },
})

export function createCheckinListPhonePdf({
  rows,
  eventDays,
  eventTitle,
  eventSlug,
  locale,
  snapshot,
  offline,
  pendingCount,
  partition = null,
  listMeta = null,
  t,
  now = new Date(),
}) {
  const { tableRows, counts, total } = buildCheckinChecklist({ rows, eventDays, locale, t, now, partition })
  const cutoff = snapshot ?? now
  const rangeLabel = partition?.from && partition?.to ? `${partition.from}-${partition.to}` : 'A-Z'
  const title = listMeta ? t('admin.securityPdf.officialListTitle') : t('admin.securityPdf.entryTitle')
  const pdf = withPdfSafeText(new jsPDF({ orientation: 'portrait', unit: 'mm', format: [PHONE.width, PHONE.height], compress: true }))
  pdf.setProperties({ title, subject: eventTitle || eventSlug, creator: BRAND })
  const C = PHONE_COLOR
  const left = PHONE.margin
  const right = PHONE.width - PHONE.margin
  const width = right - left
  const bottom = PHONE.height - 9
  const lh = (size) => size * PT * 1.25
  let y = 0

  const fit = (text, size, style, maxWidth) => {
    pdf.setFont('helvetica', style).setFontSize(size)
    return pdf.splitTextToSize(pdfText(text), maxWidth)
  }
  /** Escribe renglones desde `y` (borde de arriba) y deja `y` debajo del último. */
  const write = (lines, size, style, color, x = left) => {
    pdf.setFont('helvetica', style).setFontSize(size).setTextColor(color)
    for (const line of lines) {
      pdf.text(line, x, y + size * PT * 0.95)
      y += lh(size)
    }
  }

  // ── Portada ─────────────────────────────────────────────────────────────
  const titleLines = fit(title, 15, 'bold', width)
  const eventLines = fit(eventTitle || eventSlug, 9.5, 'normal', width)
  const bandHeight = 8 + lh(6.5) + 1.5 + titleLines.length * lh(15) + 1 + eventLines.length * lh(9.5) + 6
  pdf.setFillColor(C.midnight).rect(0, 0, PHONE.width, bandHeight, 'F')
  y = 8
  pdf.setFont('helvetica', 'bold').setFontSize(6.5).setTextColor(C.celeste)
  pdf.text(pdfText(BRAND).toUpperCase(), left, y + 6.5 * PT * 0.95, { charSpace: 0.35 })
  y += lh(6.5) + 1.5
  write(titleLines, 15, 'bold', '#ffffff')
  y += 1
  write(eventLines, 9.5, 'normal', C.glacier)
  y = bandHeight + 5

  if (listMeta) {
    const qrSize = listMeta.qrDataUrl ? 16 : 0
    const metaWidth = width - 6 - (qrSize ? qrSize + 3 : 0)
    const metaLines = [
      listMeta.registered
        ? t('admin.securityPdf.listVersion', { version: listMeta.version, range: rangeLabel })
        : t('admin.securityPdf.listUnregistered', { range: rangeLabel }),
      t('admin.securityPdf.listCutoff', { date: dateLabel(cutoff, locale) }),
      listMeta.verificationCode
        ? t('admin.securityPdf.listCode', { code: listMeta.verificationCode })
        : t('admin.securityPdf.listCodeMissing'),
    ].flatMap((line) => fit(line, 7.5, 'normal', metaWidth))
    const referenceLines = fit(listMeta.reference, 9, 'bold', metaWidth)
    const cardHeight = Math.max(
      3 + referenceLines.length * lh(9) + 0.6 + metaLines.length * lh(7.5) + 3,
      qrSize ? qrSize + 6 : 0,
    )
    pdf.setFillColor(C.refCard).roundedRect(left, y, width, cardHeight, 2.2, 2.2, 'F')
    const cardTop = y
    y += 3
    write(referenceLines, 9, 'bold', C.ink, left + 3)
    y += 0.6
    write(metaLines, 7.5, 'normal', C.muted, left + 3)
    if (qrSize) {
      try {
        pdf.addImage(listMeta.qrDataUrl, 'PNG', right - 3 - qrSize, cardTop + 3, qrSize, qrSize)
      } catch {
        // Sin QR el listado sirve igual: el código va impreso.
      }
    }
    y = cardTop + cardHeight + 4
  }

  // Las tres cifras de la puerta.
  // "Otro día" sólo cuando hay: el día del torneo suelen ser tres cifras.
  const stats = [
    ['ready', counts.ready, 'admin.securityPdf.phoneStatReady'],
    ...(counts.upcoming > 0 ? [['upcoming', counts.upcoming, 'admin.securityPdf.phoneStatUpcoming']] : []),
    ['done', counts.done, 'admin.securityPdf.phoneStatDone'],
    ['blocked', counts.unpaid + counts.expired + counts.blocked, 'admin.securityPdf.phoneStatBlocked'],
  ]
  const tileGap = 2
  const tileWidth = (width - tileGap * (stats.length - 1)) / stats.length
  // Con cuatro cifras el rótulo puede ir en dos renglones ("Pueden / pasar"):
  // cortado al primero decía sólo "Pueden".
  const tileLabels = stats.map(([, , labelKey]) => fit(t(labelKey), 7, 'bold', tileWidth - 5).slice(0, 2))
  const tileHeight = 16 + (Math.max(...tileLabels.map((lines) => lines.length)) - 1) * lh(7)
  stats.forEach(([state, value], index) => {
    const x = left + index * (tileWidth + tileGap)
    const tone = PHONE_STATE[state]
    pdf.setFillColor(tone.pill).roundedRect(x, y, tileWidth, tileHeight, 2.2, 2.2, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(17).setTextColor(tone.text)
    pdf.text(String(value), x + 3, y + 8.2)
    pdf.setFont('helvetica', 'bold').setFontSize(7).setTextColor(tone.text)
    tileLabels[index].forEach((line, lineIndex) => {
      pdf.text(line, x + 3, y + 12.8 + lineIndex * lh(7))
    })
  })
  y += tileHeight + 2.4
  write(
    fit(t('admin.securityPdf.phoneTotal', { count: total, date: dateLabel(cutoff, locale) }), 7.5, 'normal', width),
    7.5,
    'normal',
    C.muted,
  )
  y += 3

  // Índice de letras: cada una se toca y lleva a su parte. Los enlaces se
  // agregan al final, cuando se sabe en qué hoja quedó cada letra.
  const letters = tableRows.filter((row) => row.divider).map((row) => row.divider)
  const indexChips = []
  if (letters.length > 1) {
    write(fit(t('admin.securityPdf.phoneIndex'), 8.5, 'bold', width), 8.5, 'bold', C.ink)
    y += 1.4
    const chip = 9.2
    const chipGap = 1.9
    const perRow = Math.max(1, Math.floor((width + chipGap) / (chip + chipGap)))
    letters.forEach((letter, index) => {
      const x = left + (index % perRow) * (chip + chipGap)
      const top = y + Math.floor(index / perRow) * (chip + chipGap)
      pdf.setFillColor(C.national).roundedRect(x, top, chip, chip, 1.8, 1.8, 'F')
      pdf.setFont('helvetica', 'bold').setFontSize(11).setTextColor('#ffffff')
      pdf.text(pdfText(letter), x + chip / 2, top + chip / 2 + 1.4, { align: 'center' })
      indexChips.push({ letter, x, top, size: chip })
    })
    y += Math.ceil(letters.length / perRow) * (chip + chipGap) + 2.4
  }

  const notes = [
    offline && t('admin.securityPdf.offline'),
    pendingCount > 0 && t('admin.securityPdf.pending', { count: pendingCount }),
  ].filter(Boolean)
  for (const note of notes) {
    write(fit(note, 7.5, 'bold', width), 7.5, 'bold', '#8a4b00')
    y += 0.8
  }
  write(fit(t('admin.securityPdf.phoneHowTo'), 7.5, 'normal', width), 7.5, 'normal', C.muted)
  if (listMeta) {
    y += 0.8
    write(fit(t('admin.securityPdf.listRestricted'), 6.8, 'normal', width), 6.8, 'normal', C.faint)
  }
  y += 3

  // ── Hojas siguientes ────────────────────────────────────────────────────
  const backLabel = pdfText(t('admin.securityPdf.phoneBackToIndex'))
  const continuation = () => {
    pdf.addPage([PHONE.width, PHONE.height], 'portrait')
    pdf.setFillColor(C.midnight).rect(0, 0, PHONE.width, 9, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(7.5).setTextColor(C.celeste)
    const backWidth = pdf.getTextWidth(backLabel)
    pdf.text(backLabel, right, 5.8, { align: 'right' })
    pdf.link(right - backWidth - 1, 1.5, backWidth + 2, 6, { pageNumber: 1 })
    pdf.setFont('helvetica', 'bold').setFontSize(7.5).setTextColor('#ffffff')
    pdf.text(fit(title, 7.5, 'bold', width - backWidth - 4)[0], left, 5.8)
    y = 13
  }

  // ── Personas ────────────────────────────────────────────────────────────
  const letterPages = new Map()
  const STRIPE = 1.6
  const PAD = 3
  const innerX = left + STRIPE + PAD
  const innerWidth = right - PAD - innerX
  const NAME = 11.5
  const LINE = 8.5
  const ACCESS = 8
  const PILL = 7.5
  for (const row of tableRows) {
    if (row.divider) {
      // La letra no queda sola al pie: necesita lugar para una tarjeta más.
      if (y + 11 + 24 > bottom) continuation()
      letterPages.set(row.divider, { page: pdf.getNumberOfPages(), top: y })
      y += 2
      pdf.setFont('helvetica', 'bold').setFontSize(17).setTextColor(C.ink)
      pdf.text(pdfText(row.divider), left, y + 17 * PT * 0.8)
      const letterWidth = pdf.getTextWidth(pdfText(row.divider))
      // En la portada el índice ya está a la vista: sin enlace de vuelta.
      const onCover = pdf.getNumberOfPages() === 1
      pdf.setFont('helvetica', 'bold').setFontSize(7).setTextColor(C.national)
      const backWidth = onCover ? -3 : pdf.getTextWidth(backLabel)
      if (!onCover) {
        pdf.text(backLabel, right, y + 4.4, { align: 'right' })
        pdf.link(right - backWidth - 1, y + 0.6, backWidth + 2, 5.6, { pageNumber: 1 })
      }
      pdf.setDrawColor(C.rule).setLineWidth(0.25)
      pdf.line(left + letterWidth + 2.5, y + 3.2, right - backWidth - 3, y + 3.2)
      y += 9
      continue
    }
    const [, order, name, reference, documentTail, type, category, day, stateLabel, time] = row.cells
    const tone = PHONE_STATE[row.state] ?? PHONE_STATE[row.mark === 'done' ? 'done' : row.mark ? 'blocked' : 'ready']
    const pillText = pdfText([stateLabel, time].filter(Boolean).join(' '))
    pdf.setFont('helvetica', 'bold').setFontSize(PILL)
    const pillWidth = pdf.getTextWidth(pillText) + 4
    const nameLines = fit(name, NAME, 'bold', innerWidth - pillWidth - 2.5)
    const idLines = fit(
      [documentTail && `DNI ${documentTail}`, `N.º ${order}`, reference].filter(Boolean).join('  ·  '),
      LINE,
      'normal',
      innerWidth,
    )
    const accessLines = fit([type, category, day].filter(Boolean).join(' · '), ACCESS, 'normal', innerWidth)
    const cardHeight =
      PAD + nameLines.length * lh(NAME) + 0.8 + idLines.length * lh(LINE) + accessLines.length * lh(ACCESS) + PAD - 0.6
    if (y + cardHeight > bottom) continuation()

    // Franja del color del estado y la tarjeta encima.
    pdf.setFillColor(tone.stripe).roundedRect(left, y, STRIPE + 3, cardHeight, 2, 2, 'F')
    pdf.setFillColor(C.card).roundedRect(left + STRIPE, y, width - STRIPE, cardHeight, 2, 2, 'F')
    pdf.rect(left + STRIPE, y, 2, cardHeight, 'F')
    const top = y
    // Pastilla del estado, arriba a la derecha.
    const pillHeight = 5
    pdf.setFillColor(tone.pill).roundedRect(right - PAD - pillWidth, top + PAD - 0.4, pillWidth, pillHeight, 2.5, 2.5, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(PILL).setTextColor(tone.text)
    pdf.text(pillText, right - PAD - pillWidth / 2, top + PAD - 0.4 + pillHeight / 2 + PILL * PT * 0.35, {
      align: 'center',
    })

    y = top + PAD
    write(nameLines, NAME, 'bold', row.muted ? C.muted : C.ink, innerX)
    y += 0.8
    write(idLines, LINE, 'normal', C.ink, innerX)
    write(accessLines, ACCESS, 'normal', C.muted, innerX)
    y = top + cardHeight + 2
  }

  // Enlaces del índice, ya con la hoja de cada letra.
  pdf.setPage(1)
  for (const chip of indexChips) {
    const target = letterPages.get(chip.letter)
    if (target) pdf.link(chip.x, chip.top, chip.size, chip.size, { pageNumber: target.page })
  }

  const pages = pdf.getNumberOfPages()
  const reference = listMeta?.reference ? pdfText(listMeta.reference) : ''
  const internalUse = pdfText(t('admin.securityPdf.internalUse'))
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page).setFont('helvetica', 'normal').setFontSize(6.3).setTextColor(C.faint)
    const counter = `${page} / ${pages}`
    const inline = reference ? `${reference} · ${counter}` : counter
    pdf.text(internalUse, left, PHONE.height - 4.5)
    // La referencia de una lista bajada sin señal es larga y pisaba "Uso
    // interno": si no entran juntas, va en su propio renglón, arriba.
    if (pdf.getTextWidth(internalUse) + pdf.getTextWidth(inline) + 3 <= width) {
      pdf.text(inline, right, PHONE.height - 4.5, { align: 'right' })
    } else {
      pdf.text(reference, right, PHONE.height - 7, { align: 'right' })
      pdf.text(counter, right, PHONE.height - 4.5, { align: 'right' })
    }
  }
  return pdf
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

/**
 * Tabla genérica de exportación (participantes, ingresos, incidencias): A4
 * apaisado, encabezado repetido en cada hoja, "uso interno" y numeración.
 * `columns` = [[etiqueta, peso]]: el ancho útil se reparte por peso.
 */
export function createExportTablePdf({ title, eventTitle, columns, rows, summary, notes = [], locale, t }) {
  const usableWidth = 297 - 2 * MARGIN
  const totalWeight = columns.reduce((sum, [, weight]) => sum + weight, 0) || 1
  return createSecurityTablePdf({
    title,
    event: eventTitle,
    columns: columns.map(([label, weight]) => [label, (weight / totalWeight) * usableWidth]),
    rows,
    summary,
    notes,
    locale,
    t,
  })
}

/**
 * Listado oficial de contingencia: arma las filas de la partición, calcula su
 * huella, lo registra en el servidor (número, versión, código de
 * verificación; reemplaza al anterior de la misma partición) y descarga el
 * PDF. Sin señal o sin permiso para registrar, sale igual con referencia
 * LOCAL y la leyenda "no registrado": el papel es justamente para cuando
 * falla todo lo demás.
 */
export async function downloadCheckinListPdf(options) {
  const now = options.now ?? new Date()
  const { digestRows, total } = buildCheckinChecklist({ ...options, now })
  const cutoffAt = new Date(options.snapshot ?? now).toISOString()
  let listMeta = {
    reference: localListReference({ eventSlug: options.eventSlug, partition: options.partition, now }),
    registered: false,
    version: null,
    verificationCode: null,
    qrDataUrl: null,
  }
  if (!options.offline && options.eventSlug && options.registerList) {
    try {
      const digest = await checklistDigest(digestRows)
      const registered = await options.registerList(options.eventSlug, {
        ...(options.partition?.from ? { partition: options.partition } : {}),
        rowCount: total,
        digest,
        cutoffAt,
      })
      listMeta = {
        reference: registered.reference,
        registered: true,
        version: registered.version,
        verificationCode: registered.document?.verificationCode ?? null,
        qrDataUrl: null,
      }
      if (registered.document?.verifyUrl && options.makeQr) {
        listMeta.qrDataUrl = await options.makeQr(registered.document.verifyUrl).catch(() => null)
      }
    } catch {
      // Se imprime como LOCAL: mejor un papel sin registrar que ningún papel.
    }
  }
  // Por defecto, para leer en el teléfono; `format: 'print'` da el A4
  // apaisado con columnas para anotar a mano y la hoja de incidencias.
  const print = options.format === 'print'
  const pdf = print
    ? createCheckinListPdf({ ...options, now, listMeta })
    : createCheckinListPhonePdf({ ...options, now, listMeta })
  const partSuffix = options.partition?.from ? `-${options.partition.from}${options.partition.to}` : ''
  downloadBlob(
    pdf.output('blob'),
    fileName(`listado-oficial${partSuffix}${print ? '-a4' : '-telefono'}`.toLowerCase(), options.eventSlug),
  )
  return listMeta
}

export function downloadSecurityRosterPdf(options) {
  return downloadBlob(
    createSecurityRosterPdf(options).output('blob'),
    fileName('equipo-seguridad', options.eventSlug),
  )
}
