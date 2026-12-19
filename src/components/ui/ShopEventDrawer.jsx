import { createPortal } from 'react-dom'
import { AnimatePresence, m } from 'motion/react'
import { ArrowRight, CalendarDays, MapPin, X } from 'lucide-react'
import Pill from './Pill.jsx'
import TicketAvailabilityBadge from './TicketAvailabilityBadge.jsx'
import LaunchInterestForm from './LaunchInterestForm.jsx'
import TicketTypeOptions from './TicketTypeOptions.jsx'
import { usePublicTicketOffer, useTicketAvailability } from '../../hooks/useTicketAvailability.js'
import { cheapestTicketTypePrice, ticketPricingFromEvent } from '../../lib/eventPricing.js'
import { ticketOfferCopyKey } from '../../lib/ticketSalesState.js'
import { compactEventDate, money } from '../../lib/format.js'

function shopDrawerDate(event, locale) {
  if (event?.displayDate) return event.displayDate
  if (event?.date) return event.date
  const startKey = /^\d{4}-\d{2}-\d{2}/.exec(String(event?.dateISO ?? event?.startsAt ?? ''))?.[0]
  const endKey = /^\d{4}-\d{2}-\d{2}/.exec(String(event?.endsAt ?? ''))?.[0]
  const sameMonth = startKey && endKey && endKey > startKey && startKey.slice(0, 7) === endKey.slice(0, 7)
  return compactEventDate(
    {
      ...event,
      date: '',
      eventDays: sameMonth ? [{ date: startKey }, { date: endKey }] : event.eventDays,
    },
    locale,
  )
}
import {
  drawerBackdropTransition,
  drawerTransition,
  staggerContainer,
  staggerItem,
} from '../../motion/variants.ts'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import DialogFocusScope from './DialogFocusScope.jsx'

/**
 * Vista rápida de un evento de la Tienda: entradas + merch en un panel
 * lateral, sin abandonar la grilla. La compra real sigue pasando por el
 * flujo de checkout (`onBuyTickets`); esto es solo el "quick look".
 */
