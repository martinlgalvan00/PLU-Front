import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/lib/api.js'
import { CHECKIN_SYNC } from '../src/lib/checkinSyncConfig.js'
import { runDoorAttempts } from '../src/services/doorRetry.js'

const network = () => new ApiError('sin red', { status: 0 })
const rejected = () => new ApiError('vencido', { status: 409, body: { code: 'PLU15' } })

describe('runDoorAttempts', () => {
  it('reintenta una caída de red tres veces y después la deja pasar', async () => {
    const task = vi.fn(async () => {
      throw network()
    })

    await expect(runDoorAttempts(task, { sleep: async () => {} })).rejects.toMatchObject({ status: 0 })
    expect(task).toHaveBeenCalledTimes(CHECKIN_SYNC.maxAttempts)
    expect(CHECKIN_SYNC.maxAttempts).toBe(3)
  })

  it('no reintenta un veredicto del servidor', async () => {
    const task = vi.fn(async () => {
      throw rejected()
    })

    await expect(runDoorAttempts(task, { sleep: async () => {} })).rejects.toMatchObject({ status: 409 })
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('devuelve el resultado si un intento posterior sale bien', async () => {
    const task = vi
      .fn()
      .mockRejectedValueOnce(network())
      .mockResolvedValueOnce({ outcome: 'ok' })

    await expect(runDoorAttempts(task, { sleep: async () => {} })).resolves.toEqual({ outcome: 'ok' })
    expect(task).toHaveBeenCalledTimes(2)
  })
})

describe('withDoorDeadline', () => {
  it('corta la espera con la misma falla de red que un timeout de api.js', async () => {
    vi.useFakeTimers()
    try {
      const { withDoorDeadline } = await import('../src/services/doorRetry.js')
      const never = new Promise(() => {})
      const raced = withDoorDeadline(never, 4_000)
      const assertion = expect(raced).rejects.toMatchObject({ status: 0, body: { timeoutMs: 4_000 } })
      await vi.advanceTimersByTimeAsync(4_000)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })

  it('deja pasar la respuesta si llega antes del tope', async () => {
    const { withDoorDeadline } = await import('../src/services/doorRetry.js')
    await expect(withDoorDeadline(Promise.resolve({ outcome: 'ok' }), 4_000)).resolves.toEqual({
      outcome: 'ok',
    })
  })
})

describe('runDoorAdmission', () => {
  const sleep = async () => {}

  it('un reintento que choca con su propio ingreso (PLU06 de esta cuenta) se informa como registrado', async () => {
    const { runDoorAdmission } = await import('../src/services/doorRetry.js')
    const call = vi
      .fn()
      .mockRejectedValueOnce(network())
      .mockResolvedValueOnce({
        outcome: 'already_used',
        checkIn: { at: '2026-12-04T12:00:00.000Z', gate: 'Puerta 1', byCurrentAccount: true },
      })

    // El intento arrancó un segundo antes del ingreso que encontró el reintento.
    const now = () => Date.parse('2026-12-04T11:59:59.000Z')
    const result = await runDoorAdmission(call, { sleep, now })

    expect(call).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ outcome: 'ok', recovered: true })
  })

  it('regresión: tras un 429, un PLU06 viejo de esta misma cuenta (captura reusada) NO sale en verde', async () => {
    const { runDoorAdmission } = await import('../src/services/doorRetry.js')
    const checkIn = { at: '2026-12-04T09:00:00.000Z', gate: 'Puerta 1', byCurrentAccount: true }
    const call = vi
      .fn()
      .mockRejectedValueOnce(new ApiError('saturado', { status: 429 }))
      .mockResolvedValueOnce({ outcome: 'already_used', checkIn })
    // Tres horas después del ingreso real, la misma cuenta compartida escanea la captura.
    const now = () => Date.parse('2026-12-04T12:00:00.000Z')

    const result = await runDoorAdmission(call, { sleep, now })

    expect(call).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ outcome: 'already_used', checkIn })
    expect(result.recovered).toBeUndefined()
  })

  it('un PLU06 de esta cuenta sin hora legible no se reinterpreta como propio', async () => {
    const { runDoorAdmission } = await import('../src/services/doorRetry.js')
    const call = vi
      .fn()
      .mockRejectedValueOnce(network())
      .mockResolvedValueOnce({ outcome: 'already_used', checkIn: { at: null, byCurrentAccount: true } })

    await expect(runDoorAdmission(call, { sleep })).resolves.toMatchObject({ outcome: 'already_used' })
  })

  it('si el ingreso lo hizo otra cuenta, sigue siendo "ya ingresó" con hora y puesto', async () => {
    const { runDoorAdmission } = await import('../src/services/doorRetry.js')
    const checkIn = { at: '2026-12-04T12:00:00.000Z', gate: 'Puerta 2', byCurrentAccount: false }
    const call = vi
      .fn()
      .mockRejectedValueOnce(network())
      .mockResolvedValueOnce({ outcome: 'already_used', checkIn })

    await expect(runDoorAdmission(call, { sleep })).resolves.toMatchObject({
      outcome: 'already_used',
      checkIn,
    })
  })

  it('al primer intento, un PLU06 de esta misma cuenta no se reescribe: es un QR leído dos veces', async () => {
    const { runDoorAdmission } = await import('../src/services/doorRetry.js')
    const call = vi.fn().mockResolvedValueOnce({
      outcome: 'already_used',
      checkIn: { at: '2026-12-04T12:00:00.000Z', gate: 'Puerta 1', byCurrentAccount: true },
    })

    await expect(runDoorAdmission(call, { sleep })).resolves.toMatchObject({ outcome: 'already_used' })
  })

  it('un pedido que agotó el tope no se repite: la fila sigue por la vía offline', async () => {
    vi.useFakeTimers()
    try {
      const { runDoorAdmission } = await import('../src/services/doorRetry.js')
      const call = vi.fn(() => new Promise(() => {}))
      const pending = runDoorAdmission(call, { timeoutMs: 4_000, sleep })
      const assertion = expect(pending).rejects.toMatchObject({ status: 0 })
      await vi.advanceTimersByTimeAsync(4_000)
      await assertion
      expect(call).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
