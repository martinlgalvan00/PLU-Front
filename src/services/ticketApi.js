import { apiGet, apiPost, apiRequest } from '../lib/api.js'
import { normalizeAccessDays } from '../lib/buyerTicketDays.js'
import { normalizeTicketBundle } from '../lib/ticketBundle.js'

/**
 * ticketApi.js — PLU ARG
 *
 * Las entradas generales hablan con Supabase — es la parte del sistema que
 * necesita la garantía dura de "no se puede duplicar/reusar", y esa
 * garantía viene de las funciones RPC `SECURITY DEFINER` en
 * supabase/migrations/20260706030200_phase1_rpc_functions.sql (mismo
 * mecanismo que antes vivía en server/modules/ticketing/*Workflow.js).
 *
 * Supabase devuelve columnas snake_case; esta capa las normaliza a las
 * mismas claves camelCase que ya devolvía la API de Express/Prisma, para
 * no tocar los callers (mapApiTicket, useAppData.js, CredentialPage.jsx).
 * Los códigos de error personalizados se mapean en lib/rpcErrors.js
 * (compartido con athleteApi.js) al mismo `ApiError` que usaba esa API
 * vieja, por la misma razón.
 */

function toCamelEvent(row) {
  if (!row) return row
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    venue: row.venue,
    location: row.location,
    eventDate: row.starts_at,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }
}

function toCamelCheckIn(row) {
  if (!row) return row
  return {
    id: row.id,
    eventId: row.event_id,
    attendeeKind: row.attendee_kind,
    ticketId: row.ticket_id,
    registrationId: row.registration_id,
    gate: row.gate,
    scannedAt: row.scanned_at,
  }
}

/** Lo que el servidor dice que se puede hacer con el día de esta entrada. */
function toDayChange(value) {
  if (!value || typeof value !== 'object') return null
  return {
    state: value.state ?? 'unsupported',
    deadline: value.deadline ?? null,
    options: (Array.isArray(value.options) ? value.options : []).map((option) => ({
      id: option.id,
      label: option.label ?? '',
      date: option.date ?? null,
      dayIndex: option.dayIndex ?? option.day_index ?? null,
    })),
  }
}

function toCamelTicket(row, { event, checkIn, order } = {}) {
  if (!row) return row
  return {
    id: row.id,
    ticketCode: row.ticket_code,
    qrToken: row.qr_token ?? null,
    // QR firmado (PT1), si el servidor lo emitió. Convive con qrToken: los dos
    // abren la misma entrada y comparten el ingreso único.
    ...(row.signed_credential ? { signedCredential: row.signed_credential } : {}),
    gateCode: row.gate_code ?? row.gateCode ?? null,
    credentialState: row.credential_state ?? row.credentialState ?? null,
    validityMode: row.qr_validity_mode ?? row.validityMode ?? null,
    accessActivatedAt: row.access_activated_at ?? row.accessActivatedAt ?? null,
    // Ingreso de ESTA credencial (Mis entradas). En un juego de 2 QRs el día
    // puede estar fijado por la otra sin que esta haya entrado.
    checkedInAt: row.checked_in_at ?? row.checkedInAt ?? null,
    lastCheckedInAt: row.last_checked_in_at ?? row.lastCheckedInAt ?? null,
    // Ventana de una excepción de acceso cargada por el staff (si la hay).
    accessOverrideValidFrom: row.access_override_valid_from ?? row.accessOverrideValidFrom ?? null,
    accessOverrideValidUntil: row.access_override_valid_until ?? row.accessOverrideValidUntil ?? null,
    passSealed: row.pass_sealed === true || row.passSealed === true,
    revealAt: row.reveal_at ?? row.revealAt ?? null,
    // Vinculada a la cuenta sólo por DNI (que nadie verifica): se ve, pero el
    // QR y el código de puerta no viajan. En la puerta se la busca por DNI.
    qrLocked: row.qr_locked === true || row.qrLocked === true,
    orderId: row.order_id,
    eventId: row.event_id,
    attendeeName: row.attendee_name,
    attendeeDni: row.attendee_dni,
    accessDays: normalizeAccessDays(row.access_days ?? row.accessDays),
    chosenDayId: row.chosen_event_day_id ?? row.chosenDayId ?? null,
    dayChange: toDayChange(row.day_change ?? row.dayChange),
    ticketTypeId: row.ticket_type_id,
    ticketTypeName: row.ticketTypeName ?? row.ticket_type_name ?? null,
    ticketTypeDescription: row.ticketTypeDescription ?? row.ticket_type_description ?? null,
    // La credencial emitida: qué dice impresa y qué zonas abre. Viene
    // congelada en la fila, no por join con el tipo, así que una entrada ya
    // vendida conserva el acceso con el que se vendió. Sin esto, las dos
    // credenciales de un entrenador se leen idénticas en toda la app.
    credentialLabel: row.credential_label ?? row.credentialLabel ?? null,
    credentialScopes: Array.isArray(row.credential_scopes)
      ? row.credential_scopes
      : (row.credentialScopes ?? []),
    // Agrupa las credenciales que salieron de una misma compra.
    bundleId: row.bundle_id ?? row.bundleId ?? null,
    // La primaria lleva el precio y los adicionales; es la que cuenta el cupo.
    isPrimaryCredential: row.is_primary_credential ?? row.isPrimaryCredential ?? true,
    unitPrice: row.unit_price,
    addons: Array.isArray(row.addons) ? row.addons : [],
    status: row.status,
    validFrom: row.valid_from ?? row.validFrom ?? null,
    validUntil: row.valid_until ?? row.validUntil ?? null,
    validityStatus: row.validity_status ?? row.validityStatus ?? null,
    accessUsageMode: row.access_usage_mode ?? row.accessUsageMode ?? 'once_total',
    accessWindowKey: row.access_window_key ?? row.accessWindowKey ?? 'once_total',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    event: toCamelEvent(event),
    checkIn: toCamelCheckIn(checkIn),
    // Comprador y canal de pago de la orden que emitió esta entrada -- sólo
    // viaja cuando el caller lo pide (staff_list_tickets_for_event); nulo en
    // el resto de las lecturas (verificación pública, scanner), que no
    // necesitan exponer quién compró.
    order: toCamelOrder(order),
  }
}

