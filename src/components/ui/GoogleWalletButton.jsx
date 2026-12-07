import { useEffect, useState } from 'react'
import { Wallet } from 'lucide-react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { getGoogleWalletUrl, getWalletConfig } from '../../services/ticketApi.js'

// Una sola consulta por carga de página, compartida por todas las entradas.
let configRequest = null
function loadWalletConfig() {
  configRequest ??= getWalletConfig()
  return configRequest
}

/** Solo para tests: olvida la configuración leída. */
export function resetWalletConfigCache() {
  configRequest = null
}

/**
 * "Agregar a Google Wallet" de una entrada con QR vivo. No se muestra si el
 * servidor no tiene emisor configurado: un botón que no abre nada es peor que
 * no tenerlo. El pase lleva el mismo QR que la pantalla y el PDF.
 */
export default function GoogleWalletButton({ ticket, className = 'btn btn--outline' }) {
  const { t } = useI18n()
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    loadWalletConfig().then((config) => {
      if (alive) setEnabled(Boolean(config.google))
    })
    return () => {
      alive = false
    }
  }, [])

  if (!enabled || !ticket?.id || !ticket?.qrToken) return null

  async function addToWallet() {
    setBusy(true)
    setError('')
    try {
      // Navegar (y no abrir una ventana) evita el bloqueo de popups después
      // del await; en Android abre directo la app de Wallet.
      window.location.assign(await getGoogleWalletUrl(ticket.id))
    } catch {
      setError(t('pages.tickets.walletPass.error'))
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={addToWallet}>
        <Wallet size={15} aria-hidden />
        {busy ? t('pages.tickets.walletPass.opening') : t('pages.tickets.walletPass.google')}
      </button>
      {error ? (
        <p className="buyer-tickets-wallet__note" role="status">
          {error}
        </p>
      ) : null}
    </>
  )
}
