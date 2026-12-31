import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  AlertCircle,
  KeyRound,
  Mail,
  Lock,
  UserPlus,
} from 'lucide-react'
import '../styles/pages/design-phase2.css'
import '../styles/pages/auth.css'
import authVisualPhoto from '../assets/DSC00286-display.jpg'
import authVisualPhotoAvif from '../assets/DSC00286-display.avif'
import authVisualPhotoAvif480 from '../assets/DSC00286-display-480.avif'
import authVisualPhotoAvif800 from '../assets/DSC00286-display-800.avif'
import authVisualPhotoWebp from '../assets/DSC00286-display.webp'
import authVisualPhotoWebp480 from '../assets/DSC00286-display-480.webp'
import authVisualPhotoWebp800 from '../assets/DSC00286-display-800.webp'
import { useI18n } from '../i18n/I18nProvider.jsx'
import ResponsivePhoto from '../components/ui/ResponsivePhoto.jsx'
import MotionContentSwap from '../motion/MotionContentSwap.tsx'
import { pushAdminEventRoute } from '../lib/adminEventRoute.js'
import { buildSecurityGatePath } from '../lib/securityGateRoute.js'
import { clearPasswordResetToken, readPasswordResetToken } from '../lib/passwordResetRoute.js'
import { usePluOAuth } from '../providers/oauthContext.js'
import {
  forgotAthletePassword,
  requestAthleteLoginCode,
  resetAthletePassword,
} from '../services/athleteApi.js'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const LOGIN_CODE_LENGTH = 6

/** Sólo dígitos y a lo sumo seis: acepta pegar «204 718» o «204-718». */
function sanitizeLoginCode(value) {
  return String(value ?? '')
    .replace(/\D/g, '')
    .slice(0, LOGIN_CODE_LENGTH)
}

function normalizeEmail(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
}

/** Nombre de la animación que delata el autocompletado de Chrome. */
const AUTOFILL_ANIMATION = 'login-autofill'

/**
 * Chrome puede pintar el mail y la contraseña sin disparar onChange. El valor
 * que se ve en el campo es el que hay que mandar.
 */
function readField(form, name, fallback) {
  const field = form?.elements?.namedItem(name)
  return field && 'value' in field ? String(field.value) : fallback
}

/**
 * CTA con estado ocupado real: la etiqueta cambia y el spinner reemplaza a la
 * flecha sin alterar el ancho del botón, así el submit no "salta" al enviar.
 */
function AuthSubmit({ busy, busyLabel, className = '', label, ...props }) {
  return (
    <button
      type="submit"
      className={`login-submit${className ? ` ${className}` : ''}`}
      aria-busy={busy || undefined}
      disabled={busy}
      {...props}
    >
      <span className="login-submit__label">{busy ? busyLabel : label}</span>
      <span className="login-submit__mark" aria-hidden>
        {busy ? <span className="plu-spinner" /> : <ArrowRight size={16} />}
      </span>
    </button>
  )
}

function prefersRememberedSession() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(pointer: coarse)').matches
}

