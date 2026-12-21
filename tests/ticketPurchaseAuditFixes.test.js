import { afterEach, describe, expect, it, vi } from 'vitest'
import { TICKET_BUYER_EMAIL_RE, validateTicketBuyer } from '../src/lib/validation.js'
import {
  MAX_PROOF_SOURCE_PDF_BYTES,
  proofSourceLimit,
} from '../src/lib/proofFileLimits.js'

/**
 * Auditoría de la venta de entradas (11/12): reglas del cliente alineadas con
 * el servidor y el comprobante controlado sobre lo que se sube.
 */
describe('mail del comprador: misma regla que el servidor', () => {
  it.each(['juan@gmail.com.', 'juan.@gmail.com', 'josé@gmail.com', 'juan@gmail..com', 'juan@gmail.c'])(
    'rechaza %s en el paso del comprador (antes llegaba «Invalid email address» al pagar)',
    (email) => {
      const result = validateTicketBuyer({ name: 'Juan Pérez', email })
      expect(result.success).toBe(false)
      expect(result.errors['buyer-email']).toBeTruthy()
    },
  )

  it.each(['juan@gmail.com', 'a.b+c@mail.co', 'x_y@sub.dom.com.ar', "o'brien@x.io"])('acepta %s', (email) => {
    expect(validateTicketBuyer({ name: 'Juan Pérez', email }).success).toBe(true)
  })

  it('decide igual que el zod de POST /api/tickets/orders', async () => {
    const { z } = await import('zod')
    const server = z.string().trim().email()
    const samples = [
      'juan@gmail.com.', 'juan.@gmail.com', 'josé@gmail.com', 'juan@gmail..com', 'juan@gmail.c',
      'juan@gmail.com', 'a.b+c@mail.co', 'x_y@sub.dom.com.ar', "o'brien@x.io", 'a-b@my-host.com',
      '-a@x.com', 'a@-x.com', '.a@x.com', 'a@x', 'a b@x.com', 'A@B.CO',
    ]
    for (const email of samples) {
      expect([email, TICKET_BUYER_EMAIL_RE.test(email)]).toEqual([email, server.safeParse(email).success])
    }
  })
})

describe('comprobante: el tope de 2 MB es sobre lo que se sube', () => {
  afterEach(() => {
    vi.doUnmock('../src/lib/compressImageFile.js')
    vi.doUnmock('../src/lib/supabaseClient.js')
    vi.resetModules()
  })

  it('una foto de cámara de 5 MB y un PDF de 3 MB se aceptan para comprimir antes de subir', () => {
    const photo = { type: 'image/jpeg', size: 5 * 1024 * 1024 }
    const pdf = { type: 'application/pdf', size: 3 * 1024 * 1024 }
    expect(photo.size).toBeLessThanOrEqual(proofSourceLimit(photo))
    expect(pdf.size).toBeLessThanOrEqual(proofSourceLimit(pdf))
    expect(proofSourceLimit(pdf)).toBe(MAX_PROOF_SOURCE_PDF_BYTES)
  })

  it('validateTicketPaymentProofFile deja pasar fotos y PDFs grandes para comprimir y corta > 100 MB', async () => {
    const { validateTicketPaymentProofFile } = await import('../src/services/ticketProofService.js')
    expect(validateTicketPaymentProofFile({ type: 'image/jpeg', size: 5 * 1024 * 1024 }).ok).toBe(true)
    expect(validateTicketPaymentProofFile({ type: 'application/pdf', size: 3 * 1024 * 1024 }).ok).toBe(true)
    expect(
      validateTicketPaymentProofFile({
        type: 'application/pdf',
        size: MAX_PROOF_SOURCE_PDF_BYTES + 1,
      }).error,
    ).toMatch(/100 MB/)
  })

  it('si la compresión no la achica a 2 MB, corta antes de pedir la subida', async () => {
    vi.resetModules()
    vi.doMock('../src/lib/compressImageFile.js', () => ({
      compressPaymentProofFile: async (file) => file,
    }))
    vi.doMock('../src/lib/supabaseClient.js', () => ({
      isSupabaseConfigured: true,
      getSupabaseClient: vi.fn(),
    }))
    const { uploadTicketPaymentProof } = await import('../src/services/ticketProofService.js')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await expect(
      uploadTicketPaymentProof('22222222-2222-4222-8222-222222222222', 'a'.repeat(43), {
        name: 'foto.jpg',
        type: 'image/jpeg',
        size: 4 * 1024 * 1024,
      }),
    ).rejects.toThrow(/2 MB/)
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})
