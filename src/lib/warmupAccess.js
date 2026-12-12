/**
 * Entrada en calor de un competidor (20271204100000).
 *
 * Su credencial abre la puerta todos los días del meet, pero la entrada en
 * calor sólo el día en que compite o los días en que compite alguien a quien
 * entrena (vínculo cargado en el pesaje). La organización puede además
 * habilitar a una persona todos los días del torneo (`event_warmup_passes`,
 * 20280124100000): razón `pass`. Sin día asignado en la grilla no se
 * bloquea: no hay con qué decidir. La regla la aplica
 * `staff_check_in_registration` en SQL; esto sólo da forma a lo que el servidor
 * cuenta para que la puerta lo explique antes de tocar "Registrar ingreso".
 */

import { calendarDateInTimeZone } from './format.js'
import { formatBundleDay } from './ticketBundle.js'

export const WARMUP_ZONE_SCOPE = 'athletes_coaches'

export const WARMUP_REASON = Object.freeze({
  COMPETES: 'competes',
  COACH: 'coach',
  PASS: 'pass',
  NO_SCHEDULE: 'no_schedule',
  NOT_TODAY: 'not_today',
})

const REASONS = new Set(Object.values(WARMUP_REASON))
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

function cleanDay(value) {
  const day = String(value ?? '').slice(0, 10)
  return DAY_RE.test(day) ? day : null
}

/** Normaliza `registration.warmup` de la credencial de staff. null si no vino. */
export function normalizeWarmupAccess(raw) {
  if (!raw || typeof raw !== 'object') return null
  const reason = REASONS.has(raw.reason) ? raw.reason : null
  if (!reason) return null
  const checkIn = raw.check_in ?? raw.checkIn ?? null
  return {
    allowed: reason !== WARMUP_REASON.NOT_TODAY,
    reason,
    competesDay: cleanDay(raw.competes_day ?? raw.competesDay),
    coaching: (Array.isArray(raw.coaching) ? raw.coaching : [])
      .map((item) => ({
        registrationId: item?.registration_id ?? item?.registrationId ?? null,
        name: String(item?.name ?? '').trim(),
        day: cleanDay(item?.day),
        today: item?.today === true,
      }))
      .filter((item) => item.name),
    checkedInAt: checkIn?.scanned_at ?? checkIn?.scannedAt ?? null,
  }
}

/**
 * La misma regla que `registration_warmup_access`, resuelta con la lista del
 * teléfono (`warmup` de cada inscripción, 20280107100000) para decidir sin
 * señal. null si la lista no trae el dato (servidor anterior): sin dato, la
 * entrada en calor sigue pidiendo conexión.
 */
export function offlineWarmupAccess(listWarmup, now = new Date()) {
  if (!listWarmup || typeof listWarmup !== 'object') return null
  const today = calendarDateInTimeZone(now)
  const competesDay = cleanDay(listWarmup.competesDay)
  const coachingDays = (Array.isArray(listWarmup.coachingDays) ? listWarmup.coachingDays : [])
    .map(cleanDay)
    .filter(Boolean)
  const reason =
    competesDay === today
      ? WARMUP_REASON.COMPETES
      : listWarmup.pass === true && coachingDays.includes(today)
        ? // Con la excepción, la lista suma los días del torneo a coachingDays
          // (así un puesto anterior la deja pasar como entrenador). Sin señal no
          // se distingue si además entrena hoy: decide la excepción.
          WARMUP_REASON.PASS
        : coachingDays.includes(today)
        ? WARMUP_REASON.COACH
        : competesDay
          ? WARMUP_REASON.NOT_TODAY
          : WARMUP_REASON.NO_SCHEDULE
  // El ingreso a la entrada en calor es uno POR DÍA. La lista vale 36 h: bajada
  // el 12 después de que entró, el 13 seguía diciendo "ya entró" y frenaba a
  // un entrenador que el servidor dejaba pasar. Sólo cuenta el de hoy.
  const rawCheckedInAt = typeof listWarmup.checkedInAt === 'string' ? listWarmup.checkedInAt : null
  const checkedInAt =
    rawCheckedInAt && calendarDateInTimeZone(rawCheckedInAt) === today ? rawCheckedInAt : null
  return { allowed: reason !== WARMUP_REASON.NOT_TODAY, reason, competesDay, coaching: [], checkedInAt }
}

/**
 * Si la credencial de un competidor admite en el puesto de quien escanea.
 * Fuera de la entrada en calor no cambia nada. Sin dato (`warmup` null: un
 * servidor viejo o una lectura pública) tampoco: la RPC decide igual.
 */
export function warmupAdmits(warmup, zoneScope) {
  if (zoneScope !== WARMUP_ZONE_SCOPE || !warmup) return true
  return warmup.allowed
}

/**
 * Líneas para la tarjeta de la puerta, ya traducidas.
 * `t` es el de i18n; `locale` el del puesto.
 */
export function describeWarmupAccess(warmup, t, locale = 'es-AR') {
  if (!warmup) return []
  const lines = []
  const today = warmup.coaching.filter((item) => item.today).map((item) => item.name)
  if (warmup.reason === WARMUP_REASON.COMPETES) {
    lines.push(t('admin.checkin.warmup.competes'))
  } else if (warmup.reason === WARMUP_REASON.COACH) {
    lines.push(t('admin.checkin.warmup.coach', { names: today.join(', ') }))
  } else if (warmup.reason === WARMUP_REASON.PASS) {
    lines.push(t('admin.checkin.warmup.pass'))
  } else if (warmup.reason === WARMUP_REASON.NO_SCHEDULE) {
    lines.push(t('admin.checkin.warmup.noSchedule'))
  } else {
    lines.push(t('admin.checkin.warmup.notToday'))
  }
  const others = warmup.coaching.filter((item) => !(warmup.reason === WARMUP_REASON.COACH && item.today))
  if (others.length) {
    lines.push(
      t('admin.checkin.warmup.coaching', {
        names: others
          .map((item) => (item.day ? `${item.name} (${formatBundleDay(item.day, locale)})` : item.name))
          .join(', '),
      }),
    )
  }
  return lines
}
