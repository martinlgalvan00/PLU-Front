/**
 * Datos para soporte cuando una compra falla.
 *
 * Quien escribe "no me deja comprar" sin más no se puede ayudar: no sabemos
 * qué vio, cuándo, ni con qué versión de la app. Cada error de la compra trae
 * un código corto que la persona puede dictar o copiar, y que en los logs se
 * busca tal cual:
 *
 * - Si el error vino del servidor, el código es el comienzo de su `requestId`
 *   (el mismo `X-Request-Id` que queda en la línea `http.request`).
 * - Si el formulario lo frenó en el navegador o no hubo respuesta, no hay
 *   pedido que buscar: se inventa un id y viaja en el reporte `client.error`,
 *   así el código también aparece en los logs.
 */

/** Id nuevo para un error que no tiene pedido del servidor detrás. */
export function newLocalErrorId() {
  try {
    return crypto.randomUUID()
  } catch {
    return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`
  }
}

/**
 * Código corto para dictar por teléfono: los primeros 8 caracteres del id en
 * dos grupos (`A1B2-C3D4`). Con ese prefijo se encuentra la línea completa.
 *
 * @param {string|null|undefined} id
 * @returns {string|null}
 */
export function supportReferenceFor(id) {
  const head = String(id ?? '')
    .replace(/[^0-9a-z]/gi, '')
    .slice(0, 8)
  if (head.length < 8) return null
  const code = head.toUpperCase()
  return `${code.slice(0, 4)}-${code.slice(4, 8)}`
}

function formatWhen(date, locale) {
  try {
    return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
      dateStyle: 'short',
      timeStyle: 'medium',
      timeZone: 'America/Argentina/Buenos_Aires',
    }).format(date)
  } catch {
    return date.toISOString()
  }
}

/**
 * Texto para copiar y mandar a soporte. Sin DNI ni datos de pago: el mensaje
 * de error ya dice qué pasó y el código ata el resto en los logs.
 *
 * @param {{
 *   message: string,
 *   id?: string|null,
 *   status?: number|null,
 *   eventTitle?: string,
 *   release?: string,
 *   when?: Date,
 *   locale?: string,
 *   userAgent?: string,
 *   labels: { title: string, event: string, error: string, code: string, when: string, version: string, device: string },
 * }} input
 * @returns {string}
 */
export function buildSupportReportText({
  message,
  id = null,
  status = null,
  eventTitle = '',
  release = '',
  when = new Date(),
  locale = 'es',
  userAgent = '',
  labels,
}) {
  const reference = supportReferenceFor(id)
  const lines = [
    labels.title,
    eventTitle ? `${labels.event}: ${eventTitle}` : null,
    `${labels.error}: ${String(message ?? '').trim()}${status ? ` (${status})` : ''}`,
    reference ? `${labels.code}: ${reference}` : null,
    id ? `ID: ${id}` : null,
    `${labels.when}: ${formatWhen(when, locale)}`,
    release ? `${labels.version}: ${release}` : null,
    userAgent ? `${labels.device}: ${String(userAgent).slice(0, 160)}` : null,
  ]
  return lines.filter(Boolean).join('\n')
}
