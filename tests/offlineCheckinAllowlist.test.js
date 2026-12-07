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

const PERSON = '6a1f8c2e-7b3d-4e5f-9a0b-1c2d3e4f5a6b'

beforeEach(() => memory.clear())

describe('allowlist offline de inscripciones', () => {
  it('reconoce el QR del perfil (credentialToken) además de la credencial impresa', async () => {
    await db.downloadAllowlist('pitbull', {
      registrations: [
        {
          registrationId: 'r1',
          credentialToken: PERSON,
          qrToken: 'm-viejo',
          memberCode: 'PLU-0001',
        },
      ],
    })

    expect((await db.findInAllowlist('pitbull', PERSON))?.entry.registrationId).toBe('r1')
    expect((await db.findInAllowlist('pitbull', PERSON.toUpperCase()))?.entry.registrationId).toBe(
      'r1',
    )
    expect((await db.findInAllowlist('pitbull', 'm-viejo'))?.entry.registrationId).toBe('r1')
    expect((await db.findInAllowlist('pitbull', 'plu-0001'))?.entry.registrationId).toBe('r1')
  })

  it('encuentra la credencial por el código corto que se canta', async () => {
    await db.downloadAllowlist('pitbull-spoken', {
      registrations: [
        {
          registrationId: 'r-short',
          credentialToken: PERSON,
          memberCode: 'PLU-ARG-2026-00000865',
        },
      ],
    })

    expect((await db.findInAllowlist('pitbull-spoken', '26 865'))?.entry.registrationId).toBe('r-short')
    expect((await db.findInAllowlist('pitbull-spoken', '26865'))?.entry.registrationId).toBe('r-short')
    expect(
      (await db.findInAllowlist('pitbull-spoken', 'PLU-ARG-2026-00000865'))?.entry.registrationId,
    ).toBe('r-short')
  })

  it('el escaneo siguiente usa la foto en memoria y no vuelve a abrir la lista', async () => {
    await db.downloadAllowlist('pitbull', {
      tickets: [{ qrToken: 'qr-1', gateCode: 'K4M-7QP', ticketCode: 'TCK-1' }],
    })
    memory.delete('allowlist:pitbull')

    expect((await db.findInAllowlist('pitbull', 'K4M-7QP'))?.entry.qrToken).toBe('qr-1')
    expect((await db.findInAllowlist('pitbull', 'tck-1'))?.entry.qrToken).toBe('qr-1')
  })

  it('un ingreso sin conexión marca solo esa inscripción, aunque varias no tengan membresía', async () => {
    await db.downloadAllowlist('pitbull', {
      registrations: [
        { registrationId: 'r1', credentialToken: 'a', qrToken: null },
        { registrationId: 'r2', credentialToken: 'b', qrToken: null },
      ],
    })

    await db.enqueueCheckin({ eventSlug: 'pitbull', kind: 'registration', registrationId: 'r1' })

    const { registrations } = await db.getAllowlist('pitbull')
    expect(registrations.find((item) => item.registrationId === 'r1').checkedInLocally).toBe(true)
    expect(registrations.find((item) => item.registrationId === 'r2').checkedInLocally).toBe(false)
  })

  it('encuentra una entrada por código sin recorrer a mano y no encola dos veces el mismo QR', async () => {
    await db.downloadAllowlist('pitbull', {
      tickets: [
        { qrToken: 'qr-1', ticketCode: 'TCK-1', attendeeName: 'Ana' },
        { qrToken: 'qr-2', ticketCode: 'TCK-2', attendeeName: 'Luis' },
      ],
    })

    expect((await db.findInAllowlist('pitbull', 'tck-2'))?.entry.attendeeName).toBe('Luis')

    const first = await db.enqueueCheckin({
      eventSlug: 'pitbull',
      kind: 'ticket',
      qrToken: 'qr-1',
    })
    const second = await db.enqueueCheckin({
      eventSlug: 'pitbull',
      kind: 'ticket',
      qrToken: 'qr-1',
    })

    expect(second.localId).toBe(first.localId)
    expect(await db.listPending()).toHaveLength(1)
    expect((await db.findInAllowlist('pitbull', 'qr-1'))?.entry.checkedInLocally).toBe(true)
  })

  it('regresión: sumar una excepción a un ingreso encolado le da una clave nueva (otro pedido)', async () => {
    await db.downloadAllowlist('pitbull', { tickets: [{ qrToken: 'qr-1', ticketCode: 'TCK-1', attendeeName: 'Ana' }] })
    const first = await db.enqueueCheckin({ eventSlug: 'pitbull', kind: 'ticket', qrToken: 'qr-1' })
    const forced = await db.enqueueCheckin({
      eventSlug: 'pitbull',
      kind: 'ticket',
      qrToken: 'qr-1',
      force: 'validity',
      reason: 'Autorizado por coordinación',
    })

    expect(forced.localId).not.toBe(first.localId)
    expect(forced).toMatchObject({ force: 'validity' })
    const pending = await db.listPending()
    expect(pending).toHaveLength(1)
    expect(pending[0].localId).toBe(forced.localId)
  })

  it('el código dictado encuentra la misma entrada que el QR', async () => {
    await db.downloadAllowlist('pitbull-puerta', {
      tickets: [{ qrToken: 'qr-1', ticketCode: 'TCK-1', gateCode: 'K4M-7QP', attendeeName: 'Ana' }],
    })

    const byQr = await db.findInAllowlist('pitbull-puerta', 'qr-1')
    const bySpoken = await db.findInAllowlist('pitbull-puerta', 'k4m 7qp')
    const byCompact = await db.findInAllowlist('pitbull-puerta', 'k4m7qp')

    expect(bySpoken?.entry.qrToken).toBe(byQr?.entry.qrToken)
    expect(byCompact?.entry.attendeeName).toBe('Ana')
  })

  it('conserva los ingresos simultáneos y separa la bitácora por evento', async () => {
    const first = db.enqueueCheckin({ eventSlug: 'pitbull', kind: 'ticket', qrToken: 'qr-1' })
    await Promise.resolve()
    const second = db.enqueueCheckin({ eventSlug: 'otro', kind: 'ticket', qrToken: 'qr-2' })
    const [a, b] = await Promise.all([first, second])

    expect(await db.listPending()).toHaveLength(2)
    expect(await db.listDoorSyncStatus('pitbull')).toEqual([
      expect.objectContaining({ localId: a.localId, status: 'pending' }),
    ])
    await db.noteSyncJournal({ ...b, status: 'synced' })
    await db.removePending(b.localId)
    expect(await db.listDoorSyncStatus('otro')).toEqual([
      expect.objectContaining({ localId: b.localId, status: 'synced' }),
    ])
  })

  it('anota el QR en la bitácora y, al enviarlo, queda como registrado', async () => {
    const entry = await db.enqueueCheckin({
      eventSlug: 'pitbull',
      kind: 'ticket',
      qrToken: 'qr-1',
      label: 'TCK-1',
    })

    expect(await db.listDoorSyncStatus()).toEqual([
      expect.objectContaining({ localId: entry.localId, label: 'TCK-1', status: 'pending' }),
    ])

    await db.removePending(entry.localId)
    await db.noteSyncJournal({ ...entry, status: 'synced' })

    expect(await db.listDoorSyncStatus()).toEqual([
      expect.objectContaining({ localId: entry.localId, label: 'TCK-1', status: 'synced' }),
    ])
  })

  it('el ingreso de ayer no deja usada la credencial del competidor', async () => {
    await db.downloadAllowlist('pitbull-dias', {
      registrations: [
        {
          registrationId: 'r-dia',
          credentialToken: PERSON,
          checkedInAt: '2026-08-15T15:00:00.000Z',
          accessWindowKey: 'event_day:2026-08-15',
          status: 'confirmada',
        },
      ],
    })

    const found = await db.findInAllowlist('pitbull-dias', PERSON)
    expect(found?.entry.checkedInAt).toBeNull()
    expect(found?.entry.checkedInLocally).toBeFalsy()
  })

  it('marcar un ingreso no reescribe la lista entera', async () => {
    await db.downloadAllowlist('pitbull', {
      tickets: [{ qrToken: 'qr-1', ticketCode: 'TCK-1', attendeeName: 'Ana' }],
    })
    const stored = memory.get('allowlist:pitbull')

    await db.markCheckedInLocally('pitbull', { qrToken: 'qr-1' })

    expect(memory.get('allowlist:pitbull')).toBe(stored)
    expect(memory.get('local-admits:pitbull').tickets).toEqual([
      { key: 'qr-1', windowKey: 'once_total' },
    ])
    expect((await db.findInAllowlist('pitbull', 'qr-1'))?.entry.checkedInLocally).toBe(true)
  })

  it('dos ingresos encolados a la vez quedan los dos', async () => {
    await Promise.all([
      db.enqueueCheckin({ eventSlug: 'pitbull', kind: 'ticket', qrToken: 'qr-a', label: 'A' }),
      db.enqueueCheckin({ eventSlug: 'pitbull', kind: 'ticket', qrToken: 'qr-b', label: 'B' }),
    ])

    const pending = await db.listPending()
    expect(pending.map((item) => item.qrToken).sort()).toEqual(['qr-a', 'qr-b'])

    await Promise.all(pending.map((item) => db.removePending(item.localId)))
    expect(await db.listPending()).toEqual([])
  })
})

