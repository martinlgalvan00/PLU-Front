import { createHmac } from 'node:crypto'

/**
 * Clave de las órdenes de entradas: firma el enlace "Ver mi QR" del mail y
 * deriva el token de acceso de una venta de mostrador reintentada.
 *
 * Antes caía a una cadena fija que está en el repo. Con esa cadena, cualquiera
 * que viera una referencia `TORD-…` (mail, comprobante, captura) calculaba la
 * clave del enlace y abría la orden con todos sus QR.
 *
 * Orden de resolución:
 * 1. `TICKET_ORDER_TOKEN_SECRET`, si está definida.
 * 2. Una clave derivada de `AUTH_SECRET` (obligatorio para levantar el
 *    servidor), separada por dominio: no es AUTH_SECRET ni sirve para lo que
 *    firma AUTH_SECRET.
 * 3. Fuera de producción, una cadena fija de desarrollo, para que las
 *    instancias locales coincidan entre sí.
 * 4. En producción sin ninguna de las dos: null. Quien la use falla cerrado.
 *
 * Se resuelve en cada llamada (no al importar): un problema de configuración
 * no tumba el arranque del servidor.
 */
const DEV_ONLY_SECRET = 'plu-staff-ticket-order-v1'
const DERIVATION_LABEL = 'plu:ticket-order-secret:v1'

export function isProductionEnv(env = process.env) {
  return env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production'
}

export function resolveTicketOrderSecret(env = process.env) {
  const explicit = String(env.TICKET_ORDER_TOKEN_SECRET ?? '').trim()
  if (explicit) return explicit
  const authSecret = String(env.AUTH_SECRET ?? '').trim()
  if (authSecret) {
    return createHmac('sha256', authSecret).update(DERIVATION_LABEL).digest('base64url')
  }
  return isProductionEnv(env) ? null : DEV_ONLY_SECRET
}
