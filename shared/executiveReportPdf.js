/**
 * executiveReportPdf.js — PLU ARG
 *
 * Reporte Ejecutivo de Gestión en PDF (A4 vertical): resume KPIs del período,
 * embudo de federación, salud de afiliaciones, evolución de 6 meses y top
 * gimnasios para dirección o federación.
 */
import { jsPDF } from 'jspdf'
import { withPdfSafeText } from './pdfSafeText.js'

const ARG_TIME_ZONE = 'America/Argentina/Buenos_Aires'
const BRAND = 'POWERLIFTING UNITED ARGENTINA'
const PAGE = Object.freeze({ width: 210, height: 297, margin: 14 })
const USABLE = PAGE.width - PAGE.margin * 2

const COLOR = Object.freeze({
  midnight: '#101e30',
  national: '#194f91',
  celeste: '#75bfea',
  gold: '#c79a3b',
  ink: '#16202b',
  muted: '#4a5868',
  faint: '#6b7785',
  rule: '#d5dbe3',
  card: '#f6f8fb',
  active: '#17663a',
})

const COPY = Object.freeze({
  es: {
    title: 'Reporte Ejecutivo de Gestión',
    period: 'Período',
    generated: 'Emitido',
    periods: { '7d': 'Últimos 7 días', '30d': 'Últimos 30 días', season: 'Temporada actual', all: 'Histórico completo' },
    kpisTitle: 'Indicadores clave',
    kpiAthletes: 'Atletas registrados',
    kpiActiveMembers: 'Afiliados vigentes hoy',
    kpiRegistrations: 'Inscripciones',
    kpiRevenue: 'Recaudación ARS (período)',
    funnelTitle: 'Embudo de la federación',
    funnelRegistered: 'Atletas con cuenta',
    funnelDocuments: 'Legajo DNI completo',
    funnelMembers: 'Afiliados vigentes hoy',
    funnelCompetitors: 'Inscriptos confirmados',
    trendTitle: 'Evolución mensual (últimos 6 meses)',
    monthCol: 'Mes',
    membershipsCol: 'Altas afiliación',
    revenueCol: 'Ingresos ARS',
    gymsTitle: 'Principales gimnasios',
    gymCol: 'Gimnasio',
    athletesCol: 'Atletas',
    footerLeft: 'Powerlifting United Argentina · Reporte ejecutivo interno',
  },
  en: {
    title: 'Executive Management Report',
    period: 'Period',
    generated: 'Issued',
    periods: { '7d': 'Last 7 days', '30d': 'Last 30 days', season: 'Current season', all: 'All time' },
    kpisTitle: 'Key performance indicators',
    kpiAthletes: 'Registered athletes',
    kpiActiveMembers: 'Current affiliates',
    kpiRegistrations: 'Registrations',
    kpiRevenue: 'Revenue ARS (period)',
    funnelTitle: 'Federation funnel',
    funnelRegistered: 'Registered athletes',
    funnelDocuments: 'ID dossier complete',
    funnelMembers: 'Current affiliates',
    funnelCompetitors: 'Confirmed competitors',
    trendTitle: 'Monthly evolution (last 6 months)',
    monthCol: 'Month',
    membershipsCol: 'New memberships',
    revenueCol: 'Revenue ARS',
    gymsTitle: 'Top gyms',
    gymCol: 'Gym',
    athletesCol: 'Athletes',
    footerLeft: 'Powerlifting United Argentina · Internal executive report',
  },
})

function formatMoneyArs(value, locale) {
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0,
  }).format(Number(value ?? 0))
}

function formatNumber(value, locale) {
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-AR').format(Number(value ?? 0))
}

