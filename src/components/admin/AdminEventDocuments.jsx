import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { FileCheck2, RefreshCw } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { ApiError } from '../../lib/api.js'
import { formatShortStamp } from '../../lib/format.js'
import {
  fetchEventOfficialDocuments,
  revokeOfficialDocument,
} from '../../services/officialDocumentService.js'
import '../../styles/pages/admin-event-documents.css'

const KIND_FILTERS = [
  'all',
  'registration_certificate',
  'accreditation_certificate',
  'participation_certificate',
  'contingency_list',
]

/**
 * Documentos oficiales emitidos para un evento: certificados de atletas y
 * listados de contingencia, con su estado y la revocación con motivo. Se
 * carga al abrirlo (no compite con la puerta) y la revocación la decide el
 * servidor por permiso: sin `admin.registrations.write` vuelve un 403 que se
 * muestra tal cual.
 */
export default function AdminEventDocuments({ eventSlug }) {
  const { locale, t } = useI18n()
  const headingId = useId()
  const reasonId = useId()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState({ status: 'idle', documents: [] })
  const [kind, setKind] = useState('all')
  const [query, setQuery] = useState('')
  const [revoking, setRevoking] = useState(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  const load = useCallback(async () => {
    setState((current) => ({ ...current, status: 'loading' }))
    try {
      const { documents } = await fetchEventOfficialDocuments(eventSlug)
      setState({ status: 'ready', documents })
    } catch (error) {
      setState({
        status: error?.status === 503 ? 'unavailable' : 'error',
        documents: [],
        error: error instanceof ApiError ? error.message : null,
      })
    }
  }, [eventSlug])

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('es')
    return state.documents.filter((doc) => {
      if (kind !== 'all' && doc.kind !== kind) return false
      if (!needle) return true
      return [doc.holder, doc.verificationCode, doc.serial, doc.snapshot?.reference]
        .filter(Boolean)
        .some((value) => String(value).toLocaleLowerCase('es').includes(needle))
    })
  }, [state.documents, kind, query])

  async function confirmRevoke(event) {
    event.preventDefault()
    if (reason.trim().length < 3) return
    setBusy(true)
    setMessage(null)
    try {
      const { document } = await revokeOfficialDocument(revoking.id, reason.trim())
      setState((current) => ({
        ...current,
        documents: current.documents.map((doc) =>
          doc.id === document.id ? { ...doc, revokedAt: document.revokedAt, revokedReason: document.revokedReason } : doc,
        ),
      }))
      setMessage({ tone: 'ok', text: t('admin.documents.revoked', { serial: document.serial }) })
      setRevoking(null)
      setReason('')
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error instanceof ApiError && error.status < 500 ? error.message : t('admin.documents.revokeError'),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="admin-event-security admin-event-documents" aria-labelledby={headingId}>
      <div className="admin-event-security__head">
        <div>
          <h3 id={headingId}>{t('admin.documents.title')}</h3>
          <p className="admin-event-security__lead">{t('admin.documents.lead')}</p>
        </div>
        <button
          type="button"
          className="btn btn--ghost btn--small"
          aria-expanded={open}
          onClick={() => (open ? void load() : setOpen(true))}
          disabled={state.status === 'loading'}
        >
          {open ? <RefreshCw size={16} aria-hidden /> : <FileCheck2 size={16} aria-hidden />}
          {t(open ? 'admin.documents.refresh' : 'admin.documents.open')}
        </button>
      </div>

      {open ? (
        <>
          <div className="admin-event-documents__filters">
            <label className="field">
              <span>{t('admin.documents.kindFilter')}</span>
              <select value={kind} onChange={(event) => setKind(event.target.value)}>
                {KIND_FILTERS.map((value) => (
                  <option key={value} value={value}>
                    {value === 'all' ? t('admin.documents.allKinds') : t(`documents.kinds.${value}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t('admin.documents.search')}</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('admin.documents.searchPlaceholder')}
              />
            </label>
          </div>

          {state.status === 'loading' ? (
            <p className="admin-event-security__notice" role="status">
              {t('admin.documents.loading')}
            </p>
          ) : null}
          {state.status === 'error' ? (
            <p className="admin-users__form-error" role="alert">
              {state.error || t('admin.documents.loadError')}
            </p>
          ) : null}
          {state.status === 'unavailable' ? (
            <p className="admin-event-security__notice" role="status">
              {t('admin.documents.unavailable')}
            </p>
          ) : null}
          {state.status === 'ready' && visible.length === 0 ? (
            <p className="admin-event-security__notice">{t('admin.documents.empty')}</p>
          ) : null}

          {visible.length > 0 ? (
            <div className="admin-event-documents__table-wrap">
              <table className="admin-event-documents__table">
                <caption className="visually-hidden">{t('admin.documents.title')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('admin.documents.columns.serial')}</th>
                    <th scope="col">{t('admin.documents.columns.kind')}</th>
                    <th scope="col">{t('admin.documents.columns.subject')}</th>
                    <th scope="col">{t('admin.documents.columns.issued')}</th>
                    <th scope="col">{t('admin.documents.columns.state')}</th>
                    <th scope="col">
                      <span className="visually-hidden">{t('admin.documents.columns.actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((doc) => (
                    <tr key={doc.id} data-revoked={doc.revokedAt ? true : undefined}>
                      <td className="admin-event-documents__mono">
                        {doc.serial}
                        <small>{doc.verificationCode}</small>
                      </td>
                      <td>{t(`documents.kinds.${doc.kind}`)}</td>
                      <td>{doc.holder ?? doc.snapshot?.reference ?? '—'}</td>
                      <td>{formatShortStamp(doc.issuedAt, locale)}</td>
                      <td>
                        {doc.revokedAt
                          ? t(doc.superseded ? 'admin.documents.state.superseded' : 'admin.documents.state.revoked')
                          : t('admin.documents.state.active')}
                        {doc.revokedReason && !doc.superseded ? <small>{doc.revokedReason}</small> : null}
                      </td>
                      <td>
                        <a className="btn btn--ghost btn--small" href={doc.verifyUrl} target="_blank" rel="noreferrer">
                          {t('admin.documents.verify')}
                        </a>
                        {!doc.revokedAt ? (
                          <button
                            type="button"
                            className="btn btn--ghost btn--small"
                            onClick={() => {
                              setRevoking(doc)
                              setReason('')
                              setMessage(null)
                            }}
                          >
                            {t('admin.documents.revoke')}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {revoking ? (
            <form className="admin-event-documents__revoke" onSubmit={confirmRevoke}>
              <p>
                {t('admin.documents.revokeLead', {
                  kind: t(`documents.kinds.${revoking.kind}`),
                  serial: revoking.serial,
                })}
              </p>
              <label htmlFor={reasonId}>{t('admin.documents.reason')}</label>
              <textarea
                id={reasonId}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                minLength={3}
                maxLength={500}
                rows={2}
                required
              />
              <div className="admin-event-documents__revoke-actions">
                <button
                  type="submit"
                  className="btn btn--small admin-event-documents__danger"
                  disabled={busy || reason.trim().length < 3}
                  aria-busy={busy || undefined}
                >
                  {t(busy ? 'admin.documents.revoking' : 'admin.documents.confirmRevoke')}
                </button>
                <button type="button" className="btn btn--ghost btn--small" onClick={() => setRevoking(null)}>
                  {t('admin.documents.cancel')}
                </button>
              </div>
            </form>
          ) : null}

          {message ? (
            <p
              className={message.tone === 'error' ? 'admin-users__form-error' : 'admin-event-security__notice'}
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
