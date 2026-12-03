/**
 * Cómo se nombra cada entrada en el selector de "Mis tickets".
 *
 * Una cuenta junta entradas de varias compras y de varias personas, y un mismo
 * titular puede tener más de una (el entrenador paga una vez y recibe dos
 * credenciales: Espectador y ENTRENADOR). Rotular siempre con el nombre dejaba
 * dos pestañas idénticas; rotular siempre con el tipo escondía de quién es cada
 * una. Se muestra lo que distingue y nada más:
 *
 * - titulares distintos, mismo tipo      -> el nombre
 * - un titular, tipos distintos          -> el tipo
 * - titulares y tipos distintos          -> el nombre y debajo el tipo
 * - todo igual (compras repetidas)       -> se numera
 */

import { ticketTypeNameParts } from './eventPricing.js'
import { groupCredentialsByBundle } from './ticketCredentials.js'

/**
 * Qué abre esta entrada. Con varias credenciales en la compra es el nombre de
 * la credencial (lo que separa una de otra); si no, el del tipo de entrada.
 */
export function ticketKindLabel(ticket, multi) {
  if (multi && ticket?.credentialLabel) return ticket.credentialLabel
  return ticket?.ticketTypeName || ticket?.credentialLabel || ''
}

function sameText(left, right) {
  return String(left ?? '').trim().toLocaleLowerCase() === String(right ?? '').trim().toLocaleLowerCase()
}

function distinct(values) {
  const seen = []
  for (const value of values) {
    if (!seen.some((item) => sameText(item, value))) seen.push(value)
  }
  return seen
}

/**
 * @param {Array} tickets entradas ya mapeadas (`mapApiTicket`)
 * @param {{ locale?: string }} [options]
 * @returns {Map<string, { primary: string, secondary: string }>} por id de entrada
 */
export function ticketSwitcherLabels(tickets = [], { locale = 'es' } = {}) {
  const multiIds = new Set()
  for (const bundle of groupCredentialsByBundle(tickets)) {
    if (bundle.credentials.length > 1) bundle.credentials.forEach((ticket) => multiIds.add(ticket.id))
  }

  const rows = tickets.map((ticket) => ({
    id: ticket.id,
    holder: String(ticket.attendeeName ?? '').trim(),
    kind: ticketTypeNameParts(ticketKindLabel(ticket, multiIds.has(ticket.id)), locale).title,
  }))

  const holdersDiffer = distinct(rows.map((row) => row.holder)).length > 1
  const kindsDiffer = distinct(rows.map((row) => row.kind)).length > 1

  const labels = rows.map((row) => {
    if (holdersDiffer && kindsDiffer) {
      return { id: row.id, primary: row.holder || row.kind, secondary: row.holder ? row.kind : '' }
    }
    if (kindsDiffer) return { id: row.id, primary: row.kind || row.holder, secondary: '' }
    return { id: row.id, primary: row.holder || row.kind, secondary: '' }
  })

  // Dos entradas que siguen idénticas (la misma persona compró dos veces el
  // mismo tipo): se numeran para que el selector no tenga pestañas gemelas.
  const counts = new Map()
  for (const label of labels) {
    const key = `${label.primary}|${label.secondary}`.toLocaleLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const seen = new Map()
  return new Map(
    labels.map((label) => {
      const key = `${label.primary}|${label.secondary}`.toLocaleLowerCase()
      if ((counts.get(key) ?? 0) < 2) return [label.id, { primary: label.primary, secondary: label.secondary }]
      const ordinal = (seen.get(key) ?? 0) + 1
      seen.set(key, ordinal)
      return [label.id, { primary: `${label.primary} · ${ordinal}`, secondary: label.secondary }]
    }),
  )
}
