import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

const checkoutState = vi.hoisted(() => ({
  ticketEnabled: false,
  ticketManualEnabled: false,
  channels: { mercado_pago: true, bank_transfer: false, cash_pitbull: false, wise_transfer: false },
}))
const envState = vi.hoisted(() => ({
  ticketSalesEnabled: true,
  paidCheckoutEnabled: true,
}))

vi.mock('../src/hooks/useTicketAvailability.js', () => ({
  useTicketAvailability: () => null,
  useTicketCheckoutAvailability: () => checkoutState,
}))

vi.mock('../src/components/ui/ResponsivePhoto.jsx', () => ({ default: () => <div /> }))
vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({
  default: () => <div data-testid="ticket-pass-preview" />,
}))
vi.mock('../src/components/ui/TicketPurchaseSection.jsx', () => ({
  default: () => <div data-testid="ticket-purchase" />,
}))
vi.mock('../src/config/env.js', () => ({
  env: envState,
}))

const TicketsPage = (await import('../src/pages/TicketsPage.jsx')).default

const event = {
  id: 'pitbull-classic-2026',
  slug: 'pitbull-classic-2026',
  title: 'Pitbull Classic 2026',
  date: '12 de diciembre',
  venue: 'Maximal Strength Club',
  pricing: { ticketsEnabled: true },
  eventDays: [{ dayIndex: 0, label: 'Día 1' }],
  ticketTypes: [{ id: 'ticket-day', name: 'General', price: 10000 }],
}

