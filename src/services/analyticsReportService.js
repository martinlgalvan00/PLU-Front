import { apiGet } from '../lib/api.js'

/**
 * analyticsReportService.js — PLU ARG
 *
 * Lectura del informe de analitica para el panel. Separado de
 * `analyticsService.js`, que es el tracker que corre en el sitio publico: uno
 * escribe y esta en cada pagina, el otro lee y solo existe detras de
 * `admin.analytics.read`.
 *
 * Todo llega agregado desde Postgres. El navegador nunca recibe eventos
 * individuales, que tienen identidad vinculada al atleta.
 */

function rangeQuery({ days = 30, from, to, limit, path, deviceType } = {}) {
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  if (!from && !to) params.set('days', String(days))
  if (limit) params.set('limit', String(limit))
  if (path) params.set('path', path)
  if (deviceType) params.set('deviceType', deviceType)
  return params.toString()
}

/**
 * El informe completo en un pedido (resumen, periodo anterior, paginas,
 * embudo, accesos, operacion, alertas y serie). `unavailable` lista los
 * bloques opcionales que el servidor no pudo leer: llegan vacios.
 */
export async function fetchAnalyticsReport(range, { signal } = {}) {
  const report = await apiGet(`/api/analytics/report?${rangeQuery(range)}`, { signal })
  return {
    overview: report?.overview ?? null,
    previousOverview: report?.previousOverview ?? null,
    pages: report?.pages ?? [],
    funnel: report?.funnel ?? [],
    formFunnels: {
      registrationForm: report?.formFunnels?.registrationForm ?? [],
      registrationCheckout: report?.formFunnels?.registrationCheckout ?? [],
      ticketsForm: report?.formFunnels?.ticketsForm ?? [],
      ticketsCheckout: report?.formFunnels?.ticketsCheckout ?? [],
    },
    access: report?.access ?? null,
    operational: report?.operational ?? null,
    alerts: report?.alerts ?? [],
    settledMemberships: report?.settledMemberships ?? null,
    timeseries: report?.timeseries ?? null,
    unavailable: report?.unavailable ?? [],
  }
}

export async function fetchAnalyticsOverview(range) {
  return apiGet(`/api/analytics/overview?${rangeQuery(range)}`)
}

/**
 * Serie diaria perpetua con pico historico. Acepta hasta 365 dias porque los
 * dias cerrados salen de los rollups; el detalle crudo que usa el resto del
 * informe se purga a los 90.
 */
export async function fetchAnalyticsTimeseries(range) {
  return apiGet(`/api/analytics/timeseries?${rangeQuery(range)}`)
}

/**
 * Resumen de tráfico del tablero: hoy, ayer, semana contra semana y record.
 * No lleva rango: "hoy" lo define el servidor contra su propio reloj.
 */
export async function fetchAnalyticsDashboardSummary() {
  return apiGet('/api/analytics/dashboard-summary')
}
export async function fetchAnalyticsOperationalSummary(range) {
  return apiGet(`/api/analytics/operational-summary?${rangeQuery(range)}`)
}
export async function fetchEventAnalyticsReport(eventSlug) {
  return apiGet(`/api/analytics/events/${encodeURIComponent(eventSlug)}/report`)
}

export async function fetchAnalyticsOperationalAlerts() {
  const result = await apiGet('/api/analytics/operational-alerts')
  return result?.alerts ?? []
}

/**
 * Presencia en vivo. No lleva rango: "ahora" lo define el servidor contra su
 * propio reloj, porque el del navegador puede estar corrido y la ventana es de
 * minutos.
 */
export async function fetchAnalyticsLive({ windowMinutes = 5 } = {}) {
  return apiGet(`/api/analytics/live?windowMinutes=${encodeURIComponent(windowMinutes)}`)
}

/** Accesos del periodo: quienes entraron, quienes no pudieron y por que. */
export async function fetchAccessMetrics(range) {
  return apiGet(`/api/analytics/access?${rangeQuery(range)}`)
}

export async function fetchAnalyticsPages(range) {
  const result = await apiGet(`/api/analytics/pages?${rangeQuery(range)}`)
  return result?.pages ?? []
}

export async function fetchAnalyticsFlows(range) {
  const result = await apiGet(`/api/analytics/flows?${rangeQuery(range)}`)
  return result?.flows ?? []
}

export async function fetchAnalyticsHeatmap(range, { signal } = {}) {
  return apiGet(`/api/analytics/heatmap?${rangeQuery(range)}`, { signal })
}

export async function fetchAnalyticsFunnel(range) {
  const result = await apiGet(`/api/analytics/funnel?${rangeQuery(range)}`)
  return result?.steps ?? []
}

/** Lo mas usado del sitio entero, por elemento y no por ruta. */
export async function fetchAnalyticsElements(range) {
  const result = await apiGet(`/api/analytics/elements?${rangeQuery(range)}`)
  return result?.elements ?? []
}

/**
 * Recorrido de un atleta puntual. Requiere `admin.analytics.identity` y el
 * backend registra la consulta en la auditoria operativa: es la unica lectura
 * del informe que baja detalle de una persona identificada.
 */
export async function fetchAthleteJourney(athleteId, range) {
  return apiGet(
    `/api/analytics/athletes/${encodeURIComponent(athleteId)}/journey?${rangeQuery(range)}`,
  )
}

/**
 * Conversion entre pasos consecutivos del embudo. Se calcula acá y no en SQL
 * porque es presentacion: la RPC devuelve el conteo por paso, que es el dato.
 */
export function withFunnelRates(steps = []) {
  const entry = steps[0]?.visitors ?? 0
  return steps.map((step, index) => {
    const previous = index === 0 ? entry : steps[index - 1].visitors
    return {
      ...step,
      // Sin visitantes en el paso previo la tasa no esta definida; mostrar 0%
      // sugeriria una caida que no ocurrio.
      stepRate: previous > 0 ? step.visitors / previous : null,
      totalRate: entry > 0 ? step.visitors / entry : null,
      dropoff: previous > 0 ? Math.max(0, previous - step.visitors) : 0,
    }
  })
}
