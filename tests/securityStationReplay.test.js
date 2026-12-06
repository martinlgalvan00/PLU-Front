import { describe, expect, it } from 'vitest'
import { STATION_REPLAY_WINDOW_MS, resolveStationReplay } from '../src/services/securityStation.js'

const NOW = Date.parse('2026-12-12T15:00:30Z')
const CODE = 'ABC-DEF'

function alreadyUsed(previous = {}) {
  return {
    outcome: 'already_used',
    person: { kind: 'ticket', name: 'Persona Ficticia' },
    previous: { at: '2026-12-12T15:00:20Z', gate: 'Principal', byCurrentAccount: true, ...previous },
    serverNow: '2026-12-12T15:00:30Z',
    closesAt: null,
  }
}

describe('resolveStationReplay: la respuesta perdida no deja afuera al titular', () => {
  it('el reintento del código en duda, acreditado por esta cuenta hace instantes, es un ingreso', () => {
    const resolved = resolveStationReplay(alreadyUsed(), { code: CODE, at: NOW - 8000 }, CODE, NOW)
    expect(resolved).toMatchObject({ outcome: 'checked_in', replayed: true })
    expect(resolved.person.name).toBe('Persona Ficticia')
    expect(resolved.previous).toBeUndefined()
  })

  it('sin un escaneo en duda, un ya usado sigue siendo ya usado', () => {
    expect(resolveStationReplay(alreadyUsed(), null, CODE, NOW).outcome).toBe('already_used')
  })

  it('otro código no hereda la duda', () => {
    const pending = { code: 'XYZ-123', at: NOW - 8000 }
    expect(resolveStationReplay(alreadyUsed(), pending, CODE, NOW).outcome).toBe('already_used')
  })

  it('si el ingreso previo lo registró otra cuenta, sale en rojo (captura de pantalla)', () => {
    const pending = { code: CODE, at: NOW - 8000 }
    const result = alreadyUsed({ byCurrentAccount: false })
    expect(resolveStationReplay(result, pending, CODE, NOW).outcome).toBe('already_used')
  })

  it('un ingreso previo viejo no se toma como el reintento', () => {
    const pending = { code: CODE, at: NOW - 8000 }
    const result = alreadyUsed({ at: new Date(NOW - STATION_REPLAY_WINDOW_MS - 1000).toISOString() })
    expect(resolveStationReplay(result, pending, CODE, NOW).outcome).toBe('already_used')
  })

  it('una duda vencida no habilita nada', () => {
    const pending = { code: CODE, at: NOW - STATION_REPLAY_WINDOW_MS - 1 }
    expect(resolveStationReplay(alreadyUsed(), pending, CODE, NOW).outcome).toBe('already_used')
  })

  it('no toca los demás veredictos', () => {
    const pending = { code: CODE, at: NOW - 8000 }
    const notReady = { outcome: 'not_ready', serverNow: '2026-12-12T15:00:30Z' }
    expect(resolveStationReplay(notReady, pending, CODE, NOW)).toBe(notReady)
  })
})
