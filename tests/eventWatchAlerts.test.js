import { describe, expect, it } from 'vitest'
import {
  CAPACITY_LOW_COUNT,
  FEED_LIMIT,
  PENDING_OLD_MS,
  REJECT_MIN_ATTEMPTS,
  STATION_QUIET_MAX_MS,
  argentinaDateKey,
  buildEventWatchAlerts,
  buildEventWatchFeed,
  buildEventWatchMetrics,
  elapsedParts,
  eventPendingOrders,
  lastWatchUpdate,
  lowCapacity,
  scanReportWindow,
  stationName,
  summarizeRecentRejections,
  summarizeStations,
  watchServerNow,
  watchStatus,
} from '../src/services/eventWatchAlerts.js'

const NOW = Date.parse('2026-12-12T15:00:00.000Z') // 12:00 en Argentina
const ago = (ms) => new Date(NOW - ms).toISOString()
const MIN = 60_000

function ok(data, extra = {}) {
  return { enabled: true, data, error: null, loadedAt: NOW, ...extra }
}
function failed(extra = {}) {
  return { enabled: true, data: null, error: Object.assign(new Error('x'), { status: 0 }), loadedAt: null, ...extra }
}
const off = { enabled: false, data: null, error: null, loadedAt: null }

function station(name, lastScanMsAgo, extra = {}) {
  return {
    station: `${name.toLowerCase()}@plu.test`,
    label: `${name} · ${name.toLowerCase()}@plu.test`,
    gate: 'Puerta',
    lastScanAt: ago(lastScanMsAgo),
    scansToday: 10,
    scansLast15: 2,
    admittedToday: 9,
    offlineToday: 0,
    ...extra,
  }
}

function commandCenter(extra = {}) {
  return {
    serverNow: new Date(NOW).toISOString(),
    people: { spectatorsInToday: 120, competitorsInToday: 30, ticketsIssued: 250 },
    rate: { minutes: 60, series: [] },
    attempts: { rejectedOffline: 0, paperRejected: 0, offline: 0 },
    stations: [],
    ...extra,
  }
}

function scan(outcome, msAgo, extra = {}) {
  return { id: `${outcome}-${msAgo}-${Math.random()}`, outcome, scannedAt: ago(msAgo), gate: 'Puerta', ...extra }
}

function alertsFor(sources, eventSlug = 'pitbull') {
  return buildEventWatchAlerts({ now: NOW, eventSlug, sources })
}

describe('stationName', () => {
  it('toma el nombre de "Nombre · mail" y el mail de "<uuid>:mail"', () => {
    expect(stationName({ label: 'Santi Gómez · santi@plu.test' })).toBe('Santi Gómez')
    expect(stationName({ label: '0b3c5d2e-1111-2222-3333-444455556666:puerta@plu.test' })).toBe('puerta@plu.test')
    expect(stationName({ station: 'device-9' })).toBe('device-9')
    expect(stationName({})).toBe('—')
  })
})

describe('watchServerNow', () => {
  it('usa la hora del servidor más lo que pasó desde la foto', () => {
    const source = ok({ serverNow: new Date(NOW + 30_000).toISOString() }, { loadedAt: NOW })
    expect(watchServerNow(source, NOW + 5_000)).toBe(NOW + 35_000)
  })
  it('sin foto usa el reloj local', () => {
    expect(watchServerNow(off, NOW)).toBe(NOW)
  })
})

describe('summarizeStations', () => {
  it('cuenta activos y marca como quietos solo a los que pararon hace menos de 2 h', () => {
    const summary = summarizeStations(
      [station('A', 1 * MIN), station('B', 12 * MIN), station('C', 50 * MIN), station('D', STATION_QUIET_MAX_MS + MIN)],
      NOW,
    )
    expect(summary).toMatchObject({ total: 4, active: 1, idle: 1, silent: 2 })
    expect(summary.quiet.map((row) => row.name)).toEqual(['B', 'C'])
  })
})

