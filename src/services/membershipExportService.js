/**
 * membershipExportService.js — PLU ARG
 *
 * Descarga del padrón completo de afiliados (PDF, Excel .xlsx y CSV),
 * Reporte Ejecutivo en PDF e historial auditado de exportaciones.
 *
 * Consulta `GET /api/exports/memberships?format=...` para traer TODAS las
 * afiliaciones actualizadas de la base (sin el tope de 400 del snapshot del
 * panel) y deja registro en `domain_audit_logs`. En modo demo usa el array en
 * memoria. `jspdf` y `write-excel-file` se cargan de forma diferida al exportar.
 */
import { env } from '../config/env.js'
import { apiGet, apiPost } from '../lib/api.js'
import { fetchDashboardMetrics } from './dashboardMetricsApi.js'
import { createCsv, downloadBlob } from './exportService.js'
import officialLogoUrl from '../assets/PLU Official Letterhead Logo.png'

let cachedLogoPromise = null

/** Carga el logo oficial de PLU como data URL PNG una sola vez por sesión. */
export async function loadOfficialLogoDataUrl() {
  if (typeof window === 'undefined' || typeof FileReader === 'undefined') return null
  if (!cachedLogoPromise) {
    cachedLogoPromise = fetch(officialLogoUrl)
      .then((res) => (res.ok ? res.blob() : null))
      .then(
        (blob) =>
          new Promise((resolve) => {
            if (!blob) {
              resolve(null)
              return
            }
            const reader = new FileReader()
            reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null)
            reader.onerror = () => resolve(null)
            reader.readAsDataURL(blob)
          }),
      )
      .catch(() => null)
  }
  return cachedLogoPromise
}

export function fetchMembershipsExportDataset(format = 'pdf') {
  return apiGet(`/api/exports/memberships?format=${encodeURIComponent(format)}`)
}

export function fetchExportHistory() {
  if (env.demoMode) return Promise.resolve({ entries: [] })
  return apiGet('/api/exports/history')
}

async function resolveMembershipsDataset(format, fallbackRows) {
  if (env.demoMode && Array.isArray(fallbackRows)) {
    const nowIso = new Date().toISOString()
    return {
      generatedAt: nowIso,
      cutoff: nowIso,
      total: fallbackRows.length,
      truncated: false,
      rows: fallbackRows,
    }
  }
  return fetchMembershipsExportDataset(format)
}

/**
 * Descarga la plantilla PDF actualizada del padrón de afiliados.
 */
export async function downloadAffiliatesPdf({
  locale = 'es',
  filters = null,
  fallbackRows = null,
} = {}) {
  const [dataset, logoDataUrl, pdfModule] = await Promise.all([
    resolveMembershipsDataset('pdf', fallbackRows),
    loadOfficialLogoDataUrl(),
    import('../../shared/affiliatesPdf.js'),
  ])

  const rawRows = Array.isArray(dataset?.rows) ? dataset.rows : []
  const generatedAt = dataset?.generatedAt ?? dataset?.cutoff ?? new Date().toISOString()
  const truncated = Boolean(dataset?.truncated)

  const { affiliatesRosterFileName, buildAffiliatesRosterPdf, prepareAffiliateRosterRows } =
    pdfModule

  const { rows: prepared } = prepareAffiliateRosterRows(rawRows, {
    locale,
    today: generatedAt,
    filters,
  })

  if (prepared.length === 0) {
    return { count: 0, total: rawRows.length, truncated, empty: true, generatedAt }
  }

  const pdf = buildAffiliatesRosterPdf(rawRows, {
    locale,
    generatedAt,
    filters,
    truncated,
    logoDataUrl,
  })
  const fileName = affiliatesRosterFileName(new Date(generatedAt), {
    filtered: Boolean(filters),
    extension: 'pdf',
  })
  downloadBlob(pdf.output('blob'), fileName)

  return {
    count: prepared.length,
    total: rawRows.length,
    truncated,
    empty: false,
    generatedAt,
  }
}

const EXCEL_HEADERS = {
  es: [
    'N.º',
    'Atleta',
    'DNI',
    'Código de socio',
    'Gimnasio',
    'División / Cat.',
    'Estado',
    'Vigencia',
    'Email',
    'Teléfono',
  ],
  en: [
    '#',
    'Athlete',
    'ID',
    'Member code',
    'Gym',
    'Division / Cat.',
    'Status',
    'Validity',
    'Email',
    'Phone',
  ],
}

/**
 * Descarga el padrón completo de afiliados en Excel real (.xlsx).
 */
