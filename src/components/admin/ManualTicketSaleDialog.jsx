import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CircleCheck, Clock, LoaderCircle, Plus, Ticket, X } from 'lucide-react'
import Button from '../ui/Button.jsx'
import CredentialQr from '../ui/CredentialQr.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { generateCredentialQr } from '../../lib/credentialQr.js'
import { money } from '../../lib/format.js'
import { buildTicketQrUrl } from '../../lib/ticketAdmission.js'
import { optionalTicketChannelPrice } from '../../lib/ticketTypePrices.js'
import { validateTicketAttendees, validateTicketBuyer } from '../../lib/validation.js'
import AdminSheet from './AdminSheet.jsx'

// Igual que el checkout público y la RPC (`create_ticket_order_v3`).
const MAX_ATTENDEES = 10
const MANUAL_CHANNELS = ['cash_pitbull', 'bank_transfer']

function emptyAttendee(ticketTypeId = '') {
  return { fullName: '', dni: '', ticketTypeId }
}

/**
 * Lo que cobra la RPC en efectivo o transferencia: `manual_price` si el tipo lo
 * tiene, si no el de lista (`plu_private.resolve_ticket_channel_price`). Se
 * muestra para que quien cobra en la puerta sepa el monto antes de confirmar;
 * el que vale es el que devuelve el servidor, que se ve al terminar.
 */
function manualUnitPrice(type) {
  if (!type) return null
  const manual = optionalTicketChannelPrice(type.manualPrice)
  if (manual != null) return manual
  const list = Number(type.price)
  return Number.isFinite(list) && list >= 0 ? list : null
}

/** QR de una entrada recién emitida, generado en el navegador. */
function SoldTicketQr({ ticket, eventSlug, alt }) {
  const [src, setSrc] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!ticket?.qrToken) return undefined
    let cancelled = false
    generateCredentialQr(buildTicketQrUrl(ticket, eventSlug))
      .then((dataUrl) => {
        if (!cancelled) setSrc(dataUrl)
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [eventSlug, ticket])

  if (!ticket?.qrToken) return null
  return <CredentialQr size="sm" src={src} failed={failed} alt={alt} />
}

/**
 * Alta de una venta de mostrador: la carga un operador para una venta que ya
 * se cobró por fuera del checkout público (efectivo en la puerta,
 * transferencia recibida por privado). Efectivo se auto-aprueba del lado del
 * servidor (`POST /orders/manual`); transferencia queda pendiente y sigue el
 * circuito de validación existente. Este componente sólo arma el payload y
 * valida con las mismas reglas que el checkout público
 * (`validateTicketAttendees`/`validateTicketBuyer`) -- el precio, el cupo y
 * los medios habilitados los decide siempre el servidor.
 *
 * Pensado para la fila de la puerta: el tipo se preelige si hay uno solo, cada
 * asistente nuevo hereda el tipo del anterior, el comprador es el asistente 1
 * si no se escribe otro, y al vender no se cierra: muestra el código de puerta
 * y el QR de cada entrada (la persona entra en el acto) y "Vender otra" deja
 * evento, tipo y medio de pago listos para la siguiente.
 *
 * `onConfirm(payload)` devuelve el resultado de la venta (`{ order, tickets,
 * approved }`) o `null` si falló — el error lo muestra el padre por `error`.
 */
