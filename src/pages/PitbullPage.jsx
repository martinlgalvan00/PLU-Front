import '../styles/pages/design-phase2.css'
import '../styles/pages/event-landing-themes.css'
import '../styles/pages/pitbull.css'
import '../styles/pages/pitbull-journey.css'
import '../styles/pages/pitbull-meet.css'
import '../styles/pages/pitbull-categories.css'
import '../styles/layout/design-page-notebook.css'
import { Fragment, useEffect, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { m } from 'motion/react'
import { LazyPhoto } from '../components/ui/LazyPhoto.jsx'
import photoMeetFloor from '../assets/DSC00346-display.jpg'
import photoMeetFloorAvif from '../assets/DSC00346-display.avif'
import photoMeetFloorAvif640 from '../assets/DSC00346-display-640.avif'
import photoMeetFloorAvif1280 from '../assets/DSC00346-display-1280.avif'
import photoMeetFloorWebp from '../assets/DSC00346-display.webp'
import photoMeetFloorWebp640 from '../assets/DSC00346-display-640.webp'
import photoMeetFloorWebp1280 from '../assets/DSC00346-display-1280.webp'
import photoCrowd from '../assets/DSC00392-display.jpg'
import photoCrowdAvif from '../assets/DSC00392-display.avif'
import photoCrowdAvif480 from '../assets/DSC00392-display-480.avif'
import photoCrowdAvif800 from '../assets/DSC00392-display-800.avif'
import photoCrowdWebp from '../assets/DSC00392-display.webp'
import photoCrowdWebp480 from '../assets/DSC00392-display-480.webp'
import photoCrowdWebp800 from '../assets/DSC00392-display-800.webp'
import photoMedals from '../assets/DSC01606-display.jpg'
import photoMedalsAvif from '../assets/DSC01606-display.avif'
import photoMedalsAvif480 from '../assets/DSC01606-display-480.avif'
import photoMedalsAvif800 from '../assets/DSC01606-display-800.avif'
import photoMedalsWebp from '../assets/DSC01606-display.webp'
import photoMedalsWebp480 from '../assets/DSC01606-display-480.webp'
import photoMedalsWebp800 from '../assets/DSC01606-display-800.webp'
import PitbullHero from '../components/layout/PitbullHero.jsx'
import CTASection from '../components/ui/CTASection.jsx'
import EventVenueMap from '../components/ui/EventVenueMap.jsx'
import LaunchRegistrationTeaser from '../components/ui/LaunchRegistrationTeaser.jsx'
import PitbullCategoriesFilm from '../components/ui/PitbullCategoriesFilm.jsx'
import PitbullCountdownIntro from '../components/ui/PitbullCountdownIntro.jsx'
import PitbullMeetCountdown from '../components/ui/PitbullMeetCountdown.jsx'
import Reveal from '../components/ui/Reveal.jsx'
import PublicEventSchedule from '../components/ui/PublicEventSchedule.jsx'
import EventWeighInSchedule, {
  eventHasWeighInWindows,
} from '../components/ui/EventWeighInSchedule.jsx'
import ResponsivePhoto from '../components/ui/ResponsivePhoto.jsx'
import SeasonComboOffer from '../components/ui/SeasonComboOffer.jsx'
import TicketPassPreview from '../components/ui/TicketPassPreview.jsx'
import { useContent } from '../hooks/useContent.js'
import { useEventRegistrationCapacity } from '../hooks/useEventRegistrationCapacity.js'
import { usePublicEventSchedule } from '../hooks/usePublicEventSchedule.js'
import { usePublicTicketOffer } from '../hooks/useTicketAvailability.js'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { resolveEventPricing, resolveLiveComboOffer } from '../lib/eventPricing.js'
import { ticketOfferCopyKey } from '../lib/ticketSalesState.js'
import {
  eventShowsPublicCategories,
  eventShowsPublicCountdown,
  eventShowsPublicExperience,
  eventShowsPublicFaq,
  eventShowsPublicLocation,
  eventShowsPublicRecentRegistrants,
  eventShowsPublicSchedule,
  eventShowsPublicTickets,
  eventShowsPublicWeighIns,
} from '../lib/eventPublicSurface.js'
import { eventLandingFaqItems, eventLandingFromEvent } from '../lib/eventLanding.js'
import { landingPaletteStyle } from '../lib/eventLandingPalette.js'
import { env } from '../config/env.js'
import { isPaidCheckoutOpen } from '../lib/registrationSchedule.js'
import { getPitbullClassicEvent, PITBULL_CLASSIC_SLUG } from '../lib/eventNavigation.js'
import { buildExternalMapUrl, buildWazeUrl } from '../lib/eventMap.js'
import { UPCOMING_EVENTS } from '../lib/events.js'
import {
  formatDayMonth,
  formatRelativeTime,
  formatShortStamp,
  initials,
  money,
  tidyPersonName,
} from '../lib/format.js'
import {
  getPublicRegistrationPresentation,
  PUBLIC_REGISTRATION_PHASE,
  resolvePublicRegistrationPhase,
} from '../lib/publicRegistrationPhase.js'
import { resolveAthleteEventStatus } from '../lib/athleteEventStatus.js'
import { describePublicCapacity } from '../lib/eventCapacityPublic.js'
import { resolvePublicInscriptionCopy } from '../lib/eventInscriptionCopy.js'
import { venueTitleWithoutLocality } from '../lib/eventVenueName.js'
import { hasCurrentMembership } from '../services/membershipService.js'
import AnimatedNumber from '../motion/AnimatedNumber.tsx'
import { useMotionConfig } from '../motion/MotionProvider.tsx'
import { MOTION_DURATION, MOTION_EASE, MOTION_STAGGER, MOTION_VIEWPORT } from '../motion/tokens.ts'
import { hasFinePointer } from '../motion/useReducedMotion.ts'
import { staggerContainer, staggerItem } from '../motion/variants.ts'
import { isEventInProgress } from '../lib/eventInProgress.js'

/** En el hero alcanza la ciudad: el código postal y la provincia quedan para la sede. */
function shortHeroLocality(value) {
  const head = String(value || '')
    .split(',')[0]
    .replace(/^B\d{4}\s+/i, '')
    .trim()
  return head
}

function scrollToSection(id) {
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  document.getElementById(id)?.scrollIntoView({
    behavior: reducedMotion ? 'auto' : 'smooth',
    block: 'start',
  })
}

/** Marco tipo "reglamento oficial": esquinas en escuadra + numeral fantasma
 * detrás del título. Reservado a las dos secciones normativas del dossier
 * (pesajes, categorías) — el resto sigue en el registro editorial simple. */
function PitbullDossierFrameMarks() {
  return (
    <>
      <span className="pitbull-dossier__frame-mark pitbull-dossier__frame-mark--tl" aria-hidden />
      <span className="pitbull-dossier__frame-mark pitbull-dossier__frame-mark--tr" aria-hidden />
      <span className="pitbull-dossier__frame-mark pitbull-dossier__frame-mark--bl" aria-hidden />
      <span className="pitbull-dossier__frame-mark pitbull-dossier__frame-mark--br" aria-hidden />
    </>
  )
}

function PitbullDossierSection({
  id,
  index,
  eyebrow,
  title,
  lead,
  titleId,
  className = '',
  tone = 'default',
  hideHeader = false,
  framed = false,
  children,
}) {
  const isOps = tone === 'ops'

  const body = (
    <>
      {!hideHeader ? (
        <header className={`pitbull-dossier__head${isOps ? ' pitbull-dossier__head--ops' : ''}`}>
          {isOps ? null : (
            <p className="pitbull-dossier__kicker">
              <span className="pitbull-dossier__index" aria-hidden>
                {index}
              </span>
              <span className="pitbull-dossier__eyebrow">{eyebrow}</span>
            </p>
          )}
          {framed ? (
            <span className="pitbull-dossier__ghost-index motif-num motif-num--ghost" aria-hidden>
              {index}
            </span>
          ) : null}
          <h2 id={titleId} className="pitbull-dossier__title">
            {title}
          </h2>
          {lead && !isOps ? <p className="pitbull-dossier__lead">{lead}</p> : null}
        </header>
      ) : null}

      {children ? <div className="pitbull-dossier__body">{children}</div> : null}
    </>
  )

  return (
    <section
      id={id}
      className={`pitbull-dossier__section${isOps ? ' pitbull-dossier__section--ops' : ''} ${className}`.trim()}
      aria-label={hideHeader ? title : undefined}
      aria-labelledby={hideHeader ? undefined : titleId}
    >
      <Reveal as="div" direction="up" className="pitbull-dossier__reveal">
        {framed ? (
          <div className="pitbull-dossier__frame">
            <PitbullDossierFrameMarks />
            {body}
          </div>
        ) : (
          body
        )}
      </Reveal>
    </section>
  )
}

function PitbullSectionNav({ items, t, finished = false, onResults }) {
  // Ninguno hasta que la lectura llega al primer capítulo: sobre la portada y
  // la cuenta regresiva no se está "en" Inscripción todavía.
  const [activeId, setActiveId] = useState(null)
  const [stuck, setStuck] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const navRef = useRef(null)
  const trackRef = useRef(null)
  const { reducedMotion } = useMotionConfig()

  // Fija bajo el header: la franja de arriba se cubre con el lienzo (CSS
  // `[data-stuck]`). El observador recorta la raíz justo por encima del borde
  // donde se fija la barra: si su borde superior lo cruza, está pegada. El
  // borde sale del CSS (`top`), así que se mide de nuevo al cambiar el ancho.
  useEffect(() => {
    const nav = navRef.current
    if (!nav || typeof IntersectionObserver === 'undefined') return undefined
    let observer = null
    let frame = 0
    function observe() {
      observer?.disconnect()
      const top = Number.parseFloat(getComputedStyle(nav).top) || 0
      observer = new IntersectionObserver(
        ([entry]) => {
          setStuck(entry.intersectionRatio < 1 && entry.boundingClientRect.top <= top + 1)
        },
        { rootMargin: `-${Math.ceil(top) + 1}px 0px 0px 0px`, threshold: [1] },
      )
      observer.observe(nav)
    }
    function onResize() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(observe)
    }
    observe()
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', onResize)
      observer?.disconnect()
    }
  }, [])
  // Los ids son estables; los labels cambian con el locale. Escuchar por key
  // evita reengancharse al scroll en cada render de la página.
  const itemIdsKey = items.map((item) => item.id).join('|')

  useEffect(() => {
    const track = trackRef.current
    if (!track) return undefined
    function measure() {
      setOverflow(track.scrollWidth > track.clientWidth + 1)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(track)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [itemIdsKey, finished])

  useEffect(() => {
    const ids = itemIdsKey.split('|').filter(Boolean)
    const sections = ids.map((id) => document.getElementById(id)).filter(Boolean)
    if (!sections.length) return undefined

    // Capítulo activo = el último cuyo borde superior ya cruzó la línea de
    // lectura (30% de la pantalla); ninguno sobre la portada. Se recalcula
    // por cuadro mientras se scrollea. Con IntersectionObserver el estado
    // quedaba viejo tras un salto (Inicio, tecla Home, volver arriba): si
    // ninguna sección entraba ni salía de la banda no había aviso y seguía
    // marcado "Espectadores" sobre la portada.
    let frame = 0
    function update() {
      frame = 0
      const line = window.innerHeight * 0.3
      let current = null
      for (const section of sections) {
        if (section.getBoundingClientRect().top > line) break
        current = section.id
      }
      setActiveId(current)
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [itemIdsKey])

  function handleSelect(id) {
    setActiveId(id)
    scrollToSection(id)
    // En mobile el track scrollea: el ítem elegido queda centrado, no cortado.
    const item = trackRef.current?.querySelector(`[data-section-id="${CSS.escape(id)}"]`)
    item?.scrollIntoView({
      behavior: reducedMotion ? 'auto' : 'smooth',
      block: 'nearest',
      inline: 'center',
    })
  }

  return (
    <nav
      ref={navRef}
      className="pitbull-section-nav"
      data-stuck={stuck || undefined}
      aria-label={t('pages.pitbull.pageNavAria')}
    >
      <div className="pitbull-section-nav__inner">
        <span className="pitbull-section-nav__label">
          {t(finished ? 'pages.pitbull.pageNavLabelFinished' : 'pages.pitbull.pageNavLabel')}
        </span>
        <div
          className={`pitbull-section-nav__track${overflow ? ' is-overflowing' : ''}`}
          ref={trackRef}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              data-section-id={item.id}
              className={`pitbull-section-nav__item${activeId === item.id ? ' is-active' : ''}`}
              aria-current={activeId === item.id ? 'location' : undefined}
              onClick={() => handleSelect(item.id)}
            >
              <span className="pitbull-section-nav__index" aria-hidden>
                {item.index}
              </span>
              {item.label}
            </button>
          ))}
          {finished && typeof onResults === 'function' ? (
            <button
              type="button"
              className="pitbull-section-nav__item pitbull-section-nav__item--results"
              onClick={onResults}
            >
              {t('pages.home.viewResults')}
            </button>
          ) : null}
        </div>
      </div>
    </nav>
  )
}

