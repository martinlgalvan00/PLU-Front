import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Login desde la puerta (con `eventSlug`): un acceso o una invitación
 * vencidos tienen que llegar a la pantalla como lo que son. Antes caían al
 * login de atleta: se leía "credenciales inválidas" o, con la clave de
 * atleta, quedaba una sesión de ATLETA en la puerta (auditoría 10/12).
 */

const loginRequest = vi.fn()
const meRequest = vi.fn()
const loginAthleteSession = vi.fn()
const fetchAthleteSession = vi.fn()

vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loginRequest: (...args) => loginRequest(...args),
  meRequest: (...args) => meRequest(...args),
}))
vi.mock('../src/services/athleteApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loginAthleteSession: (...args) => loginAthleteSession(...args),
  fetchAthleteSession: (...args) => fetchAthleteSession(...args),
}))

const { useAppData } = await import('../src/hooks/useAppData.js')

const httpError = (status, code) =>
  Object.assign(new Error(`HTTP ${status}`), { status, body: code ? { code } : {} })
const door = { email: 'guardia@example.com', password: 'clave', eventSlug: 'pitbull' }

beforeEach(() => {
  window.localStorage.clear()
  loginRequest.mockReset()
  loginAthleteSession.mockReset()
  meRequest.mockReset().mockResolvedValue({ user: null })
  fetchAthleteSession.mockReset().mockRejectedValue(httpError(401))
  loginAthleteSession.mockResolvedValue({ user: { id: 'atleta-1', role: 'athlete_plu' } })
})

afterEach(cleanup)

async function hook() {
  const rendered = renderHook(() => useAppData())
  await waitFor(() => expect(typeof rendered.result.current.login).toBe('function'))
  return rendered.result
}

describe('login desde la puerta', () => {
  it.each(['security_access_expired', 'temp_password_expired'])(
    'con %s muestra ese aviso y no entra como atleta',
    async (code) => {
      loginRequest.mockRejectedValue(httpError(401, code))
      const result = await hook()
      await expect(result.current.login(door)).rejects.toMatchObject({ body: { code } })
      expect(loginAthleteSession).not.toHaveBeenCalled()
    },
  )

  it('con un 401 común sigue probando la clave de atleta', async () => {
    loginRequest.mockRejectedValue(httpError(401))
    const result = await hook()
    await result.current.login(door)
    expect(loginAthleteSession).toHaveBeenCalledTimes(1)
  })
})
