import { createHash, createHmac, randomBytes } from 'node:crypto'
import { supabaseSignedTicketLoader } from '../ticketCredentials/ticketCredentialService.js'
import { HttpError } from '../../lib/errors.js'
import { accredit as accreditWithIdempotency } from '../checkin/accreditationEngine.js'
import { resolveTicketOrderSecret } from '../../lib/ticketOrderSecret.js'
import {
  assertSupabaseResult,
  isMissingRelation,
  isMissingSchemaColumn,
  isOpaquePostgrestError,
  requireSupabaseClient,
} from '../../lib/supabaseRpc.js'
import { PROOF_BUCKET } from '../../lib/supabaseAdmin.js'
import { aggregateCapacity, aggregateRevenue, bucketByDay } from './ticketSalesAggregation.js'
import {
  CLOSED_ACCOUNT_ORDER_FILTER,
  CLOSED_ACCOUNT_ORDER_STATUSES,
  legacyEmailClaim,
} from './accountTickets.js'
import { argentinaDayEnd, argentinaDayStart, fetchAllRows } from '../finance/ledgerReport.js'
import { ORDER_EXPORT_MAX, summarizeOrderTotals } from '../finance/orderTotals.js'
import { normalizeGateCode } from '../../../src/lib/ticketGateCode.js'
import { lookupTicketAccessDays } from '../../../src/lib/buyerTicketDays.js'
import { competitorAccessWindowKey, ticketEntryUsedToday } from '../../../src/lib/ticketValidityPolicy.js'
import { WARMUP_WINDOW_PREFIX, credentialSharesGateAndWarmup } from '../../../src/lib/ticketEntryZone.js'
import { readOrderCredentialGenerations } from './ticketOpenLink.js'
import { canonicalDni, dniStorageVariants } from '../../../shared/stationDniCode.js'

const hash = (value) => createHash('sha256').update(value).digest('hex')
// El mostrador no manda token. Si cada reintento inventa uno nuevo, la RPC
// rechaza la clave de idempotencia ("ya pertenece a otra solicitud") y una
// venta en efectivo queda creada pero sin acreditar: el QR no sirve en la
// puerta. La misma clave tiene que producir el mismo token en cualquier
// instancia: el secreto sale de `resolveTicketOrderSecret`, igual en todas.
// Nunca una cadena del repo en producción: con ella, quien conociera la clave
// de idempotencia derivaba el token de acceso de la orden.

/**
 * Ventana que usa el pre-chequeo de Node antes de `staff_check_in_ticket`.
 *
 * `tickets.valid_from/until` quedan congelados al emitir la entrada. La
 * vigencia que abre la puerta sale de `resolve_ticket_type_access_window`,
 * y esa función mira primero la excepción de acceso. Si el pre-chequeo lee
 * las columnas congeladas, un QR reabierto para hoy responde PLU14 y la RPC
 * —que sí dejaría pasar— no llega a correr.
 */
export function ticketWindowForCheckIn(row) {
  if (!row) return null
  const override =
    row.access_override_enabled === true &&
    row.access_override_valid_from &&
    row.access_override_valid_until
  return {
    id: row.id,
    event_id: row.event_id,
    status: row.status ?? null,
    valid_from: override ? row.access_override_valid_from : (row.valid_from ?? null),
    valid_until: override ? row.access_override_valid_until : (row.valid_until ?? null),
    // Sin esto el freno PLU17 (pase por jornada sincronizado otro día) nunca
    // corría del lado del servidor: dependía solo del cliente.
    access_usage_mode: row.ticket_types?.access_usage_mode ?? null,
    // Pase de 1 día (el primer ingreso fija el día del juego): un ingreso sin
    // señal de otra jornada tiene que trabar ese día, no acreditarse hoy.
    qr_validity_mode: row.qr_validity_mode ?? row.ticket_types?.qr_validity_mode ?? null,
    event_slug: row.events?.slug ?? null,
  }
}

/**
 * Lo que el puesto de Seguridad muestra para cotejar con la persona. Sale de
 * la misma lectura que ubica la entrada: antes el puesto llamaba además al
 * verify completo (otra RPC por escaneo) sólo para estos cuatro campos.
 */
export function ticketHolderForStation(row) {
  if (!row) return null
  return {
    attendee_name: row.attendee_name ?? null,
    credential_label: row.credential_label ?? 'Entrada general',
    credential_scopes: Array.isArray(row.credential_scopes) ? row.credential_scopes : ['gate_tickets'],
    ticket_type_name: row.ticket_types?.name ?? null,
  }
}

export function staffTicketAccessToken(idempotencyKey) {
  const key = String(idempotencyKey ?? '')
  if (key.length < 16) {
    throw new Error('Falta una clave de idempotencia valida.')
  }
  const secret = resolveTicketOrderSecret()
  if (!secret) {
    throw new HttpError(503, 'Falta la clave de órdenes de entradas en el servidor.')
  }
  return createHmac('sha256', secret).update(key).digest('base64url')
}

function resolveOrderAccessToken(data) {
  const provided = typeof data.accessToken === 'string' ? data.accessToken.trim() : ''
  if (provided.length >= 32) return provided
  if (data.staffActor) return staffTicketAccessToken(data.idempotencyKey)
  return randomBytes(32).toString('base64url')
}

/** Choque con `ticket_orders_idempotency_key_uidx`: otra llamada con la misma clave ganó. */
function isIdempotencyKeyCollision(error) {
  return error?.details?.code === '23505' && /idempotency_key/.test(String(error.details.raw ?? ''))
}

// El QR lleva un UUID (el código de puerta se traduce antes). Cualquier otra
// cosa no puede ser una entrada: es "no encontrada", no un error de la base.
// Sin este corte el cast fallaba (22P02 -> 503) y la puerta leía "sin
// conexión con el servidor" ante un código mal tipeado.
const QR_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function assertQrTokenShape(qrToken) {
  if (!QR_TOKEN_RE.test(String(qrToken ?? ''))) {
    throw new HttpError(404, 'Entrada no encontrada.')
  }
}

const ORDER_ACCESS_SELECT = 'id,provider'
// Qué día cubre cada entrada: jornadas del tipo, la que eligió el comprador
// (20271201100000) y si ya ingresó (20271110120000). Va aparte para poder leer
// sin esas columnas si la API se despliega antes que sus migraciones: Finanzas
// no puede quedarse sin la lista de cobros por un dato de contexto.
const TICKETS_EMBED_BASIC = 'tickets(attendee_name,attendee_dni,ticket_types(name))'
const TICKETS_EMBED_WITH_DAYS =
  'tickets(attendee_name,attendee_dni,chosen_event_day_id,access_activated_at,qr_validity_mode,ticket_types(name,ticket_type_days(event_days(id,label,date,day_index))))'
const withTicketDays = (columns) => columns.replace(TICKETS_EMBED_BASIC, TICKETS_EMBED_WITH_DAYS)
// Misma proyección para la cola de pendientes y para el historial completo:
// las dos pantallas arman la misma fila (orden + evento + asistentes), solo
// cambia el filtro de estado/proveedor con el que se consulta.
const TICKET_ORDER_BASE_COLUMNS = `
  id, event_id, buyer_name, buyer_email, buyer_phone, amount, currency,
  provider, manual_payment_channel, status, reference, payment_proof_path,
  payment_proof_uploaded_at, rejected_at, created_at, updated_at,
  event:events(slug,title),
  ${TICKETS_EMBED_BASIC}
`
// Trazabilidad de cancelación/reactivación (20261210100000). Va aparte para
// poder leer sin ella si la API se despliega antes que la migración: una
// columna faltante no puede dejar a Finanzas sin la lista de cobros.
const TICKET_ORDER_LIFECYCLE_COLUMNS = `
  rejection_reason, cancellation_reason, cancelled_at,
  cancelled_from_status, reinstated_at, courtesy_label, needs_refund
`
const TICKET_ORDER_SELECT = `${TICKET_ORDER_BASE_COLUMNS}, ${TICKET_ORDER_LIFECYCLE_COLUMNS}`
// `needs_refund` llegó después (20271211): sin esa migración se lee todo lo
// demás (rótulo de cortesía incluido) antes de caer a las columnas base.
const TICKET_ORDER_SELECT_WITHOUT_REFUND_FLAG = TICKET_ORDER_SELECT.replace(/,\s*needs_refund\b/, '')
const TICKET_ORDER_SELECT_TIERS = Object.freeze([
  TICKET_ORDER_SELECT,
  TICKET_ORDER_SELECT_WITHOUT_REFUND_FLAG,
  TICKET_ORDER_BASE_COLUMNS,
])
const PENDING_MANUAL_ORDER_SELECT = TICKET_ORDER_BASE_COLUMNS
const OPEN_TICKET_ORDER_STATUSES = ['creado', 'pendiente']
// "Por validar" también muestra la transferencia que el vencimiento canceló
// con el archivo todavía adjunto. El cron ya no las come; las que quedaron
// canceladas siguen siendo trabajo de Finanzas, no historial.
const OPEN_OR_HELD_PROOF =
  'status.in.(creado,pendiente),and(status.eq.cancelado,provider.eq.manual,rejected_at.is.null,payment_proof_path.not.is.null)'
const NOT_HELD_PROOF =
  'provider.neq.manual,rejected_at.not.is.null,payment_proof_path.is.null'
// Con la trazabilidad de 20271124100000: una orden que canceló una PERSONA
// (`cancelled_at`) no es una retenida por el cron aunque tenga comprobante. No
// vuelve a "Por validar"; se recupera con "volver a aceptar".
const OPEN_OR_HELD_PROOF_LIFECYCLE =
  'status.in.(creado,pendiente),and(status.eq.cancelado,provider.eq.manual,rejected_at.is.null,cancelled_at.is.null,payment_proof_path.not.is.null)'
const NOT_HELD_PROOF_LIFECYCLE =
  'provider.neq.manual,rejected_at.not.is.null,cancelled_at.not.is.null,payment_proof_path.is.null'
// Igual que en el repo de atletas: sumar el importe pendiente sobre una
// muestra acotada en vez de traer la tabla entera para un número.
const OPEN_AMOUNT_SAMPLE_LIMIT = 500

function isInvalidUuid(error) {
  return (
    error?.code === '22P02' ||
    /invalid input syntax for type uuid/i.test(String(error?.message ?? ''))
  )
}

/**
 * Compra pública por referencia. El mail es el segundo factor; si viene vacío
 * la firma del enlace ya lo reemplazó y no se filtra por comprador.
 *
 * Las jornadas y la ventana son un extra. Si esa relación o esas columnas
 * todavía no están en la base, se reintenta con el select que ya devolvía el
 * QR. La pantalla arma el día con lo que haya; nunca pierde la entrada.
 */
const BUYER_ORDER_SELECTS = [
  // El importe lo muestra la confirmación ("$ 17.000 acreditados"): sin él la
  // compra recuperada decía "$ NaN".
  // Medio de pago y foto: la compra sin pagar muestra el código para la puerta.
  'id, status, reference, buyer_email, amount, currency, manual_payment_channel, payment_proof_uploaded_at, event:events(title, slug, starts_at, venue, ticket_reveal_lead_minutes)',
  'id, status, reference, buyer_email, amount, currency, event:events(title, slug, starts_at, venue, ticket_reveal_lead_minutes)',
  'id, status, reference, buyer_email, event:events(title, slug, starts_at, venue)',
  'id, status, reference, buyer_email, event:events(title, slug)',
]

const BUYER_TICKET_DAYS =
  'ticket_types(name, qr_validity_mode, ticket_type_days(event_days(id, label, date, day_index)))'
const BUYER_TICKET_CORE =
  'id, order_id, bundle_id, ticket_code, qr_token, attendee_name, status, credential_label, credential_scopes, is_primary_credential, addons'

// Los ingresos de CADA credencial: en un pase de 1 día con dos QRs, el primer
// ingreso fija el día de las dos (20271203100000), pero sólo la que entró está
// "usada". Sin esto la billetera escondía el QR de entrenador el mismo día en
// que el de espectador entraba, justo cuando todavía tenía que mostrarlo.
// La clave dice si el ingreso fue a la entrada en calor (`warmup:…`): un QR
// con puerta y calor no se agota al entrar por la puerta (ticketHolderState).
const BUYER_TICKET_ENTRIES = 'check_ins(scanned_at, gate, access_window_key)'

// Lo que necesita la credencial firmada (QR PT1). Va en una variante propia y
// primera: si la migración 20280101100000 todavía no corrió, la lectura cae a
// las de siempre y la entrada sale con su QR viejo, sin firma.
const BUYER_TICKET_SIGNING = 'event_id, created_at, credential_generation'

// La excepción de acceso ("Habilitar acceso" del staff): la billetera muestra
// la ventana habilitada y vuelve a mostrar el QR que la puerta ya acepta.
const BUYER_TICKET_OVERRIDE =
  'access_override_enabled, access_override_valid_from, access_override_valid_until'

const BUYER_TICKET_SELECTS = [
  `${BUYER_TICKET_CORE}, ${BUYER_TICKET_SIGNING}, ${BUYER_TICKET_OVERRIDE}, gate_code, attendee_dni, valid_from, valid_until, qr_validity_mode, access_activated_at, chosen_event_day_id, ${BUYER_TICKET_DAYS}, ${BUYER_TICKET_ENTRIES}`,
  `${BUYER_TICKET_CORE}, ${BUYER_TICKET_SIGNING}, gate_code, attendee_dni, valid_from, valid_until, qr_validity_mode, access_activated_at, chosen_event_day_id, ${BUYER_TICKET_DAYS}, ${BUYER_TICKET_ENTRIES}`,
  `${BUYER_TICKET_CORE}, gate_code, attendee_dni, valid_from, valid_until, qr_validity_mode, access_activated_at, chosen_event_day_id, ${BUYER_TICKET_DAYS}, ${BUYER_TICKET_ENTRIES}`,
  `${BUYER_TICKET_CORE}, gate_code, attendee_dni, valid_from, valid_until, qr_validity_mode, access_activated_at, chosen_event_day_id, ${BUYER_TICKET_DAYS}`,
  `${BUYER_TICKET_CORE}, gate_code, attendee_dni, valid_from, valid_until, qr_validity_mode, access_activated_at, ${BUYER_TICKET_DAYS}`,
  `${BUYER_TICKET_CORE}, attendee_dni, valid_from, valid_until, ${BUYER_TICKET_DAYS}`,
  `${BUYER_TICKET_CORE}, gate_code, attendee_dni, valid_from, valid_until, ticket_types(name)`,
  `${BUYER_TICKET_CORE}, attendee_dni, valid_from, valid_until, ticket_types(name)`,
  `${BUYER_TICKET_CORE}, ticket_types(name)`,
]

