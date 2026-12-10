import { createHmac, timingSafeEqual } from 'node:crypto'
import { resolveTicketOrderSecret } from '../../lib/ticketOrderSecret.js'
import { isMissingSchemaColumn } from '../../lib/supabaseRpc.js'

/**
 * Clave para el botón "Ver mi QR" del mail. No es el token del QR: firma la
 * referencia con el secreto del servidor. Quien tiene el mail ya tiene el PNG,
 * así que el enlace abre la misma entrada sin pedir el mail otra vez.
 * Sin la clave, la recuperación sigue siendo referencia + mail.
 * El secreto sale de `resolveTicketOrderSecret`: nunca de una cadena del repo
 * en producción. Sin secreto no se firma ni se acepta ningún enlace.
 */
function openKeyMessage(reference, generation) {
  const value = String(reference ?? '').trim()
  if (!value) return null
  const turn = Number.isInteger(generation) && generation > 0 ? generation : 0
  // Sin reemisiones, la forma de siempre: los mails ya enviados siguen abriendo.
  return turn > 0 ? `ticket-open:${value}:g${turn}` : `ticket-open:${value}`
}

/**
 * `generation` es la suma de las reemisiones de las entradas de la compra
 * (`credential_generation`). Al reemitir una, cambia la firma y el enlace de
 * los mails anteriores deja de abrir la compra: si el mail se reenvió a quien
 * no debía, reemitir alcanza para cortarle el acceso al QR nuevo.
 */
export function signTicketOpenKey(reference, { generation = 0, secret = resolveTicketOrderSecret() } = {}) {
  const message = openKeyMessage(reference, generation)
  if (!message || !secret) return null
  return createHmac('sha256', secret).update(message).digest('base64url')
}

export function ticketOpenKeyMatches(
  reference,
  key,
  { generation = 0, secret = resolveTicketOrderSecret() } = {},
) {
  const expected = signTicketOpenKey(reference, { generation, secret })
  const given = String(key ?? '')
  if (!expected || !given) return false
  const left = Buffer.from(expected)
  const right = Buffer.from(given)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/**
 * Reemisiones por compra, leídas de la base: la misma lectura para quien firma
 * y para quien verifica, así nunca cuentan entradas distintas. Sin la columna
 * (base vieja) no hubo reemisiones.
 */
export async function readOrderCredentialGenerations(client, orderIds) {
  const ids = [...new Set((orderIds ?? []).filter(Boolean))]
  const rows = []
  for (let index = 0; index < ids.length; index += 100) {
    const { data, error } = await client
      .from('tickets')
      .select('order_id, credential_generation')
      .in('order_id', ids.slice(index, index + 100))
    if (error) {
      if (isMissingSchemaColumn(error)) return new Map()
      throw error
    }
    rows.push(...(data ?? []))
  }
  return sumCredentialGenerations(rows)
}

/** Suma de reemisiones por compra, a partir de filas `{ order_id, credential_generation }`. */
export function sumCredentialGenerations(rows) {
  const out = new Map()
  for (const row of rows ?? []) {
    const orderId = row?.order_id
    if (!orderId) continue
    out.set(orderId, (out.get(orderId) ?? 0) + (Number(row.credential_generation) || 0))
  }
  return out
}

/**
 * El listado de staff ya ve el QR. Acá se suma la misma clave del mail para
 * que "copiar enlace" abra la entrada sin pedir el mail. No va en respuestas
 * públicas: sólo filas pagas, y la misma referencia comparte una sola firma.
 */
export function attachStaffBuyerOpenKeys(rows, generations = new Map()) {
  const keys = new Map()
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const order = row?.order
    const reference = String(order?.reference ?? '').trim()
    if (!order || !reference || row?.ticket?.status !== 'pagada') return row
    let openKey = keys.get(reference)
    if (openKey === undefined) {
      openKey = signTicketOpenKey(reference, { generation: generations.get(order.id) ?? 0 })
      keys.set(reference, openKey)
    }
    if (!openKey) return row
    return { ...row, order: { ...order, openKey } }
  })
}

/** Agrega `k` al enlace de entradas. Si ya está, lo deja igual. */
// El outbox del comprobante de pago firma sin reemisiones: sale al acreditar,
// antes de que una entrada se pueda reemitir.
export function withSignedTicketOpenUrl(ticketUrl, reference) {
  const url = String(ticketUrl ?? '')
  const ref = String(reference ?? '').trim()
  if (!url || !ref || /[?&]k=/.test(url)) return url
  const key = signTicketOpenKey(ref)
  if (!key) return url
  return `${url}${url.includes('?') ? '&' : '?'}k=${encodeURIComponent(key)}`
}
