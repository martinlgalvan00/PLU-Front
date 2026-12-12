import { resolveDeploymentAppUrl } from '../lib/deploymentEnvironment.js'
import { logger } from '../lib/logger.js'
import { isMissingSchemaColumn } from '../lib/supabaseRpc.js'
import { createBrevoAdapter } from '../modules/notifications/brevoAdapter.js'
import { createEmailDispatcher } from '../modules/notifications/emailDispatcher.js'
import { createSupabaseNotificationRepository } from '../modules/notifications/supabaseNotificationRepository.js'
import { readOrderCredentialGenerations, signTicketOpenKey } from '../modules/ticketing/ticketOpenLink.js'
import { SHORT_TICKETS_PATH } from '../../src/lib/ticketsRoute.js'

/**
 * ticketOrderReminderJob.js — PLU ARG
 *
 * Avisos al comprador de una compra de entradas sin terminar (12/12, Pitbull:
 * 28 transferencias sin foto, 23 reservas en efectivo y 27 vencidas sin que
 * nadie le avisara a la persona). Un mail por hito y por orden:
 *
 *  - `proof`:   transferencia sin foto que vence en las próximas 8 h, o el
 *               torneo arranca en menos de 16 h (o ya está en curso). Trae el
 *               link firmado de la compra, que deja subir la foto.
 *  - `cash`:    efectivo en la sede, desde 16 h antes del arranque del evento.
 *  - `expired`: transferencia sin foto que el sistema venció en las últimas
 *               48 h. Dice que quien ya transfirió no paga de nuevo: la puerta
 *               la ve como «Vencida» y la habilita con el comprobante.
 *
 * Sin tabla propia: la clave de idempotencia del outbox
 * (`email:ticket-order-reminder:<orden>:<hito>`) hace que cada aviso salga
 * una sola vez aunque el job corra cada media hora.
 */

const HOUR = 60 * 60 * 1000
const PROOF_LEAD_MS = 8 * HOUR
// La víspera: desde las 17 h del día anterior a un arranque a las 9.
const EVENT_LEAD_MS = 16 * HOUR
const EXPIRED_NOTICE_MS = 48 * HOUR
const DEFAULT_BATCH_SIZE = 200

const TRANSFER_CHANNELS = new Set(['bank_transfer', 'wise_transfer'])
const MILESTONE_TYPES = {
  proof: 'ticket_proof_reminder',
  cash: 'ticket_cash_reminder',
  expired: 'ticket_reservation_expired',
}

const ORDER_SELECT = `
  id, reference, status, provider, manual_payment_channel, buyer_name, buyer_email,
  amount, payment_proof_uploaded_at, reservation_expires_at, updated_at, event_id
`

function time(value) {
  const parsed = value ? new Date(value).getTime() : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}

/** ¿Qué aviso le toca a esta compra ahora? `null` si ninguno. */
export function ticketOrderReminderMilestone(order, event, now = new Date()) {
  const at = now.getTime()
  if (!order?.buyer_email || order.provider !== 'manual') return null
  const endsAt = time(event?.ends_at) ?? time(event?.starts_at)
  if (endsAt == null || endsAt <= at) return null
  const transfer = TRANSFER_CHANNELS.has(order.manual_payment_channel)
  const expiresAt = time(order.reservation_expires_at)

  if (['creado', 'pendiente'].includes(order.status)) {
    const startsAt = time(event?.starts_at)
    const eventSoon = startsAt != null && startsAt - at <= EVENT_LEAD_MS
    if (transfer && !order.payment_proof_uploaded_at && expiresAt != null) {
      const left = expiresAt - at
      return left > 0 && (left <= PROOF_LEAD_MS || eventSoon) ? 'proof' : null
    }
    if (order.manual_payment_channel === 'cash_pitbull') return eventSoon ? 'cash' : null
    return null
  }

  // Vencida por el sistema: el cron la cancela recién pasado el plazo. Una
  // cancelación manual del staff antes de vencer no es este aviso.
  if (order.status === 'cancelado' && transfer && !order.payment_proof_uploaded_at) {
    const cancelledAt = time(order.updated_at)
    if (expiresAt == null || cancelledAt == null || cancelledAt < expiresAt) return null
    return at - cancelledAt <= EXPIRED_NOTICE_MS ? 'expired' : null
  }
  return null
}

