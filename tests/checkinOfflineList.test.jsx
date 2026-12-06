import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * La tabla de la puerta tiene que salir de la foto local si la red no contesta,
 * y un ingreso desde esa lista tiene que encolarse igual que un escaneo.
 */

const getAllowlist = vi.fn()
const enqueueCheckin = vi.fn(async () => ({ localId: 'local-1' }))
const getEventCheckinAllowlist = vi.fn()
const findInAllowlist = vi.fn(async () => null)
let online = true
const refreshCounts = vi.fn()
const noteSnapshot = vi.fn()

vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  downloadAllowlist: vi.fn(async (_slug, data) => data),
  enqueueCheckin: (...args) => enqueueCheckin(...args),
  findInAllowlist: (...args) => findInAllowlist(...args),
  getAllowlist: (...args) => getAllowlist(...args),
}))

vi.mock('../src/services/athleteApi.js', () => ({
  getEventCheckinAllowlist: (...args) => getEventCheckinAllowlist(...args),
}))

vi.mock('../src/services/checkinTelemetry.js', () => ({
  reportScanAttempt: vi.fn(),
}))

vi.mock('../src/hooks/useOfflineCheckinSync.js', () => ({
  useOfflineCheckinSync: () => ({
    conflictCount: 0,
    downloadAllowlist: () => {},
    failedCount: 0,
    isOnline: online,
    lastDownloadedAt: '2026-10-29T12:00:00.000Z',
    lastSyncedAt: null,
    noteSnapshot,
    pendingCount: 0,
    refreshCounts,
    syncIssue: null,
    syncNow: () => {},
    syncing: false,
  }),
}))

const { useCheckInWorkspace } = await import('../src/hooks/useCheckInWorkspace.js')

const wrapper = ({ children }) => <I18nProvider>{children}</I18nProvider>

const SNAPSHOT = {
  eventSlug: 'pitbull-classic-2026',
  downloadedAt: '2026-10-29T12:00:00.000Z',
  revision: 0,
  tickets: [
    {
      qrToken: 'qr-ana',
      ticketCode: 'TCK-ANA',
      attendeeName: 'Ana Torres',
      attendeeDni: '30111222',
      status: 'pagada',
      credentialScopes: ['gate_tickets'],
    },
  ],
  registrations: [],
}

function setup({ securityZone = { name: 'Puerta 1', scope: 'gate_tickets' } } = {}) {
  return renderHook(
    () =>
      useCheckInWorkspace({
        athletes: [],
        canCheckIn: true,
        eventSlug: 'pitbull-classic-2026',
        onCheckInRegistration: vi.fn(),
        onCheckInTicket: vi.fn(),
        onRefreshTickets: vi.fn(),
        registrations: [],
        securityZone,
        tickets: [],
      }),
    { wrapper },
  )
}

beforeEach(() => {
  online = true
  getAllowlist.mockReset()
  enqueueCheckin.mockClear()
  getEventCheckinAllowlist.mockReset()
  refreshCounts.mockReset()
  findInAllowlist.mockReset()
  findInAllowlist.mockResolvedValue(null)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('lista offline de la puerta', () => {
  // El torneo terminó ayer: la ventana ya cerró.
  const PAST_WINDOW = {
    validFrom: '2020-03-07T03:00:00.000Z',
    validUntil: '2020-03-09T03:00:00.000Z',
    firstDay: '2020-03-07',
    lastDay: '2020-03-08',
  }
  const COMPETITOR = {
    registrationId: 'reg-bruno',
    athleteName: 'Bruno Díaz',
    documentLast4: '9888',
    status: 'confirmada',
  }

  it('sin señal, un competidor fuera de las fechas del torneo no queda habilitado', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    getAllowlist.mockResolvedValue({
      ...SNAPSHOT,
      registrations: [COMPETITOR],
      competitorDoorWindow: PAST_WINDOW,
    })
    getEventCheckinAllowlist.mockRejectedValue(new Error('offline'))
    findInAllowlist.mockResolvedValue({ kind: 'registration', entry: COMPETITOR, doorWindow: PAST_WINDOW })
    const { result } = setup({ securityZone: null })

    await waitFor(() => {
      expect(result.current.rows.some((row) => row.name === 'Bruno Díaz')).toBe(true)
    })
    const row = result.current.rows.find((item) => item.name === 'Bruno Díaz')
    expect(row.doorWindow).toEqual(PAST_WINDOW)
    expect(result.current.canAdmitRow({ ...row, status: 'pagada' })).toBe(false)

    await act(async () => {
      await result.current.handleScan('6a1f8c2e-7b3d-4e5f-9a0b-1c2d3e4f5a6b')
    })
    await waitFor(() => expect(result.current.scanResult?.kind).toBe('registration'))
    expect(result.current.scanResult).toMatchObject({ outcome: 'expired', canCheckIn: false })
    expect(result.current.scanResult.row.doorWindow).toEqual(PAST_WINDOW)
  })

  it('muestra la foto local si la red falla', async () => {
    getAllowlist.mockResolvedValue(SNAPSHOT)
    getEventCheckinAllowlist.mockRejectedValue(new Error('offline'))
    const { result } = setup()

    await waitFor(() => {
      expect(result.current.rows.some((row) => row.name === 'Ana Torres')).toBe(true)
    })
  })

  it('ingresar desde la lista sin red encola el QR', async () => {
    online = false
    getAllowlist.mockResolvedValue(null)
    getEventCheckinAllowlist.mockRejectedValue(new Error('offline'))
    const { result } = setup()

    await act(async () => {
      await result.current.handleCheckIn({
        id: 'tkt-qr-ana',
        type: 'espectador',
        qrToken: 'qr-ana',
        status: 'pagada',
        credentialScopes: ['gate_tickets'],
      })
    })

    expect(enqueueCheckin).toHaveBeenCalledWith(
      expect.objectContaining({
        eventSlug: 'pitbull-classic-2026',
        kind: 'ticket',
        qrToken: 'qr-ana',
        gate: 'Puerta 1',
      }),
    )
  })
})
