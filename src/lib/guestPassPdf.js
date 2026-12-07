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
 *   ticketTypeName?: string }} pass
 * @param {{ slug?: string, title?: string, date?: string, dateISO?: string,
 *   venue?: string, location?: string }} event
 * @param {string} locale
 */
export function guestPassPdfItem(pass, event = {}, locale = 'es') {
  const eventSlug = event.slug ?? ''
  const holder = pass.attendeeName ?? ''
  const isoDate = /^\d{4}-\d{2}-\d{2}/.test(String(event.dateISO ?? '')) ? event.dateISO.slice(0, 10) : ''
  return {
    ticket: { id: pass.ticketId || pass.ticketCode || pass.qrToken },
    qrText: ticketQrText({ qrToken: pass.qrToken, eventSlug }),
    filename: ticketPdfFilename({ eventSlug, holders: [holder], code: pass.ticketCode }),
    props: {
      eventTitle: event.title || '',
      date: event.date || (isoDate ? formatDayMonth(isoDate, locale) : ''),
      venue: event.venue || event.location || '',
      accessTitle: ticketTypeNameParts(pass.credentialLabel || pass.ticketTypeName || '', locale).title,
      holder,
      holderDocument: maskDocument(pass.attendeeDni ?? pass.dni),
      gateCode: pass.gateCode || '',
      ticketCode: pass.ticketCode || '',
    },
  }
}
