import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, Mail, ShieldCheck, X } from 'lucide-react'
import { generateCredentialQr } from '../../lib/credentialQr.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { securityAccessEmailStatus } from '../../services/securityTeamService.js'
import { useAdminModal } from './useAdminModal.js'

/**
 * Card de credencial de acceso de una cuenta de seguridad: muestra el QR
 * corto, el código XXX-XXX y el vencimiento. Abrirla no emite otra.
 * Regenerar sí rota el código. La emisión vive en el backend (onGenerate).
 */
const EMPTY_CREDENTIAL = {
  status: 'empty',
  url: '',
  expiresAt: null,
  qr: '',
  qrFailed: false,
  code: '',
  tempPassword: '',
  expired: false,
}

function credentialIsExpired(result, now = Date.now()) {
  if (result?.expired) return true
  const time = Date.parse(result?.expiresAt ?? '')
  return Number.isFinite(time) && time <= now
}

async function paintCredential(result) {
  let qr = ''
  let qrFailed = false
  if (result?.url) {
    try {
      qr = await generateCredentialQr(result.url)
    } catch {
      qrFailed = true
    }
  }
  return {
    status: 'ready',
    url: result?.url ?? '',
    expiresAt: result?.expiresAt ?? null,
    qr,
    qrFailed,
    code: result?.code ?? '',
    tempPassword: result?.tempPassword ?? '',
    expired: credentialIsExpired(result),
  }
}

