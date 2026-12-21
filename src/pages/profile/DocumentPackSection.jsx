import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, FileText, IdCard, Stethoscope } from 'lucide-react'
import FileUploadField from '../../components/ui/FileUploadField.jsx'
import useModalDialog from '../../hooks/useModalDialog.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import {
  documentPackFocus,
  isDocumentPackComplete,
  OPTIONAL_ATHLETE_DOCUMENT_KINDS,
  requiredDocumentKinds,
} from '../../lib/athleteDocuments.js'
import { formatBytesShort } from '../../lib/uploadFileUtils.js'
import {
  ATHLETE_DOCUMENT_FILE_ACCEPT,
  athleteDocumentUrl,
  prepareAthleteDocumentFile,
} from '../../services/athleteDocumentService.js'
import '../../styles/components/athlete-documents.css'

const KIND_ICONS = {
  dni_front: IdCard,
  dni_back: IdCard,
  medical_certificate: Stethoscope,
  minor_authorization: FileText,
}

function filePreviewUrl(file) {
  try {
    if (typeof URL?.createObjectURL !== 'function') return ''
    return URL.createObjectURL(file)
  } catch {
    return ''
  }
}

function PendingPdf({ file, href, label, t }) {
  const [preview, setPreview] = useState(null)
  useEffect(() => {
    let cancelled = false
    let url
    import('../../lib/compressPdfFile.js')
      .then(({ previewPdf }) => previewPdf(file))
      .then(({ image, pages }) => {
        if (cancelled) return
        url = image && filePreviewUrl(image)
        setPreview({ url, pages })
      })
      .catch(() => {
        if (!cancelled) setPreview({})
      })
    return () => {
      cancelled = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [file])
  return (
    <>
      {!preview && <span role="status">{t('account.documents.previewLoading')}</span>}
      {preview?.url && <img src={preview.url} alt={label} />}
      <a href={href} target="_blank" rel="noreferrer" className="account-documents__preview-link">
        {t('account.documents.viewPdf')}
        {preview?.pages > 1 && preview.url ? ` · 1 / ${preview.pages}` : ''}
      </a>
    </>
  )
}

function DocumentPreview({ label, pdf, src }) {
  const [broken, setBroken] = useState(false)
  if (!src || broken) {
    return <p className="account-documents-dialog__meta">{label}</p>
  }
  if (pdf) {
    return <iframe title={label} src={src} />
  }
  return <img src={src} alt={label} onError={() => setBroken(true)} />
}

function DocumentConfirmDialog({ busy, error, kindLabel, onCancel, onConfirm, pending, replacing, t }) {
  const titleId = useId()
  const { panelRef, initialFocusRef, onKeyDown } = useModalDialog({ onClose: onCancel })
  const size = formatBytesShort(pending.file?.size)
  const originalBytes = Number(pending.metrics?.originalBytes)
  const finalBytes = Number(pending.file?.size)
  const savedLabel =
    Number.isFinite(originalBytes) &&
    Number.isFinite(finalBytes) &&
    originalBytes > finalBytes * 1.15
      ? `${size} (${t('account.documents.before', { size: formatBytesShort(originalBytes) })})`
      : size
  const meta = [pending.file?.name, savedLabel].filter(Boolean).join(' · ')

  return createPortal(
    <div className="account-documents-dialog">
      <button
        type="button"
        className="account-documents-dialog__backdrop"
        aria-label={t('account.documents.confirmCancel')}
        onClick={onCancel}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="account-documents-dialog__panel"
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className="account-documents-dialog__title">
          {t('account.documents.confirmTitle')}
        </h2>
        <p className="account-documents-dialog__kind">{kindLabel}</p>
        <p className="account-documents-dialog__lead">
          {replacing ? t('account.documents.confirmReplace') : t('account.documents.confirmLead')}
        </p>
        <div className="account-documents-dialog__frame">
          {pending.pdf ? (
            <PendingPdf file={pending.file} href={pending.previewUrl} label={kindLabel} t={t} />
          ) : (
            <DocumentPreview label={kindLabel} src={pending.previewUrl} />
          )}
        </div>
        {meta ? <p className="account-documents-dialog__meta">{meta}</p> : null}
        {error ? <p role="alert" className="account-documents__error">{error}</p> : null}
        <div className="account-documents-dialog__actions">
          <button
            ref={initialFocusRef}
            type="button"
            className="btn btn--secondary"
            onClick={onCancel}
            disabled={busy}
          >
            {t('account.documents.confirmCancel')}
          </button>
          <button type="button" className="btn" onClick={onConfirm} disabled={busy}>
            {busy ? t('account.documents.uploading') : t('account.documents.confirmAction')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function DocumentViewerDialog({ href, label, onClose, pdf, t }) {
  const titleId = useId()
  const { panelRef, initialFocusRef, onKeyDown } = useModalDialog({ onClose })

  return createPortal(
    <div className="account-documents-dialog">
      <button
        type="button"
        className="account-documents-dialog__backdrop"
        aria-label={t('account.documents.viewerClose')}
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="account-documents-dialog__panel account-documents-dialog__panel--viewer"
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className="account-documents-dialog__title">
          {label}
        </h2>
        <div className="account-documents-dialog__frame">
          <DocumentPreview label={label} pdf={pdf} src={href} />
        </div>
        <div className="account-documents-dialog__actions">
          <a className="btn btn--secondary" href={href} target="_blank" rel="noreferrer">
            {pdf ? t('account.documents.viewPdf') : t('account.documents.openOriginal')}
          </a>
          <button ref={initialFocusRef} type="button" className="btn" onClick={onClose}>
            {t('account.documents.viewerClose')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export default function DocumentPackSection({ athlete, onUploadDocument, variant = 'account', lead }) {
  const { t } = useI18n()
  const checkout = variant === 'checkout'
  const member = variant === 'member'
  const [busyKinds, setBusyKinds] = useState(() => new Set())
  const busyRef = useRef(new Set())
  const [errors, setErrors] = useState({})
  const [pending, setPending] = useState(null)
  const [viewing, setViewing] = useState(null)
  const required = requiredDocumentKinds(athlete)
  const optional = OPTIONAL_ATHLETE_DOCUMENT_KINDS
  const documentsByKind = useMemo(() => {
    const map = new Map()
    for (const row of athlete?.documents ?? []) {
      if (row?.kind) map.set(row.kind, row)
    }
    return map
  }, [athlete?.documents])
  const pack = isDocumentPackComplete(athlete, athlete?.documents)

  useEffect(() => {
    const previewUrl = pending?.previewUrl
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [pending])

  async function handleFile(kind, file, confirmed = false) {
    if (!file || !onUploadDocument || busyRef.current.has(kind)) return
    // El perfil tiene una única vista previa. Evitar que se pisen dos selecciones.
    if (member && (busyRef.current.size || (pending && !confirmed))) return
    busyRef.current.add(kind)
    setBusyKinds(new Set(busyRef.current))
    setErrors((current) => ({ ...current, [kind]: '' }))
    try {
      let ready = file
      if (!confirmed) {
        const prepared = await prepareAthleteDocumentFile(file)
        if (prepared.error) {
          setErrors((current) => ({ ...current, [kind]: prepared.error }))
          return
        }
        ready = prepared.file
        if (member) {
          setViewing(null)
          setPending({
            kind,
            file: ready,
            metrics: prepared.metrics,
            pdf: prepared.contentType === 'application/pdf',
            previewUrl: filePreviewUrl(ready),
          })
          return
        }
      }
      const result = await onUploadDocument(athlete.id, kind, ready)
      if (result?.error) {
        setErrors((current) => ({ ...current, [kind]: result.error }))
      } else if (confirmed) {
        setPending(null)
      }
    } catch (error) {
      setErrors((current) => ({
        ...current,
        [kind]: error?.message || t('account.documents.uploadFailed'),
      }))
    } finally {
      busyRef.current.delete(kind)
      setBusyKinds(new Set(busyRef.current))
    }
  }

  function renderKind(kind) {
    const uploaded = documentsByKind.get(kind)
    const Icon = KIND_ICONS[kind] ?? FileText
    const busy = busyKinds.has(kind)
    const previewUrl = uploaded
      ? athleteDocumentUrl(kind, uploaded.uploadedAt ?? uploaded.uploaded_at)
      : null
    const isPdf = uploaded?.contentType
      ? uploaded.contentType === 'application/pdf'
      : /\.pdf$/i.test(uploaded?.originalName || '')
    const label = t(`account.documents.kinds.${kind}`)
    return (
      <li key={kind} className={`account-documents__item${uploaded ? ' is-uploaded' : ''}`}>
        <span className="account-documents__icon" aria-hidden>
          {uploaded ? (
            <Check size={16} strokeWidth={2.25} />
          ) : (
            <Icon size={16} strokeWidth={1.75} />
          )}
        </span>
        <div className="account-documents__copy">
          <p className="account-documents__name">{label}</p>
          {member && uploaded ? null : (
            <p className="account-documents__hint">{t(`account.documents.hints.${kind}`)}</p>
          )}
          {previewUrl ? (
            member ? (
              <button
                type="button"
                className="account-documents__preview-link"
                aria-label={`${isPdf ? t('account.documents.viewPdf') : t('account.documents.view')} ${label}`}
                onClick={() => setViewing({ href: previewUrl, label, pdf: isPdf })}
              >
                {isPdf ? t('account.documents.viewPdf') : t('account.documents.view')}
              </button>
            ) : isPdf ? (
              <a
                className="account-documents__preview-link"
                href={previewUrl}
                target="_blank"
                rel="noreferrer"
              >
                {t('account.documents.viewPdf')}
              </a>
            ) : (
              <img
                className="account-documents__preview"
                src={previewUrl}
                alt=""
                loading="lazy"
                decoding="async"
                onError={(event) => {
                  event.currentTarget.hidden = true
                }}
              />
            )
          ) : null}
          {errors[kind] && pending?.kind !== kind ? (
            <p className="account-documents__error" role="alert">
              {errors[kind]}
            </p>
          ) : null}
        </div>
        <FileUploadField
          variant="action"
          label={label}
          id={`account-document-${variant}-${kind}`}
          busy={busy}
          disabled={member && busyKinds.size > 0}
          chooseLabel={uploaded ? t('account.documents.replace') : t('account.documents.upload')}
          uploadingLabel={t('account.documents.uploading')}
          accept={ATHLETE_DOCUMENT_FILE_ACCEPT}
          onFile={(file) => {
            void handleFile(kind, file)
          }}
        />
      </li>
    )
  }

  const focus = documentPackFocus(pack.missing)
  const checkoutTitleKey =
    focus === 'guardian'
      ? 'account.documents.checkoutGuardianTitle'
      : focus === 'dni_and_guardian'
        ? 'account.documents.checkoutDniGuardianTitle'
        : 'account.documents.checkoutTitle'
  const checkoutLeadKey =
    focus === 'guardian'
      ? 'account.documents.checkoutGuardianLead'
      : focus === 'dni_and_guardian'
        ? 'account.documents.checkoutDniGuardianLead'
        : 'account.documents.checkoutLead'
  const titleId = checkout
    ? 'account-documents-checkout-title'
    : member
      ? 'account-documents-member-title'
      : 'account-documents-title'
  const variantClass = checkout
    ? ' account-documents--checkout'
    : member
      ? ' account-documents--member'
      : ''
  const pendingLabel = pending ? t(`account.documents.kinds.${pending.kind}`) : ''

  return (
    <section
      className={`account-data-group account-documents${variantClass}`}
      aria-labelledby={titleId}
      data-account-documents
      tabIndex={-1}
    >
      <div className="account-data-group__header">
        <div className="account-data-group__meta">
          <p className="account-data-group__label">{t('account.documents.eyebrow')}</p>
          <h3 id={titleId} className="account-data-group__title">
            {checkout
              ? t(checkoutTitleKey)
              : member
                ? t('account.documents.memberTitle')
                : t('account.documents.title')}
          </h3>
          <p className="account-data-group__note">
            {checkout
              ? t(checkoutLeadKey)
              : member
                ? lead ?? t('account.documents.memberLead')
                : t('account.documents.lead')}
          </p>
        </div>
        <span className="account-data-group__required-note">
          {pack.complete
            ? t('account.documents.complete')
            : t(`account.documents.pending_${pack.missing.length === 1 ? 'one' : 'other'}`, {
                count: pack.missing.length,
              })}
        </span>
      </div>
      <ul className="account-documents__list">{required.map((kind) => renderKind(kind))}</ul>
      {optional.length > 0 ? (
        <>
          <p className="account-data-group__label account-documents__optional-label">
            {t('account.documents.optionalLabel')}
          </p>
          <ul className="account-documents__list account-documents__list--optional">
            {optional.map((kind) => renderKind(kind))}
          </ul>
        </>
      ) : null}
      {member && pending ? (
        <DocumentConfirmDialog
          busy={busyKinds.has(pending.kind)}
          kindLabel={pendingLabel}
          error={errors[pending.kind]}
          onCancel={() => {
            if (!busyRef.current.has(pending.kind)) setPending(null)
          }}
          onConfirm={() => void handleFile(pending.kind, pending.file, true)}
          pending={pending}
          replacing={documentsByKind.has(pending.kind)}
          t={t}
        />
      ) : null}
      {member && viewing ? (
        <DocumentViewerDialog
          href={viewing.href}
          label={viewing.label}
          onClose={() => setViewing(null)}
          pdf={viewing.pdf}
          t={t}
        />
      ) : null}
    </section>
  )
}
