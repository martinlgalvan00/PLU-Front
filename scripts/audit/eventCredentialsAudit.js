/**
 * Auditoría de credenciales de un evento — PLU ARG.
 *
 * Responde, persona por persona y antes de abrir la puerta: ¿esta credencial
 * va a funcionar? Para los atletas inscriptos y las entradas compradas online
 * recorre las cuatro vías del puesto con las MISMAS piezas que usa la puerta:
 *
 *   A. QR: el token resuelve a esta persona y a este evento (atleta por
 *      `staff_get_membership_by_code_or_token`, entrada por su qr_token, y el
 *      QR firmado PT1 se emite y se vuelve a leer con el resolvedor real).
 *   B. Código XXX-XXX: existe, tiene el formato, es único entre entradas y
 *      atletas y resuelve al mismo token.
 *   C. DNI: está cargado (7 u 8 dígitos) y la búsqueda del puesto la encuentra.
 *   D. Lista sin señal: la persona figura en la lista que baja el puesto y el
 *      juez del teléfono la deja pasar cada jornada del evento.
 *
 * Además, para las entradas, que el comprador la pueda ver: mail cargado, mail
 * de confirmación enviado y desde cuándo se ve el QR.
 *
 * No escribe nada: recibe un cliente de solo lectura (readOnlySupabase.js) y
 * los repositorios armados sobre él.
 */
import { normalizeGateCode } from '../../src/lib/ticketGateCode.js'
import { noteServerNow, resetDoorClock } from '../../src/lib/doorClock.js'
import { buildOfflineScanResult } from '../../src/services/offlineScanVerdict.js'
import { ticketRequiresLiveDoor } from '../../src/lib/ticketValidityPolicy.js'
import { TICKET_VALIDITY_STATUS, ticketValidityStatus } from '../../src/lib/ticketValidity.js'
import { WARMUP_ZONE_SCOPE } from '../../src/lib/warmupAccess.js'
import { resolveTicketRevealLeadMinutes, ticketRevealState } from '../../src/lib/ticketReveal.js'

const OPAQUE_TOKEN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const DNI = /^\d{7,8}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
// La búsqueda por DNI del puesto trae hasta 10 entradas por documento.
const DNI_LOOKUP_LIMIT = 10
const MAIL_OK = new Set(['sent', 'delivered', 'opened', 'clicked'])
const MAIL_PENDING = new Set(['pending', 'processing', 'retrying'])

/** Qué tan grave es cada hallazgo para el día del evento. */
export const SEVERITY = Object.freeze({
  // No entra por la vía principal: hay que resolverlo antes.
  BLOCKER: 'bloqueante',
  // Entra por QR pero le falta un plan B (código, DNI, lista, mail).
  WARNING: 'aviso',
  // Dato para saber, no un problema.
  INFO: 'info',
})

