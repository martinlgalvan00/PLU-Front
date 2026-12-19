import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * «Habilitar para hoy»: una entrada pagada rechazada por vigencia (pase de 1
 * día usado el sábado) queda vigente hasta el final de la jornada y el
 * «Registrar ingreso» siguiente va al servidor aunque la ficha traiga la
 * vigencia vieja: decide la base con la excepción ya grabada.
 */

const resolveCredentialScan = vi.fn()
const findInAllowlist = vi.fn()
const enqueueCheckin = vi.fn()
const reportScanAttempt = vi.fn()
const playCheckinFeedback = vi.fn()
let online = true
const refreshCounts = vi.fn()

const enableTicketForToday = vi.fn()
vi.mock('../src/services/ticketApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  enableTicketForToday: (...args) => enableTicketForToday(...args),
}))
vi.mock('../src/services/checkinScanService.js', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveCredentialScan: (...args) => resolveCredentialScan(...args),
}))
vi.mock('../src/lib/offlineCheckinDb.js', async (importOriginal) => ({
  ...(await importOriginal()),
  enqueueCheckin: (...args) => enqueueCheckin(...args),
  findInAllowlist: (...args) => findInAllowlist(...args),
  getAllowlist: vi.fn(async () => null),
  downloadAllowlist: vi.fn(async (_eventSlug, data) => data),
  findLocalAdmission: vi.fn(async () => false),
  purgeDoorAllowlists: vi.fn(async () => {}),
}))
vi.mock('../src/services/checkinTelemetry.js', () => ({
  reportScanAttempt: (...args) => reportScanAttempt(...args),
}))
vi.mock('../src/lib/checkinFeedback.js', async (importOriginal) => ({
  ...(await importOriginal()),
  playCheckinFeedback: (...args) => playCheckinFeedback(...args),
}))
vi.mock('../src/services/athleteApi.js', () => ({
  getEventCheckinAllowlist: vi.fn(async () => ({ tickets: [], registrations: [] })),
}))
vi.mock('../src/hooks/useOfflineCheckinSync.js', () => ({
  useOfflineCheckinSync: () => ({
    conflictCount: 0,
    downloadAllowlist: () => {},
    isOnline: online,
    lastDownloadedAt: null,
    lastSyncedAt: null,
    pendingCount: 0,
    refreshCounts,
    syncIssue: null,
    syncNow: () => {},
    syncing: false,
  }),
}))

const { useCheckInWorkspace } = await import('../src/hooks/useCheckInWorkspace.js')

const wrapper = ({ children }) => <I18nProvider>{children}</I18nProvider>

const EXPIRED = {
  kind: 'ticket',
  outcome: 'expired',
  canCheckIn: false,
  qrToken: 'qr-1',
  status: 'pagada',
  ticket: { id: 'ticket-1', status: 'pagada' },
  row: {
    id: 'tkt-qr-1',
    ticketId: 'ticket-1',
    qrToken: 'qr-1',
    status: 'pagada',
    credentialScopes: ['gate_tickets'],
    validFrom: '2026-12-12T11:00:00.000Z',
    validUntil: '2026-12-13T02:59:59.000Z',
  },
}

function setup(props = {}) {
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
    ...props,
  }
  return renderHook(() => useCheckInWorkspace(stable), { wrapper })
}

beforeEach(() => {
  online = true
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-13T18:30:00.000Z'))
  resolveCredentialScan.mockReset()
  enableTicketForToday.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('«Habilitar para hoy» en el workspace de puerta', () => {
  it('habilita con el motivo y el ingreso siguiente va al servidor con el mismo QR', async () => {
    resolveCredentialScan.mockResolvedValue(EXPIRED)
    enableTicketForToday.mockResolvedValue({ ticket: { id: 'ticket-1' } })
    const onCheckInTicket = vi.fn(async () => ({ outcome: 'ok' }))
    const { result } = setup({ onCheckInTicket })

    await act(async () => result.current.handleScan('qr-1'))
    expect(result.current.scanResult.outcome).toBe('expired')

    await act(async () => result.current.handleEnableToday('Pase usado el sábado'))
    expect(enableTicketForToday).toHaveBeenCalledWith('ticket-1', 'Pase usado el sábado')
    expect(result.current.scanResult).toMatchObject({ enabledToday: true, canCheckIn: true })

    await act(async () => result.current.handleScanCheckIn())
    expect(onCheckInTicket).toHaveBeenCalledWith('qr-1', expect.objectContaining({ eventSlug: 'pitbull-classic-2026' }))
    expect(result.current.scanResult.outcome).toBe('checked_in')
  })

  it('si el servidor no deja, la ficha sigue rechazada y el error sube', async () => {
    resolveCredentialScan.mockResolvedValue(EXPIRED)
    enableTicketForToday.mockRejectedValue(new Error('No tenés permisos para dejar una vigencia individual.'))
    const onCheckInTicket = vi.fn()
    const { result } = setup({ onCheckInTicket })

    await act(async () => result.current.handleScan('qr-1'))
    await act(async () => {
      await expect(result.current.handleEnableToday('Pase usado el sábado')).rejects.toThrow(/permisos/)
    })
    expect(result.current.scanResult).toMatchObject({ outcome: 'expired', canCheckIn: false })
    expect(result.current.scanResult.enabledToday).toBeUndefined()
    expect(result.current.scanBusy).toBe(false)
  })

  it('sin habilitar, «Registrar ingreso» no se manda con la vigencia vencida', async () => {
    resolveCredentialScan.mockResolvedValue({ ...EXPIRED, canCheckIn: true })
    const onCheckInTicket = vi.fn()
    const { result } = setup({ onCheckInTicket })

    await act(async () => result.current.handleScan('qr-1'))
    await act(async () => result.current.handleScanCheckIn())
    expect(onCheckInTicket).not.toHaveBeenCalled()
  })
})
