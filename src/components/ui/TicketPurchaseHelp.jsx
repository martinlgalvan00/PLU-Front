import { AtSign, Mail } from 'lucide-react'
import FAQAccordion from './FAQAccordion.jsx'
import { buildMailtoHref, CONTACT_EMAIL } from '../../lib/contact.js'
import { TICKET_HELP_ANCHOR, TICKET_HELP_TOPICS } from '../../lib/ticketPurchaseHelp.js'

const INSTAGRAM_URL = 'https://www.instagram.com/powerlifting.united.ar/'

/**
 * «¿Problemas para comprar?»: un tema por problema real de la compra, con qué
 * hacer, y el contacto para lo que no se resuelve solo.
 *
 * `topic` abre ese tema al montar; quien la usa la remonta con otra `key` para
 * abrir otro (el error de la compra la manda al tema que corresponde).
 */
export default function TicketPurchaseHelp({ eventTitle = '', t, topic = null }) {
  const items = TICKET_HELP_TOPICS.map((id) => ({
    q: t(`pages.ticketsPage.help.topics.${id}.q`),
    a: t(`pages.ticketsPage.help.topics.${id}.a`),
  }))
  const subject = t('pages.ticketsPage.help.mailSubject', { event: eventTitle || 'PLU' })
  const [mailUser, mailDomain] = CONTACT_EMAIL.split('@')

  return (
    <section
      id={TICKET_HELP_ANCHOR}
      className="tickets-page__help tickets-page__shell"
      aria-labelledby="tickets-help-title"
      tabIndex={-1}
    >
      <header className="tickets-page__help-head">
        <h2 id="tickets-help-title">{t('pages.ticketsPage.help.title')}</h2>
        <p>{t('pages.ticketsPage.help.lead')}</p>
      </header>
      <FAQAccordion
        idPrefix="ticket-help"
        initialOpenIndex={topic ? TICKET_HELP_TOPICS.indexOf(topic) : -1}
        items={items}
      />
      <div className="tickets-page__help-contact">
        <p>{t('pages.ticketsPage.help.contactLead')}</p>
        <div className="tickets-page__help-links">
          <a
            className="tickets-page__help-link"
            href={INSTAGRAM_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            <AtSign size={16} aria-hidden />
            {t('pages.ticketsPage.help.instagram')}
          </a>
          <a
            className="tickets-page__help-link"
            href={buildMailtoHref({ subject })}
            aria-label={CONTACT_EMAIL}
          >
            <Mail size={16} aria-hidden />
            {/* En el teléfono corta después de la arroba, no en el medio del dominio. */}
            <span>
              {mailUser}@<wbr />
              {mailDomain}
            </span>
          </a>
        </div>
      </div>
    </section>
  )
}
