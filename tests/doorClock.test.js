import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  doorClockOffsetMs,
  doorDate,
  doorNow,
  noteServerNow,
  resetDoorClock,
} from '../src/lib/doorClock.js'
import { isDoorBusy, setDoorBusy, whenDoorIdle } from '../src/lib/doorActivity.js'
import { getFeedbackTone } from '../src/lib/checkinFeedback.js'
import { kioskAdmissionKey } from '../src/services/checkinScanService.js'

describe('reloj de la puerta (serverNow)', () => {
  afterEach(() => {
    resetDoorClock()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('sin respuesta del servidor manda la hora del teléfono', () => {
    expect(doorClockOffsetMs()).toBeNull()
    expect(Math.abs(doorNow() - Date.now())).toBeLessThan(50)
  })

  it('corrige un teléfono atrasado con el punto medio del viaje', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'))
    const sentAt = Date.now() - 200
    // El servidor está 2 horas adelante del teléfono.
    noteServerNow('2026-12-04T11:59:59.900Z', { sentAt, receivedAt: Date.now() })

    expect(doorClockOffsetMs()).toBe(2 * 60 * 60 * 1000)
    expect(doorDate().toISOString()).toBe('2026-12-04T12:00:00.000Z')
  })

  it('ignora un serverNow que no es una fecha', () => {
    expect(noteServerNow('mañana')).toBe(false)
    expect(noteServerNow(null)).toBe(false)
    expect(doorClockOffsetMs()).toBeNull()
  })

  it('api.js toma serverNow de cualquier respuesta, también de un error', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'))
    const serverNow = '2026-12-04T10:30:00.000Z'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 409,
        headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
        text: async () => JSON.stringify({ error: 'Ya ingresó', code: 'PLU06', serverNow }),
        json: async () => ({ error: 'Ya ingresó', code: 'PLU06', serverNow }),
      })),
    )
    const { apiPost } = await import('../src/lib/api.js')

    await expect(apiPost('/api/tickets/checkin', { qrToken: 'qr-1' })).rejects.toMatchObject({
      status: 409,
    })
    expect(doorClockOffsetMs()).toBe(30 * 60 * 1000)
  })
})

describe('puerta ocupada (actualización del service worker)', () => {
  afterEach(() => setDoorBusy(false))

  it('con la puerta libre aplica ya; ocupada, espera a que se libere', () => {
    const run = vi.fn()
    whenDoorIdle(run)
    expect(run).toHaveBeenCalledTimes(1)

    setDoorBusy(true)
    const later = vi.fn()
    whenDoorIdle(later)
    expect(isDoorBusy()).toBe(true)
    expect(later).not.toHaveBeenCalled()

    setDoorBusy(false)
    expect(later).toHaveBeenCalledTimes(1)
    setDoorBusy(true)
    setDoorBusy(false)
    expect(later).toHaveBeenCalledTimes(1)
  })
})

describe('kioskAdmissionKey', () => {
  it('identifica entradas y también credenciales de atleta', () => {
    expect(kioskAdmissionKey({ qrToken: 'qr-1' })).toBe('qr-1')
    expect(kioskAdmissionKey({ row: { qrToken: 'qr-2' } })).toBe('qr-2')
    expect(kioskAdmissionKey({ registrationId: 'reg-1', row: { id: 'row-1' } })).toBe('reg-1')
    expect(kioskAdmissionKey({ row: { registrationId: 'reg-2', id: 'row-2' } })).toBe('reg-2')
    expect(kioskAdmissionKey(null)).toBe('')
  })
})

describe('tono del feedback', () => {
  it('"ya ingresó" y "no se pudo guardar" suenan como rechazo, no como aviso', () => {
    expect(getFeedbackTone('already_used')).toBe('danger')
    expect(getFeedbackTone('storage_failed')).toBe('danger')
    expect(getFeedbackTone('checkin_ok')).toBe('success')
  })
})

describe('hora de la lista del puesto', () => {
  it('si la lista no es de hoy (Argentina), dice el día', async () => {
    const { formatStampTime } = await import('../src/lib/eventSchedule.js')
    const listAt = '2026-12-12T21:40:00-03:00'
    expect(formatStampTime(listAt, 'es', new Date('2026-12-12T23:00:00-03:00'))).toBe('21:40')
    const nextMorning = formatStampTime(listAt, 'es', new Date('2026-12-13T09:00:00-03:00'))
    expect(nextMorning).toMatch(/sáb/)
    expect(nextMorning).toMatch(/12/)
    expect(nextMorning.endsWith('21:40')).toBe(true)
  })
})
