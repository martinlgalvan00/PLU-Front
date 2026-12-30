import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, LayoutGroup, m } from 'motion/react'
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  ChevronDown,
  CircleHelp,
  FolderOpen,
  Handshake,
  IdCard,
  ListChecks,
  LogOut,
  Mail,
  Medal,
  Scale,
  ShoppingBag,
  Target,
  Trophy,
  UsersRound,
  X,
  LayoutDashboard,
  Bell,
} from 'lucide-react'
import { PUBLIC_NAVIGATION } from '../../lib/constants.js'
import {
  getCompetitionNavEventKey,
  getFeaturedEventDestination,
} from '../../lib/eventNavigation.js'
import {
  formatDayMonth,
  initials,
  sessionDisplayName,
  sessionInitial,
  sessionPhotoUrl,
} from '../../lib/format.js'
import { canViewAdmin, hasAccountSession, resolveSessionIdentity } from '../../lib/roles.js'
import { hasCurrentMembership } from '../../services/membershipService.js'
import { useHeaderScroll } from '../../hooks/useMotion.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { MOTION_DURATION, MOTION_EASE, MOTION_STAGGER } from '../../motion/tokens.ts'
import BrandLogo from '../ui/BrandLogo.jsx'
import LanguageToggle from '../ui/LanguageToggle.jsx'
import ThemeToggle from '../ui/ThemeToggle.jsx'
import NoticeCenter from './NoticeCenter.jsx'
import {
  MOBILE_MENU_TOGGLE_EVENT,
  announceMobileMenuState,
} from '../../lib/mobileMenu.js'

const NAV_ICON = {
  book: BookOpen,
  calendar: CalendarDays,
  community: UsersRound,
  help: CircleHelp,
  mail: Mail,
  member: IdCard,
  national: Medal,
  resources: FolderOpen,
  results: ListChecks,
  records: Scale,
  shop: ShoppingBag,
  sponsors: Handshake,
  standards: Target,
  trophy: Trophy,
}

const COMPETITION_NAVIGATION = PUBLIC_NAVIGATION.primary.find(({ key }) => key === 'competition')
const MORE_NAVIGATION = PUBLIC_NAVIGATION.primary.find(({ key }) => key === 'more')

function getVisibleTrigger(...elements) {
  const present = elements.filter(Boolean)
  return (
    present.find((el) => {
      const { width, height } = el.getBoundingClientRect()
      return width > 0 && height > 0
    }) ??
    present[0] ??
    null
  )
}

const PROFILE_MENU_MAX_WIDTH = 272
// Mismo ancho que .plu-notice-menu en institutional-shell.css.
const NOTICE_MENU_MAX_WIDTH = 360
const PROFILE_MENU_GUTTER = 12
/** Mismo corte que el chrome mobile de `.plu-global-nav` (cluster + avatar). */
const PROFILE_MENU_CENTER_MAX_WIDTH = 799

const NOTICE_FIELD_KEYS = {
  phone: 'account.personalData.phone',
  city: 'account.personalData.city',
  province: 'account.personalData.province',
  streetAddress: 'account.personalData.streetAddress',
  postalCode: 'account.personalData.postalCode',
  email: 'account.personalData.email',
  gym: 'account.personalData.gym',
  sex: 'account.personalData.sex',
  division: 'account.personalData.division',
  category: 'account.personalData.category',
  estimatedWeight: 'account.personalData.estimatedWeight',
  fullName: 'account.personalData.fullName',
  birthDate: 'account.personalData.birthDate',
  country: 'pages.register.country',
  emergencyContactName: 'account.personalData.emergencyName',
  emergencyContactPhone: 'account.personalData.emergencyPhone',
}

function noticeFieldLabels(notice, t) {
  return (notice?.missingFields ?? [])
    .map((field) => t(NOTICE_FIELD_KEYS[field] ?? field))
    .filter(Boolean)
    .join(', ')
}

function computeProfileMenuPosition(rect, viewportWidth, maxWidth = PROFILE_MENU_MAX_WIDTH) {
  const menuWidth = Math.min(maxWidth, viewportWidth - PROFILE_MENU_GUTTER * 2)
  const top = Math.round(rect.bottom + 10)
  const shouldCenter = viewportWidth <= PROFILE_MENU_CENTER_MAX_WIDTH
  const left = shouldCenter
    ? Math.round((viewportWidth - menuWidth) / 2)
    : Math.round(
        Math.min(
          Math.max(PROFILE_MENU_GUTTER, rect.right - menuWidth),
          viewportWidth - menuWidth - PROFILE_MENU_GUTTER,
        ),
      )

  return { top, left }
}

/**
 * Línea utilitaria horizontal del drawer (Reglamento vive acá, no en el top-level).
 * Mismo set y orden que el grupo "Más" de desktop (`PUBLIC_NAVIGATION`) — Comunidad
 * y Recursos deben estar acá también, si no un usuario mobile solo los encuentra
 * bajando hasta el footer.
 */
const DRAWER_SECONDARY = [
  { key: 'rulebook', labelKey: 'nav.rulebook' },
  { key: 'team', labelKey: 'nav.team' },
  { key: 'sponsors', labelKey: 'nav.sponsors' },
  { key: 'standards', labelKey: 'nav.standards' },
  { key: 'community', labelKey: 'nav.community' },
  { key: 'staffApplication', labelKey: 'nav.staffApplication' },
  { key: 'resources', labelKey: 'nav.resources' },
  { key: 'faq', labelKey: 'nav.faq' },
  { key: 'contact', labelKey: 'nav.contact' },
]

function mapNavGroupItems(group, { activeView, t }) {
  return {
    label: t(group.labelKey),
    items: group.items.map((item) => ({
      ...item,
      icon: NAV_ICON[item.icon],
      label: t(item.labelKey),
      hint: t(item.hintKey),
      active: activeView === item.key,
    })),
  }
}

function navEventHint(event, locale) {
  const iso = event?.dateISO ?? String(event?.startsAt ?? '').slice(0, 10)
  if (iso) return formatDayMonth(iso, locale)
  return event?.date ?? ''
}

function resolveCompetitionNavEvents(navEvents, latestEvent) {
  if (Array.isArray(navEvents) && navEvents.length > 0) return navEvents
  return latestEvent?.slug ? [latestEvent] : []
}