function toCamelOrder(row) {
  if (!row) return row
  return {
    id: row.id,
    eventId: row.event_id,
    buyerName: row.buyer_name,
    buyerEmail: row.buyer_email,
    buyerPhone: row.buyer_phone,
    amount: row.amount,
    currency: row.currency,
    provider: row.provider,
    manualPaymentChannel: row.manual_payment_channel ?? row.manualPaymentChannel ?? null,
    status: row.status,
    reference: row.reference,
    openKey: row.openKey ?? row.open_key ?? null,
    rejectedBy: row.rejected_by ?? row.rejectedBy ?? null,
    rejectionReason: row.rejection_reason ?? row.rejectionReason ?? null,
    rejectedAt: row.rejected_at ?? row.rejectedAt ?? null,
    cancellationReason: row.cancellation_reason ?? row.cancellationReason ?? null,
    cancelledAt: row.cancelled_at ?? row.cancelledAt ?? null,
    cancelledFromStatus: row.cancelled_from_status ?? row.cancelledFromStatus ?? null,
    reinstatedAt: row.reinstated_at ?? row.reinstatedAt ?? null,
    courtesyLabel: row.courtesy_label ?? row.courtesyLabel ?? null,
    needsRefund: Boolean(row.needs_refund ?? row.needsRefund),
    paymentProofPath: row.payment_proof_path?.trim?.() || row.payment_proof_path || null,
    paymentProofUploadedAt: row.payment_proof_uploaded_at,
    createdAt: row.created_at,
  }
}

export async function createTicketOrder({
  eventSlug,
  attendees,
  buyer,
  provider,
  manualPaymentChannel,
  idempotencyKey = crypto.randomUUID(),
  accessToken = `${crypto.randomUUID()}${crypto.randomUUID()}`,
}) {
  const result = await apiPost('/api/tickets/orders', {
    eventSlug,
    attendees,
    buyer,
    provider,
    manualPaymentChannel,
    idempotencyKey,
    accessToken,
  })
  return {
    order: toCamelOrder(result.order),
    tickets: result.tickets.map((ticket) => toCamelTicket(ticket)),
    orderAccessToken: result.orderAccessToken,
  }
}

/**
 * Venta de mostrador: la carga un operador desde el panel para una venta
 * que se cerró por fuera del checkout público (efectivo en la puerta,
 * transferencia recibida por privado). A diferencia de `createTicketOrder`,
 * no manda `provider` (siempre `'manual'` del lado del servidor) ni
 * `accessToken` (el comprador no tiene pestaña propia). `approved` indica
 * si la respuesta ya viene acreditada (efectivo) o quedó `pendiente`
 * (transferencia, sigue el circuito de `listPendingTicketOrders`).
 */
export async function createManualTicketOrder({
  eventSlug,
  attendees,
  buyer,
  manualPaymentChannel,
  idempotencyKey = crypto.randomUUID(),
  // Venta en puerta por transferencia: datos de la foto; la respuesta trae
  // `proofUpload` ({ path, token }) para subirla.
  proof,
  // Transferencia sin foto: el servidor la habilita en el acto (ver
  // doorSaleService.js).
  withoutProof = false,
}) {
  const result = await apiPost('/api/tickets/orders/manual', {
    eventSlug,
    attendees,
    buyer,
    manualPaymentChannel,
    idempotencyKey,
    ...(proof ? { proof } : {}),
    ...(withoutProof ? { withoutProof: true } : {}),
  })
  return {
    order: toCamelOrder(result.order),
    tickets: result.tickets.map((ticket) => toCamelTicket(ticket)),
    approved: Boolean(result.approved),
    ...(result.proofUpload ? { proofUpload: result.proofUpload } : {}),
  }
}

/** Venta en puerta: con la foto ya subida, la habilita (QR + mail). */
export async function approveDoorSale(orderId, proofPath) {
  const result = await apiPost(`/api/tickets/orders/${orderId}/door-approve`, { proofPath })
  return {
    order: toCamelOrder(result.order),
    tickets: (result.tickets ?? []).map((ticket) => toCamelTicket(ticket)),
    approved: true,
  }
}

/**
 * "Aprobar QRs": compras manuales pendientes del evento (efectivo y
 * transferencias, con o sin comprobante). `query` busca por DNI completo,
 * nombre, código de compra o de entrada, y trae también las ya aprobadas.
 * `dniStatus` llega sólo con un DNI entero que no aparece: dice qué pasa con
 * esa persona (competidor, compra sin pagar, ya no vale…).
 *
 * @returns {Promise<{ orders: object[], dniStatus: object | null }>}
 */
export async function listDoorQueue(eventSlug, query = '', { signal, view } = {}) {
  const params = new URLSearchParams()
  if (query.trim()) params.set('q', query.trim())
  // «Todas»: todo lo vendido del evento, con resumen y estado del mail.
  if (view === 'all') params.set('view', 'all')
  const search = params.size ? `?${params.toString()}` : ''
  const { orders, dniStatus, summary } = await apiGet(
    `/api/tickets/door-queue/${encodeURIComponent(eventSlug)}${search}`,
    { signal },
  )
  return { orders: orders ?? [], dniStatus: dniStatus ?? null, summary: summary ?? null }
}

