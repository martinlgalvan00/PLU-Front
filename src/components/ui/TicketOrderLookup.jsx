import { useEffect, useRef, useState } from 'react'
import { LoaderCircle, Mail, Search } from 'lucide-react'
import Button from './Button.jsx'
import { Field } from './FormFields.jsx'
import TicketDoorCode from './TicketDoorCode.jsx'
import TicketLinkProofUpload from './TicketLinkProofUpload.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { getTicketsRouteOpenKey, getTicketsRouteOrderReference } from '../../lib/ticketsRoute.js'
import { ticketDoorCode } from '../../lib/ticketDoorCode.js'
import { needsProofByLink } from '../../lib/ticketLinkProof.js'
import '../../styles/components/ticket-order-lookup.css'

/**
 * Recuperar una compra ya hecha, sin sesión: el link del mail de confirmación
 * cae acá con `?ref=` y, si el mail lo firmó, `?k=` abre el QR solo.
 * `onLookup` alimenta el mismo `createdOrder`
 * que una compra recién hecha (ver useAppData.js), así que encontrar la orden
 * alcanza para que la pantalla de al lado (TicketPurchaseSection) muestre el
 * QR con el render que ya existe -- esta pieza sólo resuelve la búsqueda.
 */
export default function TicketOrderLookup({
  onLookup,
  onResend,
  onRecoverByEmail,
  onUploadProof,
}) {
  const { t } = useI18n()
  const [initialReference] = useState(() => getTicketsRouteOrderReference() ?? '')
  const [openKey] = useState(() => getTicketsRouteOpenKey() ?? '')
  const [open, setOpen] = useState(() => Boolean(initialReference))
  const [reference, setReference] = useState(initialReference)
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [resending, setResending] = useState(false)
  const [matched, setMatched] = useState(null)
  const [feedback, setFeedback] = useState(null)
  // Compra encontrada sin pagar que se resuelve en la puerta: su código.
  const [doorCode, setDoorCode] = useState(null)
  // Transferencia abierta desde el link del mail y sin foto: se manda acá.
  const [proofTarget, setProofTarget] = useState(null)
  // Sin el código de compra (vive en el mail perdido) se piden las entradas
  // sólo con el mail: llegan a esa casilla, la pantalla no muestra nada.
  const [byEmail, setByEmail] = useState(false)
  const [recovering, setRecovering] = useState(false)
  const lookupRef = useRef(onLookup)
  const onResendRef = useRef(onResend)
  lookupRef.current = onLookup
  onResendRef.current = onResend

  function settleLookup(result, identity) {
    const status = result?.order?.status
    setDoorCode(ticketDoorCode(result?.order))
    if (status === 'aprobado') {
      if (onResendRef.current) setMatched(identity)
      return
    }
    setMatched(null)
    if (onUploadProof && needsProofByLink(result?.order, identity.openKey)) {
      setProofTarget({ reference: identity.reference, openKey: identity.openKey })
      setFeedback(null)
      return
    }
    setProofTarget(null)
    if (status === 'rechazado' || status === 'cancelado') {
      setFeedback({ tone: 'error', message: t('pages.tickets.lookup.rejected') })
      return
    }
    setFeedback({ tone: 'info', message: t('pages.tickets.lookup.pending') })
  }

  function failLookup(error) {
    setMatched(null)
    setProofTarget(null)
    setDoorCode(null)
    setFeedback({
      tone: 'error',
      message:
        error?.status === 404
          ? t('pages.tickets.lookup.notFound')
          : t('pages.tickets.lookup.genericError'),
    })
  }

  useEffect(() => {
    const lookup = lookupRef.current
    if (!openKey || !initialReference || !lookup) return undefined
    let active = true
    setSubmitting(true)
    lookup(initialReference, '', { openKey })
      .then((result) => {
        if (active) {
          settleLookup(result, { reference: initialReference, email: '', openKey })
        }
      })
      .catch((error) => {
        if (active) failLookup(error)
      })
      .finally(() => {
        if (active) setSubmitting(false)
      })
    return () => {
      active = false
    }
    // La firma y la referencia salen de la URL: una sola apertura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialReference, openKey])

  if (!onLookup) return null

  async function handleSubmit(event) {
    event.preventDefault()
    if (!reference.trim() || !email.trim() || submitting) return
    setSubmitting(true)
    setFeedback(null)
    try {
      const result = await onLookup(reference.trim(), email.trim())
      settleLookup(result, { reference: reference.trim(), email: email.trim(), openKey: '' })
    } catch (error) {
      failLookup(error)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleResend() {
    if (!matched || !onResend || resending) return
    if (!matched.email && !matched.openKey) return
    setResending(true)
    setFeedback(null)
    try {
      const result = await onResend(matched.reference, matched.email, { openKey: matched.openKey })
      const already = result?.status === 'already'
      setFeedback({
        tone: 'info',
        message: t(already ? 'pages.tickets.lookup.already' : 'pages.tickets.lookup.resent'),
      })
    } catch (error) {
      setFeedback({
        tone: 'error',
        message: error?.message || t('pages.tickets.lookup.resendFailed'),
      })
    } finally {
      setResending(false)
    }
  }

  async function handleRecover(event) {
    event.preventDefault()
    if (!email.trim() || recovering || !onRecoverByEmail) return
    setRecovering(true)
    setFeedback(null)
    try {
      await onRecoverByEmail(email.trim())
      setFeedback({ tone: 'info', message: t('pages.tickets.lookup.recoverSent') })
    } catch (error) {
      setFeedback({
        tone: 'error',
        message: error?.status === 429 ? error.message : t('pages.tickets.lookup.recoverFailed'),
      })
    } finally {
      setRecovering(false)
    }
  }

  function switchMode(next) {
    setByEmail(next)
    setFeedback(null)
    setMatched(null)
  }

  if (!open) {
    return (
      <button type="button" className="ticket-order-lookup__toggle" onClick={() => setOpen(true)}>
        {t('pages.tickets.lookup.toggleLabel')}
      </button>
    )
  }

  return (
    <div className="ticket-order-lookup">
      <p className="ticket-order-lookup__title">
        {t(byEmail ? 'pages.tickets.lookup.recoverTitle' : 'pages.tickets.lookup.title')}
      </p>
      <p className="ticket-order-lookup__lead">
        {t(byEmail ? 'pages.tickets.lookup.recoverLead' : 'pages.tickets.lookup.lead')}
      </p>
      {byEmail ? (
        <form className="ticket-order-lookup__form" onSubmit={handleRecover}>
          <Field
            label={t('pages.tickets.lookup.emailLabel')}
            name="recover-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder={t('pages.tickets.lookup.emailPlaceholder')}
            autoComplete="email"
            inputMode="email"
            required
          />
          <Button type="submit" variant="secondary" disabled={recovering}>
            {recovering ? (
              <LoaderCircle size={15} aria-hidden className="is-spinning" />
            ) : (
              <Mail size={15} aria-hidden />
            )}
            {recovering ? t('pages.tickets.lookup.recovering') : t('pages.tickets.lookup.recoverSubmit')}
          </Button>
        </form>
      ) : (
      <form className="ticket-order-lookup__form" onSubmit={handleSubmit}>
        <Field
          label={t('pages.tickets.lookup.referenceLabel')}
          name="lookup-reference"
          value={reference}
          onChange={(event) => setReference(event.target.value)}
          placeholder={t('pages.tickets.lookup.referencePlaceholder')}
          autoComplete="off"
        />
        <Field
          label={t('pages.tickets.lookup.emailLabel')}
          name="lookup-email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder={t('pages.tickets.lookup.emailPlaceholder')}
          autoComplete="email"
          inputMode="email"
        />
        <Button type="submit" variant="secondary" disabled={submitting}>
          {submitting ? (
            <LoaderCircle size={15} aria-hidden className="is-spinning" />
          ) : (
            <Search size={15} aria-hidden />
          )}
          {submitting ? t('pages.tickets.lookup.submitting') : t('pages.tickets.lookup.submit')}
        </Button>
        {matched && onResend ? (
          <Button type="button" variant="secondary" disabled={resending} onClick={() => void handleResend()}>
            {resending ? t('pages.tickets.lookup.resending') : t('pages.tickets.lookup.resend')}
          </Button>
        ) : null}
      </form>
      )}
      {onRecoverByEmail ? (
        <button
          type="button"
          className="ticket-order-lookup__switch"
          onClick={() => switchMode(!byEmail)}
        >
          {t(byEmail ? 'pages.tickets.lookup.haveCode' : 'pages.tickets.lookup.noCode')}
        </button>
      ) : null}
      {feedback ? (
        <p
          className={`ticket-order-lookup__feedback ticket-order-lookup__feedback--${feedback.tone}`}
          role={feedback.tone === 'error' ? 'alert' : 'status'}
        >
          {feedback.message}
        </p>
      ) : null}
      {proofTarget ? (
        <TicketLinkProofUpload onUpload={(file) => onUploadProof(proofTarget, file)} />
      ) : null}
      <TicketDoorCode door={doorCode} className="ticket-order-lookup__door-code" />
    </div>
  )
}