export default function ShopEventDrawer({
  open,
  event,
  locale,
  checkoutOpen = true,
  onClose,
  onBuyTickets,
  onViewEvent,
  t,
}) {
  const { reducedMotion } = useMotionConfig()
  const pricing = ticketPricingFromEvent(event)
  const fromPrice = cheapestTicketTypePrice(pricing)
  const offer = usePublicTicketOffer(event, { checkoutOpen, enabled: open })
  const salesOpen = offer.status === 'open'
  const remaining = useTicketAvailability(open && salesOpen ? event?.slug : null)
  const soldOut = remaining === 0
  const canBuy = salesOpen && !soldOut
  const priceLabel = !checkoutOpen
    ? t('pages.shop.checkoutSoonLabel')
    : offer.status === 'blocked'
      ? t(ticketOfferCopyKey(offer))
      : !salesOpen
        ? t('pages.shop.salesClosed')
        : fromPrice == null
          ? t('pages.shop.ticketsAvailable')
          : t('pages.shop.fromPrice', { amount: money(fromPrice, locale) })
  const closedHint = !checkoutOpen
    ? t('pages.shop.checkoutSoonNote')
    : offer.status === 'blocked'
      ? t(ticketOfferCopyKey(offer))
      : t('pages.shop.salesClosed')

  return createPortal(
    <AnimatePresence>
      {open && event ? (
        <>
          <m.button
            type="button"
            className="shop-event-drawer__backdrop"
            aria-label={t('pages.shop.drawerClose')}
            onClick={onClose}
            initial={reducedMotion ? false : 'hidden'}
            animate="visible"
            exit="exit"
            variants={drawerBackdropTransition}
          />
          <m.aside
            className="shop-event-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={t('pages.shop.drawerAria')}
            initial={reducedMotion ? false : 'hidden'}
            animate="visible"
            exit="exit"
            variants={drawerTransition}
          >
            <DialogFocusScope onClose={onClose}>
              <header className="shop-event-drawer__head">
                <div className="shop-event-drawer__head-copy">
                  <div className="shop-event-drawer__eyebrow-row">
                    <span className="shop-event-drawer__eyebrow">
                      {t('pages.shop.drawerEyebrow')}
                    </span>
                    <Pill tone={salesOpen ? 'success' : 'neutral'}>{priceLabel}</Pill>
                  </div>
                  <h2 className="shop-event-drawer__title">{event.title}</h2>
                  <p className="shop-event-drawer__meta">
                    <span className="shop-event-drawer__meta-item">
                      <CalendarDays size={13} aria-hidden />
                      {shopDrawerDate(event, locale)}
                    </span>
                    <span className="shop-event-drawer__meta-sep" aria-hidden>
                      ·
                    </span>
                    <span className="shop-event-drawer__meta-item">
                      <MapPin size={13} aria-hidden />
                      {event.venue}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  className="shop-event-drawer__close"
                  aria-label={t('pages.shop.drawerClose')}
                  onClick={onClose}
                >
                  <X size={18} aria-hidden />
                </button>
              </header>

              <m.div
                className="shop-event-drawer__body"
                {...(reducedMotion
                  ? {}
                  : { initial: 'hidden', animate: 'visible', variants: staggerContainer })}
              >
                <m.section
                  className="shop-event-drawer__block shop-event-drawer__block--tickets"
                  aria-labelledby="shop-drawer-tickets-title"
                  {...(reducedMotion ? {} : { variants: staggerItem })}
                >
                  <div className="shop-event-drawer__section-head">
                    <h3 id="shop-drawer-tickets-title" className="shop-event-drawer__block-title">
                      {t('pages.shop.drawerTicketsHeading')}
                    </h3>
                    {canBuy && fromPrice != null ? (
                      <p className="shop-event-drawer__from">
                        <span>{t('pages.shop.fromPriceCaption')}</span>
                        <strong>{money(fromPrice, locale)}</strong>
                      </p>
                    ) : (
                      <p className="shop-event-drawer__price shop-event-drawer__price--status">
                        {priceLabel}
                      </p>
                    )}
                  </div>

                  {salesOpen ? (
                    <TicketAvailabilityBadge
                      remaining={remaining}
                      className="shop-event-drawer__availability"
                    />
                  ) : null}

                  {/* "Desde $X" no distingue una entrada de espectador de una de
                    entrenador, que es justo lo que se viene a mirar acá. Los
                    tipos se dibujan con la misma pieza que el checkout. */}
                  {canBuy ? (
                    <TicketTypeOptions
                      className="shop-event-drawer__types"
                      locale={locale}
                      showAddons={false}
                      t={t}
                      ticketTypes={pricing.ticketTypes}
                    />
                  ) : (
                    <div className="shop-event-drawer__cta-wrap">
                      <button
                        type="button"
                        className="btn shop-event-drawer__cta shop-event-drawer__cta--editorial"
                        onClick={() => onViewEvent(event)}
                      >
                        <span>{t('pages.shop.featuredViewDetail')}</span>
                        <ArrowRight size={16} aria-hidden />
                      </button>
                      {closedHint !== priceLabel ? (
                        <p className="shop-event-drawer__cta-hint">{closedHint}</p>
                      ) : null}
                      {!checkoutOpen && (
                        <div className="shop-event-drawer__interest">
                          <LaunchInterestForm source="shop_drawer" eventSlug={event.slug} />
                        </div>
                      )}
                    </div>
                  )}
                </m.section>

                <m.section
                  className="shop-event-drawer__block shop-event-drawer__block--merch"
                  aria-labelledby="shop-drawer-merch-title"
                  {...(reducedMotion ? {} : { variants: staggerItem })}
                >
                  <div className="shop-event-drawer__merch-head">
                    <h3 id="shop-drawer-merch-title" className="shop-event-drawer__block-title">
                      {t('pages.shop.merchTitle')}
                    </h3>
                    <span className="shop-event-drawer__soon">{t('pages.shop.merchSoon')}</span>
                  </div>
                  <p className="shop-event-drawer__text">{t('pages.shop.merchText')}</p>
                </m.section>
              </m.div>

              <footer
                className={`shop-event-drawer__foot${canBuy ? ' shop-event-drawer__foot--buy' : ''}`}
              >
                {canBuy ? (
                  <div className="shop-event-drawer__cta-wrap">
                    <button
                      type="button"
                      className="btn shop-event-drawer__cta"
                      onClick={() => onBuyTickets(event)}
                    >
                      <span>{t('pages.shop.buyTickets')}</span>
                      <ArrowRight size={16} aria-hidden />
                    </button>
                    <p className="shop-event-drawer__cta-hint">
                      {t('pages.shop.drawerTicketsHint')}
                    </p>
                  </div>
                ) : null}
                <button
                  type="button"
                  className="shop-event-drawer__view-link"
                  onClick={() => onViewEvent(event)}
                >
                  {t('pages.shop.drawerViewEvent')}
                  <ArrowRight size={15} aria-hidden />
                </button>
              </footer>
            </DialogFocusScope>
          </m.aside>
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  )
}
