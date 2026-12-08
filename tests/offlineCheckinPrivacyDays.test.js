import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { doorPrivacySalt, hashDoorDocument, hashDoorToken } from '../shared/doorPrivacy.js'

/**
 * Lista offline con huellas (contrato C1) y pases por jornadas sin señal.
 * La lista nueva no trae tokens de atleta ni documentos: el puesto compara la
 * huella de lo que escanea o tipea. Una entrada de dos días que entró offline
 * el día 1 tiene que poder entrar el día 2.
 */

const memory = new Map()
const failNextSet = { value: false }
const slowNextSet = { gate: null }
vi.mock('idb-keyval', () => ({
  createStore: () => 'store',
  get: async (key) => memory.get(key),
  set: async (key, value) => {
    if (slowNextSet.gate) {
      const gate = slowNextSet.gate
      slowNextSet.gate = null
      await gate
    }
    if (failNextSet.value) {
      failNextSet.value = false
      throw new DOMException('Quota', 'QuotaExceededError')
    }
    memory.set(key, value)
  },
  del: async (key) => {
    memory.delete(key)
  },
  keys: async () => [...memory.keys()],
}))

const db = await import('../src/lib/offlineCheckinDb.js')

const SLUG = 'pitbull'
const SALT = doorPrivacySalt(SLUG)
const PERSON = '6a1f8c2e-7b3d-4e5f-9a0b-1c2d3e4f5a6b'
// 10:00 en Argentina del día 1 y del día 2.
const DAY_1 = Date.parse('2026-12-05T10:00:00-03:00')
const DAY_2 = Date.parse('2026-12-06T10:00:00-03:00')

async function privacyList() {
  return {
    privacy: { version: 1, salt: SALT },
    tickets: [
      {
        qrToken: 'qr-pase',
        ticketCode: 'TCK-1',
        attendeeName: 'Ana Torres',
        attendeeDocumentHash: await hashDoorDocument(SALT, '30.111.222'),
        attendeeDocumentLast4: '1222',
        status: 'pagada',
        accessWindowKey: 'event_day:2026-12-05',
        credentialScopes: ['gate_tickets'],
      },
    ],
    registrations: [
      {
        registrationId: 'r1',
        athleteName: 'Bruno Díaz',
        credentialHash: await hashDoorToken(SALT, PERSON),
        qrHash: null,
        documentHash: await hashDoorDocument(SALT, '28999888'),
        documentLast4: '9888',
        memberCode: null,
        status: 'confirmada',
      },
    ],
  }
}

