/**
 * «La entrada dice qué vale».
 *
 * La misma lectura para Mis entradas, el PDF y el mail con el QR: qué días
 * vale esta credencial y qué pasó con ella, en una o dos frases. Sale de lo
 * que ya trae la entrada (modo de vigencia, jornadas, día fijado, ingresos,
 * excepción de acceso); no decide nada que no decida la puerta.
 *
 * El 13/12 diez entrenadores llegaron el domingo con un pase de 1 día usado
 * el sábado: los dos QR del pase (puerta y entrada en calor) se leían como
 * uno por día. Por eso cada QR de un juego dice que es el mismo día.
 */

import { calendarDateInTimeZone } from './format.js'
import {
  accessDaysFromValidityWindow,
  formatAccessDayDate,
  lookupTicketAccessDays,
  normalizeAccessDays,
} from './buyerTicketDays.js'
import { credentialLastEntryAt, ticketAccessOverride } from './ticketHolderState.js'
import { TICKET_ACCESS_POLICY_MODE } from './ticketValidityPolicy.js'

const ARGENTINA_TZ = 'America/Argentina/Buenos_Aires'
const KEY = 'pages.tickets.validity'
const WARMUP_SCOPE = 'athletes_coaches'

function field(ticket, snake, camel) {
  return ticket?.[snake] ?? ticket?.[camel] ?? null
}

function validityModeOf(ticket) {
  return (
    ticket?.validityMode ??
    ticket?.qr_validity_mode ??
    ticket?.qrValidityMode ??
    ticket?.ticket_types?.qr_validity_mode ??
    null
  )
}

function ticketDays(ticket) {
  const assigned = normalizeAccessDays(field(ticket, 'access_days', 'accessDays'))
  if (assigned.length) return assigned
  const fromType = normalizeAccessDays(lookupTicketAccessDays(ticket))
  if (fromType.length) return fromType
  return accessDaysFromValidityWindow(ticket)
}

function scopesOf(ticket) {
  const scopes = field(ticket, 'credential_scopes', 'credentialScopes')
  return Array.isArray(scopes) ? scopes : []
}

function dayOf(iso) {
  return iso ? calendarDateInTimeZone(iso, ARGENTINA_TZ) : ''
}

/**
 * Qué vale la credencial, sin textos. `bundle` son las credenciales de la
 * misma compra (incluida esta), para saber si es una de un par.
 */
export function describeTicketValidity(ticket, { now = new Date(), bundle = [] } = {}) {
  if (!ticket) return null
  const clock = now instanceof Date ? now : new Date(now)
  const today = calendarDateInTimeZone(clock, ARGENTINA_TZ)
  const days = ticketDays(ticket).filter((day) => day.date)
  const mode = validityModeOf(ticket)
  const oneDay = mode === TICKET_ACCESS_POLICY_MODE.FIRST_ENTRY_DAY
  const lockedDay = oneDay ? dayOf(field(ticket, 'access_activated_at', 'accessActivatedAt')) : ''
  const entryAt = credentialLastEntryAt(ticket) || null
  const entryDay = dayOf(entryAt)

  const override = ticketAccessOverride(ticket)
  const overrideActive = Boolean(override && clock.getTime() < override.untilMs)

  const siblings = (Array.isArray(bundle) ? bundle : []).filter(Boolean)
  const pair =
    siblings.length > 1 && siblings.some((item) => scopesOf(item).includes(WARMUP_SCOPE))

  return {
    mode: oneDay ? 'one_day' : 'days',
    days,
    today,
    lockedDay: lockedDay || null,
    entryAt: entryDay ? entryAt : null,
    entryDay: entryDay || null,
    // Con la excepción vigente, el día que vale es el de la excepción.
    override: overrideActive ? { ...override, day: dayOf(override.validUntil) } : null,
    pair,
  }
}

function dayText(day, locale) {
  return day?.date ? formatAccessDayDate(day.date, locale) : String(day?.label ?? '').trim()
}

function timeText(iso, locale) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString(locale === 'en' ? 'en-US' : 'es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: ARGENTINA_TZ,
  })
}

function joinDays(days, locale, t, joiner) {
  return days
    .map((day) => dayText(day, locale))
    .filter(Boolean)
    .join(t(`${KEY}.${joiner}`))
}

/**
 * Las frases, en orden: la vigencia, el estado y, si es una de un par, para
 * qué es cada QR. `t` es el traductor (el de la app o el del servidor).
 *
 * `withBundleSummary`: la pantalla ya muestra el resumen del juego (día
 * fijado, quién entró), así que acá sólo va lo que ese resumen no dice.
 */
export function ticketValidityLines(
  described,
  { t, locale = 'es', withBundleSummary = false, withRule = true } = {},
) {
  if (!described || typeof t !== 'function') return []
  const lines = []
  const push = (key, vars = {}) => lines.push({ key, text: t(`${KEY}.${key}`, vars) })
  const { days, today } = described

  if (described.override) {
    const until = described.override.validUntil
    push('override', {
      date: formatAccessDayDate(described.override.day, locale),
      time: timeText(until, locale),
    })
    if (described.entryAt && new Date(described.entryAt).getTime() >= described.override.fromMs) {
      push('enteredToday', { time: timeText(described.entryAt, locale) })
    }
  } else if (described.mode === 'one_day') {
    if (described.lockedDay) {
      if (!withBundleSummary && described.entryAt) {
        const others = days.filter((day) => day.date !== described.lockedDay)
        const usedToday = described.entryDay === today
        const vars = {
          date: formatAccessDayDate(described.entryDay, locale),
          time: timeText(described.entryAt, locale),
          others: joinDays(others, locale, t, 'and'),
        }
        const base = usedToday ? 'usedToday' : 'usedDay'
        push(others.length ? `${base}Others` : base, vars)
      } else if (!withBundleSummary) {
        push('lockedDay', { date: formatAccessDayDate(described.lockedDay, locale) })
      }
    } else if (!withBundleSummary && days.length > 1) {
      push('oneDayPick', { days: joinDays(days, locale, t, 'or') })
      // La regla, dicha antes de llegar: el primer ingreso fija el día. El
      // mail ya la trae en su propio aviso y no la repite por QR.
      if (withRule) push('oneDayRule')
    } else if (!withBundleSummary && days.length === 1) {
      push('singleDay', { date: dayText(days[0], locale) })
    }
  } else {
    if (days.length === 2) push('twoDays', { days: joinDays(days, locale, t, 'and') })
    else if (days.length > 2) {
      push('allDays', { count: days.length, days: joinDays(days, locale, t, 'and') })
    } else if (days.length === 1) push('singleDay', { date: dayText(days[0], locale) })

    if (described.entryDay && described.entryDay === today) {
      const next = days.find((day) => day.date > today)
      push(next ? 'enteredTodayNext' : 'enteredToday', {
        time: timeText(described.entryAt, locale),
        date: next ? dayText(next, locale) : '',
      })
    }
  }

  if (described.pair) push(described.mode === 'one_day' ? 'pairSameDay' : 'pairEachDay')
  return lines
}