describe('reglas: puesto que dejó de escanear', () => {
  it('alerta si otro puesto sigue escaneando', () => {
    const alerts = alertsFor({
      commandCenter: ok(commandCenter({ stations: [station('A', MIN), station('B', 20 * MIN)] })),
    })
    const alert = alerts.find((item) => item.kind === 'station_quiet')
    expect(alert).toMatchObject({ severity: 'attention', count: 1, action: { type: 'chapter', chapter: 'team' } })
    expect(alert.params.names).toEqual(['B'])
  })

  it('no alerta si todos están quietos: la puerta no tiene gente', () => {
    const alerts = alertsFor({
      commandCenter: ok(commandCenter({ stations: [station('A', 20 * MIN), station('B', 40 * MIN)] })),
    })
    expect(alerts.some((item) => item.kind === 'station_quiet')).toBe(false)
  })

  it('no alerta por un puesto que paró hace más de 2 h (cerró el turno)', () => {
    const alerts = alertsFor({
      commandCenter: ok(
        commandCenter({ stations: [station('A', MIN), station('B', STATION_QUIET_MAX_MS + 5 * MIN)] }),
      ),
    })
    expect(alerts.some((item) => item.kind === 'station_quiet')).toBe(false)
  })

  it('mide con la hora del servidor, no con el reloj de la computadora', () => {
    // La foto llegó hace 10 min (reloj local) y el servidor decía que A escaneó recién.
    const source = ok(commandCenter({ serverNow: ago(10 * MIN), stations: [station('A', 10 * MIN)] }), {
      loadedAt: NOW - 10 * MIN,
    })
    const summary = summarizeStations(source.data.stations, watchServerNow(source, NOW))
    expect(summary.active).toBe(0)
    expect(summary.idle).toBe(1)
  })
})

describe('reglas: tasa de rechazo', () => {
  const recent = (rejected, admitted, msAgo = 2 * MIN) => [
    ...Array.from({ length: rejected }, (_, i) => scan('expired', msAgo + i)),
    ...Array.from({ length: admitted }, (_, i) => scan('checked_in', msAgo + 100 + i)),
  ]

  it('no habla de tasa con menos de 8 intentos', () => {
    const alerts = alertsFor({ scanReport: ok({ recent: recent(REJECT_MIN_ATTEMPTS - 1, 0) }) })
    expect(alerts.some((item) => item.kind === 'reject_rate')).toBe(false)
  })

  it('25% pide atención; 50% es problema', () => {
    const attention = alertsFor({ scanReport: ok({ recent: recent(3, 9) }) }).find((a) => a.kind === 'reject_rate')
    expect(attention).toMatchObject({ severity: 'attention', count: 3, params: { attempts: 12, percent: 25, reason: 'expired' } })
    const problem = alertsFor({ scanReport: ok({ recent: recent(5, 5) }) }).find((a) => a.kind === 'reject_rate')
    expect(problem.severity).toBe('problem')
  })

  it('por debajo del 25% no alerta', () => {
    expect(alertsFor({ scanReport: ok({ recent: recent(2, 10) }) }).some((a) => a.kind === 'reject_rate')).toBe(false)
  })

  it('la vista previa de la mesa ("ready") no cuenta, y lo de hace más de 15 min tampoco', () => {
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => scan('ready', MIN + i)),
      ...Array.from({ length: 10 }, (_, i) => scan('expired', 20 * MIN + i)),
      scan('checked_in', MIN),
    ]
    expect(summarizeRecentRejections(rows, NOW)).toMatchObject({ attempts: 1, rejected: 0 })
  })
})

