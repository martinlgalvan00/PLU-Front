import { randomInt, randomUUID } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod'
import { hasEventScopeAccess, hasPermission, isEventScopedRole } from '../../src/lib/permissions.js'
import { resolveTicketTypeChannels } from '../../src/lib/ticketTypePaymentChannels.js'
import { ticketValidityTiming } from '../../src/lib/ticketValidity.js'
import { resolveTicketRevealPolicy } from '../../src/lib/ticketReveal.js'
import { normalizeGateCode } from '../../src/lib/ticketGateCode.js'
import { maskDocument } from '../../src/lib/ticketPdf.js'
import { prepareCheckinScan } from '../../src/lib/doorSpokenCode.js'
import {
  MAX_SIGNED_CREDENTIAL_LENGTH,
  looksLikeSignedTicketCredential,
  normalizeSignedCredentialText,
} from '../../shared/ticketCredential.js'
import { buildGoogleWalletSaveUrl, readGoogleWalletConfig } from '../modules/wallet/googleWallet.js'
import {
  createSignedTicketResolver,
  signCheckinManifest,
} from '../modules/ticketCredentials/ticketCredentialService.js'
import { getTicketSigningKeys } from '../modules/ticketCredentials/ticketSigningKeys.js'
import { canZoneScanCredential, credentialOpensZone } from '../../src/services/securityZoneService.js'
import { requireOpenSecurityEvent } from '../services/securityEventService.js'
import {
  attachStaffBuyerOpenKeys,
  signTicketOpenKey,
  ticketOpenKeyMatches,
} from '../modules/ticketing/ticketOpenLink.js'
import {
  maskAccountEmail,
  readTicketClaimToken,
  signTicketClaimToken,
} from '../modules/ticketing/ticketClaimLink.js'
import { HttpError } from '../lib/errors.js'
import { isMissingSchemaColumn } from '../lib/supabaseRpc.js'
import {
  assertPaidCheckoutAvailable,
  resolvePaidCheckoutOverride,
} from '../lib/featureAvailability.js'
import { checkinAllowlistCache } from '../lib/checkinAllowlistCache.js'
import {
  ALLOWLIST_SHAPE_REVISION,
  assertOfflineScanSameDay,
  reviewExpiredOfflineScan,
  describeExistingCheckIn,
  describeTicketEntry,
  lastOwnGateEntry,
  limitCredentialIdentity,
  protectCheckinAllowlist,
  stationCheckinAllowlist,
  stationSyncBody,
} from '../lib/doorPrivacy.js'
import { PRIVATE_REVALIDATE_CACHE, PUBLIC_CACHE_SECONDS, publicReadCache } from '../lib/http.js'
import { sendPortraitBinary } from '../lib/portraitBinaryCache.js'
import { resolveEventRegistrationOpensAt } from '../lib/registrationSchedule.js'
import { touchProofAccessed } from '../modules/payments/paymentProofRetention.js'
import { PROOF_BUCKET } from '../lib/supabaseAdmin.js'

// Solo hace falta resolver la fecha del evento cuando el gate va a mirarla:
// en produccion y sin kill switch. Evita una consulta a Supabase de mas en
// dev/tests y cuando PAID_CHECKOUT_ENABLED ya decide.
/**
 * Antes de acreditar, el alcance del operador necesita el evento. La RPC de
 * check-in ya valida pago, vigencia y zona, así que no hace falta el verify
 * completo. Los tests que no tienen esta lectura siguen usando `verify`.
 */
async function loadTicketBeforeCheckIn(repository, qrToken) {
  if (typeof repository.locateTicketForCheckIn === 'function') {
    const located = await repository.locateTicketForCheckIn(qrToken)
    // Con código: es un veredicto ("no existe"), no una falla de red. Sin él,
    // la cola del puesto lo reintentaba hasta agotarse (B6).
    if (!located) throw new HttpError(404, 'Entrada no encontrada.', { code: 'PLU02' })
    // Con el slug, el alcance del puesto se compara sin otra ida a la base.
    return located.event_slug ? { ticket: located, event: { slug: located.event_slug } } : { ticket: located }
  }
  return repository.verify(qrToken)
}

/**
 * La verificación pública de un QR no lleva datos de puerta: el juego de
 * credenciales y el código dictado (`gate_code`) abren el ingreso. Eso lo
 * resuelve `/checkin/preview` con sesión de staff, no cualquiera que tenga
 * el link. El nombre queda para cotejar identidad en la puerta.
 */
export function publicVerifiedTicket(verified) {
  if (!verified || typeof verified !== 'object') return verified
  const { bundle: _doorOnly, ticket, ...rest } = verified
  if (!ticket || typeof ticket !== 'object') return { ...rest, ticket }
  const { gate_code: _gate, gateCode: _gateCamel, ...publicTicket } = ticket
  return { ...rest, ticket: publicTicket }
}

async function resolveScopedRegistrationOpensAt(env, supabase, eventSlug) {
  if (resolvePaidCheckoutOverride(env) !== null) return null
  return resolveEventRegistrationOpensAt(supabase, { eventSlug })
}

/**
 * Cotiza la orden en USD para Wise.
 *
 * El monto sale de los precios cargados en el panel (`ticket_types.wise_price`
 * y el `wisePrice` de cada beneficio) cuando están todos; si falta alguno cae a
 * la conversión por dólar blue sobre el total en pesos, que es lo que hacía
 * antes. La regla vive en `shared/ticketWisePricing.js` porque la pantalla de
 * compra arma el mismo número para mostrarlo antes de pagar.
 */
async function resolveTicketOrderWiseQuote(
  supabase,
  { eventSlug, attendees },
  env,
  eventRow = null,
) {
  if (!supabase) return null

  // El id del evento ya lo trae el perfil de cobro que la ruta leyó un momento
  // antes: repetir ese `select` era un viaje entero para volver a saber lo
  // mismo. Con el id en mano, las reglas y los tipos se piden en paralelo.
  const knownId = eventRow?.id ?? null
  const rulesQuery = knownId
    ? supabase.from('events').select('id,rules').eq('id', knownId).maybeSingle()
    : supabase.from('events').select('id,rules').eq('slug', eventSlug).maybeSingle()

  const typesQuery = knownId ? readActiveTicketTypes(supabase, knownId) : null

  const [eventResult, typesResult] = await Promise.all([
    rulesQuery,
    // Sin id previo no se puede filtrar todavía: queda para después del primer
    // resultado, que es el caso de los dobles de test, no el de producción.
    typesQuery ?? Promise.resolve(null),
  ])

  if (eventResult.error) throw new HttpError(500, 'No se pudo cotizar las entradas para Wise.')
  const event = eventResult.data
  if (!event) throw new HttpError(404, 'Evento no encontrado.')

  const types = typesResult ?? (await readActiveTicketTypes(supabase, event.id))
  if (types.error) throw new HttpError(500, 'No se pudo cotizar las entradas para Wise.')

  try {
    return resolveTicketOrderWisePricing(
      attendees,
      {
        ticketTypes: (types.data ?? []).map((type) => ({
          id: type.id,
          name: type.name,
          price: Number(type.price) || 0,
          wisePrice: type.wise_price,
        })),
        addons: ticketAddonCatalog(event.rules),
      },
      env,
    )
  } catch {
    throw new HttpError(400, 'Tipo de entrada invalido.')
  }
}

function readActiveTicketTypes(supabase, eventId) {
  const run = (columns) =>
    supabase.from('ticket_types').select(columns).eq('event_id', eventId).eq('active', true)

  return run('id,name,price,wise_price').then((result) => {
    if (!result.error || !isMissingSchemaColumn(result.error)) return result
    return run('id,name,price')
  })
}

/**
 * Catálogo de beneficios del evento.
 *
 * `event_ticket_addons_catalog(rules)` es, literalmente, `rules -> 'ticketAddons'`:
 * una función pura sobre un JSON que el servidor ya tiene en la mano. Llamarla
 * gastaba un viaje a la base para que Postgres leyera una clave de un objeto,
 * en el camino crítico de cada compra por Wise. La misma lectura acá no cambia
 * ninguna semántica —se conserva el filtro de habilitados con id— y ahorra el
 * viaje.
 */
function ticketAddonCatalog(rules) {
  const addons = rules?.ticketAddons
  if (!Array.isArray(addons)) return []
  return addons.filter((addon) => addon?.enabled !== false && addon?.id)
}
import { isSafeStorageObjectPath, validateBody } from '../lib/validate.js'
import { requirePermission } from '../middleware/auth.js'
import { doorCodeAttempts, memberCodeAttempts } from '../lib/doorCodeAttempts.js'
import { createSharedQuota } from '../lib/defense/sharedQuota.js'
import { isMemberCodeInput } from '../../shared/spokenMemberCode.js'
import { canonicalDni, parseStationDniCode } from '../../shared/stationDniCode.js'
import {
  checkinZoneScope,
  enteredToday,
  offersSameDayReentry,
  verifiesTodaysEntry,
} from '../../shared/securityZoneScope.js'
import {
  doorCodeLookupLimiter,
  publicReadLimiter,
  scanTelemetryLimiter,
  staffLimiter,
  ticketMineLimiter,
  ticketOrderLookupBucket,
  ticketOrderLookupLimiter,
  ticketPassLimiter,
  ticketPublicWriteLimiter,
} from '../middleware/rateLimit.js'
import { createSupabaseAthleteRepository } from '../modules/athletes/supabaseAthleteRepository.js'
import { TICKET_DAY_CHANGE_LEAD_DAYS } from '../../src/lib/ticketDayChange.js'
import { createSupabaseTicketRepository } from '../modules/ticketing/supabaseTicketRepository.js'
import {
  presentTicket,
  resolveTicketAccount,
  serializeAccountTickets,
} from '../modules/ticketing/accountTickets.js'
import { assertEventAccess } from '../lib/eventScope.js'
import { runAfterResponse } from '../lib/afterResponse.js'
import { assertTicketOrderInScope } from '../modules/events/orderEventScope.js'
import { createBrevoAdapter } from '../modules/notifications/brevoAdapter.js'
import { fetchScanTrail } from '../modules/checkin/scanTrail.js'
import { fetchTicketOrderTrace } from '../modules/ticketing/ticketOrderTrace.js'
import {
  buildDoorOrders,
  buildDoorQueue,
  describeDoorDni,
  maskEmail,
  summarizeBuyerPending,
} from '../modules/ticketing/doorQueue.js'
import {
  assertOrderNotCovered,
  cancelCoveredTwins,
  coverageByOrder,
  orderDnis,
} from '../modules/ticketing/orderCoverage.js'
import {
  buildDoorAthletes,
  canEnableAtDoor,
  parseDoorAthleteQuery,
  toDoorAthlete,
} from '../modules/ticketing/doorAthletes.js'
import {
  createEventCredentialNotificationService,
  createEventCredentialRepository,
} from '../modules/notifications/eventCredentialNotificationService.js'
import { INCIDENT_KINDS, createCheckinIncidentRepository } from '../modules/checkin/incidents.js'
import {
  PULSE_TOPICS,
  applyZoneShifts,
  createStaffPulseRepository,
  summarizePulseAreas,
} from '../modules/checkin/staffPulse.js'
import { createEmailDispatcher } from '../modules/notifications/emailDispatcher.js'
import { sendDoorProofAlert } from '../modules/notifications/doorProofAlert.js'
import {
  buildTicketConfirmationDelivery,
  ticketRevealMailSettled,
} from '../modules/notifications/ticketConfirmationMail.js'
import { createSupabaseNotificationRepository } from '../modules/notifications/supabaseNotificationRepository.js'
import { displayPaymentConcept } from '../modules/notifications/paymentNotificationService.js'
import { buildEventPagePath } from '../../src/lib/eventPageRoute.js'
import { resolveDeploymentAppUrl } from '../lib/deploymentEnvironment.js'
import { logger } from '../lib/logger.js'
import { createSupabasePlatformSettingsRepository } from '../modules/settings/supabasePlatformSettingsRepository.js'
import {
  assertCheckoutEnabled,
  assertTicketCheckoutEnabled,
  assertValidationEnabled,
  resolvePublicCheckoutAvailability,
} from '../services/platformFeatureToggleService.js'
import {
  applyEventPaymentChannelOverrides,
  applyEventTicketSalesSwitch,
  applyManualTicketDeadline,
  eventPublicTicketSalesEnabled,
  assertEventPaymentChannelEnabled,
  assertManualTicketDeadline,
  ticketChannelsClosedByDeadline,
  resolveBankTransferDetails,
  resolveCashPaymentDetails,
} from '../modules/payments/eventPaymentProfile.js'
import { applyEventChannelOpens } from '../../src/lib/eventPaymentChannels.js'
import { createSupabasePaymentProfileRepository } from '../modules/payments/supabasePaymentProfileRepository.js'
import { resolveMercadoPagoPublicKeyForProfileId } from '../modules/payments/mercadoPagoProfileRuntime.js'
import { wisePriceFor } from '../modules/pricing/checkoutPricePolicy.js'
import { resolveTicketOrderWisePricing } from '../../shared/ticketWisePricing.js'
import { EVENT_MODULE_DISABLED, isStoredEventModuleOn } from '../../shared/eventModules.js'
import { recordScanEvent, recordScanEvents } from '../modules/checkin/scanEventRecorder.js'
import {
  ACCREDITATION_OUTCOMES,
  IDEMPOTENCY_KEY_PATTERN,
  accreditationEngineEnabled,
  getAccreditationOperation,
  isEngineMissing,
  publicVerdict,
  readIdempotencyKey,
  verdictToHttpError,
} from '../modules/checkin/accreditationEngine.js'
import { competitorAccessWindowKey } from '../../src/lib/ticketValidityPolicy.js'
import {
  paperClientId,
  paperListStatus,
  paperDayTiming,
  paperMarkTiming,
  parsePaperRef,
  resolvePaperRef,
} from '../modules/checkin/paperDigitization.js'
import {
  createStationPortraitToken,
  verifyStationPortraitToken,
} from '../services/stationPortraitToken.js'
import { WARMUP_ZONE_SCOPE } from '../../src/lib/warmupAccess.js'
import { bundleGateSibling, stationPreviewVerdict } from '../modules/checkin/stationPreviewVerdict.js'
import { dniFingerprint, stationDniAttempts } from '../modules/checkin/stationDniLookup.js'
import { projectStationDoorList } from '../modules/checkin/stationDoorList.js'
import { loadDoorSheet } from '../modules/events/doorSheet.js'

const attendeeSchema = z.object({
  fullName: z.string().trim().min(3),
  dni: z
    .string()
    .trim()
    .regex(/^\d{7,8}$/),
  ticketTypeId: z.string().uuid(),
  addonIds: z.array(z.string().trim().min(1)).optional().default([]),
})
/** Igual que `MAX_TICKETS` en TicketPurchaseSection: una compra, diez personas. */
const MAX_ATTENDEES_PER_ORDER = 10

function assertTicketValidity(verified) {
  const ticket = verified?.ticket ?? verified
  const validFrom = ticket?.valid_from ?? ticket?.validFrom
  const validUntil = ticket?.valid_until ?? ticket?.validUntil
  if (!validFrom || !validUntil) return

  const now = Date.now()
  const from = new Date(validFrom).getTime()
  const until = new Date(validUntil).getTime()
  // Mismos códigos que staff_check_in_ticket (20261124100000): sin esto el
  // pre-chequeo de Node devolvía un 409 sin código y el cliente lo clasificaba
  // adivinando por texto, igual que pasaba con el rechazo de la RPC.
  if (Number.isFinite(from) && now < from) {
    throw new HttpError(409, 'Este QR todavía no está vigente.', { code: 'PLU14' })
  }
  if (Number.isFinite(until) && now >= until) {
    throw new HttpError(409, 'Este QR ya venció.', { code: 'PLU15' })
  }
}

/**
 * ¿Hay, entre las credenciales de un DNI, dos titulares que no comparten
 * ninguna palabra del nombre? ("Ana Pérez" y "Ana B. Pérez" son la misma;
 * "Nicolás López" y "María Benítez", no). Sin nombre no se juzga.
 */
export function holderNamesDiverge(names) {
  const words = (name) =>
    new Set(
      String(name ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .split(/[^a-z]+/)
        .filter((word) => word.length > 2),
    )
  const sets = names.map(words).filter((set) => set.size > 0)
  for (let i = 0; i < sets.length; i += 1) {
    for (let j = i + 1; j < sets.length; j += 1) {
      if (![...sets[i]].some((word) => sets[j].has(word))) return true
    }
  }
  return false
}

/** ¿La ventana congelada de la entrada ya no (o todavía no) abre? Ver assertTicketValidity. */
function ticketOutsideWindow(window) {
  try {
    assertTicketValidity(window)
    return false
  } catch {
    return true
  }
}

/** Contexto temporal que queda junto al intento de puerta, sin PII ni token. */
function ticketScanValidityMetadata(verified) {
  const ticket = verified?.ticket ?? verified
  const timing = ticketValidityTiming(ticket)
  const validFrom = ticket?.valid_from ?? ticket?.validFrom ?? null
  const validUntil = ticket?.valid_until ?? ticket?.validUntil ?? null
  if (!validFrom || !validUntil || timing.status === 'unknown') return {}

  return {
    validity: {
      status: timing.status,
      validFrom,
      validUntil,
      remainingSeconds:
        timing.remainingMs == null ? null : Math.max(0, Math.ceil(timing.remainingMs / 1_000)),
      expiredForSeconds:
        timing.expiredForMs == null ? null : Math.max(0, Math.floor(timing.expiredForMs / 1_000)),
    },
  }
}

// Mismo mapeo que `checkinRejectionOutcome` en checkinScanService.js
// (src/), del lado del servidor: el código PLU del rechazo es la fuente de
// verdad para clasificar la fila de telemetría, no el texto del mensaje.
/**
 * Fases de una respuesta en `Server-Timing`, para medir la puerta en
 * producción desde las DevTools o el registro del navegador. Sólo nombres y
 * milisegundos: nada del QR ni de la persona.
 */
export function serverTiming(now = () => performance.now()) {
  const phases = []
  let last = now()
  return {
    mark(name) {
      const at = now()
      phases.push(`${name};dur=${(at - last).toFixed(1)}`)
      last = at
    },
    header: () => phases.join(', '),
  }
}

const SCAN_OUTCOME_BY_ERROR_CODE = Object.freeze({
  PLU05: 'not_ready',
  PLU06: 'already_used',
  PLU14: 'not_yet_valid',
  PLU15: 'expired',
  PLU16: 'wrong_zone',
  // Reingreso de alguien que no entró hoy (20280201100000): ya usada otro día.
  PLU18: 'already_used',
})

function scanOutcomeFromError(error) {
  return SCAN_OUTCOME_BY_ERROR_CODE[error?.details?.code] ?? 'invalid'
}

/**
 * Falla técnica, no veredicto: sin status (red, timeout), 5xx o 429. No se
 * anota en el rastro de escaneos. Anotarla como `invalid` inventaba un
 * rechazo, y en la cola sin señal además tapaba el ingreso real del reintento
 * (mismo device_id/client_id: el índice único descarta la segunda fila).
 */
function isTechnicalFailure(error) {
  return !error?.status || error.status >= 500 || error.status === 429
}

/**
 * Huella extra de un ingreso sincronizado: la jornada en que se escaneó. La
 * misma clave con otra jornada es otro pedido (IDEMPOTENCY_CONFLICT), no un
 * reintento.
 */
function offlineFingerprint(offlineScannedAt) {
  if (typeof offlineScannedAt !== 'string' || offlineScannedAt.length > 40) return {}
  const at = new Date(offlineScannedAt)
  return Number.isNaN(at.getTime()) ? {} : { offlineDay: competitorAccessWindowKey(at) }
}

/**
 * Entradas con el mismo DNI en una compra (11/12). Tipos distintos valen
 * (Público 2 Días + Entrenador 1 Día es tribuna los dos días y calor uno). Del
 * mismo tipo, hasta una por día del torneo: las de "1 día" valen el primer
 * día en que se usan. Y no más de 4 (2 roles × 2 días). Igual que en
 * src/lib/validation.js, que además frena lo que se pagaría dos veces
 * (Entrenador 2 Días ya trae el público): acá no se leen los tipos.
 */
const MAX_SAME_TYPE_PER_DNI = 2
const MAX_TICKETS_PER_DNI = 4

function assertDniLimits(data, ctx) {
  const dniRows = new Map()
  data.attendees.forEach((attendee, index) => {
    const rows = dniRows.get(attendee.dni) ?? []
    const sameType = rows.filter(
      (row) => data.attendees[row].ticketTypeId === attendee.ticketTypeId,
    )
    if (sameType.length >= MAX_SAME_TYPE_PER_DNI) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attendees', index, 'dni'],
        message: `El DNI ${attendee.dni} ya tiene esta entrada para cada día (entradas ${sameType.map((row) => row + 1).join(' y ')}). Sacá la entrada ${index + 1}.`,
      })
      return
    }
    if (rows.length >= MAX_TICKETS_PER_DNI) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attendees', index, 'dni'],
        message: `El DNI ${attendee.dni} ya tiene ${MAX_TICKETS_PER_DNI} entradas en esta compra. Sacá la entrada ${index + 1}.`,
      })
      return
    }
    dniRows.set(attendee.dni, [...rows, index])
  })
}

export const createOrderSchema = z
  .object({
    eventSlug: z.string().trim().min(1),
    attendees: z.array(attendeeSchema).min(1).max(MAX_ATTENDEES_PER_ORDER),
    buyer: z
      .object({
        name: z.string().trim().optional(),
        email: z.string().trim().email().optional(),
        phone: z.string().trim().optional(),
      })
      .optional(),
    provider: z.enum(['mercado_pago', 'manual']).default('mercado_pago'),
    manualPaymentChannel: z.enum(['bank_transfer', 'cash_pitbull', 'wise_transfer']).optional(),
    idempotencyKey: z
      .string()
      .uuid()
      .default(() => randomUUID()),
    accessToken: z.string().trim().min(32).optional(),
  })
  .superRefine(assertDniLimits)
const accessSchema = z.object({ accessToken: z.string().trim().min(32) })
// Link firmado del mail de la compra (ticketOpenLink.js): referencia + firma.
const buyerLinkSchema = z.object({
  reference: z.string().trim().min(1).max(60),
  openKey: z.string().trim().min(16).max(200),
})
// Por el link sólo se manda la foto de una transferencia: el efectivo se paga
// en la sede y Mercado Pago no lleva comprobante.
const BUYER_LINK_PROOF_CHANNELS = new Set(['bank_transfer', 'wise_transfer'])
const rejectOrderSchema = z.object({ reason: z.string().trim().min(3).max(500) })
// Mismo piso que la RPC: reabrir una cancelación del cron no es un clic
// vacío. Un motivo corto no explica por qué la orden vuelve a la cola.
const reopenOrderSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(8, 'El motivo tiene que tener al menos 8 caracteres.')
    .max(500),
})
// Mismo piso que afiliaciones: acreditar transferencia o Wise sin archivo
// exige un motivo. La RPC lo vuelve a chequear. Un POST vacío sigue valiendo
// para efectivo y para órdenes que ya tienen comprobante.
const buyerEmailSchema = z.object({
  email: z.string().trim().toLowerCase().email('Ingresá un mail válido.').max(254),
})
const approveOrderSchema = z.object({
  overrideReason: z.string().trim().min(8).max(500).optional(),
})
const forceCheckInSchema = z
  .object({
    // El puesto llega sucio o de más de 200 caracteres y se recorta más
    // adelante. Un número no es un puesto: se ignora y la puerta usa el suyo.
    gate: z.preprocess(
      (value) => (typeof value === 'string' ? value : undefined),
      z.string().optional(),
    ),
    force: z.enum(['validity', 'zone']).optional(),
    reason: z.string().trim().min(8).max(500).optional(),
  })
  .superRefine((value, context) => {
    if (!value.force) return
    if (!value.reason) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El motivo de la excepción tiene que tener al menos 8 caracteres.',
      })
    }
  })
// El motivo es obligatorio para una orden ya acreditada (lo recibe el
// comprador por mail); para una abierta sin cobrar es opcional. Esa regla la
// aplica la RPC, que es la que sabe en qué estado está la orden.
const cancelOrderSchema = z.object({
  reason: z.string().trim().max(500).optional().default(''),
})
const guestSchema = z.object({
  fullName: z.string().trim().min(3).max(120),
  dni: z
    .string()
    .transform((value) => value.replace(/\D/g, ''))
    .pipe(z.string().regex(/^\d{7,8}$/, 'DNI inválido.')),
  email: z
    .union([z.literal(''), z.string().trim().toLowerCase().email().max(160)])
    .optional()
    .default(''),
})
export const issueGuestTicketsSchema = z.object({
  ticketTypeId: z.string().uuid(),
  label: z.string().trim().max(60).optional().default(''),
  sendEmail: z.boolean().optional().default(true),
  guests: z.array(guestSchema).min(1).max(200),
})
const guestCancelSchema = z.object({ reason: z.string().trim().min(3).max(500) })
// Los PDF de la lista de invitados: de a una persona o la lista entera (el
// tope de la carga masiva).
const guestPassesSchema = z.object({ orderIds: z.array(z.string().uuid()).min(1).max(200) })
const testTicketSchema = z.object({ ticketTypeId: z.string().uuid().optional() })
const TEST_TICKET_LABEL = 'Prueba'
// Vigencia de la entrada de prueba desde que se genera.
const TEST_TICKET_HOURS = 24

/** Nombre legible de quien opera el panel, para la entrada de prueba. */
function staffTicketName(user) {
  const profile = user?.profile ?? {}
  const fromProfile =
    profile.displayName || [profile.firstName, profile.lastName].filter(Boolean).join(' ')
  const base = String(user?.name || fromProfile || String(user?.email ?? '').split('@')[0] || 'Staff')
    .trim()
    .slice(0, 100)
  return `${base.length >= 3 ? base : `${base} staff`} (prueba)`
}

/**
 * DNI sintético para la entrada de prueba: 9 + siete dígitos. La RPC de
 * invitados exige un DNI válido y no repite uno con entrada vigente en el
 * evento; el 9 inicial lo separa de los documentos reales de la puerta.
 */
function testTicketDni() {
  return `9${String(randomInt(0, 10_000_000)).padStart(7, '0')}`
}
/**
 * Verificación por código en la puerta. El cliente ya normalizó lo que tipeó el
 * guardia (`parseManualCheckinCode`): acá sólo entran las dos formas canónicas.
 * POST y no GET: un DNI no tiene que quedar en la URL de los logs.
 */
const checkinLookupSchema = z
  .object({
    eventSlug: z.string().trim().min(1).max(120),
    ticketCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^TCK-\d{8}$/, 'Código de entrada inválido.')
      .optional(),
    dni: z
      .string()
      .transform((value) => value.replace(/\D/g, ''))
      .pipe(z.string().regex(/^\d{7,8}$/, 'DNI inválido.'))
      .optional(),
  })
  // El código de puerta (`gate_code`, XXX-XXX) no pasa por acá: lo resuelve
  // `resolveScannedDoorCode` en las rutas del puesto. Esta búsqueda es para lo que
  // puede dar varias credenciales (un DNI) o el número impreso de la compra.
  .refine((value) => Boolean(value.ticketCode) !== Boolean(value.dni), {
    message: 'Indicá un número de entrada o un DNI.',
  })

const ticketOrderStatusEnum = z.enum([
  'creado',
  'pendiente',
  'aprobado',
  'rechazado',
  'cancelado',
  'reembolsado',
])
const booleanQueryParam = z
  .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
  .optional()
/**
 * Filtros del historial de ventas (`GET /orders`). `statuses` llega como CSV
 * desde el navegador -- misma convención que
 * `GET /api/athletes/admin/payment-orders` -- para no traer más filas de las
 * que el chip activo necesita.
 */
const ticketOrdersQuerySchema = z.object({
  statuses: z
    .union([
      z.array(ticketOrderStatusEnum),
      z
        .string()
        .transform((value) =>
          value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
        )
        .pipe(z.array(ticketOrderStatusEnum).min(1).max(6)),
    ])
    .optional(),
  channel: z
    .enum(['mercado_pago', 'bank_transfer', 'cash_pitbull', 'wise_transfer', 'courtesy'])
    .optional(),
  /** Filtro duro por meet: el historial de Finanzas no filtra solo por texto. */
  eventSlug: z.string().trim().min(1).max(120).optional(),
  query: z.string().trim().min(1).max(120).optional(),
  sort: z.enum(['recent', 'aging']).optional().default('recent'),
  limit: z.coerce.number().int().min(1).max(200).optional().default(200),
  withCounts: booleanQueryParam.default(false),
  /** "Por validar" incluye las canceladas que todavía tienen comprobante. */
  includeHeldProof: booleanQueryParam.default(false),
  /** El chip Canceladas no vuelve a listar las que ya están en la cola. */
  excludeHeldProof: booleanQueryParam.default(false),
  /**
   * Con o sin comprobante cargado. "Por validar" son las que ya lo mandaron;
   * "Pendientes", las que reservaron y todavía no pagaron.
   */
  proof: z.enum(['with', 'without']).optional(),
  // Recuento: días (hora argentina) sobre la creación de la orden.
  // `withTotals` suma el filtro entero; `all` lo exporta sin el tope.
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  withTotals: booleanQueryParam.default(false),
  all: booleanQueryParam.default(false),
})

/**
 * Venta de mostrador: la carga un operador desde el panel, no el comprador
 * desde el checkout público. Sin `provider` (siempre `manual`) ni
 * `accessToken` (el comprador es anónimo y no tiene pestaña propia; el token
 * lo genera el repositorio igual que en el flujo público). Mismo tope de
 * asistentes que el checkout (`MAX_ATTENDEES_PER_ORDER`): las dos RPC cortan
 * en 10 desde 20261231110000. Wise queda afuera: es cobro del exterior en USD
 * con cotización propia, no una venta de mostrador.
 */
export const createManualOrderSchema = z
  .object({
    eventSlug: z.string().trim().min(1),
    attendees: z.array(attendeeSchema).min(1).max(MAX_ATTENDEES_PER_ORDER),
    buyer: z.object({
      // El comprador de mostrador no tiene cuenta: el mail es la única forma
      // de entregarle el QR, así que acá es obligatorio (a diferencia del
      // checkout público, donde es opcional).
      name: z.string().trim().min(3),
      email: z.string().trim().email(),
      phone: z.string().trim().optional(),
    }),
    manualPaymentChannel: z.enum(['bank_transfer', 'cash_pitbull']),
    idempotencyKey: z
      .string()
      .uuid()
      .default(() => randomUUID()),
    // Venta en puerta: la foto del comprobante se sube después de crear la
    // orden (la RPC exige que la carpeta sea el id de la orden). Con esto la
    // respuesta trae la URL firmada para subirla.
    proof: z
      .object({
        fileName: z.string().trim().min(1).max(120),
        contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
        size: z
          .number()
          .int()
          .positive()
          .max(2 * 1024 * 1024),
      })
      .optional(),
    // Venta en puerta por transferencia sin foto (12/12, decisión del usuario):
    // seguridad vio la transferencia en el celular de la persona. Se habilita
    // en el mismo pedido y la RPC deja en la bitácora que fue sin comprobante.
    withoutProof: z.boolean().optional(),
  })
  .superRefine(assertDniLimits)
  .superRefine((value, ctx) => {
    if (value.proof && value.manualPaymentChannel !== 'bank_transfer') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['proof'],
        message: 'El comprobante sólo acompaña una transferencia.',
      })
    }
    if (value.withoutProof && (value.proof || value.manualPaymentChannel !== 'bank_transfer')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['withoutProof'],
        message: 'Sin comprobante sólo vale para una transferencia sin foto.',
      })
    }
  })

/** Motivo que la RPC exige (8+ caracteres) para aprobar una transferencia sin archivo. */
export const DOOR_SALE_WITHOUT_PROOF_REASON =
  'Venta en puerta: transferencia vista en el celular, sin foto del comprobante.'

