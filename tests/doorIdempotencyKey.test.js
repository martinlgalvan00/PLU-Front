import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/lib/api.js'

// Fase 04, H6: los ingresos en vivo mandan Idempotency-Key y la reusan en sus
// reintentos. Sin esto, el motor de acreditación no protegía el camino en vivo.

const apiRequest = vi.fn(async () => ({ outcome: 'checked_in' }))
vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  apiRequest: (...args) => apiRequest(...args),
}))

const { runDoorAdmission, newDoorIdempotencyKey } = await import('../src/services/doorRetry.js')
const { classifyCheckinFailure, isPendingOperation, isRetryableCheckinFailure } = await import('../src/services/checkinFailure.js')
const { checkinRejectionOutcome } = await import('../src/services/checkinScanService.js')
const { scanSecurityStation, rememberStationPending, recallStationPending } = await import(
  '../src/services/securityStation.js'
)

const KEY_FORMAT = /^[A-Za-z0-9._:-]{8,128}$/
const sleep = async () => {}

beforeEach(() => {
  apiRequest.mockClear()
  sessionStorage.clear()
})

describe('runDoorAdmission: una clave por admisión', () => {
  it('los tres intentos de una misma admisión llevan la MISMA clave, con el formato del servidor', async () => {
    const keys = []
    const call = vi.fn(async (_attempt, { idempotencyKey }) => {
      keys.push(idempotencyKey)
      if (keys.length < 3) throw new ApiError('caído', { status: 503 })
      return { outcome: 'ok' }
    })

    await expect(runDoorAdmission(call, { sleep })).resolves.toMatchObject({ outcome: 'ok' })
    expect(keys).toHaveLength(3)
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toMatch(KEY_FORMAT)
  })

  it('dos admisiones distintas no comparten clave', async () => {
    const keys = []
    const call = async (_attempt, { idempotencyKey }) => {
      keys.push(idempotencyKey)
      return { outcome: 'ok' }
    }
    await runDoorAdmission(call, { sleep })
    await runDoorAdmission(call, { sleep })
    expect(keys[0]).not.toBe(keys[1])
    expect(newDoorIdempotencyKey()).toMatch(KEY_FORMAT)
  })
})

describe('respuestas del motor en la puerta', () => {
  it('409 operation_pending se reintenta (misma clave), no es un veredicto', () => {
    const error = new ApiError('en curso', { status: 409, body: { code: 'operation_pending' } })
    expect(classifyCheckinFailure(error)).toBe('server')
    expect(isRetryableCheckinFailure(error)).toBe(true)
  })

  it('una acción que deja subir operation_pending se reintenta con la misma clave y termina aceptada', async () => {
    const keys = []
    const pending = new ApiError('en curso', { status: 409, body: { code: 'operation_pending' } })
    const action = async (attempt, { idempotencyKey }) => {
      keys.push(idempotencyKey)
      // Mismo patrón que checkInTicketAction: lo pendiente sube, no se mapea.
      if (attempt === 1) {
        if (isPendingOperation(pending)) throw pending
      }
      return { outcome: 'ok' }
    }
    const result = await runDoorAdmission(action, { sleep })
    expect(result.outcome).toBe('ok')
    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
    // Y si algún camino lo mapea igual, no es "sin pago".
    expect(checkinRejectionOutcome(pending)).toBe('uncertain')
  })

  it('reemitida o conflicto de clave nunca se muestran como "sin pago"', () => {
    const reissued = new ApiError('x', { status: 409, body: { code: 'credential_reissued' } })
    const conflict = new ApiError('x', { status: 409, body: { code: 'idempotency_conflict' } })
    expect(checkinRejectionOutcome(reissued)).toBe('reissued')
    expect(checkinRejectionOutcome(conflict)).toBe('uncertain')
    // El resto sigue igual.
    expect(checkinRejectionOutcome(new ApiError('x', { status: 409, body: { code: 'PLU05' } }))).toBe('not_paid')
  })
})

describe('puesto de Seguridad en vivo', () => {
  it('manda la clave como header Idempotency-Key', async () => {
    await scanSecurityStation('ev', 'ABC-DEF', { idempotencyKey: 'door:abc12345' })
    const [, options] = apiRequest.mock.calls[0]
    expect(options.headers).toEqual({ 'Idempotency-Key': 'door:abc12345' })
  })

  it('el escaneo en duda guarda su clave para reusarla al reescanear (también tras recargar)', async () => {
    const at = Date.now()
    await rememberStationPending('ev', 'ABC-DEF', at, 'door:abc12345')
    const stored = sessionStorage.getItem('plu:station-pending:ev')
    expect(stored).not.toContain('ABC-DEF')
    await expect(recallStationPending('ev', 'ABC-DEF', at + 1000)).resolves.toEqual({
      code: 'ABC-DEF',
      at,
      key: 'door:abc12345',
    })
  })
})
