import { applyAthleteCheckinGate } from '../lib/athleteCredential.js'
import { ApiError } from '../lib/api.js'
import { credentialOpensZone } from './securityZoneService.js'
import { WARMUP_ZONE_SCOPE, warmupAdmits } from '../lib/warmupAccess.js'
import { getMembershipByCodeOrToken, getStaffMembershipCredential } from './athleteApi.js'
import { memberCodeLookupCandidates } from '../../shared/spokenMemberCode.js'
import { resolveTicketDoorCredential } from '../lib/ticketGateCode.js'
import {
  mapApiTicket,
  previewTicketScan,
  resolveTicketGateCode,
  verifyTicketByQrToken,
} from './ticketApi.js'
import { TICKET_VALIDITY_STATUS, ticketValidityStatus } from '../lib/ticketValidity.js'

/**
 * Código PLU del rechazo del servidor → outcome de escaneo. El código es la
 * fuente de verdad: antes se adivinaba con una regex sobre el mensaje en
 * español (`no habilita esta zona`), y todo lo que no matcheara caía en "sin
 * pago" — un QR vencido rechazado por el servidor se le mostraba al operador
 * en la puerta como si la entrada no tuviera el pago acreditado.
 */
const CHECKIN_REJECTION_OUTCOME_BY_CODE = Object.freeze({
  PLU06: 'already_used',
  PLU14: 'not_yet_valid',
  PLU15: 'expired',
  PLU16: 'wrong_zone',
})

/** Clasifica el rechazo de `POST /api/tickets/checkin/:qrToken` por código PLU. */
export function checkinRejectionOutcome(error) {
  const code = error?.body?.code
  if (code && CHECKIN_REJECTION_OUTCOME_BY_CODE[code]) {
    return CHECKIN_REJECTION_OUTCOME_BY_CODE[code]
  }
  if (error?.body?.alreadyUsed) return 'already_used'
  return 'not_paid'
}

/** Estado sintético unificado para atletas (pagos) y tickets (ciclo de entrada). */
export function registrationCheckinStatus(registration) {
  if (registration.checkedInAt) return 'usada'
  if (registration.status === 'confirmada') return 'pagada'
  return registration.status
}

/**
 * Día de levantamiento según la grilla. No es el acceso a la puerta: un
 * competidor entra todos los días del torneo, aunque levante en uno solo.
 * Sin grilla devuelve 'all'.
 */
export function scheduleDayIndexes(schedule) {
  return typeof schedule?.dayIndex === 'number' ? [schedule.dayIndex] : 'all'
}

function buildAthleteRow(registration, athlete, membership, warmup = null) {
  return {
    id: `reg-${registration.id}`,
    registrationId: registration.id,
    type: 'atleta',
    name: athlete?.fullName,
    document: athlete?.documentId,
    meta: [registration.category, registration.division].filter(Boolean).join(' · '),
    dayIndexes: 'all',
    schedule: registration.schedule ?? null,
    status: applyAthleteCheckinGate(registrationCheckinStatus(registration), registration, {
      membership,
    }),
    checkedInAt: registration.checkedInAt,
    membershipStatus: membership?.status ?? null,
    memberCode: membership?.memberCode ?? null,
    // Entrada en calor (sólo staff): si hoy compite, a quién entrena y si entra.
    warmup,
  }
}

function buildMembershipOnlyRow(athlete, membership) {
  return {
    // La afiliación puede no existir (evento sin `requires_membership`), así
    // que la fila se identifica por la persona, que siempre está.
    id: `ath-${athlete.id}`,
    type: 'atleta',
    name: athlete?.fullName,
    document: athlete?.documentId,
    meta: '',
    dayIndexes: 'all',
    schedule: null,
    status: null,
    membershipStatus: membership?.status ?? null,
    memberCode: membership?.memberCode ?? null,
  }
}

/** Lo que ve la puerta: credencial concreta, no un rótulo genérico. */
export function checkinTypeLabel(row, t) {
  if (row?.type === 'atleta') return t('admin.checkin.athlete')
  return row?.credentialLabel || t('admin.checkin.spectator')
}

