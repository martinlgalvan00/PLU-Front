import { apiRequest } from '../lib/api.js'
import { CHECKIN_SYNC } from '../lib/checkinSyncConfig.js'

export function loadSecurityStation(eventSlug) {
  return apiRequest(`/api/tickets/checkin/station/${encodeURIComponent(eventSlug)}`, {
    timeoutMs: CHECKIN_SYNC.doorRequestTimeoutMs,
  })
}

export function scanSecurityStation(eventSlug, code) {
  return apiRequest('/api/tickets/checkin/station', {
    method: 'POST',
    body: JSON.stringify({ eventSlug, code }),
    timeoutMs: CHECKIN_SYNC.doorRequestTimeoutMs,
  })
}

export function securityStationAccessError(error) {
  const code = error?.body?.code
  if (code === 'security_event_closed' || code === 'security_event_missing') return 'closed'
  if (error?.status === 401 || error?.status === 403) return 'session_expired'
  return null
}

const WARMUP_REASONS = new Set([
  'competes',
  'coach',
  'no_schedule',
  'not_today',
  'credential',
  'not_included',
])

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null)

/**
 * Lo que el puesto muestra de quien escaneó: nombre, credencial o categoría,
 * entrada en calor y, si ya había entrado, cuándo y por dónde. Todo opcional:
 * un servidor viejo responde sólo el veredicto y la pantalla sigue igual.
 */
export function normalizeStationScan(result) {
  const raw = result?.person
  const warmupReason = WARMUP_REASONS.has(raw?.warmup?.reason) ? raw.warmup.reason : null
  const person =
    raw && typeof raw === 'object'
      ? {
          kind: raw.kind === 'athlete' ? 'athlete' : 'ticket',
          name: text(raw.name),
          credential: text(raw.credential),
          detail: text(raw.detail),
          warmup: warmupReason
            ? { allowed: raw.warmup.allowed === true, reason: warmupReason }
            : null,
          portraitUrl: text(raw.portrait) ? stationPortraitUrl(raw.portrait) : null,
        }
      : null
  const previous = text(result?.previous?.at)
    ? { at: result.previous.at, gate: text(result.previous.gate) }
    : null
  return { outcome: result?.outcome ?? null, person, previous }
}

/** Cuánto vale un escaneo que quedó en duda para reconocerlo en el reintento. */
export const STATION_REPLAY_WINDOW_MS = 120_000

/**
 * Respuesta perdida: el servidor acreditó el ingreso pero el puesto no se
 * enteró (timeout) y pidió escanear de nuevo. El reintento vuelve con PLU06
 * (`already_used`), y sin esto el titular legítimo veía "ya ingresó" en rojo y
 * el molinete no abría.
 *
 * Solo se resuelve como ingreso si se cumplen las tres cosas: es el mismo
 * código que ESTE dispositivo dejó en duda, el ingreso previo lo registró esta
 * misma cuenta, y ocurrió dentro de la ventana (con la hora del servidor). Un
 * QR repetido por otra persona, o el de otro puesto, sigue saliendo en rojo.
 *
 * @param {object} result  respuesta de POST /checkin/station
 * @param {{ code: string, at: number } | null} pending  escaneo en duda
 * @param {string} code  código del reintento
 */
export function resolveStationReplay(result, pending, code, nowMs = Date.now()) {
  if (result?.outcome !== 'already_used' || !pending || pending.code !== code) return result
  if (nowMs - pending.at > STATION_REPLAY_WINDOW_MS) return result
  if (result.previous?.byCurrentAccount !== true) return result
  const previousAt = Date.parse(result.previous.at ?? '')
  const serverNow = Date.parse(result.serverNow ?? '')
  if (!Number.isFinite(previousAt) || !Number.isFinite(serverNow)) return result
  if (serverNow - previousAt > STATION_REPLAY_WINDOW_MS) return result
  const { previous: _previous, ...admitted } = result
  return { ...admitted, outcome: 'checked_in', replayed: true }
}

export function stationPortraitUrl(token) {
  return `/api/tickets/checkin/station/portrait?t=${encodeURIComponent(token)}`
}