export default function ManualTicketSaleDialog({
  events = [],
  busy = false,
  error = '',
  // Abierto desde un evento (Venta → Emitir): arranca con ese evento elegido.
  initialEventSlug = '',
  onCancel,
  onConfirm,
}) {
  const { locale, t } = useI18n()
  const formId = useId()
  const firstFieldRef = useRef(null)

  const ticketableEvents = useMemo(
    () => events.filter((event) => (event.ticketTypes?.length ?? 0) > 0),
    [events],
  )

  const [eventSlug, setEventSlug] = useState(initialEventSlug)
  const [attendees, setAttendees] = useState(() => [emptyAttendee()])
  const [buyer, setBuyer] = useState({ name: '', email: '', phone: '' })
  const [manualPaymentChannel, setManualPaymentChannel] = useState('cash_pitbull')
  const [formErrors, setFormErrors] = useState({})
  // Venta terminada: { order, tickets, approved, eventSlug, typeNames }.
  const [sold, setSold] = useState(null)

  const selectedEvent = ticketableEvents.find((event) => event.slug === eventSlug) ?? null
  const activeTicketTypes = useMemo(
    () => (selectedEvent?.ticketTypes ?? []).filter((type) => type.active),
    [selectedEvent],
  )
  const validTicketTypeIds = useMemo(
    () => activeTicketTypes.map((type) => type.id),
    [activeTicketTypes],
  )
  const onlyTypeId = activeTicketTypes.length === 1 ? activeTicketTypes[0].id : ''

  // Con un único tipo activo no hay nada que elegir: se completa solo. Con
  // varios se elige a propósito (preelegir el primero vendía el tipo equivocado).
  useEffect(() => {
    if (!onlyTypeId) return
    setAttendees((current) =>
      current.some((attendee) => !attendee.ticketTypeId)
        ? current.map((attendee) =>
            attendee.ticketTypeId ? attendee : { ...attendee, ticketTypeId: onlyTypeId },
          )
        : current,
    )
  }, [onlyTypeId])


  const typeById = useMemo(
    () => new Map(activeTicketTypes.map((type) => [type.id, type])),
    [activeTicketTypes],
  )
  const currency = selectedEvent?.currency || 'ARS'
  const total = useMemo(() => {
    let sum = 0
    for (const attendee of attendees) {
      const price = manualUnitPrice(typeById.get(attendee.ticketTypeId))
      if (price == null) return null
      sum += price
    }
    return sum
  }, [attendees, typeById])

  function handleEventChange(nextSlug) {
    setEventSlug(nextSlug)
    // Los tipos de entrada son propios de cada evento: un tipo válido acá
    // puede no existir en el próximo, así que se resetean con el evento.
    setAttendees((current) => current.map((attendee) => ({ ...attendee, ticketTypeId: '' })))
  }

  function patchAttendee(index, field, value) {
    setAttendees((current) =>
      current.map((attendee, i) => (i === index ? { ...attendee, [field]: value } : attendee)),
    )
  }

  function addAttendee() {
    setAttendees((current) =>
      current.length >= MAX_ATTENDEES
        ? current
        : // Un grupo suele comprar el mismo tipo: hereda el del anterior.
          [...current, emptyAttendee(current[current.length - 1]?.ticketTypeId || onlyTypeId)],
    )
  }

  function removeAttendee(index) {
    setAttendees((current) =>
      current.length <= 1 ? current : current.filter((_, i) => i !== index),
    )
  }

  function patchBuyer(field, value) {
    setBuyer((current) => ({ ...current, [field]: value }))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (busy) return
    // En la puerta casi siempre compra quien entra: sin nombre de comprador,
    // va el del asistente 1 (mismas reglas que si se hubiera escrito).
    const buyerName = buyer.name.trim() || attendees[0]?.fullName.trim() || ''
    const attendeesResult = validateTicketAttendees(attendees, t, validTicketTypeIds, {
      ticketTypes: selectedEvent?.ticketTypes ?? [],
    })
    const buyerResult = validateTicketBuyer({ ...buyer, name: buyerName }, t)
    const errors = { ...attendeesResult.errors, ...buyerResult.errors }
    if (!eventSlug) {
      errors.event = t('admin.ticketOrders.manualSale.eventRequired')
    }
    setFormErrors(errors)
    if (Object.keys(errors).length > 0) return

    const payload = {
      eventSlug,
      attendees: attendees.map((attendee) => ({
        fullName: attendee.fullName.trim(),
        dni: attendee.dni.trim(),
        ticketTypeId: attendee.ticketTypeId,
      })),
      buyer: {
        name: buyerName,
        email: buyer.email.trim().toLowerCase(),
        phone: buyer.phone.trim() || undefined,
      },
      manualPaymentChannel,
    }
    const result = await onConfirm(payload)
    if (!result || result.error) return
    setSold({
      ...result,
      eventSlug,
      email: payload.buyer.email,
      typeNames: new Map(activeTicketTypes.map((type) => [type.id, type.name])),
    })
  }

  function sellAnother() {
    // Evento, medio de pago y tipo quedan: la próxima venta de la fila
    // suele ser igual. Los datos de las personas, no.
    const lastTypeId = attendees[0]?.ticketTypeId || onlyTypeId
    setAttendees([emptyAttendee(validTicketTypeIds.includes(lastTypeId) ? lastTypeId : onlyTypeId)])
    setBuyer({ name: '', email: '', phone: '' })
    setFormErrors({})
    setSold(null)
  }

  const soldTickets = sold?.tickets ?? []
  const soldAmount = Number(sold?.order?.amount)

  const footer = sold ? (
    <>
      <Button type="button" variant="secondary" onClick={onCancel}>
        {t('admin.ticketOrders.manualSale.success.done')}
      </Button>
      <Button type="button" onClick={sellAnother} autoFocus>
        <Plus size={15} aria-hidden />
        {t('admin.ticketOrders.manualSale.success.sellAnother')}
      </Button>
    </>
  ) : (
    <>
      <p className="admin-sheet__summary" aria-live="polite">
        <span>{t('admin.ticketOrders.manualSale.total')}</span>
        <strong>{total != null && total > 0 ? money(total, locale, currency) : '—'}</strong>
      </p>
      <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
        {t('admin.ticketOrders.manualSale.cancel')}
      </Button>
      <Button type="submit" form={formId} disabled={busy} aria-busy={busy || undefined}>
        {busy ? (
          <LoaderCircle size={15} aria-hidden className="is-spinning" />
        ) : (
          <Ticket size={15} aria-hidden />
        )}
        {busy
          ? t('admin.ticketOrders.manualSale.submitting')
          : manualPaymentChannel === 'cash_pitbull'
            ? t('admin.ticketOrders.manualSale.submitCash')
            : t('admin.ticketOrders.manualSale.submit')}
      </Button>
    </>
  )

  return (
    <AdminSheet
      className="admin-manual-ticket-sale-sheet"
      eyebrow={t('admin.manualEntry.eyebrow')}
      icon={sold ? (sold.approved ? CircleCheck : Clock) : Ticket}
      title={
        sold
          ? sold.approved
            ? t('admin.ticketOrders.manualSale.success.titleApproved')
            : t('admin.ticketOrders.manualSale.success.titlePending')
          : t('admin.ticketOrders.manualSale.title')
      }
      description={
        sold
          ? sold.approved
            ? t('admin.ticketOrders.manualSale.success.leadApproved', { email: sold.email })
            : t('admin.ticketOrders.manualSale.success.leadPending')
          : t('admin.ticketOrders.manualSale.hint')
      }
      busy={busy}
      onClose={onCancel}
      initialFocusRef={sold ? null : firstFieldRef}
      footer={footer}
    >
      {sold ? (
        <>
        <div className="admin-manual-ticket-sale__sold">
          {Number.isFinite(soldAmount) ? (
            <p className="admin-manual-ticket-sale__sold-amount">
              <span>
                {sold.approved
                  ? t('admin.ticketOrders.manualSale.success.charged')
                  : t('admin.ticketOrders.manualSale.success.toCollect')}
              </span>
              <strong>{money(soldAmount, locale, sold.order?.currency || currency)}</strong>
            </p>
          ) : null}
          <ul className="admin-manual-ticket-sale__sold-list">
            {soldTickets.map((ticket) => (
              <li key={ticket.id ?? ticket.ticketCode} className="admin-manual-ticket-sale__sold-ticket">
                {sold.approved ? (
                  <SoldTicketQr
                    ticket={ticket}
                    eventSlug={sold.eventSlug}
                    alt={t('admin.ticketOrders.manualSale.success.qrAlt', {
                      name: ticket.attendeeName ?? '',
                    })}
                  />
                ) : null}
                <div className="admin-manual-ticket-sale__sold-who">
                  <strong>{ticket.attendeeName || '—'}</strong>
                  <small>
                    {[ticket.credentialLabel || sold.typeNames.get(ticket.ticketTypeId), ticket.ticketCode]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </div>
                {sold.approved && ticket.gateCode ? (
                  <div className="admin-manual-ticket-sale__sold-code">
                    <span>{t('admin.ticketOrders.manualSale.success.gateCode')}</span>
                    <strong className="data-table__mono">{ticket.gateCode}</strong>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {sold.approved ? (
            <p className="admin-manual-ticket-sale__hint">
              {t('admin.ticketOrders.manualSale.success.entryHint')}
            </p>
          ) : null}
        </div>

        </>
      ) : (
        <>
        <form id={formId} className="admin-manual-ticket-sale__form" onSubmit={handleSubmit}>
          {ticketableEvents.length === 1 && initialEventSlug ? null : (
            <label className="admin-manual-ticket-sale__field">
              <span>{t('admin.ticketOrders.manualSale.event')}</span>
              <select
                required
                disabled={busy}
                value={eventSlug}
                onChange={(event) => handleEventChange(event.target.value)}
              >
                <option value="" disabled>
                  {t('admin.ticketOrders.manualSale.eventPlaceholder')}
                </option>
                {ticketableEvents.map((event) => (
                  <option key={event.slug} value={event.slug}>
                    {event.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {formErrors.event ? (
            <p className="admin-manual-ticket-sale__field-error" role="alert">
              {formErrors.event}
            </p>
          ) : null}
          {ticketableEvents.length === 0 ? (
            <p className="admin-manual-ticket-sale__field-error" role="alert">
              {t('admin.ticketOrders.manualSale.noEvents')}
            </p>
          ) : null}

          <div className="admin-manual-ticket-sale__attendees">
            {attendees.map((attendee, index) => (
              <fieldset key={index} className="admin-manual-ticket-sale__attendee">
                <legend>{t('admin.ticketOrders.manualSale.attendee', { index: index + 1 })}</legend>
                <div className="admin-manual-ticket-sale__attendee-grid">
                  <label className="admin-manual-ticket-sale__field">
                    <span>{t('admin.ticketOrders.manualSale.fullName')}</span>
                    <input
                      ref={index === 0 ? firstFieldRef : undefined}
                      required
                      minLength={3}
                      autoComplete="off"
                      disabled={busy}
                      value={attendee.fullName}
                      onChange={(event) => patchAttendee(index, 'fullName', event.target.value)}
                    />
                    {formErrors[`attendee-${index}-fullName`] ? (
                      <span className="admin-manual-ticket-sale__field-error" role="alert">
                        {formErrors[`attendee-${index}-fullName`]}
                      </span>
                    ) : null}
                  </label>
                  <label className="admin-manual-ticket-sale__field">
                    <span>{t('admin.ticketOrders.manualSale.dni')}</span>
                    <input
                      required
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="off"
                      disabled={busy}
                      value={attendee.dni}
                      onChange={(event) =>
                        patchAttendee(index, 'dni', event.target.value.replace(/\D/g, '').slice(0, 8))
                      }
                    />
                    {formErrors[`attendee-${index}-dni`] ? (
                      <span className="admin-manual-ticket-sale__field-error" role="alert">
                        {formErrors[`attendee-${index}-dni`]}
                      </span>
                    ) : null}
                  </label>
                  <label className="admin-manual-ticket-sale__field admin-manual-ticket-sale__field--wide">
                    <span>{t('admin.ticketOrders.manualSale.ticketType')}</span>
                    <select
                      required
                      disabled={busy || !eventSlug}
                      value={attendee.ticketTypeId}
                      onChange={(event) => patchAttendee(index, 'ticketTypeId', event.target.value)}
                    >
                      <option value="" disabled>
                        {t('admin.ticketOrders.manualSale.ticketTypePlaceholder')}
                      </option>
                      {activeTicketTypes.map((type) => {
                        const price = manualUnitPrice(type)
                        return (
                          <option key={type.id} value={type.id}>
                            {price == null ? type.name : `${type.name} · ${money(price, locale, currency)}`}
                          </option>
                        )
                      })}
                    </select>
                    {formErrors[`attendee-${index}-ticketTypeId`] ? (
                      <span className="admin-manual-ticket-sale__field-error" role="alert">
                        {formErrors[`attendee-${index}-ticketTypeId`]}
                      </span>
                    ) : null}
                  </label>
                </div>
                {attendees.length > 1 ? (
                  <button
                    type="button"
                    className="admin-manual-ticket-sale__remove-attendee"
                    disabled={busy}
                    onClick={() => removeAttendee(index)}
                  >
                    <X size={14} aria-hidden />
                    {t('admin.ticketOrders.manualSale.removeAttendee')}
                  </button>
                ) : null}
              </fieldset>
            ))}
          </div>

          {attendees.length < MAX_ATTENDEES ? (
            <button
              type="button"
              className="admin-manual-ticket-sale__add-attendee"
              disabled={busy}
              onClick={addAttendee}
            >
              <Plus size={14} aria-hidden />
              {t('admin.ticketOrders.manualSale.addAttendee')}
            </button>
          ) : (
            <p className="admin-manual-ticket-sale__hint">
              {t('admin.ticketOrders.manualSale.maxAttendees', { max: MAX_ATTENDEES })}
            </p>
          )}

          <fieldset className="admin-manual-ticket-sale__buyer">
            <legend>{t('admin.ticketOrders.manualSale.buyerTitle')}</legend>
            <div className="admin-manual-ticket-sale__attendee-grid">
              <label className="admin-manual-ticket-sale__field">
                <span>{t('admin.ticketOrders.manualSale.buyerName')}</span>
                <input
                  minLength={3}
                  autoComplete="off"
                  disabled={busy}
                  value={buyer.name}
                  placeholder={attendees[0]?.fullName.trim() || undefined}
                  onChange={(event) => patchBuyer('name', event.target.value)}
                />
                {formErrors['buyer-name'] ? (
                  <span className="admin-manual-ticket-sale__field-error" role="alert">
                    {formErrors['buyer-name']}
                  </span>
                ) : (
                  <span className="admin-manual-ticket-sale__hint">
                    {t('admin.ticketOrders.manualSale.buyerNameHint')}
                  </span>
                )}
              </label>
              <label className="admin-manual-ticket-sale__field">
                <span>{t('admin.ticketOrders.manualSale.buyerEmail')}</span>
                <input
                  required
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  disabled={busy}
                  value={buyer.email}
                  onChange={(event) => patchBuyer('email', event.target.value)}
                />
                {formErrors['buyer-email'] ? (
                  <span className="admin-manual-ticket-sale__field-error" role="alert">
                    {formErrors['buyer-email']}
                  </span>
                ) : (
                  <span className="admin-manual-ticket-sale__hint">
                    {t('admin.ticketOrders.manualSale.buyerEmailHint')}
                  </span>
                )}
              </label>
              <label className="admin-manual-ticket-sale__field admin-manual-ticket-sale__field--wide">
                <span>{t('admin.ticketOrders.manualSale.buyerPhone')}</span>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  disabled={busy}
                  value={buyer.phone}
                  onChange={(event) => patchBuyer('phone', event.target.value)}
                />
                {formErrors['buyer-phone'] ? (
                  <span className="admin-manual-ticket-sale__field-error" role="alert">
                    {formErrors['buyer-phone']}
                  </span>
                ) : null}
              </label>
            </div>
          </fieldset>

          <fieldset className="admin-manual-ticket-sale__channels" role="radiogroup">
            <legend>{t('admin.ticketOrders.manualSale.channelTitle')}</legend>
            {MANUAL_CHANNELS.map((channel) => (
              <label
                key={channel}
                className={`admin-manual-ticket-sale__channel${manualPaymentChannel === channel ? ' is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="manual-ticket-channel"
                  value={channel}
                  checked={manualPaymentChannel === channel}
                  disabled={busy}
                  onChange={() => setManualPaymentChannel(channel)}
                />
                <span className="admin-manual-ticket-sale__channel-name">
                  {t(`admin.ticketOrders.manualSale.${channel === 'cash_pitbull' ? 'cash' : 'transfer'}`)}
                </span>
                <span className="admin-manual-ticket-sale__channel-hint">
                  {t(
                    `admin.ticketOrders.manualSale.${channel === 'cash_pitbull' ? 'cashHint' : 'transferHint'}`,
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        </form>
        {error ? (
          <p className="admin-manual-ticket-sale__error" role="alert">
            {error}
          </p>
        ) : null}

        </>
      )}
    </AdminSheet>
  )
}
