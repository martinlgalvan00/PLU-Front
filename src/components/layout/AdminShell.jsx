import { useEffect, useId, useMemo, useState } from 'react'
import { Layout, Menu, Drawer, Dropdown, Popover, Segmented } from 'antd'
import {
  Pin,
  RotateCcw,
  SlidersHorizontal,
  Activity,
  BadgeDollarSign,
  ArrowLeft,
  BadgeCheck,
  Calendar,
  Check,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Download,
  Eye,
  LayoutDashboard,
  LayoutGrid,
  Landmark,
  KeyRound,
  HelpCircle,
  IdCard,
  Menu as MenuIcon,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  ScanLine,
  ScrollText,
  Shield,
  ShoppingBag,
  Trophy,
  Users,
  HeartPulse,
} from 'lucide-react'
import LanguageToggle from '../ui/LanguageToggle.jsx'
import ThemeToggle from '../ui/ThemeToggle.jsx'
import BrandLogo from '../ui/BrandLogo.jsx'
import AdminGlobalSearch from '../admin/AdminGlobalSearch.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { TOUR_MODES, useAdminTour } from '../../providers/AdminTourProvider.jsx'
import { getAdminIntroTourSteps, getTourForSection } from '../../lib/adminTourSteps.js'
import { ADMIN_NAV_GROUPS } from '../../lib/content.js'
import { initials } from '../../lib/format.js'
import {
  MAX_PINNED_SECTIONS,
  readAdminDensity,
  readPinnedSections,
  resetAdminPreferences,
  togglePinnedSection,
  writeAdminDensity,
  writePinnedSections,
} from '../../lib/adminPreferences.js'

const { Header, Sider, Content } = Layout

const ICONS = {
  Activity,
  HeartPulse,
  BadgeDollarSign,
  LayoutDashboard,
  LayoutGrid,
  Users,
  BadgeCheck,
  Calendar,
  ClipboardList,
  CreditCard,
  Trophy,
  Download,
  Shield,
  ScrollText,
  ScanLine,
  Eye,
  ShoppingBag,
  KeyRound,
  Landmark,
}

const ALERT_BADGE_KEYS = new Set(['payments', 'registrations', 'people'])
// El contador de "por validar" seguía viviendo bajo la clave 'registrations'
// (getAdminNavBadges / sus tests) desde que esa era su propia entrada de
// menú. "Personas" la reemplaza en la barra, así que el badge se resuelve
// por alias en vez de duplicar el cálculo o renombrar esa clave.
const NAV_BADGE_ALIASES = { people: 'registrations' }
// Ítems ocultos de la barra lateral: 'results' y 'exports' todavía caen en
// `PlaceholderSection', y el check-in se opera desde la consola de cada
// evento (Eventos → Consola → Check-in), no como sección de navegación propia.
const HIDDEN_NAV_KEYS = new Set(['results', 'exports', 'checkin'])
const PINNED_NAV_KEY = 'dashboard'
/**
 * Secciones con submenú en la barra: tocar el padre lo despliega y cada hijo
 * abre su vista (`padre:vista`), en lugar de una fila de pestañas adentro de
 * la página. En Personas los hijos son además permisos propios
 * (`allowedSections`), así que se filtran uno por uno.
 */
const NAV_CHILDREN = {
  people: [
    ['athletes', 'admin.nav.athletes'],
    ['memberships', 'admin.nav.memberships'],
    ['registrations', 'admin.nav.registrations'],
  ],
  payments: [
    ['athletes', 'admin.nav.paymentsAthletes'],
    ['tickets', 'admin.nav.paymentsTickets'],
    ['settings', 'admin.nav.paymentsSettings'],
  ],
  shop: [
    ['catalog', 'admin.nav.shopCatalog'],
    ['orders', 'admin.nav.shopOrders'],
    ['settings', 'admin.nav.shopSettings'],
  ],
}
const CHILDREN_ARE_PERMISSIONS = new Set(['people'])

