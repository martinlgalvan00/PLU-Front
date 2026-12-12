import { MAX_TICKET_ACCESS_DURATION_MINUTES } from './ticketValidityPolicy.js'

/**
 * Cuándo el comprador puede ver el QR y el código de puerta.
 *
 * No es la vigencia de ingreso: `validFrom` sigue siendo el instante en que
 * la puerta acepta el scan. Esta anticipación sólo abre la visualización,
 * como en Venti y Movistar Arena. `0` muestra el pase al acreditar.
 */

export const DEFAULT_TICKET_REVEAL_LEAD_MINUTES = 24 * 60

export const MAX_TICKET_REVEAL_LEAD_MINUTES = MAX_TICKET_ACCESS_DURATION_MINUTES

export const MAX_TICKET_REVEAL_LEAD_HOURS = MAX_TICKET_REVEAL_LEAD_MINUTES / 60

export const TICKET_REVEAL_LEAD_HOUR_PRESETS = Object.freeze([0, 12, 24, 48])

const ARGENTINA_TZ = 'America/Argentina/Buenos_Aires'

function timestamp(value) {
  if (!value) return null
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

function clampLeadMinutes(value) {
  const minutes = Number(value)
  if (!Number.isFinite(minutes) || minutes < 0) return null
  return Math.min(Math.round(minutes), MAX_TICKET_REVEAL_LEAD_MINUTES)
}

/**
 * Minutos de anticipación del evento. Sin dato, 24 horas: es el protocolo
 * nuevo, no el pase visible al pagar.
 */
export function resolveTicketRevealLeadMinutes(event) {
  const raw = event?.ticket_reveal_lead_minutes ?? event?.ticketRevealLeadMinutes
  return clampLeadMinutes(raw) ?? DEFAULT_TICKET_REVEAL_LEAD_MINUTES
}

/**
 * 00:00 en Argentina del día en que arranca el evento, en ms. Es el ancla de
 * la anticipación: todas las entradas del evento se habilitan juntas, la
 * anticipación antes del PRIMER día. Con un evento de sábado y domingo y 24 h,
 * las del domingo se ven desde el viernes, como las del sábado; la puerta
 * sigue aceptando cada una sólo en su día (`validFrom` no cambia).
 */
export function ticketRevealEventDayStartMs(event) {
  const startsMs = timestamp(event?.starts_at ?? event?.startsAt ?? event?.eventStartsAt)
  if (startsMs == null) return null
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: ARGENTINA_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(new Date(startsMs))
      .map((part) => [part.type, part.value]),
  )
  // Argentina es UTC-3 todo el año (sin horario de verano desde 2009).
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), 3)
}

/**
 * Lo que hace falta para decidir si un pase ya se ve: la anticipación y el
 * día de arranque del evento. Se arma una vez por orden.
 */
export function resolveTicketRevealPolicy(event) {
  return {
    leadMinutes: resolveTicketRevealLeadMinutes(event),
    eventDayStartMs: ticketRevealEventDayStartMs(event),
  }
}

function normalizeRevealPolicy(policyOrLead) {
  if (policyOrLead && typeof policyOrLead === 'object') {
    return {
      lead: clampLeadMinutes(policyOrLead.leadMinutes) ?? DEFAULT_TICKET_REVEAL_LEAD_MINUTES,
      eventDayStartMs: Number.isFinite(policyOrLead.eventDayStartMs) ? policyOrLead.eventDayStartMs : null,
    }
  }
  return { lead: clampLeadMinutes(policyOrLead) ?? DEFAULT_TICKET_REVEAL_LEAD_MINUTES, eventDayStartMs: null }
}

export function ticketRevealLeadHoursFromMinutes(minutes) {
  const clamped = clampLeadMinutes(minutes)
  if (clamped == null) return DEFAULT_TICKET_REVEAL_LEAD_MINUTES / 60
  return Math.round(clamped / 60)
}

