import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiPost = vi.fn(async () => ({ registration: {}, checkIn: { id: 'in-1' } }))
const apiGet = vi.fn(async () => ({ athlete: { id: 'a1' } }))
const apiRequest = vi.fn(async () => ({ athlete: { id: 'a1' } }))

vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  apiPost,
  apiGet,
  apiRequest,
}))

const { checkInRegistration, getStaffMembershipCredential, rotateMyCredential } = await import(
  '../src/services/athleteApi.js'
)

beforeEach(() => vi.clearAllMocks())

describe('pedidos de la puerta para inscripciones', () => {
  it('la cola offline manda la hora del escaneo para que el servidor juzgue la jornada', async () => {
    await checkInRegistration('reg-1', 'Puerta', {
      eventSlug: 'pitbull',
      offlineScannedAt: '2026-12-05T13:00:00.000Z',
      timeoutMs: 4000,
    })
    expect(apiPost).toHaveBeenCalledWith(
      '/api/tickets/registrations/reg-1/checkin',
      { gate: 'Puerta', eventSlug: 'pitbull', offlineScannedAt: '2026-12-05T13:00:00.000Z' },
      { timeoutMs: 4000 },
    )
  })

  it('un ingreso en vivo no manda offlineScannedAt', async () => {
    await checkInRegistration('reg-1', 'Puerta', { eventSlug: 'pitbull' })
    expect(apiPost).toHaveBeenCalledWith(
      '/api/tickets/registrations/reg-1/checkin',
      { gate: 'Puerta', eventSlug: 'pitbull' },
      {},
    )
  })

  it('la consulta de credencial aborta con el tope de la puerta', async () => {
    await getStaffMembershipCredential('tok', 'pitbull', { timeoutMs: 4000 })
    expect(apiRequest).toHaveBeenCalledWith('/api/tickets/credentials/tok?eventSlug=pitbull', {
      timeoutMs: 4000,
    })
    expect(apiGet).not.toHaveBeenCalled()
  })
})

describe('regenerar el QR', () => {
  it('avisa a esta pestaña para releer el snapshot y devuelve el token nuevo', async () => {
    apiPost.mockResolvedValueOnce({ credentialToken: 'nuevo' })
    const onRotated = vi.fn()
    window.addEventListener('plu:credential-rotated', onRotated)
    try {
      await expect(rotateMyCredential()).resolves.toBe('nuevo')
      expect(apiPost).toHaveBeenCalledWith('/api/athletes/me/credential/rotate', {})
      expect(onRotated).toHaveBeenCalledOnce()
    } finally {
      window.removeEventListener('plu:credential-rotated', onRotated)
    }
  })
})
