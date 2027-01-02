import { m } from 'motion/react'
import { useContent } from '../../hooks/useContent.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { MOTION_DURATION, MOTION_EASE } from '../../motion/tokens.ts'

const groupVariants = {
  hidden: { opacity: 0, y: 14 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: MOTION_DURATION.slow,
      ease: MOTION_EASE.cinematic,
      when: 'beforeChildren',
      staggerChildren: 0.055,
      delayChildren: 0.02,
    },
  },
}

const fadeUp = (delay = 0) => ({
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: MOTION_DURATION.base, ease: MOTION_EASE.out, delay },
  },
})

const sheetVariants = {
  hidden: { opacity: 0, y: 16 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: MOTION_DURATION.slow,
      ease: MOTION_EASE.cinematic,
    },
  },
}

const ctaVariants = fadeUp(0)

/**
 * Teaser de resultados: estado vacío honesto. Sin ranking inventado ni
 * barras de podio; el dato real aparece cuando cierra el meet.
 *
 * `orchestrated`: el padre (.home-teaser-duo) dispara whileInView; acá solo
 * respondemos con variants para que Resultados entre antes que Reglamento.
 */
export default function HomeResultsTeaser({ onNavigate, orchestrated = false }) {
  const { HOME_RESULTS } = useContent()
  const { t } = useI18n()
  const { reducedMotion } = useMotionConfig()

  const Group = reducedMotion ? 'article' : m.article
  const Eyebrow = reducedMotion ? 'p' : m.p
  const Title = reducedMotion ? 'h2' : m.h2
  const Sheet = reducedMotion ? 'div' : m.div
  const Cta = reducedMotion ? 'button' : m.button

  const groupProps = reducedMotion
    ? { className: 'home-teaser-card home-teaser-card--results' }
    : {
        className: 'home-teaser-card home-teaser-card--results',
        variants: groupVariants,
        ...(orchestrated
          ? {}
          : {
              initial: 'hidden',
              whileInView: 'visible',
              viewport: { once: true, amount: 0.35 },
            }),
      }

  const withVariant = (variants) => (reducedMotion ? {} : { variants })

  return (
    <Group {...groupProps}>
      <div className="home-teaser-card__head">
        <Eyebrow {...withVariant(fadeUp())} className="home-teaser-card__eyebrow">
          {HOME_RESULTS.eyebrow}
        </Eyebrow>
      </div>

      <div className="home-teaser-card__body">
        <Title {...withVariant(fadeUp())} className="home-teaser-card__title">
          {HOME_RESULTS.title}
        </Title>
      </div>

      <Sheet {...withVariant(sheetVariants)} className="home-teaser-card__sheet">
        <p className="home-teaser-card__empty">{HOME_RESULTS.empty}</p>
        <p className="home-teaser-card__empty-meta">{HOME_RESULTS.metaEvent}</p>
      </Sheet>

      <Cta
        {...withVariant(ctaVariants)}
        type="button"
        className="home-teaser-card__link"
        onClick={() => onNavigate('results')}
      >
        {t('pages.home.viewResults')}
      </Cta>
    </Group>
  )
}
