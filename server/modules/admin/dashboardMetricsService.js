/**
 * dashboardMetricsService.js — PLU ARG
 *
 * Motor autoritativo de métricas ejecutivas para el Dashboard del panel.
 * Calcula sobre la base completa (paginada, sin el techo de 400 filas del
 * snapshot operativo):
 *  - KPIs del período (7d | 30d | season | all) con comparación contra el
 *    período previo del mismo largo.
 *  - Recaudación real vía `ledgerReport` (atletas + entradas + tienda, neto de
 *    reembolsos, ARS como moneda base y USD/otras aparte).
 *  - Salud actual de afiliaciones en horario de Argentina.
 *  - Embudo de la federación: Atletas → Legajo DNI → Afiliados vigentes → Inscriptos confirmados.
 *  - Curva mensual de los últimos 6 meses (altas de afiliación + ingresos ARS).
 *  - Top 5 gimnasios real sobre toda la tabla `athletes`.
 *
 * Respeta el alcance RBAC (`scope`): nunca consulta ni devuelve bloques para
 * los que el rol no tiene permiso.
 */
import { PRIMARY_ORGANIZATION_ID } from '../../lib/organizations.js'
import { preferGymName } from '../../lib/gymNormalize.js'
import { resolveAffiliateOperationalStatus } from '../../../shared/affiliatesPdf.js'
import {
  LEDGER_BASE_CURRENCY,
  argentinaDate,
  fetchAllRows,
  isMissingSchema,
  loadLedgerRows,
  previousRange,
  summarizeLedger,
} from '../finance/ledgerReport.js'

export const DASHBOARD_PERIODS = Object.freeze(['7d', '30d', 'season', 'all'])
const CACHE_TTL_MS = 60_000
const TREND_MONTHS = 6

const metricsCache = new Map()

export function clearDashboardMetricsCache() {
  metricsCache.clear()
}

