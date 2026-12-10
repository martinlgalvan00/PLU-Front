import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/lib/api.js'

/**
 * H9 (docs/ACCREDITATION_PHASE04_AUDIT.md): la cola offline tiene dueño. El
 * motor del servidor es idempotente por (clave, actor): un ingreso que la
 * cuenta A dejó en el teléfono no puede salir con la sesión de la cuenta B
 * (otro actor, clave nueva para el servidor). Y cerrar sesión no borra el
 * log de conflictos de la cuenta: queda con su dueño, sin tokens.
 */

const memory = new Map()
vi.mock('idb-keyval', () => ({
  createStore: () => 'store',
  get: async (key) => memory.get(key),
  set: async (key, value) => {
    memory.set(key, value)
  },
  del: async (key) => {
    memory.delete(key)
  },
  keys: async () => [...memory.keys()],
}))

const checkInTicket = vi.fn()
const checkInTicketById = vi.fn()
const checkInRegistration = vi.fn()
vi.mock('../src/services/ticketApi.js', () => ({
  checkInTicket: (...args) => checkInTicket(...args),
  checkInTicketById: (...args) => checkInTicketById(...args),
}))
vi.mock('../src/services/athleteApi.js', () => ({
  checkInRegistration: (...args) => checkInRegistration(...args),
  getEventCheckinAllowlist: vi.fn(),
}))

const db = await import('../src/lib/offlineCheckinDb.js')
const { syncPendingCheckins } = await import('../src/services/offlineCheckinSync.js')
const { setOfflineCheckinOwner } = await import('../src/lib/offlineCheckinOwner.js')

const SLUG = 'pitbull'
const ACCOUNT_A = 'user-a'
const ACCOUNT_B = 'user-b'

/** Lo que hace `logout()` de useAppData: borra lo personal y suelta la sesión. */
async function logout() {
  await db.purgeOfflineCheckinData()
  setOfflineCheckinOwner(null)
}

beforeEach(() => {
  memory.clear()
  setOfflineCheckinOwner(null)
  checkInTicket.mockReset()
  checkInTicketById.mockReset()
  checkInRegistration.mockReset()
})

afterEach(() => setOfflineCheckinOwner(null))

describe('H9: la cola offline tiene dueño', () => {
  it('el ingreso encolado sabe qué cuenta lo registró y de qué evento es', async () => {
    setOfflineCheckinOwner(ACCOUNT_A)
    const entry = await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-1', gate: 'P1' })
    expect(entry).toMatchObject({ ownerId: ACCOUNT_A, eventSlug: SLUG })
  })

  it('regresión: cuenta A encola, cierra sesión, entra B → no se reenvía bajo B', async () => {
    setOfflineCheckinOwner(ACCOUNT_A)
    const entry = await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-1', gate: 'P1' })
    await logout()

    setOfflineCheckinOwner(ACCOUNT_B)
    checkInTicket.mockResolvedValue({ checkIn: { id: 'ci-1' } })
    const results = await syncPendingCheckins({ eventSlug: SLUG })

    expect(checkInTicket).not.toHaveBeenCalled()
    expect(results).toEqual([])
    // B no lo ve como propio (ni lo cuenta en su chip) pero sabe que hay uno de otra cuenta.
    expect(await db.listPending(SLUG)).toEqual([])
    expect(await db.listPendingPeople(SLUG)).toEqual([])
    expect(await db.countHeldCheckins(SLUG)).toBe(1)

    // Vuelve A: sale con su sesión y con la misma clave de siempre.
    await logout()
    setOfflineCheckinOwner(ACCOUNT_A)
    expect(await db.countHeldCheckins(SLUG)).toBe(0)
    await syncPendingCheckins({ eventSlug: SLUG })
    expect(checkInTicket).toHaveBeenCalledTimes(1)
    expect(checkInTicket).toHaveBeenCalledWith(
      'qr-1',
      'P1',
      expect.objectContaining({ eventSlug: SLUG, idempotencyKey: entry.localId }),
    )
    expect(await db.listPending(SLUG)).toEqual([])
  })

  it('el transporte del puesto de Seguridad tampoco manda lo de otra cuenta', async () => {
    setOfflineCheckinOwner(ACCOUNT_A)
    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'registration', registrationId: 'r1', gate: 'P1' })
    await logout()
    setOfflineCheckinOwner(ACCOUNT_B)

    const api = { ticket: vi.fn(), registration: vi.fn(async () => ({ checkIn: { id: 'ci-1' } })) }
    await syncPendingCheckins({ eventSlug: SLUG, api, skipForced: true })

    expect(api.registration).not.toHaveBeenCalled()
    expect(await db.countHeldCheckins(SLUG)).toBe(1)
  })

  it('lo retenido de A sigue bloqueando el QR en este teléfono aunque esté B', async () => {
    setOfflineCheckinOwner(ACCOUNT_A)
    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-1' })
    await logout()
    setOfflineCheckinOwner(ACCOUNT_B)

    expect(await db.findLocalAdmission(SLUG, { kind: 'ticket', qrToken: 'qr-1' })).toBe(true)
    const again = await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-1' })
    expect(again.duplicate).toBe(true)
  })

  it('una excepción que suma B sobre un ingreso de A es un pedido nuevo de B (H10: clave nueva)', async () => {
    setOfflineCheckinOwner(ACCOUNT_A)
    const first = await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-1' })
    await logout()
    setOfflineCheckinOwner(ACCOUNT_B)

    const forced = await db.enqueueCheckin({
      eventSlug: SLUG,
      kind: 'ticket',
      qrToken: 'qr-1',
      force: 'validity',
      reason: 'Autorizó la organización',
    })

    expect(forced.localId).not.toBe(first.localId)
    expect(forced.ownerId).toBe(ACCOUNT_B)
    expect(await db.listPending(SLUG)).toHaveLength(1)
  })
})