function PitbullInscriptionCounter({
  className = '',
  closedByWindow = false,
  eventStatus,
  publicCopy,
  registered,
  remaining = null,
  slots,
  statusLabel,
  statusTone,
  t,
  variant = 'default',
  softLaunch = false,
  capacityLive = false,
  progressPublic = true,
  totalPublic = true,
}) {
  const { reducedMotion } = useMotionConfig()
  const occupancy = describePublicCapacity({
    progressPublic,
    totalPublic,
    registered,
    slots,
    remaining,
  })
  const inscription = resolvePublicInscriptionCopy({
    status: eventStatus,
    progressPublic,
    checkoutLocked: softLaunch,
    closedByWindow,
    publicCopy,
    t,
  })
  const showMeter = inscription.showMeter && capacityLive && occupancy.mode === 'meter'
  const qualitative = !showMeter && inscription.variant !== 'pending'
  const soon = !showMeter && !qualitative
  const pct = showMeter ? occupancy.percent : 0
  const isCompact = variant === 'compact'
  const remainingLabel =
    occupancy.remaining === 1
      ? t('pages.pitbull.inscriptionCounterRemainingOne')
      : t('pages.pitbull.inscriptionCounterRemaining', { count: occupancy.remaining })
  const ariaLabel = showMeter
    ? occupancy.showTotal
      ? t('pages.pitbull.inscriptionCounterAria', { registered, slots })
      : t('pages.pitbull.inscriptionCounterAriaNoTotal', {
          registered,
          remaining: occupancy.remaining,
        })
    : inscription.aria

  return (
    <div
      className={[
        'pitbull-inscription-counter',
        isCompact ? 'pitbull-inscription-counter--compact' : '',
        soon ? 'pitbull-inscription-counter--soon' : '',
        qualitative ? 'pitbull-inscription-counter--hidden' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      role={showMeter && occupancy.showTotal ? 'meter' : undefined}
      aria-label={ariaLabel}
      aria-valuenow={showMeter && occupancy.showTotal ? registered : undefined}
      aria-valuemin={showMeter && occupancy.showTotal ? 0 : undefined}
      aria-valuemax={showMeter && occupancy.showTotal ? slots || 0 : undefined}
    >
      <div className="pitbull-inscription-counter__row">
        <div className="pitbull-inscription-counter__stat">
          {showMeter ? (
            <>
              <AnimatedNumber className="pitbull-inscription-counter__value" value={registered} />
              {occupancy.showTotal ? (
                <span className="pitbull-inscription-counter__of">/ {slots}</span>
              ) : null}
              <span className="pitbull-inscription-counter__unit">{t('pages.pitbull.slots')}</span>
            </>
          ) : qualitative ? (
            <>
              <span className="pitbull-inscription-counter__mark">{inscription.mark}</span>
              {inscription.variant === 'hidden' ? (
                <span className="pitbull-inscription-counter__unit">
                  {t('pages.pitbull.slots')}
                </span>
              ) : null}
            </>
          ) : (
            <span className="pitbull-inscription-counter__unit">
              {inscription.mark || t('pages.pitbull.slotsPending')}
            </span>
          )}
        </div>
        {qualitative ? null : reducedMotion ? (
          <span
            className={`pitbull-inscription-counter__badge pitbull-inscription-counter__badge--${statusTone}`}
          >
            <span className="pitbull-inscription-counter__badge-dot" aria-hidden />
            {statusLabel}
          </span>
        ) : (
          <m.span
            className={`pitbull-inscription-counter__badge pitbull-inscription-counter__badge--${statusTone}`}
            initial={{ opacity: 0, y: 6 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={MOTION_VIEWPORT}
            transition={{ duration: MOTION_DURATION.base, ease: MOTION_EASE.out, delay: 0.18 }}
          >
            <span className="pitbull-inscription-counter__badge-dot" aria-hidden />
            {statusLabel}
          </m.span>
        )}
      </div>
      {showMeter ? (
        <>
          <div className="pitbull-inscription-counter__bar" aria-hidden>
            {reducedMotion ? (
              <div
                className="pitbull-inscription-counter__fill"
                style={{ transform: `scaleX(${pct / 100})` }}
              />
            ) : (
              <m.div
                className="pitbull-inscription-counter__fill"
                initial={{ scaleX: 0 }}
                whileInView={{ scaleX: pct / 100 }}
                viewport={MOTION_VIEWPORT}
                transition={{ duration: MOTION_DURATION.slow, ease: MOTION_EASE.out }}
              />
            )}
          </div>
          <p className="pitbull-inscription-counter__remaining">{remainingLabel}</p>
        </>
      ) : (
        <p className="pitbull-inscription-counter__hint">{inscription.hint}</p>
      )}
    </div>
  )
}

function finishedPositivePrice(value) {
  const amount = Number(value)
  return Number.isFinite(amount) && amount > 0 ? amount : null
}

/** Preventa Pitbull: la inscripción quedó en ARS 85.000 (migración 20260819130000). */
const PITBULL_EARLY_REGISTRATION = 85000

function PitbullValuesSection({
  benefits = [],
  earlyPrice = null,
  index,
  locale,
  pricing,
  registered = 0,
  t,
}) {
  const inscription =
    finishedPositivePrice(pricing?.registrationManual) ??
    finishedPositivePrice(pricing?.registration)
  const earlier =
    finishedPositivePrice(earlyPrice) != null && inscription != null && earlyPrice < inscription
      ? earlyPrice
      : null
  const athleteCount = Number(registered)
  const showDraw = Number.isFinite(athleteCount) && athleteCount > 0

  if (inscription == null && !showDraw && benefits.length === 0) return null

  return (
    <PitbullDossierSection
      id="valores"
      className="pitbull-dossier__section--values"
      eyebrow={t('pages.pitbull.valuesEyebrow')}
      index={index}
      title={t('pages.pitbull.valuesTitle')}
      titleId="pitbull-values-title"
    >
      <div className="pitbull-values">
        {inscription != null ? (
          <p
            className="pitbull-values__primary"
            aria-label={
              earlier != null
                ? t('pages.pitbull.valuesPriceAriaEarlier', {
                    amount: money(inscription, locale),
                    earlier: money(earlier, locale),
                  })
                : t('pages.pitbull.valuesPriceAria', { amount: money(inscription, locale) })
            }
          >
            <span className="pitbull-values__amount pitbull-values__amount--primary">
              {money(inscription, locale)}
            </span>
            {earlier != null ? (
              <span className="pitbull-values__before">
                {t('pages.pitbull.valuesEarlier', { amount: money(earlier, locale) })}
              </span>
            ) : null}
          </p>
        ) : null}
        {showDraw ? (
          <p className="pitbull-values__draw">
            <span className="pitbull-values__amount pitbull-values__amount--draw">{athleteCount}</span>
            <span className="pitbull-values__label">{t('pages.pitbull.valuesDraw')}</span>
          </p>
        ) : null}
        {benefits.length ? (
          <div className="pitbull-values__benefits">
            <p className="pitbull-values__label">{t('pages.pitbull.valuesBenefits')}</p>
            <ul className="pitbull-values__benefit-list">
              {benefits.map((benefit) => (
                <li key={benefit.id}>{benefit.title}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </PitbullDossierSection>
  )
}

function PitbullExperienceSection({ t, title, lead, index, finished = false }) {
  const { reducedMotion } = useMotionConfig()
  const items = finished
    ? []
    : [
        {
          id: 'equipment',
          label: t('pages.pitbull.experienceItemEquipment'),
          text: t('pages.pitbull.experienceItemEquipmentDesc'),
        },
        {
          id: 'judges',
          label: t('pages.pitbull.experienceItemJudges'),
          text: t('pages.pitbull.experienceItemJudgesDesc'),
        },
        {
          id: 'media',
          label: t('pages.pitbull.experienceItemMedia'),
          text: t('pages.pitbull.experienceItemMediaDesc'),
        },
        {
          id: 'warmup',
          label: t('pages.pitbull.experienceItemWarmup'),
          text: t('pages.pitbull.experienceItemWarmupDesc'),
        },
      ]
  const sectionTitle = title || t('pages.pitbull.experienceTitle')
  const sectionLead = lead || t('pages.pitbull.experienceLead')

  const StageTag = reducedMotion ? 'div' : m.div
  const PillarsTag = reducedMotion ? 'ul' : m.ul
  const PillarTag = reducedMotion ? 'li' : m.li
  // Con puntero fino la portada del capítulo se descubre con un wipe atado al
  // scroll (pitbull.css, `pitbull-experience-wipe`); sumarle el fade de JS
  // duplicaría la entrada. En touch queda el fade.
  const stageMotion =
    reducedMotion || hasFinePointer()
      ? {}
      : {
          initial: { opacity: 0, y: 18 },
          whileInView: { opacity: 1, y: 0 },
          viewport: MOTION_VIEWPORT,
          transition: { duration: MOTION_DURATION.slow, ease: MOTION_EASE.out },
        }
  const pillarsMotion = reducedMotion
    ? {}
    : {
        variants: staggerContainer,
        initial: 'hidden',
        whileInView: 'visible',
        viewport: MOTION_VIEWPORT,
      }
  const pillarMotion = reducedMotion ? {} : { variants: staggerItem }

  return (
    <section
      id="experiencia"
      className="pitbull-dossier__section pitbull-dossier__section--experience"
      aria-labelledby="pitbull-experience-title"
    >
      <Reveal as="div" direction="up" className="pitbull-dossier__reveal">
        <div
          className={[
            'pitbull-experience',
            'pitbull-experience--stage',
            finished ? 'pitbull-experience--finished' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <StageTag className="pitbull-experience__stage" {...stageMotion}>
            <figure className="pitbull-experience__media">
              <ResponsivePhoto
                className="pitbull-experience__img"
                avif={{
                  640: photoMeetFloorAvif640,
                  1280: photoMeetFloorAvif1280,
                  2048: photoMeetFloorAvif,
                }}
                webp={{
                  640: photoMeetFloorWebp640,
                  1280: photoMeetFloorWebp1280,
                  2048: photoMeetFloorWebp,
                }}
                src={photoMeetFloor}
                alt=""
                width={800}
                height={1200}
                sizes="(min-width: 1024px) 45vw, 100vw"
                loading="lazy"
              />
              <div className="pitbull-experience__scrim" aria-hidden />
            </figure>
            <header className="pitbull-experience__masthead">
              <p className="pitbull-experience__kicker">
                <span className="pitbull-experience__index" aria-hidden>
                  {index ?? t('pages.pitbull.experienceIndex')}
                </span>
                <span>{t('pages.pitbull.experienceEyebrow')}</span>
              </p>
              <h2 id="pitbull-experience-title" className="pitbull-experience__title">
                {sectionTitle}
              </h2>
              <p className="pitbull-experience__lead">{sectionLead}</p>
            </header>
          </StageTag>

          {finished ? (
            <div
              className="pitbull-experience__gallery"
              aria-label={t('pages.pitbull.experienceGalleryAria')}
            >
              <figure className="pitbull-experience__shot pitbull-experience__shot--crowd">
                <ResponsivePhoto
                  className="pitbull-experience__shot-img"
                  avif={{
                    480: photoCrowdAvif480,
                    800: photoCrowdAvif800,
                    1153: photoCrowdAvif,
                  }}
                  webp={{
                    480: photoCrowdWebp480,
                    800: photoCrowdWebp800,
                    1153: photoCrowdWebp,
                  }}
                  src={photoCrowd}
                  alt={t('pages.pitbull.experienceGalleryCrowdAlt')}
                  width={800}
                  height={1200}
                  sizes="(min-width: 900px) 58vw, 100vw"
                  loading="lazy"
                />
                <figcaption>{t('pages.pitbull.experienceGalleryCrowd')}</figcaption>
              </figure>
              <figure className="pitbull-experience__shot pitbull-experience__shot--medals">
                <ResponsivePhoto
                  className="pitbull-experience__shot-img"
                  avif={{
                    480: photoMedalsAvif480,
                    800: photoMedalsAvif800,
                    1153: photoMedalsAvif,
                  }}
                  webp={{
                    480: photoMedalsWebp480,
                    800: photoMedalsWebp800,
                    1153: photoMedalsWebp,
                  }}
                  src={photoMedals}
                  alt={t('pages.pitbull.experienceGalleryMedalsAlt')}
                  width={800}
                  height={1200}
                  sizes="(min-width: 900px) 36vw, 100vw"
                  loading="lazy"
                />
                <figcaption>{t('pages.pitbull.experienceGalleryMedals')}</figcaption>
              </figure>
            </div>
          ) : null}

          {items.length ? (
            <PillarsTag
              className="pitbull-experience__pillars"
              aria-label={t('pages.pitbull.experienceListAria')}
              {...pillarsMotion}
            >
              {items.map((item) => (
                <PillarTag key={item.id} className="pitbull-experience__pillar" {...pillarMotion}>
                  <h3 className="pitbull-experience__label">{item.label}</h3>
                  <p className="pitbull-experience__text">{item.text}</p>
                </PillarTag>
              ))}
            </PillarsTag>
          ) : null}
        </div>
      </Reveal>
    </section>
  )
}

function PitbullWeighInSnapshot({ windows, index }) {
  const { t } = useI18n()
  if (!eventHasWeighInWindows({ weighInWindows: windows })) return null

  return (
    <PitbullDossierSection
      id="pesajes"
      className="pitbull-dossier__section--weighins"
      eyebrow={t('pages.pitbull.weighInsEyebrow')}
      index={index ?? t('pages.pitbull.weighInsIndex')}
      lead={t('pages.pitbull.weighInsLead')}
      title={t('pages.pitbull.weighInsTitle')}
      titleId="pitbull-weighins-title"
      framed
    >
      <EventWeighInSchedule className="pitbull-weighins" windows={windows} />
    </PitbullDossierSection>
  )
}

/** Grilla publicada por la organización. Apagada o vacía: la sección no existe. */
function PitbullScheduleSection({ schedule, t, updatedAt, index }) {
  if (!schedule?.hasContent) return null

  return (
    <PitbullDossierSection
      id="grilla"
      className="pitbull-dossier__section--schedule"
      eyebrow={t('pages.pitbull.gridEyebrow')}
      index={index ?? t('pages.pitbull.gridIndex')}
      lead={t('pages.pitbull.gridLead')}
      title={t('pages.pitbull.gridTitle')}
      titleId="pitbull-schedule-title"
    >
      <PublicEventSchedule schedule={schedule} updatedAt={updatedAt} />
    </PitbullDossierSection>
  )
}

function PitbullLocationSection({ event, venue, t, title, lead: leadOverride, index }) {
  const locality = venue.locality?.replace(/^B\d+\s*/, '') || ''
  const lead =
    leadOverride ||
    (venue.street
      ? [venue.street, locality].filter(Boolean).join(' · ')
      : t('pages.pitbull.locationLead'))
  const sectionTitle = title || venue.name || t('pages.pitbull.locationTitle')

  const travelTarget = {
    ...event,
    address: venue.address,
    addressVenue: venue.name,
    coordinateVenue: venue.name,
    latitude: venue.latitude ?? event?.latitude,
    location: venue.locality ?? event?.location,
    longitude: venue.longitude ?? event?.longitude,
    mapsUrl: venue.mapsUrl || event?.mapsUrl,
    venue: venue.name,
  }
  const googleMapsUrl = venue.mapsUrl || buildExternalMapUrl(travelTarget)
  const wazeUrl = buildWazeUrl(travelTarget)

  return (
    <PitbullDossierSection
      id="lugar"
      className="pitbull-dossier__section--location"
      eyebrow={t('pages.pitbull.locationEyebrow')}
      index={index ?? t('pages.pitbull.locationIndex')}
      lead={lead}
      title={sectionTitle}
      titleId="pitbull-location-title"
    >
      <div className="pitbull-venue">
        <div className="pitbull-venue__map">
          <EventVenueMap
            event={event}
            role={t('pages.pitbull.locationOfficialRole')}
            venue={venue}
          />
          <div className="pitbull-venue__dock">
            <div className="pitbull-venue__dock-copy">
              <p className="pitbull-venue__role">{t('pages.pitbull.locationOfficialRole')}</p>
              {venue.street ? <p className="pitbull-venue__street">{venue.street}</p> : null}
              {locality ? <p className="pitbull-venue__locality">{locality}</p> : null}
            </div>
            {googleMapsUrl || wazeUrl ? (
              <nav
                className="pitbull-venue__travel"
                aria-label={t('pages.pitbull.locationTravelAria')}
              >
                {googleMapsUrl ? (
                  <a
                    className="pitbull-venue__directions pitbull-venue__directions--maps motion-icon-shift"
                    href={googleMapsUrl}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {t('pages.pitbull.locationMapsLink')}
                    <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
                  </a>
                ) : null}
                {wazeUrl ? (
                  <a
                    className="pitbull-venue__directions pitbull-venue__directions--waze"
                    href={wazeUrl}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {t('pages.pitbull.locationWazeLink')}
                    <ArrowRight size={14} aria-hidden />
                  </a>
                ) : null}
              </nav>
            ) : null}
          </div>
        </div>
      </div>
    </PitbullDossierSection>
  )
}

function PitbullTicketsBand({ event, index, onOpen, soon = false, blockedNote = null, t }) {
  return (
    <section
      id="entradas"
      className={`pitbull-tickets-band${soon ? ' pitbull-tickets-band--soon' : ''}`}
      aria-labelledby="pitbull-tickets-title"
      aria-live={soon ? 'polite' : undefined}
    >
      <div className="pitbull-tickets-band__media" aria-hidden>
        <ResponsivePhoto
          className="pitbull-tickets-band__img"
          avif={{ 480: photoCrowdAvif480, 800: photoCrowdAvif800, 1153: photoCrowdAvif }}
          webp={{ 480: photoCrowdWebp480, 800: photoCrowdWebp800, 1153: photoCrowdWebp }}
          src={photoCrowd}
          alt=""
          width={800}
          height={1200}
          sizes="100vw"
          loading="lazy"
        />
        <div className="pitbull-tickets-band__scrim" />
      </div>
      <div className="pitbull-tickets-band__content">
        <p className="pitbull-tickets-band__kicker">
          <span className="pitbull-tickets-band__index" aria-hidden>
            {index ?? t('pages.pitbull.ticketsIndex')}
          </span>
          <span className="pitbull-tickets-band__eyebrow">
            {soon && !blockedNote
              ? t('pages.pitbull.ticketsSoonEyebrow')
              : t('pages.pitbull.ticketsEyebrow')}
          </span>
        </p>
        <h2 id="pitbull-tickets-title" className="pitbull-tickets-band__title">
          {soon && !blockedNote
            ? t('pages.pitbull.ticketsSoonTitle')
            : t('pages.pitbull.ticketsTitle')}
        </h2>
        <p className="pitbull-tickets-band__lead">
          {blockedNote
            ? blockedNote
            : soon
              ? t('pages.pitbull.ticketsSoonLead')
              : t('pages.pitbull.ticketsLead')}
        </p>
        <p className="pitbull-tickets-band__facts" aria-label={t('pages.pitbull.ticketsFactsAria')}>
          <span>{t('pages.pitbull.ticketsFactId')}</span>
          <span aria-hidden>·</span>
          <span>{t('pages.pitbull.ticketsFactMembership')}</span>
          <span aria-hidden>·</span>
          <span>{t('pages.pitbull.ticketsNote')}</span>
        </p>
        {blockedNote ? null : soon ? (
          <p className="pitbull-tickets-band__soon">{t('pages.pitbull.ticketsSoonMark')}</p>
        ) : (
          <button
            type="button"
            className="pitbull-tickets-band__cta motion-icon-shift"
            onClick={onOpen}
          >
            {t('pages.pitbull.ticketPassCta')}
            <ArrowRight size={14} aria-hidden className="motion-icon-shift__target" />
          </button>
        )}
      </div>
      {/* Pieza 3D de la banda: el mismo pase que entrega la compra, con QR de
          vista previa (PREV-, no habilita ingreso). Solo desktop. */}
      <div className="pitbull-tickets-band__pass" aria-hidden>
        <TicketPassPreview
          date={event?.date}
          eventSlug={event?.slug ?? ''}
          eventTitle={event?.title}
          showHint={false}
          venue={event?.venue}
        />
      </div>
    </section>
  )
}

const RECENT_REGISTRANTS_VISIBLE = 6

function PitbullRecentRegistrants({ capacityStatus, locale, recent, registeredToday = 0, t }) {
  const { reducedMotion } = useMotionConfig()
  // Son los últimos: seis alcanzan para leer el pulso sin alargar la sección.
  const visible = recent.slice(0, RECENT_REGISTRANTS_VISIBLE)
  const isEmpty = visible.length === 0
  const isLive = capacityStatus === 'live'
  const todayCount = Number(registeredToday) || 0
  const ListTag = reducedMotion ? 'ol' : m.ol
  const RowTag = reducedMotion ? 'li' : m.li
  const listMotion = reducedMotion
    ? {}
    : {
        initial: 'hidden',
        whileInView: 'visible',
        viewport: { once: true, amount: 0.2 },
        variants: staggerContainer,
      }
  const rowMotion = reducedMotion ? {} : { variants: staggerItem }

  let metaLabel = null
  let metaAria = null
  let metaLive = false
  if (isLive && todayCount > 0) {
    metaLabel = t('pages.pitbull.recentRegistrantsLiveMeta', { count: todayCount })
    metaAria = t('pages.pitbull.recentRegistrantsTodayBadge', { count: todayCount })
    metaLive = true
  } else if (isLive) {
    metaLabel = t('pages.pitbull.recentRegistrantsLiveHint')
    metaLive = true
  } else if (todayCount > 0) {
    metaLabel = t('pages.pitbull.recentRegistrantsToday', { count: todayCount })
    metaAria = t('pages.pitbull.recentRegistrantsTodayBadge', { count: todayCount })
  }

  return (
    <div
      className={`pitbull-recent${isEmpty ? ' pitbull-recent--empty' : ''}`}
      aria-label={t('pages.pitbull.recentRegistrantsAria')}
    >
      <div className="pitbull-recent__head">
        <h3 className="pitbull-recent__title">{t('pages.pitbull.recentRegistrantsTitle')}</h3>
        {metaLabel ? (
          <p
            className={`pitbull-recent__hint${metaLive ? ' pitbull-recent__hint--live' : ' pitbull-recent__hint--today'}`}
            aria-label={metaAria ?? undefined}
          >
            {metaLive ? <span className="pitbull-recent__hint-dot" aria-hidden /> : null}
            {metaLabel}
          </p>
        ) : null}
      </div>

      {isEmpty ? (
        <div className="pitbull-recent__empty" role="status">
          <p className="pitbull-recent__empty-lead">{t('pages.pitbull.recentRegistrantsEmpty')}</p>
          <p className="pitbull-recent__empty-note">
            {isLive
              ? t('pages.pitbull.recentRegistrantsEmptyNote')
              : t('pages.pitbull.recentRegistrantsFallbackHint')}
          </p>
        </div>
      ) : (
        <ListTag className="pitbull-recent__list" {...listMotion}>
          {visible.map((item, index) => (
            <RowTag
              key={`${item.displayName}-${item.registeredAt ?? index}`}
              className="pitbull-recent__row"
              {...rowMotion}
            >
              {/* Con foto, la foto; sin foto, las iniciales: la fila siempre tiene
                  el mismo ancho de marca y la lista se lee alineada. */}
              <span className="pitbull-recent__portrait" aria-hidden="true">
                {item.photoUrl ? (
                  <LazyPhoto
                    src={item.photoUrl}
                    alt=""
                    onError={(event) => {
                      event.currentTarget.hidden = true
                    }}
                  />
                ) : (
                  <span className="pitbull-recent__initials">{initials(item.displayName)}</span>
                )}
              </span>
              <span className="pitbull-recent__identity">
                <strong className="pitbull-recent__name" title={item.displayName}>
                  {tidyPersonName(item.displayName)}
                </strong>
                {item.gym ? (
                  <span className="pitbull-recent__gym" title={item.gym}>
                    {item.gym}
                  </span>
                ) : null}
              </span>
              <time className="pitbull-recent__time" dateTime={item.registeredAt ?? undefined}>
                {formatRelativeTime(item.registeredAt, locale)}
              </time>
            </RowTag>
          ))}
        </ListTag>
      )}
    </div>
  )
}

function PitbullInscriptionSection({
  athleteEventStatus = null,
  canRegister,
  capacityStatus,
  closedByWindow = false,
  comboOffer = null,
  event,
  eventStatus,
  hasActiveMembership = false,
  index,
  locale,
  onChangePaymentMethod,
  onNavigate,
  onBuyTickets,
  onRegister,
  presentation,
  pricing,
  progressPublic = true,
  remaining = null,
  recent,
  registered,
  registeredToday = 0,
  registrationPhase,
  showRecentRegistrants = true,
  slots,
  softLaunch = false,
  t,
  ticketsOpen = false,
  totalPublic = true,
}) {
  const { reducedMotion } = useMotionConfig()
  const capacityLive = capacityStatus === 'live'
  const statusLabel = presentation.badgeLabel
  const statusTone = presentation.badgeTone
  const isClosedOrFull =
    registrationPhase === PUBLIC_REGISTRATION_PHASE.closed ||
    registrationPhase === PUBLIC_REGISTRATION_PHASE.full
  const comboLive = Boolean(comboOffer) && !softLaunch && !hasActiveMembership
  // Estado propio de quien mira, distinto del estado del meet: el contador
  // puede decir "inscripción abierta" y esta persona ya tener su cupo.
  const isRegistered = athleteEventStatus === 'registered'
  const paymentPending = athleteEventStatus === 'pending_payment'
  const observed = athleteEventStatus === 'observed'
  const showAthleteState = isRegistered || paymentPending || observed
  const bodyGroupMotion = {
    hidden: {},
    show: { transition: { staggerChildren: MOTION_STAGGER.step, delayChildren: 0.24 } },
  }
  const bodyEntryMotion = {
    hidden: { opacity: 0, y: 10 },
    show: {
      opacity: 1,
      y: 0,
      transition: { duration: MOTION_DURATION.base, ease: MOTION_EASE.out },
    },
  }
  const Body = reducedMotion ? 'div' : m.div
  const bodyProps = reducedMotion
    ? {}
    : {
        variants: bodyGroupMotion,
        initial: 'hidden',
        whileInView: 'show',
        viewport: MOTION_VIEWPORT,
      }
  const Footer = reducedMotion ? 'div' : m.div
  const childProps = reducedMotion ? {} : { variants: bodyEntryMotion }

  return (
    <PitbullDossierSection
      id="inscripcion"
      className="pitbull-dossier__section--inscription pitbull-dossier__section--stack pitbull-inscription"
      hideHeader
      title={t('pages.pitbull.inscriptionTitle')}
      tone="ops"
    >
      {softLaunch ? (
        <LaunchRegistrationTeaser
          event={event ?? { title: 'Pitbull Classic 2026' }}
          onNavigate={onNavigate}
          variant="full"
          source="pitbull_page"
          className="launch-teaser--dossier"
          indexLabel={index ?? t('pages.pitbull.inscriptionIndex')}
          hideShare
          countdownLabel={t('pages.pitbull.promoSoonCountdown')}
          intro={{
            eyebrow: t('pages.pitbull.inscriptionEyebrow'),
            title: t('pages.pitbull.promoSoonTitle'),
            lead: t('pages.pitbull.promoSoonLead'),
          }}
        />
      ) : null}

      <div
        className={[
          'pitbull-inscription-shell',
          'pitbull-inscription-shell--deck',
          softLaunch ? 'pitbull-inscription-shell--soon' : '',
          comboLive ? 'pitbull-inscription-shell--combo' : '',
          hasActiveMembership ? 'pitbull-inscription-shell--affiliated' : '',
          showAthleteState ? 'pitbull-inscription-shell--mine' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {showAthleteState ? (
          <p
            className="pitbull-inscription-mine"
            data-state={isRegistered ? 'registered' : observed ? 'observed' : 'pending_payment'}
          >
            <span className="pitbull-inscription-mine__dot" aria-hidden />
            <strong>{t(`pages.events.athleteStatus.${athleteEventStatus}`)}</strong>
            <span>{t(`pages.events.athleteStatusHint.${athleteEventStatus}`)}</span>
          </p>
        ) : null}

        <header className="pitbull-inscription-deck__masthead">
          <span className="pitbull-inscription-deck__index motif-num motif-num--ghost" aria-hidden>
            {index ?? t('pages.pitbull.inscriptionIndex')}
          </span>
          <div className="pitbull-inscription-deck__intro">
            <p className="pitbull-inscription-deck__eyebrow">
              {t('pages.pitbull.inscriptionEyebrow')}
            </p>
            <h2 className="pitbull-inscription-deck__title">
              {t('pages.pitbull.inscriptionTitle')}
            </h2>
          </div>
        </header>

        <div className="pitbull-inscription-deck__grid">
          <aside
            className="pitbull-inscription-deck__capacity"
            aria-label={t('pages.pitbull.slots')}
          >
            <PitbullInscriptionCounter
              className="pitbull-inscription-counter--deck"
              capacityLive={capacityLive}
              closedByWindow={closedByWindow}
              eventStatus={eventStatus}
              progressPublic={progressPublic}
              publicCopy={event?.publicCopy}
              remaining={remaining}
              registered={registered}
              slots={slots}
              softLaunch={softLaunch}
              statusLabel={statusLabel}
              statusTone={statusTone}
              t={t}
              totalPublic={totalPublic}
              variant="compact"
            />
          </aside>

          <Body className="pitbull-inscription-deck__offer" {...bodyProps}>
            {comboLive ? (
              <SeasonComboOffer
                variant="inline"
                className="pitbull-inscription-shell__combo-offer"
                membershipPrice={pricing.membership}
                registrationPrice={pricing.registration}
                comboPrice={comboOffer.price}
                endsAt={comboOffer.endsAt}
              />
            ) : (
              <div
                className="pitbull-inscription-deck__quotes"
                aria-label={t('pages.pitbull.costsAria')}
              >
                {hasActiveMembership ? (
                  <article className="pitbull-inscription-deck__quote pitbull-inscription-deck__quote--solo">
                    <h3 className="pitbull-inscription-deck__quote-label">
                      {t('pages.pitbull.costMeet')}
                    </h3>
                    <p className="pitbull-inscription-deck__quote-value">
                      {money(pricing.registration, locale)}
                    </p>
                  </article>
                ) : (
                  <>
                    <article className="pitbull-inscription-deck__quote pitbull-inscription-deck__quote--primary">
                      <h3 className="pitbull-inscription-deck__quote-label">
                        {t('pages.pitbull.costMeet')}
                      </h3>
                      <p className="pitbull-inscription-deck__quote-value">
                        {money(pricing.registration, locale)}
                      </p>
                      {pricing.upcoming ? (
                        <p className="pitbull-inscription-deck__quote-note">
                          {t('pages.pitbull.costMeetIncrease', {
                            amount: money(pricing.upcoming.price, locale),
                            date: formatShortStamp(pricing.upcoming.effectiveAt, locale),
                          })}
                        </p>
                      ) : null}
                    </article>
                    <article className="pitbull-inscription-deck__quote pitbull-inscription-deck__quote--secondary">
                      <h3 className="pitbull-inscription-deck__quote-label">
                        {t('pages.pitbull.costMembership')}
                      </h3>
                      <p className="pitbull-inscription-deck__quote-value">
                        {money(pricing.membership, locale)}
                      </p>
                      <p className="pitbull-inscription-deck__quote-hint">
                        {t('pages.pitbull.requirementText')}
                      </p>
                    </article>
                  </>
                )}
              </div>
            )}

            <Footer
              className={[
                'pitbull-inscription-deck__footer',
                comboLive ? 'pitbull-inscription-deck__footer--combo' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              {...childProps}
            >
              {!comboLive && !showAthleteState ? (
                <p className="pitbull-inscription-deck__lead">
                  {hasActiveMembership && canRegister
                    ? t('pages.pitbull.inscriptionActionOpen')
                    : canRegister
                      ? t('pages.pitbull.cardDescOpen')
                      : softLaunch
                        ? t('pages.pitbull.cardDescComingSoon')
                        : registrationPhase === PUBLIC_REGISTRATION_PHASE.full
                          ? t('pages.pitbull.cardDescFull')
                          : hasActiveMembership
                            ? t('pages.pitbull.inscriptionActionClosed')
                            : t('pages.pitbull.cardDescClosed')}
                </p>
              ) : null}

              <div className="pitbull-inscription-deck__actions">
                {showAthleteState ? (
                  <>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--primary"
                      onClick={onRegister}
                    >
                      {isRegistered || observed
                        ? t('pages.pitbull.viewMyRegistration')
                        : t('pages.events.athleteStatusAction.pending_payment')}
                      <ArrowRight size={14} aria-hidden />
                    </button>
                    {paymentPending && typeof onChangePaymentMethod === 'function' ? (
                      <button
                        type="button"
                        className="pitbull-inscription__cta pitbull-inscription__cta--secondary"
                        onClick={onChangePaymentMethod}
                      >
                        {t('pages.events.athleteStatusAction.change_payment')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="pitbull-inscription__cta pitbull-inscription__cta--secondary"
                        onClick={() => onNavigate('rulebook')}
                      >
                        {t('pages.pitbull.viewRulebook')}
                      </button>
                    )}
                  </>
                ) : canRegister ? (
                  <>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--primary"
                      onClick={onRegister}
                    >
                      {t('pages.pitbull.register')}
                      <ArrowRight size={14} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--secondary"
                      onClick={() => onNavigate(hasActiveMembership ? 'profile' : 'members')}
                    >
                      {hasActiveMembership
                        ? t('pages.pitbull.viewMyMembership')
                        : comboLive
                          ? t('pages.pitbull.viewMembershipOnly')
                          : t('pages.pitbull.viewMembershipPlans')}
                    </button>
                  </>
                ) : softLaunch ? (
                  <>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--primary pitbull-inscription__cta--soon"
                      disabled
                    >
                      {t('pages.pitbull.ctaComingSoon')}
                    </button>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--secondary"
                      onClick={() => onNavigate(hasActiveMembership ? 'profile' : 'register')}
                    >
                      {hasActiveMembership
                        ? t('pages.pitbull.viewMyMembership')
                        : t('launchTeaser.createAccountCta')}
                    </button>
                  </>
                ) : isClosedOrFull && ticketsOpen ? (
                  <>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--primary"
                      onClick={onBuyTickets}
                    >
                      {t('pages.pitbull.heroTickets')}
                      <ArrowRight size={14} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--secondary"
                      onClick={() => onNavigate(hasActiveMembership ? 'profile' : 'members')}
                    >
                      {hasActiveMembership
                        ? t('pages.pitbull.viewMyMembership')
                        : t('pages.pitbull.joinNow')}
                      <ArrowRight size={14} aria-hidden />
                    </button>
                  </>
                ) : isClosedOrFull ? (
                  <>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--primary pitbull-inscription__cta--soon"
                      disabled
                    >
                      {t('pages.pitbull.ctaClosed')}
                    </button>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--secondary"
                      onClick={() => onNavigate(hasActiveMembership ? 'profile' : 'members')}
                    >
                      {hasActiveMembership
                        ? t('pages.pitbull.viewMyMembership')
                        : t('pages.pitbull.joinNow')}
                      <ArrowRight size={14} aria-hidden />
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--primary pitbull-inscription__cta--soon"
                      disabled
                    >
                      {t('pages.pitbull.ctaClosed')}
                    </button>
                    <button
                      type="button"
                      className="pitbull-inscription__cta pitbull-inscription__cta--secondary"
                      onClick={() => onNavigate('rulebook')}
                    >
                      {t('pages.pitbull.viewRulebook')}
                    </button>
                  </>
                )}
              </div>
            </Footer>
          </Body>
        </div>
      </div>

      {!softLaunch && capacityLive && showRecentRegistrants ? (
        <PitbullRecentRegistrants
          capacityStatus={capacityStatus}
          locale={locale}
          recent={recent}
          registeredToday={registeredToday}
          t={t}
        />
      ) : null}
    </PitbullDossierSection>
  )
}

/** Categorías contadas como un film: el reproductor fijo acompaña la lectura de
 * tres capítulos (Modalidades, Equipamiento, Divisiones). Ver
 * `PitbullCategoriesFilm`. */
function PitbullCategoriesSection({
  pitbullClassic,
  onNavigate,
  t,
  title,
  lead,
  index,
  finished = false,
}) {
  const acts = [
    {
      id: 'modalities',
      label: t('pages.pitbull.categoriesModalities'),
      hint: t(
        finished
          ? 'pages.pitbull.categoriesModalitiesHintFinished'
          : 'pages.pitbull.categoriesModalitiesHint',
      ),
      rows: pitbullClassic.modalities,
    },
    {
      id: 'equipment',
      label: t('pages.pitbull.categoriesEquipment'),
      hint: t('pages.pitbull.categoriesEquipmentHint'),
      rows: pitbullClassic.categories,
    },
    {
      id: 'divisions',
      label: t('pages.pitbull.categoriesDivisions'),
      hint: t('pages.pitbull.categoriesDivisionsHint'),
      rows: pitbullClassic.divisions,
    },
  ].filter((act) => act.rows?.length)

  return (
    <PitbullDossierSection
      id="categorias"
      className="pitbull-dossier__section--categories"
      eyebrow={t(
        finished ? 'pages.pitbull.categoriesEyebrowFinished' : 'pages.pitbull.categoriesEyebrow',
      )}
      index={index ?? t('pages.pitbull.categoriesIndex')}
      lead={
        lead ||
        t(finished ? 'pages.pitbull.categoriesDescFinished' : 'pages.pitbull.categoriesDesc')
      }
      title={
        title ||
        t(finished ? 'pages.pitbull.categoriesTitleFinished' : 'pages.pitbull.categoriesTitle')
      }
      titleId="pitbull-categories-title"
      framed
    >
      <div className="pitbull-cat">
        <div className="pitbull-cat__toolbar">
          {finished ? null : (
            <p className="pitbull-cat__status">{t('pages.pitbull.categoriesPendingLabel')}</p>
          )}
          <button
            type="button"
            className="pitbull-cat__rulebook motion-icon-shift motif-tap-target"
            onClick={() => onNavigate('rulebook')}
          >
            {t('pages.pitbull.viewFullRulebook')}
            <ArrowRight size={13} aria-hidden className="motion-icon-shift__target" />
          </button>
        </div>

        <PitbullCategoriesFilm acts={acts} />
      </div>
    </PitbullDossierSection>
  )
}

export default function PitbullPage({
  onNavigate,
  onSelectEvent,
  events = UPCOMING_EVENTS,
  eventSlug = null,
  session = null,
  memberships = [],
  registrations = [],
  checkoutAvailability = {},
}) {
  const { PITBULL_BENEFITS_ATHLETES, PITBULL_CLASSIC, PITBULL_VENUE } = useContent()
  const { locale, t } = useI18n()

  // Landing editorial: prioriza el slug pedido (cualquier meet con plantilla
  // editorial). Sin slug, cae a Pitbull Classic (alias `/pitbull`).
  const pitbullEvent =
    (eventSlug ? events.find((event) => event.slug === eventSlug) : null) ||
    getPitbullClassicEvent(events) ||
    getPitbullClassicEvent(UPCOMING_EVENTS)
  const landing = eventLandingFromEvent(pitbullEvent)
  const landingSlots = landing.slots
  const faqItems = eventLandingFaqItems(landingSlots)
  const isLegacyPitbull = !pitbullEvent?.slug || pitbullEvent.slug === PITBULL_CLASSIC_SLUG
  const eventDateLabel =
    pitbullEvent?.displayDate ||
    (pitbullEvent?.dateISO ? formatDayMonth(pitbullEvent.dateISO, locale) : '') ||
    (isLegacyPitbull ? PITBULL_CLASSIC.date : '')
  const eventDateShort =
    pitbullEvent?.displayDate ||
    (pitbullEvent?.dateISO ? formatDayMonth(pitbullEvent.dateISO, locale) : '') ||
    (isLegacyPitbull ? PITBULL_CLASSIC.dateShort : '')
  const heroDateLabel = (() => {
    const start = pitbullEvent?.dateISO || String(pitbullEvent?.startsAt ?? '').slice(0, 10)
    const end = String(pitbullEvent?.endsAt ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return eventDateLabel
    const startLabel = formatDayMonth(start, locale)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || end <= start) return startLabel
    const endLabel = formatDayMonth(end, locale)
    return start.slice(0, 7) === end.slice(0, 7)
      ? `${Number(start.slice(8, 10))}–${endLabel}`
      : `${startLabel} – ${endLabel}`
  })()
  // El nombre de la sede lo manda el panel (es el que ya muestran la entrada,
  // el PDF y la tienda); calle, coordenadas y link de Maps siguen siendo los
  // verificados. Sin "- Banfield": la localidad ya va en la línea de abajo.
  const editorialVenue = isLegacyPitbull
    ? {
        ...PITBULL_VENUE,
        name: venueTitleWithoutLocality(pitbullEvent?.venue, PITBULL_VENUE.locality) || PITBULL_VENUE.name,
      }
    : {
        name: pitbullEvent?.venue || pitbullEvent?.title || '',
        // Calle y número cargados en el panel: Maps y Waze llegan a la puerta,
        // no a una búsqueda por nombre de la sede.
        street: pitbullEvent?.venueAddress || '',
        locality: pitbullEvent?.location || '',
        address: pitbullEvent?.venueAddress
          ? [pitbullEvent.venueAddress, pitbullEvent?.location].filter(Boolean).join(', ')
          : [pitbullEvent?.venue, pitbullEvent?.location].filter(Boolean).join(', '),
        latitude: pitbullEvent?.latitude ?? null,
        longitude: pitbullEvent?.longitude ?? null,
        mapsUrl: pitbullEvent?.mapsUrl || '',
      }
  const pitbullMapEvent = {
    ...pitbullEvent,
    date: eventDateShort,
    featured: true,
    slug: pitbullEvent?.slug ?? PITBULL_CLASSIC_SLUG,
    status: pitbullEvent?.status ?? 'proximamente',
    title: pitbullEvent?.title ?? (isLegacyPitbull ? PITBULL_CLASSIC.title : ''),
  }
  const eventStatus = pitbullEvent?.status ?? 'proximamente'

  /**
   * Hero y secciones editoriales leen slots de `landing`. Vacío cae al título
   * del evento / i18n genérico (Pitbull solo como fallback del meet canónico).
   */
  const heroTitle =
    landingSlots.heroTitle || pitbullEvent?.title || (isLegacyPitbull ? PITBULL_CLASSIC.title : '')
  const registrationCheckoutEnabled = checkoutAvailability.registrationEnabled !== false
  const paidCheckoutOpen =
    registrationCheckoutEnabled &&
    isPaidCheckoutOpen(pitbullEvent, env, new Date(), { checkoutKind: 'registration' })
  const ticketCheckoutOpen = isPaidCheckoutOpen(pitbullEvent, env, new Date(), {
    checkoutKind: 'ticket',
  })
  const registration = resolvePublicRegistrationPhase(pitbullEvent, {
    checkoutEnabled: paidCheckoutOpen,
  })
  const heroLead =
    landingSlots.heroLead ||
    (registration.phase === PUBLIC_REGISTRATION_PHASE.finished
      ? t('pages.pitbull.heroLeadFinished')
      : isLegacyPitbull
        ? t('pages.pitbull.heroLead')
        : '')
  const heroCtaLabel = landingSlots.ctaLabel || undefined
  const basePresentation = getPublicRegistrationPresentation(registration, t)
  // Mientras se disputa, el estado del meet es "En vivo" (no "Inscripción
  // cerrada"). Solo cambia el rótulo: CTA, venta e inscripción siguen igual.
  const registrationPresentation = isEventInProgress(pitbullEvent)
    ? { ...basePresentation, badgeLabel: t('status.en_vivo'), badgeTone: 'success' }
    : basePresentation
  const softLaunch = registration.softLaunch
  const closedByWindow = registration.closedByWindow
  const hasActiveMembership =
    session?.role === 'athlete_plu' && hasCurrentMembership(memberships, session.athleteId)
  // Mismo resolver que el calendario público y la cuenta: la página del meet
  // no puede opinar distinto del perfil sobre si esta persona está inscripta.
  const athleteEventStatus = resolveAthleteEventStatus({
    event: pitbullEvent,
    session,
    registrations,
    memberships,
  })
  const isRegistered = athleteEventStatus === 'registered'
  const paymentPending = athleteEventStatus === 'pending_payment'
  const observed = athleteEventStatus === 'observed'
  const canRegister = registration.canRegister
  const isFinished = registration.phase === PUBLIC_REGISTRATION_PHASE.finished
  const eventPricing = resolveEventPricing(pitbullEvent)
  // Un combo `audience=code` es un easter egg: la página pública del torneo no
  // puede anticipar que existe ni revelar su precio. Recién aparece en la
  // cuenta del atleta después de canjear la llave.
  const liveComboOffer =
    hasActiveMembership || pitbullEvent?.comboOffer?.audience === 'code'
      ? null
      : resolveLiveComboOffer(pitbullEvent)
  const resolvedEventSlug = pitbullEvent?.slug ?? PITBULL_CLASSIC_SLUG
  const ticketOffer = usePublicTicketOffer(pitbullEvent ?? { slug: resolvedEventSlug }, {
    checkoutOpen: ticketCheckoutOpen,
  })
  const ticketsOpen = ticketOffer.status === 'open'
  const ticketBlockedNote =
    ticketOffer.status === 'blocked' ? t(ticketOfferCopyKey(ticketOffer)) : null
  const {
    status: capacityStatus,
    registered: liveRegistered,
    registeredToday: liveRegisteredToday,
    slots: liveSlots,
    recent: recentRegistrants,
    remaining: liveRemaining,
    progressPublic,
    totalPublic,
  } = useEventRegistrationCapacity(resolvedEventSlug, {
    enabled: true,
    observeRoot: isFinished ? null : 'inscripcion',
    // Nunca inventar inscritos: el seed (48) distorsiona soft-launch.
    fallbackRegistered: 0,
    fallbackSlots: pitbullEvent?.slots ?? (isLegacyPitbull ? PITBULL_CLASSIC.slots : null) ?? 180,
  })
  // La grilla la publica la organización a propósito (arranca apagada): el
  // servidor decide, esta página solo pinta lo que llega.
  const scheduleVisible = eventShowsPublicSchedule(pitbullEvent)
  const { schedule: publicSchedule, updatedAt: publicScheduleUpdatedAt } = usePublicEventSchedule(
    resolvedEventSlug,
    { enabled: scheduleVisible },
  )
  const showSchedule = publicSchedule.hasContent && scheduleVisible
  const showRecentRegistrants = eventShowsPublicRecentRegistrants(pitbullEvent)
  const showWeighIns =
    eventHasWeighInWindows(pitbullEvent) && eventShowsPublicWeighIns(pitbullEvent)
  const showCategories = eventShowsPublicCategories(pitbullEvent)
  const showExperience = eventShowsPublicExperience(pitbullEvent)
  const showLocation = eventShowsPublicLocation(pitbullEvent)
  const showFaq = eventShowsPublicFaq(pitbullEvent) && faqItems.length > 0
  const showTickets = eventShowsPublicTickets(pitbullEvent)
  const showCountdown = eventShowsPublicCountdown(pitbullEvent)
  // Orden de las secciones según la fase. Con la inscripción abierta (o si
  // quien mira tiene su inscripción o un pago pendiente) manda la inscripción.
  // Con la inscripción cerrada y entradas a la venta, la semana del meet: lo
  // práctico primero (entradas, grilla, lugar, pesajes) y el estado de la
  // inscripción al final, en vez de abrir con un cartel de "cerrado".
  const practicalFirst =
    showTickets && !canRegister && !softLaunch && !isFinished && !isRegistered && !paymentPending && !observed
  // Meet terminado: la inscripción y la venta de público ya no son el relato.
  // Abre el recorrido de lo que se compitió.
  const finishedInscriptionPrice =
    finishedPositivePrice(eventPricing.registrationManual) ??
    finishedPositivePrice(eventPricing.registration)
  const showFinishedValues = isFinished && finishedInscriptionPrice != null
  const sectionOrder = isFinished
    ? ['experiencia', 'valores', 'pesajes', 'lugar', 'grilla', 'entradas', 'inscripcion']
    : practicalFirst
      ? ['entradas', 'grilla', 'lugar', 'pesajes', 'categorias', 'experiencia', 'inscripcion']
      : ['inscripcion', 'experiencia', 'pesajes', 'categorias', 'lugar', 'grilla', 'entradas']
  const sectionVisible = {
    inscripcion: !isFinished,
    experiencia: showExperience,
    valores: showFinishedValues,
    pesajes: showWeighIns,
    categorias: showCategories && !isFinished,
    lugar: showLocation,
    grilla: showSchedule,
    entradas: showTickets && !isFinished,
  }
  const sectionLabelKey = {
    inscripcion: 'pages.pitbull.inscriptionEyebrow',
    experiencia: 'pages.pitbull.experienceEyebrow',
    valores: 'pages.pitbull.valuesEyebrow',
    pesajes: 'pages.pitbull.weighInsEyebrow',
    categorias: isFinished
      ? 'pages.pitbull.categoriesEyebrowFinished'
      : 'pages.pitbull.categoriesEyebrow',
    lugar: 'pages.pitbull.locationEyebrow',
    grilla: 'pages.pitbull.gridEyebrow',
    entradas: 'pages.pitbull.ticketsEyebrow',
  }
  // La numeración sigue a las secciones visibles: sin huecos cuando una se apaga.
  const sectionNavItems = sectionOrder
    .filter((id) => sectionVisible[id])
    .map((id, position) => ({
      id,
      label: t(sectionLabelKey[id]),
      index: String(position + 1).padStart(2, '0'),
    }))
  const sectionIndex = Object.fromEntries(sectionNavItems.map((item) => [item.id, item.index]))

  function goToTicketsPage() {
    onNavigate('tickets', { eventSlug: pitbullEvent?.slug })
  }

  function goToCompetitionCheckout(options = {}) {
    if (onSelectEvent) onSelectEvent(pitbullEvent, options)
    else onNavigate('competition')
  }

  function handleHeroRegister() {
    // Quien ya tiene el cupo no vuelve al checkout: va a su inscripción.
    if (isRegistered || observed) {
      onNavigate('profile')
      return
    }
    if (paymentPending) {
      goToCompetitionCheckout()
      return
    }
    if (canRegister) {
      if (onSelectEvent) onSelectEvent(pitbullEvent)
      else onNavigate('competition')
      return
    }
    if (isFinished) {
      onNavigate('results', pitbullEvent?.slug ? { meet: pitbullEvent.slug } : undefined)
      return
    }
    if (ticketsOpen) {
      goToTicketsPage()
      return
    }
    // Soft-launch o cerrado sin entradas: el CTA primario queda disabled.
    scrollToSection('inscripcion')
  }

  function handleHeroJoin() {
    onNavigate(hasActiveMembership ? 'profile' : 'members')
  }

  function handlePitbullRegistration() {
    if (isRegistered || observed) {
      onNavigate('profile')
      return
    }
    if (paymentPending) {
      goToCompetitionCheckout()
      return
    }
    if (!canRegister) {
      scrollToSection('inscripcion')
      return
    }
    goToCompetitionCheckout()
  }

  function handleChangePaymentMethod() {
    goToCompetitionCheckout({ checkoutIntent: 'change_method' })
  }

  // Cada sección como pieza; el orden lo decide `sectionOrder` (arriba).
  const sectionNodes = {
    inscripcion: (
      <>
        <PitbullInscriptionSection
          athleteEventStatus={athleteEventStatus}
          canRegister={canRegister}
          capacityStatus={capacityStatus}
          closedByWindow={closedByWindow}
          comboOffer={liveComboOffer}
          event={pitbullEvent}
          eventStatus={eventStatus}
          hasActiveMembership={hasActiveMembership}
          index={sectionIndex.inscripcion}
          locale={locale}
          onChangePaymentMethod={handleChangePaymentMethod}
          onNavigate={onNavigate}
          onRegister={handlePitbullRegistration}
          presentation={registrationPresentation}
          pricing={eventPricing}
          progressPublic={progressPublic}
          remaining={liveRemaining}
          recent={recentRegistrants}
          registered={liveRegistered}
          registeredToday={liveRegisteredToday}
          registrationPhase={registration.phase}
          showRecentRegistrants={showRecentRegistrants}
          slots={liveSlots}
          onBuyTickets={goToTicketsPage}
          softLaunch={softLaunch}
          t={t}
          ticketsOpen={ticketsOpen}
          totalPublic={totalPublic}
        />
      </>
    ),
    valores: (
      <>
        <PitbullValuesSection
          benefits={isLegacyPitbull ? PITBULL_BENEFITS_ATHLETES : []}
          earlyPrice={isLegacyPitbull ? PITBULL_EARLY_REGISTRATION : null}
          index={sectionIndex.valores}
          locale={locale}
          pricing={eventPricing}
          registered={
            capacityStatus === 'loading' || capacityStatus === 'fallback' ? 0 : liveRegistered
          }
          t={t}
        />
      </>
    ),
    experiencia: (
      <>
        <PitbullExperienceSection
          finished={isFinished}
          index={sectionIndex.experiencia}
          lead={
            landingSlots.experienceBody ||
            (registration.phase === PUBLIC_REGISTRATION_PHASE.finished
              ? t('pages.pitbull.experienceLeadFinished')
              : undefined)
          }
          t={t}
          title={
            landingSlots.experienceTitle ||
            (registration.phase === PUBLIC_REGISTRATION_PHASE.finished
              ? t('pages.pitbull.experienceTitleFinished')
              : undefined)
          }
        />
      </>
    ),
    pesajes: (
      <>
        <PitbullWeighInSnapshot
          index={sectionIndex.pesajes}
          windows={pitbullEvent?.weighInWindows}
        />
        {showWeighIns && showCategories ? (
          <div className="pitbull-dossier__ticket-divider" aria-hidden>
            <span>{t('pages.pitbull.normativeDividerLabel')}</span>
          </div>
        ) : null}
      </>
    ),
    categorias: (
      <>
        <PitbullCategoriesSection
          finished={isFinished}
          index={sectionIndex.categorias}
          lead={landingSlots.categoriesBody}
          onNavigate={onNavigate}
          pitbullClassic={PITBULL_CLASSIC}
          t={t}
          title={landingSlots.categoriesTitle}
        />
      </>
    ),
    lugar: (
      <>
        <PitbullLocationSection
          event={pitbullMapEvent}
          index={sectionIndex.lugar}
          lead={landingSlots.locationBody}
          t={t}
          title={landingSlots.locationTitle}
          venue={editorialVenue}
        />
      </>
    ),
    grilla: (
      <>
        <PitbullScheduleSection
          index={sectionIndex.grilla}
          schedule={publicSchedule}
          t={t}
          updatedAt={publicScheduleUpdatedAt}
        />
      </>
    ),
    entradas: (
      <>
        <Reveal as="div" direction="up" className="pitbull-tickets-band-wrap">
          <PitbullTicketsBand
            event={pitbullEvent}
            index={sectionIndex.entradas}
            soon={!ticketsOpen && !ticketBlockedNote}
            blockedNote={ticketBlockedNote}
            onOpen={goToTicketsPage}
            t={t}
          />
        </Reveal>
      </>
    ),
  }

  return (
    <main
      className="page page--design pitbull-page pitbull-page--premium event-landing-theme"
      data-event-theme={landing.themeId}
      style={landingPaletteStyle(landing.layout, { withBackground: false })}
    >
      {showCountdown ? (
        <PitbullCountdownIntro dateLabel={eventDateLabel} event={pitbullEvent} />
      ) : null}

      <PitbullHero
        athleteStatus={athleteEventStatus}
        canRegister={canRegister}
        heroImageUrl={pitbullEvent?.heroImageUrl || null}
        onHome={() => onNavigate('home')}
        onJoin={handleHeroJoin}
        onRegister={handleHeroRegister}
        onShow={() => scrollToSection('experiencia')}
        presentation={registrationPresentation}
        dateLabel={heroDateLabel}
        venueLabel={[editorialVenue.name, shortHeroLocality(editorialVenue.locality)]
          .filter(Boolean)
          .join(', ')}
        registrationFee={money(eventPricing.registration, locale)}
        registrationPhase={registration.phase}
        ticketsOpen={ticketsOpen}
        title={heroTitle}
        lead={heroLead}
        registerLabel={heroCtaLabel}
      />

      <PitbullSectionNav
        finished={isFinished}
        items={sectionNavItems}
        onResults={() =>
          onNavigate('results', pitbullEvent?.slug ? { meet: pitbullEvent.slug } : undefined)
        }
        t={t}
      />

      <div className="pitbull-page__body">
        <div className="pitbull-dossier pitbull-dossier--minimal">
          {showCountdown ? (
            <PitbullMeetCountdown
              dateLabel={eventDateLabel}
              event={pitbullEvent}
              {...(canRegister || !showTickets
                ? { onScrollToInscription: () => scrollToSection('inscripcion') }
                : {
                    // Inscripción cerrada: "Ir a inscripción" llevaba a un
                    // cartel de cerrado. Lo que sí se puede hacer es ir a verlo.
                    ctaLabel: t('pages.pitbull.meetCountdownTicketsCta'),
                    onScrollToInscription: () => scrollToSection('entradas'),
                  })}
            />
          ) : null}

          {sectionNavItems.map((item) => (
            <Fragment key={item.id}>{sectionNodes[item.id]}</Fragment>
          ))}

          {showFaq ? (
            <section
              className="pitbull-dossier__section pitbull-landing-faq"
              aria-labelledby="pitbull-landing-faq-title"
            >
              <h2 id="pitbull-landing-faq-title" className="pitbull-landing-faq__title">
                {t('pages.pitbull.landingFaqTitle')}
              </h2>
              <dl className="pitbull-landing-faq__list">
                {faqItems.map((item) => (
                  <div key={item.question} className="pitbull-landing-faq__item">
                    <dt>{item.question}</dt>
                    <dd>{item.answer}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
        </div>
      </div>

      <CTASection
        title={t(isFinished ? 'pages.pitbull.ctaFinishedTitle' : 'pages.pitbull.ctaFirstTimeTitle')}
        description={t(
          isFinished ? 'pages.pitbull.ctaFinishedDesc' : 'pages.pitbull.ctaFirstTimeDesc',
        )}
        primaryLabel={t(
          isFinished ? 'pages.home.viewResults' : 'pages.pitbull.ctaCreateProfile',
        )}
        onPrimary={() =>
          isFinished
            ? onNavigate('results', pitbullEvent?.slug ? { meet: pitbullEvent.slug } : undefined)
            : onNavigate('register')
        }
        secondaryLabel={t('pages.pitbull.ctaViewMembership')}
        onSecondary={() => onNavigate('members')}
      />
    </main>
  )
}
