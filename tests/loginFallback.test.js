import { describe, expect, it } from 'vitest'
import { shouldTryAthleteLogin } from '../src/lib/loginFallback.js'

const door = { email: 'guardia@plu.test', password: 'x', eventSlug: 'pitbull-classic-2026' }
const general = { email: 'ana@plu.test', password: 'x' }
const fail = (status, code) => ({ status, body: code ? { code } : {} })

describe('shouldTryAthleteLogin', () => {
  it('desde /acceder, un 401 o un 429 del staff prueba la cuenta de atleta', () => {
    expect(shouldTryAthleteLogin(fail(401), general)).toBe(true)
    expect(shouldTryAthleteLogin(fail(429), general)).toBe(true)
  })

  it('otros errores (red, 5xx) se muestran tal cual', () => {
    expect(shouldTryAthleteLogin(fail(503), general)).toBe(false)
    expect(shouldTryAthleteLogin(new TypeError('fetch failed'), door)).toBe(false)
  })

  it('desde la puerta, un acceso o una invitación vencidos no caen al atleta', () => {
    // Antes caía: "credenciales inválidas", o una sesión de atleta en la puerta.
    expect(shouldTryAthleteLogin(fail(401, 'security_access_expired'), door)).toBe(false)
    expect(shouldTryAthleteLogin(fail(401, 'temp_password_expired'), door)).toBe(false)
  })

  it('desde la puerta, un 429 se muestra tal cual', () => {
    expect(shouldTryAthleteLogin(fail(429), door)).toBe(false)
  })

  it('desde la puerta, un 401 común sigue probando la clave de atleta', () => {
    expect(shouldTryAthleteLogin(fail(401), door)).toBe(true)
    expect(shouldTryAthleteLogin(fail(401, 'event_scope_mismatch'), door)).toBe(true)
  })
})