export default function SecurityCredentialModal({ user, onGenerate, onClose }) {
  const { locale, t } = useI18n()
  const [state, setState] = useState({ ...EMPTY_CREDENTIAL, status: 'loading' })
  const [expiresAt, setExpiresAt] = useState('')
  const [copied, setCopied] = useState('')
  const [emailState, setEmailState] = useState('idle')
  const [actionError, setActionError] = useState(false)
  // Reemplazar corta las sesiones abiertas de la persona: con una credencial
  // viva se pide confirmación, para que un toque de más no la desconecte.
  const [confirmingReplace, setConfirmingReplace] = useState(false)

  useEffect(() => {
    let active = true
    onGenerate({ read: true })
      .then(async (result) => {
        const credential = result?.url ? await paintCredential(result) : EMPTY_CREDENTIAL
        if (active) setState(credential)
      })
      .catch((error) => {
        if (!active) return
        if (error?.status === 404) {
          setState(EMPTY_CREDENTIAL)
          return
        }
        setState((current) => ({ ...current, status: 'error' }))
      })
    return () => {
      active = false
    }
  }, [onGenerate])

  const panelRef = useAdminModal(onClose)

  async function handleCopy(key, value) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(key)
      setTimeout(() => setCopied(''), 2000)
    } catch {
      // Sin clipboard el valor ya queda visible para copiar a mano.
    }
  }

  function retryRead() {
    setActionError(false)
    setState((current) => ({ ...current, status: 'loading' }))
    onGenerate({ read: true })
      .then(async (result) => {
        if (!result?.url) {
          setState(EMPTY_CREDENTIAL)
          return
        }
        setState(await paintCredential(result))
      })
      .catch((error) => {
        if (error?.status === 404) {
          setState(EMPTY_CREDENTIAL)
          return
        }
        setState((current) => (current.url ? { ...current, status: 'ready' } : { ...current, status: 'error' }))
      })
  }

  async function handleEmail() {
    setEmailState('sending')
    try {
      const result = await onGenerate({ sendEmail: true })
      if (result?.url && (result.url !== state.url || result.expiresAt !== state.expiresAt)) {
        setState(await paintCredential({ ...result, tempPassword: state.tempPassword }))
      }
      setEmailState(securityAccessEmailStatus(result))
    } catch {
      setEmailState('failed')
    }
  }

  const expiryLabel = state.expiresAt
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires',
      }).format(new Date(state.expiresAt))
    : ''

  function requestReplace() {
    if (state.url) setConfirmingReplace(true)
    else void handleRegenerate()
  }

  async function handleRegenerate() {
    const previous = state
    setConfirmingReplace(false)
    setActionError(false)
    setEmailState('idle')
    setState((current) => ({ ...current, status: 'loading' }))
    try {
      const result = await onGenerate({
        rotate: true,
        resetPassword: Boolean(previous.url),
        expiresAt: expiresAt ? `${expiresAt}-03:00` : undefined,
      })
      if (!result?.url) throw new Error('empty-credential')
      setState(await paintCredential(result))
    } catch {
      setActionError(true)
      setState(previous.url ? previous : { ...EMPTY_CREDENTIAL, status: 'error' })
    }
  }

  return createPortal(
    <div className="security-credential-modal">
      <button
        type="button"
        className="security-credential-modal__backdrop"
        aria-label={t('common.cancel')}
        onClick={onClose}
      />
      <div
        ref={panelRef}
        className="security-credential-modal__panel"
        role="dialog"
        aria-modal="true"
        aria-label={t('admin.eventEditor.security.credentialTitle')}
      >
        <div className="security-credential-modal__head">
          <div className="security-credential-modal__who">
            <span className="security-credential-modal__eyebrow">
              <ShieldCheck size={13} aria-hidden />
              {t('admin.eventEditor.security.credentialTitle')}
            </span>
            <strong>{user.name}</strong>
            <span className="security-credential-modal__email">{user.email}</span>
          </div>
          <button
            type="button"
            className="security-credential-modal__close"
            onClick={onClose}
            aria-label={t('common.cancel')}
          >
            <X size={16} />
          </button>
        </div>

        {state.status === 'loading' && (
          <p className="security-credential-modal__note">
            {state.url
              ? t('admin.eventEditor.security.credentialLoading')
              : t('admin.eventEditor.security.credentialChecking')}
          </p>
        )}
        {state.status === 'error' && (
          <div className="security-credential-modal__empty">
            <p className="admin-users__form-error">
              {t('admin.eventEditor.security.credentialError')}
            </p>
            <button
              type="button"
              className="admin-event-security__toggle admin-event-security__toggle--celeste"
              onClick={retryRead}
            >
              {t('admin.eventEditor.security.credentialRetry')}
            </button>
          </div>
        )}
        {state.status === 'empty' && (
          <div className="security-credential-modal__empty">
            <p className="security-credential-modal__note">
              {t('admin.eventEditor.security.credentialEmpty')}
            </p>
            <button
              type="button"
              className="admin-event-security__toggle admin-event-security__toggle--celeste"
              onClick={handleRegenerate}
            >
              {t('admin.eventEditor.security.credentialGenerate')}
            </button>
          </div>
        )}

        {state.status === 'ready' && (
          <>
            <div className="security-credential-modal__qr">
              {state.qr ? (
                <img src={state.qr} alt={t('admin.eventEditor.security.credentialQrAlt')} />
              ) : (
                <p className="security-credential-modal__note">
                  {t('admin.eventEditor.security.credentialQrFallback')}
                </p>
              )}
            </div>
            {state.code ? (
              <p className="security-credential-modal__code">
                <span>{t('admin.eventEditor.security.credentialCodeLabel')}</span>
                <strong>{state.code}</strong>
                <button type="button" onClick={() => handleCopy('code', state.code)}>
                  {copied === 'code' ? (
                    <Check size={13} aria-hidden />
                  ) : (
                    <Copy size={13} aria-hidden />
                  )}
                  {copied === 'code'
                    ? t('admin.eventEditor.security.copied')
                    : t('admin.eventEditor.security.copyCode')}
                </button>
              </p>
            ) : null}
            <p className="security-credential-modal__lead">
              {t('admin.eventEditor.security.credentialLead')}
            </p>
            {state.tempPassword && (
              <p className="security-credential-modal__code security-credential-modal__password">
                <span>{t('admin.users.tempPasswordLabel')}</span>
                <strong>{state.tempPassword}</strong>
                <button type="button" onClick={() => handleCopy('password', state.tempPassword)}>
                  {copied === 'password'
                    ? t('admin.eventEditor.security.copied')
                    : t('admin.eventEditor.security.copyPassword')}
                </button>
              </p>
            )}
            {state.tempPassword && (
              <p className="security-credential-modal__note">
                {t('admin.eventEditor.security.passwordNotEmailed')}
              </p>
            )}

            <div className="security-credential-modal__link">
              <code>{state.url}</code>
              <button
                type="button"
                className={`admin-event-security__copy${copied === 'url' ? ' admin-event-security__copy--done' : ''}`}
                onClick={() => handleCopy('url', state.url)}
              >
                {copied === 'url' ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                {copied === 'url'
                  ? t('admin.eventEditor.security.copied')
                  : t('admin.eventEditor.security.copyLink')}
              </button>
            </div>

            {expiryLabel && (
              <p
                className={`security-credential-modal__expiry${state.expired ? ' security-credential-modal__expiry--past' : ''}`}
              >
                {state.expired
                  ? t('admin.eventEditor.security.credentialExpiredNow', { date: expiryLabel })
                  : t('admin.eventEditor.security.credentialExpiry', { date: expiryLabel })}
              </p>
            )}

            <label className="security-credential-modal__expiry-control">
              <span>{t('admin.eventEditor.security.credentialExpiryCustom')}</span>
              <input
                type="datetime-local"
                value={expiresAt}
                onChange={(event) => setExpiresAt(event.target.value)}
              />
              <small>{t('admin.eventEditor.security.credentialExpiryHint')}</small>
            </label>

            {confirmingReplace && (
              <div
                className="security-credential-modal__confirm"
                role="group"
                aria-label={t('admin.eventEditor.security.credentialRegenerate')}
              >
                <p>{t('admin.eventEditor.security.credentialReplaceWarn', { name: user.name })}</p>
                <div className="security-credential-modal__actions">
                  <button
                    type="button"
                    className="admin-event-security__toggle admin-event-security__toggle--danger"
                    onClick={handleRegenerate}
                    autoFocus
                  >
                    {t('admin.eventEditor.security.credentialReplaceConfirm')}
                  </button>
                  <button
                    type="button"
                    className="admin-event-security__toggle"
                    onClick={() => setConfirmingReplace(false)}
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            )}

            <div className="security-credential-modal__actions">
              <button
                type="button"
                className="admin-event-security__toggle admin-event-security__toggle--celeste"
                onClick={requestReplace}
                disabled={emailState === 'sending' || confirmingReplace}
              >
                {t('admin.eventEditor.security.credentialRegenerate')}
              </button>
              <button
                type="button"
                className="admin-event-security__toggle admin-event-security__toggle--celeste"
                onClick={handleEmail}
                disabled={emailState === 'sending'}
              >
                <Mail size={13} aria-hidden />
                {emailState === 'sending'
                  ? t('admin.users.creating')
                  : t(state.expired
                    ? 'admin.eventEditor.security.credentialRenewEmail'
                    : 'admin.eventEditor.security.credentialEmail')}
              </button>
            </div>
            {actionError && (
              <p className="admin-users__form-error">
                {t('admin.eventEditor.security.credentialError')}
              </p>
            )}
            {emailState !== 'idle' && emailState !== 'sending' && (
              <p className="security-credential-modal__note" role="status">
                {t(`admin.eventEditor.security.deliveryEmail.${emailState}`)}
              </p>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
