import { createEmailDispatcher } from './emailDispatcher.js'
import { buildSecurityGatePath } from '../../../src/lib/securityGateRoute.js'
import { resolveDoorAccessAppUrl } from '../../lib/deploymentEnvironment.js'

/**
 * securityAccessNotificationService.js — PLU ARG
 *
 * Le manda a cada cuenta de seguridad recién creada su acceso a la puerta del
 * evento: link + credenciales temporales.
 *
 * El envío es best-effort: el alta de la cuenta ya ocurrió en la DB antes de
 * llamar acá, así que un fallo de Brevo NO debe tirar el request. El caller
 * igual muestra las credenciales en pantalla como respaldo.
 *
 * El tipo está marcado como `critical` en el catálogo: una desuscripción vieja
 * no puede dejar a un operador sin su acceso el día del evento.
 */
export function createSecurityAccessNotificationService({
  repository,
  brevo,
  dispatcher,
  env = process.env,
}) {
  const mailer = dispatcher ?? createEmailDispatcher({ repository, brevo, env })
  // El link de la puerta lleva al sitio oficial aunque el alta se haga desde
  // una preview, donde la puerta está cerrada.
  const appUrl = (resolveDoorAccessAppUrl(env) || env.VITE_APP_URL || '').replace(/\/$/, '')

  return function notifySecurityAccess({
    user,
    tempPassword = null,
    accessCode = null,
    expiresAt = null,
    zoneName = null,
    event,
    accessUrl = null,
    idempotencyKey,
    // Entra con la contraseña de su cuenta de PLU (atleta con casilla probada):
    // el mail lo dice en vez de mostrar una clave temporal.
    accountPassword = false,
    roleName = '',
    roleSummary = '',
  }) {
    const loginUrl = appUrl && event?.slug
      ? `${appUrl}${buildSecurityGatePath(event.slug)}`
      : accessUrl?.split('#')[0] ?? ''
    // accessUrl (link con código de acceso directo) tiene prioridad sobre el
    // link de puerta "pelado" — si viene, el mail deja entrar con un toque.
    const gateUrl = accessUrl || loginUrl
    const eventTitle = event?.title ?? ''
    const subject = eventTitle
      ? `Bienvenido al sector de seguridad en ${eventTitle}`
      : 'Bienvenido al sector de seguridad · PLU ARG'

    return mailer.send('security_access', {
      to: user.email,
      toName: user.name,
      subject,
      entityType: 'security_user',
      entityId: user.id,
      idempotencyKey: idempotencyKey ?? `email:security-access:${user.id}`,
      params: {
        name: user.name,
        email: user.email,
        tempPassword: tempPassword ?? '',
        hasPassword: Boolean(tempPassword),
        accessCode: accessCode ?? '',
        eventTitle,
        zoneName: zoneName ?? '',
        expiresAt: expiresAt ?? '',
        gateUrl,
        loginUrl,
        accountPassword: Boolean(accountPassword) && !tempPassword,
        roleName: roleName ?? '',
        roleSummary: roleSummary ?? '',
      },
    })
  }
}
