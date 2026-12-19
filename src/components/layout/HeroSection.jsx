import { ArrowRight } from 'lucide-react'
import { m } from 'motion/react'
import { useMemo, useState } from 'react'
import heroDarkAvif from '../../assets/hero-statement-dark.avif'
import heroDarkAvif640 from '../../assets/hero-statement-dark-640.avif'
import heroDarkAvif1280 from '../../assets/hero-statement-dark-1280.avif'
import heroDarkWebp from '../../assets/hero-statement-dark.webp'
import heroDarkWebp640 from '../../assets/hero-statement-dark-640.webp'
import heroDarkWebp1280 from '../../assets/hero-statement-dark-1280.webp'
import heroLightAvif from '../../assets/hero-statement-light.avif'
import heroLightAvif640 from '../../assets/hero-statement-light-640.avif'
import heroLightAvif1280 from '../../assets/hero-statement-light-1280.avif'
import heroLightWebp from '../../assets/hero-statement-light.webp'
import heroLightWebp640 from '../../assets/hero-statement-light-640.webp'
import heroLightWebp1280 from '../../assets/hero-statement-light-1280.webp'
import HeroStatusCard from '../ui/HeroStatusCard.jsx'
import HomeSeasonActions from '../ui/HomeSeasonActions.jsx'
import ResponsivePhoto from '../ui/ResponsivePhoto.jsx'
import { env } from '../../config/env.js'
import { useDocumentTheme } from '../../hooks/useDocumentTheme.js'
import TiltCard from '../../motion/TiltCard.tsx'
import { findMorphSource, morphNavigate } from '../../motion/routeMorph.ts'
import { useMagneticHover } from '../../motion/useMagneticHover.ts'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { getSeasonHomeActions } from '../../lib/eventNavigation.js'
import { canBuyEventTickets } from '../../lib/eventPublicActions.js'
import { isPaidCheckoutOpen } from '../../lib/registrationSchedule.js'
import { getPublicEventStatus } from '../../lib/publicRegistrationPhase.js'
import { isEventInProgress } from '../../lib/eventInProgress.js'
import { isRegistrationOpen } from '../../lib/status.js'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import {
  MOTION_DISTANCE,
  MOTION_DURATION,
  MOTION_EASE,
  MOTION_STAGGER_BY_TIER,
  SHOWCASE_TILT_MAX_DEG,
} from '../../motion/tokens.ts'
import {
  heroActionsItem,
  heroProofItem,
  heroSequenceItem,
  heroTitleMaskLine,
} from '../../motion/variants.ts'

/** Foto oficial con el viraje de cada tema ya horneado (monocromo + tinte
 * atlántico en dark, clave alta glaciar en light). Antes se calculaba en
 * runtime con `filter` + `mix-blend-mode` sobre la imagen a pantalla completa
 * y era lo más caro de la portada. Se regenera con
 * scripts/generate-hero-statement-images.mjs. */
const HERO_PHOTOS = {
  dark: {
    avif: { 640: heroDarkAvif640, 1280: heroDarkAvif1280, 2048: heroDarkAvif },
    webp: { 640: heroDarkWebp640, 1280: heroDarkWebp1280, 2048: heroDarkWebp },
    src: heroDarkWebp,
  },
  light: {
    avif: { 640: heroLightAvif640, 1280: heroLightAvif1280, 2048: heroLightAvif },
    webp: { 640: heroLightWebp640, 1280: heroLightWebp1280, 2048: heroLightWebp },
    src: heroLightWebp,
  },
}

const heroLeadBeat = {
  hidden: { opacity: 0, y: MOTION_DISTANCE.sm },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.slow, ease: MOTION_EASE.cinematic },
  },
}

const heroRuleDraw = {
  hidden: { scaleX: 0 },
  visible: {
    scaleX: 1,
    transition: { duration: MOTION_DURATION.cinematic, ease: MOTION_EASE.cinematic },
  },
}