export async function downloadAffiliatesExcel({
  locale = 'es',
  filters = null,
  fallbackRows = null,
} = {}) {
  const [dataset, pdfModule, xlsxModule] = await Promise.all([
    resolveMembershipsDataset('xlsx', fallbackRows),
    import('../../shared/affiliatesPdf.js'),
    import('write-excel-file/browser'),
  ])

  const rawRows = Array.isArray(dataset?.rows) ? dataset.rows : []
  const generatedAt = dataset?.generatedAt ?? dataset?.cutoff ?? new Date().toISOString()
  const truncated = Boolean(dataset?.truncated)
  const lang = locale === 'en' ? 'en' : 'es'

  const { affiliatesRosterFileName, prepareAffiliateRosterRows } = pdfModule
  const { rows: prepared } = prepareAffiliateRosterRows(rawRows, {
    locale: lang,
    today: generatedAt,
    filters,
  })

  if (prepared.length === 0) {
    return { count: 0, total: rawRows.length, truncated, empty: true, generatedAt }
  }

  const headerRow = EXCEL_HEADERS[lang].map((label) => ({
    value: label,
    fontWeight: 'bold',
    color: '#ffffff',
    backgroundColor: '#101e30',
  }))

  const bodyRows = prepared.map((row) => [
    { value: row.order, type: Number },
    { value: row.athlete, type: String },
    { value: row.document, type: String },
    { value: row.memberCode, type: String },
    { value: row.gym, type: String },
    { value: row.divisionCategory, type: String },
    { value: row.status, type: String },
    { value: row.validity, type: String },
    { value: row.email, type: String },
    { value: row.phone, type: String },
  ])

  const fileName = affiliatesRosterFileName(new Date(generatedAt), {
    filtered: Boolean(filters),
    extension: 'xlsx',
  })

  await xlsxModule.default([
    {
      sheet: lang === 'en' ? 'Affiliates' : 'Afiliados',
      data: [headerRow, ...bodyRows],
      columns: [
        { width: 6 },
        { width: 28 },
        { width: 14 },
        { width: 24 },
        { width: 24 },
        { width: 20 },
        { width: 18 },
        { width: 25 },
        { width: 32 },
        { width: 18 },
      ],
      stickyRowsCount: 1,
    },
  ]).toFile(fileName)

  return {
    count: prepared.length,
    total: rawRows.length,
    truncated,
    empty: false,
    generatedAt,
  }
}

/**
 * Descarga el padrón completo de afiliados en CSV (UTF-8 con BOM).
 */
export async function downloadAffiliatesCsv({
  locale = 'es',
  filters = null,
  fallbackRows = null,
} = {}) {
  const [dataset, pdfModule] = await Promise.all([
    resolveMembershipsDataset('csv', fallbackRows),
    import('../../shared/affiliatesPdf.js'),
  ])

  const rawRows = Array.isArray(dataset?.rows) ? dataset.rows : []
  const generatedAt = dataset?.generatedAt ?? dataset?.cutoff ?? new Date().toISOString()
  const truncated = Boolean(dataset?.truncated)
  const lang = locale === 'en' ? 'en' : 'es'

  const { affiliatesRosterFileName, prepareAffiliateRosterRows } = pdfModule
  const { rows: prepared } = prepareAffiliateRosterRows(rawRows, {
    locale: lang,
    today: generatedAt,
    filters,
  })

  if (prepared.length === 0) {
    return { count: 0, total: rawRows.length, truncated, empty: true, generatedAt }
  }

  const csvRows = prepared.map((row) => ({
    orden: row.order,
    atleta: row.athlete,
    dni: row.document,
    codigo_socio: row.memberCode,
    gimnasio: row.gym,
    division_categoria: row.divisionCategory,
    estado: row.status,
    vigencia: row.validity,
    email: row.email,
    telefono: row.phone,
  }))

  const fileName = affiliatesRosterFileName(new Date(generatedAt), {
    filtered: Boolean(filters),
    extension: 'csv',
  })
  createCsv(fileName, csvRows)

  return {
    count: prepared.length,
    total: rawRows.length,
    truncated,
    empty: false,
    generatedAt,
  }
}

/**
 * Descarga el Reporte Ejecutivo de Gestión en PDF (A4 vertical) y registra auditoría.
 */
export async function downloadExecutiveReportPdf({ period = '30d', locale = 'es', fallbackMetrics = null } = {}) {
  const [metrics, logoDataUrl, reportModule] = await Promise.all([
    fallbackMetrics ? Promise.resolve(fallbackMetrics) : fetchDashboardMetrics(period, { force: true }),
    loadOfficialLogoDataUrl(),
    import('../../shared/executiveReportPdf.js'),
  ])

  if (!metrics) {
    throw new Error('No se pudieron cargar las métricas para el reporte ejecutivo.')
  }

  if (!env.demoMode && !fallbackMetrics) {
    await apiPost('/api/exports/executive-report/audit', { period })
  }

  const { buildExecutiveReportPdf, executiveReportFileName } = reportModule
  const pdf = buildExecutiveReportPdf(metrics, { locale, logoDataUrl })
  downloadBlob(pdf.output('blob'), executiveReportFileName(period))
  return { ok: true, period }
}