/** La foto del comprobante de una compra de la fila (proxy autenticado). */
export function doorQueueProofUrl(orderId) {
  return `/api/tickets/orders/${encodeURIComponent(orderId)}/door-proof`
}

/**
 * Aprueba una compra de la fila: QR + mail a quien compró.
 * `cashCollected` (efectivo), `proofPath` (foto sacada en la puerta) o
 * `withoutProof` (transferencia vista en el celular).
 */
export async function enableDoorQueueOrder(orderId, body = {}) {
  const result = await apiPost(
    `/api/tickets/orders/${encodeURIComponent(orderId)}/door-enable`,
    body,
  )
  return {
    order: toCamelOrder(result.order),
    tickets: (result.tickets ?? []).map((ticket) => toCamelTicket(ticket)),
    approved: true,
  }
}

/** Dónde subir la foto del comprobante que se saca en la puerta. */
export async function requestDoorQueueProofUpload(orderId, { fileName, contentType, size }) {
  const { proofUpload } = await apiPost(
    `/api/tickets/orders/${encodeURIComponent(orderId)}/door-proof-upload`,
    { fileName, contentType, size },
  )
  return proofUpload
}

/** Reenvía el QR de una compra aprobada; devuelve el estado y la pista del mail. */
/**
 * Pases (QR) de una compra aprobada, para que la puerta arme el PDF y se lo
 * pase a la persona por WhatsApp. El servidor audita cada entrega.
 */
export async function fetchDoorQueuePasses(orderId) {
  const result = await apiPost(`/api/tickets/orders/${encodeURIComponent(orderId)}/door-passes`, {})
  return Array.isArray(result?.passes) ? result.passes : []
}

export async function resendDoorQueueOrder(orderId) {
  return apiPost(`/api/tickets/orders/${encodeURIComponent(orderId)}/door-resend`, {})
}

/**
 * Venta en puerta: ¿este DNI ya figura en el evento? `{ status, name,
 * emailHint }` (mail enmascarado) o `null`. `status` es el de la fila:
 * has_ticket, cash_pending, transfer_no_proof, unpaid, expired_transfer,
 * closed o athlete.
 */
export async function findDoorSalePerson(eventSlug, dni, { signal } = {}) {
  const { person } = await apiGet(
    `/api/tickets/door-person/${encodeURIComponent(eventSlug)}?dni=${encodeURIComponent(dni)}`,
    { signal },
  )
  return person ?? null
}

/**
 * "Entrada → Atleta": inscripciones del evento por DNI entero o nombre. Sin DNI
 * completo, mail ni QR: el final del DNI, el mail enmascarado y el estado.
 */
export async function findDoorAthletes(eventSlug, query, { signal } = {}) {
  const { athletes } = await apiGet(
    `/api/tickets/door-athletes/${encodeURIComponent(eventSlug)}?q=${encodeURIComponent(query.trim())}`,
    { signal },
  )
  return athletes ?? []
}

/**
 * Reenvía el QR del atleta o, si su inscripción quedó pendiente u observada,
 * la confirma con `reason`. Devuelve `{ athlete, mail }` (sent, already,
 * skipped o failed).
 */
export async function enableDoorAthlete(eventSlug, registrationId, reason = '') {
  const trimmed = reason.trim()
  return apiPost(
    `/api/tickets/door-athletes/${encodeURIComponent(eventSlug)}/${encodeURIComponent(registrationId)}/enable`,
    trimmed ? { reason: trimmed } : {},
  )
}

/** Rechaza desde la puerta una compra pendiente; el motivo le llega al comprador. */
export async function rejectDoorQueueOrder(orderId, reason) {
  return apiPost(`/api/tickets/orders/${encodeURIComponent(orderId)}/door-reject`, { reason })
}

/** Da de baja desde la puerta una entrada aprobada: sus QR dejan de abrir. */
export async function cancelDoorQueueOrder(orderId, reason) {
  return apiPost(`/api/tickets/orders/${encodeURIComponent(orderId)}/door-cancel`, { reason })
}

/** Deshace una baja o un rechazo hecho por error; el QR vuelve a salir por mail. */
export async function reinstateDoorQueueOrder(orderId) {
  return apiPost(`/api/tickets/orders/${encodeURIComponent(orderId)}/door-reinstate`, {})
}

/** Corrige el mail desde la puerta; si está aprobada, el QR sale al nuevo. */
export async function changeDoorQueueEmail(orderId, email) {
  return apiPost(`/api/tickets/orders/${encodeURIComponent(orderId)}/door-email`, { email })
}

/**
 * Alta sin cargo en la puerta: entrenador o espectador con su propio QR. Vuelve
 * como una venta habilitada (`{ order, tickets, approved }`), con todas las
 * credenciales del juego (ENTRENADOR = Espectador + ENTRENADOR).
 */
export async function issueDoorCourtesy({ eventSlug, ticketTypeId, guest }) {
  const result = await apiPost('/api/tickets/orders/door-courtesy', { eventSlug, ticketTypeId, guest })
  return {
    order: toCamelOrder(result.order),
    tickets: (result.tickets ?? []).map((ticket) => toCamelTicket(ticket)),
    approved: true,
  }
}

/** Venta en puerta a medias: la cancela y libera el cupo, sin mail. */
export async function discardDoorSale(orderId) {
  return apiPost(`/api/tickets/orders/${orderId}/door-discard`, {})
}

export async function approveTicketOrder(orderId, { overrideReason } = {}) {
  const trimmed =
    typeof overrideReason === 'string' ? overrideReason.trim() : ''
  const result = await apiPost(`/api/tickets/orders/${orderId}/approve`, {
    ...(trimmed ? { overrideReason: trimmed } : {}),
  })
  return {
    order: toCamelOrder(result.order),
    tickets: result.tickets.map((ticket) => toCamelTicket(ticket)),
  }
}

