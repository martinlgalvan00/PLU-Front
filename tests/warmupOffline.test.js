import { describe, expect, it, vi } from 'vitest'
import { WARMUP_REASON, offlineWarmupAccess } from '../src/lib/warmupAccess.js'
import { buildOfflineScanResult } from '../src/services/offlineScanVerdict.js'

// 12/12/2026 a las 10:00 en Argentina (UTC−3).
const DAY_1 = new Date('2026-12-12T13:00:00.000Z')

vi.mock('../src/lib/doorClock.js', async (original) => ({
  ...(await original()),
  doorDate: () => DAY_1,
}))

const registration = (warmup, extra = {}) => ({
  kind: 'registration',
  entry: {
    registrationId: 'reg-1',
    athleteName: 'Atleta Ficticia',
    status: 'confirmada',
    checkedInAt: null,
    ...(warmup === undefined ? {} : { warmup }),
    ...extra,
  },
})

describe('entrada en calor sin señal (lista con el dato)', () => {
  it('misma regla que registration_warmup_access', () => {
    const at = (warmup) => offlineWarmupAccess(warmup, DAY_1)?.reason
    expect(at({ competesDay: '2026-12-12', coachingDays: [] })).toBe(WARMUP_REASON.COMPETES)
    expect(at({ competesDay: '2026-12-13', coachingDays: ['2026-12-12'] })).toBe(WARMUP_REASON.COACH)
    expect(at({ competesDay: '2026-12-13', coachingDays: [] })).toBe(WARMUP_REASON.NOT_TODAY)
    expect(at({ competesDay: null, coachingDays: [] })).toBe(WARMUP_REASON.NO_SCHEDULE)
    expect(offlineWarmupAccess({ competesDay: '2026-12-13' }, DAY_1).allowed).toBe(false)
    // Excepción de la organización (20280124100000): la lista suma los días del
    // torneo a coachingDays y marca `pass`.
    expect(at({ competesDay: '2026-12-13', coachingDays: ['2026-12-12', '2026-12-13'], pass: true })).toBe(WARMUP_REASON.PASS)
    expect(at({ competesDay: '2026-12-12', coachingDays: ['2026-12-12', '2026-12-13'], pass: true })).toBe(WARMUP_REASON.COMPETES)
    // Un puesto anterior a `pass` la lee como entrenador: igual entra.
    expect(at({ competesDay: '2026-12-13', coachingDays: ['2026-12-12', '2026-12-13'] })).toBe(WARMUP_REASON.COACH)
    // Sin el dato (servidor anterior) no hay con qué decidir.
    expect(offlineWarmupAccess(undefined, DAY_1)).toBeNull()
  })

  it('el día es el de Argentina, no el UTC', () => {
    // 12/12 a las 23:30 en Argentina ya es 13/12 en UTC.
    const lateNight = new Date('2026-12-13T02:30:00.000Z')
    expect(offlineWarmupAccess({ competesDay: '2026-12-12' }, lateNight).reason).toBe(WARMUP_REASON.COMPETES)
  })

  it('compite hoy: el puesto lo deja pasar con la lista', () => {
    const result = buildOfflineScanResult(registration({ competesDay: '2026-12-12', coachingDays: [] }), 'athletes_coaches')
    expect(result.outcome).toBe('ready')
    expect(result.warmup).toMatchObject({ allowed: true, reason: 'competes' })
  })

  it('hoy no compite ni entrena: no abre la entrada en calor', () => {
    const result = buildOfflineScanResult(registration({ competesDay: '2026-12-13', coachingDays: [] }), 'athletes_coaches')
    expect(result.outcome).toBe('wrong_zone')
  })

  it('cuenta su ingreso de hoy a la entrada en calor, no el de la puerta general', () => {
    const passedMainGate = registration(
      { competesDay: '2026-12-12', coachingDays: [], checkedInAt: null },
      { checkedInAt: '2026-12-12T12:00:00.000Z' },
    )
    expect(buildOfflineScanResult(passedMainGate, 'athletes_coaches').outcome).toBe('ready')

    const passedWarmup = registration({
      competesDay: '2026-12-12',
      coachingDays: [],
      checkedInAt: '2026-12-12T12:30:00.000Z',
    })
    expect(buildOfflineScanResult(passedWarmup, 'athletes_coaches').outcome).toBe('already_used')

    // Las marcas locales también van por zona: la de la entrada en calor
    // frena ahí; la de la puerta general, no.
    const admittedHere = registration(
      { competesDay: '2026-12-12', coachingDays: [] },
      { warmupCheckedInLocally: true },
    )
    expect(buildOfflineScanResult(admittedHere, 'athletes_coaches').outcome).toBe('already_used')
    const admittedAtMainGate = registration({ competesDay: '2026-12-12', coachingDays: [] }, { checkedInLocally: true })
    expect(buildOfflineScanResult(admittedAtMainGate, 'athletes_coaches').outcome).toBe('ready')
  })

  it('el ingreso de ayer a la entrada en calor no frena el de hoy (lista de 36 h)', () => {
    // Lista bajada el 12 después de que entró; el 13 entrena a un atleta.
    const DAY_2 = new Date('2026-12-13T13:00:00.000Z')
    const listFromYesterday = {
      competesDay: '2026-12-12',
      coachingDays: ['2026-12-13'],
      checkedInAt: '2026-12-12T12:30:00.000Z',
    }
    const access = offlineWarmupAccess(listFromYesterday, DAY_2)
    expect(access).toMatchObject({ allowed: true, reason: WARMUP_REASON.COACH, checkedInAt: null })
    // El de hoy sí cuenta.
    expect(offlineWarmupAccess({ ...listFromYesterday, checkedInAt: '2026-12-13T12:00:00.000Z' }, DAY_2).checkedInAt)
      .toBe('2026-12-13T12:00:00.000Z')
  })

  it('lista sin el dato: sigue pidiendo conexión', () => {
    expect(buildOfflineScanResult(registration(undefined), 'athletes_coaches').outcome).toBe('needs_online')
  })

  it('la puerta general no cambia', () => {
    const result = buildOfflineScanResult(registration({ competesDay: '2026-12-13' }), 'gate_tickets')
    expect(result.outcome).toBe('ready')
    expect(result.warmup).toBeNull()
  })
})
