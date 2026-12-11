import { HttpError } from '../../lib/errors.js'
import { PRIMARY_ORGANIZATION_ID } from '../../lib/organizations.js'

/**
 * Pulso del equipo de Seguridad — PLU ARG
 *
 * "¿Está todo OK?" cada 40 minutos desde la puerta. Este módulo arma la fila
 * (con quién contestó SIEMPRE desde la sesión), la guarda de forma idempotente
 * y resume las respuestas para la pestaña Métricas.
 *
 * El resumen se calcula acá y no en SQL: son pocas filas por evento (30 personas
 * × una cada 40 min × 8 h ≈ 360) y así queda testeable sin base.
 */

/** Cada cuánto se pregunta. El teléfono y el tablero leen el mismo número. */
export const PULSE_INTERVAL_MINUTES = 40
/** Margen antes de marcar a alguien como "sin contestar". */
export const PULSE_GRACE_MINUTES = 10
/** Pasado esto sin contestar, se asume que terminó su turno: no es alarma. */
export const PULSE_GONE_MINUTES = 120
/** Temas rápidos del "No": agrupan el problema sin obligar a escribir mucho. */
export const PULSE_TOPICS = ['camera', 'signal', 'list', 'crowd', 'people', 'other']

const BUCKET_MINUTES = 20
const DEFAULT_WINDOW_HOURS = 8
const MAX_ROWS = 1500
// Una respuesta que sale de la cola sin señal conserva su hora, pero nunca
// más vieja que esto ni en el futuro: el teléfono puede tener la hora mal.
const MAX_BACKDATE_MS = 3 * 60 * 60_000
const MAX_FUTURE_MS = 2 * 60_000

const COLUMNS =
  'id, account_id, account_label, role, gate, ok, note, topics, pending_offline, online, app_release, answered_at, received_at, status, resolved_by, resolved_at, resolution_note'

const clip = (value, max) => {
  if (typeof value !== 'string') return null
  const text = value.replace(/\s+/g, ' ').trim().slice(0, max)
  return text || null
}

/** Hora de la respuesta: la del teléfono si es creíble, si no la del servidor. */
export function clampAnsweredAt(value, now = Date.now()) {
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN
  if (!Number.isFinite(parsed)) return new Date(now).toISOString()
  if (parsed > now + MAX_FUTURE_MS || parsed < now - MAX_BACKDATE_MS) return new Date(now).toISOString()
  return new Date(Math.min(parsed, now)).toISOString()
}

/**
 * Fila lista para insertar. `account*`, `role` y `gate` vienen de la sesión.
 * Devuelve null si falta algo esencial o si un "No" no trae explicación.
 */
export function buildPulseRow({
  id,
  eventId,
  accountId,
  accountLabel,
  role = null,
  gate = null,
  ok,
  note = null,
  topics = [],
  pendingOffline = null,
  online = null,
  release = null,
  deviceId = null,
  answeredAt = null,
  now = Date.now(),
  organizationId = PRIMARY_ORGANIZATION_ID,
}) {
  if (!id || !eventId || !accountId || !accountLabel || typeof ok !== 'boolean') return null
  const cleanNote = clip(note, 500)
  if (!ok && (!cleanNote || cleanNote.length < 3)) return null
  const cleanTopics = ok
    ? []
    : [...new Set((topics ?? []).filter((topic) => PULSE_TOPICS.includes(topic)))].slice(0, 6)
  const pending = Number.isSafeInteger(pendingOffline) && pendingOffline >= 0
    ? Math.min(pendingOffline, 100_000)
    : null
  return {
    id,
    organization_id: organizationId,
    event_id: eventId,
    account_id: String(accountId).slice(0, 120),
    account_label: String(accountLabel).slice(0, 200),
    role: clip(role, 60),
    gate: clip(gate, 80),
    ok,
    note: ok ? null : cleanNote,
    topics: cleanTopics,
    pending_offline: pending,
    online: typeof online === 'boolean' ? online : null,
    app_release: clip(release, 60),
    device_id: clip(deviceId, 120),
    answered_at: clampAnsweredAt(answeredAt, now),
    status: ok ? 'ok' : 'open',
  }
}

/** "Nombre · mail" o "id:mail" -> lo que reconoce quien mira el tablero. */
export function pulseDisplayName(label) {
  const text = String(label ?? '')
  if (text.includes(' · ')) return text.split(' · ')[0]
  if (/^[^:@\s]+:/.test(text)) return text.split(':').slice(1).join(':')
  return text
}

