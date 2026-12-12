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

const BASE_COLUMNS =
  'id, account_id, account_label, role, gate, ok, note, topics, pending_offline, online, app_release, device_id, answered_at, received_at, status, resolved_by, resolved_at, resolution_note'
// Llegan con 20280128100000. Sin esa migración se lee y se guarda sin ellas.
const EXTRA_COLUMNS = ', client_errors, request_id'
/** Un pedido de chequeo nuevo no sale si hubo otro hace menos de esto. */
export const PULSE_REQUEST_COOLDOWN_MS = 2 * 60_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const clip = (value, max) => {
  if (typeof value !== 'string') return null
  const text = value.replace(/\s+/g, ' ').trim().slice(0, max)
  return text || null
}

/**
 * Hora de la respuesta en el reloj del servidor. Con `sentAt` (hora del
 * teléfono al mandar) se usa solo la diferencia entre contestar y mandar, así
 * un teléfono adelantado o atrasado no corre la respuesta. Sin `sentAt`
 * (versión vieja de la app), la del teléfono si es creíble, si no la del
 * servidor.
 */
export function clampAnsweredAt(value, now = Date.now(), sentAt = null) {
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN
  if (!Number.isFinite(parsed)) return new Date(now).toISOString()
  const sent = typeof sentAt === 'string' ? Date.parse(sentAt) : Number.NaN
  if (Number.isFinite(sent)) {
    const waited = sent - parsed
    if (waited >= 0 && waited <= MAX_BACKDATE_MS) return new Date(now - waited).toISOString()
    return new Date(now).toISOString()
  }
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
  sentAt = null,
  clientErrors = null,
  requestId = null,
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
  const errors = Number.isSafeInteger(clientErrors) && clientErrors >= 0 ? Math.min(clientErrors, 100_000) : null
  const extra = {}
  if (errors !== null) extra.client_errors = errors
  if (typeof requestId === 'string' && UUID.test(requestId)) extra.request_id = requestId
  return {
    ...extra,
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
    answered_at: clampAnsweredAt(answeredAt, now, sentAt),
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
    deviceId: row.device_id ?? null,
    answeredAt: row.answered_at,
    status: row.status,
    resolvedBy: row.resolved_by ? pulseDisplayName(row.resolved_by) : null,
    resolvedAt: row.resolved_at ?? null,
    resolutionNote: row.resolution_note ?? null,
    clientErrors: row.client_errors ?? null,
    requestId: row.request_id ?? null,
  }
}

export function mapPulseRequest(row) {
  if (!row) return null
  return {
    id: row.id,
    requestedAt: row.requested_at,
    requestedBy: pulseDisplayName(row.requested_by),
    note: row.note ?? null,
  }
}

/**
 * Quién contestó desde el último pedido y quién falta. "Falta" = estaba
 * activo cuando se pidió (contestó en las 2 h anteriores), no contestó después
 * y todavía no se fue (su última respuesta tiene menos de 2 h): quien terminó
 * su turno después del pedido no puede quedar "faltando" para siempre.
 * `open`: el pedido es de los últimos 50 min. Pasado eso, quien no contestó ya
 * figura como atrasado y el veredicto no lo cuenta dos veces.
 */
