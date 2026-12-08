import { competitionSlots, formatScheduleSummary, formatSessionDetail } from './eventSchedule.js'

/**
 * Lo que seguridad necesita ver, de un vistazo, en la credencial del atleta:
 * que compite, en qué división y categoría, en qué peso y cuándo. Todo sale de
 * la inscripción que ya viaja con la cuenta; acá sólo se ordena y se formatea.
 */

/** Categorías de peso en formato de plataforma: "60" → "−60 kg", "140+" → "+140 kg". */
export function formatWeightClass(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  return raw.endsWith('+') ? `+${raw.slice(0, -1)} kg` : `−${raw} kg`
}

/**
 * Hechos de competencia de una inscripción. La categoría de peso oficial (la
 * que fija el pesaje) gana a la declarada; `official` dice cuál se muestra.
 */
export function competitorFacts(registration, { locale = 'es', labels = {} } = {}) {
  if (!registration) return null
  const classValue = registration.officialWeightClass || registration.declaredWeightClass || ''
  const categories = (
    Array.isArray(registration.categories) && registration.categories.length > 0
      ? registration.categories
      : [registration.category]
  ).filter(Boolean)
  const weighedIn =
    registration.weighInBodyweight != null && registration.weighInRecordedAt
      ? Number(registration.weighInBodyweight)
      : null

  return {
    division: registration.division || '',
    secondaryDivision: registration.secondaryDivision || '',
    categories,
    weightClass: classValue
      ? { label: formatWeightClass(classValue), official: Boolean(registration.officialWeightClass) }
      : null,
    modalities: Array.isArray(registration.modalities) ? registration.modalities.filter(Boolean) : [],
    schedule: formatScheduleSummary(registration.schedule, locale),
    sessionDetail: formatSessionDetail(registration.schedule, locale, labels),
    // Los mismos datos en casilleros (Día · Ronda · Inicio · Plataforma).
    slots: competitionSlots(registration.schedule, locale, labels),
    weighedInKg: Number.isFinite(weighedIn) ? weighedIn : null,
  }
}

/**
 * Cómo se lee el estado de un pase en la puerta. `tone` ordena el diseño:
 * `ready` y `used` son verde de marca (champagne); `pending` y `blocked` no
 * pintan rojo —el rojo es sólo error real— sino un aviso sobrio.
 */
export const DOOR_PASS_TONE = Object.freeze({
  READY: 'ready',
  USED: 'used',
  PENDING: 'pending',
  BLOCKED: 'blocked',
})

export function doorPassTone(state) {
  if (state === 'ready') return DOOR_PASS_TONE.READY
  if (state === 'checked_in') return DOOR_PASS_TONE.USED
  if (state === 'needs_membership') return DOOR_PASS_TONE.BLOCKED
  return DOOR_PASS_TONE.PENDING
}

/** Iniciales para el monograma cuando no hay foto: "Camila Cambio" → "CC". */
export function athleteInitials(name) {
  const words = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return ''
  const first = words[0][0]
  const last = words.length > 1 ? words[words.length - 1][0] : ''
  return `${first}${last}`.toUpperCase()
}

/**
 * Pase a mostrar al abrir: el primero ya habilitado; si ninguno lo está, el
 * primero de la lista (que viene ordenada por fecha de evento).
 */
export function initialDoorPassIndex(passes = []) {
  const ready = passes.findIndex((pass) => pass.state === 'ready')
  return ready >= 0 ? ready : 0
}
