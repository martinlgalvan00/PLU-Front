/**
 * athleteDoorProfile.js — PLU ARG
 *
 * Lo que la tarjeta de la puerta muestra de un competidor además de su
 * nombre y DNI: edad, quién lo entrena y su foto. Todo llega sólo por la vía
 * de staff (`GET /api/tickets/credentials/:code`), nunca por el QR público.
 */
import { env } from '../config/env.js'

/**
 * Entrenador de la credencial. Manda lo validado por el staff en el pesaje de
 * este torneo; si no hay, lo que el atleta declaró en su perfil.
 * Devuelve null si el servidor no trajo el dato (servidor viejo).
 */
export function normalizeCredentialCoaches(raw) {
  if (!raw || typeof raw !== 'object') return null
  const clean = (value) => String(value ?? '').trim()
  const validated = [
    ...new Set((Array.isArray(raw.validated) ? raw.validated : []).map(clean)),
  ].filter(Boolean)
  const declared = clean(raw.declared)
  const selfCoached = Boolean(raw.self_coached ?? raw.selfCoached)
  if (validated.length > 0) return { names: validated, source: 'validated', selfCoached: false }
  if (declared) return { names: [declared], source: 'declared', selfCoached: false }
  return { names: [], source: null, selfCoached }
}

/**
 * Fechas en que la credencial del competidor abre la puerta: del primer día
 * del torneo (o del pesaje, si es antes) al comienzo del día posterior al
 * último, exclusivo, igual que una entrada. null si el torneo no tiene fechas
 * o el servidor no trajo el dato: entonces no hay nada que avisar.
 */
export function normalizeDoorWindow(raw) {
  if (!raw || typeof raw !== 'object') return null
  const validFrom = raw.valid_from ?? raw.validFrom ?? null
  const validUntil = raw.valid_until ?? raw.validUntil ?? null
  if (!validFrom || !validUntil) return null
  if (!(new Date(validFrom).getTime() < new Date(validUntil).getTime())) return null
  return {
    validFrom,
    validUntil,
    firstDay: raw.first_day ?? raw.firstDay ?? null,
    lastDay: raw.last_day ?? raw.lastDay ?? null,
  }
}

/** "12 dic" desde 'YYYY-MM-DD' (día civil: sin corrimiento por zona horaria). */
export function formatDoorDay(day, locale = 'es') {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day ?? ''))
  if (!match) return ''
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12))
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
    .format(date)
    .replaceAll('.', '')
}

/** "12 dic" o "12 dic – 13 dic": los días en que la credencial abre la puerta. */
export function formatTournamentDays(doorWindow, locale = 'es') {
  const first = formatDoorDay(doorWindow?.firstDay, locale)
  const last = formatDoorDay(doorWindow?.lastDay, locale)
  if (!first) return ''
  return !last || last === first ? first : `${first} – ${last}`
}

/** Edad cumplida a `now` desde 'YYYY-MM-DD'. null si la fecha no sirve. */
export function ageOn(birthDate, now = new Date()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(birthDate ?? ''))
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  // Fecha de hoy en Buenos Aires: el cumpleaños cambia a la medianoche local.
  const [todayYear, todayMonth, todayDay] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
  })
    .format(now)
    .split('-')
    .map(Number)
  let age = todayYear - year
  if (todayMonth < month || (todayMonth === month && todayDay < day)) age -= 1
  return age >= 0 && age < 130 ? age : null
}

/** Foto del competidor para el puesto (cookie de staff; ver tickets.js). */
export function staffPortraitUrl(code, eventSlug) {
  if (!code || !eventSlug) return null
  return `${env.apiUrl}/api/tickets/credentials/${encodeURIComponent(code)}/portrait?eventSlug=${encodeURIComponent(eventSlug)}`
}
