import { describe, expect, it } from 'vitest'
import { buildTeamLive, stationEmail, stationState } from '../src/services/securityTeamLive.js'

const NOW = Date.parse('2026-12-12T15:00:00Z')
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString()

const zones = [
  { id: 'z-gate', name: 'Puerta', scope: 'gate_tickets' },
  { id: 'z-warm', name: 'Entrada en calor', scope: 'athletes_coaches' },
]
const users = [
  { id: 'u1', name: 'Santi Gómez', email: 'santi@pluarg.com.ar', status: 'active', securityZoneId: 'z-gate' },
  { id: 'u2', name: 'Lucía Paz', email: 'lucia@pluarg.com.ar', status: 'active', securityZoneId: 'z-warm' },
  { id: 'u3', name: 'Mica Ruiz', email: 'mica@pluarg.com.ar', status: 'active', securityZoneId: null },
  { id: 'u4', name: 'Beto Díaz', email: 'beto@pluarg.com.ar', status: 'disabled', securityZoneId: 'z-gate' },
]

describe('stationState', () => {
  it('clasifica por antigüedad del último escaneo', () => {
    expect(stationState(ago(1), NOW)).toBe('active')
    expect(stationState(ago(12), NOW)).toBe('idle')
    expect(stationState(ago(90), NOW)).toBe('silent')
    expect(stationState('no-es-fecha', NOW)).toBe('silent')
  })
})

describe('stationEmail', () => {
  it('toma el mail del rótulo "Nombre · mail" y lo normaliza', () => {
    expect(stationEmail({ label: 'Santi Gómez · Santi@PLUARG.com.ar' })).toBe('santi@pluarg.com.ar')
    expect(stationEmail({ label: 'Mesa de acreditación', station: 'station:abc' })).toBe('')
  })

  it('reconoce la etiqueta sin nombre, que el servidor arma como "<uuid>:mail"', () => {
    expect(
      stationEmail({ label: '5b0c2f4e-7a1d-4c53-9d0e-0c1a2b3c4d5e:beto@pluarg.com.ar' }),
    ).toBe('beto@pluarg.com.ar')
  })
})

describe('buildTeamLive', () => {
  const stations = [
    { station: 'a', label: 'Santi Gómez · santi@pluarg.com.ar', lastScanAt: ago(1), scansToday: 40, scansLast15: 12, admittedToday: 36, offlineToday: 2 },
    { station: 'b', label: 'Lucía Paz · lucia@pluarg.com.ar', lastScanAt: ago(20), scansToday: 10, scansLast15: 1, admittedToday: 9, offlineToday: 0 },
    { station: 'c', label: 'Admin · admin@pluarg.com.ar', lastScanAt: ago(3), scansToday: 5, scansLast15: 5, admittedToday: 5, offlineToday: 0 },
    { station: 'd', label: 'Mesa de acreditación', lastScanAt: ago(2), scansToday: 7, scansLast15: 3, admittedToday: 6, offlineToday: 0 },
  ]
  const live = buildTeamLive({ users, zones, stations, serverNow: NOW })

  it('une cada persona con su puesto por mail y ordena a quien escanea primero', () => {
    expect(live.people.map((p) => p.user.id)).toEqual(['u1', 'u2', 'u3', 'u4'])
    expect(live.people[0]).toMatchObject({ state: 'active', admittedToday: 36, offlineToday: 2 })
    expect(live.people[1].state).toBe('idle')
    expect(live.people[2].state).toBe('none')
  })

  it('reparte los ingresos por zona y deja aparte a quien no tiene puesto', () => {
    const gate = live.zones.find((g) => g.zone.id === 'z-gate')
    const warm = live.zones.find((g) => g.zone.id === 'z-warm')
    expect(gate.admittedToday).toBe(36)
    expect(warm.admittedToday).toBe(9)
    expect(live.withoutZone.members.map((p) => p.user.id)).toEqual(['u3'])
  })

  it('no inventa cifras: lo que no se une a una persona queda como "sin vincular"', () => {
    expect(live.unlinked.map((s) => s.station).sort()).toEqual(['c', 'd'])
    expect(live.totals.admittedToday).toBe(36 + 9 + 5 + 6)
    expect(live.totals).toMatchObject({ team: 4, enabled: 3, activeNow: 1 })
  })

  it('una zona que ya no existe cuenta como sin puesto', () => {
    const orphan = buildTeamLive({
      users: [{ ...users[0], securityZoneId: 'z-borrada' }],
      zones,
      stations: [],
      serverNow: NOW,
    })
    expect(orphan.withoutZone.members).toHaveLength(1)
  })
})

describe('buildTeamLive: ritmo de los últimos 15 min (20280128150000)', () => {
  const station = (extra) => ({
    station: 'Santi Gómez · santi@pluarg.com.ar',
    label: 'Santi Gómez · santi@pluarg.com.ar',
    lastScanAt: ago(1),
    scansLast15: 4,
    admittedToday: 10,
    ...extra,
  })

  it('suma los ingresos de los últimos 15 min de cada persona', () => {
    const { people } = buildTeamLive({
      users,
      zones,
      stations: [station({ admittedLast15: 3 }), station({ station: 'otro', admittedLast15: 2 })],
      serverNow: NOW,
    })
    expect(people.find((person) => person.user.id === 'u1').admittedLast15).toBe(5)
  })

  it('con la función anterior queda en null, no en un cero inventado', () => {
    const { people } = buildTeamLive({ users, zones, stations: [station()], serverNow: NOW })
    expect(people.find((person) => person.user.id === 'u1').admittedLast15).toBeNull()
  })
})