export default function LoginPage({ onLogin, onNavigate }) {
  const { t } = useI18n()
  const oauth = usePluOAuth()
  const initialResetToken = readPasswordResetToken()
  const [mode, setMode] = useState(initialResetToken ? 'reset' : 'login')
  const [swapDirection, setSwapDirection] = useState(1)
  const [hasSwapped, setHasSwapped] = useState(false)
  const [resetToken, setResetToken] = useState(initialResetToken)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  // En el teléfono (personal) viene marcado: sin Recordarme la cookie es de
  // sesión y el navegador la tira al descartar la pestaña, así que en la
  // puerta del torneo volvía a pedir la contraseña. En la compu, que puede
  // ser compartida, sigue desmarcado. Decisión del usuario (10/12).
  const [rememberMe, setRememberMe] = useState(prefersRememberedSession)
  const [showPassword, setShowPassword] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  // Cuenta de puerta usada en el login general: a qué puerta tiene que ir.
  const [doorSlug, setDoorSlug] = useState('')
  // Clave rechazada (no un 429 ni el servicio caído): «Olvidé mi contraseña»
  // aparece junto al error.
  const [wrongPassword, setWrongPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})
  const [recoverMessage, setRecoverMessage] = useState('')
  // «Entrar con un código por mail» (sólo atletas): el código tipeado y el
  // aviso de «te mandamos uno nuevo».
  const [loginCode, setLoginCode] = useState('')
  const [codeNotice, setCodeNotice] = useState('')

  useEffect(() => {
    const token = readPasswordResetToken()
    if (!token) return
    setResetToken(token)
    setMode('reset')
  }, [])

  function switchMode(nextMode, direction) {
    setSwapDirection(direction)
    setHasSwapped(true)
    setMode(nextMode)
  }

  function clearErrors() {
    setSubmitError('')
    setDoorSlug('')
    setWrongPassword(false)
    setFieldErrors({})
    setRecoverMessage('')
    setCodeNotice('')
  }

  // Bloq Mayús con la contraseña oculta es la causa silenciosa más común de
  // "credenciales inválidas": se avisa mientras se tipea, no después de fallar.
  function trackCapsLock(event) {
    const state = event.getModifierState?.('CapsLock')
    if (typeof state === 'boolean') setCapsLock(state)
  }

  function openRecover() {
    clearErrors()
    setPassword('')
    setCapsLock(false)
    switchMode('recover', 1)
  }

  function openCode() {
    clearErrors()
    setPassword('')
    setLoginCode('')
    setCapsLock(false)
    switchMode('code', 1)
  }

  function changeCodeEmail() {
    clearErrors()
    setLoginCode('')
    switchMode('code', -1)
  }

  function backToLogin() {
    clearErrors()
    setLoginCode('')
    setPassword('')
    setPasswordConfirm('')
    setCapsLock(false)
    setResetToken(null)
    clearPasswordResetToken()
    switchMode('login', -1)
  }

  function validateLogin(nextEmail = email, nextPassword = password) {
    const next = {}
    const raw = String(nextEmail ?? '').trim()
    const normalized = raw.toLowerCase()
    if (!normalized) next.email = t('login.errorEmailRequired')
    else if (normalized.includes('@') && !EMAIL_RE.test(normalized))
      next.email = t('login.errorEmailInvalid')
    if (!nextPassword) next.password = t('login.errorPasswordRequired')
    // Escrita pero corta: decir "ingresá tu contraseña" a quien ya la escribió confundía.
    else if (nextPassword.length < 3) next.password = t('login.errorPasswordTooShort')
    setFieldErrors(next)
    // El foco va al primer campo con error: el lector de pantalla lee el
    // mensaje asociado (aria-describedby) y el teclado queda donde hay que corregir.
    const firstInvalid = next.email ? 'login-email' : next.password ? 'login-password' : null
    if (firstInvalid) document.getElementById(firstInvalid)?.focus()
    return Object.keys(next).length === 0
  }

  function validateRecover(nextEmail = email) {
    const next = {}
    const normalized = normalizeEmail(nextEmail)
    if (!normalized) next.email = t('login.errorEmailRequired')
    else if (!EMAIL_RE.test(normalized)) next.email = t('login.errorEmailInvalid')
    setFieldErrors(next)
    return Object.keys(next).length === 0
  }

  function validateCode() {
    if (loginCode.length === LOGIN_CODE_LENGTH) {
      setFieldErrors({})
      return true
    }
    setFieldErrors({ code: t('login.errorCodeRequired') })
    document.getElementById('login-code')?.focus()
    return false
  }

  function validateReset(nextPassword = password, nextConfirm = passwordConfirm) {
    const next = {}
    if (!nextPassword) next.password = t('login.errorPasswordRequired')
    else if (nextPassword.length < 12) next.password = t('login.errorPasswordResetShort')
    if (!nextConfirm) next.passwordConfirm = t('login.errorPasswordConfirmRequired')
    else if (nextPassword !== nextConfirm)
      next.passwordConfirm = t('login.errorPasswordMismatch')
    setFieldErrors(next)
    return Object.keys(next).length === 0
  }

  function adoptAutofill(event) {
    if (event.animationName !== AUTOFILL_ANIMATION) return
    const { name, value } = event.currentTarget
    if (name === 'email') setEmail(value)
    else if (name === 'password') setPassword(value)
    else if (name === 'passwordConfirm') setPasswordConfirm(value)
  }

  async function enter(credentialsOrType) {
    const session = await onLogin(credentialsOrType)
    if (session.role === 'athlete_plu') {
      onNavigate('profile')
      return
    }
    if (session.role === 'seguridad_plu_arg' && session.eventSlug) {
      window.history.pushState({}, '', buildSecurityGatePath(session.eventSlug))
      onNavigate('admin')
      return
    }
    // Organizador con un solo evento: entra directo a su workspace.
    const grants = Array.isArray(session.eventAccess) ? session.eventAccess : []
    if (session.eventScoped && grants.length === 1 && grants[0]?.eventSlug) {
      pushAdminEventRoute(grants[0].eventSlug)
    }
    onNavigate('admin')
  }

  async function handleLoginSubmit(event) {
    event.preventDefault()
    clearErrors()
    const nextEmail = readField(event.currentTarget, 'email', email)
    const nextPassword = readField(event.currentTarget, 'password', password)
    if (nextEmail !== email) setEmail(nextEmail)
    if (nextPassword !== password) setPassword(nextPassword)
    if (!validateLogin(nextEmail, nextPassword)) return

    setIsSubmitting(true)
    try {
      await enter({
        email: normalizeEmail(nextEmail),
        password: nextPassword,
        remember: rememberMe,
      })
    } catch (error) {
      // Un 429 no es una credencial mal puesta: mostrarlo como tal hacía que
      // el atleta cambiara una contraseña que estaba bien. 502/503 (API caída
      // o proxy de Vite sin backend) tampoco: el mensaje genérico de
      // "revisá email/contraseña" escondía que el servicio no estaba arriba.
      const status = error?.status
      if (error?.body?.code === 'event_scope_mismatch' && error.body.eventSlug) {
        const targetSlug = error.body.eventSlug
        try {
          await enter({
            email: normalizeEmail(nextEmail),
            password: nextPassword,
            eventSlug: targetSlug,
            remember: rememberMe,
          })
          return
        } catch {
          setDoorSlug(targetSlug)
          setSubmitError(t('login.errorDoorAccount'))
          return
        }
      }
      const showsServerMessage = status === 0 || status === 429 || status >= 500
      setSubmitError(
        showsServerMessage ? error.message || t('login.errorUnavailable') : t('login.errorInvalid'),
      )
      setWrongPassword(!showsServerMessage)
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleRecoverSubmit(event) {
    event.preventDefault()
    clearErrors()
    const nextEmail = readField(event.currentTarget, 'email', email)
    if (nextEmail !== email) setEmail(nextEmail)
    if (!validateRecover(nextEmail)) return

    setIsSubmitting(true)
    try {
      const result = await forgotAthletePassword(normalizeEmail(nextEmail))
      const sentTo = normalizeEmail(nextEmail)
      setRecoverMessage(result?.message || t('login.forgotSentDesc', { email: sentTo }))
      switchMode('recoverSent', 1)
    } catch (error) {
      setSubmitError(error?.message || t('login.forgotError'))
    } finally {
      setIsSubmitting(false)
    }
  }

  // El servidor responde lo mismo exista o no la cuenta: acá sólo puede
  // fallar la red o el tope de pedidos (429, que trae su propio texto).
  async function sendLoginCode(nextEmail = email) {
    try {
      await requestAthleteLoginCode(normalizeEmail(nextEmail))
      setLoginCode('')
      return true
    } catch (error) {
      setSubmitError(
        error?.status === 429 && error.message ? error.message : t('login.codeRequestError'),
      )
      return false
    }
  }

  async function handleCodeRequestSubmit(event) {
    event.preventDefault()
    clearErrors()
    const nextEmail = readField(event.currentTarget, 'email', email)
    if (nextEmail !== email) setEmail(nextEmail)
    if (!validateRecover(nextEmail)) return

    setIsSubmitting(true)
    try {
      if (await sendLoginCode(nextEmail)) switchMode('codeEnter', 1)
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleCodeResend() {
    clearErrors()
    setIsSubmitting(true)
    try {
      if (await sendLoginCode()) {
        setCodeNotice(t('login.codeResent'))
        document.getElementById('login-code')?.focus()
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleCodeSubmit(event) {
    event.preventDefault()
    clearErrors()
    if (!validateCode()) return

    setIsSubmitting(true)
    try {
      await enter({ email: normalizeEmail(email), code: loginCode, remember: rememberMe })
    } catch (error) {
      // Incorrecto, vencido, usado o con los intentos agotados son el mismo
      // rechazo (el servidor no distingue para no delatar cuentas). Un 429 o
      // el servicio caído se muestran tal cual.
      const status = error?.status
      const showsServerMessage = status === 0 || status === 429 || status >= 500
      setSubmitError(
        showsServerMessage
          ? error.message || t('login.errorUnavailable')
          : t('login.errorCodeRejected'),
      )
      if (!showsServerMessage) setLoginCode('')
      document.getElementById('login-code')?.focus()
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleResetSubmit(event) {
    event.preventDefault()
    clearErrors()
    const nextPassword = readField(event.currentTarget, 'password', password)
    const nextConfirm = readField(event.currentTarget, 'passwordConfirm', passwordConfirm)
    if (nextPassword !== password) setPassword(nextPassword)
    if (nextConfirm !== passwordConfirm) setPasswordConfirm(nextConfirm)
    if (!validateReset(nextPassword, nextConfirm)) return
    if (!resetToken) {
      setSubmitError(t('login.resetInvalid'))
      return
    }

    setIsSubmitting(true)
    try {
      await resetAthletePassword({ token: resetToken, password: nextPassword })
      clearPasswordResetToken()
      setPassword('')
      setPasswordConfirm('')
      setResetToken(null)
      setRecoverMessage(t('login.resetSuccess'))
      switchMode('login', -1)
    } catch (error) {
      setSubmitError(error?.message || t('login.resetError'))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleOAuthLogin() {
    clearErrors()
    try {
      await oauth.login()
    } catch {
      setSubmitError(t('login.errorOAuth'))
    }
  }

  const cardEyebrow =
    mode === 'recover' || mode === 'recoverSent' || mode === 'reset'
      ? t('login.recoverEyebrow')
      : mode === 'code' || mode === 'codeEnter'
        ? t('login.codeEyebrow')
        : t('login.eyebrow')

  const cardTitle =
    mode === 'recoverSent'
      ? t('login.forgotSentTitle')
      : mode === 'recover'
        ? t('login.forgotTitle')
        : mode === 'reset'
          ? t('login.resetTitle')
          : mode === 'code'
            ? t('login.codeTitle')
            : mode === 'codeEnter'
              ? t('login.codeEnterTitle')
              : t('login.title')

  const cardLead =
    mode === 'recoverSent'
      ? t('login.forgotSentLead')
      : mode === 'recover'
        ? t('login.forgotLead')
        : mode === 'reset'
          ? t('login.resetLead')
          : mode === 'code'
            ? t('login.codeLead')
            : mode === 'codeEnter'
              ? t('login.codeEnterLead', { email: normalizeEmail(email) })
              : t('login.subtitle')

  const capsLockHint = capsLock ? (
    <span className="login-field__hint" role="status">
      <AlertCircle size={13} aria-hidden />
      <span>{t('login.capsLock')}</span>
    </span>
  ) : null

  return (
    <main
      className={`page auth-layout auth-layout--login${mode === 'login' ? ' auth-layout--login-home' : ''}`}
    >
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
          sizes="(min-width: 1180px) 50vw, (min-width: 600px) 60vw, 100vw"
          loading="eager"
          fetchPriority="high"
        />
        <div className="auth-layout__visual-scrim" />
        <div className="auth-layout__visual-content">
          <div className="auth-layout__editorial">
            <p className="auth-layout__kicker">{t('login.eyebrow')}</p>
            <h2 className="auth-layout__slogan">
              {t('login.visualSlogan')}{' '}
              <span className="auth-layout__slogan-line">{t('login.visualSloganAccent')}</span>
            </h2>
            <p className="auth-layout__lead">
              {t('login.visualLead')}
              <span className="auth-layout__lead-close">{t('login.visualLeadClose')}</span>
            </p>
          </div>
          <p className="auth-layout__meta">{t('login.visualMeta')}</p>
        </div>
      </aside>
      <section className="auth-layout__content">
        <div className="auth-immersive-page">
          <div
            className={`auth-immersive-glass${mode === 'recoverSent' ? ' auth-immersive-glass--confirm' : ''}`}
            aria-labelledby="login-heading"
          >
            <header className="auth-immersive-glass__header">
              <div className="auth-immersive-glass__copy">
                <span className="auth-immersive-glass__eyebrow">{cardEyebrow}</span>
                {/* key por modo: React reemplaza el nodo y la animación CSS de
                entrada vuelve a correr sin montar un AnimatePresence extra
                (que dejaría dos h1 con el mismo id durante el crossfade). */}
                <h1
                  key={`title-${mode}`}
                  id="login-heading"
                  className="auth-immersive-glass__title"
                >
                  {cardTitle}
                </h1>
                <p key={`lead-${mode}`} className="auth-immersive-glass__lead">
                  {cardLead}
                </p>
              </div>
            </header>

            <div className={`auth-mode-swap${hasSwapped ? ' is-swapped' : ''}`}>
              <MotionContentSwap
                className="auth-mode-swap__panel"
                direction={swapDirection}
                mode="sync"
                swapKey={mode}
              >
                {mode === 'login' && (
                  <>
                  <form className="login-form" onSubmit={handleLoginSubmit} noValidate>
                    <label className={`login-field${fieldErrors.email ? ' is-invalid' : ''}`}>
                      <span className="login-field__label">{t('login.email')}</span>
                      <span className="login-field__control">
                        <Mail size={16} className="login-field__icon" aria-hidden />
                        <input
                          id="login-email"
                          type="text"
                          name="email"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          placeholder={t('login.emailPlaceholder')}
                          autoComplete="username"
                          onAnimationStart={adoptAutofill}
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          inputMode="email"
                          enterKeyHint="next"
                          autoFocus
                          aria-invalid={Boolean(fieldErrors.email)}
                          aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
                          required
                        />
                      </span>
                      {fieldErrors.email ? (
                        <span className="login-field__error" id="login-email-error">
                          <AlertCircle size={14} className="error-icon" />
                          <span>{fieldErrors.email}</span>
                        </span>
                      ) : null}
                    </label>

                    {/* div + htmlFor: no anidar forgot/toggle en un <label> — el click del
                  ojo activaba el primer labelable (olvidaste) y abría recover. */}
                    <div className={`login-field${fieldErrors.password ? ' is-invalid' : ''}`}>
                      <span className="login-field__row">
                        <label htmlFor="login-password" className="login-field__label">
                          {t('login.password')}
                        </label>
                        <button type="button" className="login-field__forgot" onClick={openRecover}>
                          {t('login.forgot')}
                        </button>
                      </span>
                      <span className="login-field__control">
                        <Lock size={16} className="login-field__icon" aria-hidden />
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          name="password"
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          onKeyUp={trackCapsLock}
                          onKeyDown={trackCapsLock}
                          onBlur={() => setCapsLock(false)}
                          autoComplete="current-password"
                          onAnimationStart={adoptAutofill}
                          enterKeyHint="go"
                          aria-invalid={Boolean(fieldErrors.password)}
                          aria-describedby={
                            fieldErrors.password ? 'login-password-error' : undefined
                          }
                          required
                        />
                        <button
                          type="button"
                          className="login-field__toggle"
                          onClick={() => setShowPassword((visible) => !visible)}
                          aria-label={
                            showPassword ? t('login.hidePassword') : t('login.showPassword')
                          }
                          aria-pressed={showPassword}
                        >
                          {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </span>
                      {capsLockHint}
                      {fieldErrors.password ? (
                        <span className="login-field__error" id="login-password-error">
                          <AlertCircle size={14} className="error-icon" />
                          <span>{fieldErrors.password}</span>
                        </span>
                      ) : null}
                    </div>

                    <label className="login-remember" htmlFor="login-remember">
                      <span className="login-remember__control">
                        <input
                          id="login-remember"
                          type="checkbox"
                          name="remember"
                          className="login-remember__input"
                          checked={rememberMe}
                          onChange={(event) => setRememberMe(event.target.checked)}
                          aria-describedby="login-remember-hint"
                        />
                        <span className="login-remember__box" aria-hidden="true">
                          <Check size={11} strokeWidth={2.75} />
                        </span>
                      </span>
                      <span className="login-remember__copy">
                        <span className="login-remember__label">{t('login.remember')}</span>
                        <span id="login-remember-hint" className="login-remember__hint">
                          {t('login.rememberHint')}
                        </span>
                      </span>
                    </label>

                    {/* El error del envío va antes del botón: es lo que se lee
                        justo antes de volver a intentar. */}
                    {submitError ? (
                      <p className="form-submit-error" role="alert">
                        <AlertCircle size={14} className="error-icon" />
                        <span>
                          {submitError}
                          {doorSlug ? (
                            <>
                              {' '}
                              <a href={buildSecurityGatePath(doorSlug)}>{t('login.goToDoor')}</a>
                            </>
                          ) : null}
                          {/* Clave incorrecta: la salida queda al lado del error,
                              no sólo arriba junto al campo. */}
                          {wrongPassword && !doorSlug ? (
                            <>
                              {' '}
                              <button
                                type="button"
                                className="login-field__forgot"
                                onClick={openRecover}
                              >
                                {t('login.forgotAfterError')}
                              </button>
                              {' · '}
                              <button
                                type="button"
                                className="login-field__forgot"
                                onClick={openCode}
                              >
                                {t('login.codeLink')}
                              </button>
                            </>
                          ) : null}
                        </span>
                      </p>
                    ) : null}

                    <AuthSubmit
                      busy={isSubmitting}
                      busyLabel={t('login.submitting')}
                      label={t('login.submit')}
                    />

                    {/* La salida para quien no recuerda la clave, a la vista y
                        no sólo después de fallar (13/12: ~150 logins fallidos
                        en dos días de torneo). Secundaria: borde, no relleno. */}
                    <button type="button" className="login-form__back" onClick={openCode}>
                      <Mail size={14} aria-hidden />
                      {t('login.codeLink')}
                    </button>

                    {recoverMessage ? (
                      <p className="login-form__notice" role="status">
                        {recoverMessage}
                      </p>
                    ) : null}

                    {oauth.configured ? (
                      <>
                        <div className="login-separator" role="separator">
                          <span>{t('login.separator')}</span>
                        </div>
                        <button
                          type="button"
                          className="login-submit login-submit--oauth"
                          onClick={handleOAuthLogin}
                          disabled={oauth.isLoading}
                          aria-busy={oauth.isLoading || undefined}
                        >
                          <span className="login-submit__label">
                            {oauth.isLoading ? t('login.oauthLoading') : t('login.oauthSubmit')}
                          </span>
                          {oauth.isLoading ? (
                            <span className="login-submit__mark" aria-hidden>
                              <span className="plu-spinner" />
                            </span>
                          ) : null}
                        </button>
                      </>
                    ) : null}

                    {/* Una sola secundaria: crear la cuenta (gratis; la afiliación
                        se suma después). Recuperar acceso ya vive junto a
                        Contraseña (“¿Olvidaste…?”). */}
                    <div className="login-form__footer">
                      <p className="login-join__prompt">{t('login.joinPrompt')}</p>
                      <button
                        type="button"
                        className="login-create"
                        onClick={() => onNavigate('register')}
                      >
                        <UserPlus size={16} aria-hidden />
                        {t('login.joinLink')}
                      </button>
                      <p className="login-join__note">{t('login.joinNote')}</p>
                    </div>
                  </form>
                  </>
                )}

                {mode === 'recover' && (
                  <form className="login-form" onSubmit={handleRecoverSubmit} noValidate>
                    <label className={`login-field${fieldErrors.email ? ' is-invalid' : ''}`}>
                      <span className="login-field__label">{t('login.email')}</span>
                      <span className="login-field__control">
                        <Mail size={16} className="login-field__icon" aria-hidden />
                        <input
                          type="email"
                          name="email"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          placeholder={t('login.forgotEmailPlaceholder')}
                          autoComplete="email"
                          onAnimationStart={adoptAutofill}
                          autoFocus
                          aria-invalid={Boolean(fieldErrors.email)}
                          aria-describedby={fieldErrors.email ? 'recover-email-error' : undefined}
                          required
                        />
                      </span>
                      {fieldErrors.email ? (
                        <span className="login-field__error" id="recover-email-error">
                          <AlertCircle size={14} className="error-icon" />
                          <span>{fieldErrors.email}</span>
                        </span>
                      ) : null}
                    </label>

                    <AuthSubmit
                      busy={isSubmitting}
                      busyLabel={t('login.forgotSubmitting')}
                      label={t('login.forgotSubmit')}
                    />

                    <button type="button" className="login-form__back" onClick={backToLogin}>
                      <ArrowLeft size={14} aria-hidden />
                      {t('login.backToLogin')}
                    </button>

                    {submitError ? (
                      <p className="form-submit-error" role="alert">
                        <AlertCircle size={14} className="error-icon" />
                        <span>{submitError}</span>
                      </p>
                    ) : null}
                  </form>
                )}

                {mode === 'recoverSent' && (
                  <div className="login-form login-form--sent">
                    <span className="login-form__mark" aria-hidden>
                      <Mail size={18} strokeWidth={1.75} />
                    </span>
                    <p className="login-form__notice" role="status">
                      {recoverMessage ||
                        t('login.forgotSentDesc', { email: normalizeEmail(email) })}
                    </p>
                    <p className="login-form__hint">{t('login.forgotSentHint')}</p>
                    <button type="button" className="login-submit" onClick={backToLogin}>
                      <span className="login-submit__label">{t('login.backToLogin')}</span>
                      <span className="login-submit__mark" aria-hidden>
                        <ArrowRight size={16} />
                      </span>
                    </button>
                  </div>
                )}

                {mode === 'code' && (
                  <form className="login-form" onSubmit={handleCodeRequestSubmit} noValidate>
                    <label className={`login-field${fieldErrors.email ? ' is-invalid' : ''}`}>
                      <span className="login-field__label">{t('login.email')}</span>
                      <span className="login-field__control">
                        <Mail size={16} className="login-field__icon" aria-hidden />
                        <input
                          type="email"
                          name="email"
                          value={email}
                          onChange={(event) => setEmail(event.target.value)}
                          placeholder={t('login.emailPlaceholder')}
                          autoComplete="email"
                          onAnimationStart={adoptAutofill}
                          autoCapitalize="none"
                          spellCheck={false}
                          enterKeyHint="send"
                          autoFocus
                          aria-invalid={Boolean(fieldErrors.email)}
                          aria-describedby={
                            fieldErrors.email ? 'code-email-error' : 'code-athletes-only'
                          }
                          required
                        />
                      </span>
                      {fieldErrors.email ? (
                        <span className="login-field__error" id="code-email-error">
                          <AlertCircle size={14} className="error-icon" />
                          <span>{fieldErrors.email}</span>
                        </span>
                      ) : null}
                    </label>

                    <p className="login-form__hint" id="code-athletes-only">
                      {t('login.codeAthletesOnly')}
                    </p>

                    {submitError ? (
                      <p className="form-submit-error" role="alert">
                        <AlertCircle size={14} className="error-icon" />
                        <span>{submitError}</span>
                      </p>
                    ) : null}

                    <AuthSubmit
                      busy={isSubmitting}
                      busyLabel={t('login.codeRequestSubmitting')}
                      label={t('login.codeRequestSubmit')}
                    />

                    <button type="button" className="login-form__back" onClick={backToLogin}>
                      <ArrowLeft size={14} aria-hidden />
                      {t('login.backToLogin')}
                    </button>
                  </form>
                )}

                {mode === 'codeEnter' && (
                  <form className="login-form" onSubmit={handleCodeSubmit} noValidate>
                    <div className={`login-field${fieldErrors.code ? ' is-invalid' : ''}`}>
                      <label htmlFor="login-code" className="login-field__label">
                        {t('login.codeLabel')}
                      </label>
                      <span className="login-field__control">
                        <KeyRound size={16} className="login-field__icon" aria-hidden />
                        {/* text + inputMode numeric, no type=number: los ceros
                            de adelante cuentan y el teclado sigue siendo el
                            numérico. one-time-code deja que el teléfono
                            proponga el código que llegó por mail. */}
                        <input
                          id="login-code"
                          className="login-field__code"
                          type="text"
                          name="code"
                          value={loginCode}
                          onChange={(event) => setLoginCode(sanitizeLoginCode(event.target.value))}
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          pattern="[0-9]*"
                          enterKeyHint="go"
                          autoFocus
                          aria-invalid={Boolean(fieldErrors.code)}
                          aria-describedby={
                            fieldErrors.code ? 'login-code-error login-code-hint' : 'login-code-hint'
                          }
                          required
                        />
                      </span>
                      {fieldErrors.code ? (
                        <span className="login-field__error" id="login-code-error">
                          <AlertCircle size={14} className="error-icon" />
                          <span>{fieldErrors.code}</span>
                        </span>
                      ) : null}
                      <span className="login-form__hint" id="login-code-hint">
                        {t('login.codeHint')}
                      </span>
                    </div>

                    {submitError ? (
                      <p className="form-submit-error" role="alert">
                        <AlertCircle size={14} className="error-icon" />
                        <span>{submitError}</span>
                      </p>
                    ) : null}

                    <AuthSubmit
                      busy={isSubmitting}
                      busyLabel={t('login.codeSubmitting')}
                      label={t('login.codeSubmit')}
                    />

                    <div className="login-code__actions">
                      <button
                        type="button"
                        className="login-field__forgot"
                        onClick={handleCodeResend}
                        disabled={isSubmitting}
                      >
                        {t('login.codeResend')}
                      </button>
                      <button
                        type="button"
                        className="login-field__forgot"
                        onClick={changeCodeEmail}
                      >
                        {t('login.codeChangeEmail')}
                      </button>
                    </div>

                    {codeNotice ? (
                      <p className="login-form__hint" role="status">
                        {codeNotice}
                      </p>
                    ) : null}

                    <button type="button" className="login-form__back" onClick={backToLogin}>
                      <ArrowLeft size={14} aria-hidden />
                      {t('login.backToLogin')}
                    </button>
                  </form>
                )}

                {mode === 'reset' && (
                  <form className="login-form" onSubmit={handleResetSubmit} noValidate>
                    <label className={`login-field${fieldErrors.password ? ' is-invalid' : ''}`}>
                      <span className="login-field__label">{t('login.newPassword')}</span>
                      <span className="login-field__control">
                        <Lock size={16} className="login-field__icon" aria-hidden />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          name="password"
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          onKeyUp={trackCapsLock}
                          onKeyDown={trackCapsLock}
                          onBlur={() => setCapsLock(false)}
                          autoComplete="new-password"
                          onAnimationStart={adoptAutofill}
                          autoFocus
                          aria-invalid={Boolean(fieldErrors.password)}
                          required
                        />
                        <button
                          type="button"
                          className="login-field__toggle"
                          onClick={() => setShowPassword((visible) => !visible)}
                          aria-label={
                            showPassword ? t('login.hidePassword') : t('login.showPassword')
                          }
                          aria-pressed={showPassword}
                        >
                          {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </span>
                      {capsLockHint}
                      {fieldErrors.password ? (
                        <span className="login-field__error" role="alert">
                          <AlertCircle size={14} className="error-icon" />
                          <span>{fieldErrors.password}</span>
                        </span>
                      ) : null}
                    </label>

                    <label
                      className={`login-field${fieldErrors.passwordConfirm ? ' is-invalid' : ''}`}
                    >
                      <span className="login-field__label">{t('login.confirmPassword')}</span>
                      <span className="login-field__control">
                        <Lock size={16} className="login-field__icon" aria-hidden />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          name="passwordConfirm"
                          value={passwordConfirm}
                          onChange={(event) => setPasswordConfirm(event.target.value)}
                          autoComplete="new-password"
                          onAnimationStart={adoptAutofill}
                          aria-invalid={Boolean(fieldErrors.passwordConfirm)}
                          required
                        />
                      </span>
                      {fieldErrors.passwordConfirm ? (
                        <span className="login-field__error" role="alert">
                          <AlertCircle size={14} className="error-icon" />
                          <span>{fieldErrors.passwordConfirm}</span>
                        </span>
                      ) : null}
                    </label>

                    <AuthSubmit
                      busy={isSubmitting}
                      busyLabel={t('login.resetSubmitting')}
                      label={t('login.resetSubmit')}
                    />

                    <button type="button" className="login-form__back" onClick={backToLogin}>
                      <ArrowLeft size={14} aria-hidden />
                      {t('login.backToLogin')}
                    </button>

                    {submitError ? (
                      <p className="form-submit-error" role="alert">
                        <AlertCircle size={14} className="error-icon" />
                        <span>{submitError}</span>
                      </p>
                    ) : null}
                  </form>
                )}
              </MotionContentSwap>
            </div>
          </div>

          <p className="login-page__footer auth-layout__footer">
            {t('login.footerNote')} ·{' '}
            <button type="button" onClick={() => onNavigate('home')}>
              {t('login.backToSite')}
            </button>
          </p>
        </div>
      </section>
    </main>
  )
}
