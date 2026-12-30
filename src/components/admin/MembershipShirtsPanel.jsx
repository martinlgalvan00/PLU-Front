import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, FileDown, RefreshCw, Save, Shirt, Undo2 } from 'lucide-react'
import Button from '../ui/Button.jsx'
import AdminDataTable from './AdminDataTable.jsx'
import AdminEmptyState from './AdminEmptyState.jsx'
import AdminListSection from './AdminListSection.jsx'
import { AdminIdentityCell, AdminMonoCell, AdminTableActionsEmpty } from './AdminTableCells.jsx'
import { useMembershipShirtCopy } from '../../hooks/useMembershipShirtCopy.js'
import { notifyError, notifySuccess, notifyWarning } from '../../lib/adminToast.js'
import { formatShortMemberCode, formatShortStamp, tidyPersonName } from '../../lib/format.js'
import { downloadMembershipShirts } from '../../services/membershipShirtExportService.js'
import {
  applyMembershipShirtUpdate,
  fetchMembershipShirtRoster,
  filterMembershipShirtRows,
  isStaleMembershipShirtError,
  isUnconfirmedMembershipShirtError,
  membershipShirtErrorMessage,
  membershipShirtSizeRank,
  saveMembershipShirtAsStaff,
  setMembershipShirtDelivery,
} from '../../services/membershipShirtService.js'
import {
  MEMBERSHIP_SHIRT_SIZES,
  MEMBERSHIP_SHIRT_STATUS,
  MEMBERSHIP_SHIRTS_ALL_SEASONS,
  summarizeMembershipShirts,
} from '../../../shared/membershipShirt.js'
import '../../styles/pages/admin-membership-shirts.css'

const EMPTY_ROWS = []
const { MISSING, PENDING, DELIVERED } = MEMBERSHIP_SHIRT_STATUS
const STATUS_ORDER = [PENDING, MISSING, DELIVERED]
// Tras guardar, el mismo lugar lo ocupa otra acción (Deshacer, Entregar) u otra
// fila. Esta pausa evita que un doble toque la dispare sin querer.
const SETTLE_MS = 700

const nameOf = (row) => tidyPersonName(row.fullName ?? '') || row.memberCode || '—'
const without = (map, key) => {
  if (!(key in map)) return map
  const rest = { ...map }
  delete rest[key]
  return rest
}

