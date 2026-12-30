import { useEffect, useMemo, useState } from 'react'
import {
  BarChart3,
  Clock,
  FileDown,
  FileSpreadsheet,
  FileText,
  Globe2,
  RefreshCw,
  Users,
} from 'lucide-react'
import AdminPageHeader from '../../components/admin/AdminPageHeader.jsx'
import PeopleExportBuilder from '../../components/admin/PeopleExportBuilder.jsx'
import Button from '../../components/ui/Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { notifyError, notifySuccess } from '../../lib/adminToast.js'
import { DASHBOARD_PERIODS } from '../../services/dashboardMetricsApi.js'
import {
  downloadAffiliatesCsv,
  downloadAffiliatesExcel,
  downloadAffiliatesPdf,
  downloadExecutiveReportPdf,
  fetchExportHistory,
} from '../../services/membershipExportService.js'
import '../../styles/pages/admin-exports-center.css'

const AFFILIATE_PRESETS = [
  { id: 'all', filters: null },
  { id: 'active', filters: { status: 'activa' } },
  { id: 'expiring', filters: { status: 'activa', expiring: 'soon' } },
  { id: 'documentsPending', filters: { documentsPending: true } },
]

function formatHistoryDate(iso, locale) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(locale === 'en' ? 'en-GB' : 'es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

function actionLabel(entry, t) {
  const safeKey = String(entry.action ?? '').replaceAll('.', '_')
  const key = `admin.exportsCenter.historyActions.${safeKey}`
  const translated = t(key)
  return translated === key ? entry.action : translated
}

/**
 * ExportsSection — PLU ARG
 *
 * Centro unificado de reportes y exportaciones auditadas. Reemplaza el
 * placeholder histórico de `exports` y respeta RBAC (`admin.exports.admin` y
 * `admin.exports.plu_usa`).
 */
export default function ExportsSection({
  events = [],
  canExportAdmin = false,
  canExportPluUsa = false,
  onExportAdmin,
  onExportPluUsa,
  onExportLifters,
  initialHistory = null,
}) {
  const { locale, t } = useI18n()
  const [affiliatePreset, setAffiliatePreset] = useState('all')
  const [reportPeriod, setReportPeriod] = useState('30d')
  const [selectedEventSlug, setSelectedEventSlug] = useState('')
  const [busyKey, setBusyKey] = useState('')
  const [history, setHistory] = useState(() => initialHistory ?? [])
  const [historyLoading, setHistoryLoading] = useState(!initialHistory)

  const sortedEvents = useMemo(
    () => [...events].sort((a, b) => String(b.dateISO ?? '').localeCompare(String(a.dateISO ?? ''))),
    [events],
  )

  async function loadHistory() {
    setHistoryLoading(true)
    try {
      const res = await fetchExportHistory()
      setHistory(Array.isArray(res?.entries) ? res.entries : [])
    } catch {
      // Mantiene la última lista disponible si falla.
    } finally {
      setHistoryLoading(false)
    }
  }

  useEffect(() => {
    if (initialHistory) return undefined
    void loadHistory()
    return undefined
  }, [initialHistory])

  async function runExport(key, action) {
    if (busyKey) return
    setBusyKey(key)
    try {
      const result = await action()
      if (result?.empty) {
        notifyError(t('admin.sections.memberships.exportPdf.empty'))
      } else if (result?.count != null) {
        notifySuccess(t('admin.exportsCenter.successWithCount', { count: result.count }))
      } else {
        notifySuccess(t('admin.exportsCenter.success'))
      }
      if (!initialHistory) void loadHistory()
    } catch (error) {
      notifyError(error?.message ?? t('admin.exportsCenter.error'))
    } finally {
      setBusyKey('')
    }
  }

  const activeFilters = AFFILIATE_PRESETS.find((p) => p.id === affiliatePreset)?.filters ?? null
  const eventArg = selectedEventSlug ? { eventSlug: selectedEventSlug } : {}

  return (
    <div className="admin-exports-center">
      <AdminPageHeader
        eyebrow={t('admin.exportsCenter.eyebrow')}
        title={t('admin.exportsCenter.title')}
        subtitle={t('admin.exportsCenter.subtitle')}
      />

      <div className="admin-exports-center__grid">
        {canExportAdmin ? (
          <PeopleExportBuilder
            events={sortedEvents}
            onExported={initialHistory ? undefined : () => void loadHistory()}
          />
        ) : null}

        {/* ── 1. Padrón de Afiliados ─────────────────────────────────── */}
        {canExportAdmin ? (
          <section className="admin-exports-center__card" aria-labelledby="exp-affiliates-title">
            <header className="admin-exports-center__card-head">
              <span className="admin-exports-center__icon" aria-hidden>
                <Users size={18} />
              </span>
              <div>
                <p className="admin-exports-center__eyebrow">
                  {t('admin.exportsCenter.affiliates.eyebrow')}
                </p>
                <h2 id="exp-affiliates-title">{t('admin.exportsCenter.affiliates.title')}</h2>
              </div>
            </header>
            <p className="admin-exports-center__lead">
              {t('admin.exportsCenter.affiliates.lead')}
            </p>

            <div
              className="admin-exports-center__presets"
              role="radiogroup"
              aria-label={t('admin.exportsCenter.affiliates.presetsAria')}
            >
              {AFFILIATE_PRESETS.map((preset) => {
                const selected = preset.id === affiliatePreset
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`admin-exports-center__chip${selected ? ' is-active' : ''}`}
                    onClick={() => setAffiliatePreset(preset.id)}
                  >
                    {t(`admin.exportsCenter.affiliates.presets.${preset.id}`)}
                  </button>
                )
              })}
            </div>

            <div className="admin-exports-center__actions">
              <Button
                type="button"
                variant="gold"
                className="btn--small"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  void runExport('aff-pdf', () =>
                    downloadAffiliatesPdf({ locale, filters: activeFilters }),
                  )
                }
              >
                <FileDown size={15} aria-hidden />
                <span>
                  {busyKey === 'aff-pdf'
                    ? t('admin.exportsCenter.busy')
                    : t('admin.exportsCenter.formats.pdf')}
                </span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="btn--small"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  void runExport('aff-xlsx', () =>
                    downloadAffiliatesExcel({ locale, filters: activeFilters }),
                  )
                }
              >
                <FileSpreadsheet size={15} aria-hidden />
                <span>
                  {busyKey === 'aff-xlsx'
                    ? t('admin.exportsCenter.busy')
                    : t('admin.exportsCenter.formats.xlsx')}
                </span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="btn--small"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  void runExport('aff-csv', () =>
                    downloadAffiliatesCsv({ locale, filters: activeFilters }),
                  )
                }
              >
                <FileText size={15} aria-hidden />
                <span>{t('admin.exportsCenter.formats.csv')}</span>
              </Button>
            </div>
          </section>
        ) : null}

        {/* ── 2. Reporte Ejecutivo de Gestión (PDF) ──────────────────── */}
        {canExportAdmin ? (
          <section className="admin-exports-center__card" aria-labelledby="exp-exec-title">
            <header className="admin-exports-center__card-head">
              <span className="admin-exports-center__icon admin-exports-center__icon--celeste" aria-hidden>
                <BarChart3 size={18} />
              </span>
              <div>
                <p className="admin-exports-center__eyebrow">
                  {t('admin.exportsCenter.executive.eyebrow')}
                </p>
                <h2 id="exp-exec-title">{t('admin.exportsCenter.executive.title')}</h2>
              </div>
            </header>
            <p className="admin-exports-center__lead">
              {t('admin.exportsCenter.executive.lead')}
            </p>

            <div
              className="admin-exports-center__presets"
              role="radiogroup"
              aria-label={t('admin.dashboard.periods.aria')}
            >
              {DASHBOARD_PERIODS.map((period) => {
                const selected = period === reportPeriod
                return (
                  <button
                    key={period}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`admin-exports-center__chip${selected ? ' is-active' : ''}`}
                    onClick={() => setReportPeriod(period)}
                  >
                    {t(`admin.dashboard.periods.${period}`)}
                  </button>
                )
              })}
            </div>

            <div className="admin-exports-center__actions">
              <Button
                type="button"
                variant="ghost"
                className="btn--small"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  void runExport('exec-pdf', () =>
                    downloadExecutiveReportPdf({ period: reportPeriod, locale }),
                  )
                }
              >
                <FileDown size={15} aria-hidden />
                <span>
                  {busyKey === 'exec-pdf'
                    ? t('admin.exportsCenter.busy')
                    : t('admin.exportsCenter.executive.action')}
                </span>
              </Button>
            </div>
          </section>
        ) : null}

        {/* ── 3. Planillas de Competencia & PLU USA ──────────────────── */}
        {canExportAdmin || canExportPluUsa ? (
          <section
            className="admin-exports-center__card admin-exports-center__card--wide"
            aria-labelledby="exp-events-title"
          >
            <header className="admin-exports-center__card-head">
              <span className="admin-exports-center__icon" aria-hidden>
                <Globe2 size={18} />
              </span>
              <div>
                <p className="admin-exports-center__eyebrow">
                  {t('admin.exportsCenter.events.eyebrow')}
                </p>
                <h2 id="exp-events-title">{t('admin.exportsCenter.events.title')}</h2>
              </div>
            </header>
            <p className="admin-exports-center__lead">{t('admin.exportsCenter.events.lead')}</p>

            <div className="admin-exports-center__event-row">
              <label className="admin-exports-center__field">
                <span>{t('admin.exportsCenter.events.selectLabel')}</span>
                <select
                  value={selectedEventSlug}
                  onChange={(event) => setSelectedEventSlug(event.target.value)}
                >
                  <option value="">{t('admin.exportsCenter.events.allEvents')}</option>
                  {sortedEvents.map((event) => (
                    <option key={event.slug || event.id} value={event.slug || event.title}>
                      {event.title}
                    </option>
                  ))}
                </select>
              </label>

              <div className="admin-exports-center__actions">
                {canExportAdmin && onExportAdmin ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="btn--small"
                    disabled={Boolean(busyKey)}
                    onClick={() => void onExportAdmin(eventArg)}
                  >
                    <FileText size={15} aria-hidden />
                    <span>{t('admin.exportsCenter.events.adminCsv')}</span>
                  </Button>
                ) : null}
                {canExportAdmin && onExportLifters ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="btn--small"
                    disabled={Boolean(busyKey)}
                    onClick={() => void onExportLifters(eventArg)}
                  >
                    <FileSpreadsheet size={15} aria-hidden />
                    <span>{t('admin.exportsCenter.events.lifters')}</span>
                  </Button>
                ) : null}
                {canExportPluUsa && onExportPluUsa ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="btn--small"
                    disabled={Boolean(busyKey)}
                    onClick={() => void onExportPluUsa(eventArg)}
                  >
                    <Globe2 size={15} aria-hidden />
                    <span>{t('admin.exportsCenter.events.pluUsa')}</span>
                  </Button>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}
      </div>

      {/* ── 4. Historial auditado de exportaciones ─────────────────── */}
      <section className="admin-exports-center__history" aria-labelledby="exp-history-title">
        <header className="admin-exports-center__history-head">
          <div>
            <p className="admin-exports-center__eyebrow">
              {t('admin.exportsCenter.history.eyebrow')}
            </p>
            <h2 id="exp-history-title">{t('admin.exportsCenter.history.title')}</h2>
          </div>
          <button
            type="button"
            className="admin-exports-center__refresh"
            disabled={historyLoading}
            onClick={() => void loadHistory()}
          >
            <RefreshCw size={14} aria-hidden />
            <span>{t('admin.exportsCenter.history.refresh')}</span>
          </button>
        </header>

        {history.length === 0 ? (
          <p className="admin-exports-center__empty">
            <Clock size={15} aria-hidden />
            <span>
              {historyLoading
                ? t('admin.exportsCenter.history.loading')
                : t('admin.exportsCenter.history.empty')}
            </span>
          </p>
        ) : (
          <div className="admin-exports-center__table-wrap">
            <table className="admin-exports-center__table">
              <thead>
                <tr>
                  <th>{t('admin.exportsCenter.history.columns.date')}</th>
                  <th>{t('admin.exportsCenter.history.columns.report')}</th>
                  <th>{t('admin.exportsCenter.history.columns.format')}</th>
                  <th>{t('admin.exportsCenter.history.columns.rows')}</th>
                  <th>{t('admin.exportsCenter.history.columns.actor')}</th>
                </tr>
              </thead>
              <tbody>
                {history.map((entry) => (
                  <tr key={entry.id}>
                    <td className="admin-exports-center__mono">
                      {formatHistoryDate(entry.createdAt, locale)}
                    </td>
                    <td>
                      <strong>{actionLabel(entry, t)}</strong>
                      {entry.eventSlug ? (
                        <span className="admin-exports-center__sub"> · {entry.eventSlug}</span>
                      ) : entry.period ? (
                        <span className="admin-exports-center__sub">
                          {' '}
                          · {t(`admin.dashboard.periods.${entry.period}`)}
                        </span>
                      ) : null}
                    </td>
                    <td className="admin-exports-center__mono">
                      {entry.format ? String(entry.format).toUpperCase() : '—'}
                    </td>
                    <td className="admin-exports-center__mono">
                      {entry.rows != null ? entry.rows : '—'}
                    </td>
                    <td>{entry.actor}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
