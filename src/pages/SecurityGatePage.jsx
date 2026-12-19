import '../styles/pages/design-phase2.css'
import '../styles/pages/auth.css'
import { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail, ShieldCheck } from 'lucide-react'
import authVisualPhoto from '../assets/DSC00286-display.jpg'
import authVisualPhotoAvif from '../assets/DSC00286-display.avif'
import authVisualPhotoAvif480 from '../assets/DSC00286-display-480.avif'
import authVisualPhotoAvif800 from '../assets/DSC00286-display-800.avif'
import authVisualPhotoWebp from '../assets/DSC00286-display.webp'
import authVisualPhotoWebp480 from '../assets/DSC00286-display-480.webp'
import authVisualPhotoWebp800 from '../assets/DSC00286-display-800.webp'
import { env } from '../config/env.js'
import BrandLogo from '../components/ui/BrandLogo.jsx'
import LanguageToggle from '../components/ui/LanguageToggle.jsx'
import ResponsivePhoto from '../components/ui/ResponsivePhoto.jsx'
import SegmentedSwitch from '../components/ui/SegmentedSwitch.jsx'
import ThemeToggle from '../components/ui/ThemeToggle.jsx'
import MotionContentSwap from '../motion/MotionContentSwap.tsx'
import { useI18n } from '../i18n/I18nProvider.jsx'
import { UPCOMING_EVENTS } from '../lib/events.js'
import { formatManualScanInput } from '../lib/doorSpokenCode.js'
import { canCheckIn, canSetTicketAccessWindow, canViewScanReport, getRoleLabel } from '../lib/roles.js'
import { canAccessSecurityEvent } from '../lib/permissions.js'
import {
  buildSecurityGatePath,
  clearDoorSaleIntentFromUrl,
  parseSecurityGateLink,
  wantsDoorSale,
} from '../lib/securityGateRoute.js'
import { normalizeGateCode } from '../lib/ticketGateCode.js'
import { classifyCheckinFailure, isRetryableCheckinFailure } from '../services/checkinFailure.js'
import { runDoorAttempts } from '../services/doorRetry.js'
import { securityStationAccessError } from '../services/securityStation.js'
import { sessionStationZone } from '../lib/stationZone.js'

// Con el ConfigProvider de antd, igual que la ruta /checkin de App.jsx: sin él
// la tabla de la lista toma el tema claro por defecto aunque la puerta esté
// en oscuro (filas blancas con la tinta clara del tema, ilegibles).
const CheckInAppPage = lazy(async () => {
  const [{ default: Page }, { AppConfigProvider }] = await Promise.all([
    import('./CheckInAppPage.jsx'),
    import('../providers/AppConfigProvider.jsx'),
  ])
  return {
    default: (props) => (
      <AppConfigProvider>
        <Page {...props} />
      </AppConfigProvider>
    ),
  }
})
// Diferido como la app de check-in: el login de la puerta no baja la hoja del
// panel (admin.css) hasta que hay una sesión de puesto.
const SecurityStationPage = lazy(() => import('./SecurityStationPage.jsx'))

function gateLoginMessage(error, fallback) {
  // Preview de Vercel: la puerta solo abre en el sitio oficial.
  if (error?.body?.code === 'door_login_production_only') return 'securityGate.productionOnly'
  if (securityStationAccessError(error) === 'closed') return 'securityGate.station.closed'
  if (error?.body?.code === 'security_role_unavailable') return 'securityGate.accessUnavailable'
  if (error?.status === 429) return 'securityGate.tooManyAttempts'
  if (isRetryableCheckinFailure(error)) return 'securityGate.connectionError'
  return fallback
}

/**
 * Un corte de red o un 5xx en el login se reintenta una vez sola antes de
 * mostrar el error (12/12: un pico en la base dejaba a la puerta afuera). Un
 * 429 no: reintentar sólo agrava el límite.
 */
async function loginWithOneRetry(login, values, delayMs = 900) {
  try {
    return await login(values)
  } catch (error) {
    const kind = classifyCheckinFailure(error)
    if (kind !== 'network' && kind !== 'server') throw error
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    return login(values)
  }
}

function resolveGateEvent(adminEvents, eventSlug) {
  const fromAdmin = adminEvents?.find((item) => item.slug === eventSlug)
  if (fromAdmin) return fromAdmin
  return UPCOMING_EVENTS.find((item) => item.slug === eventSlug) ?? null
}

