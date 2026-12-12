/**
 * Seguimiento del evento — PLU ARG
 *
 * Reglas puras detrás del capítulo "Seguimiento" de un evento: con lo que ya
 * devuelven las fuentes del panel (Command Center, escaneos de la última hora,
 * resumen de ventas, transferencias por validar y partes de incidente) arma
 * las alertas, el semáforo, las cifras de arriba y el registro de lo que pasó.
 *
 * Solo lee y resume. No acredita, no cambia nada y no inventa cifras: si una
 * fuente no cargó, su parte queda en `null` y la pantalla lo dice. Cada fuente
 * llega como `{ enabled, data, error, loadedAt }` (ver `useEventWatch`).
 */
import { summarizeDoorRate } from './commandCenterRate.js'
import { STATION_ACTIVE_MS, stationState } from './securityTeamLive.js'

/** Ventana de la tasa de rechazo: lo que pasa ahora, no lo del mediodía. */
export const REJECT_WINDOW_MS = 15 * 60_000
/** Menos intentos que esto en la ventana no alcanza para hablar de "tasa". */
export const REJECT_MIN_ATTEMPTS = 8
/** Desde acá la tasa pide atención… */
export const REJECT_RATE_ATTENTION = 0.25
/** …y desde acá es un problema (la mitad de la gente no pasa). */
export const REJECT_RATE_PROBLEM = 0.5
/**
 * Un puesto quieto más de esto ya no se alerta: cerró el turno o lo cambiaron
 * de lugar. Sigue en el capítulo Equipo, pero no tiñe el semáforo todo el día.
 */
export const STATION_QUIET_MAX_MS = 2 * 60 * 60_000
/** Cupo "casi agotado": queda este porcentaje o menos… */
export const CAPACITY_LOW_RATIO = 0.1
/** …o esta cantidad o menos, lo que llegue primero. */
export const CAPACITY_LOW_COUNT = 10
/** Una transferencia que espera más que esto se marca como "esperando hace rato". */
export const PENDING_OLD_MS = 60 * 60_000
/** Cuántas filas muestra "Qué está pasando". */
export const FEED_LIMIT = 25

/** Fuentes que muestran la puerta: si caen, no se ve lo que pasa en el ingreso. */
const DOOR_SOURCES = new Set(['commandCenter', 'scanReport'])
export const WATCH_SOURCES = ['commandCenter', 'scanReport', 'sales', 'pending', 'incidents']

// "ready" es la vista previa de la mesa: ni ingreso ni rechazo (mismo criterio
// que el Seguimiento de escaneos).
const NOT_REJECTED = new Set(['checked_in', 'ready'])

const SEVERITY_RANK = { problem: 0, attention: 1 }

