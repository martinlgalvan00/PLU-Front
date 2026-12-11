import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CalendarDays, Home, Menu, Trophy, UserRound } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { sessionInitial, sessionPhotoUrl } from '../../lib/format.js'
import { MOBILE_MENU_STATE_EVENT, requestMobileMenuToggle } from '../../lib/mobileMenu.js'
import { hasAccountSession } from '../../lib/roles.js'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { useActiveIndicator } from '../../motion/useActiveIndicator.ts'
import { useAssist } from '../../providers/AssistProvider.jsx'
import '../../styles/components/mobile-tab-bar.css'

/** Mismo corte que el navbar compacto de tablet: debajo, la barra es la navegación. */
const TAB_BAR_QUERY = '(max-width: 899px)'

/**
 * En el checkout, el alta y la vuelta de Mercado Pago la persona vino a hacer
 * una sola cosa: cuatro destinos más abajo compiten con el pago. Ahí vuelve el
 * navbar de arriba.
 */
const HIDDEN_VIEWS = new Set(['login', 'register', 'competition', 'thanks'])

const TABS = [
  { key: 'home', icon: Home, labelKey: 'nav.home', views: ['home'] },
  {
    key: 'events',
    icon: CalendarDays,
    labelKey: 'nav.calendarOfficial',
    views: ['events', 'national', 'pitbull'],
  },
  { key: 'results', icon: Trophy, labelKey: 'nav.results', views: ['results', 'records'] },
]

/**
 * La cuenta tiene pestaña propia (10/12): la credencial y Mis entradas son lo
 * que se busca en la puerta, y desde "Más" quedaban a dos toques y al fondo
 * del menú. Tienda pasó a "Más". Con o sin sesión el destino es el perfil:
 * sin sesión `navigate` lleva al login y vuelve a la cuenta; el staff abre su
 * perfil de atleta y el panel queda en "Más" → Administración.
 */
const ACCOUNT_TAB = { key: 'profile', views: ['profile', 'membership'] }

const TAB_VIEWS = new Set([...TABS.flatMap((tab) => tab.views), ...ACCOUNT_TAB.views])

function useMatchMedia(query) {
  const [matches, setMatches] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia(query).matches,
  )

  useEffect(() => {
    const media = window.matchMedia(query)
    const sync = (event) => setMatches(event.matches)
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [query])

  return matches
}

/** Si el menú del navbar está abierto (lo anuncia NavbarPublic). */
function useMobileMenuOpen() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const sync = (event) => setOpen(Boolean(event.detail?.open))
    window.addEventListener(MOBILE_MENU_STATE_EVENT, sync)
    return () => window.removeEventListener(MOBILE_MENU_STATE_EVENT, sync)
  }, [])

  return open
}

/**
 * Navegación del sitio en teléfonos y tablets: cuatro destinos fijos y "Más".
 * Con la barra visible, el navbar de arriba se oculta (mobile-tab-bar.css) y
 * "Más" abre su mismo menú: el resto de las secciones, los avisos, la cuenta,
 * el idioma y el tema. No suma rutas ni permisos.
 *
 * Se monta sólo en viewport angosto, así el escritorio no carga un segundo
 * landmark de navegación escondido con CSS. En modo asistido gana su propia
 * barra (`AssistNavBar`): dos barras en el mismo borde no.
 *
 * Mientras está visible publica `data-tab-bar="on"` en <html>; el CSS usa ese
 * atributo para ocultar el navbar y para que el contenido, el botón de ayuda,
 * el CTA fijo de la portada y el aviso de cookies queden por encima.
 */
