import { describeBuyerTicketDays } from './buyerTicketDays.js'
import { formatDayMonth } from './format.js'
import { ticketTypeNameParts } from './eventPricing.js'
import { maskDocument, ticketPdfFilename, ticketQrText } from './ticketPdf.js'

/**
 * Hoja de PDF de una cortesía emitida desde el panel: la misma que baja el
 * comprador (`TicketPdfSheet`), con el DNI enmascarado. El QR lleva el mismo texto que la
 * entrada en pantalla, así que la puerta la valida como cualquier otra.
 *
 * @param {{ ticketId?: string, ticketCode?: string, gateCode?: string, qrToken: string,
 *   attendeeName?: string, attendeeDni?: string, dni?: string, credentialLabel?: string,
 *   ticketTypeName?: string, accessDays?: object[], validityMode?: string | null,
 *   accessActivatedAt?: string | null }} pass
 * @param {{ slug?: string, title?: string, date?: string, dateISO?: string,
 *   venue?: string, location?: string }} event
 * @param {string} locale
 */
export function guestPassPdfItem(pass, event = {}, locale = 'es') {
  const eventSlug = event.slug ?? ''
  const holder = pass.attendeeName ?? ''
  const isoDate = /^\d{4}-\d{2}-\d{2}/.test(String(event.dateISO ?? '')) ? event.dateISO.slice(0, 10) : ''
  // Las jornadas con la misma regla que la billetera del comprador: un pase de
  // 2 días dice las dos; uno de 1 día a elección, "Día 1 o Día 2".
  const days = describeBuyerTicketDays(
    {
      accessDays: pass.accessDays,
      validityMode: pass.validityMode ?? null,
      accessActivatedAt: pass.accessActivatedAt ?? null,
    },
    { locale },
  )
  return {
    ticket: { id: pass.ticketId || pass.ticketCode || pass.qrToken },
    qrText: ticketQrText({ qrToken: pass.qrToken, eventSlug }),
    filename: ticketPdfFilename({ eventSlug, holders: [holder], code: pass.ticketCode }),
    props: {
      eventTitle: event.title || '',
      date: event.date || (isoDate ? formatDayMonth(isoDate, locale) : ''),
      venue: event.venue || event.location || '',
      dayLabel: days.label,
      accessTitle: ticketTypeNameParts(pass.credentialLabel || pass.ticketTypeName || '', locale).title,
      holder,
      holderDocument: maskDocument(pass.attendeeDni ?? pass.dni),
      gateCode: pass.gateCode || '',
      ticketCode: pass.ticketCode || '',
    },
  }
}
