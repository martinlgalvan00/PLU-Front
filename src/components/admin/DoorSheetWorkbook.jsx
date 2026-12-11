import { useId, useMemo, useRef, useState } from 'react'
import { FileDown, FileSpreadsheet, Upload } from 'lucide-react'
import Button from '../ui/Button.jsx'
import { Field } from '../ui/FormFields.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { argentinaDay, parseDoorSheet } from '../../lib/doorSheetMarks.js'
import { formatScheduleDate } from '../../lib/eventSchedule.js'
import {
  downloadDoorSheet,
  readDoorSheetFile,
  submitDoorSheetMarks,
} from '../../services/doorSheetExport.js'
import { digitizePaperSheet } from '../../services/ticketApi.js'
import PaperDigitizationResults from './PaperDigitizationResults.jsx'
import '../../styles/pages/admin-event-security.css'

/**
 * Planilla de puerta completa (plan B, Nivel 3). Arriba se baja: todos los que
 * pueden entrar, con DNI, código de puerta, referencia e ingresos ya hechos.
 * Abajo vuelve marcada: se lee el mismo Excel, se muestra qué filas se
 * entienden y se cargan por la digitalización en papel, que aplica la regla
 * del QR y no pisa choques. Es del responsable de puerta: el servidor exige
 * el mismo permiso que digitalizar y audita cada descarga.
 */
