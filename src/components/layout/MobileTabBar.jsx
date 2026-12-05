import { useEffect, useState } from 'react'
import { CalendarDays, Home, LayoutDashboard, LogIn, ShoppingBag, Trophy, UserRound } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { canViewAdmin, hasAccountSession } from '../../lib/roles.js'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { useAssist } from '../../providers/AssistProvider.jsx'
import '../../styles/components/mobile-tab-bar.css'

/** Mismo corte que el navbar compacto de tablet: debajo, la barra es la navegación. */
const TAB_BAR_QUERY = '(max-width: 899px)'

/**
 * En el checkout, el alta y la vuelta de Mercado Pago la persona vino a hacer
 * una sola cosa: cuatro destinos más abajo compiten con el pago. El login es
 * el destino del propio tab de cuenta.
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
  { key: 'shop', icon: ShoppingBag, labelKey: 'nav.shop', views: ['shop', 'tickets'] },
]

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

/**
 * Navegación inferior del sitio en teléfonos y tablets: cuatro destinos fijos
 * y la cuenta. No suma rutas ni permisos: los destinos son los mismos del
 * navbar y el de cuenta replica su regla (staff → panel, atleta → perfil,
 * sin sesión → acceder). El navbar de arriba sigue completo.
 *
 * Se monta sólo en viewport angosto, así el escritorio no carga un segundo
 * landmark de navegación escondido con CSS. En modo asistido gana su propia
 * barra (`AssistNavBar`): dos barras en el mismo borde no.
 *
 * Mientras está visible publica `data-tab-bar="on"` en <html>; el CSS usa ese
 * atributo para que el contenido, el botón de ayuda, el CTA fijo de la portada
 * y el aviso de cookies terminen por encima de la barra.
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
  const visible = narrow && !assist && !HIDDEN_VIEWS.has(view)

  useEffect(() => {
    if (!visible) return undefined
    const root = document.documentElement
    root.dataset.tabBar = 'on'
    return () => {
      delete root.dataset.tabBar
    }
  }, [visible])

  if (!visible) return null

  const hasAccount = hasAccountSession(session)
  const athleteWithStaffBridge = session?.role === 'athlete_plu' && session?.staffAvailable
  const toPanel = hasAccount && (athleteWithStaffBridge || canViewAdmin(session))
  const account = hasAccount
    ? {
        target: toPanel ? 'admin' : 'profile',
        icon: toPanel ? LayoutDashboard : UserRound,
        label: t(toPanel ? 'nav.tabBarPanel' : 'nav.tabBarAccount'),
        views: ['profile', 'membership', 'admin'],
      }
    : { target: 'login', icon: LogIn, label: t('nav.login'), views: ['login'] }

  function go(target) {
    onNavigate?.(target)
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' })
  }

  const items = [
    ...TABS.map((tab) => ({ ...tab, target: tab.key, label: t(tab.labelKey) })),
    { key: 'account', ...account, attention: hasAccount && profileNoticeUnread },
  ]

  return (
    <nav className="mobile-tab-bar" aria-label={t('nav.tabBarAria')}>
      <ul className="mobile-tab-bar__list">
        {items.map(({ key, target, icon: Icon, label, views, attention = false }) => {
          const active = views.includes(view)

          if (key === 'account' && sessionPending) {
            return (
              <li key={key} className="mobile-tab-bar__slot">
                <span className="mobile-tab-bar__placeholder" aria-hidden="true" />
              </li>
            )
          }

          return (
            <li key={key} className="mobile-tab-bar__slot">
              <button
                type="button"
                className={`mobile-tab-bar__item${active ? ' is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => go(target)}
              >
                <span className="mobile-tab-bar__icon" aria-hidden>
                  <Icon size={21} strokeWidth={active ? 2.1 : 1.8} />
                  {attention ? <span className="mobile-tab-bar__dot" /> : null}
                </span>
                <span className="mobile-tab-bar__label">
                  {label}
                  {attention ? (
                    <span className="visually-hidden">{`, ${t('nav.tabBarNotice')}`}</span>
                  ) : null}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
