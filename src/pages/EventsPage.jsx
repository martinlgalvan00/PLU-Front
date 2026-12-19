import '../styles/pages/design-phase2.css'
import '../styles/pages/event-landing-themes.css'
import '../styles/pages/events.css'
import '../styles/components/page-skeleton.css'
import '../styles/layout/design-page-notebook.css'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, CalendarDays, Ticket } from 'lucide-react'
import PluPageHero from '../components/layout/PluPageHero.jsx'
import FilterPills from '../components/ui/FilterPills.jsx'
import MotionContentSwap from '../motion/MotionContentSwap.tsx'
import Button from '../components/ui/Button.jsx'
import EventCalendar from '../components/ui/EventCalendar.jsx'
import EventCountdown from '../components/ui/EventCountdown.jsx'
import EventCard from '../components/ui/EventCard.jsx'
import EventLiveStream from '../components/ui/EventLiveStream.jsx'
import EventPublicMaterials from '../components/ui/EventPublicMaterials.jsx'
import EventsTeaser from '../components/ui/EventsTeaser.jsx'
import PitbullBrandMark from '../components/ui/PitbullBrandMark.jsx'
import Reveal from '../components/ui/Reveal.jsx'
import StaggerReveal from '../components/ui/StaggerReveal.jsx'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { UPCOMING_EVENTS } from '../lib/events.js'
import { withPublicEventStatus } from '../lib/publicRegistrationPhase.js'
import { isEventInProgress } from '../lib/eventInProgress.js'
import { getStatusMeta } from '../lib/status.js'
import {
  getFeaturedEvent,
  getFeaturedEventDestination,
  getNextUpcomingEvent,
  getRegistrableCatalogEvents,
  isPitbullClassicEvent,
  sortEventsForCalendar,
} from '../lib/eventNavigation.js'
import {
  eventHasEditorialLanding,
  eventLandingFaqItems,
  eventLandingFromEvent,
  eventLandingThemeId,
} from '../lib/eventLanding.js'
import { landingPaletteStyle } from '../lib/eventLandingPalette.js'
import EventCalendarActions from '../components/ui/EventCalendarActions.jsx'
import EventWeighInSchedule, {
  eventHasWeighInWindows,
} from '../components/ui/EventWeighInSchedule.jsx'
import {
  eventShowsPublicFaq,
  eventShowsPublicLivestream,
  eventShowsPublicWeighIns,
} from '../lib/eventPublicSurface.js'
import { ensureEventCalendarFields } from '../lib/calendar.js'
import { resolveEventLogo } from '../lib/eventMark.js'
import { resolveAthleteEventStatus } from '../lib/athleteEventStatus.js'
import { isStaffSession } from '../lib/roles.js'
import {
  cheapestTicketTypePrice,
  resolveEventPricing,
  ticketPricingFromEvent,
} from '../lib/eventPricing.js'
import { money } from '../lib/format.js'
import { useResource } from '../lib/resourceCache.js'
import { PUBLIC_RESOURCES } from '../services/publicViewData.js'
import EventsCatalogSkeleton from '../components/ui/EventsCatalogSkeleton.jsx'
import { env } from '../config/env.js'
import { canBuyEventTickets, isEventRegistrationOpen } from '../lib/eventPublicActions.js'
import { ticketOfferCopyKey } from '../lib/ticketSalesState.js'
import { usePublicTicketOffer } from '../hooks/useTicketAvailability.js'
import { isPaidCheckoutOpen } from '../lib/registrationSchedule.js'
import { getEventComboAvailability } from '../services/comboOfferService.js'
import { hasCurrentMembership } from '../services/membershipService.js'
import SeasonComboOffer from '../components/ui/SeasonComboOffer.jsx'

function EventStatusBadge({ event, t }) {
  // "En vivo" mientras se disputa; si no, el estado público de siempre.
  const { label, tone } = getStatusMeta(isEventInProgress(event) ? 'en_vivo' : event.status, t)
  return <span className={`events-status-badge events-status-badge--${tone}`}>{label}</span>
}

