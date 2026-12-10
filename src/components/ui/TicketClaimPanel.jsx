import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { Field } from './FormFields.jsx'
import { clearTicketClaim, peekTicketClaim } from '../../lib/ticketClaimParam.js'
import { confirmTicketClaim, requestTicketClaim } from '../../services/ticketApi.js'

// Un mismo enlace se confirma una sola vez aunque el componente se monte dos
// veces (StrictMode, cambio de ficha mientras viaja el pedido).
const inFlight = new Set()

/**
 * "¿Compraste con otro mail?": trae a esta cuenta las compras hechas con un
 * mail que no es el de la cuenta. El enlace va a ese mail y sólo funciona con
 * esta cuenta; al volver con `?claim=` se confirma acá mismo.
 */
export default function TicketClaimPanel({ onClaimed, request = requestTicketClaim, confirm = confirmTicketClaim }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState({ tone: '', text: '' })

  useEffect(() => {
    const token = peekTicketClaim()
    if (!token || inFlight.has(token)) return undefined
    inFlight.add(token)
    let active = true
    setMessage({ tone: '', text: t('account.tickets.claim.confirming') })
    confirm(token)
      .then((result) => {
        clearTicketClaim()
        const count = Number(result?.claimed) || 0
        if (active) {
          setMessage({
            tone: 'ok',
            text:
              count > 0
                ? t(`account.tickets.claim.done_${count === 1 ? 'one' : 'other'}`, { count })
                : t('account.tickets.claim.nothing'),
          })
        }
        if (count > 0) onClaimed?.()
      })
      .catch((error) => {
        // 401: la sesión no está lista todavía; el enlace queda para el próximo intento.
        if (error?.status !== 401) clearTicketClaim()
        if (!active) return
        const key =
          error?.status === 403
            ? 'otherAccount'
            : error?.status === 410
              ? 'expired'
              : error?.status === 400
                ? 'invalid'
                : 'failed'
        setMessage({ tone: 'error', text: t(`account.tickets.claim.${key}`) })
      })
      .finally(() => inFlight.delete(token))
    return () => {
      active = false
    }
    // El enlace se lee una vez al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleSubmit(event) {
    event.preventDefault()
    if (busy || !email.trim()) return
    setBusy(true)
    setMessage({ tone: '', text: '' })
    try {
      await request(email.trim())
      setMessage({ tone: 'ok', text: t('account.tickets.claim.sent', { email: email.trim() }) })
    } catch (error) {
      setMessage({
        tone: 'error',
        text: error?.status === 429 ? error.message : t('account.tickets.claim.requestFailed'),
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="account-tickets__test account-tickets__claim">
      {open ? (
        <form className="account-tickets__claim-form" onSubmit={handleSubmit}>
          <p className="account-empty__lead">{t('account.tickets.claim.lead')}</p>
          <Field
            label={t('account.tickets.claim.emailLabel')}
            name="claim-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="otro@mail.com"
            autoComplete="email"
            inputMode="email"
            required
          />
          <button type="submit" className="account-empty__action" disabled={busy}>
            {busy ? t('account.tickets.claim.sending') : t('account.tickets.claim.submit')}
          </button>
        </form>
      ) : (
        <button type="button" className="account-empty__action" onClick={() => setOpen(true)}>
          {t('account.tickets.claim.toggle')}
        </button>
      )}
      {message.text ? (
        <p
          className={`account-tickets__test-note${message.tone === 'error' ? ' is-error' : ''}`}
          role={message.tone === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      ) : null}
    </div>
  )
}
