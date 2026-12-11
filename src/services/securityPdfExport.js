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
      .replace(/[–—−]/g, '-')
      .replace(/…/g, '...')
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
  badge = null,
  footerRef = null,
  blankTable = null,
  strongColumn = null,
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
      return pdf.splitTextToSize(pdfText(values[index]), columnWidth - 2 * CELL_PADDING)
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

/**
 * Tipo de entrada para el papel: sin la aclaración entre paréntesis
 * ("Público general 1 día (incluye el ingreso…)" → "Público general 1 día").
 * Los días ya tienen su columna y la aclaración estiraba la fila a seis
 * renglones.
 */
export function paperTypeLabel(label) {
  const text = String(label ?? '')
  const short = text.replace(/\s*\([^)]*\)?\s*$/, '').trim()
  return short || text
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
  const counts = { done: 0, ready: 0, unpaid: 0, blocked: 0 }
  const tableRows = []
  const digestRows = []
  let letter = null
  let order = 0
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
    order += 1
    const reference = checklistRowReference(row)
    const documentTail = String(row.document ?? '')
      .replace(/[^a-z0-9]/gi, '')
      .slice(-4)
    tableRows.push({
      mark: state === 'done' ? 'done' : state === 'ready' ? null : 'blocked',
      muted: state === 'unpaid' || state === 'blocked',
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
        local ? t('admin.securityPdf.localAdmission') : t(`admin.checkinApp.rowState.${state}`),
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
      blocked: counts.unpaid + counts.blocked,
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
 * queda del tamaño de la de una app. Una persona por bloque, de arriba abajo:
 * el nombre grande con su estado a la derecha (lo que se busca y lo que se
 * decide) y debajo el DNI, la referencia y qué le habilita. Mismas filas, mismo
 * orden y mismo registro que el A4: sólo cambia cómo se dibuja.
 */
// 90 × 190 mm: la proporción de una pantalla, así cada hoja es una pantalla
// y hay pocos cortes al deslizar.
const PHONE = Object.freeze({ width: 90, height: 190, margin: 5 })
const PHONE_INK = '#16202b'
const PHONE_MUTED = '#4a5868'
const PHONE_RULE = '#d5dbe3'
const PHONE_BAND = '#e3e8ee'
// Estado: verde si puede pasar, rojo si no; quien ya entró, en tinta.
const PHONE_STATE_COLOR = Object.freeze({ ready: '#17663a', done: PHONE_INK, blocked: '#a12a2a' })
const PT = 0.3528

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
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [PHONE.width, PHONE.height], compress: true })
  pdf.setProperties({ title, subject: eventTitle || eventSlug, creator: BRAND })
  const left = PHONE.margin
  const right = PHONE.width - PHONE.margin
  const width = right - left
  const bottom = PHONE.height - PHONE.margin - 5
  const lineHeight = (size) => size * PT * 1.22
  let y = PHONE.margin

  const fit = (text, size, style, maxWidth) => {
    pdf.setFont('helvetica', style).setFontSize(size)
    return pdf.splitTextToSize(pdfText(text), maxWidth)
  }
  const write = (lines, size, style, color, x = left) => {
    pdf.setFont('helvetica', style).setFontSize(size).setTextColor(color)
    for (const line of lines) {
      y += lineHeight(size)
      pdf.text(line, x, y - lineHeight(size) * 0.22)
    }
  }

  // Primera hoja: qué listado es, de cuándo y cómo se lee.
  write([BRAND], 7, 'normal', PHONE_MUTED)
  y += 0.6
  write(fit(title, 13, 'bold', width), 13, 'bold', PHONE_INK)
  write(fit(eventTitle || eventSlug, 9.5, 'normal', width), 9.5, 'normal', PHONE_INK)
  y += 1.4
  const qrSize = listMeta?.qrDataUrl ? 17 : 0
  const metaTop = y
  if (listMeta) {
    const metaWidth = width - (qrSize ? qrSize + 2 : 0)
    write(fit(listMeta.reference, 8.5, 'bold', metaWidth), 8.5, 'bold', PHONE_INK)
    const metaLines = [
      listMeta.registered
        ? t('admin.securityPdf.listVersion', { version: listMeta.version, range: rangeLabel })
        : t('admin.securityPdf.listUnregistered', { range: rangeLabel }),
      t('admin.securityPdf.listCutoff', { date: dateLabel(cutoff, locale) }),
      listMeta.verificationCode
        ? t('admin.securityPdf.listCode', { code: listMeta.verificationCode })
        : t('admin.securityPdf.listCodeMissing'),
    ]
    for (const line of metaLines) write(fit(line, 7.5, 'normal', metaWidth), 7.5, 'normal', PHONE_MUTED)
    if (qrSize) {
      try {
        pdf.addImage(listMeta.qrDataUrl, 'PNG', right - qrSize, metaTop, qrSize, qrSize)
      } catch {
        // Sin QR el listado sirve igual: el código va impreso.
      }
      y = Math.max(y, metaTop + qrSize)
    }
    y += 1.6
  }
  write(
    fit(
      t('admin.securityPdf.checklistSummary', {
        count: total,
        done: counts.done,
        ready: counts.ready,
        blocked: counts.unpaid + counts.blocked,
        date: dateLabel(cutoff, locale),
      }),
      8.5,
      'bold',
      width,
    ),
    8.5,
    'bold',
    PHONE_INK,
  )
  y += 0.8
  const notes = [
    offline && t('admin.securityPdf.offline'),
    pendingCount > 0 && t('admin.securityPdf.pending', { count: pendingCount }),
    t('admin.securityPdf.phoneHowTo'),
    listMeta && t('admin.securityPdf.listRestricted'),
  ].filter(Boolean)
  for (const note of notes) {
    write(fit(note, 7.8, 'normal', width), 7.8, 'normal', PHONE_MUTED)
    y += 0.8
  }
  y += 2

  // Hojas siguientes: una línea con el listado y la referencia.
  const continuation = () => {
    pdf.addPage([PHONE.width, PHONE.height], 'portrait')
    y = PHONE.margin
    pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor(PHONE_INK)
    const reference = listMeta?.reference ? pdfText(listMeta.reference) : ''
    const referenceWidth = reference ? pdf.getTextWidth(reference) + 3 : 0
    pdf.text(pdf.splitTextToSize(pdfText(title), Math.max(15, width - referenceWidth))[0], left, y + 3)
    if (reference) pdf.text(reference, right, y + 3, { align: 'right' })
    y += 5
    pdf.setDrawColor(PHONE_RULE).setLineWidth(0.2).line(left, y, right, y)
    y += 1
  }

  const BOX = 4.4
  const NAME = 11
  const DETAIL = 8.8
  const nameX = left + BOX + 2.4
  for (const row of tableRows) {
    if (row.divider) {
      // La letra no queda sola al pie: necesita lugar para una persona más.
      if (y + 7 + 16 > bottom) continuation()
      pdf.setFillColor(PHONE_BAND).rect(left, y + 0.8, width, 6.4, 'F')
      pdf.setFont('helvetica', 'bold').setFontSize(12).setTextColor(PHONE_INK)
      pdf.text(pdfText(row.divider), left + 2, y + 5.6)
      y += 7.6
      continue
    }
    const [, order, name, reference, documentTail, type, category, day, stateLabel, time] = row.cells
    const state = row.mark === 'done' ? 'done' : row.mark === 'blocked' ? 'blocked' : 'ready'
    const stateText = pdfText([stateLabel, time].filter(Boolean).join(' '))
    pdf.setFont('helvetica', 'bold').setFontSize(DETAIL)
    const stateWidth = pdf.getTextWidth(stateText)
    const nameLines = fit(name, NAME, 'bold', right - nameX - stateWidth - 2.5)
    const idLine = [`N.º ${order}`, documentTail && `DNI ${documentTail}`, reference].filter(Boolean).join('  ·  ')
    const accessLines = fit([type, category, day].filter(Boolean).join(' · '), DETAIL, 'normal', right - nameX)
    const blockHeight =
      2.2 + nameLines.length * lineHeight(NAME) + lineHeight(DETAIL) * (1 + accessLines.length) + 2.2
    if (y + blockHeight > bottom) continuation()

    const top = y + 2.2
    // Casilla: tildada si ya entró, tachada si no puede entrar.
    const boxY = top + 0.2
    pdf.setLineWidth(0.3).setDrawColor(state === 'blocked' ? '#9aa5b1' : PHONE_INK).rect(left, boxY, BOX, BOX)
    if (state === 'done') {
      pdf.setLineWidth(0.55).setDrawColor(PHONE_INK)
      pdf.line(left + 0.9, boxY + 2.3, left + 1.9, boxY + 3.4)
      pdf.line(left + 1.9, boxY + 3.4, left + 3.6, boxY + 1)
    } else if (state === 'blocked') {
      pdf.line(left, boxY + BOX, left + BOX, boxY)
    }
    pdf.setFont('helvetica', 'bold').setFontSize(DETAIL).setTextColor(PHONE_STATE_COLOR[state])
    pdf.text(stateText, right, top + lineHeight(NAME) * 0.78, { align: 'right' })

    y = top
    write(nameLines, NAME, 'bold', row.muted ? PHONE_MUTED : PHONE_INK, nameX)
    write(fit(idLine, DETAIL, 'normal', right - nameX), DETAIL, 'normal', PHONE_INK, nameX)
    write(accessLines, DETAIL, 'normal', PHONE_MUTED, nameX)
    y += 2.2
    pdf.setDrawColor(PHONE_RULE).setLineWidth(0.15).line(left, y, right, y)
  }

  const pages = pdf.getNumberOfPages()
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page).setFont('helvetica', 'normal').setFontSize(6.5).setTextColor(PHONE_MUTED)
    pdf.text(t('admin.securityPdf.internalUse'), left, PHONE.height - PHONE.margin)
    pdf.text(`${page} / ${pages}`, right, PHONE.height - PHONE.margin, { align: 'right' })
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