/**
 * Tipos de entrada para vender en la puerta. Solo de datos reales: el panel
 * (si la cuenta lo lee) o el catálogo público, que el puesto sí recibe y trae
 * el precio de puerta. Nunca del contenido estático: sus ids no existen en la
 * base y la venta fallaría.
 */
function resolveDoorSaleTicketTypes(adminEvents, catalogEvents, eventSlug) {
  const withTypes = (events) =>
    events?.find((item) => item.slug === eventSlug && (item.ticketTypes?.length ?? 0) > 0)
  return (withTypes(adminEvents) ?? withTypes(catalogEvents))?.ticketTypes ?? []
}

/**
 * Lee la credencial de la URL y la limpia de la barra, para que no quede en
 * el historial. El código corto llega en el fragmento (#c=, nunca sale del
 * navegador); ?c= y ?acceso= (HMAC viejo) siguen valiendo para mails viejos.
 */
function readGateCredential() {
  if (typeof window === 'undefined') return { token: '', code: '' }
  const params = new URLSearchParams(window.location.search)
  const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  return {
    token: params.get('acceso') ?? '',
    code: fragment.get('c') ?? params.get('c') ?? '',
  }
}

function stripGateCredentialFromUrl() {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  let changed = false
  for (const key of ['acceso', 'c']) {
    if (!url.searchParams.has(key)) continue
    url.searchParams.delete(key)
    changed = true
  }
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ''))
  if (fragment.has('c')) {
    fragment.delete('c')
    const rest = fragment.toString()
    url.hash = rest ? `#${rest}` : ''
    changed = true
  }
  if (!changed) return
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
}

/**
 * SecurityGatePage — puerta de entrada dedicada por evento (/evento/:eventoSlug/seguridad).
 *
 * Login liviano scopeado a un evento puntual. La autorización depende del
 * permiso de check-in y, cuando la cuenta tiene evento asignado, de su slug.
 */