export async function rejectTicketOrder(orderId, reason) {
  const result = await apiPost(`/api/tickets/orders/${orderId}/reject`, { reason })
  return {
    order: toCamelOrder(result.order),
    tickets: result.tickets.map((ticket) => toCamelTicket(ticket)),
  }
}

/**
 * Cancela una orden manual. Si estaba acreditada sus QR dejan de abrir la
 * puerta y el comprador recibe el motivo por mail; si estaba abierta, libera
 * el cupo. Mercado Pago se cancela reembolsando desde MP (el server lo rechaza).
 */
export async function cancelTicketOrder(orderId, reason = '') {
  const result = await apiPost(`/api/tickets/orders/${orderId}/cancel`, { reason })
  return {
    order: toCamelOrder(result.order),
    tickets: (result.tickets ?? []).map((ticket) => toCamelTicket(ticket)),
    previousStatus: result.previousStatus ?? null,
    checkedInTickets: Number(result.checkedInTickets ?? 0),
  }
}

/** Traza completa de una orden (compra, pagos, mails y puerta). Solo staff de Finanzas. */
export async function getTicketOrderTrace(orderId) {
  const { trace } = await apiGet(`/api/tickets/orders/${encodeURIComponent(orderId)}/trace`)
  return trace
}

/** Rechazada o cancelada vuelve a acreditarse; el server revalida el cupo. */
export async function reinstateTicketOrder(orderId) {
  const result = await apiPost(`/api/tickets/orders/${orderId}/reinstate`, {})
  return {
    order: toCamelOrder(result.order),
    tickets: (result.tickets ?? []).map((ticket) => toCamelTicket(ticket)),
    previousStatus: result.previousStatus ?? null,
  }
}

/** Lista de invitados del evento (vigentes y dados de baja). */
export async function listGuestTickets(eventSlug) {
  const { guests } = await apiGet(`/api/tickets/guests/${encodeURIComponent(eventSlug)}`)
  return guests ?? []
}

/**
 * QR de cortesías vigentes (sin ingreso) para armar su PDF. Cada pedido queda
 * en la auditoría del servidor. De a 200 órdenes, el tope de la ruta.
 */
export async function fetchGuestPasses(eventSlug, orderIds) {
  const passes = []
  for (let index = 0; index < orderIds.length; index += 200) {
    const result = await apiPost(`/api/tickets/guests/${encodeURIComponent(eventSlug)}/passes`, {
      orderIds: orderIds.slice(index, index + 200),
    })
    passes.push(...(Array.isArray(result?.passes) ? result.passes : []))
  }
  return passes
}

/**
 * Emite entradas de cortesía. `guests`: [{fullName, dni, email?}]. Devuelve
 * cuántas se emitieron, cuáles se omitieron (DNI repetido en la lista o con
 * entrada vigente en el evento) y cuántos mails salieron.
 */
export async function issueGuestTickets(eventSlug, { ticketTypeId, label = '', guests, sendEmail = true }) {
  const result = await apiPost(`/api/tickets/guests/${encodeURIComponent(eventSlug)}`, {
    ticketTypeId,
    label,
    guests,
    sendEmail,
  })
  const issuedOrders = Array.isArray(result.issued) ? result.issued : []
  return {
    issued: issuedOrders.length,
    // Lo emitido, para mostrar el código de puerta apenas se crea.
    passes: issuedOrders.flatMap((item) => issuedPasses(item)),
    skipped: Array.isArray(result.skipped) ? result.skipped : [],
    emailed: Number(result.emailed ?? 0),
    emailFailed: Number(result.emailFailed ?? 0),
  }
}

function issuedPasses(item) {
  const order = item?.order ?? {}
  // Todas las credenciales del juego (ENTRENADOR = Espectador + ENTRENADOR),
  // la principal primero: el invitado necesita cada QR, no sólo el de la puerta.
  return [...(Array.isArray(item?.tickets) ? item.tickets : [])]
    .sort((a, b) => Number(b?.is_primary_credential !== false) - Number(a?.is_primary_credential !== false))
    .map((ticket) => ({
      orderId: order.id ?? null,
      ticketId: ticket.id ?? null,
      reference: order.reference ?? null,
      email: order.buyer_email ?? null,
      attendeeName: ticket.attendee_name ?? '',
      attendeeDni: ticket.attendee_dni ?? '',
      ticketCode: ticket.ticket_code ?? '',
      gateCode: ticket.gate_code ?? '',
      qrToken: ticket.qr_token ?? '',
      credentialLabel: ticket.credential_label ?? '',
    }))
}

/**
 * Entrada de prueba para quien opera el panel: cortesía "Prueba" a su nombre
 * y en su cuenta ("Mis tickets"). Sin tipo, el primero activo del evento.
 */
export async function issueTestTicket(eventSlug, { ticketTypeId } = {}) {
  const result = await apiPost(`/api/tickets/guests/${encodeURIComponent(eventSlug)}/test`, {
    ...(ticketTypeId ? { ticketTypeId } : {}),
  })
  return issuedPasses(result)[0] ?? null
}

export async function cancelGuestTicket(eventSlug, orderId, reason) {
  return apiPost(
    `/api/tickets/guests/${encodeURIComponent(eventSlug)}/${orderId}/cancel`,
    { reason },
  )
}

/**
 * Devuelve a la cola una orden manual que el vencimiento canceló con el
 * comprobante todavía adjunto. No acredita: después se valida como cualquier
 * transferencia pendiente.
 */
export async function reopenTicketOrder(orderId, reason) {
  const result = await apiPost(`/api/tickets/orders/${orderId}/reopen`, { reason })
  return {
    order: toCamelOrder(result.order),
    tickets: (result.tickets ?? []).map((ticket) => toCamelTicket(ticket)),
  }
}