beforeEach(() => {
  memory.clear()
  failNextSet.value = false
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(DAY_1)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('lista offline con huellas', () => {
  it('encuentra al atleta por la huella del QR escaneado, también en mayúsculas', async () => {
    await db.downloadAllowlist(SLUG, await privacyList())

    expect((await db.findInAllowlist(SLUG, PERSON))?.entry.registrationId).toBe('r1')
    expect((await db.findInAllowlist(SLUG, PERSON.toUpperCase()))?.entry.registrationId).toBe('r1')
    expect(await db.findInAllowlist(SLUG, '00000000-0000-4000-8000-000000000000')).toBeNull()
  })

  it('las fechas del torneo viajan con cada competidor encontrado', async () => {
    const competitorDoorWindow = {
      valid_from: '2026-12-12T03:00:00.000Z',
      valid_until: '2026-12-14T03:00:00.000Z',
      first_day: '2026-12-12',
      last_day: '2026-12-13',
    }
    await db.downloadAllowlist(SLUG, { ...(await privacyList()), competitorDoorWindow })

    const expected = {
      validFrom: '2026-12-12T03:00:00.000Z',
      validUntil: '2026-12-14T03:00:00.000Z',
      firstDay: '2026-12-12',
      lastDay: '2026-12-13',
    }
    expect((await db.findInAllowlist(SLUG, PERSON))?.doorWindow).toEqual(expected)
    const [athlete] = await db.findMatchesInAllowlist(SLUG, { dni: '28999888' })
    expect(athlete.doorWindow).toEqual(expected)
  })

  it('sin fechas del torneo la lista no inventa una ventana', async () => {
    await db.downloadAllowlist(SLUG, await privacyList())
    expect((await db.findInAllowlist(SLUG, PERSON))?.doorWindow).toBeNull()
  })

  it('el DNI tipeado se busca por huella y se muestra recortado', async () => {
    await db.downloadAllowlist(SLUG, await privacyList())

    const ticket = await db.findMatchesInAllowlist(SLUG, { dni: '30111222' })
    expect(ticket).toHaveLength(1)
    expect(ticket[0]).toMatchObject({ kind: 'ticket', code: 'qr-pase', document: '···1222' })

    const athlete = await db.findMatchesInAllowlist(SLUG, { dni: '28999888' })
    expect(athlete).toHaveLength(1)
    expect(athlete[0]).toMatchObject({ kind: 'registration', document: '···9888' })
    // Sin token ni número de socio: se elige con la fila encontrada.
    expect(athlete[0].code).toBeNull()
    expect(athlete[0].entry.registrationId).toBe('r1')
  })

  it('una lista vieja guardada (tokens y documento en claro) sigue funcionando', async () => {
    await db.downloadAllowlist(SLUG, {
      tickets: [{ qrToken: 'qr-v', attendeeDni: '30111222', attendeeName: 'Ana' }],
      registrations: [{ registrationId: 'r1', credentialToken: PERSON, athleteDocument: '28999888' }],
    })

    expect((await db.findInAllowlist(SLUG, PERSON))?.entry.registrationId).toBe('r1')
    const matches = await db.findMatchesInAllowlist(SLUG, { dni: '28999888' })
    expect(matches[0]).toMatchObject({ kind: 'registration', document: '28999888' })
  })

  it('al guardar la lista nueva no queda nada en claro de la vieja', async () => {
    await db.downloadAllowlist(SLUG, {
      registrations: [{ registrationId: 'r1', credentialToken: PERSON, athleteDocument: '28999888' }],
    })
    await db.downloadAllowlist(SLUG, await privacyList())

    const stored = JSON.stringify(memory.get(`allowlist:${SLUG}`))
    expect(stored).not.toContain(PERSON)
    expect(stored).not.toContain('28999888')
    expect(stored).not.toContain('30111222')
    expect(memory.get(`allowlist:${SLUG}`).privacy).toEqual({ version: 1, salt: SALT })
  })

  it('una lista de hace más de 36 h se descarta al leerla', async () => {
    await db.downloadAllowlist(SLUG, await privacyList())
    vi.setSystemTime(DAY_1 + 37 * 60 * 60_000)

    expect(await db.getAllowlist(SLUG)).toBeNull()
    expect(memory.has(`allowlist:${SLUG}`)).toBe(false)
  })

  it('con la sesión vencida se borran las listas pero no la cola', async () => {
    await db.downloadAllowlist(SLUG, await privacyList())
    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-pase', gate: 'P1' })

    await db.purgeDoorAllowlists()

    expect(await db.getAllowlist(SLUG)).toBeNull()
    expect(await db.listPending(SLUG)).toHaveLength(1)
  })
})

describe('pase por jornadas sin señal', () => {
  const perDay = { accessWindowKey: 'event_day:2026-12-05' }

  it('el ingreso offline del día 1 no bloquea el día 2', async () => {
    await db.downloadAllowlist(SLUG, await privacyList())
    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-pase', ...perDay })
    expect((await db.findInAllowlist(SLUG, 'qr-pase'))?.entry.checkedInLocally).toBe(true)

    vi.setSystemTime(DAY_2)
    expect((await db.findInAllowlist(SLUG, 'qr-pase'))?.entry.checkedInLocally).toBe(false)
  })

  it('el pendiente del día 1 no se come el ingreso del día 2', async () => {
    const day1 = await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-pase', ...perDay })
    vi.setSystemTime(DAY_2)
    const day2 = await db.enqueueCheckin({
      eventSlug: SLUG,
      kind: 'ticket',
      qrToken: 'qr-pase',
      accessWindowKey: 'event_day:2026-12-06',
    })

    expect(day2.localId).not.toBe(day1.localId)
    expect(day1.windowKey).toBe('event_day:2026-12-05')
    expect(day2.windowKey).toBe('event_day:2026-12-06')
    expect(await db.listPending(SLUG)).toHaveLength(2)
  })

  it('una entrada de una sola vez sigue bloqueada el día siguiente', async () => {
    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-unica' })
    vi.setSystemTime(DAY_2)
    const again = await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-unica' })

    expect(await db.listPending(SLUG)).toHaveLength(1)
    expect(again.windowKey).toBe('once_total')
  })

  it('findLocalAdmission ve el pendiente de hoy y no el de ayer', async () => {
    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-pase', ...perDay })
    const today = { kind: 'ticket', qrToken: 'qr-pase', ...perDay }
    expect(await db.findLocalAdmission(SLUG, today)).toBe(true)

    vi.setSystemTime(DAY_2)
    expect(await db.findLocalAdmission(SLUG, today)).toBe(false)
  })

  it('findLocalAdmission ve la inscripción encolada hoy', async () => {
    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'registration', registrationId: 'r1' })
    expect(await db.findLocalAdmission(SLUG, { kind: 'registration', registrationId: 'r1' })).toBe(true)
    expect(await db.findLocalAdmission(SLUG, { kind: 'registration', registrationId: 'r2' })).toBe(false)
  })
})

async function flushLockHandoff() {
  for (let round = 0; round < 5; round += 1) await new Promise((resolve) => setImmediate(resolve))
}

describe('almacenamiento que falla', () => {
  it('una escritura rechazada no traba las siguientes', async () => {
    failNextSet.value = true
    await expect(
      db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-a' }),
    ).rejects.toMatchObject({ name: 'OfflineStoreError' })

    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-b' })
    expect((await db.listPending(SLUG)).map((item) => item.qrToken)).toEqual(['qr-b'])
  })

  it('una escritura lenta no suelta la cola: la siguiente espera y ningún ingreso se pierde', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(DAY_1)
    let releaseSlow
    slowNextSet.gate = new Promise((resolve) => {
      releaseSlow = resolve
    })

    const slow = db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-lento' }).catch((error) => error)
    // Web Locks entrega el turno fuera de los timers falsos.
    await flushLockHandoff()
    await vi.advanceTimersByTimeAsync(5_100)
    // Quien la pidió ya sabe que el teléfono no respondió a tiempo...
    expect(await slow).toMatchObject({ name: 'OfflineStoreError' })

    // ...pero la escritura sigue en curso y la próxima no puede leer la cola vieja.
    const fast = db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-rapido' })
    await vi.advanceTimersByTimeAsync(200)
    releaseSlow()
    await vi.advanceTimersByTimeAsync(200)
    await fast

    expect((await db.listPending(SLUG)).map((item) => item.qrToken)).toEqual(['qr-lento', 'qr-rapido'])
  })
})
