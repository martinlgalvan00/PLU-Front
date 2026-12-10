import Pill from '../ui/Pill.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import '../../styles/pages/admin-event-security.css'

const OUTCOME_TONE = {
  checked_in: 'success',
  already_used: 'warning',
  other_day: 'warning',
  ambiguous: 'warning',
  not_ready: 'danger',
  not_yet_valid: 'danger',
  expired: 'danger',
  wrong_zone: 'danger',
  not_found: 'danger',
  invalid_ref: 'danger',
  invalid_time: 'danger',
  invalid: 'danger',
}

/**
 * Resultado fila por fila de `POST /api/tickets/checkin/paper`: lo usan la
 * carga por líneas y la planilla de puerta en Excel. `names` (ref → nombre)
 * es opcional: la planilla lo tiene, las líneas pegadas no. `showListStatus`
 * avisa si el número no es de un listado oficial vigente; la planilla en
 * Excel no es un listado registrado, así que lo apaga.
 */
export default function PaperDigitizationResults({ response, names = null, showListStatus = true }) {
  const { t, locale } = useI18n()
  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  })
  const results = response?.results ?? []
  const admitted = results.filter((row) => row.outcome === 'checked_in').length

  return (
    <div className="admin-paper-digitization__result" role="status">
      <p>
        {t('admin.eventEditor.security.paper.summary', { admitted, total: results.length })}
        {showListStatus &&
        (response?.listStatus === 'superseded' || response?.listStatus === 'unregistered') ? (
          <>
            {' '}
            <Pill tone="warning">
              {t(`admin.eventEditor.security.paper.listStatus.${response.listStatus}`)}
            </Pill>
          </>
        ) : null}
      </p>
      <ul>
        {results.map((row) => (
          <li key={row.ref}>
            <code>{row.ref}</code>
            {names?.get(row.ref) ? <strong>{names.get(row.ref)}</strong> : null}
            <Pill tone={OUTCOME_TONE[row.outcome] ?? 'neutral'}>
              {t(`admin.eventEditor.security.paper.outcome.${row.outcome}`)}
            </Pill>
            {row.previous ? (
              <span>
                {row.previous.sameList
                  ? t('admin.eventEditor.security.paper.previousSame')
                  : t('admin.eventEditor.security.paper.previous', {
                      time: row.previous.at ? timeFormatter.format(new Date(row.previous.at)) : '—',
                      gate: row.previous.gate || '—',
                    })}
              </span>
            ) : null}
            {row.timeUnknown ? <span>{t('admin.eventEditor.security.paper.timeUnknown')}</span> : null}
            {row.dayLocked ? <span>{t('admin.eventEditor.security.paper.dayLocked')}</span> : null}
            {row.dayConflict ? (
              <Pill tone="danger">
                {t('admin.eventEditor.security.paper.dayConflict', { day: row.lockedDay ?? '' })}
              </Pill>
            ) : null}
            {row.dayLockFailed ? (
              <Pill tone="warning">{t('admin.eventEditor.security.paper.dayLockFailed')}</Pill>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