export default function DoorSheetWorkbook({
  eventSlug,
  onDownload = downloadDoorSheet,
  onReadFile = readDoorSheetFile,
  onSubmit = digitizePaperSheet,
}) {
  const { locale, t } = useI18n()
  const titleId = useId()
  const inputId = useId()
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(null)
  const [message, setMessage] = useState(null)
  const [fileName, setFileName] = useState('')
  const [sheets, setSheets] = useState(null)
  const [readError, setReadError] = useState('')
  const [day, setDay] = useState(() => argentinaDay())
  const [manualReference, setManualReference] = useState('')
  const [sending, setSending] = useState(null)
  const [response, setResponse] = useState(null)
  const today = argentinaDay()

  const preview = useMemo(
    () => (sheets && /^\d{4}-\d{2}-\d{2}$/.test(day) ? parseDoorSheet(sheets, { day }) : null),
    [sheets, day],
  )
  const meta = preview?.meta ?? null
  const otherEvent = Boolean(meta?.eventSlug && meta.eventSlug !== eventSlug)
  const listReference = (meta?.reference || manualReference).trim()
  const names = useMemo(
    () => new Map((preview?.marks ?? []).map((mark) => [mark.ref, mark.name])),
    [preview],
  )
  const otherDayCount = (preview?.marks ?? []).filter((mark) => mark.otherDay).length
  const noTimeCount = (preview?.marks ?? []).filter((mark) => mark.timeUnknown).length
  const readyCount = preview?.entries?.length ?? 0
  const blocked = !preview?.ok || otherEvent || readyCount === 0 || listReference.length < 3
  const dayText = (value) => formatScheduleDate({ dayDate: value }, locale) || value

  async function download(format) {
    setBusy(format)
    setMessage(null)
    try {
      const count = await onDownload({ eventSlug, format, locale, t })
      setMessage({
        tone: 'ok',
        text: count > 0 ? t('admin.doorSheet.done', { count }) : t('admin.doorSheet.empty'),
      })
    } catch (error) {
      setMessage({ tone: 'error', text: error?.message || t('admin.doorSheet.error') })
    } finally {
      setBusy(null)
    }
  }

  async function handleFile(file) {
    if (!file) return
    setFileName(file.name ?? '')
    setResponse(null)
    setReadError('')
    setSheets(null)
    setBusy('read')
    try {
      const read = await onReadFile(file)
      if (read?.ok) setSheets(read.sheets)
      else setReadError(t('admin.doorSheet.upload.unreadable'))
    } finally {
      setBusy(null)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (blocked) return
    setSending({ sent: 0, total: readyCount })
    setResponse(null)
    const result = await submitDoorSheetMarks({
      eventSlug,
      listReference,
      entries: preview.entries,
      submit: onSubmit,
      onProgress: (progress) => setSending(progress),
    })
    setResponse(result)
    setSending(null)
  }

  return (
    <section className="admin-event-security admin-door-sheet" aria-labelledby={titleId}>
      <div className="admin-event-security__head">
        <div>
          <h3 id={titleId}>{t('admin.doorSheet.title')}</h3>
          <p className="admin-event-security__lead">{t('admin.doorSheet.lead')}</p>
        </div>
        <div className="admin-door-roster__actions">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => download('xlsx')}
            disabled={Boolean(busy) || Boolean(sending)}
            aria-busy={busy === 'xlsx' || undefined}
          >
            <FileSpreadsheet size={16} aria-hidden />
            {t(busy === 'xlsx' ? 'admin.doorSheet.downloading' : 'admin.doorSheet.xlsx')}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => download('pdf')}
            disabled={Boolean(busy) || Boolean(sending)}
            aria-busy={busy === 'pdf' || undefined}
          >
            <FileDown size={16} aria-hidden />
            {t(busy === 'pdf' ? 'admin.doorSheet.downloading' : 'admin.doorSheet.pdf')}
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
      <p className="admin-door-roster__note">{t('admin.doorSheet.privacy')}</p>

      <form className="admin-door-sheet__upload" onSubmit={handleSubmit}>
        <div className="admin-door-sheet__upload-head">
          <h4>{t('admin.doorSheet.upload.title')}</h4>
          <p>{t('admin.doorSheet.upload.lead')}</p>
        </div>
        <div className="admin-door-sheet__pick">
          <input
            ref={inputRef}
            id={inputId}
            className="visually-hidden"
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={Boolean(busy) || Boolean(sending)}
            onChange={(event) => void handleFile(event.target.files?.[0])}
          />
          <label htmlFor={inputId} className="btn btn--ghost btn--small admin-door-sheet__pick-button">
            <Upload size={16} aria-hidden />
            {t(busy === 'read' ? 'admin.doorSheet.upload.reading' : 'admin.doorSheet.upload.pick')}
          </label>
          <span className="admin-door-sheet__file">{fileName || t('admin.doorSheet.upload.noFile')}</span>
        </div>
        {readError ? (
          <p role="alert" className="admin-users__form-error">
            {readError}
          </p>
        ) : null}

        {preview && !preview.ok ? (
          <p role="alert" className="admin-users__form-error">
            {t('admin.doorSheet.upload.noHeader')}
          </p>
        ) : null}

        {preview?.ok ? (
          <>
            <div className="admin-door-sheet__fields">
              <Field
                name="doorSheetDay"
                type="date"
                label={t('admin.doorSheet.upload.dayLabel')}
                value={day}
                disabled={Boolean(sending)}
                onChange={(event) => setDay(event.target.value)}
              />
              {meta?.reference ? (
                <p className="admin-door-sheet__reference">
                  <span>{t('admin.doorSheet.upload.reference')}</span>
                  <code>{meta.reference}</code>
                </p>
              ) : (
                <Field
                  name="doorSheetReference"
                  label={t('admin.doorSheet.upload.referenceLabel')}
                  value={manualReference}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={Boolean(sending)}
                  onChange={(event) => setManualReference(event.target.value)}
                />
              )}
            </div>
            <p className="admin-door-roster__note">{t('admin.doorSheet.upload.dayHint')}</p>

            {otherEvent ? (
              <p role="alert" className="admin-users__form-error">
                {t('admin.doorSheet.upload.otherEvent', { event: meta.eventSlug })}
              </p>
            ) : null}
            {day !== today ? (
              <p className="admin-event-security__notice admin-event-security__notice--warning" role="note">
                {t('admin.doorSheet.upload.notToday', { day: dayText(day) })}
              </p>
            ) : null}
            {noTimeCount > 0 ? (
              <p className="admin-event-security__notice" role="note">
                {t('admin.doorSheet.upload.noTime', { count: noTimeCount })}
              </p>
            ) : null}
            {otherDayCount > 0 && day === today ? (
              <p className="admin-event-security__notice admin-event-security__notice--warning" role="note">
                {t('admin.doorSheet.upload.someOtherDay', { count: otherDayCount })}
              </p>
            ) : null}

            <ul className="admin-door-sheet__summary">
              <li>
                <strong>{readyCount}</strong> {t('admin.doorSheet.upload.ready')}
              </li>
              <li>
                <strong>{preview.issues.length}</strong> {t('admin.doorSheet.upload.issues')}
              </li>
              <li>
                <strong>{preview.unmarked}</strong> {t('admin.doorSheet.upload.unmarked')}
              </li>
            </ul>

            {preview.issues.length > 0 ? (
              <div className="admin-door-sheet__issues">
                <p>{t('admin.doorSheet.upload.issuesLead')}</p>
                <ul>
                  {preview.issues.map((issue) => (
                    <li key={`${issue.line}-${issue.ref}`}>
                      <span className="admin-door-sheet__line">
                        {t('admin.doorSheet.upload.line', { line: issue.line })}
                      </span>
                      <span>
                        {issue.name || issue.ref || '—'} ·{' '}
                        {t(`admin.doorSheet.upload.reason.${issue.reason}`)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <Button type="submit" className="btn--small" disabled={blocked || Boolean(sending)}>
              {sending
                ? t('admin.doorSheet.upload.sending', { sent: sending.sent, total: sending.total })
                : t('admin.doorSheet.upload.submit', { count: readyCount, day: dayText(day) })}
            </Button>
          </>
        ) : null}
      </form>

      {response?.error ? (
        <p role="alert" className="admin-users__form-error">
          {t('admin.doorSheet.upload.partial', {
            sent: response.sent,
            message: response.error?.message || t('admin.eventEditor.security.paper.errorSubmit'),
          })}
        </p>
      ) : null}
      {response && response.results.length > 0 ? (
        // El número PADRON-… no es un listado oficial registrado: avisarlo sería ruido.
        <PaperDigitizationResults response={response} names={names} showListStatus={false} />
      ) : null}
    </section>
  )
}
