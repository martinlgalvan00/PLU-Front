import { lookupTicketAccessDays } from '../../../src/lib/buyerTicketDays.js'
import {
  credentialEntryAt,
  credentialLastEntryAt,
  holderCredentialState,
  holderMayShowQr,
  ticketAccessOverride,
} from '../../../src/lib/ticketHolderState.js'
import { resolveTicketDayChange } from '../../../src/lib/ticketDayChange.js'
import { resolveTicketRevealPolicy, ticketRevealState } from '../../../src/lib/ticketReveal.js'
import { issueTicketCredential } from '../ticketCredentials/ticketCredentialService.js'
import { getTicketSigningKeys } from '../ticketCredentials/ticketSigningKeys.js'
import { readAthleteSession, ATHLETE_SESSION_COOKIE_NAME } from '../../services/athleteSessionService.js'
import { readSessionFromRequest } from '../../services/sessionService.js'

/**
 * Compras cerradas: el cron venció la reserva, el staff la canceló, Mercado
 * Pago la reembolsó o se rechazó el pago. No tienen QR ni acción posible, así
 * que viajan aparte (`closedOrders`), sin entradas, y la cuenta decide cómo
 * avisarlas. Leídas junto con las vigentes ocupaban el tope de lectura: quien
 * reintentó el checkout varias veces acumulaba reservas vencidas que empujaban
 * afuera las compras buenas.
 */
export const CLOSED_ACCOUNT_ORDER_STATUSES = Object.freeze(['cancelado', 'reembolsado', 'rechazado'])
const CLOSED_ORDER_STATUS_SET = new Set(CLOSED_ACCOUNT_ORDER_STATUSES)
/** Filtro de PostgREST para `.in('status', ...)` / `.not('status', 'in', ...)`. */
export const CLOSED_ACCOUNT_ORDER_FILTER = `(${CLOSED_ACCOUNT_ORDER_STATUSES.join(',')})`
const PAID_TICKET_STATUS = 'pagada'

export function accountOrderClosed(order) {
  return CLOSED_ORDER_STATUS_SET.has(order?.status)
}

/**
 * Una compra cerrada en `closedOrders`: lo justo para avisar qué pasó, sin
 * entradas, QR ni datos del comprador. `closedAt` es la cancelación del staff,
 * el rechazo o, para lo que venció el cron (no deja marca propia), la última
 * actualización de la orden.
 */
export function presentClosedOrder(order) {
  return {
    reference: order?.reference ?? null,
    status: order?.status ?? null,
    eventTitle: order?.event?.title ?? order?.eventTitle ?? null,
    eventSlug: order?.event?.slug ?? order?.eventSlug ?? null,
    eventStartsAt: order?.event?.starts_at ?? order?.eventStartsAt ?? null,
    closedAt: order?.cancelled_at ?? order?.rejected_at ?? order?.updated_at ?? null,
  }
}

/**
 * Misma regla que la columna generada `tickets.attendee_document_key`:
 * mayúsculas, sólo letras y números. `12.345.678` y `12345678` coinciden.
 */
export function documentKey(value) {
  const key = String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  return key || null
}

/**
 * Una orden vieja, sin dueño, sólo la reclama el mail verificado de la cuenta.
 * El staff no reclama por mail: su compra nueva queda con `buyer_staff_user_id`.
 */
export function legacyEmailClaim(account) {
  if (account?.kind !== 'athlete' || !account.emailVerified) return null
  const email = String(account.email ?? '').trim().toLowerCase()
  return email || null
}

function presentOrderMeta(order, { withReference = true } = {}) {
  // Cómo se paga y si ya subió la foto: sólo para quien compró, que con eso
  // ve el código que le muestra a seguridad (ticketDoorCode). Del comprobante
  // viaja la fecha, nunca la ruta del archivo.
  const payment = withReference
    ? {
        amount: order?.amount ?? null,
        currency: order?.currency ?? null,
        manualPaymentChannel: order?.manual_payment_channel ?? null,
        paymentProofUploadedAt: order?.payment_proof_uploaded_at ?? null,
      }
    : {}
  return {
    ...payment,
    reference: withReference ? (order?.reference ?? null) : null,
    status: order?.status ?? null,
    eventTitle: order?.event?.title ?? order?.eventTitle ?? null,
    eventSlug: order?.event?.slug ?? order?.eventSlug ?? null,
    eventStartsAt: order?.event?.starts_at ?? order?.eventStartsAt ?? null,
    eventVenue: order?.event?.venue ?? order?.eventVenue ?? null,
  }
}

/**
 * Jornadas del pase y qué puede hacer el comprador con ellas. Con jornada
 * elegida, la entrada muestra sólo esa; sin elegir, todas las del tipo.
 */
