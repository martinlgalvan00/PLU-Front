/**
 * emailCatalog.js — PLU ARG
 *
 * Fuente de verdad única de los emails transaccionales. Antes esto vivía
 * repartido en tres lugares que se desincronizaron entre sí: el enum de zod en
 * `routes/emails.js` (5 tipos), el mapa `templateEnvByType` de ese mismo archivo
 * (5 entradas) y `.env.example` (10 template IDs). `security_access` se usaba en
 * producción sin estar en ninguno de los dos primeros.
 *
 * Toda alta de email nuevo se hace acá y en ningún otro lado. El dispatcher
 * (`emailDispatcher.js`) resuelve template, categoría, asunto y validación de
 * params desde este catálogo.
 *
 * Campos de cada entrada:
 *
 * - `category`      Agrupa para métricas y para la política de supresión.
 * - `templateEnv`   Variable de entorno con el ID numérico del template de Brevo.
 * - `subject`       Asunto del fallback HTML. Brevo ignora esto cuando hay
 *                   `templateId` (el asunto vive en el template del dashboard).
 * - `entityType`    Entidad de negocio a la que se ancla el log, para auditoría.
 * - `requiredParams` Params sin los cuales el email sale incompleto. Se validan
 *                   antes de gastar una llamada a Brevo.
 * - `sensitiveParams` Credenciales bearer que se usan sólo en memoria y se
 *                    redactan antes de persistir el outbox.
 * - `optOutAllowed` `true` = comunicación que el destinatario puede cortar. Los
 *                   transaccionales críticos (contraseña, acceso, comprobante)
 *                   van en `false`: no se pueden desuscribir de ellos.
 * - `critical`      Se intenta enviar incluso si el destinatario está suprimido
 *                   por desuscripción. Una dirección rebotada o marcada como
 *                   spam frena igual, porque ahí el envío no llegaría de todos
 *                   modos y daña la reputación del dominio.
 */

export const EMAIL_CATEGORIES = Object.freeze({
  account: 'account',
  membership: 'membership',
  billing: 'billing',
  event: 'event',
  ops: 'ops',
})

