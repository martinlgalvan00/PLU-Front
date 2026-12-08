import { beforeEach, describe, expect, it, vi } from 'vitest'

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

const db = await import('../src/lib/offlineCheckinDb.js')

beforeEach(() => memory.clear())

it('al entrar al escáner en vivo elimina el padrón anterior del evento del puesto', async () => {
  await db.downloadAllowlist('evento-a', { tickets: [{ qrToken: 'q1' }] })
  await db.downloadAllowlist('evento-b', { tickets: [{ qrToken: 'q2' }] })

  await db.purgeDoorAllowlists('evento-a')

  expect(await db.getAllowlist('evento-a')).toBeNull()
  expect(await db.getAllowlist('evento-b')).not.toBeNull()
})

describe('purgeOfflineCheckinData', () => {
  it('borra las listas descargadas (nombre y DNI) de todos los eventos; el log de conflictos queda sin el QR', async () => {
    await db.downloadAllowlist('evento-a', {
      tickets: [{ qrToken: 'q1', attendeeName: 'Ana', attendeeDni: '30111222' }],
    })
    await db.downloadAllowlist('evento-b', { registrations: [{ qrToken: 'q2' }] })
    await db.addResolvedConflict({ localId: 'x', qrToken: 'q1' })

    await db.purgeOfflineCheckinData()

    expect(await db.getAllowlist('evento-a')).toBeNull()
    expect(await db.getAllowlist('evento-b')).toBeNull()
    // H9: el log es de la cuenta que sincronizó y lo vuelve a ver al entrar
    // (tests/offlineCheckinOwner.test.js); en el teléfono no queda el QR.
    const conflicts = await db.listResolvedConflicts()
    expect(conflicts).toEqual([expect.objectContaining({ localId: 'x' })])
    expect(conflicts[0]).not.toHaveProperty('qrToken')
  })

  it('no toca la cola de ingresos pendientes: perderla perdería ingresos sin sincronizar', async () => {
    await db.downloadAllowlist('evento-a', { tickets: [{ qrToken: 'q1' }] })
    await db.enqueueCheckin({ eventSlug: 'evento-a', kind: 'ticket', qrToken: 'q1', gate: 'P1' })

    await db.purgeOfflineCheckinData()

    const pending = await db.listPending()
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ qrToken: 'q1', gate: 'P1' })
  })

  // La telemetría guarda el QR de cada escaneo: al salir no se queda en el
  // teléfono prestado.
  it('la cola de telemetría también se borra', async () => {
    await db.enqueueScanEvent({ clientId: 'c1', outcome: 'invalid', qrToken: 'q1' })
    await db.purgeOfflineCheckinData()
    expect(await db.listPendingScanEvents()).toHaveLength(0)
  })

  it('un intento de telemetría que vuelve a la cola no se duplica', async () => {
    await db.enqueueScanEvent({ clientId: 'c1', outcome: 'invalid' })
    await db.enqueueScanEvent({ clientId: 'c1', outcome: 'invalid' })
    expect(await db.listPendingScanEvents()).toHaveLength(1)
  })
})
