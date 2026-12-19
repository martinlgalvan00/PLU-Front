import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Puesto de "control de ingreso" (segunda puerta, 12/12): quien ya entró hoy
 * por otra puerta pasa en verde, con o sin señal.
 */

const scanner = vi.hoisted(() => ({ onScan: null, props: {} }))
vi.mock('../src/components/admin/AdminQrScanner.jsx', () => ({
  default: function ScannerStub(props) {
    scanner.onScan = props.onScan
    scanner.props = props
    return <div data-testid="scanner" />
  },
}))

const api = vi.hoisted(() => ({ request: vi.fn(), scans: [] }))
vi.mock('../src/lib/api.js', () => ({
  apiRequest: (...args) => api.request(...args),
  apiGetMeta: vi.fn(async () => ({ data: null, serverNow: null })),
}))

vi.mock('../src/lib/offlineCheckinDb.js', () => ({
  // El escaneo en vivo manda el id del teléfono (t5-5).
  getDeviceId: vi.fn(() => 'puesto-de-prueba'),
  getAllowlist: vi.fn(async () => null),
  findInAllowlist: vi.fn(async () => null),
  withBundleGateSibling: vi.fn((_allowlist, found) => found),
  enqueueCheckin: vi.fn(),
  listPending: vi.fn(async () => []),
  purgeDoorAllowlists: vi.fn(async () => {}),
  reopenExhaustedCheckins: vi.fn(async () => 0),
}))

vi.mock('../src/services/offlineCheckinSync.js', () => ({
  downloadAllowlist: vi.fn(async () => null),
  syncPendingCheckins: vi.fn(async () => ({ synced: 0 })),
}))

vi.mock('../src/lib/checkinFeedback.js', () => ({
  installCheckinAudioUnlock: vi.fn(() => () => {}),
  playCheckinFeedback: vi.fn(),
}))

const { I18nProvider } = await import('../src/i18n/I18nProvider.jsx')
const { ThemeProvider } = await import('../src/providers/ThemeProvider.jsx')
const { default: SecurityStationPage } = await import('../src/pages/SecurityStationPage.jsx')

const CLOSES_AT = new Date(Date.now() + 6 * 3600_000).toISOString()

/** Respuesta del servidor del puesto para cada texto escaneado. */
const station = vi.hoisted(() => ({ response: null, zone: 'gate_control' }))
function serverRoute(path, options = {}) {
  if (options.method === 'POST' && path === '/api/tickets/checkin/station') {
    const body = JSON.parse(options.body)
    api.scans.push(body)
    return station.response ?? { outcome: 'not_found', person: null, previous: null }
  }
  if (path.startsWith('/api/tickets/checkin/station/')) {
    return { closesAt: CLOSES_AT, zoneScope: station.zone, zoneName: 'Puerta 2' }
  }
  throw Object.assign(new Error('sin ruta en el test'), { status: 404 })
}

function setOnline(value) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => value })
}

async function openStation() {
  render(
    <ThemeProvider>
      <I18nProvider>
        <SecurityStationPage eventSlug="pitbull-classic-2026" zoneName="Puerta 2" sessionZone={station.zone} accountId="cuenta-puerta-2" onExit={() => {}} />
      </I18nProvider>
    </ThemeProvider>,
  )
  await screen.findByTestId('scanner')
  await waitFor(() => expect(scanner.onScan).toBeTypeOf('function'))
}

async function scan(text, source) {
  await act(async () => {
    await scanner.onScan(text, {}, { source })
  })
}

const result = () => document.querySelector('.station-result')

beforeEach(() => {
  setOnline(true)
  api.scans = []
  api.request.mockReset()
  api.request.mockImplementation(async (path, options) => serverRoute(path, options))
  window.matchMedia ??= () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
  HTMLMediaElement.prototype.pause = vi.fn()
})

afterEach(() => {
  cleanup()
  scanner.onScan = null
})