function buyerReadCanRetry(error) {
  if (!error) return false
  if (isMissingSchemaColumn(error) || isMissingRelation(error)) return true
  const message = String(error.message ?? '')
  return error.code === 'PGRST201' || /could not embed|more than one relationship/i.test(message)
}

/**
 * Lee órdenes con el detalle de días de cada entrada; si la base todavía no
 * tiene alguna de esas columnas/relaciones, repite con la proyección de siempre.
 */
async function readOrdersWithDays(columns, run) {
  const enriched = await run(withTicketDays(columns))
  if (!enriched?.error || !buyerReadCanRetry(enriched.error)) return enriched
  return run(columns)
}

async function readWithFallback(attempts, fallback) {
  let last = null
  for (const attempt of attempts) {
    const result = await attempt()
    if (!result?.error) return result?.data ?? null
    last = result
    if (!buyerReadCanRetry(result.error)) break
  }
  return assertSupabaseResult(last, fallback)
}

/**
 * El mail se compara sin distinguir mayúsculas, pero literal. En un patrón de
 * ILIKE `_` y `%` son comodines: sin escaparlos, la cuenta `ana_perez@…`
 * reclamaba la compra (con sus QR) de `ana.perez@…`, y el mail dejaba de ser
 * un segundo factor en la consulta pública. `*` (que PostgREST traduce a
 * `%`) no llega hasta acá: no pasa la validación de mail de los bordes.
 */
function exactEmailPattern(email) {
  return String(email).replace(/[\\%_]/g, '\\$&')
}

async function loadBuyerOrder(client, reference, email) {
  const order = await readWithFallback(
    BUYER_ORDER_SELECTS.map(
      (columns) => () => {
        let query = client.from('ticket_orders').select(columns).eq('reference', reference)
        if (email) query = query.ilike('buyer_email', exactEmailPattern(email))
        return query.maybeSingle()
      },
    ),
    'No se pudo buscar la orden.',
  )
  if (!order) return null
  const tickets =
    (await readWithFallback(
      BUYER_TICKET_SELECTS.map(
        (columns) => () =>
          client.from('tickets').select(columns).eq('order_id', order.id).order('created_at'),
      ),
      'No se pudieron leer las entradas de la orden.',
    )) ?? []
  return { order, tickets }
}

const ACCOUNT_ORDER_LIMIT = 50
const ACCOUNT_TICKET_LIMIT = 200

const ATTENDEE_EVENT_EMBEDS = [
  'order:ticket_orders(id, status, reference, event:events(title, slug, starts_at, venue, ticket_reveal_lead_minutes))',
  'order:ticket_orders(id, status, reference, event:events(title, slug, starts_at, venue))',
]
const ATTENDEE_TICKET_SELECTS = ATTENDEE_EVENT_EMBEDS.flatMap((embed) =>
  BUYER_TICKET_SELECTS.map((columns) => `${columns}, ${embed}`),
)

function ownerColumnMissing(error) {
  if (!isMissingSchemaColumn(error)) return false
  return /buyer_athlete_id|buyer_staff_user_id|attendee_document_key/i.test(
    String(error?.message ?? ''),
  )
}

/**
 * Lectura de la cuenta. Si la columna del dueño todavía no existe, devuelve
 * vacío en vez de tumbar la pantalla: la compra pública no depende de esto.
 */
async function readAccountRows(attempts, fallback) {
  let last = null
  for (const attempt of attempts) {
    const result = await attempt()
    if (!result?.error) return result?.data ?? []
    last = result
    if (ownerColumnMissing(result.error)) return []
    if (!buyerReadCanRetry(result.error)) break
  }
  if (last?.error && (ownerColumnMissing(last.error) || isMissingSchemaColumn(last.error))) {
    return []
  }
  return (await assertSupabaseResult(last, fallback)) ?? []
}

function mergeOrders(lists) {
  const seen = new Set()
  const merged = []
  for (const order of lists.flat()) {
    if (!order?.id || seen.has(order.id)) continue
    seen.add(order.id)
    merged.push(order)
  }
  return merged
}

async function loadOrdersForAccount(client, account) {
  const column = account.kind === 'staff' ? 'buyer_staff_user_id' : 'buyer_athlete_id'
  // Las propias y las del mail confirmado salen a la vez: son independientes
  // y cada ida a la base suma ~80 ms a abrir Mis entradas en la puerta.
  const email = legacyEmailClaim(account)
  const ownedRead = readAccountRows(
    BUYER_ORDER_SELECTS.map(
      (columns) => () =>
        client
          .from('ticket_orders')
          .select(columns)
          .eq(column, account.id)
          .not('status', 'in', CLOSED_ACCOUNT_ORDER_FILTER)
          .order('created_at', { ascending: false })
          .limit(ACCOUNT_ORDER_LIMIT),
    ),
    'No se pudieron leer las compras de la cuenta.',
  )
  if (!email) return (await ownedRead) ?? []
  const legacyRead = readAccountRows(
    BUYER_ORDER_SELECTS.map(
      (columns) => () =>
        client
          .from('ticket_orders')
          .select(columns)
          .is('buyer_athlete_id', null)
          .is('buyer_staff_user_id', null)
          .ilike('buyer_email', exactEmailPattern(email))
          .not('status', 'in', CLOSED_ACCOUNT_ORDER_FILTER)
          .order('created_at', { ascending: false })
          .limit(ACCOUNT_ORDER_LIMIT),
    ),
    'No se pudieron leer las compras anteriores de la cuenta.',
  )
  const [owned, legacy] = await Promise.all([ownedRead, legacyRead])
  return mergeOrders([owned ?? [], legacy ?? []])
}

const ACCOUNT_CLOSED_ORDER_LIMIT = 20
const CLOSED_ORDER_SELECTS = [
  'id, status, reference, cancelled_at, rejected_at, updated_at, event:events(title, slug, starts_at)',
  // Base sin las columnas de cancelación (20271124100000).
  'id, status, reference, rejected_at, updated_at, event:events(title, slug, starts_at)',
]

/**
 * Compras cerradas de la cuenta, con su propio tope y sin entradas: la cuenta
 * sólo necesita saber que existieron para avisarlo. Mismo dueño que las
 * vigentes (columna de la cuenta o mail verificado en órdenes huérfanas).
 */
async function loadClosedOrdersForAccount(client, account) {
  const column = account.kind === 'staff' ? 'buyer_staff_user_id' : 'buyer_athlete_id'
  const read = (scope) =>
    readAccountRows(
      CLOSED_ORDER_SELECTS.map(
        (columns) => () =>
          scope(client.from('ticket_orders').select(columns))
            .in('status', CLOSED_ACCOUNT_ORDER_STATUSES)
            .order('updated_at', { ascending: false })
            .limit(ACCOUNT_CLOSED_ORDER_LIMIT),
      ),
      'No se pudieron leer las compras cerradas de la cuenta.',
    )
  const email = legacyEmailClaim(account)
  const ownedRead = read((query) => query.eq(column, account.id))
  if (!email) return (await ownedRead) ?? []
  const [owned, legacy] = await Promise.all([
    ownedRead,
    read((query) =>
      query
        .is('buyer_athlete_id', null)
        .is('buyer_staff_user_id', null)
        .ilike('buyer_email', exactEmailPattern(email)),
    ),
  ])
  return mergeOrders([owned ?? [], legacy ?? []])
    .sort((left, right) => String(right.updated_at ?? '').localeCompare(String(left.updated_at ?? '')))
    .slice(0, ACCOUNT_CLOSED_ORDER_LIMIT)
}

async function loadTicketsForOrders(client, orderIds) {
  if (!orderIds.length) return []
  return readAccountRows(
    BUYER_TICKET_SELECTS.map(
      (columns) => () =>
        client
          .from('tickets')
          .select(columns)
          .in('order_id', orderIds)
          .order('created_at')
          // Las entradas de una misma compra comparten created_at: sin desempate
          // el orden cambiaba después de un UPDATE (p. ej. al cambiar el día).
          .order('ticket_code')
          .limit(ACCOUNT_TICKET_LIMIT),
    ),
    'No se pudieron leer las entradas de la cuenta.',
  )
}

async function readAttendeeTicketRows(client, documentKeys) {
  const keys = [...new Set((documentKeys ?? []).filter(Boolean))]
  if (!keys.length) return []
  return (
    (await readAccountRows(
      ATTENDEE_TICKET_SELECTS.map(
        (columns) => () =>
          client
            .from('tickets')
            .select(columns)
            .in('attendee_document_key', keys)
            .order('created_at', { ascending: false })
            .limit(ACCOUNT_TICKET_LIMIT),
      ),
      'No se pudieron leer las entradas a tu nombre.',
    )) ?? []
  )
}

/** Las del titular por DNI que no son ya de una compra de la cuenta. */
function attendeeTicketsOutside(rows, ownedOrderIds) {
  return (rows ?? [])
    .filter((row) => row?.order?.id && !ownedOrderIds.has(row.order.id))
    .map((row) => {
      const { order, ...ticket } = row
      return { order, ticket }
    })
}

/** Jornadas del tipo (embed `ticket_type_days -> event_days`), en orden. */
function typeEventDays(ticketType) {
  const days = []
  for (const link of Array.isArray(ticketType?.ticket_type_days) ? ticketType.ticket_type_days : []) {
    const embedded = link?.event_days
    for (const day of Array.isArray(embedded) ? embedded : embedded ? [embedded] : []) {
      const label = String(day?.label ?? '').trim()
      if (!label) continue
      days.push({ id: day.id ?? null, label, date: day.date ?? null, dayIndex: day.day_index ?? null })
    }
  }
  return days.sort((a, b) => (a.dayIndex ?? 0) - (b.dayIndex ?? 0))
}

/**
 * Qué compró la orden: tipo de entrada, cuántas personas lo llevan y qué día
 * cubre. Un tipo que emite varias credenciales (puerta + entrada en calor)
 * genera varias filas de `tickets` para la misma persona, así que se cuentan
 * asistentes distintos y no filas.
 *
 * Días: un pase `first_entry_day` es de UN día a elección (`chosenDay` si ya
 * lo eligió, `pickOne` mientras no); el resto cubre todas las jornadas del tipo.
 * Sin las columnas de días (base sin migrar) `days` queda vacío y el panel
 * muestra sólo el tipo.
 */
export function summarizeOrderTicketTypes(tickets) {
  const byType = new Map()
  for (const ticket of tickets ?? []) {
    const name = String(ticket?.ticket_types?.name ?? '').trim()
    if (!name) continue
    const person =
      String(ticket.attendee_dni ?? '').trim() ||
      String(ticket.attendee_name ?? '').trim().toLowerCase() ||
      `fila-${byType.size}`
    if (!byType.has(name)) {
      byType.set(name, {
        name,
        people: new Set(),
        days: typeEventDays(ticket.ticket_types),
        pickOne: ticket.qr_validity_mode === 'first_entry_day',
        chosen: new Set(),
        entered: false,
      })
    }
    const group = byType.get(name)
    group.people.add(person)
    if (ticket.chosen_event_day_id) group.chosen.add(ticket.chosen_event_day_id)
    if (ticket.access_activated_at) group.entered = true
  }
  return [...byType.values()].map((group) => {
    const chosenDays = group.days.filter((day) => group.chosen.has(day.id))
    return {
      name: group.name,
      count: group.people.size,
      days: group.days.map((day) => day.label),
      pickOne: group.pickOne,
      chosenDays: chosenDays.map((day) => day.label),
      entered: group.entered,
    }
  })
}

/**
 * Quién lleva qué: una fila por persona y tipo de entrada. `summarizeOrderTicketTypes`
 * agrega por tipo ("2× Público General") y pierde de quién es cada una; Finanzas
 * necesita las dos lecturas para validar un comprobante: cuánto se cobró (por
 * tipo) y a nombre de quién quedó cada entrada (por persona).
 *
 * Un tipo con dos credenciales (Espectador + ENTRENADOR) deja dos filas de
 * `tickets` para la misma persona: es una sola entrada.
 */
export function summarizeOrderEntries(tickets) {
  const entries = new Map()
  for (const ticket of tickets ?? []) {
    const typeName = String(ticket?.ticket_types?.name ?? '').trim()
    const name = String(ticket?.attendee_name ?? '').trim()
    const dni = String(ticket?.attendee_dni ?? '').trim()
    if (!typeName && !name) continue
    const key = `${dni || name.toLowerCase() || `fila-${entries.size}`}|${typeName}`
    if (!entries.has(key)) {
      entries.set(key, {
        name,
        dni,
        typeName,
        days: typeEventDays(ticket.ticket_types),
        pickOne: ticket.qr_validity_mode === 'first_entry_day',
        chosen: new Set(),
        entered: false,
      })
    }
    const entry = entries.get(key)
    if (ticket.chosen_event_day_id) entry.chosen.add(ticket.chosen_event_day_id)
    if (ticket.access_activated_at) entry.entered = true
  }
  return [...entries.values()].map((entry) => ({
    name: entry.name,
    dni: entry.dni,
    typeName: entry.typeName,
    days: entry.days.map((day) => day.label),
    pickOne: entry.pickOne,
    chosenDays: entry.days.filter((day) => entry.chosen.has(day.id)).map((day) => day.label),
    entered: entry.entered,
  }))
}

// Estados del log de mails que dejan a la persona sin sus entradas: el
// proveedor rebotó o rechazó el envío, o la casilla está bloqueada.
const TICKET_MAIL_PROBLEM_STATUSES = new Set(['bounced', 'suppressed', 'failed', 'rejected'])

/**
 * Marca las órdenes acreditadas cuyo último mail con las entradas, a la
 * casilla que tienen HOY, no llegó (12/12: tres compradores sin QR y nadie lo
 * veía). Si el mail se corrigió y el nuevo salió, no se marca. Es un dato de
 * apoyo: si la lectura falla, la lista sale igual, sin la marca.
 */
async function attachTicketMailIssues(client, rows) {
  const approved = rows.filter((row) => row.order?.status === 'aprobado' && row.order?.buyer_email)
  if (approved.length === 0) return rows
  // En tandas de 100 ids: el panel pide hasta 200 órdenes y la lista va en la URL.
  const ids = approved.map((row) => row.order.id)
  const batches = []
  for (let start = 0; start < ids.length; start += 100) batches.push(ids.slice(start, start + 100))
  let logs
  try {
    const results = await Promise.all(
      batches.map((batch) =>
        client
          .from('transactional_email_logs')
          .select('entity_id, recipient_email, status, created_at')
          .eq('entity_type', 'ticket_order')
          .eq('template_key', 'ticket_confirmation')
          .in('entity_id', batch)
          .order('created_at', { ascending: false })
          .limit(1000),
      ),
    )
    if (results.some((result) => result?.error || !Array.isArray(result?.data))) return rows
    logs = results
      .flatMap((result) => result.data)
      .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
  } catch {
    return rows
  }
  const latest = new Map()
  for (const log of logs) {
    const key = `${log.entity_id}|${String(log.recipient_email ?? '').trim().toLowerCase()}`
    if (!latest.has(key)) latest.set(key, log)
  }
  return rows.map((row) => {
    if (row.order?.status !== 'aprobado') return row
    const email = String(row.order?.buyer_email ?? '').trim().toLowerCase()
    const log = latest.get(`${row.order?.id}|${email}`)
    return log && TICKET_MAIL_PROBLEM_STATUSES.has(log.status)
      ? { ...row, mailIssue: { status: log.status, at: log.created_at ?? null } }
      : row
  })
}