/**
 * Alta sin cargo en la puerta: una persona, un tipo (el de entrenador emite
 * Espectador + ENTRENADOR; el de público, la de espectador). Mismas reglas que
 * la lista de invitados: nombre, DNI y mail opcional.
 */
const doorCourtesySchema = z.object({
  eventSlug: z.string().trim().min(1).max(200),
  ticketTypeId: z.string().uuid(),
  guest: guestSchema,
})

const doorApproveSchema = z.object({
  proofPath: z
    .string()
    .trim()
    .min(3)
    .max(300)
    .refine(isSafeStorageObjectPath, 'Ruta de comprobante inválida.'),
})

// Outcomes que puede resolver el navegador para un escaneo (checkinScanService.js
// / useCheckInWorkspace.js). Cerrado a propósito: un dispositivo de puerta no
// puede inventar un outcome nuevo para la telemetría.
const SCAN_TELEMETRY_OUTCOMES = [
  'checked_in',
  'ready',
  'already_used',
  'not_ready',
  'not_found',
  'invalid',
  'wrong_zone',
  'not_yet_valid',
  'expired',
  'no_registration',
]
const MAX_SCAN_TELEMETRY_BATCH = 50

const scanTelemetryAttemptSchema = z.object({
  clientId: z.string().uuid(),
  scannedAt: z.string().trim().min(1),
  kind: z.enum(['ticket', 'registration', 'unknown']).default('unknown'),
  outcome: z.enum(SCAN_TELEMETRY_OUTCOMES),
  // nullish: un cliente viejo manda null y no puede tirar el lote entero.
  qrToken: z.string().trim().max(200).nullish(),
  offline: z.boolean().optional().default(false),
})

const reportScanTelemetrySchema = z.object({
  eventSlug: z.string().trim().min(1),
  deviceId: z.string().trim().min(1).max(120),
  attempts: z.array(scanTelemetryAttemptSchema).min(1).max(MAX_SCAN_TELEMETRY_BATCH),
})

const MAX_PAPER_BATCH = 50

const paperBatchSchema = z.object({
  eventSlug: z.string().trim().min(1),
  listReference: z.string().trim().min(3).max(80),
  entries: z
    .array(
      z.object({
        ref: z.string().trim().min(3).max(24),
        markedAt: z
          .string()
          .trim()
          .min(1)
          .refine((value) => Number.isFinite(Date.parse(value)), {
            message: 'Hora de la planilla inválida.',
          })
          .optional(),
        // Marcada sin hora (sólo la X): el día de la planilla. La hora no se
        // inventa: el ingreso queda con la de la carga y la auditoría lo dice.
        markedDay: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        operator: z.string().trim().max(12).optional(),
        note: z.string().trim().max(200).optional(),
      })
      .refine((entry) => Boolean(entry.markedAt) !== Boolean(entry.markedDay), {
        message: 'Cada fila lleva la hora de la planilla o, si no se anotó, sólo el día.',
      }),
    )
    .min(1)
    .max(MAX_PAPER_BATCH),
})

const scanTrailSchema = z.object({
  eventSlug: z.string().trim().min(1),
  qrToken: z.string().trim().min(1).max(200),
})

const reportIncidentSchema = z.object({
  eventSlug: z.string().trim().min(1),
  kind: z.enum(INCIDENT_KINDS),
  note: z.string().trim().max(300).optional(),
  qrToken: z.string().trim().min(1).max(200).optional(),
})

const pulseRequestSchema = z
  .object({ note: z.string().trim().max(200).optional() })
  .strict()

const resolveIncidentSchema = z.object({
  resolutionNote: z.string().trim().max(300).optional(),
})

// "¿Está todo OK?" del equipo de puerta. El id lo genera el teléfono: un
// reintento no duplica la respuesta. Quién contestó sale de la sesión.
const staffPulseSchema = z
  .object({
    id: z.string().uuid(),
    eventSlug: z.string().trim().min(1).max(200),
    ok: z.boolean(),
    note: z.string().trim().max(500).optional(),
    topics: z.array(z.enum(PULSE_TOPICS)).max(6).optional(),
    pendingOffline: z.number().int().min(0).max(100_000).optional(),
    online: z.boolean().optional(),
    release: z.string().trim().max(60).optional(),
    deviceId: z.string().trim().max(120).optional(),
    answeredAt: z.string().trim().max(40).optional(),
    // Hora del teléfono al mandar: con `answeredAt` da cuánto esperó en la
    // cola, sin depender de que el reloj del teléfono esté en hora.
    sentAt: z.string().trim().max(40).optional(),
    // Telemetría que manda el teléfono solo: errores de la app desde la
    // respuesta anterior y el pedido de chequeo al que contesta.
    clientErrors: z.number().int().min(0).max(100_000).optional(),
    requestId: z.string().uuid().optional(),
  })
  .strict()
  .refine((body) => body.ok || (body.note ?? '').trim().length >= 3, {
    message: 'Contá qué pasa para que la organización pueda resolverlo.',
    path: ['note'],
  })

