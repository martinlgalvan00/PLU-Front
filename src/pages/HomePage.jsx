import { m } from 'motion/react'
import { useCallback, useRef, useState } from 'react'
import '../styles/pages/home.css'
import '../styles/pages/home-hero.css'
import '../styles/pages/home-showcase.css'
import AboutSection from '../components/ui/AboutSection.jsx'
import CommunitySpotlight from '../components/ui/CommunitySpotlight.jsx'
import HeroSection from '../components/layout/HeroSection.jsx'
import HomeAthleteJourney from '../components/ui/HomeAthleteJourney.jsx'
import HomeMembershipBand from '../components/ui/HomeMembershipBand.jsx'
import HomeResultsTeaser from '../components/ui/HomeResultsTeaser.jsx'
import HomeRulebookTeaser from '../components/ui/HomeRulebookTeaser.jsx'
import LaunchRegistrationTeaser from '../components/ui/LaunchRegistrationTeaser.jsx'
import PitbullSpotlight from '../components/ui/PitbullSpotlight.jsx'
import StickyMobileCta from '../components/ui/StickyMobileCta.jsx'
import { useContent } from '../hooks/useContent.js'
import { useEventRegistrationCapacity } from '../hooks/useEventRegistrationCapacity.js'
import {
  getFeaturedEvent,
  getFeaturedEventDestination,
  getPitbullClassicEvent,
} from '../lib/eventNavigation.js'
import { hasSeenHomeGuide } from '../lib/homeGuideStorage.js'
import { canBuyEventTickets } from '../lib/eventPublicActions.js'
import { useHelp } from '../providers/HelpProvider.jsx'
import { resolvePublicRegistrationPhase } from '../lib/publicRegistrationPhase.js'
import { useMotionConfig } from '../motion/MotionProvider.tsx'
import { MOTION_TIER_SCALE } from '../motion/tokens.ts'
import { findMorphSource, morphNavigate } from '../motion/routeMorph.ts'
import { resolveAthleteEventStatus } from '../lib/athleteEventStatus.js'
import { hasCurrentMembership } from '../services/membershipService.js'

/** Cascada de entrada del dúo de teasers, escalada por tier de dispositivo:
 * en equipos limitados se acorta (no desaparece) para que el contenido
 * termine de asentarse antes. Ver src/motion/deviceTier.ts. */
function getTeaserDuoVariants(tierScale) {
  return {
    hidden: {},
    visible: {
      transition: {
        staggerChildren: 0.16 * tierScale,
        delayChildren: 0.04 * tierScale,
      },
    },
  }
}