export default function MembershipShirtsPanel({ canManage = false, canExport = false, onBack }) {
  const { locale, t } = useMembershipShirtCopy()
  const [season, setSeason] = useState(null)
  const [roster, setRoster] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [size, setSize] = useState('all')
  const [drafts, setDrafts] = useState({})
  const [busyIds, setBusyIds] = useState(() => new Set())
  const [exporting, setExporting] = useState(false)
  const headingRef = useRef(null)
  const inFlight = useRef(new Set())
  const settledAt = useRef(0)
  const loadingRef = useRef(true)
  const deferredQuery = useDeferredValue(query)

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    loadingRef.current = true
    setLoading(true)
    setLoadFailed(false)
    fetchMembershipShirtRoster(season, { signal: controller.signal })
      .then((next) => {
        if (!controller.signal.aborted) setRoster(next)
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true)
      })
      .finally(() => {
        if (controller.signal.aborted) return
        loadingRef.current = false
        setLoading(false)
      })
    return () => controller.abort()
  }, [season, reload])

  const allRows = roster?.rows ?? EMPTY_ROWS
  const summary = useMemo(() => summarizeMembershipShirts(allRows), [allRows])
  const rows = useMemo(
    () => filterMembershipShirtRows(allRows, { query: deferredQuery, status, size }),
    [allRows, deferredQuery, status, size],
  )
  const activeSeason = roster?.season ?? null
  const allSeasons = Boolean(roster?.allSeasons)
  // En la vista conjunta la misma persona puede aparecer dos veces.
  const labelOf = (row) => (allSeasons ? `${nameOf(row)} (${row.season})` : nameOf(row))
  const busy = busyIds.size > 0
  const refresh = () => {
    loadingRef.current = true
    setReload((count) => count + 1)
  }

  function clearFilters() {
    setQuery('')
    setStatus('all')
    setSize('all')
  }

  // Ampliar a todas las temporadas conserva la búsqueda y los filtros.
  function changeSeason(next) {
    if (next !== MEMBERSHIP_SHIRTS_ALL_SEASONS) clearFilters()
    setDrafts({})
    setSeason(next)
  }

  function setDraft(row, next) {
    setDrafts((current) =>
      !next || next === row.size ? without(current, row.id) : { ...current, [row.id]: next },
    )
  }

  async function mutate(row, request, noticeKey) {
    if (inFlight.current.has(row.id)) return
    inFlight.current.add(row.id)
    setBusyIds(new Set(inFlight.current))
    try {
      const shirt = await request()
      settledAt.current = Date.now()
      setRoster((current) =>
        current && (current.allSeasons || current.season === shirt.season)
          ? { ...current, rows: applyMembershipShirtUpdate(current.rows, row.athleteId, shirt) }
          : current,
      )
      setDrafts((current) => without(current, row.id))
      const message = t(noticeKey, { size: shirt.size, name: labelOf(row) })
      if (noticeKey === 'admin.deliveredNotice') {
        // Con el filtro "Por entregar" la fila desaparece: se deshace desde el aviso.
        notifySuccess(message, {
          label: t('admin.undo'),
          onClick: () =>
            void mutate(
              row,
              () =>
                setMembershipShirtDelivery({
                  shirtId: shirt.id,
                  delivered: false,
                  size: shirt.size,
                }),
              'admin.undoneNotice',
            ),
        })
      } else {
        notifySuccess(message)
      }
      // Una lectura en curso pudo salir antes de este cambio. Deshacer la
      // entrega de una temporada vencida también pide releer.
      if (loadingRef.current || (!row.eligible && !shirt.deliveredAt)) refresh()
    } catch (mutationError) {
      notifyError(membershipShirtErrorMessage(mutationError, t, 'admin.actionError'))
      if (isStaleMembershipShirtError(mutationError)) {
        setDrafts((current) => without(current, row.id))
        refresh()
      } else if (isUnconfirmedMembershipShirtError(mutationError)) {
        refresh()
      }
    } finally {
      inFlight.current.delete(row.id)
      setBusyIds(new Set(inFlight.current))
    }
  }

  function runAction(event, row, request, noticeKey) {
    if (event.detail > 1 || Date.now() - settledAt.current < SETTLE_MS) return
    void mutate(row, request, noticeKey)
  }

  async function exportRoster() {
    setExporting(true)
    try {
      const result = await downloadMembershipShirts(activeSeason)
      if (result.empty) notifyWarning(t('admin.exportEmpty'))
      else if (result.truncated) {
        notifyWarning(
          t(allSeasons ? 'admin.exportedTruncatedAll' : 'admin.exportedTruncated', {
            count: result.count,
          }),
        )
      } else notifySuccess(t('admin.exported', { count: result.count }))
    } catch (exportError) {
      notifyError(membershipShirtErrorMessage(exportError, t, 'admin.exportError'))
    } finally {
      setExporting(false)
    }
  }

  const canEdit = (row) => canManage && row.eligible && row.status !== DELIVERED
  const draftOf = (row) => {
    const draft = drafts[row.id]
    return canEdit(row) && draft && draft !== row.size ? draft : null
  }

  const columns = [
    {
      key: 'fullName',
      label: t('admin.columns.athlete'),
      mobile: 'primary',
      desktop: 'primary',
      sortable: true,
      defaultSort: 'asc',
      render: (row) => {
        const detail = row.gym || row.documentId
        const tag =
          !row.eligible || row.scheduled
            ? t(row.eligible ? 'admin.scheduled' : 'admin.lapsed')
            : null
        return (
          <AdminIdentityCell
            name={nameOf(row)}
            sub={detail}
            subMono={!row.gym}
            badge={
              tag ? (
                <span className="admin-shirts__detail">
                  <span className="admin-shirts__tag">{tag}</span>
                  {detail ? <span className="data-table__sub">{detail}</span> : null}
                </span>
              ) : null
            }
          />
        )
      },
    },
    ...(allSeasons
      ? [
          {
            key: 'season',
            label: t('admin.season'),
            width: 120,
            mobile: 'default',
            sortable: true,
            render: (row) => <span className="admin-shirts__row-season">{row.season}</span>,
          },
        ]
      : []),
    {
      key: 'memberCode',
      label: t('admin.columns.code'),
      width: 140,
      mobile: 'default',
      className: 'data-table__column--mono data-table__column--code',
      sortable: true,
      mobileSortable: false,
      render: (row) => (
        <AdminMonoCell title={row.memberCode}>
          {formatShortMemberCode(row.memberCode)}
        </AdminMonoCell>
      ),
    },
    {
      key: 'size',
      label: t('admin.columns.size'),
      width: 120,
      mobile: 'default',
      sortable: true,
      ellipsis: false,
      sortAccessor: membershipShirtSizeRank,
      render: (row) =>
        canEdit(row) ? (
          <select
            className="admin-shirts__select"
            data-dirty={draftOf(row) ? true : undefined}
            aria-label={t('admin.sizeFor', { name: labelOf(row) })}
            value={draftOf(row) ?? row.size ?? ''}
            disabled={busyIds.has(row.id) || loading}
            // Elegir no guarda: con el teclado, cada flecha cambia la opción.
            onChange={(event) => setDraft(row, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setDraft(row, '')
            }}
          >
            {row.size ? null : <option value="">{t('admin.chooseSize')}</option>}
            {MEMBERSHIP_SHIRT_SIZES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        ) : (
          <span className={`admin-shirts__size${canManage ? ' admin-shirts__size--inset' : ''}`}>
            {row.size ?? t('admin.noSize')}
          </span>
        ),
    },
    {
      key: 'status',
      label: t('admin.columns.status'),
      width: 160,
      mobile: 'badge',
      desktop: 'status',
      sortable: true,
      mobileSortable: false,
      sortAccessor: (row) => STATUS_ORDER.indexOf(row.status),
      render: (row) => (
        <span className={`admin-shirts__status admin-shirts__status--${row.status}`}>
          {t(`admin.status.${row.status}`)}
          {row.deliveredAt ? <small>{formatShortStamp(row.deliveredAt, locale)}</small> : null}
        </span>
      ),
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            label: t('admin.columns.action'),
            width: 140,
            mobile: 'action',
            sortable: false,
            mobileSortable: false,
            render: (row) => {
              const draft = draftOf(row)
              const name = labelOf(row)
              const common = {
                className: 'btn--small admin-shirts__action',
                disabled: busyIds.has(row.id) || loading,
                'aria-busy': busyIds.has(row.id) || undefined,
              }
              if (draft) {
                return (
                  <Button
                    {...common}
                    aria-label={t('admin.saveFor', { size: draft, name })}
                    onClick={(event) =>
                      runAction(
                        event,
                        row,
                        () =>
                          saveMembershipShirtAsStaff({
                            athleteId: row.athleteId,
                            season: row.season,
                            size: draft,
                          }),
                        'admin.savedNotice',
                      )
                    }
                  >
                    <Save size={14} aria-hidden />
                    {t('admin.save')}
                  </Button>
                )
              }
              if (row.status === MISSING) return <AdminTableActionsEmpty />
              const delivered = row.status === DELIVERED
              const Icon = delivered ? Undo2 : Check
              return (
                <Button
                  {...common}
                  variant={delivered ? 'ghost' : 'outline'}
                  aria-label={t(delivered ? 'admin.undoFor' : 'admin.deliverFor', { name })}
                  onClick={(event) =>
                    runAction(
                      event,
                      row,
                      () =>
                        setMembershipShirtDelivery({
                          shirtId: row.shirtId,
                          delivered: !delivered,
                          size: row.size,
                        }),
                      delivered ? 'admin.undoneNotice' : 'admin.deliveredNotice',
                    )
                  }
                >
                  <Icon size={14} aria-hidden />
                  {t(delivered ? 'admin.undo' : 'admin.deliver')}
                </Button>
              )
            },
          },
        ]
      : []),
  ]

  const unavailable = roster && !roster.available
  const blocked = loadFailed || unavailable
  const seasons = roster?.seasons ?? EMPTY_ROWS
  const canWiden = !allSeasons && seasons.length > 1 && deferredQuery.trim() !== ''
  const emptyMessage = loadFailed ? (
    <AdminEmptyState
      icon={Shirt}
      title={t('admin.loadError')}
      actionLabel={t('admin.retry')}
      onAction={refresh}
    />
  ) : unavailable ? (
    <AdminEmptyState
      icon={Shirt}
      title={t('admin.unavailableTitle')}
      lead={t('admin.unavailableLead')}
    />
  ) : loading ? (
    t('admin.loading')
  ) : allRows.length === 0 ? (
    <AdminEmptyState icon={Shirt} title={t('admin.emptyTitle')} lead={t('admin.emptyLead')} />
  ) : canWiden ? (
    <AdminEmptyState
      icon={Shirt}
      filtered
      title={t('admin.emptyFilteredTitle')}
      lead={t('admin.emptySeasonLead', { season: activeSeason })}
      actionLabel={t('admin.searchAll')}
      onAction={() => {
        headingRef.current?.focus()
        changeSeason(MEMBERSHIP_SHIRTS_ALL_SEASONS)
      }}
    />
  ) : (
    <AdminEmptyState
      icon={Shirt}
      filtered
      title={t('admin.emptyFilteredTitle')}
      lead={t('admin.emptyFilteredLead')}
      actionLabel={t('admin.clear')}
      onAction={clearFilters}
    />
  )

  const selectedSeason = season ?? activeSeason ?? ''
  const offerAll = seasons.length > 1 || selectedSeason === MEMBERSHIP_SHIRTS_ALL_SEASONS
  const seasonOptions = [
    ...(offerAll ? [MEMBERSHIP_SHIRTS_ALL_SEASONS] : []),
    ...(selectedSeason &&
    selectedSeason !== MEMBERSHIP_SHIRTS_ALL_SEASONS &&
    !seasons.includes(selectedSeason)
      ? [selectedSeason]
      : []),
    ...seasons,
  ]

  return (
    <div className="admin-shirts">
      <header className="admin-shirts__header">
        <Button variant="ghost" className="btn--small admin-shirts__back" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden />
          {t('admin.back')}
        </Button>
        <div className="admin-shirts__heading">
          <div>
            <h2 ref={headingRef} tabIndex={-1} className="admin-shirts__title">
              {t('admin.title')}
            </h2>
            <p className="admin-shirts__subtitle">{t('admin.subtitle')}</p>
          </div>
          <div className="admin-shirts__tools">
            {seasonOptions.length ? (
              <label className="admin-shirts__season">
                <span>{t('admin.season')}</span>
                <select
                  className="admin-shirts__select"
                  value={selectedSeason}
                  disabled={busy}
                  onChange={(event) => changeSeason(event.target.value)}
                >
                  {seasonOptions.map((option) => (
                    <option key={option} value={option}>
                      {option === MEMBERSHIP_SHIRTS_ALL_SEASONS ? t('admin.allSeasons') : option}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {roster?.available && !blocked ? (
              <Button
                variant="ghost"
                className="btn--small"
                disabled={loading || busy}
                onClick={refresh}
              >
                <RefreshCw size={15} aria-hidden />
                {t('admin.refresh')}
              </Button>
            ) : null}
            {canExport && !blocked ? (
              <Button
                variant="outline"
                className="btn--small"
                disabled={exporting || loading || busy || allRows.length === 0}
                aria-busy={exporting || undefined}
                onClick={() => void exportRoster()}
              >
                <FileDown size={15} aria-hidden />
                {t(exporting ? 'admin.exporting' : 'admin.export')}
              </Button>
            ) : null}
          </div>
        </div>

        {!blocked && allRows.length > 0 ? (
          <div
            className="admin-shirts__totals"
            role="group"
            aria-label={t('admin.totals')}
            aria-busy={loading || undefined}
          >
            {summary.sizes.map((bucket) => (
              <button
                key={bucket.size}
                type="button"
                className="admin-shirts__total"
                aria-pressed={size === bucket.size}
                aria-label={t('admin.totalAria', bucket)}
                disabled={bucket.total === 0 && size !== bucket.size}
                onClick={() =>
                  setSize((current) => (current === bucket.size ? 'all' : bucket.size))
                }
              >
                <span className="admin-shirts__total-size">{bucket.size}</span>
                <strong>{bucket.total}</strong>
                <small>{t('admin.pendingShort', { count: bucket.pending })}</small>
              </button>
            ))}
          </div>
        ) : null}

        {roster?.truncated && !blocked ? (
          <p className="admin-shirts__notice" role="status">
            {t(allSeasons ? 'admin.truncatedAll' : 'admin.truncated', { count: allRows.length })}
          </p>
        ) : null}
      </header>

      <AdminListSection
        variant="memberships"
        filterLayout="toolbar"
        compactHeader
        pinned={false}
        showStats={false}
        showFilters={!blocked && allRows.length > 0}
        readOnlyHint={canManage || blocked ? null : t('admin.readOnly')}
        filteredCount={rows.length}
        totalCount={allRows.length}
        placeholder={t('admin.search')}
        query={query}
        onQueryChange={setQuery}
        filters={[
          {
            id: 'status',
            surface: 'rail',
            label: t('admin.statusFilter'),
            value: status,
            onChange: setStatus,
            options: [
              ['all', t('admin.all'), summary.total],
              ...STATUS_ORDER.map((value) => [value, t(`admin.status.${value}`), summary[value]]),
            ],
          },
        ]}
      >
        <AdminDataTable
          className="admin-data-table--shirts"
          variant="admin"
          density="compact"
          fit
          loading={loading && allRows.length === 0}
          pageResetKey={`${activeSeason}|${deferredQuery}|${status}|${size}`}
          columns={columns}
          rows={blocked ? EMPTY_ROWS : rows}
          emptyMessage={emptyMessage}
        />
      </AdminListSection>
    </div>
  )
}
