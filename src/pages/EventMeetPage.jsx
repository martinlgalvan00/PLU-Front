import '../styles/pages/design-phase2.css'
import '../styles/pages/event-landing-themes.css'
import '../styles/pages/event-meet-page.css'
import '../styles/pages/results.css'
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, MapPin } from 'lucide-react'
import Button from '../components/ui/Button.jsx'
import EventCalendarActions from '../components/ui/EventCalendarActions.jsx'
import EventLiveStream from '../components/ui/EventLiveStream.jsx'
import EventPublicMaterials from '../components/ui/EventPublicMaterials.jsx'
import EventWeighInSchedule, {
  eventHasWeighInWindows,
} from '../components/ui/EventWeighInSchedule.jsx'
import ListSkeleton from '../components/ui/ListSkeleton.jsx'
import ResultsTopThree from '../components/ui/ResultsTopThree.jsx'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { resolveAthleteEventStatus } from '../lib/athleteEventStatus.js'
import { ensureEventCalendarFields } from '../lib/calendar.js'
import { describePublicCapacity } from '../lib/eventCapacityPublic.js'
import {
  eventLandingFaqItems,
  eventLandingFromEvent,
  eventLandingThemeId,
} from '../lib/eventLanding.js'
import { landingPaletteStyle } from '../lib/eventLandingPalette.js'
import { resolveEventLogo } from '../lib/eventMark.js'
import { buildExternalMapUrl, getEventAddress } from '../lib/eventMap.js'
import { isEventRegistrationOpen } from '../lib/eventPublicActions.js'
import {
  eventPublicTitle,
  eventShowsPublicFaq,
  eventShowsPublicLivestream,
  eventShowsPublicWeighIns,
} from '../lib/eventPublicSurface.js'
import { resolveEventPricing } from '../lib/eventPricing.js'
import { money } from '../lib/format.js'
import { withPublicEventStatus } from '../lib/publicRegistrationPhase.js'
import { isStaffSession } from '../lib/roles.js'
import { getStatusMeta } from '../lib/status.js'
import { useEventRegistrationCapacity } from '../hooks/useEventRegistrationCapacity.js'
import { getPublicMeetSheet, listPublishedMeetSlugs } from '../services/publicResultsService.js'
import { offeringFromRules } from '../../shared/eventOffering.js'

