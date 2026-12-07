import { ArrowRight } from 'lucide-react'
import { m } from 'motion/react'
import SeasonComboOffer from './SeasonComboOffer.jsx'
import { useContent } from '../../hooks/useContent.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { env } from '../../config/env.js'
import {
  resolveComboDeal,
  resolveEventPricing,
  resolveLiveComboOffer,
} from '../../lib/eventPricing.js'
import { isPaidCheckoutOpen } from '../../lib/registrationSchedule.js'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { MOTION_DURATION, MOTION_EASE } from '../../motion/tokens.ts'

const copyContainer = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.07,
      delayChildren: 0.05,
    },
  },
}

/** Qué incluye la afiliación, en el mismo orden que la bajada original. */
const INCLUDED_BENEFIT_IDS = ['checkout', 'credential', 'events']

const copyItem = {
  hidden: { opacity: 0, y: 16 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.slow, ease: MOTION_EASE.out },
  },
}

/** Metadata de temporada — entrada más sutil que el resto: es información
 * secundaria, no debe competir con el título ni el CTA. */
const copyItemSubtle = {
  hidden: { opacity: 0, y: 6 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.base, ease: MOTION_EASE.out },
  },
}

const decisionItem = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.slow, ease: MOTION_EASE.out },
  },
}

