import '../../styles/components/ticket-purchase.css'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  FileText,
  Minus,
  Plus,
  QrCode,
  Share2,
  Ticket as TicketIcon,
  UserRound,
  AtSign,
  Upload,
  X,
} from 'lucide-react'
import Button from './Button.jsx'
import BuyerTicketsWallet from './BuyerTicketsWallet.jsx'
import TicketDoorCode from './TicketDoorCode.jsx'
import CashPaymentPlace from './CashPaymentPlace.jsx'
import CopyButton from './CopyButton.jsx'
import ConfirmationSeal from './ConfirmationSeal.jsx'
import FormSection from './FormSection.jsx'
import { Field, Select } from './FormFields.jsx'
import StatusPill from './StatusPill.jsx'
import TicketTypeOptions from './TicketTypeOptions.jsx'
import MercadoPagoEmbeddedCheckout from './MercadoPagoEmbeddedCheckout.jsx'
import {
  TicketCheckoutSteps,
  TicketOrderProgress,
  TicketOrderSummary,
} from './TicketCheckoutFlow.jsx'
import { TICKET_CHECKOUT_STEPS } from '../../services/ticketCheckoutProgress.js'
import MotionContentSwap from '../../motion/MotionContentSwap.tsx'
import { useMotionConfig } from '../../motion/MotionProvider.tsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import { env } from '../../config/env.js'
import { getFormOptions } from '../../lib/formOptions.js'
import { displayTicketTypePrice, ticketTypeNameParts } from '../../lib/eventPricing.js'
import { money } from '../../lib/format.js'
import { ticketDoorCode } from '../../lib/ticketDoorCode.js'
import { toggleAttendeeAddon as applyAttendeeAddonToggle } from '../../lib/ticketAddons.js'
import { formatTicketRevealWhen } from '../../lib/ticketReveal.js'
import { suggestEmailFix } from '../../lib/emailTypo.js'
import { TICKETS_PATH } from '../../lib/ticketsRoute.js'
import { isTicketTypeChannelOpen } from '../../lib/ticketTypePaymentChannels.js'
import { validateTicketAttendees, validateTicketBuyer } from '../../lib/ticketValidation.js'
import { priceForAttendee, priceForOrder } from '../../services/ticketService.js'
import {
  canSwitchTicketPaymentMethod,
  ticketOrderAwaitingPayment,
} from '../../services/ticketPassWatch.js'
import { buildTicketPaymentPriceLabels } from '../../lib/ticketPaymentMethods.js'
import { ticketHelpTopicFor } from '../../lib/ticketPurchaseHelp.js'
import { currentRelease, reportClientError } from '../../lib/clientErrorReporter.js'
import { buildMailtoHref } from '../../lib/contact.js'
import {
  buildSupportReportText,
  newLocalErrorId,
  supportReferenceFor,
} from '../../lib/supportReport.js'
import { formatWisePrice } from '../../services/checkoutPricing.js'
import { resolveTicketOrderWisePricing } from '../../../shared/ticketWisePricing.js'
import { maxInstallmentsFor } from '../../../shared/eventModules.js'
import { proofSourceLimit } from '../../lib/proofFileLimits.js'
import { resolveUploadFileType, UPLOAD_DOCUMENT_ACCEPT } from '../../lib/uploadFileUtils.js'

function transferField(accountDetails, envValue, key) {
  const raw = accountDetails ? accountDetails[key] : envValue
  return String(raw ?? '').trim()
}

/**
 * Un dato de la transferencia con su botón de copiar. Sin valor: el texto de
 * respaldo ("Solicitar a administración") o nada si no hay respaldo.
 */
function CopyableRow({ label, value, fallback = '', copyable = true }) {
  if (!value && !fallback) return null
  return (
    <div>
      <dt>{label}</dt>
      {value ? (
        <dd className="ticket-purchase__copyable">
          <span>{value}</span>
          {copyable ? <CopyButton field={label} value={value} /> : null}
        </dd>
      ) : (
        <dd>{fallback}</dd>
      )}
    </div>
  )
}

const MAX_TICKETS = 10

/** La base rechazó la compra: no queda un Pagar activo debajo del aviso. */
function isTicketSaleBlockedError(message) {
  return /venta de entradas (esta cerrada|esta deshabilitada|ya cerro|todavia no abrio)/i.test(
    String(message ?? ''),
  )
}
const CHANNEL_KEYS = ['mercado_pago', 'bank_transfer', 'cash_pitbull', 'wise_transfer']
const CLOSED_TICKET_ORDER_STATUSES = ['rechazado', 'cancelado']

function formatProofFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  const megabytes = bytes / (1024 * 1024)
  return megabytes >= 1 ? `${megabytes.toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`
}

function emptyAttendee(pricing) {
  return { fullName: '', dni: '', ticketTypeId: pricing?.ticketTypes?.[0]?.id ?? '', addonIds: [] }
}

