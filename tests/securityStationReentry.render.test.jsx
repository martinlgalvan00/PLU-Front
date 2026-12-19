import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Reingreso del día en la puerta principal (20280201100000): quien ya entró
 * HOY sale en ámbar con la hora y la puerta, y «Dejar reingresar» lo deja
 * pasar sin otro ingreso.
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
const station = vi.hoisted(() => ({ response: null, reenter: null, zone: 'gate_tickets' }))
function serverRoute(path, options = {}) {
  if (options.method === 'POST' && path === '/api/tickets/checkin/station') {
    const body = JSON.parse(options.body)
    api.scans.push(body)
    if (body.mode === 'reenter') return station.reenter
    return station.response ?? { outcome: 'not_found', person: null, previous: null }
  }
  if (path.startsWith('/api/tickets/checkin/station/')) {
    return { closesAt: CLOSES_AT, zoneScope: station.zone, zoneName: 'Puerta principal' }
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
        <SecurityStationPage eventSlug="pitbull-classic-2026" zoneName="Puerta principal" sessionZone={station.zone} accountId="cuenta-puerta-1" onExit={() => {}} />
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
  window.scrollBy = vi.fn()
})

afterEach(() => {
  cleanup()
  scanner.onScan = null
})

const person = { kind: 'ticket', name: 'Persona Ficticia', credential: 'GENERAL', detail: 'DNI ···1234' }

describe('puesto: reingreso del día', () => {
  it('ya entró hoy: ámbar con la hora y la puerta, y «Dejar reingresar» lo registra sin ingreso nuevo', async () => {
    const { playCheckinFeedback } = await import('../src/lib/checkinFeedback.js')
    const earlier = new Date(Date.now() - 20 * 60_000).toISOString()
    station.response = { outcome: 'already_used', reentry: true, person, previous: { at: earlier, gate: 'Puerta principal' } }
    station.reenter = {
      outcome: 'reentered',
      person,
      previous: { at: earlier, gate: 'Puerta principal' },
      reentry: { at: new Date().toISOString(), replayed: false },
    }
    try {
      await openStation()
      await scan('b2222222-2222-4222-8222-222222222222', 'camera')
      await waitFor(() => expect(result()?.textContent ?? '').toMatch(/reingreso · entró hoy a las .* por puerta principal/i))
      expect(result().dataset.outcome).toBe('reentry')
      expect(result().textContent).toMatch(/persona ficticia/i)
      expect(result().textContent).toMatch(/···1234/)
      expect(playCheckinFeedback).toHaveBeenCalledWith('reentry', expect.anything())
      const button = screen.getByRole('button', { name: /dejar reingresar/i })
      await act(async () => {
        button.click()
      })
      await waitFor(() => expect(result()?.textContent ?? '').toMatch(/reingreso registrado/i))
      expect(result().dataset.outcome).toBe('reentered')
      const reenter = api.scans.find((sent) => sent.mode === 'reenter')
      expect(reenter).toMatchObject({ code: 'b2222222-2222-4222-8222-222222222222' })
      expect(api.scans.some((sent) => !sent.mode || sent.mode === 'commit')).toBe(false)
      expect(screen.queryByRole('button', { name: /dejar reingresar/i })).toBeNull()
    } finally {
      station.response = null
      station.reenter = null
    }
  })

  it('un «ya ingresó» sin reingreso del servidor sigue en rojo y sin botón', async () => {
    station.response = {
      outcome: 'already_used',
      person,
      previous: { at: new Date(Date.now() - 30 * 3600_000).toISOString(), gate: 'Puerta principal' },
    }
    try {
      await openStation()
      await scan('b2222222-2222-4222-8222-222222222222', 'camera')
      await waitFor(() => expect(result()?.dataset.outcome).toBe('already_used'))
      expect(screen.queryByRole('button', { name: /dejar reingresar/i })).toBeNull()
    } finally {
      station.response = null
    }
  })
})