export const EMAIL_CATALOG = Object.freeze({
  // ---------------------------------------------------------------- cuenta
  welcome: {
    category: EMAIL_CATEGORIES.account,
    templateEnv: 'BREVO_TEMPLATE_WELCOME',
    subject: 'Tu cuenta en PLU Argentina está lista',
    entityType: 'athlete',
    requiredParams: ['name'],
    optOutAllowed: false,
    critical: false,
  },
  email_verification: {
    category: EMAIL_CATEGORIES.account,
    templateEnv: 'BREVO_TEMPLATE_EMAIL_VERIFICATION',
    subject: 'Confirmá tu correo para activar tu cuenta · PLU ARG',
    entityType: 'athlete',
    requiredParams: ['verificationUrl', 'verificationCode'],
    sensitiveParams: ['verificationUrl', 'verificationCode'],
    optOutAllowed: false,
    // Crítico: sin este mail el atleta no puede afiliarse ni inscribirse. Una
    // desuscripción vieja no puede dejarlo trabado.
    critical: true,
  },
  password_reset: {
    category: EMAIL_CATEGORIES.account,
    templateEnv: 'BREVO_TEMPLATE_PASSWORD_RESET',
    subject: 'Restablecé tu contraseña · PLU ARG',
    entityType: 'athlete',
    requiredParams: ['resetUrl'],
    sensitiveParams: ['resetUrl'],
    optOutAllowed: false,
    critical: true,
  },
  // «Entrar con un código por mail»: el código abre la sesión, así que es tan
  // crítico como el reset de contraseña y no se manda al outbox en claro.
  login_code: {
    category: EMAIL_CATEGORIES.account,
    templateEnv: 'BREVO_TEMPLATE_LOGIN_CODE',
    subject: 'Tu código para entrar · PLU ARG',
    entityType: 'athlete',
    requiredParams: ['code'],
    sensitiveParams: ['code'],
    optOutAllowed: false,
    critical: true,
  },
  security_access: {
    category: EMAIL_CATEGORIES.account,
    templateEnv: 'BREVO_TEMPLATE_SECURITY_ACCESS',
    subject: 'Bienvenido al sector de seguridad · PLU ARG',
    entityType: 'security_user',
    requiredParams: ['email'],
    sensitiveParams: ['gateUrl', 'tempPassword', 'accessCode'],
    optOutAllowed: false,
    critical: true,
  },
  staff_invitation: {
    category: EMAIL_CATEGORIES.account,
    templateEnv: 'BREVO_TEMPLATE_STAFF_INVITATION',
    subject: 'Activá tu acceso al panel · PLU ARG',
    entityType: 'staff_user',
    requiredParams: ['email', 'invitationUrl'],
    sensitiveParams: ['invitationUrl'],
    optOutAllowed: false,
    // Crítico: es la única vía por la que la cuenta recién creada recibe su
    // credencial. Una desuscripción vieja no puede dejar a un admin afuera.
    critical: true,
  },
  staff_email_change: {
    category: EMAIL_CATEGORIES.account,
    templateEnv: 'BREVO_TEMPLATE_STAFF_EMAIL_CHANGE',
    subject: 'Confirmá tu nuevo email · PLU ARG',
    entityType: 'staff_user',
    requiredParams: ['verificationUrl', 'newEmail'],
    sensitiveParams: ['verificationUrl'],
    optOutAllowed: false,
    critical: true,
  },
  staff_email_changed: {
    category: EMAIL_CATEGORIES.account,
    templateEnv: 'BREVO_TEMPLATE_STAFF_EMAIL_CHANGED',
    subject: 'Se cambió el email de tu cuenta · PLU ARG',
    entityType: 'staff_user',
    requiredParams: ['newEmail'],
    optOutAllowed: false,
    // Aviso a la casilla que se deja de usar. Es el único canal que le queda a
    // alguien cuya sesión fue secuestrada para enterarse del cambio, así que
    // sale sí o sí.
    critical: true,
  },

  // ------------------------------------------------------------ afiliación
  affiliation_started: {
    category: EMAIL_CATEGORIES.membership,
    templateEnv: 'BREVO_TEMPLATE_AFFILIATION_STARTED',
    subject: 'Tu afiliación está en proceso · PLU ARG',
    entityType: 'athlete_payment_order',
    requiredParams: ['name'],
    optOutAllowed: false,
    critical: false,
  },
  affiliation_approved: {
    category: EMAIL_CATEGORIES.membership,
    templateEnv: 'BREVO_TEMPLATE_AFFILIATION_APPROVED',
    subject: 'Tu afiliación está activa · PLU ARG',
    entityType: 'membership',
    requiredParams: ['name', 'memberCode', 'expirationDate'],
    optOutAllowed: false,
    critical: false,
  },
  affiliation_cancelled: {
    category: EMAIL_CATEGORIES.membership,
    templateEnv: 'BREVO_TEMPLATE_AFFILIATION_CANCELLED',
    subject: 'Hubo un cambio en tu afiliación · PLU ARG',
    entityType: 'membership',
    requiredParams: ['name', 'memberCode', 'status'],
    optOutAllowed: false,
    critical: false,
  },
  membership_renewal: {
    category: EMAIL_CATEGORIES.membership,
    templateEnv: 'BREVO_TEMPLATE_MEMBERSHIP_RENEWAL',
    subject: 'Tu afiliación está por vencer: renovala · PLU ARG',
    entityType: 'membership',
    requiredParams: ['name', 'expirationDate'],
    optOutAllowed: true,
    critical: false,
  },
  membership_shirt_size: {
    category: EMAIL_CATEGORIES.membership,
    templateEnv: 'BREVO_TEMPLATE_MEMBERSHIP_SHIRT_SIZE',
    subject: 'Elegí el talle de tu remera sin cargo · PLU ARG',
    entityType: 'athlete',
    requiredParams: ['name', 'season', 'shirtUrl'],
    optOutAllowed: true,
    critical: false,
  },

  // ------------------------------------------------------------------ pagos
  payment_approved: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_PAYMENT_APPROVED',
    subject: 'Tu pago está acreditado · PLU ARG',
    entityType: 'payment',
    requiredParams: ['name', 'amount'],
    optOutAllowed: false,
    critical: false,
  },
  payment_receipt: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_PAYMENT_RECEIPT',
    subject: 'Tu comprobante de pago · PLU ARG',
    entityType: 'payment',
    requiredParams: ['name', 'amount', 'reference'],
    optOutAllowed: false,
    critical: true,
  },
  payment_confirmation: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_PAYMENT_CONFIRMATION',
    subject: 'Tu pago está confirmado · PLU ARG',
    entityType: 'athlete_payment_order',
    requiredParams: ['name', 'amount', 'reference'],
    optOutAllowed: false,
    // Es comprobante y confirmación del derecho en una sola pieza. No puede
    // quedar bloqueado por una desuscripción de comunicaciones opcionales.
    critical: true,
  },
  payment_pending: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_PAYMENT_PENDING',
    subject: 'Tu pago todavía no se acreditó · PLU ARG',
    entityType: 'payment',
    requiredParams: ['name'],
    optOutAllowed: false,
    critical: false,
  },
  payment_order_reminder: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_PAYMENT_ORDER_REMINDER',
    subject: 'Tu pago vence pronto · PLU ARG',
    entityType: 'athlete_payment_order',
    requiredParams: ['name', 'concept'],
    optOutAllowed: false,
    critical: false,
  },
  payment_order_expired: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_PAYMENT_ORDER_EXPIRED',
    subject: 'Tu orden de pago venció · PLU ARG',
    entityType: 'athlete_payment_order',
    requiredParams: ['name', 'concept'],
    optOutAllowed: false,
    critical: false,
  },
  payment_rejected: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_PAYMENT_REJECTED',
    subject: 'No pudimos procesar tu pago · PLU ARG',
    entityType: 'payment',
    requiredParams: ['name'],
    optOutAllowed: false,
    critical: false,
  },
  payment_refunded: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_PAYMENT_REFUNDED',
    subject: 'Tu pago fue reintegrado · PLU ARG',
    entityType: 'payment',
    requiredParams: ['name', 'amount', 'reference'],
    optOutAllowed: false,
    critical: false,
  },

  // ----------------------------------------------------------------- tienda
  shop_order_received: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_SHOP_ORDER_RECEIVED',
    subject: 'Recibimos tu pedido · PLU ARG',
    entityType: 'shop_order',
    requiredParams: ['name', 'reference', 'amount'],
    optOutAllowed: false,
    critical: true,
  },
  shop_order_confirmed: {
    category: EMAIL_CATEGORIES.billing,
    templateEnv: 'BREVO_TEMPLATE_SHOP_ORDER_CONFIRMED',
    subject: 'Tu pedido está pago · PLU ARG',
    entityType: 'shop_order',
    requiredParams: ['name', 'reference', 'amount'],
    optOutAllowed: false,
    critical: true,
  },

  // ---------------------------------------------------------------- eventos
  registration_confirmed: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_REGISTRATION_CONFIRMED',
    subject: 'Tu inscripción quedó confirmada · PLU ARG',
    entityType: 'event_registration',
    requiredParams: ['name', 'eventTitle'],
    optOutAllowed: false,
    critical: false,
  },
  // La credencial de ingreso de una inscripción confirmada, con el QR
  // adjunto. Ver eventCredentialNotificationService.js.
  event_credential: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_EVENT_CREDENTIAL',
    subject: 'Tu credencial de ingreso está lista · PLU ARG',
    entityType: 'event_registration',
    requiredParams: ['name', 'eventTitle', 'accountUrl'],
    optOutAllowed: false,
    critical: true,
  },
  // QR en adjunto PNG. `passes` lleva el código de puerta: se redacta en el
  // outbox. El token del QR no es un param. Ver ticketConfirmationMail.js.
  ticket_confirmation: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_TICKET_CONFIRMATION',
    subject: 'Tu entrada · PLU ARG',
    entityType: 'ticket_order',
    requiredParams: ['name', 'eventTitle'],
    sensitiveParams: ['passes', 'ticketUrl'],
    optOutAllowed: false,
    critical: true,
  },
  // "Traer a mi cuenta las compras de otro mail": el enlace va a ese mail y
  // sólo funciona con la cuenta que lo pidió (ticketClaimLink.js). Es una
  // credencial de un día: se redacta en el outbox.
  ticket_claim: {
    category: EMAIL_CATEGORIES.account,
    templateEnv: 'BREVO_TEMPLATE_TICKET_CLAIM',
    subject: 'Confirmá que querés pasar tus entradas a tu cuenta · PLU ARG',
    entityType: 'ticket_order',
    requiredParams: ['claimUrl', 'accountLabel', 'orderCount'],
    sensitiveParams: ['claimUrl'],
    optOutAllowed: false,
    critical: true,
  },
  // El staff canceló una orden de entradas ya acreditada: el QR deja de abrir
  // la puerta y el comprador tiene que enterarse antes de llegar al evento.
  ticket_cancelled: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_TICKET_CANCELLED',
    subject: 'Tu entrada fue cancelada · PLU ARG',
    entityType: 'ticket_order',
    requiredParams: ['name', 'eventTitle', 'reason'],
    optOutAllowed: false,
    critical: false,
  },
  // Recordatorios de una compra de entradas sin terminar (ticketOrderReminderJob).
  // El link firmado de la compra (`?ref=&k=`) abre la compra y deja subir la
  // foto: se redacta en el outbox, como el de ticket_confirmation.
  ticket_proof_reminder: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_TICKET_PROOF_REMINDER',
    subject: 'Falta el comprobante de tu entrada · PLU ARG',
    entityType: 'ticket_order',
    requiredParams: ['eventTitle', 'reference', 'orderUrl'],
    sensitiveParams: ['orderUrl'],
    optOutAllowed: false,
    critical: true,
  },
  ticket_cash_reminder: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_TICKET_CASH_REMINDER',
    subject: 'Tu entrada se paga en la sede · PLU ARG',
    entityType: 'ticket_order',
    requiredParams: ['eventTitle', 'reference', 'orderUrl'],
    sensitiveParams: ['orderUrl'],
    optOutAllowed: false,
    critical: true,
  },
  ticket_reservation_expired: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_TICKET_RESERVATION_EXPIRED',
    subject: 'Tu reserva de entrada venció · PLU ARG',
    entityType: 'ticket_order',
    requiredParams: ['eventTitle', 'reference'],
    optOutAllowed: false,
    critical: false,
  },
  event_announcement: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_EVENT_ANNOUNCEMENT',
    subject: 'Nueva fecha en el calendario oficial · PLU ARG',
    entityType: 'event',
    requiredParams: ['eventTitle'],
    optOutAllowed: true,
    critical: false,
  },
  event_reminder: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_EVENT_REMINDER',
    subject: 'Se acerca tu competencia · PLU ARG',
    entityType: 'event',
    requiredParams: ['eventTitle'],
    optOutAllowed: true,
    critical: false,
  },
  registration_cancelled: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_REGISTRATION_CANCELLED',
    subject: 'Tu inscripción fue cancelada · PLU ARG',
    entityType: 'event_registration',
    requiredParams: ['name', 'eventTitle', 'reason'],
    optOutAllowed: false,
    critical: false,
  },
  registration_reminder: {
    category: EMAIL_CATEGORIES.event,
    templateEnv: 'BREVO_TEMPLATE_REGISTRATION_REMINDER',
    subject: 'Completá tu inscripción · PLU ARG',
    entityType: 'event_registration',
    requiredParams: ['name', 'eventTitle'],
    optOutAllowed: true,
    critical: false,
  },

  // ---------------------------------------------------------- operaciones
  admin_notification: {
    category: EMAIL_CATEGORIES.ops,
    templateEnv: 'BREVO_TEMPLATE_ADMIN_NOTIFICATION',
    subject: 'Aviso operativo · PLU ARG',
    entityType: 'admin_alert',
    requiredParams: ['message'],
    optOutAllowed: false,
    critical: false,
  },
  export_ready: {
    category: EMAIL_CATEGORIES.ops,
    templateEnv: 'BREVO_TEMPLATE_EXPORT_READY',
    subject: 'Tu exportación está lista · PLU ARG',
    entityType: 'export_job',
    requiredParams: ['downloadUrl'],
    sensitiveParams: ['downloadUrl'],
    optOutAllowed: false,
    critical: false,
  },
})

