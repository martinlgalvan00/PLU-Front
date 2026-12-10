import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * El puesto de Seguridad recargado sin señal tiene que volver a abrir con su
 * lista y su cola, no caer al login (que necesita red). Ver
 * src/lib/stationSessionSnapshot.js.
 */

const meRequest = vi.fn()
const fetchAthleteSession = vi.fn()

vi.mock('../src/lib/api.js', async (importOriginal) => ({
  ...(await importOriginal()),
  meRequest: (...args) => meRequest(...args),
}))
vi.mock('../src/services/athleteApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchAthleteSession: (...args) => fetchAthleteSession(...args),
}))

const {
  STATION_SNAPSHOT_KEY,
  STATION_SNAPSHOT_MAX_AGE_MS,
  readStationSessionSnapshot,
  rememberStationSession,
} = await import('../src/lib/stationSessionSnapshot.js')
const { useAppData } = await import('../src/hooks/useAppData.js')

const guard = {
  id: 'u-guardia',
  email: 'guardia@example.com',
  name: 'Guardia Puerta 1',
  role: 'seguridad_plu_arg',
  roleKey: 'seguridad_plu_arg',
  permissions: ['admin.checkin.execute'],
  status: 'active',
  eventId: 'ev-1',
  eventSlug: 'pitbull',
  securityZoneId: 'z-1',
  securityZone: { id: 'z-1', name: 'Puerta 1', scope: 'general' },
}

const networkDown = () => Object.assign(new TypeError('Failed to fetch'), { status: 0 })
const httpError = (status) => Object.assign(new Error(`HTTP ${status}`), { status })

function openAt(path) {
  window.history.replaceState(null, '', path)
}

beforeEach(() => {
  window.localStorage.clear()
  meRequest.mockReset()
  fetchAthleteSession.mockReset()
  fetchAthleteSession.mockRejectedValue(httpError(401))
})

afterEach(() => {
  cleanup()
  openAt('/')
})

describe('copia de la cuenta del puesto', () => {
  it('guarda lo justo, sin mail, y lo devuelve sólo para su evento', () => {
    rememberStationSession(guard, 1_000)
    const raw = window.localStorage.getItem(STATION_SNAPSHOT_KEY)
    expect(raw).not.toContain('guardia@example.com')
    expect(readStationSessionSnapshot('pitbull', 2_000)).toMatchObject({
      id: 'u-guardia',
      eventSlug: 'pitbull',
      securityZone: { name: 'Puerta 1' },
      restoredOffline: true,
    })
    expect(readStationSessionSnapshot('otro-evento', 2_000)).toBeNull()
  })

  it('vence con la lista del teléfono y se borra al cerrar sesión u otra cuenta', () => {
    rememberStationSession(guard, 0)
    expect(readStationSessionSnapshot('pitbull', STATION_SNAPSHOT_MAX_AGE_MS + 1)).toBeNull()

    rememberStationSession(guard, 0)
    rememberStationSession(null)
    expect(readStationSessionSnapshot('pitbull', 1)).toBeNull()

    rememberStationSession(guard, 0)
    rememberStationSession({ ...guard, id: 'admin', role: 'admin_plu_arg' })
    expect(readStationSessionSnapshot('pitbull', 1)).toBeNull()
  })

  it('una restauración sin servidor no pisa ni borra la copia confirmada', () => {
    rememberStationSession(guard, 0)
    rememberStationSession(readStationSessionSnapshot('pitbull', 1), 5)
    expect(JSON.parse(window.localStorage.getItem(STATION_SNAPSHOT_KEY)).savedAt).toBe(0)
  })

  it('no recuerda la cuenta de demostración ni otros roles', () => {
    rememberStationSession({ ...guard, id: 'demo-security' })
    expect(window.localStorage.getItem(STATION_SNAPSHOT_KEY)).toBeNull()
  })
})

describe('recargar el puesto', () => {
  it('con el servidor confirmando la cuenta, la recuerda', async () => {
    openAt('/evento/pitbull/seguridad')
    meRequest.mockResolvedValue({ user: guard })
    const { result } = renderHook(() => useAppData())
    await waitFor(() => expect(result.current.session?.id).toBe('u-guardia'))
    expect(readStationSessionSnapshot('pitbull')).toMatchObject({ id: 'u-guardia' })
  })

  it('sin red, abre el puesto con la cuenta recordada en vez del login', async () => {
    rememberStationSession(guard)
    openAt('/evento/pitbull/seguridad')
    meRequest.mockRejectedValue(networkDown())
    fetchAthleteSession.mockRejectedValue(networkDown())
    const { result } = renderHook(() => useAppData())
    await waitFor(() => expect(result.current.sessionPending).toBe(false))
    expect(result.current.session).toMatchObject({
      id: 'u-guardia',
      role: 'seguridad_plu_arg',
      eventSlug: 'pitbull',
      restoredOffline: true,
    })
  })

  it('con el servidor caído (5xx), también', async () => {
    rememberStationSession(guard)
    openAt('/evento/pitbull/seguridad')
    meRequest.mockRejectedValue(httpError(503))
    const { result } = renderHook(() => useAppData())
    await waitFor(() => expect(result.current.sessionPending).toBe(false))
    expect(result.current.session?.restoredOffline).toBe(true)
  })

  it('un 401 no se saltea: sin cuenta y la copia se descarta', async () => {
    rememberStationSession(guard)
    openAt('/evento/pitbull/seguridad')
    meRequest.mockRejectedValue(httpError(401))
    const { result } = renderHook(() => useAppData())
    await waitFor(() => expect(result.current.sessionPending).toBe(false))
    expect(result.current.session).toBeNull()
  })

  it('fuera de la ruta del puesto, sin red no inventa sesión', async () => {
    rememberStationSession(guard)
    openAt('/')
    meRequest.mockRejectedValue(networkDown())
    fetchAthleteSession.mockRejectedValue(networkDown())
    const { result } = renderHook(() => useAppData())
    await waitFor(() => expect(result.current.sessionPending).toBe(false))
    expect(result.current.session).toBeNull()
  })
})
