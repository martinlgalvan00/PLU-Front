import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import { ApiError } from '../src/lib/api.js'
import adminEn from '../src/i18n/locales/admin.en.js'
import adminEs from '../src/i18n/locales/admin.es.js'

/**
 * Mesa de acreditación, búsqueda manual (auditoría 07/12):
 *
 * #4  — Un número de entrada tipeado sin `TCK-` (`2412`) también tiene forma
 *       de número de socio pegado (año 2024, serial 12). Se tomaba siempre como
 *       socio, y la entrada 2412 no aparecía nunca. Ahora se busca primero
 *       como entrada de ESTE evento y, si no es ninguna, sigue como socio
 *       (mismo criterio que el DNI de 7-8 dígitos).
 * #10 — Un 403 o un 400 de la búsqueda se mostraba como "no encontrada" con
 *       la pista "ninguna entrada tiene ese código": una mentira al guardia.
 */

const resolveCredentialScan = vi.fn()
const lookupCheckinCredentials = vi.fn()
const findMatchesInAllowlist = vi.fn()
const findInAllowlist = vi.fn()

vi.mock('../src/services/checkinScanService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveCredentialScan: (...args) => resolveCredentialScan(...args),
}))
vi.mock('../src/services/ticketApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  lookupCheckinCredentials: (...args) => lookupCheckinCredentials(...args),
}))
vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  enqueueCheckin: vi.fn(),
  findInAllowlist: (...args) => findInAllowlist(...args),
  findMatchesInAllowlist: (...args) => findMatchesInAllowlist(...args),
  getAllowlist: vi.fn(async () => null),
  downloadAllowlist: vi.fn(async (_eventSlug, data) => data),
  findLocalAdmission: vi.fn(async () => false),
  purgeDoorAllowlists: vi.fn(async () => {}),
}))
vi.mock('../src/services/checkinTelemetry.js', () => ({ reportScanAttempt: vi.fn() }))
vi.mock('../src/lib/checkinFeedback.js', async (importOriginal) => ({
  ...(await importOriginal()),
  playCheckinFeedback: vi.fn(),
}))
vi.mock('../src/services/athleteApi.js', () => ({
  getEventCheckinAllowlist: vi.fn(async () => ({ tickets: [], registrations: [] })),
}))
vi.mock('../src/hooks/useOfflineCheckinSync.js', () => ({
  useOfflineCheckinSync: () => ({
    conflictCount: 0,
    downloadAllowlist: () => {},
    isOnline: true,
    lastDownloadedAt: null,
    lastSyncedAt: null,
    pendingCount: 0,
    refreshCounts: vi.fn(),
    syncIssue: null,
    syncNow: () => {},
    syncing: false,
  }),
}))

const { useCheckInWorkspace, SCAN_VERDICT_META } = await import('../src/hooks/useCheckInWorkspace.js')

const wrapper = ({ children }) => <I18nProvider>{children}</I18nProvider>
const TOKEN = '6f1c1e0e-8f6b-4d7a-9a63-1d3b7b2a9c11'
const TICKET_2412 = {
  kind: 'ticket',
  code: TOKEN,
  ticketCode: 'TCK-00002412',
  name: 'Ana Torres',
  document: '30111222',
  label: 'Entrada general',
  status: 'pagada',
}

function setup() {
  const stable = {
    athletes: [],
    canCheckIn: true,
    eventSlug: 'pitbull-classic-2026',
    onCheckInRegistration: vi.fn(),
    onCheckInTicket: vi.fn(),
    onRefreshTickets: vi.fn(),
    registrations: [],
    tickets: [],
    securityZone: { name: 'Puerta 1', scope: 'gate_tickets' },
  }
  return renderHook(() => useCheckInWorkspace(stable), { wrapper })
}