function mapTicketOrderRow(order) {
  return {
    order,
    event: order.event,
    ticketCount: order.tickets?.length ?? 0,
    ticketTypes: summarizeOrderTicketTypes(order.tickets),
    entries: summarizeOrderEntries(order.tickets),
    attendees: (order.tickets ?? []).map((ticket) => ({
      name: ticket.attendee_name,
      dni: ticket.attendee_dni,
    })),
  }
}

/** Ver `listClaimableOrdersByEmail`. */
async function readClaimableOrders(client, email, { now = new Date(), limit = 20 } = {}) {
  const since = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString()
  const rows = assertSupabaseResult(
    await client
      .from('ticket_orders')
      .select('id, reference, event:events!inner(starts_at)')
      .ilike('buyer_email', exactEmailPattern(email))
      .is('buyer_athlete_id', null)
      .is('buyer_staff_user_id', null)
      .not('status', 'in', CLOSED_ACCOUNT_ORDER_FILTER)
      .gte('event.starts_at', since)
      .order('created_at', { ascending: false })
      .limit(limit),
    'No se pudieron leer las compras del mail.',
  )
  return (rows ?? []).map((row) => ({ id: row.id, reference: row.reference }))
}

const ORDER_PASSES_SELECT = `id, status, courtesy_label,
   tickets(id, ticket_code, gate_code, qr_token, attendee_name, attendee_dni, status,
           credential_label, credential_scopes, is_primary_credential, qr_validity_mode,
           chosen_event_day_id, access_activated_at,
           check_ins(id, scanned_at, access_window_key),
           ticket_types(name, ticket_type_days(event_days(id, label, date, day_index))))`

/**
 * ¿Ya no abre nada hoy? Un QR con puerta y calor (20280131) que entró por la
 * puerta todavía abre la entrada en calor: se agota con el ingreso al calor.
 */
function passSpentToday(ticket, now) {
  if (!ticketEntryUsedToday(ticket, now)) return false
  if (!credentialSharesGateAndWarmup(ticket.credential_scopes)) return true
  const today = competitorAccessWindowKey(now)
  const warmupKeys = [`${WARMUP_WINDOW_PREFIX}once_total`, ...(today ? [`${WARMUP_WINDOW_PREFIX}${today}`] : [])]
  return (ticket.check_ins ?? []).some((row) => warmupKeys.includes(row?.access_window_key))
}

/**
 * Pases para el PDF: solo entradas pagas, con QR y sin el ingreso de hoy usado
 * (el uso vive en check_ins, una llave por jornada). Un QR que no abre nada no
 * tiene sentido mandarlo.
 */
function mapOrderPasses(rows, now) {
  return (rows ?? []).flatMap((order) =>
    (order.tickets ?? [])
      .filter((ticket) => ticket.status === 'pagada' && ticket.qr_token && !passSpentToday(ticket, now))
      .sort((a, b) => Number(b.is_primary_credential) - Number(a.is_primary_credential))
      .map((ticket) => {
        // Mismas jornadas que ve el comprador en su billetera: la elegida
        // si la hay, si no todas las del tipo. El PDF las imprime.
        const days = lookupTicketAccessDays(ticket)
        const chosen = ticket.chosen_event_day_id
          ? days.find((day) => day.id === ticket.chosen_event_day_id)
          : null
        return {
          orderId: order.id,
          ticketId: ticket.id,
          attendeeName: ticket.attendee_name ?? '',
          // El PDF lo imprime enmascarado (••••1234); el completo no sale de acá.
          attendeeDni: ticket.attendee_dni ?? '',
          ticketCode: ticket.ticket_code ?? '',
          gateCode: ticket.gate_code ?? '',
          qrToken: ticket.qr_token,
          credentialLabel: ticket.credential_label ?? '',
          credentialScopes: Array.isArray(ticket.credential_scopes) ? ticket.credential_scopes : [],
          ticketTypeName: ticket.ticket_types?.name ?? '',
          validityMode: ticket.qr_validity_mode ?? null,
          accessActivatedAt: ticket.access_activated_at ?? null,
          accessDays: (chosen ? [chosen] : days).map((day) => ({
            label: day.label,
            date: day.date,
            dayIndex: day.day_index,
          })),
          label: order.courtesy_label ?? '',
        }
      }),
  )
}

