import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import {
  authHeaders,
  buildStaffUser,
  createPrismaDouble,
  loginStaff,
} from './integration/helpers/staffSession.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

const QR = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_EVENT_ID = '22222222-2222-4222-8222-222222222222'

describe('POST /api/tickets/checkin/preview', () => {
  it('resuelve código de puerta y token en una sola llamada, y el verify público no', async () => {
    const findQrTokenByGateCode = vi.fn(async (code) => (code === 'K4M-7QP' ? QR : null))
    const verify = vi.fn(async (qrToken) => ({
      ticket: { id: 't1', qr_token: qrToken, event_id: EVENT_ID, status: 'pagada', gate_code: 'K4M-7QP' },
      event: { id: EVENT_ID, slug: 'pitbull' },
      checkIn: null,
    }))
    const staff = await buildStaffUser({ email: 'puerta@plu.test' })
    const app = createApp({
      prisma: createPrismaDouble([staff]),
      supabaseAdmin: null,
      ticketRepository: { findQrTokenByGateCode, verify },
      env: { ...process.env, NODE_ENV: 'test' },
    })
    const server = listen(app)
    try {
      const { cookie } = await loginStaff(server.url, { email: 'puerta@plu.test' })
      const spoken = await fetch(`${server.url}/api/tickets/checkin/preview`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify({ code: 'k4m 7qp' }),
      })
      expect(spoken.status).toBe(200)
      const spokenBody = await spoken.json()
      expect(spokenBody.ticket.ticket.qr_token).toBe(QR)
      expect(findQrTokenByGateCode).toHaveBeenCalledTimes(1)
      expect(findQrTokenByGateCode).toHaveBeenCalledWith('K4M-7QP')
      expect(verify).toHaveBeenCalledTimes(1)

      const scanned = await fetch(`${server.url}/api/tickets/checkin/preview`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify({ code: QR }),
      })
      expect(scanned.status).toBe(200)
      expect(findQrTokenByGateCode).toHaveBeenCalledTimes(1)
      expect(verify).toHaveBeenCalledTimes(2)
      expect(verify).toHaveBeenLastCalledWith(QR)

      findQrTokenByGateCode.mockClear()
      const publicVerify = await fetch(`${server.url}/api/tickets/verify/K4M-7QP`)
      expect(publicVerify.status).toBe(200)
      expect(findQrTokenByGateCode).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  })

  it('el juego de QRs viaja a la puerta pero no a la verificación pública', async () => {
    const bundle = {
      size: 2,
      lockedDay: '2026-12-12',
      firstEntry: { label: 'Espectador', gate: 'Tribuna', at: '2026-12-12T18:02:00.000Z' },
      credentials: [
        { label: 'Espectador', current: false, lastEntryAt: '2026-12-12T18:02:00.000Z', lastEntryGate: 'Tribuna' },
        { label: 'ENTRENADOR', current: true, lastEntryAt: null, lastEntryGate: null },
      ],
    }
    const verify = vi.fn(async (qrToken) => ({
      ticket: {
        id: 't1',
        qr_token: qrToken,
        gate_code: 'K4M-7QP',
        attendee_name: 'Camila Rearte',
        event_id: EVENT_ID,
        status: 'pagada',
      },
      event: { id: EVENT_ID, slug: 'pitbull' },
      checkIn: null,
      bundle,
    }))
    const staff = await buildStaffUser({ email: 'puerta2@plu.test' })
    const app = createApp({
      prisma: createPrismaDouble([staff]),
      supabaseAdmin: null,
      ticketRepository: { findQrTokenByGateCode: vi.fn(async () => null), verify },
      env: { ...process.env, NODE_ENV: 'test' },
    })
    const server = listen(app)
    try {
      const { cookie } = await loginStaff(server.url, { email: 'puerta2@plu.test' })
      const door = await fetch(`${server.url}/api/tickets/checkin/preview`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify({ code: QR }),
      })
      expect(door.status).toBe(200)
      expect((await door.json()).ticket.bundle).toEqual(bundle)

      const publicVerify = await fetch(`${server.url}/api/tickets/verify/${QR}`)
      expect(publicVerify.status).toBe(200)
      const publicBody = await publicVerify.json()
      expect(publicBody.ticket.ticket.qr_token).toBe(QR)
      expect(publicBody.ticket.ticket.attendee_name).toBe('Camila Rearte')
      expect(publicBody.ticket.ticket).not.toHaveProperty('gate_code')
      expect(publicBody.ticket).not.toHaveProperty('bundle')
    } finally {
      await server.close()
    }
  })

  it('vincula el scan y ambos tipos de ingreso al evento abierto en un puesto global', async () => {
    const registrationId = '33333333-3333-4333-8333-333333333333'
    const verify = vi.fn(async () => ({
      ticket: { id: 't1', qr_token: QR, event_id: EVENT_ID, status: 'pagada' },
      event: { id: EVENT_ID, slug: 'pitbull' },
    }))
    const checkIn = vi.fn(async () => ({ checkIn: { id: 'ticket-in' } }))
    const checkInRegistration = vi.fn(async () => ({ checkIn: { id: 'registration-in' } }))
    const staff = await buildStaffUser({ email: 'puesto-global@plu.test' })
    const app = createApp({
      prisma: createPrismaDouble([staff]),
      supabaseAdmin: null,
      ticketRepository: {
        verify,
        checkIn,
        checkInRegistration,
        getRegistrationEventId: async () => EVENT_ID,
        resolveEventIdBySlug: async (slug) => slug === 'pitbull' ? EVENT_ID : OTHER_EVENT_ID,
      },
      env: { ...process.env, NODE_ENV: 'test' },
    })
    const server = listen(app)
    try {
      const { cookie } = await loginStaff(server.url, { email: staff.email })
      const post = (path, eventSlug) => fetch(`${server.url}/api/tickets/${path}`, {
        method: 'POST',
        headers: authHeaders(cookie),
        body: JSON.stringify({ code: QR, eventSlug }),
      })

      for (const path of ['checkin/preview', `checkin/${QR}`, `registrations/${registrationId}/checkin`]) {
        const response = await post(path, 'otro-torneo')
        expect(response.status).toBe(403)
        const body = await response.json()
        expect(body).toMatchObject({ code: 'event_scope' })
        expect(body).not.toHaveProperty('ticket')
      }
      expect(checkIn).not.toHaveBeenCalled()
      expect(checkInRegistration).not.toHaveBeenCalled()

      expect((await post('checkin/preview', 'pitbull')).status).toBe(200)
      expect((await post(`checkin/${QR}`, 'pitbull')).status).toBe(200)
      expect((await post(`registrations/${registrationId}/checkin`, 'pitbull')).status).toBe(200)
      expect(checkIn).toHaveBeenCalledTimes(1)
      expect(checkInRegistration).toHaveBeenCalledTimes(1)
    } finally {
      await server.close()
    }
  })
})