beforeEach(() => {
  resolveCredentialScan.mockResolvedValue({ kind: 'ticket', outcome: 'ready', qrToken: TOKEN })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe('#4 número de entrada sin TCK- que también parece número de socio', () => {
  it('"2412" busca primero la entrada 2412 de este evento y sigue por el carril del escaneo', async () => {
    lookupCheckinCredentials.mockResolvedValue([TICKET_2412])
    const { result } = setup()

    await act(() => result.current.handleScan('2412'))

    expect(lookupCheckinCredentials).toHaveBeenCalledWith(
      'pitbull-classic-2026',
      { ticketCode: 'TCK-00002412' },
      { timeoutMs: 4_000 },
    )
    await waitFor(() =>
      expect(resolveCredentialScan).toHaveBeenCalledWith(
        expect.objectContaining({ code: TOKEN, type: 'ticket' }),
        expect.anything(),
      ),
    )
    // No se resolvió como el socio "24 12".
    expect(resolveCredentialScan).not.toHaveBeenCalledWith(
      expect.objectContaining({ code: '24 12' }),
      expect.anything(),
    )
  })

  it('si ninguna entrada tiene ese número, sigue como socio "24 12" (no "no encontrada")', async () => {
    lookupCheckinCredentials.mockResolvedValue([])
    const { result } = setup()

    await act(() => result.current.handleScan('2412'))

    expect(lookupCheckinCredentials).toHaveBeenCalledWith(
      'pitbull-classic-2026',
      { ticketCode: 'TCK-00002412' },
      { timeoutMs: 4_000 },
    )
    await waitFor(() =>
      expect(resolveCredentialScan).toHaveBeenCalledWith(
        expect.objectContaining({ code: '24 12' }),
        expect.anything(),
      ),
    )
    expect(result.current.scanResult?.manualQuery).toBeUndefined()
  })

  it('el socio compacto de 5 dígitos ("26865") también prueba la entrada y después el socio', async () => {
    lookupCheckinCredentials.mockResolvedValue([])
    const { result } = setup()

    await act(() => result.current.handleScan('26865'))

    expect(lookupCheckinCredentials).toHaveBeenCalledWith(
      'pitbull-classic-2026',
      { ticketCode: 'TCK-00026865' },
      { timeoutMs: 4_000 },
    )
    await waitFor(() =>
      expect(resolveCredentialScan).toHaveBeenCalledWith(
        expect.objectContaining({ code: '26 865' }),
        expect.anything(),
      ),
    )
  })

  it('sin red y sin lista descargada no se queda en "servicio no disponible": prueba el socio', async () => {
    lookupCheckinCredentials.mockRejectedValue(new ApiError('offline', { status: 0 }))
    findMatchesInAllowlist.mockResolvedValue(null)
    const { result } = setup()

    await act(() => result.current.handleScan('2412'))

    await waitFor(() =>
      expect(resolveCredentialScan).toHaveBeenCalledWith(
        expect.objectContaining({ code: '24 12' }),
        expect.anything(),
      ),
    )
  })

  it('el socio con separador ("24 12", "24-12") no pasa por la búsqueda de entradas', async () => {
    const { result } = setup()

    await act(() => result.current.handleScan('24 12'))
    await act(() => result.current.handleScan('24-12'))

    expect(lookupCheckinCredentials).not.toHaveBeenCalled()
  })

  it('un número que no puede ser socio ("412") sigue yendo directo a la entrada', async () => {
    lookupCheckinCredentials.mockResolvedValue([])
    const { result } = setup()

    await act(() => result.current.handleScan('412'))

    expect(lookupCheckinCredentials).toHaveBeenCalledWith(
      'pitbull-classic-2026',
      { ticketCode: 'TCK-00000412' },
      { timeoutMs: 4_000 },
    )
    expect(result.current.scanResult).toMatchObject({
      outcome: 'not_found',
      manualQuery: { kind: 'ticket_code', ticketCode: 'TCK-00000412' },
    })
  })
})

describe('#10 errores de la búsqueda manual con su veredicto honesto', () => {
  it('un 403 de alcance (cuenta sin acceso al evento) dice que no tiene permiso, no "no encontrada"', async () => {
    lookupCheckinCredentials.mockRejectedValue(
      new ApiError('Esta cuenta no tiene acceso a este evento.', { status: 403, body: { code: 'event_scope' } }),
    )
    const { result } = setup()

    await act(() => result.current.handleScan('TCK-00000412'))

    expect(result.current.scanResult.outcome).toBe('no_event_access')
    expect(result.current.scanResult.manualQuery).toBeUndefined()
    expect(result.current.scanVerdict.tone).toBe('danger')
  })

  it('el 403 de una cuenta por evento (event_not_assigned) también', async () => {
    lookupCheckinCredentials.mockRejectedValue(
      new ApiError('x', { status: 403, body: { code: 'event_not_assigned' } }),
    )
    const { result } = setup()

    await act(() => result.current.handleScan('30.111.222', null, { source: 'manual' }))

    expect(result.current.scanResult.outcome).toBe('no_event_access')
  })

  it('un 400 dice "código inválido", no "no encontrada"', async () => {
    lookupCheckinCredentials.mockRejectedValue(new ApiError('Datos inválidos.', { status: 400, body: {} }))
    const { result } = setup()

    await act(() => result.current.handleScan('TCK-00000412'))

    expect(result.current.scanResult.outcome).toBe('invalid')
    expect(result.current.scanResult.manualQuery).toBeUndefined()
  })

  it('un 403 sin código sigue siendo sesión vencida (igual que el escaneo)', async () => {
    lookupCheckinCredentials.mockRejectedValue(new ApiError('x', { status: 403, body: {} }))
    const { result } = setup()

    await act(() => result.current.handleScan('TCK-00000412'))

    expect(result.current.scanResult.outcome).toBe('session_expired')
  })

  it('un 404 real sigue siendo "no encontrada" con la pista de qué se buscó', async () => {
    lookupCheckinCredentials.mockRejectedValue(new ApiError('x', { status: 404, body: {} }))
    const { result } = setup()

    await act(() => result.current.handleScan('TCK-00000412'))

    expect(result.current.scanResult).toMatchObject({
      outcome: 'not_found',
      manualQuery: { kind: 'ticket_code', ticketCode: 'TCK-00000412' },
    })
  })

  it('el veredicto nuevo tiene ícono y texto en los dos idiomas', () => {
    expect(SCAN_VERDICT_META.no_event_access).toBeDefined()
    expect(adminEs.checkin.scanner.outcome.no_event_access).toEqual(expect.any(String))
    expect(adminEn.checkin.scanner.outcome.no_event_access).toEqual(expect.any(String))
  })
})