export function buildTicketRow(ticket) {
  return {
    id: `tkt-${ticket.id}`,
    ticketCode: ticket.ticketCode,
    gateCode: ticket.gateCode ?? null,
    qrToken: ticket.qrToken,
    type: 'espectador',
    name: ticket.attendeeName,
    document: ticket.attendeeDni,
    meta: ticket.ticketTypeName ?? ticket.ticketCode,
    ticketTypeName: ticket.ticketTypeName,
    ticketTypeDescription: ticket.ticketTypeDescription ?? null,
    // Qué credencial es, no sólo de qué tipo de entrada salió. Una compra de
    // entrenador emite dos con el mismo nombre y el mismo DNI: sin esto, en la
    // puerta son indistinguibles.
    credentialLabel: ticket.credentialLabel ?? null,
    credentialScopes: ticket.credentialScopes ?? [],
    orderId: ticket.orderId ?? ticket.order?.id ?? null,
    paymentProofPath: ticket.paymentProofPath ?? ticket.order?.paymentProofPath ?? null,
    status: ticket.checkedInAt ? 'usada' : ticket.status,
    checkedInAt: ticket.checkedInAt,
    checkedInGate: ticket.checkedInGate ?? null,
    addons: ticket.addons ?? [],
    validFrom: ticket.validFrom ?? null,
    validUntil: ticket.validUntil ?? null,
    validityMode: ticket.validityMode ?? null,
  }
}

function checkinOutcomeFromStatus(status) {
  if (status === 'usada') return 'already_used'
  if (status === 'pagada') return 'ready'
  return 'not_ready'
}

/**
 * El canje en el servidor ya rechaza zona incorrecta. El escaneo también
 * tiene que decirlo: si no, la puerta lee "habilitado" y recién falla al
 * tocar Registrar ingreso.
 */
export function applyTicketZoneOutcome(resolved, zoneScope) {
  if (resolved?.kind !== 'ticket' || resolved.outcome !== 'ready') return resolved
  const scopes = resolved.row?.credentialScopes ?? resolved.ticket?.credentialScopes
  if (credentialOpensZone(scopes, zoneScope)) return resolved
  return { ...resolved, outcome: 'wrong_zone', canCheckIn: false }
}

export function canAdmitCheckinRow(row, { canCheckIn = false, zoneScope = null } = {}) {
  if (!canCheckIn || row?.status !== 'pagada') return false
  // Competidor: la puerta todos los días; la entrada en calor, el día que
  // compite o entrena a alguien que compite (lo repite staff_check_in_registration).
  if (row.type === 'atleta') return warmupAdmits(row.warmup, zoneScope)
  const validity = ticketValidityStatus(row)
  if (validity === TICKET_VALIDITY_STATUS.UPCOMING || validity === TICKET_VALIDITY_STATUS.EXPIRED) {
    return false
  }
  return credentialOpensZone(row.credentialScopes, zoneScope)
}

/**
 * El operador en la puerta necesita el DNI para cotejarlo contra el documento
 * físico, pero la proyección pública dejó de exponerlo (el `member_code` es
 * correlativo, así que devolver PII ahí era una fuga enumerable). Con sesión
 * de staff se pide por la API autenticada; sin sesión se cae a la pública, que
 * es la que consume la página de verificación del QR.
 */
function readCredential(code, slug, staff) {
  if (!staff) return getMembershipByCodeOrToken(code, slug)
  return getStaffMembershipCredential(code, slug).catch((error) => {
    if (error instanceof ApiError && [401, 403].includes(error.status)) {
      return getMembershipByCodeOrToken(code, slug)
    }
    throw error
  })
}

