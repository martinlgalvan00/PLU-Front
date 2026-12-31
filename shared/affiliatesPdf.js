/**
 * affiliatesPdf.js — PLU ARG
 *
 * Plantilla oficial del padrón completo de afiliados en PDF (A4 apaisado).
 * Compartida entre el navegador (botón de descarga en Admin > Afiliaciones) y
 * el script local de escritorio (`scripts/export-affiliates-pdf.mjs`), así los
 * dos producen exactamente el mismo documento con las mismas reglas de estado
 * operativo en horario de Argentina.
 *
 * Uso interno: incluye DNI completo, email y teléfono.
 */
import { jsPDF } from 'jspdf'
import { withPdfSafeText } from './pdfSafeText.js'

const ARG_TIME_ZONE = 'America/Argentina/Buenos_Aires'
const DAY_MS = 24 * 60 * 60 * 1000
const EXPIRING_WITHIN_DAYS = 30
export const BRAND = 'POWERLIFTING UNITED ARGENTINA'

// A4 apaisado: 297 × 210 mm, margen 12 mm → ancho útil 273 mm.
const PAGE = Object.freeze({ width: 297, height: 210, margin: 12 })
const USABLE_WIDTH = PAGE.width - PAGE.margin * 2
const CELL_PAD = 1.8
const LINE_HEIGHT = 3.7
const MAX_CELL_LINES = 18

// Paleta sobria alineada a PLU ARG (palette.css) en hex para jsPDF.
export const COLOR = Object.freeze({
  midnight: '#101e30',
  national: '#194f91',
  celeste: '#75bfea',
  ink: '#16202b',
  muted: '#4a5868',
  faint: '#6b7785',
  rule: '#d5dbe3',
  zebra: '#f4f6f9',
  band: '#e6ebf1',
  summaryBg: '#f6f8fb',
  active: '#17663a',
  expiring: '#8a4b00',
  scheduled: '#1d5687',
  pending: '#8a4b00',
  expired: '#a12a2a',
  cancelled: '#5c6876',
})

// Anchos exactos en mm (suman 273 mm = USABLE_WIDTH), calibrados para que DNI,
// código de socio completo, vigencia, email estándar y teléfono +549 entren en
// un solo renglón sin cortes a mitad de número.
export const AFFILIATES_PDF_COLUMNS = Object.freeze([
  { key: 'order', width: 8, align: 'center', fontSize: 7.8 },
  { key: 'athlete', width: 38, bold: true, fontSize: 8 },
  { key: 'document', width: 17.5, mono: true, fontSize: 7.4 },
  { key: 'memberCode', width: 33.5, mono: true, fontSize: 6.6 },
  { key: 'gym', width: 27, fontSize: 7.8 },
  { key: 'divisionCategory', width: 23.5, fontSize: 7.6 },
  { key: 'status', width: 21.5, status: true, fontSize: 7.8 },
  { key: 'validity', width: 31, fontSize: 7.4 },
  { key: 'email', width: 47.5, fontSize: 7.2 },
  { key: 'phone', width: 25.5, fontSize: 7.5 },
])

