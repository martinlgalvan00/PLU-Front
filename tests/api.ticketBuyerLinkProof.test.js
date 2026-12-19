import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../server/app.js'
import { signTicketOpenKey } from '../server/modules/ticketing/ticketOpenLink.js'
import { listen } from './integration/helpers/supabaseTestClient.js'

/**
 * Comprobante desde el link del mail (`?ref=&k=`): la firma del link hace de
 * credencial en lugar del token del checkout, que sólo vive en la pestaña de
 * la compra. Sólo una transferencia abierta y sin foto; el id de la orden no
 * sale del servidor.
 */

const ORDER_ID = 'a3333333-3333-4333-8333-333333333333'
const REFERENCE = 'TORD-link123'

function pendingTransfer(overrides = {}) {
  return {
    id: ORDER_ID,
    status: 'pendiente',
    reference: REFERENCE,
    buyer_email: 'comprador@example.com',
    amount: 17000,
    currency: 'ARS',
    manual_payment_channel: 'bank_transfer',
    payment_proof_uploaded_at: null,
    event: { title: 'Torneo de prueba', slug: 'torneo-prueba', starts_at: '2026-12-12T12:00:00.000Z' },
    ...overrides,
  }
}

function repository(order = pendingTransfer()) {
  return {
    findOrderByReference: vi.fn().mockResolvedValue(order ? { order, tickets: [] } : null),
    createStaffProofUpload: vi
      .fn()
      .mockImplementation(async (orderId, fileName) => ({ path: `${orderId}/1-${fileName}`, token: 'tok' })),
    registerStaffProof: vi.fn().mockResolvedValue({ ok: true }),
  }
}

async function post(repo, path, body) {
  const server = listen(
    createApp({
      supabaseAdmin: null,
      ticketRepository: repo,
      env: { ...process.env, NODE_ENV: 'test' },
    }),
  )
  try {
    const response = await fetch(`${server.url}/api/tickets/buyer-link/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
        'X-PLU-Request': 'browser',
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, body: await response.json().catch(() => null) }
  } finally {
    await server.close()
  }
}

const upload = { fileName: 'comprobante.jpg', contentType: 'image/jpeg', size: 120_000 }

describe('POST /api/tickets/buyer-link/proof-upload', () => {
  it('con el link firmado prepara la subida en la carpeta de la orden', async () => {
    const repo = repository()
    const { status, body } = await post(repo, 'proof-upload', {
      reference: REFERENCE,
      openKey: signTicketOpenKey(REFERENCE),
      ...upload,
    })
    expect(status).toBe(200)
    expect(repo.createStaffProofUpload).toHaveBeenCalledWith(ORDER_ID, 'comprobante.jpg')
    expect(body.proofUpload.path.startsWith(`${ORDER_ID}/`)).toBe(true)
  })

  it('una firma que no es la de esa referencia no encuentra la compra', async () => {
    const repo = repository()
    const { status } = await post(repo, 'proof-upload', {
      reference: REFERENCE,
      openKey: signTicketOpenKey('TORD-otra-compra'),
      ...upload,
    })
    expect(status).toBe(404)
    expect(repo.createStaffProofUpload).not.toHaveBeenCalled()
  })

  it.each([
    ['efectivo en la sede', { manual_payment_channel: 'cash_pitbull' }],
    ['ya tiene comprobante', { payment_proof_uploaded_at: '2026-12-12T10:00:00.000Z' }],
    ['ya está aprobada', { status: 'aprobado' }],
    ['venció', { status: 'cancelado' }],
  ])('no acepta foto si la compra %s', async (_case, overrides) => {
    const repo = repository(pendingTransfer(overrides))
    const { status } = await post(repo, 'proof-upload', {
      reference: REFERENCE,
      openKey: signTicketOpenKey(REFERENCE),
      ...upload,
    })
    expect(status).toBe(409)
    expect(repo.createStaffProofUpload).not.toHaveBeenCalled()
  })
})

describe('POST /api/tickets/buyer-link/proof', () => {
  it('registra la foto y devuelve la compra sin el id de la orden', async () => {
    const repo = repository()
    const { status, body } = await post(repo, 'proof', {
      reference: REFERENCE,
      openKey: signTicketOpenKey(REFERENCE),
      proofPath: `${ORDER_ID}/1-comprobante.jpg`,
    })
    expect(status).toBe(200)
    expect(repo.registerStaffProof).toHaveBeenCalledWith(ORDER_ID, `${ORDER_ID}/1-comprobante.jpg`)
    expect(body.order.reference).toBe(REFERENCE)
    expect(JSON.stringify(body)).not.toContain(ORDER_ID)
  })

  it('no registra una ruta de la carpeta de otra orden', async () => {
    const repo = repository()
    const { status } = await post(repo, 'proof', {
      reference: REFERENCE,
      openKey: signTicketOpenKey(REFERENCE),
      proofPath: 'b4444444-4444-4444-8444-444444444444/1-ajeno.jpg',
    })
    expect(status).toBe(400)
    expect(repo.registerStaffProof).not.toHaveBeenCalled()
  })
})
