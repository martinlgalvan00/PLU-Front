import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { Field } from './FormFields.jsx'
import { clearTicketClaim, peekTicketClaim } from '../../lib/ticketClaimParam.js'
import { confirmTicketClaim, requestTicketClaim } from '../../services/ticketApi.js'
import EmailFixHint from './EmailFixHint.jsx'

// Un enlace se confirma una sola vez aunque el panel se monte dos veces
// (StrictMode, cambiar de ficha mientras viaja el pedido): cada montaje se
// suscribe al mismo pedido y todos muestran su resultado.
const claims = new Map()

// Sólo una respuesta definitiva descarta el enlace. Sin sesión (401), con
// límite de pedidos (429) o sin red, el enlace queda para el próximo intento.
const TERMINAL_STATUSES = new Set([400, 403, 410])

function claimOnce(token, confirm) {
  let pending = claims.get(token)
  if (!pending) {
    pending = confirm(token).then(
      (result) => {
        clearTicketClaim()
        return { ok: true, count: Number(result?.claimed) || 0 }
      },
      (error) => {
        if (TERMINAL_STATUSES.has(error?.status)) clearTicketClaim()
        // Lo que no es definitivo se puede volver a intentar en el próximo montaje.
        else claims.delete(token)
        return { ok: false, status: error?.status ?? 0 }
      },
    )
    claims.set(token, pending)
  }
  return pending
}

function failureKey(status) {
  if (status === 403) return 'otherAccount'
  if (status === 410) return 'expired'
  if (status === 400) return 'invalid'
  if (status === 401) return 'signIn'
  return 'failed'
}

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
    if (!token) return undefined
    let active = true
    setMessage({ tone: '', text: t('account.tickets.claim.confirming') })
    claimOnce(token, confirm).then((outcome) => {
      if (!active) return
      if (outcome.ok) {
        setMessage({
          tone: 'ok',
          text:
            outcome.count > 0
              ? t(`account.tickets.claim.done_${outcome.count === 1 ? 'one' : 'other'}`, {
                  count: outcome.count,
                })
              : t('account.tickets.claim.nothing'),
        })
        // La lista se recarga desde el montaje vivo: si la de un montaje
        // anterior leyó antes del cambio, ésta trae las compras nuevas.
        if (outcome.count > 0) onClaimed?.()
        return
      }
      setMessage({ tone: 'error', text: t(`account.tickets.claim.${failureKey(outcome.status)}`) })
    })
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
          <EmailFixHint value={email} disabled={busy} onAccept={setEmail} />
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