export function createTicketRoutes({
  getPrisma,
  getSupabaseAdmin,
  repository,
  incidentRepository,
  athleteRepository,
  staffPulseRepository,
  platformSettingsRepository,
  notificationRepository = null,
  eventCredentialRepository = null,
  env = process.env,
  brevo,
  ticketSigningKeys = null,
}) {
  const router = Router()
  const repo = () => repository ?? createSupabaseTicketRepository(getSupabaseAdmin?.())
  const signingKeys = () => ticketSigningKeys ?? getTicketSigningKeys()
  /**
   * QR firmado (PT1) -> qr_token de su entrada, o error. Verifica antes de
   * tocar la base y nunca cae al camino del QR viejo con una firma inválida.
   * Desde el qr_token sigue todo igual: mismo lock, mismo ingreso único.
   */
  const signedTickets = () =>
    createSignedTicketResolver({
      keys: signingKeys(),
      loadTicket: async (ticketId) => {
        const repository = repo()
        if (typeof repository.findTicketForSignedCredential !== 'function') return null
        return repository.findTicketForSignedCredential(ticketId)
      },
    })
  const athleteRepo = () =>
    athleteRepository ?? createSupabaseAthleteRepository(getSupabaseAdmin?.())
  const incidentRepo = () =>
    incidentRepository ?? createCheckinIncidentRepository(getSupabaseAdmin?.())
  const pulseRepo = () =>
    staffPulseRepository ?? createStaffPulseRepository(getSupabaseAdmin?.())
  const platformSettingsRepo = () => {
    // Mismo criterio que athletes.js/payments.js: los dobles de test no
    // conocen la tabla de interruptores, así que en test quedan abiertos por
    // defecto. En runtime real no hay bypass.
    if (!platformSettingsRepository && (env.NODE_ENV ?? process.env.NODE_ENV) === 'test') {
      // Vacío = abierto: los asserts sólo cortan con `false` explícito.
      return { get: async () => ({}) }
    }
    return (
      platformSettingsRepository ?? createSupabasePlatformSettingsRepository(getSupabaseAdmin?.())
    )
  }
  const prisma = getPrisma()
  const guard = requirePermission('admin.checkin.execute', { prisma })
  // La misma operación, abierta a una cuenta por evento (coordinador). Cada
  // handler vuelve a filtrar el evento: sin eso el candado de `requireAuth`
  // le cerraba el escaneo al coordinador.
  const doorGuard = requirePermission('admin.checkin.execute', { prisma }, { eventScoped: true })
  const stationGuard = requirePermission('admin.checkin.execute', { prisma, allowSecurityStation: true })
  // El informe de errores de escaneo es lectura de auditoría, no operación de
  // puerta: `admin.audit.read` deja afuera al preset seguridad_plu_arg
  // (sólo admin.events.read + admin.checkin.execute) a propósito -- quien
  // escanea en el puesto no necesita ver el panel de detección del evento.
  // Nota: `assertEventSlugScope` (más abajo) reusa `hasEventScopeAccess`, que
  // hoy exige `admin.checkin.execute` para CUALQUIER cuenta con eventId/
  // eventSlug asignado -- una cuenta acotada a un evento necesita ambos
  // permisos para leer este informe. Ninguna cuenta acotada tiene hoy
  // `admin.audit.read` (ver permissions.js), así que en la práctica esto es
  // "admin global"; se documenta para no sorprender el día que exista una.
  const scanAuditGuard = requirePermission('admin.audit.read', { prisma })
  const scanReportGuard = requirePermission(['admin.audit.read', 'admin.checkin.audit'], { prisma }, {
    mode: 'any',
    eventScoped: true,
    scopedPermissions: ['admin.checkin.audit'],
  })
  // El pulso lo contesta todo el que opera la puerta: el puesto
  // (seguridad_plu_arg), el Administrador de Seguridad (por evento) y un
  // Administrador. El handler vuelve a filtrar el evento.
  const pulseGuard = requirePermission(
    'admin.checkin.execute',
    { prisma, allowSecurityStation: true },
    { eventScoped: true },
  )
  const financeReadGuard = requirePermission('admin.payments.read', { prisma })
  // Corregir el mail o dar de baja desde el panel sigue siendo de Finanzas.
  // Antes de actuar se verifica que la orden sea de un evento asignado
  // (`assertTicketOrderInScope`).
  const scopedFinanceWriteGuard = requirePermission(
    'admin.payments.approve',
    { prisma },
    { eventScoped: true },
  )
  const ticketAccessOverrideGuard = requirePermission('admin.events.write', { prisma })
  // Habilitar una orden de entradas: Finanzas o el cuerpo de seguridad del
  // evento. No reemplaza `admin.payments.approve` en afiliaciones ni en caja.
  const ticketDoorFinanceGuard = requirePermission(
    ['admin.payments.approve', 'admin.tickets.enable'],
    { prisma },
    { mode: 'any', eventScoped: true },
  )
  // Venta en puerta (12/12): la carga cualquiera que opere la puerta del
  // evento -- el puesto compartido (`seguridad_plu_arg`, que sólo conserva
  // `admin.checkin.execute`), el Administrador de Seguridad -- además de
  // Finanzas. El evento lo controla `assertDoorSaleEvent` en cada handler.
  const doorSaleGuard = requirePermission(
    ['admin.payments.approve', 'admin.tickets.enable', 'admin.checkin.execute'],
    { prisma, allowSecurityStation: true },
    { mode: 'any', eventScoped: true },
  )
  const ticketDoorProofGuard = requirePermission(
    ['admin.payments.read', 'admin.tickets.enable'],
    { prisma },
    { mode: 'any', eventScoped: true },
  )
  // Vigencia que queda en la credencial: quien edita el evento, o el
  // coordinador (excepción + equipo). El puesto de puerta no llega.
  const lastingWindowGuard = requirePermission(
    ['admin.events.write', 'admin.checkin.override'],
    { prisma },
    { mode: 'any', eventScoped: true },
  )
  // "Vendidas" del panel de evento: la lista pide `admin.checkin.execute` (operar la
  // puerta), que un organizador no tiene; para él alcanza con poder ver cobros.
  // Vendidas: la puerta (check-in) o quien ve cobros del evento. `scopedPermissions`
  // reemplazaba el permiso y le cerraba la lista al coordinador, que no cobra.
  const scopedTicketsViewGuard = requirePermission(
    ['admin.checkin.execute', 'admin.payments.read'],
    { prisma },
    { mode: 'any', eventScoped: true },
  )
  const actor = (req) => `${req.auth.user.id}:${req.auth.user.email}`
  const scanActor = (req) => {
    const { name, email } = req.auth.user
    return name && email && name !== email ? `${name} · ${email}` : actor(req)
  }
  const mailer = brevo ?? createBrevoAdapter({ env })
  const appUrl = (resolveDeploymentAppUrl(env) || env.VITE_APP_URL || '').replace(/\/$/, '')

  // Espejo del dispatcher de athletes.js: sin Supabase queda en modo
  // degradado (envía sin log) en vez de romper el armado de la app.
  function mailDispatcher() {
    if (typeof notificationRepository?.beginEmail === 'function') {
      return createEmailDispatcher({ repository: notificationRepository, brevo: mailer, env })
    }
    let repositoryForMail = null
    try {
      const supabase = getSupabaseAdmin?.()
      if (supabase) repositoryForMail = createSupabaseNotificationRepository(supabase)
    } catch {
      repositoryForMail = null
    }
    return createEmailDispatcher({ repository: repositoryForMail, brevo: mailer, env })
  }

  async function sendBestEffort(type, input) {
    try {
      return await mailDispatcher().send(type, input)
    } catch (error) {
      logger.warn(`email.${type}_failed`, { err: error })
      return { status: 'failed', created: false, emailLog: error?.emailLog ?? null }
    }
  }
  /**
   * "Tu entrada ya está paga". Se manda una sola vez por acreditación: la clave
   * de idempotencia lleva el `updated_at` de la orden, así que reaprobar una
   * orden ya aprobada (la RPC devuelve `duplicate`) no reenvía nada.
   *
   * El link abre la entrada con una clave firmada (`?ref=&k=`). Sin esa clave,
   * `TicketOrderLookup` pide el mail del comprador como segundo factor.
   */
  /**
   * Sólo avisa cuando la orden estaba acreditada: una pendiente que se cierra
   * nunca tuvo un QR que funcionara, y el comprador no necesita otro mail.
   */
  /** Mail al comprador con el motivo del rechazo. Best effort: no frena la respuesta. */
  async function notifyTicketRejected(order, reason) {
    if (!order?.buyer_email) return
    const event = await athleteRepo()
      .findEventSummary(order.event_id)
      .catch(() => null)
    await sendBestEffort('payment_rejected', {
      to: order.buyer_email,
      toName: order.buyer_name,
      entityType: 'ticket_order',
      entityId: order.id,
      idempotencyKey: `email:payment-rejected:manual:${order.id}:${order.updated_at}`,
      params: {
        name: order.buyer_name,
        amount: order.amount,
        concept: displayPaymentConcept('tickets'),
        reason,
        retryUrl: event?.slug ? `${appUrl}${buildEventPagePath(event.slug)}` : appUrl,
      },
    }).catch((error) =>
      logger.warn('payment.manual_rejection_email_failed', { orderId: order.id, err: error }),
    )
  }

  async function notifyTicketCancelled(result, reason) {
    const order = result?.order
    if (!order || result?.duplicate || result?.previousStatus !== 'aprobado') return
    if (!order.buyer_email) return
    const event = await athleteRepo()
      .findEventSummary(order.event_id)
      .catch(() => null)
    await sendBestEffort('ticket_cancelled', {
      to: order.buyer_email,
      toName: order.buyer_name,
      entityType: 'ticket_order',
      entityId: order.id,
      idempotencyKey: `email:ticket-cancelled:${order.id}:${order.updated_at}`,
      params: {
        name: order.buyer_name,
        eventTitle: event?.title ?? 'PLU ARG',
        reference: order.reference,
        reason: reason || 'Cancelada por la organización.',
      },
    })
  }

  async function markPassRevealed(orderId) {
    const client = getSupabaseAdmin?.()
    if (!client || !orderId) return
    const result = await client
      .from('ticket_orders')
      .update({ pass_revealed_at: new Date().toISOString() })
      .eq('id', orderId)
      .is('pass_revealed_at', null)
    if (result?.error && !isMissingSchemaColumn(result.error)) {
      logger.warn('ticket.pass_reveal_mark_failed', { err: result.error, orderId })
    }
  }

  /**
   * Reemisiones de la compra, para firmar o verificar el enlace del mail. Un
   * repositorio sin la lectura (pruebas, base vieja) no tuvo reemisiones.
   */
  async function orderOpenKeyGeneration(orderId) {
    if (!orderId || typeof repo().orderCredentialGenerations !== 'function') return 0
    const generations = await repo().orderCredentialGenerations([orderId])
    return generations.get(orderId) ?? 0
  }

  const PROOF_ALERT_TIMEOUT_MS = 4000

  // Aviso a los Administradores de Seguridad del evento (doorProofAlert). Nunca
  // tira: la foto ya quedó registrada y eso es lo que importa al comprador.
  async function alertSecurityOfProof(orderId) {
    if (typeof repo().findOrderForProofAlert !== 'function') return
    let timer
    try {
      await Promise.race([
        (async () => {
          const order = await repo().findOrderForProofAlert(orderId)
          await sendDoorProofAlert({ prisma: getPrisma(), send: sendBestEffort, appUrl }, order)
        })(),
        new Promise((resolve) => {
          timer = setTimeout(resolve, PROOF_ALERT_TIMEOUT_MS)
        }),
      ])
    } catch (error) {
      logger.warn('ticket.proof_alert_failed', { orderId, err: error })
    } finally {
      clearTimeout(timer)
    }
  }

  async function sendTicketConfirmation(result, { resend = false, now = new Date() } = {}) {
    const order = result?.order
    if (!order || (!resend && result?.duplicate)) return null
    if (order.status !== 'aprobado' || !order.buyer_email) return null

    const preset = result?.event ?? order.event ?? null
    // El mail sale con el evento que ya trajo la orden. La lectura extra sólo
    // aporta la anticipación del QR. Si Supabase no está (tests) el cliente
    // tira al construirse, antes del `.catch` de la promesa, y el reenvío
    // devolvía 503 aunque la compra ya estuviera demostrada.
    let summary = null
    if (order.event_id) {
      try {
        summary = await athleteRepo().findEventSummary(order.event_id)
      } catch {
        summary = null
      }
    }
    const event = {
      ...(summary ?? {}),
      ...(preset ?? {}),
      ticket_reveal_lead_minutes:
        preset?.ticket_reveal_lead_minutes ??
        preset?.ticketRevealLeadMinutes ??
        summary?.ticket_reveal_lead_minutes ??
        null,
    }

    const delivery = await buildTicketConfirmationDelivery({
      order,
      tickets: Array.isArray(result.tickets) ? result.tickets : [],
      event,
      appUrl,
      resend,
      now,
      openKey: signTicketOpenKey(order.reference, {
        generation: await orderOpenKeyGeneration(order.id).catch((error) => {
          // Sin la cuenta, el enlace sale como si no hubiera reemisiones: si
          // las hubo, no abre (pide el mail), nunca abre de más.
          logger.warn('ticket.open_key_generation_failed', { err: error, orderId: order.id })
          return 0
        }),
      }),
    })
    if (!delivery) return null
    const sent = await sendBestEffort('ticket_confirmation', delivery)
    if (delivery.revealComplete && ticketRevealMailSettled(sent)) {
      await markPassRevealed(order.id)
    }
    return sent
  }

  function confirmationMailStatus(result) {
    if (!result) return 'skipped'
    // Un envío que tiró error también llega con `created: false` (el catch de
    // sendBestEffort). Eso no es "ya lo mandamos hoy".
    if (result.status === 'failed') return 'failed'
    if (result.created === false) return 'already'
    if (result.status === 'sent' || result.status === 'skipped') return result.status
    if (result.status === 'suppressed') return 'skipped'
    return 'failed'
  }

  function parseOrderId(req) {
    const parsed = z.string().uuid().safeParse(req.params.orderId)
    if (!parsed.success) throw new HttpError(400, 'Orden invalida.')
    return parsed.data
  }

  /**
   * Perfil de cobro del evento (overrides + banco). Sin Supabase (tests locales
   * con repo mock) se hereda la plataforma: mismo comportamiento que antes de
   * Fase A.
   */
  async function loadEventPaymentProfile(eventSlug) {
    if (!getSupabaseAdmin?.()) return null
    return athleteRepo().findEventPricing(eventSlug)
  }

  /**
   * Los tipos de entrada del carrito tienen que aceptar el canal elegido. Se
   * consulta sólo cuando el repositorio sabe responder: los dobles de test no
   * conocen la tabla y el resto del circuito ya los cubre.
   */
  async function assertTicketTypesAcceptChannel(attendees, channel, eventOverrides) {
    const ids = (attendees ?? []).map((attendee) => attendee?.ticketTypeId).filter(Boolean)
    if (ids.length === 0) return
    const rows = (await repo().findTicketTypePaymentChannels?.(ids)) ?? []
    for (const row of rows) {
      if (row?.payment_channels == null) continue
      const open = resolveTicketTypeChannels({
        eventOverrides,
        typeChannels: row.payment_channels,
      })
      if (!open.includes(channel)) {
        throw new HttpError(409, `La entrada "${row.name}" no se puede pagar con el medio elegido.`)
      }
    }
  }

  const verifiedTicketEventId = (result) => result?.ticket?.event_id ?? result?.event_id

  const ticketAccessOverrideSchema = z
    .object({
      enabled: z.boolean(),
      validFrom: z.string().datetime().nullable().optional(),
      validUntil: z.string().datetime().nullable().optional(),
      // «Habilitar para hoy» de la puerta: por qué se dejó pasar. Va al actor
      // de la auditoría (la función lo guarda en actor_id, cortado a 200).
      reason: z.string().trim().min(3).max(120).optional(),
    })
    .superRefine((value, context) => {
      if (!value.enabled) return
      if (!value.validFrom || !value.validUntil || value.validUntil <= value.validFrom) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'La vigencia individual es inválida.',
        })
      }
    })

  // El alcance vive en la cuenta, no en el nombre del rol. Cualquier usuario
  // con eventId/eventSlug asignado queda limitado a ese evento; los roles
  // globales con admin.checkin.execute pueden operar cualquier evento.
  function assertEventScope(req, targetEventId) {
    // Cuenta por evento (organizador): manda la lista de eventos asignados, no el
    // `eventId` único de las cuentas de puerta.
    if (req.eventScope) return assertEventAccess(req, { eventId: targetEventId })
    if (hasEventScopeAccess(req.auth.user, { eventId: targetEventId })) return
    // Con código: en la puerta esto es "la entrada es de otro evento", no una
    // sesión vencida. Sin él el puesto mandaba a volver a iniciar sesión.
    throw new HttpError(403, 'Esta cuenta no tiene acceso a este evento.', {
      code: 'event_scope',
    })
  }

  function assertEventSlugScope(req, targetEventSlug) {
    if (req.eventScope) return assertEventAccess(req, { slug: targetEventSlug })
    if (hasEventScopeAccess(req.auth.user, { eventSlug: targetEventSlug })) return
    throw new HttpError(403, 'Esta cuenta no tiene acceso a este evento.', { code: 'event_scope' })
  }

  /**
   * Evento de una venta en puerta. La cuenta por evento usa sus grants; la
   * que tiene un evento asignado (el puesto) sólo vende en ese; el puesto sin
   * evento no vende en ninguno. Una cuenta global (Finanzas, Administración)
   * pasa, aunque no tenga `admin.checkin.execute`: `hasEventScopeAccess` lo
   * exige y le cortaba la venta de mostrador que ya hacía.
   */
  function assertDoorSaleEvent(req, targetEventSlug) {
    if (req.eventScope) return assertEventAccess(req, { slug: targetEventSlug })
    const user = req.auth.user
    if (user.eventId || user.eventSlug) return assertEventSlugScope(req, targetEventSlug)
    if (user.role === 'seguridad_plu_arg') {
      throw new HttpError(403, 'Esta cuenta no tiene un evento asignado.', { code: 'event_scope' })
    }
  }

  const scannerEventSlugSchema = z.string().trim().min(1).max(200).optional()

  async function assertScannerEvent(req, targetEventId, targetEventSlug) {
    assertEventScope(req, targetEventId)
    const expected = scannerEventSlugSchema.safeParse(req.body?.eventSlug)
    if (!expected.success) throw new HttpError(400, 'El evento del puesto no es válido.')
    if (!expected.data) return
    const sameEvent = targetEventSlug
      ? targetEventSlug === expected.data
      : Boolean(targetEventId) && (await repo().resolveEventIdBySlug(expected.data)) === targetEventId
    if (!sameEvent) {
      throw new HttpError(403, 'Esta credencial es de otro evento.', { code: 'event_scope' })
    }
  }

  /**
   * 12/12 (20280130): en la puerta general el ENTRENADOR entra con el
   * Espectador de su juego, así que su "ya ingresó" está en esa credencial.
   * Sólo se consulta ante un conflicto.
   */
  async function gateEntryTarget(target, zoneScope) {
    if (zoneScope !== 'gate_tickets' || !target?.ticketId) return target
    const sibling = await bundleGateSibling(getSupabaseAdmin?.(), target.ticketId)
    return sibling ? { ...target, ticketId: sibling.ticketId, scanTicketId: target.ticketId } : target
  }

  /** Suma al conflicto PLU06 cuándo, dónde y si fue esta misma cuenta. */
  async function attachExistingCheckIn(error, req, target, zoneScope = null) {
    if (error?.details?.code !== 'PLU06') return
    const device = req.validatedBody?.deviceId ?? null
    const checkIn = await describeExistingCheckIn(getSupabaseAdmin?.(), {
      ...(await gateEntryTarget(target, zoneScope)),
      userId: req.auth?.user?.id ?? null,
      // La cola del puesto manda su dispositivo; el panel, no (queda null).
      deviceId: device ? `station:${device}` : null,
    })
    if (checkIn) error.details = { ...error.details, checkIn }
  }

  /**
   * Motor de acreditación (fase 03, docs/ACCREDITATION_ENGINE.md). Con clave
   * de idempotencia y el motor encendido, el ingreso pasa por staff_accredit:
   * una transacción que guarda la clave junto con el ingreso, así un reintento
   * devuelve el mismo ingreso y nunca un segundo. Devuelve null cuando no
   * aplica (cliente sin clave, ACCREDITATION_ENGINE=off o un repositorio sin
   * motor): el caller sigue por la RPC de siempre. Un veredicto que no es ACCEPTED sale como el HttpError
   * que la puerta ya entiende (mismos status y códigos), con el veredicto
   * canónico en `details.accreditation`.
   */
  async function accreditWithEngine(req, idempotencyKey, input) {
    const ticketRepository = repo()
    if (!idempotencyKey || !accreditationEngineEnabled() || typeof ticketRepository.accredit !== 'function') {
      return null
    }
    const verdict = await ticketRepository.accredit({
      actorId: String(req.auth.user.id),
      actorLabel: actor(req),
      idempotencyKey,
      ...input,
    })
    // Encendido sin la migración aplicada: la función no existe y no se
    // ejecutó nada. Mejor el camino previo que dejar la puerta en 503.
    if (isEngineMissing(verdict)) {
      logger.warn('accreditation.engine_missing', { technicalCode: verdict.technicalCode })
      return null
    }
    if (verdict.outcome !== ACCREDITATION_OUTCOMES.ACCEPTED) throw verdictToHttpError(verdict)
    return verdict
  }

  /**
   * Cuerpo de la respuesta para un ingreso por el motor: el resultado completo
   * de la RPC en el primer intento; en un replay (no se guarda el titular), la
   * fila ya leída antes del ingreso y el ingreso guardado.
   */
  function engineCheckInBody(verdict, fallback) {
    const body = verdict.replayed || !verdict.result
      ? {
          ...fallback,
          checkIn: verdict.checkIn
            ? {
                id: verdict.checkIn.id,
                scanned_at: verdict.checkIn.scannedAt,
                gate: verdict.checkIn.gate,
                access_window_key: verdict.checkIn.accessWindowKey,
              }
            : null,
        }
      : verdict.result
    return { ...body, accreditation: publicVerdict(verdict) }
  }

  /**
   * Un veredicto técnico (reintentable) o un conflicto de clave no dicen nada
   * de la credencial: no van a la telemetría de intentos.
   */
  function isEngineNonVerdict(error) {
    const accreditation = error?.details?.accreditation
    return Boolean(
      accreditation &&
        (accreditation.retryable || accreditation.outcome === ACCREDITATION_OUTCOMES.IDEMPOTENCY_CONFLICT),
    )
  }

  /**
   * Una lectura por pedido: el limiter de "Mis entradas" cuenta por esta misma
   * cuenta (ticketAccountOrClientKey) y el handler la vuelve a pedir sin otra
   * consulta.
   */
  function ticketAccountFromRequest(req) {
    req.ticketAccountLookup ??= resolveTicketAccount({
      req,
      prisma,
      supabase: getSupabaseAdmin?.() ?? null,
    })
    return req.ticketAccountLookup
  }

  /**
   * Arranca la lectura de la cuenta antes del limiter. El `catch` vacío solo
   * evita el aviso de promesa sin manejar si el limiter corta antes: el
   * handler sigue recibiendo el error al esperar la misma promesa.
   */
  function startTicketAccountLookup(req, _res, next) {
    ticketAccountFromRequest(req).catch(() => {})
    next()
  }

  const ticketMineLimiterChain = [startTicketAccountLookup, ticketMineLimiter]

  async function rememberBuyerAccount(orderId, account) {
    if (!orderId || !account?.id) return
    const repository = repo()
    if (typeof repository.attachBuyerAccount !== 'function') return
    try {
      await repository.attachBuyerAccount(orderId, account)
    } catch (error) {
      if (isMissingSchemaColumn(error)) return
      logger.warn('ticket.buyer_account_attach_failed', { orderId, err: error })
    }
  }

  router.post(
    '/orders',
    ticketPublicWriteLimiter,
    validateBody(createOrderSchema),
    async (req, res, next) => {
      try {
        const eventSlug = req.validatedBody.eventSlug
        // Agenda, interruptores y perfil del evento no se necesitan entre sí.
        const [registrationOpensAt, toggles, eventPricing] = await Promise.all([
          resolveScopedRegistrationOpensAt(env, getSupabaseAdmin?.(), eventSlug),
          platformSettingsRepo().get(),
          loadEventPaymentProfile(eventSlug),
        ])
        await assertPaidCheckoutAvailable(env, new Date(), {
          registrationOpensAt,
          skipScheduleLookup: true,
          checkoutKind: 'ticket',
        })
        assertCheckoutEnabled(toggles)
        assertTicketCheckoutEnabled(toggles, env)
        // `manual` cubre los tres canales que se acreditan a mano:
        // transferencia, efectivo en el lugar y Wise. Cuál de ellos lo decide el
        // comprador y lo autoriza la matriz plataforma + override del evento.
        const ticketChannel =
          req.validatedBody.provider === 'manual'
            ? (req.validatedBody.manualPaymentChannel ?? 'bank_transfer')
            : 'mercado_pago'
        if (getSupabaseAdmin?.() && !eventPricing) {
          throw new HttpError(404, 'Evento no encontrado.')
        }
        // Mismo corte que `create_ticket_order`: sin el interruptor del evento
        // el público no compra. El mostrador (`POST /orders/manual`) no pasa
        // por acá.
        if (eventPublicTicketSalesEnabled(eventPricing) === false) {
          throw new HttpError(409, 'La venta de entradas esta deshabilitada para este evento.', {
            code: 'PLU03',
          })
        }
        assertEventPaymentChannelEnabled(toggles, 'ticket', ticketChannel, {
          eventOverrides: eventPricing?.payment_channel_overrides ?? null,
          unavailable: ticketChannelsClosedByDeadline(eventPricing?.starts_at ?? null),
        })
        // Módulo «Extras de entradas» apagado: no se venden extras aparte. Los
        // que un tipo trae incluidos no viajan en `addonIds` (el checkout los
        // saca), así que cualquier id acá es un extra comprado.
        if (
          eventPricing &&
          !isStoredEventModuleOn(eventPricing, 'ticketAddons') &&
          req.validatedBody.attendees.some((attendee) => attendee.addonIds?.length > 0)
        ) {
          throw new HttpError(409, 'Este evento no vende extras con las entradas.', {
            code: EVENT_MODULE_DISABLED,
          })
        }
        // Y contra el calendario: una transferencia vendida sobre la fecha no
        // llega a ser un QR antes de que abra la puerta.
        assertManualTicketDeadline(ticketChannel, eventPricing?.starts_at ?? null)
        // El canal del tipo y la cotización Wise leen cosas distintas. Si uno
        // falla, el otro no puede quedar como rechazo suelto.
        const channelCheck = assertTicketTypesAcceptChannel(
          req.validatedBody.attendees,
          ticketChannel,
          eventPricing?.payment_channel_overrides ?? null,
        ).then(
          () => ({ ok: true }),
          (error) => ({ error }),
        )
        const wiseQuote = (
          ticketChannel === 'wise_transfer'
            ? resolveTicketOrderWiseQuote(getSupabaseAdmin?.(), req.validatedBody, env, eventPricing)
            : Promise.resolve(null)
        ).then(
          (value) => ({ value }),
          (error) => ({ error }),
        )
        const [channelResult, wiseResult] = await Promise.all([channelCheck, wiseQuote])
        if (channelResult.error) throw channelResult.error
        if (wiseResult.error) throw wiseResult.error
        const ticketWiseQuote = wiseResult.value
        // `wisePriceFor` sigue siendo el que valida y el que aplica el override
        // de entorno; lo que cambió es de dónde sale el número que recibe. Con
        // precios cargados en el panel entra ya resuelto (`configuredUsd`) y la
        // conversión no se vuelve a usar.
        const ticketWisePrice =
          ticketChannel === 'wise_transfer'
            ? wisePriceFor(
                {
                  concept: 'ticket',
                  arsAmount: ticketWiseQuote?.arsTotal ?? null,
                  configuredUsd:
                    ticketWiseQuote?.source === 'configured' ? ticketWiseQuote.amount : null,
                },
                env,
              )
            : null
        const orderInput = {
          ...req.validatedBody,
          // Precio calculado por la API, nunca por el cliente: el monto
          // por asistente (`wisePriceFor`) se multiplica acá y viaja como
          // total ya cerrado, igual que el resto de las órdenes manuales.
          wiseAmount: ticketWisePrice ? ticketWisePrice.amount : null,
          wiseCurrency: ticketWisePrice?.currency ?? null,
        }
        // La clave pública no depende de que la orden se haya insertado.
        // Si la orden falla, igual se espera la clave para no dejar un rechazo suelto.
        const publicKey = resolveMercadoPagoPublicKeyForProfileId(
          getSupabaseAdmin?.(),
          eventPricing?.mercado_pago_profile_id,
          env,
        ).then(
          (value) => ({ value }),
          (error) => ({ error }),
        )
        // La sesión se lee en paralelo. Si no hay cookie, la orden queda
        // invitada y se recupera como hasta ahora.
        const accountPromise = ticketAccountFromRequest(req).catch((error) => {
          logger.warn('ticket.buyer_account_unresolved', { err: error })
          return null
        })
        let created
        try {
          created = await repo().createOrder(orderInput)
        } catch (error) {
          await Promise.all([publicKey, accountPromise])
          throw error
        }
        const [keyResult, account] = await Promise.all([publicKey, accountPromise])
        if (keyResult.error) throw keyResult.error
        const mercadoPagoPublicKey = keyResult.value
        await rememberBuyerAccount(created?.order?.id ?? null, account)
        res.status(201).json({
          ...created,
          // La orden recién creada no está paga: el QR y el código de puerta
          // salen por el pase (`/orders/:id/pass`), que respeta el revelado.
          // También vale para el reintento idempotente, que devuelve la misma
          // orden en cualquier momento.
          tickets: (created?.tickets ?? []).map(({ qr_token: _qr, gate_code: _gate, ...ticket }) => ticket),
          mercadoPagoPublicKey,
          mercadoPagoProfileId: eventPricing?.mercado_pago_profile_id ?? null,
        })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Comprobante desde el link del mail (12/12). El token del checkout vive
   * sólo en la pestaña de la compra: quien la cerraba no tenía por dónde
   * mandar la foto y la transferencia vencía. El link firmado del mail
   * (`ref` + `k`, ticketOpenLink.js) hace de credencial, igual que para ver
   * la compra en `/orders/lookup`. El id de la orden no sale del servidor.
   */
  async function requireBuyerLinkOrder({ reference, openKey }) {
    const found = await repo().findOrderByReference(reference)
    const generation = found ? await orderOpenKeyGeneration(found.order?.id) : 0
    if (!found?.order?.id || !ticketOpenKeyMatches(reference, openKey, { generation })) {
      throw new HttpError(404, 'No encontramos una compra con esos datos.')
    }
    const { order } = found
    if (!['creado', 'pendiente'].includes(order.status)) {
      throw new HttpError(409, 'Esta compra ya no espera comprobante.')
    }
    if (!BUYER_LINK_PROOF_CHANNELS.has(order.manual_payment_channel)) {
      throw new HttpError(409, 'Esta compra no se paga con transferencia.')
    }
    if (order.payment_proof_uploaded_at) {
      throw new HttpError(409, 'Ya recibimos el comprobante de esta compra.')
    }
    return order
  }

  router.post(
    '/buyer-link/proof-upload',
    ticketPublicWriteLimiter,
    validateBody(
      buyerLinkSchema.extend({
        fileName: z.string().trim().min(1).max(120),
        contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
        size: z
          .number()
          .int()
          .positive()
          .max(2 * 1024 * 1024),
      }),
    ),
    async (req, res, next) => {
      try {
        const order = await requireBuyerLinkOrder(req.validatedBody)
        const upload = await repo().createStaffProofUpload(order.id, req.validatedBody.fileName)
        res.json({ proofUpload: upload })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/buyer-link/proof',
    ticketPublicWriteLimiter,
    validateBody(
      buyerLinkSchema.extend({
        proofPath: z
          .string()
          .trim()
          .min(3)
          .max(300)
          .refine(isSafeStorageObjectPath, 'Ruta de comprobante inválida.'),
      }),
    ),
    async (req, res, next) => {
      try {
        const order = await requireBuyerLinkOrder(req.validatedBody)
        // La carpeta es la de ESTA orden: el link no sube a la de otra.
        if (!req.validatedBody.proofPath.startsWith(`${order.id}/`)) {
          throw new HttpError(400, 'Ruta de comprobante inválida.')
        }
        await repo().registerStaffProof(order.id, req.validatedBody.proofPath)
        const found = await repo().findOrderByReference(req.validatedBody.reference)
        logger.info('tickets.buyer_link_proof', { orderId: order.id })
        res.json(serializeBuyerOrder(found))
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/orders/:orderId/proof-upload',
    ticketPublicWriteLimiter,
    validateBody(
      accessSchema.extend({
        fileName: z.string().trim().min(1).max(120),
        contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
        size: z
          .number()
          .int()
          .positive()
          .max(2 * 1024 * 1024),
      }),
    ),
    async (req, res, next) => {
      try {
        res.json(
          await repo().createProofUpload(
            parseOrderId(req),
            req.validatedBody.accessToken,
            req.validatedBody.fileName,
          ),
        )
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/orders/:orderId/proof',
    ticketPublicWriteLimiter,
    validateBody(
      accessSchema.extend({
        proofPath: z
          .string()
          .trim()
          .min(3)
          .max(300)
          .refine(isSafeStorageObjectPath, 'Ruta de comprobante inválida.'),
      }),
    ),
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        const registered = await repo().registerProof(
          orderId,
          req.validatedBody.accessToken,
          req.validatedBody.proofPath,
        )
        // Antes de responder: en Vercel la función se congela al salir la
        // respuesta y el mail no saldría. Con tope, para no hacer esperar al
        // comprador si el proveedor de mail tarda.
        await alertSecurityOfProof(orderId)
        res.json(registered)
      } catch (error) {
        next(error)
      }
    },
  )
  router.get('/verify/:qrToken', publicReadLimiter, async (req, res, next) => {
    try {
      res.json({ ticket: publicVerifiedTicket(await repo().verify(req.params.qrToken)) })
    } catch (error) {
      next(error)
    }
  })
  /**
   * Misma forma para el link del mail y para la pestaña que acaba de pagar.
   * Sin acreditar, no viaja el QR: una entrada pendiente no abre la puerta.
   * Snake_case a propósito: `toCamelTicket` espera este shape.
   */
  function serializeBuyerOrder(found, now = new Date()) {
    const paid = found.order.status === 'aprobado'
    const revealPolicy = resolveTicketRevealPolicy(found.order.event)
    return {
      order: {
        reference: found.order.reference,
        status: found.order.status,
        amount: Number.isFinite(Number(found.order.amount)) ? Number(found.order.amount) : null,
        currency: found.order.currency ?? null,
        // Medio de pago y fecha de la foto: la compra sin pagar muestra el
        // código para la puerta (ticketDoorCode). La ruta del archivo, nunca.
        manualPaymentChannel: found.order.manual_payment_channel ?? null,
        paymentProofUploadedAt: found.order.payment_proof_uploaded_at ?? null,
        eventTitle: found.order.event?.title ?? null,
        eventSlug: found.order.event?.slug ?? null,
        eventStartsAt: found.order.event?.starts_at ?? null,
        eventVenue: found.order.event?.venue ?? null,
        ticketRevealLeadMinutes: revealPolicy.leadMinutes,
      },
      tickets: paid
        ? (found.tickets ?? []).map((ticket) => presentTicket(ticket, true, revealPolicy, now))
        : [],
    }
  }

  /**
   * Entradas de la cuenta. La cookie decide quién mira: el comprador ve la
   * orden completa y el asistente sólo la fila de su documento. Sin sesión
   * no hay listado — el invitado sigue por `/orders/lookup`.
   */
  router.get('/mine', ...ticketMineLimiterChain, async (req, res, next) => {
    try {
      const account = await ticketAccountFromRequest(req)
      if (!account?.id) throw new HttpError(401, 'No autenticado.')
      const repository = repo()
      if (typeof repository.listTicketsForAccount !== 'function') {
        throw new HttpError(503, 'No se pudieron leer las entradas de la cuenta.')
      }
      const found = await repository.listTicketsForAccount(account)
      res.json(serializeAccountTickets(found))
    } catch (error) {
      next(error)
    }
  })

  const claimRequestSchema = z.object({ email: z.string().trim().email().max(254) })
  const claimConfirmSchema = z.object({ token: z.string().trim().min(10).max(2000) })

  /**
   * "Compré con otro mail": la cuenta pide traer las compras sin dueño de ese
   * mail. El enlace sale a ESE mail (prueba que lo controla) y sólo funciona
   * con esta cuenta (ticketClaimLink.js). La respuesta es la misma haya o no
   * compras, y sale antes de buscar. Un mail por cuenta, dirección y hora.
   */
  router.post(
    '/mine/claim-requests',
    ticketOrderLookupLimiter,
    validateBody(claimRequestSchema),
    async (req, res, next) => {
      try {
        const account = await ticketAccountFromRequest(req)
        if (!account?.id) throw new HttpError(401, 'No autenticado.')
        const email = req.validatedBody.email.toLowerCase()
        // Igual que el reenvío por mail: se trabaja antes de responder, con
        // un piso de tiempo que no deja ver si ese mail tiene compras.
        await withUniformLatency(async () => {
          const repository = repo()
          if (typeof repository.listClaimableOrdersByEmail !== 'function') return
          const orders = await repository.listClaimableOrdersByEmail(email)
          if (!orders.length) return
          const token = signTicketClaimToken({ kind: account.kind, id: account.id, email })
          if (!token) {
            logger.warn('ticket.claim_unsigned', { reason: 'missing_secret' })
            return
          }
          const hour = new Date().toISOString().slice(0, 13)
          await sendBestEffort('ticket_claim', {
            to: email,
            entityType: 'ticket_order',
            entityId: orders[0].id,
            idempotencyKey: `email:ticket-claim:${account.kind}:${account.id}:${email}:${hour}`,
            params: {
              claimUrl: `${appUrl}/mi-cuenta?section=entradas&claim=${encodeURIComponent(token)}`,
              accountLabel: maskAccountEmail(account.email) || 'tu cuenta de PLU',
              orderCount: orders.length,
            },
          })
        }, 'ticket.claim_request_failed')
        res.status(202).json({ status: 'queued' })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/mine/claim',
    ...ticketMineLimiterChain,
    validateBody(claimConfirmSchema),
    async (req, res, next) => {
      try {
        const account = await ticketAccountFromRequest(req)
        if (!account?.id) throw new HttpError(401, 'No autenticado.')
        const claim = readTicketClaimToken(req.validatedBody.token)
        if (claim.status === 'expired') {
          throw new HttpError(410, 'El enlace venció. Pedí uno nuevo desde Mis entradas.')
        }
        if (claim.status !== 'ok') throw new HttpError(400, 'El enlace no es válido.')
        if (claim.kind !== account.kind || claim.id !== String(account.id)) {
          throw new HttpError(
            403,
            'Este enlace es de otra cuenta. Iniciá sesión con la cuenta que lo pidió.',
          )
        }
        const repository = repo()
        if (typeof repository.claimOrdersByEmail !== 'function') {
          throw new HttpError(503, 'No se pudieron pasar las compras a la cuenta.')
        }
        const claimed = await repository.claimOrdersByEmail(account, claim.email)
        logger.info('ticket.orders_claimed', {
          accountKind: account.kind,
          accountId: account.id,
          orders: claimed.map((order) => order.id),
        })
        res.json({ claimed: claimed.length })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Qué wallets están configuradas. Sin emisor real el botón no aparece: un
   * pase que aparenta estar integrado y no abre nada es peor que no tenerlo.
   */
  router.get('/wallet/config', publicReadLimiter, (req, res) => {
    res.json({ google: Boolean(readGoogleWalletConfig(env)) })
  })

  /**
   * "Agregar a Google Wallet" de una entrada de la cuenta. Misma regla que el
   * listado: solo el comprador y solo con el QR vivo (`presentTicket`). El
   * asistente tiene el QR bloqueado y no se lo lleva por acá.
   */
  router.get('/mine/:ticketId/wallet/google', ...ticketMineLimiterChain, async (req, res, next) => {
    try {
      const config = readGoogleWalletConfig(env)
      if (!config) throw new HttpError(404, 'Google Wallet no está disponible.', { code: 'wallet_unavailable' })
      const ticketId = z.string().uuid().safeParse(req.params.ticketId)
      if (!ticketId.success) throw new HttpError(400, 'Entrada invalida.')
      const account = await ticketAccountFromRequest(req)
      if (!account?.id) throw new HttpError(401, 'No autenticado.')
      const repository = repo()
      if (typeof repository.listTicketsForAccount !== 'function') {
        throw new HttpError(503, 'No se pudieron leer las entradas de la cuenta.')
      }
      const { orders } = serializeAccountTickets(await repository.listTicketsForAccount(account))
      const match = orders
        .flatMap((entry) => entry.tickets.map((ticket) => ({ order: entry.order, ticket })))
        .find((entry) => entry.ticket.id === ticketId.data)
      const code = match?.ticket.signed_credential ?? match?.ticket.qr_token
      if (!match || !code) {
        throw new HttpError(404, 'La entrada todavía no tiene un QR para agregar.', { code: 'wallet_not_ready' })
      }
      res.json({
        url: buildGoogleWalletSaveUrl(config, {
          ticket: match.ticket,
          order: match.order,
          qrText: ticketWalletQrText(code, match.order.eventSlug),
          appUrl,
        }),
      })
    } catch (error) {
      next(error)
    }
  })

  /** Mismo texto que el QR de la pantalla y del PDF (`buildCredentialUrl`). */
  function ticketWalletQrText(code, eventSlug) {
    if (looksLikeSignedTicketCredential(code)) return normalizeSignedCredentialText(code)
    const url = new URL(appUrl || 'https://www.powerliftingunited.ar')
    url.searchParams.set('credencial', code)
    if (eventSlug) url.searchParams.set('evento', eventSlug)
    url.searchParams.set('tipo', 'ticket')
    return url.toString()
  }

  /**
   * Recuperar una compra sin sesión. El mail trae `?ref=&k=` y abre directo.
   * Sin esa clave, la persona tipea el mail como segundo factor.
   */
  const changeTicketDaySchema = z.object({ eventDayId: z.string().uuid() })

  /**
   * El comprador elige o mueve el día de su pase de 1 día, hasta 7 días antes.
   * Misma credencial, mismo precio. La regla manda en SQL; acá sólo se
   * identifica a la cuenta.
   */
  router.post(
    '/mine/:ticketId/day',
    ...ticketMineLimiterChain,
    validateBody(changeTicketDaySchema),
    async (req, res, next) => {
      try {
        const ticketId = z.string().uuid().safeParse(req.params.ticketId)
        if (!ticketId.success) throw new HttpError(400, 'Entrada invalida.')
        const account = await ticketAccountFromRequest(req)
        if (!account?.id) throw new HttpError(401, 'No autenticado.')
        const repository = repo()
        if (typeof repository.changeTicketDay !== 'function') {
          throw new HttpError(503, 'No se pudo cambiar el día de la entrada.')
        }
        const result = await repository.changeTicketDay(
          account,
          ticketId.data,
          req.validatedBody.eventDayId,
          TICKET_DAY_CHANGE_LEAD_DAYS,
        )
        res.json(result)
      } catch (error) {
        next(error)
      }
    },
  )

  router.get('/orders/lookup', ticketOrderLookupBucket, async (req, res, next) => {
    try {
      const referenceResult = z.string().trim().min(1).max(60).safeParse(req.query.reference)
      if (!referenceResult.success) {
        throw new HttpError(400, 'Referencia o mail invalidos.')
      }
      const reference = referenceResult.data
      const openKey = typeof req.query.k === 'string' ? req.query.k.trim() : ''
      let found = null
      if (openKey) {
        found = await repo().findOrderByReference(reference)
        // La firma lleva las reemisiones de la compra: el enlace de un mail
        // anterior a una reemisión ya no abre el QR nuevo.
        const generation = found ? await orderOpenKeyGeneration(found.order?.id) : 0
        if (!found || !ticketOpenKeyMatches(reference, openKey, { generation })) {
          throw new HttpError(404, 'No encontramos una compra con esos datos.')
        }
      } else {
        const emailResult = z.string().trim().email().safeParse(req.query.email)
        if (!emailResult.success) {
          throw new HttpError(400, 'Referencia o mail invalidos.')
        }
        found = await repo().findOrderByReferenceAndEmail(reference, emailResult.data)
      }
      if (!found) throw new HttpError(404, 'No encontramos una compra con esos datos.')
      res.json(serializeBuyerOrder(found))
    } catch (error) {
      next(error)
    }
  })

  /**
   * La compra en curso ya demostró el token. La pestaña lo consulta mientras
   * espera la acreditación y, cuando cierra, pide el QR real. No comparte el
   * límite de la búsqueda por mail: ese balde es corto a propósito.
   */
  router.get('/orders/:orderId/pass', ticketPassLimiter, async (req, res, next) => {
    try {
      const orderIdResult = z.string().uuid().safeParse(req.params.orderId)
      const token = String(req.get('x-order-access-token') ?? '').trim()
      if (!orderIdResult.success) throw new HttpError(400, 'Orden invalida.')
      if (token.length < 32) throw new HttpError(401, 'Falta el token de acceso de la orden.')
      const found = await repo().findOrderForBuyer(orderIdResult.data, token)
      if (!found?.order) throw new HttpError(404, 'Orden no encontrada.')
      res.json(serializeBuyerOrder(found))
    } catch (error) {
      next(error)
    }
  })

  /**
   * Cambiar el medio de pago desde la pestaña de la compra: la orden de
   * transferencia o efectivo sin comprobante se cancela y el formulario vuelve
   * con los datos cargados. Lo autoriza el mismo token que lee el pase.
   */
  router.post('/orders/:orderId/abandon', ticketPassLimiter, async (req, res, next) => {
    try {
      const orderIdResult = z.string().uuid().safeParse(req.params.orderId)
      const token = String(req.get('x-order-access-token') ?? '').trim()
      if (!orderIdResult.success) throw new HttpError(400, 'Orden invalida.')
      if (token.length < 32) throw new HttpError(401, 'Falta el token de acceso de la orden.')
      const repository = repo()
      if (typeof repository.abandonOrderForBuyer !== 'function') {
        throw new HttpError(503, 'No se pudo cambiar el medio de pago.')
      }
      const result = await repository.abandonOrderForBuyer(orderIdResult.data, token)
      logger.info('ticket.order_abandoned_by_buyer', { orderId: orderIdResult.data })
      res.json(result)
    } catch (error) {
      next(error)
    }
  })

  const resendByBuyerSchema = z.object({
    reference: z.string().trim().min(1).max(60),
    email: z.string().trim().email().optional(),
    k: z.string().trim().min(1).max(200).optional(),
  })

  async function resendFoundOrder(found, missingMessage, { resend = true } = {}) {
    if (!found?.order) throw new HttpError(404, missingMessage)
    if (found.order.status !== 'aprobado') {
      throw new HttpError(409, 'La entrada todavía no está acreditada.')
    }
    const result = await sendTicketConfirmation(
      {
        order: found.order,
        tickets: found.tickets,
        event: found.event ?? found.order.event ?? null,
        duplicate: false,
      },
      { resend },
    )
    return { status: confirmationMailStatus(result) }
  }

  // El comprador ya demostró referencia + mail. No confirma direcciones a ciegas:
  // sin esa pareja la respuesta es la misma que la búsqueda.
  router.post(
    '/orders/resend',
    ticketOrderLookupLimiter,
    validateBody(resendByBuyerSchema),
    async (req, res, next) => {
      try {
        const { reference, email, k } = req.validatedBody
        let found = null
        if (k) {
          const candidate = await repo().findOrderForConfirmation({ reference })
          const generation = candidate ? await orderOpenKeyGeneration(candidate.order?.id) : 0
          if (candidate && ticketOpenKeyMatches(reference, k, { generation })) found = candidate
        }
        if (!found && email) found = await repo().findOrderForConfirmation({ reference, email })
        res.json(
          await resendFoundOrder(found, 'No encontramos una compra con esos datos.'),
        )
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Corre `work` y no responde antes de `UNIFORM_LATENCY_MS`: el pedido tarda
   * lo mismo haya o no algo que mandar. Un error se registra y no cambia la
   * respuesta (que tampoco puede decir si había compras).
   */
  const UNIFORM_LATENCY_MS = env.NODE_ENV === 'test' ? 0 : 1_500
  async function withUniformLatency(work, failureEvent) {
    const floor = new Promise((resolve) => setTimeout(resolve, UNIFORM_LATENCY_MS))
    try {
      await work()
    } catch (error) {
      logger.warn(failureEvent, { err: error })
    }
    await floor
  }

  const resendByEmailSchema = z.object({
    email: z.string().trim().email().max(254),
  })

  /**
   * "Perdí el mail y no tengo el código": con el mail solo, se reenvían las
   * compras acreditadas de eventos vigentes A ESA MISMA CASILLA. La respuesta
   * es siempre la misma y sale antes de buscar (no dice si el mail compró ni
   * tarda distinto). El tope de un reenvío por compra y por día lo pone la
   * clave del outbox (`ticketConfirmationIdempotencyKey`), así que repetir el
   * pedido no llena la casilla de nadie.
   */
  router.post(
    '/orders/resend-by-email',
    ticketOrderLookupLimiter,
    validateBody(resendByEmailSchema),
    async (req, res) => {
      const { email } = req.validatedBody
      // El trabajo termina ANTES de responder: en Vercel la función puede
      // congelarse apenas sale la respuesta y el mail no saldría. El piso de
      // tiempo iguala la respuesta compre o no compre ese mail.
      await withUniformLatency(async () => {
        const repository = repo()
        if (typeof repository.listApprovedOrderIdsByEmail !== 'function') return
        const orderIds = await repository.listApprovedOrderIdsByEmail(email)
        for (const orderId of orderIds) {
          try {
            const found = await repository.findOrderForConfirmation({ orderId })
            if (found?.order?.status !== 'aprobado') continue
            await sendTicketConfirmation(
              { order: found.order, tickets: found.tickets, event: found.event ?? null, duplicate: false },
              { resend: true },
            )
          } catch (error) {
            logger.warn('ticket.resend_by_email_failed', { orderId, err: error })
          }
        }
      }, 'ticket.resend_by_email_failed')
      res.status(202).json({ status: 'queued' })
    },
  )

  /**
   * Corrige el mail del comprador. Si la orden no tiene dueño y el mail nuevo
   * es el verificado de una cuenta, la compra pasa a su Mis entradas. Con la
   * orden acreditada, reenvía las entradas al mail nuevo en el mismo paso.
   */
  router.post(
    '/orders/:orderId/buyer-email',
    ...scopedFinanceWriteGuard,
    staffLimiter,
    validateBody(buyerEmailSchema),
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        await assertTicketOrderInScope(req, getSupabaseAdmin?.(), orderId)
        const changed = await repo().changeBuyerEmail(orderId, req.validatedBody.email, actor(req))
        let mail = null
        if (changed.order?.status === 'aprobado') {
          const found = await repo().findOrderForConfirmation({ orderId })
          mail = found?.order
            ? await resendFoundOrder(found, 'Orden no encontrada.')
                .then((result) => result.status)
                .catch((error) => {
                  logger.warn('email.ticket_buyer_email_resend_failed', { orderId, err: error })
                  return 'failed'
                })
            : null
        }
        res.json({
          email: changed.order?.buyer_email ?? req.validatedBody.email,
          linkedAccount: changed.linkedAccount,
          keptOwner: changed.keptOwner,
          mail,
        })
      } catch (error) {
        next(error)
      }
    },
  )

  // Reenviar el QR (12/12, pedido del usuario): también Seguridad, que habilita
  // entradas de su evento (`admin.tickets.enable`), desde «Vendidas» del panel.
  router.post(
    '/orders/:orderId/resend',
    ...ticketDoorFinanceGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        await assertTicketOrderInScope(req, getSupabaseAdmin?.(), orderId)
        const found = await repo().findOrderForConfirmation({ orderId })
        // Reenvío del staff: no lo bloquea el autoservicio del comprador del día.
        res.json(await resendFoundOrder(found, 'Orden no encontrada.', { resend: 'staff' }))
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * `checkout` viaja junto a la disponibilidad porque la pantalla de entradas
   * necesita las dos cosas para armarse: cuántos lugares quedan y qué medios de
   * pago están abiertos. Sin esto, la página ofrecía transferencia y el 409
   * recién aparecía al enviar la compra.
   */
  router.get('/availability/:eventSlug', publicReadLimiter, async (req, res, next) => {
    try {
      const eventSlug = String(req.params.eventSlug ?? '').trim()
      const [availability, toggles, eventPricing] = await Promise.all([
        repo().availability(eventSlug),
        platformSettingsRepo().get(),
        loadEventPaymentProfile(eventSlug),
      ])
      const platformAvailability = resolvePublicCheckoutAvailability(
        applyEventChannelOpens(toggles, eventPricing?.payment_channel_overrides),
        env,
      )
      const scoped = applyEventTicketSalesSwitch(
        applyManualTicketDeadline(
          applyEventPaymentChannelOverrides(
            platformAvailability,
            eventPricing?.payment_channel_overrides,
          ),
          eventPricing?.starts_at ?? null,
        ),
        eventPricing,
      )
      // Los dos perfiles de cobro son independientes entre sí: el alias del
      // banco no condiciona la clave pública de Mercado Pago. Encadenarlos
      // sumaba las dos latencias en la respuesta que la pantalla de entradas
      // espera para dibujarse.
      const supabase = getSupabaseAdmin?.()
      const [bankProfile, mercadoPagoPublicKey] = await Promise.all([
        eventPricing?.bank_transfer_profile_id && supabase
          ? createSupabasePaymentProfileRepository(supabase)
              .findById(eventPricing.bank_transfer_profile_id)
              .catch(() => null)
          : null,
        resolveMercadoPagoPublicKeyForProfileId(
          supabase,
          eventPricing?.mercado_pago_profile_id,
          env,
        ),
      ])
      // Ventana corta: el stock que se muestra acá decide una compra. La
      // reserva real se valida igual al crear la orden, así que 10 s de atraso
      // no habilitan una venta de más -- como mucho un 409 al confirmar.
      res.set('Cache-Control', publicReadCache(PUBLIC_CACHE_SECONDS.LIVE))
      res.json({
        availability,
        checkout: {
          ticketEnabled: scoped.ticketEnabled,
          eventTicketsEnabled: scoped.eventTicketsEnabled,
          ticketManualEnabled: scoped.ticketManualEnabled,
          channels: scoped.paymentChannels.ticket,
          bankTransfer: resolveBankTransferDetails(eventPricing, env, bankProfile),
          cashPayment: resolveCashPaymentDetails(eventPricing),
          bankTransferProfileId: eventPricing?.bank_transfer_profile_id ?? null,
          mercadoPagoProfileId: eventPricing?.mercado_pago_profile_id ?? null,
          mercadoPagoPublicKey,
        },
      })
    } catch (error) {
      next(error)
    }
  })

  router.get(
    '/orders/pending-manual',
    ...financeReadGuard,
    staffLimiter,
    async (_req, res, next) => {
      try {
        res.json({ orders: await repo().listPending() })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Historial de ventas para Finanzas: a diferencia de `/orders/pending-manual`
   * (solo transferencias por validar), trae cualquier estado y cualquier
   * proveedor -- es la vista que responde "cuánto se vendió" de un evento, no
   * solo "qué falta validar". Mismos filtros y forma de respuesta que
   * `GET /api/athletes/admin/payment-orders`.
   */
  router.get('/orders', ...financeReadGuard, staffLimiter, async (req, res, next) => {
    try {
      const parsed = ticketOrdersQuerySchema.safeParse(req.query)
      if (!parsed.success) throw new HttpError(400, 'Filtros de órdenes inválidos.')
      const { withCounts, withTotals, eventSlug, ...filters } = parsed.data
      if (filters.from && filters.to && filters.from > filters.to) {
        throw new HttpError(400, 'El período está invertido.')
      }
      let eventId = null
      if (eventSlug) {
        assertEventSlugScope(req, eventSlug)
        eventId = await repo().resolveEventIdBySlug(eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
      } else if (req.eventScope) {
        // Cuenta por evento sin slug: no puede listar el historial global.
        throw new HttpError(400, 'Falta eventSlug.')
      }
      // Los contadores solo viajan si se piden: la tabla se relee en cada
      // cambio de chip y los cinco `count` no cambian por eso.
      const listFilters = { ...filters, eventId }
      const [orders, counts, totals] = await Promise.all([
        repo().listOrders(listFilters),
        withCounts ? repo().orderCounts({ eventId }) : Promise.resolve(null),
        withTotals && repo().orderTotals ? repo().orderTotals(listFilters) : Promise.resolve(null),
      ])
      res.json({
        orders,
        ...(counts ? { counts } : {}),
        ...(totals ? { totals } : {}),
      })
    } catch (error) {
      next(error)
    }
  })
  /**
   * KPIs de ventas de entradas para el tab "Análisis" de Pagos: cuántas se
   * vendieron, recaudado por canal/moneda, cupo restante y tendencia diaria.
   * El Libro de caja (`GET /api/finance`) cuenta lo cobrado por fecha de
   * acreditación y deja afuera invitaciones y órdenes canceladas; acá se mira
   * la venta del evento, así que los números pueden no coincidir.
   */
  router.get(
    '/sales-summary/:eventSlug',
    ...financeReadGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const event = await athleteRepo().findEventSummary(eventId)
        const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 90)
        const to = new Date()
        const from = new Date(to.getTime() - days * 86_400_000)
        const range = { fromISO: from.toISOString(), toISO: to.toISOString() }
        const [capacity, revenue, daily] = await Promise.all([
          repo().capacitySummary(eventId),
          repo().revenueSummary(eventId, range),
          repo().dailyTicketsSold(eventId, range),
        ])
        res.json({
          event: { slug: event?.slug ?? req.params.eventSlug, title: event?.title ?? null },
          capacity,
          revenue,
          daily,
          rangeDays: days,
        })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Venta de mostrador: un operador carga una venta que se cerró por fuera
   * del checkout público (efectivo en la puerta, transferencia recibida por
   * privado). A diferencia de `POST /orders`, no pasa por
   * `assertPaidCheckoutAvailable` ni `assertManualTicketDeadline` -- son las
   * guardas de agenda pública y el corte de 72 h, justo lo que el mostrador
   * necesita saltear (`create_ticket_order_v3` hace lo mismo con las
   * ventanas de venta online). El resto de las reglas de negocio se
   * mantienen: interruptor maestro de cobros, medios habilitados por evento
   * y por tipo de entrada, cupo y precio de catálogo -- un operador no
   * evade eso, lo hace desde la configuración del evento. El interruptor
   * público `ticketsEnabled` sí se saltea: una venta ya cobrada en la puerta
   * se puede cargar aunque la página no esté vendiendo.
   *
   * Efectivo se auto-aprueba en el mismo request (el operador ya cobró en
   * mano); transferencia queda `pendiente` y sigue el circuito de
   * validación existente (`/orders/pending-manual` + `/approve`).
   */
  router.post(
    '/orders/manual',
    // Finanzas (también la de un evento, el Organizador) y, desde el 12/12,
    // la puerta del evento: venta en puerta. Con alcance, sólo vende en los
    // eventos que tiene asignados.
    ...doorSaleGuard,
    staffLimiter,
    validateBody(createManualOrderSchema),
    async (req, res, next) => {
      try {
        assertDoorSaleEvent(req, req.validatedBody.eventSlug)
        // La puerta vende en un paso: transferencia con foto. El flujo de dos
        // pasos (orden pendiente que valida Finanzas después) queda para
        // Finanzas; desde la puerta retenía cupo 24 h en la cola de Cobros.
        if (
          req.validatedBody.manualPaymentChannel === 'bank_transfer' &&
          !req.validatedBody.proof &&
          !req.validatedBody.withoutProof &&
          !hasPermission(req.auth.user, 'admin.payments.approve')
        ) {
          throw new HttpError(400, 'Falta el comprobante de la transferencia.')
        }
        // Configuración y perfil de cobro del evento se leen a la vez: son
        // independientes y en la puerta cada ida y vuelta se nota. El perfil
        // se usa recién después de los controles de la configuración.
        const pricingP = Promise.resolve()
          .then(() => loadEventPaymentProfile(req.validatedBody.eventSlug))
          .then(
            (value) => ({ value }),
            (error) => ({ error }),
          )
        const toggles = await platformSettingsRepo().get()
        assertCheckoutEnabled(toggles)
        assertTicketCheckoutEnabled(toggles, env)
        const { manualPaymentChannel, withoutProof = false } = req.validatedBody
        // El efectivo (y la transferencia sin foto) se acreditan en el mismo
        // pedido: con la validación pausada se corta ANTES de crear la orden.
        // Si no, quedaba una orden pendiente con la plata ya cobrada y el
        // reintento volvía a fallar igual.
        const approvesNow = manualPaymentChannel === 'cash_pitbull' || withoutProof
        if (approvesNow) assertValidationEnabled(toggles, 'ticket')
        const pricing = await pricingP
        if (pricing.error) throw pricing.error
        const eventPricing = pricing.value
        if (getSupabaseAdmin?.() && !eventPricing) {
          throw new HttpError(404, 'Evento no encontrado.')
        }
        assertEventPaymentChannelEnabled(toggles, 'ticket', manualPaymentChannel, {
          eventOverrides: eventPricing?.payment_channel_overrides ?? null,
        })
        await assertTicketTypesAcceptChannel(
          req.validatedBody.attendees,
          manualPaymentChannel,
          eventPricing?.payment_channel_overrides ?? null,
        )
        const { proof, withoutProof: _withoutProof, ...orderData } = req.validatedBody
        const created = await repo().createOrder({
          ...orderData,
          provider: 'manual',
          staffActor: actor(req),
        })
        if (proof) {
          logger.info('tickets.door_sale', {
            orderId: created?.order?.id,
            channel: manualPaymentChannel,
            actor: actor(req),
          })
        }
        if (!approvesNow) {
          const proofUpload = proof
            ? await repo().createStaffProofUpload(created.order.id, proof.fileName)
            : undefined
          res.status(201).json({ ...created, approved: false, ...(proofUpload ? { proofUpload } : {}) })
          return
        }
        assertValidationEnabled(toggles, 'ticket')
        const approveResult = withoutProof
          ? await repo().approve(created.order.id, actor(req), {
              overrideReason: DOOR_SALE_WITHOUT_PROOF_REASON,
            })
          : await repo().approve(created.order.id, actor(req))
        if (withoutProof) {
          logger.info('tickets.door_sale_without_proof', {
            orderId: created?.order?.id,
            actor: actor(req),
          })
        }
        // La persona espera en la mesa: el QR sale ya y el mail, detrás
        // (waitUntil en Vercel; sin él, antes de responder como siempre).
        await runAfterResponse(
          () =>
            sendTicketConfirmation(approveResult).catch((error) =>
              logger.warn('email.ticket_confirmation_failed', {
                orderId: approveResult?.order?.id,
                err: error,
              }),
            ),
          { logger, label: 'email.ticket_confirmation' },
        )
        res.status(201).json({ ...approveResult, approved: true })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Venta en puerta por transferencia: con la foto ya subida (`proofUpload` de
   * `/orders/manual`), registra el comprobante y habilita la orden en el
   * mismo pedido. Sólo para ventas manuales por transferencia sin otro
   * comprobante: no es una vía para que la puerta apruebe compras públicas.
   * Un reintento sobre una orden ya aprobada devuelve sus entradas sin mail
   * (la RPC de aprobación es idempotente y marca `duplicate`).
   */
  router.post(
    '/orders/:orderId/door-approve',
    ...doorSaleGuard,
    staffLimiter,
    validateBody(doorApproveSchema),
    async (req, res, next) => {
      try {
        const startedAt = Date.now()
        const orderId = parseOrderId(req)
        const { proofPath } = req.validatedBody
        if (proofPath.split('/')[0] !== orderId) {
          throw new HttpError(400, 'Ruta de comprobante inválida.')
        }
        // La persona espera en la mesa: el archivo y la configuración se leen
        // a la vez que la orden. Los resultados se usan recién después de los
        // controles de alcance y de orden, así una falla de Storage no tapa un
        // 403/409.
        const settled = (promise) =>
          promise.then(
            (value) => ({ value }),
            (error) => ({ error }),
          )
        const proofExistsP = settled(Promise.resolve().then(() => repo().proofObjectExists(proofPath)))
        const settingsP = settled(Promise.resolve().then(() => platformSettingsRepo().get()))
        const order = await repo().findOrderForDoorApproval(orderId)
        if (!order) throw new HttpError(404, 'Orden no encontrada.')
        assertDoorSaleEvent(req, order.event_slug)
        if (!order.staff_sale) {
          throw new HttpError(409, 'Esta orden no es una venta de la puerta.')
        }
        if (order.provider !== 'manual' || order.manual_payment_channel !== 'bank_transfer') {
          throw new HttpError(409, 'Esta orden no es una venta en puerta por transferencia.')
        }
        if (order.status === 'aprobado') {
          const result = await repo().approve(orderId, actor(req))
          res.json({ ...result, approved: true })
          return
        }
        if (order.status !== 'pendiente') {
          throw new HttpError(409, 'Esta orden ya no se puede habilitar.')
        }
        if (order.payment_proof_path && order.payment_proof_path !== proofPath) {
          throw new HttpError(409, 'Esta orden ya tiene otro comprobante: revisala en Cobros.')
        }
        const proofExists = await proofExistsP
        if (proofExists.error) throw proofExists.error
        if (!proofExists.value) {
          throw new HttpError(400, 'No encontramos el comprobante. Volvé a subirlo.')
        }
        const settings = await settingsP
        if (settings.error) throw settings.error
        assertValidationEnabled(settings.value, 'ticket')
        await repo().registerStaffProof(orderId, proofPath)
        const result = await repo().approve(orderId, actor(req))
        logger.info('tickets.door_sale_approved', {
          orderId,
          actor: actor(req),
          ms: Date.now() - startedAt,
        })
        await runAfterResponse(
          () =>
            sendTicketConfirmation(result).catch((error) =>
              logger.warn('email.ticket_confirmation_failed', {
                orderId: result?.order?.id,
                err: error,
              }),
            ),
          { logger, label: 'email.ticket_confirmation' },
        )
        res.json({ ...result, approved: true })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Descartar una venta en puerta que quedó a mitad (sin comprobante): libera
   * el cupo ya, en vez de retenerlo 24 h hasta que venza. Sin mail: la persona
   * nunca recibió nada. `staff_cancel_ticket_order` también cancela órdenes
   * aprobadas, así que el estado se controla acá antes. Queda una carrera con
   * un `door-approve` simultáneo, pero sólo el dispositivo que creó la venta
   * conoce el id y la hoja serializa las dos acciones.
   */
  router.post(
    '/orders/:orderId/door-discard',
    ...doorSaleGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        const order = await repo().findOrderForDoorApproval(orderId)
        if (!order) throw new HttpError(404, 'Orden no encontrada.')
        assertDoorSaleEvent(req, order.event_slug)
        // Una compra pública por transferencia también es `manual` y queda
        // pendiente sin comprobante hasta que la persona lo sube: no se toca.
        if (!order.staff_sale) {
          throw new HttpError(409, 'Esta orden no es una venta de la puerta.')
        }
        if (order.provider !== 'manual' || order.status !== 'pendiente' || order.payment_proof_path) {
          throw new HttpError(409, 'Esta venta ya no se puede descartar desde la puerta.')
        }
        const result = await repo().cancel(orderId, 'Venta en puerta descartada', actor(req))
        res.json({ order: result?.order ?? null })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * "Cargadas desde el celular" (12/12): quien está en la fila compra por
   * transferencia desde el link del grupo (`/entradas?puerta=1`) y sube la
   * foto. La puerta del evento las ve acá, mira el comprobante y las habilita
   * con un toque: el mismo permiso que la venta en puerta (`doorSaleGuard`),
   * acotado a transferencias pendientes CON comprobante de su evento. Lo que no
   * coincide no se rechaza desde la puerta: queda pendiente para Finanzas.
   */
  /**
   * La fila habilita compras públicas (plata ajena a la puerta): una cuenta con
   * evento asignado sólo en el suyo (`assertDoorSaleEvent`); una global sin
   * evento, sólo si ya podía habilitar entradas o aprobar cobros. Un rol global
   * con sólo `admin.checkin.execute` vende en mostrador, pero no aprueba
   * transferencias de cualquier evento.
   */
  function assertDoorQueueAccess(req, targetEventSlug) {
    assertDoorSaleEvent(req, targetEventSlug)
    const user = req.auth.user
    if (req.eventScope || user.eventId || user.eventSlug) return
    if (
      hasPermission(user, 'admin.tickets.enable') ||
      hasPermission(user, 'admin.payments.approve')
    ) {
      return
    }
    throw new HttpError(403, 'Esta cuenta no tiene un evento asignado.', { code: 'event_scope' })
  }

  // Sin búsqueda alcanza con lo último; buscando por DNI tiene que aparecer
  // aunque haya muchas pendientes más nuevas (preventa que Finanzas no aprobó).
  const DOOR_QUEUE_LIMIT = 200
  const DOOR_QUEUE_SEARCH_LIMIT = 2000
  // Sin foto, la aprobación de una transferencia exige un motivo: este queda
  // en la RPC y en la bitácora con el actor del puesto.
  const DOOR_QUEUE_WITHOUT_PROOF_REASON =
    'Aprobado en la puerta: transferencia vista en el celular, sin foto del comprobante.'

  // El puesto es compartido: la respuesta no lleva mail, DNI ni QR de la
  // compra (la RPC devuelve la orden y las entradas enteras). El QR va por mail.
  const doorEnableResponse = (orderId, duplicate) => ({
    order: { id: orderId, status: 'aprobado' },
    tickets: [],
    approved: true,
    duplicate,
  })

  const isDoorQueueManualPending = (order) =>
    order.provider === 'manual' &&
    order.status === 'pendiente' &&
    ['bank_transfer', 'cash_pitbull'].includes(order.manual_payment_channel)

  const doorQueueHasProof = (order) =>
    typeof order.payment_proof_path === 'string' && order.payment_proof_path.trim() !== ''

  const doorEnableSchema = z
    .object({
      // Efectivo: el guardia confirma que cobró. Sin esto no se aprueba.
      cashCollected: z.literal(true).optional(),
      // Transferencia sin comprobante: la foto que se sacó en la puerta…
      proofPath: z
        .string()
        .trim()
        .min(3)
        .max(300)
        .refine(isSafeStorageObjectPath, 'Ruta de comprobante inválida.')
        .optional(),
      // …o la transferencia vista en el celular, sin foto.
      withoutProof: z.literal(true).optional(),
    })
    .strict()

  const doorProofUploadSchema = z.object({
    fileName: z.string().trim().min(1).max(120),
    contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
    size: z
      .number()
      .int()
      .positive()
      .max(2 * 1024 * 1024),
  })

  async function loadDoorQueueOrder(req) {
    const orderId = parseOrderId(req)
    const order = await repo().findOrderForDoorApproval(orderId)
    if (!order) throw new HttpError(404, 'Orden no encontrada.')
    assertDoorQueueAccess(req, order.event_slug)
    return { orderId, order }
  }

  /**
   * Las compras pendientes de la fila cuyas personas ya tienen entrada pagada
   * en otra compra (`orderCoverage`): la hoja las marca «Ya tiene entrada» y
   * no deja aprobarlas. Si la lectura falla, la fila sale igual sin marca (el
   * servidor lo vuelve a frenar al aprobar).
   */
  async function readDoorCoverage(eventId, rows) {
    const open = (rows ?? []).filter(isDoorQueueManualPending)
    if (!open.length || typeof repo().findPaidTicketsByDni !== 'function') return new Map()
    try {
      return coverageByOrder(open, await repo().findPaidTicketsByDni(eventId, orderDnis(open)))
    } catch (error) {
      logger.warn('tickets.door_queue_coverage_failed', { eventId, err: error })
      return new Map()
    }
  }

  // Lo mismo que `buildDoorQueue` toma por DNI: sólo dígitos, puntos, espacios o
  // guiones, y un número entero (no un pedazo).
  const isDoorDniQuery = (query) => /^[\d.\s-]+$/.test(query) && Boolean(canonicalDni(query))

  async function approvedTwinsFor(eventId, rows) {
    const pending = (rows ?? []).filter((row) => row.status === 'pendiente')
    if (!pending.length || typeof repo().listApprovedForBuyers !== 'function') return []
    try {
      return await repo().listApprovedForBuyers(eventId, {
        athleteIds: pending.map((row) => row.buyer_athlete_id),
        emails: pending.map((row) => row.buyer_email),
      })
    } catch (error) {
      logger.warn('tickets.door_queue_twins_failed', { eventId, err: error })
      return []
    }
  }

  router.get('/door-queue/:eventSlug', ...doorSaleGuard, staffLimiter, async (req, res, next) => {
    try {
      assertDoorQueueAccess(req, req.params.eventSlug)
      const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
      if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
      const query = typeof req.query.q === 'string' ? req.query.q.slice(0, 80).trim() : ''
      const limit = query ? DOOR_QUEUE_SEARCH_LIMIT : DOOR_QUEUE_LIMIT
      // Un DNI entero que no está en la fila se explica (competidor, compra de
      // Mercado Pago sin pagar, ya no vale…) en vez de "no hay una compra".
      // Sale en paralelo con la fila; si falla, la fila responde igual.
      const dniRead = isDoorDniQuery(query)
        ? Promise.resolve()
            .then(() => repo().findDoorDniCredentials(eventId, query))
            .catch((error) => {
              logger.warn('tickets.door_queue_dni_failed', { eventId, err: error })
              return null
            })
        : null
      // Las aprobadas sólo aparecen buscando a alguien: sin búsqueda serían
      // cientos de filas que nadie en la puerta necesita ver.
      const buyerRead = isDoorDniQuery(query)
        ? Promise.resolve()
            .then(() => repo().athleteIdsByDni?.(query) ?? [])
            .catch((error) => {
              logger.warn('tickets.door_queue_buyer_dni_failed', { eventId, err: error })
              return []
            })
        : Promise.resolve([])
      // «Todas» (12/12): todo lo vendido del evento, con quién ya entró y a
      // quién le rebotó el mail. El puesto compartido (`seguridad_plu_arg`)
      // lo ve enmascarado; el Administrador de Seguridad, con mail y código.
      const all = req.query.view === 'all'
      const [rows, buyerAthleteIds] = await Promise.all([
        all
          ? repo().listDoorOrders(eventId)
          : repo().listDoorQueue(eventId, { limit, includeApproved: Boolean(query) }),
        buyerRead,
      ])
      const full = req.auth.user.role !== 'seguridad_plu_arg'
      const coverage = await readDoorCoverage(eventId, rows)
      // La misma compra ya aprobada: la fila la marca como posible duplicada.
      // Es una ayuda: si la lectura falla, la fila sale igual, sin la marca.
      const approvedRows = all ? [] : await approvedTwinsFor(eventId, rows)
      const built = all
        ? buildDoorOrders(rows, query, { buyerAthleteIds, full, coverage })
        : { orders: buildDoorQueue(rows, query, { buyerAthleteIds, approvedRows, coverage }) }
      const found = dniRead && built.orders.length === 0 ? await dniRead : null
      res.set('Cache-Control', 'private, no-store')
      res.json({
        orders: built.orders,
        ...(built.summary ? { summary: built.summary } : {}),
        ...(found ? { dniStatus: describeDoorDni(found.tickets, { athlete: found.athlete }) } : {}),
      })
    } catch (error) {
      next(error)
    }
  })

  // Venta en puerta (12/12): con el DNI tipeado, si esa persona ya figura en
  // el evento la hoja completa el nombre y avisa qué pasa (ya tiene entrada,
  // compra sin aprobar, competidor) antes de venderle otra. Mismo permiso,
  // alcance y reglas de datos que la fila: el mail sale enmascarado y el DNI
  // completo no vuelve.
  router.get('/door-person/:eventSlug', ...doorSaleGuard, staffLimiter, async (req, res, next) => {
    try {
      assertDoorQueueAccess(req, req.params.eventSlug)
      res.set('Cache-Control', 'private, no-store')
      const dni = typeof req.query.dni === 'string' ? req.query.dni.slice(0, 20).trim() : ''
      if (!isDoorDniQuery(dni)) return res.json({ person: null })
      const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
      if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
      const found = await repo().findDoorDniCredentials(eventId, dni)
      const described = describeDoorDni(found?.tickets, { athlete: found?.athlete ?? null })
      if (described.status === 'none') return res.json({ person: null })
      const sameName = (found?.tickets ?? []).find(
        (ticket) => ticket.attendee_name === described.name && ticket.ticket_orders?.buyer_email,
      )
      res.json({
        person: {
          status: described.status,
          name: described.name ?? null,
          emailHint: sameName ? maskEmail(sameName.ticket_orders.buyer_email) : null,
        },
      })
    } catch (error) {
      next(error)
    }
  })

  // "Entrada → Atleta" (12/12): el atleta pasa con el QR de su inscripción.
  // Seguridad lo busca, le reenvía el QR o, si quedó pendiente u observada,
  // la confirma con un motivo. Mismo permiso y alcance que la fila.
  const credentialRepo = () =>
    eventCredentialRepository ?? createEventCredentialRepository(getSupabaseAdmin?.())
  const credentialService = () =>
    createEventCredentialNotificationService({
      repository: credentialRepo(),
      dispatcher: mailDispatcher(),
      env,
    })
  const doorAthleteEnableSchema = z.object({
    reason: z.string().trim().min(3).max(300).optional(),
  })

  router.get('/door-athletes/:eventSlug', ...doorSaleGuard, staffLimiter, async (req, res, next) => {
    try {
      assertDoorQueueAccess(req, req.params.eventSlug)
      res.set('Cache-Control', 'private, no-store')
      const parsed = parseDoorAthleteQuery(req.query.q)
      if (parsed.kind === 'short') return res.json({ athletes: [] })
      const repository = credentialRepo()
      const event = await repository.findEventBySlug(req.params.eventSlug)
      if (!event) throw new HttpError(404, 'Evento no encontrado.')
      const registrations = await repository.searchEventRegistrations(event.id, parsed)
      const described = await credentialService().describeForDoor(event, registrations)
      res.json({ athletes: buildDoorAthletes(described, parsed) })
    } catch (error) {
      next(error)
    }
  })

  router.post(
    '/door-athletes/:eventSlug/:registrationId/enable',
    ...doorSaleGuard,
    staffLimiter,
    validateBody(doorAthleteEnableSchema),
    async (req, res, next) => {
      try {
        const { eventSlug } = req.params
        assertDoorQueueAccess(req, eventSlug)
        const registrationId = z.string().uuid().safeParse(req.params.registrationId)
        if (!registrationId.success) throw new HttpError(400, 'Inscripción inválida.')
        const registration = await credentialRepo().findDoorRegistration(registrationId.data)
        if (!registration || registration.event?.slug !== eventSlug) {
          throw new HttpError(404, 'El atleta no está inscripto en este evento.')
        }
        const service = credentialService()
        const [current] = await service.describeForDoor(registration.event, [registration])
        if (registration.status === 'cancelada') {
          throw new HttpError(409, 'La inscripción está cancelada: se revisa desde el panel.', {
            code: 'registration_cancelled',
          })
        }
        // La puerta lo rechazaría igual: confirmarla no lo hace entrar.
        if (!current.membershipOk) {
          throw new HttpError(
            409,
            'No tiene la afiliación vigente: no entra hasta que se acredite. Se resuelve desde el panel.',
            { code: 'membership_required' },
          )
        }
        const wasConfirmed = registration.status === 'confirmada'
        if (!wasConfirmed) {
          if (!canEnableAtDoor(registration.status)) {
            throw new HttpError(409, 'Esta inscripción no se puede habilitar desde la puerta.')
          }
          const reason = req.validatedBody.reason
          if (!reason) {
            throw new HttpError(400, 'Contá por qué la habilitás.', { code: 'reason_required' })
          }
          // La RPC deja motivo y responsable en la inscripción (auditoría).
          await athleteRepo().setRegistrationStatus(
            registrationId.data,
            'confirmada',
            `Habilitada en la puerta: ${reason}`,
            scanActor(req),
          )
        }
        // El QR va por mail; "Reenviar" abre uno por día (idempotencia).
        const mail = current.hasEmail
          ? await service
              .sendForRegistration(registrationId.data, { resend: wasConfirmed })
              .catch((error) => {
                logger.warn('email.door_athlete_credential_failed', {
                  registrationId: registrationId.data,
                  err: error,
                })
                return 'failed'
              })
          : 'skipped'
        logger.info('tickets.door_athlete_enabled', {
          registrationId: registrationId.data,
          eventSlug,
          confirmedNow: !wasConfirmed,
          mail,
          actorId: req.auth.user.id,
        })
        res.json({ athlete: toDoorAthlete({ ...current, status: 'confirmada' }), mail })
      } catch (error) {
        next(error)
      }
    },
  )

  router.get(
    '/orders/:orderId/door-proof',
    ...doorSaleGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const { orderId, order } = await loadDoorQueueOrder(req)
        if (
          !isDoorQueueManualPending(order) ||
          order.manual_payment_channel !== 'bank_transfer' ||
          !doorQueueHasProof(order)
        ) {
          throw new HttpError(409, 'Esta compra ya no espera en la puerta.')
        }
        const supabase = getSupabaseAdmin?.()
        if (!supabase) {
          throw new HttpError(503, 'Supabase no está configurado en el servidor.')
        }
        void touchProofAccessed(supabase, { table: 'ticket_orders', orderId }).catch(() => {})
        await sendPortraitBinary({
          req,
          res,
          client: supabase,
          path: order.payment_proof_path,
          bucket: PROOF_BUCKET,
          cacheControl: 'private, max-age=300, stale-while-revalidate=60',
        })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Foto del comprobante sacada en la puerta para una transferencia que llegó
   * sin él. La carpeta es el id de la orden, como exige la RPC; después
   * `door-enable` con `proofPath` la registra y aprueba.
   */
  router.post(
    '/orders/:orderId/door-proof-upload',
    ...doorSaleGuard,
    staffLimiter,
    validateBody(doorProofUploadSchema),
    async (req, res, next) => {
      try {
        const { orderId, order } = await loadDoorQueueOrder(req)
        if (
          !isDoorQueueManualPending(order) ||
          order.manual_payment_channel !== 'bank_transfer' ||
          doorQueueHasProof(order)
        ) {
          throw new HttpError(409, 'Esta compra no espera un comprobante.')
        }
        const proofUpload = await repo().createStaffProofUpload(
          orderId,
          req.validatedBody.fileName,
        )
        res.status(201).json({ proofUpload })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * "Aprobar QRs": la puerta aprueba una compra manual pendiente de su evento
   * y le manda el QR por mail.
   * - Transferencia con comprobante: como siempre.
   * - Transferencia sin comprobante: con la foto que se sacó en la puerta
   *   (`proofPath`) o vista en el celular (`withoutProof`, con motivo auditado).
   * - Efectivo en el lugar: `cashCollected` confirma que el guardia cobró.
   * Lo que no coincide no se rechaza desde la puerta: queda para Finanzas.
   */
  router.post(
    '/orders/:orderId/door-enable',
    ...doorSaleGuard,
    staffLimiter,
    validateBody(doorEnableSchema),
    async (req, res, next) => {
      try {
        const settingsP = Promise.resolve()
          .then(() => platformSettingsRepo().get())
          .then(
            (value) => ({ value }),
            (error) => ({ error }),
          )
        const { orderId, order } = await loadDoorQueueOrder(req)
        // Otro guardia la habilitó un segundo antes (o Finanzas): ya vale, y el
        // mail ya salió. Sin entradas en la respuesta: el puesto no necesita
        // los QR de una compra que no habilitó.
        if (order.status === 'aprobado') {
          res.json(doorEnableResponse(order.id, true))
          return
        }
        if (!isDoorQueueManualPending(order)) {
          throw new HttpError(409, 'Esta compra ya no se puede habilitar desde la puerta.')
        }
        // Las personas ya tienen su entrada pagada en otra compra: 409.
        const coverageOrder = await assertOrderNotCovered(repo(), orderId)
        const { cashCollected, proofPath, withoutProof } = req.validatedBody
        const isCash = order.manual_payment_channel === 'cash_pitbull'
        let overrideReason = null
        let registerProofPath = null
        if (isCash) {
          if (!cashCollected) {
            throw new HttpError(400, 'Confirmá que cobraste el efectivo.')
          }
        } else if (!doorQueueHasProof(order)) {
          if (proofPath) {
            if (proofPath.split('/')[0] !== orderId) {
              throw new HttpError(400, 'Ruta de comprobante inválida.')
            }
            if (!(await repo().proofObjectExists(proofPath))) {
              throw new HttpError(400, 'No encontramos el comprobante. Volvé a subirlo.')
            }
            registerProofPath = proofPath
          } else if (withoutProof) {
            overrideReason = DOOR_QUEUE_WITHOUT_PROOF_REASON
          } else {
            throw new HttpError(409, 'Falta el comprobante de la transferencia.')
          }
        }
        const settings = await settingsP
        if (settings.error) throw settings.error
        assertValidationEnabled(settings.value, 'ticket')
        if (registerProofPath) await repo().registerStaffProof(orderId, registerProofPath)
        const result = await repo().approve(orderId, actor(req), { overrideReason })
        logger.info('tickets.door_queue_approved', {
          orderId,
          actor: actor(req),
          channel: order.manual_payment_channel,
          proof: registerProofPath ? 'door_photo' : overrideReason ? 'none' : 'existing',
        })
        await runAfterResponse(
          () => cancelCoveredTwins(repo(), coverageOrder, actor(req), logger),
          { logger, label: 'tickets.twin_cancel' },
        )
        await runAfterResponse(
          () =>
            sendTicketConfirmation(result).catch((error) =>
              logger.warn('email.ticket_confirmation_failed', {
                orderId: result?.order?.id,
                err: error,
              }),
            ),
          { logger, label: 'email.ticket_confirmation' },
        )
        res.json(doorEnableResponse(orderId, Boolean(result?.duplicate)))
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * "No me llegó el mail": la puerta reenvía el QR de una compra aprobada de
   * su evento al mail que ya tiene. Se espera el envío antes de responder
   * (en Vercel la función puede congelarse apenas sale la respuesta).
   */
  router.post(
    '/orders/:orderId/door-resend',
    ...doorSaleGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const { orderId, order } = await loadDoorQueueOrder(req)
        if (order.status !== 'aprobado') {
          throw new HttpError(409, 'La entrada todavía no está aprobada.')
        }
        const found = await repo().findOrderForConfirmation({ orderId })
        const { status } = await resendFoundOrder(found, 'Orden no encontrada.')
        logger.info('tickets.door_queue_resent', { orderId, actor: actor(req), status })
        res.json({ mail: status, emailHint: maskEmail(found?.order?.buyer_email) })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Compartir entrada (12/12): los QR de una compra aprobada, para que la
   * puerta baje el PDF y se lo pase a la persona por WhatsApp cuando el mail no
   * llega. Mismo permiso que reenviar el QR, sólo sobre su evento, y cada
   * entrega queda auditada; sin rastro no se entregan.
   */
  router.post(
    '/orders/:orderId/door-passes',
    ...doorSaleGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const { orderId, order } = await loadDoorQueueOrder(req)
        if (order.status !== 'aprobado') {
          throw new HttpError(409, 'La entrada todavía no está aprobada.')
        }
        // El DNI sale enmascarado igual que lo imprime el PDF: el número
        // completo no llega al teléfono de la puerta (13/12).
        const passes = (await repo().listOrderPasses(orderId)).map((pass) => ({
          ...pass,
          attendeeDni: maskDocument(pass.attendeeDni),
        }))
        await repo().recordAudit({
          action: 'ticket.door_passes_shared',
          entityType: 'ticket_order',
          entityId: orderId,
          actorId: actor(req),
          metadata: { eventSlug: order.event_slug, tickets: passes.length },
        })
        res.set('Cache-Control', 'private, no-store')
        res.json({ passes })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Mail mal tipeado (`carsoso` por `cardoso`): la puerta lo corrige con el
   * mismo cambio auditado que el panel y, si la compra ya está aprobada,
   * reenvía el QR al mail nuevo.
   */
  router.post(
    '/orders/:orderId/door-email',
    ...doorSaleGuard,
    staffLimiter,
    validateBody(buyerEmailSchema),
    async (req, res, next) => {
      try {
        const { orderId, order } = await loadDoorQueueOrder(req)
        if (order.status !== 'aprobado' && !isDoorQueueManualPending(order)) {
          throw new HttpError(409, 'A esta compra no se le puede cambiar el mail desde la puerta.')
        }
        const changed = await repo().changeBuyerEmail(orderId, req.validatedBody.email, actor(req))
        let mail = null
        if (changed.order?.status === 'aprobado') {
          const found = await repo().findOrderForConfirmation({ orderId })
          mail = await resendFoundOrder(found, 'Orden no encontrada.')
            .then((result) => result.status)
            .catch((error) => {
              logger.warn('email.ticket_buyer_email_resend_failed', { orderId, err: error })
              return 'failed'
            })
        }
        res.json({ emailHint: maskEmail(changed.order?.buyer_email), mail })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Alta sin cargo (cortesía) desde la puerta: Seguridad o administración
   * habilita a un entrenador o a un espectador con su propio QR, sin cobro.
   * Reusa `staff_issue_guest_tickets` (cupo, DNI único por evento, auditoría
   * con la cuenta que la emitió) con el rótulo de su credencial: la puerta lee
   * "ENTRENADOR" o el de espectador, no "Invitado especial".
   */
  /**
   * Dar de baja desde la puerta (12/12, pedido del usuario: todo el staff de
   * Seguridad da de alta y de baja). Mismas RPC y mails que el panel, sobre una
   * orden del evento de la cuenta (`loadDoorQueueOrder`). Mercado Pago no pasa
   * por acá: se da de baja reembolsando, y el webhook revoca los QR.
   * - door-reject: compra pendiente, con motivo. Con comprobante se rechaza
   *   (la RPC de rechazo lo exige); sin comprobante (efectivo, transferencia
   *   sin foto) se cancela la compra abierta, que libera el cupo.
   * - door-cancel: entrada aprobada que deja de abrir la puerta, con motivo.
   * - door-reinstate: deshace door-cancel hecho por error; revalida el cupo.
   *   Sólo lo que estaba aprobado: reactivar un rechazo lo acreditaría sin cobro.
   */
  const doorReasonSchema = z.object({ reason: z.string().trim().min(3).max(500) })

  router.post(
    '/orders/:orderId/door-reject',
    ...doorSaleGuard,
    staffLimiter,
    validateBody(doorReasonSchema),
    async (req, res, next) => {
      try {
        const { orderId, order } = await loadDoorQueueOrder(req)
        if (!isDoorQueueManualPending(order)) {
          throw new HttpError(409, 'Esta compra ya no está pendiente.')
        }
        assertValidationEnabled(await platformSettingsRepo().get(), 'ticket')
        const { reason } = req.validatedBody
        if (doorQueueHasProof(order)) {
          const result = await repo().reject(orderId, reason, actor(req))
          await notifyTicketRejected(result?.order, reason)
          logger.info('tickets.door_rejected', { orderId, actor: actor(req) })
          res.json({ orderId, status: result?.order?.status ?? 'rechazado' })
          return
        }
        // cancelOpen, no cancel: si otro guardia la aprobó después de la
        // lectura de arriba, la cancelación se niega (409) en vez de anular
        // una entrada cobrada.
        const result = await repo().cancelOpen(orderId, reason, actor(req))
        if (result?.reasonSaved === false) {
          logger.warn('tickets.door_reject_reason_not_saved', { orderId })
        }
        await notifyTicketCancelled(result, reason).catch((error) =>
          logger.warn('email.ticket_cancelled_failed', { orderId, err: error }),
        )
        logger.info('tickets.door_rejected', { orderId, actor: actor(req), via: 'cancel' })
        res.json({ orderId, status: result?.order?.status ?? 'cancelado' })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/orders/:orderId/door-cancel',
    ...doorSaleGuard,
    staffLimiter,
    validateBody(doorReasonSchema),
    async (req, res, next) => {
      try {
        const { orderId, order } = await loadDoorQueueOrder(req)
        if (order.provider !== 'manual' || order.status !== 'aprobado') {
          throw new HttpError(409, 'Desde la puerta se da de baja una entrada aprobada que no se pagó con Mercado Pago.')
        }
        assertValidationEnabled(await platformSettingsRepo().get(), 'ticket')
        const result = await repo().cancel(orderId, req.validatedBody.reason, actor(req))
        await notifyTicketCancelled(result, req.validatedBody.reason).catch((error) =>
          logger.warn('email.ticket_cancelled_failed', { orderId, err: error }),
        )
        logger.info('tickets.door_cancelled', { orderId, actor: actor(req) })
        res.json({ orderId, status: result?.order?.status ?? 'cancelado' })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/orders/:orderId/door-reinstate',
    ...doorSaleGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const { orderId, order } = await loadDoorQueueOrder(req)
        if (
          order.provider !== 'manual' ||
          order.status !== 'cancelado' ||
          order.cancelled_from_status !== 'aprobado'
        ) {
          throw new HttpError(409, 'Sólo se vuelve a activar una entrada aprobada que se dio de baja.')
        }
        assertValidationEnabled(await platformSettingsRepo().get(), 'ticket')
        const result = await repo().reinstate(orderId, actor(req))
        const sent = await sendTicketConfirmation(result).catch((error) => {
          logger.warn('email.ticket_confirmation_failed', { orderId, err: error })
          return { status: 'failed' }
        })
        const mail = sent?.status === 'suppressed' ? 'suppressed' : confirmationMailStatus(sent)
        logger.info('tickets.door_reinstated', { orderId, actor: actor(req) })
        res.json({ orderId, status: result?.order?.status ?? 'aprobado', mail })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/orders/door-courtesy',
    ...doorSaleGuard,
    staffLimiter,
    validateBody(doorCourtesySchema),
    async (req, res, next) => {
      try {
        const { eventSlug, ticketTypeId, guest } = req.validatedBody
        assertDoorSaleEvent(req, eventSlug)
        const result = await repo().issueGuestTickets(
          { eventSlug, ticketTypeId, guests: [guest], label: null },
          actor(req),
        )
        const issued = Array.isArray(result?.issued) ? result.issued[0] : null
        if (!issued?.order) {
          const reason = Array.isArray(result?.skipped) ? result.skipped[0]?.reason : null
          if (reason === 'already_has_ticket') {
            throw new HttpError(409, 'Esta persona ya tiene una entrada para este evento: buscala por DNI.', {
              code: 'already_has_ticket',
            })
          }
          throw new HttpError(409, 'No se pudo habilitar la entrada sin cargo.')
        }
        if (issued.order.buyer_email) {
          await runAfterResponse(
            () =>
              sendTicketConfirmation({ ...issued, duplicate: false }).catch((error) =>
                logger.warn('email.door_courtesy_failed', { orderId: issued.order.id, err: error }),
              ),
            { logger, label: 'email.door_courtesy' },
          )
        }
        res.status(201).json({ order: issued.order, tickets: issued.tickets ?? [], approved: true })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/orders/:orderId/approve',
    ...ticketDoorFinanceGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const approveOrderId = parseOrderId(req)
        await assertTicketOrderInScope(req, getSupabaseAdmin?.(), approveOrderId)
        assertValidationEnabled(await platformSettingsRepo().get(), 'ticket')
        const parsedOverride = approveOrderSchema.safeParse(
          req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {},
        )
        if (!parsedOverride.success) {
          throw new HttpError(400, 'El motivo de override tiene que tener al menos 8 caracteres.')
        }
        const coverageOrder = await assertOrderNotCovered(repo(), approveOrderId)
        const result = await repo().approve(approveOrderId, actor(req), {
          overrideReason: parsedOverride.data.overrideReason ?? null,
        })
        // Las otras compras pendientes del mismo comprador con las mismas
        // personas ya no hacen falta: se cancelan sin mail.
        await runAfterResponse(
          () => cancelCoveredTwins(repo(), coverageOrder, actor(req), logger),
          { logger, label: 'tickets.twin_cancel' },
        )
        // El comprador es anónimo: no tiene cuenta, y la orden vive en el
        // `sessionStorage` de la pestaña en la que compró. Si la cerró —y entre
        // la transferencia y la acreditación pueden pasar 48 horas, así que la
        // cerró— este mail es la única forma de que se entere de que su entrada
        // ya vale. El rechazo ya avisaba; la aprobación no, que era el lado que
        // más importa.
        // El panel pasa a la orden siguiente sin esperar al proveedor de mail.
        await runAfterResponse(
          () =>
            sendTicketConfirmation(result).catch((error) =>
              logger.warn('email.ticket_confirmation_failed', {
                orderId: result?.order?.id,
                err: error,
              }),
            ),
          { logger, label: 'email.ticket_confirmation' },
        )
        res.json(result)
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Rechazo de comprobante: cancela los tickets `pendiente_pago` de la orden
   * para liberar el cupo (mismo efecto que `expire_ticket_reservations`, acá
   * por decisión del staff) y avisa al comprador por email —es un comprador
   * anónimo sin cuenta, no tiene otra forma de enterarse salvo que siga en la
   * misma sesión de browser que creó la orden.
   */
  router.post(
    '/orders/:orderId/reject',
    ...ticketDoorFinanceGuard,
    staffLimiter,
    validateBody(rejectOrderSchema),
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        await assertTicketOrderInScope(req, getSupabaseAdmin?.(), orderId)
        assertValidationEnabled(await platformSettingsRepo().get(), 'ticket')
        const result = await repo().reject(orderId, req.validatedBody.reason, actor(req))
        await notifyTicketRejected(result?.order, req.validatedBody.reason)
        res.json(result)
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Cancelar una orden manual: la aprobada pierde sus QR (dejan de abrir la
   * puerta) y la abierta libera el cupo que retenía. Si ya estaba acreditada,
   * el comprador recibe el motivo por mail. Mercado Pago no pasa por acá: se
   * cancela reembolsando desde MP, y el webhook revoca los QR. Es de Finanzas
   * (como reenviar): la puerta puede habilitar una entrada, no anular una venta
   * paga. Respeta el alcance por evento como reabrir/acreditar.
   */
  router.post(
    '/orders/:orderId/cancel',
    ...scopedFinanceWriteGuard,
    staffLimiter,
    validateBody(cancelOrderSchema),
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        await assertTicketOrderInScope(req, getSupabaseAdmin?.(), orderId)
        assertValidationEnabled(await platformSettingsRepo().get(), 'ticket')
        const result = await repo().cancel(orderId, req.validatedBody.reason || null, actor(req))
        await notifyTicketCancelled(result, req.validatedBody.reason).catch((error) =>
          logger.warn('email.ticket_cancelled_failed', { orderId, err: error }),
        )
        res.json(result)
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Reapertura de una orden que el vencimiento canceló con el comprobante ya
   * cargado. No acredita y no manda mail: la deja `pendiente` para que
   * Finanzas la apruebe o la rechace por el camino de siempre.
   */
  router.post(
    '/orders/:orderId/reopen',
    ...ticketDoorFinanceGuard,
    staffLimiter,
    validateBody(reopenOrderSchema),
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        await assertTicketOrderInScope(req, getSupabaseAdmin?.(), orderId)
        assertValidationEnabled(await platformSettingsRepo().get(), 'ticket')
        const result = await repo().reopen(orderId, req.validatedBody.reason, actor(req))
        res.json(result)
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Volver a aceptar lo que cerró una persona: una orden rechazada por error o
   * una que el staff canceló. Lo que venció el cron con comprobante va por
   * reabrir/acreditar (la RPC lo deriva). Revalida el cupo: si se vendió
   * mientras la orden estaba cerrada, falla con 409 y nada cambia. Reenvía la
   * entrada por mail y dice si salió, igual que acreditar. De Finanzas: puede
   * reactivar una venta que ya se había validado, sin comprobante nuevo.
   */
  router.post(
    '/orders/:orderId/reinstate',
    ...scopedFinanceWriteGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        await assertTicketOrderInScope(req, getSupabaseAdmin?.(), orderId)
        assertValidationEnabled(await platformSettingsRepo().get(), 'ticket')
        const result = await repo().reinstate(orderId, actor(req))
        const sent = await sendTicketConfirmation(result).catch((error) => {
          logger.warn('email.ticket_confirmation_failed', { orderId, err: error })
          return { status: 'failed' }
        })
        const mail = sent?.status === 'suppressed' ? 'suppressed' : confirmationMailStatus(sent)
        res.json({ ...result, mail })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Un paso: reabre y acredita la orden que el vencimiento canceló con el
   * comprobante cargado. El mail es el mismo de una aprobación común. Si el
   * comprador está desuscripto, la orden igual queda paga y la respuesta lo
   * dice para que Finanzas avise por otro canal.
   */
  router.post(
    '/orders/:orderId/settle',
    ...ticketDoorFinanceGuard,
    staffLimiter,
    validateBody(reopenOrderSchema),
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        await assertTicketOrderInScope(req, getSupabaseAdmin?.(), orderId)
        assertValidationEnabled(await platformSettingsRepo().get(), 'ticket')
        const result = await repo().settleCancelled(orderId, req.validatedBody.reason, actor(req))
        const sent = await sendTicketConfirmation(result).catch((error) => {
          logger.warn('email.ticket_confirmation_failed', {
            orderId: result?.order?.id,
            err: error,
          })
          return { status: 'failed' }
        })
        const mail = sent?.status === 'suppressed' ? 'suppressed' : confirmationMailStatus(sent)
        res.json({ ...result, mail })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Traza de una orden de entradas: compra, pagos, decisiones, mails y cada
   * paso en la puerta, en una sola línea de tiempo (`ticketOrderTrace.js`).
   * Lectura de Finanzas; sin DNI, QR ni código de puerta.
   */
  router.get('/orders/:orderId/trace', ...financeReadGuard, staffLimiter, async (req, res, next) => {
    try {
      const orderId = parseOrderId(req)
      const client = getSupabaseAdmin?.()
      if (!client) throw new HttpError(503, 'No se pudo leer la traza de la orden.')
      const found = await fetchTicketOrderTrace(client, orderId)
      if (!found) throw new HttpError(404, 'Orden no encontrada.')
      // `assertEventScope` exige `admin.checkin.execute`: un rol de Finanzas
      // global (sin evento asignado) que ve la orden en la lista de Cobros
      // recibía 403 al abrir su traza. Ese caso pasa; cualquier cuenta atada a
      // uno o más eventos sigue con la regla de siempre.
      const user = req.auth.user ?? {}
      const globalFinance =
        !req.eventScope &&
        !hasPermission(user, 'admin.checkin.execute') &&
        !user.eventScoped &&
        !isEventScopedRole(user) &&
        !user.eventId &&
        !user.eventSlug
      if (!globalFinance) assertEventScope(req, found.eventId)
      res.json({ trace: found.trace })
    } catch (error) {
      next(error)
    }
  })

  router.get(
    '/orders/:orderId/proof-url',
    ...ticketDoorProofGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const proofOrderId = parseOrderId(req)
        await assertTicketOrderInScope(req, getSupabaseAdmin?.(), proofOrderId)
        res.json({ url: await repo().proofUrl(proofOrderId) })
      } catch (error) {
        next(error)
      }
    },
  )

  router.get(
    '/orders/:orderId/proof',
    ...ticketDoorProofGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const orderId = parseOrderId(req)
        const supabase = getSupabaseAdmin?.()
        if (!supabase) {
          throw new HttpError(503, 'Supabase no está configurado en el servidor.')
        }
        await assertTicketOrderInScope(req, supabase, orderId)

        const path = await repo().proofPath(orderId)
        void touchProofAccessed(supabase, {
          table: 'ticket_orders',
          orderId,
        }).catch(() => {})

        await sendPortraitBinary({
          req,
          res,
          client: supabase,
          path,
          bucket: PROOF_BUCKET,
          cacheControl: 'private, max-age=300, stale-while-revalidate=60',
        })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Lista de invitados del evento (prensa, sponsors, staff externo): entradas
   * sin cargo con QR propio, que la puerta escanea igual que cualquier otra.
   * Es una decisión de la organización del evento, no de Finanzas: la guarda
   * es `admin.events.write`, la misma que las excepciones de acceso.
   */
  router.get(
    '/guests/:eventSlug',
    ...ticketAccessOverrideGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        res.set('Cache-Control', 'private, no-store')
        res.json({ guests: await repo().listGuestOrders(eventId) })
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/guests/:eventSlug',
    ...ticketAccessOverrideGuard,
    staffLimiter,
    validateBody(issueGuestTicketsSchema),
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const { ticketTypeId, label, guests, sendEmail } = req.validatedBody
        const result = await repo().issueGuestTickets(
          { eventSlug: req.params.eventSlug, ticketTypeId, guests, label: label || null },
          actor(req),
        )
        const issued = Array.isArray(result?.issued) ? result.issued : []
        let emailed = 0
        let emailFailed = 0
        if (sendEmail) {
          // De a pocos: una planilla de 200 invitados no puede abrir 200
          // envíos a Brevo a la vez, ni frenar la respuesta si uno falla.
          for (let index = 0; index < issued.length; index += 5) {
            const batch = issued
              .slice(index, index + 5)
              .filter((item) => item?.order?.buyer_email)
            const settled = await Promise.allSettled(
              batch.map((item) => sendTicketConfirmation({ ...item, duplicate: false })),
            )
            for (const outcome of settled) {
              if (outcome.status === 'fulfilled' && outcome.value?.status === 'sent') {
                emailed += 1
                continue
              }
              emailFailed += 1
              logger.warn('email.guest_ticket_failed', {
                status: outcome.status === 'fulfilled' ? outcome.value?.status : 'rejected',
                err: outcome.reason,
              })
            }
          }
        }
        res.status(201).json({ ...result, emailed, emailFailed })
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * QR de las cortesías vigentes del evento, para armar su PDF en el panel.
   * La lista (`GET /guests/:eventSlug`) no los trae a propósito: acá se piden
   * solo los de las invitaciones elegidas, con el mismo permiso que emitirlas,
   * y cada entrega queda en la auditoría (quién, cuántas). Sin rastro no se
   * entregan: si la auditoría falla, falla la descarga.
   *
   * Solo cortesías de ESTE evento, acreditadas y con la entrada sin usar: un
   * QR ya usado o dado de baja no abre nada y no tiene sentido reenviarlo.
   */
  router.post(
    '/guests/:eventSlug/passes',
    ...ticketAccessOverrideGuard,
    staffLimiter,
    validateBody(guestPassesSchema),
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const orderIds = [...new Set(req.validatedBody.orderIds)]
        const passes = await repo().listGuestPasses(eventId, orderIds)
        await repo().recordAudit({
          action: 'ticket.guest_passes_exported',
          entityType: 'event',
          entityId: eventId,
          actorId: actor(req),
          metadata: {
            eventSlug: req.params.eventSlug,
            requested: orderIds.length,
            orders: new Set(passes.map((pass) => pass.orderId)).size,
            tickets: passes.length,
          },
        })
        res.set('Cache-Control', 'private, no-store')
        res.json({ passes })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Entrada de prueba para quien opera el panel: una cortesía rotulada
   * "Prueba", a su nombre y asignada a su cuenta, así la ve en "Mis tickets" y
   * puede recorrer QR → puerta sin cobrar nada. No sale por mail. Ocupa cupo
   * como cualquier invitado hasta que se la da de baja desde la lista.
   */
  // Pedido de entrada de prueba en curso, por cuenta y evento: un doble envío
  // que llega a la misma instancia no emite dos (el panel ya bloquea el botón).
  const testTicketsInFlight = new Set()

  router.post(
    '/guests/:eventSlug/test',
    ...ticketAccessOverrideGuard,
    staffLimiter,
    validateBody(testTicketSchema),
    async (req, res, next) => {
      let lockKey = null
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const staffId = req.auth?.user?.id
        if (!staffId) throw new HttpError(401, 'No autenticado.')
        const eventSlug = req.params.eventSlug
        lockKey = `${staffId}:${eventSlug}`
        if (testTicketsInFlight.has(lockKey)) {
          lockKey = null
          throw new HttpError(409, 'Ya se está generando tu entrada de prueba.', {
            code: 'test_ticket_in_flight',
          })
        }
        testTicketsInFlight.add(lockKey)
        const eventId = await repo().resolveEventIdBySlug(eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const ticketTypeId =
          req.validatedBody.ticketTypeId ?? (await repo().firstActiveTicketTypeId(eventId))
        if (!ticketTypeId) {
          throw new HttpError(409, 'El evento no tiene tipos de entrada activos.')
        }
        const fullName = staffTicketName(req.auth.user)
        let issued = null
        // Sólo se reintenta si el DNI sintético chocó con uno que ya tiene
        // entrada en el evento. Cualquier otro motivo no se arregla con otro DNI.
        for (let attempt = 0; attempt < 3 && !issued; attempt += 1) {
          const result = await repo().issueGuestTickets(
            {
              eventSlug,
              ticketTypeId,
              guests: [{ fullName, dni: testTicketDni(), email: '' }],
              label: TEST_TICKET_LABEL,
            },
            actor(req),
          )
          issued = Array.isArray(result?.issued) ? (result.issued[0] ?? null) : null
          const skipped = Array.isArray(result?.skipped) ? result.skipped : []
          if (!issued && !skipped.some((item) => item?.reason === 'already_has_ticket')) break
        }
        if (!issued?.order?.id) {
          throw new HttpError(409, 'No se pudo generar la entrada de prueba. Probá de nuevo.')
        }
        try {
          // Dueña: la cuenta que va a mirar "Mis tickets". Un staff que también
          // es atleta navega su perfil en modo atleta: ahí manda esa cuenta,
          // pero sólo si es la MISMA persona (mismo mail). En una compu
          // compartida con otro atleta logueado, queda en la cuenta de staff.
          const browsing = await ticketAccountFromRequest(req).catch(() => null)
          const staffEmail = String(req.auth.user.email ?? '').trim().toLowerCase()
          const account =
            browsing?.kind === 'athlete' && browsing.email && browsing.email === staffEmail
              ? browsing
              : { kind: 'staff', id: staffId }
          await repo().assignOrderOwner(issued.order.id, account)
          const window = await repo().openTestTicketWindow(issued.order.id, TEST_TICKET_HOURS)
          res.status(201).json({ order: issued.order, tickets: issued.tickets ?? [], ...window })
        } catch (error) {
          // Sin dueño o sin vigencia es una cortesía huérfana ocupando cupo:
          // se da de baja antes de devolver el error.
          await repo()
            .cancel(issued.order.id, 'Entrada de prueba incompleta', actor(req))
            .catch((cancelError) =>
              logger.warn('ticket.test_ticket_cleanup_failed', {
                orderId: issued.order.id,
                err: cancelError,
              }),
            )
          throw error
        }
      } catch (error) {
        next(error)
      } finally {
        if (lockKey) testTicketsInFlight.delete(lockKey)
      }
    },
  )

  /**
   * Dar de baja una invitación desde el mismo panel donde se cargó. Sólo
   * órdenes de cortesía de este evento: el resto de las cancelaciones pasa
   * por Cobros, con el permiso de Finanzas.
   */
  router.post(
    '/guests/:eventSlug/:orderId/cancel',
    ...ticketAccessOverrideGuard,
    staffLimiter,
    validateBody(guestCancelSchema),
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const orderId = parseOrderId(req)
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const order = await repo().findOrderSummary(orderId)
        if (!order || order.event_id !== eventId || order.manual_payment_channel !== 'courtesy') {
          throw new HttpError(404, 'Invitación no encontrada en este evento.')
        }
        const result = await repo().cancel(orderId, req.validatedBody.reason, actor(req))
        await notifyTicketCancelled(result, req.validatedBody.reason).catch((error) =>
          logger.warn('email.ticket_cancelled_failed', { orderId, err: error }),
        )
        res.json(result)
      } catch (error) {
        next(error)
      }
    },
  )

  router.get('/', ...scopedTicketsViewGuard, staffLimiter, async (req, res, next) => {
    try {
      const eventSlug = String(req.query.eventSlug ?? '')
      if (!eventSlug) throw new HttpError(400, 'Falta eventSlug.')
      assertEventSlugScope(req, eventSlug)
      const rows = await repo().listForEvent(eventSlug)
      let generations = new Map()
      if (typeof repo().orderCredentialGenerations === 'function') {
        try {
          generations = await repo().orderCredentialGenerations(
            (Array.isArray(rows) ? rows : []).map((row) => row?.order?.id),
          )
        } catch (error) {
          logger.warn('ticket.open_key_generation_failed', { err: error })
        }
      }
      res.json({ tickets: attachStaffBuyerOpenKeys(rows, generations) })
    } catch (error) {
      next(error)
    }
  })

  router.put(
    '/:ticketId/access-override',
    ...lastingWindowGuard,
    staffLimiter,
    validateBody(ticketAccessOverrideSchema),
    async (req, res, next) => {
      try {
        const canLast =
          hasPermission(req.auth.user, 'admin.events.write') ||
          (hasPermission(req.auth.user, 'admin.checkin.override') &&
            hasPermission(req.auth.user, 'admin.event_team.write'))
        if (!canLast) {
          throw new HttpError(403, 'No tenés permisos para dejar una vigencia individual.')
        }
        const ticketId = z.string().uuid().parse(req.params.ticketId)
        const ticket = await repo().resolveTicketById?.(ticketId)
        if (!ticket) throw new HttpError(404, 'Entrada no encontrada.')
        assertEventScope(req, ticket.event_id ?? ticket.eventId)
        const { reason, ...override } = req.validatedBody
        const who = reason ? `${actor(req)} · motivo: ${reason}` : actor(req)
        const result = await repo().setAccessOverride(ticketId, override, who)
        res.json(result)
      } catch (error) {
        next(error)
      }
    },
  )
  /**
   * Credencial de socio para el scanner de staff. La proyección pública dejó
   * de exponer el documento (el member_code es enumerable, así que devolver
   * PII ahí era una fuga), pero en la puerta el operador tiene que cotejar el
   * DNI físico contra el registro. Detrás de admin.checkin.execute y del mismo
   * alcance de evento que el resto del portal.
   */
  router.get('/credentials/:code', ...doorGuard, staffLimiter, async (req, res, next) => {
    try {
      const eventSlug = req.query.eventSlug ? String(req.query.eventSlug) : null
      // La RPC no filtra por evento (solo usa eventSlug para adjuntar la
      // inscripción); el scope tiene que exigirse siempre, no solo cuando el
      // caller decide mandar eventSlug, o una cuenta de puerta acotada a un
      // evento podría omitirlo y leer la credencial de cualquier socio.
      assertEventSlugScope(req, eventSlug)
      const code = String(req.params.code)
      // El QR lleva un token opaco; el número de socio es correlativo y con él
      // se podía recorrer el padrón. Si se dicta, pasa por el freno de intentos.
      const accountKey = isMemberCodeInput(code) ? String(req.auth?.user?.id ?? '') : ''
      if (!memberCodeAttempts.check(accountKey).ok) {
        throw new HttpError(429, 'Demasiados números de socio sin inscripción. Esperá un momento.')
      }
      // Cada escaneo de competidor espera esta respuesta: las lecturas que no
      // dependen entre sí van en paralelo en vez de en fila.
      const [credential, zoneScope] = await Promise.all([
        athleteRepo()
          .staffCredential(code, eventSlug)
          .catch((error) => {
            if (error?.status === 404) memberCodeAttempts.record(accountKey, false)
            throw error
          }),
        scannerZoneScope(req),
      ])
      // Sin evento no hay inscripción que buscar: la respuesta sale recortada
      // (sin DNI, nacimiento ni foto) y alcanza con que la credencial exista.
      // Si no, cada consulta válida de un admin contaba como fallo.
      await memberCodeAttempts.record(
        accountKey,
        eventSlug ? Boolean(credential?.registration) : Boolean(credential),
      )
      const scoped = await withRegistrationExtras(credential, zoneScope)
      res.json({ ...limitCredentialIdentity(scoped), serverNow: new Date().toISOString() })
    } catch (error) {
      next(error)
    }
  })

  /**
   * Foto del competidor para cotejar la cara en la puerta: el freno a un QR
   * reenviado por captura. Mismo guard y alcance que la credencial, y sólo si
   * la persona tiene inscripción en el evento del puesto (la misma regla que
   * recorta DNI y nacimiento en `limitCredentialIdentity`). Sin evento no hay
   * foto: no es un buscador de retratos.
   */
  router.get('/credentials/:code/portrait', ...doorGuard, staffLimiter, async (req, res, next) => {
    try {
      const eventSlug = req.query.eventSlug ? String(req.query.eventSlug) : null
      if (!eventSlug) throw new HttpError(400, 'Falta el evento del puesto.')
      assertEventSlugScope(req, eventSlug)
      const code = String(req.params.code)
      const accountKey = isMemberCodeInput(code) ? String(req.auth?.user?.id ?? '') : ''
      if (!memberCodeAttempts.check(accountKey).ok) {
        throw new HttpError(429, 'Demasiados números de socio sin inscripción. Esperá un momento.')
      }
      const credential = await athleteRepo()
        .staffCredential(code, eventSlug)
        .catch((error) => {
          if (error?.status === 404) return null
          throw error
        })
      await memberCodeAttempts.record(accountKey, Boolean(credential?.registration))
      const path = credential?.registration ? credential?.athlete?.photo_path : null
      if (!path) throw new HttpError(404, 'Sin foto.')
      const supabase = getSupabaseAdmin?.()
      if (!supabase) throw new HttpError(503, 'Supabase no está configurado en el servidor.')
      await sendPortraitBinary({
        req,
        res,
        client: supabase,
        path,
        cacheControl: 'private, max-age=300, stale-while-revalidate=60',
      })
    } catch (error) {
      next(error)
    }
  })
  /**
   * Lista offline de un evento (la misma para el escáner del panel y el
   * puesto de Seguridad): ETag por revisión, tokens de atleta y documentos
   * como huellas (protectCheckinAllowlist). Quien llama ya validó el alcance.
   */
  async function sendCheckinAllowlist(req, res, eventSlug, { station = false } = {}) {
    const ticketRepo = repo()
    const revision =
      typeof ticketRepo.allowlistRevision === 'function'
        ? await ticketRepo.allowlistRevision(eventSlug)
        : null
    const cache = checkinAllowlistCache(
      eventSlug,
      revision ? `${revision}|${ALLOWLIST_SHAPE_REVISION}${station ? '|station1' : ''}` : revision,
      req.headers['if-none-match'],
    )
    if (cache.etag) {
      res.set('ETag', cache.etag)
      res.set('Cache-Control', PRIVATE_REVALIDATE_CACHE)
      if (cache.notModified) {
        res.status(304).end()
        return
      }
    }
    const allowlist = await ticketRepo.allowlist(eventSlug)
    const protectedList = protectCheckinAllowlist(allowlist, eventSlug)
    const body = {
      // El puesto no lleva documentos ni números de socio (no los busca).
      ...(station ? stationCheckinAllowlist(protectedList) : protectedList),
      competitorDoorWindow: await allowlistDoorWindow(ticketRepo, allowlist),
      serverNow: new Date().toISOString(),
    }
    // Firma aparte, sin tocar los campos: un puesto que no la conoce la ignora.
    let manifestSignature = null
    try {
      manifestSignature = await signCheckinManifest(signingKeys(), body, { eventSlug, revision })
    } catch (error) {
      logger.warn('checkin.manifest_sign_failed', { message: error?.message })
    }
    res.json(manifestSignature ? { ...body, manifestSignature } : body)
  }

  router.get('/allowlist/:eventSlug', ...doorGuard, staffLimiter, async (req, res, next) => {
    try {
      const eventSlug = req.params.eventSlug
      assertEventSlugScope(req, eventSlug)
      await sendCheckinAllowlist(req, res, eventSlug)
    } catch (error) {
      next(error)
    }
  })
  /**
   * Puesto que queda escrito en `check_ins` y en la auditoría. Si la cuenta
   * tiene zona asignada manda el nombre de la zona: un dispositivo no puede
   * declararse en otra puerta. El valor del cuerpo sólo vale para cuentas sin
   * zona (administración), y se sanea: sin caracteres de control y acotado.
   */
  function resolveGateLabel(req) {
    const zoneName = req.auth?.user?.securityZone?.name
    if (zoneName) return zoneName
    const declared = typeof req.body?.gate === 'string' ? req.body.gate : ''
    const cleaned = declared
      .replace(/\p{Cc}/gu, '')
      .trim()
      .slice(0, 80)
    return cleaned || 'Puerta'
  }

  /**
   * Alcance de la zona de quien escanea. Es lo que decide qué credencial abre
   * qué puesto: la de ENTRENADOR entra al calentamiento y la de espectador no.
   * El alcance sale de la cuenta, nunca del cuerpo del request -- si lo mandara
   * el cliente, cualquiera abriría cualquier zona diciendo que está en ella.
   * Sin zona asignada devuelve null y la RPC no valida, que es el
   * comportamiento anterior.
   */
  /**
   * Suma a la credencial de un competidor si hoy entra a la entrada en calor
   * (compite hoy, entrena a alguien que compite hoy o no tiene día asignado).
   * Sólo por esta vía de staff: dice a quién entrena, y eso no va al QR público.
   * En la entrada en calor el ingreso que cuenta es el de esa zona, no el de la
   * puerta: si no, quien entró por la puerta se leía "ya ingresó".
   */
  async function warmupPatch(registrationId, zoneScope) {
    if (typeof repo().registrationWarmupAccess !== 'function') return null
    const warmup = await repo().registrationWarmupAccess(registrationId)
    if (!warmup) return null
    return zoneScope === 'athletes_coaches' ? { warmup, check_in: warmup.check_in ?? null } : { warmup }
  }

  /**
   * Suma quién entrena al competidor (validado en el pesaje o declarado en su
   * perfil). Sólo por esta vía de staff, igual que la entrada en calor. Si la
   * lectura falla la credencial sale igual: la puerta no se traba por un dato
   * informativo.
   */
  async function coachesPatch(registrationId) {
    if (typeof repo().registrationCoaches !== 'function') return null
    try {
      const coaches = await repo().registrationCoaches(registrationId)
      return coaches ? { coaches } : null
    } catch (error) {
      console.warn('No se pudo leer el entrenador de la credencial:', error?.message)
      return null
    }
  }

  /**
   * Suma las fechas en que la credencial del competidor abre la puerta, para
   * que el escáner diga "el torneo arranca el…" / "ya terminó" antes de tocar
   * Registrar. Informativo y best-effort: quien decide es el check-in.
   */
  /**
   * Fechas del torneo para que el puesto sin señal niegue a un competidor fuera
   * de ellas (lo que online corta `staff_check_in_registration`). La ventana es
   * del evento, igual para cada inscripción: se lee con la primera. Si falla, la
   * lista sale igual y el puesto decide como antes.
   */
  async function allowlistDoorWindow(ticketRepo, allowlist) {
    const registrationId = allowlist?.registrations?.[0]?.registrationId
    if (!registrationId || typeof ticketRepo.registrationDoorWindow !== 'function') return null
    try {
      return (await ticketRepo.registrationDoorWindow(registrationId)) ?? null
    } catch (error) {
      console.warn('allowlist: no se pudieron leer las fechas del torneo:', error?.message)
      return null
    }
  }

  async function doorWindowPatch(registrationId) {
    if (typeof repo().registrationDoorWindow !== 'function') return null
    try {
      const doorWindow = await repo().registrationDoorWindow(registrationId)
      return doorWindow ? { door_window: doorWindow } : null
    } catch (error) {
      console.warn('No se pudieron leer las fechas del torneo de la credencial:', error?.message)
      return null
    }
  }

  /** Las tres lecturas de la inscripción, en paralelo. */
  async function withRegistrationExtras(credential, zoneScope) {
    const registrationId = credential?.registration?.id
    if (!registrationId) return credential
    const patches = await Promise.all([
      warmupPatch(registrationId, zoneScope),
      coachesPatch(registrationId),
      doorWindowPatch(registrationId),
    ])
    return { ...credential, registration: Object.assign({}, credential.registration, ...patches) }
  }

  /**
   * Zonas del evento con su gente asignada, para el estado por área del
   * pulso. Si Prisma falla, el tablero sigue con las áreas que salen de las
   * respuestas: es contexto, no puede tirar Métricas.
   */
  async function pulseZones(eventSlug) {
    try {
      const zones = await getPrisma().eventSecurityZone.findMany({
        where: { eventSlug },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: {
          name: true,
          shiftStart: true,
          shiftEnd: true,
          members: {
            where: { status: 'active' },
            select: {
              id: true,
              email: true,
              profile: { select: { displayName: true, firstName: true, lastName: true } },
            },
          },
        },
      })
      return zones.map((zone) => ({
        name: zone.name,
        shiftStart: zone.shiftStart,
        shiftEnd: zone.shiftEnd,
        members: zone.members.map((member) => ({
          id: member.id,
          name:
            member.profile?.displayName ||
            [member.profile?.firstName, member.profile?.lastName].filter(Boolean).join(' ').trim() ||
            member.email,
        })),
      }))
    } catch (error) {
      console.warn('[pulse] no se pudieron leer las zonas del evento', error?.message ?? error)
      return []
    }
  }

  async function scannerZoneScope(req) {
    const zoneId = req.auth?.user?.securityZoneId
    if (!zoneId) return null
    const zone = await getPrisma().eventSecurityZone.findUnique({
      where: { id: zoneId },
      select: { scope: true },
    })
    // El control de ingreso (segunda puerta) valida como la puerta general.
    return checkinZoneScope(zone?.scope ?? null)
  }

  /**
   * Telemetría de escaneos que el navegador resolvió y que nunca llegaron a
   * `POST /checkin/:qrToken` -- el operador vio "vencido" o "zona incorrecta"
   * y nunca tocó Registrar ingreso. El servidor no confía en nada del cuerpo
   * salvo el outcome (enum cerrado) y el token: evento, puerta, zona y actor
   * SIEMPRE se resuelven de la cuenta autenticada, nunca del payload -- si no,
   * cualquier dispositivo podría escribir telemetría de otro evento o
   * atribuírsela a otra puerta. Estas filas quedan `evidence: 'operator'`,
   * nunca `'server'`: son lo que el dispositivo dice haber visto, no lo que
   * la base confirmó.
   *
   * Registrada ANTES de `/checkin/:qrToken`: Express matchea por orden de
   * alta, y `:qrToken` capturaría literalmente "scan-events" como si fuera
   * un token si esta ruta quedara después.
   */
  /**
   * "El QR no escanea": el guardia tipea el número impreso en la entrada o el
   * DNI y esto devuelve la(s) credencial(es) de ESTE evento que coinciden. No
   * registra el ingreso ni decide nada: el cliente sigue con el token por el
   * mismo camino que un escaneo, así pago, vigencia, zona y uso único se
   * validan igual que con la cámara.
   *
   * Registrada antes de `/checkin/:qrToken` (Express matchea por orden de alta).
   */
  router.post(
    '/checkin/lookup',
    ...doorGuard,
    doorCodeLookupLimiter,
    validateBody(checkinLookupSchema),
    async (req, res, next) => {
      try {
        const { eventSlug, ticketCode, dni } = req.validatedBody
        assertEventSlugScope(req, eventSlug)
        // Número de compra probado al azar: suma al mismo freno que el código
        // dictado (auditoría 10/12). El DNI tiene el suyo en el limitador.
        const accountKey = req.auth?.user?.id ? String(req.auth.user.id) : ''
        if (ticketCode && !doorCodeAttempts.check(accountKey).ok) {
          throw new HttpError(429, 'Demasiados códigos incorrectos. Esperá un momento y reintentá.')
        }
        const eventId = await repo().resolveEventIdBySlug(eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const found = await repo().lookupCheckinCredentials(eventId, {
          ticketCode: ticketCode ?? null,
          dni: dni ?? null,
        })
        if (ticketCode) await doorCodeAttempts.record(accountKey, found.length > 0)
        // El código dictado no viaja: la mesa no lo usa (sigue por el QR) y es
        // una segunda forma de entrar con esa entrada (auditoría 10/12).
        const matches = found.map(({ gateCode: _gateCode, ...match }) => match)
        // Rastro de búsquedas sin coincidencia: es la señal de alguien probando
        // códigos al azar. Sin el valor buscado (un DNI no va a los logs).
        if (matches.length === 0) {
          logger.info('checkin.lookup_miss', {
            eventId,
            kind: ticketCode ? 'ticket_code' : 'dni',
            actor: req.auth?.user?.id ?? null,
            gate: req.auth?.user?.securityZone?.name ?? null,
          })
        }
        res.set('Cache-Control', 'private, no-store')
        res.json({ matches })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/checkin/scan-events',
    ...doorGuard,
    scanTelemetryLimiter,
    validateBody(reportScanTelemetrySchema),
    async (req, res, next) => {
      try {
        const { eventSlug, deviceId, attempts } = req.validatedBody
        assertEventSlugScope(req, eventSlug)
        const eventId = await repo().resolveEventIdBySlug(eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')

        const gate = req.auth?.user?.securityZone?.name || null
        const zoneScope = await scannerZoneScope(req)
        const actorLabel = scanActor(req)
        // Los prefijos `station:` y `paper:` los pone el servidor (cola del
        // puesto y planilla): el tablero los cuenta aparte. Un teléfono no los
        // puede usar para hacerse pasar por otro canal (auditoría 10/12).
        const reportedDevice = /^(station|paper):/i.test(deviceId) ? `panel:${deviceId}`.slice(0, 120) : deviceId

        const resolvedTickets = await Promise.all(
          attempts.map((attempt) =>
            attempt.kind === 'ticket' &&
            attempt.qrToken &&
            attempt.outcome !== 'not_found' &&
            attempt.outcome !== 'invalid'
              ? repo().resolveTicketByQrToken(attempt.qrToken)
              : Promise.resolve(null),
          ),
        )

        const rows = attempts.map((attempt, index) => {
          const resolvedTicket = resolvedTickets[index]
          return {
            eventId,
            // Un ingreso lo afirma sólo el servidor ('checked_in' con evidencia
            // 'server'). Lo que reporta el teléfono es, como mucho, una lectura
            // lista para confirmar: si dijera 'checked_in', se podían inventar
            // ingresos en el rastro y en el tablero (auditoría 10/12).
            outcome: attempt.outcome === 'checked_in' ? 'ready' : attempt.outcome,
            kind: attempt.kind,
            evidence: 'operator',
            ticketId: resolvedTicket?.event_id === eventId ? resolvedTicket.id : null,
            qrToken: attempt.kind === 'ticket' ? attempt.qrToken : null,
            gate,
            zoneScope,
            actorLabel,
            deviceId: reportedDevice,
            clientId: attempt.clientId,
            offline: attempt.offline,
            scannedAt: attempt.scannedAt,
            metadata:
              resolvedTicket?.event_id === eventId
                ? ticketScanValidityMetadata(resolvedTicket)
                : {},
          }
        })

        if (!(await recordScanEvents(getSupabaseAdmin?.(), rows))) {
          throw new HttpError(503, 'No se pudo guardar el seguimiento de escaneos.')
        }
        res.status(202).json({ accepted: rows.length })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Historial de UN QR para quien lo tiene delante: si ya ingresó, cuándo y por
   * qué puerta, y cuántos intentos hubo después. Es lo que distingue un error de
   * una copia. POST y no GET porque el token es una credencial al portador y no
   * debe quedar en la URL de los logs.
   *
   * No devuelve actor, dispositivo ni DNI (ver `summarizeScanTrail`). Registrada
   * antes de `/checkin/:qrToken`: Express matchea por orden de alta y
   * `:qrToken` capturaría literalmente "trail".
   */
  router.post(
    '/checkin/trail',
    ...doorGuard,
    staffLimiter,
    validateBody(scanTrailSchema),
    async (req, res, next) => {
      try {
        const { eventSlug, qrToken } = req.validatedBody
        assertEventSlugScope(req, eventSlug)
        const eventId = await repo().resolveEventIdBySlug(eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        res.set('Cache-Control', 'private, no-store')
        res.json({ trail: await fetchScanTrail(getSupabaseAdmin?.(), { eventId, qrToken }) })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Parte de incidente cargado desde el puesto. Evento, puesto y autor salen de
   * la cuenta autenticada, nunca del cuerpo.
   */
  router.post(
    '/checkin/incidents',
    ...doorGuard,
    staffLimiter,
    validateBody(reportIncidentSchema),
    async (req, res, next) => {
      try {
        const { eventSlug, kind, note, qrToken } = req.validatedBody
        assertEventSlugScope(req, eventSlug)
        const eventId = await repo().resolveEventIdBySlug(eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')

        // El ticket se referencia por FK sólo si pertenece a este evento: un
        // token de otro evento no puede colgar un parte acá.
        const resolvedTicket = qrToken ? await repo().resolveTicketByQrToken(qrToken) : null
        const ticketId = resolvedTicket?.event_id === eventId ? resolvedTicket.id : null

        const incident = await incidentRepo().report({
          eventId,
          kind,
          note,
          qrToken,
          ticketId,
          gate: req.auth?.user?.securityZone?.name || null,
          zoneScope: await scannerZoneScope(req),
          reportedBy: actor(req),
        })
        res.status(201).json({ incident })
      } catch (error) {
        next(error)
      }
    },
  )

  router.get(
    '/checkin/incidents/:eventSlug',
    ...scanAuditGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const status = ['open', 'resolved'].includes(req.query.status)
          ? String(req.query.status)
          : null
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        res.set('Cache-Control', 'private, no-store')
        res.json({ incidents: await incidentRepo().listForEvent(eventId, { status }) })
      } catch (error) {
        next(error)
      }
    },
  )

  router.post(
    '/checkin/incidents/:eventSlug/:incidentId/resolve',
    ...ticketAccessOverrideGuard,
    staffLimiter,
    validateBody(resolveIncidentSchema),
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const parsedId = z.string().uuid().safeParse(req.params.incidentId)
        if (!parsedId.success) throw new HttpError(400, 'Incidente inválido.')
        const incidentId = parsedId.data
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const incident = await incidentRepo().resolve(eventId, incidentId, {
          resolvedBy: actor(req),
          resolutionNote: req.validatedBody.resolutionNote,
        })
        res.json({ incident })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Pulso del equipo: "¿Está todo OK?" cada 40 min desde la puerta. Evento y
   * autor salen de la sesión. Idempotente por el id que genera el teléfono:
   * reintentos y la cola sin señal nunca duplican una respuesta.
   */
  router.post(
    '/checkin/pulse',
    ...pulseGuard,
    staffLimiter,
    validateBody(staffPulseSchema),
    async (req, res, next) => {
      try {
        const body = req.validatedBody
        assertEventSlugScope(req, body.eventSlug)
        const eventId = await repo().resolveEventIdBySlug(body.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const user = req.auth.user
        const result = await pulseRepo().record({
          ...body,
          eventId,
          accountId: user.id,
          accountLabel: scanActor(req),
          role: user.roleLabel ?? user.accessRole?.name ?? user.role ?? null,
          gate: user.securityZone?.name ?? null,
        })
        res.status(result.duplicate ? 200 : 201).json({ pulse: result })
      } catch (error) {
        next(error)
      }
    },
  )

  /** Tablero del pulso para la pestaña Métricas: mismo guard que el Command Center. */
  router.get(
    '/checkin/pulse/:eventSlug',
    ...scanReportGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const hours = req.query.hours === undefined ? 8 : Number(req.query.hours)
        if (!Number.isSafeInteger(hours) || hours < 1 || hours > 24) {
          throw new HttpError(400, 'El pulso se mira entre 1 y 24 horas.')
        }
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const [rawSummary, zones] = await Promise.all([
          // La versión vigente es la de este deploy: el front y la API salen
          // del mismo commit (el teléfono manda el suyo, VITE_PLU_BUILD_ID).
          pulseRepo().summary(eventId, {
            windowHours: hours,
            currentRelease: process.env.VERCEL_GIT_COMMIT_SHA || null,
          }),
          pulseZones(req.params.eventSlug),
        ])
        const now = Date.parse(rawSummary.serverNow) || Date.now()
        const summary = applyZoneShifts(rawSummary, zones, now)
        const areas = summarizePulseAreas(summary.people, summary.openIssues, zones, now)
        res.set('Cache-Control', 'private, no-store')
        res.json({
          ...summary,
          totals: { ...summary.totals, silentAreas: areas.filter((area) => area.state === 'silent').length },
          areas,
        })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * El teléfono relee el último pedido cuando le llega el aviso
   * `pulse-request` (o al reconectar). Lo puede leer todo el que contesta.
   */
  router.get(
    '/checkin/pulse/:eventSlug/request',
    ...pulseGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const request = await pulseRepo().latestRequest(eventId)
        res.set('Cache-Control', 'no-store')
        // La hora del servidor deja que el teléfono compare el pedido con su
        // propio reloj aunque esté corrido.
        res.json({ request, serverNow: new Date().toISOString() })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * "Pedir chequeo ahora": la pregunta le llega en el momento a todo el equipo
   * de puerta del evento (aviso `pulse-request`). Dos pedidos en menos de 2 min
   * devuelven el mismo: nadie recibe la pregunta dos veces seguidas.
   */
  router.post(
    '/checkin/pulse/:eventSlug/request',
    ...scanReportGuard,
    staffLimiter,
    validateBody(pulseRequestSchema),
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const result = await pulseRepo().request(eventId, {
          requestedBy: scanActor(req),
          note: req.validatedBody.note,
        })
        res.status(result.recent ? 200 : 201).json(result)
      } catch (error) {
        next(error)
      }
    },
  )

  /** Cerrar un "No" ya atendido. Lo hace quien mira el tablero. */
  router.post(
    '/checkin/pulse/:eventSlug/:pulseId/resolve',
    ...scanReportGuard,
    staffLimiter,
    validateBody(resolveIncidentSchema),
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const parsedId = z.string().uuid().safeParse(req.params.pulseId)
        if (!parsedId.success) throw new HttpError(400, 'Respuesta inválida.')
        const eventId = await repo().resolveEventIdBySlug(req.params.eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const pulse = await pulseRepo().resolve(eventId, parsedId.data, {
          resolvedBy: scanActor(req),
          resolutionNote: req.validatedBody.resolutionNote,
        })
        res.json({ pulse })
      } catch (error) {
        next(error)
      }
    },
  )

  const doorCodeBodySchema = z.object({
    code: z.string().trim().min(1).max(80),
  })

  /**
   * Resuelve un código dictado (XXX-XXX) para el puesto que lo pide.
   *
   * El código es único en toda la base y corto a propósito, así que cuenta como
   * acierto sólo si la entrada es de un evento de esta cuenta: uno de otro
   * evento responde igual que uno inexistente (404) y suma al freno. Si no,
   * un "es de otro evento" confirmaba que el código existía y además
   * reiniciaba el contador de fallos.
   */
  async function resolveScannedDoorCode(req, gateCode) {
    const accountKey = req.auth?.user?.id ? String(req.auth.user.id) : ''
    if (!doorCodeAttempts.check(accountKey).ok) {
      throw new HttpError(429, 'Demasiados códigos incorrectos. Esperá un momento y reintentá.')
    }
    const qrToken = await repo().findQrTokenByGateCode(gateCode)
    const ticket = qrToken ? await repo().verify(qrToken) : null
    let allowed = false
    if (ticket) {
      try {
        await assertScannerEvent(req, verifiedTicketEventId(ticket), ticket?.event?.slug)
        allowed = true
      } catch (error) {
        // `event_not_assigned` es el mismo "otro evento" para una cuenta por
        // evento (organizador): si se propaga, el 403 confirma que el código
        // existe en otro evento y el fallo no suma al freno.
        if (!['event_scope', 'event_not_assigned'].includes(error?.details?.code)) throw error
      }
    }
    // Un XXX-XXX que no es de una entrada puede ser el de un atleta inscripto
    // en este evento (20280112100000). No es un fallo: no suma al freno y el
    // 404 lo dice, así la mesa pide su QR (`/door-code/athlete`) sólo en ese
    // caso. Un typo suma una vez, no dos.
    if (!allowed && (await isAthleteDoorCodeForEvent(req, gateCode))) {
      throw new HttpError(404, 'Entrada no encontrada.', { code: 'athlete_door_code' })
    }
    await doorCodeAttempts.record(accountKey, allowed)
    if (!allowed) {
      logger.info('checkin.door_code_miss', { userId: accountKey || null })
      throw new HttpError(404, 'Entrada no encontrada.')
    }
    return { qrToken, ticket }
  }

  async function isAthleteDoorCodeForEvent(req, gateCode) {
    const eventSlug = scannerEventSlugSchema.safeParse(req.body?.eventSlug)
    if (!eventSlug.success || !eventSlug.data) return false
    const found = await findAthleteByDoorCode(gateCode, eventSlug.data)
    if (!found?.registrationId || !found.eventId) return false
    try {
      await assertScannerEvent(req, found.eventId, null)
      return true
    } catch (error) {
      if (['event_scope', 'event_not_assigned'].includes(error?.details?.code)) return false
      throw error
    }
  }

  async function answerDoorCode(req, res, rawCode) {
    const gateCode = normalizeGateCode(rawCode)
    if (!gateCode) throw new HttpError(400, 'Código de puerta inválido.')
    const { qrToken } = await resolveScannedDoorCode(req, gateCode)
    res.json({ qrToken })
  }

  // El código va en el cuerpo: la URL queda en logs, historial y proxies.
  router.post(
    '/door-code',
    ...guard,
    doorCodeLookupLimiter,
    validateBody(doorCodeBodySchema),
    async (req, res, next) => {
      try {
        await answerDoorCode(req, res, req.validatedBody.code)
      } catch (error) {
        next(error)
      }
    },
  )


  const athleteDoorCodeBodySchema = z.object({
    code: z.string().trim().min(1).max(80),
    eventSlug: z.string().trim().min(1).max(200),
  })

  /**
   * La mesa, cuando un XXX-XXX no es de ninguna entrada: ¿es el código de un
   * atleta inscripto en ESTE evento? Devuelve el token de su QR y la mesa sigue
   * el camino de siempre (`resolveRegistrationScan`). Mismo freno y misma
   * respuesta para "no existe" y "es de otro evento" que en `/door-code`.
   */
  router.post(
    '/door-code/athlete',
    // Como `/checkin/preview`: la mesa también la opera un coordinador por
    // evento. Con `guard` le daba 403 y la mesa lo tomaba como sesión vencida.
    // `assertScannerEvent` vuelve a filtrar su evento.
    ...doorGuard,
    doorCodeLookupLimiter,
    validateBody(athleteDoorCodeBodySchema),
    async (req, res, next) => {
      try {
        const gateCode = normalizeGateCode(req.validatedBody.code)
        if (!gateCode) throw new HttpError(400, 'Código de puerta inválido.')
        const accountKey = req.auth?.user?.id ? String(req.auth.user.id) : ''
        if (!doorCodeAttempts.check(accountKey).ok) {
          throw new HttpError(429, 'Demasiados códigos incorrectos. Esperá un momento y reintentá.')
        }
        const eventSlug = req.validatedBody.eventSlug
        const found = await findAthleteByDoorCode(gateCode, eventSlug)
        let allowed = false
        if (found?.registrationId && found.eventId) {
          try {
            // Compara con el `eventSlug` del cuerpo (obligatorio): un atleta
            // inscripto en otro evento queda afuera igual que uno inexistente.
            await assertScannerEvent(req, found.eventId, null)
            allowed = true
          } catch (error) {
            if (!['event_scope', 'event_not_assigned'].includes(error?.details?.code)) throw error
          }
        }
        await doorCodeAttempts.record(accountKey, allowed)
        if (!allowed) {
          logger.info('checkin.door_code_miss', { userId: accountKey || null })
          throw new HttpError(404, 'Credencial no encontrada.')
        }
        res.set('Cache-Control', 'private, no-store')
        res.json({ credentialToken: found.credentialToken })
      } catch (error) {
        next(error)
      }
    },
  )

  const previewBodySchema = z.object({
    code: z.string().trim().min(1).max(500),
    eventSlug: scannerEventSlugSchema,
  })

  function stationResponse(_req, res, next) {
    res.set('Cache-Control', 'no-store')
    next()
  }

  // Seis bajadas cada 10 minutos por cuenta (regla de privacidad: no cambiar
  // el número). Se reserva antes de entregar y es compartido entre instancias:
  // con "chequear y contar después", pedidos simultáneos pasaban todos.
  const stationDoorListQuota = createSharedQuota({
    name: 'station-door-list-quota',
    max: 6,
    windowMs: 10 * 60_000,
  })

  async function stationEvent(req, eventSlug) {
    const user = req.auth.user
    if (user.role !== 'seguridad_plu_arg') {
      throw new HttpError(403, 'Este escáner requiere una cuenta de Seguridad.')
    }
    return requireOpenSecurityEvent(getSupabaseAdmin?.(), user, eventSlug)
  }

  const stationScanSchema = z.object({
    code: z.string().trim().min(1).max(500),
    // Id de este teléfono: queda en el rastro del ingreso en vivo, así un
    // PLU06 de la misma cuenta en otro teléfono no se toma por propio.
    deviceId: z.string().trim().min(1).max(120).optional(),
    eventSlug: z.string().trim().min(1).max(200),
    // `preview` identifica a la persona sin registrar el ingreso: Seguridad
    // coteja la ficha y confirma con un segundo envío sin `mode` (o `commit`),
    // que revalida todo desde cero. Sin `mode` es el ingreso directo de
    // siempre (molinete y puestos con la versión anterior).
    // `deny`: Seguridad tocó "No pasa" sobre la ficha. Identifica igual que el
    // preview y deja el rechazo en la auditoría (`denied_by_staff`), sin
    // registrar ingreso.
    // `reenter`: «Dejar reingresar» sobre quien ya entró hoy por la puerta.
    // No registra otro ingreso; queda en la auditoría (20280201100000).
    mode: z.enum(['preview', 'commit', 'deny', 'reenter']).optional(),
    // Un `DNI:<número>` sólo vale tipeado en la pestaña DNI, con el documento
    // en la mano. Leído por la cámara (un QR impreso con el número) el DNI
    // haría de credencial al portador: sin esta marca no se busca a nadie.
    // La exige el servidor para que una pestaña con la versión anterior no
    // pueda saltearla.
    dniEntry: z.enum(['typed']).optional(),
  })
  const opaqueCredential = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
  const stationSnapshot = (closesAt) => ({
    closesAt: closesAt?.toISOString() ?? null,
    serverNow: new Date().toISOString(),
  })

  /**
   * Busca la credencial sin esperar al evento: el puesto valida el evento y
   * ubica el QR en paralelo (dos idas a la base que antes eran en fila). Nada
   * de esto acredita; `matchStationCredential` decide recién con el evento
   * validado. Sólo lee.
   */
  /**
   * Código XXX-XXX de un atleta → su credencial en este evento. Sólo lee; no
   * toca el freno (lo registra quien decide si el evento coincide). Null si
   * no es de ningún atleta o la base todavía no tiene la tabla.
   */
  async function findAthleteByDoorCode(gateCode, eventSlug) {
    const credentialToken = await athleteRepo().findCredentialTokenByGateCode?.(gateCode)
    if (!credentialToken) return null
    const credential = await athleteRepo()
      .staffCredential(credentialToken, eventSlug)
      .catch((error) => {
        if (error.status !== 404) throw error
        return null
      })
    const registrationId = credential?.registration?.id ?? null
    const eventId = registrationId
      ? credential.registration.event_id ?? (await repo().getRegistrationEventId(registrationId))
      : null
    return { athleteDoor: true, credentialToken, registrationId, credential, eventId }
  }

  /**
   * Búsqueda por DNI del puesto (`DNI:<número>`, shared/stationDniCode.js).
   * Trae las credenciales vigentes de ESE DNI en el evento del puesto y las
   * resuelve como si se hubiera escaneado cada QR. No elige todavía: la
   * elección necesita el evento validado y la zona (`pickStationDniTarget`).
   * Nunca devuelve la lista al puesto.
   */
  async function lookupStationDni(req, eventSlug, { dni, via }) {
    if (!stationDniAttempts.check(req.auth.user.id).ok) {
      throw new HttpError(429, 'Demasiadas búsquedas por DNI. Esperá un momento.', { code: 'dni_lookup_throttled' })
    }
    const eventId = await repo().resolveEventIdBySlug(eventSlug)
    const matches = eventId ? await repo().lookupCheckinCredentials(eventId, { dni }) : []
    // En paralelo y en el orden de la búsqueda (12/12): la fila de la puerta
    // esperaba una lectura por credencial, una detrás de otra.
    const resolved = await Promise.all(
      matches
        .filter((match) => match?.code && match.status !== 'cancelada')
        .map((match) =>
          lookupStationCredential(req, eventSlug, match.code).catch((error) => {
            if (error.status === 400 || error.status === 404) return null
            throw error
          }),
        ),
    )
    const candidates = resolved.filter(Boolean)
    return { dniLookup: { via, fingerprint: dniFingerprint(dni) }, candidates }
  }

  // Si ninguna credencial del DNI pasa, se muestra el rechazo más útil para
  // la puerta: "ya ingresó" dice más que "otra zona".
  const DNI_FALLBACK_RANK = { already_used: 0, not_ready: 1, wrong_zone: 2 }

  /**
   * De las credenciales del DNI, la que sirve en esta puerta: la primera que
   * el preview no rechaza (un entrenador tiene Espectador para la tribuna y
   * ENTRENADOR para la entrada en calor; quien compró los dos días tiene dos
   * pases). Lee lo mismo que el preview, sin escribir. Cuenta en el freno
   * por cuenta: lo que no encuentra a nadie suma a los fallos.
   */
  async function pickStationDniTarget(req, event, zoneScope, located) {
    // Fuera de su ventana (la entrada del domingo, el sábado; la del sábado,
    // el domingo): sólo se elige si ninguna otra pasa. El preview no mira la
    // vigencia y la confirmación la rechazaba (PLU14/PLU15) aunque la persona
    // tuviera otra entrada que sí sirve hoy. Es un orden, no un rechazo: si
    // es la única, decide la confirmación como siempre.
    let outOfWindow = null
    // Las lecturas van en paralelo; la elección, en el orden de la búsqueda.
    const targets = (
      await Promise.all(
        located.candidates.map((found) =>
          matchStationCredential(req, event, found).catch((error) => {
            if (!error?.status || error.status >= 500) throw error
            return null
          }),
        ),
      )
    ).filter(Boolean)
    const verdicts = await Promise.all(
      targets.map(async (target) => {
        const person = target.registrationId
          ? await stationPerson(req, event, target).catch(() => null)
          : null
        const early = await stationPreviewVerdict(getSupabaseAdmin?.(), {
          target,
          ticket: { status: target.ticketStatus ?? null },
          zoneScope,
          person,
        })
        return { target, person, early }
      }),
    )
    let chosen = null
    let chosenRank = Infinity
    // Las que pasan, con el nombre de su titular: si son de personas
    // distintas (un DNI usado para otro, o mal cargado), no se elige ninguna.
    const usable = []
    const usableOutOfWindow = []
    for (const { target, person, early } of verdicts) {
      if (!early) {
        const name = target.registrationId ? person?.name : target.holder?.attendee_name
        if (target.ticketWindow && ticketOutsideWindow(target.ticketWindow)) {
          outOfWindow ??= target
          usableOutOfWindow.push(name)
          continue
        }
        usable.push(name)
        if (chosenRank !== -1) {
          chosen = target
          chosenRank = -1
        }
        continue
      }
      const rank = DNI_FALLBACK_RANK[early.outcome] ?? 3
      if (rank < chosenRank) {
        chosen = target
        chosenRank = rank
      }
    }
    if (chosenRank !== -1 && outOfWindow) chosen = outOfWindow
    await stationDniAttempts.record(req.auth.user.id, Boolean(chosen), located.dniLookup?.fingerprint ?? null)
    if (holderNamesDiverge(usable.length ? usable : usableOutOfWindow)) return { ambiguous: true }
    return chosen
  }

  async function lookupStationCredential(req, eventSlug, rawCode) {
    const dniLookup = parseStationDniCode(rawCode)
    if (dniLookup) return lookupStationDni(req, eventSlug, dniLookup)
    const prepared = prepareCheckinScan(rawCode)
    if (prepared.kind === 'door') {
      if (!doorCodeAttempts.check(req.auth.user.id).ok) {
        throw new HttpError(429, 'Demasiados códigos incorrectos. Esperá un momento.')
      }
      const qrToken = await repo().findQrTokenByGateCode(prepared.display)
      if (qrToken) {
        const ticket = (await loadTicketBeforeCheckIn(repo(), qrToken)).ticket
        return { door: true, ticket, qrToken }
      }
      // El atleta también tiene su XXX-XXX (20280112100000): alias del token de
      // su QR. Se resuelve igual que el QR y cuenta en el mismo freno.
      const athlete = await findAthleteByDoorCode(prepared.display, eventSlug)
      return athlete ? { door: true, ...athlete } : { door: true, ticket: null, qrToken: null }
    }

    if (prepared.parsed?.signed) {
      const { qrToken, generation } = await signedTickets().resolve(prepared.parsed.code)
      const ticket = (await loadTicketBeforeCheckIn(repo(), qrToken)).ticket
      return { ticket, qrToken, signedGeneration: Number.isInteger(generation) ? generation : null }
    }
    const { code, type } = prepared.parsed ?? {}
    if (!opaqueCredential.test(code ?? '')) throw new HttpError(400, 'Código inválido.')
    // Una URL de entrada identifica su tipo; un token sin tipo puede ser de ambos.
    const ticket = await loadTicketBeforeCheckIn(repo(), code)
      .then((result) => result.ticket)
      .catch((error) => {
        if (error.status !== 404) throw error
        return null
      })
    if (ticket) return { ticket, qrToken: code }
    if (type === 'ticket') return null

    const credential = await athleteRepo().staffCredential(code, eventSlug).catch((error) => {
      if (error.status !== 404) throw error
      return null
    })
    const registrationId = credential?.registration?.id
    if (!registrationId) return null
    const eventId = credential.registration.event_id ?? await repo().getRegistrationEventId(registrationId)
    return { registrationId, credential, eventId }
  }

  async function matchStationCredential(req, event, found) {
    if (found?.door && found.athleteDoor) {
      // Un código de atleta de otro evento (o sin inscripción) responde igual
      // que uno inexistente y suma al freno: no confirma que el código existe.
      const matchesEvent = Boolean(found.registrationId) && found.eventId === event.id
      await doorCodeAttempts.record(req.auth.user.id, matchesEvent)
      return matchesEvent ? { registrationId: found.registrationId, credential: found.credential } : null
    }
    if (found?.door) {
      const matchesEvent = found.ticket?.event_id === event.id
      await doorCodeAttempts.record(req.auth.user.id, matchesEvent)
      return matchesEvent
        ? {
            ticketId: found.ticket.id,
            qrToken: found.qrToken,
            holder: found.ticket.holder ?? null,
            ticketStatus: found.ticket.status ?? null,
          }
        : null
    }
    if (!found) return null
    if (found.ticket) {
      if (found.ticket.event_id !== event.id) {
        throw new HttpError(403, 'Esta credencial es de otro evento.', { code: 'event_scope' })
      }
      return {
        ticketId: found.ticket.id,
        qrToken: found.qrToken,
        holder: found.ticket.holder ?? null,
        signedGeneration: found.signedGeneration ?? null,
        // Sólo para el veredicto de lectura del preview; no va a la telemetría.
        ticketStatus: found.ticket.status ?? null,
        ticketWindow: { valid_from: found.ticket.valid_from ?? null, valid_until: found.ticket.valid_until ?? null },
      }
    }
    return found.eventId === event.id
      ? { registrationId: found.registrationId, credential: found.credential }
      : null
  }

  const shortText = (value, max = 120) => {
    const text = String(value ?? '').replace(/\p{Cc}/gu, '').trim()
    return text ? text.slice(0, max) : null
  }

  /**
   * Cuándo compite quien se escaneó: día, tanda, plataforma y horarios de la
   * grilla. Es lo que la puerta necesita para mandar a cada uno a su turno (y
   * notar al que viene otro día). Sólo datos de la grilla, nada personal.
   */
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
  function stationSchedule(schedule) {
    if (!schedule || typeof schedule !== 'object') return null
    const date = ISO_DATE.test(String(schedule.day_date ?? '')) ? schedule.day_date : null
    const day = shortText(schedule.day_label, 40)
    if (!date && !day) return null
    const instant = (value) => {
      const text = shortText(value, 40)
      return text && !Number.isNaN(Date.parse(text)) ? text : null
    }
    return {
      day,
      date,
      session: shortText(schedule.session_name, 60),
      platform: shortText(schedule.platform, 60),
      startsAt: instant(schedule.starts_at),
      weighInAt: instant(schedule.weigh_in_at),
    }
  }

  /**
   * Quién es la credencial que el puesto acaba de escanear, para cotejarla con
   * la persona: nombre, qué credencial o categoría tiene y si entra a la
   * entrada en calor. Sale sólo cuando la credencial es de este evento y nunca
   * lleva DNI, nacimiento, email, token del QR ni la ruta de la foto (la foto
   * va por un enlace firmado de dos minutos). Best-effort: si una lectura
   * falla, el veredicto sale igual y sin este bloque.
   */
  async function stationPerson(req, event, target) {
    if (target.ticketId) {
      // El titular ya vino con la lectura que ubicó la entrada; el verify
      // queda sólo para repositorios que no la tienen.
      const ticket = target.holder ?? (await repo().verify(target.qrToken))?.ticket
      if (!ticket) return null
      const scopes = Array.isArray(ticket.credential_scopes) ? ticket.credential_scopes : []
      const coach = scopes.includes(WARMUP_ZONE_SCOPE)
      return {
        kind: 'ticket',
        name: shortText(ticket.attendee_name),
        credential: shortText(ticket.credential_label, 60),
        detail: shortText(ticket.ticket_type_name),
        warmup: { allowed: coach, reason: coach ? 'credential' : 'not_included' },
        portrait: null,
      }
    }
    const { athlete, registration } = target.credential ?? {}
    const raw =
      typeof repo().registrationWarmupAccess === 'function'
        ? await repo().registrationWarmupAccess(target.registrationId).catch(() => null)
        : null
    const reason = ['competes', 'coach', 'pass', 'no_schedule', 'not_today'].includes(raw?.reason)
      ? raw.reason
      : null
    return {
      kind: 'athlete',
      name: shortText(athlete?.full_name),
      credential: null,
      detail: shortText([registration?.category, registration?.division].filter(Boolean).join(' · ')),
      warmup: reason ? { allowed: reason !== 'not_today', reason } : null,
      schedule: stationSchedule(registration?.schedule),
      ...(await stationCoaching(raw?.coaching)),
      portrait: athlete?.photo_path ? stationPortraitToken(req, event, target.registrationId) : null,
    }
  }

  /**
   * A quién entrena en este torneo quien se escaneó (vínculo validado en el
   * pesaje) y cuándo compite cada uno: nombre, día, tanda, plataforma y hora.
   * Es lo que la entrada en calor coteja con un entrenador. Sólo por esta vía
   * de staff; sin ids internos. Best-effort: sin la tanda sale el día solo.
   * Los que compiten hoy van primero: si entrena a más de los que entran en la
   * ficha, los que se cortan son los de otro día, y `coachingMore` dice cuántos.
   */
  const STATION_COACHING_MAX = 8
  async function stationCoaching(list) {
    const named = (Array.isArray(list) ? list : []).filter((item) => shortText(item?.name))
    const ordered = [
      ...named.filter((item) => item.today === true),
      ...named.filter((item) => item.today !== true),
    ]
    const items = ordered.slice(0, STATION_COACHING_MAX)
    const coachingMore = ordered.length - items.length
    if (!items.length) return { coaching: [], coachingMore: 0 }
    const sessions =
      typeof repo().registrationSessions === 'function'
        ? await repo()
            .registrationSessions(items.map((item) => item.registration_id))
            .catch(() => new Map())
        : new Map()
    const coaching = items.map((item) => {
      const session = sessions.get(item.registration_id)
      const schedule = stationSchedule({
        day_label: item.day_label,
        day_date: item.day,
        session_name: session?.name,
        platform: session?.platform,
        starts_at: session?.starts_at,
      })
      return { name: shortText(item.name), today: item.today === true, schedule }
    })
    return { coaching, coachingMore }
  }

  function stationPortraitToken(req, event, registrationId) {
    try {
      return createStationPortraitToken({ userId: req.auth.user.id, eventSlug: event.slug, registrationId })
    } catch (error) {
      console.warn('station: no se pudo firmar la foto:', error?.message)
      return null
    }
  }

  /**
   * Foto del competidor recién escaneado en el puesto. El enlace lo firmó
   * `POST /checkin/station` para esta cuenta y este evento; la ruta del
   * archivo se vuelve a leer de la inscripción y el evento tiene que seguir
   * abierto. Registrada antes de `/checkin/station/:eventSlug`, que si no
   * leería "portrait" como un evento.
   */
  router.get('/checkin/station/portrait', ...stationGuard, staffLimiter, async (req, res, next) => {
    try {
      const claim = verifyStationPortraitToken(String(req.query.t ?? ''))
      if (!claim || claim.uid !== String(req.auth.user.id)) {
        throw new HttpError(404, 'Sin foto.')
      }
      const { event } = await stationEvent(req, claim.evt)
      const portrait = await repo().registrationPortrait(claim.rid)
      if (!portrait?.photoPath || portrait.eventId !== event.id) throw new HttpError(404, 'Sin foto.')
      const supabase = getSupabaseAdmin?.()
      if (!supabase) throw new HttpError(503, 'Supabase no está configurado en el servidor.')
      await sendPortraitBinary({
        req,
        res,
        client: supabase,
        path: portrait.photoPath,
        cacheControl: 'private, max-age=120',
      })
    } catch (error) {
      next(error)
    }
  })

  router.get('/checkin/station/:eventSlug', stationResponse, ...stationGuard, staffLimiter, async (req, res, next) => {
    try {
      const { closesAt } = await stationEvent(req, req.params.eventSlug)
      // El alcance de la zona sale de la cuenta: sin señal, el puesto valida
      // contra la lista con la misma regla de zona que el servidor.
      res.json({ ...stationSnapshot(closesAt), zoneScope: req.auth.user.securityZone?.scope ?? null })
    } catch (error) {
      next(error)
    }
  })

  /**
   * Lista para operar sin señal (modo C) desde el puesto. La misma proyección
   * que el escáner del panel; sólo la baja una cuenta de Seguridad de este
   * evento con el evento abierto. El puesto la borra al salir y cuando la
   * sesión vence o pierde el permiso.
   */
  router.get('/checkin/station/:eventSlug/allowlist', ...stationGuard, staffLimiter, async (req, res, next) => {
    try {
      await stationEvent(req, req.params.eventSlug)
      await sendCheckinAllowlist(req, res, req.params.eventSlug, { station: true })
    } catch (error) {
      next(error)
    }
  })

  /**
   * Lista de respaldo del puesto (cuarta vía): quién puede entrar por la
   * puerta de esta cuenta, para bajarla en PDF al teléfono y trabajar si el
   * sistema no anda. Recortada a propósito (stationDoorList.js): sólo
   * habilitados de la zona de la cuenta y los últimos cuatro del DNI. Cada
   * descarga queda auditada antes de responder; si la auditoría falla, no hay
   * lista. Seis descargas cada 10 minutos por cuenta (sólo las que entregaron
   * la lista): alcanza para bajarla al empezar el turno y repetirla si se
   * perdió, no para recorrer eventos.
   */
  router.get('/checkin/station/:eventSlug/door-list', ...stationGuard, staffLimiter, async (req, res, next) => {
    try {
      const eventSlug = req.params.eventSlug
      assertEventSlugScope(req, eventSlug)
      await stationEvent(req, eventSlug)
      const user = req.auth.user
      const client = getSupabaseAdmin?.()
      if (!client) throw new HttpError(503, 'Supabase no está configurado en el servidor.')
      // El lugar se reserva antes de cargar la lista (atómico y compartido) y
      // se devuelve si la entrega falla: una base lenta (503) no gasta una de
      // las seis bajadas, y la cuenta de la puerta la comparten varios teléfonos.
      const slot = await stationDoorListQuota.reserve(`door-list:${user.id}`)
      if (!slot.ok) {
        throw new HttpError(429, 'Ya bajaste la lista varias veces. Probá en unos minutos.', {
          code: 'door_list_throttled',
        })
      }
      let payload
      try {
        const zoneScope = checkinZoneScope(user.securityZone?.scope ?? null)
        const { eventId, event, days, rows } = await loadDoorSheet(client, eventSlug)
        const list = projectStationDoorList(rows, { zoneScope })
        const audit = await client.from('domain_audit_logs').insert({
          action: 'event.station_door_list_exported',
          entity_type: 'event',
          entity_id: eventId,
          actor_type: 'staff',
          actor_id: `${user.id}:${user.email}`,
          metadata: { eventSlug, rows: list.length, zoneScope },
        })
        if (audit?.error) throw new HttpError(503, 'No se pudo registrar la descarga de la lista.')
        payload = {
          event: { slug: event?.slug ?? eventSlug, title: event?.title ?? '' },
          zoneName: user.securityZone?.name ?? null,
          days,
          rows: list,
          generatedAt: new Date().toISOString(),
        }
      } catch (error) {
        await slot.release()
        throw error
      }
      res.set('Cache-Control', 'private, no-store')
      res.json(payload)
    } catch (error) {
      next(error)
    }
  })

  const stationSyncSchema = z
    .object({
      eventSlug: z.string().trim().min(1).max(200),
      kind: z.enum(['ticket', 'registration']),
      qrToken: z.string().trim().regex(opaqueCredential).nullish(),
      // QR firmado (PT1) encolado contra la lista v2, que no trae el token.
      signedCredential: z
        .string()
        .trim()
        .max(MAX_SIGNED_CREDENTIAL_LENGTH)
        .refine(looksLikeSignedTicketCredential)
        .nullish(),
      registrationId: z.string().trim().uuid().nullish(),
      offlineScannedAt: z.string().max(40).optional(),
      deviceId: z.string().trim().min(1).max(120).optional(),
      clientId: z.string().trim().uuid().optional(),
      // «Dejar reingresar» sin señal: no es un ingreso, es el reingreso de
      // quien ya entró hoy (20280201100000).
      reentry: z.literal(true).optional(),
    })
    .refine(
      (body) =>
        body.kind === 'ticket'
          ? Boolean(body.qrToken || body.signedCredential)
          : Boolean(body.registrationId),
      {
      message: 'Falta la credencial del ingreso.',
    })

  /**
   * Sincroniza un ingreso que el puesto registró sin señal. Mismas RPC y
   * mismas reglas que el ingreso en vivo, con estas diferencias a propósito:
   * - sin ingreso forzado: el puesto no tiene excepciones;
   * - la credencial tiene que ser del evento de la cuenta (403 event_scope);
   * - otra jornada queda para revisión (PLU17), igual que la cola del panel;
   * - el rastro va con `offline`, el dispositivo y el id local del ingreso,
   *   así un reenvío tras perder la respuesta no duplica la telemetría.
   * Un PLU06 vuelve con quién y cuándo (attachExistingCheckIn): la cola
   * distingue su propio ingreso cuya respuesta se perdió de un doble ingreso.
   */
  router.post(
    '/checkin/station/sync',
    stationResponse,
    ...stationGuard,
    staffLimiter,
    validateBody(stationSyncSchema),
    async (req, res, next) => {
      const body = req.validatedBody
      const gate = resolveGateLabel(req)
      const zoneScope = checkinZoneScope(req.auth.user.securityZone?.scope ?? null)
      // El id local del ingreso en la cola del puesto es su clave: el mismo en
      // cada reenvío. Una cola vieja sin id válido sigue por el camino previo.
      const stationDevice = body.deviceId ? `station:${body.deviceId}` : null
      let idempotencyKey = null
      let ticket = null
      let eventId = null
      try {
        idempotencyKey = readIdempotencyKey(req)
          ?? (IDEMPOTENCY_KEY_PATTERN.test(String(body.clientId ?? '')) ? body.clientId : null)
        const { event } = await stationEvent(req, body.eventSlug)
        if (body.kind === 'ticket') {
          // Sin token: el PT1 se verifica (firma, clave, generación, evento)
          // y se resuelve a la entrada. Inválido = 400/409, la cola lo cierra.
          let signedGeneration = null
          if (!body.qrToken) {
            const resolved = await signedTickets().resolve(body.signedCredential, { expectedEventId: event.id })
            body.qrToken = resolved.qrToken
            signedGeneration = Number.isInteger(resolved.generation) ? resolved.generation : null
          }
          ticket = await loadTicketBeforeCheckIn(repo(), body.qrToken)
          if (verifiedTicketEventId(ticket) !== event.id) {
            throw new HttpError(403, 'Esta credencial es de otro evento.', { code: 'event_scope' })
          }
          eventId = event.id
          if (body.reentry) {
            await syncStationReentry(req, res, body, { gate, zoneScope })
            return
          }
          if (offlineDayMatters(ticket)) {
            await assertTicketOfflineSameDay(ticket, body.offlineScannedAt, req, `Sin señal ${stationDevice ?? 'puesto'}`)
          }
          const viaEngine = await accreditWithEngine(req, idempotencyKey, {
            eventId,
            kind: 'ticket',
            qrToken: body.qrToken,
            gate,
            zoneScope,
            deviceId: stationDevice,
            expectedGeneration: signedGeneration,
            fingerprint: offlineFingerprint(body.offlineScannedAt),
          })
          const result = viaEngine
            ? engineCheckInBody(viaEngine, { ticket: ticket?.ticket ?? null })
            : await repo().checkIn(body.qrToken, gate, actor(req), zoneScope)
          if (!viaEngine?.replayed) {
            await recordStationSync(req, body, { eventId, gate, zoneScope, ticket, outcome: 'checked_in' })
          }
          res.json({ ...stationSyncBody(result), serverNow: new Date().toISOString() })
          return
        }
        if ((await repo().getRegistrationEventId(body.registrationId)) !== event.id) {
          throw new HttpError(403, 'Esta credencial es de otro evento.', { code: 'event_scope' })
        }
        eventId = event.id
        if (body.reentry) {
          await syncStationReentry(req, res, body, { gate, zoneScope })
          return
        }
        if (zoneScope && !canZoneScanCredential(zoneScope, 'registration')) {
          throw new HttpError(409, 'La credencial de atleta no habilita esta zona.', { code: 'PLU16' })
        }
        assertOfflineScanSameDay(body.offlineScannedAt)
        const viaEngine = await accreditWithEngine(req, idempotencyKey, {
          eventId,
          kind: 'registration',
          registrationId: body.registrationId,
          gate,
          zoneScope,
          deviceId: stationDevice,
          fingerprint: offlineFingerprint(body.offlineScannedAt),
        })
        const result = viaEngine
          ? engineCheckInBody(viaEngine, { registration: { id: body.registrationId, event_id: eventId } })
          : await repo().checkInRegistration(body.registrationId, gate, actor(req), zoneScope)
        if (!viaEngine?.replayed) {
          await recordStationSync(req, body, { eventId, gate, zoneScope, outcome: 'checked_in' })
        }
        res.json({ ...stationSyncBody(result), serverNow: new Date().toISOString() })
      } catch (caught) {
        // B7: vencida al sincronizar, pero el escaneo fue dentro de la vigencia.
        const error =
          (body.kind === 'ticket' && reviewExpiredOfflineScan(caught, ticket, body.offlineScannedAt)) || caught
        await attachExistingCheckIn(error, req, {
          ticketId: ticket?.ticket?.id ?? null,
          registrationId: body.kind === 'registration' ? body.registrationId : null,
          // Una entrada con puerta y calor tiene un ingreso por zona (20280131).
          warmup: zoneScope === WARMUP_ZONE_SCOPE,
        }, zoneScope)
        if (
          eventId && !body.reentry && !isTechnicalFailure(error) && !isEngineNonVerdict(error)
          && !isOwnLostStationAdmission(error, body)
        ) {
          await recordStationSync(req, body, {
            eventId,
            gate,
            zoneScope,
            ticket,
            outcome: scanOutcomeFromError(error),
            errorCode: error?.details?.code ?? null,
          })
        }
        next(error)
      }
    },
  )

  /**
   * Reingreso hecho sin señal (20280201100000). Tiene que ser del mismo día en
   * que se escaneó y por la puerta; la RPC revalida que ya entró hoy y deja la
   * auditoría. No se anota como escaneo: no es un ingreso nuevo. Responde el
   * ingreso de hoy (`checkIn`), que es lo que la cola espera para darlo por
   * enviado.
   */
  async function syncStationReentry(req, res, body, { gate, zoneScope }) {
    if (!offersSameDayReentry(req.auth.user.securityZone?.scope ?? null)) {
      throw new HttpError(409, 'El reingreso es sólo por la puerta.', { code: 'PLU16' })
    }
    assertOfflineScanSameDay(body.offlineScannedAt)
    const result = body.kind === 'ticket'
      ? await repo().reenterTicket(body.qrToken, gate, actor(req), zoneScope)
      : await repo().reenterRegistration(body.registrationId, gate, actor(req), zoneScope)
    res.json({
      ...stationSyncBody(result),
      reentry: { at: result?.reentry?.at ?? null, replayed: result?.reentry?.replayed === true },
      serverNow: new Date().toISOString(),
    })
  }

  /**
   * PLU06 que es el mismo ingreso de esta cola: lo registró esta cuenta, y
   * después de que el puesto lo escaneara. Pasa cuando el intento en vivo
   * entró pero su respuesta se perdió (timeout) y el puesto lo encoló: la fila
   * del intento en vivo va sin dispositivo, así que el índice
   * device_id/client_id no la ve. Anotarlo como `already_used` sin señal
   * inflaba "ya usadas" y "rechazos sin señal" del centro de comando con algo
   * que entró una sola vez. El veredicto al puesto no cambia (409 con quién),
   * y la cola decide con sus propias horas (isSameQueuedAdmission).
   *
   * Tiene tope arriba: el intento en vivo ocurre junto al escaneo (el pedido
   * corta a los 4 s y recién ahí se encola). Un ingreso de esta misma cuenta
   * mucho después es otro: la captura del QR que ya había pasado sin señal,
   * mostrada cuando volvió la red. Ese doble ingreso sí va a la telemetría.
   * El otro caso propio (un envío anterior de esta misma cola cuya respuesta se
   * perdió) ya dejó su fila con el mismo dispositivo y id de cliente, así que
   * volver a anotarlo no duplica nada (índice device_id/client_id).
   */
  const OWN_LOST_ADMISSION_SKEW_MS = 60_000
  function isOwnLostStationAdmission(error, body) {
    if (error?.details?.code !== 'PLU06') return false
    const checkIn = error.details.checkIn
    if (checkIn?.byCurrentAccount !== true) return false
    // Misma cuenta, otro teléfono: es un doble ingreso, no la respuesta perdida.
    if (checkIn.byThisDevice === false) return false
    const admittedAt = Date.parse(checkIn.at ?? '')
    const scannedAt = Date.parse(body?.offlineScannedAt ?? '')
    if (!Number.isFinite(admittedAt) || !Number.isFinite(scannedAt)) return false
    return (
      admittedAt >= scannedAt - OWN_LOST_ADMISSION_SKEW_MS &&
      admittedAt <= scannedAt + OWN_LOST_ADMISSION_SKEW_MS
    )
  }

  function recordStationSync(req, body, { eventId, gate, zoneScope, ticket = null, outcome, errorCode = null }) {
    return recordScanEvent(getSupabaseAdmin?.(), {
      eventId,
      outcome,
      kind: body.kind,
      evidence: 'server',
      ticketId: ticket?.ticket?.id ?? null,
      registrationId: body.kind === 'registration' ? body.registrationId : null,
      qrToken: body.kind === 'ticket' ? body.qrToken : null,
      gate,
      zoneScope,
      actorLabel: scanActor(req),
      deviceId: body.deviceId ? `station:${body.deviceId}` : null,
      clientId: body.deviceId ? (body.clientId ?? null) : null,
      offline: true,
      errorCode,
      scannedAt: body.offlineScannedAt ?? null,
      metadata: ticket ? ticketScanValidityMetadata(ticket) : {},
    })
  }

  // Un código dictado comparte el balde de IP de /door-code y /checkin/lookup
  // (además del freno por cuenta). El QR no: varios puestos detrás del wifi
  // del estadio no tienen que quedarse sin cupo por los códigos tipeados.
  // La búsqueda por DNI también: es lo más fácil de probar al azar.
  // Decide con el mismo intérprete que la búsqueda (prepareCheckinScan): con
  // normalizeGateCode, un código dictado ("ka cuatro eme…") resolvía a un
  // XXX-XXX sin pasar por este cupo (auditoría 10/12).
  const stationDoorCodeLimiter = (req, res, next) =>
    parseStationDniCode(req.validatedBody?.code) || prepareCheckinScan(req.validatedBody?.code).kind === 'door'
      ? doorCodeLookupLimiter(req, res, next)
      : next()

  router.post(
    '/checkin/station',
    stationResponse,
    ...stationGuard,
    staffLimiter,
    validateBody(stationScanSchema),
    stationDoorCodeLimiter,
    async (req, res, next) => {
      try {
        const { code, eventSlug, mode } = req.validatedBody
        const deny = mode === 'deny'
        const preview = mode === 'preview' || deny
        // «Dejar reingresar»: quien ya entró hoy vuelve a pasar sin otro
        // ingreso (20280201100000). Sólo en la puerta.
        const reenter = mode === 'reenter'
        const idempotencyKey = readIdempotencyKey(req)
        const timing = serverTiming()
        const user = req.auth.user
        const eventRead = stationEvent(req, eventSlug)
        // La búsqueda se adelanta sólo para una cuenta de Seguridad de este
        // evento: cualquier otra no gasta una lectura antes del 403.
        const dniWithoutTyping = Boolean(parseStationDniCode(code)) && req.validatedBody.dniEntry !== 'typed'
        const lookupRead = dniWithoutTyping
          ? Promise.reject(
              new HttpError(400, 'El DNI se busca tipeado en la pestaña DNI, con el documento en la mano.', {
                code: 'dni_not_typed',
              }),
            )
          : user.role === 'seguridad_plu_arg' && user.eventSlug === eventSlug
            ? lookupStationCredential(req, eventSlug, code)
            : Promise.resolve(null)
        // Si el evento rechaza primero, la búsqueda no queda como rechazo suelto.
        lookupRead.catch(() => {})
        // Buscado por DNI: lo que esa persona compró para otros y falta cobrar
        // (la compra de la familia no lleva su DNI). En paralelo; si falla, el
        // escaneo responde igual.
        const typedDni = !dniWithoutTyping && !deny ? parseStationDniCode(code) : null
        const buyerPendingRead =
          typedDni && user.role === 'seguridad_plu_arg' && user.eventSlug === eventSlug
            ? Promise.resolve()
                .then(() =>
                  Promise.all([repo().resolveEventIdBySlug(eventSlug), repo().athleteIdsByDni?.(typedDni.dni) ?? []]),
                )
                .then(([eventId, ids]) => (ids.length ? repo().findBuyerPendingOrders?.(eventId, ids) : []))
                .then(summarizeBuyerPending)
                .catch((error) => {
                  logger.warn('tickets.station_buyer_pending_failed', { err: error })
                  return null
                })
            : Promise.resolve(null)
        const { event, closesAt } = await eventRead
        timing.mark('event')
        const gate = resolveGateLabel(req)
        // Segunda puerta (control de ingreso) o pesaje: valida y registra
        // como siempre; sólo cambia el "ya ingresó" de hoy (más abajo).
        const verifiesEntry = verifiesTodaysEntry(req.auth.user.securityZone?.scope)
        const reentryZone = offersSameDayReentry(req.auth.user.securityZone?.scope ?? null)
        const zoneScope = checkinZoneScope(req.auth.user.securityZone?.scope ?? null)
        const stationDevice = req.validatedBody.deviceId ? `station:${req.validatedBody.deviceId}` : null
        const scan = {
          eventId: event.id,
          gate,
          zoneScope,
          actorLabel: scanActor(req),
          evidence: 'server',
          ...(stationDevice ? { metadata: { stationDevice } } : {}),
        }
        let outcome
        let target = null
        let personRead = null
        let verdict = null
        // 12/12 (20280130): entró, o va a entrar, con la credencial hermana
        // del juego que abre la puerta general.
        let admitVia = null
        let admittedTicketId = null
        let reentry = null
        try {
          const lookup = await lookupRead
          if (lookup?.dniLookup) {
            target = await pickStationDniTarget(req, event, zoneScope, lookup)
            // El rastro dice que entró por DNI y con qué huella (con clave),
            // nunca el número. Tampoco va el DNI a los logs.
            scan.metadata = {
              ...scan.metadata,
              lookup: { via: `dni_${lookup.dniLookup.via}`, fingerprint: lookup.dniLookup.fingerprint },
            }
            logger.info('checkin.station_dni_lookup', {
              eventId: event.id,
              actor: user.id ?? null,
              gate,
              mode: mode ?? 'commit',
              via: lookup.dniLookup.via,
              found: Boolean(target),
              candidates: lookup.candidates.length,
              fingerprint: lookup.dniLookup.fingerprint,
            })
          } else {
            target = await matchStationCredential(req, event, lookup)
          }
          timing.mark('locate')
          if (closesAt && closesAt.getTime() <= Date.now()) {
            throw new HttpError(410, 'El evento terminó y el puesto está cerrado.', { code: 'security_event_closed' })
          }
          // El DNI trae credenciales de personas distintas: ninguna ficha, a
          // la mesa. En el rastro queda como inválido con su código.
          const ambiguous = Boolean(target?.ambiguous)
          if (ambiguous) target = null
          if (ambiguous) {
            outcome = 'dni_ambiguous'
            scan.errorCode = 'dni_ambiguous'
          } else if (!target) {
            outcome = 'not_found'
          } else {
            // Ni el titular ni la credencial van a la telemetría.
            const {
              credential: _credential,
              holder: _holder,
              ticketStatus: _ticketStatus,
              ticketWindow: _ticketWindow,
              signedGeneration,
              ...located
            } = target
            Object.assign(scan, located, { kind: target.ticketId ? 'ticket' : 'registration' })
            // En paralelo con el ingreso: no le suma espera al veredicto. El
            // rechazo no la necesita: la ficha ya está en la pantalla.
            personRead = deny
              ? null
              : stationPerson(req, event, target).catch((error) => {
                  console.warn('station: no se pudo leer la persona escaneada:', error?.message)
                  return null
                })
            if (preview) {
              // Solo lectura: lo que se puede decidir sin escribir (evento,
              // otro evento, zona) ya cortó arriba o corta acá. Más abajo
              // `stationPreviewVerdict` adelanta sólo los rechazos seguros (sin
              // pago, ya entró hoy, sin turno); vigencia y ventanas de acceso
              // del tipo las sigue decidiendo el ingreso confirmado.
              if (target.registrationId && zoneScope && !canZoneScanCredential(zoneScope, 'registration')) {
                throw new HttpError(409, 'La credencial de atleta no habilita esta zona.', { code: 'PLU16' })
              }
              if (deny) {
                outcome = 'denied_by_staff'
                // Lo decidió la persona del puesto, no el servidor.
                scan.evidence = 'operator'
              } else {
                // Lo que el ingreso rechazaría seguro (sin pago, otra zona, ya
                // entró hoy, sin turno en la entrada en calor) se dice acá: la
                // ficha "Cotejá y confirmá" con el sonido de éxito no puede
                // abrirse para una credencial que no pasa.
                const early = await stationPreviewVerdict(getSupabaseAdmin?.(), {
                  target,
                  ticket: { status: target.ticketStatus ?? null },
                  zoneScope,
                  person: target.registrationId ? await personRead : null,
                })
                if (early) {
                  outcome = early.outcome
                  scan.errorCode = early.errorCode
                  admitVia = early.admitVia ?? null
                } else outcome = 'identified'
              }
            } else if (reenter) {
              // No pasa por el motor de acreditación: no hay ingreso nuevo. La
              // RPC revalida todo (pago, vigencia de hoy, zona, ingreso de hoy)
              // con el juego o la inscripción trabados y deja la auditoría.
              if (!reentryZone) {
                throw new HttpError(409, 'El reingreso es sólo por la puerta.', { code: 'PLU16' })
              }
              reentry = target.ticketId
                ? await repo().reenterTicket(target.qrToken, gate, actor(req), zoneScope)
                : await repo().reenterRegistration(target.registrationId, gate, actor(req), zoneScope)
              outcome = 'reentered'
            } else if (target.ticketId) {
              // La generación del PT1 verificado: una reemisión que commitea
              // mientras este ingreso espera el lock sale REVOKED, rote o no el token.
              verdict = await accreditWithEngine(req, idempotencyKey, {
                eventId: event.id, kind: 'ticket', qrToken: target.qrToken, gate, zoneScope,
                expectedGeneration: signedGeneration ?? null,
              })
              const admitted = verdict
                ? verdict.result
                : await repo().checkIn(target.qrToken, gate, actor(req), zoneScope)
              if (admitted?.admittedVia === 'bundle_sibling') {
                admitVia = {
                  credentialLabel: admitted.admittedCredentialLabel ?? null,
                  scannedLabel: target.holder?.credential_label ?? null,
                }
                admittedTicketId = admitted.admittedTicketId ?? null
                scan.metadata = { ...scan.metadata, admittedVia: 'bundle_sibling' }
              }
            } else {
              if (zoneScope && !canZoneScanCredential(zoneScope, 'registration')) {
                throw new HttpError(409, 'La credencial de atleta no habilita esta zona.', { code: 'PLU16' })
              }
              verdict = await accreditWithEngine(req, idempotencyKey, {
                eventId: event.id, kind: 'registration', registrationId: target.registrationId, gate, zoneScope,
              })
              if (!verdict) await repo().checkInRegistration(target.registrationId, gate, actor(req), zoneScope)
            }
            outcome ??= 'checked_in'
          }
        } catch (error) {
          const code = error?.details?.code
          if (
            code === 'security_event_closed' || error.status === 429 || error.status >= 500 || !error.status
            || isEngineNonVerdict(error)
          ) {
            throw error
          }
          // QR reemplazado por una reemisión: no es "sin pago" (not_ready), es
          // un QR que ya no vale; hay que pedir el vigente (auditoría 10/12).
          outcome = code === 'event_scope' ? 'other_event'
            : code === 'credential_reissued' ? 'invalid'
            : error.status === 404 ? 'not_found'
            : SCAN_OUTCOME_BY_ERROR_CODE[code] ?? (error.status === 409 ? 'not_ready' : 'invalid')
          scan.errorCode = code ?? null
        }
        timing.mark('checkin')
        const [person, previous, recorded] = await Promise.all([
          personRead,
          outcome === 'already_used'
            ? describeExistingCheckIn(getSupabaseAdmin?.(), {
                ...(target?.ticketId
                  ? await gateEntryTarget({ ticketId: target.ticketId }, zoneScope)
                  : { ticketId: null }),
                registrationId: target?.registrationId ?? null,
                warmup: zoneScope === WARMUP_ZONE_SCOPE,
                // Con esto el puesto reconoce su propio ingreso cuando la
                // respuesta anterior se perdió (ver resolveStationReplay).
                userId: req.auth.user.id,
                deviceId: stationDevice,
              }).then((found) =>
                // Entró con la otra credencial de su juego: su ingreso es el
                // de la persona (la hora que ve la puerta para el reingreso).
                found ?? (target?.ticketId && zoneScope !== WARMUP_ZONE_SCOPE
                  ? describeTicketEntry(getSupabaseAdmin?.(), { ticketId: target.ticketId })
                  : null),
              )
            : outcome === 'reentered'
              ? { at: reentry?.checkIn?.scanned_at ?? null, gate: reentry?.checkIn?.gate ?? null, byCurrentAccount: false }
            : // Pase de 1 día usado otro día: el puesto dice cuándo y por dónde.
              outcome === 'expired' && target?.ticketId
              ? describeTicketEntry(getSupabaseAdmin?.(), { ticketId: target.ticketId })
              : null,
          // El registro de escaneos no tiene "otro evento": queda como inválido
          // con su código, en vez de descartarse sin rastro. Un replay del
          // motor ya quedó registrado con el primer intento.
          // El preview que identificó no es un escaneo: lo registra el ingreso
          // confirmado. Sus rechazos (no encontrada, otra zona) sí quedan.
          // El reingreso no es un escaneo nuevo: queda en la auditoría (la RPC)
          // y no infla los intentos del centro de comando.
          verdict?.replayed || outcome === 'identified' || reenter
            ? null
            : recordScanEvent(getSupabaseAdmin?.(), {
                kind: 'unknown',
                ...scan,
                outcome: outcome === 'other_event' || outcome === 'dni_ambiguous' ? 'invalid' : outcome,
              }),
        ])
        timing.mark('finish')
        res.set('Server-Timing', timing.header())
        // En el control de ingreso y en el pesaje, quien ya entró hoy (por
        // cualquier puerta) pasa en verde y no se escribe nada. El rastro queda
        // como "ya usada": es lo que pasó. Un ingreso de otro día no pasa.
        const verifiedEntry = verifiesEntry && outcome === 'already_used' && enteredToday(previous?.at)
        // Ya entró HOY por la puerta: el puesto ofrece «Dejar reingresar». Un
        // ingreso de otro día no (el pase de 1 día usado ayer sigue sin pasar).
        // Sólo la MISMA credencial que entró hoy por la puerta: si la persona
        // entró con otra del juego, ésta sigue siendo «ya ingresó con su otra
        // credencial» (el QR que sobra no le sirve a otra persona).
        const reentryOffered =
          !deny &&
          !verifiedEntry &&
          reentryZone &&
          outcome === 'already_used' &&
          enteredToday(previous?.at) &&
          enteredToday(
            (
              await lastOwnGateEntry(getSupabaseAdmin?.(), {
                ticketId: target?.ticketId ?? null,
                registrationId: target?.ticketId ? null : (target?.registrationId ?? null),
              })
            )?.at,
          )
        const buyerPending = await buyerPendingRead
        res.json({
          ...(buyerPending ? { buyerPending } : {}),
          outcome: verifiedEntry ? 'entry_verified' : outcome,
          ...(scan.errorCode === 'credential_reissued' ? { reason: 'reissued' } : {}),
          ...(reentryOffered ? { reentry: true } : {}),
          ...(outcome === 'reentered'
            ? { reentry: { at: reentry?.reentry?.at ?? null, replayed: reentry?.reentry?.replayed === true } }
            : {}),
          // "No pasa" vale por su rastro: si la auditoría no lo pudo guardar
          // (base caída, o el CHECK de 20280108 todavía sin aplicar) el puesto
          // tiene que enterarse en vez de recibir un 200 mudo.
          ...(outcome === 'denied_by_staff' ? { audited: recorded === true } : {}),
          ...(person ? { person } : {}),
          ...(admitVia && (outcome === 'identified' || outcome === 'checked_in') ? { admitVia } : {}),
          ...(previous
            ? {
                previous: {
                  at: previous.at,
                  gate: previous.gate,
                  byCurrentAccount: previous.byCurrentAccount,
                  byThisDevice: previous.byThisDevice ?? null,
                },
              }
            : {}),
          ...stationSnapshot(closesAt),
          ...(verdict ? { accreditation: publicVerdict(verdict) } : {}),
          // Entró por DNI: el puesto no tiene el QR para marcarlo en su lista
          // sin señal. Va el id de la fila de esa lista (ya la tiene), nunca el
          // token ni el documento.
          // Entró con la hermana del juego: el teléfono la marca a ella.
          ...(outcome === 'checked_in' && admittedTicketId
            ? { admitted: { ticketId: admittedTicketId } }
            : outcome === 'checked_in' && scan.metadata?.lookup && target
            ? {
                admitted: target.ticketId
                  ? { ticketId: target.ticketId }
                  : target.registrationId
                    ? { registrationId: target.registrationId }
                    : undefined,
              }
            : {}),
        })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Resultado de una operación de acreditación por su clave (fase 03): el
   * puesto que perdió la respuesta pregunta qué pasó sin volver a escanear.
   * Sólo las operaciones de la propia cuenta, en un evento de su alcance.
   * Registrada antes de `/checkin/:qrToken` (Express matchea por orden).
   */
  router.get('/checkin/operations/:key', stationResponse, ...stationGuard, staffLimiter, async (req, res, next) => {
    try {
      const key = String(req.params.key ?? '')
      if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
        throw new HttpError(400, 'La clave de idempotencia es inválida.', { code: 'idempotency_key_invalid' })
      }
      const eventSlug = String(req.query.eventSlug ?? '').trim()
      if (!eventSlug) throw new HttpError(400, 'Falta el evento.')
      assertEventSlugScope(req, eventSlug)
      const eventId = await repo().resolveEventIdBySlug(eventSlug)
      if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
      const deviceId = typeof req.query.deviceId === 'string' && req.query.deviceId.trim()
        ? `station:${req.query.deviceId.trim().slice(0, 120)}`
        : null
      const operation = await getAccreditationOperation(getSupabaseAdmin?.(), {
        eventId,
        actorId: String(req.auth.user.id),
        deviceId,
        idempotencyKey: key,
      })
      if (!operation) throw new HttpError(404, 'No hay una operación terminada con esa clave.', { code: 'operation_not_found' })
      res.json({ accreditation: publicVerdict(operation) })
    } catch (error) {
      next(error)
    }
  })

  /**
   * Vista previa de puerta en un solo viaje: token opaco o código dictado.
   * No acredita el ingreso. El código de puerta no se resuelve en el verify
   * público, para que no se pueda enumerar desde afuera.
   */
  async function previewTicket(req, rawCode) {
    // Lo firmado primero, como en el puesto (prepareCheckinScan): "PT2:ABC"
    // no puede terminar buscado como código de puerta.
    const signed = looksLikeSignedTicketCredential(rawCode)
    const gateCode = signed ? null : normalizeGateCode(rawCode)
    if (gateCode) return (await resolveScannedDoorCode(req, gateCode)).ticket
    const token = signed
      ? (await signedTickets().resolve(rawCode)).qrToken
      : String(rawCode ?? '').trim()
    const ticket = await repo().verify(token)
    await assertScannerEvent(req, verifiedTicketEventId(ticket), ticket?.event?.slug)
    return ticket
  }

  router.post(
    '/checkin/preview',
    ...doorGuard,
    staffLimiter,
    validateBody(previewBodySchema),
    async (req, res, next) => {
      try {
        res.json({
          ticket: await previewTicket(req, req.validatedBody.code),
          serverNow: new Date().toISOString(),
        })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Digitalización de una planilla de contingencia (modo D). Solo
   * coordinación de seguridad y administración: no es una operación de puesto.
   * Fila por fila, en serie (máximo 50) para no acaparar el pooler.
   *
   * - Misma RPC de ingreso que el QR: el papel no habilita lo que la puerta
   *   digital rechazaría, y un ingreso previo sale como conflicto.
   * - Solo lo marcado hoy se registra como ingreso; otra jornada queda a
   *   revisión (misma regla que la cola offline, PLU17).
   * - Reenviar la misma planilla no duplica nada: el ingreso ya existe y la
   *   telemetría usa un id estable por (planilla, fila).
   */
  const paperDigitizationGuard = requirePermission('admin.checkin.audit', { prisma }, {
    eventScoped: true,
    scopedPermissions: ['admin.checkin.audit'],
  })

  /**
   * Sin esto el ingreso queda con la hora de la digitalización: el ritmo por
   * minuto mostraría un pico falso y el historial, otra hora. Best-effort: el
   * ingreso ya está grabado y no se deshace si la corrección falla.
   */
  async function stampPaperTime(checkInId, markedAt) {
    if (!checkInId || typeof repo().setPaperCheckInTime !== 'function') return
    try {
      await repo().setPaperCheckInTime(checkInId, markedAt)
    } catch (error) {
      console.warn('paper: no se pudo pasar la hora de la planilla:', error?.message)
    }
  }

  /**
   * Fila marcada en otra jornada. No es un ingreso de hoy (queda a revisión),
   * pero un pase de 1 día a elección tiene que quedar trabado en el día del
   * papel: si no, el sábado tildado a mano y cargado el domingo volvía a
   * entrar el domingo. La RPC no inserta ingresos: sólo fija el día del juego,
   * y sólo si ese día la entrada abría la puerta. Cualquier otra entrada
   * vuelve con `locked: 0` y no cambia.
   */
  function argentinaDay(iso) {
    const date = new Date(iso)
    if (Number.isNaN(date.getTime())) return null
    return date.toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
  }

  /**
   * Un ingreso sin señal de OTRA jornada no se acredita hoy (PLU17: queda para
   * revisión), pero en un pase de 1 día tiene que trabar el día del juego en el
   * día del escaneo, igual que la planilla de papel. Si no, el sábado sin señal
   * sincronizado el domingo dejaba el juego sin día y el domingo volvía a
   * abrir: con el mismo QR en otro puesto o con la otra credencial del juego
   * (Espectador / ENTRENADOR). La RPC sólo fija el día, no inserta ingresos, y
   * no hace nada si el pase no es de 1 día o ya tenía día.
   */
  /**
   * "Otra jornada" importa en un pase por día (entra una vez cada jornada) y en
   * un pase de 1 día (el primer ingreso fija el día de todo el juego), aunque
   * su uso sea `once_total`: acreditar hoy un ingreso sin señal de ayer movía
   * el día del juego a hoy y la otra credencial volvía a abrir.
   */
  function offlineDayMatters(ticket) {
    return (
      ticket?.ticket?.access_usage_mode === 'once_per_event_day' ||
      ticket?.ticket?.qr_validity_mode === 'first_entry_day'
    )
  }

  async function assertTicketOfflineSameDay(ticket, offlineScannedAt, req, source) {
    try {
      assertOfflineScanSameDay(offlineScannedAt)
    } catch (error) {
      if (error?.details?.code === 'PLU17' && ticket?.ticket?.id) {
        const lock = await lockPaperDay({ kind: 'ticket', ticketId: ticket.ticket.id }, offlineScannedAt, req, source)
        error.details = { ...error.details, ...lock }
      }
      throw error
    }
  }

  async function lockPaperDay(found, markedAt, req, listReference) {
    if (found?.kind !== 'ticket' || !found.ticketId) return {}
    if (typeof repo().lockTicketDayFromPaper !== 'function') return { dayLockFailed: true }
    try {
      const locked = await repo().lockTicketDayFromPaper(found.ticketId, markedAt, actor(req), listReference)
      if (Number(locked?.locked) > 0) return { dayLocked: true }
      // Ya tenía el día fijado: si es OTRO día que el del papel, la entrada se
      // usó dos días distintos y quien revisa la planilla lo tiene que ver.
      if (locked?.reason === 'already_locked' && locked.activatedAt) {
        const lockedDay = argentinaDay(locked.activatedAt)
        return lockedDay && lockedDay !== argentinaDay(markedAt)
          ? { dayConflict: true, lockedDay }
          : { dayLocked: true }
      }
      if (locked?.reason === 'not_valid_that_day') return { dayLockFailed: true }
      return {}
    } catch (error) {
      console.warn('paper: no se pudo fijar el día del pase:', error?.message)
      return { dayLockFailed: true }
    }
  }

  router.post(
    '/checkin/paper',
    ...paperDigitizationGuard,
    staffLimiter,
    validateBody(paperBatchSchema),
    async (req, res, next) => {
      try {
        const { eventSlug, listReference, entries } = req.validatedBody
        assertEventSlugScope(req, eventSlug)
        const eventId = await repo().resolveEventIdBySlug(eventSlug)
        if (!eventId) throw new HttpError(404, 'Evento no encontrado.')
        const client = getSupabaseAdmin?.()
        if (!client) throw new HttpError(503, 'Supabase no está configurado en el servidor.')

        const gate = `Planilla ${listReference}`.slice(0, 80)
        const listStatus = await paperListStatus(client, listReference)
        const results = []
        const telemetry = []
        try {
          for (const entry of entries) {
            const parsed = parsePaperRef(entry.ref)
            const timeUnknown = !entry.markedAt
            const timing = timeUnknown ? paperDayTiming(entry.markedDay) : paperMarkTiming(entry.markedAt)
            // Sólo para trabar el día de un pase de 1 día: el mediodía de ese día.
            const markedInstant = timeUnknown ? `${entry.markedDay}T12:00:00-03:00` : entry.markedAt
            let outcome
            let target = null
            let previous = null
            let errorCode = null
            let dayLock = {}
            if (!parsed) {
              outcome = 'invalid_ref'
            } else if (timing === 'other_day') {
              outcome = 'other_day'
              if (parsed.kind === 'ticket') {
                const found = await resolvePaperRef(client, eventId, parsed)
                if (found.status === 'found') {
                  target = found
                  dayLock = await lockPaperDay(found, markedInstant, req, listReference)
                }
              }
            } else if (timing !== 'today') {
              outcome = 'invalid_time'
            } else {
              const found = await resolvePaperRef(client, eventId, parsed)
              if (found.status !== 'found') {
                outcome = found.status
              } else {
                target = found
                try {
                  const admitted = found.kind === 'ticket'
                    ? await repo().checkIn(found.qrToken, gate, actor(req), null)
                    : await repo().checkInRegistration(found.registrationId, gate, actor(req), null)
                  outcome = 'checked_in'
                  if (!timeUnknown) await stampPaperTime(admitted?.checkIn?.id, entry.markedAt)
                } catch (error) {
                  if (!error?.status || error.status >= 500 || error.status === 429) throw error
                  errorCode = error?.details?.code ?? null
                  outcome = SCAN_OUTCOME_BY_ERROR_CODE[errorCode] ?? 'invalid'
                }
                if (outcome === 'already_used') {
                  const existing = await describeExistingCheckIn(client, {
                    ticketId: found.ticketId ?? null,
                    registrationId: found.registrationId ?? null,
                  })
                  previous = existing
                    ? { at: existing.at, gate: existing.gate, sameList: existing.gate === gate }
                    : null
                }
              }
            }
            results.push({
              ref: parsed?.ref ?? entry.ref,
              outcome,
              ...(timeUnknown ? { timeUnknown: true } : {}),
              ...(previous ? { previous } : {}),
              ...dayLock,
            })
            // "Ya usada" por esta misma planilla es su propio ingreso, cargado en
            // un lote anterior que se cortó: en el rastro es un ingreso, no un
            // "QR copiado". Con el mismo client_id, si ya estaba no se duplica.
            const traceOutcome = outcome === 'already_used' && previous?.sameList ? 'checked_in' : outcome
            telemetry.push({
              eventId,
              // El registro de escaneos tiene un vocabulario cerrado: lo que no
              // es un veredicto de la puerta queda como inválido con su código.
              outcome: ['checked_in', 'already_used', 'not_found', 'not_ready', 'not_yet_valid', 'expired', 'wrong_zone']
                .includes(traceOutcome) ? traceOutcome : 'invalid',
              kind: target?.kind ?? (parsed?.kind === 'registration' ? 'registration' : 'ticket'),
              evidence: 'operator',
              ticketId: target?.ticketId ?? null,
              registrationId: target?.registrationId ?? null,
              gate,
              actorLabel: scanActor(req),
              deviceId: `paper:${listReference}`.slice(0, 120),
              clientId: paperClientId(listReference, parsed?.ref ?? entry.ref),
              offline: true,
              errorCode: traceOutcome === 'checked_in'
                ? null
                : errorCode ?? (outcome === 'already_used' ? null : `PAPER_${outcome}`.slice(0, 20).toUpperCase()),
              // La X sin hora de otra jornada va a ese día, no a la hora de la
              // carga: si no, contaba entre los rechazos de papel de hoy.
              scannedAt: entry.markedAt ?? (timeUnknown && timing === 'other_day' ? markedInstant : null),
              metadata: {
                paper: {
                  listReference,
                  listStatus,
                  ref: parsed?.ref ?? entry.ref,
                  markedAt: entry.markedAt ?? null,
                  ...(timeUnknown ? { timeUnknown: true, markedDay: entry.markedDay } : {}),
                  operator: entry.operator,
                  note: entry.note,
                  ...(dayLock.dayLocked ? { dayLocked: true } : {}),
                  ...(dayLock.dayLockFailed ? { dayLockFailed: true } : {}),
                  ...(dayLock.dayConflict ? { dayConflict: true, lockedDay: dayLock.lockedDay } : {}),
                },
              },
            })
          }
        } catch (error) {
          // Lote cortado (base caída, límite): lo que ya entró queda en el
          // rastro antes de devolver el error. Sin esto las filas admitidas no
          // dejaban huella, y el reenvío las anotaba como "ya usadas".
          await recordScanEvents(client, telemetry)
          throw error
        }
        await recordScanEvents(client, telemetry)
        res.set('Cache-Control', 'private, no-store')
        res.json({ listReference, listStatus, results })
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Ingreso desde el panel. `scanned` es lo que llegó en la URL (QR, QR
   * firmado o código dictado) o, en la ruta por fila, el token ya resuelto.
   */
  async function panelCheckIn(req, res, next, scanned, { allowForce = true } = {}) {
    let ticket
    let authorizedEventId
    let qrToken = scanned
    const gate = resolveGateLabel(req)
    const zoneScopeResult = scannerZoneScope(req).then(
      (scope) => ({ scope }),
      (error) => ({ error }),
    )
    const parsedForce = forceCheckInSchema.safeParse(
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {},
    )
    try {
      const idempotencyKey = readIdempotencyKey(req)
      if (!parsedForce.success) {
        throw new HttpError(400, 'El motivo de la excepción tiene que tener al menos 8 caracteres.')
      }
      const force = parsedForce.data.force ?? null
      const forceReason = parsedForce.data.reason ?? null
      if (force && !allowForce) {
        throw new HttpError(400, 'El ingreso por fila no admite excepciones: escaneá el QR.')
      }
      if (force && !hasPermission(req.auth.user, 'admin.checkin.override')) {
        // Con código: no es la sesión. Sin él, la cola offline lo tomaba por
        // sesión vencida, purgaba las listas y no cerraba nunca el ingreso.
        throw new HttpError(403, 'No tenés permisos para forzar este ingreso.', {
          code: 'override_forbidden',
        })
      }
      // La app manda siempre el token; un código dictado en la URL pasa por el
      // mismo freno que en /door-code.
      // Lo firmado primero: un "PT<n>:" nunca se interpreta como código de puerta.
      const signed = looksLikeSignedTicketCredential(scanned)
      const gateCode = signed ? null : normalizeGateCode(scanned)
      // La generación del PT1 verificado viaja al motor: si una reemisión
      // commitea mientras este ingreso espera el lock, sale REVOKED.
      let signedGeneration = null
      if (gateCode) {
        qrToken = (await resolveScannedDoorCode(req, gateCode)).qrToken
      } else if (signed) {
        const resolved = await signedTickets().resolve(scanned)
        qrToken = resolved.qrToken
        signedGeneration = Number.isInteger(resolved.generation) ? resolved.generation : null
      } else {
        qrToken = String(scanned ?? '').trim()
      }
      ticket = await loadTicketBeforeCheckIn(repo(), qrToken)
      const eventId = verifiedTicketEventId(ticket)
      await assertScannerEvent(req, eventId, ticket?.event?.slug)
      authorizedEventId = eventId
      // "Otra jornada" solo existe para un pase por día. Una entrada de un solo
      // uso escaneada a las 23:58 y sincronizada a las 00:03 es el mismo
      // ingreso: rechazarla dejaba la entrada sin consumir y el QR habilitado.
      if (offlineDayMatters(ticket)) {
        await assertTicketOfflineSameDay(ticket, req.body?.offlineScannedAt, req, 'Sin señal (panel)')
      }
      const ticketStatus = ticket?.ticket?.status
      if (force && ticketStatus && ticketStatus !== 'pagada') {
        throw new HttpError(409, 'Esta entrada no tiene el pago acreditado.', { code: 'PLU05' })
      }
      // La vigencia la decide staff_check_in_ticket con la ventana vigente.
      // `valid_from/until` de la entrada quedan congelados al emitirla: si el
      // organizador movía una jornada, este pre-chequeo rechazaba una entrada
      // que la vista previa mostraba en verde.
      const zone = await zoneScopeResult
      if (zone.error) throw zone.error
      const zoneScope = zone.scope
      const viaEngine = await accreditWithEngine(req, idempotencyKey, {
        eventId,
        kind: 'ticket',
        qrToken,
        gate,
        zoneScope,
        force,
        reason: forceReason,
        expectedGeneration: signedGeneration,
        fingerprint: offlineFingerprint(req.body?.offlineScannedAt),
      })
      const ticketRepository = repo()
      const result = viaEngine
        ? engineCheckInBody(viaEngine, { ticket: ticket?.ticket ?? null })
        : force
          ? await ticketRepository.checkInForce(qrToken, gate, actor(req), zoneScope, force, forceReason)
          : await ticketRepository.checkIn(qrToken, gate, actor(req), zoneScope)
      // Un replay ya quedó en la telemetría con el primer intento.
      // Esperar la escritura antes de devolver la respuesta evita que la
      // función serverless se cierre con el asiento todavía en vuelo.
      if (!viaEngine?.replayed) await recordScanEvent(getSupabaseAdmin?.(), {
        eventId,
        outcome: 'checked_in',
        kind: 'ticket',
        evidence: 'server',
        ticketId: ticket?.ticket?.id ?? null,
        qrToken,
        gate,
        zoneScope,
        actorLabel: scanActor(req),
        metadata: {
          ...ticketScanValidityMetadata(ticket),
          ...(force ? { override: { force, reason: forceReason } } : {}),
        },
      })
      res.json({ ...result, serverNow: new Date().toISOString() })
    } catch (caught) {
      // Vencida al sincronizar, pero escaneada sin señal dentro de la vigencia.
      const error = reviewExpiredOfflineScan(caught, ticket, req.body?.offlineScannedAt) || caught
      // La zona se resolvió dentro del try; acá se relee de la misma promesa.
      const zoneScope = (await zoneScopeResult)?.scope ?? null
      await attachExistingCheckIn(error, req, { ticketId: ticket?.ticket?.id ?? null }, zoneScope)
      // Un token que no resolvió a ninguna entrada no tiene event_id que
      // atribuirle acá (la tabla es por evento): ese caso lo cubre el
      // reporte del dispositivo (`evidence: 'operator'`), que sí conoce el
      // evento en el que está parado aunque el token no exista.
      // La cola de la mesa también reintenta un ingreso suyo cuya respuesta se
      // perdió: ese PLU06 es el mismo ingreso, no un "ya usada" (auditoría
      // 10/12, como en la cola del puesto).
      if (
        authorizedEventId && !isTechnicalFailure(error) && !isEngineNonVerdict(error)
        && !isOwnLostStationAdmission(error, req.body)
      ) {
        await recordScanEvent(getSupabaseAdmin?.(), {
          eventId: authorizedEventId,
          outcome: scanOutcomeFromError(error),
          kind: 'ticket',
          evidence: 'server',
          ticketId: ticket?.ticket?.id ?? null,
          qrToken,
          gate,
          actorLabel: scanActor(req),
          errorCode: error?.details?.code ?? null,
          metadata: ticketScanValidityMetadata(ticket),
        })
      }
      next(error)
    }
  }

  /**
   * Fila de la lista offline v2, que no trae el token del QR: el panel manda
   * el id de la entrada (`checkInTicketById`). Mismas reglas que un escaneo
   * (evento del puesto, pago, vigencia, zona, uso único), sin ingreso forzado.
   * Sin esta ruta el pedido caía en un 404 que la cola offline cerraba como
   * "entrada no encontrada", y el ingreso guardado sin señal se perdía.
   */
  router.post('/checkin/by-ticket/:ticketId', ...doorGuard, staffLimiter, async (req, res, next) => {
    try {
      const ticketId = z.string().uuid().safeParse(req.params.ticketId)
      if (!ticketId.success) throw new HttpError(400, 'Entrada inválida.')
      const qrToken = await repo().findQrTokenByTicketId(ticketId.data)
      if (!qrToken) throw new HttpError(404, 'Entrada no encontrada.', { code: 'PLU02' })
      await panelCheckIn(req, res, next, qrToken, { allowForce: false })
    } catch (error) {
      next(error)
    }
  })
  router.post('/checkin/:qrToken', ...doorGuard, staffLimiter, (req, res, next) =>
    panelCheckIn(req, res, next, req.params.qrToken),
  )
  router.post(
    '/checkin/:qrToken/addons/:addonId/redeem',
    ...doorGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        const ticket = await loadTicketBeforeCheckIn(repo(), req.params.qrToken)
        assertEventScope(req, verifiedTicketEventId(ticket))
        assertTicketValidity(ticket)
        res.json(await repo().redeemAddon(req.params.qrToken, req.params.addonId, actor(req)))
      } catch (error) {
        next(error)
      }
    },
  )
  router.post(
    '/registrations/:registrationId/checkin',
    ...doorGuard,
    staffLimiter,
    async (req, res, next) => {
      const registrationId = req.params.registrationId
      const gate = resolveGateLabel(req)
      let authorizedEventId
      let zoneScope
      try {
        const idempotencyKey = readIdempotencyKey(req)
        // Las inscripciones operativas viven en Supabase. Consultar Prisma aca
        // mezclaba dos fuentes de verdad y bloqueaba a los guardias acotados a
        // un evento porque la tabla Prisma de eventos es solamente legacy.
        const ticketRepository = repo()
        const eventId = await ticketRepository.getRegistrationEventId(registrationId)
        await assertScannerEvent(req, eventId)
        authorizedEventId = eventId
        zoneScope = await scannerZoneScope(req)
        if (zoneScope && !canZoneScanCredential(zoneScope, 'registration')) {
          throw new HttpError(409, 'La credencial de atleta no habilita esta zona.', { code: 'PLU16' })
        }
        assertOfflineScanSameDay(req.body?.offlineScannedAt)
        const viaEngine = await accreditWithEngine(req, idempotencyKey, {
          eventId,
          kind: 'registration',
          registrationId,
          gate,
          zoneScope,
          fingerprint: offlineFingerprint(req.body?.offlineScannedAt),
        })
        const result = viaEngine
          ? engineCheckInBody(viaEngine, { registration: { id: registrationId, event_id: eventId } })
          : await ticketRepository.checkInRegistration(registrationId, gate, actor(req), zoneScope)
        if (!viaEngine?.replayed) await recordScanEvent(getSupabaseAdmin?.(), {
          eventId, registrationId, gate, zoneScope, kind: 'registration',
          outcome: 'checked_in', evidence: 'server', actorLabel: scanActor(req),
        })
        res.json({ ...result, serverNow: new Date().toISOString() })
      } catch (error) {
        await attachExistingCheckIn(error, req, {
          registrationId,
          warmup: zoneScope === 'athletes_coaches',
        })
        if (
          authorizedEventId && !isTechnicalFailure(error) && !isEngineNonVerdict(error)
          && !isOwnLostStationAdmission(error, req.body)
        ) {
          await recordScanEvent(getSupabaseAdmin?.(), {
            eventId: authorizedEventId, registrationId, gate, zoneScope,
            kind: 'registration', outcome: scanOutcomeFromError(error),
            evidence: 'server', actorLabel: scanActor(req), errorCode: error?.details?.code ?? null,
          })
        }
        next(error)
      }
    },
  )

  /** Seguimiento de escaneos para la administración del evento. */
  router.get(
    '/checkin/scan-report/:eventSlug',
    ...scanReportGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const { from, until, limit } = req.query
        if ((from || until) && (
          typeof from !== 'string' || typeof until !== 'string' || !(Date.parse(from) < Date.parse(until))
        )) {
          throw new HttpError(400, 'Elegí un rango válido para el seguimiento de escaneos.')
        }
        if (limit && (!Number.isSafeInteger(Number(limit)) || Number(limit) < 1)) {
          throw new HttpError(400, 'El límite de escaneos debe ser un entero positivo.')
        }
        res.set('Cache-Control', 'private, no-store')
        res.json(
          await repo().scanReport(req.params.eventSlug, {
            from: from ? String(from) : null,
            until: until ? String(until) : null,
            limit: limit ? Number(limit) : null,
          }),
        )
      } catch (error) {
        next(error)
      }
    },
  )

  /**
   * Command Center del operativo. Lectura sola, una RPC por pedido: el panel
   * la sondea cada 15 s y no tiene que quitarle slots del pooler a la puerta.
   * Si la migración todavía no está en la base, responde 503 con un código
   * propio para que el panel diga qué falta en vez de un error genérico.
   */
  router.get(
    '/checkin/command-center/:eventSlug',
    ...scanReportGuard,
    staffLimiter,
    async (req, res, next) => {
      try {
        assertEventSlugScope(req, req.params.eventSlug)
        const rateMinutes = req.query.rateMinutes === undefined ? null : Number(req.query.rateMinutes)
        if (rateMinutes !== null && (!Number.isSafeInteger(rateMinutes) || rateMinutes < 5 || rateMinutes > 180)) {
          throw new HttpError(400, 'El ritmo se mide entre 5 y 180 minutos.')
        }
        res.set('Cache-Control', 'private, no-store')
        try {
          res.json(await repo().commandCenter(req.params.eventSlug, { rateMinutes }))
        } catch (error) {
          if (error?.details?.code === 'PGRST202' || error?.code === 'PGRST202') {
            throw new HttpError(503, 'Falta aplicar la migración del tablero del operativo.', {
              code: 'command_center_unavailable',
            })
          }
          throw error
        }
      } catch (error) {
        next(error)
      }
    },
  )

  return router
}
