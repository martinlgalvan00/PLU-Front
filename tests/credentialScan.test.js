import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  normalizeAuditEntry,
  auditActionTone,
  relatedEntityIds,
} from '../src/services/auditService.js'
import {
  athleteDoorWindowOutcome,
  canAdmitCheckinRow,
  registrationCheckinStatus,
  resolveRegistrationScan,
  ticketEntryAllowance,
} from '../src/services/checkinScanService.js'
import { ApiError } from '../src/lib/api.js'
import { parseCredentialScan } from '../src/lib/credentialQr.js'

vi.mock('../src/services/athleteApi.js', () => ({
  getMembershipByCodeOrToken: vi.fn(),
  getStaffMembershipCredential: vi.fn(),
}))

const { getMembershipByCodeOrToken, getStaffMembershipCredential } =
  await import('../src/services/athleteApi.js')

afterEach(() => {
  vi.resetAllMocks()
})

function credential({ checkedInAt = null, documentId } = {}) {
  return {
    athlete: { id: 'ath-1', fullName: 'Ana Torres', documentId },
    membership: { id: 'mem-1', status: 'activa', memberCode: 'PLU-ARG-2026-014' },
    registration: {
      id: 'reg-1',
      status: 'confirmada',
      category: 'Raw',
      division: 'Open',
      checkedInAt,
    },
  }
}

describe('estado de una credencial escaneada', () => {
  it('marca como usada una inscripción que ya registró ingreso', () => {
    // Regresión: la proyección pública no devolvía el check-in, así que
    // `checkedInAt` llegaba siempre null y una credencial ya usada se mostraba
    // lista para ingresar. El rechazo (PLU06) aparecía recién al apretar.
    expect(
      registrationCheckinStatus({ status: 'confirmada', checkedInAt: '2026-08-02T10:00:00Z' }),
    ).toBe('usada')
    expect(registrationCheckinStatus({ status: 'confirmada', checkedInAt: null })).toBe('pagada')
  })

  it('no ofrece marcar ingreso dos veces sobre la misma credencial', async () => {
    getMembershipByCodeOrToken.mockResolvedValue(
      credential({ checkedInAt: '2026-08-02T10:00:00Z' }),
    )

    const result = await resolveRegistrationScan(
      { code: 'PLU-ARG-2026-014', eventSlug: 'pitbull-classic-2026' },
      { defaultEventSlug: 'pitbull-classic-2026' },
    )

    expect(result.outcome).toBe('already_used')
    expect(result.canCheckIn).toBeFalsy()
  })

  it('habilita el ingreso cuando todavía no hubo check-in', async () => {
    getMembershipByCodeOrToken.mockResolvedValue(credential())

    const result = await resolveRegistrationScan(
      { code: 'PLU-ARG-2026-014', eventSlug: 'pitbull-classic-2026' },
      { defaultEventSlug: 'pitbull-classic-2026' },
    )

    expect(result.outcome).toBe('ready')
    expect(result.canCheckIn).toBe(true)
    expect(result.row.memberCode).toBe('PLU-ARG-2026-014')
  })

  it('no habilita el ingreso si el meet pide afiliación y no está vigente', async () => {
    getMembershipByCodeOrToken.mockResolvedValue({
      ...credential(),
      membership: {
        id: 'mem-1',
        status: 'vencida',
        memberCode: 'PLU-ARG-2026-014',
        expirationDate: '2020-01-01',
      },
      registration: {
        id: 'reg-1',
        athleteId: 'ath-1',
        status: 'confirmada',
        requiresMembership: true,
        checkedInAt: null,
      },
    })

    const result = await resolveRegistrationScan(
      { code: 'PLU-ARG-2026-014', eventSlug: 'pitbull-classic-2026' },
      { defaultEventSlug: 'pitbull-classic-2026' },
    )

    expect(result.outcome).toBe('not_ready')
    expect(result.canCheckIn).toBe(false)
    expect(result.status).toBe('needs_membership')
    expect(result.row.status).toBe('needs_membership')
  })
})