export default function MobileTabBar({
  view,
  session = null,
  sessionPending = false,
  profileNoticeUnread = false,
  onNavigate,
}) {
  const { t } = useI18n()
  const { reducedMotion } = useMotionConfig()
  const { assist } = useAssist()
  const narrow = useMatchMedia(TAB_BAR_QUERY)
  const menuOpen = useMobileMenuOpen()
  const visible = narrow && !assist && !HIDDEN_VIEWS.has(view)
  const listRef = useRef(null)
  // Pestaña tocada que todavía no es la página: la pastilla y el ícono
  // responden en el cuadro siguiente al toque, como en una app, en vez de
  // esperar a que la página nueva termine de armarse (medido: 100–400 ms sin
  // ninguna respuesta). La navegación sale justo después de ese cuadro.
  const [pendingTab, setPendingTab] = useState(null)
  const navTimer = useRef(0)
  useEffect(() => () => window.clearTimeout(navTimer.current), [])
  // "Más" se marca cuando el menú está abierto o la página actual vive ahí.
  const moreActive = !pendingTab && (menuOpen || !TAB_VIEWS.has(view))
  // Una sola pastilla que viaja hasta el destino activo: dice de dónde se vino.
  useActiveIndicator(
    listRef,
    visible ? `${pendingTab ?? (moreActive ? 'more' : view)}` : null,
    '.mobile-tab-bar__item.is-active .mobile-tab-bar__icon',
  )

  // Antes del primer pintado: con useEffect el navbar de arriba salía un
  // cuadro y después desaparecía, corriendo toda la página 58 px (CLS).
  useLayoutEffect(() => {
    if (!visible) return undefined
    const root = document.documentElement
    root.dataset.tabBar = 'on'
    return () => {
      delete root.dataset.tabBar
    }
  }, [visible])

  if (!visible) return null

  const hasAccount = hasAccountSession(session)
  const accountPhoto = hasAccount ? sessionPhotoUrl(session) : ''
  const accountCurrent = ACCOUNT_TAB.views.includes(view)
  const accountActive = pendingTab ? pendingTab === ACCOUNT_TAB.key : accountCurrent && !menuOpen

  function go(target) {
    // Tocar la pestaña en la que ya se está sube con suavidad, como en una app.
    // Al cambiar de página el scroll lo resuelve App en seco, detrás del
    // fundido: un scroll suave acá arrastraba las dos páginas.
    const samePage = target === view
    if (samePage) {
      onNavigate?.(target)
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' })
      return
    }
    setPendingTab(target)
    window.clearTimeout(navTimer.current)
    // rAF + timeout: primero se pinta la pestaña nueva (su pastilla viaja con
    // `transform`, en el compositor, aunque el hilo se ocupe), después se arma
    // la página. Si la navegación no ocurre (un aviso de cambios sin guardar),
    // la pastilla vuelve sola: `pendingTab` se limpia igual.
    window.requestAnimationFrame(() => {
      navTimer.current = window.setTimeout(() => {
        onNavigate?.(target)
        setPendingTab(null)
      }, 0)
    })
  }

  return (
    <nav className="mobile-tab-bar" aria-label={t('nav.tabBarAria')}>
      <ul ref={listRef} className="mobile-tab-bar__list">
        {TABS.map(({ key, icon: Icon, labelKey, views }) => {
          const current = views.includes(view)
          const active = pendingTab ? key === pendingTab : current && !menuOpen
          return (
            <li key={key} className="mobile-tab-bar__slot">
              <button
                type="button"
                data-preload-view={key}
                className={`mobile-tab-bar__item${active ? ' is-active' : ''}`}
                aria-current={current ? 'page' : undefined}
                onClick={() => go(key)}
              >
                <span className="mobile-tab-bar__icon" aria-hidden>
                  <Icon size={21} strokeWidth={active ? 2.1 : 1.8} />
                </span>
                <span className="mobile-tab-bar__label">{t(labelKey)}</span>
              </button>
            </li>
          )
        })}
        <li className="mobile-tab-bar__slot">
          {sessionPending ? (
            <span className="mobile-tab-bar__placeholder" aria-hidden="true" />
          ) : (
            <button
              type="button"
              data-preload-view={ACCOUNT_TAB.key}
              className={`mobile-tab-bar__item mobile-tab-bar__item--account${
                accountActive ? ' is-active' : ''
              }`}
              aria-current={accountCurrent ? 'page' : undefined}
              onClick={() => go(ACCOUNT_TAB.key)}
            >
              <span className="mobile-tab-bar__icon" aria-hidden>
                {hasAccount ? (
                  <span className="mobile-tab-bar__avatar">
                    {accountPhoto ? <img src={accountPhoto} alt="" /> : sessionInitial(session)}
                  </span>
                ) : (
                  <UserRound size={21} strokeWidth={accountActive ? 2.1 : 1.8} />
                )}
              </span>
              <span className="mobile-tab-bar__label">
                {t(hasAccount ? 'nav.tabBarAccount' : 'nav.login')}
              </span>
            </button>
          )}
        </li>
        <li className="mobile-tab-bar__slot">
          <button
            type="button"
            className={`mobile-tab-bar__item${moreActive ? ' is-active' : ''}`}
            aria-controls="plu-mobile-drawer"
            aria-expanded={menuOpen}
            aria-haspopup="dialog"
            onClick={(event) => requestMobileMenuToggle(event.currentTarget)}
          >
            <span className="mobile-tab-bar__icon" aria-hidden>
              <Menu size={21} strokeWidth={moreActive ? 2.1 : 1.8} />
              {profileNoticeUnread ? <span className="mobile-tab-bar__dot" /> : null}
            </span>
            <span className="mobile-tab-bar__label">
              {t('nav.more')}
              {profileNoticeUnread ? (
                <span className="visually-hidden">{`, ${t('nav.tabBarNotice')}`}</span>
              ) : null}
            </span>
          </button>
        </li>
      </ul>
    </nav>
  )
}
