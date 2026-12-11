import { beforeEach, describe, expect, it, vi } from 'vitest'

// Puerta con señal que se corta: lo que entró en vivo no puede volver a pasar
// contra la lista local, y un ingreso que ya quedó en la cola no se le niega a
// la persona porque falló una escritura accesoria.

const memory = new Map()
const failKeys = new Set()
vi.mock('idb-keyval', () => ({
  createStore: () => 'store',
  get: async (key) => memory.get(key),
  set: async (key, value) => {
    if (failKeys.has(key)) throw new Error('quota')
    memory.set(key, value)
  },
  del: async (key) => {
    memory.delete(key)
  },
  keys: async () => [...memory.keys()],
}))

vi.mock('../src/lib/api.js', () => ({ apiRequest: vi.fn(), apiGetMeta: vi.fn() }))

const db = await import('../src/lib/offlineCheckinDb.js')
const { admittedOnThisPhone, rememberStationAdmission, scanStationOffline } = await import(
  '../src/services/securityStation.js'
)

const TOKEN = '6a1f8c2e-7b3d-4e5f-9a0b-1c2d3e4f5a6b'
const EVENT = 'pitbull'

async function seed() {
  await db.downloadAllowlist(EVENT, {
    tickets: [
      {
        ticketId: 't1',
        qrToken: TOKEN,
        ticketCode: 'TCK-AAA111',
        attendeeName: 'Ana Pérez',
        status: 'pagada',
        validFrom: '2020-01-01T03:00:00Z',
        validUntil: '2099-01-01T03:00:00Z',
        credentialScopes: [],
      },
    ],
    registrations: [
      { registrationId: 'r1', athleteName: 'Bruno Díaz', memberCode: 'PLU-0001', status: 'confirmada' },
    ],
  })
}

beforeEach(async () => {
  memory.clear()
  failKeys.clear()
  await db.purgeDoorAllowlists()
  await seed()
})

describe('ingreso confirmado en vivo en el puesto', () => {
  it('queda anotado: la misma captura sin señal sale "ya ingresó" y no va a la cola', async () => {
    expect(await rememberStationAdmission(EVENT, TOKEN)).toBe(true)

    const result = await scanStationOffline({ eventSlug: EVENT, code: TOKEN })
    expect(result.outcome).toBe('already_used')
    expect(await db.listPending(EVENT)).toEqual([])
  })

  it('sin lista guardada no hace nada ni falla', async () => {
    await db.purgeDoorAllowlists()
    expect(await rememberStationAdmission(EVENT, TOKEN)).toBe(false)
  })

  it('un código que la lista no conoce no marca a nadie', async () => {
    expect(await rememberStationAdmission(EVENT, 'otro-codigo')).toBe(false)
    const result = await scanStationOffline({ eventSlug: EVENT, code: TOKEN })
    expect(result.outcome).toBe('queued_offline')
  })

  it('lo que entró por DNI se marca por el id que devolvió el servidor', async () => {
    expect(await rememberStationAdmission(EVENT, 'DNI:30111222', { admitted: { ticketId: 't1' } })).toBe(true)

    // La captura del QR de esa entrada, sin señal, ya no pasa en este puesto.
    const result = await scanStationOffline({ eventSlug: EVENT, code: TOKEN })
    expect(result.outcome).toBe('already_used')
    expect(await db.listPending(EVENT)).toEqual([])
  })

  it('un atleta que entró por DNI también se marca', async () => {
    expect(await rememberStationAdmission(EVENT, 'DNI:30111222', { admitted: { registrationId: 'r1' } })).toBe(true)
  })

  it('un id que la lista no tiene no marca a nadie', async () => {
    expect(await rememberStationAdmission(EVENT, 'DNI:30111222', { admitted: { ticketId: 'otro' } })).toBe(false)
    expect(await rememberStationAdmission(EVENT, 'DNI:30111222', { admitted: { registrationId: 'otro' } })).toBe(false)
    const result = await scanStationOffline({ eventSlug: EVENT, code: TOKEN })
    expect(result.outcome).toBe('queued_offline')
  })
})

describe('encolado sin señal', () => {
  it('si la bitácora no se puede escribir, el ingreso igual queda en la cola y pasa', async () => {
    failKeys.add('syncJournal')
    const result = await scanStationOffline({ eventSlug: EVENT, code: TOKEN })
    expect(result.outcome).toBe('queued_offline')
    expect(await db.listPending(EVENT)).toHaveLength(1)

    // Y el reescaneo de la misma persona la reconoce como ya ingresada.
    const again = await scanStationOffline({ eventSlug: EVENT, code: TOKEN })
    expect(again.outcome).toBe('already_used')
  })

  it('si la cola misma no se puede escribir, no pasa', async () => {
    failKeys.add('pendingQueue')
    const result = await scanStationOffline({ eventSlug: EVENT, code: TOKEN })
    expect(result.outcome).toBe('storage_failed')
  })
})

describe('con señal y algo en la cola: ¿ya pasó por este teléfono?', () => {
  it('lo que pasó sin señal y sigue en la cola se reconoce antes de creerle al servidor', async () => {
    expect((await scanStationOffline({ eventSlug: EVENT, code: TOKEN })).outcome).toBe('queued_offline')
    const local = await admittedOnThisPhone({ eventSlug: EVENT, code: TOKEN })
    expect(local).toMatchObject({ outcome: 'already_used', byThisPhone: true })
    expect(await db.listPending(EVENT)).toHaveLength(1)
  })

  it('quien no pasó por este teléfono no se frena', async () => {
    expect(await admittedOnThisPhone({ eventSlug: EVENT, code: TOKEN })).toBeNull()
  })

  it('un ingreso que ya traía la lista del servidor no lo juzga el teléfono', async () => {
    await db.downloadAllowlist(EVENT, {
      tickets: [
        {
          ticketId: 't1',
          qrToken: TOKEN,
          ticketCode: 'TCK-AAA111',
          attendeeName: 'Ana Pérez',
          status: 'pagada',
          validFrom: '2020-01-01T03:00:00Z',
          validUntil: '2099-01-01T03:00:00Z',
          checkedInAt: '2026-12-12T13:00:00Z',
          credentialScopes: [],
        },
      ],
      registrations: [],
    })
    expect(await admittedOnThisPhone({ eventSlug: EVENT, code: TOKEN })).toBeNull()
  })
})
