import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../src/lib/api.js'
import { CHECKIN_SYNC } from '../src/lib/checkinSyncConfig.js'

const pending = []
const conflicts = []
const { noteSyncJournal } = vi.hoisted(() => ({ noteSyncJournal: vi.fn() }))

vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  addResolvedConflict: vi.fn(async (entry) => {
    conflicts.push(entry)
  }),
  noteSyncJournal,
  forgetLocalAdmission: vi.fn(async () => {}),
  purgeDoorAllowlists: vi.fn(async () => {}),
  downloadAllowlist: vi.fn(),
  listPending: vi.fn(async (eventSlug) =>
    pending.filter((entry) => !eventSlug || entry.eventSlug === eventSlug),
  ),
  removePending: vi.fn(async (localId) => {
    const index = pending.findIndex((item) => item.localId === localId)
    if (index >= 0) pending.splice(index, 1)
  }),
  updatePending: vi.fn(async (localId, patch) => {
    const item = pending.find((entry) => entry.localId === localId)
    if (item) Object.assign(item, patch)
  }),
}))

const checkInTicket = vi.fn()
const checkInTicketById = vi.fn()
const checkInRegistration = vi.fn()
vi.mock('../src/services/ticketApi.js', () => ({
  checkInTicket: (...args) => checkInTicket(...args),
  checkInTicketById: (...args) => checkInTicketById(...args),
}))
vi.mock('../src/services/athleteApi.js', () => ({
  checkInRegistration: (...args) => checkInRegistration(...args),
  getEventCheckinAllowlist: vi.fn(),
}))

const { syncPendingCheckins } = await import('../src/services/offlineCheckinSync.js')

const ticketEntry = (localId, qrToken = `qr-${localId}`) => ({
  localId,
  kind: 'ticket',
  qrToken,
  gate: 'Puerta 1',
})
const apiError = (status, body = {}) => new ApiError('x', { status, body })
// Lo que devuelve el servidor al registrar un ingreso: siempre trae su fila.
const admitted = { checkIn: { id: 'ci-1' } }
const timeoutMs = CHECKIN_SYNC.syncRequestTimeoutMs

beforeEach(() => {
  pending.length = 0
  conflicts.length = 0
  checkInTicket.mockReset()
  checkInTicketById.mockReset()
  checkInRegistration.mockReset()
  noteSyncJournal.mockClear()
})