export function summarizePulseRequest(request, pulses, now = Date.now()) {
  if (!request) return null
  const at = Date.parse(request.requestedAt)
  const answered = new Map()
  const expected = new Map()
  for (const pulse of pulses) {
    const answeredAt = Date.parse(pulse.answeredAt)
    if (answeredAt >= at || pulse.requestId === request.id) {
      if (!answered.has(pulse.accountId)) answered.set(pulse.accountId, pulse)
    } else if (answeredAt >= at - PULSE_GONE_MINUTES * 60_000) {
      if (!expected.has(pulse.accountId)) expected.set(pulse.accountId, pulse)
    }
  }
  const goneBefore = now - PULSE_GONE_MINUTES * 60_000
  const missing = [...expected.values()]
    .filter((pulse) => !answered.has(pulse.accountId))
    .filter((pulse) => Date.parse(pulse.answeredAt) >= goneBefore)
    .map((pulse) => ({ accountId: pulse.accountId, name: pulse.name, gate: pulse.gate }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const replies = [...answered.values()]
  return {
    ...request,
    answered: replies.length,
    ok: replies.filter((pulse) => pulse.ok).length,
    issues: replies.filter((pulse) => !pulse.ok).length,
    expected: replies.length + missing.length,
    missing,
    open: now - at <= (PULSE_INTERVAL_MINUTES + PULSE_GRACE_MINUTES) * 60_000,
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
  {
    now = Date.now(),
    windowHours = DEFAULT_WINDOW_HOURS,
    lastRequest = null,
    currentRelease = null,
  } = {},
) {
  const pulses = rows.map(mapPulse).sort((a, b) => Date.parse(b.answeredAt) - Date.parse(a.answeredAt))
  const hourAgo = now - 60 * 60_000
  const lastHour = pulses.filter((pulse) => Date.parse(pulse.answeredAt) >= hourAgo)
  const lastHourOk = lastHour.filter((pulse) => pulse.ok).length

  // Una fila por persona: la última respuesta manda. Los ingresos sin enviar
  // son por teléfono: con dos teléfonos se suma la última respuesta de cada
  // uno (de los últimos 50 min), no solo la del que contestó último.
  const freshSince = now - (PULSE_INTERVAL_MINUTES + PULSE_GRACE_MINUTES) * 60_000
  const byAccount = new Map()
  const devicesByAccount = new Map()
  for (const pulse of pulses) {
    const devices = devicesByAccount.get(pulse.accountId) ?? new Map()
    devicesByAccount.set(pulse.accountId, devices)
    const deviceKey = pulse.deviceId ?? ''
    if (!devices.has(deviceKey)) devices.set(deviceKey, pulse)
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
        errorsLastHour: Date.parse(pulse.answeredAt) >= hourAgo ? (pulse.clientErrors ?? 0) : 0,
      })
    } else {
      person.answers += 1
      if (!pulse.ok) person.issues += 1
      if (Date.parse(pulse.answeredAt) >= hourAgo) person.errorsLastHour += pulse.clientErrors ?? 0
    }
  }
  for (const person of byAccount.values()) {
    const latestByDevice = [...devicesByAccount.get(person.accountId).values()]
    if (latestByDevice.length < 2) continue
    const freshDevices = latestByDevice.filter((pulse) => Date.parse(pulse.answeredAt) >= freshSince)
    if (freshDevices.length < 2) continue
    person.pendingOffline = freshDevices.reduce((sum, pulse) => sum + (pulse.pendingOffline ?? 0), 0)
    // Sin señal si alguno de sus teléfonos al día dijo que no tenía.
    if (freshDevices.some((pulse) => pulse.online === false)) person.online = false
    person.devices = freshDevices.length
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
  // Solo los resueltos: los abiertos ya viajan en `openIssues` (antes iban dos
  // veces, y con 40 abiertos la lista de resueltos quedaba vacía).
  const issues = pulses.filter((pulse) => !pulse.ok && pulse.status === 'resolved').slice(0, 40)
  // Cuánto se tarda en atender un "Problema": mediana de los resueltos de la
  // ventana, y hace cuánto espera el abierto más viejo.
  const resolveMinutes = pulses
    .filter((pulse) => !pulse.ok && pulse.status === 'resolved' && pulse.resolvedAt)
    .map((pulse) => (Date.parse(pulse.resolvedAt) - Date.parse(pulse.answeredAt)) / 60_000)
    .filter((minutes) => Number.isFinite(minutes) && minutes >= 0)
    .sort((a, b) => a - b)
  const resolveMedianMinutes = resolveMinutes.length
    ? Math.round(
        resolveMinutes.length % 2
          ? resolveMinutes[(resolveMinutes.length - 1) / 2]
          : (resolveMinutes[resolveMinutes.length / 2 - 1] + resolveMinutes[resolveMinutes.length / 2]) / 2,
      )
    : null
  const oldestOpenAt = openIssues.reduce(
    (oldest, issue) => Math.min(oldest, Date.parse(issue.answeredAt) || oldest),
    Infinity,
  )
  const active = people.filter((person) => person.state !== 'gone')
  // Señal y cola sin sincronizar valen lo que la última respuesta: una de hace
  // más de 50 min ya no describe el teléfono (pudo reconectarse y sincronizar).
  const fresh = active.filter((person) => Date.parse(person.lastAnsweredAt) >= freshSince)
  // Qué versión de la app tiene cada teléfono que contestó en los últimos
  // 50 min (una respuesta más vieja no dice qué tiene hoy: pudo recargar).
  // Vigente = la del servidor (el commit del deploy, `currentRelease`): votar
  // por la más usada marcaba como viejos a los primeros que recargaban después
  // de un deploy. Sin `currentRelease` (local) no se marca a nadie.
  const releaseCounts = new Map()
  for (const person of fresh) {
    if (person.release) releaseCounts.set(person.release, (releaseCounts.get(person.release) ?? 0) + 1)
  }
  const releases = [...releaseCounts.entries()]
    .map(([release, count]) => ({ release, people: count, current: Boolean(currentRelease) && release === currentRelease }))
    .sort((a, b) => Number(b.current) - Number(a.current) || b.people - a.people || a.release.localeCompare(b.release))
  const outdatedPeople = currentRelease
    ? fresh.filter((person) => person.release && person.release !== currentRelease).length
    : 0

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
      pendingOffline: fresh.reduce((sum, person) => sum + (person.pendingOffline ?? 0), 0),
      clientErrorsLastHour: lastHour.reduce((sum, pulse) => sum + (pulse.clientErrors ?? 0), 0),
      offlinePeople: fresh.filter((person) => person.online === false).length,
      outdatedPeople,
      resolvedInWindow: resolveMinutes.length,
      resolveMedianMinutes,
      oldestOpenMinutes: Number.isFinite(oldestOpenAt) ? Math.max(0, Math.round((now - oldestOpenAt) / 60_000)) : null,
    },
    people,
    series,
    openIssues,
    issues,
    releases,
    lastRequest: summarizePulseRequest(lastRequest, pulses, now),
  }
}

