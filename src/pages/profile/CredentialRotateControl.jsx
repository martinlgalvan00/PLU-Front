import { useId, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import Button from '../../components/ui/Button.jsx'
import PublicDialogFrame from '../../components/ui/PublicDialogFrame.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { rotateMyCredential } from '../../services/athleteApi.js'
import '../../styles/components/credential-rotate.css'

/**
 * "Regenerar QR": la salida cuando el QR se filtró (una captura reenviada, una
 * historia) o el teléfono se perdió. El token es de la persona y abre su
 * credencial en todos sus torneos, así que el atleta tiene que poder cerrarlo
 * sin pedírselo a nadie. Es una acción secundaria y con confirmación: el QR
 * guardado o impreso deja de servir.
 */
export default function CredentialRotateControl() {
  const { t } = useI18n()
  const titleId = useId()
  const descriptionId = useId()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null)

  const close = () => {
    if (!busy) setOpen(false)
  }

  const confirm = async () => {
    if (busy) return
    setBusy(true)
    try {
      await rotateMyCredential()
      setStatus('done')
      setOpen(false)
    } catch {
      setStatus('error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="credential-rotate">
      <p className="credential-rotate__prompt">{t('account.qr.rotate.prompt')}</p>
      <button
        type="button"
        className="credential-rotate__trigger"
        onClick={() => {
          setStatus(null)
          setOpen(true)
        }}
      >
        <RefreshCw size={15} aria-hidden />
        {t('account.qr.rotate.action')}
      </button>
      <p className="credential-rotate__status" role="status">
        {status === 'done' ? t('account.qr.rotate.done') : null}
      </p>

      <PublicDialogFrame
        open={open}
        onClose={close}
        portal
        overlayClassName="credential-rotate-dialog"
        panelClassName="credential-rotate-dialog__panel"
        labelledBy={titleId}
        describedBy={descriptionId}
      >
        <span className="credential-rotate-dialog__icon" aria-hidden>
          <RefreshCw size={19} />
        </span>
        <div className="credential-rotate-dialog__copy">
          <h2 id={titleId}>{t('account.qr.rotate.title')}</h2>
          <p id={descriptionId}>{t('account.qr.rotate.description')}</p>
          <p className="credential-rotate-dialog__warning">{t('account.qr.rotate.warning')}</p>
          {status === 'error' ? (
            <p className="credential-rotate-dialog__error" role="alert">
              {t('account.qr.rotate.error')}
            </p>
          ) : null}
        </div>
        <div className="credential-rotate-dialog__actions">
          <Button type="button" variant="secondary" onClick={close} disabled={busy}>
            {t('account.qr.rotate.cancel')}
          </Button>
          <Button type="button" onClick={confirm} disabled={busy} aria-busy={busy || undefined}>
            {busy ? t('account.qr.rotate.busy') : t('account.qr.rotate.confirm')}
          </Button>
        </div>
      </PublicDialogFrame>
    </div>
  )
}