export function ticketRevealLeadMinutesFromHours(hours) {
  const whole = Number(hours)
  if (!Number.isFinite(whole) || whole < 0) return DEFAULT_TICKET_REVEAL_LEAD_MINUTES
  return Math.min(Math.round(whole) * 60, MAX_TICKET_REVEAL_LEAD_MINUTES)
}

/**
 * @param {object} ticket
 * @param {number | { leadMinutes: number, eventDayStartMs: number | null }} [leadMinutes]
 *   La anticipación sola (se cuenta desde `validFrom` del pase) o la política
 *   del evento (`resolveTicketRevealPolicy`), que la cuenta desde el primer
 *   día del evento si es anterior.
 * @param {Date} [now]
 * @returns {{ sealed: boolean, revealAt: string | null, validFrom: string | null }}
 *
 * Sin `validFrom` no hay reloj que correr: la entrada se ve. Cubre filas
 * viejas y cualquier lectura que todavía no congeló la vigencia.
 */
export function ticketRevealState(ticket, leadMinutes = DEFAULT_TICKET_REVEAL_LEAD_MINUTES, now = new Date()) {
  const validFromMs = timestamp(ticket?.validFrom ?? ticket?.valid_from)
  const { lead, eventDayStartMs } = normalizeRevealPolicy(leadMinutes)
  if (validFromMs == null) {
    return { sealed: false, revealAt: null, validFrom: null }
  }
  const validFrom = new Date(validFromMs).toISOString()
  // 0 es el escape: el pase se ve al acreditar, aunque la puerta todavía
  // no abra. No es "se ve en validFrom".
  if (lead === 0) {
    return { sealed: false, revealAt: null, validFrom }
  }
  const current = now instanceof Date ? now.getTime() : timestamp(now)
  const anchorMs = eventDayStartMs != null ? Math.min(validFromMs, eventDayStartMs) : validFromMs
  const revealMs = anchorMs - lead * 60 * 1000
  return {
    sealed: current != null && current < revealMs,
    revealAt: new Date(revealMs).toISOString(),
    validFrom,
  }
}

/**
 * Parte una compra en pases ya visibles y pases todavía reservados.
 * `revealAt` es el primero que se habilita entre los que faltan.
 */
export function partitionTicketsByReveal(tickets = [], event = null, now = new Date()) {
  const policy = resolveTicketRevealPolicy(event)
  const { leadMinutes } = policy
  const visible = []
  const sealed = []
  for (const ticket of Array.isArray(tickets) ? tickets : []) {
    const state = ticketRevealState(ticket, policy, now)
    const entry = { ticket, ...state }
    if (state.sealed) sealed.push(entry)
    else visible.push(entry)
  }
  const revealAt =
    sealed
      .map((entry) => entry.revealAt)
      .filter(Boolean)
      .sort()[0] ?? null
  return {
    leadMinutes,
    visible,
    sealed,
    revealAt,
    revealComplete: sealed.length === 0,
  }
}

/**
 * Versión corta para el wallet: "vie 11 dic · 12:00". La larga ("viernes 11 de
 * diciembre de 2026, 12:00 a. m.") gritaba más que el dato que importa.
 */
export function formatTicketRevealShort(iso, locale = 'es') {
  const ms = timestamp(iso)
  if (ms == null) return ''
  const date = new Date(ms)
  const tz = { timeZone: ARGENTINA_TZ }
  const day = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...tz,
  })
    .format(date)
    .replace(/[.,]/g, '')
  const time = new Intl.DateTimeFormat('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...tz,
  }).format(date)
  // Espacios no cortables: en mobile la fecha baja entera a la segunda línea
  // en vez de dejar "· 00:00" huérfano.
  return `${day} · ${time}`.replace(/ /g, ' ')
}

/** Día y hora en Argentina, para el wallet y el mail. */
export function formatTicketRevealWhen(iso, locale = 'es') {
  const ms = timestamp(iso)
  if (ms == null) return ''
  const label = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: ARGENTINA_TZ,
  }).format(new Date(ms))
  return locale === 'en' ? label : label.replace(',', '')
}