export function createSupabaseTicketRepository(client) {
  requireSupabaseClient(client)
  const rpc = async (name, args, fallback) =>
    assertSupabaseResult(await client.rpc(name, args), fallback)

  /**
   * Juego de cada credencial del evento (`tickets.bundle_id`), para la lista
   * sin señal: un juego es una persona en la puerta general. La RPC de la
   * lista no lo trae; se lee aparte, de a páginas, solo las que tienen juego.
   * Si la lectura falla la lista sale igual, sin el dato (la puerta no se traba
   * por esto y sin señal se decide como antes).
   */
  /**
   * Lo que la lista de la puerta no trae del RPC: el juego de credenciales de
   * cada entrada y cuándo se compró (Seguridad ordena por "últimas vendidas").
   * Una sola lectura liviana; si falla, la lista sale igual sin estos datos.
   */
  async function ticketListExtras(eventSlug) {
    const extras = new Map()
    const PAGE = 1000
    try {
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await client
          .from('tickets')
          .select('id, bundle_id, created_at, event:events!inner(slug)')
          .eq('event.slug', eventSlug)
          .order('id')
          .range(from, from + PAGE - 1)
        if (error) throw error
        for (const row of data ?? []) {
          if (!row?.id) continue
          extras.set(row.id, { bundleId: row.bundle_id ?? null, createdAt: row.created_at ?? null })
        }
        if (!data || data.length < PAGE) break
      }
    } catch (error) {
      console.warn('No se pudieron leer los juegos y fechas de compra de la lista:', error?.message)
      return null
    }
    return extras
  }

  /**
   * Ingresos a la entrada en calor de las entradas del evento (`warmup:…`,
   * 20280131): un QR que abre la puerta y el calor tiene uno por zona y la RPC
   * de la lista sólo trae el de la puerta. Clave `<ticketId>|<clave>` → hora.
   * Si la lectura falla la lista sale igual: sin el dato, el puesto sin señal
   * no sabe del ingreso al calor que hizo otro teléfono (el servidor lo
   * rechaza al sincronizar, PLU06).
   */
  async function ticketWarmupEntries(eventSlug) {
    const entries = new Map()
    const PAGE = 1000
    try {
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await client
          .from('check_ins')
          .select('ticket_id, access_window_key, scanned_at, event:events!inner(slug)')
          .eq('event.slug', eventSlug)
          .not('ticket_id', 'is', null)
          .like('access_window_key', `${WARMUP_WINDOW_PREFIX}%`)
          .order('id')
          .range(from, from + PAGE - 1)
        if (error) throw error
        for (const row of data ?? []) {
          if (row?.ticket_id && row.access_window_key) {
            entries.set(`${row.ticket_id}|${row.access_window_key}`, row.scanned_at ?? null)
          }
        }
        if (!data || data.length < PAGE) break
      }
    } catch (error) {
      console.warn('No se pudieron leer los ingresos a la entrada en calor de la lista:', error?.message)
      return null
    }
    return entries
  }

  /**
   * El rótulo de la cortesía ("Invitado especial", "Prensa") es lo que la
   * puerta muestra en grande al escanear (`credential_label`). La RPC lo
   * guarda sólo en la orden, así que se copia a la credencial. Es texto: los
   * accesos siguen saliendo de `credential_scopes`. En un juego de varias
   * credenciales (ENTRENADOR = Espectador + ENTRENADOR) quedan las del tipo,
   * porque la puerta las usa para distinguir un QR del otro.
   */
  async function applyCourtesyCredentialLabel(result, label) {
    const text = String(label ?? '').trim().slice(0, 60)
    if (!text) return
    for (const item of Array.isArray(result?.issued) ? result.issued : []) {
      const tickets = Array.isArray(item?.tickets) ? item.tickets : []
      if (tickets.length !== 1 || !tickets[0]?.id) continue
      assertSupabaseResult(
        await client.from('tickets').update({ credential_label: text }).eq('id', tickets[0].id).select('id'),
        'Se emitió la cortesía, pero no se pudo guardar su rótulo.',
      )
      tickets[0].credential_label = text
    }
  }

  async function requireOrderAccess(orderId, accessToken) {
    if (!accessToken) throw new HttpError(401, 'Falta el token de acceso de la orden.')
    const order = assertSupabaseResult(
      await client
        .from('ticket_orders')
        .select(ORDER_ACCESS_SELECT)
        .eq('id', orderId)
        .eq('access_token_hash', hash(accessToken))
        .maybeSingle(),
      'No se pudo validar la orden.',
    )
    if (!order) throw new HttpError(403, 'Token de orden invalido.')
    return order
  }

  function queryOrders(
    columns,
    {
      statuses,
      channel,
      query,
      eventId = null,
      sort = 'recent',
      limit = 200,
      includeHeldProof = false,
      excludeHeldProof = false,
      proof = null,
      from = null,
      to = null,
      matchedOrderIds = [],
    } = {},
    { lifecycle = true } = {},
  ) {
    const openOrHeld = lifecycle ? OPEN_OR_HELD_PROOF_LIFECYCLE : OPEN_OR_HELD_PROOF
    const notHeld = lifecycle ? NOT_HELD_PROOF_LIFECYCLE : NOT_HELD_PROOF
    let builder = client.from('ticket_orders').select(columns)

    if (eventId) builder = builder.eq('event_id', eventId)

    if (includeHeldProof) {
      builder = builder.or(openOrHeld)
    } else if (excludeHeldProof) {
      if (Array.isArray(statuses) && statuses.length > 0) builder = builder.in('status', statuses)
      builder = builder.or(notHeld)
    } else if (Array.isArray(statuses) && statuses.length > 0) {
      builder = builder.in('status', statuses)
    }

    // Con comprobante = ya mandó el archivo (Finanzas lo revisa); sin él = la
    // compra está reservada y falta que pague.
    if (proof === 'with') builder = builder.not('payment_proof_path', 'is', null)
    else if (proof === 'without') builder = builder.is('payment_proof_path', null)

    // El canal sólo tiene sentido para `manual`: fijarlo sin fijar el
    // proveedor dejaría pasar filas de Mercado Pago con el campo en null.
    if (channel === 'mercado_pago') builder = builder.eq('provider', 'mercado_pago')
    else if (channel) builder = builder.eq('provider', 'manual').eq('manual_payment_channel', channel)

    if (query) {
      // Coma, paréntesis y asterisco son sintaxis del filtro de PostgREST.
      const like = `%${query.replace(/[,()*]/g, '').trim()}%`
      // Las órdenes cuyas entradas coinciden (código, código de puerta o
      // asistente) entran por id: Finanzas busca lo que tiene en la mano.
      const byTicket = matchedOrderIds.length > 0 ? `,id.in.(${matchedOrderIds.join(',')})` : ''
      builder = builder.or(
        `reference.ilike.${like},buyer_name.ilike.${like},buyer_email.ilike.${like}${byTicket}`,
      )
    }

    // Recuento: días en hora argentina sobre la creación de la orden.
    if (from) builder = builder.gte('created_at', argentinaDayStart(from))
    if (to) builder = builder.lte('created_at', argentinaDayEnd(to))

    // "Antiguas primero" prioriza el comprobante que más tiempo lleva
    // esperando -- mismo argumento que `sort=aging` en afiliaciones.
    builder =
      sort === 'aging'
        ? builder.order('created_at', { ascending: true })
        : builder.order('created_at', { ascending: false })

    // Sin tope = lo pagina quien llama (exportación y totales); el id
    // desempata para no repetir ni saltear filas entre páginas.
    if (limit == null) return builder.order('id', { ascending: true })
    return builder.limit(limit)
  }

  /**
   * Órdenes cuyas entradas coinciden con el texto buscado: código de entrada,
   * código de puerta (con o sin guion) o nombre del asistente, que no siempre
   * es el comprador. Sin coincidencias, o si la lectura falla, la búsqueda
   * sigue por los campos de la orden como siempre.
   */
  async function withTicketMatches(filters = {}) {
    const query = String(filters.query ?? '').replace(/[,()*]/g, '').trim()
    if (!query) return filters
    const like = `%${query}%`
    const gateCode = normalizeGateCode(query)
    const conditions = [`ticket_code.ilike.${like}`, `attendee_name.ilike.${like}`]
    if (gateCode) conditions.push(`gate_code.eq.${gateCode}`)
    // La caja busca por el DNI que la persona dice en voz alta: igualdad
    // contra las formas en que pudo quedar guardado (con puntos, guiones…).
    if (/^[\d.\s-]+$/.test(query)) {
      const variants = dniStorageVariants(query)
      if (variants.length > 0) {
        conditions.push(`attendee_dni.in.(${variants.map((value) => `"${value}"`).join(',')})`)
      }
    }
    let builder = client.from('tickets').select('order_id').or(conditions.join(','))
    if (filters.eventId) builder = builder.eq('event_id', filters.eventId)
    const [result, buyerOrderIds] = await Promise.all([
      builder.limit(200),
      buyerOrderIdsByDni(query, filters.eventId),
    ])
    const ticketOrderIds =
      result?.error || !Array.isArray(result?.data) ? [] : result.data.map((row) => row.order_id)
    const matchedOrderIds = [...new Set([...ticketOrderIds, ...buyerOrderIds].filter(Boolean))]
    return matchedOrderIds.length > 0 ? { ...filters, matchedOrderIds } : filters
  }

  /**
   * Cuentas de atleta con ese DNI entero. El DNI de quien compra no queda en
   * la orden: una compra para la familia sólo lleva los DNI de los asistentes,
   * y el comprador que se presenta en la puerta no la encontraba (12/12).
   */
  async function athleteIdsByDni(dni) {
    const canonical = canonicalDni(dni)
    if (!canonical) return []
    const result = await client
      .from('athletes')
      .select('id, document_id')
      .in('document_id', dniStorageVariants(canonical))
      .limit(5)
    const rows = assertSupabaseResult(result, 'No se pudo buscar el DNI del comprador.')
    return (rows ?? []).filter((row) => canonicalDni(row.document_id) === canonical).map((row) => row.id)
  }

  /** Órdenes compradas desde la cuenta con ese DNI (Cobros). Best effort. */
  async function buyerOrderIdsByDni(query, eventId) {
    if (!/^[\d.\s-]+$/.test(query)) return []
    try {
      const ids = await athleteIdsByDni(query)
      if (!ids.length) return []
      let builder = client.from('ticket_orders').select('id').in('buyer_athlete_id', ids)
      if (eventId) builder = builder.eq('event_id', eventId)
      const result = await builder.limit(50)
      return result?.error || !Array.isArray(result?.data) ? [] : result.data.map((row) => row.id)
    } catch {
      return []
    }
  }

  /**
   * Lee el filtro entero, paginado. Si la base todavía no tiene las columnas
   * del ciclo de vida, repite con los filtros de siempre (como `listOrders`).
   */
  async function readAllOrders(columns, filters) {
    const all = { ...filters, limit: null }
    let result = await fetchAllRows(() => queryOrders(columns, all, { lifecycle: true }))
    if (result.error && isMissingSchemaColumn(result.error)) {
      result = await fetchAllRows(() => queryOrders(columns, all, { lifecycle: false }))
    }
    return result
  }

  return {
    async createOrder(data) {
      const accessToken = resolveOrderAccessToken(data)
      const create = () => rpc(
        'create_ticket_order_v3',
        {
          p_event_slug: data.eventSlug,
          p_attendees: data.attendees,
          p_buyer: {
            ...data.buyer,
            provider: data.provider,
            manualPaymentChannel: data.manualPaymentChannel ?? null,
            wiseAmount: data.wiseAmount ?? null,
            wiseCurrency: data.wiseCurrency ?? null,
          },
          p_idempotency_key: data.idempotencyKey,
          p_access_token_hash: hash(accessToken),
          // Sólo una carga manual desde el panel manda esto. Cuando viene,
          // create_ticket_order_v3 saltea las ventanas de venta online y
          // audita como staff en vez de público.
          p_staff_actor: data.staffActor ?? null,
        },
        'No se pudo crear la orden de entradas.',
      )
      let result
      try {
        result = await create()
      } catch (error) {
        // Dos envíos simultáneos de la misma compra (doble clic + reintento
        // del cliente): los dos pasan la búsqueda por clave antes de que el
        // primero confirme y el segundo choca con el índice único. Para ese
        // momento la orden ya está confirmada, así que una segunda llamada la
        // encuentra y la devuelve como `duplicate` (con el chequeo del token).
        if (!isIdempotencyKeyCollision(error)) throw error
        result = await create()
      }
      return { ...result, orderAccessToken: accessToken }
    },
    /**
     * La compra ya existe. El id de la cuenta sale de la sesión, nunca del
     * body. Si la columna todavía no está, la compra sigue y el mail
     * verificado puede reclamarla después.
     * No pisa un dueño ya grabado: un reintento no se la lleva otra cuenta.
     */
    /**
     * Compras sin dueño hechas con ese mail, de eventos que no pasaron hace más
     * de tres días, que todavía se pueden traer a una cuenta. Las cerradas
     * (canceladas, rechazadas, reembolsadas) no se traen.
     */
    async listClaimableOrdersByEmail(email, { now = new Date(), limit = 20 } = {}) {
      return readClaimableOrders(client, email, { now, limit })
    },
    /**
     * Pasa a la cuenta las compras sin dueño de ese mail (las mismas que lista
     * `listClaimableOrdersByEmail`). Una compra que ya tiene dueño no se toca.
     */
    async claimOrdersByEmail(account, email, { now = new Date() } = {}) {
      if (!account?.id || !email) return []
      const column = account.kind === 'staff' ? 'buyer_staff_user_id' : 'buyer_athlete_id'
      const orders = await readClaimableOrders(client, email, { now })
      if (!orders.length) return []
      const updated = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .update({ [column]: account.id })
          .in(
            'id',
            orders.map((order) => order.id),
          )
          .is('buyer_athlete_id', null)
          .is('buyer_staff_user_id', null)
          .select('id, reference'),
        'No se pudieron pasar las compras a la cuenta.',
      )
      return updated ?? []
    },
    /**
     * Corrige el mail del comprador (11/12: Martín escribió gmail y era
     * hotmail; la orden quedó sin dueño y no aparecía en su Mis entradas).
     *
     * Si la orden no tiene dueño y hay UNA cuenta de atleta con ese mail
     * verificado, se le asocia: la compra pasa a su Mis entradas. Una orden
     * que ya tiene dueño lo conserva (sólo cambia a dónde va el mail). Queda
     * asentado en `domain_audit_logs` con el mail anterior y el nuevo.
     */
    async changeBuyerEmail(orderId, email, actorId) {
      const nextEmail = String(email ?? '').trim().toLowerCase()
      const order = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select('id, status, buyer_email, buyer_athlete_id, buyer_staff_user_id')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order) throw new HttpError(404, 'Orden no encontrada.')
      if (CLOSED_ACCOUNT_ORDER_STATUSES.includes(order.status)) {
        throw new HttpError(409, 'La orden está cerrada: no se le cambia el mail.')
      }
      const previousEmail = String(order.buyer_email ?? '').trim().toLowerCase() || null
      const unowned = !order.buyer_athlete_id && !order.buyer_staff_user_id
      let linkedAthleteId = null
      if (unowned) {
        const matches = assertSupabaseResult(
          await client
            .from('athletes')
            .select('id')
            .ilike('email', exactEmailPattern(nextEmail))
            .not('email_verified_at', 'is', null)
            .limit(2),
          'No se pudo buscar la cuenta del mail.',
        )
        // Dos cuentas con el mismo mail no se adivinan: queda sólo el mail.
        if (Array.isArray(matches) && matches.length === 1) linkedAthleteId = matches[0].id
      }
      const patch = { buyer_email: nextEmail }
      if (linkedAthleteId) patch.buyer_athlete_id = linkedAthleteId
      let update = client.from('ticket_orders').update(patch).eq('id', orderId)
      if (linkedAthleteId) update = update.is('buyer_athlete_id', null).is('buyer_staff_user_id', null)
      const updated = assertSupabaseResult(
        await update.select('id, status, reference, buyer_email, buyer_athlete_id, buyer_staff_user_id'),
        'No se pudo corregir el mail de la orden.',
      )
      const row = Array.isArray(updated) ? updated[0] : updated
      if (!row) throw new HttpError(409, 'La orden cambió mientras se corregía: volvé a intentar.')
      assertSupabaseResult(
        await client.from('domain_audit_logs').insert({
          action: 'ticket_order.buyer_email_changed',
          entity_type: 'ticket_order',
          entity_id: String(orderId),
          actor_type: 'staff',
          actor_id: actorId ?? null,
          metadata: {
            previousEmail,
            email: nextEmail,
            linkedAthleteId,
            keptOwner: !unowned,
          },
        }),
        'No se pudo registrar el cambio en la auditoría.',
      )
      return {
        order: row,
        linkedAccount: Boolean(linkedAthleteId),
        keptOwner: !unowned,
        previousEmail,
      }
    },
    async attachBuyerAccount(orderId, account) {
      if (!orderId || !account?.id) return null
      const column = account.kind === 'staff' ? 'buyer_staff_user_id' : 'buyer_athlete_id'
      const result = await client
        .from('ticket_orders')
        .update({ [column]: account.id })
        .eq('id', orderId)
        .is('buyer_athlete_id', null)
        .is('buyer_staff_user_id', null)
      if (result?.error && isMissingSchemaColumn(result.error)) return null
      assertSupabaseResult(result, 'No se pudo asociar la compra a la cuenta.')
      return { [column]: account.id }
    },
    /**
     * El comprador mueve el día de su pase de 1 día a elección. La función SQL
     * valida dueño, pago, tipo, jornada y plazo; acá sólo se le pasa la cuenta.
     */
    async changeTicketDay(account, ticketId, eventDayId, leadDays) {
      return rpc(
        'buyer_change_ticket_day',
        {
          p_ticket_id: ticketId,
          p_event_day_id: eventDayId,
          p_account_kind: account.kind,
          p_account_id: String(account.id),
          p_lead_days: leadDays,
        },
        'No se pudo cambiar el día de la entrada.',
      )
    },
    async listTicketsForAccount(account) {
      // Dos tandas en vez de cinco: sólo las entradas de las compras esperan a
      // las órdenes. Lo del titular por DNI y las compras cerradas salen junto
      // con las órdenes; el filtro de duplicados se aplica después.
      const attendeeRead = readAttendeeTicketRows(client, account.documentKeys)
      const closedRead = loadClosedOrdersForAccount(client, account)
      // Sin esto, si las órdenes fallan, las otras lecturas quedan rechazadas
      // sin manejar.
      attendeeRead.catch(() => {})
      closedRead.catch(() => {})
      const orders = await loadOrdersForAccount(client, account)
      const orderIds = orders.map((order) => order.id)
      const tickets = await loadTicketsForOrders(client, orderIds)
      const byOrder = new Map()
      for (const ticket of tickets ?? []) {
        const list = byOrder.get(ticket.order_id) ?? []
        list.push(ticket)
        byOrder.set(ticket.order_id, list)
      }
      const buyerOrders = orders.map((order) => ({
        order,
        tickets: byOrder.get(order.id) ?? [],
      }))
      const [attendeeRows, closedOrders] = await Promise.all([attendeeRead, closedRead])
      const attendeeTickets = attendeeTicketsOutside(attendeeRows, new Set(orderIds))
      return { buyerOrders, attendeeTickets, closedOrders }
    },
    /**
     * Medios de cobro propios de los tipos que entran en una compra. Se lee
     * antes de crear la orden porque el canal se elige una sola vez para toda
     * la compra: si un tipo del carrito no lo acepta, la orden entera rebota
     * ahí y no al confirmar el pago.
     *
     * `payment_channels` en `null` (todas las filas anteriores a la columna)
     * significa "hereda el evento", y se devuelve tal cual.
     */
    async findTicketTypePaymentChannels(ticketTypeIds) {
      const ids = [...new Set((ticketTypeIds ?? []).filter(Boolean))]
      if (ids.length === 0) return []
      return (
        assertSupabaseResult(
          await client.from('ticket_types').select('id, name, payment_channels').in('id', ids),
          'No se pudieron leer los medios de pago de las entradas.',
        ) ?? []
      )
    },
    verify: async (qrToken) => {
      assertQrTokenShape(qrToken)
      return rpc('get_ticket_by_qr_token', { p_qr_token: qrToken }, 'No se pudo verificar la entrada.')
    },
    /** Fila mínima para resolver un QR firmado (PT1): id, evento, qr_token y generación. */
    findTicketForSignedCredential: supabaseSignedTicketLoader(client),
    async findQrTokenByGateCode(gateCode) {
      const result = await client
        .from('tickets')
        .select('qr_token')
        .eq('gate_code', gateCode)
        .maybeSingle()
      if (result.error && isMissingSchemaColumn(result.error)) return null
      const row = assertSupabaseResult(result, 'No se pudo resolver el código de puerta.')
      return row?.qr_token ?? null
    },
    /**
     * Token de una entrada por su id, para sincronizar un ingreso que el
     * panel encoló sin señal desde la lista v2 (que no trae tokens). Lo usa
     * sólo esa ruta de staff: ningún escaneo resuelve ids.
     */
    async findQrTokenByTicketId(ticketId) {
      if (!QR_TOKEN_RE.test(String(ticketId ?? ''))) return null
      const result = await client.from('tickets').select('qr_token').eq('id', ticketId).maybeSingle()
      const row = assertSupabaseResult(result, 'No se pudo ubicar la entrada.')
      return row?.qr_token ?? null
    },
    availability: (eventSlug) =>
      rpc(
        'get_event_ticket_availability',
        { p_event_slug: eventSlug },
        'No se pudo consultar la disponibilidad.',
      ),
    listForEvent: (eventSlug) =>
      rpc(
        'staff_list_tickets_for_event',
        { p_event_slug: eventSlug },
        'No se pudieron listar las entradas.',
      ),
    setAccessOverride: (ticketId, override, actor) =>
      rpc(
        'staff_set_ticket_access_override',
        {
          p_ticket_id: ticketId,
          p_enabled: Boolean(override.enabled),
          p_valid_from: override.enabled ? override.validFrom : null,
          p_valid_until: override.enabled ? override.validUntil : null,
          p_actor: actor,
        },
        'No se pudo actualizar la excepción de acceso de la entrada.',
      ),
    async allowlist(eventSlug) {
      const [list, extras, warmupEntries] = await Promise.all([
        rpc(
          'staff_get_event_checkin_allowlist',
          { p_event_slug: eventSlug },
          'No se pudo descargar la lista de ingreso.',
        ),
        ticketListExtras(eventSlug),
        ticketWarmupEntries(eventSlug),
      ])
      if ((!extras?.size && !warmupEntries?.size) || !Array.isArray(list?.tickets)) return list
      return {
        ...list,
        tickets: list.tickets.map((ticket) => {
          const extra = extras?.get(ticket?.ticketId)
          const warmupAt = credentialSharesGateAndWarmup(ticket?.credentialScopes)
            ? (warmupEntries?.get(`${ticket.ticketId}|${WARMUP_WINDOW_PREFIX}${ticket.accessWindowKey}`) ?? null)
            : null
          if (!extra && !warmupAt) return ticket
          return {
            ...ticket,
            ...(extra?.bundleId ? { bundleId: extra.bundleId } : {}),
            ...(extra?.createdAt ? { createdAt: extra.createdAt } : {}),
            ...(warmupAt ? { warmupCheckedInAt: warmupAt } : {}),
          }
        }),
      }
    },
    /**
     * Sello corto de la lista. Si la función todavía no está en esta base
     * (migración sin aplicar), devolvemos null y el endpoint baja el JSON
     * completo en vez de dejar la puerta sin lista.
     */
    async allowlistRevision(eventSlug) {
      try {
        const revision = await rpc(
          'staff_get_event_checkin_allowlist_revision',
          { p_event_slug: eventSlug },
          'No se pudo revisar la lista de ingreso.',
        )
        if (revision == null || revision === '') return null
        return String(revision)
      } catch (error) {
        const code = error?.details?.code ?? error?.code
        if (code === 'PGRST202' || code === '42883') return null
        throw error
      }
    },
    /**
     * Resuelve el evento server-side a partir del slug. La ingesta de
     * telemetría de escaneo (`POST /checkin/scan-events`) nunca acepta un
     * eventId del cuerpo del request -- lo derivable de una cuenta cuyo
     * scope ya validó `assertEventSlugScope`.
     */
    async resolveEventIdBySlug(eventSlug) {
      const event = assertSupabaseResult(
        await client.from('events').select('id').eq('slug', eventSlug).maybeSingle(),
        'No se pudo resolver el evento.',
      )
      return event?.id ?? null
    },
    /** Primer tipo de entrada activo del evento, en el orden del catálogo. */
    async firstActiveTicketTypeId(eventId) {
      const row = assertSupabaseResult(
        await client
          .from('ticket_types')
          .select('id')
          .eq('event_id', eventId)
          .eq('active', true)
          .order('sort_order')
          .limit(1)
          .maybeSingle(),
        'No se pudo leer el tipo de entrada.',
      )
      return row?.id ?? null
    },
    /**
     * La entrada de prueba es de quien la generó: con el dueño puesto aparece
     * en su "Mis tickets". `account` es la misma cuenta que lee
     * `/api/tickets/mine` (atleta si hay sesión de atleta, si no staff).
     */
    /**
     * La entrada de prueba sirve ahora, no el día del evento: vigencia desde
     * ya y por `hours` horas. La foto (`valid_*`) destraba el QR en la
     * billetera; la excepción de acceso hace que la puerta la deje pasar
     * aunque hoy no sea una jornada del evento.
     */
    async openTestTicketWindow(orderId, hours = 24, now = new Date()) {
      const from = new Date(now.getTime() - 60_000).toISOString()
      const until = new Date(now.getTime() + hours * 3_600_000).toISOString()
      assertSupabaseResult(
        await client
          .from('tickets')
          .update({
            valid_from: from,
            valid_until: until,
            access_override_enabled: true,
            access_override_valid_from: from,
            access_override_valid_until: until,
          })
          .eq('order_id', orderId),
        'No se pudo habilitar la entrada de prueba.',
      )
      return { validFrom: from, validUntil: until }
    },
    async assignOrderOwner(orderId, account) {
      const column = account?.kind === 'staff' ? 'buyer_staff_user_id' : 'buyer_athlete_id'
      assertSupabaseResult(
        await client
          .from('ticket_orders')
          .update({ [column]: String(account.id) })
          .eq('id', orderId),
        'No se pudo asignar la entrada de prueba.',
      )
    },
    /**
     * Lectura corta antes de acreditar. `staff_check_in_ticket` vuelve a
     * validar pago, vigencia y zona; acá hace falta el evento para el
     * alcance del operador y la ventana efectiva para el pre-chequeo de
     * Node. Un UUID inválido es "no encontrada"; un error de base se propaga.
     */
    async locateTicketForCheckIn(qrToken) {
      if (!qrToken || !QR_TOKEN_RE.test(String(qrToken))) return null
      const result = await client
        .from('tickets')
        .select(
          'id, event_id, status, valid_from, valid_until, qr_validity_mode, access_override_enabled, access_override_valid_from, access_override_valid_until, attendee_name, credential_label, credential_scopes, ticket_types(name, access_usage_mode, qr_validity_mode), events(slug)',
        )
        .eq('qr_token', qrToken)
        .maybeSingle()
      if (result.error && isInvalidUuid(result.error)) return null
      const row = assertSupabaseResult(result, 'No se pudo resolver la entrada.')
      const located = ticketWindowForCheckIn(row)
      return located ? { ...located, holder: ticketHolderForStation(row) } : null
    },
    /**
     * Ídem para el ticket: un dispositivo de puerta reporta el código que
     * escaneó, pero el ticketId que se guarda en la telemetría siempre sale
     * de resolverlo acá, nunca de confiar en lo que mandó el cliente.
     */
    async resolveTicketByQrToken(qrToken) {
      if (!qrToken) return null
      try {
        const ticket = assertSupabaseResult(
          await client
            .from('tickets')
            .select('id, event_id, valid_from, valid_until')
            .eq('qr_token', qrToken)
            .maybeSingle(),
          'No se pudo resolver la entrada.',
        )
        return ticket ?? null
      } catch {
        // Un código de puerta con formato inválido no puede tumbar la
        // ingesta de telemetría entera -- se guarda como intento sin
        // ticketId resuelto, igual que un token que no existe.
        return null
      }
    },
    /**
     * Verificación por código cuando el QR no se puede leer: traduce el número
     * impreso en la entrada (`TCK-00000412`) o un DNI a la credencial que el
     * QR hubiera traído, SIEMPRE dentro del evento del puesto. Lo que se
     * devuelve es el token para seguir por el flujo de escaneo normal (pago,
     * vigencia, zona, uso único los decide `staff_check_in_ticket`), nunca un
     * veredicto propio.
     *
     * Un DNI puede dar varias: un entrenador tiene dos credenciales, y una
     * misma persona puede tener entrada e inscripción de atleta.
     */
    async lookupCheckinCredentials(
      eventId,
      { ticketCode = null, dni = null } = {},
    ) {
      const ticketQuery = () =>
        client
          .from('tickets')
          .select(
            'qr_token, ticket_code, gate_code, attendee_name, attendee_dni, credential_label, status, is_primary_credential, ticket_types(name)',
          )
          .eq('event_id', eventId)
      // El DNI se compara normalizado de los dos lados: lo tipeado y lo
      // guardado pueden traer puntos, espacios o un cero adelante. Se busca
      // por sus formas posibles (exacto, con índice) y se vuelve a comparar.
      const canonical = dni ? canonicalDni(dni) : null
      if (!ticketCode && !canonical) return []
      const variants = canonical ? dniStorageVariants(canonical) : []
      const sameDni = (value) => canonicalDni(value) === canonical
      let ticketRows
      if (ticketCode) {
        ticketRows = assertSupabaseResult(
          await ticketQuery()
            .eq('ticket_code', ticketCode)
            .order('created_at', { ascending: true })
            .limit(10),
          'No se pudo buscar la entrada.',
        )
      } else {
        // Las vigentes y las canceladas por separado (12/12): con un solo
        // `limit` en orden de alta, los reintentos de compra cancelados de un
        // DNI tapaban la entrada pagada y la puerta decía "no figura".
        const [active, cancelled] = await Promise.all([
          ticketQuery()
            .in('attendee_dni', variants)
            .neq('status', 'cancelada')
            .order('created_at', { ascending: true })
            .limit(10),
          ticketQuery()
            .in('attendee_dni', variants)
            .eq('status', 'cancelada')
            .order('created_at', { ascending: false })
            .limit(3),
        ])
        ticketRows = [
          ...(assertSupabaseResult(active, 'No se pudo buscar la entrada.') ?? []),
          ...(assertSupabaseResult(cancelled, 'No se pudo buscar la entrada.') ?? []),
        ]
      }
      const tickets = ticketCode ? ticketRows : (ticketRows ?? []).filter((row) => sameDni(row.attendee_dni))

      const matches = (tickets ?? []).map((ticket) => ({
        kind: 'ticket',
        code: ticket.qr_token,
        ticketCode: ticket.ticket_code,
        gateCode: ticket.gate_code ?? null,
        name: ticket.attendee_name,
        document: ticket.attendee_dni,
        label: ticket.credential_label ?? ticket.ticket_types?.name ?? null,
        status: ticket.status,
      }))

      // Atletas: sólo por DNI (el número de entrada es de espectadores). El
      // token de credencial es el mismo que lleva el QR de su perfil.
      if (canonical) {
        const athletes = assertSupabaseResult(
          await client
            .from('athletes')
            .select('id, full_name, document_id, credential_token')
            .in('document_id', variants)
            .limit(5),
          'No se pudo buscar el atleta.',
        )
        for (const athlete of (athletes ?? []).filter((row) => sameDni(row.document_id))) {
          if (!athlete?.credential_token) continue
          const registration = assertSupabaseResult(
            await client
              .from('event_registrations')
              .select('id, status')
              .eq('event_id', eventId)
              .eq('athlete_id', athlete.id)
              .neq('status', 'cancelada')
              .limit(1)
              .maybeSingle(),
            'No se pudo buscar la inscripción.',
          )
          if (registration) {
            matches.push({
              kind: 'registration',
              code: athlete.credential_token,
              ticketCode: null,
              gateCode: null,
              name: athlete.full_name,
              document: athlete.document_id,
              label: null,
              status: registration.status,
            })
          }
        }
      }

      // Lo vigente primero: lo que el guardia busca es la credencial que
      // puede abrir la puerta, no la compra cancelada de la semana pasada.
      return matches.sort(
        (left, right) => Number(left.status === 'cancelada') - Number(right.status === 'cancelada'),
      )
    },
    async resolveTicketById(ticketId) {
      if (!ticketId) return null
      try {
        const ticket = assertSupabaseResult(
          await client.from('tickets').select('id, event_id').eq('id', ticketId).maybeSingle(),
          'No se pudo resolver la entrada.',
        )
        return ticket ?? null
      } catch {
        return null
      }
    },
    scanReport: (eventSlug, { from, until, limit } = {}) =>
      rpc(
        'staff_get_event_scan_error_report',
        { p_event_slug: eventSlug, p_from: from ?? null, p_until: until ?? null, p_limit: limit ?? null },
        'No se pudo leer el informe de escaneos.',
      ),
    /**
     * Pasa a la hora anotada en la planilla un ingreso recién digitalizado.
     * La RPC sólo acepta filas "Planilla …" de hace menos de 5 minutos y una
     * hora anterior de la misma jornada; si no, devuelve false.
     */
    setPaperCheckInTime: (checkInId, markedAt) =>
      rpc(
        'staff_set_paper_check_in_time',
        { p_check_in_id: checkInId, p_marked_at: markedAt },
        'No se pudo registrar la hora de la planilla.',
      ),
    /**
     * Planilla de otra jornada: no registra un ingreso, pero en un pase de 1
     * día a elección fija el día del juego en el día marcado (20280115100000).
     * Así el sábado tildado en papel y cargado el domingo no vuelve a entrar
     * el domingo. Devuelve `{ locked, reason?, activatedAt? }`.
     */
    lockTicketDayFromPaper: (ticketId, markedAt, actorLabel, listReference) =>
      rpc(
        'staff_lock_ticket_day_from_paper',
        {
          p_ticket_id: ticketId,
          p_marked_at: markedAt,
          p_actor: actorLabel,
          p_list_reference: listReference,
        },
        'No se pudo fijar el día de la entrada desde la planilla.',
      ),
    /** Foto en vivo del operativo: personas, intentos, ritmo y puestos. */
    commandCenter: (eventSlug, { rateMinutes } = {}) =>
      rpc(
        'staff_get_event_command_center',
        { p_event_slug: eventSlug, p_rate_minutes: rateMinutes ?? null },
        'No se pudo leer el tablero del operativo.',
      ),
    /**
     * `zoneScope` es el alcance de la zona de quien escanea. Con él, la RPC
     * exige que la credencial habilite esa zona -- así la de ENTRENADOR abre la
     * entrada en calor y la de espectador no. Nulo no valida zona: una cuenta
     * de seguridad sin zona asignada sigue funcionando como antes, de modo que
     * esto no deja a nadie afuera de un día para el otro.
     */
    checkIn: (qrToken, gate, actor, zoneScope = null) =>
      rpc(
        'staff_check_in_ticket',
        { p_qr_token: qrToken, p_gate: gate || 'Puerta', p_actor: actor, p_zone_scope: zoneScope },
        'No se pudo registrar el ingreso.',
      ),
    /**
     * Reingreso del día (20280201100000): quien ya entró hoy por la puerta
     * vuelve a pasar. No escribe otro ingreso; audita `ticket.reentered`.
     * Devuelve `{ reentry: { at, gate, replayed }, checkIn }` (el ingreso de hoy).
     */
    reenterTicket: (qrToken, gate, actor, zoneScope = null) =>
      rpc(
        'staff_reenter_ticket',
        { p_qr_token: qrToken, p_gate: gate || 'Puerta', p_actor: actor, p_zone_scope: zoneScope },
        'No se pudo registrar el reingreso.',
      ),
    /** Lo mismo para el competidor: audita `registration.reentered`. */
    reenterRegistration: (registrationId, gate, actor, zoneScope = null) =>
      rpc(
        'staff_reenter_registration',
        { p_registration_id: registrationId, p_gate: gate || 'Puerta', p_actor: actor, p_zone_scope: zoneScope },
        'No se pudo registrar el reingreso.',
      ),
    /**
     * Un ingreso que saltea solo vigencia o zona. La RPC no reescribe la
     * credencial y audita `ticket.checked_in_override`.
     */
    checkInForce: (qrToken, gate, actor, zoneScope, force, reason) =>
      rpc(
        'staff_force_check_in_ticket',
        {
          p_qr_token: qrToken,
          p_gate: gate || 'Puerta',
          p_actor: actor,
          p_zone_scope: zoneScope,
          p_force: force,
          p_reason: reason,
        },
        'No se pudo registrar la excepción de ingreso.',
      ),
    async getRegistrationEventId(registrationId) {
      // Un id roto daba 22P02 → 503, y la puerta lo reintentaba para siempre
      // como si fuera una caída. Es "no encontrada".
      if (!QR_TOKEN_RE.test(String(registrationId ?? ''))) {
        throw new HttpError(404, 'Inscripcion no encontrada.')
      }
      const registration = assertSupabaseResult(
        await client
          .from('event_registrations')
          .select('event_id')
          .eq('id', registrationId)
          .maybeSingle(),
        'No se pudo validar la inscripcion.',
      )
      if (!registration) throw new HttpError(404, 'Inscripcion no encontrada.')
      return registration.event_id
    },
    /** Evento y foto de una inscripción: la foto que coteja el puesto de Seguridad. */
    async registrationPortrait(registrationId) {
      const registration = assertSupabaseResult(
        await client
          .from('event_registrations')
          .select('event_id, athlete:athletes(photo_path)')
          .eq('id', registrationId)
          .maybeSingle(),
        'No se pudo leer la foto de la inscripcion.',
      )
      if (!registration) return null
      return { eventId: registration.event_id, photoPath: registration.athlete?.photo_path ?? null }
    },
    /**
     * `zoneScope` sale de la cuenta que escanea. En la entrada en calor
     * (`athletes_coaches`) el ingreso es aparte del de la puerta y lo habilita
     * competir hoy o entrenar a alguien que compite hoy (20271204100000).
     */
    checkInRegistration: async (registrationId, gate, actor, zoneScope = null) => {
      const args = { p_registration_id: registrationId, p_gate: gate, p_actor: actor }
      if (!zoneScope) return rpc('staff_check_in_registration', args, 'No se pudo registrar el ingreso.')
      const result = await client.rpc('staff_check_in_registration', { ...args, p_zone_scope: zoneScope })
      // En calor, la RPC con zona es obligatoria: la anterior escribiría un
      // ingreso de puerta sin verificar el derecho de acceso al calentamiento.
      if (zoneScope !== 'athletes_coaches' && result.error && isMissingRelation(result.error)) {
        return rpc('staff_check_in_registration', args, 'No se pudo registrar el ingreso.')
      }
      return assertSupabaseResult(result, 'No se pudo registrar el ingreso.')
    },
    /** Si hoy entra a la entrada en calor, por qué, y a quién entrena. Sólo staff. */
    registrationWarmupAccess: async (registrationId) => {
      const result = await client.rpc('staff_registration_warmup_access', {
        p_registration_id: registrationId,
      })
      // Sin la migración no hay dato: la tarjeta no muestra el bloque y la RPC
      // de ingreso decide como antes.
      if (result.error && isMissingRelation(result.error)) return null
      return assertSupabaseResult(result, 'No se pudo leer el acceso a la entrada en calor.')
    },
    /**
     * Tanda, plataforma y hora de varias inscripciones, para que el puesto diga
     * cuándo compite cada atleta que entrena quien se escaneó. Sólo datos de la
     * grilla. Devuelve un Map por id de inscripción; sin tanda no hay entrada.
     */
    registrationSessions: async (registrationIds) => {
      const ids = [...new Set((registrationIds ?? []).filter(Boolean))]
      if (!ids.length) return new Map()
      const registrations = assertSupabaseResult(
        await client.from('event_registrations').select('id, event_session_id').in('id', ids),
        'No se pudieron leer las tandas.',
      )
      const sessionIds = [
        ...new Set((registrations ?? []).map((row) => row.event_session_id).filter(Boolean)),
      ]
      if (!sessionIds.length) return new Map()
      const sessions = assertSupabaseResult(
        await client.from('event_sessions').select('id, name, platform, starts_at').in('id', sessionIds),
        'No se pudieron leer las tandas.',
      )
      const byId = new Map((sessions ?? []).map((row) => [row.id, row]))
      return new Map(
        (registrations ?? [])
          .filter((row) => byId.has(row.event_session_id))
          .map((row) => [row.id, byId.get(row.event_session_id)]),
      )
    },
    /**
     * Fechas en que la credencial del competidor abre la puerta (días del
     * torneo, hora de Argentina). La barrera es `staff_check_in_registration`;
     * esto es para que la puerta lo diga antes de tocar "Registrar". Sin la
     * migración devuelve null y la tarjeta sigue como antes.
     */
    registrationDoorWindow: async (registrationId) => {
      const result = await client.rpc('staff_registration_door_window', {
        p_registration_id: registrationId,
      })
      if (result.error && isMissingRelation(result.error)) return null
      return assertSupabaseResult(result, 'No se pudieron leer las fechas del torneo.')
    },
    /**
     * Quién entrena a este competidor, para la tarjeta de la puerta (sólo
     * staff). Dos fuentes: lo que validó el staff en el pesaje de ESTE torneo
     * (`event_registration_coaches`) y lo que el atleta declaró en su perfil
     * (`athletes.coach_*`). Sin las tablas o columnas devuelve null y la
     * tarjeta no muestra el dato.
     */
    registrationCoaches: async (registrationId) => {
      const isMissing = (error) =>
        error && (isMissingRelation(error) || isMissingSchemaColumn(error) || error.code === '42P01')
      const registration = await client
        .from('event_registrations')
        .select('athlete_id')
        .eq('id', registrationId)
        .maybeSingle()
      if (isMissing(registration.error)) return null
      const athleteId = assertSupabaseResult(registration, 'No se pudo leer la inscripción.')
        ?.athlete_id
      if (!athleteId) return null

      const links = await client
        .from('event_registration_coaches')
        .select('coach_athlete_id')
        .eq('registration_id', registrationId)
      if (isMissing(links.error)) return null
      const validatedIds = (assertSupabaseResult(links, 'No se pudo leer el entrenador.') ?? [])
        .map((row) => row.coach_athlete_id)
        .filter(Boolean)

      const profile = await client
        .from('athletes')
        .select('coach_athlete_id, coach_name, coach_self_coached')
        .eq('id', athleteId)
        .maybeSingle()
      if (isMissing(profile.error)) return null
      const declared = assertSupabaseResult(profile, 'No se pudo leer el entrenador.') ?? {}

      const ids = [...new Set([...validatedIds, declared.coach_athlete_id].filter(Boolean))]
      const names = new Map()
      if (ids.length > 0) {
        const people = assertSupabaseResult(
          await client.from('athletes').select('id, full_name').in('id', ids),
          'No se pudo leer el entrenador.',
        )
        for (const person of people ?? []) names.set(person.id, person.full_name)
      }

      const declaredName = declared.coach_athlete_id
        ? (names.get(declared.coach_athlete_id) ?? null)
        : (declared.coach_name ?? null)
      return {
        validated: validatedIds.map((id) => names.get(id)).filter(Boolean),
        declared: declaredName,
        self_coached: Boolean(declared.coach_self_coached),
      }
    },
    redeemAddon: (qrToken, addonId, actor) =>
      rpc(
        'staff_redeem_ticket_addon',
        { p_qr_token: qrToken, p_addon_id: addonId, p_actor: actor },
        'No se pudo canjear el beneficio.',
      ),
    /**
     * Recuperación pública de una compra ya hecha: el link del mail de
     * confirmación no lleva un token propio (el servidor nunca guarda el
     * `orderAccessToken` original, sólo su hash) -- referencia + mail del
     * comprador hace de credencial en su lugar. `reference` tiene 48 bits de
     * aleatoriedad (`TORD-` + 6 bytes al azar); exigir también el mail evita
     * que alcance con adivinarla sola.
     */
    findOrderByReferenceAndEmail(reference, email) {
      return loadBuyerOrder(client, reference, email)
    },
    findOrderByReference(reference) {
      return loadBuyerOrder(client, reference, null)
    },
    /** Suma de reemisiones de cada compra: entra en la firma del enlace del mail. */
    orderCredentialGenerations(orderIds) {
      return readOrderCredentialGenerations(client, orderIds)
    },
    /**
     * Orden lista para el mail de confirmación: reenvío de staff (por id) o
     * del comprador (referencia + mail). No devuelve el token de acceso.
     */
    /**
     * Compras acreditadas con ese mail para eventos que todavía no pasaron
     * (o pasaron hace menos de tres días). Sólo ids: el reenvío vuelve a leer
     * cada una con `findOrderForConfirmation`. Sirve a "perdí el mail" sin
     * código de compra; el mail sale a esa misma casilla.
     */
    async listApprovedOrderIdsByEmail(email, { now = new Date(), limit = 10 } = {}) {
      const since = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString()
      const rows = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select('id, created_at, event:events!inner(starts_at)')
          .ilike('buyer_email', exactEmailPattern(email))
          .eq('status', 'aprobado')
          .gte('event.starts_at', since)
          .order('created_at', { ascending: false })
          .limit(limit),
        'No se pudieron leer las compras del mail.',
      )
      return (rows ?? []).map((row) => row.id)
    },
    async findOrderForConfirmation({
      orderId = null,
      reference = null,
      email = null,
      ticketsOnlyIfApproved = false,
    } = {}) {
      let orderQuery = client
        .from('ticket_orders')
        .select(
          'id, event_id, status, buyer_name, buyer_email, reference, updated_at, event:events(id, title, slug, starts_at, venue)',
        )
      if (orderId) orderQuery = orderQuery.eq('id', orderId)
      else {
        orderQuery = orderQuery.eq('reference', reference)
        if (email) orderQuery = orderQuery.ilike('buyer_email', exactEmailPattern(email))
      }
      const order = assertSupabaseResult(
        await orderQuery.maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order) return null
      // La pestaña del comprador pregunta cada pocos segundos mientras espera la
      // acreditación, y sin acreditar la respuesta no lleva entradas: leerlas
      // era un viaje a la base (dos, si falta la columna) que se descartaba.
      if (ticketsOnlyIfApproved && order.status !== 'aprobado') {
        return { order, tickets: [], event: order.event ?? null }
      }
      const ticketColumns =
        'id, order_id, ticket_code, qr_token, attendee_name, status, credential_label, is_primary_credential, qr_validity_mode, ticket_types(name)'
      const withGate = await client
        .from('tickets')
        .select(ticketColumns.replace('qr_token,', 'qr_token, gate_code,'))
        .eq('order_id', order.id)
        .order('created_at')
      const tickets =
        assertSupabaseResult(
          withGate.error && isMissingSchemaColumn(withGate.error)
            ? await client
                .from('tickets')
                .select(ticketColumns)
                .eq('order_id', order.id)
                .order('created_at')
            : withGate,
          'No se pudieron leer las entradas de la orden.',
        ) ?? []
      return { order, tickets, event: order.event ?? null }
    },
    /**
     * La pestaña que acaba de pagar todavía tiene el token de la compra.
     * Con eso lee el QR ya acreditado, sin volver a pedir el mail.
     */
    /**
     * El comprador cambia de medio de pago: su orden de transferencia o
     * efectivo, todavía sin comprobante, se cancela y libera el cupo. Sin esto
     * quedaba reservando lugar y aparecía duplicada en la Caja y en la puerta.
     * Mercado Pago no entra: un pago puede acreditarse después.
     */
    async abandonOrderForBuyer(orderId, accessToken) {
      await requireOrderAccess(orderId, accessToken)
      const order = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select('id, status, provider, manual_payment_channel, payment_proof_path')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order) throw new HttpError(404, 'Orden no encontrada.')
      if (order.status === 'cancelado') return { status: 'cancelado' }
      const switchable =
        order.provider === 'manual' &&
        ['bank_transfer', 'cash_pitbull'].includes(order.manual_payment_channel) &&
        ['creado', 'pendiente'].includes(order.status) &&
        !order.payment_proof_path
      if (!switchable) {
        throw new HttpError(409, 'Esta compra ya no se puede cambiar. Escribinos y lo resolvemos.')
      }
      // Sin motivo a propósito: la función se niega a cancelar una orden que
      // Finanzas acreditó entre la lectura y este paso.
      let result
      try {
        result = await rpc(
          'staff_cancel_ticket_order',
          { p_order_id: orderId, p_reason: null, p_actor: 'comprador:cambio-de-medio' },
          'No se pudo cambiar el medio de pago.',
        )
      } catch (error) {
        // El mensaje de la función le habla a Finanzas ("Indicá el motivo…").
        if (Number(error?.status) >= 500) throw error
        throw new HttpError(409, 'Esta compra ya no se puede cambiar. Escribinos y lo resolvemos.')
      }
      return { status: result?.order?.status ?? 'cancelado' }
    },
    async findOrderForBuyer(orderId, accessToken) {
      await requireOrderAccess(orderId, accessToken)
      return this.findOrderForConfirmation({ orderId, ticketsOnlyIfApproved: true })
    },
    async listPending() {
      const rows = assertSupabaseResult(
        await readOrdersWithDays(PENDING_MANUAL_ORDER_SELECT, (columns) =>
          client
            .from('ticket_orders')
            .select(columns)
            .eq('provider', 'manual')
            .in('status', OPEN_TICKET_ORDER_STATUSES)
            .order('created_at', { ascending: false }),
        ),
        'No se pudieron listar las ordenes pendientes.',
      )
      return rows.map(mapTicketOrderRow)
    },
    /**
     * Historial completo para Finanzas: a diferencia de `listPending`, no se
     * restringe a `provider = 'manual'` -- una vista de administración de
     * ventas que sólo mostrara transferencias no serviría para responder
     * "cuánto se vendió" de un evento. El filtro de estado sí viaja a la
     * consulta (mismo criterio que `listPaymentOrders` del lado atleta): quien
     * mira "aprobadas" no necesita que le lleguen las 500 pendientes primero.
     */
    /** Órdenes de entradas de UN evento (panel de cobros del organizador). */
    async listOrdersForEvent(eventId, { limit = 200 } = {}) {
      // Una columna de una migración sin aplicar no puede dejar al organizador
      // sin la lista de cobros: se prueba de la proyección completa a la base.
      let result = null
      for (const select of TICKET_ORDER_SELECT_TIERS) {
        result = await readOrdersWithDays(select, (columns) =>
          client
            .from('ticket_orders')
            .select(columns)
            .eq('event_id', eventId)
            .order('created_at', { ascending: false })
            .limit(limit),
        )
        if (!result?.error || !isMissingSchemaColumn(result.error)) break
      }
      const rows = assertSupabaseResult(result, 'No se pudieron listar las ordenes de entradas del evento.')
      return rows.map(mapTicketOrderRow)
    },
    async listOrders(rawFilters = {}) {
      const filters = await withTicketMatches(rawFilters)
      if (filters.all) {
        let result = await readOrdersWithDays(TICKET_ORDER_SELECT, (columns) =>
          readAllOrders(columns, filters),
        )
        if (result.error && isMissingSchemaColumn(result.error)) {
          result = await readAllOrders(TICKET_ORDER_BASE_COLUMNS, filters)
        }
        const rows = assertSupabaseResult(result, 'No se pudieron listar las ordenes de entradas.')
        return rows.slice(0, ORDER_EXPORT_MAX).map(mapTicketOrderRow)
      }
      let result = await readOrdersWithDays(TICKET_ORDER_SELECT, (columns) =>
        queryOrders(columns, filters, { lifecycle: true }),
      )
      // API desplegada antes que la migración de trazabilidad: se lee con la
      // proyección y los filtros de siempre en vez de dejar a Finanzas sin
      // la lista de cobros.
      if (result.error && isMissingSchemaColumn(result.error)) {
        result = await readOrdersWithDays(TICKET_ORDER_SELECT_WITHOUT_REFUND_FLAG, (columns) =>
          queryOrders(columns, filters, { lifecycle: true }),
        )
      }
      if (result.error && isMissingSchemaColumn(result.error)) {
        result = await readOrdersWithDays(TICKET_ORDER_BASE_COLUMNS, (columns) =>
          queryOrders(columns, filters, { lifecycle: false }),
        )
      }
      const rows = assertSupabaseResult(result, 'No se pudieron listar las ordenes de entradas.')
      return attachTicketMailIssues(client, rows.map(mapTicketOrderRow))
    },
    /** Totales del filtro completo del historial, no de las 200 filas listadas. */
    async orderTotals(rawFilters = {}) {
      const result = await readAllOrders('id,status,amount,currency', await withTicketMatches(rawFilters))
      return summarizeOrderTotals(
        assertSupabaseResult(result, 'No se pudieron sumar las ordenes de entradas.'),
      )
    },
    /**
     * Contadores y monto pendiente para los chips de estado, calculados en la
     * base y no sobre las filas que ya viajaron al navegador -- mismo patrón
     * que `paymentOrderCounts` del lado atleta.
     */
    async orderCounts({ eventId = null } = {}) {
      const scoped = () => {
        let builder = client.from('ticket_orders').select('id', { count: 'exact', head: true })
        if (eventId) builder = builder.eq('event_id', eventId)
        return builder
      }

      let pendingAmountsQuery = client
        .from('ticket_orders')
        .select('amount')
        .in('status', OPEN_TICKET_ORDER_STATUSES)
      if (eventId) pendingAmountsQuery = pendingAmountsQuery.eq('event_id', eventId)

      // Retenidas por el cron, no canceladas por una persona (ver
      // OPEN_OR_HELD_PROOF_LIFECYCLE). Sin la columna, el criterio de siempre.
      const heldProofBase = () =>
        scoped()
          .eq('status', 'cancelado')
          .eq('provider', 'manual')
          .is('rejected_at', null)
          .not('payment_proof_path', 'is', null)
      const heldProofQuery = heldProofBase()
        .is('cancelled_at', null)
        .then((result) =>
          result.error &&
          (isMissingSchemaColumn(result.error) || isOpaquePostgrestError(result))
            ? heldProofBase()
            : result,
        )

      const [
        pendingRes,
        pendingWithProofRes,
        awaitingProofRes,
        approvedRes,
        rejectedRes,
        cancelledRes,
        heldProofRes,
        totalRes,
        pendingAmounts,
      ] =
        await Promise.all([
          scoped().in('status', OPEN_TICKET_ORDER_STATUSES),
          scoped().in('status', OPEN_TICKET_ORDER_STATUSES).not('payment_proof_path', 'is', null),
          scoped().in('status', OPEN_TICKET_ORDER_STATUSES).is('payment_proof_path', null),
          scoped().eq('status', 'aprobado'),
          scoped().eq('status', 'rechazado'),
          scoped().eq('status', 'cancelado'),
          heldProofQuery,
          scoped(),
          pendingAmountsQuery.limit(OPEN_AMOUNT_SAMPLE_LIMIT),
        ])

      for (const response of [
        pendingRes,
        pendingWithProofRes,
        awaitingProofRes,
        approvedRes,
        rejectedRes,
        cancelledRes,
        heldProofRes,
        totalRes,
      ]) {
        assertSupabaseResult(response, 'No se pudieron contar las ordenes de entradas.')
      }
      const amounts = assertSupabaseResult(
        pendingAmounts,
        'No se pudo sumar lo pendiente de cobro.',
      )

      const heldProof = heldProofRes.count ?? 0
      return {
        pending: pendingRes.count ?? 0,
        // Abiertas con comprobante (a validar) y abiertas sin él (a la espera
        // de que paguen). Juntas dan `pending`.
        pendingWithProof: pendingWithProofRes.count ?? 0,
        awaitingProof: awaitingProofRes.count ?? 0,
        heldProof,
        aprobado: approvedRes.count ?? 0,
        rechazado: rejectedRes.count ?? 0,
        // Las que tienen comprobante viven en "Por validar", no en el historial
        // de canceladas. Así los chips no cuentan dos veces la misma orden.
        cancelado: Math.max(0, (cancelledRes.count ?? 0) - heldProof),
        all: totalRes.count ?? 0,
        openAmount: (amounts ?? []).reduce((sum, row) => sum + (Number(row.amount) || 0), 0),
        openAmountTruncated: (pendingRes.count ?? 0) > (amounts?.length ?? 0),
      }
    },
    /**
     * KPIs de ventas para el tab "Análisis" de Pagos. Sólo lectura -- sin
     * `SECURITY DEFINER` ni RPC: el server ya usa la service-role key
     * (bypassea RLS), así que un reporte no tiene la razón de negocio (locks,
     * idempotencia) que sí justifica una RPC en las mutaciones de este
     * dominio. La agregación es pura, en `ticketSalesAggregation.js` --
     * testeable sin Supabase.
     */
    async capacitySummary(eventId) {
      const [typesRes, limitRes, ticketsRes] = await Promise.all([
        client.from('ticket_types').select('id, name, quota').eq('event_id', eventId).eq('active', true),
        client
          .from('event_capacity_rules')
          .select('limit_count')
          .eq('event_id', eventId)
          .eq('scope', 'event')
          .eq('key', '')
          .maybeSingle(),
        // `is_primary_credential`: una compra de entrenador emite 2
        // credenciales por 1 sola entrada -- contarlas todas duplicaría
        // "vendidas" (mismo criterio que create_ticket_order_v3).
        // Paginado: PostgREST corta en 1000 filas y, pasado ese número,
        // "vendidas" y "cupo restante" salían mal sin aviso.
        fetchAllRows(() =>
          client
            .from('tickets')
            .select('ticket_type_id, status')
            .eq('event_id', eventId)
            .eq('is_primary_credential', true)
            .order('id'),
        ),
      ])
      const types = assertSupabaseResult(typesRes, 'No se pudieron leer los tipos de entrada.')
      const limit = assertSupabaseResult(limitRes, 'No se pudo leer el cupo del evento.')
      const ticketRows = assertSupabaseResult(ticketsRes, 'No se pudieron leer las entradas.')
      return aggregateCapacity(types ?? [], limit?.limit_count ?? null, ticketRows ?? [])
    },
    /**
     * Plata recaudada por moneda y canal, `ticket_orders.amount` -- nunca
     * `sum(tickets.unit_price)`: en una orden Wise los tickets quedan con el
     * precio en ARS pero la orden vale en USD (`ticket_orders.currency`).
     */
    async revenueSummary(eventId, { fromISO, toISO } = {}) {
      const build = () => {
        let builder = client
          .from('ticket_orders')
          .select('provider, manual_payment_channel, currency, amount, created_at')
          .eq('event_id', eventId)
          .eq('status', 'aprobado')
        if (fromISO) builder = builder.gte('created_at', fromISO)
        if (toISO) builder = builder.lt('created_at', toISO)
        return builder.order('id')
      }
      const rows = assertSupabaseResult(await fetchAllRows(build), 'No se pudo calcular lo recaudado.')
      return aggregateRevenue(rows ?? [])
    },
    /**
     * Entradas vendidas por día -- eje `created_at`, no `approved_at`:
     * `approved_at` queda `null` en toda orden manual (sólo lo pueblan los
     * paths de Mercado Pago), así que no sirve como fecha de acreditación
     * para transferencia/efectivo/Wise.
     */
    async dailyTicketsSold(eventId, { fromISO, toISO } = {}) {
      const build = () => {
        let builder = client
          .from('tickets')
          .select('created_at')
          .eq('event_id', eventId)
          .eq('is_primary_credential', true)
          .eq('status', 'pagada')
        if (fromISO) builder = builder.gte('created_at', fromISO)
        if (toISO) builder = builder.lt('created_at', toISO)
        return builder.order('id')
      }
      const rows = assertSupabaseResult(await fetchAllRows(build), 'No se pudo leer la serie de ventas.')
      return bucketByDay(rows ?? [], fromISO, toISO)
    },
    async approve(orderId, actor, { overrideReason = null } = {}) {
      const order = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select('provider, status, payment_proof_path, manual_payment_channel')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order) throw new HttpError(404, 'Orden no encontrada.')
      if (order.provider !== 'manual') {
        throw new HttpError(400, 'Mercado Pago solo se acredita por webhook.')
      }
      const trimmedOverride =
        typeof overrideReason === 'string' ? overrideReason.trim() || null : null
      const hasProof =
        typeof order.payment_proof_path === 'string' && order.payment_proof_path.trim().length > 0
      const isCash = order.manual_payment_channel === 'cash_pitbull'
      // Sin archivo, transferencia y Wise no se acreditan. El motivo viaja a la
      // RPC, que lo vuelve a exigir y lo deja en la bitácora. El efectivo no lo pide.
      if (!hasProof && !isCash && !trimmedOverride) {
        throw new HttpError(
          409,
          'Para aprobar una transferencia sin comprobante hay que indicar un motivo.',
        )
      }
      const approvalArgs = {
        p_order_id: orderId,
        p_actor: actor ?? null,
      }
      if (trimmedOverride) approvalArgs.p_override_reason = trimmedOverride
      return rpc('staff_approve_ticket_order', approvalArgs, 'No se pudo aprobar la orden.')
    },
    async reject(orderId, reason, actor) {
      return rpc(
        'reject_ticket_payment_order',
        { p_order_id: orderId, p_reason: reason ?? null, p_actor: actor ?? null },
        'No se pudo rechazar la orden.',
      )
    },
    /**
     * Revoca una orden manual: aprobada o abierta pasa a `cancelado` y sus QR
     * dejan de abrir la puerta. Mercado Pago se cancela reembolsando (el
     * webhook revoca), así que la RPC lo rechaza.
     */
    async cancel(orderId, reason, actor) {
      return rpc(
        'staff_cancel_ticket_order',
        { p_order_id: orderId, p_reason: reason ?? null, p_actor: actor ?? null },
        'No se pudo cancelar la orden.',
      )
    },
    /**
     * Cancela sólo una compra todavía abierta (creada o pendiente). La RPC sin
     * motivo se niega a cancelar una aprobada, y lo decide con la fila de la
     * orden trabada: si otro guardia la aprobó entre la lectura y este paso,
     * gana la aprobación y no se anula una entrada cobrada (auditoría 13/12).
     * El motivo se guarda después, sólo sobre la orden que este pedido canceló.
     */
    async cancelOpen(orderId, reason, actor) {
      let result
      try {
        result = await rpc(
          'staff_cancel_ticket_order',
          { p_order_id: orderId, p_reason: null, p_actor: actor ?? null },
          'No se pudo cancelar la orden.',
        )
      } catch (error) {
        // PLU01 (aprobada sin motivo) o PLU03 (ya cerrada): cambió de estado.
        if (![400, 409].includes(Number(error?.status))) throw error
        throw new HttpError(409, 'Esta compra ya no está pendiente.')
      }
      const text = String(reason ?? '').trim()
      if (!text || result?.duplicate) return { ...result, reasonSaved: !text }
      const { data, error } = await client
        .from('ticket_orders')
        .update({ cancellation_reason: text })
        .eq('id', orderId)
        .eq('status', 'cancelado')
        .is('cancellation_reason', null)
        .select('cancellation_reason')
        .maybeSingle()
      if (error || !data) return { ...result, reasonSaved: false }
      return { ...result, order: { ...result?.order, cancellation_reason: data.cancellation_reason }, reasonSaved: true }
    },
    /** Rechazada o cancelada vuelve a `aprobado`, revalidando el cupo. */
    async reinstate(orderId, actor) {
      return rpc(
        'staff_reinstate_ticket_order',
        { p_order_id: orderId, p_actor: actor ?? null },
        'No se pudo volver a aceptar la orden.',
      )
    },
    /** Lista de invitados: una orden `courtesy` acreditada por persona. */
    async issueGuestTickets({ eventSlug, ticketTypeId, guests, label }, actor) {
      const result = await rpc(
        'staff_issue_guest_tickets',
        {
          p_event_slug: eventSlug,
          p_ticket_type_id: ticketTypeId,
          p_guests: guests,
          p_label: label ?? null,
          p_actor: actor ?? null,
        },
        'No se pudo emitir la lista de invitados.',
      )
      await applyCourtesyCredentialLabel(result, label)
      return result
    },
    /**
     * Invitaciones del evento, vigentes y dadas de baja: el panel muestra las
     * dos para que una baja no parezca un invitado que nunca se cargó.
     *
     * `checkedInAt` es el ingreso que agota la invitación en la jornada
     * vigente (`ticketEntryUsedToday`): en una cortesía de 2 días, el ingreso
     * del sábado no la marca como usada el domingo.
     */
    async listGuestOrders(eventId) {
      const now = new Date()
      const rows = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select(
            `id, buyer_name, buyer_email, status, reference, courtesy_label, created_at,
             cancelled_at, cancellation_reason,
             tickets(id, ticket_code, attendee_name, attendee_dni, status, credential_label,
                     is_primary_credential, qr_validity_mode,
                     check_ins(scanned_at, gate, access_window_key))`,
          )
          .eq('event_id', eventId)
          .eq('provider', 'manual')
          .eq('manual_payment_channel', 'courtesy')
          .order('created_at', { ascending: false })
          .limit(500),
        'No se pudo leer la lista de invitados.',
      )
      return (rows ?? []).map((order) => {
        const tickets = order.tickets ?? []
        const primary = tickets.find((ticket) => ticket.is_primary_credential) ?? tickets[0]
        const checkIn = tickets
          .map((ticket) => ticketEntryUsedToday(ticket, now))
          .filter(Boolean)
          .sort((a, b) => String(a.scanned_at).localeCompare(String(b.scanned_at)))[0]
        return {
          orderId: order.id,
          reference: order.reference,
          status: order.status,
          fullName: primary?.attendee_name ?? order.buyer_name,
          dni: primary?.attendee_dni ?? null,
          email: order.buyer_email ?? null,
          label: order.courtesy_label ?? null,
          ticketCode: primary?.ticket_code ?? null,
          credentialCount: tickets.length,
          createdAt: order.created_at,
          cancelledAt: order.cancelled_at ?? null,
          cancellationReason: order.cancellation_reason ?? null,
          checkedInAt: checkIn?.scanned_at ?? null,
          checkedInGate: checkIn?.gate ?? null,
        }
      })
    },
    /**
     * QR de cortesías vigentes del evento (las elegidas). Solo entradas
     * acreditadas y sin ingreso en la jornada vigente: lo que todavía abre la
     * puerta hoy. Un pase de 2 días que entró ayer vuelve a salir.
     */
    async listGuestPasses(eventId, orderIds) {
      const rows = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select(ORDER_PASSES_SELECT)
          .eq('event_id', eventId)
          .eq('provider', 'manual')
          .eq('manual_payment_channel', 'courtesy')
          .eq('status', 'aprobado')
          .in('id', orderIds),
        'No se pudieron leer las entradas de los invitados.',
      )
      return mapOrderPasses(rows, new Date())
    },
    /**
     * Pases de UNA compra aprobada, de cualquier canal, para que la puerta baje
     * el PDF y se lo pase a la persona (12/12). La ruta ya verificó el evento.
     */
    async listOrderPasses(orderId) {
      const rows = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select(ORDER_PASSES_SELECT)
          .eq('id', orderId)
          .eq('status', 'aprobado'),
        'No se pudieron leer las entradas de la compra.',
      )
      return mapOrderPasses(rows, new Date())
    },
    /** Asiento en `domain_audit_logs`. Lanza si no se pudo escribir. */
    async recordAudit({ action, entityType, entityId, actorId, metadata = {} }) {
      assertSupabaseResult(
        await client.from('domain_audit_logs').insert({
          action,
          entity_type: entityType,
          entity_id: String(entityId),
          actor_type: 'staff',
          actor_id: actorId ?? null,
          metadata,
        }),
        'No se pudo registrar la descarga en la auditoría.',
      )
    },
    async findOrderSummary(orderId) {
      return assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select('id, event_id, provider, manual_payment_channel, status')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
    },
    /**
     * Vuelve a pendiente una orden manual que el vencimiento canceló con el
     * comprobante ya cargado. No acredita: Finanzas sigue aprobando por el
     * camino de siempre. La RPC rechaza un rechazo explícito de staff.
     */
    async reopen(orderId, reason, actor) {
      return rpc(
        'staff_reopen_cancelled_ticket_order',
        { p_order_id: orderId, p_actor: actor ?? null, p_reason: reason ?? null },
        'No se pudo reabrir la orden.',
      )
    },
    /**
     * Reabre y acredita en la misma transacción. El mail lo manda la ruta,
     * igual que una aprobación común: esta función no habla con el proveedor.
     */
    async settleCancelled(orderId, reason, actor) {
      return rpc(
        'staff_settle_cancelled_ticket_order',
        { p_order_id: orderId, p_actor: actor ?? null, p_reason: reason ?? null },
        'No se pudo acreditar la orden.',
      )
    },
    async createProofUpload(orderId, accessToken, fileName) {
      const order = await requireOrderAccess(orderId, accessToken)
      if (order.provider !== 'manual') throw new HttpError(400, 'La orden no admite comprobante.')
      const safeName = String(fileName)
        .replace(/[^\w.\-()+ ]/g, '_')
        .slice(0, 120)
      const path = `${orderId}/${Date.now()}-${safeName}`
      const signed = assertSupabaseResult(
        await client.storage.from(PROOF_BUCKET).createSignedUploadUrl(path),
        'No se pudo preparar el comprobante.',
      )
      return { path, token: signed.token }
    },
    /**
     * Venta en puerta: URL firmada para la foto del comprobante, sin token de
     * comprador (la pide el staff que acaba de crear la orden). La carpeta es
     * el id de la orden, como exige `register_ticket_payment_proof`.
     */
    async createStaffProofUpload(orderId, fileName) {
      const safeName = String(fileName)
        .replace(/[^\w.\-()+ ]/g, '_')
        .slice(0, 120)
      const path = `${orderId}/${Date.now()}-${safeName}`
      const signed = assertSupabaseResult(
        await client.storage.from(PROOF_BUCKET).createSignedUploadUrl(path),
        'No se pudo preparar el comprobante.',
      )
      return { path, token: signed.token }
    },
    /**
     * "Aprobar QRs": compras manuales pendientes de un evento (transferencia,
     * con o sin comprobante, y efectivo en el lugar) y, si `includeApproved`,
     * también las aprobadas, para reenviar el QR o corregir el mail.
     * `buildDoorQueue` las filtra y enmascara: el mail y el DNI no salen de acá.
     */
    async listDoorQueue(eventId, { limit = 200, includeApproved = false } = {}) {
      const select =
        'id, reference, status, provider, manual_payment_channel, payment_proof_path, buyer_name, buyer_email, buyer_athlete_id, amount, currency, created_at, payment_proof_uploaded_at, tickets(ticket_code,attendee_name,attendee_dni,ticket_type_id,status,is_primary_credential,ticket_types(name))'
      const pending = client
        .from('ticket_orders')
        .select(select)
        .eq('event_id', eventId)
        .eq('provider', 'manual')
        .in('manual_payment_channel', ['bank_transfer', 'cash_pitbull'])
        .eq('status', 'pendiente')
        .order('created_at', { ascending: false })
        .limit(limit)
      const approved = includeApproved
        ? client
            .from('ticket_orders')
            .select(select)
            .eq('event_id', eventId)
            .eq('status', 'aprobado')
            .order('created_at', { ascending: false })
            .limit(limit)
        : null
      // Buscando, también lo que venció solo: quien transfirió sin subir la
      // foto llega a la puerta con la compra cancelada por el vencimiento.
      // Lo que canceló o rechazó el staff no vuelve por acá.
      const expired = includeApproved
        ? client
            .from('ticket_orders')
            .select(select)
            .eq('event_id', eventId)
            .eq('provider', 'manual')
            .in('manual_payment_channel', ['bank_transfer', 'cash_pitbull'])
            .eq('status', 'cancelado')
            .is('cancelled_at', null)
            .is('rejected_at', null)
            .order('created_at', { ascending: false })
            .limit(limit)
        : null
      const [pendingResult, approvedResult, expiredResult] = await Promise.all([
        pending,
        approved,
        expired,
      ])
      const rows = assertSupabaseResult(
        pendingResult,
        'No se pudieron listar las compras que esperan en la puerta.',
      )
      const approvedRows = approvedResult
        ? assertSupabaseResult(approvedResult, 'No se pudieron buscar las compras aprobadas.')
        : []
      const expiredRows = expiredResult
        ? assertSupabaseResult(expiredResult, 'No se pudieron buscar las compras vencidas.')
        : []
      return [...(rows ?? []), ...(approvedRows ?? []), ...expiredRows]
    },
    /**
     * Compras aprobadas de estos compradores (por cuenta o por mail), para
     * marcar en «Aprobar QRs» la pendiente que repite una que ya salió.
     */
    async listApprovedForBuyers(eventId, { athleteIds = [], emails = [] } = {}) {
      const ids = [...new Set(athleteIds.filter(Boolean))].slice(0, 300)
      const mails = [...new Set(emails.map((mail) => String(mail ?? '').trim()).filter(Boolean))].slice(0, 300)
      if (!ids.length && !mails.length) return []
      const select =
        'id, reference, status, buyer_athlete_id, buyer_email, created_at, tickets(is_primary_credential,access_activated_at,ticket_types(name))'
      const base = () =>
        client.from('ticket_orders').select(select).eq('event_id', eventId).eq('status', 'aprobado')
      const results = await Promise.all([
        ids.length ? base().in('buyer_athlete_id', ids) : null,
        mails.length ? base().in('buyer_email', mails) : null,
      ])
      const seen = new Set()
      const rows = []
      for (const result of results) {
        if (!result) continue
        for (const row of assertSupabaseResult(result, 'No se pudieron leer las compras aprobadas.') ?? []) {
          if (seen.has(row.id)) continue
          seen.add(row.id)
          rows.push(row)
        }
      }
      return rows
    },
    /**
     * "Entradas → Todas" (12/12): todas las compras de un evento, de cualquier
     * canal y estado, para que Seguridad vea lo vendido, quién ya entró y a
     * quién no le llegó el mail. `buildDoorOrders` decide qué sale de acá
     * según la cuenta (el puesto compartido no ve mails ni códigos).
     */
    async listDoorOrders(eventId, { limit = 2000 } = {}) {
      const rows = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select(
            'id, reference, status, provider, manual_payment_channel, payment_proof_path, buyer_name, buyer_email, buyer_athlete_id, amount, currency, created_at, approved_at, payment_proof_uploaded_at, cancelled_at, rejected_at, cancelled_from_status, tickets(ticket_code,attendee_name,attendee_dni,ticket_type_id,is_primary_credential,gate_code,access_activated_at,status,ticket_types(name))',
          )
          .eq('event_id', eventId)
          .order('created_at', { ascending: false })
          .limit(limit),
        'No se pudieron listar las entradas del evento.',
      )
      const withMail = await attachTicketMailIssues(
        client,
        (rows ?? []).map((order) => ({ order })),
      )
      return withMail.map((row) => ({ ...row.order, mailIssue: row.mailIssue ?? null }))
    },
    /**
     * Las entradas de un DNI en el evento, con el estado de su compra, y si no
     * tiene ninguna, el atleta inscripto con ese documento. Lo usa la fila de
     * la puerta para explicar un DNI que no está esperando (`describeDoorDni`).
     * Igualdad contra las formas en que pudo quedar guardado: usa el índice.
     */
    athleteIdsByDni,
    /**
     * Lo que la cuenta con ese DNI compró en el evento y falta cobrar: el
     * puesto lo avisa al buscar a esa persona (`summarizeBuyerPending`).
     */
    async findBuyerPendingOrders(eventId, athleteIds) {
      if (!eventId || !athleteIds?.length) return []
      const rows = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select('id, amount, currency, manual_payment_channel, payment_proof_path, tickets(status,is_primary_credential)')
          .eq('event_id', eventId)
          .eq('provider', 'manual')
          .eq('status', 'pendiente')
          .in('buyer_athlete_id', athleteIds)
          .limit(10),
        'No se pudieron buscar las compras del comprador.',
      )
      return rows ?? []
    },
    /**
     * Compras duplicadas (`orderCoverage`): las entradas `pagada` de compras
     * aprobadas del evento para esos DNI, con el tipo y la compra. De a tandas
     * para que el `in` de las variantes no alargue de más la URL.
     */
    async findPaidTicketsByDni(eventId, dnis) {
      const canonical = [...new Set((dnis ?? []).map(canonicalDni).filter(Boolean))]
      if (!eventId || !canonical.length) return []
      const found = []
      for (let start = 0; start < canonical.length; start += 25) {
        const variants = canonical.slice(start, start + 25).flatMap(dniStorageVariants)
        const rows = assertSupabaseResult(
          await client
            .from('tickets')
            .select('attendee_dni, ticket_type_id, order_id, ticket_orders!inner(reference, status)')
            .eq('event_id', eventId)
            .eq('status', 'pagada')
            .eq('ticket_orders.status', 'aprobado')
            .in('attendee_dni', variants),
          'No se pudieron buscar las entradas pagadas.',
        )
        found.push(...(rows ?? []))
      }
      return found
    },
    /** La compra con sus personas, para el control de duplicados al aprobar. */
    async findOrderAttendees(orderId) {
      return assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select(
            'id, event_id, status, provider, buyer_email, buyer_athlete_id, reference, tickets(attendee_dni, ticket_type_id, status)',
          )
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
    },
    /** Las compras manuales pendientes del evento, para cancelar gemelas. */
    async listPendingManualOrders(eventId) {
      const rows = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select(
            'id, event_id, status, buyer_email, buyer_athlete_id, reference, tickets(attendee_dni, ticket_type_id, status)',
          )
          .eq('event_id', eventId)
          .eq('provider', 'manual')
          .eq('status', 'pendiente')
          .limit(500),
        'No se pudieron listar las compras pendientes.',
      )
      return rows ?? []
    },
    async findDoorDniCredentials(eventId, dni) {
      const canonical = canonicalDni(dni)
      if (!canonical) return { tickets: [], athlete: null }
      const variants = dniStorageVariants(canonical)
      const sameDni = (value) => canonicalDni(value) === canonical
      const ticketRows = assertSupabaseResult(
        await client
          .from('tickets')
          .select(
            'status, attendee_name, attendee_dni, ticket_orders(status, provider, manual_payment_channel, payment_proof_path, amount, currency, cancelled_at, buyer_email)',
          )
          .eq('event_id', eventId)
          .in('attendee_dni', variants)
          .order('created_at', { ascending: false })
          .limit(20),
        'No se pudo buscar el DNI.',
      )
      const tickets = (ticketRows ?? []).filter((row) => sameDni(row.attendee_dni))
      if (tickets.length) return { tickets, athlete: null }

      const athletes = assertSupabaseResult(
        await client.from('athletes').select('id, full_name, document_id').in('document_id', variants).limit(5),
        'No se pudo buscar el atleta.',
      )
      const candidates = (athletes ?? []).filter((row) => sameDni(row.document_id))
      if (!candidates.length) return { tickets: [], athlete: null }
      const registrations = assertSupabaseResult(
        await client
          .from('event_registrations')
          .select('athlete_id')
          .eq('event_id', eventId)
          .in(
            'athlete_id',
            candidates.map((row) => row.id),
          )
          .neq('status', 'cancelada')
          .limit(1),
        'No se pudo buscar la inscripción.',
      )
      const athleteId = registrations?.[0]?.athlete_id
      const athlete = athleteId ? candidates.find((row) => row.id === athleteId) : null
      return { tickets: [], athlete: athlete ? { full_name: athlete.full_name } : null }
    },
    /**
     * Lo justo para decidir si la puerta puede habilitar o descartar la orden.
     * `staff_sale`: la cargó el staff. Su token es el HMAC de la clave
     * (`staffTicketAccessToken`); el de una compra pública es aleatorio. Así
     * se distinguen sin columna nueva.
     */
    async findOrderForDoorApproval(orderId) {
      const row = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select(
            'id, status, provider, manual_payment_channel, payment_proof_path, cancelled_from_status, idempotency_key, access_token_hash, event:events(slug)',
          )
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!row) return null
      const { event, idempotency_key: key, access_token_hash: tokenHash, ...order } = row
      let staffSale = false
      try {
        staffSale = Boolean(key && tokenHash) && hash(staffTicketAccessToken(key)) === tokenHash
      } catch {
        staffSale = false
      }
      return { ...order, event_slug: event?.slug ?? null, staff_sale: staffSale }
    },
    /** Si la foto subida a la URL firmada llegó de verdad a Storage. */
    async proofObjectExists(path) {
      const slash = String(path).lastIndexOf('/')
      if (slash <= 0) return false
      const folder = path.slice(0, slash)
      const name = path.slice(slash + 1)
      const { data, error } = await client.storage
        .from(PROOF_BUCKET)
        .list(folder, { search: name, limit: 10 })
      if (error) throw new HttpError(503, 'No se pudo verificar el comprobante.')
      return (data ?? []).some((item) => item.name === name)
    },
    async registerStaffProof(orderId, proofPath) {
      return rpc(
        'register_ticket_payment_proof',
        { p_order_id: orderId, p_proof_path: proofPath },
        'No se pudo registrar el comprobante.',
      )
    },
    // Lo justo para el aviso a Seguridad (doorProofAlert): sin datos del
    // comprador más allá del nombre ni la ruta de la foto.
    async findOrderForProofAlert(orderId) {
      return assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select(
            'id, event_id, status, reference, buyer_name, amount, currency, manual_payment_channel, event:events(id, title, slug)',
          )
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
    },
    async registerProof(orderId, accessToken, proofPath) {
      await requireOrderAccess(orderId, accessToken)
      return rpc(
        'register_ticket_payment_proof',
        { p_order_id: orderId, p_proof_path: proofPath },
        'No se pudo registrar el comprobante.',
      )
    },
    async proofUrl(orderId) {
      const order = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select('payment_proof_path')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order?.payment_proof_path) throw new HttpError(404, 'La orden no tiene comprobante.')
      // URL estable al proxy autenticado: evita createSignedUrl + egress directo
      // a Storage en cada apertura del diálogo de Finanzas.
      return `/api/tickets/orders/${orderId}/proof`
    },

    async proofPath(orderId) {
      const order = assertSupabaseResult(
        await client
          .from('ticket_orders')
          .select('payment_proof_path')
          .eq('id', orderId)
          .maybeSingle(),
        'No se pudo leer la orden.',
      )
      if (!order?.payment_proof_path) throw new HttpError(404, 'La orden no tiene comprobante.')
      return order.payment_proof_path
    },

    /**
     * Motor de acreditación (fase 03): staff_accredit con clave de
     * idempotencia. Devuelve un veredicto; no tira por fallas técnicas (ver
     * server/modules/checkin/accreditationEngine.js).
     */
    accredit(input) {
      return accreditWithIdempotency(client, input)
    },
  }
}