function buildCompetitionNavItems(navEvents, { activeView, activeEventSlug, locale, t }) {
  const calendar = {
    key: 'events',
    icon: NAV_ICON.calendar,
    label: t('nav.calendarOfficial'),
    hint: t('nav.calendarHint'),
    active: activeView === 'events' && !activeEventSlug,
    destination: { view: 'events', options: {} },
  }

  const national = {
    key: 'national',
    icon: NAV_ICON.national,
    label: t('nav.national'),
    hint: t('nav.nationalHint'),
    active: activeView === 'national',
    destination: { view: 'national', options: {} },
  }

  const eventItems = navEvents.map((event, index) => {
    const destination = getFeaturedEventDestination(event)
    const slug = destination.options?.eventSlug
    return {
      key: getCompetitionNavEventKey(event) ?? `event:${index}`,
      icon: NAV_ICON.trophy,
      featured: index === 0,
      label: event.title || t('nav.pitbull'),
      hint:
        index === 0
          ? t('nav.eventPrimaryHint', { date: navEventHint(event, locale) })
          : t('nav.eventNextHint', { date: navEventHint(event, locale) }),
      active: activeView === destination.view && Boolean(slug) && activeEventSlug === slug,
      destination,
    }
  })

  return [calendar, national, ...eventItems]
}

/** Calendario y Nacional son accesos fijos; el resto son eventos puntuales. */
const FIXED_COMPETITION_KEYS = new Set(['events', 'national'])

/**
 * Intro del header (ver "Header · intro" en institutional-shell.css): la
 * secuencia completa —la cápsula que nace del sello— pasa una vez por sesión
 * de navegador; después, un fundido corto. Se decide a nivel módulo y una sola
 * vez por carga: el doble render de StrictMode o un remonte del header (pasar
 * por el panel y volver) no la repiten ni la apagan a mitad de camino.
 */
const HEADER_INTRO_KEY = 'plu:header-intro'
let headerIntroMode = null

function resolveHeaderIntro() {
  if (headerIntroMode) return headerIntroMode
  let seen = false
  try {
    seen = window.sessionStorage.getItem(HEADER_INTRO_KEY) === '1'
    window.sessionStorage.setItem(HEADER_INTRO_KEY, '1')
  } catch {
    // Sin storage (modo privado estricto): se trata como primera visita.
  }
  headerIntroMode = seen ? 'quiet' : 'full'
  return headerIntroMode
}

function SharedActiveIndicator() {
  const { reducedMotion } = useMotionConfig()

  return (
    <m.span
      className="plu-global-nav__indicator"
      layoutId="plu-public-nav-active-indicator"
      aria-hidden
      transition={
        reducedMotion
          ? { duration: 0.01 }
          : { duration: MOTION_DURATION.base, ease: MOTION_EASE.out }
      }
    />
  )
}

/** Hairline dorado compartido: viaje entre links vía layoutId; fade al salir del rail. */
function NavHoverPill({ show }) {
  const { reducedMotion } = useMotionConfig()

  return (
    <AnimatePresence initial={false}>
      {show ? (
        <m.span
          key="plu-nav-hover-pill"
          layoutId="plu-nav-hover-pill"
          className="plu-global-nav__hover-pill"
          aria-hidden
          initial={false}
          animate={{ opacity: 1 }}
          exit={{
            opacity: 0,
            transition: {
              duration: reducedMotion ? 0.01 : MOTION_DURATION.instant,
              ease: MOTION_EASE.standard,
            },
          }}
          transition={
            reducedMotion
              ? { duration: 0.01 }
              : { duration: MOTION_DURATION.fast, ease: MOTION_EASE.out }
          }
        />
      ) : null}
    </AnimatePresence>
  )
}