export const EMAIL_TYPES = Object.freeze(Object.keys(EMAIL_CATALOG))

/**
 * El endpoint genérico queda limitado a comunicaciones editoriales u
 * operativas. Los estados de cuenta, pagos, afiliaciones e inscripciones sólo
 * pueden notificarse desde su workflow de negocio; permitirlos acá reabría la
 * posibilidad de mandar confirmaciones duplicadas desde el panel.
 */
export const MANUALLY_SENDABLE_EMAIL_TYPES = Object.freeze([
  'event_announcement',
  'event_reminder',
  'admin_notification',
  'export_ready',
])

export function getEmailDefinition(type) {
  return EMAIL_CATALOG[type] ?? null
}

export function isKnownEmailType(type) {
  return Object.hasOwn(EMAIL_CATALOG, type)
}

/**
 * Devuelve el template ID numérico de Brevo, o `null` si no está cargado.
 * `null` no es un error: el dispatcher cae al fallback HTML del repo.
 */
export function resolveTemplateId(type, env = process.env) {
  const definition = getEmailDefinition(type)
  if (!definition) return null
  const raw = env[definition.templateEnv]
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

/** Params declarados en el catálogo que llegaron vacíos. */
export function findMissingParams(type, params = {}) {
  const definition = getEmailDefinition(type)
  if (!definition) return []
  return definition.requiredParams.filter((key) => {
    const value = params[key]
    return value === undefined || value === null || value === ''
  })
}

/**
 * Estado de configuración por tipo, para el panel admin y el healthcheck.
 * Permite ver de un vistazo qué templates faltan cargar en el dashboard.
 */
export function describeCatalog(env = process.env) {
  return EMAIL_TYPES.map((type) => {
    const definition = EMAIL_CATALOG[type]
    const templateId = resolveTemplateId(type, env)
    return {
      type,
      category: definition.category,
      templateEnv: definition.templateEnv,
      templateId,
      // Sin template de Brevo el email igual sale, con el HTML del repo.
      delivery: templateId ? 'brevo_template' : 'html_fallback',
      optOutAllowed: definition.optOutAllowed,
      critical: definition.critical,
    }
  })
}
