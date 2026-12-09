import { formatScheduleTime } from '../lib/eventSchedule.js'

/**
 * competeDayStory.js — PLU ARG
 *
 * La historia del día del torneo ("Hoy compito"): cuándo, en qué tanda, en qué
 * plataforma y a qué hora entra a competir el atleta. Sale del cronograma real
 * de su inscripción (`primaryMeet.schedule`, ya en camelCase vía athleteApi);
 * acá sólo se decide si corresponde y se formatea. El dibujo es de
 * storyCardService.
 *
 * Se ofrece desde la víspera: la historia "mañana compito" se sube la noche
 * anterior, y la de "hoy" a la mañana. Antes de eso la cuenta regresiva ya
 * cuenta los días; después del día de competencia no tiene sentido.
 */

/** Misma zona que el cronograma (eventSchedule.js): la fecha del torneo es la de Buenos Aires. */
const ORG_TIME_ZONE = 'America/Argentina/Buenos_Aires'
const DAY_MS = 24 * 60 * 60 * 1000

/** "2026-12-12" en Buenos Aires, sin depender del TZ del dispositivo. */
function organizationDate(time) {
  // en-CA formatea como AAAA-MM-DD.
  return new Date(time).toLocaleDateString('en-CA', { timeZone: ORG_TIME_ZONE })
}

/**
 * Datos de "Hoy compito" para el cartel, o null si hoy no corresponde.
 *
 * @param {object|null} schedule  `primaryMeet.schedule` (toCamelSchedule)
 * @param {{ now?: number, locale?: string }} [options]
 * @returns {null | {
 *   when: 'today' | 'tomorrow',
 *   dayLabel: string,   // "Día 2" — '' si el evento es de un día
 *   session: string,    // nombre de la tanda tal como está en la grilla — '' sin tanda
 *   platform: string,   // "Plataforma 1" — '' sin plataforma
 *   time: string,       // inicio de la tanda, "10:30" (24 h, Buenos Aires) — '' sin horario
 *   weighIn: string,    // pesaje, "08:30" — '' sin horario
 * }}
 */
export function storyCompeteSlot(schedule, { now = Date.now(), locale = 'es' } = {}) {
  const day = String(schedule?.dayDate ?? '').slice(0, 10)
  if (!schedule?.dayId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null

  let when = null
  if (organizationDate(now) === day) when = 'today'
  else if (organizationDate(now + DAY_MS) === day) when = 'tomorrow'
  if (!when) return null

  // La tanda, la plataforma y los horarios llegan juntos con la tanda asignada;
  // sin tanda sólo se sabe el día.
  const hasSession = Boolean(schedule.sessionId)
  return {
    when,
    dayLabel: schedule.dayLabel ?? '',
    session: hasSession ? (schedule.sessionName ?? '') : '',
    platform: hasSession ? (schedule.platform ?? '') : '',
    time: hasSession ? formatScheduleTime(schedule.startsAt, locale) : '',
    weighIn: hasSession ? formatScheduleTime(schedule.weighInAt, locale) : '',
  }
}
