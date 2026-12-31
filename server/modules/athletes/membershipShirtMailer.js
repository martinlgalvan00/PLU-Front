import { resolveDeploymentAppUrl } from '../../lib/deploymentEnvironment.js'
import { logger } from '../../lib/logger.js'
import { createBrevoAdapter } from '../notifications/brevoAdapter.js'
import { createEmailDispatcher } from '../notifications/emailDispatcher.js'
import { createSupabaseNotificationRepository } from '../notifications/supabaseNotificationRepository.js'
import { createMembershipShirtRepository } from './membershipShirtRepository.js'

/**
 * Mails para elegir el talle de la remera. Lo usan el job automático y el
 * botón del panel, así los dos respetan el mismo tope de tres por temporada.
 *
 * La clave de idempotencia del outbox lleva la etapa: dos corridas a la vez, o
 * un corte entre el envío y el registro, no repiten el mismo mail.
 */
const SUBJECTS = {
  2: 'Todavía no elegiste tu talle de remera · PLU ARG',
  3: 'Último aviso: elegí el talle de tu remera · PLU ARG',
}
/** El mail salió o quedó en la cola que reintenta sola. */
const ACCEPTED = new Set(['sent', 'delivered', 'processing', 'retrying'])

function idempotencyKey({ athleteId, season, stage }) {
  const base = `email:membership-shirt:${athleteId}:${season}`
  return stage > 1 ? `${base}:${stage}` : base
}

export function createMembershipShirtMailer({
  client,
  env = process.env,
  brevo = null,
  send = null,
  appUrl = resolveDeploymentAppUrl(env) || env.VITE_APP_URL || '',
} = {}) {
  let deliver = send
  if (!deliver) {
    const dispatcher = createEmailDispatcher({
      repository: createSupabaseNotificationRepository(client),
      brevo: brevo ?? createBrevoAdapter({ env }),
      env,
    })
    deliver = dispatcher.configured ? dispatcher.send : null
  }

  async function sendOne(repository, row) {
    const stage = row.stage ?? 1
    let status = 'failed'
    try {
      const result = await deliver('membership_shirt_size', {
        to: row.email,
        entityType: 'athlete',
        entityId: row.athleteId,
        idempotencyKey: idempotencyKey({ ...row, stage }),
        ...(SUBJECTS[stage] ? { subject: SUBJECTS[stage] } : {}),
        params: {
          name: row.fullName,
          season: row.season,
          stage,
          shirtUrl: `${appUrl.replace(/\/$/, '')}/mi-cuenta?section=remera`,
        },
      })
      status = result?.status
    } catch (err) {
      // Un mail que falla no frena a los demás. Si es transitorio, el outbox
      // ya lo tiene en cola y cuenta como enviado.
      status = err?.emailLog?.status ?? 'failed'
      logger.warn('membership_shirt.notice_failed', { athleteId: row.athleteId, err })
    }
    const sent = ACCEPTED.has(status)
    try {
      await repository.recordReminder({
        athleteId: row.athleteId,
        season: row.season,
        stage,
        sent,
      })
    } catch (err) {
      logger.warn('membership_shirt.notice_not_recorded', { athleteId: row.athleteId, err })
    }
    return sent
  }

  return {
    configured: Boolean(deliver),

    /**
     * Manda una tanda. Devuelve `null` si falta la migración.
     * `deadlineMs` corta antes del límite de la función: lo que falte queda
     * para la próxima tanda.
     */
    async sendBatch({ limit, season, athleteId, manual = false, deadlineMs = Infinity }) {
      const startedAt = Date.now()
      const repository = createMembershipShirtRepository(client)
      const pending = await repository.listReminders({ limit, season, athleteId, manual })
      if (pending === null) return null

      const totals = { processed: 0, sent: 0, failed: 0 }
      for (const row of pending) {
        if (Date.now() - startedAt >= deadlineMs) break
        const sent = await sendOne(repository, row)
        totals.processed += 1
        totals[sent ? 'sent' : 'failed'] += 1
      }
      return totals
    },
  }
}
