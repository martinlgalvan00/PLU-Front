import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import BuyerTicketsWallet from '../src/components/ui/BuyerTicketsWallet.jsx'

vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: ({ attendeeName }) => <div data-testid="ticket-pass-preview">{attendeeName}</div>,
}))

vi.mock('../src/services/eventCardService.js', () => ({
  generateEventCard: vi.fn(),
  downloadCard: vi.fn(),
  buildCardFilename: vi.fn(() => 'pase.png'),
  preloadEventCardCapture: vi.fn().mockResolvedValue({}),
}))

const days = [
  { id: 'd1', label: 'Día 1', date: '2026-12-12', dayIndex: 0 },
  { id: 'd2', label: 'Día 2', date: '2026-12-13', dayIndex: 1 },
]

// Reloj fijo: domingo 13/12 11:00 en Argentina. Sólo la fecha: los timers
// reales siguen andando para React y las promesas.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-13T14:00:00.000Z'))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function ticket(overrides = {}) {
  return {
    id: 'tk-1',
    attendeeName: 'Titular Uno',
    attendeeDni: '30111222',
    ticketCode: 'TCK-1',
    qrToken: 'qr-1',
    gateCode: 'AB12CD',
    status: 'pagada',
    accessDays: days,
    ...overrides,
  }
}

function renderWallet(tickets) {
  return render(
    <I18nProvider>
      <BuyerTicketsWallet orderStatus="aprobado" tickets={tickets} />
    </I18nProvider>,
  )
}

describe('Mis entradas dice qué vale cada QR', () => {
  it('pase de 1 día usado el sábado: dice cuándo se usó y que no vale el domingo', () => {
    renderWallet([
      ticket({
        qrToken: null,
        validityMode: 'first_entry_day',
        credentialState: 'expired',
        accessActivatedAt: '2026-12-12T13:44:00.000Z',
        checkedInAt: '2026-12-12T13:44:00.000Z',
      }),
    ])
    expect(screen.queryByTestId('ticket-pass-preview')).toBeNull()
    expect(
      screen.getByText('Usada el sáb, 12 dic a las 10:44. No vale el dom, 13 dic.'),
    ).toBeTruthy()
  })

  it('pase de 2 días: vale los dos y el QR sigue a la vista', () => {
    renderWallet([ticket({ validityMode: 'event_days', credentialState: 'live' })])
    expect(screen.getByTestId('ticket-pass-preview')).toBeTruthy()
    expect(screen.getByText('Válida los dos días: sáb, 12 dic y dom, 13 dic')).toBeTruthy()
  })

  it('cada QR de un pase de entrenador dice que es el mismo día y para qué es', () => {
    const coach = {
      bundleId: 'b1',
      validityMode: 'first_entry_day',
      credentialState: 'live',
      credentialScopes: ['gate_tickets', 'athletes_coaches'],
    }
    renderWallet([
      ticket({ ...coach, credentialLabel: 'Espectador' }),
      ticket({
        ...coach,
        id: 'tk-2',
        qrToken: 'qr-2',
        isPrimaryCredential: false,
        credentialLabel: 'ENTRENADOR',
      }),
    ])
    expect(
      screen.getByText(
        'Mismo pase, mismo día: mostrá uno en la puerta y el otro en la entrada en calor.',
      ),
    ).toBeTruthy()
    // El resumen del juego sigue diciendo la regla del día; no se repite arriba.
    expect(screen.queryByText(/^Válida un solo día/)).toBeNull()
  })

  it('habilitada por excepción: muestra el QR y hasta cuándo vale', () => {
    renderWallet([
      ticket({
        validityMode: 'first_entry_day',
        credentialState: 'live',
        accessActivatedAt: '2026-12-12T13:44:00.000Z',
        checkedInAt: '2026-12-12T13:44:00.000Z',
        accessOverrideValidFrom: '2026-12-13T12:00:00.000Z',
        accessOverrideValidUntil: '2026-12-14T02:59:00.000Z',
      }),
    ])
    expect(screen.getByTestId('ticket-pass-preview')).toBeTruthy()
    expect(
      screen.getByText('Habilitada por excepción hasta el dom, 13 dic a las 23:59'),
    ).toBeTruthy()
  })
})