const COPY = Object.freeze({
  es: {
    title: 'Padrón de Afiliados',
    updated: 'Actualizado',
    scopeAll: 'Alcance: Todos los afiliados registrados',
    scopeFiltered: 'Filtros activos',
    truncatedNotice:
      'Aviso: se alcanzó el límite máximo de filas del reporte; filtrá el padrón para dividir la descarga.',
    internalNotice:
      'Documento de uso interno · Contiene datos personales (DNI, email y teléfono).',
    footerLeft: 'Powerlifting United Argentina · Uso interno (datos personales)',
    continued: 'Padrón de Afiliados (cont.)',
    empty: 'No hay afiliados registrados para los criterios seleccionados.',
    pageOf: (page, total) => `Página ${page} / ${total}`,
    summary: {
      total: 'Total',
      active: 'Activas',
      expiringSoon: 'Por vencer (30 d)',
      scheduled: 'Programadas',
      pending: 'Pendientes',
      inactive: 'Vencidas / Baja',
    },
    columns: {
      order: 'N.º',
      athlete: 'Atleta',
      document: 'DNI',
      memberCode: 'Código de socio',
      gym: 'Gimnasio',
      divisionCategory: 'División / Cat.',
      status: 'Estado',
      validity: 'Vigencia',
      email: 'Email',
      phone: 'Teléfono',
    },
    status: {
      activa: 'Activa',
      activa_expiring: 'Activa (por vencer)',
      programada: 'Programada',
      vencida: 'Vencida',
      pendiente_pago: 'Pendiente de pago',
      cancelada: 'Cancelada',
      reembolsada: 'Reembolsada',
      inactiva: 'Inactiva',
    },
    yearFallback: (year) => (year ? `Año ${year}` : '—'),
    filterLabels: {
      query: 'Búsqueda',
      status: 'Estado',
      expiring: 'Por vencer (30 d)',
      registeredToTournament: 'Inscripto a torneo',
      documentsPending: 'Legajo DNI pendiente',
      gym: 'Gimnasio',
      division: 'División',
    },
  },
  en: {
    title: 'Affiliates Roster',
    updated: 'Updated',
    scopeAll: 'Scope: All registered affiliates',
    scopeFiltered: 'Active filters',
    truncatedNotice:
      'Notice: maximum report row limit reached; narrow the filters to split the download.',
    internalNotice:
      'Internal use only · Contains personal data (ID document, email, and phone).',
    footerLeft: 'Powerlifting United Argentina · Internal use (personal data)',
    continued: 'Affiliates Roster (cont.)',
    empty: 'No affiliates found for the selected criteria.',
    pageOf: (page, total) => `Page ${page} / ${total}`,
    summary: {
      total: 'Total',
      active: 'Active',
      expiringSoon: 'Expiring (30d)',
      scheduled: 'Scheduled',
      pending: 'Pending',
      inactive: 'Expired / Inactive',
    },
    columns: {
      order: '#',
      athlete: 'Athlete',
      document: 'ID',
      memberCode: 'Member code',
      gym: 'Gym',
      divisionCategory: 'Division / Cat.',
      status: 'Status',
      validity: 'Validity',
      email: 'Email',
      phone: 'Phone',
    },
    status: {
      activa: 'Active',
      activa_expiring: 'Active (expiring)',
      programada: 'Scheduled',
      vencida: 'Expired',
      pendiente_pago: 'Pending payment',
      cancelada: 'Cancelled',
      reembolsada: 'Refunded',
      inactiva: 'Inactive',
    },
    yearFallback: (year) => (year ? `Year ${year}` : '—'),
    filterLabels: {
      query: 'Search',
      status: 'Status',
      expiring: 'Expiring soon (30d)',
      registeredToTournament: 'Registered to meet',
      documentsPending: 'ID dossier pending',
      gym: 'Gym',
      division: 'Division',
    },
  },
})