export default function HomeMembershipBand({
  onNavigate,
  onSelectEvent,
  isLoggedInAthlete = false,
  hasActiveMembership = false,
  gateEvent = null,
  checkoutAvailability = {},
}) {
  const { HOME_MEMBERSHIP, HOME_MEMBERSHIP_BENEFITS } = useContent()
  const includedBenefits = INCLUDED_BENEFIT_IDS.map((id) =>
    HOME_MEMBERSHIP_BENEFITS?.find((benefit) => benefit.id === id),
  ).filter(Boolean)
  const { t } = useI18n()
  const { reducedMotion } = useMotionConfig()
  const membershipCheckoutEnabled = checkoutAvailability.membershipEnabled !== false
  const registrationCheckoutEnabled = checkoutAvailability.registrationEnabled !== false
  const paidCheckoutOpen =
    membershipCheckoutEnabled &&
    isPaidCheckoutOpen(gateEvent, env, new Date(), { checkoutKind: 'membership' })
  const comboCheckoutOpen =
    membershipCheckoutEnabled &&
    registrationCheckoutEnabled &&
    isPaidCheckoutOpen(gateEvent, env, new Date(), { checkoutKind: 'combo' })
  // Un combo con audience 'code' es secreto: sólo se ofrece a quien ya
  // canjeó el código en el checkout (RegisterPage), nunca como promo
  // pública en la home. Antes había además un fallback hardcodeado que
  // inventaba un combo "siempre activo" cuando el evento no traía uno
  // propio — eso hacía aparecer la tarjeta con precios y fecha fija sin
  // que ningún admin la hubiera configurado.
  const isPublicComboOffer = gateEvent?.comboOffer && gateEvent.comboOffer.audience !== 'code'
  const liveComboOffer =
    hasActiveMembership || !isPublicComboOffer ? null : resolveLiveComboOffer(gateEvent)
  const eventPricing = resolveEventPricing(gateEvent)
  const comboDeal = liveComboOffer
    ? resolveComboDeal({
        membership: eventPricing.membership,
        registration: eventPricing.registration,
        combo: liveComboOffer.price,
      })
    : null
  const showCombo = Boolean(comboDeal?.live)

  /** El CTA principal responde al estado real de la sesión — nunca invita a
   * "ver planes" a quien ya está afiliado, ni a "afiliarse" sin haber
   * iniciado sesión (ahí primero necesita crear su perfil de atleta). */
  const primaryCta = !paidCheckoutOpen
    ? t('pages.members.ctaCheckoutSoon')
    : isLoggedInAthlete
      ? hasActiveMembership
        ? t('pages.members.ctaAlreadyAffiliated')
        : t('pages.members.ctaAuthenticated')
      : HOME_MEMBERSHIP.cta
  const primaryTarget = !paidCheckoutOpen
    ? 'members'
    : isLoggedInAthlete
      ? hasActiveMembership
        ? 'profile'
        : 'membership'
      : 'members'
  const goToAffiliation = () => onNavigate(primaryTarget)
  const goToCombo = () => {
    if (hasActiveMembership || !comboCheckoutOpen) return
    if (onSelectEvent && gateEvent) {
      onSelectEvent(gateEvent)
      return
    }
    onNavigate(isLoggedInAthlete ? 'competition' : 'register')
  }

  const LedeShell = reducedMotion ? 'div' : m.div
  const ledeProps = reducedMotion
    ? { className: 'home-membership-band__lede' }
    : {
        className: 'home-membership-band__lede',
        variants: copyContainer,
        initial: 'hidden',
        whileInView: 'visible',
        viewport: { once: true, amount: 0.35 },
      }

  const OfferShell = reducedMotion ? 'div' : m.div
  const offerProps = reducedMotion
    ? {}
    : {
        variants: copyContainer,
        initial: 'hidden',
        whileInView: 'visible',
        viewport: { once: true, amount: 0.35 },
      }

  const DecisionShell = reducedMotion ? 'div' : m.div
  const decisionProps = reducedMotion
    ? {
        className: showCombo
          ? 'home-membership-band__decision home-membership-band__combo'
          : 'home-membership-band__decision home-membership-band__actions',
      }
    : {
        className: showCombo
          ? 'home-membership-band__decision home-membership-band__combo'
          : 'home-membership-band__decision home-membership-band__actions',
        variants: decisionItem,
        initial: 'hidden',
        whileInView: 'visible',
        viewport: { once: true, amount: 0.4 },
      }

  const CopyItem = reducedMotion ? 'div' : m.div
  const itemProps = reducedMotion ? {} : { variants: copyItem }
  const subtleItemProps = reducedMotion ? {} : { variants: copyItemSubtle }

  return (
    <div className="home-membership-band home-membership-band--editorial">
      <LedeShell {...ledeProps}>
        <CopyItem {...itemProps} className="home-membership-band__eyebrow">
          {HOME_MEMBERSHIP.eyebrow}
        </CopyItem>

        <CopyItem {...itemProps}>
          <h2 className="home-membership-band__title">
            <span className="home-membership-band__title-lead">{HOME_MEMBERSHIP.titleLead}</span>
            <span className="home-membership-band__title-accent">
              {HOME_MEMBERSHIP.titleAccent}
            </span>
          </h2>
        </CopyItem>

        {showCombo ? null : (
          <CopyItem {...subtleItemProps}>
            <p
              className="home-membership-band__meta"
              aria-label={t('pages.home.membershipMetaAria')}
            >
              <span>{HOME_MEMBERSHIP.seasonNote}</span>
              <span aria-hidden className="home-membership-band__meta-sep">
                ·
              </span>
              <span>{HOME_MEMBERSHIP.planLabel}</span>
            </p>
          </CopyItem>
        )}
      </LedeShell>

      {/* Desktop: titular | spine | qué incluye + decisión. La credencial ya
          se muestra en "Un solo QR" (recorrido): acá no se repite. */}
      <span className="home-membership-band__spine" aria-hidden />

      <div className="home-membership-band__offer">
        <OfferShell {...offerProps}>
          {includedBenefits.length ? (
            <CopyItem {...itemProps}>
              <ul className="home-membership-band__includes">
                {includedBenefits.map((benefit, index) => (
                  <li key={benefit.id} className="home-membership-band__include">
                    <span className="home-membership-band__include-index" aria-hidden>
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="home-membership-band__include-copy">
                      <strong className="home-membership-band__include-title">
                        {benefit.title}
                      </strong>
                      <span className="home-membership-band__include-text">{benefit.text}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </CopyItem>
          ) : (
            <CopyItem {...itemProps} className="home-membership-band__desc">
              {HOME_MEMBERSHIP.description}
            </CopyItem>
          )}
        </OfferShell>

        <DecisionShell {...decisionProps}>
          {showCombo ? (
            <SeasonComboOffer
              variant="band"
              membershipPrice={comboDeal.membership}
              registrationPrice={comboDeal.registration}
              comboPrice={comboDeal.combo}
              endsAt={liveComboOffer.endsAt}
              ctaDisabled={!comboCheckoutOpen}
              ctaLabel={comboCheckoutOpen ? t('comboDeal.cta') : t('pages.members.ctaCheckoutSoon')}
              onCta={goToCombo}
              secondaryCtaLabel={primaryCta}
              secondaryCtaDisabled={hasActiveMembership || !paidCheckoutOpen}
              onSecondaryCta={goToAffiliation}
            />
          ) : (
            <>
              <button type="button" className="home-membership-band__cta" onClick={goToAffiliation}>
                {primaryCta}
                <ArrowRight size={15} aria-hidden className="home-membership-band__cta-icon" />
              </button>
              <button
                type="button"
                className="home-membership-band__cta-secondary"
                onClick={() => onNavigate('events')}
              >
                {t('pages.home.viewCalendar')}
              </button>
            </>
          )}
        </DecisionShell>
      </div>
    </div>
  )
}