function toMs(value) {
  const ms = typeof value === 'number' ? value : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function count(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : 0
}

/** Lo que se ve de una fuente: habilitada y con datos (aunque el último intento haya fallado). */
function dataOf(source) {
  return source?.enabled && source.data ? source.data : null
}

/**
 * Hora del servidor ahora, a partir de la última foto del Command Center: su
 * `serverNow` más lo que pasó desde que llegó. Evita que un reloj de la
 * computadora corrido marque puestos quietos que no lo están.
 */
export function watchServerNow(commandCenter, now) {
  const serverNow = toMs(commandCenter?.data?.serverNow)
  const loadedAt = toMs(commandCenter?.loadedAt)
  if (serverNow === null || loadedAt === null) return now
  return serverNow + (now - loadedAt)
}

/** Nombre legible del puesto: el servidor lo rotula "Nombre · mail" o "<uuid>:mail". */
export function stationName(station) {
  const raw = String(station?.label || station?.station || '').trim()
  if (!raw) return '—'
  const [name] = raw.split(' · ')
  const colon = name.indexOf(':')
  return colon > 0 && /^[0-9a-f-]{20,}$/i.test(name.slice(0, colon)) ? name.slice(colon + 1) : name
}

/**
 * Puestos del día según su último escaneo. `quiet` son los que estaban
 * trabajando y pararon (quietos o sin escaneos, hace menos de
 * `STATION_QUIET_MAX_MS`); solo cuentan como alerta si otro puesto sí está
 * escaneando, porque si todos están quietos es la puerta la que no tiene gente.
 */
export function summarizeStations(stations, serverNow) {
  const list = Array.isArray(stations) ? stations : []
  const rows = list.map((station) => {
    const lastScanMs = toMs(station.lastScanAt)
    return {
      station,
      name: stationName(station),
      state: stationState(station.lastScanAt, serverNow),
      age: lastScanMs === null ? null : Math.max(0, serverNow - lastScanMs),
      lastScanAt: station.lastScanAt ?? null,
    }
  })
  const active = rows.filter((row) => row.state === 'active').length
  const quiet = rows.filter(
    (row) => row.state !== 'active' && row.age !== null && row.age <= STATION_QUIET_MAX_MS,
  )
  return {
    total: rows.length,
    active,
    idle: rows.filter((row) => row.state === 'idle').length,
    silent: rows.filter((row) => row.state === 'silent').length,
    quiet,
    rows,
  }
}

/**
 * Rechazos de los últimos `windowMs` sobre los escaneos recientes que trae el
 * informe (vienen del más nuevo al más viejo y cortados por el servidor: si la
 * ventana tiene más filas que el corte, la tasa sale de las más nuevas).
 */
export function summarizeRecentRejections(recent, now, windowMs = REJECT_WINDOW_MS) {
  const since = now - windowMs
  let attempts = 0
  let rejected = 0
  const byOutcome = new Map()
  for (const row of Array.isArray(recent) ? recent : []) {
    const at = toMs(row?.scannedAt)
    if (at === null || at < since || at > now + 60_000) continue
    if (row.outcome === 'ready') continue
    attempts += 1
    if (!NOT_REJECTED.has(row.outcome)) {
      rejected += 1
      byOutcome.set(row.outcome, (byOutcome.get(row.outcome) ?? 0) + 1)
    }
  }
  return {
    attempts,
    rejected,
    rate: attempts > 0 ? rejected / attempts : 0,
    topReasons: topEntries(byOutcome),
  }
}

function topEntries(map, limit = 3) {
  return [...map.entries()]
    .map(([outcome, total]) => ({ outcome, count: total }))
    .sort((a, b) => b.count - a.count || a.outcome.localeCompare(b.outcome))
    .slice(0, limit)
}

/** Rechazos del informe completo (la última hora, como se pide al servidor). */
export function summarizeHourRejections(report) {
  const summary = report?.summary
  if (!summary) return null
  const byOutcome = new Map()
  for (const entry of summary.byOutcome ?? []) {
    if (NOT_REJECTED.has(entry.outcome)) continue
    byOutcome.set(entry.outcome, (byOutcome.get(entry.outcome) ?? 0) + count(entry.count))
  }
  return {
    total: count(summary.total) - count(summary.previewed),
    rejected: count(summary.rejected),
    topReasons: topEntries(byOutcome),
  }
}

/**
 * Fecha (AAAA-MM-DD) de hoy en Argentina. El resumen de ventas agrupa por día
 * UTC: el día "de hoy" que se toma corre de las 21 h de ayer a las 21 h de hoy.
 */
export function argentinaDateKey(now) {
  return new Date(now - 3 * 60 * 60_000).toISOString().slice(0, 10)
}

/** Lo que muestra el bloque Ventas. */
export function summarizeSales(sales, now) {
  if (!sales?.capacity) return null
  const totals = sales.capacity.totals ?? {}
  const eventLimit = Number.isFinite(Number(totals.eventLimit)) && totals.eventLimit !== null
    ? Number(totals.eventLimit)
    : null
  const today = argentinaDateKey(now)
  const todayRow = (sales.daily ?? []).find((day) => day.date === today)
  return {
    sold: count(totals.sold),
    reserved: count(totals.reserved),
    pending: count(totals.pending),
    eventLimit,
    remaining: eventLimit === null ? null : count(totals.remaining),
    soldToday: todayRow ? count(todayRow.count) : 0,
    revenue: (sales.revenue?.byCurrency ?? []).map((row) => ({
      currency: row.currency,
      amount: Number(row.amount) || 0,
    })),
  }
}

function isLow(remaining, limit) {
  if (limit === null || limit === undefined || !(limit > 0)) return false
  return remaining <= CAPACITY_LOW_COUNT || remaining / limit <= CAPACITY_LOW_RATIO
}

/**
 * Cupos casi agotados: el del evento y el de cada tipo de entrada con cupo.
 * Lo reservado (pagado o esperando pago) ya ocupa lugar.
 */
export function lowCapacity(sales) {
  const capacity = sales?.capacity
  if (!capacity) return []
  const low = []
  const totals = capacity.totals ?? {}
  if (totals.eventLimit !== null && totals.eventLimit !== undefined) {
    const limit = Number(totals.eventLimit)
    const remaining = count(totals.remaining)
    if (isLow(remaining, limit)) low.push({ scope: 'event', name: null, remaining, limit })
  }
  for (const type of capacity.byType ?? []) {
    const quota = Number(type.quota)
    if (!(quota > 0)) continue
    const remaining = Math.max(0, quota - count(type.reserved))
    if (isLow(remaining, quota)) low.push({ scope: 'type', name: type.name, remaining, limit: quota })
  }
  return low
}

/** Transferencias por validar de ESTE evento (la ruta trae las de todos). */
export function eventPendingOrders(pending, eventSlug) {
  const orders = Array.isArray(pending?.orders) ? pending.orders : []
  return orders
    .filter((order) => !eventSlug || order.eventSlug === eventSlug)
    .sort((a, b) => (toMs(a.createdAt) ?? 0) - (toMs(b.createdAt) ?? 0))
}

export function openIncidents(incidents) {
  const list = Array.isArray(incidents?.incidents) ? incidents.incidents : []
  return list.filter((incident) => incident.status === 'open')
}

/**
 * Una fuente de la puerta caída es un problema: la puerta no se ve. Pero un
 * solo pedido fallido con datos recién llegados (un corte de un segundo en
 * plena entrada) pide atención, no rojo: el rojo llega a la segunda falla
 * seguida o si nunca hubo datos.
 */
function failureAlert(id, source) {
  const persistent = !source.data || (Number(source.failures) || 1) >= 2
  return {
    id: `source:${id}`,
    kind: 'source_failed',
    severity: DOOR_SOURCES.has(id) && persistent ? 'problem' : 'attention',
    count: 1,
    params: { source: id, lastOkAt: source.loadedAt ?? null },
    action: { type: 'retry', source: id },
  }
}

/**
 * Alertas activas, de la más grave a la más leve. Cada una dice qué pasa,
 * cuántos y adónde ir (`action`): un capítulo de Seguridad (`chapter`), una
 * pestaña del evento (`section`), reintentar una fuente (`retry`) o bajar al
 * registro de esta misma pantalla (`feed`).
 *
 * @param {{ now: number, eventSlug?: string, sources: Record<string, object> }} snapshot
 */
export function buildEventWatchAlerts({ now, eventSlug, sources = {} }) {
  const alerts = []
  const enabled = WATCH_SOURCES.filter((id) => sources[id]?.enabled)
  const failed = enabled.filter((id) => sources[id]?.error)

  // 1. Sin conexión: si cayó todo es UNA alerta, no cinco.
  if (enabled.length > 0 && failed.length === enabled.length) {
    const lastOkAt = failed
      .map((id) => toMs(sources[id].loadedAt))
      .filter((value) => value !== null)
      .sort((a, b) => b - a)[0]
    alerts.push({
      id: 'source:all',
      kind: 'offline',
      severity: 'problem',
      count: failed.length,
      params: { lastOkAt: lastOkAt ?? null },
      action: { type: 'retry', source: 'all' },
    })
  } else {
    failed.forEach((id) => alerts.push(failureAlert(id, sources[id])))
  }

  const commandCenter = dataOf(sources.commandCenter)
  const serverNow = watchServerNow(sources.commandCenter, now)

  // 2. Puesto que estaba escaneando y paró mientras otro sigue: sin señal o sin gente.
  if (commandCenter) {
    const stations = summarizeStations(commandCenter.stations, serverNow)
    if (stations.active > 0 && stations.quiet.length > 0) {
      alerts.push({
        id: 'stations:quiet',
        kind: 'station_quiet',
        severity: 'attention',
        count: stations.quiet.length,
        params: {
          names: stations.quiet.map((row) => row.name),
          since: stations.quiet
            .map((row) => toMs(row.lastScanAt))
            .filter((value) => value !== null)
            .sort((a, b) => a - b)[0] ?? null,
        },
        action: { type: 'chapter', chapter: 'team' },
      })
    }

    // 3. Ingresos sin señal que el servidor no registró al sincronizar.
    const conflicts = count(commandCenter.attempts?.rejectedOffline)
    if (conflicts > 0) {
      alerts.push({
        id: 'sync:conflicts',
        kind: 'sync_conflicts',
        severity: 'attention',
        count: conflicts,
        params: {},
        action: { type: 'chapter', chapter: 'scans' },
      })
    }

    // Planillas de papel con filas para revisar.
    const paperRejected = count(commandCenter.attempts?.paperRejected)
    if (paperRejected > 0) {
      alerts.push({
        id: 'paper:rejected',
        kind: 'paper_rejected',
        severity: 'attention',
        count: paperRejected,
        params: {},
        action: { type: 'chapter', chapter: 'paper' },
      })
    }
  }

  // 4. Tasa de rechazo alta en los últimos 15 min.
  const scanReport = dataOf(sources.scanReport)
  if (scanReport) {
    const recent = summarizeRecentRejections(scanReport.recent, serverNow)
    if (recent.attempts >= REJECT_MIN_ATTEMPTS && recent.rate >= REJECT_RATE_ATTENTION) {
      alerts.push({
        id: 'scans:reject-rate',
        kind: 'reject_rate',
        severity: recent.rate >= REJECT_RATE_PROBLEM ? 'problem' : 'attention',
        count: recent.rejected,
        params: {
          attempts: recent.attempts,
          percent: Math.round(recent.rate * 100),
          reason: recent.topReasons[0]?.outcome ?? null,
        },
        action: { type: 'chapter', chapter: 'scans' },
      })
    }
  }

  // 5. Partes de incidente abiertos.
  const incidents = dataOf(sources.incidents)
  if (incidents) {
    const open = openIncidents(incidents)
    if (open.length > 0) {
      alerts.push({
        id: 'incidents:open',
        kind: 'incidents_open',
        severity: 'attention',
        count: open.length,
        params: {},
        action: { type: 'feed' },
      })
    }
  }

  // 6. Transferencias por validar de este evento.
  const pending = dataOf(sources.pending)
  if (pending) {
    const orders = eventPendingOrders(pending, eventSlug)
    if (orders.length > 0) {
      const oldestAt = toMs(orders[0].createdAt)
      alerts.push({
        id: 'orders:pending',
        kind: 'pending_transfers',
        severity: 'attention',
        count: orders.length,
        params: {
          tickets: orders.reduce((sum, order) => sum + count(order.ticketCount), 0),
          oldestAt: oldestAt ?? null,
          waitingLong: oldestAt !== null && now - oldestAt >= PENDING_OLD_MS,
        },
        action: { type: 'section', section: 'payments' },
      })
    }
  }

  // 7. Cupo casi agotado (o agotado).
  const sales = dataOf(sources.sales)
  if (sales) {
    const low = lowCapacity(sales)
    if (low.length > 0) {
      const soldOut = low.filter((item) => item.remaining === 0)
      alerts.push({
        id: 'capacity:low',
        kind: soldOut.length === low.length ? 'capacity_full' : 'capacity_low',
        severity: 'attention',
        count: low.length,
        params: { items: low },
        action: { type: 'section', section: 'cupo' },
      })
    }
  }

  return alerts.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
}

/**
 * Semáforo: `problem` si alguna alerta es grave, `attention` si hay algo para
 * mirar, `ok` si no hay nada, y `loading` mientras ninguna fuente respondió
 * (ni bien ni mal): un verde antes de leer nada sería mentir.
 */
export function watchStatus(alerts, sources = {}) {
  if (alerts.some((alert) => alert.severity === 'problem')) return 'problem'
  if (alerts.length > 0) return 'attention'
  const enabled = WATCH_SOURCES.filter((id) => sources[id]?.enabled)
  if (!enabled.length) return 'idle'
  const answered = enabled.some((id) => sources[id]?.data || sources[id]?.error)
  return answered ? 'ok' : 'loading'
}

/** La última vez que alguna fuente respondió bien (para "Actualizado hace N s"). */
export function lastWatchUpdate(sources = {}) {
  const times = WATCH_SOURCES.filter((id) => sources[id]?.enabled)
    .map((id) => toMs(sources[id]?.loadedAt))
    .filter((value) => value !== null)
  return times.length ? Math.max(...times) : null
}

/**
 * "Qué está pasando": lo último relevante, del más nuevo al más viejo.
 * Entran rechazos (con motivo), rechazos al sincronizar un ingreso sin señal,
 * partes de incidente, puestos que pararon y transferencias que esperan.
 * Los ingresos que salen bien no entran: son el ruido normal de la puerta.
 */
export function buildEventWatchFeed({ now, eventSlug, sources = {} }, limit = FEED_LIMIT) {
  const items = []
  const serverNow = watchServerNow(sources.commandCenter, now)

  const scanReport = dataOf(sources.scanReport)
  for (const row of scanReport?.recent ?? []) {
    if (NOT_REJECTED.has(row.outcome)) continue
    const at = toMs(row.scannedAt)
    if (at === null) continue
    const syncRejected = Boolean(row.offline) && row.evidence === 'server'
    items.push({
      id: `scan:${row.id}`,
      kind: syncRejected ? 'sync_rejected' : 'rejected',
      at,
      outcome: row.outcome,
      gate: row.gate ?? null,
      label: row.credentialLabel ?? row.ticketTypeName ?? null,
      code: row.ticketCode ?? null,
      chapter: 'scans',
    })
  }

  const incidents = dataOf(sources.incidents)
  for (const incident of incidents?.incidents ?? []) {
    const at = toMs(incident.reportedAt)
    if (at === null) continue
    items.push({
      id: `incident:${incident.id}`,
      kind: 'incident',
      at,
      incidentKind: incident.kind,
      open: incident.status === 'open',
      note: incident.note ?? null,
      gate: incident.gate ?? null,
      reportedBy: incident.reportedBy ?? null,
    })
  }

  const commandCenter = dataOf(sources.commandCenter)
  if (commandCenter) {
    const stations = summarizeStations(commandCenter.stations, serverNow)
    for (const row of stations.quiet) {
      const lastMs = toMs(row.lastScanAt)
      items.push({
        id: `station:${row.station.station}`,
        kind: 'station_quiet',
        // Pasa a "quieto" cuando se cumple el margen de actividad sin escanear.
        at: lastMs + STATION_ACTIVE_MS,
        lastScanAt: lastMs,
        name: row.name,
        gate: row.station.gate ?? null,
        chapter: 'team',
      })
    }
  }

  const pending = dataOf(sources.pending)
  for (const order of pending ? eventPendingOrders(pending, eventSlug) : []) {
    const at = toMs(order.createdAt)
    if (at === null) continue
    items.push({
      id: `order:${order.id}`,
      kind: 'pending_order',
      at,
      tickets: count(order.ticketCount),
      reference: order.reference ?? null,
    })
  }

  const seen = new Set()
  return items
    .filter((item) => (seen.has(item.id) ? false : seen.add(item.id)))
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
}

/** Cifras de la fila de indicadores; `null` en el bloque que no tiene datos. */
export function buildEventWatchMetrics({ now, sources = {} }) {
  const commandCenter = dataOf(sources.commandCenter)
  const scanReport = dataOf(sources.scanReport)
  const sales = dataOf(sources.sales)
  const serverNow = watchServerNow(sources.commandCenter, now)

  const door = commandCenter
    ? (() => {
        const people = commandCenter.people ?? {}
        const rate = summarizeDoorRate(commandCenter.rate?.series ?? [])
        return {
          inToday: count(people.spectatorsInToday) + count(people.competitorsInToday),
          spectators: count(people.spectatorsInToday),
          competitors: count(people.competitorsInToday),
          lastMinute: rate.lastMinute,
          perMinute: rate.perMinute,
        }
      })()
    : null

  const stations = commandCenter ? summarizeStations(commandCenter.stations, serverNow) : null

  return {
    sales: sales ? summarizeSales(sales, now) : null,
    door,
    rejections: scanReport ? summarizeHourRejections(scanReport) : null,
    recentRejections: scanReport ? summarizeRecentRejections(scanReport.recent, serverNow) : null,
    team: stations
      ? {
          total: stations.total,
          active: stations.active,
          quiet: stations.idle + stations.silent,
          offlineToday: count(commandCenter.attempts?.offline),
        }
      : null,
  }
}

/**
 * Ventana que se le pide al informe de escaneos: la última hora. El minuto de
 * margen al final cubre un reloj de la computadora atrasado.
 */
export function scanReportWindow(now) {
  return {
    from: new Date(now - 60 * 60_000).toISOString(),
    until: new Date(now + 60_000).toISOString(),
    limit: 200,
  }
}

/** "hace N s / N min / N h" sin depender del idioma: la pantalla pone las palabras. */
export function elapsedParts(from, now) {
  const at = toMs(from)
  if (at === null) return null
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 60) return { unit: 'seconds', value: seconds }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return { unit: 'minutes', value: minutes }
  return { unit: 'hours', value: Math.floor(minutes / 60) }
}
