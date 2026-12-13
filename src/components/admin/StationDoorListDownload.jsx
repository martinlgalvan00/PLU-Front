import { useState } from 'react'
import { FileDown } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { downloadStationDoorList } from '../../services/stationDoorListPdf.js'

const RETRY_DELAY_MS = 900
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// 5xx o sin respuesta (red): la base ocupada se recupera en segundos. El freno
// (429) y los rechazos (4xx) no se reintentan.
const isTransient = (error) => !(error?.status >= 400 && error?.status < 500)

/** Una bajada con un solo reintento si el servidor estaba ocupado. */
async function downloadWithRetry(eventSlug, options) {
  try {
    return await downloadStationDoorList(eventSlug, options)
  } catch (error) {
    if (!isTransient(error)) throw error
    await wait(RETRY_DELAY_MS)
    return downloadStationDoorList(eventSlug, options)
  }
}

/**
 * Cuarta vía del puesto: bajar al teléfono la lista de respaldo en PDF, para
 * trabajar si el sistema no anda. Se baja con señal, al empezar el turno.
 */
export default function StationDoorListDownload({ eventSlug, online = true }) {
  const { t, locale } = useI18n()
  const [state, setState] = useState({ status: 'idle', count: 0 })
  const busy = state.status === 'loading'

  async function handleDownload() {
    if (busy) return
    setState({ status: 'loading', count: 0 })
    try {
      const count = await downloadWithRetry(eventSlug, { locale, t })
      setState({ status: 'done', count })
    } catch (error) {
      setState({ status: error?.status === 429 ? 'throttled' : 'failed', count: 0 })
    }
  }

  const message = !online
    ? t('securityGate.station.list.offline')
    : state.status === 'loading'
      ? t('securityGate.station.list.downloading')
      : state.status === 'done'
        ? t(state.count === 1 ? 'securityGate.station.list.doneOne' : 'securityGate.station.list.done', { count: state.count })
        : state.status === 'failed'
          ? t('securityGate.station.list.failed')
          : state.status === 'throttled'
            ? t('securityGate.station.list.throttled')
            : t('securityGate.station.list.hint')

  const failed = online && (state.status === 'failed' || state.status === 'throttled')

  return (
    <section className="station-backup" aria-labelledby="station-backup-heading">
      <FileDown size={18} aria-hidden />
      <div className="station-backup__copy">
        <strong id="station-backup-heading">{t('securityGate.station.list.heading')}</strong>
        {/* Región viva sin rol "status": el puesto ya tiene la suya (el
            resultado del escaneo). Anuncia sólo lo que cambia al tocar
            "Bajar lista"; una falla se anuncia como alerta. */}
        <span
          aria-live="polite"
          role={failed ? 'alert' : undefined}
          data-state={online ? state.status : 'offline'}
        >
          {message}
        </span>
      </div>
      <button
        type="button"
        className="btn btn--ghost btn--sm"
        disabled={!online || busy}
        aria-busy={busy || undefined}
        onClick={handleDownload}
      >
        {t('securityGate.station.list.download')}
      </button>
    </section>
  )
}
