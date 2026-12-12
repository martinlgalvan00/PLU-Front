import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'

/**
 * Link de la fila (`?puerta=1`): la persona ya está en la puerta, no viene a
 * conocer el evento. La página arranca en la compra, sin bajar desde la portada.
 */

vi.mock('../src/hooks/useTicketAvailability.js', () => ({
  useTicketAvailability: () => null,
  useTicketCheckoutAvailability: () => ({
    ticketEnabled: true,
    ticketManualEnabled: true,
    channels: {
      mercado_pago: true,
      bank_transfer: true,
      cash_pitbull: false,
      wise_transfer: false,
    },
  }),
}))
vi.mock('../src/components/ui/ResponsivePhoto.jsx', () => ({ default: () => <div /> }))
vi.mock('../src/components/ui/TicketPassPreview.jsx', () => ({ default: () => <div /> }))
vi.mock('../src/components/ui/TicketPurchaseSection.jsx', () => ({
  default: () => <div data-testid="ticket-purchase" />,
}))
vi.mock('../src/config/env.js', () => ({
  env: { ticketSalesEnabled: true, paidCheckoutEnabled: true },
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

function renderPage(search) {
  window.history.replaceState(null, '', `/entradas${search}`)
  const scrolled = []
  const original = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = function scrollIntoView() {
    scrolled.push(this.id)
  }
  render(
    <I18nProvider>
      <TicketsPage event={event} onNavigate={() => {}} />
    </I18nProvider>,
  )
  return {
    scrolled,
    restore: () => {
      Element.prototype.scrollIntoView = original
    },
  }
}

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

describe('TicketsPage desde el link de la fila', () => {
  it('con ?puerta=1 arranca en la compra', async () => {
    const { scrolled, restore } = renderPage('?evento=pitbull-classic-2026&puerta=1')
    try {
      await screen.findByTestId('ticket-purchase')
      expect(scrolled).toContain('checkout')
    } finally {
      restore()
    }
  })

  it('sin ?puerta no mueve la vista', async () => {
    const { scrolled, restore } = renderPage('?evento=pitbull-classic-2026')
    try {
      await screen.findByTestId('ticket-purchase')
      expect(scrolled).not.toContain('checkout')
    } finally {
      restore()
    }
  })
})