function navChildrenFor(key, allowedSections) {
  const children = NAV_CHILDREN[key]
  if (!children) return null
  if (!CHILDREN_ARE_PERMISSIONS.has(key) || !allowedSections?.length) return children
  const allowed = children.filter(([sub]) => allowedSections.includes(sub))
  // Con un solo hijo permitido el submenú no suma nada: queda el ítem solo.
  return allowed.length > 1 ? allowed : null
}
const SIDEBAR_MODE_STORAGE_KEY = 'plu-admin-sidebar-mode'
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'plu-admin-sidebar-collapsed'
const SIDEBAR_MODES = ['expanded', 'collapsed', 'hidden']
const PHONE_DRAWER_MQ = '(max-width: 767px)'
const WIDE_DESKTOP_MQ = '(min-width: 1280px)'
const SIDEBAR_WIDTH = 248
const SIDEBAR_RAIL_WIDTH = 72

/**
 * Resumen queda anclado arriba, fuera del scroll. Las secciones que la persona
 * fijó (Personalizar → Secciones fijadas) salen de su grupo y forman el primero
 * de la lista, en el orden en que se fijaron. Salen y no se duplican porque
 * antd Menu necesita claves únicas para marcar el ítem activo.
 */
function splitPinnedNav(groups, favoriteKeys = []) {
  let pinnedItem = null
  const scrollGroups = []
  const favorites = new Map()
  const favoriteSet = new Set(favoriteKeys)
  for (const group of groups) {
    const items = []
    for (const item of group.items) {
      if (item[0] === PINNED_NAV_KEY && pinnedItem == null) {
        pinnedItem = item
        continue
      }
      if (favoriteSet.has(item[0])) {
        favorites.set(item[0], item)
        continue
      }
      items.push(item)
    }
    if (items.length > 0) scrollGroups.push({ ...group, items })
  }
  const favoriteItems = favoriteKeys.map((key) => favorites.get(key)).filter(Boolean)
  if (favoriteItems.length > 0) {
    scrollGroups.unshift({ labelKey: 'admin.prefs.pinnedGroup', items: favoriteItems })
  }
  return { pinnedItem, scrollGroups }
}

function toMenuItem([key, labelKey, iconName], navBadges, t, allowedSections) {
  const Icon = ICONS[iconName]
  const badgeCount = Number(navBadges[key] ?? navBadges[NAV_BADGE_ALIASES[key]]) || 0
  const isAlert = ALERT_BADGE_KEYS.has(key)
  const children = navChildrenFor(key, allowedSections)

  return {
    key,
    ...(children
      ? {
          popupClassName: 'admin-shell__submenu-popup',
          children: children.map(([sub, childLabelKey]) => {
            // Un hijo puede llevar su propio número (13/12: las fotos de
            // transferencia en Cobros → Entradas), así no hay que abrir Cobros
            // para saber dónde está lo que espera.
            const childCount = Number(navBadges[`${key}:${sub}`]) || 0
            return {
              key: `${key}:${sub}`,
              label:
                childCount > 0 ? (
                  <span className="admin-shell__menu-label">
                    <span className="admin-shell__submenu-text">{t(childLabelKey)}</span>
                    <span className="admin-shell__count admin-shell__count--alert">
                      {childCount > 99 ? '99+' : childCount}
                    </span>
                  </span>
                ) : (
                  <span className="admin-shell__submenu-text">{t(childLabelKey)}</span>
                ),
            }
          }),
        }
      : {}),
    title: t(labelKey),
    // En el rail colapsado no entra el número: el ícono lleva un punto y el
    // contador completo queda para la barra expandida.
    icon: (
      <span className="admin-shell__icon">
        <Icon size={17} strokeWidth={1.5} aria-hidden />
        {badgeCount > 0 && (
          <span
            className={`admin-shell__dot${isAlert ? ' admin-shell__dot--alert' : ''}`}
            aria-hidden
          />
        )}
      </span>
    ),
    label: (
      <span className="admin-shell__menu-label">
        <span className="admin-shell__menu-text">{t(labelKey)}</span>
        {badgeCount > 0 && (
          <span className={`admin-shell__count${isAlert ? ' admin-shell__count--alert' : ''}`}>
            {badgeCount > 99 ? '99+' : badgeCount}
          </span>
        )}
      </span>
    ),
  }
}

function useMatchMedia(query) {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia(query).matches
  })

  useEffect(() => {
    const media = window.matchMedia(query)
    function sync(event) {
      setMatches(event.matches)
    }
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [query])

  return matches
}