export function ticketOrderReminderIdempotencyKey(orderId, milestone) {
  return `email:ticket-order-reminder:${orderId}:${milestone}`
}

/** Eventos que todavía no terminaron y arrancan en las próximas 48 h. */
async function loadCandidates(client, now, limit) {
  const events = await client
    .from('events')
    .select('id, title, slug, starts_at, ends_at, venue')
    .gt('ends_at', now.toISOString())
    .lte('starts_at', new Date(now.getTime() + 48 * HOUR).toISOString())
  if (events.error) throw events.error
  const byId = new Map((events.data ?? []).map((event) => [event.id, event]))
  if (byId.size === 0) return []
  const orders = await client
    .from('ticket_orders')
    .select(ORDER_SELECT)
    .in('event_id', [...byId.keys()])
    .eq('provider', 'manual')
    .in('status', ['creado', 'pendiente', 'cancelado'])
    .is('payment_proof_uploaded_at', null)
    .gte('updated_at', new Date(now.getTime() - 30 * 24 * HOUR).toISOString())
    .limit(limit)
  if (orders.error) {
    if (isMissingSchemaColumn(orders.error)) return []
    throw orders.error
  }
  return (orders.data ?? []).map((order) => ({ order, event: byId.get(order.event_id) }))
}

function orderUrl(appUrl, reference, generation) {
  const key = signTicketOpenKey(reference, { generation })
  if (!key) return ''
  return `${appUrl}${SHORT_TICKETS_PATH}?ref=${encodeURIComponent(reference)}&k=${encodeURIComponent(key)}`
}

export async function runTicketOrderReminderJob({
  client,
  env = process.env,
  now = new Date(),
  appUrl = resolveDeploymentAppUrl(env),
  loadOrders = loadCandidates,
  send = null,
} = {}) {
  if (!client && !send) throw new Error('Supabase no está configurado para los avisos de entradas.')

  const limit = Number(env.TICKET_ORDER_REMINDER_BATCH_SIZE) || DEFAULT_BATCH_SIZE
  const due = (await loadOrders(client, now, limit))
    .map(({ order, event }) => ({ order, event, milestone: ticketOrderReminderMilestone(order, event, now) }))
    .filter((item) => item.milestone)
  if (due.length === 0) return { processed: 0, sent: 0 }

  const deliver =
    send ??
    (() => {
      const repository = createSupabaseNotificationRepository(client)
      const brevo = createBrevoAdapter({ env })
      if (!brevo.configured) return null
      const dispatcher = createEmailDispatcher({ repository, brevo, env })
      return (type, input) => dispatcher.send(type, input)
    })()
  if (!deliver) return { processed: due.length, sent: 0, skipped: true }

  let generations = new Map()
  try {
    generations = await readOrderCredentialGenerations(client, due.map(({ order }) => order.id))
  } catch (error) {
    logger.warn('ticket.order_reminder_generations_failed', { err: error })
  }

  let sent = 0
  let failed = 0
  for (const { order, event, milestone } of due) {
    const link = orderUrl(appUrl, order.reference, generations.get(order.id) ?? 0)
    // Sin link firmado no hay dónde subir la foto ni ver la compra: no se manda
    // un recordatorio que no se puede cumplir.
    if (milestone !== 'expired' && !link) continue
    try {
      const result = await deliver(MILESTONE_TYPES[milestone], {
        to: order.buyer_email,
        toName: order.buyer_name,
        entityType: 'ticket_order',
        entityId: order.id,
        idempotencyKey: ticketOrderReminderIdempotencyKey(order.id, milestone),
        params: {
          name: order.buyer_name,
          eventTitle: event?.title ?? 'PLU ARG',
          reference: order.reference,
          amount: order.amount ?? null,
          venue: event?.venue ?? null,
          expiresAt: order.reservation_expires_at ?? null,
          orderUrl: link,
          ticketsUrl: `${appUrl}${SHORT_TICKETS_PATH}`,
        },
      })
      if (result?.created !== false) sent += 1
    } catch (error) {
      failed += 1
      logger.warn('ticket.order_reminder_failed', { err: error, orderId: order.id, milestone })
    }
  }
  return { processed: due.length, sent, failed }
}