function presentTicketDays(ticket, paid, now) {
  const rawDays = lookupTicketAccessDays(ticket)
  const chosenId = ticket.chosen_event_day_id ?? ticket.chosenEventDayId ?? null
  const change = resolveTicketDayChange(
    {
      validityMode: ticket.qr_validity_mode ?? ticket.validityMode ?? null,
      status: paid ? (ticket.status ?? null) : null,
      accessActivatedAt: ticket.access_activated_at ?? ticket.accessActivatedAt ?? null,
      chosenDayId: chosenId,
      rawDays,
    },
    { now },
  )
  const chosen = chosenId ? rawDays.find((day) => day.id === chosenId) : null
  return {
    chosen_event_day_id: chosen ? chosenId : null,
    access_days: chosen ? [chosen] : rawDays,
    day_change: {
      state: change.state,
      deadline: change.deadline,
      options: change.options.map((option) => ({
        id: option.id,
        label: option.label,
        date: option.date,
        day_index: option.dayIndex,
      })),
    },
  }
}

/**
 * La puerta decide con el modo VIGENTE del tipo (`resolve_ticket_type_access_window`
 * lee `ticket_types.qr_validity_mode`), no con la foto tomada al vender. Si el
 * organizador cambió el modo con entradas ya vendidas, la billetera tiene que
 * leer lo mismo que la puerta: si no, un pase que pasó a "1 día" seguía
 * mostrándose vivo y con los dos días después de entrar.
 */
function withTypeValidityMode(ticket) {
  const typeMode = ticket?.ticket_types?.qr_validity_mode
  return typeMode && typeMode !== ticket.qr_validity_mode ? { ...ticket, qr_validity_mode: typeMode } : ticket
}

function presentAccessOverride(ticket, paid) {
  const override = paid ? ticketAccessOverride(ticket) : null
  return override
    ? {
        access_override_valid_from: override.validFrom,
        access_override_valid_until: override.validUntil,
      }
    : {}
}

export function presentTicket(rawTicket, paid, revealPolicy, now = new Date(), signingKeys = getTicketSigningKeys()) {
  const ticket = withTypeValidityMode(rawTicket)
  const reveal = paid ? ticketRevealState(ticket, revealPolicy, now) : { sealed: false, revealAt: null }
  // La orden acreditada no alcanza: la credencial viaja sólo con la entrada
  // `pagada`. Una revocada sola, o una lectura a mitad de un cambio de
  // estado, no se lleva su QR ni su código.
  const visible = paid && !reveal.sealed && ticket?.status === PAID_TICKET_STATUS
  const credentialState = visible ? holderCredentialState(ticket, now) : null
  const showQr = visible && holderMayShowQr(credentialState)
  // QR firmado (PT1): sólo donde ya viaja el QR viejo, y sólo si hay clave de
  // emisión. Sin clave, sin migración o si falla, la entrada sigue con el de
  // siempre. Los dos resuelven a la misma entrada y al mismo ingreso.
  const signedCredential = showQr ? issueTicketCredential(signingKeys, ticket) : null
  return {
    ...(signedCredential ? { signed_credential: signedCredential } : {}),
    id: ticket.id,
    order_id: ticket.order_id ?? ticket.orderId ?? null,
    bundle_id: ticket.bundle_id ?? ticket.bundleId ?? null,
    ticket_code: paid ? (ticket.ticket_code ?? ticket.ticketCode ?? null) : null,
    qr_token: showQr ? (ticket.qr_token ?? ticket.qrToken ?? null) : null,
    gate_code: visible ? (ticket.gate_code ?? ticket.gateCode ?? null) : null,
    credential_state: credentialState,
    qr_validity_mode: ticket.qr_validity_mode ?? ticket.validityMode ?? null,
    access_activated_at: ticket.access_activated_at ?? ticket.accessActivatedAt ?? null,
    // Cuándo entró ESTA credencial (no el juego): null si no entró o no se sabe.
    checked_in_at: paid ? credentialEntryAt(ticket) || null : null,
    // El último (el de hoy, en un pase de varios días): "Ya ingresó hoy a las…".
    last_checked_in_at: paid ? credentialLastEntryAt(ticket) || null : null,
    // La ventana de una excepción de acceso, sólo si está cargada.
    ...presentAccessOverride(ticket, paid),
    pass_sealed: Boolean(paid && reveal.sealed),
    reveal_at: paid ? reveal.revealAt : null,
    attendee_name: ticket.attendee_name ?? ticket.attendeeName ?? null,
    attendee_dni: ticket.attendee_dni ?? ticket.attendeeDni ?? null,
    status: ticket.status ?? null,
    credential_label: ticket.credential_label ?? ticket.credentialLabel ?? null,
    credential_scopes: ticket.credential_scopes ?? ticket.credentialScopes ?? [],
    is_primary_credential: ticket.is_primary_credential ?? ticket.isPrimaryCredential ?? true,
    addons: Array.isArray(ticket.addons) ? ticket.addons : [],
    valid_from: ticket.valid_from ?? ticket.validFrom ?? null,
    valid_until: ticket.valid_until ?? ticket.validUntil ?? null,
    ...presentTicketDays(ticket, paid, now),
    ticket_type_name: ticket.ticket_types?.name ?? ticket.ticket_type_name ?? ticket.ticketTypeName ?? null,
  }
}