function NavLink({
  active,
  hovered,
  children,
  icon: Icon,
  onClick,
  onHover,
  preloadView,
  tone = 'default',
}) {
  return (
    <button
      type="button"
      data-preload-view={preloadView}
      className={`plu-global-nav__link${tone !== 'default' ? ` plu-global-nav__link--${tone}` : ''}${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      onMouseEnter={onHover}
      onFocus={onHover}
    >
      <NavHoverPill show={hovered} />
      <span className="plu-global-nav__link-content">
        {Icon ? <Icon className="plu-global-nav__link-icon" size={14} aria-hidden /> : null}
        {children}
      </span>
      {active ? <SharedActiveIndicator /> : null}
    </button>
  )
}

function NavDropdownItem({
  active = false,
  className = '',
  description,
  icon: Icon,
  label,
  onClick,
  preloadView,
  tone = 'default',
}) {
  const itemClassName = `plu-nav-menu__item plu-nav-menu__item--${tone}${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`

  return (
    <button
      type="button"
      role="menuitem"
      data-preload-view={preloadView}
      className={itemClassName}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      {Icon ? (
        <span className="plu-nav-menu__icon">
          <Icon size={17} aria-hidden />
        </span>
      ) : null}
      <span className="plu-nav-menu__copy">
        <strong>{label}</strong>
        {description ? <small>{description}</small> : null}
      </span>
      <ArrowRight className="plu-nav-menu__item-arrow" size={14} aria-hidden />
    </button>
  )
}

function CompetitionEventList({ items, onSelect, t }) {
  if (items.length === 0) return null

  return (
    <section className="plu-competition-menu" aria-label={t('nav.competitionEvents')}>
      <header className="plu-competition-menu__head">
        <p>{t('nav.competitionEvents')}</p>
      </header>
      <div className="plu-competition-menu__track">
        {items.map((navItem) => (
          <NavDropdownItem
            key={navItem.key}
            active={navItem.active}
            className="plu-competition-menu__slide"
            description={navItem.hint}
            icon={navItem.icon}
            label={navItem.label}
            tone={navItem.featured ? 'featured' : 'default'}
            preloadView={navItem.destination?.view ?? navItem.key}
            onClick={() => onSelect(navItem)}
          />
        ))}
      </div>
    </section>
  )
}

function NavDropdown({
  active,
  hovered,
  onHover,
  children,
  label,
  menuId,
  open,
  onClose,
  onToggle,
  variant = 'compact',
  secondary = false,
}) {
  const rootRef = useRef(null)
  const menuRef = useRef(null)
  const triggerRef = useRef(null)
  const { reducedMotion } = useMotionConfig()

  useEffect(() => {
    if (!open) return undefined
    function onPointerDown(event) {
      if (!rootRef.current?.contains(event.target)) onClose()
    }
    function onFocusIn(event) {
      if (!rootRef.current?.contains(event.target)) onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('focusin', onFocusIn)
    }
  }, [open, onClose])

  function handleMenuKeyDown(event) {
    if (event.key === 'Escape') onClose()
  }

  function focusItem(index) {
    const focusable = menuRef.current?.querySelectorAll('[role="menuitem"]')
    if (!focusable?.length) return
    if (index === -1) focusable[focusable.length - 1].focus()
    else focusable[index].focus()
  }

  function handleTriggerKeyDown(event) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!open) onToggle()
      setTimeout(() => focusItem(0), 0)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) onToggle()
      setTimeout(() => focusItem(-1), 0)
    } else if (event.key === 'Home') {
      event.preventDefault()
      focusItem(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      focusItem(-1)
    }
  }

  /* Shell CSS lleva translate X (-50%); Motion anima opacity + y sin pelear el eje. */
  const panelVariants = {
    hidden: { opacity: 0, y: reducedMotion ? 0 : 6 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        duration: reducedMotion ? 0.01 : MOTION_DURATION.base,
        ease: MOTION_EASE.cinematic,
      },
    },
    exit: {
      opacity: 0,
      y: reducedMotion ? 0 : 4,
      transition: {
        duration: reducedMotion ? 0.01 : MOTION_DURATION.instant,
        ease: MOTION_EASE.standard,
      },
    },
  }

  return (
    <div
      className={`plu-global-nav__dropdown${secondary ? ' plu-global-nav__dropdown--secondary' : ''}`}
      data-open={open || undefined}
      ref={rootRef}
    >
      <button
        type="button"
        id={`${menuId}-trigger`}
        className={`plu-global-nav__link plu-global-nav__trigger${active ? ' is-active' : ''}${open ? ' is-open' : ''}`}
        aria-controls={menuId}
        aria-current={active ? 'page' : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        ref={triggerRef}
        onClick={onToggle}
        onKeyDown={handleTriggerKeyDown}
        onMouseEnter={onHover}
        onFocus={onHover}
      >
        <NavHoverPill show={hovered} />
        <span className="plu-global-nav__link-content">
          {label}
          <ChevronDown size={13} aria-hidden className="plu-global-nav__chevron" />
        </span>
        {active ? <SharedActiveIndicator /> : null}
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <m.div
            key={menuId}
            className={`plu-nav-menu-shell plu-nav-menu-shell--${variant}`}
            initial="hidden"
            animate="visible"
            exit="exit"
            variants={panelVariants}
          >
            <div
              className={`plu-nav-menu plu-nav-menu--${variant}`}
              id={menuId}
              ref={menuRef}
              role="menu"
              aria-labelledby={`${menuId}-trigger`}
              onKeyDown={handleMenuKeyDown}
            >
              {children}
            </div>
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}

function DrawerRowIndicator() {
  const { reducedMotion } = useMotionConfig()

  return (
    <m.span
      className="plu-drawer__row-indicator"
      layoutId="plu-drawer-active-indicator"
      aria-hidden
      transition={
        reducedMotion
          ? { duration: 0.01 }
          : { duration: MOTION_DURATION.base, ease: MOTION_EASE.out }
      }
    />
  )
}

function DrawerRow({
  active = false,
  children,
  delay = 0,
  description,
  feature = false,
  icon: Icon,
  iconSize,
  indent = false,
  onClick,
  reveal = true,
  tone = 'neutral',
}) {
  const { reducedMotion } = useMotionConfig()
  const motionProps = reveal
    ? {
        initial: reducedMotion ? false : { opacity: 0, y: 8 },
        animate: { opacity: 1, y: 0 },
        transition: {
          duration: reducedMotion ? 0.01 : MOTION_DURATION.base,
          ease: MOTION_EASE.out,
          delay: reducedMotion ? 0 : Math.min(delay, MOTION_STAGGER.stepFast * 2),
        },
      }
    : {}

  return (
    <m.button
      type="button"
      className={`plu-drawer__row${indent ? ' plu-drawer__row--indent' : ''}${feature ? ' plu-drawer__row--feature' : ''}${Icon ? '' : ' plu-drawer__row--flush'}${tone !== 'neutral' ? ` plu-drawer__row--${tone}` : ''}${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      {...motionProps}
    >
      {Icon ? (
        <Icon
          className="plu-drawer__row-icon"
          size={iconSize ?? (indent ? 16 : 20)}
          strokeWidth={1.6}
          aria-hidden
        />
      ) : null}
      <span className="plu-drawer__row-copy">
        <strong>{children}</strong>
        {description ? <small>{description}</small> : null}
      </span>
      <ArrowRight className="plu-drawer__row-arrow" size={indent ? 13 : 14} aria-hidden />
      {active ? <DrawerRowIndicator /> : null}
    </m.button>
  )
}

export default function NavbarPublic({
  activeEventSlug = null,
  activeView,
  latestEvent,
  navEvents = [],
  memberships = [],
  onLogout,
  onNavigate,
  session,
  sessionPending = false,
  profileNotice = null,
  profileNoticeUnread = false,
  onReadProfileNotice,
  // "¿Quién es tu entrenador/a?" sin responder: suma un punto a la campana
  // hasta que la responda (no se marca como leída: se resuelve respondiendo).
  coachQuestionPending = false,
  // Temporadas sin talle de remera elegido: igual que la anterior, se resuelve
  // eligiendo y no por haberla leído.
  shirtSeasons = [],
}) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [introMode] = useState(resolveHeaderIntro)
  // Montado una vez, un header nuevo en esta misma carga entra con el fundido.
  useEffect(() => {
    headerIntroMode = 'quiet'
  }, [])
  const [dropdown, setDropdown] = useState(null)
  const [hoveredNav, setHoveredNav] = useState(null)
  const shellRef = useRef(null)
  const drawerRef = useRef(null)
  const closeRef = useRef(null)
  const menuButtonRef = useRef(null)
  const profileMenuRef = useRef(null)
  const profileTriggerRef = useRef(null)
  const mobileProfileTriggerRef = useRef(null)
  const noticeMenuRef = useRef(null)
  const noticeTriggerRef = useRef(null)
  const mobileNoticeTriggerRef = useRef(null)
  const [profileMenuPos, setProfileMenuPos] = useState(null)
  const restoreDrawerFocusRef = useRef(true)
  // Quién abrió el menú cuando no fue la hamburguesa (la pestaña "Más" de la
  // barra inferior): ahí vuelve el foco al cerrarlo.
  const drawerReturnFocusRef = useRef(null)
  const suppressScrollRestoreRef = useRef(false)
  /* Morph compositor (~140px, cuantizado 24 pasos). La clase compacta
     coincide con el final del fade: la histeresis cabe en el tramo en el
     que el wordmark ya está en opacidad 0, así el ancho abre sin un segundo
     salto. */
  const { scrolled } = useHeaderScroll(shellRef, {
    autoHide: false,
    range: 140,
    threshold: 140,
    hysteresis: 8,
    steps: 24,
  })
  const { reducedMotion } = useMotionConfig()
  const { locale, t } = useI18n()

  const adminSession = canViewAdmin(session)
  const athleteWithStaffBridge = session?.role === 'athlete_plu' && session?.staffAvailable
  const sessionIdentity = resolveSessionIdentity(session)
  const sessionRoleEyebrow =
    sessionIdentity.mode === 'admin'
      ? (sessionIdentity.roleLabel ?? t('nav.roleAdmin'))
      : t('nav.roleAthlete')
  const hasAccount = hasAccountSession(session)
  const sessionFullName = hasAccount ? sessionDisplayName(session) : ''
  const sessionInitialLetter = hasAccount ? sessionInitial(session) : ''
  const sessionPhoto = hasAccount ? sessionPhotoUrl(session) : ''
  const hasActiveMembership =
    session?.role === 'athlete_plu' && hasCurrentMembership(memberships, session.athleteId)
  const checkoutFocus = activeView === 'competition' || activeView === 'register'
  const showNoticeBell = hasAccount
  const competitionActive = Boolean(COMPETITION_NAVIGATION?.views?.includes(activeView))
  const moreActive = Boolean(MORE_NAVIGATION?.views?.includes(activeView))
  const competitionEvents = resolveCompetitionNavEvents(navEvents, latestEvent)
  const competitionItems = buildCompetitionNavItems(competitionEvents, {
    activeView,
    activeEventSlug,
    locale,
    t,
  })

  const moreGroups = (MORE_NAVIGATION?.groups ?? []).map((group) =>
    mapNavGroupItems(group, { activeView, t }),
  )

  function navigateNavItem(item) {
    if (item.destination) {
      go(item.destination.view, item.destination.options)
      return
    }
    go(item.key)
  }

  const drawerSecondary = DRAWER_SECONDARY.map((item) => ({
    ...item,
    label: t(item.labelKey),
    active: activeView === item.key,
  }))

  function go(view, options = {}) {
    restoreDrawerFocusRef.current = false
    if (drawerOpen) suppressScrollRestoreRef.current = true
    // Misma página: volver arriba con suavidad es la respuesta al clic. Otra
    // página: App sube en seco detrás del fundido (RouteTransition); un scroll
    // suave acá arrastraba la saliente y la entrante durante ~700ms.
    const samePage = view === activeView && !options?.eventSlug
    onNavigate?.(view, options)
    setDrawerOpen(false)
    setDropdown(null)
    if (samePage) window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' })
  }

  function toggleProfileMenu() {
    setDropdown((current) => (current === 'profile' ? null : 'profile'))
  }

  function toggleNoticeMenu() {
    setDropdown((current) => (current === 'notices' ? null : 'notices'))
  }

  function handleLogout() {
    setDropdown(null)
    closeDrawer(false)
    onLogout?.()
  }

  function closeDrawer(restoreFocus = true) {
    restoreDrawerFocusRef.current = restoreFocus
    suppressScrollRestoreRef.current = false
    setDrawerOpen(false)
  }

  function openDrawer() {
    restoreDrawerFocusRef.current = true
    suppressScrollRestoreRef.current = false
    setDropdown(null)
    setDrawerOpen(true)
  }

  useEffect(() => {
    if (!drawerOpen) return undefined

    const html = document.documentElement
    const { body } = document
    const scrollY = window.scrollY
    const previous = {
      htmlOverflow: html.style.overflow,
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyLeft: body.style.left,
      bodyRight: body.style.right,
      bodyWidth: body.style.width,
    }
    const backgroundNodes = Array.from(shellRef.current?.parentElement?.children ?? [])
      .filter((node) => node !== shellRef.current)
      .map((node) => ({ inert: node.inert, node }))

    html.classList.add('plu-drawer-open')
    html.style.overflow = 'hidden'
    html.style.overscrollBehavior = 'none'
    body.style.overflow = 'hidden'
    body.style.overscrollBehavior = 'none'
    body.style.position = 'fixed'
    body.style.top = `-${scrollY}px`
    body.style.left = '0'
    body.style.right = '0'
    body.style.width = '100%'
    backgroundNodes.forEach(({ node }) => {
      node.inert = true
    })
    const focusFrame = window.requestAnimationFrame(() => closeRef.current?.focus())

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeDrawer(true)
        return
      }
      if (event.key !== 'Tab') return
      const focusable = drawerRef.current?.querySelectorAll(
        'a[href], button:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )
      if (!focusable?.length) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      html.classList.remove('plu-drawer-open')
      html.style.overflow = previous.htmlOverflow
      html.style.overscrollBehavior = previous.htmlOverscroll
      body.style.overflow = previous.bodyOverflow
      body.style.overscrollBehavior = previous.bodyOverscroll
      body.style.position = previous.bodyPosition
      body.style.top = previous.bodyTop
      body.style.left = previous.bodyLeft
      body.style.right = previous.bodyRight
      body.style.width = previous.bodyWidth
      const skipRestore = suppressScrollRestoreRef.current
      suppressScrollRestoreRef.current = false
      window.scrollTo(0, skipRestore ? 0 : scrollY)
      backgroundNodes.forEach(({ inert, node }) => {
        node.inert = inert
      })
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [drawerOpen])

  function handleDrawerExitComplete() {
    const returnTo = drawerReturnFocusRef.current
    drawerReturnFocusRef.current = null
    if (!restoreDrawerFocusRef.current) return
    if (returnTo?.isConnected) returnTo.focus()
    else menuButtonRef.current?.focus()
  }

  // La pestaña "Más" de la barra inferior abre este mismo menú.
  const toggleFromTabBarRef = useRef(null)
  toggleFromTabBarRef.current = (trigger) => {
    if (drawerOpen) {
      closeDrawer(true)
      return
    }
    drawerReturnFocusRef.current = trigger
    openDrawer()
  }

  useEffect(() => {
    function onToggle(event) {
      toggleFromTabBarRef.current?.(event.detail?.trigger ?? null)
    }
    window.addEventListener(MOBILE_MENU_TOGGLE_EVENT, onToggle)
    return () => window.removeEventListener(MOBILE_MENU_TOGGLE_EVENT, onToggle)
  }, [])

  useEffect(() => {
    announceMobileMenuState(drawerOpen)
  }, [drawerOpen])

  useEffect(() => {
    function onEscape(event) {
      if (event.key === 'Escape') setDropdown(null)
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [])

  useLayoutEffect(() => {
    if (dropdown !== 'profile' && dropdown !== 'notices') {
      setProfileMenuPos(null)
      return undefined
    }

    function updatePosition() {
      const trigger =
        dropdown === 'notices'
          ? getVisibleTrigger(mobileNoticeTriggerRef.current, noticeTriggerRef.current)
          : getVisibleTrigger(mobileProfileTriggerRef.current, profileTriggerRef.current)
      if (!trigger) return
      setProfileMenuPos(
        computeProfileMenuPosition(
          trigger.getBoundingClientRect(),
          window.innerWidth,
          dropdown === 'notices' ? NOTICE_MENU_MAX_WIDTH : PROFILE_MENU_MAX_WIDTH,
        ),
      )
    }

    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [dropdown])

  useEffect(() => {
    if (dropdown !== 'profile' && dropdown !== 'notices') return undefined
    function isInMenuUi(target) {
      return Boolean(
        profileTriggerRef.current?.contains(target) ||
        mobileProfileTriggerRef.current?.contains(target) ||
        profileMenuRef.current?.contains(target) ||
        noticeTriggerRef.current?.contains(target) ||
        mobileNoticeTriggerRef.current?.contains(target) ||
        noticeMenuRef.current?.contains(target),
      )
    }
    function handlePointerDown(event) {
      if (!isInMenuUi(event.target)) setDropdown(null)
    }
    function handleFocusIn(event) {
      if (!isInMenuUi(event.target)) setDropdown(null)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('focusin', handleFocusIn)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('focusin', handleFocusIn)
    }
  }, [dropdown])

  useEffect(() => {
    if (
      (dropdown !== 'notices' && !drawerOpen) ||
      !profileNotice?.id ||
      profileNotice.readAt ||
      !onReadProfileNotice
    ) {
      return
    }
    void onReadProfileNotice(profileNotice.id)
  }, [dropdown, drawerOpen, profileNotice, onReadProfileNotice])
  const noticeDot = profileNoticeUnread || coachQuestionPending || shirtSeasons.length > 0

  const overHero = ['home', 'pitbull', 'tickets'].includes(activeView)

  return (
    <div
      ref={shellRef}
      className={`site-header-shell site-header-shell--institutional${drawerOpen ? ' site-header-shell--menu-open' : ''}`}
      data-intro={introMode}
    >
      <a className="skip-link" href="#main-content">
        {t('nav.skipContent')}
      </a>
      <header
        className={`site-header site-header--lux site-header--institutional${scrolled ? ' site-header--scrolled' : ''}${overHero ? ' site-header--over-hero' : ''}`}
        inert={drawerOpen ? true : undefined}
      >
        <div className="plu-global-nav">
          <button
            type="button"
            className={`plu-global-nav__brand${activeView === 'home' ? ' is-active' : ''}`}
            aria-current={activeView === 'home' ? 'page' : undefined}
            aria-label={t('nav.home')}
            onClick={() => go('home')}
          >
            <BrandLogo variant="argentina" imgClassName="plu-global-nav__emblem" height={46} />
            <span className="plu-global-nav__wordmark" aria-hidden={scrolled || undefined}>
              <BrandLogo
                variant="letterhead"
                letterheadBlend
                imgClassName="plu-global-nav__letterhead"
                height={22}
              />
              <small>{t('brand.federationLine')}</small>
            </span>
          </button>

          <span className="plu-global-nav__rail" aria-hidden />

          <nav
            className="plu-global-nav__desktop"
            aria-label={t('nav.mainAria')}
            onMouseLeave={() => setHoveredNav(null)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                setHoveredNav(null)
              }
            }}
          >
            <LayoutGroup id={`plu-public-navigation-${locale}`}>
              {PUBLIC_NAVIGATION.primary.map((item) => {
                if (item.type === 'menu' && item.key === 'competition') {
                  return (
                    <NavDropdown
                      key={item.key}
                      active={competitionActive}
                      hovered={hoveredNav === 'competition'}
                      onHover={() => setHoveredNav('competition')}
                      label={t(item.labelKey)}
                      menuId="plu-competition-menu"
                      open={dropdown === 'competition'}
                      onClose={() => setDropdown(null)}
                      onToggle={() =>
                        setDropdown((current) => (current === 'competition' ? null : 'competition'))
                      }
                      variant="competition"
                    >
                      {competitionItems
                        .filter((navItem) => FIXED_COMPETITION_KEYS.has(navItem.key))
                        .map((navItem) => (
                          <NavDropdownItem
                            key={navItem.key}
                            active={navItem.active}
                            description={navItem.hint}
                            icon={navItem.icon}
                            label={navItem.label}
                            tone={navItem.featured ? 'featured' : 'default'}
                            preloadView={navItem.destination?.view ?? navItem.key}
                            onClick={() => navigateNavItem(navItem)}
                          />
                        ))}
                      <CompetitionEventList
                        items={competitionItems.filter(
                          (navItem) => !FIXED_COMPETITION_KEYS.has(navItem.key),
                        )}
                        onSelect={navigateNavItem}
                        t={t}
                      />
                    </NavDropdown>
                  )
                }

                if (item.type === 'menu' && item.key === 'more') {
                  return (
                    <NavDropdown
                      key={item.key}
                      active={moreActive}
                      hovered={hoveredNav === 'more'}
                      onHover={() => setHoveredNav('more')}
                      label={t(item.labelKey)}
                      menuId="plu-more-menu"
                      open={dropdown === 'more'}
                      onClose={() => setDropdown(null)}
                      onToggle={() =>
                        setDropdown((current) => (current === 'more' ? null : 'more'))
                      }
                      variant="resources"
                      secondary
                    >
                      <div className="plu-resources-menu__head" role="presentation">
                        <div>
                          <p>{t('nav.moreMenuLabel')}</p>
                          <span>{t('nav.moreMenuIntro')}</span>
                        </div>
                        <button type="button" role="menuitem" onClick={() => go('resources')}>
                          {t('nav.viewResources')}
                          <ArrowRight
                            className="plu-resources-menu__head-arrow"
                            size={14}
                            aria-hidden
                          />
                        </button>
                      </div>
                      <div className="plu-resources-menu__groups" role="presentation">
                        {moreGroups.map((group) => (
                          <div
                            key={group.label}
                            className="plu-resources-menu__group"
                            role="presentation"
                          >
                            <p>{group.label}</p>
                            {group.items.map((navItem) => (
                              <NavDropdownItem
                                key={navItem.key}
                                active={navItem.active}
                                description={navItem.hint}
                                icon={navItem.icon}
                                label={navItem.label}
                                tone={navItem.featured ? 'featured' : 'default'}
                                preloadView={navItem.destination?.view ?? navItem.key}
                                onClick={() => navigateNavItem(navItem)}
                              />
                            ))}
                          </div>
                        ))}
                      </div>
                    </NavDropdown>
                  )
                }

                return (
                  <NavLink
                    key={item.key}
                    active={item.views ? item.views.includes(activeView) : activeView === item.key}
                    hovered={hoveredNav === item.key}
                    onHover={() => setHoveredNav(item.key)}
                    tone={item.key === 'members' ? 'affiliate' : 'default'}
                    preloadView={item.key}
                    onClick={() => go(item.key)}
                  >
                    {t(item.labelKey)}
                  </NavLink>
                )
              })}
            </LayoutGroup>
          </nav>

          <div className="plu-global-nav__actions">
            <div className="plu-global-nav__preferences">
              <ThemeToggle compact />
              <LanguageToggle compact variant="segment" />
            </div>
            {showNoticeBell ? (
              <button
                type="button"
                id="plu-notice-menu-trigger"
                ref={noticeTriggerRef}
                className={`plu-global-nav__notice-bell${dropdown === 'notices' ? ' is-active' : ''}`}
                aria-controls="plu-notice-menu"
                aria-expanded={dropdown === 'notices'}
                aria-haspopup="dialog"
                aria-label={
                  noticeDot
                    ? `${t('nav.notices')}. ${t('nav.profileNoticeUnread')}`
                    : t('nav.notices')
                }
                onClick={toggleNoticeMenu}
              >
                <Bell size={16} strokeWidth={1.75} aria-hidden />
                {noticeDot ? (
                  <span className="plu-global-nav__notice-dot" aria-hidden />
                ) : null}
              </button>
            ) : null}
            {hasAccount ? (
              <div className="plu-global-nav__account">
                <button
                  type="button"
                  id="plu-profile-menu-trigger"
                  ref={profileTriggerRef}
                  className={`plu-global-nav__profile${dropdown === 'profile' ? ' is-active' : ''}`}
                  aria-controls="plu-profile-menu"
                  aria-expanded={dropdown === 'profile'}
                  aria-haspopup="menu"
                  aria-label={sessionFullName || t('nav.myProfile')}
                  onClick={toggleProfileMenu}
                >
                  <span className="plu-global-nav__profile-mark" aria-hidden>
                    {sessionPhoto ? <img src={sessionPhoto} alt="" /> : sessionInitialLetter}
                  </span>
                </button>
              </div>
            ) : sessionPending ? (
              <span className="plu-global-nav__session-skeleton" aria-hidden="true" />
            ) : (
              <button
                type="button"
                className={`plu-global-nav__login${activeView === 'login' ? ' is-active' : ''}`}
                aria-current={activeView === 'login' ? 'page' : undefined}
                onClick={() => go('login')}
              >
                {t('nav.login')}
              </button>
            )}
          </div>

          <div className="plu-global-nav__mobile-actions">
            <div className={`plu-global-nav__mobile-cluster${drawerOpen ? ' is-menu-open' : ''}`}>
              <div className="plu-global-nav__mobile-prefs" aria-label={t('nav.preferences')}>
                <ThemeToggle compact />
                <LanguageToggle compact variant="segment" />
              </div>
              <span className="plu-global-nav__mobile-divider" aria-hidden />
              {showNoticeBell ? (
                <button
                  type="button"
                  id="plu-notice-menu-trigger-mobile"
                  ref={mobileNoticeTriggerRef}
                  className={`plu-global-nav__notice-bell plu-global-nav__notice-bell--cluster${
                    dropdown === 'notices' ? ' is-active' : ''
                  }`}
                  aria-controls="plu-notice-menu"
                  aria-expanded={dropdown === 'notices'}
                  aria-haspopup="dialog"
                  aria-label={
                    noticeDot
                      ? `${t('nav.notices')}. ${t('nav.profileNoticeUnread')}`
                      : t('nav.notices')
                  }
                  onClick={toggleNoticeMenu}
                >
                  <Bell size={15} strokeWidth={1.75} aria-hidden />
                  {noticeDot ? (
                    <span className="plu-global-nav__notice-dot" aria-hidden />
                  ) : null}
                </button>
              ) : null}
              {hasAccount ? (
                <button
                  type="button"
                  id="plu-profile-menu-trigger-mobile"
                  ref={mobileProfileTriggerRef}
                  className={`plu-global-nav__mobile-login plu-global-nav__mobile-login--account${
                    dropdown === 'profile' || activeView === 'profile' || activeView === 'admin'
                      ? ' is-active'
                      : ''
                  }`}
                  aria-controls="plu-profile-menu"
                  aria-expanded={dropdown === 'profile'}
                  aria-haspopup="menu"
                  aria-label={sessionFullName || t('nav.myProfile')}
                  title={sessionFullName || t('nav.myProfile')}
                  onClick={toggleProfileMenu}
                >
                  <span className="plu-global-nav__mobile-login-avatar" aria-hidden>
                    {sessionPhoto ? <img src={sessionPhoto} alt="" /> : sessionInitialLetter}
                  </span>
                </button>
              ) : sessionPending ? (
                <span className="plu-global-nav__session-skeleton" aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  className={`plu-global-nav__mobile-login${activeView === 'login' ? ' is-active' : ''}`}
                  aria-current={activeView === 'login' ? 'page' : undefined}
                  onClick={() => go('login')}
                >
                  {t('nav.login')}
                </button>
              )}
              {/* En el checkout (alta o inscripción) "Afiliar" compite con el pago
                  que la persona vino a hacer; el combo ya se ofrece adentro. */}
              {checkoutFocus ? null : (
                <>
                  <span className="plu-global-nav__mobile-divider" aria-hidden />
                  <button
                    type="button"
                    className={`plu-global-nav__mobile-affiliate${
                      hasActiveMembership ? ' plu-global-nav__mobile-affiliate--member' : ''
                    }${
                      hasActiveMembership
                        ? activeView === 'profile'
                          ? ' is-active'
                          : ''
                        : activeView === 'members'
                          ? ' is-active'
                          : ''
                    }`}
                    aria-current={
                      hasActiveMembership
                        ? activeView === 'profile'
                          ? 'page'
                          : undefined
                        : activeView === 'members'
                          ? 'page'
                          : undefined
                    }
                    aria-label={hasActiveMembership ? t('nav.affiliatedAria') : t('nav.affiliate')}
                    title={hasActiveMembership ? t('nav.affiliatedShort') : t('nav.affiliate')}
                    onClick={() => go(hasActiveMembership ? 'profile' : 'members')}
                  >
                    <span className="plu-global-nav__mobile-affiliate-label">
                      {hasActiveMembership ? t('nav.affiliatedShort') : t('nav.affiliateShort')}
                    </span>
                  </button>
                </>
              )}
            </div>
            <button
              type="button"
              className="plu-global-nav__menu-button"
              aria-controls="plu-mobile-drawer"
              aria-expanded={drawerOpen}
              aria-label={drawerOpen ? t('nav.closeMenu') : t('nav.openMenu')}
              ref={menuButtonRef}
              onClick={drawerOpen ? () => closeDrawer(true) : openDrawer}
            >
              <span className="plu-global-nav__menu-icon" aria-hidden>
                <span className="plu-global-nav__menu-line" />
                <span className="plu-global-nav__menu-line" />
                <span className="plu-global-nav__menu-line" />
              </span>
            </button>
          </div>
        </div>
      </header>

      {createPortal(
        <AnimatePresence initial={false}>
          {dropdown === 'profile' && profileMenuPos ? (
            <m.div
              className="plu-profile-menu"
              id="plu-profile-menu"
              ref={profileMenuRef}
              role="menu"
              aria-labelledby="plu-profile-menu-trigger plu-profile-menu-trigger-mobile"
              style={{ top: profileMenuPos.top, left: profileMenuPos.left }}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reducedMotion
                  ? { opacity: 0, transition: { duration: 0.01 } }
                  : {
                      opacity: 0,
                      y: 4,
                      scale: 0.99,
                      transition: { duration: MOTION_DURATION.fast, ease: MOTION_EASE.out },
                    }
              }
              transition={{
                duration: reducedMotion ? MOTION_DURATION.instant : MOTION_DURATION.base,
                ease: MOTION_EASE.out,
              }}
            >
              <div className="plu-profile-menu__header">
                <div className="plu-profile-menu__avatar" aria-hidden>
                  {sessionPhoto ? (
                    <img src={sessionPhoto} alt="" />
                  ) : (
                    initials(sessionFullName) || sessionInitialLetter
                  )}
                </div>
                <div className="plu-profile-menu__info">
                  <p className="plu-profile-menu__eyebrow">{sessionRoleEyebrow}</p>
                  <p className="plu-profile-menu__name">{sessionFullName || t('nav.myProfile')}</p>
                  {sessionIdentity.staffAccess ? (
                    <p className="plu-profile-menu__role-hint">{t('nav.roleStaffAccess')}</p>
                  ) : null}
                </div>
              </div>
              <div className="plu-profile-menu__actions">
                {adminSession || athleteWithStaffBridge ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="plu-profile-menu__admin"
                    onClick={() => go('admin')}
                  >
                    <LayoutDashboard size={15} strokeWidth={1.6} aria-hidden />
                    <span>{t('nav.admin')}</span>
                  </button>
                ) : null}
                <button type="button" role="menuitem" onClick={() => go('profile')}>
                  <IdCard size={15} strokeWidth={1.6} aria-hidden />
                  <span>{t('nav.myProfile')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleLogout}
                  className="plu-profile-menu__logout"
                >
                  <LogOut size={15} strokeWidth={1.6} aria-hidden />
                  <span>{t('nav.logout')}</span>
                </button>
              </div>
            </m.div>
          ) : null}
        </AnimatePresence>,
        document.body,
      )}

      {createPortal(
        <AnimatePresence initial={false}>
          {dropdown === 'notices' && profileMenuPos ? (
            <m.div
              className="plu-notice-menu"
              id="plu-notice-menu"
              ref={noticeMenuRef}
              role="dialog"
              aria-labelledby="plu-notice-menu-title"
              style={{ top: profileMenuPos.top, left: profileMenuPos.left }}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={
                reducedMotion
                  ? { opacity: 0, transition: { duration: 0.01 } }
                  : {
                      opacity: 0,
                      y: 4,
                      scale: 0.99,
                      transition: { duration: MOTION_DURATION.fast, ease: MOTION_EASE.out },
                    }
              }
              transition={{
                duration: reducedMotion ? MOTION_DURATION.instant : MOTION_DURATION.base,
                ease: MOTION_EASE.out,
              }}
            >
              <NoticeCenter
                coachQuestionPending={coachQuestionPending}
                fieldLabels={noticeFieldLabels(profileNotice, t)}
                onNavigate={go}
                profileNotice={profileNotice}
                profileNoticeUnread={profileNoticeUnread}
                shirtSeasons={shirtSeasons}
                t={t}
                titleId="plu-notice-menu-title"
              />
            </m.div>
          ) : null}
        </AnimatePresence>,
        document.body,
      )}

      {createPortal(
        <AnimatePresence initial={false} onExitComplete={handleDrawerExitComplete}>
          {drawerOpen ? (
            <>
              <m.div
                key="drawer-backdrop"
                className="plu-drawer-backdrop"
                aria-hidden
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{
                  opacity: 0,
                  transition: { duration: reducedMotion ? 0.01 : MOTION_DURATION.base },
                }}
                transition={{
                  duration: reducedMotion ? 0.01 : MOTION_DURATION.base,
                  ease: MOTION_EASE.standard,
                }}
                onClick={() => closeDrawer(true)}
              />
              <m.aside
                key="drawer-panel"
                className="plu-drawer"
                id="plu-mobile-drawer"
                ref={drawerRef}
                role="dialog"
                aria-modal="true"
                aria-label={t('nav.mobileMenu')}
                initial={reducedMotion ? { opacity: 0 } : { opacity: 1, x: '100%' }}
                animate={{ opacity: 1, x: 0 }}
                exit={
                  reducedMotion
                    ? { opacity: 0, transition: { duration: 0.01 } }
                    : {
                        opacity: 0,
                        x: '100%',
                        transition: { duration: MOTION_DURATION.base, ease: MOTION_EASE.standard },
                      }
                }
                // Settle cinematográfico: el panel desliza y frena suave, sin
                // rebote — la superficie es grande y un spring se leería
                // elástico, no lujoso.
                transition={{
                  duration: reducedMotion ? 0.01 : MOTION_DURATION.page,
                  ease: MOTION_EASE.cinematic,
                }}
              >
                <m.header
                  className="plu-drawer__head"
                  initial={reducedMotion ? false : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: reducedMotion ? 0.01 : MOTION_DURATION.base,
                    ease: MOTION_EASE.out,
                    delay: reducedMotion ? 0 : MOTION_STAGGER.stepFast,
                  }}
                >
                  <div className="plu-drawer__head-bar">
                    <button
                      type="button"
                      className={`plu-drawer__brand${activeView === 'home' ? ' is-active' : ''}`}
                      aria-current={activeView === 'home' ? 'page' : undefined}
                      aria-label={t('nav.home')}
                      onClick={() => go('home')}
                    >
                      <BrandLogo
                        variant="argentina"
                        imgClassName="plu-drawer__emblem"
                        height={44}
                      />
                      <BrandLogo variant="letterhead" imgClassName="plu-drawer__logo" height={20} />
                    </button>
                    <button
                      type="button"
                      className="plu-drawer__close"
                      aria-label={t('nav.closeMenu')}
                      ref={closeRef}
                      onClick={() => closeDrawer(true)}
                    >
                      <X size={18} strokeWidth={1.5} aria-hidden />
                    </button>
                  </div>

                  <m.button
                    type="button"
                    className={`plu-drawer__cta${activeView === 'members' ? ' is-active' : ''}`}
                    aria-current={activeView === 'members' ? 'page' : undefined}
                    onClick={() => go('members')}
                    initial={reducedMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: reducedMotion ? 0.01 : MOTION_DURATION.base,
                      ease: MOTION_EASE.out,
                      delay: reducedMotion ? 0 : MOTION_STAGGER.stepFast,
                    }}
                  >
                    <span className="plu-drawer__cta-copy">
                      <small>{t('nav.calendarSeason')}</small>
                      <strong>{t('nav.affiliate')}</strong>
                    </span>
                    <ArrowRight
                      className="plu-drawer__cta-arrow"
                      size={16}
                      strokeWidth={1.6}
                      aria-hidden
                    />
                  </m.button>
                </m.header>

                <div className="plu-drawer__scroll">
                  {hasAccount && (coachQuestionPending || profileNotice || shirtSeasons.length > 0) ? (
                    <section className="plu-drawer__notices" aria-labelledby="plu-drawer-notices-title">
                      <NoticeCenter
                        coachQuestionPending={coachQuestionPending}
                        fieldLabels={noticeFieldLabels(profileNotice, t)}
                        onNavigate={go}
                        profileNotice={profileNotice}
                        profileNoticeUnread={profileNoticeUnread}
                        shirtSeasons={shirtSeasons}
                        t={t}
                        titleId="plu-drawer-notices-title"
                        variant="drawer"
                      />
                    </section>
                  ) : null}
                  <LayoutGroup id={`plu-drawer-nav-${locale}`}>
                    <nav className="plu-drawer__nav" aria-label={t('nav.mobileMenu')}>
                      <div className="plu-drawer__nav-primary">
                        <div className="plu-drawer__program">
                          {[
                            ...competitionItems.filter(
                              (item) => !FIXED_COMPETITION_KEYS.has(item.key),
                            ),
                            ...competitionItems.filter((item) => item.key === 'national'),
                          ].map((item, index) => (
                            <DrawerRow
                              key={item.key}
                              feature
                              active={item.active}
                              delay={MOTION_STAGGER.stepFast * (index + 1)}
                              description={item.hint}
                              onClick={() => navigateNavItem(item)}
                            >
                              {item.label}
                            </DrawerRow>
                          ))}
                        </div>
                        <div className="plu-drawer__index">
                          <DrawerRow
                            active={activeView === 'shop'}
                            delay={MOTION_STAGGER.stepFast * 3}
                            description={t('nav.shopHint')}
                            onClick={() => go('shop')}
                          >
                            {t('nav.shop')}
                          </DrawerRow>
                          <DrawerRow
                            active={activeView === 'events' && !activeEventSlug}
                            delay={MOTION_STAGGER.stepFast * 4}
                            onClick={() => go('events')}
                          >
                            {t('nav.calendarOfficial')}
                          </DrawerRow>
                          <DrawerRow
                            active={activeView === 'results'}
                            delay={MOTION_STAGGER.stepFast * 5}
                            onClick={() => go('results')}
                          >
                            {t('nav.results')}
                          </DrawerRow>
                          <DrawerRow
                            active={activeView === 'records'}
                            delay={MOTION_STAGGER.stepFast * 6}
                            onClick={() => go('records')}
                          >
                            {t('nav.records')}
                          </DrawerRow>
                        </div>
                      </div>

                      <div
                        className="plu-drawer__nav-secondary"
                        aria-label={t('nav.groupRecursos')}
                      >
                        {drawerSecondary.map((item, index) => (
                          <Fragment key={item.key}>
                            {index > 0 ? (
                              <span className="plu-drawer__nav-secondary-sep" aria-hidden>
                                ·
                              </span>
                            ) : null}
                            <DrawerRow
                              active={item.active}
                              delay={MOTION_STAGGER.stepFast * (2 + index)}
                              onClick={() => go(item.key)}
                            >
                              {item.label}
                            </DrawerRow>
                          </Fragment>
                        ))}
                      </div>
                    </nav>
                  </LayoutGroup>
                </div>

                <footer className="plu-drawer__footer">
                  <div className="plu-drawer__preferences" aria-label={t('nav.preferences')}>
                    <ThemeToggle compact />
                    <LanguageToggle compact />
                  </div>

                  {/* El staff entra al panel desde acá; la ficha de abajo es
                      siempre su perfil. Antes la ficha llevaba al panel y en
                      el teléfono no quedaba ningún camino a la cuenta. */}
                  {hasAccount && (adminSession || athleteWithStaffBridge) ? (
                    <button
                      type="button"
                      className={`plu-drawer__footer-link plu-drawer__footer-link--admin${
                        activeView === 'admin' ? ' is-active' : ''
                      }`}
                      aria-current={activeView === 'admin' ? 'page' : undefined}
                      onClick={() => go('admin')}
                    >
                      <LayoutDashboard size={15} strokeWidth={1.6} aria-hidden />
                      <span>{t('nav.admin')}</span>
                    </button>
                  ) : null}

                  {hasAccount ? (
                    <div className="plu-drawer__footer-account">
                      <button
                        type="button"
                        className="plu-drawer__account-chip"
                        aria-label={`${sessionFullName || t('nav.myProfile')} · ${sessionRoleEyebrow}${
                          sessionIdentity.staffAccess ? ` · ${t('nav.roleStaffAccess')}` : ''
                        }`}
                        aria-current={activeView === 'profile' ? 'page' : undefined}
                        onClick={() => go('profile')}
                      >
                        <span className="plu-drawer__account-avatar" aria-hidden>
                          {sessionPhoto ? <img src={sessionPhoto} alt="" /> : sessionInitialLetter}
                        </span>
                        <span className="plu-drawer__account-meta">
                          <span className="plu-drawer__account-name">
                            {sessionFullName || t('nav.myProfile')}
                          </span>
                          <span className="plu-drawer__account-hint">{sessionRoleEyebrow}</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="plu-drawer__account-logout"
                        onClick={handleLogout}
                      >
                        <LogOut size={15} aria-hidden />
                        <span>{t('nav.logout')}</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={`plu-drawer__footer-login${activeView === 'login' ? ' is-active' : ''}`}
                      onClick={() => go('login')}
                    >
                      {t('nav.login')}
                    </button>
                  )}
                </footer>
              </m.aside>
            </>
          ) : null}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  )
}