const CHECKS = {
  // Entradas
  ticket_not_paid: [
    SEVERITY.BLOCKER,
    'Entrada sin pago acreditado: la puerta la rechaza (no pasa).',
  ],
  ticket_qr_missing: [SEVERITY.BLOCKER, 'Entrada sin token de QR válido.'],
  ticket_qr_unresolved: [
    SEVERITY.BLOCKER,
    'El QR de la entrada no resuelve a esta entrada de este evento.',
  ],
  ticket_signed_failed: [
    SEVERITY.BLOCKER,
    'El QR firmado (PT1) de la entrada no se puede emitir o no vuelve a leerse.',
  ],
  ticket_not_valid_any_day: [
    SEVERITY.BLOCKER,
    'La entrada pagada no pasa ninguna jornada del evento.',
  ],
  ticket_no_window: [
    SEVERITY.BLOCKER,
    'Entrada sin vigencia resoluble: con señal la puerta la rechaza (PLU14) y sin señal la dejaría pasar.',
  ],
  ticket_gate_code_missing: [
    SEVERITY.WARNING,
    'Entrada sin código XXX-XXX válido: no se puede dictar.',
  ],
  ticket_gate_code_unresolved: [SEVERITY.WARNING, 'El código XXX-XXX no resuelve a esta entrada.'],
  ticket_dni_missing: [
    SEVERITY.WARNING,
    'Entrada sin DNI de 7 u 8 dígitos: no se encuentra por DNI.',
  ],
  ticket_dni_unresolved: [
    SEVERITY.WARNING,
    'La búsqueda por DNI del puesto no encuentra esta entrada.',
  ],
  ticket_dni_crowded: [
    SEVERITY.WARNING,
    'Más de 10 entradas con el mismo DNI: la búsqueda por DNI no las trae todas.',
  ],
  ticket_not_in_list: [SEVERITY.WARNING, 'La entrada no figura en la lista sin señal del puesto.'],
  ticket_needs_online: [
    SEVERITY.INFO,
    'Pase que fija su día al primer ingreso: sin señal no se valida (necesita internet).',
  ],
  ticket_buyer_email_missing: [
    SEVERITY.WARNING,
    'Compra sin mail válido: el comprador no recibe su QR por mail.',
  ],
  ticket_mail_failed: [SEVERITY.WARNING, 'El mail con la entrada falló o rebotó.'],
  ticket_mail_pending: [SEVERITY.INFO, 'El mail con la entrada todavía está en cola.'],
  ticket_mail_missing: [SEVERITY.WARNING, 'No hay registro del mail con la entrada.'],
  ticket_signing_unavailable: [
    SEVERITY.INFO,
    'Sin claves de firma en este entorno: el QR firmado no se verificó acá.',
  ],
  // Atletas
  athlete_not_confirmed: [
    SEVERITY.BLOCKER,
    'Inscripción no confirmada: la puerta la rechaza (no pasa).',
  ],
  athlete_token_missing: [SEVERITY.BLOCKER, 'Atleta sin token de credencial válido: no tiene QR.'],
  athlete_qr_unresolved: [
    SEVERITY.BLOCKER,
    'El QR del atleta no resuelve a su inscripción en este evento.',
  ],
  athlete_not_valid_any_day: [
    SEVERITY.BLOCKER,
    'El atleta confirmado no pasa ninguna jornada del evento.',
  ],
  athlete_gate_code_missing: [
    SEVERITY.WARNING,
    'Atleta sin código XXX-XXX válido: no se puede dictar.',
  ],
  athlete_gate_code_unresolved: [
    SEVERITY.WARNING,
    'El código XXX-XXX del atleta no resuelve a su QR.',
  ],
  athlete_dni_missing: [
    SEVERITY.WARNING,
    'Atleta sin DNI de 7 u 8 dígitos: no se encuentra por DNI.',
  ],
  athlete_dni_unresolved: [
    SEVERITY.WARNING,
    'La búsqueda por DNI del puesto no encuentra al atleta.',
  ],
  athlete_not_in_list: [SEVERITY.WARNING, 'El atleta no figura en la lista sin señal del puesto.'],
  athlete_email_missing: [
    SEVERITY.WARNING,
    'Atleta sin mail válido: no puede entrar a su cuenta a ver el QR.',
  ],
  athlete_blocked: [SEVERITY.WARNING, 'Cuenta del atleta bloqueada: no puede entrar a ver su QR.'],
  athlete_no_warmup_day: [
    SEVERITY.INFO,
    'Atleta sin jornada de competencia asignada: la entrada en calor no lo deja pasar.',
  ],
  // Globales
  gate_code_duplicate: [SEVERITY.BLOCKER, 'Un mismo código XXX-XXX apunta a dos personas.'],
  qr_token_duplicate: [SEVERITY.BLOCKER, 'Un mismo token de QR está en dos entradas.'],
}

export function describeCheck(check) {
  const [severity, message] = CHECKS[check] ?? [SEVERITY.WARNING, check]
  return { severity, message }
}

