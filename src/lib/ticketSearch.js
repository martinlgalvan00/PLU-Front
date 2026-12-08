import { foldText, splitMatch } from './matchHighlight.js'

/**
 * Búsqueda en "Mis entradas": por nombre, DNI, código de entrada, código de
 * puerta o evento, sin importar tildes, mayúsculas, puntos ni guiones.
 *
 * - Varias palabras se cruzan: "camila pitbull" es Camila en Pitbull.
 * - Los códigos se comparan compactos: "30.000.000", "30000000", "R8T-2WX" y
 *   "r8t2wx" encuentran lo mismo.
 * - Es en memoria y local: lo que hay en la cuenta, sin ir al servidor.
 */

function compact(text) {
  return foldText(text).replace(/[^a-z0-9]/g, '')
}

/** Las palabras de la búsqueda, ya plegadas. */
export function ticketSearchTokens(query) {
  return foldText(query).split(/\s+/).filter(Boolean)
}

function searchable(ticket, eventTitle) {
  return {
    words: foldText(
      [ticket?.attendeeName, ticket?.eventTitle, eventTitle].filter(Boolean).join(' '),
    ),
    codes: [ticket?.attendeeDni, ticket?.ticketCode, ticket?.gateCode].map(compact).filter(Boolean),
  }
}

/** ¿La entrada cumple todas las palabras? Sin palabras, todas cumplen. */
export function ticketMatches(ticket, tokens, { eventTitle = '' } = {}) {
  if (!tokens?.length) return true
  const { words, codes } = searchable(ticket, eventTitle)
  return tokens.every((token) => {
    if (words.includes(token)) return true
    const code = compact(token)
    return code.length > 0 && codes.some((value) => value.includes(code))
  })
}

/**
 * Las billeteras con sólo las entradas que coinciden; las que quedan vacías
 * salen. Sin búsqueda devuelve las mismas billeteras (misma identidad: no
 * vuelve a pintar nada).
 * @returns {{ wallets: object[], matched: number, total: number, events: number }}
 */
export function searchWallets(wallets = [], query = '') {
  const total = wallets.reduce((sum, wallet) => sum + (wallet.tickets?.length ?? 0), 0)
  const tokens = ticketSearchTokens(query)
  if (!tokens.length) return { wallets, matched: total, total, events: wallets.length }
  const found = []
  for (const wallet of wallets) {
    const tickets = (wallet.tickets ?? []).filter((ticket) =>
      ticketMatches(ticket, tokens, { eventTitle: wallet.event?.title }),
    )
    if (tickets.length) found.push({ ...wallet, tickets })
  }
  const events = new Set(found.map((wallet) => wallet.event?.slug ?? wallet.key)).size
  return {
    wallets: found,
    matched: found.reduce((sum, wallet) => sum + wallet.tickets.length, 0),
    total,
    events,
  }
}

/**
 * `[antes, coincidencia, después]` del nombre con la primera palabra buscada
 * que aparece en él, o `null` (la coincidencia fue por DNI, código o evento).
 */
export function splitNameMatch(name, query) {
  for (const token of ticketSearchTokens(query)) {
    const parts = splitMatch(name, token)
    if (parts) return parts
  }
  return null
}
