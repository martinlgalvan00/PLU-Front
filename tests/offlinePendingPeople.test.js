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

const TOKEN = '6a1f8c2e-7b3d-4e5f-9a0b-1c2d3e4f5a6b'

beforeEach(async () => {
  memory.clear()
  await db.purgeDoorAllowlists()
})

describe('quiénes esperan sincronizar en el puesto', () => {
  it('nombra a cada persona encolada con los últimos cuatro del documento', async () => {
    await db.downloadAllowlist('pitbull', {
      tickets: [
        {
          ticketId: 't1',
          qrToken: TOKEN,
          ticketCode: 'TCK-AAA111',
          attendeeName: 'Ana Pérez',
          attendeeDocumentLast4: '4321',
          ticketTypeName: 'Público general',
          status: 'emitida',
        },
      ],
      registrations: [
        {
          registrationId: 'r1',
          athleteName: 'Bruno Díaz',
          documentLast4: '9876',
          category: 'Open',
          division: '93 kg',
          status: 'confirmada',
        },
      ],
    })

    await db.enqueueCheckin({ eventSlug: 'pitbull', kind: 'ticket', qrToken: TOKEN, gate: 'Puerta 1', label: 'TCK-AAA111' })
    await db.enqueueCheckin({ eventSlug: 'pitbull', kind: 'registration', registrationId: 'r1', gate: 'Puerta 1' })

    const people = await db.listPendingPeople('pitbull')
    expect(people).toHaveLength(2)
    const ticket = people.find((person) => person.kind === 'ticket')
    const athlete = people.find((person) => person.kind === 'athlete')
    expect(ticket).toMatchObject({
      name: 'Ana Pérez',
      documentLast4: '4321',
      detail: 'Público general',
      gate: 'Puerta 1',
      status: 'pending',
    })
    expect(athlete).toMatchObject({ name: 'Bruno Díaz', documentLast4: '9876', detail: 'Open · 93 kg' })
  })

  it('sin la lista descargada queda el código: la persona no desaparece', async () => {
    await db.enqueueCheckin({
      eventSlug: 'pitbull',
      kind: 'ticket',
      qrToken: TOKEN,
      label: 'TCK-AAA111',
    })

    const [person] = await db.listPendingPeople('pitbull')
    expect(person).toMatchObject({ name: null, documentLast4: null, label: 'TCK-AAA111' })
  })

  it('lo que ya se sincronizó deja de figurar y no mezcla eventos', async () => {
    const entry = await db.enqueueCheckin({ eventSlug: 'pitbull', kind: 'registration', registrationId: 'r1' })
    await db.enqueueCheckin({ eventSlug: 'otro', kind: 'registration', registrationId: 'r2' })

    expect(await db.listPendingPeople('pitbull')).toHaveLength(1)
    await db.removePending(entry.localId)
    expect(await db.listPendingPeople('pitbull')).toEqual([])
  })
})