beforeEach(() => {
  checkoutState.ticketEnabled = false
  checkoutState.ticketManualEnabled = false
  envState.ticketSalesEnabled = true
  envState.paidCheckoutEnabled = true
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('TicketsPage con ventas suspendidas', () => {
  it('comunica la pausa de plataforma y no renderiza precios ni el formulario de compra', () => {
    render(
      <I18nProvider>
        <TicketsPage event={event} onNavigate={() => {}} />
      </I18nProvider>,
    )

    expect(screen.getAllByText(/pausada en la plataforma/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/próximamente/i)).toBeNull()
    expect(screen.queryByText(/elegí tu entrada/i)).toBeNull()
    expect(screen.queryByText(/reservá tu lugar/i)).toBeNull()
    expect(screen.queryByRole('button', { name: /pagar/i })).toBeNull()
  })
})

describe('TicketsPage con ventas habilitadas', () => {
  it('muestra el checkout de entrada, sin portada intermedia ni aviso de Próximamente', () => {
    checkoutState.ticketEnabled = true

    render(
      <I18nProvider>
        <TicketsPage event={event} onNavigate={() => {}} />
      </I18nProvider>,
    )

    expect(screen.queryByRole('status')).toBeNull()
    // La portada ocupa la primera pantalla y el checkout arranca debajo: un
    // solo CTA lleva directo al formulario. El tipo se sigue eligiendo dentro
    // del checkout (primer paso), no en una vidriera aparte.
    expect(
      screen.getByRole('link', { name: /comprar entradas/i }).getAttribute('href'),
    ).toBe('#checkout')
    expect(screen.queryByRole('radio', { name: /general/i })).toBeNull()
    expect(screen.getByText(/reservá tu lugar/i)).toBeTruthy()
    expect(screen.getByTestId('ticket-purchase')).toBeTruthy()
    const checkout = document.getElementById('checkout')
    const pass = document.getElementById('pass-preview')
    expect(checkout.compareDocumentPosition(pass) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('respeta el freno de entorno aunque el panel tenga la venta abierta', () => {
    checkoutState.ticketEnabled = true
    envState.ticketSalesEnabled = false

    render(
      <I18nProvider>
        <TicketsPage event={event} onNavigate={() => {}} />
      </I18nProvider>,
    )

    expect(screen.getAllByText(/pausada por el momento/i).length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: /comprar entradas/i })).toBeNull()
  })

  it('compara accesos por zona, sin repetir Incluida por cada tipo', () => {
    checkoutState.ticketEnabled = true

    render(
      <I18nProvider>
        <TicketsPage
          event={{
            ...event,
            ticketTypes: [
              {
                id: 'tt-publico',
                name: 'Público',
                price: 15000,
                credentials: [{ label: 'General', zoneScopes: ['gate_tickets'] }],
              },
              {
                id: 'tt-entrenador',
                name: 'Entrenador',
                price: 35000,
                credentials: [
                  { label: 'General', zoneScopes: ['gate_tickets'] },
                  { label: 'ENTRENADOR', zoneScopes: ['athletes_coaches'] },
                ],
              },
            ],
          }}
          onNavigate={() => {}}
        />
      </I18nProvider>,
    )

    const board = document.querySelector('.tickets-page__access-board')
    expect(board).not.toBeNull()
    expect(board.textContent).toContain('Puerta general')
    expect(board.textContent).toContain('Todas las entradas')
    expect(board.textContent).toContain('Entrada en calor')
    expect(board.textContent).toContain('Entrenador')
    expect(board.textContent).toContain('No la abren')
    expect(board.textContent).toContain('Público')
    expect(board.querySelectorAll('.tickets-page__access-cell')).toHaveLength(0)
    expect(board.querySelector('.tickets-page__access-zone--all')).not.toBeNull()
    expect(board.querySelectorAll('.tickets-page__access-opens li').length).toBeGreaterThan(0)
  })

  it('no abre la venta si el único precio publicado es cero', () => {
    checkoutState.ticketEnabled = true

    render(
      <I18nProvider>
        <TicketsPage
          event={{
            ...event,
            ticketTypes: [{ id: 'ticket-day', name: 'General', price: 0 }],
          }}
          onNavigate={() => {}}
        />
      </I18nProvider>,
    )

    expect(screen.queryByRole('link', { name: /comprar entradas/i })).toBeNull()
    expect(screen.getAllByText(/falta publicar un precio/i).length).toBeGreaterThan(0)
    expect(screen.queryByText(/próximamente/i)).toBeNull()
  })

  it('no ofrece como venta un evento sin precio publicado', () => {
    // Reloj fijo: con la fecha real, el evento del 12/12 pasaba a ser pasado y
    // salía de la lista (en el CI, que corre en UTC, desde las 21:00 de ese día).
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T12:00:00-03:00'))
    checkoutState.ticketEnabled = true

    render(
      <I18nProvider>
        <TicketsPage
          event={{ ...event, dateISO: '2026-12-12' }}
          events={[
            {
              id: 'barbell-submission',
              slug: 'barbell-submission',
              title: 'Barbell Submission',
              date: 'Fecha a confirmar',
              dateISO: '2027-03-01',
              venue: 'Virtus fitness',
              pricing: { ticketsEnabled: false },
              eventDays: [],
              ticketTypes: [],
            },
          ]}
          onNavigate={() => {}}
        />
      </I18nProvider>,
    )

    const options = document.querySelectorAll('.tickets-page__event-option')
    expect(options).toHaveLength(2)
    expect(options[0].textContent).toMatch(/10\.000/)
    expect(options[0].textContent).toMatch(/por día/i)
    expect(options[1].textContent).toMatch(/próximamente/i)
    expect(options[1].textContent).not.toMatch(/disponible/i)
    expect(options[1].textContent).not.toMatch(/\$\s*0/)

    fireEvent.click(options[1])

    expect(screen.queryByRole('link', { name: /comprar entradas/i })).toBeNull()
    expect(options[1].textContent).not.toMatch(/\$\s*0/)
  })

  it('con la entrada paga deja el nombre del evento y abre directo al pase', () => {
    checkoutState.ticketEnabled = true

    const { container } = render(
      <I18nProvider>
        <TicketsPage
          event={event}
          createdOrder={{
            type: 'tickets',
            status: 'aprobado',
            eventTitle: event.title,
            orderId: 'ord-1',
          }}
          onNavigate={() => {}}
        />
      </I18nProvider>,
    )

    expect(container.querySelector('main')?.className).toContain('tickets-page--holding')
    expect(screen.getByRole('heading', { level: 1, name: event.title })).toBeTruthy()
    expect(screen.queryByText('Sin afiliación. Cargás el DNI, pagás y entrás con QR.')).toBeNull()
    expect(container.querySelector('.tickets-page__hero-stripe')).toBeNull()
    expect(container.querySelector('.tickets-page__hero-backdrop')).toBeNull()
    expect(screen.queryByRole('radio', { name: /general/i })).toBeNull()
  })
})
