import { AnimatePresence, m } from 'motion/react'
import {
  ArrowRight,
  Check,
  ChevronDown,
  Compass,
  Lock,
  MapPin,
  MessageCircle,
  Type,
  X,
} from 'lucide-react'
import { usePaymentModal } from '../checkout/usePaymentModal.js'
import { useContent } from '../../hooks/useContent.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useAssist } from '../../providers/AssistProvider.jsx'
import { formatShortDate } from '../../lib/format.js'
import { JOURNEY_STATES } from '../../lib/athleteJourney.js'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import MotionPreferenceChoice from './MotionPreferenceChoice.jsx'
import {
  overlayPanelTransition,
  overlayScrimTransition,
  resolveOverlayVariants,
} from '../../motion/variants.ts'

const { DONE, TODO, BLOCKED, PENDING, CLOSED, UNAVAILABLE } = JOURNEY_STATES

/** Etiqueta corta del estado. Va escrita, no sólo en color: el estado tiene que
 *  leerse igual en blanco y negro o con visión de color reducida. */
const STATE_LABEL_KEY = Object.freeze({
  [DONE]: 'help.stateDone',
  [TODO]: 'help.stateNow',
  [PENDING]: 'help.statePending',
  [BLOCKED]: 'help.stateBlocked',
  [CLOSED]: 'help.stateClosed',
  [UNAVAILABLE]: 'help.stateUnavailable',
})

const ACTION_LABEL_KEY = Object.freeze({
  account: 'help.actionAccount',
  membership: 'help.actionMembership',
  registration: 'help.actionRegistration',
  registrationPending: 'help.actionRegistrationPending',
  credential: 'help.actionCredential',
  events: 'help.actionEvents',
})

/** El párrafo explica el paso que toca ahora, el que está trabado o el pago
 *  que falta. Hecho, cerrado y sin fecha se leen en una línea. */
function stepShowsDetail(state) {
  return state === TODO || state === BLOCKED || state === PENDING
}

function stepTitle(step, journey, t) {
  if (step.id !== 'registration') return t(`help.steps.${step.id}.title`)
  return journey.eventTitle
    ? t('help.steps.registration.titleWithEvent', { event: journey.eventTitle })
    : t('help.steps.registration.title')
}

/**
 * El detalle es la mitad del valor del panel: cuando un paso está bloqueado
 * dice *por qué* lo está, que es exactamente el dato que faltaba en la guía
 * fija de tres pasos.
 */
function stepDetail(step, journey, t, locale) {
  if (step.id === 'account') {
    return t(step.state === DONE ? 'help.steps.account.done' : 'help.steps.account.todo')
  }

  if (step.id === 'membership') {
    if (step.state === DONE) {
      return journey.membershipExpiresAt
        ? t('help.steps.membership.done', {
            date: formatShortDate(journey.membershipExpiresAt, locale),
          })
        : t('help.steps.membership.doneNoDate')
    }
    if (step.state === BLOCKED) return t('help.steps.membership.blocked')
    return t('help.steps.membership.todo')
  }

  switch (step.state) {
    case DONE:
      return t('help.steps.registration.done')
    case PENDING:
      return t('help.steps.registration.pending')
    case CLOSED:
      return t('help.steps.registration.closed')
    case UNAVAILABLE:
      return t('help.steps.registration.unavailable')
    case BLOCKED:
      // Sin cuenta faltan los dos eslabones anteriores, no sólo el primero:
      // repetir "necesitás la cuenta del paso 1" en los pasos 2 y 3 se leía
      // como un error de la pantalla.
      return t(
        journey.eventStatus === 'guest'
          ? 'help.steps.registration.blockedAccount'
          : 'help.steps.registration.blockedMembership',
      )
    default:
      return t('help.steps.registration.todo')
  }
}

/**
 * Ayuda guiada de los trámites públicos: dónde estás, un mapa de tres pasos con
 * tu estado real, y **una sola** acción, la que te corresponde ahora.
 *
 * No decide reglas ni navega: `resolveAthleteJourney` compone el estado y
 * `HelpLayer` ejecuta la acción con las mismas funciones que usan los CTA de
 * cada pantalla.
 */
