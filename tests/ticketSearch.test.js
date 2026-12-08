import { describe, expect, it } from 'vitest'
import {
  searchWallets,
  splitNameMatch,
  ticketMatches,
  ticketSearchTokens,
} from '../src/lib/ticketSearch.js'

const camila = {
  id: 't1',
  attendeeName: 'Camila Rearte',
  attendeeDni: '30000000',
  ticketCode: 'TCK-00021',
  gateCode: 'R8T-2WX',
}
const jose = {
  id: 't2',
  attendeeName: 'José Núñez',
  attendeeDni: '28.123.456',
  ticketCode: 'TCK-00022',
  gateCode: 'H6N-4KV',
}
const wallets = [
  { key: 'a', event: { slug: 'pitbull', title: 'Pitbull Classic 2026' }, tickets: [camila, jose] },
  {
    key: 'b',
    event: { slug: 'copa', title: 'Copa Otoño 2027' },
    tickets: [{ ...camila, id: 't3' }],
  },
]

describe('ticketMatches', () => {
  it('nombre sin tildes ni mayúsculas', () => {
    expect(ticketMatches(jose, ticketSearchTokens('jose nunez'))).toBe(true)
    expect(ticketMatches(jose, ticketSearchTokens('JOSÉ'))).toBe(true)
  })

  it('DNI y códigos con o sin puntos y guiones', () => {
    expect(ticketMatches(jose, ticketSearchTokens('28123456'))).toBe(true)
    expect(ticketMatches(camila, ticketSearchTokens('30.000.000'))).toBe(true)
    expect(ticketMatches(camila, ticketSearchTokens('r8t2wx'))).toBe(true)
    expect(ticketMatches(camila, ticketSearchTokens('R8T-2WX'))).toBe(true)
    expect(ticketMatches(camila, ticketSearchTokens('00021'))).toBe(true)
  })

  it('varias palabras se cruzan, también con el evento', () => {
    expect(
      ticketMatches(camila, ticketSearchTokens('camila pitbull'), { eventTitle: 'Pitbull' }),
    ).toBe(true)
    expect(
      ticketMatches(camila, ticketSearchTokens('camila copa'), { eventTitle: 'Pitbull' }),
    ).toBe(false)
  })

  it('un signo suelto no encuentra todo', () => {
    expect(ticketMatches(camila, ticketSearchTokens('-'))).toBe(false)
  })
})

describe('searchWallets', () => {
  it('sin búsqueda devuelve las mismas billeteras', () => {
    const result = searchWallets(wallets, '  ')
    expect(result.wallets).toBe(wallets)
    expect(result).toMatchObject({ matched: 3, total: 3, events: 2 })
  })

  it('filtra entradas, saca billeteras vacías y cuenta eventos', () => {
    expect(searchWallets(wallets, 'camila')).toMatchObject({ matched: 2, total: 3, events: 2 })
    const onlyJose = searchWallets(wallets, 'nuñez')
    expect(onlyJose.wallets).toHaveLength(1)
    expect(onlyJose.wallets[0].tickets.map((ticket) => ticket.id)).toEqual(['t2'])
    expect(searchWallets(wallets, 'otoño camila').wallets.map((wallet) => wallet.key)).toEqual([
      'b',
    ])
    expect(searchWallets(wallets, 'nadie')).toMatchObject({ matched: 0, events: 0, wallets: [] })
  })
})

describe('splitNameMatch', () => {
  it('resalta la palabra que está en el nombre, con su tilde original', () => {
    expect(splitNameMatch('José Núñez', 'pitbull nunez')).toEqual(['José ', 'Núñez', ''])
    expect(splitNameMatch('Camila Rearte', '30000000')).toBe(null)
  })
})
