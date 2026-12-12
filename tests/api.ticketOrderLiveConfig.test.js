import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * La compra pública de entradas con la configuración real del Pitbull la
 * víspera (11/12): Mercado Pago apagado en la plataforma, transferencia y
 * efectivo abiertos, Wise cerrado por el plazo de 72 h, cuatro tipos sin
 * canales propios. Cada medio y cada caso de DNI tiene que terminar donde
 * corresponde ANTES de llegar a la base (el ensayo con ROLLBACK contra la base
 * real mostró que create_ticket_order_v3 sola acepta Mercado Pago: el corte
 * vive acá).
 */

const COACH_1 = '78974d5e-2fb3-4ff6-9dec-856a4bfdd73d'
const PUBLIC_1 = '125e7b87-8bac-485e-8b49-5764fd8a967d'

const LIVE_TOGGLES = {
  ticketEnabled: true,
  ticketManualEnabled: true,
  paymentChannels: {
    ticket: { mercado_pago: false, bank_transfer: true, cash_pitbull: true, wise_transfer: true },
  },
}

function appWithLiveConfig({ startsInHours = 15 } = {}) {
  const createOrder = vi.fn(async (input) => ({
    order: { id: 'ord-1', status: 'pendiente', amount: 0 },
    tickets: input.attendees.map((attendee, index) => ({ id: `t-${index}`, attendee_dni: attendee.dni })),
  }))
  const app = createApp({
    supabaseAdmin: {},
    ticketRepository: {
      createOrder,
      availability: async () => ({ days: [] }),
      findTicketTypePaymentChannels: async (ids) =>
        ids.map((id) => ({ id, name: 'Entrada', payment_channels: null })),
    },
    platformSettingsRepository: { get: async () => LIVE_TOGGLES },
    athleteRepository: {
      findEventPricing: async () => ({
        slug: 'pitbull-classic-2026',
        rules: { ticketsEnabled: true },
        starts_at: new Date(Date.now() + startsInHours * 3600_000).toISOString(),
        payment_channel_overrides: null,
      }),
    },
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PAID_CHECKOUT_ENABLED: 'true',
      TICKET_SALES_ENABLED: 'true',
    },
  })
  return { app, createOrder }
}

const headers = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

function person(ticketTypeId = PUBLIC_1, dni = '30111222') {
  return { fullName: 'Camila Rearte', dni, ticketTypeId }
}

async function buy(payment, attendees = [person()], options) {
  const { app, createOrder } = appWithLiveConfig(options)
  const server = listen(app)
  try {
    const response = await fetch(`${server.url}/api/tickets/orders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        eventSlug: 'pitbull-classic-2026',
        attendees,
        buyer: { name: 'Camila Rearte', email: 'camila@example.com' },
        ...payment,
      }),
    })
    return { status: response.status, body: await response.json(), createOrder }
  } finally {
    await server.close()
  }
}

const TRANSFER = { provider: 'manual', manualPaymentChannel: 'bank_transfer' }
const CASH = { provider: 'manual', manualPaymentChannel: 'cash_pitbull' }

describe('compra pública con la configuración real de la víspera', () => {
  it.each([
    ['transferencia', TRANSFER, 'bank_transfer'],
    ['efectivo en el lugar', CASH, 'cash_pitbull'],
  ])('%s: crea la orden con ese canal', async (_label, payment, channel) => {
    const { status, createOrder } = await buy(payment)
    expect(status).toBe(201)
    expect(createOrder).toHaveBeenCalledTimes(1)
    expect(createOrder.mock.calls[0][0].manualPaymentChannel).toBe(channel)
  })

  it('Mercado Pago apagado: 409 sin tocar la base', async () => {
    const { status, body, createOrder } = await buy({ provider: 'mercado_pago' })
    expect(status).toBe(409)
    expect(body.code).toBe('TICKET_MERCADO_PAGO_DISABLED')
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('Wise a menos de 72 h del inicio: 409 sin tocar la base', async () => {
    const { status, body, createOrder } = await buy({ provider: 'manual', manualPaymentChannel: 'wise_transfer' })
    expect(status).toBe(409)
    expect(body.code).toBe('TICKET_MANUAL_DEADLINE_PASSED')
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('el entrenador saca dos de 1 día con su DNI (una por día)', async () => {
    const { status, createOrder } = await buy(TRANSFER, [person(COACH_1, '27444555'), person(COACH_1, '27444555')])
    expect(status).toBe(201)
    expect(createOrder.mock.calls[0][0].attendees.map((attendee) => attendee.dni)).toEqual(['27444555', '27444555'])
  })

  it('una tercera con el mismo DNI: 400 sin tocar la base', async () => {
    const { status, createOrder } = await buy(TRANSFER, [person(), person(), person()])
    expect(status).toBe(400)
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('más de 10 entradas en una compra: 400 sin tocar la base', async () => {
    const eleven = Array.from({ length: 11 }, (_, index) => person(PUBLIC_1, String(30111300 + index)))
    const { status, createOrder } = await buy(CASH, eleven)
    expect(status).toBe(400)
    expect(createOrder).not.toHaveBeenCalled()
  })
})
