import { applyAthleteCheckinGate } from '../lib/athleteCredential.js'
import { ApiError } from '../lib/api.js'
import { canZoneScanCredential, credentialOpensZone } from './securityZoneService.js'
import { WARMUP_ZONE_SCOPE, warmupAdmits } from '../lib/warmupAccess.js'
import { getMembershipByCodeOrToken, getStaffMembershipCredential } from './athleteApi.js'
import { memberCodeLookupCandidates } from '../../shared/spokenMemberCode.js'
import { resolveTicketDoorCredential } from '../lib/ticketGateCode.js'
import {
  mapApiTicket,
  previewTicketScan,
  resolveAthleteGateCode,
  resolveTicketGateCode,
  verifyTicketByQrToken,
} from './ticketApi.js'
import { TICKET_VALIDITY_STATUS, ticketValidityStatus } from '../lib/ticketValidity.js'
import { TICKET_ACCESS_USAGE_MODE } from '../lib/ticketValidityPolicy.js'
import { ticketEntryIsWarmupApart } from '../lib/ticketEntryZone.js'
import { doorDate } from '../lib/doorClock.js'
import { staffPortraitUrl } from '../lib/athleteDoorProfile.js'
import { withDoorDeadline } from './doorRetry.js'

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
  // Motor de acreditación: el QR fue reemplazado (reemisión) o la clave de
  // idempotencia chocó con otro pedido. Ninguno es "sin pago".
  credential_reissued: 'reissued',
  idempotency_conflict: 'uncertain',
  // Primer envío de la misma clave todavía en curso: puede terminar aceptado.
  // Las acciones lo reintentan; si alguna lo deja pasar, nunca es "sin pago".
  operation_pending: 'uncertain',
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