/** Mediodía de Argentina de cada jornada: cuando el juez del teléfono decide. */
export function eventDayInstants(dates) {
  return dates.map((date) => ({ date, at: new Date(`${date}T15:00:00.000Z`) }))
}

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_WINDOW_DAYS = 7

/**
 * Jornadas en las que se juzga una entrada: las del evento; si el evento no
 * tiene jornadas cargadas, los días de su propia vigencia (hasta 7).
 */
export function ticketJudgeInstants(eventInstants, entry) {
  if (eventInstants.length > 0) return eventInstants
  const from = Date.parse(entry?.validFrom ?? '')
  const until = Date.parse(entry?.validUntil ?? '')
  if (!Number.isFinite(from) || !Number.isFinite(until) || until <= from) return []
  const dates = []
  // Fecha de Argentina (UTC-3, sin horario de verano) del inicio de la vigencia.
  for (
    let at = from - 3 * 60 * 60 * 1000;
    at < until && dates.length < MAX_WINDOW_DAYS;
    at += DAY_MS
  ) {
    dates.push(new Date(at).toISOString().slice(0, 10))
  }
  return eventDayInstants(dates).filter(({ at }) => at.getTime() >= from && at.getTime() < until)
}

/**
 * ¿La entrada pasa a esta hora? Las dos llaves de la puerta: el juez del
 * teléfono la deja pasar y la vigencia la cubre (lo que exige el servidor:
 * una vigencia que no se resuelve es PLU14 aunque el teléfono diga que sí).
 */
export function ticketPassesAt(entry, at) {
  const verdict = judgeAt(
    { kind: 'ticket', entry: { ...entry, checkedInAt: null, checkedInLocally: false } },
    null,
    at,
  )
  if (verdict.outcome !== 'ready' && verdict.outcome !== 'needs_online') return false
  return ticketValidityStatus(entry, at) === TICKET_VALIDITY_STATUS.VALID
}