describe('reglas: sincronización, papel e incidentes', () => {
  it('ingresos sin señal rechazados al sincronizar llevan a Escaneos', () => {
    const alerts = alertsFor({ commandCenter: ok(commandCenter({ attempts: { rejectedOffline: 2 } })) })
    expect(alerts.find((a) => a.kind === 'sync_conflicts')).toMatchObject({
      count: 2,
      action: { type: 'chapter', chapter: 'scans' },
    })
  })

  it('cero rechazados no alerta', () => {
    expect(alertsFor({ commandCenter: ok(commandCenter()) })).toEqual([])
  })

  it('filas de planilla para revisar llevan a Papel', () => {
    const alerts = alertsFor({ commandCenter: ok(commandCenter({ attempts: { paperRejected: 3 } })) })
    expect(alerts.find((a) => a.kind === 'paper_rejected')).toMatchObject({ count: 3, action: { chapter: 'paper' } })
  })

  it('cuenta solo los partes abiertos', () => {
    const incidents = ok({
      incidents: [
        { id: '1', status: 'open', kind: 'other', reportedAt: ago(MIN) },
        { id: '2', status: 'resolved', kind: 'other', reportedAt: ago(2 * MIN) },
      ],
    })
    expect(alertsFor({ incidents }).find((a) => a.kind === 'incidents_open')).toMatchObject({ count: 1 })
    expect(alertsFor({ incidents: ok({ incidents: [] }) })).toEqual([])
  })
})

describe('reglas: transferencias por validar', () => {
  const orders = [
    { id: 'o1', eventSlug: 'pitbull', ticketCount: 2, createdAt: ago(30 * MIN) },
    { id: 'o2', eventSlug: 'pitbull', ticketCount: 1, createdAt: ago(10 * MIN) },
    { id: 'o3', eventSlug: 'otro-evento', ticketCount: 4, createdAt: ago(5 * MIN) },
  ]

  it('solo las de este evento, con la más vieja primero', () => {
    expect(eventPendingOrders({ orders }, 'pitbull').map((order) => order.id)).toEqual(['o1', 'o2'])
  })

  it('alerta con cantidad, entradas y si espera hace más de una hora', () => {
    const alert = alertsFor({ pending: ok({ orders }) }).find((a) => a.kind === 'pending_transfers')
    expect(alert).toMatchObject({ count: 2, params: { tickets: 3, waitingLong: false }, action: { section: 'payments' } })
    const old = [{ id: 'o9', eventSlug: 'pitbull', ticketCount: 1, createdAt: ago(PENDING_OLD_MS + MIN) }]
    expect(alertsFor({ pending: ok({ orders: old }) })[0].params.waitingLong).toBe(true)
  })

  it('sin transferencias de este evento no alerta', () => {
    expect(alertsFor({ pending: ok({ orders: [orders[2]] }) })).toEqual([])
  })
})

describe('reglas: cupo', () => {
  const sales = (totals, byType = []) => ({ capacity: { totals, byType } })

  it('casi agotado por cantidad (≤ 10) o por porcentaje (≤ 10%)', () => {
    expect(lowCapacity(sales({ eventLimit: 1000, remaining: CAPACITY_LOW_COUNT }))).toHaveLength(1)
    expect(lowCapacity(sales({ eventLimit: 300, remaining: 30 }))).toHaveLength(1)
    expect(lowCapacity(sales({ eventLimit: 300, remaining: 31 }))).toHaveLength(0)
  })

  it('sin tope de cupo no alerta', () => {
    expect(lowCapacity(sales({ eventLimit: null, remaining: null }))).toEqual([])
  })

  it('revisa también el cupo de cada tipo de entrada', () => {
    const low = lowCapacity(
      sales({ eventLimit: null }, [
        { name: 'VIP', quota: 40, reserved: 38 },
        { name: 'General', quota: 300, reserved: 100 },
        { name: 'Sin cupo', quota: null, reserved: 500 },
      ]),
    )
    expect(low).toEqual([{ scope: 'type', name: 'VIP', remaining: 2, limit: 40 }])
  })

  it('agotado del todo se titula distinto', () => {
    const alert = alertsFor({ sales: ok(sales({ eventLimit: 260, remaining: 0 })) })[0]
    expect(alert).toMatchObject({ kind: 'capacity_full', action: { section: 'cupo' } })
    const low = alertsFor({ sales: ok(sales({ eventLimit: 260, remaining: 5 })) })[0]
    expect(low.kind).toBe('capacity_low')
  })
})

