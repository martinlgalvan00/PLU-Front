import { useEffect, useRef, useState } from 'react'
import { Cookie } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { env } from '../../config/env.js'
import {
  decideConsent,
  hasDecided,
  onOpenPreferences,
} from '../../services/cookieConsentService.js'
import { isIntroSettled, onIntroSettled } from '../../lib/bootReveal.js'

/**
 * CookieConsent — PLU ARG
 *
 * Decisión de cookies en un gesto: tarjeta fija (isla oscura en los dos temas)
 * con la acción principal (aceptar) y una salida igual de accesible (solo
 * necesarias). En escritorio vive en la esquina inferior derecha; en mobile
 * ocupa el ancho sobre la barra inferior. No es un modal: no bloquea la
 * lectura del sitio ni captura el foco.
 *
 * Mientras está abierta publica `--cookie-clearance` (su alto): el panel de
 * ayuda, si está abierto, sube por encima en vez de tapar "Aceptar todo". El
 * botón de ayuda cerrado se retira por CSS mientras tanto.
 *
 * Solo existen dos categorías reales —sesión y medición— y la banda no promete
 * más de eso. El control fino de la medición vive en el footer ("No medir mi
 * navegación"), no acá. Si la analítica está apagada por configuración no hay
 * nada que consentir y el componente no renderiza nada.
 *
 * El footer conserva el acceso: "Cookies" reabre esta banda con la opción de
 * cerrarla sin cambiar la decisión anterior.
 *
 * En la primera carga espera a que termine la entrada del sitio (escudo y
 * header, src/lib/bootReveal.js, ~2 s): la primera impresión no es un
 * aviso legal. En las cargas siguientes aparece apenas se ve el sitio.
 */
export default function CookieConsent() {
  const { t } = useI18n()
  const [mode, setMode] = useState(() => (hasDecided() ? 'hidden' : 'banner'))
  const [introDone, setIntroDone] = useState(isIntroSettled)
  const rootRef = useRef(null)
  const showing = Boolean(env.analytics?.enabled) && mode !== 'hidden' && introDone

  useEffect(() => onIntroSettled(() => setIntroDone(true)), [])

  useEffect(() => onOpenPreferences(() => setMode('banner')), [])

  useEffect(() => {
    if (mode !== 'leaving') return undefined
    const timer = setTimeout(() => setMode('hidden'), 240)
    return () => clearTimeout(timer)
  }, [mode])

  // Escape solo retira la banda cuando ya había una decisión (reapertura desde
  // el footer): sin decisión previa no se decide por la persona.
  useEffect(() => {
    if (mode !== 'banner' || !hasDecided()) return undefined
    function onKeyDown(event) {
      if (event.key === 'Escape') setMode('leaving')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mode])

  useEffect(() => {
    const node = rootRef.current
    if (!showing || !node || typeof ResizeObserver === 'undefined') {
      return undefined
    }
    const root = document.documentElement
    const observer = new ResizeObserver(() => {
      root.style.setProperty('--cookie-clearance', `${Math.ceil(node.offsetHeight)}px`)
    })
    observer.observe(node)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--cookie-clearance')
    }
  }, [showing])

  if (!showing) return null

  const decided = hasDecided()

  function acceptAll() {
    decideConsent({ analytics: true })
    setMode('leaving')
  }

  function onlyNecessary() {
    decideConsent({ analytics: false })
    setMode('leaving')
  }

  return (
    <div
      ref={rootRef}
      className={`cookie-consent${mode === 'leaving' ? ' is-leaving' : ''}`}
      role="region"
      aria-label={t('cookies.regionLabel')}
    >
      <section className="cookie-consent__card surface-dark-island">
        <div className="cookie-consent__intro">
          <span className="cookie-consent__icon" aria-hidden="true">
            <Cookie size={20} strokeWidth={1.75} />
          </span>
          <div className="cookie-consent__copy">
            <h2 className="cookie-consent__title">{t('cookies.title')}</h2>
            <p className="cookie-consent__lead">{t('cookies.lead')}</p>
            {/* El detalle de las dos categorías reales, a pedido: la tarjeta
                sigue siendo de un gesto para quien no lo necesita. */}
            <details className="cookie-consent__details">
              <summary className="cookie-consent__summary">{t('cookies.details')}</summary>
              <dl className="cookie-consent__categories">
                <div className="cookie-consent__category">
                  <dt>
                    {t('cookies.necessaryTitle')}
                    <span className="cookie-consent__state">{t('cookies.necessaryState')}</span>
                  </dt>
                  <dd>{t('cookies.necessaryBody')}</dd>
                </div>
                <div className="cookie-consent__category">
                  <dt>
                    {t('cookies.analyticsTitle')}
                    <span className="cookie-consent__state">{t('cookies.analyticsState')}</span>
                  </dt>
                  <dd>{t('cookies.analyticsBody')}</dd>
                </div>
              </dl>
              <p className="cookie-consent__note">{t('cookies.changeLater')}</p>
            </details>
          </div>
        </div>

        <div className="cookie-consent__actions">
          <button
            type="button"
            className="btn btn--outline cookie-consent__secondary"
            onClick={onlyNecessary}
          >
            {t('cookies.onlyNecessary')}
          </button>
          <button type="button" className="btn btn--gold cookie-consent__primary" onClick={acceptAll}>
            {t('cookies.acceptAll')}
          </button>
          {decided ? (
            <button
              type="button"
              className="cookie-consent__tertiary"
              onClick={() => setMode('leaving')}
            >
              {t('cookies.close')}
            </button>
          ) : null}
        </div>
      </section>
    </div>
  )
}