describe('H9: cerrar sesión no borra el log de conflictos de la cuenta', () => {
  async function conflictFor(account, qrToken) {
    setOfflineCheckinOwner(account)
    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken, gate: 'P1', label: `TCK-${qrToken}` })
    checkInTicket.mockRejectedValueOnce(new ApiError('x', { status: 409, body: { code: 'PLU06' } }))
    const [result] = await syncPendingCheckins({ eventSlug: SLUG })
    expect(result.outcome).toBe('conflict')
  }

  it('regresión: el conflicto de A sobrevive al logout y vuelve a verlo A (no B)', async () => {
    await conflictFor(ACCOUNT_A, 'qr-1')
    expect(await db.listResolvedConflicts(SLUG)).toHaveLength(1)

    await logout()
    setOfflineCheckinOwner(ACCOUNT_B)
    expect(await db.listResolvedConflicts(SLUG)).toEqual([])

    await logout()
    setOfflineCheckinOwner(ACCOUNT_A)
    const conflicts = await db.listResolvedConflicts(SLUG)
    expect(conflicts).toEqual([
      expect.objectContaining({ ownerId: ACCOUNT_A, eventSlug: SLUG, label: 'TCK-qr-1', reason: 'PLU06', gate: 'P1' }),
    ])
  })

  it('el log que queda en el teléfono no guarda el QR ni la huella', async () => {
    await conflictFor(ACCOUNT_A, 'qr-1')
    await logout()
    setOfflineCheckinOwner(ACCOUNT_A)
    const [conflict] = await db.listResolvedConflicts(SLUG)
    expect(conflict).not.toHaveProperty('qrToken')
    expect(conflict).not.toHaveProperty('signedCredential')
    expect(conflict).not.toHaveProperty('ticketKey')
  })

  it('un conflicto viejo con token se limpia al cerrar sesión', async () => {
    memory.set('resolvedConflicts', [{ localId: 'viejo', eventSlug: SLUG, qrToken: 'qr-viejo', label: 'TCK-1' }])
    await logout()
    const [conflict] = await db.listResolvedConflicts()
    expect(conflict).toMatchObject({ localId: 'viejo', label: 'TCK-1' })
    expect(conflict).not.toHaveProperty('qrToken')
  })
})

describe('H9: ingresos viejos sin dueño (encolados antes del arreglo)', () => {
  const legacy = (localId, qrToken) => ({
    localId,
    eventSlug: SLUG,
    kind: 'ticket',
    qrToken,
    gate: 'P1',
    queuedAt: new Date().toISOString(),
    windowKey: 'once_total',
    attemptCount: 0,
    nextAttemptAt: null,
    status: 'pending',
  })

  it('los adopta la primera cuenta que sincroniza el evento, y desde ahí son suyos', async () => {
    memory.set('pendingQueue', [legacy('viejo-1', 'qr-a'), legacy('viejo-2', 'qr-b')])
    setOfflineCheckinOwner(ACCOUNT_B)
    // El primero sale; el segundo no tiene señal y queda en la cola.
    checkInTicket.mockResolvedValueOnce({ checkIn: { id: 'ci-1' } }).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await syncPendingCheckins({ eventSlug: SLUG, concurrency: 1 })

    expect(checkInTicket).toHaveBeenCalledTimes(2)
    const [left] = await db.listPending(SLUG)
    expect(left).toMatchObject({ localId: 'viejo-2', ownerId: ACCOUNT_B, ownerAdopted: true })

    // Otra cuenta ya no se los lleva: la adopción no se repite.
    await logout()
    setOfflineCheckinOwner('user-c')
    checkInTicket.mockClear()
    await syncPendingCheckins({ eventSlug: SLUG, now: Date.now() + 3_600_000 })
    expect(checkInTicket).not.toHaveBeenCalled()
    expect(await db.countHeldCheckins(SLUG)).toBe(1)
  })

  it('sin sesión conocida no se adoptan: siguen sin dueño', async () => {
    memory.set('pendingQueue', [legacy('viejo-1', 'qr-a')])
    checkInTicket.mockRejectedValue(new TypeError('Failed to fetch'))
    await syncPendingCheckins({ eventSlug: SLUG })
    const [left] = await db.listPending(SLUG)
    expect(left.ownerId ?? null).toBeNull()
  })

  it('los de otro evento no los adopta quien sincroniza este', async () => {
    memory.set('pendingQueue', [{ ...legacy('otro-1', 'qr-o'), eventSlug: 'otro' }])
    setOfflineCheckinOwner(ACCOUNT_B)
    await syncPendingCheckins({ eventSlug: SLUG })
    const [left] = await db.listPending('otro')
    expect(left.ownerId ?? null).toBeNull()
  })
})
