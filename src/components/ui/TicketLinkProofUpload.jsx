import { useRef, useState } from 'react'
import { FileText, LoaderCircle, Upload } from 'lucide-react'
import Button from './Button.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { proofSourceLimit } from '../../lib/proofFileLimits.js'
import { resolveUploadFileType, UPLOAD_DOCUMENT_ACCEPT } from '../../lib/uploadFileUtils.js'

/**
 * La foto del comprobante desde el link del mail (`?ref=&k=`). Quien cerró la
 * pestaña de la compra no tenía por dónde mandarla. `onUpload(file)` sube y
 * registra; al terminar la compra queda esperando la revisión del staff.
 */
export default function TicketLinkProofUpload({ onUpload, onUploaded }) {
  const { t } = useI18n()
  const inputRef = useRef(null)
  const [file, setFile] = useState(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  function pick(next) {
    setError('')
    if (!next) return
    const resolvedType = resolveUploadFileType(next, { allowPdf: true })
    const problem = !resolvedType
      ? 'pages.tickets.proofInvalidType'
      : next.size > proofSourceLimit({ ...next, type: resolvedType })
        ? 'pages.tickets.proofTooLarge'
        : null
    if (problem) {
      setFile(null)
      if (inputRef.current) inputRef.current.value = ''
      setError(t(problem))
      return
    }
    setFile(next)
  }

  async function submit(event) {
    event.preventDefault()
    if (!file || sending) return
    setSending(true)
    setError('')
    try {
      const result = await onUpload(file)
      setSent(true)
      onUploaded?.(result)
    } catch (failure) {
      setError(failure?.message || t('pages.tickets.lookup.proof.failed'))
    } finally {
      setSending(false)
    }
  }

  if (sent) {
    return (
      <p className="ticket-link-proof__sent" role="status">
        {t('pages.tickets.lookup.proof.sent')}
      </p>
    )
  }

  return (
    <form className="ticket-link-proof" onSubmit={submit}>
      <p className="ticket-link-proof__title">{t('pages.tickets.lookup.proof.title')}</p>
      <p className="ticket-link-proof__lead">{t('pages.tickets.lookup.proof.lead')}</p>
      <label className="ticket-link-proof__pick">
        <input
          ref={inputRef}
          type="file"
          accept={UPLOAD_DOCUMENT_ACCEPT}
          className="ticket-link-proof__input"
          onChange={(event) => pick(event.target.files?.[0] ?? null)}
          disabled={sending}
        />
        <span className="ticket-link-proof__pick-icon" aria-hidden>
          {file ? <FileText size={18} /> : <Upload size={18} />}
        </span>
        <span className="ticket-link-proof__pick-copy">
          <strong>{file ? file.name : t('pages.tickets.lookup.proof.pick')}</strong>
          <small>
            {file ? t('pages.tickets.lookup.proof.change') : t('pages.tickets.lookup.proof.hint')}
          </small>
        </span>
      </label>
      <Button type="submit" disabled={!file || sending}>
        {sending ? (
          <LoaderCircle size={15} aria-hidden className="is-spinning" />
        ) : (
          <Upload size={15} aria-hidden />
        )}
        {sending
          ? t('pages.tickets.lookup.proof.submitting')
          : t('pages.tickets.lookup.proof.submit')}
      </Button>
      {error ? (
        <p className="ticket-link-proof__error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  )
}
