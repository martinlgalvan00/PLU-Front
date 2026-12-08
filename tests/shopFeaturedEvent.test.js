import { describe, expect, it, vi } from 'vitest'

// La venta de entradas depende de precios, ventanas y env: acá solo importa qué
// evento elige la tienda según tenga o no la venta abierta.
vi.mock('../src/lib/eventPublicActions.js', () => ({
  canBuyEventTickets: (event) => event.ticketsOpen === true,
}))

const { getShopFeaturedEvent } = await import('../src/lib/eventNavigation.js')

const NOW = new Date('2026-12-07T12:00:00')

describe('destacado de la tienda', () => {
  it('prefiere el próximo evento con venta de entradas abierta al destacado del staff', () => {
    const events = [
      { slug: 'barbell-submission-2027', featured: true, dateISO: '2027-03-06' },
      { slug: 'pitbull-classic-2026', featured: false, dateISO: '2026-12-12', ticketsOpen: true },
    ]

    expect(getShopFeaturedEvent(events, NOW).slug).toBe('pitbull-classic-2026')
  })

  it('sin venta abierta en ningún evento, usa el destacado del staff', () => {
    const events = [
      { slug: 'pitbull-classic-2026', featured: false, dateISO: '2026-12-12' },
      { slug: 'barbell-submission-2027', featured: true, dateISO: '2027-03-06' },
    ]

    expect(getShopFeaturedEvent(events, NOW).slug).toBe('barbell-submission-2027')
  })

  it('con dos ventas abiertas, elige la más próxima', () => {
    const events = [
      { slug: 'nacional-2027', dateISO: '2027-05-01', ticketsOpen: true },
      { slug: 'pitbull-classic-2026', dateISO: '2026-12-12', ticketsOpen: true },
    ]

    expect(getShopFeaturedEvent(events, NOW).slug).toBe('pitbull-classic-2026')
  })
})