describe('lista v2: sin tokens de entradas ni códigos dictados en claro', async () => {
  const { protectCheckinAllowlist } = await import('../server/lib/doorPrivacy.js')
  const QR = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
  const TICKET_ID = 'c3333333-3333-4333-8333-333333333333'
  const SLUG = 'pitbull-v2'
  const listV2 = () =>
    protectCheckinAllowlist(
      {
        tickets: [
          {
            qrToken: QR,
            gateCode: 'K4M-7QP',
            ticketId: TICKET_ID,
            ticketCode: 'TCK-00012',
            attendeeName: 'Persona Ficticia',
            status: 'pagada',
          },
        ],
        registrations: [],
      },
      SLUG,
    )

  it('encuentra la entrada por la huella del QR y le pasa el token escaneado', async () => {
    await db.downloadAllowlist(SLUG, listV2())
    for (const scanned of [QR, QR.toUpperCase(), `https://www.pluarg.com/verificar?credencial=${QR}`]) {
      const found = await db.findInAllowlist(SLUG, scanned)
      expect(found?.kind).toBe('ticket')
      expect(found.entry).toMatchObject({ qrToken: QR, ticketId: TICKET_ID })
    }
  })

  it('el código dictado ya no se resuelve sin señal', async () => {
    await db.downloadAllowlist(SLUG, listV2())
    expect(await db.findInAllowlist(SLUG, 'K4M-7QP')).toBeNull()
  })

  it('el número impreso encuentra la fila, sin token', async () => {
    await db.downloadAllowlist(SLUG, listV2())
    const found = await db.findInAllowlist(SLUG, 'TCK-00012')
    expect(found?.entry.ticketId).toBe(TICKET_ID)
    expect(found.entry.qrToken).toBeUndefined()
  })

  it('el ingreso por QR y el de la fila sin token son el mismo ingreso local', async () => {
    const list = listV2()
    await db.downloadAllowlist(SLUG, list)
    const first = await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: QR, label: 'A' })
    expect(first.duplicate).toBeFalsy()
    const again = await db.enqueueCheckin({
      eventSlug: SLUG,
      kind: 'ticket',
      qrHash: list.tickets[0].qrHash,
      ticketId: TICKET_ID,
      label: 'A',
    })
    expect(again.duplicate).toBe(true)
  })

  it('una fila sin token ni id no se encola: no habría con qué sincronizarla', async () => {
    const list = listV2()
    await db.downloadAllowlist(SLUG, list)
    await expect(
      db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrHash: list.tickets[0].qrHash }),
    ).rejects.toMatchObject({ code: 'ticket_not_syncable' })
  })
})
