import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * «Entrar con un código por mail» es sólo para atletas: el login con código
 * va directo a su ruta, sin probar antes el de staff (que sumaría un fallo a
 * la cuenta de staff del mismo mail). Datos inventados.
 */

const loginRequest = vi.fn()
const meRequest = vi.fn()
const loginAthleteSession = vi.fn()
const verifyAthleteLoginCode = vi.fn()
const fetchAthleteSession = vi.fn()

vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loginRequest: (...args) => loginRequest(...args),
  meRequest: (...args) => meRequest(...args),
}))
vi.mock('../src/services/athleteApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loginAthleteSession: (...args) => loginAthleteSession(...args),
  verifyAthleteLoginCode: (...args) => verifyAthleteLoginCode(...args),
  fetchAthleteSession: (...args) => fetchAthleteSession(...args),
}))

const { useAppData } = await import('../src/hooks/useAppData.js')

const httpError = (status, code) =>
  Object.assign(new Error(`HTTP ${status}`), { status, body: code ? { code } : {} })
const credentials = { email: 'lucia.prueba@plu.test', code: '204718', remember: true }

beforeEach(() => {
  window.localStorage.clear()
  loginRequest.mockReset()
  loginAthleteSession.mockReset()
  verifyAthleteLoginCode.mockReset()
  meRequest.mockReset().mockResolvedValue({ user: null })
  fetchAthleteSession.mockReset().mockRejectedValue(httpError(401))
})

afterEach(cleanup)

async function hook() {
  const rendered = renderHook(() => useAppData())
  await waitFor(() => expect(typeof rendered.result.current.login).toBe('function'))
  return rendered.result
}

describe('login con código por mail', () => {
  it('canjea el código en la ruta de atleta y deja la sesión abierta', async () => {
    verifyAthleteLoginCode.mockResolvedValue({
      user: { role: 'athlete_plu', athleteId: 'atleta-1', name: 'Lucía Prueba' },
    })
    const result = await hook()
    let user
    await act(async () => {
      user = await result.current.login(credentials)
    })
    expect(user.role).toBe('athlete_plu')
    expect(verifyAthleteLoginCode).toHaveBeenCalledWith(credentials)
    expect(loginRequest).not.toHaveBeenCalled()
    expect(loginAthleteSession).not.toHaveBeenCalled()
    await waitFor(() => expect(result.current.session?.role).toBe('athlete_plu'))
  })

  it('un código rechazado llega tal cual a la pantalla', async () => {
    verifyAthleteLoginCode.mockRejectedValue(httpError(400, 'LOGIN_CODE_REJECTED'))
    const result = await hook()
    await expect(result.current.login(credentials)).rejects.toMatchObject({
      status: 400,
      body: { code: 'LOGIN_CODE_REJECTED' },
    })
    expect(loginRequest).not.toHaveBeenCalled()
  })
})