/** Margen antes del turno de una zona: el equipo llega y arma el puesto antes. */
const AREA_SHIFT_LEAD_MS = 30 * 60_000

function zoneOnShift(zone, now) {
  const start = zone.shiftStart ? Date.parse(new Date(zone.shiftStart).toISOString()) : null
  const end = zone.shiftEnd ? Date.parse(new Date(zone.shiftEnd).toISOString()) : null
  return (start === null || now >= start - AREA_SHIFT_LEAD_MS) && (end === null || now <= end)
}

/**
 * Quien está asignado a una zona cuyo turno terminó no está "atrasado": dejó
 * de contestar porque se fue. Sin esto, al cierre de cada turno toda esa gente
 * pasaba a Atrasado ~70 min y el veredicto se ponía en ámbar. Pasa a "fuera de
 * turno" (gone) y se recuentan los totales que dependen del estado.
 *
 * @param {ReturnType<typeof summarizePulses>} summary
 * @param {object[]} zones  mismas zonas que `summarizePulseAreas`
 */
export function applyZoneShifts(summary, zones = [], now = Date.now()) {
  const offShift = new Set()
  for (const zone of zones) {
    if (zoneOnShift(zone, now)) continue
    for (const member of Array.isArray(zone.members) ? zone.members : []) offShift.add(member.id)
  }
  if (!offShift.size) return summary
  const people = summary.people.map((person) =>
    person.state === 'late' && offShift.has(person.accountId) ? { ...person, state: 'gone' } : person,
  )
  const active = people.filter((person) => person.state !== 'gone')
  return {
    ...summary,
    people,
    totals: {
      ...summary.totals,
      activePeople: active.length,
      latePeople: active.filter((person) => person.state === 'late').length,
    },
  }
}

/**
 * Estado por área (zona de seguridad del evento) para la pestaña Métricas.
 * Cada persona activa cuenta en la zona a la que está asignada; quien no está
 * asignada a ninguna cuenta por el puesto con el que contestó. Un área en
 * turno con gente asignada y sin una sola respuesta en 2 h queda «silent»:
 * es el punto ciego que el tablero por persona no muestra.
 *
 * @param {object[]} people  `summarizePulses().people`
 * @param {object[]} openIssues  `summarizePulses().openIssues`
 * @param {{ name: string, shiftStart?: string|Date|null, shiftEnd?: string|Date|null,
 *   members?: { id: string, name: string }[] }[]} zones  en el orden del evento
 */