/**
 * Acredita de una la orden que el vencimiento canceló con el comprobante
 * cargado. `mail` dice si el comprador se enteró: `sent`, `suppressed` o
 * `failed`. La orden queda paga igual.
 */
export async function settleCancelledTicketOrder(orderId, reason) {
  const result = await apiPost(`/api/tickets/orders/${orderId}/settle`, { reason })
  return {
    order: toCamelOrder(result.order),
    tickets: (result.tickets ?? []).map((ticket) => toCamelTicket(ticket)),
    mail: result.mail ?? 'skipped',
  }
}

export async function registerTicketPaymentProof(orderId, accessToken, proofPath) {
  const result = await apiPost(`/api/tickets/orders/${orderId}/proof`, { accessToken, proofPath })
  return { order: toCamelOrder(result.order) }
}

// Misma forma de fila para la cola de pendientes y para el historial
// completo -- lo único que cambia entre las dos pantallas es qué le pide cada
// una al backend, no cómo se lee la respuesta.
export function mapTicketOrderRow(row) {
  const order = toCamelOrder(row.order ?? row)
  const event = row.event ?? {}
  return {
    orderId: order.id,
    reference: order.reference,
    amount: order.amount,
    currency: order.currency,
    status: order.status,
    provider: order.provider,
    manualPaymentChannel: order.manualPaymentChannel,
    paymentProofPath: order.paymentProofPath,
    paymentProofUploadedAt: order.paymentProofUploadedAt,
    rejectedAt: order.rejectedAt ?? null,
    buyerName: order.buyerName,
    buyerEmail: order.buyerEmail,
    createdAt: order.createdAt,
    rejectionReason: order.rejectionReason,
    cancellationReason: order.cancellationReason,
    cancelledAt: order.cancelledAt,
    cancelledFromStatus: order.cancelledFromStatus,
    reinstatedAt: order.reinstatedAt,
    courtesyLabel: order.courtesyLabel,
    eventSlug: event.slug,
    eventTitle: event.title,
    ticketCount: row.ticketCount ?? row.ticket_count ?? 0,
    attendees: row.attendees ?? [],
    ticketTypes: row.ticketTypes ?? [],
    entries: row.entries ?? [],
    // El último mail con las entradas no llegó a la casilla actual (ver
    // attachTicketMailIssues en el servidor): { status, at } o null.
    mailIssue: row.mailIssue ?? null,
  }
}

export async function listPendingTicketOrders() {
  const { orders } = await apiGet('/api/tickets/orders/pending-manual')
  return { orders: orders.map(mapTicketOrderRow) }
}

/**
 * Historial de ventas para Finanzas: a diferencia de `listPendingTicketOrders`
 * (solo transferencias por validar), trae cualquier estado/canal según los
 * chips activos en `TicketOrdersSection`. Misma convención de query params
 * que `listAthletePaymentOrders`.
 */
export async function listTicketOrders(filters = {}) {
  const params = new URLSearchParams()
  if (Array.isArray(filters.statuses) && filters.statuses.length > 0) {
    params.set('statuses', filters.statuses.join(','))
  }
  if (filters.channel) params.set('channel', filters.channel)
  if (filters.eventSlug) params.set('eventSlug', filters.eventSlug)
  if (filters.query) params.set('query', filters.query)
  if (filters.sort) params.set('sort', filters.sort)
  if (filters.limit) params.set('limit', String(filters.limit))
  if (filters.withCounts) params.set('withCounts', 'true')
  if (filters.includeHeldProof) params.set('includeHeldProof', 'true')
  if (filters.excludeHeldProof) params.set('excludeHeldProof', 'true')
  if (filters.proof) params.set('proof', filters.proof)
  // Recuento: período (días en hora argentina sobre la creación), totales del
  // filtro entero y exportación sin el tope de 200.
  if (filters.from) params.set('from', filters.from)
  if (filters.to) params.set('to', filters.to)
  if (filters.withTotals) params.set('withTotals', 'true')
  if (filters.all) params.set('all', 'true')
  const search = params.toString()
  const { orders, counts, totals } = await apiGet(
    `/api/tickets/orders${search ? `?${search}` : ''}`,
  )
  return {
    orders: (orders ?? []).map(mapTicketOrderRow),
    counts: counts ?? null,
    totals: totals ?? null,
  }
}

export async function getTicketPaymentProofUrl(orderId) {
  if (!orderId) return null
  // Misma URL estable que devuelve el API: el browser cachea el binario del
  // proxy y no hace falta un round-trip solo para obtener la firma de Storage.
  return `/api/tickets/orders/${orderId}/proof`
}

export async function resolveTicketGateCode(code) {
  // El código va en el cuerpo para que no quede en la URL (logs, historial, proxy).
  const result = await apiPost('/api/tickets/door-code', { code })
  return result.qrToken
}

/**
 * El XXX-XXX de un atleta inscripto en este evento → el token de su QR
 * (20280112100000). La mesa lo pide sólo si el código no era de una entrada.
 */
export async function resolveAthleteGateCode(code, eventSlug) {
  const result = await apiPost('/api/tickets/door-code/athlete', { code, eventSlug })
  return result.credentialToken ?? null
}

/**
 * Puerta con sesión: token o código dictado en un solo viaje. Misma lectura
 * que `verify`, sin acreditar el ingreso.
 */
export async function previewTicketScan(code, eventSlug, { timeoutMs } = {}) {
  const { ticket: result } = await apiPost(
    '/api/tickets/checkin/preview',
    { code, eventSlug },
    timeoutMs ? { timeoutMs } : {},
  )
  return {
    ticket: toCamelTicket(result.ticket, { event: result.event, checkIn: result.checkIn }),
    // El juego de QRs de la misma entrada (Espectador + ENTRENADOR): qué día
    // quedó fijado y si el otro ya entró. Null en una entrada de un solo QR.
    bundle: normalizeTicketBundle(result.bundle),
  }
}

