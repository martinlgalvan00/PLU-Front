import { useEffect, useRef, useState } from 'react'
import { ArrowRight, BadgeCheck, CalendarCheck, QrCode, ScanLine, Trophy } from 'lucide-react'
import { m, useScroll, useTransform } from 'motion/react'
import { useContent } from '../../hooks/useContent.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import {
  buildCredentialUrl,
  generateCredentialQr,
  HOME_PREVIEW_CREDENTIAL_CODE,
  peekCredentialQr,
} from '../../lib/credentialQr.js'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import Reveal from '../../motion/Reveal.tsx'
import ScrollRail from '../../motion/ScrollRail.tsx'
import { MOTION_TIER_SCALE, TILT_MAX_DEG } from '../../motion/tokens.ts'
import { hasFinePointer } from '../../motion/useReducedMotion.ts'
import { useMinWidth } from '../../motion/useMinWidth.ts'
import { useStepBand } from '../../motion/useStepBand.ts'
import '../../styles/components/scroll-rail.css'
import '../../styles/components/home-journey.css'

/** Perspectiva de la credencial: la misma que usa el settle de la banda de afiliación. */
const PASS_PERSPECTIVE = 1200

/** Ancho desde el cual el escenario queda fijo junto a las etapas. */
const STAGE_MIN_WIDTH = 900

const pad2 = (value) => String(value).padStart(2, '0')

/**
 * Las cuatro etapas del recorrido. Cada una tiene su propia representación en
 * la credencial del escenario (y en la viñeta mobile): activación, torneo
 * asociado, validación del QR en puerta y resultados publicados.
 */
const STAGES = [
  {
    id: 'membership',
    n: 1,
    Icon: BadgeCheck,
    view: 'members',
    ctaKey: 'pages.home.journeyStep1Cta',
    rightKey: 'pages.home.journeyRightMembership',
    slotKey: 'pages.home.journeySlotMembership',
    noteKey: 'pages.home.journeySlotMembershipNote',
  },
  {
    id: 'registration',
    n: 2,
    Icon: CalendarCheck,
    view: 'events',
    ctaKey: 'pages.home.viewCalendar',
    rightKey: 'pages.home.journeyRightRegistration',
    slotKey: 'pages.home.journeySlotRegistration',
    noteKey: 'pages.home.journeySlotRegistrationNote',
  },
  {
    id: 'checkin',
    n: 3,
    Icon: ScanLine,
    rightKey: 'pages.home.journeyRightCheckin',
    slotKey: 'pages.home.journeySlotCheckin',
    noteKey: 'pages.home.journeySlotCheckinNote',
  },
  {
    id: 'results',
    n: 4,
    Icon: Trophy,
    view: 'results',
    ctaKey: 'pages.home.viewResults',
    rightKey: 'pages.home.journeyRightResults',
    slotKey: 'pages.home.journeySlotResults',
  },
]

const LIFT_KEYS = [
  'pages.home.journeyLiftSquat',
  'pages.home.journeyLiftBench',
  'pages.home.journeyLiftDeadlift',
]

function stepState(index, activeIndex) {
  if (index < activeIndex) return 'done'
  return index === activeIndex ? 'active' : 'idle'
}

/** QR de vista previa (código demo, sin cuenta real), generado al acercarse. */
function usePreviewQr() {
  const ref = useRef(null)
  const url = useRef(buildCredentialUrl({ code: HOME_PREVIEW_CREDENTIAL_CODE }))
  const [src, setSrc] = useState(() => peekCredentialQr(url.current) ?? '')

  useEffect(() => {
    if (src) return undefined
    const node = ref.current
    let cancelled = false
    const reveal = () => {
      generateCredentialQr(url.current)
        .then((dataUrl) => {
          if (!cancelled) setSrc(dataUrl)
        })
        .catch(() => {
          if (!cancelled) setSrc('')
        })
    }

    if (!node || typeof IntersectionObserver === 'undefined') {
      reveal()
      return () => {
        cancelled = true
      }
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        reveal()
      },
      { rootMargin: '240px 0px' },
    )
    observer.observe(node)
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [src])

  return [ref, src]
}

