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
 * El camino de quien paga por transferencia, en las rutas: pedir dónde subir
 * el comprobante, registrarlo, y que Administración lo rechace con motivo (el
 * comprador recibe el mail para reintentar). Hasta acá estas tres rutas no
 * tenían ningún test propio.
 */

const ORDER_ID = '22222222-2222-4222-8222-222222222222'
const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const TOKEN = 'a'.repeat(43)

const publicHeaders = {
  'Content-Type': 'application/json',
  Origin: 'http://localhost:5173',
  'X-PLU-Request': 'browser',
}

async function withPublicApp(run, ticketRepository) {
  const app = createApp({
    supabaseAdmin: {},
    ticketRepository,
    platformSettingsRepository: { get: async () => ({}) },
    env: { ...process.env, NODE_ENV: 'test' },
  })
  const server = listen(app)
  try {
    const post = (path, body) =>
      fetch(`${server.url}/api/tickets/orders/${path}`, {
        method: 'POST',
        headers: publicHeaders,
        body: JSON.stringify(body),
      })
    await run(post)
  } finally {
    await server.close()
  }
}

describe('comprobante de transferencia (público)', () => {
  const upload = (overrides = {}) => ({
    accessToken: TOKEN,
    fileName: 'comprobante.pdf',
    contentType: 'application/pdf',
    size: 300_000,
    ...overrides,
  })

  it('pide la URL de subida con el token de la orden', async () => {
    const createProofUpload = vi.fn(async () => ({ path: `orders/${ORDER_ID}/c.pdf`, signedUrl: 'https://s/x' }))
    await withPublicApp(async (post) => {
      const response = await post(`${ORDER_ID}/proof-upload`, upload())
      expect(response.status).toBe(200)
      expect(createProofUpload).toHaveBeenCalledWith(ORDER_ID, TOKEN, 'comprobante.pdf')
    }, { createProofUpload })
  })

  it.each([
    ['un archivo de más de 2 MB', { size: 2 * 1024 * 1024 + 1 }],
    ['un tipo que no es imagen ni PDF', { contentType: 'text/html', fileName: 'x.html' }],
    ['un token corto', { accessToken: 'corto' }],
  ])('rechaza %s sin pedir la subida', async (_label, overrides) => {
    const createProofUpload = vi.fn()
    await withPublicApp(async (post) => {
      const response = await post(`${ORDER_ID}/proof-upload`, upload(overrides))
      expect(response.status).toBe(400)
      expect(createProofUpload).not.toHaveBeenCalled()
    }, { createProofUpload })
  })

  it('una orden con id inválido da 400', async () => {
    const createProofUpload = vi.fn()
    await withPublicApp(async (post) => {
      const response = await post('no-es-uuid/proof-upload', upload())
      expect(response.status).toBe(400)
      expect(createProofUpload).not.toHaveBeenCalled()
    }, { createProofUpload })
  })

  it('registra el comprobante subido', async () => {
    const registerProof = vi.fn(async () => ({ order: { id: ORDER_ID, status: 'pendiente' } }))
    await withPublicApp(async (post) => {
      const response = await post(`${ORDER_ID}/proof`, { accessToken: TOKEN, proofPath: `orders/${ORDER_ID}/c.pdf` })
      expect(response.status).toBe(200)
      expect(registerProof).toHaveBeenCalledWith(ORDER_ID, TOKEN, `orders/${ORDER_ID}/c.pdf`)
    }, { registerProof })
  })

  it('después de registrar la foto lee la compra para avisar a Seguridad', async () => {
    const registerProof = vi.fn(async () => ({ order: { id: ORDER_ID, status: 'pendiente' } }))
    const findOrderForProofAlert = vi.fn(async () => ({ id: ORDER_ID, status: 'aprobado' }))
    await withPublicApp(async (post) => {
      const response = await post(`${ORDER_ID}/proof`, { accessToken: TOKEN, proofPath: `orders/${ORDER_ID}/c.pdf` })
      expect(response.status).toBe(200)
      expect(findOrderForProofAlert).toHaveBeenCalledWith(ORDER_ID)
    }, { registerProof, findOrderForProofAlert })
  })

  it('si el aviso a Seguridad falla, el comprador igual ve su foto registrada', async () => {
    const registerProof = vi.fn(async () => ({ order: { id: ORDER_ID, status: 'pendiente' } }))
    const findOrderForProofAlert = vi.fn(async () => {
      throw new Error('base caída')
    })
    await withPublicApp(async (post) => {
      const response = await post(`${ORDER_ID}/proof`, { accessToken: TOKEN, proofPath: `orders/${ORDER_ID}/c.pdf` })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ order: { id: ORDER_ID, status: 'pendiente' } })
    }, { registerProof, findOrderForProofAlert })
  })

  it('no acepta una ruta que se sale de la carpeta (../)', async () => {
    const registerProof = vi.fn()
    await withPublicApp(async (post) => {
      const response = await post(`${ORDER_ID}/proof`, { accessToken: TOKEN, proofPath: '../../secretos/x.pdf' })
      expect(response.status).toBe(400)
      expect(registerProof).not.toHaveBeenCalled()
    }, { registerProof })
  })
})