function shiftDateKey(dateKey, deltaDays) {
  const date = new Date(`${dateKey}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + deltaDays)
  return date.toISOString().slice(0, 10)
}

function shiftMonthKey(monthKey, deltaMonths) {
  const [year, month] = monthKey.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1 + deltaMonths, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * Resuelve el rango calendario [from, to] en hora argentina y el rango
 * comparable anterior (null para `all`).
 */
export function resolveDashboardPeriodRange(period = '30d', now = new Date()) {
  const today = argentinaDate(now.toISOString())
  if (period === '7d') {
    const from = shiftDateKey(today, -6)
    return { period: '7d', from, to: today, previous: previousRange(from, today) }
  }
  if (period === 'season') {
    const year = today.slice(0, 4)
    const from = `${year}-01-01`
    return { period: 'season', from, to: today, previous: previousRange(from, today) }
  }
  if (period === 'all') {
    return { period: 'all', from: '2000-01-01', to: today, previous: null }
  }
  const from = shiftDateKey(today, -29)
  return { period: '30d', from, to: today, previous: previousRange(from, today) }
}

function inDateRange(dateKey, from, to) {
  return Boolean(dateKey && dateKey >= from && dateKey <= to)
}

function isUnder18(birthDate, todayKey) {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(String(birthDate).slice(0, 10))) return false
  const [by, bm, bd] = String(birthDate).slice(0, 10).split('-').map(Number)
  const [ty, tm, td] = todayKey.split('-').map(Number)
  let age = ty - by
  if (tm < bm || (tm === bm && td < bd)) age -= 1
  return age < 18
}

function hasCompleteDocuments(athlete, docKindsSet, todayKey) {
  if (athlete.documents_grandfathered === true) return true
  if (!docKindsSet) return false
  if (!docKindsSet.has('dni_front') || !docKindsSet.has('dni_back')) return false
  if (isUnder18(athlete.birth_date, todayKey) && !docKindsSet.has('guardian_authorization')) {
    return false
  }
  return true
}

function buildTopGyms(athletes, limit = 5) {
  const buckets = new Map()
  for (const athlete of athletes) {
    const raw = String(athlete.gym ?? '').trim()
    if (!raw) continue
    const key = raw.toLowerCase()
    const bucket = buckets.get(key) ?? { label: raw, count: 0 }
    bucket.count += 1
    bucket.label = preferGymName(bucket.label, raw)
    buckets.set(key, bucket)
  }
  return [...buckets.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'))
    .slice(0, limit)
    .map((entry) => ({ gym: entry.label, count: entry.count }))
}

function lastNMonthKeys(todayKey, n = TREND_MONTHS) {
  const currentMonth = todayKey.slice(0, 7)
  const keys = []
  for (let offset = -(n - 1); offset <= 0; offset += 1) {
    keys.push(shiftMonthKey(currentMonth, offset))
  }
  return keys
}

export async function computeDashboardMetrics(
  client,
  {
    organizationId = PRIMARY_ORGANIZATION_ID,
    period = '30d',
    scope = {},
    now = new Date(),
  } = {},
) {
  const read = {
    athletes: scope.athletes !== false,
    memberships: scope.memberships !== false,
    registrations: scope.registrations !== false,
    payments: scope.payments !== false,
  }

  const range = resolveDashboardPeriodRange(period, now)
  const todayKey = range.to
  const monthKeys = lastNMonthKeys(todayKey, TREND_MONTHS)
  const trendFrom = `${monthKeys[0]}-01`

  const readAthletes = async () => {
    if (!read.athletes) return []
    const res = await fetchAllRows(() =>
      client
        .from('athletes')
        .select('id, gym, birth_date, documents_grandfathered, created_at')
        .eq('organization_id', organizationId)
        .order('id', { ascending: true }),
    )
    if (res.error) throw new Error(res.error.message || 'No se pudieron leer los atletas.')
    return res.data ?? []
  }

  const readDocuments = async () => {
    if (!read.athletes) return new Map()
    const res = await fetchAllRows(() =>
      client
        .from('athlete_documents')
        .select('athlete_id, kind')
        .order('athlete_id', { ascending: true }),
    )
    if (res.error) {
      if (isMissingSchema(res.error)) return new Map()
      throw new Error(res.error.message || 'No se pudieron leer los legajos.')
    }
    const byAthlete = new Map()
    for (const row of res.data ?? []) {
      if (!row.athlete_id || !row.kind) continue
      let set = byAthlete.get(row.athlete_id)
      if (!set) {
        set = new Set()
        byAthlete.set(row.athlete_id, set)
      }
      set.add(row.kind)
    }
    return byAthlete
  }

  const readMemberships = async () => {
    if (!read.memberships) return []
    const res = await fetchAllRows(() =>
      client
        .from('memberships')
        .select('id, athlete_id, status, start_date, expiration_date, created_at')
        .eq('organization_id', organizationId)
        .order('id', { ascending: true }),
    )
    if (res.error) throw new Error(res.error.message || 'No se pudieron leer las afiliaciones.')
    return res.data ?? []
  }

  const readRegistrations = async () => {
    if (!read.registrations) return []
    const res = await fetchAllRows(() =>
      client
        .from('event_registrations')
        .select('id, athlete_id, status, created_at')
        .eq('organization_id', organizationId)
        .order('id', { ascending: true }),
    )
    if (res.error) throw new Error(res.error.message || 'No se pudieron leer las inscripciones.')
    return res.data ?? []
  }

  const readLedger = async (from, to) => {
    if (!read.payments) return null
    const ledger = await loadLedgerRows(client, { from, to })
    return summarizeLedger(ledger.rows)
  }

  const [athletes, documentsByAthlete, memberships, registrations, currentLedger, previousLedger, trendLedger] =
    await Promise.all([
      readAthletes(),
      readDocuments(),
      readMemberships(),
      readRegistrations(),
      readLedger(range.from, range.to),
      range.previous ? readLedger(range.previous.from, range.previous.to) : Promise.resolve(null),
      readLedger(trendFrom, todayKey),
    ])

  // ── 1. Atletas ────────────────────────────────────────────────────────────
  let athletesInPeriod = 0
  let athletesInPrevious = 0
  let documentsCompleteCount = 0
  const athletesByMonth = Object.fromEntries(monthKeys.map((m) => [m, 0]))

  if (read.athletes) {
    for (const athlete of athletes) {
      const createdDay = athlete.created_at ? argentinaDate(athlete.created_at) : ''
      if (inDateRange(createdDay, range.from, range.to)) athletesInPeriod += 1
      if (range.previous && inDateRange(createdDay, range.previous.from, range.previous.to)) {
        athletesInPrevious += 1
      }
      const createdMonth = createdDay.slice(0, 7)
      if (Object.hasOwn(athletesByMonth, createdMonth)) athletesByMonth[createdMonth] += 1
      if (hasCompleteDocuments(athlete, documentsByAthlete.get(athlete.id), todayKey)) {
        documentsCompleteCount += 1
      }
    }
  }

  // ── 2. Afiliaciones (vigencia real en horario ARG) ───────────────────────
  const membershipHealth = {
    total: memberships.length,
    active: 0,
    expiringSoon: 0,
    scheduled: 0,
    pendingPayment: 0,
    expired: 0,
    cancelled: 0,
    refunded: 0,
    uniqueCurrentAthletes: 0,
    coverageRate: 0,
  }
  const currentMemberAthletes = new Set()
  let membershipsInPeriod = 0
  let membershipsInPrevious = 0
  const membershipsByMonth = Object.fromEntries(monthKeys.map((m) => [m, 0]))

  if (read.memberships) {
    for (const m of memberships) {
      const projected = resolveAffiliateOperationalStatus(m, now)
      if (projected.operationalStatus === 'activa') {
        membershipHealth.active += 1
        if (projected.expiringSoon) membershipHealth.expiringSoon += 1
        if (m.athlete_id) currentMemberAthletes.add(m.athlete_id)
      } else if (projected.operationalStatus === 'programada') {
        membershipHealth.scheduled += 1
      } else if (projected.operationalStatus === 'pendiente_pago') {
        membershipHealth.pendingPayment += 1
      } else if (projected.operationalStatus === 'vencida') {
        membershipHealth.expired += 1
      } else if (projected.operationalStatus === 'cancelada') {
        membershipHealth.cancelled += 1
      } else if (projected.operationalStatus === 'reembolsada') {
        membershipHealth.refunded += 1
      }

      // Para altas del período/mes contamos afiliaciones emitidas (excluyendo canceladas/pendientes).
      const countedAsIssued = ['activa', 'programada', 'vencida'].includes(
        projected.operationalStatus,
      )
      if (countedAsIssued) {
        const refDay = m.start_date
          ? String(m.start_date).slice(0, 10)
          : m.created_at
            ? argentinaDate(m.created_at)
            : ''
        if (inDateRange(refDay, range.from, range.to)) membershipsInPeriod += 1
        if (range.previous && inDateRange(refDay, range.previous.from, range.previous.to)) {
          membershipsInPrevious += 1
        }
        const refMonth = refDay.slice(0, 7)
        if (Object.hasOwn(membershipsByMonth, refMonth)) membershipsByMonth[refMonth] += 1
      }
    }
    membershipHealth.uniqueCurrentAthletes = currentMemberAthletes.size
    membershipHealth.coverageRate =
      read.athletes && athletes.length > 0
        ? Math.round((currentMemberAthletes.size / athletes.length) * 100)
        : 0
  }

  // ── 3. Inscripciones ─────────────────────────────────────────────────────
  let registrationsInPeriod = 0
  let registrationsInPrevious = 0
  const confirmedAthletes = new Set()
  const regCounts = {
    total: registrations.length,
    confirmed: 0,
    pendingPayment: 0,
    observed: 0,
  }

  if (read.registrations) {
    for (const reg of registrations) {
      if (reg.status === 'confirmada' || reg.status === 'acreditada') {
        regCounts.confirmed += 1
        if (reg.athlete_id) confirmedAthletes.add(reg.athlete_id)
      } else if (reg.status === 'pendiente_pago') {
        regCounts.pendingPayment += 1
      } else if (reg.status === 'observada') {
        regCounts.observed += 1
      }
      const createdDay = reg.created_at ? argentinaDate(reg.created_at) : ''
      if (inDateRange(createdDay, range.from, range.to)) registrationsInPeriod += 1
      if (range.previous && inDateRange(createdDay, range.previous.from, range.previous.to)) {
        registrationsInPrevious += 1
      }
    }
  }

  // ── 4. Embudo de la federación ───────────────────────────────────────────
  const funnel =
    read.athletes || read.memberships || read.registrations
      ? {
          registeredAthletes: read.athletes ? athletes.length : null,
          documentsComplete: read.athletes ? documentsCompleteCount : null,
          currentMembers: read.memberships ? currentMemberAthletes.size : null,
          confirmedCompetitors: read.registrations ? confirmedAthletes.size : null,
        }
      : null

  // ── 5. Serie mensual (6 meses) ───────────────────────────────────────────
  const revenueByMonth = new Map((trendLedger?.byMonth ?? []).map((entry) => [entry.month, entry]))
  const monthlyTrend = monthKeys.map((month) => {
    const rev = revenueByMonth.get(month)
    return {
      month,
      athletes: read.athletes ? athletesByMonth[month] : null,
      memberships: read.memberships ? membershipsByMonth[month] : null,
      revenueArs: read.payments ? Number(rev?.income ?? 0) : null,
      balanceArs: read.payments ? Number(rev?.balance ?? 0) : null,
    }
  })

  // ── 6. Finanzas del período (Libro de Caja: atletas + entradas + tienda) ─
  const finance = read.payments
    ? {
        baseCurrency: LEDGER_BASE_CURRENCY,
        incomeArs: Number(currentLedger?.totals?.income ?? 0),
        expenseArs: Number(currentLedger?.totals?.expense ?? 0),
        balanceArs: Number(currentLedger?.totals?.balance ?? 0),
        previousIncomeArs: previousLedger ? Number(previousLedger.totals?.income ?? 0) : null,
        previousBalanceArs: previousLedger ? Number(previousLedger.totals?.balance ?? 0) : null,
        totalsByCurrency: currentLedger?.totalsByCurrency ?? {},
      }
    : null

  return {
    generatedAt: now.toISOString(),
    period: range.period,
    range: { from: range.from, to: range.to, previous: range.previous },
    kpis: {
      athletes: read.athletes
        ? {
            total: athletes.length,
            inPeriod: athletesInPeriod,
            previousPeriod: range.previous ? athletesInPrevious : null,
          }
        : null,
      memberships: read.memberships
        ? {
            active: membershipHealth.active,
            expiringSoon: membershipHealth.expiringSoon,
            scheduled: membershipHealth.scheduled,
            inPeriod: membershipsInPeriod,
            previousPeriod: range.previous ? membershipsInPrevious : null,
            coverageRate: membershipHealth.coverageRate,
          }
        : null,
      registrations: read.registrations
        ? {
            total: regCounts.total,
            confirmed: regCounts.confirmed,
            pendingPayment: regCounts.pendingPayment,
            observed: regCounts.observed,
            inPeriod: registrationsInPeriod,
            previousPeriod: range.previous ? registrationsInPrevious : null,
          }
        : null,
      finance,
    },
    membershipHealth: read.memberships ? membershipHealth : null,
    funnel,
    monthlyTrend,
    topGyms: read.athletes ? buildTopGyms(athletes, 5) : [],
  }
}

export async function getCachedDashboardMetrics(client, options = {}) {
  const { organizationId = PRIMARY_ORGANIZATION_ID, period = '30d', scope = {}, bypassCache = false } = options
  const scopeKey = [
    scope.athletes !== false ? 'a' : '-',
    scope.memberships !== false ? 'm' : '-',
    scope.registrations !== false ? 'r' : '-',
    scope.payments !== false ? 'p' : '-',
  ].join('')
  const cacheKey = `${organizationId}:${period}:${scopeKey}`
  const nowMs = Date.now()
  if (!bypassCache) {
    const cached = metricsCache.get(cacheKey)
    if (cached && cached.expiresAt > nowMs) return cached.value
  }
  const value = await computeDashboardMetrics(client, options)
  metricsCache.set(cacheKey, { value, expiresAt: nowMs + CACHE_TTL_MS })
  return value
}
