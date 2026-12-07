import { describe, expect, it, vi } from 'vitest'
import {
  ACCREDITATION_OUTCOMES as O,
  accredit,
  accreditationEngineEnabled,
  classifyRpcFailure,
  isEngineMissing,
  publicVerdict,
  readIdempotencyKey,
  verdictToHttpError,
} from '../server/modules/checkin/accreditationEngine.js'

function fakeSupabase(response) {
  const builder = {
    abortSignal: vi.fn(() => builder),
    then: (resolve, reject) => Promise.resolve(typeof response === 'function' ? response() : response).then(resolve, reject),
  }
  return { rpc: vi.fn(() => builder), builder }
}

const input = {
  eventId: 'e1',
  actorId: 'u1',
  deviceId: 'dev',
  idempotencyKey: 'key-00000001',
  kind: 'ticket',
  qrToken: 'tok',
}

describe('accreditationEngine', () => {
  it('está apagado salvo ACCREDITATION_ENGINE=on (necesita la migración)', () => {
    expect(accreditationEngineEnabled({})).toBe(false)
    expect(accreditationEngineEnabled({ ACCREDITATION_ENGINE: ' ON ' })).toBe(true)
    expect(accreditationEngineEnabled({ ACCREDITATION_ENGINE: 'off' })).toBe(false)
    expect(accreditationEngineEnabled({ ACCREDITATION_ENGINE: 'true' })).toBe(false)
  })

  it('reconoce la función ausente (migración sin aplicar): no se ejecutó nada', () => {
    expect(isEngineMissing({ outcome: O.UNKNOWN_OUTCOME, technicalCode: 'PGRST202' })).toBe(true)
    expect(isEngineMissing({ outcome: O.UNKNOWN_OUTCOME, technicalCode: '42883' })).toBe(true)
    expect(isEngineMissing({ outcome: O.UNKNOWN_OUTCOME, technicalCode: '08006' })).toBe(false)
  })

  it('lee la clave del header y rechaza una mal formada', () => {
    const req = (value) => ({ get: (name) => (name === 'Idempotency-Key' ? value : undefined) })
    expect(readIdempotencyKey(req(undefined))).toBeNull()
    expect(readIdempotencyKey(req(''))).toBeNull()
    expect(readIdempotencyKey(req(' 3f9c1e2a-0b5d-4c1e-9a77-0d1e2f3a4b5c '))).toBe(
      '3f9c1e2a-0b5d-4c1e-9a77-0d1e2f3a4b5c',
    )
    expect(() => readIdempotencyKey(req('corta'))).toThrow(
      expect.objectContaining({ status: 400, details: { code: 'idempotency_key_invalid' } }),
    )
    expect(() => readIdempotencyKey(req('con espacios adentro'))).toThrow(
      expect.objectContaining({ status: 400 }),
    )
  })

  it('un error que sólo ocurre antes del commit es TEMPORARY_FAILURE: no quedó nada escrito', () => {
    expect(classifyRpcFailure({ error: { code: '55P03' }, status: 500 }).outcome).toBe(O.TEMPORARY_FAILURE)
    expect(classifyRpcFailure({ error: { code: '57014' }, status: 500 }).outcome).toBe(O.TEMPORARY_FAILURE)
    expect(classifyRpcFailure({ error: { code: '40P01' }, status: 500 }).outcome).toBe(O.TEMPORARY_FAILURE)
    expect(classifyRpcFailure({ error: { code: 'PGRST000' }, status: 503 }).outcome).toBe(O.TEMPORARY_FAILURE)
    expect(classifyRpcFailure({ error: { code: 'PGRST003' }, status: 504 }).outcome).toBe(O.TEMPORARY_FAILURE)
  })

  it('una conexión cortada o un backend terminado pueden venir después del commit: UNKNOWN_OUTCOME', () => {
    expect(classifyRpcFailure({ error: { code: '08006' }, status: 503 }).outcome).toBe(O.UNKNOWN_OUTCOME)
    expect(classifyRpcFailure({ error: { code: '57P01' }, status: 503 }).outcome).toBe(O.UNKNOWN_OUTCOME)
    expect(classifyRpcFailure({ error: { code: 'PGRST001' }, status: 503 }).outcome).toBe(O.UNKNOWN_OUTCOME)
  })

  it('sin respuesta o con un 5xx sin código el resultado es UNKNOWN_OUTCOME, nunca "inválida"', () => {
    expect(classifyRpcFailure({ error: { code: '' }, status: 0 }).outcome).toBe(O.UNKNOWN_OUTCOME)
    expect(classifyRpcFailure({ error: { code: '' }, status: 502 }).outcome).toBe(O.UNKNOWN_OUTCOME)
    expect(classifyRpcFailure({ error: { message: 'x' }, status: 408 }).outcome).toBe(O.UNKNOWN_OUTCOME)
    expect(classifyRpcFailure({ error: { code: 'XX000' }, status: 500 }).outcome).toBe(O.UNKNOWN_OUTCOME)
  })

  it('pasa todos los parámetros a staff_accredit y devuelve el veredicto', async () => {
    const supabase = fakeSupabase({ data: { outcome: O.ACCEPTED, operationId: 'op' }, error: null, status: 200 })
    const verdict = await accredit(supabase, { ...input, gate: 'Norte', fingerprint: { offlineDay: '2026-12-12' } })
    expect(supabase.rpc).toHaveBeenCalledWith('staff_accredit', expect.objectContaining({
      p_event_id: 'e1',
      p_actor_id: 'u1',
      p_device_id: 'dev',
      p_idempotency_key: 'key-00000001',
      p_kind: 'ticket',
      p_qr_token: 'tok',
      p_registration_id: null,
      p_gate: 'Norte',
      p_fingerprint: { offlineDay: '2026-12-12' },
    }))
    expect(supabase.builder.abortSignal).toHaveBeenCalledTimes(1)
    expect(verdict).toMatchObject({ outcome: O.ACCEPTED, retryable: false })
  })

  it('una inscripción no manda el token aunque venga en el input', async () => {
    const supabase = fakeSupabase({ data: { outcome: O.ACCEPTED }, error: null, status: 200 })
    await accredit(supabase, { ...input, kind: 'registration', registrationId: 'r1' })
    expect(supabase.rpc.mock.calls[0][1]).toMatchObject({ p_qr_token: null, p_registration_id: 'r1' })
  })

  it('un corte de red o un abort es UNKNOWN_OUTCOME reintentable', async () => {
    const supabase = fakeSupabase(() => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    await expect(accredit(supabase, input)).resolves.toMatchObject({
      outcome: O.UNKNOWN_OUTCOME,
      retryable: true,
      idempotencyKey: 'key-00000001',
    })
    const lost = fakeSupabase({ data: null, error: { message: 'TypeError: fetch failed', code: '' }, status: 0 })
    await expect(accredit(lost, input)).resolves.toMatchObject({ outcome: O.UNKNOWN_OUTCOME })
  })

  it('un pedido mal formado (PLU01) es un 400, no un reintento', async () => {
    const supabase = fakeSupabase({ data: null, error: { code: 'PLU01', message: 'La clave es inválida.' }, status: 400 })
    await expect(accredit(supabase, input)).rejects.toMatchObject({ status: 400, details: { code: 'PLU01' } })
  })

  it('una respuesta vacía no se toma como aceptada', async () => {
    const supabase = fakeSupabase({ data: null, error: null, status: 200 })
    await expect(accredit(supabase, input)).resolves.toMatchObject({ outcome: O.UNKNOWN_OUTCOME })
  })

  it('el veredicto público no lleva el resultado completo de la RPC (titular)', () => {
    const verdict = publicVerdict({
      outcome: O.ACCEPTED,
      operationId: 'op',
      replayed: true,
      result: { ticket: { attendee_name: 'Persona', attendee_dni: '40000000' } },
      checkIn: { id: 'c1', scannedAt: 'x', gate: 'Norte', accessWindowKey: 'once_total' },
    })
    expect(JSON.stringify(verdict)).not.toContain('Persona')
    expect(JSON.stringify(verdict)).not.toContain('40000000')
    expect(verdict).toMatchObject({ outcome: O.ACCEPTED, replayed: true, retryable: false, checkIn: { id: 'c1' } })
  })

  it.each([
    [{ outcome: O.ALREADY_CHECKED_IN, errorCode: 'PLU06' }, 409, 'PLU06'],
    [{ outcome: O.INVALID_TICKET, errorCode: 'PLU02' }, 404, 'PLU02'],
    [{ outcome: O.WRONG_EVENT, errorCode: 'event_scope' }, 403, 'event_scope'],
    [{ outcome: O.REVOKED, errorCode: 'credential_reissued' }, 409, 'credential_reissued'],
    [{ outcome: O.CANCELLED, errorCode: 'PLU05' }, 409, 'PLU05'],
    [{ outcome: O.NOT_ELIGIBLE, errorCode: 'PLU14' }, 409, 'PLU14'],
    [{ outcome: O.WRONG_GATE, errorCode: 'PLU16' }, 409, 'PLU16'],
    [{ outcome: O.IDEMPOTENCY_CONFLICT }, 409, 'idempotency_conflict'],
    [{ outcome: O.OPERATION_PENDING }, 409, 'operation_pending'],
    [{ outcome: O.TEMPORARY_FAILURE }, 503, 'temporary_failure'],
    [{ outcome: O.UNKNOWN_OUTCOME }, 503, 'unknown_outcome'],
  ])('%o -> %i %s, con el veredicto adjunto', (verdict, status, code) => {
    const error = verdictToHttpError(verdict)
    expect(error.status).toBe(status)
    expect(error.details.code).toBe(code)
    expect(error.details.accreditation.outcome).toBe(verdict.outcome)
  })

  it('un técnico es reintentable; uno de negocio no', () => {
    expect(verdictToHttpError({ outcome: O.TEMPORARY_FAILURE }).details.accreditation.retryable).toBe(true)
    expect(verdictToHttpError({ outcome: O.UNKNOWN_OUTCOME }).details.accreditation.retryable).toBe(true)
    expect(verdictToHttpError({ outcome: O.ALREADY_CHECKED_IN }).details.accreditation.retryable).toBe(false)
  })

  it('usa la frase de la base cuando viene', () => {
    expect(verdictToHttpError({ outcome: O.ALREADY_CHECKED_IN, message: 'Este competidor ya ingreso hoy.' }).message)
      .toBe('Este competidor ya ingreso hoy.')
  })
})
