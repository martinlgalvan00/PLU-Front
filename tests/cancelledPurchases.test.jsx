import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../src/i18n/I18nProvider.jsx'
import CancelledPurchasesNotice from '../src/components/ui/CancelledPurchasesNotice.jsx'
import {
  closedRegistrations,
  closedTicketPurchases,
  isNoticeRelevant,
  markCancellationsSeen,
  pendingCancellationNotices,
  readSeenCancellations,
} from '../src/lib/cancelledPurchases.js'

const NOW = new Date('2026-11-20T12:00:00Z')
const SOON = '2026-12-11T12:00:00Z'
const PAST = '2026-08-01T12:00:00Z'

beforeEach(() => window.localStorage.clear())
afterEach(() => cleanup())

describe('closedTicketPurchases', () => {
  it('toma las compras cerradas de orders, de asistentes y de closedOrders, una por referencia', () => {
    const items = closedTicketPurchases({
      orders: [
        { order: { reference: 'A', status: 'cancelado', eventTitle: 'Pitbull', eventStartsAt: SOON } },
        { order: { reference: 'B', status: 'aprobado', eventTitle: 'Pitbull' } },
      ],
      attendeeTickets: [{ order: { reference: 'A', status: 'cancelado' } }],
      closedOrders: [
        { reference: 'C', status: 'reembolsado', eventTitle: 'Nacional', closedAt: '2026-11-19T10:00:00Z' },
        { reference: 'D', status: 'rechazado', eventTitle: 'Copa' },
      ],
    })
    expect(items.map((item) => [item.key, item.kind])).toEqual([
      ['ticket:A', 'cancelled'],
      ['ticket:C', 'refunded'],
      ['ticket:D', 'rejected'],
    ])
  })
})

describe('closedRegistrations', () => {
  it('solo las canceladas o reembolsadas', () => {
    const items = closedRegistrations([
      { id: 'r1', status: 'cancelada', event: 'Pitbull', eventStartsAt: SOON },
      { id: 'r2', status: 'confirmada', event: 'Copa' },
      { id: 'r3', status: 'reembolsada', event: 'Nacional' },
    ])
    expect(items.map((item) => [item.key, item.kind])).toEqual([
      ['registration:r1', 'cancelled'],
      ['registration:r3', 'refunded'],
    ])
  })
})

describe('qué se avisa', () => {
  it('evento por venir sí; evento pasado no; sin fecha, solo si se cerró hace poco', () => {
    expect(isNoticeRelevant({ eventStartsAt: SOON }, NOW)).toBe(true)
    expect(isNoticeRelevant({ eventStartsAt: PAST, closedAt: NOW.toISOString() }, NOW)).toBe(false)
    expect(isNoticeRelevant({ closedAt: '2026-11-15T12:00:00Z' }, NOW)).toBe(true)
    expect(isNoticeRelevant({ closedAt: '2026-10-01T12:00:00Z' }, NOW)).toBe(false)
    expect(isNoticeRelevant({}, NOW)).toBe(false)
  })

  it('lo ya avisado no se repite', () => {
    const items = [
      { key: 'ticket:A', eventStartsAt: SOON },
      { key: 'ticket:B', eventStartsAt: SOON },
    ]
    markCancellationsSeen(['ticket:A'])
    expect(readSeenCancellations().has('ticket:A')).toBe(true)
    expect(pendingCancellationNotices(items, { now: NOW }).map((item) => item.key)).toEqual([
      'ticket:B',
    ])
  })
})

describe('CancelledPurchasesNotice', () => {
  const soonEvent = new Date(Date.now() + 10 * 86_400_000).toISOString()
  const items = [
    { key: 'ticket:A', kind: 'cancelled', concept: 'ticket', eventTitle: 'Pitbull Classic 2026', eventStartsAt: soonEvent },
  ]

  function renderNotice() {
    return render(
      <I18nProvider>
        <CancelledPurchasesNotice items={items} concept="ticket" />
      </I18nProvider>,
    )
  }

  it('avisa una sola vez y se puede cerrar', () => {
    renderNotice()
    expect(
      screen.getByText('Se canceló tu compra de entradas para Pitbull Classic 2026.'),
    ).toBeTruthy()
    expect(screen.getByRole('status')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }))
    expect(screen.queryByRole('status')).toBeNull()

    // Próxima visita: ya avisado, no vuelve.
    cleanup()
    renderNotice()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