/** El juez de la lista sin señal, a la hora de una jornada. */
function judgeAt(found, zoneScope, at) {
  noteServerNow(at.toISOString(), { sentAt: Date.now(), receivedAt: Date.now() })
  try {
    return buildOfflineScanResult(found, zoneScope)
  } finally {
    resetDoorClock()
  }
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await fn(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

/**
 * @param {object} deps
 * @param {object} deps.snapshot  datos leídos (ver loadEventSnapshot)
 * @param {object} deps.ticketRepo  repositorio de entradas sobre el cliente de solo lectura
 * @param {object} deps.athleteRepo  repositorio de atletas sobre el cliente de solo lectura
 * @param {object|null} deps.signing  `{ keys, resolver }` o null si no hay claves
 * @param {number} [deps.concurrency]
 */
export async function auditEventCredentials({
  snapshot,
  ticketRepo,
  athleteRepo,
  signing = null,
  concurrency = 6,
}) {
  const { event, days, allowlist, tickets, orders, mails, registrations, athletes, athleteCodes } =
    snapshot
  const findings = []
  const add = (check, subject) => findings.push({ check, ...describeCheck(check), ...subject })
  const instants = eventDayInstants(days)

  const listTickets = new Map(
    (allowlist?.tickets ?? []).map((entry) => [entry.ticketId ?? entry.qrToken, entry]),
  )
  const listRegistrations = new Map(
    (allowlist?.registrations ?? []).map((entry) => [entry.registrationId, entry]),
  )
  const ordersById = new Map(orders.map((order) => [order.id, order]))
  const mailByOrder = new Map()
  for (const mail of mails) {
    const previous = mailByOrder.get(mail.entity_id)
    if (!previous || String(mail.created_at) > String(previous.created_at))
      mailByOrder.set(mail.entity_id, mail)
  }
  const athletesById = new Map(athletes.map((athlete) => [athlete.id, athlete]))
  const codeByAthlete = new Map(athleteCodes.map((row) => [row.athlete_id, row.gate_code]))

  // --- Globales: códigos y tokens únicos -----------------------------------
  const codeOwners = new Map()
  for (const ticket of tickets) {
    if (ticket.gate_code) {
      codeOwners.set(ticket.gate_code, [
        ...(codeOwners.get(ticket.gate_code) ?? []),
        `entrada ${ticket.ticket_code ?? shortId(ticket.id)}`,
      ])
    }
  }
  for (const row of athleteCodes) {
    codeOwners.set(row.gate_code, [
      ...(codeOwners.get(row.gate_code) ?? []),
      `atleta ${shortId(row.athlete_id)}`,
    ])
  }
  for (const [code, owners] of codeOwners) {
    // El código es una credencial al portador: sólo sus tres primeros signos.
    if (owners.length > 1)
      add('gate_code_duplicate', {
        kind: 'global',
        ref: `${code.slice(0, 3)}-•••`,
        detail: owners.join(' · '),
      })
  }
  const tokenOwners = new Map()
  for (const ticket of tickets) {
    if (!ticket.qr_token) continue
    tokenOwners.set(ticket.qr_token, [
      ...(tokenOwners.get(ticket.qr_token) ?? []),
      ticket.ticket_code ?? shortId(ticket.id),
    ])
  }
  for (const owners of tokenOwners.values()) {
    // El token no se muestra: sólo qué entradas lo comparten.
    if (owners.length > 1)
      add('qr_token_duplicate', {
        kind: 'global',
        ref: 'token repetido',
        detail: owners.join(' · '),
      })
  }
  const dniTicketCount = new Map()
  for (const ticket of tickets) {
    if (ticket.status === 'pagada' && DNI.test(ticket.attendee_dni ?? '')) {
      dniTicketCount.set(ticket.attendee_dni, (dniTicketCount.get(ticket.attendee_dni) ?? 0) + 1)
    }
  }

  // --- Entradas --------------------------------------------------------------
  const revealLead = resolveTicketRevealLeadMinutes(event)
  const reveal = { earliest: null, latest: null }
  const paid = tickets.filter((ticket) => ticket.status === 'pagada')
  const notPaid = tickets.filter(
    (ticket) => ticket.status !== 'pagada' && ticket.status !== 'cancelada',
  )
  for (const ticket of notPaid) {
    add(
      'ticket_not_paid',
      ticketSubject(ticket, ordersById, { detail: `estado: ${ticket.status}` }),
    )
  }

  const dniCache = new Map()
  const lookupDni = (dni) => {
    if (!dniCache.has(dni)) {
      dniCache.set(
        dni,
        ticketRepo.lookupCheckinCredentials(event.id, { dni }).catch((error) => ({ error })),
      )
    }
    return dniCache.get(dni)
  }

  const ticketStats = {
    total: tickets.length,
    paid: paid.length,
    notPaid: notPaid.length,
    readyByDay: {},
    ok: 0,
  }
  for (const { date } of instants) ticketStats.readyByDay[date] = 0

  await mapLimit(paid, concurrency, async (ticket) => {
    const subject = ticketSubject(ticket, ordersById)
    let healthy = true
    const flag = (check, extra = {}) => {
      add(check, { ...subject, ...extra })
      if (describeCheck(check).severity !== SEVERITY.INFO) healthy = false
    }

    // A. QR
    if (!OPAQUE_TOKEN.test(ticket.qr_token ?? '')) flag('ticket_qr_missing')
    else {
      const located = await ticketRepo.locateTicketForCheckIn(ticket.qr_token).catch(() => null)
      if (!located || located.id !== ticket.id || located.event_id !== event.id)
        flag('ticket_qr_unresolved')
    }
    const entry = listTickets.get(ticket.id) ?? listTickets.get(ticket.qr_token)
    if (signing) {
      const text = signing.issue({
        id: ticket.id,
        event_id: ticket.event_id,
        credential_generation: ticket.credential_generation ?? 0,
        created_at: ticket.created_at,
        event_ends_at: event.ends_at ?? null,
        valid_until: entry?.validUntil ?? null,
      })
      const resolved = text
        ? await signing.resolver
            .resolve(text, { expectedEventId: event.id })
            .catch((error) => ({ error }))
        : null
      if (!text || resolved?.error || resolved?.qrToken !== ticket.qr_token) {
        flag('ticket_signed_failed', {
          detail: resolved?.error?.message ?? (text ? 'resuelve a otra entrada' : 'no se emitió'),
        })
      }
    }

    // B. Código dictado
    const gate = normalizeGateCode(ticket.gate_code)
    if (!gate || gate !== ticket.gate_code) flag('ticket_gate_code_missing')
    else {
      const token = await ticketRepo.findQrTokenByGateCode(gate).catch(() => null)
      if (token !== ticket.qr_token) flag('ticket_gate_code_unresolved')
    }

    // C. DNI
    if (!DNI.test(ticket.attendee_dni ?? '')) flag('ticket_dni_missing')
    else {
      if ((dniTicketCount.get(ticket.attendee_dni) ?? 0) > DNI_LOOKUP_LIMIT)
        flag('ticket_dni_crowded')
      const found = await lookupDni(ticket.attendee_dni)
      const matches = Array.isArray(found) ? found : (found?.matches ?? [])
      if (found?.error || !matches.some((match) => match.code === ticket.qr_token))
        flag('ticket_dni_unresolved')
    }

    // D. Lista sin señal, cada jornada
    if (!entry) flag('ticket_not_in_list')
    else {
      if (ticketRequiresLiveDoor(entry)) add('ticket_needs_online', subject)
      if (ticketValidityStatus(entry, new Date()) === TICKET_VALIDITY_STATUS.UNKNOWN)
        flag('ticket_no_window')
      else {
        let anyDay = false
        for (const { date, at } of ticketJudgeInstants(instants, entry)) {
          if (ticketPassesAt(entry, at)) {
            anyDay = true
            ticketStats.readyByDay[date] = (ticketStats.readyByDay[date] ?? 0) + 1
          }
        }
        if (!anyDay) flag('ticket_not_valid_any_day')
      }
      const state = ticketRevealState({ validFrom: entry.validFrom }, revealLead)
      if (state.revealAt) {
        if (!reveal.earliest || state.revealAt < reveal.earliest) reveal.earliest = state.revealAt
        if (!reveal.latest || state.revealAt > reveal.latest) reveal.latest = state.revealAt
      }
    }

    // Que el comprador la pueda ver
    const order = ordersById.get(ticket.order_id)
    if (!EMAIL.test(order?.buyer_email ?? '')) flag('ticket_buyer_email_missing')
    else {
      const mail = mailByOrder.get(ticket.order_id)
      if (!mail) flag('ticket_mail_missing')
      else if (MAIL_PENDING.has(mail.status)) add('ticket_mail_pending', subject)
      else if (!MAIL_OK.has(mail.status))
        flag('ticket_mail_failed', { detail: `estado del mail: ${mail.status}` })
    }

    if (healthy) ticketStats.ok += 1
  })
  if (!signing && paid.length > 0)
    add('ticket_signing_unavailable', { kind: 'global', ref: 'firma' })

  // --- Atletas ---------------------------------------------------------------
  const active = registrations.filter((registration) => registration.status !== 'cancelada')
  const confirmed = active.filter((registration) => registration.status === 'confirmada')
  const athleteStats = {
    total: active.length,
    confirmed: confirmed.length,
    notConfirmed: active.length - confirmed.length,
    readyByDay: {},
    ok: 0,
  }
  for (const { date } of instants) athleteStats.readyByDay[date] = 0
  for (const registration of active) {
    if (registration.status !== 'confirmada') {
      add(
        'athlete_not_confirmed',
        athleteSubject(registration, athletesById, { detail: `estado: ${registration.status}` }),
      )
    }
  }

  await mapLimit(confirmed, concurrency, async (registration) => {
    const athlete = athletesById.get(registration.athlete_id) ?? {}
    const subject = athleteSubject(registration, athletesById)
    let healthy = true
    const flag = (check, extra = {}) => {
      add(check, { ...subject, ...extra })
      if (describeCheck(check).severity !== SEVERITY.INFO) healthy = false
    }

    // A. QR del perfil
    const token = athlete.credential_token
    if (!OPAQUE_TOKEN.test(token ?? '')) flag('athlete_token_missing')
    else {
      const credential = await athleteRepo.staffCredential(token, event.slug).catch(() => null)
      if (credential?.registration?.id !== registration.id) flag('athlete_qr_unresolved')
    }

    // B. Código dictado
    const code = codeByAthlete.get(registration.athlete_id)
    const gate = normalizeGateCode(code)
    if (!gate || gate !== code) flag('athlete_gate_code_missing')
    else {
      const resolved = await athleteRepo.findCredentialTokenByGateCode(gate).catch(() => null)
      if (!resolved || resolved !== token) flag('athlete_gate_code_unresolved')
    }

    // C. DNI
    if (!DNI.test(athlete.document_id ?? '')) flag('athlete_dni_missing')
    else {
      const found = await lookupDni(athlete.document_id)
      const matches = Array.isArray(found) ? found : (found?.matches ?? [])
      if (
        found?.error ||
        !matches.some((match) => match.kind === 'registration' && match.code === token)
      ) {
        flag('athlete_dni_unresolved')
      }
    }

    // D. Lista sin señal, cada jornada (puerta general y entrada en calor)
    const entry = listRegistrations.get(registration.id)
    if (!entry) flag('athlete_not_in_list')
    else {
      let anyDay = false
      for (const { date, at } of instants) {
        const found = {
          kind: 'registration',
          entry: { ...entry, checkedInAt: null },
          doorWindow: snapshot.doorWindow ?? null,
        }
        const verdict = judgeAt(found, null, at)
        if (verdict.outcome === 'ready') {
          anyDay = true
          athleteStats.readyByDay[date] += 1
        }
      }
      if (!anyDay) flag('athlete_not_valid_any_day')
      if (!entry.warmup?.competesDay) add('athlete_no_warmup_day', subject)
    }

    // Que pueda entrar a su cuenta a ver el QR
    if (!EMAIL.test(athlete.email ?? '')) flag('athlete_email_missing')
    if (athlete.status === 'bloqueado') flag('athlete_blocked')

    if (healthy) athleteStats.ok += 1
  })

  return {
    event: { slug: event.slug, title: event.title ?? null, days: days },
    tickets: ticketStats,
    athletes: athleteStats,
    reveal: { leadMinutes: revealLead, earliest: reveal.earliest, latest: reveal.latest },
    signing: signing ? 'verificada con las claves de este entorno' : 'no verificada (sin claves)',
    findings,
    counts: countBySeverity(findings),
  }
}

function ticketSubject(ticket, ordersById, extra = {}) {
  const order = ordersById.get(ticket.order_id)
  // Sin datos personales: el código de la entrada y la referencia de la
  // compra alcanzan para encontrarla en el panel.
  return {
    kind: 'entrada',
    ref: ticket.ticket_code ?? shortId(ticket.id),
    order: order?.reference ?? null,
    ...extra,
  }
}

function athleteSubject(registration, _athletesById, extra = {}) {
  // Id corto de la inscripción: se busca en el panel sin exponer a la persona.
  return { kind: 'atleta', ref: shortId(registration.id), ...extra }
}

export function shortId(id) {
  return String(id ?? '').slice(0, 8)
}

export function countBySeverity(findings) {
  const counts = { [SEVERITY.BLOCKER]: 0, [SEVERITY.WARNING]: 0, [SEVERITY.INFO]: 0 }
  for (const finding of findings) counts[finding.severity] = (counts[finding.severity] ?? 0) + 1
  return counts
}

/** Para el mismo evento con la lista de inscriptos: un competidor es atleta. */
export { WARMUP_ZONE_SCOPE }
