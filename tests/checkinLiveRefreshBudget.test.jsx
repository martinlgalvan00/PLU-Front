import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Turnos largos con la puerta llena. Un ingreso en otra puerta (`checkin-changed`)
 * cambia la huella de la lista offline: si cada aviso la bajara entera, en el
 * pico todos los teléfonos la descargarían cada ~5 s. Los contadores se releen
 * igual; la lista, como mucho cada 20 s, salvo que el aviso la cambie de verdad
 * (cancelación, inscripción). Y al despertar el teléfono se relee enseguida.
 */

const handlers = new Map()
const channel = {
  on: vi.fn((_type, { event }, handler) => {
    handlers.set(event, handler)
    return channel
  }),
  subscribe: vi.fn(() => channel),
}
const fakeClient = { channel: vi.fn(() => channel), removeChannel: vi.fn(async () => {}) }
const pullAllowlist = vi.fn(async () => null)

vi.mock('../src/lib/supabaseClient.js', () => ({
  isSupabaseConfigured: true,
  getSupabaseClient: async () => fakeClient,
}))
vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  enqueueCheckin: vi.fn(),
  findInAllowlist: vi.fn(async () => null),
  getAllowlist: vi.fn(async () => null),
  downloadAllowlist: vi.fn(async (_eventSlug, data) => data),
  findLocalAdmission: vi.fn(async () => false),
  purgeDoorAllowlists: vi.fn(async () => {}),
}))
vi.mock('../src/services/athleteApi.js', () => ({
  getEventCheckinAllowlist: vi.fn(async () => ({ tickets: [], registrations: [] })),
}))
vi.mock('../src/hooks/useOfflineCheckinSync.js', () => ({
  useOfflineCheckinSync: () => ({
    conflictCount: 0,
    downloadAllowlist: (...args) => pullAllowlist(...args),
    isOnline: true,
    lastDownloadedAt: null,
    lastSyncedAt: null,
    pendingCount: 0,
    refreshCounts: () => {},
    syncIssue: null,
    syncNow: () => {},
    syncing: false,
  }),
}))

const { useCheckInWorkspace } = await import('../src/hooks/useCheckInWorkspace.js')
const { __resetRealtimeTopics } = await import('../src/lib/realtimeTopics.js')

// La puerta escucha el tópico con un comodín (lib/realtimeTopics.js): el aviso
// llega con su nombre en `event`, como lo manda Supabase.
const fire = (event, message) => handlers.get('*')({ event, ...message })

const wrapper = ({ children }) => <I18nProvider>{children}</I18nProvider>
const SLUG = 'torneo-a'

function setup() {
  const props = {
    athletes: [],
    canCheckIn: true,
    eventSlug: SLUG,
    onCheckInRegistration: vi.fn(),
    onCheckInTicket: vi.fn(),
    onRefreshTickets: vi.fn(),
    onRefreshRegistrations: vi.fn(),
    registrations: [],
    tickets: [],
  }
  renderHook(() => useCheckInWorkspace(props), { wrapper })
  return props
}

async function settle(ms = 0) {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    if (ms) await vi.advanceTimersByTimeAsync(ms)
  })
}

async function noticeAndSettle(event) {
  fire(event, { payload: { eventSlug: SLUG } })
  await settle(1_100)
}

beforeEach(() => {
  vi.useFakeTimers()
  __resetRealtimeTopics()
  handlers.clear()
  pullAllowlist.mockClear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('relectura en vivo de la puerta', () => {
  it('una ráfaga de ingresos ajenos relee contadores pero baja la lista como mucho cada 20 s', async () => {
    const props = setup()
    await settle()
    await noticeAndSettle('checkin-changed')
    const pullsAfterFirst = pullAllowlist.mock.calls.length
    const refreshesAfterFirst = props.onRefreshTickets.mock.calls.length

    for (let round = 0; round < 3; round += 1) {
      await settle(5_000)
      await noticeAndSettle('checkin-changed')
    }

    expect(props.onRefreshTickets.mock.calls.length).toBeGreaterThan(refreshesAfterFirst)
    expect(pullAllowlist.mock.calls.length).toBe(pullsAfterFirst)

    await settle(20_000)
    await noticeAndSettle('checkin-changed')
    expect(pullAllowlist.mock.calls.length).toBe(pullsAfterFirst + 1)
  })

  it('una cancelación baja la lista enseguida aunque recién se haya bajado', async () => {
    setup()
    await settle()
    await noticeAndSettle('checkin-changed')
    const pulls = pullAllowlist.mock.calls.length

    await settle(2_000)
    await noticeAndSettle('tickets-changed')

    expect(pullAllowlist.mock.calls.length).toBe(pulls + 1)
  })

  it('al volver a la vista relee enseguida, sin esperar el sondeo', async () => {
    const props = setup()
    await settle()
    const before = props.onRefreshTickets.mock.calls.length

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await settle(1_100)

    expect(props.onRefreshTickets.mock.calls.length).toBe(before + 1)
  })
})