export function mapPulse(row) {
  return {
    id: row.id,
    accountId: row.account_id,
    name: pulseDisplayName(row.account_label),
    role: row.role ?? null,
    gate: row.gate ?? null,
    ok: row.ok,
    note: row.note ?? null,
    topics: row.topics ?? [],
    pendingOffline: row.pending_offline ?? null,
    online: row.online ?? null,
    release: row.app_release ?? null,
    answeredAt: row.answered_at,
    status: row.status,
    resolvedBy: row.resolved_by ? pulseDisplayName(row.resolved_by) : null,
    resolvedAt: row.resolved_at ?? null,
    resolutionNote: row.resolution_note ?? null,
  }
}

/** Estado de una persona según su última respuesta. */
export function pulsePersonState(lastAnsweredAt, lastStatus, now) {
  const age = now - Date.parse(lastAnsweredAt)
  if (!Number.isFinite(age)) return 'gone'
  if (age > PULSE_GONE_MINUTES * 60_000) return 'gone'
  if (lastStatus === 'open') return 'issue'
  if (age > (PULSE_INTERVAL_MINUTES + PULSE_GRACE_MINUTES) * 60_000) return 'late'
  return 'ok'
}

const STATE_RANK = { issue: 0, late: 1, ok: 2, gone: 3 }

/**
 * Resumen para la pestaña Métricas.
 * @param {object[]} rows  filas de la ventana (cualquier orden)
 * @param {object[]} openRows  problemas abiertos (pueden ser más viejos que la ventana)
 */
export function summarizePulses(
  rows,
  openRows = [],
  { now = Date.now(), windowHours = DEFAULT_WINDOW_HOURS } = {},
) {
  const pulses = rows.map(mapPulse).sort((a, b) => Date.parse(b.answeredAt) - Date.parse(a.answeredAt))
  const hourAgo = now - 60 * 60_000
  const lastHour = pulses.filter((pulse) => Date.parse(pulse.answeredAt) >= hourAgo)
  const lastHourOk = lastHour.filter((pulse) => pulse.ok).length

  // Una fila por persona: la última respuesta manda.
  const byAccount = new Map()
  for (const pulse of pulses) {
    const person = byAccount.get(pulse.accountId)
    if (!person) {
      byAccount.set(pulse.accountId, {
        accountId: pulse.accountId,
        name: pulse.name,
        role: pulse.role,
        gate: pulse.gate,
        lastAnsweredAt: pulse.answeredAt,
        lastOk: pulse.ok,
        lastStatus: pulse.status,
        lastNote: pulse.note,
        pendingOffline: pulse.pendingOffline,
        online: pulse.online,
        release: pulse.release,
        answers: 1,
        issues: pulse.ok ? 0 : 1,
      })
    } else {
      person.answers += 1
      if (!pulse.ok) person.issues += 1
    }
  }
  const people = [...byAccount.values()]
    .map((person) => ({ ...person, state: pulsePersonState(person.lastAnsweredAt, person.lastStatus, now) }))
    .sort(
      (a, b) =>
        STATE_RANK[a.state] - STATE_RANK[b.state] ||
        Date.parse(a.lastAnsweredAt) - Date.parse(b.lastAnsweredAt) ||
        a.name.localeCompare(b.name),
    )

  // Serie por tramos de 20 min, alineados al reloj, de la ventana completa.
  const bucketMs = BUCKET_MINUTES * 60_000
  const lastStart = Math.floor(now / bucketMs) * bucketMs
  const count = Math.round((windowHours * 60) / BUCKET_MINUTES)
  const series = Array.from({ length: count }, (_, index) => ({
    start: new Date(lastStart - (count - 1 - index) * bucketMs).toISOString(),
    ok: 0,
    issues: 0,
  }))
  const firstStart = lastStart - (count - 1) * bucketMs
  for (const pulse of pulses) {
    const at = Date.parse(pulse.answeredAt)
    if (!(at >= firstStart)) continue
    const index = Math.min(count - 1, Math.floor((at - firstStart) / bucketMs))
    if (pulse.ok) series[index].ok += 1
    else series[index].issues += 1
  }

  const openIssues = openRows
    .map(mapPulse)
    .sort((a, b) => Date.parse(b.answeredAt) - Date.parse(a.answeredAt))
  const issues = pulses.filter((pulse) => !pulse.ok).slice(0, 40)
  const active = people.filter((person) => person.state !== 'gone')

  return {
    serverNow: new Date(now).toISOString(),
    intervalMinutes: PULSE_INTERVAL_MINUTES,
    graceMinutes: PULSE_GRACE_MINUTES,
    bucketMinutes: BUCKET_MINUTES,
    windowHours,
    totals: {
      answersLastHour: lastHour.length,
      okLastHour: lastHourOk,
      issuesLastHour: lastHour.length - lastHourOk,
      okRateLastHour: lastHour.length ? Math.round((lastHourOk / lastHour.length) * 100) : null,
      openIssues: openIssues.length,
      activePeople: active.length,
      okPeople: active.filter((person) => person.state === 'ok').length,
      latePeople: active.filter((person) => person.state === 'late').length,
      issuePeople: active.filter((person) => person.state === 'issue').length,
      pendingOffline: active.reduce((sum, person) => sum + (person.pendingOffline ?? 0), 0),
    },
    people,
    series,
    openIssues,
    issues,
  }
}