describe('puesto de control de ingreso', () => {
  it('con señal: quien entró hoy por la principal sale en verde, con la hora y la puerta', async () => {
    const { playCheckinFeedback } = await import('../src/lib/checkinFeedback.js')
    station.response = {
      outcome: 'entry_verified',
      person: { kind: 'athlete', name: 'Atleta Ficticia', detail: 'Raw · Open' },
      previous: { at: new Date().toISOString(), gate: 'Puerta principal' },
    }
    try {
      await openStation()
      await scan('d4444444-4444-4444-8444-444444444444', 'camera')
      await waitFor(() => expect(result()?.textContent ?? '').toMatch(/atleta · ya ingresó hoy/i))
      expect(result().textContent).toMatch(/va al pesaje/i)
      expect(result().textContent).toMatch(/puerta principal/i)
      expect(result().textContent).toMatch(/atleta ficticia/i)
      expect(document.querySelector('main.checkin-app__station').dataset.outcome).toBe('entry_verified')
      expect(document.querySelector('.station-confirm')).toBeNull()
      expect(playCheckinFeedback).toHaveBeenCalledWith('entry_verified', expect.anything())
    } finally {
      station.response = null
    }
  })

  it('sin señal: un competidor que la lista da por entrado hoy pasa en verde', async () => {
    const db = await import('../src/lib/offlineCheckinDb.js')
    db.getAllowlist.mockResolvedValue({ downloadedAt: new Date().toISOString(), tickets: [], registrations: [] })
    db.findInAllowlist.mockResolvedValue({
      kind: 'registration',
      entry: {
        registrationId: 'c3333333-3333-4333-8333-333333333333',
        athleteName: 'Atleta Ficticia',
        status: 'confirmada',
        checkedInAt: new Date().toISOString(),
      },
    })
    try {
      await openStation()
      setOnline(false)
      await scan('d4444444-4444-4444-8444-444444444444', 'camera')
      await waitFor(() => expect(result()?.textContent ?? '').toMatch(/ya ingresó hoy/i))
      expect(api.scans).toHaveLength(0)
    } finally {
      db.getAllowlist.mockResolvedValue(null)
      db.findInAllowlist.mockResolvedValue(null)
    }
  })

  it('sin señal: una entrada usada otro día sigue sin pasar', async () => {
    const db = await import('../src/lib/offlineCheckinDb.js')
    db.getAllowlist.mockResolvedValue({ downloadedAt: new Date().toISOString(), tickets: [], registrations: [] })
    db.findInAllowlist.mockResolvedValue({
      kind: 'ticket',
      entry: {
        qrToken: 'tok-usada', status: 'pagada', attendeeName: 'Ana Usada',
        checkedInAt: '2026-01-10T15:00:00Z', ticketId: 't-usada',
      },
    })
    try {
      await openStation()
      setOnline(false)
      await scan('tok-usada', 'camera')
      await waitFor(() => expect(result()?.textContent ?? '').not.toBe(''))
      expect(result().textContent).not.toMatch(/puede pasar/i)
      expect(document.querySelector('main.checkin-app__station').dataset.outcome).not.toBe('entry_verified')
    } finally {
      db.getAllowlist.mockResolvedValue(null)
      db.findInAllowlist.mockResolvedValue(null)
    }
  })

  it('una entrada (no atleta) que ya entró hoy sigue diciendo que puede pasar', async () => {
    station.response = {
      outcome: 'entry_verified',
      person: { kind: 'ticket', name: 'Persona Ficticia', credential: 'Espectador' },
      previous: { at: new Date().toISOString(), gate: 'Puerta principal' },
    }
    try {
      await openStation()
      await scan('b2222222-2222-4222-8222-222222222222', 'camera')
      await waitFor(() => expect(result()?.textContent ?? '').toMatch(/ya ingresó hoy · puede pasar/i))
      expect(result().textContent).not.toMatch(/pesaje/i)
    } finally {
      station.response = null
    }
  })
})

describe('pesaje y pase de 1 día (12/12)', () => {
  it('pesaje sin señal: el competidor que entró hoy sale como atleta, no "ya ingresó"', async () => {
    const db = await import('../src/lib/offlineCheckinDb.js')
    db.getAllowlist.mockResolvedValue({ downloadedAt: new Date().toISOString(), tickets: [], registrations: [] })
    db.findInAllowlist.mockResolvedValue({
      kind: 'registration',
      entry: {
        registrationId: 'c3333333-3333-4333-8333-333333333333',
        athleteName: 'Atleta Ficticia',
        status: 'confirmada',
        checkedInAt: new Date().toISOString(),
      },
    })
    station.zone = 'athletes_only'
    try {
      await openStation()
      setOnline(false)
      await scan('d4444444-4444-4444-8444-444444444444', 'camera')
      await waitFor(() => expect(result()?.textContent ?? '').toMatch(/atleta · ya ingresó hoy/i))
      expect(document.querySelector('main.checkin-app__station').dataset.outcome).toBe('entry_verified')
    } finally {
      station.zone = 'gate_control'
      db.getAllowlist.mockResolvedValue(null)
      db.findInAllowlist.mockResolvedValue(null)
    }
  })

  it('pase de 1 día que vuelve otro día: dice cuándo y por dónde se usó, y no pasa', async () => {
    station.zone = 'gate_tickets'
    station.response = {
      outcome: 'expired',
      person: { kind: 'ticket', name: 'Persona Ficticia', credential: 'Espectador' },
      previous: { at: '2026-01-10T13:32:00Z', gate: 'Puerta principal' },
    }
    try {
      await openStation()
      await scan('b2222222-2222-4222-8222-222222222222', 'camera')
      await waitFor(() => expect(result()?.textContent ?? '').toMatch(/ya se usó el sáb 10 ene 10:32/i))
      expect(result().textContent).toMatch(/ingresó el sáb 10 ene 10:32 por puerta principal/i)
      expect(result().textContent).toMatch(/no pasa/i)
      expect(document.querySelector('main.checkin-app__station').dataset.outcome).toBe('expired')
    } finally {
      station.zone = 'gate_control'
      station.response = null
    }
  })
})
