/**
 * Guía de problemas al comprar entradas: qué tema de la ayuda resuelve cada
 * error que puede ver el comprador.
 *
 * Los mensajes llegan del formulario, del servidor o de la base, en español
 * con o sin tildes (la base no las usa). Se comparan normalizados.
 */

/** Orden en que se muestran los temas en /entradas. */
export const TICKET_HELP_TOPICS = Object.freeze([
  'dni',
  'coach',
  'payment',
  'proof',
  'email',
  'connection',
  'paid',
  'closed',
  'rejected',
])

/** Ancla de la sección de ayuda en /entradas. */
export const TICKET_HELP_ANCHOR = 'ayuda-compra'

const MATCHERS = [
  ['dni', /\bdni\b|documento/],
  ['proof', /comprobante|archivo|2 ?mb|\bpdf\b|imagen/],
  ['email', /e-?mail|correo/],
  ['connection', /demasiadas|too many|failed to fetch|network|conexion|internet|tiempo de espera|timeout/],
  ['closed', /venta .*(cerr|deshabilit|no abrio)|agotad|ya cerro/],
  ['payment', /medio de pago|canal de pago|mercado pago|wise|transferencia|efectivo|cargando medios/],
  ['rejected', /rechazad|cancelad|vencid/],
]

function normalize(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

/**
 * Tema de la ayuda que corresponde a un mensaje de error, o null si ninguno
 * aplica: en ese caso se abre la ayuda sin tema y queda el contacto.
 *
 * @param {string} message
 * @returns {string|null}
 */
export function ticketHelpTopicFor(message) {
  const text = normalize(message)
  if (!text) return null
  for (const [topic, pattern] of MATCHERS) {
    if (pattern.test(text)) return topic
  }
  return null
}