/** Corrige el mail del comprador; ver POST /orders/:orderId/buyer-email. */
export async function changeTicketOrderBuyerEmail(orderId, email) {
  return apiPost(`/api/tickets/orders/${encodeURIComponent(orderId)}/buyer-email`, { email })
}

export async function resendTicketOrder(orderId) {
  return apiPost(`/api/tickets/orders/${encodeURIComponent(orderId)}/resend`, {})
}

export async function resendTicketOrderByBuyer(reference, email, { openKey } = {}) {
  const body = { reference }
  if (openKey) body.k = openKey
  else body.email = email
  return apiPost('/api/tickets/orders/resend', body)
}

/** "Compré con otro mail": manda a ese mail el enlace para traer sus compras. */
export async function requestTicketClaim(email) {
  return apiPost('/api/tickets/mine/claim-requests', { email })
}

/** Abre el enlace del mail con la sesión iniciada: las compras pasan a la cuenta. */
export async function confirmTicketClaim(token) {
  return apiPost('/api/tickets/mine/claim', { token })
}

/** "Perdí el mail": las entradas acreditadas salen a esa misma casilla. */
export async function recoverTicketOrdersByEmail(email) {
  return apiPost('/api/tickets/orders/resend-by-email', { email })
}

export async function verifyTicketByQrToken(qrToken) {
  const { ticket: result } = await apiGet(`/api/tickets/verify/${qrToken}`)
  return { ticket: toCamelTicket(result.ticket, { event: result.event, checkIn: result.checkIn }) }
}

/**
 * Disponibilidad de entradas antes de comprar (cupo evento + por día).
 * `limit: null` significa sin tope configurado. Si Supabase no está
 * disponible o el evento no tiene reglas de cupo, la UI simplemente no
 * muestra el aviso — no es un dato bloqueante para poder comprar.
 */
export async function fetchTicketAvailability(eventSlug) {
  const result = await apiGet(`/api/tickets/availability/${encodeURIComponent(eventSlug)}`)
  const checkout = result?.checkout
  return {
    availability: result?.availability ?? null,
    // Interruptores de la plataforma: viajan con la disponibilidad porque la
    // pantalla de entradas necesita las dos cosas para armarse. Ausentes =
    // abiertos, para no cerrar la compra por una respuesta vieja del API.
    // `channels` y `bankTransfer` también: sin ellos el formulario no puede
    // ofrecer Wise/transferencia aunque el panel los tenga abiertos.
    checkout: {
      ticketEnabled: checkout?.ticketEnabled !== false,
      // El interruptor del evento no se inventa: si el API no lo mandó, queda
      // undefined y la pantalla usa el catálogo. `false` cierra aunque el
      // objeto en memoria siga diciendo que está habilitado.
      eventTicketsEnabled: checkout?.eventTicketsEnabled,
      ticketManualEnabled: checkout?.ticketManualEnabled !== false,
      channels: checkout?.channels,
      bankTransfer: checkout?.bankTransfer ?? null,
      // Dónde se paga el efectivo; null con un API viejo: la pantalla usa la
      // sede del evento.
      cashPayment: checkout?.cashPayment ?? null,
    },
  }
}

export async function listTicketsForEvent(eventSlug) {
  const { tickets: rows } = await apiGet(`/api/tickets?eventSlug=${encodeURIComponent(eventSlug)}`)
  return {
    tickets: rows.map((row) =>
      toCamelTicket(row.ticket, {
        checkIn: row.checkIn,
        order: row.order,
        event: row.event ?? { slug: eventSlug },
      }),
    ),
  }
}

/** Excepción individual de una entrada; el QR no se reemplaza ni se reemite. */
export async function setTicketAccessOverride(ticketId, { enabled, validFrom = null, validUntil = null, reason = '' }) {
  const why = String(reason ?? '').trim()
  const result = await apiRequest(`/api/tickets/${encodeURIComponent(ticketId)}/access-override`, {
    method: 'PUT',
    body: JSON.stringify({ enabled: Boolean(enabled), validFrom, validUntil, ...(why ? { reason: why } : {}) }),
  })
  return { ticket: toCamelTicket(result.ticket) }
}

/** Margen hacia atrás: el reloj del teléfono puede ir adelantado respecto del servidor. */
const ENABLE_TODAY_SKEW_MS = 5 * 60_000

/**
 * Ventana de «Habilitar para hoy»: desde ahora hasta el final de la jornada
 * en Argentina (23:59:59.999, UTC-3 sin horario de verano). El día es el de
 * la sede, no el del teléfono.
 */
export function enableTodayWindow(now = new Date()) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(now)
  return {
    validFrom: new Date(now.getTime() - ENABLE_TODAY_SKEW_MS).toISOString(),
    validUntil: new Date(`${day}T23:59:59.999-03:00`).toISOString(),
  }
}

/**
 * «Habilitar para hoy» desde la puerta: la misma vigencia individual que el
 * informe de escaneos (no reemite el QR; vale para la credencial y su juego).
 * El motivo queda en la auditoría.
 */
export function enableTicketForToday(ticketId, reason, now = new Date()) {
  const why = String(reason ?? '').trim()
  if (!ticketId || why.length < 3) return Promise.reject(new Error('reason_required'))
  return setTicketAccessOverride(ticketId, { enabled: true, ...enableTodayWindow(now), reason: why })
}

/**
 * Opciones de un pedido de ingreso. Con `idempotencyKey` (la misma en cada
 * reintento) el servidor acredita por el motor transaccional: si la respuesta
 * anterior se perdió, devuelve ese mismo ingreso en vez de "ya usada"
 * (docs/ACCREDITATION_ENGINE.md).
 */
