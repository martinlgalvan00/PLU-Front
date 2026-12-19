import { useEffect, useId, useState } from 'react'
import { FileDown, Printer, RefreshCw, Smartphone } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { loadSecurityPdf } from '../../services/checkinExport.js'
import { generateCredentialQr } from '../../lib/credentialQr.js'
import { registerContingencyList } from '../../services/officialDocumentService.js'
import { isChunkLoadError } from '../../lib/lazyWithRetry.js'
import { isStaleChunkReloadPending } from '../../lib/staleChunkReload.js'
import '../../styles/components/security-pdf-action.css'

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')

/**
 * Descarga del PDF de seguridad. Con `kind="entry"` es el listado oficial de
 * contingencia: se puede partir por rango de iniciales (un listado activo
 * por puesto) y se registra en el servidor antes de imprimir, para que lleve
 * número, versión y código de verificación. Sin señal sale igual, como LOCAL.
 */
export default function SecurityPdfButton({ kind, options, disabled = false }) {
  const { locale, t } = useI18n()
  const fromId = useId()
  const toId = useId()
  const [busy, setBusy] = useState(false)
  // 'retry': falló generando, se puede volver a tocar. 'stale': el módulo del
  // PDF es de una versión anterior que ya no existe en el servidor.
  const [failed, setFailed] = useState(null)
  const [notice, setNotice] = useState('')
  const [from, setFrom] = useState('A')
  const [to, setTo] = useState('Z')
  // Teléfono por defecto: el listado se consulta en el celular. El A4 queda
  // para imprimir (columnas para anotar a mano y hoja de incidencias).
  const [format, setFormat] = useState('phone')
  const entry = kind !== 'team'
  const partition = entry && (from !== 'A' || to !== 'Z') ? { from, to } : null

  // Cada deploy le cambia el nombre al módulo del PDF y el anterior deja de
  // existir: un teléfono con la lista abierta desde antes fallaba al tocar el
  // botón, y «Volvé a intentar» fallaba siempre igual. Bajado al abrir la
  // pantalla, el navegador lo guarda y sirve aunque después haya un deploy.
  useEffect(() => {
    // Una precarga que falla no avisa nada: si el módulo no baja, el toque lo dice.
    const preload = () => Promise.resolve().then(loadSecurityPdf).catch(() => {})
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preload, { timeout: 3000 })
      return () => window.cancelIdleCallback?.(id)
    }
    const id = window.setTimeout(preload, 300)
    return () => window.clearTimeout(id)
  }, [])

  async function download() {
    setBusy(true)
    setFailed(null)
    setNotice('')
    try {
      const pdf = await loadSecurityPdf()
      if (!entry) {
        pdf.downloadSecurityRosterPdf({ ...options, locale, t })
        return
      }
      const listMeta = await pdf.downloadCheckinListPdf({
        ...options,
        partition,
        format,
        locale,
        t,
        registerList: registerContingencyList,
        makeQr: (url) => Promise.resolve(generateCredentialQr(url)),
      })
      setNotice(
        listMeta?.registered
          ? t('admin.securityPdf.listRegistered', { reference: listMeta.reference })
          : t('admin.securityPdf.listLocalNotice', { reference: listMeta?.reference ?? '' }),
      )
    } catch (error) {
      // Recargando por un chunk viejo: la descarga se vuelve a tocar en la versión nueva.
      if (isStaleChunkReloadPending()) return
      setFailed(isChunkLoadError(error) ? 'stale' : 'retry')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="security-pdf-action">
      {entry ? (
        <fieldset className="security-pdf-action__range">
          <legend>{t('admin.securityPdf.rangeLegend')}</legend>
          <label htmlFor={fromId}>{t('admin.securityPdf.rangeFrom')}</label>
          <select id={fromId} value={from} onChange={(event) => setFrom(event.target.value)}>
            {LETTERS.map((letter) => (
              <option key={letter} value={letter} disabled={letter > to}>
                {letter}
              </option>
            ))}
          </select>
          <label htmlFor={toId}>{t('admin.securityPdf.rangeTo')}</label>
          <select id={toId} value={to} onChange={(event) => setTo(event.target.value)}>
            {LETTERS.map((letter) => (
              <option key={letter} value={letter} disabled={letter < from}>
                {letter}
              </option>
            ))}
          </select>
        </fieldset>
      ) : null}
      {entry ? (
        <fieldset className="security-pdf-action__format">
          <legend>{t('admin.securityPdf.formatLegend')}</legend>
          {[
            ['phone', Smartphone, 'admin.securityPdf.formatPhone'],
            ['print', Printer, 'admin.securityPdf.formatPrint'],
          ].map(([value, Icon, labelKey]) => (
            <label key={value} className={format === value ? 'is-selected' : undefined}>
              <input
                type="radio"
                name={`${fromId}-format`}
                value={value}
                checked={format === value}
                onChange={() => setFormat(value)}
              />
              <Icon size={14} aria-hidden />
              {t(labelKey)}
            </label>
          ))}
        </fieldset>
      ) : null}
      <button
        type="button"
        className="btn btn--ghost btn--small"
        onClick={download}
        disabled={disabled || busy}
        aria-busy={busy || undefined}
      >
        <FileDown size={16} aria-hidden />
        {t(busy ? 'admin.securityPdf.downloading' : `admin.securityPdf.${kind}Button`)}
      </button>
      {notice ? <small role="status">{notice}</small> : null}
      {failed === 'retry' ? <small role="alert">{t('admin.securityPdf.error')}</small> : null}
      {failed === 'stale' ? (
        <div className="security-pdf-action__stale" role="alert">
          <small>{t('admin.securityPdf.staleVersion')}</small>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => window.location.reload()}>
            <RefreshCw size={16} aria-hidden />
            {t('admin.securityPdf.reload')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