function EventsDetailPanel({
  event,
  onRegister,
  onViewEvent,
  registerLabel,
  athleteStatus = null,
  comboOffer = null,
  comboPricing = null,
  t,
  minimal = false,
  registrationCheckoutEnabled = true,
}) {
  if (!event) {
    return (
      <div
        className={`events-detail events-detail--empty${minimal ? ' events-detail--minimal' : ''}`}
      >
        <p>{t('pages.events.emptyDetail')}</p>
      </div>
    )
  }

  const checkoutOpen =
    registrationCheckoutEnabled &&
    isPaidCheckoutOpen(event, env, new Date(), { checkoutKind: 'registration' })
  const statusAllowsRegister =
    event.status === 'inscripcion_abierta' || event.status === 'cupos_limitados'
  const holdsSpot = athleteStatus === 'registered' || athleteStatus === 'observed'
  const canRegister = checkoutOpen && statusAllowsRegister && !holdsSpot
  const showComingSoonCta = !checkoutOpen && statusAllowsRegister && !holdsSpot
  const statusCopy = t(`pages.events.statusCopy.${event.status}`)
  const hasStatusCopy = statusCopy && statusCopy !== `pages.events.statusCopy.${event.status}`
  const athleteStatusLabel = athleteStatus ? t(`pages.events.athleteStatus.${athleteStatus}`) : null
  const athleteStatusHint = athleteStatus
    ? t(`pages.events.athleteStatusHint.${athleteStatus}`)
    : null
  const resolvedRegisterLabel = !checkoutOpen
    ? t('pages.members.ctaCheckoutSoon')
    : athleteStatus === 'needs_membership'
      ? t('pages.events.athleteStatusAction.needs_membership')
      : athleteStatus === 'pending_payment'
        ? t('pages.events.athleteStatusAction.pending_payment')
        : registerLabel
  // El combo se muestra solo junto al CTA de inscripción real: si el registro
  // está cerrado o ya se completó, la promo tampoco tiene sentido.
  const showCombo = Boolean(comboOffer) && canRegister
  const eventLogo = resolveEventLogo(event)
  const landing = eventLandingFromEvent(event)
  const faqItems = eventShowsPublicFaq(event) ? eventLandingFaqItems(landing.slots) : []
  const themeId = eventLandingThemeId(event)
  const paletteStyle = landingPaletteStyle(landing.layout, { withBackground: false })

  if (minimal) {
    const hintReady =
      Boolean(athleteStatusHint) &&
      athleteStatusHint !== `pages.events.athleteStatusHint.${athleteStatus}`
    // Visitante: el tip de cuenta solo tiene sentido si ya puede inscribirse.
    // En "próximamente" / cerrado mostramos el estado del meet, no marketing.
    const showGuestHint = athleteStatus === 'guest' && canRegister && hintReady
    const showPersonalHint =
      athleteStatus &&
      athleteStatus !== 'guest' &&
      athleteStatus !== 'closed' &&
      hintReady
    const showHint = showGuestHint || showPersonalHint
    const showStatusLine = hasStatusCopy && !showGuestHint
    const pitbull = eventHasEditorialLanding(event) || isPitbullClassicEvent(event)
    const [dateDay, dateMonth] = String(event.displayDate ?? '').split(/\s+/, 2)

    return (
      <div
        className="events-detail events-detail--minimal event-landing-theme"
        data-event-theme={themeId}
        style={paletteStyle}
      >
        <p className="events-detail__panel-eyebrow">{t('pages.events.detailPanelEyebrow')}</p>

        <div className="events-detail__brief">
          {dateDay ? (
            <div className="events-detail__date-hero" aria-hidden>
              <span className="events-detail__date-day">{dateDay}</span>
              {dateMonth ? <span className="events-detail__date-month">{dateMonth}</span> : null}
            </div>
          ) : null}

          <div className="events-detail__brief-body">
            <div className="events-detail__head">
              {pitbull ? (
                <>
                  <div className="events-detail__brand">
                    <PitbullBrandMark size="sm" label={event.title} />
                  </div>
                  <h3 className="events-detail__title visually-hidden">{event.title}</h3>
                </>
              ) : (
                <div className="events-detail__identity">
                  {eventLogo ? (
                    <span className="events-detail__mark" aria-hidden="true">
                      <img
                        src={eventLogo}
                        alt=""
                        width={96}
                        height={96}
                        loading="lazy"
                        decoding="async"
                      />
                    </span>
                  ) : null}
                  <h3 className="events-detail__title">{event.title}</h3>
                </div>
              )}
              <EventStatusBadge event={event} t={t} />
            </div>

            <p className="events-detail__meta-line">
              <span className="visually-hidden">{event.displayDate}</span>
              <span>
                {event.venue}
                {event.location ? `, ${event.location}` : ''}
              </span>
            </p>
          </div>
        </div>

        {showStatusLine ? <p className="events-detail__status-copy">{statusCopy}</p> : null}
        {showHint ? <p className="events-detail__athlete-hint">{athleteStatusHint}</p> : null}

        {eventHasWeighInWindows(event) && eventShowsPublicWeighIns(event) ? (
          <section className="events-detail__weighins" aria-label={t('pages.events.weighInsTitle')}>
            <h4 className="events-detail__weighins-title">{t('pages.events.weighInsTitle')}</h4>
            <EventWeighInSchedule windows={event.weighInWindows} />
          </section>
        ) : null}

        {faqItems.length > 0 ? (
          <section
            className="events-detail__faq"
            aria-labelledby="events-detail-faq-title"
          >
            <h4 id="events-detail-faq-title" className="events-detail__faq-title">
              {t('pages.events.landingFaqTitle')}
            </h4>
            <dl className="events-detail__faq-list">
              {faqItems.map((item) => (
                <div key={item.question} className="events-detail__faq-item">
                  <dt>{item.question}</dt>
                  <dd>{item.answer}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}

        {showCombo ? (
          <SeasonComboOffer
            variant="compact"
            className="events-detail__combo-offer"
            membershipPrice={comboPricing?.membership}
            registrationPrice={comboPricing?.registration}
            comboPrice={comboOffer.price}
            endsAt={comboOffer.endsAt}
          />
        ) : null}

        <div className="events-detail__actions">
          {showComingSoonCta ? (
            <p className="events-detail__coming-soon" role="status">
              {t('pages.members.ctaCheckoutSoon')}
            </p>
          ) : null}
          {canRegister && onRegister ? (
            <button
              type="button"
              className="events-detail__text-link events-detail__text-link--primary motion-icon-shift"
              onClick={onRegister}
            >
              {resolvedRegisterLabel}
              <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
            </button>
          ) : null}
          {onViewEvent ? (
            <button
              type="button"
              className={`events-detail__text-link motion-icon-shift${canRegister ? '' : ' events-detail__text-link--primary'}`}
              onClick={onViewEvent}
            >
              {t('pages.events.viewFull')}
              <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
            </button>
          ) : null}
        </div>

        {eventShowsPublicLivestream(event) ? (
          <EventLiveStream
            liveStatus={event.liveStatus}
            liveStreamUrl={event.liveStreamUrl}
            liveStreamProvider={event.liveStreamProvider}
          />
        ) : null}

        <EventCalendarActions event={event} className="events-detail__calendar" variant="minimal" />
      </div>
    )
  }

  return (
    <div className="events-detail event-landing-theme" data-event-theme={themeId} style={paletteStyle}>
      <div className="events-detail__head">
        {isPitbullClassicEvent(event) ? (
          <>
            <div className="events-detail__brand">
              <PitbullBrandMark size="md" label={event.title} />
            </div>
            <h3 className="events-detail__title visually-hidden">{event.title}</h3>
          </>
        ) : (
          <div className="events-detail__identity">
            {eventLogo ? (
              <span className="events-detail__mark" aria-hidden="true">
                <img
                  src={eventLogo}
                  alt=""
                  width={96}
                  height={96}
                  loading="lazy"
                  decoding="async"
                />
              </span>
            ) : null}
            <h3 className="events-detail__title">{event.title}</h3>
          </div>
        )}
        <EventStatusBadge event={event} t={t} />
      </div>

      <p className="events-detail__meta-line">
        <span>{event.displayDate}</span>
        <span className="events-detail__meta-sep" aria-hidden>
          ·
        </span>
        <span>
          {event.venue}, {event.location}
        </span>
      </p>

      {hasStatusCopy ? <p className="events-detail__status-copy">{statusCopy}</p> : null}
      {athleteStatusLabel && athleteStatus !== 'guest' ? (
        <p className="events-detail__athlete-status">{athleteStatusLabel}</p>
      ) : null}
      {athleteStatusHint &&
      athleteStatusHint !== `pages.events.athleteStatusHint.${athleteStatus}` &&
      (athleteStatus !== 'guest' || canRegister) ? (
        <p className="events-detail__athlete-hint">{athleteStatusHint}</p>
      ) : null}

      {eventHasWeighInWindows(event) && eventShowsPublicWeighIns(event) ? (
        <section className="events-detail__weighins" aria-label={t('pages.events.weighInsTitle')}>
          <h4 className="events-detail__weighins-title">{t('pages.events.weighInsTitle')}</h4>
          <EventWeighInSchedule windows={event.weighInWindows} />
        </section>
      ) : null}

      <EventPublicMaterials event={event} />

      {faqItems.length > 0 ? (
        <section className="events-detail__faq" aria-labelledby="events-detail-faq-title">
          <h4 id="events-detail-faq-title" className="events-detail__faq-title">
            {t('pages.events.landingFaqTitle')}
          </h4>
          <dl className="events-detail__faq-list">
            {faqItems.map((item) => (
              <div key={item.question} className="events-detail__faq-item">
                <dt>{item.question}</dt>
                <dd>{item.answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {showCombo ? (
        <SeasonComboOffer
          variant="compact"
          className="events-detail__combo-offer"
          membershipPrice={comboPricing?.membership}
          registrationPrice={comboPricing?.registration}
          comboPrice={comboOffer.price}
          endsAt={comboOffer.endsAt}
        />
      ) : null}

      <div className="events-detail__actions">
        {canRegister && onRegister ? (
          <Button
            className="events-detail__cta events-detail__cta--primary motion-icon-shift"
            onClick={onRegister}
          >
            {resolvedRegisterLabel}
            <ArrowRight size={15} aria-hidden className="motion-icon-shift__target" />
          </Button>
        ) : null}
        {showComingSoonCta ? (
          <p className="events-detail__coming-soon" role="status">
            {t('pages.members.ctaCheckoutSoon')}
          </p>
        ) : null}
        {onViewEvent ? (
          <Button
            variant="outline"
            className="events-detail__cta events-detail__cta--secondary motion-icon-shift"
            onClick={onViewEvent}
          >
            {t('pages.events.viewFull')}
            <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
          </Button>
        ) : null}
      </div>

      {eventShowsPublicLivestream(event) ? (
        <EventLiveStream
          liveStatus={event.liveStatus}
          liveStreamUrl={event.liveStreamUrl}
          liveStreamProvider={event.liveStreamProvider}
        />
      ) : null}

      <EventCalendarActions event={event} className="events-detail__calendar" compact />
    </div>
  )
}

function EventsAudienceTicketsPanel({ event, locale, offer, onBuyTickets, t, minimal = false }) {
  const pricing = ticketPricingFromEvent(event)
  const ticketPrice = cheapestTicketTypePrice(pricing)
  // La misma oferta que la página de compra. `pending` no anuncia
  // "deshabilitadas": el catálogo todavía no asentó.
  const salesOn = offer?.status === 'open'
  const hasPublishedPrice = salesOn && ticketPrice != null
  const closedKey = ticketOfferCopyKey(offer)
  const closedLabel = closedKey ? t(closedKey) : null

  if (offer?.status === 'pending') {
    return (
      <section
        className={`events-public-tickets events-public-tickets--pending${minimal ? ' events-public-tickets--minimal' : ''}`}
        aria-labelledby="events-public-tickets-title"
        aria-busy="true"
      >
        <h3 id="events-public-tickets-title" className="events-public-tickets__title">
          {t(minimal ? 'pages.events.publicTicketsTitleShort' : 'pages.events.publicTicketsTitle')}
        </h3>
        <span className="page-skeleton__bar page-skeleton__bar--strong" style={{ '--w': '7rem' }} />
        <span className="page-skeleton__bar" style={{ '--w': '4.5rem' }} />
      </section>
    )
  }

  if (minimal) {
    return (
      <section
        className={`events-public-tickets events-public-tickets--minimal${salesOn ? '' : ' events-public-tickets--closed'}`}
        aria-labelledby="events-public-tickets-title"
      >
        <div className="events-public-tickets__band">
          <h3 id="events-public-tickets-title" className="events-public-tickets__title">
            {t('pages.events.publicTicketsTitleShort')}
          </h3>
          <p className="events-public-tickets__price">
            {hasPublishedPrice ? (
              <>
                <span className="events-public-tickets__price-caption">
                  {t('pages.events.publicTicketsFromCaption')}
                </span>
                <span className="events-public-tickets__price-value">
                  {money(ticketPrice, locale)}
                </span>
              </>
            ) : (
              <span className="events-public-tickets__price-closed">
                {salesOn ? t('pages.events.ticketsOnSaleStatus') : closedLabel}
              </span>
            )}
          </p>
          {salesOn ? (
            <button
              type="button"
              className="events-public-tickets__text-link motion-icon-shift"
              onClick={onBuyTickets}
            >
              {t('pages.events.publicTicketsCta')}
              <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
            </button>
          ) : null}
        </div>
      </section>
    )
  }

  return (
    <section className="events-public-tickets" aria-labelledby="events-public-tickets-title">
      <div className="events-public-tickets__copy">
        <span className="events-public-tickets__eyebrow">
          {t('pages.events.publicTicketsEyebrow')}
        </span>
        <h3 id="events-public-tickets-title">{t('pages.events.publicTicketsTitle')}</h3>
        <p>{t('pages.events.publicTicketsLead')}</p>
      </div>
      <div className="events-public-tickets__aside">
        <p className="events-public-tickets__price">
          {hasPublishedPrice
            ? t('pages.events.publicTicketsFrom', { price: money(ticketPrice, locale) })
            : salesOn
              ? t('pages.events.ticketsOnSaleStatus')
              : closedLabel}
        </p>
        <Button
          variant="outline"
          className="events-public-tickets__cta motion-icon-shift"
          onClick={onBuyTickets}
          disabled={!salesOn}
        >
          <Ticket size={14} aria-hidden />
          {t('pages.events.publicTicketsCta')}
          <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
        </Button>
      </div>
    </section>
  )
}

export default function EventsPage({
  initialEventSlug,
  onNavigate,
  onSelectEvent,
  events: eventsProp = UPCOMING_EVENTS,
  // Landings en construcción: solo entran al calendario las que venden.
  underConstructionEvents = [],
  session,
  memberships = [],
  registrations = [],
  checkoutAvailability = {},
  // Vista previa del staff: muestra el evento tal cual llega por props, sin
  // pisarlo con lo guardado en el servidor.
  disableRemote = false,
}) {
  const { locale, t } = useI18n()
  // El catálogo (título/venue/pricing) sigue viniendo del prop de arriba
  // (localStorage/mock); acá lo enriquecemos con lo que ya es real en
  // Supabase (calendario/directo) matcheando por slug — sin bloquear el
  // render si Supabase no responde (queda el evento tal cual vino).
  // Caché de la visita (resourceCache): volver al calendario, o llegar desde un
  // link precargado, lo pinta sin esperar y lo actualiza detrás.
  const remoteCatalog = useResource(
    PUBLIC_RESOURCES.eventsCatalog.key,
    PUBLIC_RESOURCES.eventsCatalog.fetcher,
    { maxAgeMs: PUBLIC_RESOURCES.eventsCatalog.maxAgeMs, enabled: !disableRemote },
  )
  const supabaseBySlug = useMemo(
    () =>
      Array.isArray(remoteCatalog.data)
        ? Object.fromEntries(remoteCatalog.data.map((row) => [row.slug, row]))
        : {},
    [remoteCatalog.data],
  )
  // La consulta ya respondió (bien o mal): recién ahí un slug ausente es "no existe"
  // y no "todavía no llegó".
  const catalogSettled = remoteCatalog.status !== 'loading'

  // Anuncio "Pronto habrá novedades". Arranca apagado y así se queda si la
  // lectura falla: un anuncio de hype no puede aparecer por un error de red.
  const teaser = useResource(PUBLIC_RESOURCES.siteTeaser.key, PUBLIC_RESOURCES.siteTeaser.fetcher, {
    maxAgeMs: PUBLIC_RESOURCES.siteTeaser.maxAgeMs,
    enabled: !disableRemote,
  })
  const teaserEnabled = teaser.data?.eventsEnabled === true

  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }),
    [locale],
  )

  const formatEventDate = useCallback(
    (dateISO) => {
      const parts = dateFormatter.formatToParts(new Date(dateISO))
      const day = parts.find((part) => part.type === 'day')?.value ?? ''
      const month = parts.find((part) => part.type === 'month')?.value ?? ''
      return `${day} ${month}`
    },
    [dateFormatter],
  )

  /** "11–13 dic" para un meet de varias jornadas del mismo mes; si no, la fecha de inicio. */
  const formatEventDisplayDate = useCallback(
    (event) => {
      if (!event.dateISO) return event.date
      const start = formatEventDate(event.dateISO)
      const endKey = /^(\d{4}-\d{2}-\d{2})/.exec(String(event.endsAt ?? ''))?.[1]
      if (!endKey || endKey <= event.dateISO.slice(0, 10)) return start
      const [startDay, month] = start.split(' ')
      const [endDay, endMonth] = formatEventDate(endKey).split(' ')
      return month === endMonth ? `${startDay}–${endDay} ${month}` : start
    },
    [formatEventDate],
  )

  const events = useMemo(() => {
    const eventsBySlug = new Map()
    for (const event of [...eventsProp, ...underConstructionEvents]) {
      if (event?.slug) eventsBySlug.set(event.slug, event)
    }
    for (const event of Object.values(supabaseBySlug)) {
      if (event?.slug) eventsBySlug.set(event.slug, { ...eventsBySlug.get(event.slug), ...event })
    }

    // Una landing en construcción que ya vende se lista: la inscripción no
    // espera a la página oficial. Cerrada, sigue fuera del calendario.
    return getRegistrableCatalogEvents([...eventsBySlug.values()], {
      registrationEnabled: checkoutAvailability.registrationEnabled !== false,
    }).map((event) => {
      const merged = withPublicEventStatus(
        ensureEventCalendarFields({ ...event, ...supabaseBySlug[event.slug] }),
        new Date(),
        { registrationEnabled: checkoutAvailability.registrationEnabled !== false },
      )
      return {
        ...merged,
        displayDate: formatEventDisplayDate(merged),
      }
    })
  }, [
    eventsProp,
    underConstructionEvents,
    supabaseBySlug,
    formatEventDisplayDate,
    checkoutAvailability.registrationEnabled,
  ])

  const spotlightEvent = getFeaturedEvent(events)
  const nextEvent = useMemo(() => getNextUpcomingEvent(events), [events])
  // Se guarda el slug (no el objeto) para que `selected` siempre refleje la
  // versión más reciente del evento en `events` — incluidos los campos que
  // llegan async desde Supabase (calendario/directo) después del primer render.
  // Si llega un slug por deep-link (/evento/:slug), arranca con ese preseleccionado.
  const [selectedSlug, setSelectedSlug] = useState(() => {
    if (initialEventSlug && eventsProp.some((event) => event.slug === initialEventSlug)) {
      return initialEventSlug
    }
    return spotlightEvent?.slug ?? null
  })
  const selected = events.find((event) => event.slug === selectedSlug) ?? null
  const [filter, setFilter] = useState('all')
  const [calendarFocus, setCalendarFocus] = useState(spotlightEvent?.dateISO ?? '2026-12-01')
  const [calendarFocusNonce, setCalendarFocusNonce] = useState(0)

  // El catálogo público llega de forma asíncrona. Si el deep-link apunta a
  // un evento que todavía no estaba en el seed inicial, no hay que perder ese
  // slug ni dejar seleccionado el fallback. Apenas aparece el evento real, lo enfocamos.
  useEffect(() => {
    if (!initialEventSlug) return
    const linkedEvent = events.find((event) => event.slug === initialEventSlug)
    if (!linkedEvent) return

    setSelectedSlug((current) => (current === linkedEvent.slug ? current : linkedEvent.slug))
    setCalendarFocus((current) => (current === linkedEvent.dateISO ? current : linkedEvent.dateISO))
  }, [events, initialEventSlug])

  const filters = useMemo(
    () => [
      ['all', t('pages.events.filters.allShort')],
      ['open', t('pages.events.filters.openShort')],
      ['soon', t('pages.events.filters.soonShort')],
      ['done', t('pages.events.filters.doneShort')],
    ],
    [t],
  )

  const filterLabels = useMemo(
    () => ({
      all: t('pages.events.filterLabels.all'),
      open: t('pages.events.filterLabels.open'),
      soon: t('pages.events.filterLabels.soon'),
      done: t('pages.events.filterLabels.done'),
    }),
    [t],
  )

  const filteredEvents = useMemo(() => {
    const shown = events.filter((event) => {
      if (filter === 'open') {
        return event.status === 'inscripcion_abierta' || event.status === 'cupos_limitados'
      }
      if (filter === 'soon') return event.status === 'proximamente'
      if (filter === 'done') return event.status === 'finalizado'
      return event.status !== 'finalizado'
    })
    return sortEventsForCalendar(shown, { finished: filter === 'done' })
  }, [events, filter])

  const listEvents = filteredEvents

  useEffect(() => {
    if (listEvents.length === 0) {
      setSelectedSlug(null)
      return
    }

    const stillVisible = listEvents.some((event) => event.slug === selectedSlug)
    if (!stillVisible) {
      const next = listEvents[0]
      setSelectedSlug(next.slug)
      setCalendarFocus(next.dateISO)
    }
  }, [listEvents, selectedSlug])

  function focusEvent(event, { revealPanel = false } = {}) {
    setSelectedSlug(event.slug)
    setCalendarFocus(event.dateISO)
    setCalendarFocusNonce((current) => current + 1)
    if (!revealPanel || typeof window === 'undefined') return
    if (!window.matchMedia('(max-width: 1023px)').matches) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.requestAnimationFrame(() => {
      document.getElementById('events-selected-panel')?.scrollIntoView({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'start',
      })
    })
  }

  /** Abre la ficha del evento: Pitbull a su página editorial; el resto a /evento/:slug. */
  function openEvent(event) {
    if (!event?.slug) return
    focusEvent(event)
    const destination = getFeaturedEventDestination(event)
    onNavigate?.(destination.view, destination.options)
  }

  const isAthleteLoggedIn = session?.role === 'athlete_plu'
  const canRegisterAsAthlete = isAthleteLoggedIn || isStaffSession(session)
  const registerLabel = canRegisterAsAthlete
    ? t('pages.events.register')
    : t('pages.events.registerAndCreateProfile')
  const hasActiveMembership = hasCurrentMembership(memberships, session?.athleteId)
  const selectedComboAvailability = selected
    ? getEventComboAvailability(selected, { hasActiveMembership })
    : { offer: null, enabled: false }
  const selectedComboOffer = selectedComboAvailability.enabled
    ? selectedComboAvailability.offer
    : null
  const selectedComboPricing = selectedComboOffer ? resolveEventPricing(selected) : null
  const registrationCheckoutEnabled = checkoutAvailability.registrationEnabled !== false

  function handleRegister(event) {
    onSelectEvent?.(event)
  }

  const isRegistrationOpen = (event) =>
    isEventRegistrationOpen(event, { registrationEnabled: registrationCheckoutEnabled })

  const visibleEventCount = listEvents.length

  const eventCountLabel =
    visibleEventCount === 1
      ? t('pages.events.eventCount_one', { count: visibleEventCount })
      : t('pages.events.eventCount_other', { count: visibleEventCount })

  const eventCountUnit = t(
    visibleEventCount === 1 ? 'pages.events.eventCount_one' : 'pages.events.eventCount_other',
    { count: '' },
  ).trim()

  const ticketsEvent = selected ?? nextEvent ?? spotlightEvent
  const ticketCheckoutOpen = isPaidCheckoutOpen(ticketsEvent, env, new Date(), {
    checkoutKind: 'ticket',
  })
  const ticketsOffer = usePublicTicketOffer(ticketsEvent, {
    catalogSettled: disableRemote || catalogSettled,
    checkoutOpen: ticketCheckoutOpen,
  })

  function eventTicketsOpen(event) {
    if (ticketsEvent && event?.slug && event.slug === ticketsEvent.slug) {
      return ticketsOffer.status === 'open'
    }
    return canBuyEventTickets(event, {
      catalogSettled: disableRemote || catalogSettled,
      checkoutOpen: ticketCheckoutOpen,
    })
  }

  function handleEventCardAction(event) {
    if (isRegistrationOpen(event)) {
      handleRegister(event)
      return
    }
    if (eventTicketsOpen(event)) {
      onNavigate?.('tickets', { eventSlug: event.slug })
      return
    }
    openEvent(event)
  }

  function eventCardActionLabel(event) {
    if (isRegistrationOpen(event)) return registerLabel
    if (eventTicketsOpen(event)) return t('pages.events.publicTicketsCta')
    return t('pages.events.viewFull')
  }

  // Sin ningún meet en el catálogo, filtros en cero y la grilla de un mes vacío
  // no informan nada: un solo bloque dice qué pasa y qué se puede hacer.
  const catalogLoading = events.length === 0 && !disableRemote && !catalogSettled
  const seasonEmpty = events.length === 0 && !catalogLoading

  // Link a un evento que el catálogo ya cargado no tiene (despublicado, terminado
  // o mal tipeado): sin aviso la persona cae en otro evento sin saber por qué.
  const linkedEventMissing =
    Boolean(initialEventSlug) &&
    catalogSettled &&
    events.length > 0 &&
    !events.some((event) => event.slug === initialEventSlug)

  return (
    <main className="page page--design page--plu-ref events-page--design events-page--plu-ref events-page--list-first">
      <PluPageHero
        compact
        material="sleeve"
        align="start"
        className="events-page__hero"
        breadcrumbLabel={t('pages.events.heroBreadcrumb')}
        chapter={t('pages.events.heroChapter')}
        description={t('pages.events.heroDesc')}
        onHome={() => onNavigate('home')}
        title={t('pages.events.heroTitle')}
      />

      <div className="events-page__body">
        {linkedEventMissing ? (
          <p className="events-page__notice" role="status">
            {t('pages.events.eventNotFound', { slug: initialEventSlug })}
          </p>
        ) : null}
        {seasonEmpty ? (
          <section className="events-season-empty" aria-labelledby="events-season-empty-title">
            <CalendarDays
              className="events-season-empty__icon"
              size={28}
              strokeWidth={1.5}
              aria-hidden
            />
            <h2 id="events-season-empty-title" className="events-season-empty__title">
              {t('pages.events.seasonEmptyTitle')}
            </h2>
            <p className="events-season-empty__lead">{t('pages.events.seasonEmptyLead')}</p>
            <div className="events-season-empty__actions">
              <Button className="motion-icon-shift" onClick={() => onNavigate('members')}>
                {t('hero.ctaAffiliate')}
                <ArrowRight size={15} aria-hidden className="motion-icon-shift__target" />
              </Button>
              <button
                type="button"
                className="events-list__empty-link motion-icon-shift"
                onClick={() => onNavigate('results')}
              >
                {t('hero.ctaResults')}
                <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
              </button>
            </div>
          </section>
        ) : null}

        {catalogLoading ? <EventsCatalogSkeleton label={t('pages.events.catalogLoading')} /> : null}

        {seasonEmpty || catalogLoading ? null : (
          <>
            <div className="events-page__toolbar">
              <div className="events-page__filters-shell plu-tab-rail__shell">
                <FilterPills
                  active={filter}
                  ariaLabel={t('pages.events.filterAria')}
                  className="events-page__filters filter-pills--refined plu-tab-rail"
                  onChange={setFilter}
                  options={filters}
                />
              </div>
              <span
                className="plu-meta-chip plu-meta-chip--divider events-page__count"
                aria-label={eventCountLabel}
                aria-live="polite"
              >
                <span className="plu-meta-chip__value" aria-hidden="true">
                  {visibleEventCount}
                </span>
                <span className="plu-meta-chip__unit" aria-hidden="true">
                  {eventCountUnit}
                </span>
              </span>
            </div>

            <MotionContentSwap swapKey={filter} className="events-main-column">
              {listEvents.length > 0 ? (
                <StaggerReveal
                  className="events-list events-list--design events-list--minimal"
                  stagger={48}
                >
                  {listEvents.map((event) => (
                    <EventCard
                      key={event.slug}
                      date={event.displayDate}
                      title={event.title}
                      slug={event.slug}
                      logoUrl={event.logoUrl}
                      venue={event.venue}
                      location={event.location}
                      status={event.status}
                      inProgress={isEventInProgress(event)}
                      brand={isPitbullClassicEvent(event) ? 'pitbull' : null}
                      selected={selected?.slug === event.slug}
                      athleteStatus={resolveAthleteEventStatus({
                        event,
                        session,
                        registrations,
                        memberships,
                      })}
                      ticketsAvailable={eventTicketsOpen(event)}
                      onSelect={() => focusEvent(event, { revealPanel: true })}
                      onAction={() => handleEventCardAction(event)}
                      actionLabel={eventCardActionLabel(event)}
                      actionLive={isRegistrationOpen(event) || eventTicketsOpen(event)}
                      variant="minimal"
                    />
                  ))}
                </StaggerReveal>
              ) : (
                <div className="events-list__empty">
                  <p>{t('pages.events.emptyList', { filter: filterLabels[filter] })}</p>
                  {filter !== 'all' ? (
                    <button
                      type="button"
                      className="events-list__empty-link motion-icon-shift"
                      onClick={() => setFilter('all')}
                    >
                      {t('nav.viewAllEvents')}
                      <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
                    </button>
                  ) : null}
                </div>
              )}
            </MotionContentSwap>

            {/* El archivo no es lugar para un "se viene": en Finalizados no se muestra. */}
            {teaserEnabled && filter !== 'done' ? (
              <EventsTeaser className="events-page__teaser" />
            ) : null}

            <Reveal
              variant="from-left"
              as="section"
              className="events-calendar-board events-calendar-board--secondary"
              aria-label={t('pages.events.calendarSectionTitle')}
            >
              {nextEvent ? (
                <EventCountdown
                  event={nextEvent}
                  className="events-calendar-board__countdown"
                  compact
                  onNavigate={() => openEvent(nextEvent)}
                />
              ) : (
                <header className="events-calendar-board__head">
                  <h2 className="events-calendar-board__title">
                    {t('pages.events.calendarSectionTitle')}
                  </h2>
                </header>
              )}
              <div className="events-calendar-board__grid">
                <div className="events-calendar-board__calendar">
                  <EventCalendar
                    events={filteredEvents}
                    initialDate="2026-12-01"
                    focusDateISO={calendarFocus}
                    focusNonce={calendarFocusNonce}
                    selectedEventSlug={selected?.slug}
                    onEventSelect={(event) => focusEvent(event, { revealPanel: true })}
                  />
                </div>
                <div className="events-calendar-board__panel" id="events-selected-panel">
                  <MotionContentSwap swapKey={selected?.slug || ticketsEvent?.slug || 'none'}>
                    <div className="events-calendar-board__selection">
                      <EventsDetailPanel
                        event={selected}
                        minimal
                        athleteStatus={
                          selected
                            ? resolveAthleteEventStatus({
                                event: selected,
                                session,
                                registrations,
                                memberships,
                              })
                            : null
                        }
                        onRegister={selected ? () => handleRegister(selected) : undefined}
                        onViewEvent={selected ? () => openEvent(selected) : undefined}
                        registerLabel={registerLabel}
                        comboOffer={selectedComboOffer}
                        comboPricing={selectedComboPricing}
                        registrationCheckoutEnabled={registrationCheckoutEnabled}
                        t={t}
                      />
                      {ticketsEvent ? (
                        <EventsAudienceTicketsPanel
                          event={ticketsEvent}
                          locale={locale}
                          minimal
                          offer={ticketsOffer}
                          onBuyTickets={() => onNavigate('tickets', { eventSlug: ticketsEvent.slug })}
                          t={t}
                        />
                      ) : null}
                    </div>
                  </MotionContentSwap>
                </div>
              </div>
            </Reveal>
          </>
        )}
      </div>
    </main>
  )
}
