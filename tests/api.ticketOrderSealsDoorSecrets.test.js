import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * La orden pública recién creada no está paga. El QR y el código de puerta
 * salen por el pase, que respeta `ticket_reveal_lead_minutes`; el alta (y su
 * reintento idempotente, que devuelve la misma orden) no los entrega.
 */

const TYPE_ID = '33333333-3333-4333-8333-333333333333'

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

function appWith(created) {
  return createApp({
    supabaseAdmin: {},
    ticketRepository: {
      createOrder: vi.fn(async () => created),
      availability: async () => ({ days: [] }),
    },
    platformSettingsRepository: { get: async () => ({}) },
    athleteRepository: {
      findEventPricing: async () => ({
        slug: 'pitbull-classic-2026',
        rules: { ticketsEnabled: true },
      }),
    },
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PAID_CHECKOUT_ENABLED: 'true',
      TICKET_SALES_ENABLED: 'true',
    },
  })
}

describe('alta pública de una orden de entradas', () => {
  it.each([false, true])('no devuelve QR ni código de puerta (duplicate=%s)', async (duplicate) => {
    const server = listen(
      appWith({
        order: { id: 'ord-1', status: 'pendiente' },
        tickets: [
          {
            id: 'tkt-1',
            attendee_name: 'Camila Rearte',
            ticket_type_id: TYPE_ID,
            status: 'pendiente',
            qr_token: '6ba7b810-9dad-11d1-80b4-00c04fd430c8',
            gate_code: 'K4M-7QP',
          },
        ],
        duplicate,
      }),
    )
    try {
      const response = await fetch(`${server.url}/api/tickets/orders`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          eventSlug: 'pitbull-classic-2026',
          attendees: [{ fullName: 'Camila Rearte', dni: '30111222', ticketTypeId: TYPE_ID }],
          buyer: { name: 'Camila Rearte', email: 'camila@example.com' },
          provider: 'mercado_pago',
        }),
      })
      expect(response.status).toBe(201)
      const body = await response.json()
      expect(body.tickets).toHaveLength(1)
      expect(body.tickets[0]).toMatchObject({ id: 'tkt-1', attendee_name: 'Camila Rearte' })
      expect(body.tickets[0]).not.toHaveProperty('qr_token')
      expect(body.tickets[0]).not.toHaveProperty('gate_code')
      expect(JSON.stringify(body)).not.toContain('K4M-7QP')
    } finally {
      await server.close()
    }
  })
})
