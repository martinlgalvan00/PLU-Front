import { canonicalDni } from '../../../shared/stationDniCode.js'

/**
 * "Cargadas desde el celular" (12/12): compras por transferencia de un evento
 * que ya tienen comprobante y esperan aprobación. Quien está en la fila las
 * carga desde el link del grupo; la puerta las habilita al verla.
 *
 * El puesto es una cuenta compartida: la fila no lleva mail ni DNI completo.
 * Se busca por el DNI entero (el que la persona muestra), por nombre o por el
 * código de la compra; un pedazo de DNI no alcanza, para que no se pueda
 * recorrer documentos ajenos de a dígitos.
 */

const MIN_NAME_QUERY = 3
const MIN_REFERENCE_QUERY = 6

export function maskDni(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '')
  return digits ? `•••${digits.slice(-3)}` : ''
}

function foldText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function compactCode(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

function matches(row, query) {
  const text = String(query ?? '').trim()
  if (!text) return true
  const tickets = row.tickets ?? []

  if (/^[\d.\s-]+$/.test(text)) {
    const dni = canonicalDni(text)
    return Boolean(dni) && tickets.some((ticket) => canonicalDni(ticket.attendee_dni) === dni)
  }

  const code = compactCode(text)
  const reference = compactCode(row.reference)
  if (code.length >= MIN_REFERENCE_QUERY && reference && reference.endsWith(code)) return true

  const name = foldText(text)
  if (name.length < MIN_NAME_QUERY) return false
  return [row.buyer_name, ...tickets.map((ticket) => ticket.attendee_name)].some((value) =>
    foldText(value).includes(name),
  )
}

function toEntry(row) {
  return {
    id: row.id,
    reference: row.reference ?? null,
    buyerName: row.buyer_name ?? '',
    amount: row.amount ?? null,
    currency: row.currency ?? 'ARS',
    proofUploadedAt: row.payment_proof_uploaded_at ?? row.created_at ?? null,
    attendees: (row.tickets ?? []).map((ticket) => ({
      name: ticket.attendee_name ?? '',
      dniTail: maskDni(ticket.attendee_dni),
      ticketType: ticket.ticket_types?.name ?? null,
    })),
  }
}

/**
 * @param {Array<object>} rows  filas de `ticket_orders` con `tickets(...)`
 * @param {string} [query]
 */
export function buildDoorQueue(rows, query = '') {
  return (rows ?? []).filter((row) => matches(row, query)).map(toEntry)
}
