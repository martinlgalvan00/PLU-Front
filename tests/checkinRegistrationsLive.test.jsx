import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * La puerta escucha `registrations-changed` en `event-checkin:<slug>`
 * (20271209100000): una inscripción dada de baja, una tanda movida o un QR
 * regenerado tienen que llegar a la lista en segundos, no a los 30 s del
 * sondeo. Y si el socket se cayó, al volver se relee una vez.
 */

const handlers = new Map()
let onStatus = null
const channel = {
  on: vi.fn((_type, { event }, handler) => {
    handlers.set(event, handler)
    return channel
  }),
  subscribe: vi.fn((callback) => {
    onStatus = callback
    return channel
  }),
}
const fakeClient = { channel: vi.fn(() => channel), removeChannel: vi.fn(async () => {}) }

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
    downloadAllowlist: () => {},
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

function setup(props = {}) {
  const stable = {
    athletes: [],
    canCheckIn: true,
    eventSlug: SLUG,
    onCheckInRegistration: vi.fn(),
    onCheckInTicket: vi.fn(),
    onRefreshTickets: vi.fn(),
    onRefreshRegistrations: vi.fn(),
    registrations: [],
    tickets: [],
    ...props,
  }
  renderHook(() => useCheckInWorkspace(stable), { wrapper })
  return stable
}

async function settle(ms = 0) {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    if (ms) await vi.advanceTimersByTimeAsync(ms)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  __resetRealtimeTopics()
  handlers.clear()
  onStatus = null
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('aviso de inscripciones en la puerta', () => {
  it('relee la lista ante un cambio de inscripción del evento', async () => {
    const props = setup()
    await settle()
    expect(fakeClient.channel).toHaveBeenCalledWith(`event-checkin:${SLUG}`, expect.anything())
    const before = props.onRefreshTickets.mock.calls.length

    fire('registrations-changed', { payload: { eventSlug: SLUG } })
    await settle(1_100)

    expect(props.onRefreshTickets.mock.calls.length).toBeGreaterThan(before)
    // Sin padrón del panel (cuenta de seguridad) no hay nada más que releer.
    expect(props.onRefreshRegistrations).not.toHaveBeenCalled()
  })

  it('con el padrón del panel cargado, también lo relee', async () => {
    const props = setup({
      athletes: [{ id: 'ath-1', fullName: 'Atleta Uno' }],
      registrations: [{ id: 'reg-1', athleteId: 'ath-1', eventSlug: SLUG, status: 'aprobada' }],
    })
    await settle()

    fire('registrations-changed', { payload: { eventSlug: SLUG } })
    await settle(1_100)

    expect(props.onRefreshRegistrations).toHaveBeenCalledWith({ silent: true })
  })

  it('descarta un aviso de otro evento o con datos de más', async () => {
    const props = setup()
    await settle()
    const before = props.onRefreshTickets.mock.calls.length

    fire('registrations-changed', { payload: { eventSlug: 'otro' } })
    fire('registrations-changed', { payload: { eventSlug: SLUG, dni: '30111222' } })
    await settle(6_000)

    expect(props.onRefreshTickets.mock.calls.length).toBe(before)
  })

  it('al reconectar el socket relee una vez, no en la primera conexión', async () => {
    const props = setup()
    await settle()
    const before = props.onRefreshTickets.mock.calls.length

    onStatus('SUBSCRIBED')
    await settle(1_100)
    expect(props.onRefreshTickets.mock.calls.length).toBe(before)

    onStatus('CHANNEL_ERROR')
    onStatus('SUBSCRIBED')
    await settle(1_100)
    expect(props.onRefreshTickets.mock.calls.length).toBe(before + 1)
  })
})
