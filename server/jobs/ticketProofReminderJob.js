import { resolveDeploymentAppUrl } from '../lib/deploymentEnvironment.js'
import { logger } from '../lib/logger.js'
import { createBrevoAdapter } from '../modules/notifications/brevoAdapter.js'
import {
  PROOF_REMINDER_AFTER_MINUTES,
  listDoorProofRecipients,
  sendDoorProofAlert,
} from '../modules/notifications/doorProofAlert.js'
import { createEmailDispatcher } from '../modules/notifications/emailDispatcher.js'
import { createSupabaseNotificationRepository } from '../modules/notifications/supabaseNotificationRepository.js'

/**
 * ticketProofReminderJob.js — PLU ARG
 *
 * Recordatorio a quien aprueba cuando la foto de una transferencia de entradas
 * lleva 30 min sin aprobarse (13/12, Pitbull: fotos esperando más de 5 h). Es
 * el segundo aviso de doorProofAlert.js: el primero sale cuando el comprador
 * sube la foto.
 *
 * Uno solo por compra y por persona: la clave de idempotencia del outbox
 * (`email:door-proof-reminder:<orden>:<persona>`) hace que correr el job cada
 * 5 min no repita. Sólo mira fotos de las últimas 48 h: una compra más vieja
 * ya la levantan las alarmas generales (opsWatchdogJob).
 */
const MINUTE = 60_000
const LOOKBACK_MS = 48 * 60 * MINUTE
const DEFAULT_BATCH_SIZE = 100

const ORDER_SELECT =
  'id, event_id, status, reference, buyer_name, amount, currency, manual_payment_channel, payment_proof_uploaded_at, event:events(id, title, slug)'

export async function runTicketProofReminderJob({
  client,
  prisma,
  env = process.env,
  now = new Date(),
  appUrl = resolveDeploymentAppUrl(env),
  batchSize = DEFAULT_BATCH_SIZE,
  listRecipients = listDoorProofRecipients,
  send = null,
} = {}) {
  if (typeof client?.from !== 'function') return { orders: 0, sent: 0, skipped: 'no_client' }

  const olderThan = new Date(now.getTime() - PROOF_REMINDER_AFTER_MINUTES * MINUTE).toISOString()
  const newerThan = new Date(now.getTime() - LOOKBACK_MS).toISOString()
  const { data, error } = await client
    .from('ticket_orders')
    .select(ORDER_SELECT)
    .eq('status', 'pendiente')
    .eq('manual_payment_channel', 'bank_transfer')
    .lte('payment_proof_uploaded_at', olderThan)
    .gte('payment_proof_uploaded_at', newerThan)
    .order('payment_proof_uploaded_at', { ascending: true })
    .limit(batchSize)
  if (error) throw error
  const orders = data ?? []
  if (orders.length === 0) return { orders: 0, sent: 0 }

  const deliver =
    send ??
    (() => {
      const brevo = createBrevoAdapter({ env })
      if (!brevo.configured) return null
      const dispatcher = createEmailDispatcher({
        repository: createSupabaseNotificationRepository(client),
        brevo,
        env,
      })
      return (type, input) => dispatcher.send(type, input)
    })()
  if (!deliver) return { orders: orders.length, sent: 0, skipped: 'mail_not_configured' }

  // Una lectura de destinatarios por evento, no por compra.
  const recipientsByEvent = new Map()
  let sent = 0
  for (const order of orders) {
    const eventId = order.event?.id ?? order.event_id
    try {
      if (!recipientsByEvent.has(eventId))
        recipientsByEvent.set(eventId, await listRecipients(prisma, eventId))
      sent += await sendDoorProofAlert({ prisma, send: deliver, appUrl }, order, {
        kind: 'reminder',
        now,
        recipients: recipientsByEvent.get(eventId),
      })
    } catch (err) {
      // Una compra que falla no frena a las demás; el próximo turno reintenta
      // (la idempotencia evita duplicar lo que sí salió).
      logger.warn('ticket.proof_reminder_failed', { orderId: order.id, err })
    }
  }
  return { orders: orders.length, requested: sent }
}