export function checkinRequestOptions({ timeoutMs, idempotencyKey } = {}) {
  return {
    ...(timeoutMs ? { timeoutMs } : {}),
    ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
  }
}

/**
 * `offlineScannedAt`: hora (del teléfono) en que se escaneó un ingreso que
 * quedó en la cola offline. El servidor deja para revisión (PLU17) uno de
 * otra jornada en vez de quemar el ingreso de hoy.
 */
export async function checkInTicket(
  qrToken,
  gate,
  { force, reason, eventSlug, offlineScannedAt, timeoutMs, idempotencyKey } = {},
) {
  const result = await apiPost(
    `/api/tickets/checkin/${qrToken}`,
    {
      gate,
      eventSlug,
      ...(force ? { force, reason } : {}),
      ...(offlineScannedAt ? { offlineScannedAt } : {}),
    },
    checkinRequestOptions({ timeoutMs, idempotencyKey }),
  )
  return { ticket: toCamelTicket(result.ticket), checkIn: toCamelCheckIn(result.checkIn) }
}

/**
 * Ingreso de una fila de la lista offline v2, que no trae el token del QR.
 * Mismas reglas que `checkInTicket` (pago, vigencia, zona, uso único); sin
 * ingreso forzado. Sólo para filas: un escaneo siempre manda el token.
 */
export async function checkInTicketById(
  ticketId,
  gate,
  { eventSlug, offlineScannedAt, timeoutMs, idempotencyKey } = {},
) {
  const result = await apiPost(
    `/api/tickets/checkin/by-ticket/${encodeURIComponent(ticketId)}`,
    { gate, eventSlug, ...(offlineScannedAt ? { offlineScannedAt } : {}) },
    checkinRequestOptions({ timeoutMs, idempotencyKey }),
  )
  return { ticket: toCamelTicket(result.ticket), checkIn: toCamelCheckIn(result.checkIn) }
}

/**
 * Telemetría de escaneos resueltos en el navegador que nunca llegaron a
 * `checkInTicket` (vencido, zona incorrecta, no encontrado…). Fire-and-forget
 * desde el caller -- ver `src/services/checkinTelemetry.js`.
 */
export async function reportScanTelemetry(payload) {
  return apiPost('/api/tickets/checkin/scan-events', payload)
}

/** Informe de errores de escaneo para el panel de detección de un evento. */
export async function getEventScanReport(eventSlug, { from, until, limit } = {}) {
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (until) params.set('until', until)
  if (limit) params.set('limit', String(limit))
  const query = params.toString()
  return apiGet(`/api/tickets/checkin/scan-report/${eventSlug}${query ? `?${query}` : ''}`)
}

/** Digitaliza filas marcadas de una planilla de contingencia (máx. 50). */
export async function digitizePaperSheet({ eventSlug, listReference, entries }) {
  return apiPost('/api/tickets/checkin/paper', { eventSlug, listReference, entries })
}

/**
 * Partes de incidente cargados en la puerta de un evento (`admin.audit.read`,
 * solo staff general: el servidor no la abre a cuentas por evento).
 */
export async function listEventIncidents(eventSlug, { status } = {}) {
  const query = status ? `?status=${encodeURIComponent(status)}` : ''
  return apiGet(`/api/tickets/checkin/incidents/${encodeURIComponent(eventSlug)}${query}`)
}

/** Foto en vivo del operativo de un evento (Command Center). */
export async function getEventCommandCenter(eventSlug) {
  return apiGet(`/api/tickets/checkin/command-center/${encodeURIComponent(eventSlug)}`)
}

/**
 * Recuperar una compra ya hecha desde el link del mail de confirmación
 * (referencia + mail del comprador, sin sesión ni token). Sin coincidencia,
 * `apiGet` tira un `ApiError` con `status: 404` -- el caller decide el
 * mensaje, no esta capa.
 */
/**
 * La pestaña que acaba de pagar pide el QR acreditado con el token de la
 * compra. Sin acreditar, `tickets` vuelve vacío.
 */
export async function fetchTicketOrderPass(orderId, accessToken) {
  const result = await apiRequest(`/api/tickets/orders/${encodeURIComponent(orderId)}/pass`, {
    headers: { 'X-Order-Access-Token': accessToken },
  })
  return {
    order: result.order,
    tickets: (result.tickets ?? []).map((ticket) => toCamelTicket(ticket)),
  }
}

/**
 * El comprador cambia de medio de pago: su orden de transferencia o efectivo,
 * sin comprobante, se cancela y libera el cupo. Lo autoriza el token de la compra.
 */
export async function abandonTicketOrder(orderId, accessToken) {
  return apiPost(
    `/api/tickets/orders/${encodeURIComponent(orderId)}/abandon`,
    {},
    { headers: { 'X-Order-Access-Token': accessToken } },
  )
}

export async function lookupTicketOrder(reference, email, { openKey } = {}) {
  const params = new URLSearchParams({ reference })
  if (openKey) params.set('k', openKey)
  else params.set('email', email)
  const result = await apiGet(`/api/tickets/orders/lookup?${params.toString()}`)
  return {
    order: result.order,
    tickets: result.tickets.map((ticket) => toCamelTicket(ticket)),
  }
}

/**
 * Verificación por código en la puerta: número de entrada o DNI -> las
 * credenciales de ese evento que coinciden (`{ kind, code, ticketCode, name,
 * document, label, status }`). `code` es el token que hubiera traído el QR; la
 * validación real sigue por el flujo de escaneo.
 */
export async function lookupCheckinCredentials(eventSlug, { ticketCode, dni } = {}, { timeoutMs } = {}) {
  const body = { eventSlug }
  if (ticketCode) body.ticketCode = ticketCode
  if (dni) body.dni = dni
  const { matches } = await apiPost('/api/tickets/checkin/lookup', body, timeoutMs ? { timeoutMs } : {})
  return Array.isArray(matches) ? matches : []
}

