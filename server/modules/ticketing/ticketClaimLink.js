import { createHmac, timingSafeEqual } from 'node:crypto'
import { resolveTicketOrderSecret } from '../../lib/ticketOrderSecret.js'

/**
 * Enlace "traer a mi cuenta las compras de otro mail".
 *
 * La cuenta pide traer las compras de un mail que no es el suyo. El enlace sale
 * a ESE mail: abrirlo prueba que la persona lo controla, y la sesión iniciada
 * prueba la cuenta. El enlace queda atado a la cuenta que lo pidió: si alguien
 * pide las compras de un mail ajeno, el dueño de ese mail recibe un enlace que
 * con su propia cuenta no funciona, y sin abrirlo no pasa nada.
 *
 * Formato: `<payload base64url>.<HMAC-SHA256 base64url>`, con el mismo secreto
 * que firma el "Ver mi QR" del mail (`resolveTicketOrderSecret`). Sin secreto no
 * se firma ni se acepta ningún enlace.
 */
export const TICKET_CLAIM_TTL_MS = 24 * 60 * 60 * 1000

function normalizeEmail(email) {
  return String(email ?? '').trim().toLowerCase()
}

function mac(payload, secret) {
  return createHmac('sha256', secret).update(`ticket-claim:${payload}`).digest('base64url')
}

export function signTicketClaimToken(
  { kind, id, email },
  { now = new Date(), secret = resolveTicketOrderSecret(), ttlMs = TICKET_CLAIM_TTL_MS } = {},
) {
  const address = normalizeEmail(email)
  if (!secret || !kind || !id || !address) return null
  const payload = Buffer.from(
    JSON.stringify({ k: String(kind), a: String(id), e: address, x: now.getTime() + ttlMs }),
  ).toString('base64url')
  return `${payload}.${mac(payload, secret)}`
}

/**
 * @returns {{ status: 'ok', kind, id, email } | { status: 'invalid' | 'expired' }}
 */
export function readTicketClaimToken(
  token,
  { now = new Date(), secret = resolveTicketOrderSecret() } = {},
) {
  const [payload, signature, extra] = String(token ?? '').trim().split('.')
  if (!secret || !payload || !signature || extra !== undefined) return { status: 'invalid' }
  const expected = Buffer.from(mac(payload, secret))
  const given = Buffer.from(signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { status: 'invalid' }
  }
  let data
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return { status: 'invalid' }
  }
  if (!data?.k || !data?.a || !data?.e || !Number.isFinite(data?.x)) return { status: 'invalid' }
  if (data.x <= now.getTime()) return { status: 'expired' }
  return { status: 'ok', kind: data.k, id: data.a, email: data.e }
}

/** `ana@gmail.com` → `an***@gmail.com`: el mail dice qué cuenta lo pidió sin exponerla entera. */
export function maskAccountEmail(email) {
  const [user, domain] = normalizeEmail(email).split('@')
  if (!user || !domain) return ''
  return `${user.slice(0, Math.min(2, user.length))}***@${domain}`
}