/** Se activa la primera vez que el escenario entra en pantalla. */
function useActivation(enabled) {
  const ref = useRef(null)
  const [activated, setActivated] = useState(!enabled)

  useEffect(() => {
    const node = ref.current
    if (!enabled || !node || typeof IntersectionObserver === 'undefined') {
      setActivated(true)
      return undefined
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        observer.disconnect()
        setActivated(true)
      },
      { threshold: 0.45 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [enabled])

  return [ref, activated]
}

/**
 * Contenido propio de cada etapa: lo que cambia de contexto en la credencial
 * del escenario y lo que se ve como viñeta en mobile.
 */
function StageSlot({ stage, t }) {
  const { Icon } = stage

  return (
    <>
      <span className="journey-slot__icon">
        <Icon size={16} strokeWidth={2} />
      </span>
      <span className="journey-slot__copy">
        <strong className="journey-slot__title">{t(stage.slotKey)}</strong>
        {stage.noteKey ? <span className="journey-slot__note">{t(stage.noteKey)}</span> : null}
      </span>
      {stage.id === 'results' ? (
        <span className="journey-slot__lifts">
          {LIFT_KEYS.map((key) => (
            <span key={key} className="journey-slot__lift">
              <span className="journey-slot__lift-name">{t(key)}</span>
              <span className="journey-slot__lights">
                <i />
                <i />
                <i />
              </span>
            </span>
          ))}
        </span>
      ) : null}
    </>
  )
}

/** QR demo chico para la viñeta mobile de afiliación. */
function InlineQr() {
  const [ref, src] = usePreviewQr()
  return (
    <span className="journey-slot__qr" ref={ref}>
      {src ? (
        <img alt="" className="journey-pass__qr-img" decoding="async" src={src} />
      ) : (
        <QrCode size={28} strokeWidth={1.5} />
      )}
    </span>
  )
}

/** Viñeta de cada etapa en mobile; la de afiliación muestra el QR demo. */
function InlineSlot({ stage, t }) {
  return (
    <div className={`journey-slot journey-slot--${stage.id} journey-slot--inline`} aria-hidden>
      {stage.id === 'membership' ? <InlineQr /> : null}
      <StageSlot stage={stage} t={t} />
    </div>
  )
}

/**
 * Credencial demo del escenario: el mismo QR durante las cuatro etapas; lo que
 * cambia es su contexto. Afiliación: el QR se activa. Inscripción: el torneo
 * queda asociado. Check-in: marco de lectura y un barrido único. Resultados:
 * tres luces por movimiento. Rota unos grados ligada al scroll (solo
 * `transform`), solo con puntero fino, tier no bajo y sin reducir movimiento.
 */
function JourneyPass({ targetRef, activeIndex, activated, seasonNote, t }) {
  const { scrollYProgress } = useScroll({
    target: targetRef,
    offset: ['start 85%', 'end 15%'],
  })
  const { reducedMotion, tier } = useMotionConfig()
  const maxTilt = TILT_MAX_DEG * MOTION_TIER_SCALE[tier]
  const rotateY = useTransform(scrollYProgress, [0, 1], [maxTilt, -maxTilt])
  const depth = !reducedMotion && tier !== 'low' && hasFinePointer()
  const [qrRef, qrSrc] = usePreviewQr()

  const Shell = depth ? m.div : 'div'
  const shellProps = depth ? { style: { rotateY, transformPerspective: PASS_PERSPECTIVE } } : {}
  const current = STAGES[activeIndex]

  return (
    <Shell
      className="journey-pass"
      data-stage={current.id}
      data-activated={activated ? 'true' : undefined}
      {...shellProps}
    >
      <div className="journey-pass__head">
        <span className="journey-pass__mono">PLU</span>
        <span className="journey-pass__title">{t('pages.home.journeyPassTitle')}</span>
        <span className="journey-pass__demo">{t('pages.home.journeyPassDemo')}</span>
      </div>

      <div className="journey-pass__main">
        <span className="journey-pass__qr" ref={qrRef}>
          {qrSrc ? (
            <img alt="" className="journey-pass__qr-img" decoding="async" src={qrSrc} />
          ) : (
            <QrCode size={40} strokeWidth={1.5} />
          )}
          <span className="journey-pass__qr-cover" />
          <span className="journey-pass__scan" />
          <span className="journey-pass__frame">
            <i />
            <i />
            <i />
            <i />
          </span>
        </span>

        <div className="journey-pass__status">
          <span className="journey-pass__status-label">
            {t('pages.home.journeyRightMembership')}
          </span>
          <span className="journey-pass__pill">{t('pages.home.journeyPassActive')}</span>
          <span className="journey-pass__season">{seasonNote}</span>
        </div>
      </div>

      <div className="journey-pass__slots">
        {STAGES.map((stage) => (
          <div
            key={stage.id}
            className={`journey-slot journey-slot--${stage.id}`}
            data-current={stage.id === current.id ? 'true' : undefined}
          >
            <StageSlot stage={stage} t={t} />
          </div>
        ))}
      </div>

      <ol className="journey-pass__progress">
        {STAGES.map((stage, index) => (
          <li
            key={stage.id}
            className="journey-pass__segment"
            data-reached={activated && index <= activeIndex ? 'true' : undefined}
          >
            <span className="journey-pass__segment-bar" />
            <span className="journey-pass__segment-label">{t(stage.rightKey)}</span>
          </li>
        ))}
      </ol>
    </Shell>
  )
}

/**
 * Recorrido del atleta: "Un solo QR. Todo tu recorrido competitivo."
 * Cuatro etapas que se leen con el scroll. En escritorio, una credencial demo
 * queda fija al costado y cambia de contexto con cada etapa; el texto nunca se
 * atenúa ni espera a una animación. Sin scroll hijacking: el paso activo sale
 * de un IntersectionObserver.
 *
 * Mobile: secuencia vertical con riel y una viñeta propia por etapa.
 * Reduced motion: los cambios de etapa son instantáneos, sin barrido ni rotación.
 */
export default function HomeAthleteJourney({ onNavigate }) {
  const { t } = useI18n()
  const { HOME_MEMBERSHIP } = useContent()
  const { reducedMotion } = useMotionConfig()
  const wide = useMinWidth(STAGE_MIN_WIDTH)
  const listRef = useRef(null)
  const { activeIndex, bind } = useStepBand(STAGES.length, { enabled: wide })
  const [stageRef, activated] = useActivation(wide && !reducedMotion)
  const seasonNote = HOME_MEMBERSHIP.seasonNote

  return (
    <div className="home-journey" data-stage={wide ? 'true' : undefined}>
      <Reveal as="header" className="home-journey__head" direction="up">
        <p className="home-journey__eyebrow">{t('pages.home.journeyEyebrow')}</p>
        <h2 className="home-journey__title" id="home-journey-title">
          {t('pages.home.journeyTitle')}
        </h2>
        <p className="home-journey__lead">{t('pages.home.journeyLead')}</p>
      </Reveal>

      <div className="home-journey__body">
        <div className="home-journey__track" ref={listRef}>
          <ScrollRail targetRef={listRef} className="home-journey__rail" />
          <ol className="home-journey__steps" aria-label={t('pages.home.journeyAria')}>
            {STAGES.map((stage, index) => {
              const state = wide ? stepState(index, activeIndex) : 'idle'
              return (
                <li
                  key={stage.id}
                  ref={wide ? bind(index) : undefined}
                  className="home-journey__step"
                  data-state={state}
                  aria-current={wide && state === 'active' ? 'step' : undefined}
                >
                  <span className="step-dot home-journey__dot" data-state={state} aria-hidden />
                  <span className="home-journey__index" aria-hidden>
                    {pad2(stage.n)}
                    <span className="home-journey__index-total">/{pad2(STAGES.length)}</span>
                  </span>
                  <h3 className="home-journey__step-title">
                    {t(`pages.home.journeyStep${stage.n}Title`)}
                  </h3>
                  <p className="home-journey__step-text">
                    {t(`pages.home.journeyStep${stage.n}Text`)}
                  </p>
                  {wide ? null : <InlineSlot stage={stage} t={t} />}
                  {onNavigate && stage.view ? (
                    <button
                      type="button"
                      className="home-journey__link motion-icon-shift"
                      onClick={() => onNavigate(stage.view)}
                    >
                      {t(stage.ctaKey)}
                      <ArrowRight aria-hidden className="motion-icon-shift__target" size={15} />
                    </button>
                  ) : null}
                </li>
              )
            })}
          </ol>
        </div>

        {wide ? (
          <div className="home-journey__stage" ref={stageRef}>
            <div className="home-journey__stage-inner" aria-hidden>
              <JourneyPass
                targetRef={listRef}
                activeIndex={activeIndex}
                activated={activated}
                seasonNote={seasonNote}
                t={t}
              />
            </div>
            <p className="home-journey__note">{t('pages.home.journeyPassNote')}</p>
          </div>
        ) : null}
      </div>
    </div>
  )
}
