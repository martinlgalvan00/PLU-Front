import { describe, expect, it } from 'vitest'
import { resolveTicketOrderSecret } from '../server/lib/ticketOrderSecret.js'
import { signTicketOpenKey, ticketOpenKeyMatches } from '../server/modules/ticketing/ticketOpenLink.js'

const PUBLIC_DEV_SECRET = 'plu-staff-ticket-order-v1'

describe('clave de órdenes de entradas', () => {
  it('usa la variable dedicada cuando está definida', () => {
    expect(
      resolveTicketOrderSecret({ NODE_ENV: 'production', TICKET_ORDER_TOKEN_SECRET: ' propia ', AUTH_SECRET: 'x' }),
    ).toBe('propia')
  })

  it('sin la variable deriva una clave de AUTH_SECRET, estable entre instancias y distinta de AUTH_SECRET', () => {
    const env = { NODE_ENV: 'production', AUTH_SECRET: 'secreto-de-auth' }
    const derived = resolveTicketOrderSecret(env)
    expect(derived).toBe(resolveTicketOrderSecret({ ...env }))
    expect(derived).not.toBe('secreto-de-auth')
    expect(derived).not.toBe(PUBLIC_DEV_SECRET)
    expect(resolveTicketOrderSecret({ NODE_ENV: 'production', AUTH_SECRET: 'otro' })).not.toBe(derived)
  })

  it('en producción nunca cae a la cadena pública del repo', () => {
    expect(resolveTicketOrderSecret({ NODE_ENV: 'production' })).toBeNull()
    expect(resolveTicketOrderSecret({ VERCEL_ENV: 'production' })).toBeNull()
    expect(resolveTicketOrderSecret({ NODE_ENV: 'test' })).toBe(PUBLIC_DEV_SECRET)
  })

  it('sin clave no firma enlaces ni acepta el firmado con la cadena pública', () => {
    const forged = signTicketOpenKey('TORD-abc123', { secret: PUBLIC_DEV_SECRET })
    expect(signTicketOpenKey('TORD-abc123', { secret: null })).toBeNull()
    expect(ticketOpenKeyMatches('TORD-abc123', forged, { secret: null })).toBe(false)
    const realSecret = resolveTicketOrderSecret({ NODE_ENV: 'production', AUTH_SECRET: 'secreto-de-auth' })
    expect(ticketOpenKeyMatches('TORD-abc123', forged, { secret: realSecret })).toBe(false)
  })
})
