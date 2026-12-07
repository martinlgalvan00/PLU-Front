import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { FileCheck2, Printer, X } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { ApiError } from '../../lib/api.js'
import OfficialDocumentSheet from '../../components/documents/OfficialDocumentSheet.jsx'
import {
  fetchMyOfficialDocuments,
  issueMyOfficialDocument,
} from '../../services/officialDocumentService.js'

const EVENT_KINDS = ['registration_certificate', 'accreditation_certificate', 'participation_certificate']

/**
 * Certificados del atleta por torneo: inscripción, acreditación y
 * participación. Cada uno se emite una sola vez (pedirlo de nuevo devuelve el
 * mismo) y se puede imprimir o verificar. Lo que todavía no corresponde se
 * muestra con el motivo, sin botón.
 */
export default function OfficialDocumentsPanel() {
  const { t } = useI18n()
  const headingId = useId()
  const sheetHeadingId = useId()
  const sheetRef = useRef(null)
  const [state, setState] = useState({ status: 'loading', data: null })
  const [busyKey, setBusyKey] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)

  const load = useCallback(async () => {
    setState((current) => ({ status: current.data ? 'ready' : 'loading', data: current.data }))
    try {
      setState({ status: 'ready', data: await fetchMyOfficialDocuments() })
    } catch (loadError) {
      // Sin la tabla en la base (503 de despliegue parcial) no se muestra nada.
      setState({ status: loadError?.status === 503 ? 'hidden' : 'error', data: null })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (open) sheetRef.current?.focus()
  }, [open])

  async function issue(registrationId, kind) {
    const key = `${registrationId}:${kind}`
    setBusyKey(key)
    setError('')
    try {
      const { document } = await issueMyOfficialDocument({ kind, registrationId })
      setState((current) => ({
        ...current,
        data: current.data
          ? {
              ...current.data,
              documents: [document, ...current.data.documents.filter((doc) => doc.id !== document.id)],
            }
          : current.data,
      }))
      setOpen(document)
    } catch (issueError) {
      setError(
        issueError instanceof ApiError && issueError.status < 500
          ? issueError.message
          : t('documents.panel.issueError'),
      )
    } finally {
      setBusyKey(null)
    }
  }

  if (state.status === 'hidden') return null

  const events = state.data?.events ?? []
  const documents = state.data?.documents ?? []
  const issuedFor = (registrationId, kind) =>
    documents.find((doc) => doc.registrationId === registrationId && doc.kind === kind)

  return (
    <section className="official-docs-panel" aria-labelledby={headingId}>
      <div className="official-docs-panel__head">
        <h3 id={headingId}>{t('documents.panel.title')}</h3>
        <p>{t('documents.panel.lead')}</p>
      </div>

      {state.status === 'loading' ? (
        <p className="official-docs-panel__note" role="status">
          {t('documents.panel.loading')}
        </p>
      ) : null}
      {state.status === 'error' ? (
        <p className="official-docs-panel__note" role="alert">
          {t('documents.panel.loadError')}{' '}
          <button type="button" className="official-docs-panel__link" onClick={() => void load()}>
            {t('documents.panel.retry')}
          </button>
        </p>
      ) : null}
      {state.status === 'ready' && events.length === 0 ? (
        <p className="official-docs-panel__note">{t('documents.panel.empty')}</p>
      ) : null}

      {events.length > 0 ? (
        <ul className="official-docs-panel__list">
          {events.map((entry) => (
            <li key={entry.registrationId} className="official-docs-panel__event">
              <p className="official-docs-panel__event-title">{entry.event.title}</p>
              <ul className="official-docs-panel__kinds">
                {EVENT_KINDS.map((kind) => {
                  const existing = issuedFor(entry.registrationId, kind)
                  const eligibility = entry.eligibility?.[kind] ?? { ok: false }
                  const key = `${entry.registrationId}:${kind}`
                  return (
                    <li key={kind}>
                      <span className="official-docs-panel__kind">{t(`documents.kinds.${kind}`)}</span>
                      {existing ? (
                        <button
                          type="button"
                          className="card-trigger-btn"
                          onClick={() => setOpen(existing)}
                        >
                          <FileCheck2 className="card-trigger-btn__icon" size={16} aria-hidden />
                          {t('documents.panel.view')}
                        </button>
                      ) : eligibility.ok ? (
                        <button
                          type="button"
                          className="card-trigger-btn"
                          disabled={Boolean(busyKey)}
                          aria-busy={busyKey === key || undefined}
                          onClick={() => void issue(entry.registrationId, kind)}
                        >
                          {t(busyKey === key ? 'documents.panel.issuing' : 'documents.panel.issue')}
                        </button>
                      ) : (
                        <span className="official-docs-panel__reason">
                          {t(`documents.reasons.${eligibility.reason ?? 'not_confirmed'}`)}
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <p className="official-docs-panel__error" role="alert">
          {error}
        </p>
      ) : null}

      {open ? (
        <div className="official-docs-panel__viewer" ref={sheetRef} tabIndex={-1}>
          <div className="official-docs-panel__actions">
            <button type="button" className="card-trigger-btn" onClick={() => window.print()}>
              <Printer className="card-trigger-btn__icon" size={16} aria-hidden />
              {t('documents.panel.print')}
            </button>
            <button type="button" className="card-trigger-btn" onClick={() => setOpen(null)}>
              <X className="card-trigger-btn__icon" size={16} aria-hidden />
              {t('documents.panel.close')}
            </button>
          </div>
          <OfficialDocumentSheet document={open} headingId={sheetHeadingId} print />
        </div>
      ) : null}
    </section>
  )
}
