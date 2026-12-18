import { resolveDeploymentAppUrl } from '../lib/deploymentEnvironment.js'
import { createBrevoAdapter } from '../modules/notifications/brevoAdapter.js'
import { createEmailDispatcher } from '../modules/notifications/emailDispatcher.js'
import { createSupabaseNotificationRepository } from '../modules/notifications/supabaseNotificationRepository.js'
import { opsAlerts, readOpsHealth } from '../modules/ops/opsHealth.js'
import { isPendingInviteEmail } from '../../src/lib/staffInvitationRoute.js'

/**
 * Alarmas operativas por mail (12/12, Pitbull: comprobantes horas sin
 * revisar, mails con QR rebotados y tareas que no corrían, y nadie se enteraba
 * sin mirar la base). Lee la foto de opsHealth.js y, si algo pasa un umbral,
 * manda UN mail con todo a los administradores generales.
 *
 * Sin spam: la clave de idempotencia es el conjunto de alarmas; las que siguen
 * (comprobantes, pagos, tareas) llevan además la hora, así que la misma
 * situación avisa como mucho una vez por hora; un hecho puntual (un mail que
 * rebotó) avisa una sola vez, y una alarma nueva avisa en el momento.
 */
export const OPS_ALERT_ROLES = ['admin_maximal', 'admin_plu_arg']

export async function listOpsAlertRecipients(prisma) {
  if (typeof prisma?.user?.findMany !== 'function') return []
  const users = await prisma.user.findMany({
    where: { status: 'active', accessRole: { key: { in: OPS_ALERT_ROLES } } },
    select: { id: true, email: true },
  })
  return users.filter((user) => user.email && !isPendingInviteEmail(user.email))
}

function hourBucket(now) {
  return now.toISOString().slice(0, 13)
}

export async function runOpsWatchdogJob({
  client,
  prisma,
  env = process.env,
  schedule = [],
  now = new Date(),
  appUrl = resolveDeploymentAppUrl(env),
  readHealth = readOpsHealth,
  listRecipients = listOpsAlertRecipients,
  send = null,
} = {}) {
  const health = await readHealth({ client, prisma, schedule, now })
  const alerts = opsAlerts(health)
  if (alerts.length === 0) return { alerts: 0, sent: 0 }

  const recipients = await listRecipients(prisma)
  if (recipients.length === 0) return { alerts: alerts.length, sent: 0, skipped: 'no_recipients' }

  const deliver =
    send ??
    (() => {
      if (typeof client?.from !== 'function') return null
      const brevo = createBrevoAdapter({ env })
      if (!brevo.configured) return null
      const dispatcher = createEmailDispatcher({ repository: createSupabaseNotificationRepository(client), brevo, env })
      return (type, input) => dispatcher.send(type, input)
    })()
  if (!deliver) return { alerts: alerts.length, sent: 0, skipped: 'mail_not_configured' }

  const bucket = hourBucket(now)
  const keys = alerts
    .map((alert) => (alert.once ? alert.key : `${alert.key}@${bucket}`))
    .sort()
    .join('+')
  const subject = alerts.length === 1 ? 'Alarma operativa · 1 cosa para revisar' : `Alarma operativa · ${alerts.length} cosas para revisar`
  const message = alerts.map((alert) => `• ${alert.line}`).join('\n')
  const results = await Promise.allSettled(
    recipients.map((user) =>
      deliver('admin_notification', {
        to: user.email,
        entityType: 'admin_alert',
        entityId: null,
        idempotencyKey: `email:ops-alert:${keys}:${user.id}`,
        subject,
        params: {
          subject,
          message,
          source: 'Supervisión automática',
          entityLabel: 'Producción',
          severity: alerts.length > 1 ? 'Varias alarmas' : 'Alarma',
          // El panel no tiene ruta propia: se entra por el acceso y abre solo.
          actionUrl: appUrl ? `${appUrl}/acceder` : undefined,
        },
      }),
    ),
  )
  return {
    alerts: alerts.length,
    keys: alerts.map((alert) => alert.key),
    sent: results.filter((result) => result.status === 'fulfilled').length,
  }
}