describe('la credencial del competidor abre la puerta sólo los días del torneo', () => {
  const doorWindow = {
    validFrom: '2026-12-12T03:00:00.000Z',
    validUntil: '2026-12-14T03:00:00.000Z',
    firstDay: '2026-12-12',
    lastDay: '2026-12-13',
  }

  it('antes del primer día no habilita; después del último, vencida', () => {
    expect(athleteDoorWindowOutcome('ready', doorWindow, new Date('2026-12-11T23:00:00Z'))).toBe(
      'not_yet_valid',
    )
    expect(athleteDoorWindowOutcome('ready', doorWindow, new Date('2026-12-12T03:00:00Z'))).toBe(
      'ready',
    )
    // El límite superior es exclusivo, como en las entradas.
    expect(athleteDoorWindowOutcome('ready', doorWindow, new Date('2026-12-14T03:00:00Z'))).toBe(
      'expired',
    )
  })

  it('sin fechas no restringe, y no pisa un veredicto que dice más', () => {
    expect(athleteDoorWindowOutcome('ready', null, new Date('2030-01-01T00:00:00Z'))).toBe('ready')
    expect(
      athleteDoorWindowOutcome('already_used', doorWindow, new Date('2030-01-01T00:00:00Z')),
    ).toBe('already_used')
    expect(athleteDoorWindowOutcome('not_ready', doorWindow, new Date('2030-01-01T00:00:00Z'))).toBe(
      'not_ready',
    )
  })

  it('el escaneo de staff lo dice antes de tocar Registrar', async () => {
    getStaffMembershipCredential.mockResolvedValue({
      ...credential({ documentId: '40111222' }),
      doorWindow: {
        validFrom: '2020-01-10T03:00:00.000Z',
        validUntil: '2020-01-11T03:00:00.000Z',
        firstDay: '2020-01-10',
        lastDay: '2020-01-10',
      },
    })
    const result = await resolveRegistrationScan(
      { code: 'PLU-ARG-2026-014', eventSlug: 'pitbull-classic-2026' },
      { defaultEventSlug: 'pitbull-classic-2026', staff: true },
    )
    expect(result.outcome).toBe('expired')
    expect(result.canCheckIn).toBe(false)
    expect(result.row.doorWindow.lastDay).toBe('2020-01-10')
    // La lista manual (buscar por DNI y tocar Registrar) aplica la misma barrera.
    expect(canAdmitCheckinRow(result.row, { canCheckIn: true })).toBe(false)
    expect(canAdmitCheckinRow({ ...result.row, doorWindow: null }, { canCheckIn: true })).toBe(true)
  })
})

describe('cuántos ingresos da una entrada de público', () => {
  it('un solo ingreso o uno por jornada, y si le queda el de ahora', () => {
    expect(ticketEntryAllowance({ type: 'espectador', accessUsageMode: 'once_total' })).toEqual({
      perDay: false,
      used: false,
    })
    expect(
      ticketEntryAllowance({
        type: 'espectador',
        accessUsageMode: 'once_per_event_day',
        checkedInAt: '2026-12-12T14:00:00Z',
      }),
    ).toEqual({ perDay: true, used: true })
    expect(ticketEntryAllowance({ type: 'espectador', status: 'usada' }).used).toBe(true)
    expect(ticketEntryAllowance({ type: 'atleta' })).toBeNull()
  })
})