/**
 * El comprador ve todas las entradas de su orden. El asistente, sólo la suya.
 * El QR viaja únicamente si la orden está acreditada. El mail del comprador
 * no sale en ninguna de las dos vistas.
 *
 * Al asistente (vinculado sólo por el documento de la cuenta) no le viaja el
 * QR ni el código de puerta: el DNI de una cuenta es lo que se tipeó al
 * registrarse y nadie lo verifica (el legajo no tiene cola de aprobación).
 * Alcanzaba con registrarse con el DNI de un espectador sin cuenta para
 * llevarse su credencial y entrar con ella. Ve la entrada y su estado; en la
 * puerta lo encuentran por DNI y seguridad coteja el documento.
 */
function lockHolderCredential(ticket) {
  // El cambio de día es del comprador: el asistente ve su jornada, nada más.
  return {
    ...ticket,
    qr_token: null,
    signed_credential: undefined,
    gate_code: null,
    qr_locked: true,
    day_change: { state: 'unsupported', deadline: null, options: [] },
  }
}

export function serializeAccountTickets({
  buyerOrders = [],
  attendeeTickets = [],
  closedOrders = [],
} = {}) {
  // La consulta ya las separa; esto cubre una orden que se cerró entre la
  // lectura y la respuesta, o una lectura de respaldo.
  const open = buyerOrders.filter(({ order }) => !accountOrderClosed(order))
  const closedSeen = new Set()
  const closed = [...closedOrders, ...buyerOrders.filter(({ order }) => accountOrderClosed(order)).map(({ order }) => order)]
    .filter((order) => {
      const key = order?.id ?? order?.reference
      if (!key || closedSeen.has(key)) return false
      closedSeen.add(key)
      return true
    })
  return {
    orders: open.map(({ order, tickets }) => {
      const paid = order?.status === 'aprobado'
      const revealPolicy = resolveTicketRevealPolicy(order?.event ?? order)
      return {
        role: 'buyer',
        order: presentOrderMeta(order),
        tickets: (tickets ?? []).map((ticket) => presentTicket(ticket, paid, revealPolicy)),
      }
    }),
    closedOrders: closed.map(presentClosedOrder),
    attendeeTickets: attendeeTickets.map(({ order, ticket }) => {
      const paid = order?.status === 'aprobado'
      const revealPolicy = resolveTicketRevealPolicy(order?.event ?? order)
      return {
        role: 'attendee',
        // La referencia + el mail abren la compra entera (QR y códigos) en
        // /orders/lookup: a quien está vinculado sólo por DNI no le viaja,
        // igual que el QR (lockHolderCredential).
        order: presentOrderMeta(order, { withReference: false }),
        ticket: lockHolderCredential(presentTicket(ticket, paid, revealPolicy)),
      }
    }),
  }
}

async function readAthleteTicketIdentity(supabase, athleteId) {
  const result = await supabase
    .from('athletes')
    .select('id, email, document_id, email_verified_at')
    .eq('id', athleteId)
    .maybeSingle()
  if (result?.error || !result?.data?.id) return null
  const row = result.data
  return {
    kind: 'athlete',
    id: row.id,
    email: row.email ? String(row.email).trim().toLowerCase() : null,
    emailVerified: Boolean(row.email_verified_at),
    documentKeys: [documentKey(row.document_id)].filter(Boolean),
  }
}

async function staffDocumentKeys(prisma, userId) {
  if (typeof prisma?.user?.findUnique !== 'function') return []
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { person: { select: { documents: { select: { documentNumber: true } } } } },
    })
    return (user?.person?.documents ?? []).map((doc) => documentKey(doc.documentNumber)).filter(Boolean)
  } catch {
    return []
  }
}

/**
 * La cookie es la identidad. Si hay sesión de atleta y de staff, manda la
 * de atleta: Mi cuenta es esa. Sin cookie válida no hay cuenta.
 */
export async function resolveTicketAccount({ req, prisma, supabase }) {
  const athleteToken = req.cookies?.[ATHLETE_SESSION_COOKIE_NAME]
  if (supabase && athleteToken) {
    const session = await readAthleteSession({ client: supabase, token: athleteToken })
    if (session?.athleteId) {
      return readAthleteTicketIdentity(supabase, session.athleteId)
    }
  }

  if (!prisma) return null
  const staff = await readSessionFromRequest({ prisma, req })
  if (!staff?.user?.id || staff.user.role === 'seguridad_plu_arg') return null
  return {
    kind: 'staff',
    id: staff.user.id,
    email: staff.user.email ? String(staff.user.email).trim().toLowerCase() : null,
    emailVerified: false,
    documentKeys: await staffDocumentKeys(prisma, staff.user.id),
  }
}