export default function HeroSection({
  onNavigate,
  onSelectEvent,
  event,
  events = [],
  underConstructionEvents = [],
  registrationEnabled = true,
}) {
  const { t } = useI18n()
  const { reducedMotion, tier } = useMotionConfig()
  const magneticProps = useMagneticHover()
  const theme = useDocumentTheme()
  const photo = HERO_PHOTOS[theme] ?? HERO_PHOTOS.dark
  const eventStatus = getPublicEventStatus(event, new Date(), { registrationEnabled })
  const registrationCheckoutOpen = isPaidCheckoutOpen(event, env, new Date(), {
    checkoutKind: 'registration',
  })
  const registrationAvailable = registrationCheckoutOpen && isRegistrationOpen(eventStatus)
  // Mismo interruptor que PitbullSpotlight: si el evento vende entradas, el
  // hero no puede seguir diciendo "Cerrado" (eso es la inscripción de atletas).
  const ticketsAvailable = canBuyEventTickets(event, { config: env })
  const statusLabelOverride = isEventInProgress(event)
    ? t('status.en_vivo')
    : ticketsAvailable
    ? t('hero.statusTicketsOpen')
    : registrationAvailable
      ? t('hero.statusRegistrationOpen')
      : undefined
  const seasonActions = useMemo(
    () =>
      getSeasonHomeActions(events.length ? events : event ? [event] : [], {
        registrationEnabled,
        ticketSalesEnabled: env.ticketSalesEnabled,
        underConstructionEvents,
      }),
    [events, event, registrationEnabled, underConstructionEvents],
  )
  // Cascada propia del hero (no la heroStaggerContainer compartida con
  // Tickets/PluPageHero/PitbullHero), escalada por tier de dispositivo. Se
  // fija al montar: el tier se sigue midiendo en vivo y puede bajar a mitad
  // de la entrada; cambiarle la coreografía ahí no tiene nada que ganar.
  const [{ heroStagger, leadStagger }] = useState(() => {
    const { step, delayChildren } = MOTION_STAGGER_BY_TIER[tier]
    return {
      heroStagger: {
        hidden: {},
        visible: { transition: { staggerChildren: step, delayChildren } },
      },
      // Los tres tiempos de la bajada entran uno detrás del otro, con más
      // aire que el resto de la cascada: se leen como un ritmo, no como una línea.
      leadStagger: {
        hidden: {},
        visible: { transition: { staggerChildren: step * 1.6 } },
      },
    }
  })
  // Con reduced motion los mismos nodos montan en su pose final
  // (`initial={false}`): un solo árbol, sin una copia estática aparte.
  const enter = reducedMotion
    ? { initial: false, animate: 'visible' }
    : { initial: 'hidden', animate: 'visible' }

  // "Afiliate. Competí. Resultados oficiales." se lee como tres tiempos: cada
  // frase en su propia línea tipográfica, separadas por reglas finas.
  const leadBeats = t('hero.description')
    .split(/(?<=\.)\s+/)
    .filter(Boolean)
  const lead = (
    <span className="hero__lead-text hero__lead-text--beats">
      {leadBeats.map((beat) => (
        <m.span key={beat} className="hero__lead-beat" variants={heroLeadBeat}>
          {beat}
        </m.span>
      ))}
    </span>
  )

  /** `intent: 'page'` llega del link "Página oficial" del carril de
   * inscripción: abre la ficha (o el aviso de construcción) sin el wizard. */
  function handleSeasonAction(action, clickEvent, intent) {
    if (!action?.event) return
    if (action.kind === 'tickets') {
      onNavigate?.('tickets', { eventSlug: action.event.slug ?? action.event.id })
      return
    }
    if (
      action.kind === 'registration' &&
      intent !== 'page' &&
      typeof onSelectEvent === 'function'
    ) {
      onSelectEvent(action.event)
      return
    }
    // registration_soon, "Página oficial" (y fallback): ficha del evento, sin
    // forzar el wizard. El nombre del meet del carril viaja hasta el título de
    // la ficha.
    const destination = action.event.slug
      ? { view: 'events', options: { eventSlug: action.event.slug } }
      : { view: 'events', options: {} }
    morphNavigate(
      findMorphSource(
        clickEvent?.currentTarget?.closest?.('.home-season-actions__lane') ??
          clickEvent?.currentTarget,
        '.home-season-actions__meet',
      ),
      () => onNavigate?.(destination.view, destination.options),
    )
  }

  const proofCard =
    seasonActions.length > 0 ? (
      <HomeSeasonActions actions={seasonActions} onActivate={handleSeasonAction} />
    ) : (
      <HeroStatusCard
        event={event}
        onSelect={(clickEvent) =>
          morphNavigate(findMorphSource(clickEvent?.currentTarget, '.hero-meta__meet'), () =>
            onNavigate('pitbull'),
          )
        }
        onSelectTickets={
          ticketsAvailable
            ? () => onNavigate('tickets', { eventSlug: event?.slug ?? event?.id })
            : undefined
        }
        statusLabelOverride={statusLabelOverride}
        ticketsAvailable={ticketsAvailable}
      />
    )
  // La ficha del meet es la única pieza 3D del primer viewport; la credencial
  // de afiliación vive en otro viewport y no compite con ella. El díptico de
  // temporada no usa tilt: dos carriles accionables no deben inclinarse juntos.
  const proofBody =
    seasonActions.length > 0 ? (
      proofCard
    ) : (
      <TiltCard className="hero__proof-tilt" maxTilt={SHOWCASE_TILT_MAX_DEG}>
        {proofCard}
      </TiltCard>
    )

  const actions = (
    <div className="hero__cta-row">
      <button
        type="button"
        className="hero__cta hero__cta--primary motion-icon-shift magnetic"
        onClick={() => onNavigate('members')}
        {...magneticProps}
      >
        {t('hero.ctaAffiliate')}
        <ArrowRight size={16} aria-hidden className="hero__cta-icon motion-icon-shift__target" />
      </button>
      {/* Una sola acción principal (Afiliarme); "eventos" es enlace subordinado.
          Pitbull vive en la ficha del meet — no se repite acá. */}
      <button type="button" className="hero__events-link" onClick={() => onNavigate('events')}>
        <span className="hero__cta-label hero__cta-label--full">{t('hero.ctaEvents')}</span>
        <span className="hero__cta-label hero__cta-label--short">{t('hero.ctaEventsShort')}</span>
        <ArrowRight size={13} aria-hidden className="hero__events-link-icon" />
      </button>
    </div>
  )

  return (
    <section className="hero hero--statement">
      <div className="hero__backdrop" aria-hidden>
        {/* El escenario se asienta y se ilumina al entrar (CSS, una vez). La
            foto en sí no cambia de opacidad: es el LCP de la portada. El
            parallax por scroll vive en la foto; la entrada, en este marco. */}
        <div className="hero__backdrop-stage">
          <ResponsivePhoto
            className="hero__backdrop-img hero__backdrop-img--depth"
            avif={photo.avif}
            webp={photo.webp}
            src={photo.src}
            alt=""
            loading="eager"
            fetchPriority="high"
          />
        </div>
      </div>

      <div className="hero__copy">
        <div className="hero__shell">
          <div className="hero__copy-inner">
            <div className="hero__main">
              <m.div className="hero__editorial" variants={heroStagger} {...enter}>
                <m.p className="hero__kicker" variants={heroSequenceItem}>
                  {t('hero.kicker')}
                </m.p>
                <m.span className="hero__rule motif-rule" aria-hidden variants={heroRuleDraw} />
                {/* Cada línea sube desde debajo de su máscara (`.hero__title-mask`). */}
                <m.h1 className="hero__title hero__title--design" variants={heroStagger}>
                  <span className="hero__title-mask">
                    <m.span className="hero__title-line" variants={heroTitleMaskLine}>
                      {t('hero.titleLead')}
                    </m.span>
                  </span>{' '}
                  <span className="hero__title-mask">
                    <m.span
                      className="hero__title-line hero__title-line--accent"
                      variants={heroTitleMaskLine}
                    >
                      {t('hero.titleAccent')}
                    </m.span>
                  </span>
                </m.h1>
                <m.p className="hero__lead" variants={leadStagger}>
                  {lead}
                </m.p>
              </m.div>
              <m.div className="hero__actions" variants={heroActionsItem} {...enter}>
                {actions}
              </m.div>
            </div>
            {/* El díptico de temporada anima sus propios carriles al montar
                (también cuando el catálogo llega después): su contenedor no se
                desplaza, o el texto entraría dos veces. */}
            {seasonActions.length > 0 ? (
              <div className="hero__proof">{proofBody}</div>
            ) : (
              <m.div className="hero__proof" variants={heroProofItem} {...enter}>
                {proofBody}
              </m.div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
