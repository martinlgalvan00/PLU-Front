import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Dos pestañas del mismo puesto comparten IndexedDB pero no la memoria: cada
 * una tiene su propio módulo. Lo único que las coordina al vaciar la cola es
 * `navigator.locks`. Acá cada "pestaña" es una instancia fresca del módulo
 * sobre la misma cola.
 */
const pending = []

vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  addResolvedConflict: vi.fn(async () => {}),
  noteSyncJournal: vi.fn(),
  forgetLocalAdmission: vi.fn(async () => {}),
  purgeDoorAllowlists: vi.fn(async () => {}),
  downloadAllowlist: vi.fn(),
  listPending: vi.fn(async (eventSlug) => pending.filter((entry) => !eventSlug || entry.eventSlug === eventSlug)),
  removePending: vi.fn(async (localId) => {
    const index = pending.findIndex((item) => item.localId === localId)
    if (index >= 0) pending.splice(index, 1)
  }),
  updatePending: vi.fn(async (localId, patch) => {
    const item = pending.find((entry) => entry.localId === localId)
    if (item) Object.assign(item, patch)
  }),
}))

const checkInTicket = vi.fn()
vi.mock('../src/services/ticketApi.js', () => ({
  checkInTicket: (...args) => checkInTicket(...args),
  checkInTicketById: vi.fn(),
}))
vi.mock('../src/services/athleteApi.js', () => ({
  checkInRegistration: vi.fn(),
  getEventCheckinAllowlist: vi.fn(),
}))

/** Web Locks como en el navegador: un pedido por nombre a la vez, en orden. */
function createLockManager() {
  const tails = new Map()
  const requests = []
  return {
    requests,
    request(name, callback) {
      requests.push(name)
      const run = (tails.get(name) ?? Promise.resolve()).then(() => callback())
      tails.set(name, run.catch(() => {}))
      return run
    },
  }
}

async function openTab() {
  vi.resetModules()
  return (await import('../src/services/offlineCheckinSync.js')).syncPendingCheckins
}

function setLocks(locks) {
  Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: locks })
}

beforeEach(() => {
  pending.length = 0
  checkInTicket.mockReset()
  // El servidor tarda: da tiempo a que la otra pestaña lea la misma cola.
  checkInTicket.mockImplementation(
    () => new Promise((resolve) => setTimeout(() => resolve({ checkIn: { id: 'ci-1' } }), 20)),
  )
  pending.push(
    { localId: 'a', eventSlug: 'pitbull', kind: 'ticket', qrToken: 'qr-a', gate: 'Puerta 1' },
    { localId: 'b', eventSlug: 'pitbull', kind: 'ticket', qrToken: 'qr-b', gate: 'Puerta 1' },
  )
})

afterEach(() => {
  delete globalThis.navigator.locks
})

describe('la cola sin señal con dos pestañas del mismo puesto', () => {
  it('con candado entre pestañas, cada ingreso sale una sola vez', async () => {
    const locks = createLockManager()
    setLocks(locks)
    const tabA = await openTab()
    const tabB = await openTab()
    expect(tabA).not.toBe(tabB)

    const [fromA, fromB] = await Promise.all([tabA({ eventSlug: 'pitbull' }), tabB({ eventSlug: 'pitbull' })])

    expect(locks.requests).toEqual(['plu-checkin-sync:pitbull', 'plu-checkin-sync:pitbull'])
    expect(checkInTicket).toHaveBeenCalledTimes(2)
    expect(checkInTicket.mock.calls.map(([qr]) => qr).sort()).toEqual(['qr-a', 'qr-b'])
    // La segunda pestaña leyó la cola recién al tomar el candado: ya estaba vacía.
    expect(fromA.map((result) => result.outcome)).toEqual(['ok', 'ok'])
    expect(fromB).toEqual([])
    expect(pending).toEqual([])
  })

  it('el candado es por evento: otro evento no espera', async () => {
    const locks = createLockManager()
    setLocks(locks)
    pending.push({ localId: 'c', eventSlug: 'otro', kind: 'ticket', qrToken: 'qr-c', gate: 'Puerta 1' })
    const tabA = await openTab()
    const tabB = await openTab()

    await Promise.all([tabA({ eventSlug: 'pitbull' }), tabB({ eventSlug: 'otro' })])

    expect(locks.requests.sort()).toEqual(['plu-checkin-sync:otro', 'plu-checkin-sync:pitbull'])
    expect(checkInTicket).toHaveBeenCalledTimes(3)
    expect(pending).toEqual([])
  })

  it('sin Web Locks las dos pestañas mandan lo mismo: lo frena el servidor, no el teléfono', async () => {
    const tabA = await openTab()
    const tabB = await openTab()

    await Promise.all([tabA({ eventSlug: 'pitbull' }), tabB({ eventSlug: 'pitbull' })])

    // Es el caso que el candado evita. Acá el segundo envío lo resuelve el
    // unique de check_ins (PLU06 de la propia cuenta), no este módulo.
    expect(checkInTicket).toHaveBeenCalledTimes(4)
  })
})
