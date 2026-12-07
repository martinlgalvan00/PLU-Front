import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

const ATHLETE_ID = '11111111-1111-4111-8111-111111111111'
const TICKET_ID = 'b2222222-2222-4222-8222-222222222222'
const OTHER_ID = 'c3333333-3333-4333-8333-333333333333'

// Par de claves efímero generado en el test: no es una credencial real.
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const WALLET_ENV = {
  GOOGLE_WALLET_ISSUER_ID: '3388000000012345',
  GOOGLE_WALLET_SERVICE_ACCOUNT: JSON.stringify({
    client_email: 'wallet@plu.iam.gserviceaccount.com',
    private_key: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
  }),
}

function athleteSupabase() {
  const athlete = { id: ATHLETE_ID, email: 'camila@example.com', document_id: '30111222', email_verified_at: null }
  return {
    from(table) {
      if (table === 'athlete_sessions') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: 'session-1',
                  athlete_id: ATHLETE_ID,
                  expires_at: '2099-01-01T00:00:00.000Z',
                  revoked_at: null,
                  last_seen_at: new Date().toISOString(),
                },
                error: null,
              }),
            }),
          }),
          update: () => ({ eq: async () => ({ data: null, error: null }) }),
        }
      }
      if (table === 'athletes') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: athlete, error: null }) }) }) }
      }
      throw new Error(`Tabla inesperada: ${table}`)
    },
  }
}

const event = { title: 'Pitbull Classic 2026', slug: 'pitbull-classic-2026', starts_at: null, venue: 'Maximal' }
const paidTicket = (id) => ({
  id,
  order_id: 'order-1',
  qr_token: `qr-${id}`,
  gate_code: 'R8T-2WX',
  ticket_code: 'TCK-1',
  attendee_name: 'Camila',
  attendee_dni: '30111222',
  status: 'pagada',
})

function app(env, listTicketsForAccount) {
  return createApp({
    prisma: null,
    supabaseAdmin: athleteSupabase(),
    ticketRepository: { listTicketsForAccount },
    platformSettingsRepository: { get: async () => ({}) },
    env: { ...process.env, NODE_ENV: 'test', ...env },
  })
}

const cookie = { Cookie: 'plu_athlete_session=wallet-athlete' }

async function withServer(instance, run) {
  const server = listen(instance)
  try {
    await run(server.url)
  } finally {
    await server.close()
  }
}

describe('Google Wallet', () => {
  it('sin emisor configurado no se ofrece ni se firma nada', async () => {
    const list = vi.fn()
    const off = { GOOGLE_WALLET_ISSUER_ID: '', GOOGLE_WALLET_SERVICE_ACCOUNT: '' }
    await withServer(app(off, list), async (url) => {
      expect(await (await fetch(`${url}/api/tickets/wallet/config`)).json()).toEqual({ google: false })
      const response = await fetch(`${url}/api/tickets/mine/${TICKET_ID}/wallet/google`, { headers: cookie })
      expect(response.status).toBe(404)
      expect(list).not.toHaveBeenCalled()
    })
  })

  it('sin sesión no hay pase', async () => {
    await withServer(app(WALLET_ENV, vi.fn()), async (url) => {
      expect(await (await fetch(`${url}/api/tickets/wallet/config`)).json()).toEqual({ google: true })
      const response = await fetch(`${url}/api/tickets/mine/${TICKET_ID}/wallet/google`)
      expect(response.status).toBe(401)
    })
  })

  it('el comprador con la orden acreditada recibe la URL firmada, sin DNI', async () => {
    const list = vi.fn(async () => ({
      buyerOrders: [
        { order: { id: 'order-1', status: 'aprobado', reference: 'R', event }, tickets: [paidTicket(TICKET_ID)] },
      ],
    }))
    await withServer(app(WALLET_ENV, list), async (url) => {
      const response = await fetch(`${url}/api/tickets/mine/${TICKET_ID}/wallet/google`, { headers: cookie })
      expect(response.status).toBe(200)
      const { url: saveUrl } = await response.json()
      expect(saveUrl.startsWith('https://pay.google.com/gp/v/save/')).toBe(true)
      const claims = JSON.parse(Buffer.from(saveUrl.split('/').pop().split('.')[1], 'base64url').toString('utf8'))
      const barcode = claims.payload.eventTicketObjects[0].barcode
      expect(barcode.value).toContain(`credencial=qr-${TICKET_ID}`)
      expect(barcode.value).toContain('tipo=ticket')
      expect(JSON.stringify(claims)).not.toContain('30111222')
    })
  })

  it('una orden impaga, la entrada del asistente (QR bloqueado) o una ajena no se llevan pase', async () => {
    const list = vi.fn(async () => ({
      buyerOrders: [
        { order: { id: 'order-1', status: 'pendiente', reference: 'R', event }, tickets: [paidTicket(TICKET_ID)] },
      ],
      attendeeTickets: [
        { order: { id: 'order-2', status: 'aprobado', reference: 'S', event }, ticket: paidTicket(OTHER_ID) },
      ],
    }))
    await withServer(app(WALLET_ENV, list), async (url) => {
      for (const id of [TICKET_ID, OTHER_ID, 'd4444444-4444-4444-8444-444444444444']) {
        const response = await fetch(`${url}/api/tickets/mine/${id}/wallet/google`, { headers: cookie })
        expect(response.status).toBe(404)
      }
      const bad = await fetch(`${url}/api/tickets/mine/no-es-uuid/wallet/google`, { headers: cookie })
      expect(bad.status).toBe(400)
    })
  })
})
