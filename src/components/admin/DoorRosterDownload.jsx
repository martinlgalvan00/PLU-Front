import { useState } from 'react'
import { FileDown, FileSpreadsheet } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { downloadDoorRoster } from '../../services/doorRosterExport.js'

/**
 * Padrón de competidores para seguridad: nombre, DNI, edad, entrenador y
 * día/ronda/plataforma de cada inscripto, en PDF (para imprimir) o Excel.
 * Lo baja un admin para entregarlo al equipo de puerta; cada descarga queda
 * auditada en el servidor.
 */
export default function DoorRosterDownload({ eventSlug }) {
  const { locale, t } = useI18n()
  const [busy, setBusy] = useState(null)
  const [message, setMessage] = useState(null)

  async function download(format) {
    setBusy(format)
    setMessage(null)
    try {
      const count = await downloadDoorRoster({ eventSlug, format, locale, t })
      setMessage(
        count > 0
          ? { tone: 'ok', text: t('admin.doorRoster.done', { count }) }
          : { tone: 'ok', text: t('admin.doorRoster.empty') },
      )
    } catch (error) {
      setMessage({ tone: 'error', text: error?.message || t('admin.doorRoster.error') })
    } finally {
      setBusy(null)
    }
  }

  return (
    <section
      className="admin-event-security admin-door-roster"
      aria-labelledby={`door-roster-${eventSlug}`}
    >
      <div className="admin-event-security__head">
        <div>
          <h3 id={`door-roster-${eventSlug}`}>{t('admin.doorRoster.title')}</h3>
          <p className="admin-event-security__lead">{t('admin.doorRoster.lead')}</p>
        </div>
        <div className="admin-door-roster__actions">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => download('pdf')}
            disabled={Boolean(busy)}
            aria-busy={busy === 'pdf' || undefined}
          >
            <FileDown size={16} aria-hidden />
            {t(busy === 'pdf' ? 'admin.doorRoster.downloading' : 'admin.doorRoster.pdf')}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => download('xlsx')}
            disabled={Boolean(busy)}
            aria-busy={busy === 'xlsx' || undefined}
          >
            <FileSpreadsheet size={16} aria-hidden />
            {t(busy === 'xlsx' ? 'admin.doorRoster.downloading' : 'admin.doorRoster.xlsx')}
          </button>
        </div>
      </div>
      {message ? (
        <p
          className={
            message.tone === 'error' ? 'admin-users__form-error' : 'admin-event-security__notice'
          }
          role={message.tone === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      ) : null}
      <p className="admin-door-roster__note">{t('admin.doorRoster.privacy')}</p>
    </section>
  )
}