function HelpPanelBody({
  journey,
  view = null,
  atDestination = false,
  tourKind = null,
  resume = null,
  onClose,
  onNavigate,
  onRunNext,
  onLogin,
  onStartTour = null,
  onTickets = null,
}) {
  const { locale, t } = useI18n()
  const { FAQ_GROUPS } = useContent()
  const { assist, toggleAssist } = useAssist()
  const panelRef = usePaymentModal(onClose)
  const { next } = journey
  const doneCount = journey.steps.filter((step) => step.state === DONE).length

  // Ya estamos en la pantalla del próximo paso: navegar de nuevo no cambiaría
  // nada, así que la acción principal pasa a ser el recorrido guiado, que sí
  // hace algo acá. Si esta pantalla no tiene recorrido, se deja la navegación.
  const guideIsPrimary = atDestination && Boolean(onStartTour)

  // Un recorrido por pantalla, nombrado por lo que hace: tutorial de los campos
  // en las pantallas con formulario, orientación de la navegación en el resto.
  const isFieldCoach = tourKind === 'coach'
  const guideLabel = resume
    ? t('help.resume')
    : t(isFieldCoach ? 'help.guideMeFields' : 'help.guideMe')
  const guideHint = resume
    ? t('help.resumeHint', { step: resume.step + 1, total: resume.total })
    : t(isFieldCoach ? 'help.guideMeFieldsHint' : 'help.guideMeHint')

  // Sólo se anuncia la ubicación de las pantallas que sabemos nombrar; para el
  // resto es mejor no decir nada que decir una clave de traducción.
  const viewNameKey = view ? `help.views.${view}` : null
  const viewName = viewNameKey ? t(viewNameKey) : null
  const showLocation = Boolean(viewName) && viewName !== viewNameKey

  // Quien ya se registró y no logra volver a entrar era el caso sin salida: el
  // panel le ofrecía "Crear mi cuenta" y nada más.
  const showLoginDoor = next.actionKey === 'account' && Boolean(onLogin)

  // Una pregunta por tema: la respuesta rápida sin salir del trámite. El resto
  // vive en /faq, a un toque.
  const faqPreview = (FAQ_GROUPS ?? []).map((group) => group.items?.[0]).filter(Boolean)

  function runNextAction() {
    onClose()
    onRunNext?.()
  }

  function runTour() {
    onClose()
    onStartTour?.()
  }

  function goToLogin() {
    onClose()
    onLogin?.()
  }

  function goToTickets() {
    onClose()
    onTickets?.()
  }

  function goToContact() {
    onClose()
    onNavigate?.('contact')
  }

  function goToFaq() {
    onClose()
    onNavigate?.('faq')
  }

  return (
    <div ref={panelRef} className="help-panel__dialog">
        <header className="help-panel__head">
          <p className="help-panel__identity">
            <span className="help-panel__eyebrow">{t('help.assistantName')}</span>
          </p>
          <h2 className="help-panel__title" id="help-panel-title">
            {t(journey.complete ? 'help.titleComplete' : 'help.title')}
          </h2>
          {/* El avance de un vistazo: un tramo por paso, con el mismo color que
              su marcador. El conteo va escrito para no depender del color. */}
          <p className="help-panel__progress">
            <span className="help-panel__progress-track" aria-hidden>
              {journey.steps.map((step) => (
                <span key={step.id} className={`help-panel__progress-seg is-${step.state}`} />
              ))}
            </span>
            <span className="help-panel__progress-label">
              {t('help.progress', { done: doneCount, total: journey.steps.length })}
            </span>
          </p>
          {/* El lead sigue describiendo el diálogo, pero no ocupa un tercer
              renglón: el título ya dice de qué se trata. */}
          <p className="help-panel__lead" id="help-panel-lead">
            {t(journey.complete ? 'help.leadComplete' : 'help.lead')}
          </p>
          <button
            type="button"
            className="help-panel__close"
            aria-label={t('help.closeAria')}
            onClick={onClose}
          >
            <X size={16} aria-hidden />
          </button>
        </header>

        {/* El próximo paso abre el cuerpo: es lo primero que se ve sin scroll.
            Recorrido, atajos y preguntas quedan debajo como consulta. */}
        <div className="help-panel__body">
          <div className="help-panel__action">
            <p className="help-panel__action-eyebrow">
              {t(guideIsPrimary ? 'help.hereEyebrow' : 'help.nextEyebrow')}
            </p>
            <button
              type="button"
              className="help-panel__cta"
              onClick={guideIsPrimary ? runTour : runNextAction}
            >
              <span>{guideIsPrimary ? guideLabel : t(ACTION_LABEL_KEY[next.actionKey])}</span>
              <ArrowRight size={15} strokeWidth={2.25} aria-hidden />
            </button>
            {guideIsPrimary ? <p className="help-panel__action-hint">{guideHint}</p> : null}

            {showLoginDoor ? (
              <p className="help-panel__door">
                <span>{t('help.haveAccountLabel')}</span>
                <button type="button" className="help-panel__door-link" onClick={goToLogin}>
                  {t('help.haveAccountAction')}
                  <ArrowRight size={13} strokeWidth={2.25} aria-hidden />
                </button>
              </p>
            ) : null}

            {/* Los tres pasos son el trámite del atleta. Quien entra a mirar no
                necesita ninguno —la entrada de público no pide afiliación— y
                hasta acá el panel lo dejaba sin salida: en móvil se abre solo
                en la primera visita y es lo primero que ve. */}
            {onTickets ? (
              <p className="help-panel__door">
                <span>{t('help.spectatorLabel')}</span>
                <button type="button" className="help-panel__door-link" onClick={goToTickets}>
                  {t('help.spectatorAction')}
                  <ArrowRight size={13} strokeWidth={2.25} aria-hidden />
                </button>
              </p>
            ) : null}
          </div>

          <section className="help-panel__section" aria-labelledby="help-panel-journey">
            <h3 className="help-panel__section-title" id="help-panel-journey">
              {t('help.journeyTitle')}
            </h3>
            <ol className="help-panel__steps" aria-label={t('help.stepsAria')}>
              {journey.steps.map((step) => (
                <li key={step.id} className={`help-panel__step is-${step.state}`}>
                  <span className="help-panel__marker" aria-hidden>
                    {step.state === DONE ? <Check size={13} strokeWidth={3} /> : step.index}
                  </span>
                  <div className="help-panel__step-copy">
                    <p className="help-panel__step-head">
                      <span className="help-panel__step-title">{stepTitle(step, journey, t)}</span>
                      <span className="help-panel__step-state">
                        {/* Candado: "todavía no" se ve antes de leerlo. */}
                        {step.state === BLOCKED ? (
                          <Lock size={11} strokeWidth={2.5} aria-hidden />
                        ) : null}
                        {t(STATE_LABEL_KEY[step.state])}
                      </span>
                    </p>
                    {stepShowsDetail(step.state) ? (
                      <p className="help-panel__step-detail">
                        {stepDetail(step, journey, t, locale)}
                      </p>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          </section>

          {/* Con el trámite completo, lo que falta saber es el día del torneo:
              dónde está el QR y qué hacer si la puerta no lo lee. */}
          {journey.complete ? (
            <section className="help-panel__section" aria-labelledby="help-panel-event-day">
              <h3 className="help-panel__section-title" id="help-panel-event-day">
                {t('help.eventDay.title')}
              </h3>
              <ul className="help-panel__tips">
                {['open', 'early', 'brightness', 'document'].map((key) => (
                  <li key={key}>{t(`help.eventDay.${key}`)}</li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="help-panel__section" aria-labelledby="help-panel-shortcuts">
            <h3 className="help-panel__section-title" id="help-panel-shortcuts">
              {t('help.shortcutsTitle')}
            </h3>
            <div className="help-panel__links">
              {onStartTour && !guideIsPrimary ? (
                <button type="button" className="help-panel__link" onClick={runTour}>
                  <Compass size={16} aria-hidden />
                  <span className="help-panel__link-copy">
                    <span className="help-panel__link-label">{guideLabel}</span>
                    <span className="help-panel__link-hint">{guideHint}</span>
                  </span>
                  <ArrowRight size={14} className="help-panel__link-arrow" aria-hidden />
                </button>
              ) : null}

              <button type="button" className="help-panel__link" onClick={goToContact}>
                <MessageCircle size={16} aria-hidden />
                <span className="help-panel__link-copy">
                  <span className="help-panel__link-label">{t('help.contact')}</span>
                </span>
                <ArrowRight size={14} className="help-panel__link-arrow" aria-hidden />
              </button>
            </div>
          </section>

          {faqPreview.length > 0 ? (
            <section className="help-panel__section" aria-labelledby="help-panel-faq">
              <h3 className="help-panel__section-title" id="help-panel-faq">
                {t('help.faqTitle')}
              </h3>
              <div className="help-panel__faq">
                {faqPreview.map((item) => (
                  <details key={item.q} className="help-panel__faq-item">
                    <summary>
                      <span>{item.q}</span>
                      <ChevronDown size={15} className="help-panel__faq-chevron" aria-hidden />
                    </summary>
                    <p>{item.a}</p>
                  </details>
                ))}
              </div>
              <button type="button" className="help-panel__door-link" onClick={goToFaq}>
                {t('help.faqAll')}
                <ArrowRight size={13} strokeWidth={2.25} aria-hidden />
              </button>
            </section>
          ) : null}
        </div>

        {/* Ubicación e interruptor quedan fijos abajo, sin scroll: el modo
            simple es la palanca más importante para el público de esta ayuda
            y tiene que estar a la vista aunque el cuerpo sea largo. */}
        <footer className="help-panel__settings">
          <MotionPreferenceChoice className="help-panel__motion" />
          <div className="help-panel__bar">
            {showLocation ? (
              <p className="help-panel__location">
                <MapPin size={14} strokeWidth={2} aria-hidden />
                <span>
                  {t('help.locationLabel')} <strong>{viewName}</strong>
                </span>
              </p>
            ) : null}
            <button
              type="button"
              className="help-panel__assist"
              role="switch"
              aria-checked={assist}
              aria-describedby="help-panel-assist-hint"
              onClick={toggleAssist}
            >
              <Type size={14} strokeWidth={2} aria-hidden />
              <span className="help-panel__assist-label">{t('help.assist.title')}</span>
              <span className={`help-panel__switch${assist ? ' is-on' : ''}`} aria-hidden>
                <span className="help-panel__switch-knob" />
              </span>
            </button>
          </div>
          <p className="help-panel__assist-hint" id="help-panel-assist-hint">
            {t(assist ? 'help.assist.activeHint' : 'help.assist.hint')}
          </p>
        </footer>
    </div>
  )
}

/**
 * El velo y la hoja son hijos directos de `AnimatePresence`: al cerrar, cada
 * uno sale por donde entró (el velo se disuelve, la hoja desaparece en
 * el lugar) en vez de desaparecer de un corte.
 */
export function HelpPanelPresence({ open, onClose, ...panelProps }) {
  const { reducedMotion } = useMotionConfig()
  const scrimVariants = resolveOverlayVariants(overlayScrimTransition, reducedMotion)
  const panelVariants = resolveOverlayVariants(overlayPanelTransition, reducedMotion)

  return (
    <AnimatePresence>
      {open ? (
        <m.div
          key="help-scrim"
          className="help-panel__scrim"
          role="presentation"
          variants={scrimVariants}
          initial={reducedMotion ? false : 'hidden'}
          animate="visible"
          exit="exit"
          onMouseDown={onClose}
        />
      ) : null}
      {open ? (
        <m.section
          key="help-panel"
          className="help-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="help-panel-title"
          aria-describedby="help-panel-lead"
          variants={panelVariants}
          initial={reducedMotion ? false : 'hidden'}
          animate="visible"
          exit="exit"
          onMouseDown={(event_) => event_.stopPropagation()}
        >
          <HelpPanelBody onClose={onClose} {...panelProps} />
        </m.section>
      ) : null}
    </AnimatePresence>
  )
}

export default function HelpPanel(props) {
  return <HelpPanelPresence open {...props} />
}
