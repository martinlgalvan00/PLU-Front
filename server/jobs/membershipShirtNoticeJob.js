import { createMembershipShirtMailer } from '../modules/athletes/membershipShirtMailer.js'

/**
 * membershipShirtNoticeJob.js — PLU ARG
 *
 * Mails automáticos a cada afiliado con derecho a remera que no eligió su
 * talle: el aviso, un recordatorio a los 7 días y el último a los 21. La base
 * decide a quién le toca (`list_membership_shirt_reminders`) y deja afuera a
 * quien ya eligió, se dio de baja o tiene el mail rebotado.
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

export async function runMembershipShirtNoticeJob({ client, env = process.env, ...options } = {}) {
  if (typeof client?.rpc !== 'function') return { processed: 0, sent: 0, skipped: 'no_client' }

  const mailer = createMembershipShirtMailer({ client, env, ...options })
  if (!mailer.configured) return { processed: 0, sent: 0, skipped: 'mail_not_configured' }

  const result = await mailer.sendBatch({
    limit: resolveBatchSize(env.MEMBERSHIP_SHIRT_NOTICE_BATCH_SIZE),
  })
  return result ?? { processed: 0, sent: 0, skipped: 'migration_missing' }
}
