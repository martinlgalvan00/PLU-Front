import { useState } from 'react'
import { Download, FileSpreadsheet, LoaderCircle } from 'lucide-react'

import { useI18n } from '../../i18n/I18nProvider.jsx'
import { notifyError } from '../../lib/adminToast.js'
import { downloadEventDashboard } from '../../services/eventDashboardExport.js'

/**
 * «Tablero en Excel» en el Resumen del evento: un .xlsx con indicadores,
 * gráficos y filtros, con los datos de este momento. Lo ve quien puede exportar
 * participantes (`admin.exports.admin`).
 */
export default function AdminEventDashboardExport({ eventSlug, download = downloadEventDashboard }) {
  const { t } = useI18n()
  const [state, setState] = useState({ busy: false, result: null, error: '' })

  async function handleDownload() {
    if (state.busy) return
    setState({ busy: true, result: null, error: '' })
    try {
      const result = await download(eventSlug)
      setState({ busy: false, result, error: '' })
    } catch (error) {
      const message = t('admin.eventDashboardExport.error')
      notifyError(error?.message ? `${message} (${error.message})` : message)
      setState({ busy: false, result: null, error: message })
    }
  }

  const { busy, result, error } = state
  const titleId = `event-dashboard-export-${eventSlug}`
  return (
    <section className="admin-event-workspace__card admin-event-dashboard-export" aria-labelledby={titleId}>
      <header className="admin-event-workspace__card-head">
        <h2 id={titleId} className="admin-event-workspace__card-title">
          {t('admin.eventDashboardExport.title')}
        </h2>
      </header>
      <button
        type="button"
        className="admin-event-workspace__goto admin-event-dashboard-export__action"
        onClick={handleDownload}
        disabled={busy}
        aria-busy={busy || undefined}
      >
        <FileSpreadsheet size={17} aria-hidden />
        <span className="admin-event-workspace__goto-copy">
          <span className="admin-event-workspace__goto-title">
            {busy ? t('admin.eventDashboardExport.busy') : t('admin.eventDashboardExport.action')}
          </span>
          <span className="admin-event-workspace__goto-value">{t('admin.eventDashboardExport.hint')}</span>
        </span>
        {busy ? (
          <LoaderCircle size={15} aria-hidden className="is-spinning admin-event-dashboard-export__icon" />
        ) : (
          <Download size={15} aria-hidden className="admin-event-dashboard-export__icon" />
        )}
      </button>
      <p className="admin-event-dashboard-export__status" role="status" aria-live="polite">
        {result
          ? t('admin.eventDashboardExport.done', {
              cutoff: result.cutoffLabel,
              tickets: result.tickets,
              competitors: result.competitors,
              scans: result.scans,
            })
          : error}
      </p>
      {result?.truncated ? (
        <p className="admin-event-dashboard-export__warning" role="alert">
          {t('admin.eventDashboardExport.truncated')}
        </p>
      ) : null}
    </section>
  )
}