export function summarizePulseAreas(people = [], openIssues = [], zones = [], now = Date.now()) {
  const zoneOf = new Map()
  const zoneByName = new Map()
  const areas = zones.map((zone) => {
    const members = Array.isArray(zone.members) ? zone.members : []
    const area = {
      name: zone.name,
      zone: true,
      onShift: zoneOnShift(zone, now),
      assigned: members.length,
      memberIds: new Set(members.map((member) => member.id)),
      members,
      people: [],
      openIssues: 0,
    }
    for (const member of members) if (!zoneOf.has(member.id)) zoneOf.set(member.id, area)
    zoneByName.set(zone.name, area)
    return area
  })
  const loose = new Map()
  const areaFor = (accountId, gate) => {
    const assigned = zoneOf.get(accountId)
    if (assigned) return assigned
    const named = gate ? zoneByName.get(gate) : null
    if (named) return named
    const key = gate || ''
    if (!loose.has(key)) {
      loose.set(key, { name: gate || null, zone: false, onShift: true, assigned: 0, memberIds: new Set(), members: [], people: [], openIssues: 0 })
    }
    return loose.get(key)
  }
  for (const person of people) {
    if (person.state === 'gone') continue
    areaFor(person.accountId, person.gate).people.push(person)
  }
  for (const issue of openIssues) areaFor(issue.accountId, issue.gate).openIssues += 1

  return [...areas, ...loose.values()]
    .filter((area) => area.zone || area.people.length || area.openIssues)
    .map((area) => {
      const answered = new Set(area.people.map((person) => person.accountId))
      const count = (state) => area.people.filter((person) => person.state === state).length
      const issue = count('issue')
      const late = count('late')
      const silentMembers = area.members
        .filter((member) => !answered.has(member.id))
        .map((member) => member.name)
        .sort((a, b) => a.localeCompare(b))
      const lastAnsweredAt = area.people.reduce(
        (latest, person) => (!latest || Date.parse(person.lastAnsweredAt) > Date.parse(latest) ? person.lastAnsweredAt : latest),
        null,
      )
      let state = 'idle'
      if (issue || area.openIssues) state = 'issue'
      else if (area.onShift && area.assigned > 0 && area.people.length === 0) state = 'silent'
      else if (late) state = 'late'
      else if (area.people.length) state = 'ok'
      // En turno y sin nadie asignado: no es "fuera de turno".
      else if (area.zone && area.onShift && area.assigned === 0) state = 'unstaffed'
      return {
        name: area.name,
        zone: area.zone,
        onShift: area.onShift,
        state,
        assigned: area.assigned,
        active: area.people.length,
        ok: count('ok'),
        late,
        issue,
        openIssues: area.openIssues,
        // Asignadas a la zona sin una respuesta en 2 h (solo en turno: fuera de
        // turno no se espera que contesten).
        silentMembers: area.onShift ? silentMembers : [],
        lastAnsweredAt,
      }
    })
}

const isDuplicateKey = (error) => error?.code === '23505'
// Columna que la base todavía no tiene (falta 20280128100000).
const isMissingColumn = (error) =>
  error?.code === '42703' || error?.code === 'PGRST204' || /column .* does not exist|Could not find the '.*' column/i.test(error?.message ?? '')
const isMissingTable = (error) =>
  error?.code === '42P01' || error?.code === 'PGRST205' || /event_staff_pulses/.test(error?.message ?? '') && /does not exist|schema cache/.test(error?.message ?? '')

function unavailable() {
  return new HttpError(503, 'Falta aplicar la migración del pulso del equipo.', {
    code: 'pulse_unavailable',
  })
}