async function resolveOneRegistrationScan({ code, eventSlug }, ctx) {
  const { defaultEventSlug, staff = false } = ctx
  // El puesto acredita SU evento. Un `evento` viejo dentro del QR no puede
  // mandar la búsqueda a otro meet: la persona es la misma, el torneo es el
  // que tiene abierta la puerta.
  const slug = defaultEventSlug || eventSlug

  try {
    const { athlete, membership, registration, warmup } = await readCredential(code, slug, staff)
    // La afiliación dejó de ser condición para que la credencial exista: un
    // atleta inscripto y pagado a un evento con `requires_membership = false`
    // no tiene fila en `memberships`, y exigirla acá lo hacía rebotar en la
    // puerta como "credencial no encontrada". Lo único imprescindible es que el
    // código resuelva a alguien.
    if (!athlete) return { kind: 'registration', outcome: 'not_found' }

    if (!registration) {
      return {
        kind: 'registration',
        outcome: 'no_registration',
        athlete,
        membership,
        row: buildMembershipOnlyRow(athlete, membership),
      }
    }

    // En la entrada en calor la tarjeta siempre explica el motivo; en otro
    // puesto, sólo si entrena a alguien (para que quede a la vista).
    const showWarmup =
      warmup && (ctx.zoneScope === WARMUP_ZONE_SCOPE || warmup.coaching.length > 0) ? warmup : null
    const row = buildAthleteRow(registration, athlete, membership, showWarmup)
    const statusOutcome = checkinOutcomeFromStatus(row.status)
    // Pagado y vigente, pero hoy no le toca la entrada en calor: es "no abre
    // esta zona", el mismo veredicto que la RPC devuelve con PLU16.
    const outcome =
      statusOutcome === 'ready' && !warmupAdmits(warmup, ctx.zoneScope) ? 'wrong_zone' : statusOutcome

    return {
      kind: 'registration',
      outcome,
      canCheckIn: outcome === 'ready',
      athlete,
      membership,
      registration,
      registrationId: registration.id,
      status: row.status,
      row,
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return { kind: 'registration', outcome: 'not_found' }
    }
    throw error
  }
}

export async function resolveRegistrationScan({ code, eventSlug }, ctx) {
  const candidates = memberCodeLookupCandidates(code)
  const list = candidates.length > 0 ? candidates : [String(code ?? '')]
  let last = { kind: 'registration', outcome: 'not_found' }
  for (const candidate of list) {
    const result = await resolveOneRegistrationScan({ code: candidate, eventSlug }, ctx)
    if (result.outcome !== 'not_found') return result
    last = result
  }
  return last
}

export async function resolveTicketScan(rawCode, { zoneScope, staff = false } = {}) {
  try {
    let qrToken
    let ticket
    let bundle = null
    if (staff) {
      const preview = await previewTicketScan(rawCode)
      ticket = preview.ticket
      bundle = preview.bundle ?? null
      qrToken = ticket?.qrToken ?? null
    } else {
      qrToken = await resolveTicketDoorCredential(rawCode, resolveTicketGateCode)
      if (qrToken) {
        const verified = await verifyTicketByQrToken(qrToken)
        ticket = verified.ticket
      }
    }
    if (!qrToken || !ticket) return { kind: 'ticket', outcome: 'not_found' }
    const mapped = mapApiTicket(ticket)
    const status = mapped.checkedInAt ? 'usada' : mapped.status
    const validity = ticketValidityStatus(mapped)
    const unavailableToday = mapped.validityStatus === 'not_available_today'
    const outcome =
      status === 'pagada' && (validity === TICKET_VALIDITY_STATUS.UPCOMING || unavailableToday)
        ? 'not_yet_valid'
        : status === 'pagada' && validity === TICKET_VALIDITY_STATUS.EXPIRED
          ? 'expired'
          : checkinOutcomeFromStatus(status)

    return applyTicketZoneOutcome(
      {
        kind: 'ticket',
        outcome,
        canCheckIn: outcome === 'ready',
        ticket: mapped,
        qrToken,
        status,
        validity,
        // Juego de QRs de la misma entrada: sólo lo trae el preview de staff.
        row: { ...buildTicketRow(mapped), bundle },
      },
      zoneScope,
    )
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return { kind: 'ticket', outcome: 'not_found' }
    }
    throw error
  }
}

/**
 * Resuelve un escaneo QR a atleta inscripto o entrada general.
 * @param {{ code: string, eventSlug: string | null, type: string | null }} parsed
 */
export async function resolveCredentialScan(parsed, ctx = {}) {
  if (!parsed?.code) return { outcome: 'invalid' }

  if (parsed.type === 'ticket') {
    return resolveTicketScan(parsed.code, ctx)
  }

  const registrationResult = await resolveRegistrationScan(parsed, ctx)
  if (registrationResult.outcome !== 'not_found') {
    return registrationResult
  }

  return resolveTicketScan(parsed.code, ctx)
}
