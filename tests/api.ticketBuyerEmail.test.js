import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * 11/12: Martín compró con m.lucas78@gmail.com y su cuenta es hotmail. La
 * orden quedaba sin dueño y no aparecía en su Mis entradas. Finanzas corrige
 * el mail desde el panel: la compra pasa a la cuenta y, si ya está
 * acreditada, las entradas salen al mail nuevo.
 */
const ORDER_ID = '22222222-2222-4222-8222-222222222222'

function memoryMails() {
  const logs = new Map()
  return {
    async beginEmail(input) {
      if (logs.has(input.idempotencyKey)) return { created: false, emailLog: logs.get(input.idempotencyKey) }
      const emailLog = { id: input.idempotencyKey, status: 'sending', params: input.params }
      logs.set(input.idempotencyKey, emailLog)
      return { created: true, emailLog }
    },
    async completeEmail(id, patch) {
      const next = { ...logs.get(id), ...patch, id }
      logs.set(id, next)
      return next
    },
    async findSuppression() {
      return null
    },
  }
}

function found(status, email) {
  return {
    order: {
      id: ORDER_ID,
      event_id: '11111111-1111-4111-8111-111111111111',
      status,
      buyer_name: 'Martin Lucas',
      buyer_email: email,
      reference: 'TORD-febcf47c',
    },
    event: { title: 'Pitbull Classic', slug: 'pitbull-classic-2026', starts_at: '2026-12-12T12:00:00.000Z' },
    tickets: [
      {
        id: 't1',
        is_primary_credential: true,
        ticket_code: 'TCK-1356',
        qr_token: '11111111-1111-4111-8111-111111111111',
        gate_code: 'K4M-7QP',
        attendee_name: 'Monica Soria',
        credential_label: 'Espectador',
        status: 'pagada',
      },
    ],
  }
}

async function setup({ status }) {
  const send = vi.fn().mockResolvedValue({ messageId: 'brevo-1' })
  const changeBuyerEmail = vi.fn(async (_orderId, email) => ({
    order: { id: ORDER_ID, status, reference: 'TORD-febcf47c', buyer_email: email },
    linkedAccount: true,
    keptOwner: false,
    previousEmail: 'm.lucas78@gmail.com',
  }))
  const findOrderForConfirmation = vi.fn(async () => found(status, 'm.lucas78@hotmail.com'))
  const staff = await buildStaffUser({ email: 'finanzas@plu.test' })
  const app = createApp({
    prisma: createPrismaDouble([staff]),
    supabaseAdmin: null,
    ticketRepository: { changeBuyerEmail, findOrderForConfirmation },
    notificationRepository: memoryMails(),
    brevo: { send, configured: true },
    env: { ...process.env, NODE_ENV: 'test', VITE_APP_URL: 'https://plu.test' },
  })
  const server = listen(app)
  const { cookie } = await loginStaff(server.url, { email: 'finanzas@plu.test' })
  const post = (body) =>
    fetch(`${server.url}/api/tickets/orders/${ORDER_ID}/buyer-email`, {
      method: 'POST',
      headers: authHeaders(cookie),
      body: JSON.stringify(body),
    })
  return { server, post, send, changeBuyerEmail }
}

describe('corregir el mail del comprador', () => {
  it('orden pendiente: corrige, la pasa a la cuenta y no manda nada todavía', async () => {
    const { server, post, send, changeBuyerEmail } = await setup({ status: 'pendiente' })
    try {
      const response = await post({ email: '  M.Lucas78@Hotmail.com ' })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        email: 'm.lucas78@hotmail.com',
        linkedAccount: true,
        keptOwner: false,
        mail: null,
      })
      // Normalizado antes de llegar a la base, y con quién lo hizo.
      expect(changeBuyerEmail).toHaveBeenCalledWith(
        ORDER_ID,
        'm.lucas78@hotmail.com',
        expect.stringContaining('finanzas@plu.test'),
      )
      expect(send).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('orden acreditada: reenvía las entradas al mail nuevo en el mismo paso', async () => {
    const { server, post, send } = await setup({ status: 'aprobado' })
    try {
      const response = await post({ email: 'm.lucas78@hotmail.com' })
      expect(response.status).toBe(200)
      expect((await response.json()).mail).toBe('sent')
      expect(send).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(send.mock.calls[0][0])).toContain('m.lucas78@hotmail.com')
    } finally {
      await server.close()
    }
  })

  it('un mail inválido no llega a la base', async () => {
    const { server, post, changeBuyerEmail } = await setup({ status: 'pendiente' })
    try {
      const response = await post({ email: 'm.lucas78@hotmail' })
      expect(response.status).toBe(400)
      expect(changeBuyerEmail).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('sin sesión de staff no se puede', async () => {
    const { server, changeBuyerEmail } = await setup({ status: 'pendiente' })
    try {
      const response = await fetch(`${server.url}/api/tickets/orders/${ORDER_ID}/buyer-email`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ email: 'm.lucas78@hotmail.com' }),
      })
      expect([401, 403]).toContain(response.status)
      expect(changeBuyerEmail).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })
})
