/**
 * eventSchedule.js — PLU ARG
 *
 * Grilla de competencia de una inscripción: qué día y en qué tanda entra a
 * plataforma ese atleta. Lo lee la credencial que escanea seguridad en la
 * puerta, el roster de check-in y el panel de inscripciones, así que el mapeo
 * y el formato viven acá y no repetidos en cada consumidor.
 *
 * Los dos niveles son opcionales por diseño: al inscribirse y pagar todavía no
 * hay grilla armada, y la organización asigna primero el día y más cerca de la
 * fecha la tanda. "A confirmar" es un estado legítimo que hay que poder
 * mostrar, no la ausencia de un dato.
 *
 * Ojo con `sessionDisplayName` de `format.js`: esa "sesión" es la de la cuenta
 * logueada, no la tanda de competencia.
 */

/** Proyección `schedule` de Supabase (snake_case) → forma de la UI. */
export function toCamelSchedule(row) {
  if (!row) return null
  return {
    dayId: row.day_id ?? row.dayId ?? null,
    dayIndex: row.day_index ?? row.dayIndex ?? null,
    dayLabel: row.day_label ?? row.dayLabel ?? null,
    dayDate: row.day_date ?? row.dayDate ?? null,
    sessionId: row.session_id ?? row.sessionId ?? null,
    sessionName: row.session_name ?? row.sessionName ?? null,
    platform: row.platform ?? null,
    weighInAt: row.weigh_in_at ?? row.weighInAt ?? null,
    startsAt: row.starts_at ?? row.startsAt ?? null,
  }
}

/** Tanda del catálogo del evento (staff_get_event_schedule). */
export function toCamelEventSession(row) {
  if (!row) return null
  return {
    id: row.id,
    eventDayId: row.eventDayId ?? row.event_day_id ?? null,
    dayIndex: row.dayIndex ?? row.day_index ?? null,
    name: row.name ?? '',
    platform: row.platform ?? '',
    platformId: row.platformId ?? row.platform_id ?? null,
    weighInAt: row.weighInAt ?? row.weigh_in_at ?? null,
    startsAt: row.startsAt ?? row.starts_at ?? null,
    sortOrder: row.sortOrder ?? row.sort_order ?? 0,
    assignedCount: Number(row.assignedCount ?? row.assigned_count ?? 0),
  }
}

/** Tablado del evento (event_platforms). */
export function toCamelEventPlatform(row) {
  if (!row) return null
  return {
    id: row.id,
    name: row.name ?? '',
    sortOrder: row.sortOrder ?? row.sort_order ?? 0,
  }
}

export function toCamelScheduleDay(row) {
  if (!row) return null
  return {
    id: row.id,
    dayIndex: row.dayIndex ?? row.day_index ?? null,
    label: row.label ?? '',
    date: row.date ?? null,
    assignedCount: Number(row.assignedCount ?? row.assigned_count ?? 0),
  }
}

export function toCamelEventSchedule(payload) {
  return {
    eventSlug: payload?.eventSlug ?? payload?.event_slug ?? null,
    platforms: (payload?.platforms ?? []).map(toCamelEventPlatform),
    days: (payload?.days ?? []).map(toCamelScheduleDay),
    sessions: (payload?.sessions ?? []).map(toCamelEventSession),
    unassignedCount: Number(payload?.unassignedCount ?? payload?.unassigned_count ?? 0),
  }
}

/** ¿Esta inscripción ya tiene día asignado? */
export function hasScheduledDay(schedule) {
  return Boolean(schedule?.dayId)
}

function localeTag(locale) {
  return locale === 'en' ? 'en-US' : 'es-AR'
}

