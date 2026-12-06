import { useState } from 'react'
import { FileDown } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { loadSecurityPdf } from '../../services/checkinExport.js'

export default function SecurityPdfButton({ kind, options, disabled = false }) {
  const { locale, t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function download() {
    setBusy(true)
    setFailed(false)
    try {
      const pdf = await loadSecurityPdf()
      const save = kind === 'team' ? pdf.downloadSecurityRosterPdf : pdf.downloadCheckinListPdf
      save({ ...options, locale, t })
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="security-pdf-action">
      <button
        type="button"
        className="btn btn--ghost btn--small"
        onClick={download}
        disabled={disabled || busy}
      >
        <FileDown size={16} aria-hidden />
        {t(busy ? 'admin.securityPdf.downloading' : `admin.securityPdf.${kind}Button`)}
      </button>
      {failed && <small role="alert">{t('admin.securityPdf.error')}</small>}
    </div>
  )
}
