import { Children, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import AdminFilterBar from './AdminFilterBar.jsx'
import AdminReadOnlyTag from './AdminReadOnlyTag.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { formatRecordCount } from '../../i18n/adminHelpers.js'
import { isFilterActive } from '../../lib/adminFilterValue.js'
import { useHorizontalScroll } from '../../hooks/useHorizontalScroll.js'

const COMPACT_STATS_MQ = '(max-width: 1100px)'

function hasActions(actions) {
  if (actions == null || actions === false) return false
  return Children.toArray(actions).length > 0
}

function mergeActionSlots(primary, extra) {
  if (!hasActions(extra)) return hasActions(primary) ? primary : null
  if (!hasActions(primary)) return extra
  return (
    <>
      {primary}
      {extra}
    </>
  )
}

function useIsNarrow(query = COMPACT_STATS_MQ) {
  const [isNarrow, setIsNarrow] = useState(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia(query).matches
  })

  useEffect(() => {
    const media = window.matchMedia(query)
    function sync(event) {
      setIsNarrow(event.matches)
    }
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [query])

  return isNarrow
}

export default function AdminListSection({
  actions,
  /** Listado anidado bajo pestañas (Personas): la pestaña ya nombra la vista, así
   * que el encabezado editorial (eyebrow, título, bajada) no se dibuja y las
   * acciones suben a la fila del buscador. El título queda como h1 oculto. */
  compactHeader = false,
  beforeFilters,
  beforeShell = null,
  children,
  filteredCount,
  filterActions = null,
  filters = [],
  /** `'popover'`: pasa a `AdminFilterBar` el layout de pills + popover en vez
   * del panel apilado (ver AdminFilterBar / AdminFilterPillRow). */
  filterLayout,
  meta,
  onQueryChange,
  placeholder,
  query,
  // Cuando el rol activo puede leer pero no escribir esta sección: el motivo
  // puntual (ej. "Tu rol no puede aprobar pagos"), o `null`/vacío para no
  // mostrar nada.
  readOnlyHint = null,
  showHeader = true,
  showStats = true,
  showFilters = true,
  stats = [],
  subtitle,
  title,
  totalCount,
  variant,
  eyebrow,
  /** En viewports ≤1100px el resumen arranca colapsado (mobile + notebook). */
  collapseStatsOnMobile = true,
  /** `false`: la página fluye y scrollea entera (Eventos, con su bloque
   * principal). Por defecto el chrome queda fijo y solo scrollean las filas. */
  pinned = true,
}) {
  const { t } = useI18n()
  const resultLabel = formatRecordCount(t, filteredCount, totalCount)
  const searchPlaceholder = placeholder ?? t('admin.search.default')
  const isNarrow = useIsNarrow()
  const [statsOpen, setStatsOpen] = useState(false)
  const bodyRef = useRef(null)
  const hasMountedFilters = useRef(false)
  const statsScrollRef = useHorizontalScroll()
  const shellClass = ['admin-list-shell', variant ? `admin-list-shell--${variant}` : '']
    .filter(Boolean)
    .join(' ')

  const showActions = hasActions(actions) || Boolean(readOnlyHint)
  const relocateActionsToFilters =
    showActions && (compactHeader || (isNarrow && variant === 'registrations'))
  const headerActionsVisible = showActions && !relocateActionsToFilters
  const filterBarActions = mergeActionSlots(
    filterActions,
    relocateActionsToFilters ? actions : null,
  )

  const showFilterBar =
    showFilters && (Boolean(onQueryChange) || filters.length > 0 || hasActions(filterBarActions))

  // Los chips de filtro que ya traen su propio conteo cubren la misma información
  // que el strip de stats; en pantallas chicas repetirla cuesta una barra entera.
  const filtersCarryCounts = useMemo(
    () =>
      filters.some(
        (filter) =>
          filter.variant !== 'select' &&
          filter.options?.some(([, , count]) => count != null && count !== ''),
      ),
    [filters],
  )

  const statsAreRedundant = isNarrow && showFilterBar && filtersCarryCounts
  // Si los chips ya traen conteo, el "N registros" del header es ruido
  // (y en ≤1024 el título se oculta: queda una franja vacía solo con el meta).
  const headerMeta = filtersCarryCounts ? null : meta
  const showStatsStrip = showStats && !statsAreRedundant && (stats.length > 0 || totalCount != null)
  const useCollapsibleStats =
    collapseStatsOnMobile && isNarrow && showStatsStrip && stats.length > 0
  const statsExpanded = !useCollapsibleStats || statsOpen
  const hasActiveQuery = Boolean(query && String(query).trim())
  const filtersAreActive = filters.some(isFilterActive)
  const isToolbarLayout = filterLayout === 'toolbar'
  // En angosto el título se oculta: el censo vive en el chip "Todos".
  // En popover, "N registros" solo aparece cuando la búsqueda o un filtro
  // recorta el padrón — si no, los chips ya dicen el total.
  const filterCount =
    isToolbarLayout
      ? hasActiveQuery || filtersAreActive
        ? resultLabel
        : null
      : filterLayout === 'popover'
        ? hasActiveQuery || filtersAreActive
          ? resultLabel
          : null
        : (isNarrow || !showHeader) && (hasActiveQuery || !filtersCarryCounts)
          ? resultLabel
          : null

  // La entrada de filas marca que se aplicó un filtro (chip). La búsqueda no
  // entra en la firma: con ella cada tecla volvía a fundir toda la tabla
  // (escribir "garcia" la hacía parpadear seis veces).
  const filterSignature = useMemo(
    () => filters.map((filter) => `${filter.id}:${JSON.stringify(filter.value)}`).join('|'),
    [filters],
  )

  useEffect(() => {
    if (!hasMountedFilters.current) {
      hasMountedFilters.current = true
      return
    }
    const body = bodyRef.current
    if (!body) return
    body.classList.remove('is-filter-animating')
    // Con muchas filas la entrada escalonada no se llega a leer y cuesta un
    // cuadro largo: la lista aparece directa.
    if (body.querySelectorAll('tbody tr, .data-table-card--admin').length > 30) return
    // La clase vuelve dos cuadros después: el navegador ya pintó la tabla sin
    // ella, así que la animación reinicia sin forzar un layout sincrónico de
    // toda la tabla (`offsetWidth`).
    let timer = 0
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        body.classList.add('is-filter-animating')
        timer = window.setTimeout(() => body.classList.remove('is-filter-animating'), 480)
      })
    })
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [filterSignature])

  const isToolbar = filterLayout === 'toolbar'
  const filterBar = showFilterBar ? (
    <AdminFilterBar
      extra={isToolbar ? beforeFilters : null}
      actions={filterBarActions}
      className={['admin-filters--external', variant ? `admin-filters--${variant}` : '']
        .filter(Boolean)
        .join(' ')}
      compact
      inline
      count={filterCount}
      filters={filters}
      layout={filterLayout}
      placeholder={searchPlaceholder}
      query={query}
      onQueryChange={onQueryChange}
    />
  ) : null

  const hasExternalHeader =
    showHeader &&
    !compactHeader &&
    (Boolean(title) ||
      Boolean(eyebrow) ||
      Boolean(subtitle) ||
      Boolean(headerMeta) ||
      headerActionsVisible)
  const hasExternalToolbar = !showHeader && (headerActionsVisible || Boolean(headerMeta))
  const hasChrome =
    hasExternalHeader ||
    hasExternalToolbar ||
    (Boolean(beforeFilters) && !(isToolbar && filterBar)) ||
    Boolean(filterBar)

  return (
    <div
      className={[
        'admin-list-section',
        pinned ? 'admin-list-section--rails' : 'admin-list-section--flow',
        variant ? `admin-list-section--${variant}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {hasChrome ? (
        <div className="admin-list-section__chrome">
          {compactHeader && title ? <h1 className="visually-hidden">{title}</h1> : null}
          {hasExternalHeader ? (
            <header className="admin-list-section__header admin-list-shell__header">
              <div className="admin-list-shell__intro">
                {eyebrow ? <span className="admin-list-shell__eyebrow">{eyebrow}</span> : null}
                {title && <h1 className="admin-list-shell__title">{title}</h1>}
                {subtitle && <p className="admin-list-shell__subtitle">{subtitle}</p>}
                {headerMeta && (
                  <span className="admin-list-shell__meta" aria-live="polite">
                    {headerMeta}
                  </span>
                )}
              </div>
              {headerActionsVisible ? (
                <div className="admin-list-shell__actions" data-tour="list-actions">
                  <AdminReadOnlyTag hint={readOnlyHint} />
                  {actions}
                </div>
              ) : null}
            </header>
          ) : null}

          {hasExternalToolbar ? (
            <div className="admin-list-section__toolbar admin-list-shell__toolbar">
              {headerMeta && (
                <span className="admin-list-shell__meta" aria-live="polite">
                  {headerMeta}
                </span>
              )}
              {headerActionsVisible ? (
                <div className="admin-list-shell__actions" data-tour="list-actions">
                  <AdminReadOnlyTag hint={readOnlyHint} />
                  {actions}
                </div>
              ) : null}
            </div>
          ) : null}

          {isToolbar && filterBar ? null : beforeFilters}
          {filterBar}
        </div>
      ) : null}

      {beforeShell}

      <section className={shellClass}>
        {showStatsStrip && (
          <div
            className={`admin-list-shell__stats-panel${statsExpanded ? ' is-expanded' : ' is-collapsed'}`}
          >
            {useCollapsibleStats && (
              <div className="admin-list-shell__stats-toggle-bar">
                <span className="admin-list-shell__count" aria-live="polite">
                  {resultLabel}
                </span>
                <button
                  type="button"
                  className="admin-list-shell__stats-toggle"
                  aria-expanded={statsExpanded}
                  onClick={() => setStatsOpen((current) => !current)}
                >
                  {t('admin.summary.toggle')}
                  <ChevronDown
                    size={14}
                    aria-hidden
                    className="admin-list-shell__stats-toggle-icon"
                  />
                </button>
              </div>
            )}

            {statsExpanded && (
              <div
                className="admin-list-shell__stats-strip"
                data-tour="list-stats"
                aria-label={t('admin.summary.aria')}
                ref={statsScrollRef}
              >
                {stats.map(({ label, tone = 'default', value }) => (
                  <article key={label} className={`admin-list-stat admin-list-stat--${tone}`}>
                    <span className="admin-list-stat__value">{value}</span>
                    <span className="admin-list-stat__label">{label}</span>
                  </article>
                ))}
                {!useCollapsibleStats && (
                  <div className="admin-list-shell__count-wrap">
                    <span className="admin-list-shell__count" aria-live="polite">
                      {resultLabel}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div ref={bodyRef} className="admin-list-shell__body" data-tour="list-body">
          {children}
        </div>
      </section>
    </div>
  )
}