function buildAthleteRow(
  registration,
  athlete,
  membership,
  warmup = null,
  { coaches = null, portraitUrl = null, doorWindow = null } = {},
) {
  return {
    id: `reg-${registration.id}`,
    registrationId: registration.id,
    type: 'atleta',
    name: athlete?.fullName,
    document: athlete?.documentId,
    // Identidad para cotejar en la puerta (sólo vía staff): edad y foto.
    birthDate: athlete?.birthDate ?? null,
    portraitUrl,
    eventTitle: registration.event ?? null,
    // Quién lo entrena: validado en el pesaje o declarado en su perfil.
    coaches,
    // Días del torneo en que la credencial abre la puerta (sólo staff).
    doorWindow,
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
/**
 * Cuántos escaneos guarda el historial de la sesión. El historial lo dice
 * ("Los últimos 15…"): su contador no es el total de la jornada.
 */
export const SCAN_HISTORY_LIMIT = 15

export function checkinTypeLabel(row, t) {
  if (row?.type === 'atleta') return t('admin.checkin.athlete')
  return row?.credentialLabel || t('admin.checkin.spectator')
}

export function isCoachCheckinCredential(label) {
  return /\b(?:entrenador(?:a|es|as)?|coach(?:es)?)\b/i.test(label ?? '')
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
    // El juego y el tipo: en la puerta general el ENTRENADOR entra con el
    // Espectador de su juego (20280130).
    bundleId: ticket.bundleId ?? null,
    ticketTypeId: ticket.ticketTypeId ?? null,
    orderId: ticket.orderId ?? ticket.order?.id ?? null,
    paymentProofPath: ticket.paymentProofPath ?? ticket.order?.paymentProofPath ?? null,
    status: ticket.checkedInAt ? 'usada' : ticket.status,
    checkedInAt: ticket.checkedInAt,
    checkedInGate: ticket.checkedInGate ?? null,
    addons: ticket.addons ?? [],
    validFrom: ticket.validFrom ?? null,
    validUntil: ticket.validUntil ?? null,
    validityMode: ticket.validityMode ?? null,
    // Cómo se consume el ingreso: hace falta para encolarlo con su día.
    accessUsageMode: ticket.accessUsageMode ?? null,
    accessWindowKey: ticket.accessWindowKey ?? null,
  }
}

/**
 * Cuántos ingresos da una entrada y si le queda el de ahora: "un solo ingreso"
 * o "uno por jornada". Es lo que el guardia le dice al espectador que discute
 * ("ya entré a la mañana, salí a comer"): la entrada de público no es un pase
 * libre. `checkedInAt` es el ingreso de la ventana vigente (la del día, en las
 * de una por jornada), así que "usado" ya habla de ahora.
 */
export function ticketEntryAllowance(row) {
  if (!row || row.type === 'atleta') return null
  return {
    perDay: row.accessUsageMode === TICKET_ACCESS_USAGE_MODE.ONCE_PER_EVENT_DAY,
    used: Boolean(row.checkedInAt) || row.status === 'usada',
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
export function applyTicketZoneOutcome(resolved, zoneScope, { gateSibling = null } = {}) {
  if (resolved?.kind !== 'ticket') return resolved
  const scopes = resolved.row?.credentialScopes ?? resolved.ticket?.credentialScopes
  // 12/12 (20280130): en la puerta general entra con su credencial hermana, y
  // decide esa: su propio ingreso al calor no lo frena.
  const viaSibling = zoneScope === 'gate_tickets' && gateSibling && !credentialOpensZone(scopes, zoneScope)
  if (viaSibling && resolved.outcome === 'already_used') {
    resolved = { ...resolved, outcome: 'ready', canCheckIn: true, status: 'pagada' }
  }
  if (resolved.outcome !== 'ready') return resolved
  if (credentialOpensZone(scopes, zoneScope)) return resolved
  if (viaSibling) {
    const admitVia = admitViaFor(resolved.row ?? resolved.ticket, gateSibling)
    // Un juego es una persona: si su Espectador ya entró, ya ingresó.
    if (gateSibling.checkedInAt || gateSibling.status === 'usada') {
      return {
        ...resolved,
        outcome: 'already_used',
        canCheckIn: false,
        usedBy: 'bundle_sibling',
        siblingCredentialLabel: gateSibling.credentialLabel ?? null,
      }
    }
    return { ...resolved, admitVia }
  }
  return { ...resolved, outcome: 'wrong_zone', canCheckIn: false }
}

/** Qué credencial deja entrar y cuál se mostró, para la ficha. */
export function admitViaFor(scanned, sibling) {
  return { credentialLabel: sibling?.credentialLabel ?? null, scannedLabel: scanned?.credentialLabel ?? null }
}

/**
 * La credencial del mismo juego (mismo `bundleId` y tipo) que abre la puerta
 * general, como plu_private.ticket_bundle_gate_sibling (20280130). Null si la
 * fila no es de un juego o no hay hermana.
 */
export function findBundleGateSibling(rows, row) {
  if (!row?.bundleId || !Array.isArray(rows)) return null
  return (
    rows.find(
      (other) =>
        other !== row &&
        other.id !== row.id &&
        other.bundleId === row.bundleId &&
        (!row.ticketTypeId || !other.ticketTypeId || other.ticketTypeId === row.ticketTypeId) &&
        credentialOpensZone(other.credentialScopes, 'gate_tickets'),
    ) ?? null
  )
}

/**
 * La credencial del competidor abre la puerta sólo en los días del torneo
 * (`staff_check_in_registration`, PLU14/PLU15). Sin fechas no hay qué negar.
 * Sólo pisa un "habilitado": "ya ingresó" o "sin pago" dicen más.
 */
export function athleteDoorWindowOutcome(outcome, doorWindow, now = doorDate()) {
  if (outcome !== 'ready' || !doorWindow) return outcome
  const validity = ticketValidityStatus(doorWindow, now)
  if (validity === TICKET_VALIDITY_STATUS.UPCOMING) return 'not_yet_valid'
  if (validity === TICKET_VALIDITY_STATUS.EXPIRED) return 'expired'
  return outcome
}

/**
 * Por qué una fila de la lista no se puede ingresar desde este puesto, o null
 * si se puede. Es la regla de `canAdmitCheckinRow` dicha con nombre: la tabla
 * la muestra debajo del botón para que seguridad no vea un "Registrar ingreso"
 * gris sin explicación en alguien que figura como pagado.
 *
 * - `permission`: la cuenta no registra ingresos.
 * - `status`: no está paga (o ya entró); la pastilla de estado ya lo dice.
 * - `zone` / `warmup`: la credencial no abre este puesto.
 * - `not_yet` / `expired`: fuera de las fechas en que vale.
 */
export function admitBlockReason(row, { canCheckIn = false, zoneScope = null, gateSibling = null } = {}) {
  if (!canCheckIn) return 'permission'
  // 12/12 (20280130): en la puerta general el ENTRENADOR entra con el
  // Espectador de su juego, y decide esa credencial (aunque la suya ya haya
  // pasado por la entrada en calor): un juego es una persona.
  if (
    zoneScope === 'gate_tickets' &&
    gateSibling &&
    row?.type !== 'atleta' &&
    !credentialOpensZone(row?.credentialScopes, zoneScope)
  ) {
    if (gateSibling.checkedInAt || gateSibling.status === 'usada') return 'used'
    return admitBlockReason(gateSibling, { canCheckIn, zoneScope })
  }
  if (row?.status !== 'pagada') return 'status'
  // Competidor: la puerta todos los días del torneo; la entrada en calor, el
  // día que compite o entrena a alguien que compite (lo repite
  // staff_check_in_registration).
  if (row.type === 'atleta') {
    if (zoneScope && !canZoneScanCredential(zoneScope, 'registration')) return 'zone'
    if (!warmupAdmits(row.warmup, zoneScope)) return 'warmup'
    const window = athleteDoorWindowOutcome('ready', row.doorWindow)
    if (window === 'not_yet_valid') return 'not_yet'
    if (window === 'expired') return 'expired'
    return null
  }
  const validity = ticketValidityStatus(row, doorDate())
  if (validity === TICKET_VALIDITY_STATUS.UPCOMING) return 'not_yet'
  if (validity === TICKET_VALIDITY_STATUS.EXPIRED) return 'expired'
  return credentialOpensZone(row.credentialScopes, zoneScope) ? null : 'zone'
}

export function canAdmitCheckinRow(row, options = {}) {
  return admitBlockReason(row, options) === null
}

/**
 * El operador en la puerta necesita el DNI para cotejarlo contra el documento
 * físico, pero la proyección pública dejó de exponerlo (el `member_code` es
 * correlativo, así que devolver PII ahí era una fuga enumerable). Con sesión
 * de staff se pide por la API autenticada; sin sesión se cae a la pública, que
 * es la que consume la página de verificación del QR.
 */
function readCredential(code, slug, staff, timeoutMs) {
  if (!staff) return getMembershipByCodeOrToken(code, slug)
  const request = getStaffMembershipCredential(code, slug, timeoutMs ? { timeoutMs } : {})
  return timeoutMs ? withDoorDeadline(request, timeoutMs) : request
}

/**
 * Resultado para un competidor en el puesto, también al consultar la lista
 * local. La lista local (`offline`) decide la entrada en calor solo si trae
 * el dato (`offlineWarmupAccess`); sin él pide conexión. Con respuesta del
 * servidor sin `warmup` (servidor sin el dato) la credencial sigue su estado
 * y el ingreso lo decide la RPC al registrar.
 */
export function registrationZoneOutcome(status, zoneScope, warmup, { offline = false } = {}) {
  const outcome = checkinOutcomeFromStatus(status)
  if (outcome === 'not_ready') return outcome
  if (zoneScope && !canZoneScanCredential(zoneScope, 'registration')) return 'wrong_zone'
  // Sin el dato de la lista (servidor anterior) la entrada en calor no se decide offline.
  if (zoneScope === WARMUP_ZONE_SCOPE && offline && !warmup) return 'needs_online'
  if (outcome === 'ready' && !warmupAdmits(warmup, zoneScope)) return 'wrong_zone'
  return outcome
}

async function resolveOneRegistrationScan({ code, eventSlug }, ctx) {
  const { defaultEventSlug, staff = false } = ctx
  // El puesto acredita SU evento. Un `evento` viejo dentro del QR no puede
  // mandar la búsqueda a otro meet: la persona es la misma, el torneo es el
  // que tiene abierta la puerta.
  const slug = defaultEventSlug || eventSlug

  try {
    const { athlete, membership, registration, warmup, coaches, doorWindow } = await readCredential(
      code,
      slug,
      staff,
      ctx.timeoutMs,
    )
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
    const row = buildAthleteRow(registration, athlete, membership, showWarmup, {
      coaches: coaches ?? null,
      portraitUrl: staff && athlete.photoPath ? staffPortraitUrl(code, slug) : null,
      doorWindow: doorWindow ?? null,
    })
    const outcome = athleteDoorWindowOutcome(
      registrationZoneOutcome(row.status, ctx.zoneScope, warmup),
      row.doorWindow,
    )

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

export async function resolveTicketScan(
  rawCode,
  { defaultEventSlug, zoneScope, staff = false, timeoutMs, gateSiblingFor = null } = {},
) {
  try {
    let qrToken
    let ticket
    let bundle = null
    if (staff) {
      const preview = await previewTicketScan(
        rawCode,
        defaultEventSlug,
        timeoutMs ? { timeoutMs } : undefined,
      )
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
    const read = mapApiTicket(ticket)
    if (defaultEventSlug && read.eventSlug && read.eventSlug !== defaultEventSlug) {
      return { kind: 'ticket', outcome: 'other_event', canCheckIn: false }
    }
    // El ingreso que trae la lectura es el de la puerta general. Un QR que
    // también abre la entrada en calor tiene ahí su propio ingreso del día
    // (20280131): en el calor, haber entrado por la puerta no lo deja "usado".
    // Si ya entró al calor hoy, lo rechaza la confirmación (PLU06).
    const mapped = ticketEntryIsWarmupApart(read.credentialScopes, zoneScope)
      ? { ...read, checkedInAt: null, checkedInGate: null }
      : read
    const status = mapped.checkedInAt ? 'usada' : mapped.status
    // La hora corregida con la del servidor: un teléfono con el reloj mal no
    // decide si la entrada está vigente.
    const validity = ticketValidityStatus(mapped, doorDate())
    const unavailableToday = mapped.validityStatus === 'not_available_today'
    const outcome =
      status === 'pagada' && (validity === TICKET_VALIDITY_STATUS.UPCOMING || unavailableToday)
        ? 'not_yet_valid'
        : status === 'pagada' && validity === TICKET_VALIDITY_STATUS.EXPIRED
          ? 'expired'
          : checkinOutcomeFromStatus(status)

    const row = { ...buildTicketRow(mapped), bundle }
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
        row,
      },
      zoneScope,
      // 12/12: el Espectador del juego, de la lista del panel.
      { gateSibling: zoneScope === 'gate_tickets' ? (gateSiblingFor?.(row) ?? null) : null },
    )
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      // El servidor avisa cuando el XXX-XXX es de un atleta de este evento.
      return error.body?.code === 'athlete_door_code'
        ? { kind: 'ticket', outcome: 'not_found', athleteDoor: true }
        : { kind: 'ticket', outcome: 'not_found' }
    }
    throw error
  }
}

async function resolveAthleteDoorCode(gateCode, ctx) {
  let credentialToken = null
  try {
    credentialToken = await resolveAthleteGateCode(gateCode, ctx.defaultEventSlug)
  } catch (error) {
    // 404: no es de un atleta de este evento. 403: la cuenta no puede pedirlo;
    // no es una sesión vencida, y tratarlo así borraría las listas offline.
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) return null
    throw error
  }
  if (!credentialToken) return null
  return resolveRegistrationScan({ code: credentialToken, eventSlug: ctx.defaultEventSlug }, ctx)
}

/**
 * Resuelve un escaneo QR a atleta inscripto o entrada general.
 * @param {{ code: string, eventSlug: string | null, type: string | null }} parsed
 */
export async function resolveCredentialScan(parsed, ctx = {}) {
  if (!parsed?.code) return { outcome: 'invalid' }

  if (parsed.type === 'ticket') {
    const ticketResult = await resolveTicketScan(parsed.code, ctx)
    // Un XXX-XXX dictado que no es de ninguna entrada puede ser el de un
    // atleta (20280112100000): se resuelve a su QR y sigue como un escaneo.
    // Sólo cuando el servidor dijo que es de un atleta: un typo no hace una
    // segunda consulta (ni suma otro fallo al freno).
    const { athleteDoor = false, ...result } = ticketResult
    if (!parsed.door || !athleteDoor || !ctx.defaultEventSlug) return result
    return (await resolveAthleteDoorCode(parsed.code, ctx)) ?? result
  }

  const registrationResult = await resolveRegistrationScan(parsed, ctx)
  if (registrationResult.outcome !== 'not_found') {
    return registrationResult
  }

  return resolveTicketScan(parsed.code, ctx)
}

/**
 * Llave del molinete para no registrar dos veces el mismo veredicto. Una
 * entrada se identifica por su QR; una inscripción no tiene `qrToken`, va por
 * su id.
 */
export function kioskAdmissionKey(scanResult) {
  if (!scanResult) return ''
  return String(
    scanResult.qrToken ||
      scanResult.row?.qrToken ||
      scanResult.registrationId ||
      scanResult.row?.registrationId ||
      scanResult.row?.id ||
      '',
  )
}