/**
 * Sin preferencia guardada, la barra arranca con nombres en escritorio
 * amplio: el rail de solo íconos obligaba a adivinar qué era cada sección.
 * Entre tablet y escritorio angosto sigue arrancando como rail.
 */
function defaultSidebarMode() {
  if (typeof window === 'undefined') return 'collapsed'
  return window.matchMedia?.(WIDE_DESKTOP_MQ).matches ? 'expanded' : 'collapsed'
}

function readStoredSidebarMode() {
  if (typeof window === 'undefined') return 'collapsed'
  try {
    const stored = window.localStorage.getItem(SIDEBAR_MODE_STORAGE_KEY)
    if (SIDEBAR_MODES.includes(stored)) return stored
    const legacy = window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)
    if (legacy === null) return defaultSidebarMode()
    return legacy === '1' ? 'collapsed' : 'expanded'
  } catch {
    return defaultSidebarMode()
  }
}

function nextSidebarMode(mode) {
  if (mode === 'expanded') return 'collapsed'
  if (mode === 'collapsed') return 'hidden'
  return 'expanded'
}

export default function AdminShell({
  activeSection,
  // Vista dentro de la sección (`payments:tickets`) cuando tiene submenú.
  activeNavKey = null,
  onSectionChange,
  onExit,
  // El staff también es atleta: su credencial y entradas a un toque del panel.
  onOpenProfile,
  navBadges = {},
  allowedSections,
  roleLabel = 'Sin rol',
  accountName = '',
  restrictedNav = false,
  onOpenAccount,
  athletes = [],
  events = [],
  onSelectAthlete,
  onSelectEvent,
  onSearchPayments,
  onSelectPayment,
  children,
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarMode, setSidebarMode] = useState(readStoredSidebarMode)
  const [density, setDensity] = useState(readAdminDensity)
  const [pinnedKeys, setPinnedKeys] = useState(readPinnedSections)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const prefsTitleId = useId()
  const { t } = useI18n()

  function changeDensity(next) {
    setDensity(next)
    writeAdminDensity(next)
  }

  function togglePinned(key) {
    setPinnedKeys((current) => {
      const next = togglePinnedSection(current, key)
      writePinnedSections(next)
      return next
    })
  }

  function resetPreferences() {
    resetAdminPreferences()
    setDensity(readAdminDensity())
    setPinnedKeys([])
    setSidebarMode(defaultSidebarMode())
  }
  const { replayTour, tourMode, setTourMode } = useAdminTour()

  function handleReplayTour() {
    const tour = getTourForSection(activeSection, t) ?? {
      id: 'admin-intro',
      steps: getAdminIntroTourSteps(t),
    }
    replayTour(tour.id, tour.steps)
  }

  // Un solo control hace las dos cosas que pidió el usuario: repetir el tour
  // de la sección activa a demanda, y elegir si los tours se auto-abren una
  // vez, siempre, o nunca -- sin ir a buscar una pantalla de ajustes aparte.
  const tourMenuItems = [
    {
      key: 'replay',
      label: t('admin.tour.menuReplay'),
      icon: <PlayCircle size={14} aria-hidden />,
    },
    { type: 'divider' },
    { key: 'mode-label', label: t('admin.tour.menuModeLabel'), disabled: true },
    ...TOUR_MODES.map((mode) => ({
      key: `mode-${mode}`,
      label: t(`admin.tour.mode.${mode}`),
      icon:
        tourMode === mode ? (
          <Check size={14} aria-hidden />
        ) : (
          <span style={{ width: 14, display: 'inline-block' }} />
        ),
    })),
  ]

  function handleTourMenuClick({ key }) {
    if (key === 'replay') {
      handleReplayTour()
      return
    }
    if (key.startsWith('mode-')) {
      setTourMode(key.replace('mode-', ''))
    }
  }

  const collapsed = sidebarMode === 'collapsed'
  const sidebarHidden = sidebarMode === 'hidden'
  const isPhoneViewport = useMatchMedia(PHONE_DRAWER_MQ)
  const showLabels = !collapsed || isPhoneViewport
  const selectedNavKey = activeNavKey ?? activeSection
  // El submenú de la sección activa arranca abierto y se abre solo al llegar
  // a ella desde otro lado (un atajo del resumen, la consola de un evento).
  const [openNavKeys, setOpenNavKeys] = useState(() =>
    NAV_CHILDREN[activeSection] ? [activeSection] : [],
  )
  useEffect(() => {
    if (!NAV_CHILDREN[activeSection]) return
    setOpenNavKeys((keys) => (keys.includes(activeSection) ? keys : [...keys, activeSection]))
  }, [activeSection])
  // En el rail los submenús salen como flotante; controlarlos ahí los dejaría
  // abiertos encima del contenido.
  const openKeysProps = showLabels ? { openKeys: openNavKeys, onOpenChange: setOpenNavKeys } : {}

  const navGroups = useMemo(() => {
    let groups
    if (restrictedNav === 'pluUsa') {
      groups = ADMIN_NAV_GROUPS.filter((group) => group.labelKey === 'admin.nav.groups.pluUsa')
    } else if (restrictedNav === 'checkin') {
      groups = ADMIN_NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter(([key]) => key === 'checkin'),
      })).filter((group) => group.items.length > 0)
    } else {
      groups = ADMIN_NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter(([key]) => !HIDDEN_NAV_KEYS.has(key)),
      })).filter((group) => group.items.length > 0)
    }

    if (!Array.isArray(allowedSections) || allowedSections.length === 0) return groups
    const allowed = new Set(allowedSections)
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter(([key]) => allowed.has(key)),
      }))
      .filter((group) => group.items.length > 0)
  }, [allowedSections, restrictedNav])

  // Todas las secciones que esta persona puede abrir, en orden de la barra:
  // alimentan la lista de "Secciones fijadas" y el salto a sección del buscador.
  const reachableItems = useMemo(() => navGroups.flatMap((group) => group.items), [navGroups])
  const reachableKeys = useMemo(() => new Set(reachableItems.map(([key]) => key)), [reachableItems])
  // Una sección fijada que el rol ya no ve no aparece (las preferencias no dan permisos).
  const visiblePinnedKeys = useMemo(
    () => pinnedKeys.filter((key) => key !== PINNED_NAV_KEY && reachableKeys.has(key)),
    [pinnedKeys, reachableKeys],
  )

  const { pinnedItem, scrollGroups } = useMemo(
    () => splitPinnedNav(navGroups, visiblePinnedKeys),
    [navGroups, visiblePinnedKeys],
  )

  const searchSections = useMemo(
    () => reachableItems.map(([key, labelKey]) => ({ key, label: t(labelKey) })),
    [reachableItems, t],
  )

  const pinnedMenuItems = useMemo(
    () => (pinnedItem ? [toMenuItem(pinnedItem, navBadges, t, allowedSections)] : []),
    [pinnedItem, navBadges, t, allowedSections],
  )

  const menuItems = useMemo(() => {
    return scrollGroups.map((group) => ({
      type: 'group',
      label: t(group.labelKey),
      key: group.labelKey,
      children: group.items.map((item) => toMenuItem(item, navBadges, t, allowedSections)),
    }))
  }, [scrollGroups, navBadges, t, allowedSections])

  const canSearchAthletes =
    typeof onSelectAthlete === 'function' &&
    (!Array.isArray(allowedSections) || allowedSections.length === 0 || allowedSections.includes('athletes'))

  const activeLabel = useMemo(() => {
    const match = ADMIN_NAV_GROUPS.flatMap((group) => group.items).find(
      ([key]) => key === activeSection,
    )
    return match?.[1] ? t(match[1]) : t('admin.shell.defaultSection')
  }, [activeSection, t])

  const activeChildLabel = useMemo(() => {
    const [parent, sub] = String(selectedNavKey).split(':')
    const child = sub ? NAV_CHILDREN[parent]?.find(([key]) => key === sub) : null
    return child ? t(child[1]) : null
  }, [selectedNavKey, t])

  // El ícono muestra a dónde lleva el próximo click: expandido → rail →
  // oculto → expandido. Vive en la barra superior (no flotando sobre el borde
  // del sidebar) para que exista también con el menú oculto.
  const panelToggleMeta = useMemo(() => {
    if (sidebarMode === 'expanded')
      return { label: t('admin.shell.collapseSidebar'), icon: PanelLeftClose }
    if (sidebarMode === 'collapsed')
      return { label: t('admin.shell.hideSidebar'), icon: PanelLeft }
    return { label: t('admin.shell.showSidebar'), icon: PanelLeftOpen }
  }, [sidebarMode, t])

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_MODE_STORAGE_KEY, sidebarMode)
      window.localStorage.setItem(
        SIDEBAR_COLLAPSED_STORAGE_KEY,
        sidebarMode === 'expanded' ? '0' : '1',
      )
    } catch {}
  }, [sidebarMode])

  function handleSectionChange(key) {
    onSectionChange(key)
    setSidebarOpen(false)
  }

  // Lo que se puede fijar: toda sección visible salvo Resumen, que ya está anclado.
  const pinnableItems = reachableItems.filter(([key]) => key !== PINNED_NAV_KEY)
  const pinnedFull = visiblePinnedKeys.length >= MAX_PINNED_SECTIONS

  const prefsPanel = (
    <div className="admin-prefs" role="group" aria-labelledby={prefsTitleId}>
      <div className="admin-prefs__head">
        <p id={prefsTitleId} className="admin-prefs__title">
          {t('admin.prefs.title')}
        </p>
        <p className="admin-prefs__hint">{t('admin.prefs.hint')}</p>
      </div>

      {!isPhoneViewport && (
        <div className="admin-prefs__row">
          <span className="admin-prefs__label" id={`${prefsTitleId}-sidebar`}>
            {t('admin.prefs.sidebar')}
          </span>
          <Segmented
            block
            size="small"
            aria-labelledby={`${prefsTitleId}-sidebar`}
            value={sidebarMode}
            onChange={setSidebarMode}
            options={[
              { value: 'expanded', label: t('admin.prefs.sidebarExpanded') },
              { value: 'collapsed', label: t('admin.prefs.sidebarCollapsed') },
              { value: 'hidden', label: t('admin.prefs.sidebarHidden') },
            ]}
          />
        </div>
      )}

      {/* En el teléfono el idioma vive acá: la cabecera no tiene ancho para
          cuatro controles al lado del título (en "Roles y permisos" la ayuda
          quedaba cortada fuera de la pantalla). */}
      {isPhoneViewport ? (
        <div className="admin-prefs__row">
          <span className="admin-prefs__label">{t('locale.label')}</span>
          <LanguageToggle compact variant="segment" />
        </div>
      ) : null}

      <div className="admin-prefs__row">
        <span className="admin-prefs__label" id={`${prefsTitleId}-density`}>
          {t('admin.prefs.density')}
        </span>
        <Segmented
          block
          size="small"
          aria-labelledby={`${prefsTitleId}-density`}
          value={density}
          onChange={changeDensity}
          options={[
            { value: 'auto', label: t('admin.prefs.densityAuto') },
            { value: 'compact', label: t('admin.prefs.densityCompact') },
            { value: 'comfortable', label: t('admin.prefs.densityComfortable') },
          ]}
        />
        <p className="admin-prefs__hint">{t('admin.prefs.densityHint')}</p>
      </div>

      {pinnableItems.length > 0 && (
        <div className="admin-prefs__row">
          <span className="admin-prefs__label" id={`${prefsTitleId}-pinned`}>
            {t('admin.prefs.pinned')}
          </span>
          <p className="admin-prefs__hint" aria-live="polite">
            {pinnedFull
              ? t('admin.prefs.pinnedFull', { max: MAX_PINNED_SECTIONS })
              : t('admin.prefs.pinnedHint', { max: MAX_PINNED_SECTIONS })}
          </p>
          <ul className="admin-prefs__pins" aria-labelledby={`${prefsTitleId}-pinned`}>
            {pinnableItems.map(([key, labelKey, iconName]) => {
              const Icon = ICONS[iconName]
              const isPinned = visiblePinnedKeys.includes(key)
              return (
                <li key={key}>
                  <button
                    type="button"
                    className="admin-prefs__pin"
                    aria-pressed={isPinned}
                    disabled={!isPinned && pinnedFull}
                    onClick={() => togglePinned(key)}
                  >
                    <Icon size={15} strokeWidth={1.5} aria-hidden />
                    <span className="admin-prefs__pin-label">{t(labelKey)}</span>
                    <Pin size={14} strokeWidth={1.5} className="admin-prefs__pin-mark" aria-hidden />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <button type="button" className="admin-prefs__reset" onClick={resetPreferences}>
        <RotateCcw size={14} strokeWidth={1.5} aria-hidden />
        {t('admin.prefs.reset')}
      </button>
    </div>
  )

  const PanelToggleIcon = panelToggleMeta.icon
  const accountLabel = accountName || roleLabel
  const accountContent = (
    <>
      <span className="admin-shell__avatar" aria-hidden>
        {initials(accountLabel)}
      </span>
      {showLabels && (
        <span className="admin-shell__account-copy">
          <span className="admin-shell__account-name">{roleLabel}</span>
          <span className="admin-shell__account-hint">
            {onOpenAccount ? t('staffAccount.dialogEyebrow') : t('admin.shell.activeProfile')}
          </span>
        </span>
      )}
      {showLabels && onOpenAccount ? (
        <ChevronRight size={14} strokeWidth={1.5} className="admin-shell__account-chevron" aria-hidden />
      ) : null}
    </>
  )

  const sidebarContent = (
    <div className="admin-shell__sidebar-inner">
      <div className="admin-shell__brand">
        <span className="admin-shell__brand-mark">
          <BrandLogo variant="argentina" height={26} />
        </span>
        {showLabels && (
          <div className="admin-shell__brand-copy">
            <span className="admin-shell__brand-name">{t('brand.name')}</span>
            <span className="admin-shell__brand-subtitle">
              {restrictedNav === 'pluUsa'
                ? t('admin.shell.brandTagPartner')
                : restrictedNav === 'checkin'
                  ? t('admin.shell.brandSubtitleSecurity')
                  : t('admin.shell.brandTag')}
            </span>
          </div>
        )}
      </div>

      <div className="admin-shell__nav-body" data-tour="admin-nav">
        {pinnedMenuItems.length > 0 && (
          <div className="admin-shell__nav-pin">
            <Menu
              className="admin-shell__pin-menu"
              mode="inline"
              inlineCollapsed={!showLabels}
              selectedKeys={[selectedNavKey]}
              items={pinnedMenuItems}
              onClick={({ key }) => handleSectionChange(key)}
            />
          </div>
        )}
        <div className="admin-shell__nav-scroll">
          <Menu
            className="admin-shell__scroll-menu"
            mode="inline"
            inlineCollapsed={!showLabels}
            selectedKeys={[selectedNavKey]}
            {...openKeysProps}
            items={menuItems}
            onClick={({ key }) => handleSectionChange(key)}
          />
        </div>
      </div>

      <div className="admin-shell__footer">
        {onOpenAccount ? (
          <button
            type="button"
            className="admin-shell__account"
            onClick={onOpenAccount}
            title={!showLabels ? `${roleLabel} · ${t('staffAccount.dialogEyebrow')}` : undefined}
            aria-label={`${roleLabel} · ${t('staffAccount.dialogEyebrow')}`}
          >
            {accountContent}
          </button>
        ) : (
          <div className="admin-shell__account admin-shell__account--static">{accountContent}</div>
        )}
        {onOpenProfile ? (
          <button
            type="button"
            className="admin-shell__exit"
            onClick={onOpenProfile}
            title={!showLabels ? t('admin.shell.openProfile') : undefined}
            aria-label={t('admin.shell.openProfile')}
          >
            <IdCard size={16} strokeWidth={1.5} aria-hidden />
            {showLabels && <span>{t('admin.shell.openProfile')}</span>}
          </button>
        ) : null}
        <button
          type="button"
          className="admin-shell__exit"
          onClick={onExit}
          title={!showLabels ? t('admin.shell.exit') : undefined}
          aria-label={t('admin.shell.exit')}
        >
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
          {showLabels && <span>{t('admin.shell.exit')}</span>}
        </button>
      </div>
    </div>
  )

  return (
    <Layout
      className={`admin-shell${sidebarHidden ? ' admin-shell--sidebar-hidden' : ''}${collapsed && !isPhoneViewport ? ' admin-shell--collapsed' : ''}`}
      data-density={density}
    >
      <a className="admin-shell__skip-link" href="#admin-main-content">
        {t('admin.shell.skipToContent')}
      </a>
      {!isPhoneViewport && !sidebarHidden && (
        <Sider
          trigger={null}
          collapsible
          collapsed={collapsed}
          width={SIDEBAR_WIDTH}
          collapsedWidth={SIDEBAR_RAIL_WIDTH}
          className="admin-shell__sidebar-component"
        >
          {sidebarContent}
        </Sider>
      )}

      {isPhoneViewport && (
        <Drawer
          placement="left"
          onClose={() => setSidebarOpen(false)}
          open={sidebarOpen}
          closable={false}
          styles={{
            body: { padding: 0, height: '100%', display: 'flex', flexDirection: 'column' },
          }}
          size={SIDEBAR_WIDTH + 12}
          className="admin-shell__drawer"
        >
          {sidebarContent}
        </Drawer>
      )}

      <Layout className="admin-shell__main">
        <Header className="admin-shell__header">
          <div className="admin-shell__header-lead">
            {isPhoneViewport ? (
              <button
                type="button"
                className="admin-shell__icon-button"
                onClick={() => setSidebarOpen(true)}
                aria-label={t('admin.shell.showSidebar')}
              >
                <MenuIcon size={18} strokeWidth={1.5} aria-hidden />
              </button>
            ) : (
              <button
                type="button"
                className="admin-shell__icon-button"
                onClick={() => setSidebarMode(nextSidebarMode(sidebarMode))}
                title={panelToggleMeta.label}
                aria-label={panelToggleMeta.label}
              >
                <PanelToggleIcon size={18} strokeWidth={1.5} aria-hidden />
              </button>
            )}
            <div className="admin-shell__header-copy">
              <nav
                className="admin-shell__breadcrumb"
                aria-label={t('admin.shell.breadcrumbAria')}
              >
                <ol className="admin-shell__breadcrumb-list">
                  <li className="admin-shell__breadcrumb-item">
                    {t('admin.shell.breadcrumbRoot')}
                  </li>
                  {activeChildLabel ? (
                    <>
                      <li className="admin-shell__breadcrumb-item">{activeLabel}</li>
                      <li className="admin-shell__breadcrumb-item" aria-current="page">
                        {activeChildLabel}
                      </li>
                    </>
                  ) : (
                    <li className="admin-shell__breadcrumb-item" aria-current="page">
                      {activeLabel}
                    </li>
                  )}
                </ol>
              </nav>
            </div>
          </div>

          {!isPhoneViewport && (canSearchAthletes || searchSections.length > 1) ? (
            <div className="admin-shell__header-search">
              <AdminGlobalSearch
                sections={searchSections}
                onSelectSection={handleSectionChange}
                athletes={canSearchAthletes ? athletes : []}
                events={canSearchAthletes ? events : []}
                onSelectAthlete={canSearchAthletes ? onSelectAthlete : undefined}
                onSelectEvent={canSearchAthletes ? onSelectEvent : undefined}
                onSearchPayments={onSearchPayments}
                onSelectPayment={onSelectPayment}
              />
            </div>
          ) : null}

          <div className="admin-shell__header-actions">
            {isPhoneViewport ? null : <LanguageToggle compact variant="segment" />}
            <ThemeToggle compact />
            <Popover
              content={prefsPanel}
              trigger="click"
              placement="bottomRight"
              open={prefsOpen}
              onOpenChange={setPrefsOpen}
              classNames={{ root: 'admin-prefs-popover' }}
              arrow={false}
            >
              <button
                type="button"
                className="admin-shell__icon-button"
                aria-label={t('admin.shell.prefsAria')}
                aria-expanded={prefsOpen}
                title={t('admin.prefs.open')}
              >
                <SlidersHorizontal size={18} strokeWidth={1.5} aria-hidden />
              </button>
            </Popover>
            <Dropdown
              menu={{ items: tourMenuItems, onClick: handleTourMenuClick }}
              trigger={['click']}
              placement="bottomRight"
            >
              <button
                type="button"
                className="admin-shell__icon-button"
                aria-label={t('admin.tour.startAria')}
                data-tour="admin-help"
              >
                <HelpCircle size={18} strokeWidth={1.5} aria-hidden />
              </button>
            </Dropdown>
          </div>
        </Header>
        <Content id="admin-main-content" tabIndex={-1} className="admin-shell__content">
          {children}
        </Content>
      </Layout>
    </Layout>
  )
}