describe('reglas: fuentes caídas', () => {
  it('una fuente de la puerta caída es problema; una de ventas, atención', () => {
    const alerts = alertsFor({ commandCenter: failed(), scanReport: ok({ recent: [] }), sales: failed() })
    expect(alerts.find((a) => a.id === 'source:commandCenter').severity).toBe('problem')
    expect(alerts.find((a) => a.id === 'source:sales').severity).toBe('attention')
    expect(alerts[0].severity).toBe('problem')
  })

  it('un solo pedido fallido con datos recientes pide atención; a la segunda falla seguida, problema', () => {
    const data = commandCenter()
    const once = alertsFor({ commandCenter: { ...ok(data), error: new Error('timeout'), failures: 1 }, sales: ok({}) })
    expect(once.find((a) => a.id === 'source:commandCenter').severity).toBe('attention')
    const twice = alertsFor({ commandCenter: { ...ok(data), error: new Error('timeout'), failures: 2 }, sales: ok({}) })
    expect(twice.find((a) => a.id === 'source:commandCenter').severity).toBe('problem')
  })

  it('si cae todo es una sola alerta de "sin conexión", con la última hora buena', () => {
    const alerts = alertsFor({
      commandCenter: failed({ loadedAt: NOW - 2 * MIN }),
      scanReport: failed({ loadedAt: NOW - 5 * MIN }),
      sales: off,
    })
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({
      kind: 'offline',
      severity: 'problem',
      params: { lastOkAt: NOW - 2 * MIN },
      action: { type: 'retry', source: 'all' },
    })
  })

  it('una fuente caída conserva sus datos viejos y sus reglas siguen corriendo', () => {
    const alerts = alertsFor({
      commandCenter: {
        ...ok(commandCenter({ attempts: { rejectedOffline: 1 } })),
        error: new Error('timeout'),
      },
      sales: ok(sales()),
    })
    expect(alerts.map((a) => a.kind)).toEqual(['source_failed', 'sync_conflicts'])
    function sales() {
      return { capacity: { totals: { eventLimit: null } } }
    }
  })

  it('una fuente apagada por permiso no cuenta como caída', () => {
    expect(alertsFor({ sales: off, commandCenter: ok(commandCenter()) })).toEqual([])
  })
})

describe('watchStatus', () => {
  it('problema > atención > en orden; cargando antes de la primera respuesta', () => {
    expect(watchStatus([{ severity: 'attention' }, { severity: 'problem' }])).toBe('problem')
    expect(watchStatus([{ severity: 'attention' }])).toBe('attention')
    expect(watchStatus([], { commandCenter: ok(commandCenter()) })).toBe('ok')
    expect(watchStatus([], { commandCenter: { enabled: true, data: null, error: null } })).toBe('loading')
    expect(watchStatus([], { commandCenter: off })).toBe('idle')
  })
})

describe('buildEventWatchFeed', () => {
  it('ordena del más nuevo al más viejo y no lista los ingresos que salieron bien', () => {
    const feed = buildEventWatchFeed({
      now: NOW,
      eventSlug: 'pitbull',
      sources: {
        commandCenter: ok(commandCenter({ stations: [station('A', MIN), station('B', 20 * MIN)] })),
        scanReport: ok({
          recent: [
            scan('checked_in', MIN),
            scan('ready', MIN),
            scan('wrong_zone', 3 * MIN, { id: 'r1' }),
            scan('already_used', 8 * MIN, { id: 'r2', offline: true, evidence: 'server' }),
          ],
        }),
        incidents: ok({ incidents: [{ id: 'i1', status: 'open', kind: 'duplicate_qr', reportedAt: ago(6 * MIN) }] }),
        pending: ok({ orders: [{ id: 'o1', eventSlug: 'pitbull', ticketCount: 2, createdAt: ago(40 * MIN) }] }),
      },
    })
    expect(feed.map((item) => item.kind)).toEqual([
      'rejected',
      'incident',
      'sync_rejected',
      'station_quiet',
      'pending_order',
    ])
    // El puesto pasa a quieto a los 5 min de su último escaneo.
    expect(feed[3]).toMatchObject({ name: 'B', at: NOW - 20 * MIN + 5 * MIN })
  })

  it(`corta en ${FEED_LIMIT} filas y sin fuentes queda vacío`, () => {
    const many = Array.from({ length: 40 }, (_, i) => scan('expired', i * 1000, { id: `e${i}` }))
    expect(buildEventWatchFeed({ now: NOW, sources: { scanReport: ok({ recent: many }) } })).toHaveLength(FEED_LIMIT)
    expect(buildEventWatchFeed({ now: NOW, sources: {} })).toEqual([])
  })

  it('no repite una fila si el servidor la manda dos veces', () => {
    const row = scan('expired', MIN, { id: 'dup' })
    expect(buildEventWatchFeed({ now: NOW, sources: { scanReport: ok({ recent: [row, row] }) } })).toHaveLength(1)
  })
})