export default function SecurityGatePage({
  adminEvents,
  /** Catálogo público: de ahí salen las entradas a vender en el puesto. */
  catalogEvents = [],
  athletes,
  canEnableTickets = false,
  canForceCheckIn = false,
  eventSlug,
  onApproveTicketOrder,
  onCheckInRegistration,
  onCheckInTicket,
  onExit,
  onLogin,
  onLoginWithToken,
  onReauthenticate,
  onRedeemTicketAddon,
  onRefreshRegistrations,
  onRefreshTickets,
  onRejectTicketOrder,
  registrations,
  session,
  sessionPending = false,
  tickets,
  /** Venta en puerta: sin `onSellAtDoor` la cuenta no vende. */
  onSellAtDoor = null,
  onDiscardDoorSale = null,
  getDoorSaleDraft = null,
  onGrantDoorCourtesy = null,
}) {
  const { t } = useI18n()
  const event = resolveGateEvent(adminEvents, eventSlug)
  const doorSaleTicketTypes = resolveDoorSaleTicketTypes(adminEvents, catalogEvents, eventSlug)
  // Link del grupo de seguridad (`?venta=1`): se lee al montar, así sobrevive
  // al login, y se borra de la URL recién cuando la hoja se abre. Se apaga
  // también acá: el puesto desmonta el botón mientras confirma un escaneo y,
  // al volver a montarlo, la hoja no tiene que abrirse sola otra vez.
  const [openDoorSale, setOpenDoorSale] = useState(wantsDoorSale)
  const onDoorSaleAutoOpen = useCallback(() => {
    setOpenDoorSale(false)
    clearDoorSaleIntentFromUrl()
  }, [])
  const doorSaleProps = {
    onSellAtDoor,
    onDiscardDoorSale,
    getDoorSaleDraft,
    openDoorSale,
    onDoorSaleAutoOpen,
    onGrantDoorCourtesy,
  }
  const isAuthorized = canAccessSecurityEvent(session, eventSlug)
  // Sólo cuando ESTE link acepta su clave de atleta: el servidor manda el slug
  // únicamente con la casilla probada y para la puerta de ese evento. Sin eso
  // (casilla sin probar, otro evento) la clave de atleta no abre la puerta, y
  // decirle «entrá con la de tu cuenta de PLU» la mandaría a repetir el error.
  const athleteBridge =
    session?.role === 'athlete_plu' &&
    Boolean(session.email) &&
    session.staffDoorEventSlug === eventSlug

  // Credencial de acceso: si la URL trae ?acceso=<token>, intentamos entrar
  // sin contraseña. 'idle' | 'loading' | 'error'.
  const [credential, setCredential] = useState(readGateCredential)
  const hasInvite = Boolean(credential.token || credential.code)
  const [tokenPhase, setTokenPhase] = useState(hasInvite ? 'loading' : 'idle')
  const [switchConfirmed, setSwitchConfirmed] = useState(false)
  // Código del link que no pudo entrar por red, cupo o servidor: queda en el
  // campo. La URL ya no lo tiene (se borra al leerlo), así que sin esto había
  // que tipearlo de nuevo desde el mail (auditoría 10/12).
  const [retryCode, setRetryCode] = useState('')
  const attemptedRef = useRef(false)
  const chooseAccount = hasInvite && Boolean(session) && !switchConfirmed
  // Con mala señal en la sede, la sesión o el código pueden no contestar
  // nunca: a los SLOW_GATE_LOADING_MS la rueda deja paso a «Reintentar» y a
  // entrar con el código de puerta. Si la sesión llega después, el puesto se
  // abre solo igual (12/12: "en seguridad no carga nada").
  const loading = sessionPending || tokenPhase === 'loading'
  const [slowLoading, setSlowLoading] = useState(false)
  const [skipWait, setSkipWait] = useState(false)
  useEffect(() => {
    if (!loading) {
      setSlowLoading(false)
      return undefined
    }
    const timer = setTimeout(() => setSlowLoading(true), SLOW_GATE_LOADING_MS)
    return () => clearTimeout(timer)
  }, [loading])
  const inviteFailed = tokenPhase.startsWith('securityGate.')

  function keepCurrentSession() {
    setCredential({ token: '', code: '' })
    setTokenPhase('idle')
  }

  useEffect(() => {
    if (credential.token || credential.code) stripGateCredentialFromUrl()
  }, [credential])

  useEffect(() => {
    if (sessionPending || chooseAccount || attemptedRef.current) return
    if (!hasInvite || !onLoginWithToken) {
      setTokenPhase('idle')
      return
    }
    attemptedRef.current = true
    const login = () =>
      credential.code
        ? onLoginWithToken({ code: credential.code, eventSlug })
        : onLoginWithToken({ token: credential.token, eventSlug })
    runDoorAttempts(login)
      .then(() => setTokenPhase('idle'))
      .catch((error) => {
        if (credential.code && isRetryableCheckinFailure(error)) {
          setRetryCode(normalizeGateCode(credential.code) ?? '')
        }
        setTokenPhase(gateLoginMessage(error, 'securityGate.tokenError'))
      })
      .finally(() => setCredential({ token: '', code: '' }))
  }, [chooseAccount, credential, eventSlug, hasInvite, onLoginWithToken, sessionPending])

  if (chooseAccount && !sessionPending) {
    return (
      <main className="page auth-layout auth-layout--solo auth-layout--security-gate">
        <section className="auth-layout__content">
          <div className="auth-immersive-page">
            <div className="auth-immersive-glass auth-immersive-glass--confirm security-gate__account-choice">
              <span className="security-gate-loading__icon" aria-hidden>
                <ShieldCheck size={24} />
              </span>
              <h1 className="auth-immersive-glass__title">{t('securityGate.switchAccountTitle')}</h1>
              <p className="auth-immersive-glass__lead">{t('securityGate.switchAccountLead')}</p>
              <button type="button" className="btn btn--primary" onClick={() => setSwitchConfirmed(true)}>
                {t('securityGate.useInvitation')}
              </button>
              <button type="button" className="btn btn--ghost" onClick={keepCurrentSession}>
                {t('securityGate.keepSession')}
              </button>
            </div>
          </div>
        </section>
      </main>
    )
  }

  if (isAuthorized && !sessionPending && !hasInvite && !inviteFailed) {
    const kiosk = new URLSearchParams(window.location.search).get('puesto') === 'molinete'
    if (session?.role === 'seguridad_plu_arg' && session.id !== 'demo-security') {
      return (
        <SecurityStationPage
          key={`${eventSlug}:${session.id}`}
          eventSlug={eventSlug}
          zoneName={session.securityZone?.name}
          accountId={session.id}
          sessionZone={sessionStationZone(session)}
          kiosk={kiosk}
          onExit={onExit}
          onReauthenticate={onReauthenticate}
          eventTitle={event?.title ?? ''}
          ticketTypes={doorSaleTicketTypes}
          {...doorSaleProps}
        />
      )
    }
    return (
      <CheckInAppPage
        key={eventSlug}
        kiosk={kiosk}
        accountId={session?.id ?? null}
        athletes={athletes}
        canCheckIn={canCheckIn(session)}
        canEnableTickets={canEnableTickets}
        canForceCheckIn={canForceCheckIn}
        canEnableToday={canSetTicketAccessWindow(session)}
        canViewMetrics={canViewScanReport(session)}
        eventDays={event?.eventDays ?? []}
        eventSlug={eventSlug}
        eventTitle={event?.title}
        onApproveTicketOrder={onApproveTicketOrder}
        onCheckInRegistration={onCheckInRegistration}
        onCheckInTicket={onCheckInTicket}
        onExit={onExit}
        onReauthenticate={onReauthenticate}
        onRedeemTicketAddon={onRedeemTicketAddon}
        onRefreshRegistrations={onRefreshRegistrations}
        onRefreshTickets={onRefreshTickets}
        onRejectTicketOrder={onRejectTicketOrder}
        registrations={registrations}
        roleLabel={session?.securityTitles?.[eventSlug] ?? getRoleLabel(session)}
        securityZone={session?.securityZone ?? null}
        ticketTypes={event?.ticketTypes ?? []}
        tickets={tickets}
        {...doorSaleProps}
      />
    )
  }

  if (loading && !skipWait) {
    return (
      <main className="page auth-layout auth-layout--solo auth-layout--security-gate">
        <section className="auth-layout__content">
          <div className="auth-immersive-page">
            <div
              className="auth-immersive-glass auth-immersive-glass--confirm security-gate__loading"
              aria-live="polite"
            >
              <span className="security-gate-loading__icon" aria-hidden>
                <ShieldCheck size={24} />
              </span>
              <h1 className="auth-immersive-glass__title">
                {slowLoading
                  ? t('securityGate.slowLoadingTitle')
                  : t('securityGate.tokenLoadingTitle')}
              </h1>
              <p className="auth-immersive-glass__lead">
                {slowLoading
                  ? t('securityGate.slowLoadingLead')
                  : event
                    ? t('securityGate.tokenLoadingLeadWithEvent', { event: event.title })
                    : t('securityGate.tokenLoadingLead')}
              </p>
              {slowLoading ? (
                <>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => window.location.reload()}
                  >
                    {t('securityGate.slowLoadingRetry')}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => setSkipWait(true)}
                  >
                    {t('securityGate.slowLoadingUseCode')}
                  </button>
                </>
              ) : (
                <span
                  className="plu-spinner plu-spinner--lg security-gate-loading__spinner"
                  aria-hidden
                />
              )}
            </div>
          </div>
        </section>
      </main>
    )
  }

  return (
    <SecurityGateLogin
      event={event}
      eventSlug={eventSlug}
      // La persona de puerta que llega desde «Panel» de su cuenta de atleta no
      // es «otra cuenta sin acceso»: es ella, que todavía no entró a la puerta.
      // Va directo a la cuenta, con su mail puesto.
      hadSession={Boolean(session) && !athleteBridge}
      athleteEmail={athleteBridge ? session.email : ''}
      onLogin={async (values) => {
        await loginWithOneRetry(onLogin, values)
        setTokenPhase('idle')
      }}
      onLoginWithToken={onLoginWithToken && (async (values) => {
        await onLoginWithToken(values)
        setTokenPhase('idle')
      })}
      onKeepSession={isAuthorized && inviteFailed ? keepCurrentSession : null}
      initialDoorCode={retryCode}
      tokenError={inviteFailed ? t(tokenPhase) : ''}
      t={t}
    />
  )
}

