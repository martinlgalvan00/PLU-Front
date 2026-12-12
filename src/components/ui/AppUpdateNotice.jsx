import { useEffect, useRef, useState } from 'react'
import { ArrowRight, RefreshCw, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { APP_UPDATE_READY_EVENT, isAppUpdateReady } from '../../lib/appUpdateNotice.js'

/**
 * Aviso de versión nueva. Aparece solo cuando la actualización no se aplicó
 * sola porque el usuario ya estaba usando la página (checkinServiceWorkerUpdate.js):
 * recargar ahí podría llevarse un formulario a medio completar, así que decide él
 * (o se aplica sola al pasar a otra vista pública: appUpdateNavigation.js).
 * Mismo dibujo que el aviso de sesión, sin cuenta regresiva: no se cierra solo.
 */
export default function AppUpdateNotice() {
  const { t } = useI18n()
  const [visible, setVisible] = useState(() => isAppUpdateReady())
  const [leaving, setLeaving] = useState(false)
  const leaveTimeoutRef = useRef(null)

  useEffect(() => {
    function show() {
      setLeaving(false)
      setVisible(true)
    }
    window.addEventListener(APP_UPDATE_READY_EVENT, show)
    return () => {
      window.removeEventListener(APP_UPDATE_READY_EVENT, show)
      if (leaveTimeoutRef.current) window.clearTimeout(leaveTimeoutRef.current)
    }
  }, [])

  if (!visible) return null

  function dismiss() {
    setLeaving(true)
    leaveTimeoutRef.current = window.setTimeout(() => setVisible(false), 200)
  }

  return (
    <div
      className={`session-notice session-notice--update${leaving ? ' is-leaving' : ''}`}
      role="status"
      aria-live="polite"
    >
      <div className="session-notice__card">
        <div className="session-notice__body">
          <span className="session-notice__icon" aria-hidden>
            <RefreshCw size={18} strokeWidth={1.8} />
          </span>
          <div className="session-notice__copy">
            <p className="session-notice__eyebrow">{t('nav.updateEyebrow')}</p>
            <p className="session-notice__title">{t('nav.updateTitle')}</p>
            <button
              type="button"
              className="session-notice__login"
              onClick={() => window.location.reload()}
            >
              {t('nav.updateAction')}
              <ArrowRight size={12} strokeWidth={2} aria-hidden />
            </button>
          </div>
          <button
            type="button"
            className="session-notice__close"
            aria-label={t('nav.updateDismissAria')}
            onClick={dismiss}
          >
            <X size={14} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}
