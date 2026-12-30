/**
 * emailDeliveryErrors.js — PLU ARG
 *
 * Clasificador compartido (backend + panel admin) de errores SMTP y de Brevo.
 * Permite distinguir un problema temporal de la casilla del destinatario
 * (p. ej. Gmail 452-4.2.2 OverQuotaTemp: buzón sin espacio) de una falla real
 * de infraestructura de PLU o de configuración del remitente.
 */

const RECIPIENT_MAILBOX_FULL_RE =
  /452[- ]4\.2\.2|\b4\.2\.2\b|OverQuotaTemp|inbox is out of storage|out of storage space|mailbox (?:is )?full|mailbox quota|over quota|quota exceeded/i

const SENDER_NOT_VALID_RE =
  /sender you used .* is not valid|validate your sender|authenticate your domain|sender.*not valid|BREVO_SENDER_NOT_VERIFIED/i

const DNS_MX_MISSING_RE = /Unable to find MX|MX record|domain .* not found/i

const RECIPIENT_UNKNOWN_RE =
  /\b550\b|5\.1\.1|mailbox unavailable|user unknown|recipient rejected|no such user|address not found/i

const RATE_LIMIT_RE = /rate limit|too many requests|\b429\b/i

const BLOCKED_OR_SPAM_RE = /\bblocked\b|blacklist|\bspam\b|suppressed/i

function normalizeInput(rawError, providerCode) {
  const text =
    typeof rawError === 'string'
      ? rawError
      : typeof rawError?.message === 'string'
        ? rawError.message
        : ''
  const code = typeof providerCode === 'string' ? providerCode.trim() : ''
  return { text: text.trim(), code, combined: [text, code].filter(Boolean).join(' ') }
}

/**
 * Devuelve un diagnóstico estructurado si el error corresponde a un patrón
 * conocido de entrega de email; si no coincide, devuelve `null`.
 */
export function classifyEmailDeliveryError(rawError, providerCode = null) {
  const { code, combined } = normalizeInput(rawError, providerCode)
  if (!combined) return null

  if (code === 'RECIPIENT_MAILBOX_FULL' || RECIPIENT_MAILBOX_FULL_RE.test(combined)) {
    return {
      code: 'RECIPIENT_MAILBOX_FULL',
      category: 'recipient_soft_bounce',
      severity: 'expected',
      retryable: true,
      isSystemOutage: false,
      title: 'La casilla del destinatario está llena (sin espacio)',
      cause:
        'El servidor de correo del destinatario (p. ej. Gmail, código SMTP 452-4.2.2 OverQuotaTemp) rechazó temporalmente el mensaje porque su cuenta se quedó sin almacenamiento. No es una falla de PLU ni de Brevo.',
      fix: [
        'Avisale a la persona que libere espacio en su cuenta de Google (Gmail, Drive o Fotos) o que actualice su correo por uno alternativo.',
        'La dirección no queda bloqueada: podés reenviar el correo en cuanto libere espacio o cambie el email.',
      ],
    }
  }

  if (SENDER_NOT_VALID_RE.test(combined)) {
    return {
      code: 'BREVO_SENDER_NOT_VERIFIED',
      category: 'provider_config',
      severity: 'degraded',
      retryable: false,
      isSystemOutage: true,
      title: 'Brevo rechazó el remitente configurado',
      cause: 'La casilla remitente o el dominio no están validados en la cuenta de Brevo.',
      fix: [
        'Validar el remitente o autenticar el dominio en Brevo > Senders & IP antes de reenviar.',
      ],
    }
  }

  if (DNS_MX_MISSING_RE.test(combined)) {
    return {
      code: 'EMAIL_DNS_MISSING',
      category: 'provider_config',
      severity: 'degraded',
      retryable: false,
      isSystemOutage: true,
      title: 'Falta configurar el DNS (MX) del dominio',
      cause: 'Brevo no pudo resolver registros MX válidos para enviar el mensaje.',
      fix: ['Revisar los registros DNS del dominio remitente o verificar que el dominio del destinatario exista.'],
    }
  }

  if (RECIPIENT_UNKNOWN_RE.test(combined)) {
    return {
      code: 'RECIPIENT_NOT_FOUND',
      category: 'recipient_hard_bounce',
      severity: 'expected',
      retryable: false,
      isSystemOutage: false,
      title: 'La casilla del destinatario no existe o rechazó el correo',
      cause: 'El servidor destino devolvió un rebote permanente (550 / usuario inexistente).',
      fix: ['Revisar si hay un error de tipeo en el email del destinatario y corregir la dirección antes de reenviar.'],
    }
  }

  if (RATE_LIMIT_RE.test(combined)) {
    return {
      code: 'EMAIL_RATE_LIMITED',
      category: 'provider_transient',
      severity: 'degraded',
      retryable: true,
      isSystemOutage: false,
      title: 'Brevo limitó el envío temporalmente por cuota',
      cause: 'Se alcanzó un límite momentáneo de solicitudes a Brevo (HTTP 429).',
      fix: ['Esperar el reintento automático de la cola de emails.'],
    }
  }

  if (BLOCKED_OR_SPAM_RE.test(combined)) {
    return {
      code: 'RECIPIENT_BLOCKED',
      category: 'recipient_suppressed',
      severity: 'expected',
      retryable: false,
      isSystemOutage: false,
      title: 'Envío bloqueado por supresión o filtro de spam',
      cause: 'La dirección está en lista de supresión o marcada como bloqueada en Brevo.',
      fix: ['Confirmar con la persona si quiere volver a recibir avisos y revisar la lista de supresión.'],
    }
  }

  return null
}

export function isRecipientMailboxFullError(rawError, providerCode = null) {
  return classifyEmailDeliveryError(rawError, providerCode)?.code === 'RECIPIENT_MAILBOX_FULL'
}