function normalizeText(value) {
  if (!value) return ''
  return String(value)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

function normalizeFacet(value) {
  return normalizeText(value)
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
}

function argentinaDateKey(date = new Date()) {
  const parsed = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(parsed.getTime())) return ''
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: ARG_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(parsed)
      .map((part) => [part.type, part.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}

function toCalendarDateKey(value) {
  if (!value) return ''
  const raw = String(value).trim()
  const isoDate = /^(\d{4}-\d{2}-\d{2})/.exec(raw)
  if (isoDate) return isoDate[1]
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return ''
  return argentinaDateKey(parsed)
}

function utcDayMs(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return Number.NaN
  return Date.parse(`${dateKey}T00:00:00Z`)
}

function formatCalendarDate(value) {
  const key = toCalendarDateKey(value)
  if (!key) return ''
  const [year, month, day] = key.split('-')
  return `${day}/${month}/${year}`
}

export function formatTimestamp(value, locale = 'es') {
  const date = value ? new Date(value) : new Date()
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-AR', {
    timeZone: ARG_TIME_ZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

function initialLetter(name) {
  const first = String(name ?? '')
    .trim()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .charAt(0)
    .toUpperCase()
  return /[A-Z]/.test(first) ? first : '#'
}

function cleanValue(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

function clampLines(lines) {
  if (lines.length <= MAX_CELL_LINES) return lines
  const kept = lines.slice(0, MAX_CELL_LINES)
  kept[MAX_CELL_LINES - 1] = `${String(kept[MAX_CELL_LINES - 1]).slice(0, -3).trimEnd()}...`
  return kept
}

/**
 * Estado operativo de una afiliación usando la fecha calendario de Argentina.
 * Replica la lógica de `membershipService.projectMembershipStatus`.
 */
export function resolveAffiliateOperationalStatus(
  membership,
  today = new Date(),
  withinDays = EXPIRING_WITHIN_DAYS,
) {
  const rawStatus = String(membership?.status ?? '').trim()
  if (rawStatus === 'cancelada') {
    return { lifecycle: 'cancelled', operationalStatus: 'cancelada', expiringSoon: false }
  }
  if (rawStatus === 'reembolsada') {
    return { lifecycle: 'refunded', operationalStatus: 'reembolsada', expiringSoon: false }
  }
  if (rawStatus === 'pendiente_pago') {
    return { lifecycle: 'pending_payment', operationalStatus: 'pendiente_pago', expiringSoon: false }
  }
  if (rawStatus === 'vencida') {
    return { lifecycle: 'expired', operationalStatus: 'vencida', expiringSoon: false }
  }
  if (rawStatus !== 'activa') {
    return {
      lifecycle: 'inactive',
      operationalStatus: rawStatus || 'inactiva',
      expiringSoon: false,
    }
  }

  const todayKey = argentinaDateKey(today)
  const startKey = toCalendarDateKey(membership?.startDate ?? membership?.start_date)
  const expirationKey = toCalendarDateKey(membership?.expirationDate ?? membership?.expiration_date)
  const todayMs = utcDayMs(todayKey)
  const expirationMs = utcDayMs(expirationKey)

  if (startKey && startKey > todayKey) {
    return { lifecycle: 'scheduled', operationalStatus: 'programada', expiringSoon: false }
  }
  if (!Number.isFinite(expirationMs)) {
    return { lifecycle: 'inactive', operationalStatus: 'inactiva', expiringSoon: false }
  }
  if (expirationMs < todayMs) {
    return { lifecycle: 'expired', operationalStatus: 'vencida', expiringSoon: false }
  }
  const diffDays = (expirationMs - todayMs) / DAY_MS
  if (diffDays <= withinDays) {
    return { lifecycle: 'expiring', operationalStatus: 'activa', expiringSoon: true }
  }
  return { lifecycle: 'current', operationalStatus: 'activa', expiringSoon: false }
}

/**
 * Aplica los mismos filtros de `MembershipsSection` sobre el padrón completo.
 */
export function filterAffiliateRosterRows(rows = [], filters = null, today = new Date()) {
  if (!filters) return rows
  const query = normalizeText(filters.query)
  const status = filters.status && filters.status !== 'all' ? filters.status : null
  const expiringOnly = filters.expiring === 'soon'
  const tournamentOnly = filters.registeredToTournament === 'yes'
  const documentsPendingOnly = filters.documentsPending === true
  const gym = filters.gym && filters.gym !== 'all' ? normalizeFacet(filters.gym) : null
  const division =
    filters.division && filters.division !== 'all' ? normalizeFacet(filters.division) : null

  return rows.filter((item) => {
    const projected = resolveAffiliateOperationalStatus(item, today)
    if (status && projected.operationalStatus !== status) return false
    if (expiringOnly && !(projected.operationalStatus === 'activa' && projected.expiringSoon)) {
      return false
    }
    if (tournamentOnly && item.hasTournamentRegistration !== true) return false
    if (documentsPendingOnly && item.documentsComplete === true) return false

    const athlete = item.athlete ?? item
    if (gym && normalizeFacet(athlete.gym) !== gym) return false
    if (division && normalizeFacet(athlete.division) !== division) return false

    if (query) {
      const haystack = [
        athlete.fullName ?? athlete.full_name,
        athlete.documentId ?? athlete.document_id,
        athlete.gym,
        athlete.email,
        item.memberCode ?? item.member_code,
      ]
        .filter(Boolean)
        .map(normalizeText)
        .join(' ')
      if (!haystack.includes(query)) return false
    }
    return true
  })
}

export function describeActiveAffiliateFilters(filters = null, locale = 'es') {
  if (!filters) return ''
  const copy = COPY[locale === 'en' ? 'en' : 'es']
  const parts = []
  if (cleanValue(filters.query)) {
    parts.push(`${copy.filterLabels.query}: "${cleanValue(filters.query)}"`)
  }
  if (filters.status && filters.status !== 'all') {
    const label = copy.status[filters.status] ?? filters.status
    parts.push(`${copy.filterLabels.status}: ${label}`)
  }
  if (filters.expiring === 'soon') {
    parts.push(copy.filterLabels.expiring)
  }
  if (filters.registeredToTournament === 'yes') {
    parts.push(copy.filterLabels.registeredToTournament)
  }
  if (filters.documentsPending === true) {
    parts.push(copy.filterLabels.documentsPending)
  }
  if (filters.gym && filters.gym !== 'all') {
    parts.push(`${copy.filterLabels.gym}: ${filters.gymLabel || filters.gym}`)
  }
  if (filters.division && filters.division !== 'all') {
    parts.push(`${copy.filterLabels.division}: ${filters.divisionLabel || filters.division}`)
  }
  return parts.join(' · ')
}

function statusToneColor(operationalStatus, expiringSoon) {
  if (operationalStatus === 'activa') return expiringSoon ? COLOR.expiring : COLOR.active
  if (operationalStatus === 'programada') return COLOR.scheduled
  if (operationalStatus === 'pendiente_pago') return COLOR.pending
  if (operationalStatus === 'vencida') return COLOR.expired
  return COLOR.cancelled
}

/**
 * Normaliza, filtra, ordena A–Z por nombre y calcula los totales del padrón.
 * Función pura, testeable sin renderizar PDF.
 */
export function prepareAffiliateRosterRows(
  rawRows = [],
  { locale = 'es', today = new Date(), filters = null } = {},
) {
  const copy = COPY[locale === 'en' ? 'en' : 'es']
  const filtered = filterAffiliateRosterRows(rawRows, filters, today)

  const summary = {
    total: 0,
    active: 0,
    expiringSoon: 0,
    scheduled: 0,
    pendingPayment: 0,
    expired: 0,
    cancelled: 0,
    refunded: 0,
    inactive: 0,
  }

  const normalized = filtered.map((item) => {
    const athlete = item.athlete ?? item
    const fullName = cleanValue(athlete.fullName ?? athlete.full_name) || '—'
    const documentId = cleanValue(athlete.documentId ?? athlete.document_id) || '—'
    const memberCode = cleanValue(item.memberCode ?? item.member_code) || '—'
    const gym = cleanValue(athlete.gym) || '—'
    const division = cleanValue(athlete.division)
    const category = cleanValue(athlete.category)
    const divisionCategory = [division, category].filter(Boolean).join(' · ') || '—'
    const email = cleanValue(athlete.email) || '—'
    const phone = cleanValue(athlete.phone) || '—'
    const startFormatted = formatCalendarDate(item.startDate ?? item.start_date)
    const expFormatted = formatCalendarDate(item.expirationDate ?? item.expiration_date)
    const validity =
      startFormatted && expFormatted
        ? `${startFormatted} - ${expFormatted}`
        : expFormatted || startFormatted || copy.yearFallback(item.year)

    const { lifecycle, operationalStatus, expiringSoon } = resolveAffiliateOperationalStatus(
      item,
      today,
    )
    const statusKey =
      operationalStatus === 'activa' && expiringSoon ? 'activa_expiring' : operationalStatus
    const statusLabel = copy.status[statusKey] ?? operationalStatus

    summary.total += 1
    if (operationalStatus === 'activa') {
      summary.active += 1
      if (expiringSoon) summary.expiringSoon += 1
    } else if (operationalStatus === 'programada') {
      summary.scheduled += 1
    } else if (operationalStatus === 'pendiente_pago') {
      summary.pendingPayment += 1
    } else if (operationalStatus === 'vencida') {
      summary.expired += 1
      summary.inactive += 1
    } else if (operationalStatus === 'cancelada') {
      summary.cancelled += 1
      summary.inactive += 1
    } else if (operationalStatus === 'reembolsada') {
      summary.refunded += 1
      summary.inactive += 1
    } else {
      summary.inactive += 1
    }

    return {
      id: item.id,
      letter: initialLetter(fullName),
      athlete: fullName,
      document: documentId,
      memberCode,
      gym,
      divisionCategory,
      status: statusLabel,
      statusColor: statusToneColor(operationalStatus, expiringSoon),
      operationalStatus,
      lifecycle,
      expiringSoon,
      validity,
      email,
      phone,
      year: item.year ?? null,
    }
  })

  normalized.sort(
    (left, right) =>
      left.athlete.localeCompare(right.athlete, 'es', { sensitivity: 'base' }) ||
      left.memberCode.localeCompare(right.memberCode, 'es', { numeric: true }) ||
      String(right.year ?? '').localeCompare(String(left.year ?? '')),
  )

  return {
    rows: normalized.map((row, index) => ({ ...row, order: index + 1 })),
    summary,
  }
}

export function affiliatesRosterFileName(
  now = new Date(),
  { filtered = false, extension = 'pdf' } = {},
) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: ARG_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  )
  const stamp = `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}`
  return `padron-afiliados-plu${filtered ? '-filtrado' : ''}-${stamp}.${extension}`
}

/**
 * Construye el documento jsPDF del padrón oficial de afiliados.
 * Funciona tanto en el navegador como en Node.js.
 */
export function buildAffiliatesRosterPdf(
  rawRows = [],
  {
    locale = 'es',
    generatedAt = new Date(),
    filters = null,
    truncated = false,
    compress = true,
    logoDataUrl = null,
  } = {},
) {
  const lang = locale === 'en' ? 'en' : 'es'
  const copy = COPY[lang]
  const { rows, summary } = prepareAffiliateRosterRows(rawRows, {
    locale: lang,
    today: generatedAt,
    filters,
  })
  const filterDescription = describeActiveAffiliateFilters(filters, lang)
  const updatedText = formatTimestamp(generatedAt, lang)

  const pdf = withPdfSafeText(
    new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress }),
  )
  pdf.setProperties({
    title: copy.title,
    subject: `${BRAND} - ${copy.title}`,
    creator: BRAND,
  })

  const left = PAGE.margin
  const right = PAGE.width - PAGE.margin
  const bottom = PAGE.height - 15

  const cols = AFFILIATES_PDF_COLUMNS.map((col, index) => ({
    ...col,
    label: copy.columns[col.key],
    x: left + AFFILIATES_PDF_COLUMNS.slice(0, index).reduce((acc, prev) => acc + prev.width, 0),
  }))

  function drawTableHeader(y) {
    const headerHeight = 7
    pdf.setFillColor(COLOR.midnight).rect(left, y, USABLE_WIDTH, headerHeight, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor('#ffffff')
    for (const col of cols) {
      if (col.align === 'center') {
        pdf.text(col.label, col.x + col.width / 2, y + 4.7, { align: 'center' })
      } else {
        pdf.text(col.label, col.x + CELL_PAD, y + 4.7)
      }
    }
    return y + headerHeight
  }

  function drawFirstPageHeader() {
    // Franja superior fina de marca.
    pdf.setFillColor(COLOR.midnight).rect(0, 0, PAGE.width, 3.2, 'F')
    pdf.setFillColor(COLOR.celeste).rect(0, 3.2, PAGE.width, 0.8, 'F')

    let y = PAGE.margin
    let titleX = left
    if (logoDataUrl) {
      // PLU Official Letterhead Logo (blanco + oro sobre transparente, ratio 3.435:1):
      // va montado sobre un sello medianoche PLU (#101e30) para contraste perfecto en papel.
      try {
        pdf.setFillColor(COLOR.midnight).roundedRect(left, y - 3, 40, 13, 1.8, 1.8, 'F')
        pdf.addImage(logoDataUrl, 'PNG', left + 2.2, y - 1.7, 35.6, 10.4)
        titleX = left + 44
      } catch {
        // Si el logo falla en un entorno sin canvas, el PDF sigue con texto.
      }
    }

    pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor(COLOR.national)
    pdf.text(BRAND, titleX, y + 1.5)

    pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(COLOR.muted)
    pdf.text(`${copy.updated}: ${updatedText} (ARG)`, right, y + 1.5, { align: 'right' })

    y += 7.8
    pdf.setFont('helvetica', 'bold').setFontSize(17).setTextColor(COLOR.ink)
    pdf.text(copy.title, titleX, y)

    const scopeLine = filterDescription
      ? `${copy.scopeFiltered}: ${filterDescription}`
      : copy.scopeAll
    pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(COLOR.muted)
    const scopeLines = pdf.splitTextToSize(scopeLine, USABLE_WIDTH)
    y += 5
    pdf.text(scopeLines, left, y)
    y += scopeLines.length * 4 + 1.5

    // Barra compacta de resumen numérico.
    const stats = [
      { label: copy.summary.total, value: summary.total, color: COLOR.ink },
      { label: copy.summary.active, value: summary.active, color: COLOR.active },
      { label: copy.summary.expiringSoon, value: summary.expiringSoon, color: COLOR.expiring },
      { label: copy.summary.scheduled, value: summary.scheduled, color: COLOR.scheduled },
      { label: copy.summary.pending, value: summary.pendingPayment, color: COLOR.pending },
      { label: copy.summary.inactive, value: summary.inactive, color: COLOR.expired },
    ]
    const boxGap = 2.5
    const boxWidth = (USABLE_WIDTH - boxGap * (stats.length - 1)) / stats.length
    const boxHeight = 12.5
    stats.forEach((stat, index) => {
      const bx = left + index * (boxWidth + boxGap)
      pdf
        .setFillColor(COLOR.summaryBg)
        .setDrawColor(COLOR.rule)
        .setLineWidth(0.2)
        .roundedRect(bx, y, boxWidth, boxHeight, 1.4, 1.4, 'FD')
      pdf.setFont('helvetica', 'bold').setFontSize(11.5).setTextColor(stat.color)
      pdf.text(String(stat.value), bx + 3, y + 5.7)
      pdf.setFont('helvetica', 'normal').setFontSize(7.2).setTextColor(COLOR.muted)
      pdf.text(stat.label, bx + 3, y + 10.3)
    })
    y += boxHeight + 3.5

    pdf.setFont('helvetica', 'normal').setFontSize(7.8).setTextColor(COLOR.faint)
    pdf.text(copy.internalNotice, left, y)
    y += 3.8

    if (truncated) {
      pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor(COLOR.expiring)
      pdf.text(copy.truncatedNotice, left, y)
      y += 4.2
    }

    return drawTableHeader(y + 1)
  }

  function drawContinuationHeader() {
    pdf.addPage('a4', 'landscape')
    pdf.setFillColor(COLOR.midnight).rect(0, 0, PAGE.width, 2, 'F')
    const y = PAGE.margin
    pdf.setFont('helvetica', 'bold').setFontSize(10).setTextColor(COLOR.ink)
    pdf.text(copy.continued, left, y + 1)
    pdf.setFont('helvetica', 'normal').setFontSize(8).setTextColor(COLOR.muted)
    pdf.text(`${copy.updated}: ${updatedText} (ARG)`, right, y + 1, { align: 'right' })
    return drawTableHeader(y + 4)
  }

  function drawLetterBand(letter, y) {
    const bandHeight = 5.4
    pdf.setFillColor(COLOR.band).rect(left, y, USABLE_WIDTH, bandHeight, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor(COLOR.midnight)
    pdf.text(letter, left + CELL_PAD, y + 3.9)
    return y + bandHeight
  }

  let y = drawFirstPageHeader()

  if (rows.length === 0) {
    pdf.setFont('helvetica', 'normal').setFontSize(10).setTextColor(COLOR.muted)
    pdf.text(copy.empty, left, y + 8)
  } else {
    let currentLetter = null
    let shade = false

    for (const row of rows) {
      const preparedCells = cols.map((col) => {
        const fontFamily = col.mono ? 'courier' : 'helvetica'
        const fontStyle = col.bold || col.status ? 'bold' : 'normal'
        const fontSize = col.fontSize ?? 7.8
        pdf.setFont(fontFamily, fontStyle).setFontSize(fontSize)
        const rawText = col.key === 'order' ? String(row.order) : String(row[col.key] ?? '—')
        const lines = clampLines(pdf.splitTextToSize(rawText, col.width - CELL_PAD * 2))
        return { col, fontFamily, fontStyle, fontSize, lines }
      })

      const maxLines = Math.max(...preparedCells.map((cell) => cell.lines.length))
      const rowHeight = Math.max(6.2, maxLines * LINE_HEIGHT + 2.4)
      const opensLetter = row.letter !== currentLetter
      const neededHeight = rowHeight + (opensLetter ? 5.4 : 0)

      if (y + neededHeight > bottom) {
        y = drawContinuationHeader()
        if (!opensLetter && currentLetter) {
          y = drawLetterBand(`${currentLetter} (cont.)`, y)
          shade = false
        }
      }

      if (opensLetter) {
        currentLetter = row.letter
        y = drawLetterBand(currentLetter, y)
        shade = false
      }

      if (shade) {
        pdf.setFillColor(COLOR.zebra).rect(left, y, USABLE_WIDTH, rowHeight, 'F')
      }
      shade = !shade

      for (const cell of preparedCells) {
        const { col, fontFamily, fontStyle, fontSize, lines } = cell
        const color =
          col.status
            ? row.statusColor
            : col.key === 'order' || col.key === 'email' || col.key === 'phone'
              ? COLOR.muted
              : COLOR.ink
        pdf.setFont(fontFamily, fontStyle).setFontSize(fontSize).setTextColor(color)
        if (col.align === 'center') {
          pdf.text(lines[0] ?? '', col.x + col.width / 2, y + 4.3, { align: 'center' })
        } else {
          lines.forEach((line, lineIndex) => {
            pdf.text(line, col.x + CELL_PAD, y + 4.3 + lineIndex * LINE_HEIGHT)
          })
        }
      }

      y += rowHeight
      pdf.setDrawColor(COLOR.rule).setLineWidth(0.15).line(left, y, right, y)
    }
  }

  const totalPages = pdf.getNumberOfPages()
  for (let page = 1; page <= totalPages; page += 1) {
    pdf.setPage(page)
    pdf.setDrawColor(COLOR.rule).setLineWidth(0.2).line(left, PAGE.height - 12.5, right, PAGE.height - 12.5)
    pdf.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(COLOR.faint)
    pdf.text(copy.footerLeft, left, PAGE.height - 8.5)
    pdf.text(`${copy.updated}: ${updatedText}`, PAGE.width / 2, PAGE.height - 8.5, {
      align: 'center',
    })
    pdf.text(copy.pageOf(page, totalPages), right, PAGE.height - 8.5, { align: 'right' })
  }

  return pdf
}