function TicketAddonPicker({ addons, attendee, locale, onToggle, t, ticketTypes }) {
  if (!addons?.length) return null

  const selected = Array.isArray(attendee.addonIds) ? attendee.addonIds : []
  const includedAddonIds =
    ticketTypes.find((type) => type.id === attendee.ticketTypeId)?.includedAddonIds ?? []

  return (
    <div
      className="ticket-purchase__addons"
      role="group"
      aria-label={t('pages.tickets.addonsTitle')}
    >
      <span className="ticket-purchase__addons-label">{t('pages.tickets.addonsTitle')}</span>
      <div className="ticket-purchase__addons-list">
        {addons.map((addon) => {
          const included = includedAddonIds.includes(addon.id)
          const isSelected = included || selected.includes(addon.id)
          return (
            <label
              key={addon.id}
              className={`ticket-purchase__addon${isSelected ? ' is-selected' : ''}${included ? ' is-included' : ''}`}
            >
              <input
                checked={isSelected}
                disabled={included}
                type="checkbox"
                onChange={() => onToggle(addon.id)}
              />
              <span className="ticket-purchase__addon-copy">
                <strong>
                  {addon.label}
                  <span className="ticket-purchase__addon-price">
                    {included ? t('pages.tickets.addonIncluded') : `+${money(addon.price, locale)}`}
                  </span>
                </strong>
                {addon.description ? <small>{addon.description}</small> : null}
                {addon.redeemLabel ? (
                  <small className="ticket-purchase__addon-redeem">{addon.redeemLabel}</small>
                ) : null}
              </span>
            </label>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Una entrada del pedido: de qué tipo es, cuánto sale y a nombre de quién va.
 * El tipo ya se eligió en el paso anterior; acá solo se completa la persona.
 */
function TicketAttendeeCard({
  addons,
  attendee,
  buyerName,
  selfDni = '',
  errors,
  index,
  locale,
  onAddonToggle,
  onChange,
  paymentMethod,
  pricing,
  t,
}) {
  const type = pricing.ticketTypes.find((item) => item.id === attendee.ticketTypeId)
  const typeLabel = type ? ticketTypeNameParts(type.name, locale).title || type.name : ''
  const rowPrice = priceForAttendee(attendee, pricing, addons, paymentMethod)
  const hasError = Boolean(errors[`attendee-${index}-fullName`] || errors[`attendee-${index}-dni`])
  // Casi siempre quien compra también va: un toque copia su nombre (y, con la
  // sesión abierta, su DNI) en vez de pedirle que lo escriba dos veces. Con el
  // DNI de la cuenta la entrada además queda en su perfil.
  const selfName = buyerName.trim()
  const canUseBuyerName = index === 0 && selfName && !attendee.fullName.trim()

  function fillWithSelf() {
    onChange(index, 'fullName', selfName)
    if (selfDni && !attendee.dni.trim()) onChange(index, 'dni', selfDni)
  }

  return (
    <div
      className={`ticket-purchase__attendee-card${hasError ? ' has-error' : ''}`}
      role="group"
      aria-labelledby={`attendee-${index}-heading`}
    >
      <div className="ticket-purchase__attendee-card-head">
        <span className="ticket-purchase__attendee-label" id={`attendee-${index}-heading`}>
          {t('pages.tickets.attendee', { index: index + 1 })}
        </span>
        {typeLabel ? <span className="ticket-purchase__attendee-type">{typeLabel}</span> : null}
        <span className="ticket-purchase__attendee-price">{money(rowPrice, locale)}</span>
      </div>

      <div className="ticket-purchase__attendee-fields">
        <Field
          className="ticket-purchase__field-name"
          label={t('pages.tickets.fullName')}
          name={`attendee-${index}-fullName`}
          value={attendee.fullName}
          onChange={(e) => onChange(index, 'fullName', e.target.value)}
          error={errors[`attendee-${index}-fullName`]}
          placeholder={t('pages.tickets.fullNamePlaceholder')}
          autoComplete={index === 0 ? 'name' : 'off'}
        />
        <Field
          className="ticket-purchase__field-dni"
          label={t('pages.tickets.dni')}
          name={`attendee-${index}-dni`}
          value={attendee.dni}
          // Se recorta después de sacar los puntos: con maxLength, "40.555.666"
          // llegaba cortado a "40.555.6" y quedaba un DNI de seis dígitos.
          onChange={(e) => onChange(index, 'dni', e.target.value.replace(/\D/g, '').slice(0, 8))}
          error={errors[`attendee-${index}-dni`]}
          placeholder={t('pages.tickets.dniPlaceholder')}
          inputMode="numeric"
          autoComplete="off"
        />
      </div>

      {canUseBuyerName ? (
        <button type="button" className="ticket-purchase__attendee-me" onClick={fillWithSelf}>
          {t('pages.tickets.flow.attendeeIsMe', { name: selfName })}
        </button>
      ) : null}

      <TicketAddonPicker
        addons={addons}
        attendee={attendee}
        locale={locale}
        onToggle={(addonId) => onAddonToggle(index, addonId)}
        t={t}
        ticketTypes={pricing.ticketTypes}
      />
    </div>
  )
}

function isManualTicketPayment(method) {
  return (
    method === 'transferencia' ||
    method === 'manual' ||
    method === 'manual_link' ||
    method === 'cash_pitbull' ||
    method === 'wise_transfer'
  )
}

/**
 * Datos de quien compra. Separados de los asistentes porque no son la misma
 * persona: alguien compra seis entradas y entra ninguna.
 *
 * El email no es un dato de contacto más — es por donde llega el QR y el aviso
 * de que Finanzas acreditó el pago. Antes no se pedía y la orden quedaba sin
 * dirección: el comprador dependía de no cerrar la pestaña.
 */
function TicketBuyerFields({ buyer, errors, onChange, t, editorial = false }) {
  // "…@gamil.com": el QR rebota y la persona llega a la puerta sin nada
  // (12/12). Se sugiere el dominio conocido; nunca se cambia solo.
  const emailFix = suggestEmailFix(buyer.email)
  return (
    <fieldset className="ticket-purchase__buyer">
      <legend>
        {editorial ? t('pages.tickets.flow.buyerLegend') : t('pages.tickets.buyerTitle')}
      </legend>
      <p className="ticket-purchase__buyer-lead">{t('pages.tickets.buyerLead')}</p>
      <div className="form-grid form-grid--compact">
        <Field
          label={t('pages.tickets.buyerName')}
          name="buyer-name"
          value={buyer.name}
          onChange={(event) => onChange('name', event.target.value)}
          error={errors['buyer-name']}
          placeholder={t('pages.tickets.buyerNamePlaceholder')}
          autoComplete="name"
        />
        <div className="ticket-purchase__email">
          <Field
            label={t('pages.tickets.buyerEmail')}
            name="buyer-email"
            type="email"
            value={buyer.email}
            onChange={(event) => onChange('email', event.target.value)}
            error={errors['buyer-email']}
            placeholder={t('pages.tickets.buyerEmailPlaceholder')}
            autoComplete="email"
            inputMode="email"
          />
          {emailFix ? (
            <button
              type="button"
              className="ticket-purchase__email-fix"
              onClick={() => onChange('email', emailFix)}
            >
              {t('pages.tickets.buyerEmailFix', { email: emailFix })}
            </button>
          ) : null}
        </div>
        <Field
          label={t('pages.tickets.buyerPhone')}
          name="buyer-phone"
          value={buyer.phone}
          onChange={(event) => onChange('phone', event.target.value)}
          error={errors['buyer-phone']}
          placeholder={t('pages.tickets.buyerPhonePlaceholder')}
          type="tel"
          autoComplete="tel"
          inputMode="tel"
        />
      </div>
    </fieldset>
  )
}

/**
 * Una opción de medio de pago: marca de selección, nombre | precio, hint y la
 * certeza de QR sólo en la seleccionada. El radio real sigue en el DOM (oculto)
 * para teclado y para los e2e que apuntan a `ticket-payment`; la marca visible
 * repite su estado para que se vea qué se eligió y qué se puede tocar.
 */
function TicketPaymentOption({
  assurance = '',
  checked,
  hint = '',
  onChange,
  priceLabel = '',
  savingsLabel = '',
  title,
  value,
}) {
  const className = [
    'ticket-purchase__payment-option',
    checked ? 'is-selected' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <label className={className}>
      <input
        type="radio"
        name="ticket-payment"
        value={value}
        checked={checked}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="ticket-purchase__payment-mark" aria-hidden />
      <span className="ticket-purchase__payment-head">
        <span className="ticket-purchase__payment-name">{title}</span>
        {priceLabel || savingsLabel ? (
          <span className="ticket-purchase__payment-amounts">
            {priceLabel ? (
              <span className="ticket-purchase__payment-price">{priceLabel}</span>
            ) : null}
            {savingsLabel ? (
              <span className="ticket-purchase__payment-savings">{savingsLabel}</span>
            ) : null}
          </span>
        ) : null}
      </span>
      {hint ? <span className="ticket-purchase__payment-hint">{hint}</span> : null}
      {checked && assurance ? (
        <span className="ticket-purchase__payment-assurance">
          <QrCode size={14} strokeWidth={1.8} aria-hidden />
          {assurance}
        </span>
      ) : null}
    </label>
  )
}

export function TicketPaymentOptions({
  manualEnabled = true,
  mercadoPagoEnabled = true,
  cashEnabled = false,
  wiseEnabled = false,
  paymentMethod,
  priceLabels = null,
  wiseLabel = '',
  onChange,
  t,
}) {
  // El total de la orden ya está en el resumen. El precio por medio solo
  // ayuda a elegir cuando difiere entre los medios que se ofrecen: con Mercado
  // Pago cerrado (transferencia y efectivo cobran lo mismo) era el mismo monto
  // repetido en cada opción, más grande que el nombre.
  const offeredPrices = [
    mercadoPagoEnabled ? priceLabels?.mercado_pago?.priceLabel : null,
    manualEnabled ? priceLabels?.transferencia?.priceLabel : null,
    cashEnabled ? priceLabels?.cash_pitbull?.priceLabel : null,
  ].filter(Boolean)
  const pricesDiffer = new Set(offeredPrices).size > 1
  const priceFor = (method) => (pricesDiffer ? priceLabels?.[method]?.priceLabel : '')
  const savingsFor = (method) => (pricesDiffer ? priceLabels?.[method]?.savingsLabel : '')

  return (
    <fieldset className="ticket-purchase__payment-options">
      <legend>{t('pages.tickets.paymentMethod')}</legend>
      {/* La pasarela dejó de ser incondicional: se cierra por concepto igual que
          el canal manual. */}
      {mercadoPagoEnabled ? (
        <TicketPaymentOption
          value="mercado_pago"
          checked={paymentMethod === 'mercado_pago'}
          title={t('formOptions.payment.mercadoPago')}
          hint={t('pages.tickets.paymentMpHint')}
          priceLabel={priceFor('mercado_pago')}
          assurance={t('pages.tickets.paymentMpAssurance')}
          onChange={onChange}
        />
      ) : null}
      {/* Canal manual cerrado desde el panel: la opción no se muestra, en vez de
          aparecer y fallar con 409 al enviar la compra. */}
      {manualEnabled ? (
        <TicketPaymentOption
          value="transferencia"
          checked={paymentMethod === 'transferencia'}
          title={t('pages.tickets.paymentTransfer')}
          hint={t('pages.tickets.paymentTransferHint')}
          priceLabel={priceFor('transferencia')}
          savingsLabel={savingsFor('transferencia')}
          assurance={t('pages.tickets.paymentTransferAssurance')}
          onChange={onChange}
        />
      ) : null}
      {/* Efectivo en el lugar: el espectador paga en la sede del evento y no
          sube comprobante. Interruptor propio, igual que Wise. */}
      {cashEnabled ? (
        <TicketPaymentOption
          value="cash_pitbull"
          checked={paymentMethod === 'cash_pitbull'}
          title={t('pages.tickets.paymentCash')}
          hint={t('pages.tickets.paymentCashHint')}
          priceLabel={priceFor('cash_pitbull')}
          savingsLabel={savingsFor('cash_pitbull')}
          assurance={t('pages.tickets.paymentCashAssurance')}
          onChange={onChange}
        />
      ) : null}
      {/* Wise solo cuando Administración abrió el canal y cargó el USD de cada
          ítem. Cerrado no se muestra: una fila deshabilitada en cada compra
          era ruido para quien paga en pesos. */}
      {wiseEnabled ? (
        <TicketPaymentOption
          value="wise_transfer"
          checked={paymentMethod === 'wise_transfer'}
          title={t('pages.register.paymentWiseLabel')}
          hint={t('pages.tickets.paymentWiseHint')}
          priceLabel={wiseLabel}
          assurance={t('pages.tickets.paymentWiseAssurance')}
          onChange={onChange}
        />
      ) : null}
    </fieldset>
  )
}

/**
 * Arma el dato de soporte de un error de la compra y lo deja en los logs.
 *
 * Con respuesta del servidor el código es su `requestId`. Sin ella (corte de
 * red, o el formulario lo frenó en el navegador) se inventa un id y viaja en
 * el reporte `client.error`: así cualquier código que la persona nos pase se
 * encuentra, y además nos enteramos aunque nunca escriba.
 *
 * @param {string} message
 * @param {{ requestId?: string|null, status?: number|null }|null|undefined} info
 * @param {string} action
 */
function trackPurchaseFailure(message, info, action) {
  const id = info?.requestId || newLocalErrorId()
  const status = Number.isInteger(info?.status) ? info.status : null
  reportClientError(
    { name: 'TicketPurchaseError', message },
    { kind: 'action', view: 'tickets', action, requestId: id, status: status ?? undefined },
  )
  return { id, status, at: new Date() }
}

/**
 * Error de la compra con el camino para resolverlo: el botón abre la guía de
 * la página en el tema que corresponde a este mensaje. Si hay `support`, suma
 * el código para soporte y cómo mandárnoslo (copiado o por mail) sin que la
 * persona tenga que describir nada.
 */
function SubmitErrorNotice({ message, onShowHelp, support = null, eventTitle = '', locale, t }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  const reference = support ? supportReferenceFor(support.id) : null
  const reportText = reference
    ? buildSupportReportText({
        message,
        id: support.id,
        status: support.status,
        eventTitle,
        release: currentRelease(),
        when: support.at,
        locale,
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
        labels: {
          title: t('pages.tickets.support.reportTitle'),
          event: t('pages.tickets.support.reportEvent'),
          error: t('pages.tickets.support.reportError'),
          code: t('pages.tickets.support.code'),
          when: t('pages.tickets.support.reportWhen'),
          version: t('pages.tickets.support.reportVersion'),
          device: t('pages.tickets.support.reportDevice'),
        },
      })
    : ''

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(reportText)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="ticket-purchase__submit-error" role="alert">
      <p>{message}</p>
      {reference ? (
        <p className="ticket-purchase__submit-error-code">
          {t('pages.tickets.support.code')}: <code>{reference}</code>
        </p>
      ) : null}
      {onShowHelp || reference ? (
        <div className="ticket-purchase__submit-error-actions">
          {onShowHelp ? (
            <button
              className="ticket-purchase__submit-error-help"
              type="button"
              onClick={() => onShowHelp(ticketHelpTopicFor(message))}
            >
              {t('pages.tickets.submitErrorHelp')}
            </button>
          ) : null}
          {reference ? (
            <>
              <button
                className="ticket-purchase__submit-error-help"
                type="button"
                onClick={() => void copyReport()}
              >
                <span aria-live="polite">
                  {copied ? t('pages.tickets.support.copied') : t('pages.tickets.support.copy')}
                </span>
              </button>
              <a
                className="ticket-purchase__submit-error-help"
                href={buildMailtoHref({
                  subject: t('pages.tickets.support.mailSubject', { code: reference }),
                  body: reportText,
                })}
              >
                {t('pages.tickets.support.mail')}
              </a>
            </>
          ) : null}
        </div>
      ) : null}
      {reference ? (
        <p className="ticket-purchase__submit-error-hint">{t('pages.tickets.support.hint')}</p>
      ) : null}
    </div>
  )
}

export default function TicketPurchaseSection({
  editorial = false,
  event,
  // Interruptor de canal manual del panel. Default abierto: un consumidor que
  // todavía no lo pasa mantiene la compra por transferencia.
  manualPaymentEnabled = true,
  // Mercado Pago también se cierra por concepto desde Administración. Default
  // abierto para no dejar la pantalla sin medios ante una lectura incompleta.
  mercadoPagoEnabled = true,
  // Efectivo en el lugar y Wise tienen cada uno su interruptor, independiente
  // del de transferencia. Default cerrado en los dos: sin dato, no se ofrece un
  // medio que puede rechazar 409.
  cashEnabled = false,
  wiseEnabled = false,
  // Datos bancarios ya resueltos del evento. Si llegan, no se mezclan con el env.
  accountDetails = null,
  cashPayment = null,
  pricing = { ticketTypes: [], addons: [] },
  tickets,
  // Cuenta con la sesión abierta ({ name, email, dni, emailVerified }) o null.
  // Precarga los datos y decide si la compra queda en Mis entradas.
  account = null,
  onOpenMyTickets,
  onCreateAccount,
  createdOrder,
  showWallet = true,
  onSubmit,
  // Lleva a la guía «¿Problemas para comprar?» de la página, abierta en el
  // tema del error. Sin ella, el error se muestra solo.
  onShowHelp,
  onUploadPaymentProof,
  // Cancela la orden de transferencia o efectivo sin comprobante y vuelve al
  // formulario con los datos cargados (useAppData.abandonTicketOrderAction).
  onSwitchPaymentMethod,
  // Deja la compra acreditada a la vista en Mis entradas y arranca otra.
  onStartNewPurchase,
  // Link de la fila (`/entradas?puerta=1`): la transferencia arranca elegida
  // y, con el comprobante subido, manda a mostrar el DNI en la puerta en vez
  // de esperar la validación de 48 horas.
  doorMode = false,
}) {
  const { locale, t } = useI18n()
  const { reducedMotion } = useMotionConfig()
  const formOptions = useMemo(() => getFormOptions(t), [t])
  const [quantity, setQuantity] = useState(1)
  // En el checkout editorial se arranca sin entradas si hay más de un tipo:
  // precargar la primera obligaba a restar una para elegir otra, y era fácil
  // terminar pagando un tipo que nadie eligió. Con un solo tipo no hay nada
  // que decidir y se arranca en 1.
  const [attendees, setAttendees] = useState(() =>
    editorial && (pricing?.ticketTypes?.length ?? 0) !== 1 ? [] : [emptyAttendee(pricing)],
  )
  const [step, setStep] = useState(TICKET_CHECKOUT_STEPS[0])
  const [stepDirection, setStepDirection] = useState(1)
  const formRef = useRef(null)
  const stepHeadingRef = useRef(null)
  const stepChangedRef = useRef(false)
  const quantityTouchedRef = useRef(false)
  const [paymentMethod, setPaymentMethod] = useState(() =>
    doorMode && manualPaymentEnabled ? 'transferencia' : 'mercado_pago',
  )
  // Quien compra no es necesariamente quien entra: una persona puede comprar
  // seis entradas para otras seis. El email es la única vía por la que le llega
  // el QR y el aviso de acreditación, así que vive acá y no por asistente.
  // Con la sesión abierta se compra "como uno mismo": nombre y mail de la
  // cuenta ya cargados, editables.
  const [buyer, setBuyer] = useState(() => ({
    name: account?.name ?? '',
    email: account?.email ?? '',
    phone: '',
  }))
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  // Código para soporte del error de arriba (ver trackPurchaseFailure).
  const [submitErrorSupport, setSubmitErrorSupport] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [proofFile, setProofFile] = useState(null)
  const [proofFileName, setProofFileName] = useState('')
  const [proofUploading, setProofUploading] = useState(false)
  const [proofUploadError, setProofUploadError] = useState('')
  const [switchState, setSwitchState] = useState({ confirming: false, busy: false, error: '' })
  const [proofUploadSupport, setProofUploadSupport] = useState(null)
  // A qué compra corresponde la foto recién subida: con otra compra en la
  // misma pestaña (la anterior rechazada) vuelve a pedirse.
  const [proofUploadedFor, setProofUploadedFor] = useState(null)
  const proofInputRef = useRef(null)

  // Memoizado desde que la cotización en USD lo toma como dependencia: el `??
  // []` devolvía un array nuevo por render y recalculaba el total en cada tecla.
  const ticketAddons = useMemo(() => pricing?.addons ?? [], [pricing?.addons])

  // Precio de cada medio de pago para esta orden puntual, para que el
  // comprador compare antes de elegir en vez de descubrir el total recién
  // después de tocar un radio.
  const paymentPriceLabels = useMemo(
    () => buildTicketPaymentPriceLabels({ attendees, pricing, addons: ticketAddons, locale, t }),
    [attendees, pricing, ticketAddons, locale, t],
  )

  /**
   * Cotización Wise de la orden, misma regla que la API. El canal abierto no
   * alcanza: si falta el USD de algún ítem, la conversión no se ofrece como
   * medio de pago. Es un piso, no un precio.
   */
  const wiseQuote = useMemo(() => {
    try {
      return resolveTicketOrderWisePricing(
        attendees,
        { ticketTypes: pricing?.ticketTypes ?? [], addons: ticketAddons },
        {
          VITE_WISE_BLUE_RATE_ARS: env.payments.wiseBlueRateArs,
          VITE_WISE_ROUNDING_STEP_USD: env.payments.wiseRoundingStepUsd,
        },
      )
    } catch {
      // Un asistente sin tipo elegido todavía: el formulario recién arranca.
      return null
    }
  }, [attendees, pricing?.ticketTypes, ticketAddons])
  const wiseReady = wiseEnabled && wiseQuote?.source === 'configured'
  const wiseLabel = wiseReady ? formatWisePrice(wiseQuote.amount, locale) : ''

  // Tipos elegidos entre los asistentes: la orden es una sola, así que un
  // medio sólo se ofrece si TODOS los tipos del carrito lo aceptan. Mostrarlo
  // igual sería prometer un pago que el backend rechaza con 409 recién al
  // confirmar — el mismo modo de fallo que el resto del circuito evita.
  const selectedTicketTypeIds = useMemo(
    () => [...new Set(attendees.map((attendee) => attendee.ticketTypeId).filter(Boolean))],
    [attendees],
  )
  const openChannelsForSelection = useMemo(() => {
    const open = {}
    for (const channel of CHANNEL_KEYS) {
      open[channel] = selectedTicketTypeIds.every((id) => {
        const type = pricing.ticketTypes?.find((item) => item.id === id)
        return isTicketTypeChannelOpen(type?.paymentChannels ?? null, channel)
      })
    }
    return open
  }, [selectedTicketTypeIds, pricing.ticketTypes])

  const effectiveMercadoPagoEnabled = mercadoPagoEnabled && openChannelsForSelection.mercado_pago
  const effectiveManualPaymentEnabled =
    manualPaymentEnabled && openChannelsForSelection.bank_transfer
  const effectiveCashEnabled = cashEnabled && openChannelsForSelection.cash_pitbull
  const effectiveWiseEnabled = wiseReady && openChannelsForSelection.wise_transfer
  // El panel dice que el medio está abierto, pero el tipo elegido lo cierra:
  // sin este aviso el radio simplemente desaparece y no queda claro por qué.
  const paymentNarrowedByType =
    (mercadoPagoEnabled && !effectiveMercadoPagoEnabled) ||
    (manualPaymentEnabled && !effectiveManualPaymentEnabled) ||
    (cashEnabled && !effectiveCashEnabled) ||
    (wiseReady && !effectiveWiseEnabled)

  // Con el canal manual cerrado queda solo Mercado Pago, y una selección previa
  // de transferencia vuelve ahí sola en vez de mandar una compra que va a fallar.
  const manualPaymentOptions = useMemo(
    () =>
      formOptions.paymentMethod.filter(([value]) => {
        if (value === 'wise_transfer') return effectiveWiseEnabled
        if (value === 'cash_pitbull') return effectiveCashEnabled
        if (isManualTicketPayment(value)) return effectiveManualPaymentEnabled
        return value !== 'mercado_pago' || effectiveMercadoPagoEnabled
      }),
    [
      formOptions.paymentMethod,
      effectiveCashEnabled,
      effectiveManualPaymentEnabled,
      effectiveMercadoPagoEnabled,
      effectiveWiseEnabled,
    ],
  )

  /**
   * Un medio cerrado desde el panel (o por el tipo de entrada elegido) no
   * puede quedar seleccionado: el 409 llega recién al enviar la compra, con
   * el formulario ya completo. La selección cae al primero que sí está
   * abierto, en el orden en que se ofrecen.
   */
  useEffect(() => {
    const open = {
      mercado_pago: effectiveMercadoPagoEnabled,
      // La variante editorial llama `transferencia` al mismo canal que el
      // Select compacto llama `manual_link`. Las dos cuentan como el canal de
      // transferencia, así que ninguna se descarta por el nombre.
      transferencia: effectiveManualPaymentEnabled,
      manual_link: effectiveManualPaymentEnabled,
      cash_pitbull: effectiveCashEnabled,
      wise_transfer: effectiveWiseEnabled,
    }
    if (open[paymentMethod]) return
    const fallback = ['mercado_pago', 'transferencia', 'cash_pitbull', 'wise_transfer'].find(
      (method) => open[method],
    )
    if (fallback) setPaymentMethod(fallback)
  }, [
    effectiveCashEnabled,
    effectiveManualPaymentEnabled,
    effectiveMercadoPagoEnabled,
    effectiveWiseEnabled,
    paymentMethod,
  ])

  /**
   * Reconcilia lo elegido con el catálogo que efectivamente está a la venta.
   *
   * Pasa en dos momentos, y los dos terminaban igual de mal: el catálogo llega
   * después del montaje (el asistente nace con `ticketTypeId` vacío), o un tipo
   * sale de venta con el formulario abierto —se cerró su ventana propia, o
   * alguien lo desactivó— y la opción desaparece del select. En los dos casos
   * el asistente quedaba apuntando a algo que ya no está y el envío moría en
   * "Seleccioná un tipo de entrada válido", sin nada marcado que explicara por
   * qué: la opción que había elegido ya no figuraba en la lista.
   *
   * Se reasigna al primer tipo disponible en vez de vaciar: vaciar obliga a
   * elegir de nuevo algo que en la mayoría de los casos es la única opción.
   */
  useEffect(() => {
    const available = pricing?.ticketTypes ?? []
    if (available.length === 0) return
    const ids = new Set(available.map((type) => type.id))
    setAttendees((current) => {
      let changed = false
      const next = current.map((attendee) => {
        if (ids.has(attendee.ticketTypeId)) return attendee
        changed = true
        return { ...attendee, ticketTypeId: available[0].id, addonIds: [] }
      })
      return changed ? next : current
    })
  }, [pricing?.ticketTypes])

  // El catálogo puede llegar después del montaje. Si trae un único tipo y la
  // persona todavía no tocó cantidades, se arranca en 1 igual que si hubiera
  // estado desde el principio.
  useEffect(() => {
    if (!editorial || quantityTouchedRef.current) return
    const available = pricing?.ticketTypes ?? []
    if (available.length !== 1) return
    setAttendees((current) =>
      current.length ? current : [{ ...emptyAttendee(pricing), ticketTypeId: available[0].id }],
    )
  }, [editorial, pricing])

  // Al cambiar de paso el foco va al título nuevo (teclado y lector de
  // pantalla saben dónde están) y, si el formulario quedó arriba del
  // viewport, se lo trae a la vista: el paso nuevo arranca desde su comienzo.
  useEffect(() => {
    if (!stepChangedRef.current) return
    stepChangedRef.current = false
    const form = formRef.current
    const top = form?.getBoundingClientRect?.().top ?? 0
    if (top < 0) {
      form?.scrollIntoView?.({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
    }
    stepHeadingRef.current?.focus?.({ preventScroll: true })
  }, [step, reducedMotion])
  const ticketTypeSelectOptions = useMemo(
    () => (pricing.ticketTypes ?? []).map((type) => [type.id, type.name]),
    [pricing.ticketTypes],
  )
  // Una orden rechazada o cancelada ya no se sigue: la pestaña vuelve al
  // formulario con un aviso. Antes quedaba sólo el encabezado de la orden, sin
  // forma de volver a comprar salvo abriendo otra pestaña.
  const ticketsOrder = createdOrder?.type === 'tickets' ? createdOrder : null
  const closedOrder =
    ticketsOrder && CLOSED_TICKET_ORDER_STATUSES.includes(ticketsOrder.status) ? ticketsOrder : null
  const visibleOrder = closedOrder ? null : ticketsOrder
  const proofUploaded = Boolean(proofUploadedFor) && proofUploadedFor === visibleOrder?.orderId

  const orderTickets = visibleOrder
    ? tickets.filter((item) => item.orderId === visibleOrder.orderId)
    : []

  useEffect(() => {
    if (!showWallet || visibleOrder?.status !== 'aprobado') return undefined
    const node = document.getElementById('mis-tickets')
    if (!node?.scrollIntoView) return undefined
    let behavior = 'auto'
    try {
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) behavior = 'smooth'
    } catch {
      behavior = 'auto'
    }
    node.scrollIntoView({ behavior, block: 'start' })
    return undefined
  }, [showWallet, visibleOrder?.orderId, visibleOrder?.status])
  const total = priceForOrder(attendees, pricing, ticketAddons, paymentMethod)
  const ticketCount = editorial ? attendees.length : quantity
  // Con la sesión abierta, el servidor asocia la orden a la cuenta al crearla
  // (rememberBuyerAccount), escriba el mail que escriba. Lo que cambia con el
  // mail es a dónde llegan las entradas y el aviso del pago: si no es el de la
  // cuenta, se avisa antes de pagar (11/12: gmail en vez de hotmail).
  const accountEmail = String(account?.email ?? '').trim().toLowerCase()
  const typedBuyerEmail = buyer.email.trim().toLowerCase()
  const buyerEmailDiffers = Boolean(
    accountEmail &&
      /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(typedBuyerEmail) &&
      typedBuyerEmail !== accountEmail,
  )

  // Cuántas de cada tipo hay en el pedido: el contador de cada fila del
  // selector sale de acá, no de un estado paralelo que pueda desincronizarse.
  const quantities = useMemo(() => {
    const counts = {}
    for (const attendee of attendees) {
      counts[attendee.ticketTypeId] = (counts[attendee.ticketTypeId] ?? 0) + 1
    }
    return counts
  }, [attendees])

  // Una línea por tipo para el resumen, con los extras de cada entrada ya
  // sumados y el precio del medio de pago elegido.
  const orderLines = useMemo(
    () =>
      (pricing.ticketTypes ?? []).flatMap((type) => {
        const ofType = attendees.filter((attendee) => attendee.ticketTypeId === type.id)
        if (!ofType.length) return []
        return [
          {
            id: type.id,
            name: ticketTypeNameParts(type.name, locale).title || type.name,
            count: ofType.length,
            subtotal: ofType.reduce(
              (sum, attendee) =>
                sum + priceForAttendee(attendee, pricing, ticketAddons, paymentMethod),
              0,
            ),
          },
        ]
      }),
    [attendees, locale, paymentMethod, pricing, ticketAddons],
  )

  async function handleSwitchPaymentMethod() {
    if (switchState.busy || !visibleOrder) return
    setSwitchState({ confirming: true, busy: true, error: '' })
    const result = await onSwitchPaymentMethod?.(visibleOrder)
    if (result?.error) {
      setSwitchState({ confirming: true, busy: false, error: result.error })
      return
    }
    // El formulario vuelve en el paso de pago, con las entradas y el
    // comprador que ya había cargado.
    setSwitchState({ confirming: false, busy: false, error: '' })
    setSubmitError('')
    stepChangedRef.current = true
    setStepDirection(-1)
    setStep('payment')
  }

  function handleStartNewPurchase() {
    onStartNewPurchase?.()
    setAttendees(
      editorial && (pricing?.ticketTypes?.length ?? 0) !== 1 ? [] : [emptyAttendee(pricing)],
    )
    setSubmitError('')
    stepChangedRef.current = true
    setStepDirection(-1)
    setStep(TICKET_CHECKOUT_STEPS[0])
  }

  function goToStep(next) {
    const from = TICKET_CHECKOUT_STEPS.indexOf(step)
    const to = TICKET_CHECKOUT_STEPS.indexOf(next)
    if (to < 0 || to === from) return
    stepChangedRef.current = true
    setStepDirection(to > from ? 1 : -1)
    setStep(next)
    setSubmitError('')
  }

  /**
   * Suma o resta una entrada de un tipo. El pedido se mantiene agrupado por
   * tipo, en el orden del catálogo, para que "Entrada 1, 2, 3" en el paso de
   * datos se lea en el mismo orden que el selector. Al restar se saca primero
   * una entrada vacía, así no se pierde un nombre ya cargado.
   */
  function changeTypeQuantity(ticketTypeId, delta) {
    quantityTouchedRef.current = true
    const order = (pricing.ticketTypes ?? []).map((type) => type.id)
    setAttendees((current) => {
      if (delta > 0) {
        if (current.length >= MAX_TICKETS) return current
        const next = [...current, { ...emptyAttendee(pricing), ticketTypeId }]
        return next
          .map((attendee, position) => ({ attendee, position }))
          .sort(
            (a, b) =>
              order.indexOf(a.attendee.ticketTypeId) - order.indexOf(b.attendee.ticketTypeId) ||
              a.position - b.position,
          )
          .map(({ attendee }) => attendee)
      }
      const indexes = current
        .map((attendee, position) => (attendee.ticketTypeId === ticketTypeId ? position : -1))
        .filter((position) => position >= 0)
      if (!indexes.length) return current
      const empty = indexes.filter(
        (position) => !current[position].fullName.trim() && !current[position].dni.trim(),
      )
      const drop = (empty.length ? empty : indexes).at(-1)
      return current.filter((_, position) => position !== drop)
    })
    // Los errores se guardan por posición: al cambiar el pedido dejan de
    // apuntar a la entrada correcta.
    setErrors({})
    setSubmitError('')
  }

  function changeQuantity(next) {
    const clamped = Math.min(MAX_TICKETS, Math.max(1, next))
    setQuantity(clamped)
    setAttendees((current) => {
      if (clamped > current.length) {
        return [
          ...current,
          ...Array.from({ length: clamped - current.length }, () => emptyAttendee(pricing)),
        ]
      }
      return current.slice(0, clamped)
    })
  }

  function changeAttendee(index, field, value) {
    setAttendees((current) =>
      current.map((attendee, i) => {
        if (i !== index) return attendee
        const next = { ...attendee, [field]: value }
        if (field === 'ticketTypeId') {
          const included =
            pricing.ticketTypes.find((type) => type.id === value)?.includedAddonIds ?? []
          next.addonIds = (next.addonIds ?? []).filter((id) => !included.includes(id))
        }
        return next
      }),
    )
    const errorKey = `attendee-${index}-${field}`
    if (errors[errorKey]) setErrors((current) => ({ ...current, [errorKey]: '' }))
    setSubmitError('')
  }

  function changeBuyer(field, value) {
    setBuyer((current) => ({ ...current, [field]: value }))
    const errorKey = `buyer-${field}`
    if (errors[errorKey]) setErrors((current) => ({ ...current, [errorKey]: '' }))
    setSubmitError('')
  }

  function handleAddonToggle(index, addonId) {
    setAttendees((current) =>
      current.map((attendee, i) =>
        i === index ? applyAttendeeAddonToggle(attendee, addonId) : attendee,
      ),
    )
    setSubmitError('')
  }

  async function handleSubmit(domEvent) {
    domEvent.preventDefault()
    if (editorial && step === 'tickets') {
      if (!attendees.length) {
        setErrors({ tickets: t('pages.tickets.flow.pickOne') })
        return
      }
      setErrors({})
      // Con la cuenta abierta casi siempre la primera entrada es de quien
      // compra: va precargada (nombre y DNI de la cuenta) y se edita si no.
      if (account?.name && account?.dni) {
        setAttendees((current) =>
          current.length > 0 && !current[0].fullName.trim() && !current[0].dni.trim()
            ? [
                {
                  ...current[0],
                  fullName: account.name,
                  dni: String(account.dni).replace(/\D/g, ''),
                },
                ...current.slice(1),
              ]
            : current,
        )
      }
      goToStep('buyer')
      return
    }
    const validation = validateTicketAttendees(
      attendees,
      t,
      (pricing.ticketTypes ?? []).map((type) => type.id),
      { ticketTypes: pricing.ticketTypes ?? [] },
    )
    const buyerValidation = validateTicketBuyer(buyer, t)
    if (!validation.success || !buyerValidation.success) {
      setErrors({ ...validation.errors, ...buyerValidation.errors })
      // Un rechazo del formulario no llega al servidor: sin esto no sabíamos
      // que alguien quedó trabado (el DNI repetido de un pase de 1 día, o una
      // pestaña con la versión vieja). El DNI se tacha en el servidor.
      const firstProblem = Object.values({ ...validation.errors, ...buyerValidation.errors })[0]
      if (firstProblem) trackPurchaseFailure(String(firstProblem), null, 'ticket.validation')
      // Los datos se cargan en el paso del medio: si algo falla al pagar, se
      // vuelve ahí con el error marcado en vez de avisar sobre un campo oculto.
      if (editorial && step !== 'buyer') {
        goToStep('buyer')
        return
      }
      requestAnimationFrame(() => {
        const firstInvalid = document.querySelector(
          '.ticket-purchase__buyer .field input[aria-invalid="true"], .ticket-purchase__attendee-card .field input[aria-invalid="true"], .ticket-purchase__attendee-row .field input[aria-invalid="true"]',
        )
        // El `?.` del método y no sólo del elemento: en jsdom (y en
        // cualquier entorno sin scroll) el nodo existe y el método no, y una
        // excepción acá tiraba abajo el aviso de error que estaba por mostrar.
        firstInvalid?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
        // El foco va al campo, no sólo la vista: con teclado o lector de
        // pantalla el error tiene que quedar donde se escribe.
        firstInvalid?.focus?.({ preventScroll: true })
      })
      return
    }
    setErrors({})
    if (editorial && step === 'buyer') {
      goToStep('payment')
      return
    }
    // Ningún medio confirmado todavía: no se manda una compra que va a rebotar.
    if (paymentPending) return
    setSubmitting(true)
    const result = await onSubmit(domEvent, event, attendees, paymentMethod, {
      name: buyer.name.trim(),
      email: buyer.email.trim(),
      phone: buyer.phone.trim() || undefined,
    })
    setSubmitting(false)
    if (result?.error) {
      setSubmitError(result.error)
      setSubmitErrorSupport(trackPurchaseFailure(result.error, result.errorInfo, 'ticket.purchase'))
    } else {
      setSubmitErrorSupport(null)
    }
  }

  async function handleProofUpload() {
    if (!visibleOrder?.orderId || !proofFile || !onUploadPaymentProof) return
    setProofUploading(true)
    setProofUploadError('')
    const result = await onUploadPaymentProof(visibleOrder.orderId, proofFile)
    setProofUploading(false)
    if (result?.error) {
      setProofUploadError(result.error)
      setProofUploadSupport(trackPurchaseFailure(result.error, result.errorInfo, 'ticket.proof'))
      return
    }
    setProofUploadSupport(null)
    setProofUploadedFor(visibleOrder.orderId)
    setProofFile(null)
  }

  function clearProofFile() {
    setProofFile(null)
    setProofFileName('')
    setProofUploadError('')
    if (proofInputRef.current) proofInputRef.current.value = ''
  }

  function selectProofFile(file) {
    if (!file) return
    const resolvedType = resolveUploadFileType(file, { allowPdf: true })
    if (!resolvedType) {
      clearProofFile()
      setProofUploadError(t('pages.tickets.proofInvalidType'))
      return
    }
    // Las fotos se comprimen antes de subir: el tope de 2 MB se controla
    // sobre el archivo comprimido (ticketProofService).
    if (file.size > proofSourceLimit({ ...file, type: resolvedType })) {
      clearProofFile()
      setProofUploadError(t('pages.tickets.proofTooLarge'))
      return
    }
    setProofFile(file)
    setProofFileName(file.name)
    setProofUploadError('')
  }

  if (visibleOrder) {
    const countLabel =
      visibleOrder.quantity === 1
        ? t('pages.tickets.confirmationCount_one', { count: visibleOrder.quantity })
        : t('pages.tickets.confirmationCount_other', { count: visibleOrder.quantity })

    const shareUrl = `${env.appUrl || (typeof window !== 'undefined' ? window.location.origin : '')}${TICKETS_PATH}${
      event?.slug ? `?evento=${encodeURIComponent(event.slug)}` : ''
    }`
    const shareText = t('pages.tickets.shareMessage', {
      event: visibleOrder.eventTitle,
      link: shareUrl,
    })
    const shareHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`
    const awaitingPayment = ticketOrderAwaitingPayment(visibleOrder.status)
    const revealLeadHours = Number(event?.ticketRevealLeadHours)
    const revealLead =
      Number.isFinite(revealLeadHours) && revealLeadHours >= 0 ? revealLeadHours : 24
    const allPassesSealed =
      orderTickets.length > 0 &&
      orderTickets.every((ticket) => ticket.passSealed === true && !ticket.qrToken)
    const sealedWhen = formatTicketRevealWhen(
      orderTickets
        .map((ticket) => ticket.revealAt)
        .filter(Boolean)
        .sort()[0],
      locale,
    )
    const wallet = showWallet ? (
      <BuyerTicketsWallet
        anchorId="mis-tickets"
        catalogTypes={pricing.ticketTypes ?? []}
        event={event}
        orderStatus={visibleOrder.status}
        tickets={orderTickets}
      />
    ) : null

    // Con la compra aprobada se ofrece guardar la cuenta al toque; mientras se
    // espera el pago, lo que hay que hacer ahora (pagar, subir el comprobante)
    // va primero y la cuenta queda después.
    const accountLink = (
      <>
        {editorial && account && onOpenMyTickets ? (
          <div className="ticket-purchase__account-link">
            <p>
              {visibleOrder.status === 'aprobado'
                ? t('pages.tickets.account.savedMine')
                : t('pages.tickets.account.pendingMine')}
            </p>
            <button
              type="button"
              className="ticket-purchase__account-cta"
              onClick={onOpenMyTickets}
            >
              <TicketIcon size={15} aria-hidden />
              {t('pages.tickets.account.viewMine')}
            </button>
          </div>
        ) : null}

        {editorial && !account && onCreateAccount ? (
          <div className="ticket-purchase__account-link">
            <p>
              <strong>{t('pages.tickets.account.guestTitle')}</strong>{' '}
              {t('pages.tickets.account.guestLead')}
            </p>
            <button
              type="button"
              className="ticket-purchase__account-cta"
              onClick={onCreateAccount}
            >
              <UserRound size={15} aria-hidden />
              {t('pages.tickets.account.guestCta')}
            </button>
          </div>
        ) : null}
      </>
    )

    return (
      <div className="ticket-purchase ticket-purchase--confirmation ticket-purchase--confirmation-editorial">
        {visibleOrder.status === 'aprobado' ? wallet : null}

        {visibleOrder.status === 'aprobado' ? (
          // El pago ya está acreditado: es uno de los momentos que cierra un
          // trámite (ver celebration.js), así que el sello reemplaza al
          // encabezado plano y festeja una sola vez por orden (`celebrateKey`
          // evita que se repita si la persona recarga la página o vuelve a
          // encontrar esta misma compra desde TicketOrderLookup).
          // El QR va primero: en la puerta el sello es el comprobante, no la entrada.
          <ConfirmationSeal
            variant="payment"
            celebrate
            celebrateKey={`ticket-order:${visibleOrder.orderId}`}
            eyebrow={t('pages.tickets.sealEyebrow')}
            seal={countLabel}
            title={t('pages.tickets.confirmationTitle', { event: visibleOrder.eventTitle })}
            detail={
              allPassesSealed
                ? sealedWhen
                  ? t('pages.tickets.sealDetailSealed', { when: sealedWhen })
                  : t('pages.tickets.sealDetailSealedSoon')
                : Number.isFinite(Number(visibleOrder.amount)) && visibleOrder.amount !== null
                  ? t('pages.tickets.sealDetail', {
                      amount: money(visibleOrder.amount, locale, visibleOrder.currency),
                    })
                  : // Una compra recuperada de una versión vieja del API no trae
                    // el importe: mejor no decirlo que mostrar "$ NaN".
                    t('pages.tickets.sealDetailNoAmount')
            }
          />
        ) : (
          <div className="ticket-purchase__confirmation-head">
            <TicketIcon size={22} aria-hidden />
            <div>
              <h3>{t('pages.tickets.confirmationTitle', { event: visibleOrder.eventTitle })}</h3>
              <p>
                {countLabel} · {money(visibleOrder.amount, locale, visibleOrder.currency)}
              </p>
            </div>
            <StatusPill value={visibleOrder.status} />
          </div>
        )}

        <TicketOrderProgress order={visibleOrder} proofUploaded={proofUploaded} t={t} />

        {/* Efectivo o transferencia con foto: el código corto que la puerta
            busca en «Aprobar QRs». En la venta en puerta ya lo dice el cierre. */}
        {doorMode ? null : (
          <TicketDoorCode
            className="ticket-purchase__door-code-card"
            door={ticketDoorCode(visibleOrder, { proofUploaded })}
          />
        )}

        {awaitingPayment ? (
          <p className="ticket-purchase__confirmation-lead">
            {isManualTicketPayment(visibleOrder.paymentMethod)
              ? t('pages.tickets.qrHeldLead')
              : revealLead > 0
                ? t('pages.tickets.confirmationQrLeadHeld', { hours: revealLead })
                : t('pages.tickets.confirmationQrLead')}
          </p>
        ) : null}

        {awaitingPayment ? null : accountLink}

        {editorial && visibleOrder.status === 'aprobado' && onStartNewPurchase ? (
          <div className="ticket-purchase__account-link">
            <p>{t('pages.tickets.newPurchase.lead')}</p>
            <button
              type="button"
              className="ticket-purchase__account-cta"
              onClick={handleStartNewPurchase}
            >
              <Plus size={15} aria-hidden />
              {t('pages.tickets.newPurchase.cta')}
            </button>
          </div>
        ) : null}

        {editorial && visibleOrder.status === 'aprobado' ? (
          <a
            className="ticket-purchase__share-cta"
            href={shareHref}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Share2 size={15} aria-hidden />
            <span>{t('pages.tickets.shareCta')}</span>
          </a>
        ) : null}

        {visibleOrder.paymentMethod === 'mercado_pago' && awaitingPayment ? (
          <>
            <p className="ticket-purchase__payment-note ticket-purchase__payment-note--auto">
              {t('pages.tickets.paymentMpPending')}
            </p>
            <MercadoPagoEmbeddedCheckout
              maxInstallments={maxInstallmentsFor(event, 'ticket')}
              order={visibleOrder}
            />
          </>
        ) : isManualTicketPayment(visibleOrder.paymentMethod) && awaitingPayment ? (
          <div className="ticket-purchase__transfer-panel">
            <p className="ticket-purchase__manual-note">
              {/* El efectivo no tiene destino de cobro que copiar: se paga en
                  caja y Finanzas acredita sin comprobante. */}
              {visibleOrder.manualPaymentChannel === 'cash_pitbull'
                ? t('pages.tickets.cashNote')
                : doorMode
                  ? t('pages.tickets.door.manualNote')
                  : t('pages.tickets.manualNote')}
            </p>
            {/* El plazo de 24 h y la validación de hasta 48 h ya los dice manualNote:
                repetirlos en otro párrafo era el mismo aviso tres veces. */}
            {/* Lugar del efectivo: lo carga el panel por evento; sin eso, la
                sede. Nunca un lugar fijo. Con dirección, horario y Cómo llegar. */}
            {visibleOrder.manualPaymentChannel === 'cash_pitbull' ? (
              <CashPaymentPlace
                cashPayment={cashPayment}
                event={event}
                fallback={t('pages.tickets.cashWhereFallback')}
              />
            ) : null}
            <dl className="ticket-purchase__transfer-data">
              {visibleOrder.manualPaymentChannel === 'cash_pitbull' ? null : visibleOrder.manualPaymentChannel === 'wise_transfer' ? (
                <>
                  <div>
                    <dt>{t('account.membership.transferHolder')}</dt>
                    <dd>{env.payments.wiseHolder || t('account.membership.transferAskAdmin')}</dd>
                  </div>
                  <div>
                    <dt>{t('account.membership.transferWiseAccountType')}</dt>
                    <dd>
                      {env.payments.wiseAccountType || t('account.membership.transferAskAdmin')}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('account.membership.transferWiseRoutingNumber')}</dt>
                    <dd>
                      {env.payments.wiseRoutingNumber || t('account.membership.transferAskAdmin')}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('account.membership.transferWiseAccountNumber')}</dt>
                    <dd>{env.payments.wiseAccount || t('account.membership.transferAskAdmin')}</dd>
                  </div>
                  <div>
                    <dt>{t('account.membership.transferWiseAddress')}</dt>
                    <dd>{env.payments.wiseAddress || t('account.membership.transferAskAdmin')}</dd>
                  </div>
                  {env.payments.wiseSwiftOrIban ? (
                    <div>
                      <dt>{t('account.membership.transferWiseSwiftBic')}</dt>
                      <dd>{env.payments.wiseSwiftOrIban}</dd>
                    </div>
                  ) : null}
                  {env.payments.wiseEmail ? (
                    <div>
                      <dt>{t('account.membership.transferWiseEmail')}</dt>
                      <dd>{env.payments.wiseEmail}</dd>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <CopyableRow
                    label={t('account.membership.transferAlias')}
                    value={transferField(accountDetails, env.payments.transferAlias, 'alias')}
                    fallback={t('account.membership.transferAskAdmin')}
                  />
                  {/* El banco real de la cuenta. Sin banco cargado la fila no se
                      muestra: antes caía en «Mercado Pago». */}
                  {transferField(accountDetails, '', 'bankName') ? (
                    <div>
                      <dt>{t('account.membership.transferAccount')}</dt>
                      <dd>{transferField(accountDetails, '', 'bankName')}</dd>
                    </div>
                  ) : null}
                  <CopyableRow
                    label={t('account.membership.transferCbu')}
                    value={transferField(accountDetails, env.payments.transferCbu, 'cbu')}
                  />
                  <CopyableRow
                    label={t('account.membership.transferHolder')}
                    value={transferField(accountDetails, env.payments.transferHolder, 'holder')}
                    fallback={t('account.membership.transferAskAdmin')}
                    copyable={false}
                  />
                  <CopyableRow
                    label={t('account.membership.transferCuit')}
                    value={transferField(accountDetails, '', 'cuit')}
                  />
                </>
              )}
              <CopyableRow
                label={t('account.membership.transferReference')}
                value={visibleOrder.reference}
              />
              <div>
                <dt>{t('account.membership.transferAmount')}</dt>
                <dd className="ticket-purchase__copyable">
                  <span>{money(visibleOrder.amount, locale, visibleOrder.currency)}</span>
                  {/* Se copia el número limpio: el home banking no acepta "$" ni puntos. */}
                  <CopyButton
                    field={t('account.membership.transferAmount')}
                    value={String(visibleOrder.amount)}
                  />
                </dd>
              </div>
            </dl>
            <p className="ticket-purchase__transfer-warning" role="note">
              {t('account.membership.transferVerifyWarning')}
            </p>
            {/* Efectivo: no hay archivo que subir, así que el bloque de
                comprobante no aparece en vez de pedir algo que no existe. */}
            {visibleOrder.manualPaymentChannel ===
            'cash_pitbull' ? null : (visibleOrder.paymentProofUploadedAt || proofUploaded) &&
              doorMode ? (
              <div className="ticket-purchase__door-done" role="status">
                <h3>{t('pages.tickets.door.doneTitle')}</h3>
                <p>{t('pages.tickets.door.doneLead')}</p>
                {visibleOrder.reference ? (
                  <p className="ticket-purchase__door-code">
                    <span>{t('pages.tickets.door.doneCode')}</span>
                    <strong className="data-table__mono">{visibleOrder.reference}</strong>
                  </p>
                ) : null}
              </div>
            ) : visibleOrder.paymentProofUploadedAt || proofUploaded ? (
              <p className="ticket-purchase__proof-success">{t('pages.tickets.proofUploaded')}</p>
            ) : (
              <div className="ticket-purchase__proof-upload">
                <div className="ticket-purchase__proof-heading">
                  <span>{t('pages.tickets.proofLabel')}</span>
                  <small>{t('pages.tickets.proofHelp')}</small>
                </div>
                <label
                  className={`ticket-purchase__proof-dropzone${proofFile ? ' is-selected' : ''}`}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault()
                    selectProofFile(event.dataTransfer.files?.[0] ?? null)
                  }}
                >
                  <input
                    ref={proofInputRef}
                    type="file"
                    accept={UPLOAD_DOCUMENT_ACCEPT}
                    onChange={(event) => selectProofFile(event.target.files?.[0] ?? null)}
                  />
                  <span className="ticket-purchase__proof-dropzone-icon" aria-hidden>
                    {proofFile ? <FileText size={20} /> : <Upload size={20} />}
                  </span>
                  <span className="ticket-purchase__proof-dropzone-copy">
                    <strong>{proofFile ? proofFileName : t('pages.tickets.proofDropTitle')}</strong>
                    <small>
                      {proofFile
                        ? formatProofFileSize(proofFile.size)
                        : t('pages.tickets.proofDropHint')}
                    </small>
                  </span>
                  <span className="ticket-purchase__proof-change">
                    {proofFile ? t('pages.tickets.proofChange') : t('pages.tickets.proofSelect')}
                  </span>
                </label>
                {proofFile ? (
                  <div className="ticket-purchase__proof-actions">
                    <button
                      type="button"
                      className="ticket-purchase__proof-remove"
                      disabled={proofUploading}
                      aria-label={t('pages.tickets.proofRemove')}
                      title={t('pages.tickets.proofRemove')}
                      onClick={clearProofFile}
                    >
                      <X size={16} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="ticket-purchase__proof-submit"
                      disabled={proofUploading}
                      onClick={handleProofUpload}
                    >
                      <Upload size={16} aria-hidden />
                      {proofUploading
                        ? t('pages.tickets.proofSubmitting')
                        : t('pages.tickets.proofSubmit')}
                    </button>
                  </div>
                ) : null}
                {proofUploadError ? (
                  <SubmitErrorNotice
                    eventTitle={event?.title}
                    locale={locale}
                    message={proofUploadError}
                    onShowHelp={onShowHelp}
                    support={proofUploadSupport}
                    t={t}
                  />
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {editorial &&
        onSwitchPaymentMethod &&
        !proofUploaded &&
        canSwitchTicketPaymentMethod(visibleOrder) ? (
          <div className="ticket-purchase__account-link ticket-purchase__switch-method">
            {switchState.confirming ? (
              <>
                <p>
                  <strong>{t('pages.tickets.switchMethod.confirmTitle')}</strong>{' '}
                  {t('pages.tickets.switchMethod.confirmLead')}
                </p>
                <div className="ticket-purchase__switch-actions">
                  <button
                    type="button"
                    className="ticket-purchase__account-cta"
                    disabled={switchState.busy}
                    onClick={handleSwitchPaymentMethod}
                  >
                    {switchState.busy
                      ? t('pages.tickets.switchMethod.busy')
                      : t('pages.tickets.switchMethod.confirm')}
                  </button>
                  <button
                    type="button"
                    className="ticket-purchase__switch-cancel"
                    disabled={switchState.busy}
                    onClick={() => setSwitchState({ confirming: false, busy: false, error: '' })}
                  >
                    {t('pages.tickets.switchMethod.keep')}
                  </button>
                </div>
                {switchState.error ? (
                  <p className="ticket-purchase__switch-error" role="alert">
                    {switchState.error}
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <p>{t('pages.tickets.switchMethod.lead')}</p>
                <button
                  type="button"
                  className="ticket-purchase__account-cta"
                  onClick={() => setSwitchState({ confirming: true, busy: false, error: '' })}
                >
                  {t('pages.tickets.switchMethod.cta')}
                </button>
              </>
            )}
          </div>
        ) : null}

        {awaitingPayment ? accountLink : null}

        {awaitingPayment ? wallet : null}
      </div>
    )
  }

  // El botón dice lo que pasa al tocarlo: con Mercado Pago se paga ahí; con
  // transferencia, efectivo o Wise se reserva y recién después se paga.
  const buyMethodKey =
    paymentMethod === 'mercado_pago'
      ? 'buyMercadoPago'
      : paymentMethod === 'cash_pitbull'
        ? 'buyCash'
        : paymentMethod === 'wise_transfer'
          ? 'buyWise'
          : isManualTicketPayment(paymentMethod)
            ? 'buyTransfer'
            : null
  const buyLabel = submitting
    ? t('pages.tickets.buySubmitting')
    : editorial && buyMethodKey
      ? t(`pages.tickets.${buyMethodKey}`)
      : ticketCount === 1
        ? t('pages.tickets.buy_one')
        : t('pages.tickets.buy_other', { count: ticketCount })
  const saleBlocked = isTicketSaleBlockedError(submitError)
  // «Ahorrás $X» compara contra Mercado Pago: con la pasarela cerrada no hay
  // contra qué ahorrar y el texto prometía una diferencia que nadie ve.
  const visiblePaymentPriceLabels = effectiveMercadoPagoEnabled
    ? paymentPriceLabels
    : Object.fromEntries(
        Object.entries(paymentPriceLabels).map(([method, labels]) => [
          method,
          { ...labels, savingsLabel: null },
        ]),
      )
  // Sin ningún medio confirmado por el servidor (la disponibilidad todavía no
  // llegó o falló y se está reintentando), la selección quedaba en Mercado
  // Pago y el botón dejaba enviar una compra que rebotaba con 409.
  const selectedPaymentOpen = {
    mercado_pago: effectiveMercadoPagoEnabled,
    transferencia: effectiveManualPaymentEnabled,
    manual_link: effectiveManualPaymentEnabled,
    cash_pitbull: effectiveCashEnabled,
    wise_transfer: effectiveWiseEnabled,
  }[paymentMethod]
  const paymentPending = !selectedPaymentOpen

  if (editorial) {
    const stepIndex = TICKET_CHECKOUT_STEPS.indexOf(step)
    const stepCopy = {
      tickets: [t('pages.tickets.flow.ticketsTitle'), t('pages.tickets.flow.ticketsLead')],
      buyer: [t('pages.tickets.flow.buyerTitle'), t('pages.tickets.flow.buyerStepLead')],
      payment: [t('pages.tickets.flow.paymentTitle'), t('pages.tickets.flow.paymentLead')],
    }[step]
    const actionLabel =
      step === 'tickets'
        ? t('pages.tickets.flow.continue')
        : step === 'buyer'
          ? t('pages.tickets.flow.continueToPayment')
          : saleBlocked
            ? t('pages.events.publicTicketsSalesClosed')
            : paymentPending
              ? t('pages.tickets.paymentChannelsLoading')
              : buyLabel
    const maxReached = attendees.length >= MAX_TICKETS

    const ticketsStep = (
      <>
        <TicketTypeOptions
          className="ticket-purchase__picker"
          locale={locale}
          maxReached={maxReached}
          onQuantityChange={changeTypeQuantity}
          quantities={quantities}
          t={t}
          ticketTypes={pricing.ticketTypes ?? []}
          priceFor={(type) =>
            displayTicketTypePrice(type, { mercadoPagoOpen: effectiveMercadoPagoEnabled })
          }
        />
        {maxReached ? (
          <p className="ticket-purchase__step-note">
            {t('pages.tickets.flow.maxReached', { max: MAX_TICKETS })}
          </p>
        ) : null}
        {errors.tickets ? (
          <SubmitErrorNotice message={errors.tickets} onShowHelp={onShowHelp} t={t} />
        ) : null}
      </>
    )

    const buyerStep = (
      <>
        <TicketBuyerFields editorial buyer={buyer} errors={errors} onChange={changeBuyer} t={t} />
        {account ? (
          <div className="ticket-purchase__account-note" aria-live="polite">
            {buyerEmailDiffers ? (
              <AtSign size={15} aria-hidden className="ticket-purchase__account-note-icon--warn" />
            ) : (
              <UserRound size={15} aria-hidden />
            )}
            <div>
              <p>
                {buyerEmailDiffers
                  ? t('pages.tickets.account.emailDiffers', {
                      typed: typedBuyerEmail,
                      account: accountEmail,
                    })
                  : t('pages.tickets.account.linkedAll')}
              </p>
              {buyerEmailDiffers ? (
                <button
                  type="button"
                  className="ticket-purchase__account-use"
                  onClick={() => changeBuyer('email', account.email)}
                >
                  {t('pages.tickets.account.useAccountEmail', { email: accountEmail })}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        <section className="ticket-purchase__attendees" aria-labelledby="ticket-attendees-title">
          <header className="ticket-purchase__attendees-head">
            <h3 id="ticket-attendees-title">{t('pages.tickets.flow.attendeesTitle')}</h3>
            <p>{t('pages.tickets.dniWhy')}</p>
          </header>
          {attendees.map((attendee, index) => (
            <TicketAttendeeCard
              key={index}
              addons={ticketAddons}
              attendee={attendee}
              buyerName={buyer.name}
              selfDni={account?.dni ?? ''}
              errors={errors}
              index={index}
              locale={locale}
              onAddonToggle={handleAddonToggle}
              onChange={changeAttendee}
              paymentMethod={paymentMethod}
              pricing={pricing}
              t={t}
            />
          ))}
        </section>
      </>
    )

    const paymentStep = (
      <div className="ticket-purchase__checkout ticket-purchase__checkout--editorial">
        <TicketPaymentOptions
          manualEnabled={effectiveManualPaymentEnabled}
          mercadoPagoEnabled={effectiveMercadoPagoEnabled}
          cashEnabled={effectiveCashEnabled}
          wiseEnabled={effectiveWiseEnabled}
          paymentMethod={paymentMethod}
          priceLabels={visiblePaymentPriceLabels}
          wiseLabel={wiseLabel}
          onChange={(value) => {
            setPaymentMethod(value)
            setSubmitError('')
          }}
          t={t}
        />
        {paymentNarrowedByType ? (
          <p className="ticket-purchase__payment-note ticket-purchase__payment-note--narrowed">
            {t('pages.tickets.paymentNarrowedByType')}
          </p>
        ) : null}
        {submitError ? (
          <SubmitErrorNotice
            eventTitle={event?.title}
            locale={locale}
            message={submitError}
            onShowHelp={onShowHelp}
            support={submitErrorSupport}
            t={t}
          />
        ) : null}
      </div>
    )

    return (
      <form
        ref={formRef}
        className="ticket-purchase ticket-purchase--editorial ticket-purchase--wizard"
        onSubmit={handleSubmit}
      >
        <div className="ticket-purchase__main">
          {closedOrder ? (
            <p className="ticket-purchase__closed-order" role="status">
              {t(
                closedOrder.status === 'rechazado'
                  ? 'pages.tickets.closedOrderRejected'
                  : 'pages.tickets.closedOrderCancelled',
                { reference: closedOrder.reference ?? '' },
              )}
            </p>
          ) : null}
          <TicketCheckoutSteps step={step} onStepChange={goToStep} t={t} />

          <header className="ticket-purchase__step-head">
            {stepIndex > 0 ? (
              <button
                type="button"
                className="ticket-purchase__back"
                onClick={() => goToStep(TICKET_CHECKOUT_STEPS[stepIndex - 1])}
              >
                <ArrowLeft size={15} aria-hidden />
                {t('pages.tickets.flow.back')}
              </button>
            ) : null}
            {/* El título queda fuera del cambio animado: siempre está montado,
                así el foco puede ir a él apenas cambia el paso. */}
            <h2 ref={stepHeadingRef} tabIndex={-1} className="ticket-purchase__step-title">
              {stepCopy[0]}
            </h2>
            <p className="ticket-purchase__step-lead">{stepCopy[1]}</p>
          </header>

          <MotionContentSwap
            swapKey={step}
            direction={stepDirection}
            className="ticket-purchase__step-body"
          >
            {step === 'tickets' ? ticketsStep : step === 'buyer' ? buyerStep : paymentStep}
          </MotionContentSwap>
        </div>

        <TicketOrderSummary
          actionDisabled={
            submitting ||
            (step === 'tickets' && attendees.length === 0) ||
            (step === 'payment' && (saleBlocked || paymentPending))
          }
          actionLabel={actionLabel}
          count={attendees.length}
          event={event}
          lines={orderLines}
          locale={locale}
          t={t}
          total={total}
        />
      </form>
    )
  }

  return (
    <form className="ticket-purchase" onSubmit={handleSubmit}>
      <FormSection
        title={t('pages.tickets.title')}
        description={t('pages.tickets.description', { event: event.title })}
      >
        {closedOrder ? (
          <p className="ticket-purchase__closed-order" role="status">
            {t(
              closedOrder.status === 'rechazado'
                ? 'pages.tickets.closedOrderRejected'
                : 'pages.tickets.closedOrderCancelled',
              { reference: closedOrder.reference ?? '' },
            )}
          </p>
        ) : null}
        <div className="ticket-purchase__quantity">
          <div className="ticket-purchase__quantity-main">
            <span>{t('pages.tickets.quantity')}</span>
            <div className="ticket-purchase__stepper">
              <button
                type="button"
                onClick={() => changeQuantity(quantity - 1)}
                disabled={quantity <= 1}
                aria-label={t('pages.tickets.subtract')}
              >
                <Minus size={14} aria-hidden />
              </button>
              <span>{quantity}</span>
              <button
                type="button"
                onClick={() => changeQuantity(quantity + 1)}
                disabled={quantity >= MAX_TICKETS}
                aria-label={t('pages.tickets.add')}
              >
                <Plus size={14} aria-hidden />
              </button>
            </div>
          </div>
          <span className="ticket-purchase__unit-price">{money(total, locale)}</span>
        </div>

        <div className="ticket-purchase__attendees">
          {attendees.map((attendee, index) => (
            <div key={index} className="ticket-purchase__attendee-row">
              <div className="ticket-purchase__attendee-row-head">
                <span className="ticket-purchase__attendee-label">
                  {t('pages.tickets.attendee', { index: index + 1 })}
                </span>
                <span className="ticket-purchase__attendee-price">
                  {money(priceForAttendee(attendee, pricing, ticketAddons, paymentMethod), locale)}
                </span>
              </div>
              <div className="form-grid form-grid--compact">
                <Field
                  label={t('pages.tickets.fullName')}
                  name={`attendee-${index}-fullName`}
                  value={attendee.fullName}
                  onChange={(e) => changeAttendee(index, 'fullName', e.target.value)}
                  error={errors[`attendee-${index}-fullName`]}
                  placeholder={t('pages.tickets.fullNamePlaceholder')}
                />
                <Field
                  label={t('pages.tickets.dni')}
                  name={`attendee-${index}-dni`}
                  value={attendee.dni}
                  onChange={(e) =>
                    changeAttendee(index, 'dni', e.target.value.replace(/\D/g, '').slice(0, 8))
                  }
                  error={errors[`attendee-${index}-dni`]}
                  placeholder={t('pages.tickets.dniPlaceholder')}
                  inputMode="numeric"
                />
                <Select
                  label={t('pages.tickets.ticketTypes.legend')}
                  name={`attendee-${index}-ticketTypeId`}
                  value={attendee.ticketTypeId}
                  onChange={(e) => changeAttendee(index, 'ticketTypeId', e.target.value)}
                  options={ticketTypeSelectOptions}
                />
              </div>
              <TicketAddonPicker
                addons={ticketAddons}
                attendee={attendee}
                locale={locale}
                onToggle={(addonId) => handleAddonToggle(index, addonId)}
                t={t}
                ticketTypes={pricing.ticketTypes}
              />
            </div>
          ))}
        </div>

        <TicketBuyerFields buyer={buyer} errors={errors} onChange={changeBuyer} t={t} />

        <div className="ticket-purchase__checkout">
          <div className="form-grid form-grid--compact">
            <Select
              label={t('pages.tickets.paymentMethod')}
              name="paymentMethod"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              options={manualPaymentOptions}
            />
            <div className="field field--readonly ticket-purchase__total">
              <span>{t('pages.tickets.total')}</span>
              <strong>{money(total, locale)}</strong>
            </div>
          </div>
          {submitError ? (
            <SubmitErrorNotice
              eventTitle={event?.title}
              locale={locale}
              message={submitError}
              onShowHelp={onShowHelp}
              support={submitErrorSupport}
              t={t}
            />
          ) : null}
          <Button
            type="submit"
            className="btn--small"
            disabled={submitting || saleBlocked || paymentPending}
          >
            {saleBlocked
              ? t('pages.events.publicTicketsSalesClosed')
              : paymentPending
                ? t('pages.tickets.paymentChannelsLoading')
                : buyLabel}
          </Button>
        </div>
      </FormSection>
    </form>
  )
}