/**
 * El comprador elige o mueve el día de su pase de 1 día a elección. El plazo
 * (7 días antes) y el dueño los valida el servidor; un rechazo vuelve con el
 * motivo en `error.message`.
 */
export async function changeTicketDay(ticketId, eventDayId) {
  return apiPost(`/api/tickets/mine/${encodeURIComponent(ticketId)}/day`, { eventDayId })
}

/**
 * Qué wallets tiene configuradas el servidor. Ante cualquier falla responde
 * que ninguna: el botón no aparece en vez de aparecer roto.
 */
export async function getWalletConfig() {
  try {
    const result = await apiGet('/api/tickets/wallet/config')
    return { google: Boolean(result?.google) }
  } catch {
    return { google: false }
  }
}

/** URL firmada "Guardar en Google Wallet" de una entrada de la cuenta. */
export async function getGoogleWalletUrl(ticketId) {
  const result = await apiGet(`/api/tickets/mine/${encodeURIComponent(ticketId)}/wallet/google`)
  if (!result?.url) throw new Error('No se pudo preparar el pase.')
  return result.url
}

export async function listMyTickets() {
  const result = await apiGet('/api/tickets/mine')
  return {
    orders: (result.orders ?? []).map((item) => ({
      role: item.role,
      order: item.order,
      tickets: (item.tickets ?? []).map((ticket) => toCamelTicket(ticket)),
    })),
    attendeeTickets: (result.attendeeTickets ?? []).map((item) => ({
      role: item.role,
      order: item.order,
      ticket: toCamelTicket(item.ticket),
    })),
    // Compras cerradas, sin entradas ni QR: solo para avisar una vez en la
    // cuenta. Un servidor que todavía las manda dentro de `orders` no la trae.
    closedOrders: Array.isArray(result.closedOrders) ? result.closedOrders : [],
  }
}

export async function redeemTicketAddon(qrToken, addonId) {
  const result = await apiPost(`/api/tickets/checkin/${qrToken}/addons/${addonId}/redeem`, {})
  return {
    ticket: toCamelTicket(result.ticket, { checkIn: result.checkIn }),
  }
}

/**
 * Normaliza un ticket ya camelCase a la forma que esperan los componentes
 * (EventShareCard, TicketPurchaseSection, CheckInSection). `purchaseEvent`
 * opcional: cuando viene de una compra recién hecha, trae los textos ya
 * formateados (fecha "12 y 13 de diciembre...") en vez de la fecha ISO
 * cruda del evento.
 */
export function mapApiTicket(apiTicket, purchaseEvent) {
  return {
    id: apiTicket.id,
    orderId: apiTicket.orderId,
    ticketCode: apiTicket.ticketCode,
    qrToken: apiTicket.qrToken ?? null,
    gateCode: apiTicket.gateCode ?? null,
    credentialState: apiTicket.credentialState ?? null,
    validityMode: apiTicket.validityMode ?? null,
    accessActivatedAt: apiTicket.accessActivatedAt ?? null,
    passSealed: apiTicket.passSealed === true,
    revealAt: apiTicket.revealAt ?? null,
    qrLocked: apiTicket.qrLocked === true,
    attendeeName: apiTicket.attendeeName,
    attendeeDni: apiTicket.attendeeDni,
    accessDays: Array.isArray(apiTicket.accessDays) ? apiTicket.accessDays : [],
    chosenDayId: apiTicket.chosenDayId ?? null,
    dayChange: apiTicket.dayChange ?? null,
    ticketTypeId: apiTicket.ticketTypeId,
    ticketTypeName: apiTicket.ticketTypeName,
    ticketTypeDescription: apiTicket.ticketTypeDescription ?? null,
    // Lo que separa una credencial de la otra dentro de la misma compra. Sin
    // esto la verificación pública mostraba el nombre del TIPO ("Entrenador")
    // para las dos, que es lo mismo que no distinguirlas.
    credentialLabel: apiTicket.credentialLabel ?? null,
    credentialScopes: Array.isArray(apiTicket.credentialScopes) ? apiTicket.credentialScopes : [],
    bundleId: apiTicket.bundleId ?? null,
    isPrimaryCredential: apiTicket.isPrimaryCredential !== false,
    unitPrice: apiTicket.unitPrice,
    addons: Array.isArray(apiTicket.addons) ? apiTicket.addons : [],
    status: apiTicket.status,
    validFrom: apiTicket.validFrom ?? null,
    validUntil: apiTicket.validUntil ?? null,
    validityStatus: apiTicket.validityStatus ?? null,
    accessUsageMode: apiTicket.accessUsageMode ?? 'once_total',
    accessWindowKey: apiTicket.accessWindowKey ?? 'once_total',
    checkedInAt: apiTicket.checkIn?.scannedAt ?? apiTicket.checkedInAt ?? null,
    lastCheckedInAt: apiTicket.lastCheckedInAt ?? null,
    accessOverrideValidFrom: apiTicket.accessOverrideValidFrom ?? null,
    accessOverrideValidUntil: apiTicket.accessOverrideValidUntil ?? null,
    checkedInGate: apiTicket.checkIn?.gate ?? null,
    eventSlug: purchaseEvent?.slug ?? apiTicket.event?.slug ?? apiTicket.eventSlug,
    eventTitle: purchaseEvent?.title ?? apiTicket.event?.title,
    eventDate: purchaseEvent?.date ?? apiTicket.event?.eventDate,
    eventVenue: purchaseEvent?.venue ?? apiTicket.event?.venue,
    eventLocation: purchaseEvent?.location ?? apiTicket.event?.location,
  }
}