describe('rechazar una transferencia (Administración)', () => {
  async function withStaffApp(run, { reject, role = 'admin_maximal' } = {}) {
    const staff = await buildStaffUser({ role, email: 'finanzas@plu.test' })
    const send = vi.fn().mockResolvedValue({ messageId: 'brevo-1' })
    const app = createApp({
      prisma: createPrismaDouble([staff]),
      supabaseAdmin: null,
      ticketRepository: { reject },
      athleteRepository: {
        findEventSummary: async () => ({ id: EVENT_ID, slug: 'pitbull-classic-2026', title: 'Pitbull Classic 2026' }),
      },
      platformSettingsRepository: { get: async () => ({}) },
      brevo: { send, configured: true },
      env: { ...process.env, NODE_ENV: 'test', VITE_APP_URL: 'https://plu.test' },
    })
    const server = listen(app)
    try {
      const { cookie } = await loginStaff(server.url, { email: 'finanzas@plu.test' })
      const post = (body, orderId = ORDER_ID) =>
        fetch(`${server.url}/api/tickets/orders/${orderId}/reject`, {
          method: 'POST',
          headers: authHeaders(cookie),
          body: JSON.stringify(body),
        })
      await run({ post, send })
    } finally {
      await server.close()
    }
  }

  const rejected = {
    order: {
      id: ORDER_ID,
      event_id: EVENT_ID,
      status: 'rechazado',
      buyer_email: 'compra@example.com',
      buyer_name: 'Camila Rearte',
      amount: 15000,
      updated_at: '2026-12-11T20:00:00.000Z',
    },
  }

  it('rechaza con motivo y le manda al comprador el mail para reintentar', async () => {
    const reject = vi.fn(async () => rejected)
    await withStaffApp(async ({ post, send }) => {
      const response = await post({ reason: 'El comprobante no corresponde al monto.' })
      expect(response.status).toBe(200)
      expect(reject).toHaveBeenCalledWith(ORDER_ID, 'El comprobante no corresponde al monto.', expect.anything())
      await vi.waitFor(() => expect(send).toHaveBeenCalled())
      const [message] = send.mock.calls[0]
      expect(JSON.stringify(message)).toContain('compra@example.com')
    }, { reject })
  })

  it('sin motivo (menos de 3 letras) da 400 y no rechaza', async () => {
    const reject = vi.fn()
    await withStaffApp(async ({ post }) => {
      const response = await post({ reason: 'no' })
      expect(response.status).toBe(400)
      expect(reject).not.toHaveBeenCalled()
    }, { reject })
  })

  it('una orden con id inválido da 400', async () => {
    const reject = vi.fn()
    await withStaffApp(async ({ post }) => {
      const response = await post({ reason: 'Comprobante ilegible.' }, 'no-es-uuid')
      expect(response.status).toBe(400)
      expect(reject).not.toHaveBeenCalled()
    }, { reject })
  })
})