/** "sáb 14 nov" — la fecha del día de competencia, sin el año, que ya se sabe. */
export function formatScheduleDate(schedule, locale = 'es') {
  if (!schedule?.dayDate) return ''
  const date = new Date(`${String(schedule.dayDate).slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return ''
  // es-AR devuelve "sáb, 14 nov": el punto de la abreviatura y la coma sobran
  // en una línea que ya está separada por medios puntos.
  return date
    .toLocaleDateString(localeTag(locale), { weekday: 'short', day: 'numeric', month: 'short' })
    .replaceAll('.', '')
    .replace(',', '')
}

/** Misma zona que el planner (`ORG_UTC_OFFSET` / migración 20260930100000). */
const ORG_TIME_ZONE = 'America/Argentina/Buenos_Aires'

/**
 * "08:30" — horario de pesaje o de inicio de tanda.
 *
 * 24 h fijo: es-AR sale en 12 h por defecto ("08:30 a. m.") y una grilla de
 * competencia no se lee así en ningún lado. La zona es siempre Buenos Aires:
 * el ISO se genera con offset -03:00 y no puede depender del TZ del runtime
 * (CI en UTC mostraba "12:00" donde la UI promete "09:00").
 */
export function formatScheduleTime(iso, locale = 'es') {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString(localeTag(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: ORG_TIME_ZONE,
  })
}

/**
 * Hora de algo que pudo haber pasado otro día (la lista del puesto): si no es
 * de hoy en Argentina, lleva el día adelante ("sáb 12 dic 21:40"). Una lista
 * de anoche que decía solo "21:40" parecía recién bajada.
 */
export function formatStampTime(iso, locale = 'es', now = new Date()) {
  const time = formatScheduleTime(iso, locale)
  if (!time) return ''
  const day = (value) =>
    new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
  if (day(iso) === day(now)) return time
  const date = new Date(iso)
    .toLocaleDateString(locale === 'en' ? 'en-US' : 'es-AR', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'America/Argentina/Buenos_Aires',
    })
    .replaceAll('.', '')
    .replace(',', '')
  return `${date} ${time}`
}

/**
 * Línea principal para la puerta: "Día 2 · sáb 14 nov · Tanda B".
 * Devuelve '' cuando no hay día asignado — el consumidor decide qué decir en
 * ese caso, porque el copy cambia según dónde se muestre.
 */
export function formatScheduleSummary(schedule, locale = 'es') {
  if (!hasScheduledDay(schedule)) return ''
  return [schedule.dayLabel, formatScheduleDate(schedule, locale), schedule.sessionName]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Segunda línea, la logística de la tanda: "Pesaje 08:30 · Plataforma 1".
 * Se separa del resumen porque en la credencial va en otra jerarquía y porque
 * suele llegar más tarde que la asignación de tanda.
 */
export function formatSessionDetail(schedule, locale = 'es', labels = {}) {
  if (!schedule?.sessionId) return ''
  const weighIn = formatScheduleTime(schedule.weighInAt, locale)
  const starts = formatScheduleTime(schedule.startsAt, locale)

  return [
    weighIn && `${labels.weighIn ?? 'Pesaje'} ${weighIn}`,
    starts && `${labels.starts ?? 'Inicio'} ${starts}`,
    schedule.platform,
  ]
    .filter(Boolean)
    .join(' · ')
}

// "Ronda 3.A" → Ronda / 3.A. Se respeta la palabra que usó la organización
// (es la de su cronograma); sin prefijo conocido va la etiqueta genérica.
const NAMED_SLOT = /^(d[ií]a|day|ronda|tanda|flight|grupo|plataforma|tablado|platform)\s+(.+)$/i

function namedSlot(key, text, fallbackLabel) {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  const match = raw.match(NAMED_SLOT)
  if (!match) return { key, label: fallbackLabel, value: raw, note: '' }
  const word = match[1]
  return {
    key,
    label: word[0].toUpperCase() + word.slice(1).toLowerCase(),
    value: match[2],
    note: '',
  }
}

/**
 * Casilleros de "pase de embarque" para la credencial: Día 1 · Ronda 3.A ·
 * Inicio 14:00 · Plataforma 1, cada uno con su rótulo y un valor corto que se
 * pueda imprimir grande. El día lleva la fecha y el inicio, el pesaje, como
 * nota. Sin día asignado devuelve [] (el consumidor dice "A confirmar"); los
 * casilleros que faltan (tanda sin hora, sin tablado) simplemente no van.
 */
export function competitionSlots(schedule, locale = 'es', labels = {}) {
  if (!hasScheduledDay(schedule)) return []
  const dayLabel = labels.day ?? 'Día'
  const day = namedSlot('day', schedule.dayLabel, dayLabel) ?? {
    key: 'day',
    label: dayLabel,
    value: String(Number(schedule.dayIndex ?? 0) + 1),
    note: '',
  }
  day.note = formatScheduleDate(schedule, locale)
  const starts = formatScheduleTime(schedule.startsAt, locale)
  const weighIn = formatScheduleTime(schedule.weighInAt, locale)
  return [
    day,
    schedule.sessionId
      ? namedSlot('session', schedule.sessionName, labels.session ?? 'Tanda')
      : null,
    schedule.sessionId && starts
      ? {
          key: 'starts',
          label: labels.starts ?? 'Inicio',
          value: starts,
          note: weighIn ? `${labels.weighIn ?? 'Pesaje'} ${weighIn}` : '',
        }
      : null,
    schedule.sessionId
      ? namedSlot('platform', schedule.platform, labels.platform ?? 'Plataforma')
      : null,
  ].filter(Boolean)
}