describe('proyección según quién escanea', () => {
  it('el staff pide la proyección con documento para cotejar el DNI físico', async () => {
    getStaffMembershipCredential.mockResolvedValue(credential({ documentId: '30111222' }))

    const result = await resolveRegistrationScan(
      { code: 'PLU-ARG-2026-014', eventSlug: 'pitbull-classic-2026' },
      { defaultEventSlug: 'pitbull-classic-2026', staff: true },
    )

    expect(getStaffMembershipCredential).toHaveBeenCalledWith(
      'PLU-ARG-2026-014',
      'pitbull-classic-2026',
      expect.any(Object),
    )
    expect(getMembershipByCodeOrToken).not.toHaveBeenCalled()
    expect(result.row.document).toBe('30111222')
  })

  it('el código corto busca el número de socio de 8 dígitos y, si no está, el histórico', async () => {
    getStaffMembershipCredential
      .mockRejectedValueOnce(new ApiError('Credencial no encontrada.', { status: 404 }))
      .mockResolvedValueOnce(credential({ documentId: '30111222' }))

    const result = await resolveRegistrationScan(
      { code: '26 14', eventSlug: 'pitbull-classic-2026' },
      { defaultEventSlug: 'pitbull-classic-2026', staff: true },
    )

    expect(getStaffMembershipCredential).toHaveBeenNthCalledWith(
      1,
      'PLU-ARG-2026-00000014',
      'pitbull-classic-2026',
      expect.any(Object),
    )
    expect(getStaffMembershipCredential).toHaveBeenNthCalledWith(
      2,
      'PLU-ARG-2026-014',
      'pitbull-classic-2026',
      expect.any(Object),
    )
    expect(result.row.document).toBe('30111222')
  })

  it('un QR leído como URL se busca por el token, en el evento de la puerta', async () => {
    const token = '11111111-1111-4111-8111-111111111111'
    getMembershipByCodeOrToken.mockResolvedValue(credential())

    const parsed = parseCredentialScan(
      `https://plu.test/?CREDENCIAL=${token.toUpperCase()}&evento=meet-viejo`,
    )
    await resolveRegistrationScan(parsed, { defaultEventSlug: 'pitbull-classic-2026' })

    expect(getMembershipByCodeOrToken).toHaveBeenCalledWith(token, 'pitbull-classic-2026')
  })

  it('sin sesión de staff usa la proyección pública, sin PII', async () => {
    getMembershipByCodeOrToken.mockResolvedValue(credential())

    await resolveRegistrationScan(
      { code: 'PLU-ARG-2026-014', eventSlug: 'pitbull-classic-2026' },
      { defaultEventSlug: 'pitbull-classic-2026' },
    )

    expect(getMembershipByCodeOrToken).toHaveBeenCalled()
    expect(getStaffMembershipCredential).not.toHaveBeenCalled()
  })

  it.each([401, 403])('mantiene el rechazo %s de staff sin usar la proyección pública', async (status) => {
    getStaffMembershipCredential.mockRejectedValue(new ApiError('sin permiso', { status }))

    await expect(resolveRegistrationScan(
      { code: 'PLU-ARG-2026-014', eventSlug: 'pitbull-classic-2026' },
      { defaultEventSlug: 'pitbull-classic-2026', staff: true },
    )).rejects.toMatchObject({ status })
    expect(getMembershipByCodeOrToken).not.toHaveBeenCalled()
  })

  it.each([
    ['gate_tickets', null, 'ready'],
    // Con respuesta del servidor sin el dato de calor (servidor que no lo
    // manda) no se pide internet: el ingreso lo decide la RPC al registrar.
    ['athletes_coaches', null, 'ready'],
    ['athletes_coaches', { allowed: true, coaching: [] }, 'ready'],
    ['athletes_coaches', { allowed: false, coaching: [] }, 'wrong_zone'],
    ['staff_only', null, 'wrong_zone'],
  ])('valida el QR de atleta para %s con el dato de calor %j', async (zoneScope, warmup, outcome) => {
    getStaffMembershipCredential.mockResolvedValue({ ...credential(), warmup })
    const result = await resolveRegistrationScan(
      { code: 'PLU-ARG-2026-014' },
      { defaultEventSlug: 'pitbull-classic-2026', staff: true, zoneScope },
    )
    expect(result).toMatchObject({ outcome, canCheckIn: outcome === 'ready' })
  })

  it('propaga un error real en vez de esconderlo detrás del fallback', async () => {
    getStaffMembershipCredential.mockRejectedValue(new ApiError('boom', { status: 500 }))

    await expect(
      resolveRegistrationScan(
        { code: 'PLU-ARG-2026-014', eventSlug: 'pitbull-classic-2026' },
        { defaultEventSlug: 'pitbull-classic-2026', staff: true },
      ),
    ).rejects.toThrow('boom')
  })
})

describe('normalización de la auditoría', () => {
  it('convierte una fila de domain_audit_logs a la forma del panel', () => {
    const entry = normalizeAuditEntry({
      id: 'log-1',
      action: 'membership.activated',
      entity_type: 'membership',
      entity_id: 'mem-1',
      actor_type: 'webhook',
      actor_id: 'mp-8891',
      metadata: { memberCode: 'PLU-ARG-2026-014', channel: 'mercado_pago' },
      created_at: '2026-08-02T12:00:00.000Z',
    })

    expect(entry).toMatchObject({
      id: 'log-1',
      action: 'membership.activated',
      entityType: 'membership',
      actorType: 'webhook',
      actorId: 'mp-8891',
      tone: 'success',
    })
    // `channel` no está en el resumen: la fila muestra lo operativo y el resto
    // queda en la metadata cruda.
    expect(entry.summary).toEqual([{ field: 'memberCode', value: 'PLU-ARG-2026-014' }])
  })

  it('tolera una acción que todavía no tiene tono ni copy asignados', () => {
    const entry = normalizeAuditEntry({
      id: 'log-2',
      action: 'algo.nuevo',
      entity_type: 'x',
      entity_id: 'y',
      actor_type: 'staff',
      metadata: null,
      created_at: '2026-08-02T12:00:00.000Z',
    })

    expect(entry.tone).toBe('default')
    expect(entry.summary).toEqual([])
    expect(auditActionTone('algo.nuevo')).toBe('default')
  })

  it('marca en rojo las revocaciones de derecho', () => {
    expect(auditActionTone('membership.revoked')).toBe('danger')
    expect(auditActionTone('registration.cancelled')).toBe('danger')
    expect(auditActionTone('membership.expired')).toBe('warning')
  })

  it('arma los ids relacionados de un atleta para una sola consulta', () => {
    const ids = relatedEntityIds({
      athleteId: 'ath-1',
      memberships: [{ id: 'mem-1' }],
      registrations: [{ id: 'reg-1' }, { id: null }],
      payments: [{ id: 'ord-1' }],
    })

    expect(ids).toEqual(['ath-1', 'mem-1', 'reg-1', 'ord-1'])
  })
})
