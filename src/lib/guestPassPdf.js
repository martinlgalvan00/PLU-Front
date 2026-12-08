import { describeBuyerTicketDays, formatAccessDayLabel } from './buyerTicketDays.js'
import { formatDayMonth } from './format.js'
import { ticketTypeNameParts } from './eventPricing.js'
import { formatEventDateRange, maskDocument, ticketPdfFilename, ticketQrText } from './ticketPdf.js'

/**
 * Hoja de PDF de una cortesía emitida desde el panel: la misma que baja el
 * comprador (`TicketPdfSheet`), con el DNI enmascarado y el rótulo de la
 * cortesía en el sello. El QR lleva el mismo texto que la
 * entrada en pantalla, así que la puerta la valida como cualquier otra.
 *
 * @param {{ ticketId?: string, ticketCode?: string, gateCode?: string, qrToken: string,
 *   attendeeName?: string, attendeeDni?: string, dni?: string, credentialLabel?: string,
 *   ticketTypeName?: string, accessDays?: object[], validityMode?: string | null,
 *   accessActivatedAt?: string | null, label?: string }} pass
 * @param {{ slug?: string, title?: string, date?: string, dateISO?: string,
 *   venue?: string, location?: string }} event
 * @param {string} locale
 */
export function guestPassPdfItem(pass, event = {}, locale = 'es') {
  const eventSlug = event.slug ?? ''
  const holder = pass.attendeeName ?? ''
  const isoDate = /^\d{4}-\d{2}-\d{2}/.test(String(event.dateISO ?? ''))
    ? event.dateISO.slice(0, 10)
    : ''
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
  // El rótulo de la cortesía ("Invitado especial", "Prensa") va en el sello
  // de la portada: es lo mismo que lee Seguridad al escanear. El acceso dice
  // el tipo de entrada, no el rótulo otra vez.
  const seal = String(pass.label ?? '').trim()
  const typeName = pass.ticketTypeName || pass.credentialLabel || ''
  const access = ticketTypeNameParts(
    seal ? typeName : pass.credentialLabel || typeName,
    locale,
  ).title
  // Un pase de varios días lista cada jornada en su renglón; uno de un día a
  // elección queda en una línea ("Día 1 o Día 2").
  const dayLines =
    !days.pickOne && days.days.length > 1
      ? days.days.map((day) => formatAccessDayLabel(day, locale)).filter(Boolean)
      : []
  const range = formatEventDateRange(
    days.days.map((day) => day.date),
    locale,
  )
  return {
    ticket: { id: pass.ticketId || pass.ticketCode || pass.qrToken },
    qrText: ticketQrText({ qrToken: pass.qrToken, eventSlug }),
    filename: ticketPdfFilename({ eventSlug, holders: [holder], code: pass.ticketCode }),
    props: {
      eventTitle: event.title || '',
      date: range || event.date || (isoDate ? formatDayMonth(isoDate, locale) : ''),
      venue: event.venue || event.location || '',
      dayLabel: days.label,
      dayLines,
      seal,
      accessTitle: seal && access.toLowerCase() === seal.toLowerCase() ? '' : access,
      holder,
      holderDocument: maskDocument(pass.attendeeDni ?? pass.dni),
      gateCode: pass.gateCode || '',
      ticketCode: pass.ticketCode || '',
    },
  }
}
