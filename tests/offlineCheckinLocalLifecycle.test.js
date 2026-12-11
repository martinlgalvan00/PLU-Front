import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Ciclo de vida de lo que el puesto guarda en el teléfono sin señal, en las
 * partes que la cola usa al volver la conexión y que no tenían prueba propia:
 *  - `forgetLocalAdmission`: el servidor rechazó el ingreso, la marca local
 *    deja de bloquear la credencial (sin reabrir lo que sí entró hoy);
 *  - `reopenExhaustedCheckins`: "Reintentar" del chip, sólo lo agotado de la
 *    cuenta con sesión;
 *  - `enqueueScanEvent` / `clearScanEvents`: la telemetría de intentos se saca
 *    del disco sólo cuando el servidor la confirmó.
 * IndexedDB se reemplaza por un Map: lo que se prueba es la lógica del módulo.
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

const db = await import('../src/lib/offlineCheckinDb.js')
const { setOfflineCheckinOwner } = await import('../src/lib/offlineCheckinOwner.js')

const SLUG = 'pitbull'
const DAY_1 = Date.parse('2026-12-12T10:00:00-03:00')
const DAY_2 = Date.parse('2026-12-13T10:00:00-03:00')

function legacyList() {
  // Lista vieja (tokens en claro): la identidad local es el mismo token.
  return {
    tickets: [
      { qrToken: 'qr-unico', attendeeName: 'Ana', status: 'pagada', credentialScopes: ['gate_tickets'] },
      {
        qrToken: 'qr-dos-dias',
        attendeeName: 'Beto',
        status: 'pagada',
        credentialScopes: ['gate_tickets'],
        accessUsageMode: 'once_per_event_day',
      },
    ],
    registrations: [{ registrationId: 'r1', credentialToken: 'cred-r1', athleteName: 'Caro' }],
  }
}

beforeEach(() => {
  memory.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(DAY_1)
  setOfflineCheckinOwner('puerta-1')
})

afterEach(() => {
  setOfflineCheckinOwner(null)
  vi.useRealTimers()
})

describe('forgetLocalAdmission: el rechazo del servidor libera la credencial en el puesto', () => {
  it('una entrada rechazada deja de figurar como ingresada en este teléfono', async () => {
    await db.downloadAllowlist(SLUG, legacyList())
    await db.markCheckedInLocally(SLUG, { qrToken: 'qr-unico' })
    expect(await db.findLocalAdmission(SLUG, { kind: 'ticket', qrToken: 'qr-unico' })).toBe(true)
    expect((await db.findInAllowlist(SLUG, 'qr-unico'))?.entry.checkedInLocally).toBe(true)

    await db.forgetLocalAdmission(SLUG, { qrToken: 'qr-unico' })

    expect(await db.findLocalAdmission(SLUG, { kind: 'ticket', qrToken: 'qr-unico' })).toBe(false)
    expect((await db.findInAllowlist(SLUG, 'qr-unico'))?.entry.checkedInLocally).toBe(false)
  })

  it('olvidar una entrada no libera a otra', async () => {
    await db.downloadAllowlist(SLUG, legacyList())
    await db.markCheckedInLocally(SLUG, { qrToken: 'qr-unico' })
    await db.markCheckedInLocally(SLUG, { qrToken: 'qr-dos-dias', windowKey: 'event_day:2026-12-12' })

    await db.forgetLocalAdmission(SLUG, { qrToken: 'qr-unico' })

    expect(
      await db.findLocalAdmission(SLUG, {
        kind: 'ticket',
        qrToken: 'qr-dos-dias',
        accessUsageMode: 'once_per_event_day',
      }),
    ).toBe(true)
  })

  it('rechazar el pendiente de ayer no reabre a quien ya entró hoy por este teléfono', async () => {
    await db.downloadAllowlist(SLUG, legacyList())
    await db.markCheckedInLocally(SLUG, { qrToken: 'qr-dos-dias', windowKey: 'event_day:2026-12-12' })
    vi.setSystemTime(DAY_2)
    await db.downloadAllowlist(SLUG, legacyList())
    await db.markCheckedInLocally(SLUG, { qrToken: 'qr-dos-dias', windowKey: 'event_day:2026-12-13' })

    // La cola cierra como rechazado el ingreso del día 1 (previous_day).
    await db.forgetLocalAdmission(SLUG, { qrToken: 'qr-dos-dias', windowKey: 'event_day:2026-12-12' })

    const lookup = { kind: 'ticket', qrToken: 'qr-dos-dias', accessUsageMode: 'once_per_event_day' }
    expect(await db.findLocalAdmission(SLUG, lookup)).toBe(true)
    expect((await db.findInAllowlist(SLUG, 'qr-dos-dias'))?.entry.checkedInLocally).toBe(true)
  })

  it('un atleta rechazado se libera por su inscripción', async () => {
    await db.downloadAllowlist(SLUG, legacyList())
    await db.markCheckedInLocally(SLUG, { registrationId: 'r1' })
    expect(await db.findLocalAdmission(SLUG, { kind: 'registration', registrationId: 'r1' })).toBe(true)

    await db.forgetLocalAdmission(SLUG, { registrationId: 'r1' })

    expect(await db.findLocalAdmission(SLUG, { kind: 'registration', registrationId: 'r1' })).toBe(false)
    expect((await db.findInAllowlist(SLUG, 'cred-r1'))?.entry.checkedInLocally).toBe(false)
  })

  it('sin lista descargada igual borra la marca guardada', async () => {
    await db.markCheckedInLocally(SLUG, { qrToken: 'qr-unico' })
    await db.purgeDoorAllowlists(SLUG)

    await db.forgetLocalAdmission(SLUG, { qrToken: 'qr-unico' })

    expect(await db.findLocalAdmission(SLUG, { kind: 'ticket', qrToken: 'qr-unico' })).toBe(false)
  })
})