const isDuplicateKey = (error) => error?.code === '23505'
const isMissingTable = (error) =>
  error?.code === '42P01' || error?.code === 'PGRST205' || /event_staff_pulses/.test(error?.message ?? '') && /does not exist|schema cache/.test(error?.message ?? '')

function unavailable() {
  return new HttpError(503, 'Falta aplicar la migración del pulso del equipo.', {
    code: 'pulse_unavailable',
  })
}

export function createStaffPulseRepository(client) {
  if (!client) throw new HttpError(503, 'Supabase Admin no esta configurado.')

  return {
    /**
     * Guarda una respuesta. Un reintento con el mismo id devuelve
     * `{ duplicate: true }` sin error: la respuesta ya estaba.
     */
    async record(input) {
      const row = buildPulseRow(input)
      if (!row) throw new HttpError(400, 'Respuesta inválida. Si algo no está bien, contá qué pasa.')
      const { error } = await client.from('event_staff_pulses').insert(row)
      if (error) {
        if (isDuplicateKey(error)) {
          // Mismo id de OTRA cuenta o de otro evento no se confirma como propio.
          const { data: existing, error: readError } = await client
            .from('event_staff_pulses')
            .select('id, event_id, account_id')
            .eq('id', row.id)
            .maybeSingle()
          if (readError) throw readError
          if (existing?.event_id !== row.event_id || existing?.account_id !== row.account_id) {
            throw new HttpError(409, 'Respuesta inválida.')
          }
          return { id: row.id, duplicate: true }
        }
        if (isMissingTable(error)) throw unavailable()
        throw error
      }
      return { id: row.id, duplicate: false }
    },

    /** Ventana reciente + problemas abiertos, en dos lecturas paralelas. */
    async summary(eventId, { windowHours = DEFAULT_WINDOW_HOURS, now = Date.now() } = {}) {
      const since = new Date(now - windowHours * 60 * 60_000).toISOString()
      const [recent, open] = await Promise.all([
        client
          .from('event_staff_pulses')
          .select(COLUMNS)
          .eq('event_id', eventId)
          .gte('answered_at', since)
          .order('answered_at', { ascending: false })
          .limit(MAX_ROWS),
        client
          .from('event_staff_pulses')
          .select(COLUMNS)
          .eq('event_id', eventId)
          .eq('status', 'open')
          .order('answered_at', { ascending: false })
          .limit(100),
      ])
      for (const result of [recent, open]) {
        if (result.error) {
          if (isMissingTable(result.error)) throw unavailable()
          throw result.error
        }
      }
      return summarizePulses(recent.data ?? [], open.data ?? [], { now, windowHours })
    },

    /** Cierra un problema abierto de ESTE evento; uno ya cerrado no se reabre. */
    async resolve(eventId, pulseId, { resolvedBy, resolutionNote = null }) {
      const { data, error } = await client
        .from('event_staff_pulses')
        .update({
          status: 'resolved',
          resolved_by: String(resolvedBy).slice(0, 200),
          resolved_at: new Date().toISOString(),
          resolution_note: clip(resolutionNote, 300),
        })
        .eq('id', pulseId)
        .eq('event_id', eventId)
        .eq('status', 'open')
        .select(COLUMNS)
        .maybeSingle()
      if (error) {
        if (isMissingTable(error)) throw unavailable()
        throw error
      }
      if (!data) throw new HttpError(404, 'El problema no existe o ya estaba resuelto.')
      return mapPulse(data)
    },
  }
}
