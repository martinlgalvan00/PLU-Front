import { describe, expect, it } from 'vitest'
import {
  WARMUP_REASON,
  describeWarmupAccess,
  normalizeWarmupAccess,
  warmupAdmits,
} from '../src/lib/warmupAccess.js'
import { canAdmitCheckinRow } from '../src/services/checkinScanService.js'
import { pickCompetitorCheckInToday } from '../src/lib/ticketValidityPolicy.js'

const t = (key, vars = {}) =>
  `${key}${Object.keys(vars).length ? ` ${JSON.stringify(vars)}` : ''}`

const coachToday = normalizeWarmupAccess({
  allowed: true,
  reason: 'coach',
  competes_day: '2026-12-13',
  coaching: [
    { registration_id: 'r1', name: 'Lola Atleta', day: '2026-12-12', today: true },
    { registration_id: 'r2', name: 'Pedro', day: '2026-12-13', today: false },
  ],
  check_in: null,
})
const notToday = normalizeWarmupAccess({ reason: 'not_today', coaching: [] })

describe('entrada en calor de un competidor', () => {
  it('normaliza lo que manda la base y descarta lo que no entiende', () => {
    expect(coachToday).toMatchObject({ allowed: true, reason: 'coach', competesDay: '2026-12-13' })
    expect(coachToday.coaching).toHaveLength(2)
    expect(notToday.allowed).toBe(false)
    expect(normalizeWarmupAccess({ reason: 'otra cosa' })).toBeNull()
    expect(normalizeWarmupAccess(null)).toBeNull()
  })

  it('sólo decide en la entrada en calor; sin dato no bloquea', () => {
    expect(warmupAdmits(notToday, 'athletes_coaches')).toBe(false)
    expect(warmupAdmits(notToday, 'gate_tickets')).toBe(true)
    expect(warmupAdmits(notToday, null)).toBe(true)
    expect(warmupAdmits(null, 'athletes_coaches')).toBe(true)
    expect(warmupAdmits(coachToday, 'athletes_coaches')).toBe(true)
  })

  it('la puerta no admite a un competidor en calor el día que no le toca', () => {
    const row = { type: 'atleta', status: 'pagada', warmup: notToday }
    expect(canAdmitCheckinRow(row, { canCheckIn: true, zoneScope: 'athletes_coaches' })).toBe(false)
    expect(canAdmitCheckinRow(row, { canCheckIn: true, zoneScope: 'gate_tickets' })).toBe(true)
    expect(
      canAdmitCheckinRow({ ...row, warmup: coachToday }, { canCheckIn: true, zoneScope: 'athletes_coaches' }),
    ).toBe(true)
  })

  it('la tarjeta dice a quién entrena hoy y a quién otros días', () => {
    const lines = describeWarmupAccess(coachToday, t, 'es-AR')
    expect(lines[0]).toContain('admin.checkin.warmup.coach')
    expect(lines[0]).toContain('Lola Atleta')
    expect(lines[1]).toContain('admin.checkin.warmup.coaching')
    expect(lines[1]).toContain('Pedro')
    expect(lines[1]).not.toContain('Lola')
    expect(notToday.reason).toBe(WARMUP_REASON.NOT_TODAY)
    expect(describeWarmupAccess(notToday, t)).toEqual(['admin.checkin.warmup.notToday'])
  })
})

describe('entrada en calor habilitada por la organización', () => {
  it('pasa todos los días y la tarjeta lo dice', () => {
    const pass = normalizeWarmupAccess({ reason: 'pass', competes_day: '2026-12-13', coaching: [], pass: true })
    expect(pass).toMatchObject({ allowed: true, reason: WARMUP_REASON.PASS })
    expect(warmupAdmits(pass, 'athletes_coaches')).toBe(true)
    expect(describeWarmupAccess(pass, t)).toEqual(['admin.checkin.warmup.pass'])
  })
})

describe('ingreso de hoy de un competidor', () => {
  it('un ingreso a la entrada en calor no cuenta como el de la puerta', () => {
    const now = new Date('2026-12-12T15:00:00.000Z')
    const warm = {
      scanned_at: '2026-12-12T13:00:00.000Z',
      access_window_key: 'warmup:event_day:2026-12-12',
    }
    expect(pickCompetitorCheckInToday([warm], now)).toBeNull()
    const gate = { scanned_at: '2026-12-12T12:00:00.000Z', access_window_key: 'event_day:2026-12-12' }
    expect(pickCompetitorCheckInToday([warm, gate], now)).toBe(gate)
    // Un ingreso viejo sin clave se sigue ubicando por la hora.
    const legacy = { scanned_at: '2026-12-12T12:00:00.000Z', access_window_key: null }
    expect(pickCompetitorCheckInToday([legacy], now)).toBe(legacy)
  })
})