describe('reopenExhaustedCheckins: "Reintentar" del chip', () => {
  async function exhaust(entry) {
    await db.updatePending(entry.localId, { status: 'exhausted', attemptCount: 3, nextAttemptAt: '2026-12-12T13:30:00.000Z' })
  }

  it('vuelve a la cola lo agotado de esta cuenta, con los intentos en cero', async () => {
    const entry = await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-unico', gate: 'Puerta 1' })
    await exhaust(entry)

    expect(await db.reopenExhaustedCheckins(SLUG)).toBe(1)

    const [reopened] = await db.listPending(SLUG)
    expect(reopened).toMatchObject({ localId: entry.localId, status: 'pending', attemptCount: 0, nextAttemptAt: null })
  })

  it('no toca lo agotado de otra cuenta en el mismo teléfono', async () => {
    setOfflineCheckinOwner('puerta-2')
    const other = await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-unico', gate: 'Puerta 1' })
    await exhaust(other)
    setOfflineCheckinOwner('puerta-1')

    expect(await db.reopenExhaustedCheckins(SLUG)).toBe(0)

    setOfflineCheckinOwner('puerta-2')
    const [held] = await db.listPending(SLUG)
    expect(held).toMatchObject({ localId: other.localId, status: 'exhausted', attemptCount: 3 })
  })

  it('no reabre lo de otro evento ni lo que sigue pendiente', async () => {
    const otherEvent = await db.enqueueCheckin({ eventSlug: 'otro', kind: 'ticket', qrToken: 'qr-x', gate: 'P' })
    await exhaust(otherEvent)
    await db.enqueueCheckin({ eventSlug: SLUG, kind: 'ticket', qrToken: 'qr-unico', gate: 'P' })

    expect(await db.reopenExhaustedCheckins(SLUG)).toBe(0)
    expect((await db.listPending('otro'))[0].status).toBe('exhausted')
  })
})

describe('telemetría de intentos guardada sin señal', () => {
  it('un lote reenviado no duplica intentos y sólo se borra lo confirmado', async () => {
    await db.enqueueScanEvent({ clientId: 'a', outcome: 'not_found' })
    await db.enqueueScanEvent({ clientId: 'b', outcome: 'invalid' })
    await db.enqueueScanEvent({ clientId: 'a', outcome: 'not_found' })
    expect((await db.listPendingScanEvents()).map((item) => item.clientId)).toEqual(['a', 'b'])

    await db.clearScanEvents(['a'])

    expect((await db.listPendingScanEvents()).map((item) => item.clientId)).toEqual(['b'])
  })

  it('confirmar ids que no están no borra nada', async () => {
    await db.enqueueScanEvent({ clientId: 'a', outcome: 'not_found' })
    await db.clearScanEvents(['zzz'])
    expect(await db.listPendingScanEvents()).toHaveLength(1)
  })
})
