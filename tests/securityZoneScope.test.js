import { describe, expect, it } from 'vitest'
import {
  GATE_CONTROL_SCOPE,
  checkinZoneScope,
  enteredToday,
  isGateControl,
  verifiesTodaysEntry,
} from '../shared/securityZoneScope.js'

describe('zona "control de ingreso" (segunda puerta)', () => {
  it('para validar y registrar ingresos es la puerta general', () => {
    expect(checkinZoneScope(GATE_CONTROL_SCOPE)).toBe('gate_tickets')
    expect(checkinZoneScope('athletes_coaches')).toBe('athletes_coaches')
    expect(checkinZoneScope(null)).toBeNull()
  })

  it('se reconoce por su alcance, no por el nombre del puesto', () => {
    expect(isGateControl('gate_control')).toBe(true)
    expect(isGateControl('gate_tickets')).toBe(false)
    expect(isGateControl(null)).toBe(false)
  })

  it('"entró hoy" es el día de la sede (Argentina), no el del servidor', () => {
    // 12/12 23:30 en Argentina = 13/12 02:30 UTC: sigue siendo el 12 en la sede.
    const now = new Date('2026-12-13T02:40:00Z')
    expect(enteredToday('2026-12-13T02:30:00Z', now)).toBe(true)
    expect(enteredToday('2026-12-12T12:00:00Z', now)).toBe(true)
    // El 11 a la noche en la sede ya es otro día.
    expect(enteredToday('2026-12-12T02:00:00Z', now)).toBe(false)
  })

  it('sin hora del ingreso anterior no se afirma que entró hoy', () => {
    expect(enteredToday(null)).toBe(false)
    expect(enteredToday('no-es-una-fecha')).toBe(false)
  })

  it('el pesaje también reconoce a quien ya entró hoy; la puerta principal no', () => {
    expect(verifiesTodaysEntry('gate_control')).toBe(true)
    expect(verifiesTodaysEntry('athletes_only')).toBe(true)
    expect(verifiesTodaysEntry('gate_tickets')).toBe(false)
    expect(verifiesTodaysEntry('athletes_coaches')).toBe(false)
    expect(verifiesTodaysEntry(null)).toBe(false)
  })
})