// Lo que puede tardar abrir la sesión con buena señal, con margen: pasado
// esto, quien está en la puerta tiene que poder hacer algo.
const SLOW_GATE_LOADING_MS = 8000

function SecurityGateLogin({
  event,
  eventSlug,
  hadSession,
  athleteEmail = '',
  onLogin,
  onLoginWithToken,
  onKeepSession,
  initialDoorCode = '',
  tokenError = '',
  t,
}) {
  // El personal de puerta recibe un código: es lo primero que se ofrece.
  const [entryMode, setEntryMode] = useState(athleteEmail ? 'account' : 'code') // 'code' | 'account'
  const [swapDirection, setSwapDirection] = useState(1)
  const [hasSwapped, setHasSwapped] = useState(false)
  const [email, setEmail] = useState(athleteEmail)
  const [password, setPassword] = useState('')
  const [doorCode, setDoorCode] = useState(initialDoorCode)
  const [showPassword, setShowPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  // Cuenta de puerta de OTRO evento: la puerta a la que corresponde.
  const [otherDoorSlug, setOtherDoorSlug] = useState('')
  // Clave rechazada: casi siempre es alguien del equipo de puerta probando
  // una contraseña (13/12: ~150 intentos fallidos en dos días). Se le ofrece
  // el código que le llegó por mail.
  const [suggestDoorCode, setSuggestDoorCode] = useState(false)
  // El código entra solo al completarse. Se recuerda el último que se mandó
  // así, para no reintentar en bucle un código que el servidor rechazó; al
  // borrar un carácter se olvida y el mismo código se puede volver a mandar.
  const autoSentCodeRef = useRef('')
  const submittingRef = useRef(false)

  const eventTitle = event?.title ?? null
  const eventMeta = [event?.venue, event?.location, event?.date].filter(Boolean).join(' · ')

  function switchEntryMode(nextMode) {
    if (nextMode === entryMode) return
    setSwapDirection(nextMode === 'account' ? 1 : -1)
    setHasSwapped(true)
    setSubmitError('')
    setOtherDoorSlug('')
    setSuggestDoorCode(false)
    setEntryMode(nextMode)
  }

  async function handleSubmit(formEvent) {
    formEvent.preventDefault()
    if (isSubmitting) return
    setSubmitError('')
    setOtherDoorSlug('')
    setSuggestDoorCode(false)

    if (entryMode === 'code') {
      await submitDoorCode(doorCode)
      return
    }

    const normalizedEmail = email.trim().toLowerCase()
    if (!normalizedEmail) {
      setSubmitError(t('login.errorEmailRequired'))
      return
    }
    if (!password) {
      setSubmitError(t('login.errorPasswordRequired'))
      return
    }

    setIsSubmitting(true)
    try {
      await onLogin({ email: normalizedEmail, password, eventSlug })
    } catch (error) {
      const target = error?.body?.code === 'event_scope_mismatch' ? error.body.eventSlug : ''
      if (target && target !== eventSlug) {
        setOtherDoorSlug(target)
        setSubmitError(t('securityGate.errorOtherDoor'))
        return
      }
      if (['temp_password_expired', 'security_access_expired'].includes(error?.body?.code)) {
        setSubmitError(t('securityGate.errorExpired'))
        return
      }
      const messageKey = gateLoginMessage(error, 'securityGate.errorInvalid')
      setSubmitError(t(messageKey))
      setSuggestDoorCode(messageKey === 'securityGate.errorInvalid')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function submitDoorCode(raw) {
    const normalized = normalizeGateCode(raw)
    if (!normalized || !onLoginWithToken) {
      setSubmitError(t('securityGate.tokenError'))
      return
    }
    if (submittingRef.current) return
    submittingRef.current = true
    setDoorCode(normalized)
    setSubmitError('')
    setIsSubmitting(true)
    try {
      await runDoorAttempts(() => onLoginWithToken({ code: normalized, eventSlug }))
    } catch (error) {
      setSubmitError(t(gateLoginMessage(error, 'securityGate.tokenError')))
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  function autoSubmitDoorCode(code) {
    if (autoSentCodeRef.current === code) return
    autoSentCodeRef.current = code
    void submitDoorCode(code)
  }

  function handleDoorCodeChange(value) {
    const link = parseSecurityGateLink(value, normalizeGateCode)
    if (link) {
      if (link.eventSlug && link.eventSlug !== eventSlug) {
        // Enlace de otra puerta: se abre esa. La ruta se arma acá; nunca se
        // navega a la URL pegada tal cual.
        window.location.assign(`${buildSecurityGatePath(link.eventSlug)}#c=${encodeURIComponent(link.code)}`)
        return
      }
      setDoorCode(link.code)
      autoSubmitDoorCode(link.code)
      return
    }
    const next = formatManualScanInput(value, doorCode)
    setDoorCode(next)
    const complete = normalizeGateCode(next)
    if (complete) {
      autoSubmitDoorCode(complete)
    } else {
      autoSentCodeRef.current = ''
      if (submitError) setSubmitError('')
    }
  }

  const codeInvalid = entryMode === 'code' && Boolean(submitError || tokenError)
  const codeFilled = Math.min(6, doorCode.replace(/[^A-Za-z0-9]/g, '').length)

  const modeOptions = useMemo(
    () => [
      ['code', t('securityGate.modeCode'), t('securityGate.modeCodeShort')],
      ['account', t('securityGate.modeAccount'), t('securityGate.modeAccountShort')],
    ],
    [t],
  )

  return (
    <main className="page auth-layout auth-layout--login auth-layout--security-gate">
      <aside className="auth-layout__visual" aria-hidden="true">
        <ResponsivePhoto
          className="auth-layout__visual-photo"
          avif={{
            480: authVisualPhotoAvif480,
            800: authVisualPhotoAvif800,
            1153: authVisualPhotoAvif,
          }}
          webp={{
            480: authVisualPhotoWebp480,
            800: authVisualPhotoWebp800,
            1153: authVisualPhotoWebp,
          }}
          src={authVisualPhoto}
          alt=""
          width={800}
          height={1200}
          sizes="(min-width: 600px) 45vw, 100vw"
          loading="eager"
          fetchPriority="high"
        />
        <div className="auth-layout__visual-scrim" />
        <div className="auth-layout__visual-content">
          <BrandLogo variant="letterhead" height={34} imgClassName="auth-layout__emblem" />
          <div className="auth-layout__editorial">
            <p className="auth-layout__kicker">
              {t('securityGate.areaLabel')} · {t('securityGate.eyebrow')}
            </p>
            <h2 className="auth-layout__slogan">
              {eventTitle ?? t('securityGate.title')}{' '}
              <span className="auth-layout__slogan-line">{t('securityGate.visualAccent')}</span>
            </h2>
            <p className="auth-layout__lead">{t('securityGate.subtitle')}</p>
          </div>
          <p className="auth-layout__meta">{eventMeta || t('securityGate.visualMetaFallback')}</p>
        </div>
      </aside>

      <section className="auth-layout__content">
        <div className="security-gate__topbar">
          <div className="security-gate__topbar-brand">
            <BrandLogo variant="argentina" height={28} />
          </div>
          <div className="security-gate__topbar-controls">
            <LanguageToggle compact />
            <ThemeToggle compact />
          </div>
        </div>

        <div className="auth-immersive-page">
          <div className="auth-immersive-glass" aria-labelledby="security-gate-heading">
            <header className="auth-immersive-glass__header">
              <div className="auth-immersive-glass__copy">
                <span className="auth-immersive-glass__eyebrow">
                  {eventTitle ?? t('securityGate.areaLabel')}
                </span>
                <h1 id="security-gate-heading" className="auth-immersive-glass__title">
                  {t('securityGate.formTitle')}
                </h1>
                <p className="auth-immersive-glass__lead">{t('securityGate.formLead')}</p>
              </div>
            </header>

            <SegmentedSwitch
              active={entryMode}
              ariaLabel={t('securityGate.modeSwitchAria')}
              className="security-gate__switch"
              onChange={switchEntryMode}
              options={modeOptions}
            />

            <div className={`auth-mode-swap${hasSwapped ? ' is-swapped' : ''}`}>
              <MotionContentSwap
                className="auth-mode-swap__panel"
                direction={swapDirection}
                mode="sync"
                swapKey={entryMode}
              >
                <form className="login-form security-gate__form" onSubmit={handleSubmit} noValidate>
                  {entryMode === 'account' ? (
                    <>
                      <label className="login-field">
                        <span className="login-field__label">{t('login.email')}</span>
                        <span className="login-field__control">
                          <Mail size={16} className="login-field__icon" aria-hidden />
                          <input
                            type="email"
                            inputMode="email"
                            name="email"
                            value={email}
                            onChange={(formEvent) => setEmail(formEvent.target.value)}
                            placeholder={t('login.emailPlaceholder')}
                            autoComplete="email"
                            autoCapitalize="none"
                            autoCorrect="off"
                            spellCheck={false}
                            autoFocus={!athleteEmail}
                            required
                          />
                        </span>
                      </label>

                      <label className="login-field">
                        <span className="login-field__label">{t('login.password')}</span>
                        <span className="login-field__control">
                          <Lock size={16} className="login-field__icon" aria-hidden />
                          <input
                            type={showPassword ? 'text' : 'password'}
                            name="password"
                            value={password}
                            onChange={(formEvent) => setPassword(formEvent.target.value)}
                            placeholder="••••••••"
                            autoComplete="current-password"
                            // Con el mail ya puesto, lo único que falta es la clave.
                            autoFocus={Boolean(athleteEmail)}
                            required
                          />
                          <button
                            type="button"
                            className="login-field__toggle"
                            onClick={() => setShowPassword((visible) => !visible)}
                            aria-label={
                              showPassword ? t('login.hidePassword') : t('login.showPassword')
                            }
                          >
                            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </span>
                      </label>
                    </>
                  ) : (
                    <label
                      className={`login-field security-gate__code-field${codeInvalid ? ' is-invalid' : ''}`}
                    >
                      <span id="security-gate-code-label" className="login-field__label">
                        {t('securityGate.doorCodeLabel')}
                      </span>
                      <span className="login-field__control">
                        <input
                          type="text"
                          name="doorCode"
                          className="security-gate__code-input"
                          value={doorCode}
                          onChange={(formEvent) => handleDoorCodeChange(formEvent.target.value)}
                          placeholder="AB2-K4M"
                          autoComplete="off"
                          autoCapitalize="characters"
                          autoFocus
                          spellCheck={false}
                          inputMode="text"
                          readOnly={isSubmitting}
                          aria-busy={isSubmitting}
                          aria-invalid={codeInvalid || undefined}
                          aria-labelledby="security-gate-code-label"
                          aria-describedby="security-gate-code-hint"
                          required
                        />
                      </span>
                      {/* Seis tramos = seis caracteres: dice cuánto falta sin leer el texto de ayuda. */}
                      <span className="security-gate__code-progress" aria-hidden>
                        {Array.from({ length: 6 }, (_, index) => (
                          <i key={index} className={index < codeFilled ? 'is-filled' : undefined} />
                        ))}
                      </span>
                      <small id="security-gate-code-hint" className="login-form__hint">
                        {t('securityGate.doorCodeHint')}
                      </small>
                    </label>
                  )}

                  {/* Con otra sesión abierta se avisa sin tono de error: todavía
                      no intentó nada. */}
                  {hadSession && !submitError && !tokenError && (
                    <p className="login-form__hint security-gate__session-note">
                      {t('securityGate.errorEventMismatch')}
                    </p>
                  )}
                  {athleteEmail && entryMode === 'account' && !submitError && !tokenError && (
                    <p className="login-form__hint security-gate__session-note">
                      {t('securityGate.athleteAccountHint')}
                    </p>
                  )}
                  {(submitError || tokenError) && (
                    <p className="form-submit-error" role="alert">
                      <AlertCircle size={14} className="error-icon" />
                      <span>
                        {submitError || tokenError}
                        {submitError && otherDoorSlug ? (
                          <>
                            {' '}
                            <a href={buildSecurityGatePath(otherDoorSlug)}>{t('login.goToDoor')}</a>
                          </>
                        ) : null}
                      </span>
                    </p>
                  )}
                  {entryMode === 'account' && submitError && suggestDoorCode ? (
                    <p className="login-form__hint">
                      <span>{t('securityGate.tryDoorCodeHint')}</span>{' '}
                      <button
                        type="button"
                        className="login-field__forgot"
                        onClick={() => switchEntryMode('code')}
                      >
                        {t('securityGate.tryDoorCodeAction')}
                      </button>
                    </p>
                  ) : null}

                  <button type="submit" className="login-submit" disabled={isSubmitting}>
                    <span className="login-submit__label">
                      {isSubmitting ? t('login.submitting') : t('securityGate.submit')}
                    </span>
                    <span className="login-submit__mark" aria-hidden>
                      {isSubmitting ? <span className="plu-spinner" /> : <ArrowRight size={16} />}
                    </span>
                  </button>
                  {onKeepSession && (
                    <button type="button" className="btn btn--ghost" onClick={onKeepSession}>
                      {t('securityGate.keepSession')}
                    </button>
                  )}

                  {env.demoMode && (
                    <p className="login-form__hint">{t('securityGate.demoHint')}</p>
                  )}
                </form>
              </MotionContentSwap>
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}
