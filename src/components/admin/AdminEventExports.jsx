import { useCallback, useDeferredValue, useEffect, useId, useMemo, useState } from 'react'
import { FileDown, Printer, RefreshCw, Table2 } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import {
  EXPORT_DATASETS,
  EXPORT_FORMATS,
  PARTICIPANT_PRESETS,
  buildExportTable,
  exportColumns,
  exportFilterOptions,
  exportSorts,
  fetchExportSnapshot,
  runExport,
  selectExportRows,
  stampLabel,
} from '../../services/participantsExport.js'
import '../../styles/pages/admin-event-security.css'
import '../../styles/pages/admin-event-exports.css'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const PREVIEW_ROWS = 12
const INITIAL_FILTERS = {
  preset: 'all',
  search: '',
  category: '',
  access: '',
  incidentStatus: '',
  from: 'A',
  to: 'Z',
}

function defaultColumns(dataset) {
  return exportColumns(dataset)
    .filter((column) => column.defaultOn)
    .map((column) => column.key)
}

/**
 * Exportación de participantes del evento. Cada lectura es una foto
 * consistente de la base (con su hora de corte) y queda auditada; los
 * filtros, el orden y las columnas se aplican sobre esa foto en el navegador.
 * Al descargar se pide una foto nueva con el formato, así el archivo y la
 * auditoría dicen exactamente qué salió y cuándo.
 */