describe('buildEventWatchMetrics', () => {
  it('arma ventas, ingresos, rechazos y equipo; null donde no hay datos', () => {
    const metrics = buildEventWatchMetrics({
      now: NOW,
      sources: {
        commandCenter: ok(
          commandCenter({
            rate: {
              series: [
                { minute: ago(3 * MIN), count: 4 },
                { minute: ago(2 * MIN), count: 6 },
                { minute: ago(MIN), count: 1 },
              ],
            },
            attempts: { offline: 3 },
            stations: [station('A', MIN), station('B', 20 * MIN)],
          }),
        ),
        scanReport: ok({
          summary: {
            total: 60,
            previewed: 10,
            rejected: 6,
            byOutcome: [
              { outcome: 'checked_in', count: 44 },
              { outcome: 'ready', count: 10 },
              { outcome: 'expired', count: 4 },
              { outcome: 'wrong_zone', count: 2 },
            ],
          },
          recent: [],
        }),
        sales: ok({
          capacity: { totals: { sold: 212, reserved: 230, pending: 18, eventLimit: 260, remaining: 30 } },
          revenue: { byCurrency: [{ currency: 'ARS', amount: 5_000_000 }] },
          daily: [{ date: argentinaDateKey(NOW), count: 14 }],
        }),
        pending: off,
      },
    })
    expect(metrics.door).toMatchObject({ inToday: 150, lastMinute: 6, perMinute: 5 })
    expect(metrics.rejections).toEqual({
      total: 50,
      rejected: 6,
      topReasons: [
        { outcome: 'expired', count: 4 },
        { outcome: 'wrong_zone', count: 2 },
      ],
    })
    expect(metrics.sales).toMatchObject({ sold: 212, eventLimit: 260, soldToday: 14, pending: 18 })
    expect(metrics.team).toEqual({ total: 2, active: 1, quiet: 1, offlineToday: 3 })
    expect(buildEventWatchMetrics({ now: NOW, sources: {} })).toMatchObject({ sales: null, door: null, team: null })
  })
})

describe('utilidades', () => {
  it('fecha de hoy en Argentina (UTC−3)', () => {
    expect(argentinaDateKey(Date.parse('2026-12-12T02:30:00.000Z'))).toBe('2026-12-11')
    expect(argentinaDateKey(Date.parse('2026-12-12T03:30:00.000Z'))).toBe('2026-12-12')
  })

  it('pide al informe la última hora con un minuto de margen', () => {
    expect(scanReportWindow(NOW)).toEqual({
      from: ago(60 * MIN),
      until: new Date(NOW + MIN).toISOString(),
      limit: 200,
    })
  })

  it('hace N s / min / h', () => {
    expect(elapsedParts(NOW - 8_000, NOW)).toEqual({ unit: 'seconds', value: 8 })
    expect(elapsedParts(NOW - 3 * MIN, NOW)).toEqual({ unit: 'minutes', value: 3 })
    expect(elapsedParts(NOW - 125 * MIN, NOW)).toEqual({ unit: 'hours', value: 2 })
    expect(elapsedParts(null, NOW)).toBeNull()
  })

  it('última actualización: la fuente habilitada más reciente', () => {
    expect(
      lastWatchUpdate({ commandCenter: ok({}, { loadedAt: NOW - 5000 }), sales: ok({}, { loadedAt: NOW - 1000 }), pending: off }),
    ).toBe(NOW - 1000)
    expect(lastWatchUpdate({})).toBeNull()
  })
})