describe('syncPendingCheckins', () => {
  it('una fila de la lista v2 (sin token) se sincroniza por id, nunca con la huella', async () => {
    pending.push({
      localId: 'v2',
      eventSlug: 'pitbull',
      kind: 'ticket',
      qrToken: null,
      ticketId: 'tkt-1',
      ticketKey: 'huella',
      gate: 'Puerta 1',
    })
    checkInTicketById.mockResolvedValue(admitted)
    await syncPendingCheckins({ eventSlug: 'pitbull' })
    expect(checkInTicket).not.toHaveBeenCalled()
    expect(checkInTicketById).toHaveBeenCalledWith(
      'tkt-1',
      'Puerta 1',
      expect.objectContaining({ eventSlug: 'pitbull' }),
    )
    expect(pending).toEqual([])
  })

  it('dos filas v2 sin token de entradas distintas se envían las dos', async () => {
    const row = (localId, ticketId) => ({
      localId,
      eventSlug: 'pitbull',
      kind: 'ticket',
      qrToken: null,
      ticketId,
      ticketKey: `huella-${ticketId}`,
      gate: 'Puerta 1',
    })
    pending.push(row('a', 'tkt-a'), row('b', 'tkt-b'))
    checkInTicketById.mockResolvedValue(admitted)
    await syncPendingCheckins({ eventSlug: 'pitbull' })
    expect(checkInTicketById.mock.calls.map((call) => call[0]).sort()).toEqual(['tkt-a', 'tkt-b'])
  })

  it('drena solo el evento abierto y comparte el envío entre dos sincronizaciones concurrentes', async () => {
    pending.push(
      { ...ticketEntry('otro'), eventSlug: 'otro-evento' },
      { ...ticketEntry('este'), eventSlug: 'pitbull' },
    )
    checkInTicket.mockResolvedValue(admitted)
    const [first, second] = await Promise.all([
      syncPendingCheckins({ eventSlug: 'pitbull' }),
      syncPendingCheckins({ eventSlug: 'pitbull' }),
    ])
    expect(first).toEqual(second)
    expect(checkInTicket).toHaveBeenCalledTimes(1)
    expect(checkInTicket).toHaveBeenCalledWith('qr-este', 'Puerta 1', { eventSlug: 'pitbull', timeoutMs })
    expect(pending.map((item) => item.localId)).toEqual(['otro'])
  })

  it('manda el ingreso de una jornada anterior con su hora: el servidor lo deja a revisión y queda en el rastro', async () => {
    pending.push({
      localId: 'ayer',
      eventSlug: 'pitbull',
      kind: 'registration',
      registrationId: 'reg-1',
      queuedAt: '2026-10-28T23:00:00-03:00',
    })
    checkInRegistration.mockRejectedValue(apiError(409, { code: 'PLU17' }))
    const [result] = await syncPendingCheckins({
      eventSlug: 'pitbull',
      now: Date.parse('2026-10-29T09:00:00-03:00'),
    })
    expect(checkInRegistration).toHaveBeenCalledWith(
      'reg-1',
      undefined,
      expect.objectContaining({ offlineScannedAt: '2026-10-28T23:00:00-03:00' }),
    )
    expect(result).toMatchObject({ outcome: 'rejected', reason: 'offline_review' })
    expect(conflicts).toEqual([expect.objectContaining({ eventSlug: 'pitbull', localId: 'ayer' })])
    expect(pending).toHaveLength(0)
  })

  it('sin hora del escaneo, el de otra jornada se cierra en el teléfono: no puede consumir la de hoy', async () => {
    pending.push({
      localId: 'sin-hora',
      eventSlug: 'pitbull',
      kind: 'ticket',
      qrToken: 'qr-sin-hora',
      windowKey: 'event_day:2026-10-28',
    })
    const [result] = await syncPendingCheckins({
      eventSlug: 'pitbull',
      now: Date.parse('2026-10-29T09:00:00-03:00'),
    })
    expect(result).toMatchObject({ outcome: 'rejected', reason: 'previous_day' })
    expect(checkInTicket).not.toHaveBeenCalled()
  })

  it('sincroniza en orden FIFO y vacía la cola', async () => {
    pending.push(ticketEntry('a'), ticketEntry('b'))
    checkInTicket.mockResolvedValue(admitted)

    const results = await syncPendingCheckins()

    expect(results.map((item) => item.outcome)).toEqual(['ok', 'ok'])
    expect(checkInTicket.mock.calls.map((call) => call[0])).toEqual(['qr-a', 'qr-b'])
    expect(pending).toHaveLength(0)
    expect(noteSyncJournal).toHaveBeenCalledWith(expect.objectContaining({ localId: 'a', status: 'synced' }))
    expect(noteSyncJournal).toHaveBeenCalledWith(expect.objectContaining({ localId: 'b', status: 'synced' }))
  })

  it('PLU06 es un conflicto de carrera entre dispositivos', async () => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockRejectedValue(apiError(409, { code: 'PLU06' }))

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('conflict')
    expect(pending).toHaveLength(0)
    expect(conflicts[0]).toMatchObject({ localId: 'a', reason: 'PLU06' })
  })

  it('un 409 por vencido o zona incorrecta NO se rotula como carrera, y queda con su motivo', async () => {
    pending.push(ticketEntry('a'), ticketEntry('b'))
    checkInTicket
      .mockRejectedValueOnce(apiError(409, { code: 'PLU15' }))
      .mockRejectedValueOnce(apiError(409, { code: 'PLU16' }))

    const results = await syncPendingCheckins()

    expect(results.map((item) => item.outcome)).toEqual(['rejected', 'rejected'])
    expect(conflicts.map((item) => item.reason)).toEqual(['PLU15', 'PLU16'])
  })

  it('una entrada de otro evento admitida sin red queda para revisión, no se reintenta', async () => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockRejectedValue(apiError(403, { code: 'event_scope' }))

    const results = await syncPendingCheckins({ concurrency: 1 })

    expect(results[0]).toMatchObject({ outcome: 'rejected', reason: 'event_scope' })
    expect(pending).toHaveLength(0)
    expect(conflicts.map((item) => item.reason)).toEqual(['event_scope'])
  })

  it('con la sesión vencida corta el drenaje y deja todo en la cola', async () => {
    pending.push(ticketEntry('a'), ticketEntry('b'), ticketEntry('c'))
    checkInTicket.mockRejectedValue(apiError(401))

    const results = await syncPendingCheckins({ concurrency: 1 })

    expect(results).toHaveLength(1)
    expect(results[0].outcome).toBe('auth')
    expect(checkInTicket).toHaveBeenCalledTimes(1)
    expect(pending).toHaveLength(3)
  })

  it('una caída de red (status 0) deja la entrada en la cola para reintentar', async () => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockRejectedValue(apiError(0))

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('retry')
    expect(pending).toHaveLength(1)
  })

  it('5xx y 429 también se reintentan', async () => {
    pending.push(ticketEntry('a'), ticketEntry('b'))
    checkInTicket.mockRejectedValueOnce(apiError(503)).mockRejectedValueOnce(apiError(429))

    const results = await syncPendingCheckins()

    expect(results.map((item) => item.outcome)).toEqual(['retry', 'retry'])
    expect(pending).toHaveLength(2)
  })

  it('un 404 de la credencial (PLU02) descarta la entrada: ese QR ya no existe', async () => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockRejectedValue(apiError(404, { code: 'PLU02' }))

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('not_found')
    expect(pending).toHaveLength(0)
  })

  it.each([
    ['la ruta no existe en este despliegue', { error: 'Ruta no encontrada' }],
    ['sin cuerpo', {}],
    ['una página de error ajena', '<html>404</html>'],
  ])('regresión O-04: un 404 que no habla de la credencial (%s) no la descarta', async (_label, body) => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockRejectedValue(apiError(404, body))

    const [result] = await syncPendingCheckins({ now: 1_000 })

    expect(result.outcome).toBe('retry')
    expect(pending).toHaveLength(1)
    expect(pending[0].attemptCount).toBe(1)
    expect(conflicts).toEqual([])
  })

  it('regresión O-04: un 409 sin código no es un veredicto sobre el ingreso', async () => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockRejectedValue(apiError(409, {}))

    const [result] = await syncPendingCheckins({ now: 1_000 })

    expect(result.outcome).toBe('retry')
    expect(pending).toHaveLength(1)
    expect(conflicts).toEqual([])
  })

  it.each([
    ['un objeto vacío', {}],
    ['sin cuerpo', undefined],
    ['null', null],
    ['una página HTML', '<!doctype html><html></html>'],
    ['la fila en null', { checkIn: null }],
    ['una fila sin id', { checkIn: { gate: 'Puerta 1' } }],
  ])('regresión O-04: un 200 que no trae la fila del ingreso (%s) no lo da por sincronizado', async (_label, body) => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockResolvedValue(body)

    const [result] = await syncPendingCheckins({ now: 1_000 })

    expect(result.outcome).toBe('retry')
    expect(pending).toHaveLength(1)
    expect(pending[0].status).toBe('pending')
    expect(pending[0].lastError).toBe('unconfirmed')
    expect(noteSyncJournal).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'synced' }))
  })

  it('regresión O-04: si el 200 sin fila se repite, el ingreso queda agotado y a la vista, no borrado', async () => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockResolvedValue({})

    let result
    for (let round = 0; round < CHECKIN_SYNC.maxAttempts; round += 1) {
      pending[0].nextAttemptAt = null
      ;[result] = await syncPendingCheckins({ now: 1_000 })
    }

    expect(result.outcome).toBe('exhausted')
    expect(pending).toHaveLength(1)
    expect(pending[0].status).toBe('exhausted')
  })

  it('con el motor, la fila del ingreso también puede venir dentro del veredicto', async () => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockResolvedValue({ checkIn: null, accreditation: { outcome: 'accepted', checkIn: { id: 'ci-9' } } })

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('ok')
    expect(pending).toEqual([])
  })

  it('una inscripción sin la fila del ingreso tampoco se da por sincronizada', async () => {
    pending.push({ localId: 'r', kind: 'registration', registrationId: 'reg-1', gate: 'Puerta 1' })
    checkInRegistration.mockResolvedValue({ registration: { id: 'reg-1' } })

    const [result] = await syncPendingCheckins({ now: 1_000 })

    expect(result.outcome).toBe('retry')
    expect(pending).toHaveLength(1)
  })

  it('las inscripciones de atletas viajan por su propio endpoint', async () => {
    pending.push({ localId: 'r', kind: 'registration', registrationId: 'reg-1', gate: 'Pesaje', eventSlug: 'pitbull' })
    checkInRegistration.mockResolvedValue(admitted)

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('ok')
    expect(checkInRegistration).toHaveBeenCalledWith('reg-1', 'Pesaje', { eventSlug: 'pitbull', timeoutMs })
  })

  it('no manda dos veces el mismo QR en el mismo drenaje', async () => {
    pending.push(ticketEntry('a', 'same'), ticketEntry('b', 'same'))
    checkInTicket.mockResolvedValue(admitted)

    const results = await syncPendingCheckins()

    expect(checkInTicket).toHaveBeenCalledTimes(1)
    expect(results).toHaveLength(1)
    expect(results[0].outcome).toBe('ok')
    expect(pending.map((item) => item.localId)).toEqual(['b'])
  })

  it('no reintenta antes de nextAttemptAt', async () => {
    const now = Date.parse('2026-10-29T12:00:00.000Z')
    pending.push({
      ...ticketEntry('a'),
      attemptCount: 1,
      nextAttemptAt: new Date(now + 60_000).toISOString(),
    })

    const results = await syncPendingCheckins({ now })

    expect(results).toEqual([])
    expect(checkInTicket).not.toHaveBeenCalled()
    expect(pending).toHaveLength(1)
  })

  it('reenvía una excepción de ingreso con el mismo motivo', async () => {
    pending.push({
      ...ticketEntry('a'),
      force: 'validity',
      reason: 'Llegó antes de la ventana',
    })
    checkInTicket.mockResolvedValue(admitted)

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('ok')
    expect(checkInTicket).toHaveBeenCalledWith('qr-a', 'Puerta 1', {
      force: 'validity',
      reason: 'Llegó antes de la ventana',
      timeoutMs,
    })
  })

  it('no manda la excepción si el motivo no alcanza', async () => {
    pending.push({ ...ticketEntry('a'), force: 'zone', reason: 'corto' })
    checkInTicket.mockResolvedValue(admitted)

    await syncPendingCheckins()

    expect(checkInTicket).toHaveBeenCalledWith('qr-a', 'Puerta 1', { eventSlug: undefined, timeoutMs })
  })

  it('al agotar intentos deja el ingreso en la cola, no lo borra', async () => {
    pending.push({ ...ticketEntry('a'), attemptCount: CHECKIN_SYNC.maxAttempts - 1 })
    // Una respuesta que no se entiende (400) sí gasta intentos.
    checkInTicket.mockRejectedValue(apiError(400))

    const [result] = await syncPendingCheckins({ now: 1_000 })

    expect(result.outcome).toBe('exhausted')
    expect(pending).toHaveLength(1)
    expect(pending[0].status).toBe('exhausted')
    expect(checkInTicket).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['sin red', 0],
    ['timeout', 0],
    ['5xx', 503],
    ['429', 429],
  ])('un corte (%s) no gasta intentos: la cola no se agota en un apagón', async (_label, status) => {
    pending.push({ ...ticketEntry('a'), attemptCount: CHECKIN_SYNC.maxAttempts - 1 })
    checkInTicket.mockRejectedValue(apiError(status, status === 0 ? { timeoutMs: 4_000 } : {}))

    for (let round = 0; round < 5; round += 1) {
      pending[0].nextAttemptAt = null
      const [result] = await syncPendingCheckins({ now: 1_000 })
      expect(result.outcome).toBe('retry')
    }

    expect(pending[0].status).toBe('pending')
    expect(pending[0].attemptCount).toBe(CHECKIN_SYNC.maxAttempts - 1)
    expect(pending[0].transientCount).toBe(5)
  })

  it('manda la hora del escaneo offline (offlineScannedAt) en entradas e inscripciones', async () => {
    const queuedAt = '2026-12-05T10:00:00.000Z'
    pending.push(
      { ...ticketEntry('t'), eventSlug: 'pitbull', queuedAt },
      { localId: 'r', kind: 'registration', registrationId: 'reg-1', gate: 'P', eventSlug: 'pitbull', queuedAt },
    )
    checkInTicket.mockResolvedValue(admitted)
    checkInRegistration.mockResolvedValue(admitted)

    await syncPendingCheckins({ eventSlug: 'pitbull', now: Date.parse('2026-12-05T11:00:00.000Z') })

    expect(checkInTicket).toHaveBeenCalledWith('qr-t', 'Puerta 1', {
      eventSlug: 'pitbull',
      offlineScannedAt: queuedAt,
      timeoutMs,
    })
    expect(checkInRegistration).toHaveBeenCalledWith('reg-1', 'P', {
      eventSlug: 'pitbull',
      offlineScannedAt: queuedAt,
      timeoutMs,
    })
  })

  it.each([
    ['sin red', 0],
    ['5xx', 503],
  ])('un corte (%s) frena la pasada: el resto espera la próxima en vez de colgar la red', async (_label, status) => {
    pending.push(ticketEntry('a'), ticketEntry('b'), ticketEntry('c'), ticketEntry('d'))
    checkInTicket.mockRejectedValue(apiError(status))

    const results = await syncPendingCheckins({ now: 1_000, concurrency: 1 })

    expect(checkInTicket).toHaveBeenCalledTimes(1)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ localId: 'a', outcome: 'retry', transient: true })
    expect(pending).toHaveLength(4)
  })

  it('PLU06 de esta misma cuenta al reenviar la cola: era el propio ingreso, queda sincronizado', async () => {
    pending.push({ ...ticketEntry('a'), queuedAt: '2026-12-05T09:59:00.000Z' })
    checkInTicket.mockRejectedValue(
      apiError(409, {
        code: 'PLU06',
        alreadyUsed: true,
        checkIn: { at: '2026-12-05T10:00:00.000Z', gate: 'Puerta 1', byCurrentAccount: true },
      }),
    )

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('ok')
    expect(conflicts).toHaveLength(0)
    expect(noteSyncJournal).toHaveBeenCalledWith(expect.objectContaining({ localId: 'a', status: 'synced' }))
  })

  // t5-5: el servidor ahora dice también si fue este teléfono. La misma cuenta
  // en otro teléfono, aunque sea a la misma hora del envío, es un doble ingreso.
  it('PLU06 de esta cuenta pero de otro teléfono, a la hora del envío: es conflicto', async () => {
    pending.push({ ...ticketEntry('a'), queuedAt: '2026-12-05T09:59:00.000Z' })
    checkInTicket.mockRejectedValue(
      apiError(409, {
        code: 'PLU06',
        alreadyUsed: true,
        checkIn: { at: '2026-12-05T10:00:00.000Z', gate: 'Puerta 1', byCurrentAccount: true, byThisDevice: false },
      }),
    )

    const [result] = await syncPendingCheckins()

    expect(result.outcome).not.toBe('ok')
    expect(conflicts).toHaveLength(1)
  })

  // Auditoría 09/12 (A-04): el servidor solo dice "fue esta cuenta", y la
  // cuenta puede estar en otro teléfono. Sin un envío propio cerca de esa
  // hora, el PLU06 es otro escaneo del mismo QR: un doble ingreso.
  it('PLU06 de esta misma cuenta registrado mucho después del escaneo y sin envío previo: es conflicto, no "sincronizado"', async () => {
    pending.push({ ...ticketEntry('a'), queuedAt: '2026-12-05T20:00:00.000Z' })
    checkInTicket.mockRejectedValue(
      apiError(409, {
        code: 'PLU06',
        alreadyUsed: true,
        // Otro teléfono de la misma cuenta lo registró 7 minutos después.
        checkIn: { at: '2026-12-05T20:07:00.000Z', gate: 'Puerta 2', byCurrentAccount: true },
      }),
    )

    const [result] = await syncPendingCheckins()

    expect(result).toMatchObject({ outcome: 'conflict', reason: 'PLU06' })
    expect(conflicts).toHaveLength(1)
    expect(noteSyncJournal).toHaveBeenCalledWith(expect.objectContaining({ localId: 'a', status: 'conflict' }))
  })

  it('PLU06 de esta misma cuenta entre los envíos que quedaron sin respuesta: era el propio ingreso', async () => {
    pending.push({ ...ticketEntry('a'), queuedAt: '2026-12-05T20:00:00.000Z' })
    // Primer envío a las 20:30: se corta la red después de que el servidor guardó.
    vi.setSystemTime(new Date('2026-12-05T20:30:00.000Z'))
    checkInTicket.mockRejectedValueOnce(apiError(0))
    const [first] = await syncPendingCheckins()
    expect(first).toMatchObject({ outcome: 'retry', transient: true })
    expect(pending[0]).toMatchObject({
      firstSentAt: '2026-12-05T20:30:00.000Z',
      lastSentAt: '2026-12-05T20:30:00.000Z',
    })

    // Reenvío: el servidor contesta con el ingreso que guardó en ese envío.
    vi.setSystemTime(new Date('2026-12-05T20:40:00.000Z'))
    checkInTicket.mockRejectedValueOnce(
      apiError(409, {
        code: 'PLU06',
        alreadyUsed: true,
        checkIn: { at: '2026-12-05T20:29:57.000Z', gate: 'Puerta 1', byCurrentAccount: true },
      }),
    )
    const [second] = await syncPendingCheckins()
    vi.useRealTimers()

    expect(second.outcome).toBe('ok')
    expect(conflicts).toHaveLength(0)
  })

  it('PLU06 de esta misma cuenta fuera de la ventana de los envíos propios: conflicto aunque haya habido un envío', async () => {
    pending.push({
      ...ticketEntry('a'),
      queuedAt: '2026-12-05T20:00:00.000Z',
      firstSentAt: '2026-12-05T20:30:00.000Z',
      lastSentAt: '2026-12-05T20:30:00.000Z',
    })
    checkInTicket.mockRejectedValue(
      apiError(409, {
        code: 'PLU06',
        alreadyUsed: true,
        // Registrado 15 minutos antes del primer envío de este teléfono.
        checkIn: { at: '2026-12-05T20:15:00.000Z', gate: 'Puerta 2', byCurrentAccount: true },
      }),
    )

    const [result] = await syncPendingCheckins()

    expect(result).toMatchObject({ outcome: 'conflict', reason: 'PLU06' })
    expect(conflicts).toHaveLength(1)
  })

  it('regresión: operation_pending no cierra la entrada; se reintenta con la misma clave', async () => {
    const { forgetLocalAdmission } = await import('../src/lib/offlineCheckinDb.js')
    forgetLocalAdmission.mockClear()
    pending.push({ ...ticketEntry('a1b2c3d4-op'), queuedAt: '2026-12-05T10:00:00.000Z' })
    checkInTicket.mockRejectedValue(apiError(409, { code: 'operation_pending' }))

    const [result] = await syncPendingCheckins()

    expect(result).toMatchObject({ outcome: 'retry', transient: true })
    expect(pending).toHaveLength(1)
    expect(pending[0].status).toBe('pending')
    expect(conflicts).toHaveLength(0)
    expect(forgetLocalAdmission).not.toHaveBeenCalled()
  })

  it('regresión: idempotency_conflict queda a revisión sin levantar la marca local', async () => {
    const { forgetLocalAdmission } = await import('../src/lib/offlineCheckinDb.js')
    forgetLocalAdmission.mockClear()
    pending.push(ticketEntry('a'))
    checkInTicket.mockRejectedValue(apiError(409, { code: 'idempotency_conflict' }))

    const [result] = await syncPendingCheckins()

    expect(result).toMatchObject({ outcome: 'conflict', reason: 'idempotency_conflict' })
    expect(conflicts).toHaveLength(1)
    expect(forgetLocalAdmission).not.toHaveBeenCalled()
  })

  it('regresión: con el motor, un PLU06 de esta cuenta es otro teléfono (el propio vuelve como replay)', async () => {
    pending.push({ ...ticketEntry('a'), queuedAt: '2026-12-05T09:59:00.000Z' })
    checkInTicket.mockRejectedValue(
      apiError(409, {
        code: 'PLU06',
        alreadyUsed: true,
        checkIn: { at: '2026-12-05T10:00:00.000Z', gate: 'Puerta 1', byCurrentAccount: true },
        accreditation: { outcome: 'ALREADY_CHECKED_IN', replayed: false, retryable: false },
      }),
    )

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('conflict')
    expect(conflicts).toHaveLength(1)
  })

  // t5-6: con el motor, el propio ingreso registrado con otra clave (el
  // escaneo en vivo que quedó en duda y pasó a la cola) salía como conflicto:
  // la persona del puesto veía un doble ingreso que no existió.
  describe('motor encendido: el propio ingreso con otra clave', () => {
    const engineConflict = (checkIn) =>
      apiError(409, {
        code: 'PLU06',
        alreadyUsed: true,
        checkIn,
        accreditation: { outcome: 'ALREADY_CHECKED_IN', replayed: false, retryable: false },
      })
    const AT = { at: '2026-12-05T10:00:00.000Z', gate: 'Puerta 1', byCurrentAccount: true }

    it('confirmado por el servidor como de este teléfono, a la hora del escaneo: sincronizado', async () => {
      pending.push({ ...ticketEntry('a'), queuedAt: '2026-12-05T10:00:20.000Z' })
      checkInTicket.mockRejectedValue(engineConflict({ ...AT, byThisDevice: true }))

      const [result] = await syncPendingCheckins()

      expect(result.outcome).toBe('ok')
      expect(conflicts).toHaveLength(0)
    })

    it('de este teléfono pero horas antes del escaneo: es otro ingreso, conflicto', async () => {
      pending.push({ ...ticketEntry('a'), queuedAt: '2026-12-05T18:00:00.000Z' })
      checkInTicket.mockRejectedValue(engineConflict({ ...AT, byThisDevice: true }))

      expect((await syncPendingCheckins())[0].outcome).toBe('conflict')
    })

    it.each([
      ['sin dato del teléfono', undefined],
      ['otro teléfono', false],
    ])('%s: sigue siendo conflicto', async (_label, byThisDevice) => {
      pending.push({ ...ticketEntry('a'), queuedAt: '2026-12-05T10:00:20.000Z' })
      checkInTicket.mockRejectedValue(engineConflict({ ...AT, byThisDevice }))

      expect((await syncPendingCheckins())[0].outcome).toBe('conflict')
      expect(conflicts).toHaveLength(1)
    })
  })

  it('PLU06 de esta cuenta pero ANTERIOR al escaneo offline es un doble ingreso: conflicto', async () => {
    pending.push({ ...ticketEntry('a'), queuedAt: '2026-12-05T18:30:00.000Z' })
    checkInTicket.mockRejectedValue(
      apiError(409, {
        code: 'PLU06',
        alreadyUsed: true,
        checkIn: { at: '2026-12-05T10:00:00.000Z', gate: 'Puerta 1', byCurrentAccount: true },
      }),
    )

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('conflict')
    expect(conflicts).toHaveLength(1)
  })

  it('PLU06 de otra cuenta sigue siendo conflicto', async () => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockRejectedValue(
      apiError(409, {
        code: 'PLU06',
        alreadyUsed: true,
        checkIn: { at: '2026-12-05T10:00:00.000Z', gate: 'Puerta 2', byCurrentAccount: false },
      }),
    )

    const [result] = await syncPendingCheckins()

    expect(result.outcome).toBe('conflict')
  })

  it('PLU17 del servidor deja el ingreso para revisión, no como entrada ni error genérico', async () => {
    pending.push(ticketEntry('a'))
    checkInTicket.mockRejectedValue(apiError(409, { code: 'PLU17' }))

    const [result] = await syncPendingCheckins()

    expect(result).toMatchObject({ outcome: 'rejected', reason: 'offline_review' })
    expect(pending).toHaveLength(0)
    expect(conflicts[0]).toMatchObject({ localId: 'a', reason: 'offline_review' })
  })

  it('un pase por jornadas encolado otro día se manda y queda a revisión por el servidor (PLU17)', async () => {
    pending.push({
      ...ticketEntry('dia1'),
      eventSlug: 'pitbull',
      windowKey: 'event_day:2026-12-05',
      queuedAt: '2026-12-05T22:00:00.000Z',
    })
    checkInTicket.mockRejectedValue(apiError(409, { code: 'PLU17' }))

    const [result] = await syncPendingCheckins({
      eventSlug: 'pitbull',
      now: Date.parse('2026-12-06T12:00:00-03:00'),
    })

    expect(checkInTicket).toHaveBeenCalledWith(
      'qr-dia1',
      'Puerta 1',
      expect.objectContaining({ offlineScannedAt: '2026-12-05T22:00:00.000Z' }),
    )
    expect(result).toMatchObject({ outcome: 'rejected', reason: 'offline_review' })
    expect(pending).toHaveLength(0)
  })

  it('una entrada de una sola vez encolada ayer no se juzga en el cliente', async () => {
    pending.push({
      ...ticketEntry('total'),
      eventSlug: 'pitbull',
      windowKey: 'once_total',
      queuedAt: '2026-12-05T22:00:00.000Z',
    })
    checkInTicket.mockResolvedValue(admitted)

    const [result] = await syncPendingCheckins({
      eventSlug: 'pitbull',
      now: Date.parse('2026-12-06T12:00:00-03:00'),
    })

    expect(result.outcome).toBe('ok')
  })
})

describe('syncPendingCheckins con el transporte del puesto de Seguridad', () => {
  it('usa las rutas del puesto y deja en la cola las excepciones del panel', async () => {
    pending.push(
      { ...ticketEntry('t-1'), eventSlug: 'torneo-a' },
      { ...ticketEntry('t-2'), eventSlug: 'torneo-a', force: 'validity', reason: 'motivo largo' },
    )
    const api = { ticket: vi.fn(async () => admitted), registration: vi.fn() }
    const results = await syncPendingCheckins({ eventSlug: 'torneo-a', api, skipForced: true })
    expect(api.ticket).toHaveBeenCalledOnce()
    expect(api.ticket.mock.calls[0][0]).toMatchObject({ localId: 't-1' })
    expect(checkInTicket).not.toHaveBeenCalled()
    expect(results).toEqual([expect.objectContaining({ localId: 't-1', outcome: 'ok' })])
    expect(pending.map((entry) => entry.localId)).toEqual(['t-2'])
  })
})
