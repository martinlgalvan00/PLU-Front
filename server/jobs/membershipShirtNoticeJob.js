import { resolveDeploymentAppUrl } from '../lib/deploymentEnvironment.js'
import { logger } from '../lib/logger.js'
import { createMembershipShirtRepository } from '../modules/athletes/membershipShirtRepository.js'
import { createBrevoAdapter } from '../modules/notifications/brevoAdapter.js'
import { createEmailDispatcher } from '../modules/notifications/emailDispatcher.js'
import { createSupabaseNotificationRepository } from '../modules/notifications/supabaseNotificationRepository.js'

/**
 * membershipShirtNoticeJob.js — PLU ARG
 *
 * Mail a cada afiliado con derecho a remera que todavía no eligió su talle.
 * Uno por atleta y temporada: la clave de idempotencia del outbox
 * (`email:membership-shirt:<atleta>:<temporada>`) hace que correrlo seguido no
 * repita, y la RPC ya deja afuera a quien fue avisado o eligió.
 *
 * Es opt-in (`MEMBERSHIP_SHIRT_NOTICE_JOB_ENABLED=true`): la primera corrida le
 * escribe a todo el padrón. Va de a tandas chicas para no comerse la cuota
 * diaria de Brevo que usan los comprobantes y las entradas.
 */
export const DEFAULT_SHIRT_NOTICE_BATCH = 10
const MAX_BATCH = 200

function resolveBatchSize(value) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0
    ? Math.min(parsed, MAX_BATCH)
    : DEFAULT_SHIRT_NOTICE_BATCH
}

export async function runMembershipShirtNoticeJob({
  client,
  env = process.env,
  send = null,
  appUrl = resolveDeploymentAppUrl(env) || env.VITE_APP_URL || '',
} = {}) {
  if (typeof client?.rpc !== 'function') return { processed: 0, sent: 0, skipped: 'no_client' }

  const deliver =
    send ??
    (() => {
      const dispatcher = createEmailDispatcher({
        repository: createSupabaseNotificationRepository(client),
        brevo: createBrevoAdapter({ env }),
        env,
      })
      return dispatcher.configured ? dispatcher.send : null
    })()
  if (!deliver) return { processed: 0, sent: 0, skipped: 'mail_not_configured' }

  const pending = await createMembershipShirtRepository(client).listReminders({
    limit: resolveBatchSize(env.MEMBERSHIP_SHIRT_NOTICE_BATCH_SIZE),
  })
  if (pending === null) return { processed: 0, sent: 0, skipped: 'migration_missing' }

  let sent = 0
  let failed = 0
  for (const row of pending) {
    try {
      const result = await deliver('membership_shirt_size', {
        to: row.email,
        entityType: 'athlete',
        entityId: row.athleteId,
        idempotencyKey: `email:membership-shirt:${row.athleteId}:${row.season}`,
        params: {
          name: row.fullName,
          season: row.season,
          shirtUrl: `${appUrl.replace(/\/$/, '')}/mi-cuenta?section=remera`,
        },
      })
      if (result?.status === 'sent') sent += 1
    } catch (err) {
      // Un mail que falla no frena a los demás. Queda en el outbox, que
      // reintenta los fallos transitorios.
      failed += 1
      logger.warn('membership_shirt.notice_failed', { athleteId: row.athleteId, err })
    }
  }
  return { processed: pending.length, sent, failed }
}
