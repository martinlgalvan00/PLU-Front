/**
 * eventIntelligence.js — PLU ARG
 *
 * Algoritmo puro por evento: calcula el índice de salud operativa (0–100),
 * el estado maestro real, el desglose por 5 pilares, el embudo propio del
 * evento y la "próxima acción recomendada" (nextAction).
 *
 * Compartible entre frontend y backend; sin efectos secundarios ni dependencias
 * de React.
 */

function hasPricedTicketType(event) {
  const types = event?.ticketTypes ?? event?.pricing?.ticketTypes ?? []
  return types.some((type) => type?.active !== false && Number(type?.price) > 0)
}

export function evaluateEventIntelligence({
  event,
  sale = null,
  registrationCounts = null,
  paymentsAttention = 0,
  tickets = [],
} = {}) {
  if (!event) {
    return {
      score: 0,
      stage: 'setup',
      tone: 'muted',
      pillars: [],
      nextAction: null,
      funnel: {
        slots: 0,
        registered: 0,
        fillPercent: 0,
        confirmed: 0,
        pendingPayment: 0,
        confirmedRate: 0,
        ticketsIssued: 0,
        checkins: 0,
        attendanceRate: 0,
      },
    }
  }

  const saleState = sale?.state ?? (event.status === 'finalizado' ? 'ended' : 'closed')
  const blockers = Array.isArray(sale?.blockers) ? sale.blockers : []
  const pendingPaymentsCount = Math.max(0, Number(paymentsAttention) || 0)

  const registered = Number(event.registered) || registrationCounts?.total || 0
  const slots = Number(event.slots) || 0
  const fillPercent = slots > 0 ? Math.min(100, Math.round((registered / slots) * 100)) : 0
  const confirmed = Number(registrationCounts?.confirmada) || 0
  const pendingPayment = Number(registrationCounts?.pendiente_pago) || 0
  const confirmedBase = confirmed + pendingPayment > 0 ? confirmed + pendingPayment : registered
  const confirmedRate =
    confirmedBase > 0 ? Math.min(100, Math.round((confirmed / confirmedBase) * 100)) : 0

  const ticketsEnabled = event.pricing?.ticketsEnabled === true
  const hasDays = (event.eventDays?.length ?? 0) > 0
  const pricedTypes = hasPricedTicketType(event)
  const ticketsIssued = Array.isArray(tickets) ? tickets.length : 0
  const checkins = Array.isArray(tickets)
    ? tickets.filter((ticket) => Boolean(ticket?.checkedInAt)).length
    : 0
  const attendanceRate =
    ticketsIssued > 0 ? Math.min(100, Math.round((checkins / ticketsIssued) * 100)) : 0

  // 1. Presencia y publicación (25 pts)
  const published = event.published === true
  const hasScheduleAndVenue = Boolean((event.dateISO || event.startsAt) && (event.venue || event.location))
  const hasLogo = Boolean(event.logoUrl || event.logoPath)
  const presenceScore = (published ? 15 : 0) + (hasScheduleAndVenue ? 5 : 0) + (hasLogo ? 5 : 0)
  const presenceOk = published && hasScheduleAndVenue

  // 2. Cobros y validación (25 pts)
  const paymentBlocker = blockers.some((code) =>
    ['announceOnly', 'noPaymentChannel', 'platformPaused'].includes(code),
  )
  const paymentsScore =
    (paymentBlocker ? 0 : 15) +
    (pendingPaymentsCount === 0 ? 10 : pendingPaymentsCount <= 2 ? 5 : 0)
  const paymentsOk = !paymentBlocker && pendingPaymentsCount === 0

  // 3. Inscripciones y cupo (25 pts)
  const regOpenOrDone = ['on_sale', 'scheduled', 'sold_out', 'ended'].includes(saleState)
  const regHealth =
    registered === 0
      ? regOpenOrDone
        ? 6
        : 0
      : pendingPayment === 0
        ? 10
        : Math.max(3, Math.round((confirmedRate / 100) * 10))
  const registrationsScore = (regOpenOrDone ? 15 : 0) + regHealth
  const registrationsOk = regOpenOrDone && !blockers.includes('hidden')

  // 4. Entradas de público (15 pts)
  const ticketsReady = !ticketsEnabled || (hasDays && pricedTypes && published)
  const ticketsScore = !ticketsEnabled
    ? 15
    : (hasDays ? 5 : 0) + (pricedTypes ? 5 : 0) + (published ? 5 : 0)

  // 5. Estructura y operación (10 pts)
  const structureScore = hasDays ? 10 : 5
  const structureOk = hasDays

  const score = Math.min(
    100,
    Math.max(0, presenceScore + paymentsScore + registrationsScore + ticketsScore + structureScore),
  )

  const pillars = [
    {
      id: 'presence',
      score: presenceScore,
      max: 25,
      status: presenceOk ? 'ok' : published ? 'warn' : 'pending',
      section: 'basics',
    },
    {
      id: 'payments',
      score: paymentsScore,
      max: 25,
      status: paymentsOk ? 'ok' : paymentBlocker ? 'danger' : 'warn',
      section: pendingPaymentsCount > 0 ? 'payments' : 'sales',
      chapter: pendingPaymentsCount > 0 ? null : 'payment',
    },
    {
      id: 'registrations',
      score: registrationsScore,
      max: 25,
      status: registrationsOk ? 'ok' : saleState === 'blocked' ? 'danger' : 'pending',
      section: 'sales',
      chapter: 'cupo',
    },
    {
      id: 'tickets',
      score: ticketsScore,
      max: 15,
      status: ticketsReady ? 'ok' : 'warn',
      section: !hasDays && ticketsEnabled ? 'structure' : 'sales',
      chapter: !hasDays && ticketsEnabled ? null : 'tickets',
    },
    {
      id: 'structure',
      score: structureScore,
      max: 10,
      status: structureOk ? 'ok' : 'warn',
      section: 'structure',
    },
  ]

  // Estado maestro único del evento
  let stage = 'setup'
  let tone = 'muted'
  if (saleState === 'ended' || event.status === 'finalizado') {
    stage = 'ended'
    tone = 'muted'
  } else if (saleState === 'sold_out' || (slots > 0 && registered >= slots)) {
    stage = 'sold_out'
    tone = 'gold'
  } else if (
    saleState === 'blocked' ||
    pendingPaymentsCount > 0 ||
    (ticketsEnabled && (!hasDays || !pricedTypes))
  ) {
    stage = 'attention'
    tone = 'warning'
  } else if (saleState === 'on_sale') {
    stage = 'on_sale'
    tone = 'success'
  } else if (saleState === 'scheduled') {
    stage = 'scheduled'
    tone = 'info'
  } else if (score >= 70) {
    stage = 'ready'
    tone = 'info'
  }

  // Próxima mejor acción (priorizada por impacto real)
  let nextAction = null
  if (stage !== 'ended') {
    if (pendingPaymentsCount > 0) {
      nextAction = {
        code: 'validate_payments',
        count: pendingPaymentsCount,
        tone: 'warning',
        section: 'payments',
        chapter: null,
      }
    } else if (saleState === 'blocked') {
      const hiddenOnly = blockers.length === 1 && blockers[0] === 'hidden'
      nextAction = {
        code: hiddenOnly ? 'publish_event' : 'fix_payment_channel',
        tone: 'warning',
        section: hiddenOnly ? 'basics' : 'sales',
        chapter: hiddenOnly ? null : 'payment',
      }
    } else if (ticketsEnabled && !hasDays) {
      nextAction = {
        code: 'setup_days',
        tone: 'warning',
        section: 'structure',
        chapter: null,
      }
    } else if (ticketsEnabled && !pricedTypes) {
      nextAction = {
        code: 'setup_ticket_types',
        tone: 'warning',
        section: 'sales',
        chapter: 'tickets',
      }
    } else if (!published) {
      nextAction = {
        code: 'publish_event',
        tone: 'info',
        section: 'basics',
        chapter: null,
      }
    } else if (saleState === 'closed') {
      nextAction = {
        code: 'open_registrations',
        tone: 'info',
        section: 'sales',
        chapter: 'cupo',
      }
    }
  }

  return {
    score,
    stage,
    tone,
    pillars,
    nextAction,
    funnel: {
      slots,
      registered,
      fillPercent,
      confirmed,
      pendingPayment,
      confirmedRate,
      ticketsIssued,
      checkins,
      attendanceRate,
    },
  }
}