export function createStaffPulseRepository(client) {
  if (!client) throw new HttpError(503, 'Supabase Admin no esta configurado.')

  // Se apaga solo la primera vez que la base dice que no tiene las columnas
  // nuevas: desde ahí se lee y se guarda sin ellas, sin reintentar cada vez.
  let extraColumns = true
  const columns = () => BASE_COLUMNS + (extraColumns ? EXTRA_COLUMNS : '')

  /** Corre `run(columns)`; si faltan las columnas nuevas, repite sin ellas. */
  async function withColumns(run) {
    const result = await run(columns())
    if (result.error && extraColumns && isMissingColumn(result.error)) {
      extraColumns = false
      return run(columns())
    }
    return result
  }

  async function insertPulse(row) {
    let { error } = await client.from('event_staff_pulses').insert(row)
    if (error && isMissingColumn(error) && ('client_errors' in row || 'request_id' in row)) {
      extraColumns = false
      const { client_errors: _errors, request_id: _request, ...base } = row
      ;({ error } = await client.from('event_staff_pulses').insert(base))
    }
    return error
  }

  async function lastRequest(eventId) {
    const { data, error } = await client
      .from('event_staff_pulse_requests')
      .select('id, requested_by, note, requested_at')
      .eq('event_id', eventId)
      .order('requested_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    // Sin la tabla de pedidos (falta 20280128100000) el tablero sigue sin ellos.
    if (error) {
      if (isMissingTable(error) || /event_staff_pulse_requests/.test(error.message ?? '')) return null
      throw error
    }
    return mapPulseRequest(data)
  }

  return {
    latestRequest: lastRequest,

    /**
     * Guarda una respuesta. Un reintento con el mismo id devuelve
     * `{ duplicate: true }` sin error: la respuesta ya estaba.
     */
    async record(input) {
      const row = buildPulseRow(input)
      if (!row) throw new HttpError(400, 'Respuesta inválida. Si algo no está bien, contá qué pasa.')
      const error = await insertPulse(row)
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

    /** Ventana reciente, problemas abiertos y último pedido: tres lecturas en paralelo. */
    async summary(eventId, { windowHours = DEFAULT_WINDOW_HOURS, now = Date.now(), currentRelease = null } = {}) {
      const since = new Date(now - windowHours * 60 * 60_000).toISOString()
      const [recent, open, request] = await Promise.all([
        withColumns((cols) =>
          client
            .from('event_staff_pulses')
            .select(cols)
            .eq('event_id', eventId)
            .gte('answered_at', since)
            .order('answered_at', { ascending: false })
            .limit(MAX_ROWS),
        ),
        withColumns((cols) =>
          client
            .from('event_staff_pulses')
            .select(cols)
            .eq('event_id', eventId)
            .eq('status', 'open')
            .order('answered_at', { ascending: false })
            .limit(100),
        ),
        lastRequest(eventId),
      ])
      for (const result of [recent, open]) {
        if (result.error) {
          if (isMissingTable(result.error)) throw unavailable()
          throw result.error
        }
      }
      return summarizePulses(recent.data ?? [], open.data ?? [], {
        now,
        windowHours,
        lastRequest: request,
        currentRelease,
      })
    },

    /**
     * "Pedir chequeo ahora": un pedido nuevo para todo el equipo del evento.
     * Si ya hubo uno hace menos de 2 min, devuelve ese (dos personas mirando el
     * tablero no duplican la pregunta en los teléfonos).
     */
    async request(eventId, { requestedBy, note = null, now = Date.now() }) {
      const previous = await lastRequest(eventId)
      if (previous && now - Date.parse(previous.requestedAt) < PULSE_REQUEST_COOLDOWN_MS) {
        return { request: previous, recent: true }
      }
      const { data, error } = await client
        .from('event_staff_pulse_requests')
        .insert({
          event_id: eventId,
          requested_by: String(requestedBy).slice(0, 200),
          note: clip(note, 200),
        })
        .select('id, requested_by, note, requested_at')
        .single()
      if (error) {
        if (isMissingTable(error) || /event_staff_pulse_requests/.test(error.message ?? '')) {
          throw new HttpError(503, 'Falta aplicar la migración de pedidos de chequeo.', {
            code: 'pulse_request_unavailable',
          })
        }
        throw error
      }
      return { request: mapPulseRequest(data), recent: false }
    },

    /** Cierra un problema abierto de ESTE evento; uno ya cerrado no se reabre. */
    async resolve(eventId, pulseId, { resolvedBy, resolutionNote = null }) {
      const { data, error } = await withColumns((cols) =>
        client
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
          .select(cols)
          .maybeSingle(),
      )
      if (error) {
        if (isMissingTable(error)) throw unavailable()
        throw error
      }
      if (!data) throw new HttpError(404, 'El problema no existe o ya estaba resuelto.')
      return mapPulse(data)
    },
  }
}