function formatStamp(value, locale) {
  const date = value ? new Date(value) : new Date()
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

export function executiveReportFileName(period = '30d', now = new Date()) {
  const stamp = new Intl.DateTimeFormat('en-CA', {
    timeZone: ARG_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  return `reporte-ejecutivo-plu-${period}-${stamp}.pdf`
}

export function buildExecutiveReportPdf(
  metrics,
  { locale = 'es', logoDataUrl = null, compress = true } = {},
) {
  const lang = locale === 'en' ? 'en' : 'es'
  const copy = COPY[lang]
  const pdf = withPdfSafeText(
    new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress }),
  )
  pdf.setProperties({ title: copy.title, creator: BRAND })

  const left = PAGE.margin
  const right = PAGE.width - PAGE.margin
  let y = PAGE.margin

  // Header band
  pdf.setFillColor(COLOR.midnight).rect(0, 0, PAGE.width, 3.5, 'F')
  pdf.setFillColor(COLOR.celeste).rect(0, 3.5, PAGE.width, 0.8, 'F')

  let titleX = left
  if (logoDataUrl) {
    try {
      pdf.setFillColor(COLOR.midnight).roundedRect(left, y - 2.8, 38, 12.2, 1.8, 1.8, 'F')
      pdf.addImage(logoDataUrl, 'PNG', left + 2, y - 1.6, 34, 9.9)
      titleX = left + 42
    } catch {
      // Fallback sin logo
    }
  }

  pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor(COLOR.national)
  pdf.text(BRAND, titleX, y + 1.5)
  pdf.setFont('helvetica', 'normal').setFontSize(8).setTextColor(COLOR.muted)
  pdf.text(`${copy.generated}: ${formatStamp(metrics?.generatedAt, lang)} (ARG)`, right, y + 1.5, {
    align: 'right',
  })

  y += 7.5
  pdf.setFont('helvetica', 'bold').setFontSize(16.5).setTextColor(COLOR.ink)
  pdf.text(copy.title, titleX, y)

  y += 5.5
  const periodText = copy.periods[metrics?.period] ?? metrics?.period ?? '30d'
  const rangeText = metrics?.range ? ` (${metrics.range.from} a ${metrics.range.to})` : ''
  pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(COLOR.muted)
  pdf.text(`${copy.period}: ${periodText}${rangeText}`, left, y)
  y += 8

  // 1. KPI Grid (2x2)
  pdf.setFont('helvetica', 'bold').setFontSize(10.5).setTextColor(COLOR.ink)
  pdf.text(copy.kpisTitle, left, y)
  y += 4
  const kpiCards = [
    {
      label: copy.kpiActiveMembers,
      value: formatNumber(metrics?.kpis?.memberships?.active ?? 0, lang),
      sub:
        metrics?.kpis?.memberships?.coverageRate != null
          ? `${metrics.kpis.memberships.coverageRate}% cobertura · ${metrics.kpis.memberships.expiringSoon ?? 0} por vencer`
          : '',
      color: COLOR.gold,
    },
    {
      label: copy.kpiRevenue,
      value: metrics?.kpis?.finance ? formatMoneyArs(metrics.kpis.finance.incomeArs, lang) : '—',
      sub: metrics?.kpis?.finance
        ? `Balance neto: ${formatMoneyArs(metrics.kpis.finance.balanceArs, lang)}`
        : '',
      color: COLOR.active,
    },
    {
      label: copy.kpiAthletes,
      value: formatNumber(metrics?.kpis?.athletes?.total ?? 0, lang),
      sub: `+${formatNumber(metrics?.kpis?.athletes?.inPeriod ?? 0, lang)} en el período`,
      color: COLOR.national,
    },
    {
      label: copy.kpiRegistrations,
      value: formatNumber(metrics?.kpis?.registrations?.total ?? 0, lang),
      sub: `${formatNumber(metrics?.kpis?.registrations?.confirmed ?? 0, lang)} confirmadas`,
      color: COLOR.ink,
    },
  ]

  const gap = 4
  const cardW = (USABLE - gap) / 2
  const cardH = 21
  kpiCards.forEach((card, index) => {
    const col = index % 2
    const row = Math.floor(index / 2)
    const cx = left + col * (cardW + gap)
    const cy = y + row * (cardH + gap)
    pdf
      .setFillColor(COLOR.card)
      .setDrawColor(COLOR.rule)
      .setLineWidth(0.2)
      .roundedRect(cx, cy, cardW, cardH, 1.8, 1.8, 'FD')
    pdf.setFont('helvetica', 'normal').setFontSize(8).setTextColor(COLOR.muted)
    pdf.text(card.label, cx + 4, cy + 6)
    pdf.setFont('helvetica', 'bold').setFontSize(14).setTextColor(card.color)
    pdf.text(card.value, cx + 4, cy + 13.5)
    if (card.sub) {
      pdf.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(COLOR.faint)
      pdf.text(card.sub, cx + 4, cy + 18.2)
    }
  })
  y += cardH * 2 + gap + 9

  // 2. Federation Funnel
  if (metrics?.funnel) {
    pdf.setFont('helvetica', 'bold').setFontSize(10.5).setTextColor(COLOR.ink)
    pdf.text(copy.funnelTitle, left, y)
    y += 5
    const stages = [
      [copy.funnelRegistered, metrics.funnel.registeredAthletes],
      [copy.funnelDocuments, metrics.funnel.documentsComplete],
      [copy.funnelMembers, metrics.funnel.currentMembers],
      [copy.funnelCompetitors, metrics.funnel.confirmedCompetitors],
    ].filter(([, val]) => typeof val === 'number')
    const base = Math.max(stages[0]?.[1] ?? 1, 1)
    stages.forEach(([label, val], idx) => {
      const pct = Math.min(100, Math.round((val / base) * 100))
      pdf.setFont('helvetica', 'normal').setFontSize(8.8).setTextColor(COLOR.ink)
      pdf.text(`0${idx + 1}  ${label}`, left, y)
      pdf.setFont('helvetica', 'bold').text(`${formatNumber(val, lang)} (${pct}%)`, right, y, {
        align: 'right',
      })
      y += 2.4
      pdf.setFillColor(COLOR.rule).rect(left, y, USABLE, 1.8, 'F')
      pdf.setFillColor(idx === 2 ? COLOR.gold : COLOR.national).rect(left, y, (USABLE * pct) / 100, 1.8, 'F')
      y += 6.2
    })
    y += 3
  }

  // 3. Monthly Trend Table
  if (metrics?.monthlyTrend?.length) {
    pdf.setFont('helvetica', 'bold').setFontSize(10.5).setTextColor(COLOR.ink)
    pdf.text(copy.trendTitle, left, y)
    y += 4
    pdf.setFillColor(COLOR.midnight).rect(left, y, USABLE, 6.5, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor('#ffffff')
    pdf.text(copy.monthCol, left + 3, y + 4.4)
    pdf.text(copy.membershipsCol, left + 75, y + 4.4)
    pdf.text(copy.revenueCol, right - 3, y + 4.4, { align: 'right' })
    y += 6.5
    metrics.monthlyTrend.forEach((row, index) => {
      if (index % 2 === 1) pdf.setFillColor(COLOR.card).rect(left, y, USABLE, 6.2, 'F')
      pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(COLOR.ink)
      pdf.text(String(row.month), left + 3, y + 4.3)
      pdf.text(
        row.memberships != null ? formatNumber(row.memberships, lang) : '—',
        left + 75,
        y + 4.3,
      )
      pdf.text(
        row.revenueArs != null ? formatMoneyArs(row.revenueArs, lang) : '—',
        right - 3,
        y + 4.3,
        { align: 'right' },
      )
      y += 6.2
      pdf.setDrawColor(COLOR.rule).setLineWidth(0.15).line(left, y, right, y)
    })
    y += 8
  }

  // 4. Top Gyms
  if (metrics?.topGyms?.length) {
    pdf.setFont('helvetica', 'bold').setFontSize(10.5).setTextColor(COLOR.ink)
    pdf.text(copy.gymsTitle, left, y)
    y += 4
    pdf.setFillColor(COLOR.midnight).rect(left, y, USABLE, 6.5, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor('#ffffff')
    pdf.text(copy.gymCol, left + 3, y + 4.4)
    pdf.text(copy.athletesCol, right - 3, y + 4.4, { align: 'right' })
    y += 6.5
    metrics.topGyms.forEach((gym, index) => {
      if (index % 2 === 1) pdf.setFillColor(COLOR.card).rect(left, y, USABLE, 6.2, 'F')
      pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(COLOR.ink)
      pdf.text(`${index + 1}. ${gym.gym}`, left + 3, y + 4.3)
      pdf.setFont('helvetica', 'bold').text(formatNumber(gym.count, lang), right - 3, y + 4.3, {
        align: 'right',
      })
      y += 6.2
      pdf.setDrawColor(COLOR.rule).setLineWidth(0.15).line(left, y, right, y)
    })
  }

  // Footer
  pdf.setDrawColor(COLOR.rule).setLineWidth(0.2).line(left, PAGE.height - 13, right, PAGE.height - 13)
  pdf.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(COLOR.faint)
  pdf.text(copy.footerLeft, left, PAGE.height - 8.5)
  pdf.text('1 / 1', right, PAGE.height - 8.5, { align: 'right' })

  return pdf
}