export default function AdminEventExports({ eventSlug }) {
  const { locale, t } = useI18n()
  const headingId = useId()
  const fromId = useId()
  const toId = useId()
  const [open, setOpen] = useState(false)
  const [dataset, setDataset] = useState('participants')
  const [state, setState] = useState({ status: 'idle', snapshot: null })
  const [filters, setFilters] = useState(INITIAL_FILTERS)
  const [sort, setSort] = useState('name')
  const [columnKeys, setColumnKeys] = useState(() => defaultColumns('participants'))
  const [busyFormat, setBusyFormat] = useState(null)
  const [message, setMessage] = useState(null)
  const search = useDeferredValue(filters.search)

  const load = useCallback(
    async (format = 'preview') => {
      setState((current) => ({ ...current, status: 'loading' }))
      try {
        const snapshot = await fetchExportSnapshot(eventSlug, dataset, format)
        setState({ status: 'ready', snapshot })
        return snapshot
      } catch (error) {
        setState({ status: error?.status === 503 ? 'unavailable' : 'error', snapshot: null })
        return null
      }
    },
    [eventSlug, dataset],
  )

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  function changeDataset(next) {
    setDataset(next)
    setSort(exportSorts(next)[0])
    setColumnKeys(defaultColumns(next))
    setFilters(INITIAL_FILTERS)
    setMessage(null)
  }

  const setFilter = (key) => (event) =>
    setFilters((current) => ({ ...current, [key]: event.target.value }))

  const selectionFilters = useMemo(
    () => ({
      dataset,
      preset: filters.preset,
      search,
      category: filters.category,
      access: filters.access,
      incidentStatus: filters.incidentStatus,
      partition: { from: filters.from, to: filters.to },
      sort,
    }),
    [dataset, filters, search, sort],
  )

  const rows = useMemo(() => state.snapshot?.rows ?? [], [state.snapshot])
  const options = useMemo(() => exportFilterOptions(rows, { t }), [rows, t])
  const selected = useMemo(
    () => selectExportRows(rows, selectionFilters, { t }),
    [rows, selectionFilters, t],
  )
  const preview = useMemo(
    () => buildExportTable(selected.slice(0, PREVIEW_ROWS), columnKeys, { dataset, locale, t }),
    [selected, columnKeys, dataset, locale, t],
  )
  const columns = exportColumns(dataset)

  function toggleColumn(key) {
    setColumnKeys((current) => {
      const next = current.includes(key)
        ? current.filter((value) => value !== key)
        : [...current, key]
      // Conserva el orden de la definición, no el de los clics.
      return columns.map((column) => column.key).filter((value) => next.includes(value))
    })
  }

  async function download(format) {
    if (!columnKeys.length) {
      setMessage({ tone: 'error', text: t('admin.exports.noColumns') })
      return
    }
    setBusyFormat(format)
    setMessage(null)
    try {
      const snapshot = await load(format)
      if (!snapshot) return
      const fresh = selectExportRows(snapshot.rows ?? [], selectionFilters, { t })
      const count = await runExport({
        snapshot,
        rows: fresh,
        columnKeys,
        filters: selectionFilters,
        format,
        locale,
        t,
      })
      setMessage(
        count
          ? { tone: 'ok', text: t('admin.exports.done', { count }) }
          : { tone: 'ok', text: t('admin.exports.empty') },
      )
    } catch {
      setMessage({ tone: 'error', text: t('admin.exports.exportError') })
    } finally {
      setBusyFormat(null)
    }
  }

  const snapshot = state.snapshot
  const loading = state.status === 'loading'

  return (
    <section className="admin-event-security admin-event-exports" aria-labelledby={headingId}>
      <div className="admin-event-security__head">
        <div>
          <h3 id={headingId}>{t('admin.exports.title')}</h3>
          <p className="admin-event-security__lead">{t('admin.exports.lead')}</p>
        </div>
        <button
          type="button"
          className="btn btn--ghost btn--small"
          aria-expanded={open}
          onClick={() => (open ? void load() : setOpen(true))}
          disabled={loading}
        >
          {open ? <RefreshCw size={16} aria-hidden /> : <Table2 size={16} aria-hidden />}
          {t(open ? 'admin.exports.refresh' : 'admin.exports.open')}
        </button>
      </div>

      {open ? (
        <>
          <div className="admin-event-exports__filters" data-tour="event-exports-filters">
            <label className="field">
              <span>{t('admin.exports.datasetLabel')}</span>
              <select value={dataset} onChange={(event) => changeDataset(event.target.value)}>
                {EXPORT_DATASETS.map((value) => (
                  <option key={value} value={value}>
                    {t(`admin.exports.dataset.${value}`)}
                  </option>
                ))}
              </select>
            </label>
            {dataset === 'participants' ? (
              <label className="field">
                <span>{t('admin.exports.presetLabel')}</span>
                <select value={filters.preset} onChange={setFilter('preset')}>
                  {PARTICIPANT_PRESETS.map((value) => (
                    <option key={value} value={value}>
                      {t(`admin.exports.preset.${value}`)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="field admin-event-exports__search">
              <span>{t('admin.exports.search')}</span>
              <input
                type="search"
                value={filters.search}
                onChange={setFilter('search')}
                placeholder={t('admin.exports.searchPlaceholder')}
              />
            </label>
            {dataset === 'participants' ? (
              <>
                <label className="field">
                  <span>{t('admin.exports.category')}</span>
                  <select value={filters.category} onChange={setFilter('category')}>
                    <option value="">{t('admin.exports.any')}</option>
                    {options.categories.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{t('admin.exports.accessLabel')}</span>
                  <select value={filters.access} onChange={setFilter('access')}>
                    <option value="">{t('admin.exports.any')}</option>
                    {options.accesses.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            ) : null}
            {dataset === 'incidents' ? (
              <label className="field">
                <span>{t('admin.exports.incidentStatusLabel')}</span>
                <select value={filters.incidentStatus} onChange={setFilter('incidentStatus')}>
                  <option value="">{t('admin.exports.any')}</option>
                  <option value="open">{t('admin.exports.incidentStatus.open')}</option>
                  <option value="resolved">{t('admin.exports.incidentStatus.resolved')}</option>
                </select>
              </label>
            ) : null}
            <label className="field">
              <span>{t('admin.exports.sortLabel')}</span>
              <select value={sort} onChange={(event) => setSort(event.target.value)}>
                {exportSorts(dataset).map((value) => (
                  <option key={value} value={value}>
                    {t(`admin.exports.sort.${value}`)}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="field admin-event-exports__range">
              <legend>{t('admin.exports.rangeLegend')}</legend>
              <label htmlFor={fromId}>{t('admin.exports.rangeFrom')}</label>
              <select id={fromId} value={filters.from} onChange={setFilter('from')}>
                {LETTERS.map((letter) => (
                  <option key={letter} value={letter} disabled={letter > filters.to}>
                    {letter}
                  </option>
                ))}
              </select>
              <label htmlFor={toId}>{t('admin.exports.rangeTo')}</label>
              <select id={toId} value={filters.to} onChange={setFilter('to')}>
                {LETTERS.map((letter) => (
                  <option key={letter} value={letter} disabled={letter < filters.from}>
                    {letter}
                  </option>
                ))}
              </select>
            </fieldset>
          </div>

          <fieldset className="admin-event-exports__columns">
            <legend>{t('admin.exports.columnsLegend')}</legend>
            {columns.map((column) => (
              <label key={column.key}>
                <input
                  type="checkbox"
                  checked={columnKeys.includes(column.key)}
                  onChange={() => toggleColumn(column.key)}
                />
                <span>{t(column.label)}</span>
              </label>
            ))}
          </fieldset>

          {loading ? (
            <p className="admin-event-security__notice" role="status">
              {t('admin.exports.loading')}
            </p>
          ) : null}
          {state.status === 'error' ? (
            <p className="admin-users__form-error" role="alert">
              {t('admin.exports.error')}
            </p>
          ) : null}
          {state.status === 'unavailable' ? (
            <p className="admin-event-security__notice" role="status">
              {t('admin.exports.unavailable')}
            </p>
          ) : null}

          {snapshot ? (
            <div className="admin-event-exports__result">
              <p className="admin-event-exports__count" aria-live="polite">
                <strong>
                  {t('admin.exports.count', { count: selected.length, total: rows.length })}
                </strong>
                <span>
                  {t('admin.exports.cutoffLine', { cutoff: stampLabel(snapshot.cutoff, locale) })}
                </span>
              </p>
              {snapshot.truncated ? (
                <p className="admin-users__form-error" role="alert">
                  {t('admin.exports.truncated', { total: snapshot.total })}
                </p>
              ) : null}

              {selected.length > 0 && columnKeys.length > 0 ? (
                <div className="admin-event-exports__table-wrap">
                  <table className="admin-event-exports__table">
                    <caption>
                      {t('admin.exports.preview', {
                        count: Math.min(PREVIEW_ROWS, selected.length),
                      })}
                    </caption>
                    <thead>
                      <tr>
                        {preview.header.map((label) => (
                          <th key={label} scope="col">
                            {label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.body.map((cells, index) => (
                        <tr key={index}>
                          {cells.map((value, cellIndex) => (
                            <td key={cellIndex}>{value}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="admin-event-security__notice">
                  {columnKeys.length ? t('admin.exports.empty') : t('admin.exports.noColumns')}
                </p>
              )}

              <div
                className="admin-event-exports__actions"
                role="group"
                aria-label={t('admin.exports.formatLegend')}
              >
                {EXPORT_FORMATS.map((format) => (
                  <button
                    key={format}
                    type="button"
                    className="btn btn--ghost btn--small"
                    onClick={() => download(format)}
                    disabled={
                      Boolean(busyFormat) ||
                      loading ||
                      selected.length === 0 ||
                      columnKeys.length === 0
                    }
                    aria-busy={busyFormat === format || undefined}
                  >
                    {format === 'print' ? (
                      <Printer size={16} aria-hidden />
                    ) : (
                      <FileDown size={16} aria-hidden />
                    )}
                    {busyFormat === format
                      ? t('admin.exports.generating')
                      : t(`admin.exports.format.${format}`)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {message ? (
            <p
              className={
                message.tone === 'error'
                  ? 'admin-users__form-error'
                  : 'admin-event-security__notice'
              }
              role={message.tone === 'error' ? 'alert' : 'status'}
            >
              {message.text}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