export default function HomePage({
  onNavigate,
  onSelectEvent,
  events = [],
  underConstructionEvents = [],
  session,
  memberships = [],
  registrations = [],
  checkoutAvailability = {},
}) {
  const { reducedMotion, tier } = useMotionConfig()
  const { PITBULL_CLASSIC } = useContent()
  const launchEvent = getPitbullClassicEvent(events) ?? getFeaturedEvent(events)
  const featuredDestination = getFeaturedEventDestination(launchEvent)
  const isLoggedInAthlete = session?.role === 'athlete_plu'
  const hasActiveMembership =
    isLoggedInAthlete && hasCurrentMembership(memberships, session.athleteId)
  // Mismo resolver que la cuenta y la página del meet: la landing tampoco
  // puede contradecir al perfil sobre si esta persona ya está inscripta.
  const athleteEventStatus = resolveAthleteEventStatus({
    event: launchEvent,
    session,
    registrations,
    memberships,
  })
  const {
    status: capacityStatus,
    registered: liveRegistered,
    slots: liveSlots,
    recent: recentRegistrants,
    remaining: liveRemaining,
    progressPublic,
    totalPublic,
  } = useEventRegistrationCapacity(launchEvent?.slug ?? 'pitbull-classic-2026', {
    // El contador solo refresca mientras la banda del torneo está a la vista:
    // en el resto del scroll de la landing no hay polling.
    observeRoot: 'torneo-destacado',
    fallbackRegistered: PITBULL_CLASSIC.registered,
    fallbackSlots: PITBULL_CLASSIC.slots,
  })

  function handlePitbullRegister() {
    onSelectEvent?.(launchEvent)
  }

  function openFeaturedEvent() {
    onNavigate?.(featuredDestination.view, featuredDestination.options)
  }

  /** Desde el spotlight: el título del meet viaja hasta el de su ficha (las
   * fichas de marca muestran el logo y entran con el fundido de siempre). */
  function openFeaturedEventFromSpotlight() {
    morphNavigate(
      findMorphSource(document.getElementById('torneo-destacado'), '.pitbull-spotlight__home-title'),
      openFeaturedEvent,
    )
  }

  const TeaserDuo = reducedMotion ? 'div' : m.div
  const teaserDuoProps = reducedMotion
    ? { className: 'home-teaser-duo' }
    : {
        className: 'home-teaser-duo',
        variants: getTeaserDuoVariants(MOTION_TIER_SCALE[tier]),
        initial: 'hidden',
        whileInView: 'visible',
        viewport: { once: true, amount: 0.22 },
      }

  const registrationCheckoutEnabled = checkoutAvailability.registrationEnabled !== false
  // "Inscripciones en breve" lo decide la fase del evento (estado, fecha de
  // apertura) y el interruptor de cobros del panel. Ningún flag del entorno.
  const isRegistrationDisabled =
    !launchEvent ||
    resolvePublicRegistrationPhase(launchEvent, { checkoutEnabled: registrationCheckoutEnabled })
      .softLaunch
  const { openHelp } = useHelp()
  const guideAutoOpenedRef = useRef(false)
  const [communityEmpty, setCommunityEmpty] = useState(false)
  const handleCommunityEmpty = useCallback(() => setCommunityEmpty(true), [])

  // Primera visita en mobile: la ayuda se ofrece sola una vez, cuando la barra
  // fija aparece. Es el único auto-abrir de la app y existe porque el público
  // que se traba en estos trámites no busca un botón de ayuda por su cuenta.
  // `HelpDock` marca "vista" al abrirse, así que no insiste después.
  // Con entradas del meet destacado a la venta no se abre: esa semana la
  // mayoría entra a comprar una entrada de público, y una hoja que dice
  // "Crear mi cuenta" le tapa justo la compra. El botón de ayuda sigue ahí.
  const launchTicketsOnSale = Boolean(launchEvent) && canBuyEventTickets(launchEvent)
  const handleStickyVisible = useCallback(() => {
    if (guideAutoOpenedRef.current || isLoggedInAthlete || launchTicketsOnSale || hasSeenHomeGuide()) {
      return
    }
    if (
      typeof window.matchMedia === 'function' &&
      !window.matchMedia('(max-width: 640px)').matches
    ) {
      return
    }
    guideAutoOpenedRef.current = true
    openHelp('home-first-visit')
  }, [isLoggedInAthlete, launchTicketsOnSale, openHelp])

  return (
    <main className="home-page">
      <HeroSection
        onNavigate={onNavigate}
        onSelectEvent={onSelectEvent}
        event={launchEvent}
        events={events}
        underConstructionEvents={underConstructionEvents}
        registrationEnabled={registrationCheckoutEnabled}
      />

      {isRegistrationDisabled ? (
        <section
          className="home-section home-section--immersive home-section--launch"
          id="apertura-inscripciones"
        >
          <div className="home-section__inner">
            <LaunchRegistrationTeaser
              event={launchEvent}
              onNavigate={onNavigate}
              registrationCheckoutEnabled={registrationCheckoutEnabled}
              variant="hero"
            />
          </div>
        </section>
      ) : null}

      <section className="home-section home-section--immersive home-section--about" id="que-es">
        <div className="home-section__inner">
          <AboutSection onNavigate={onNavigate} />
        </div>
      </section>

      <section
        className="home-section home-section--immersive home-section--pitbull-home home-section--pitbull-bleed"
        id="torneo-destacado"
      >
        <div className="home-section__inner home-section__inner--bleed">
          <PitbullSpotlight
            variant="home"
            athleteStatus={athleteEventStatus}
            capacityStatus={capacityStatus}
            event={launchEvent}
            onDetail={openFeaturedEventFromSpotlight}
            onRegister={handlePitbullRegister}
            onJoin={() => onNavigate?.('members')}
            onProfile={() => onNavigate?.('profile')}
            onResults={() => onNavigate?.('results')}
            onTickets={() =>
              onNavigate?.('tickets', { eventSlug: launchEvent?.slug ?? launchEvent?.id })
            }
            progressPublic={progressPublic}
            remaining={liveRemaining}
            registrationCheckoutEnabled={registrationCheckoutEnabled}
            recent={recentRegistrants}
            registered={liveRegistered}
            slots={liveSlots}
            totalPublic={totalPublic}
          />
        </div>
      </section>

      <section
        className="home-section home-section--immersive home-section--journey"
        id="recorrido"
        aria-labelledby="home-journey-title"
      >
        <div className="home-section__inner">
          <HomeAthleteJourney onNavigate={onNavigate} />
        </div>
      </section>

      <section className="home-section home-section--canvas-light home-section--mid-stack">
        <div className="home-section__inner home-mid-stack">
          <HomeMembershipBand
            onNavigate={onNavigate}
            onSelectEvent={onSelectEvent}
            isLoggedInAthlete={isLoggedInAthlete}
            hasActiveMembership={hasActiveMembership}
            gateEvent={launchEvent}
            checkoutAvailability={checkoutAvailability}
          />

          <div className="home-mid-stack__divider" aria-hidden />

          <TeaserDuo {...teaserDuoProps}>
            <HomeResultsTeaser onNavigate={onNavigate} orchestrated={!reducedMotion} />
            <HomeRulebookTeaser onNavigate={onNavigate} orchestrated={!reducedMotion} />
          </TeaserDuo>
        </div>
      </section>

      {communityEmpty ? null : (
        <section className="home-section home-section--immersive home-section--community">
          <div className="home-section__inner">
            <CommunitySpotlight onNavigate={onNavigate} onEmpty={handleCommunityEmpty} />
          </div>
        </section>
      )}

      {/* "Afiliarme" fijo no tiene sentido para quien ya está afiliado. */}
      {hasActiveMembership ? null : (
        <StickyMobileCta onBecameVisible={handleStickyVisible} onNavigate={onNavigate} />
      )}
    </main>
  )
}
