import { Camera, Check, Upload } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import '../../styles/components/upload-camera.css'
import { UPLOAD_DOCUMENT_ACCEPT } from '../../lib/uploadFileUtils.js'

function takeFile(event, onFile) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (file) onFile?.(file)
}

// El selector normal sigue disponible aunque la cámara no tenga permiso.
export function CameraUpload({ facing = 'environment', busy, label, onFile }) {
  const { t } = useI18n()
  const camera = t('account.documents.camera')
  return (
    <label className="upload-camera">
      <input
        type="file"
        accept="image/*"
        capture={facing}
        aria-label={label ? `${camera} · ${label}` : camera}
        disabled={busy}
        onChange={(event) => takeFile(event, onFile)}
      />
      <Camera size={16} aria-hidden />
      {camera}
    </label>
  )
}

/**
 * Input de archivo compartido: staff (drop) y legajo de afiliación (acción).
 * La compresión y el signed upload viven en el caller.
 */
export default function FileUploadField({
  accept = UPLOAD_DOCUMENT_ACCEPT,
  busy = false,
  facing = 'environment',
  disabled = false,
  chooseLabel = 'Elegir archivo',
  done = false,
  doneLabel = 'Archivo cargado',
  error,
  hint,
  id,
  label,
  onFile,
  uploadingLabel = 'Subiendo…',
  variant = 'drop',
}) {
  const inputId =
    id ?? (label ? `file-upload-${String(label).replace(/\s+/g, '-').toLowerCase()}` : undefined)

  const handleChange = (event) => takeFile(event, onFile)
  const camera = <CameraUpload facing={facing} busy={busy || disabled} label={label} onFile={onFile} />

  const icon = done ? (
    <Check size={variant === 'action' ? 14 : 16} aria-hidden />
  ) : busy ? (
    <span className="plu-spinner" aria-hidden />
  ) : (
    <Upload size={variant === 'action' ? 14 : 16} aria-hidden />
  )
  const statusLabel = done ? doneLabel : busy ? uploadingLabel : chooseLabel

  if (variant === 'action') {
    return (
      <div className="account-documents__actions">
        <label className={`account-documents__action${busy ? ' is-busy' : ''}`} htmlFor={inputId}>
          <input
            id={inputId}
            type="file"
            accept={accept}
            aria-label={label ? `${statusLabel} · ${label}` : statusLabel}
            disabled={busy || disabled}
            onChange={handleChange}
          />
          {icon}
          <span>{statusLabel}</span>
          {error ? (
            <span className="account-documents__error" role="alert">
              {error}
            </span>
          ) : null}
        </label>
        {camera}
      </div>
    )
  }

  return (
    <div className="staff-application__file">
      {label ? <span className="field__label">{label}</span> : null}
      <label htmlFor={inputId} className={`staff-application__file-drop${busy ? ' is-busy' : ''}`}>
        <input
          id={inputId}
          type="file"
          accept={accept}
          aria-label={label ? `${statusLabel} · ${label}` : statusLabel}
          disabled={busy || disabled}
          onChange={handleChange}
        />
        {icon}
        <span>{statusLabel}</span>
      </label>
      {camera}
      {hint ? <small>{hint}</small> : null}
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  )
}