function formatMeetDate(event, locale) {
  const start = event?.startsAt || event?.dateISO
  if (!start) return event?.date ?? ''
  const formatter = new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  const startLabel = formatter.format(new Date(start))
  if (!event?.endsAt) return startLabel
  const endLabel = formatter.format(new Date(event.endsAt))
  return startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`
}

function formatWindow(value, locale) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'es-AR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).format(date)
}

export default function EventMeetPage({
  event,
  onNavigate,
  onSelectEvent,
  session = null,
  memberships = [],
  registrations = [],
  checkoutAvailability = {},
}) {
  const { locale, t } = useI18n()
  const [sheet, setSheet] = useState(null)
  const [sheetPhase, setSheetPhase] = useState('idle')

  const liveEvent = useMemo(() => {
    if (!event) return null
    return withPublicEventStatus(ensureEventCalendarFields(event), new Date(), {
      registrationEnabled: checkoutAvailability.registrationEnabled !== false,
    })
  }, [checkoutAvailability.registrationEnabled, event])

  const capacity = useEventRegistrationCapacity(liveEvent?.slug, {
    enabled: Boolean(liveEvent?.slug),
    fallbackRegistered: liveEvent?.registrationCount ?? 0,
    fallbackSlots: liveEvent?.slots ?? liveEvent?.capacity ?? 0,
  })

  useEffect(() => {
    if (!liveEvent?.slug) return undefined
    let cancelled = false
    setSheet(null)
    setSheetPhase('loading')
    listPublishedMeetSlugs()
      .then((payload) => {
        const slugs = Array.isArray(payload?.slugs) ? payload.slugs : []
        if (!slugs.includes(liveEvent.slug)) {
          if (!cancelled) setSheetPhase('ready')
          return null
        }
        return getPublicMeetSheet(liveEvent.slug)
      })
      .then((data) => {
        if (cancelled || !data) return
        setSheet(data)
        setSheetPhase('ready')
      })
      .catch(() => {
        if (!cancelled) setSheetPhase('ready')
      })
    return () => {
      cancelled = true
    }
  }, [liveEvent?.slug])

  if (!liveEvent) {
    return (
      <main className="page event-meet-page">
        <ListSkeleton rows={4} label={t('pages.eventMeet.loading')} />
      </main>
    )
  }

  const landing = eventLandingFromEvent(liveEvent)
  const themeId = eventLandingThemeId(liveEvent)
  const paletteStyle = landingPaletteStyle(landing.layout, { withBackground: false })
  const title = eventPublicTitle(liveEvent)
  const logo = resolveEventLogo(liveEvent)
  const statusMeta = getStatusMeta(liveEvent.status, t)
  const pricing = resolveEventPricing(liveEvent)
  const offering = liveEvent.offering ?? offeringFromRules(liveEvent.rules)
  const faqItems = eventShowsPublicFaq(liveEvent) ? eventLandingFaqItems(landing.slots) : []
  const address = getEventAddress(liveEvent)
  const mapsUrl = buildExternalMapUrl(liveEvent)
  const athleteStatus = resolveAthleteEventStatus({
    event: liveEvent,
    session,
    registrations,
    memberships,
  })
  const registrationOpen = isEventRegistrationOpen(liveEvent, {
    registrationEnabled: checkoutAvailability.registrationEnabled !== false,
  })
  const blockedStatus = athleteStatus === 'registered' || athleteStatus === 'pending_payment' || athleteStatus === 'observed'
  const canRegister = registrationOpen && !blockedStatus
  const isAthlete = session?.role === 'athlete_plu' || isStaffSession(session)
  const registerLabel = isAthlete
    ? t('pages.events.register')
    : t('pages.events.registerAndCreateProfile')
  const publicCapacity = describePublicCapacity({
    progressPublic: capacity.progressPublic,
    totalPublic: capacity.totalPublic,
    registered: capacity.registered,
    slots: capacity.slots || liveEvent.slots || liveEvent.capacity || 0,
    remaining: capacity.remaining,
  })
  const finished = liveEvent.status === 'finalizado' || Boolean(sheet)
  const allSheetRows = (sheet?.divisions ?? []).flatMap((division) =>
    (division.lifters ?? []).map((lifter) => ({
      ...lifter,
      division: division.name,
    })),
  )
  const podium = Array.isArray(sheet?.podium) ? sheet.podium : []
  const statusShifted = Boolean(liveEvent.storedStatus && liveEvent.storedStatus !== liveEvent.status)

  function handleRegister() {
    if (athleteStatus === 'pending_payment' || athleteStatus === 'registered' || athleteStatus === 'observed') {
      onNavigate?.('profile')
      return
    }
    onSelectEvent?.(liveEvent)
  }

  return (
    <main
      className="page page--design event-meet-page event-landing-theme"
      data-event-theme={themeId}
      style={paletteStyle}
    >
      <div className="event-meet-page__inner">
        <button
          type="button"
          className="event-meet-page__back"
          onClick={() => onNavigate?.('events')}
        >
          <ArrowLeft size={15} aria-hidden />
          {t('pages.eventMeet.back')}
        </button>

        {liveEvent.heroImageUrl ? (
          <img
            className="event-meet-page__banner"
            src={liveEvent.heroImageUrl}
            alt=""
          />
        ) : null}

        <header className="event-meet-page__hero">
          <div className="event-meet-page__identity">
            {logo ? (
              <img
                className="event-meet-page__logo"
                src={logo}
                alt=""
                width={88}
                height={88}
              />
            ) : null}
            <div>
              <p className="event-meet-page__eyebrow">{t('pages.eventMeet.eyebrow')}</p>
              <h1>{title}</h1>
              <p className="event-meet-page__meta">
                <span>{formatMeetDate(liveEvent, locale)}</span>
                <span>
                  {liveEvent.venue}
                  {liveEvent.location ? ` · ${liveEvent.location}` : ''}
                </span>
              </p>
            </div>
          </div>
          <p className={`event-meet-page__status event-meet-page__status--${statusMeta.tone}`}>
            {statusMeta.label}
          </p>
        </header>
        {statusShifted ? (
          <p className="event-meet-page__status-note" role="status">
            {t('pages.eventMeet.statusShifted')}
          </p>
        ) : null}

        <nav className="event-meet-page__jump" aria-label={t('pages.eventMeet.jumpAria')}>
          <a href="#meet-inscripcion">{t('pages.eventMeet.jumpRegister')}</a>
          <a href="#meet-logistica">{t('pages.eventMeet.jumpLogistics')}</a>
          <a href="#meet-participantes">{t('pages.eventMeet.jumpAthletes')}</a>
          {finished ? <a href="#meet-resultados">{t('pages.eventMeet.jumpResults')}</a> : null}
        </nav>

        <section className="event-meet-page__facts" aria-label={t('pages.eventMeet.factsAria')}>
          <article>
            <span>{t('pages.eventMeet.price')}</span>
            <strong>{money(pricing.registration, locale)}</strong>
          </article>
          <article>
            <span>{t('pages.eventMeet.opens')}</span>
            <strong>{formatWindow(liveEvent.registrationOpensAt, locale) || '—'}</strong>
          </article>
          <article>
            <span>{t('pages.eventMeet.closes')}</span>
            <strong>{formatWindow(liveEvent.registrationClosesAt, locale) || '—'}</strong>
          </article>
          <article>
            <span>{t('pages.eventMeet.capacity')}</span>
            <strong>
              {publicCapacity.showNumbers
                ? publicCapacity.showTotal
                  ? t('pages.eventMeet.capacityValue', {
                      registered: publicCapacity.registered,
                      slots: publicCapacity.slots,
                    })
                  : t('pages.eventMeet.capacityRegistered', { registered: publicCapacity.registered })
                : t('pages.eventMeet.capacityHidden')}
            </strong>
          </article>
        </section>

        <section id="meet-inscripcion" className="event-meet-page__panel">
          <h2>{t('pages.eventMeet.registerTitle')}</h2>
          {liveEvent.description ? <p>{liveEvent.description}</p> : null}
          {landing.slots.heroLead ? <p>{landing.slots.heroLead}</p> : null}
          <ul className="event-meet-page__requirements">
            <li>
              {liveEvent.requiresMembership
                ? t('pages.eventMeet.membershipRequired')
                : t('pages.eventMeet.membershipOptional')}
            </li>
            <li>{t('pages.eventMeet.profileRequired')}</li>
            {athleteStatus ? (
              <li>{t(`pages.events.athleteStatusHint.${athleteStatus}`)}</li>
            ) : null}
          </ul>
          <div className="event-meet-page__chips">
            {(offering.modalities ?? []).map((item) => (
              <span key={item}>{item}</span>
            ))}
            {(offering.categories ?? []).map((item) => (
              <span key={item}>{item}</span>
            ))}
            {(offering.divisions ?? []).map((item) => (
              <span key={item}>{item}</span>
            ))}
          </div>
          <div className="event-meet-page__actions">
            {canRegister ? (
              <Button className="motion-icon-shift" onClick={handleRegister}>
                {registerLabel}
                <ArrowRight size={15} aria-hidden className="motion-icon-shift__target" />
              </Button>
            ) : athleteStatus === 'pending_payment' || athleteStatus === 'registered' || athleteStatus === 'observed' ? (
              <Button onClick={() => onNavigate?.('profile')}>
                {athleteStatus === 'pending_payment'
                  ? t('pages.events.athleteStatusAction.pending_payment')
                  : t('pages.eventMeet.openAccount')}
              </Button>
            ) : (
              <p role="status">{t(`pages.events.statusCopy.${liveEvent.status}`)}</p>
            )}
            {liveEvent.requiresMembership && athleteStatus === 'needs_membership' ? (
              <Button variant="outline" onClick={() => onNavigate?.('members')}>
                {t('pages.eventMeet.affiliate')}
              </Button>
            ) : null}
          </div>
        </section>

        <section id="meet-logistica" className="event-meet-page__panel">
          <h2>{t('pages.eventMeet.logisticsTitle')}</h2>
          {address ? (
            <p className="event-meet-page__place">
              <MapPin size={16} aria-hidden />
              <span>{address}</span>
              {mapsUrl ? (
                <a href={mapsUrl} target="_blank" rel="noreferrer">
                  {t('pages.eventMeet.openMap')}
                </a>
              ) : null}
            </p>
          ) : null}
          {eventHasWeighInWindows(liveEvent) && eventShowsPublicWeighIns(liveEvent) ? (
            <div>
              <h3>{t('pages.events.weighInsTitle')}</h3>
              <EventWeighInSchedule windows={liveEvent.weighInWindows} />
            </div>
          ) : null}
          {eventShowsPublicLivestream(liveEvent) ? (
            <EventLiveStream
              liveStatus={liveEvent.liveStatus}
              liveStreamUrl={liveEvent.liveStreamUrl}
              liveStreamProvider={liveEvent.liveStreamProvider}
            />
          ) : null}
          <EventCalendarActions event={liveEvent} />
          {faqItems.length > 0 ? (
            <dl className="event-meet-page__faq">
              {faqItems.map((item) => (
                <div key={item.question}>
                  <dt>{item.question}</dt>
                  <dd>{item.answer}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </section>

        <section id="meet-participantes" className="event-meet-page__panel">
          <h2>{t('pages.eventMeet.athletesTitle')}</h2>
          <EventPublicMaterials event={liveEvent} />
        </section>

        {finished ? (
          <section id="meet-resultados" className="event-meet-page__panel">
            <h2>{t('pages.eventMeet.resultsTitle')}</h2>
            {sheetPhase === 'loading' ? (
              <ListSkeleton rows={3} label={t('pages.eventMeet.resultsLoading')} />
            ) : allSheetRows.length > 0 ? (
              <>
                {podium.length ? (
                  <ResultsTopThree results={podium} label={t('pages.eventMeet.resultsPodium')} />
                ) : null}
                <p className="event-meet-page__results-count">
                  {t('pages.eventMeet.resultsCount', { count: allSheetRows.length })}
                </p>
                <Button
                  variant="outline"
                  onClick={() => onNavigate?.('results', { meet: liveEvent.slug })}
                >
                  {t('pages.eventMeet.resultsCta')}
                </Button>
              </>
            ) : (
              <p>{t('pages.eventMeet.resultsEmpty')}</p>
            )}
          </section>
        ) : null}
      </div>
    </main>
  )
}
