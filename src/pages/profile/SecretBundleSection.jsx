import { useMemo, useState } from 'react'
import { ArrowRight, LoaderCircle } from 'lucide-react'
import { channelOpen } from '../../lib/paymentChannels.js'
import BundleTicket, { bundleChannels, bundlePrice } from '../../components/ui/BundleTicket.jsx'
import LoadingState from '../../components/ui/LoadingState.jsx'
import TransferReceipt from '../../components/checkout/TransferReceipt.jsx'
import ManualPaymentConfirmation from '../../components/checkout/ManualPaymentConfirmation.jsx'
import { FORM_OPTIONS } from '../../lib/constants.js'
import {
  carryDeclaredTotalOnModeChange,
  isValidDeclaredTotalKg,
} from '../../../shared/declaredMeetTotal.js'
import { suggestWeightClass, weightClassLabelsForSex } from '../../../shared/pluWeightClasses.js'
import { money } from '../../lib/format.js'
import { computeFinancingRemaining, formatFinancingCountdown } from '../../lib/financingCountdown.js'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import {
  clearPendingPromotionCode,
  savePendingPromotionCode,
} from '../../services/promotionCodeService.js'
import '../../styles/components/bundle-section.css'

function initialBundleTotals(athlete) {
  const carried = carryDeclaredTotalOnModeChange({
    competition: athlete?.bestTotalKg != null ? String(athlete.bestTotalKg) : '',
    training: athlete?.trainingBestTotalKg != null ? String(athlete.trainingBestTotalKg) : '',
    firstMeet: athlete?.isFirstMeet === true,
  })
  return {
    firstMeet: carried.firstMeet,
    competitionBestTotal: String(carried.competition ?? ''),
    trainingBestTotal: String(carried.training ?? ''),
  }
}

/**
 * SecretBundleSection — la ficha del código-paquete — PLU ARG
 *
 * Un código de combo se canjea y aterriza acá (20260926100000:
 * `action = 'open_bundle'`). La ficha es la única superficie del producto donde
 * el paquete se lee entero y se termina de pagar sin salir: antes se aplicaba
 * dentro del checkout del torneo, mezclado con el formulario competitivo y el
 * selector de medio de pago, y sus condiciones quedaban como notas al pie.
 *
 * El trámite está escalonado y cada paso muestra sólo lo suyo:
 *
 *   1. `ready`    — el paquete todavía no se compró: documento, datos para
 *                   competir (precargados del perfil) y con qué se paga.
 *   2. `manual`   — la orden existe y se cobra a mano: los datos de la
 *                   transferencia o la instrucción de efectivo, y las dos
 *                   maneras de cerrarla (pagué / voy a pagar dentro del plazo).
 *   3. `granted`  — habilitado con la deuda abierta: la cuenta regresiva manda.
 *   4. `settled`  — Finanzas acreditó: queda el registro.
 *
 * Mercado Pago no se cobra acá a propósito. El brick embebido vive en el
 * checkout del torneo con todo su ciclo (preferencia, reintentos, settle), y
 * traerlo a esta ficha sería mantener dos veces la parte más delicada del
 * sistema. Cuando el código lo habilita, la pasarela se ofrece como lo que es:
 * un desvío a esa pantalla, con el paquete ya aplicado.
 */
export default function SecretBundleSection({
  athlete,
  offers = [],
  pending = false,
  onStartOfferPayment,
  onNavigate,
  onSelectEvent,
  checkoutAvailability = {},
}) {
  const { locale, t } = useI18n()
  // El paquete cobra afiliación e inscripción: la pasarela tiene que estar
  // abierta en los dos conceptos para ofrecerla.
  const mercadoPagoOpen =
    channelOpen(checkoutAvailability, 'membership', 'mercado_pago') &&
    channelOpen(checkoutAvailability, 'registration', 'mercado_pago')
  // Una sola oferta por vez: son acuerdos privados y tener dos abiertas es un
  // caso que el producto no admite hoy. Si llegaran varias, manda la más
  // reciente — `athlete_list_offer_unlocks` ya las ordena por canje.
  const offer = offers[0] ?? null

  const channels = useMemo(
    () => (offer ? bundleChannels(offer, { mercadoPagoOpen }) : []),
    [offer, mercadoPagoOpen],
  )
  const manualChannels = useMemo(
    () => channels.filter((channel) => channel !== 'mercado_pago'),
    [channels],
  )

  const [division, setDivision] = useState(athlete?.division ?? '')
  const [category, setCategory] = useState(athlete?.category ?? '')
  const [weight, setWeight] = useState(
    athlete?.estimatedWeight ? String(athlete.estimatedWeight) : '',
  )
  const [declaredWeightClass, setDeclaredWeightClass] = useState(
    athlete?.declaredWeightClass ?? '',
  )
  const [firstMeet, setFirstMeet] = useState(() => initialBundleTotals(athlete).firstMeet)
  const [competitionBestTotal, setCompetitionBestTotal] = useState(
    () => initialBundleTotals(athlete).competitionBestTotal,
  )
  const [trainingBestTotal, setTrainingBestTotal] = useState(
    () => initialBundleTotals(athlete).trainingBestTotal,
  )
  const weightClassOptions = weightClassLabelsForSex(athlete?.sex)
  // El canal se guarda, pero el que manda es el que el paquete habilita hoy: la
  // ficha puede haber montado antes de que volviera la lectura de códigos —sin
  // canales todavía— y un estado inicializado en ese hueco dejaba el botón
  // deshabilitado para siempre. Vale igual cuando la relectura cambia los
  // canales: nunca queda seleccionado uno que la RPC va a rechazar.
  const [selectedMethod, setSelectedMethod] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  // La ficha se abre por el destino de un canje, y ese canje creó el desbloqueo
  // del lado del servidor: puede llegar acá antes que la lectura. Se dice, en la
  // misma cabecera con la que va a aparecer el paquete, en vez de dejar el panel
  // en blanco — el `LoadingState` entra a los 140ms, así que una lectura normal
  // no alcanza a mostrarlo.
  if (!offer) {
    if (!pending) return null
    return (
      <section className="account-section bundle-section" id="account-offer">
        <BundleHeading t={t} />
        <LoadingState label={t('account.bundle.searching')} />
      </section>
    )
  }

  const method = channels.includes(selectedMethod)
    ? selectedMethod
    : (manualChannels[0] ?? channels[0] ?? '')

  const purchase = offer.purchase ?? null
  const state = bundleState(purchase)
  // Con una compra hecha manda el canal de ESA orden, no el que el selector
  // tenga elegido: la ficha tiene que cotizar lo que se está cobrando. Antes
  // caía a 'manual' apenas existía una compra, así que una orden de Mercado
  // Pago se leía con el precio del canal manual.
  const channel = (purchase ? purchase.method === 'mercado_pago' : method === 'mercado_pago')
    ? 'gateway'
    : 'manual'
  const price = bundlePrice(offer, channel)

  const remaining = purchase?.financedPaymentDueAt
    ? computeFinancingRemaining(purchase.financedPaymentDueAt)
    : null
  const countdown = remaining ? formatFinancingCountdown(remaining, t) : ''

  const statusWord = {
    ready: t('account.bundle.status.ready'),
    // Reservado igual que el manual: lo que cambia no es el estado del paquete
    // sino dónde se termina de pagar.
    gateway: t('account.bundle.status.reserved'),
    manual: t('account.bundle.status.reserved'),
    granted: t('account.bundle.status.granted'),
    settled: t('account.bundle.status.settled'),
    refunded: t('account.bundle.status.refunded'),
  }[state]

  /**
   * Al checkout del torneo, que es donde vive el brick de la pasarela.
   *
   * El código viaja como pendiente con destino 'competition': es lo que ese
   * checkout lee al montar para auto-aplicarlo y destrabar el combo — sin esto
   * el atleta aterriza en una inscripción suelta a precio de lista, con el
   * paquete invisible (el checkout no consulta unlocks a propósito).
   *
   * Lo usan los dos momentos en que la pasarela es el camino: elegirla desde el
   * formulario, y volver a una orden de Mercado Pago que quedó sin pagar.
   */
  function competitionHandoff() {
    return {
      division,
      category,
      declaredWeightClass,
      estimatedWeight: weight,
      firstMeet,
      competitionBestTotalKg: firstMeet ? '' : competitionBestTotal,
      trainingBestTotalKg: firstMeet ? trainingBestTotal : '',
    }
  }

  function goToGateway(competition) {
    savePendingPromotionCode(offer.code, {
      surface: 'bundle-gateway',
      destination: { view: 'competition', eventSlug: offer.event?.slug },
      resolved: true,
      ...(competition ? { competition } : {}),
    })
    if (offer.event?.slug) onSelectEvent?.({ slug: offer.event.slug })
    onNavigate?.('competition', { eventSlug: offer.event?.slug })
  }

  async function submit(submitEvent) {
    submitEvent.preventDefault()
    if (submitting || !onStartOfferPayment) return
    const declaredTotal = firstMeet ? trainingBestTotal : competitionBestTotal
    if (
      !division ||
      !category ||
      !declaredWeightClass ||
      !weight ||
      !isValidDeclaredTotalKg(declaredTotal)
    ) {
      setError(t('account.bundle.form.incomplete'))
      return
    }
    // La pasarela se cobra donde vive su brick, no acá: montar un segundo ciclo
    // de pago sería mantener dos veces la parte más delicada del sistema.
    if (method === 'mercado_pago') {
      goToGateway(competitionHandoff())
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const result = await onStartOfferPayment({
        offer,
        event: offer.event,
        paymentMethod: apiPaymentMethod(method),
        division,
        category,
        declaredWeightClass,
        bodyweightKg: Number(String(weight).replace(',', '.')),
        firstMeet,
        competitionBestTotalKg: competitionBestTotal,
        trainingBestTotalKg: trainingBestTotal,
      })
      if (result?.error) {
        setError(result.error)
        return
      }
      // El código dejó de estar pendiente: la compra ya lo consumió.
      clearPendingPromotionCode()
    } catch (submitError) {
      setError(submitError?.message ?? t('common.errorMessage'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="account-section bundle-section" id="account-offer">
      <BundleHeading t={t} />
      <p className="account-section__lead">{t(`account.bundle.lead.${state}`)}</p>

      <BundleTicket
        offer={offer}
        mercadoPagoOpen={mercadoPagoOpen}
        status={statusWord}
        channel={channel}
        footer={
          state === 'granted' && countdown
            ? t('account.bundle.dueIn', { countdown })
            : null
        }
      />

      {/* `noValidate`: la validación nativa cortaba el submit antes que la
          propia, y el mensaje del formulario —en el idioma del resto de la
          app— no llegaba nunca. Los campos conservan `required` para las
          tecnologías de asistencia. */}
      {state === 'ready' ? (
        <form className="bundle-section__form" onSubmit={submit} noValidate>
          <fieldset className="bundle-section__fieldset">
            <legend>{t('account.bundle.form.competitionLegend')}</legend>
            <p className="bundle-section__hint">{t('account.bundle.form.competitionHint')}</p>
            <div className="bundle-section__grid">
              <label>
                <span>{t('account.bundle.form.division')}</span>
                <select value={division} onChange={(event) => setDivision(event.target.value)} required>
                  <option value="">{t('account.bundle.form.choose')}</option>
                  {FORM_OPTIONS.division.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t('account.bundle.form.category')}</span>
                <select value={category} onChange={(event) => setCategory(event.target.value)} required>
                  <option value="">{t('account.bundle.form.choose')}</option>
                  {FORM_OPTIONS.category.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t('account.bundle.form.weightClass')}</span>
                <select
                  value={declaredWeightClass}
                  onChange={(event) => setDeclaredWeightClass(event.target.value)}
                  required
                >
                  <option value="">{t('account.bundle.form.choose')}</option>
                  {weightClassOptions.map((item) => (
                    <option key={item} value={item}>
                      {item} kg
                    </option>
                  ))}
                </select>
                {suggestWeightClass(athlete?.sex, weight) &&
                suggestWeightClass(athlete?.sex, weight) !== declaredWeightClass ? (
                  <p className="bundle-section__hint">
                    {t('account.bundle.form.weightClassSuggestion', {
                      className: suggestWeightClass(athlete?.sex, weight),
                    })}
                  </p>
                ) : null}
              </label>
              <label>
                <span>{t('account.bundle.form.weight')}</span>
                <input
                  type="number"
                  min="30"
                  max="250"
                  step="0.1"
                  inputMode="decimal"
                  value={weight}
                  onChange={(event) => setWeight(event.target.value)}
                  required
                />
              </label>
              <label className="bundle-section__check">
                <input
                  type="checkbox"
                  checked={firstMeet}
                  onChange={(event) => {
                    const carried = carryDeclaredTotalOnModeChange({
                      competition: competitionBestTotal,
                      training: trainingBestTotal,
                      firstMeet: event.target.checked,
                    })
                    setFirstMeet(carried.firstMeet)
                    setCompetitionBestTotal(String(carried.competition ?? ''))
                    setTrainingBestTotal(String(carried.training ?? ''))
                  }}
                />
                <span>{t('account.bundle.form.firstMeet')}</span>
              </label>
              <p className="bundle-section__hint">{t('account.bundle.form.firstMeetNote')}</p>
              <label>
                <span>
                  {firstMeet
                    ? t('account.bundle.form.trainingBestTotal')
                    : t('account.bundle.form.competitionBestTotal')}
                </span>
                <input
                  inputMode="decimal"
                  aria-required="true"
                  value={firstMeet ? trainingBestTotal : competitionBestTotal}
                  onChange={(event) =>
                    firstMeet
                      ? setTrainingBestTotal(event.target.value)
                      : setCompetitionBestTotal(event.target.value)
                  }
                />
              </label>
            </div>
          </fieldset>

          <fieldset className="bundle-section__fieldset">
            <legend>{t('account.bundle.form.paymentLegend')}</legend>
            {/* La condición del financiamiento vale para los dos canales, así
                que vive en el bloque: repetida en cada fila era la misma frase
                dos veces, una debajo de la otra. */}
            {offer.financed ? (
              <p className="bundle-section__hint">{t('account.bundle.form.financedHint')}</p>
            ) : null}
            <div className="bundle-section__methods" role="radiogroup">
              {channels.map((item) => (
                <label key={item} className="bundle-section__method">
                  <input
                    type="radio"
                    name="bundle-payment-method"
                    value={item}
                    checked={method === item}
                    onChange={() => setSelectedMethod(item)}
                  />
                  <span>
                    <strong>{channelName(item, t)}</strong>
                    <small>{t(CHANNEL_NOTES[item] ?? 'account.bundle.form.transferNote')}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {error ? (
            <p className="bundle-section__error" role="alert">
              {error}
            </p>
          ) : null}

          <button type="submit" className="bundle-section__action" disabled={submitting || !method}>
            {submitting ? (
              <LoaderCircle className="bundle-section__spinner" size={18} aria-hidden />
            ) : null}
            {method === 'mercado_pago'
              ? t('account.bundle.form.goToGateway')
              : t('account.bundle.form.submit', {
                  amount: money(price, locale, offer.event?.currency ?? 'ARS'),
                })}
            <ArrowRight size={16} aria-hidden />
          </button>
        </form>
      ) : null}

      {/* La orden existe y se cobra con la pasarela: acá no hay nada que
          declarar —Mercado Pago acredita solo— y el brick vive en el checkout
          del torneo. Sin este paso la ficha caía en el panel manual y le
          ofrecía "Ya entregué el efectivo" a una orden que la RPC rechaza con
          PLU10, sin ninguna salida hacia la pasarela. */}
      {state === 'gateway' ? (
        <div className="bundle-section__settle">
          <p className="bundle-section__hint">{t('account.bundle.gatewayNote')}</p>
          <button type="button" className="bundle-section__action" onClick={() => goToGateway()}>
            {t('account.bundle.resumeGateway')}
            <ArrowRight size={16} aria-hidden />
          </button>
        </div>
      ) : null}

      {state === 'manual' || state === 'granted' ? (
        <div className="bundle-section__settle">
          {purchase?.manualPaymentChannel === 'bank_transfer' ? (
            <TransferReceipt
              orderId={purchase.orderId}
              channel="bank_transfer"
              purpose="competition"
              warningId="bundle-transfer-verify"
              financingAllowed={purchase.financingAllowed === true}
              manualPaymentDeclaredAt={purchase.manualPaymentDeclaredAt}
              financedEntitlementsAt={purchase.financedEntitlementsAt}
              financedPaymentDueAt={purchase.financedPaymentDueAt}
            />
          ) : (
            <ManualPaymentConfirmation
              channel="cash_pitbull"
              orderId={purchase?.orderId}
              financingAllowed={purchase?.financingAllowed === true}
              manualPaymentDeclaredAt={purchase?.manualPaymentDeclaredAt}
              financedEntitlementsAt={purchase?.financedEntitlementsAt}
              financedPaymentDueAt={purchase?.financedPaymentDueAt}
              onNavigate={onNavigate}
              profileTab="account-offer"
            />
          )}
        </div>
      ) : null}

      {state === 'settled' ? (
        <p className="bundle-section__settled" role="status">
          {t('account.bundle.settled')}
        </p>
      ) : null}

      {state === 'refunded' ? (
        <p className="bundle-section__settled" role="status">
          {t('account.bundle.refunded')}
        </p>
      ) : null}
    </section>
  )
}

/**
 * La cabecera de la ficha. Es la misma mientras se busca el paquete y una vez
 * que está: quien entra desde un canje ve abrirse la ficha que pidió, y el
 * contenido aparece debajo sin mover el título de lugar.
 */
function BundleHeading({ t }) {
  return (
    <header className="account-section__heading">
      <span className="account-section__heading-copy">
        <span className="account-section__eyebrow">{t('account.bundle.eyebrow')}</span>
        <h2>{t('account.bundle.title')}</h2>
      </span>
    </header>
  )
}

/**
 * En qué paso del trámite está el paquete, leído de la compra y no de un estado
 * local: quien vuelve a la ficha después de cerrar el navegador tiene que
 * encontrar exactamente lo mismo.
 *
 * Una orden cerrada (rechazada, cancelada o vencida) devuelve al principio: el
 * canje se libera con la orden (20260906100000), así que el código vuelve a
 * estar disponible y la ficha tiene que volver a ofrecerlo.
 */
/**
 * El canal como lo guarda el código no es el método que acepta la API.
 * `discount_codes.manual_channels` habla de canales ('bank_transfer'), y el
 * checkout habla de métodos ('manual_link'); `manualPaymentChannel` en
 * checkoutPricePolicy.js hace la traducción del otro lado. Sin esto la orden se
 * creaba con un método que el schema rechaza.
 */
/**
 * Qué dice cada canal de sí mismo. Distinto por canal a propósito: lo que
 * comparten —que el pago se puede diferir— vale para los dos y por eso se dice
 * una sola vez, arriba del grupo.
 */
const CHANNEL_NOTES = {
  mercado_pago: 'account.bundle.form.gatewayNote',
  bank_transfer: 'account.bundle.form.transferNote',
  cash_pitbull: 'account.bundle.form.cashNote',
}

/**
 * El nombre del canal cuando encabeza una opción.
 *
 * Las etiquetas de `secretOfferRedeemer.payment.channel` están en minúscula
 * porque se insertan dentro de una oración ("Sólo con transferencia · efectivo").
 * Acá titulan una fila seleccionable. Se capitaliza en vez de duplicar la
 * traducción de cada canal: dos juegos de nombres para lo mismo se desincronizan.
 */
function channelName(channel, t) {
  const label = t(`secretOfferRedeemer.payment.channel.${channel}`)
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export function apiPaymentMethod(channel) {
  return channel === 'bank_transfer' ? 'manual_link' : channel
}

export function bundleState(purchase) {
  if (!purchase) return 'ready'
  if (purchase.status === 'aprobado') return 'settled'
  // Un reembolso NO libera el canje: la plata se movió y la redención queda
  // como registro contable (20260906100000), así que volver a ofrecer el
  // formulario era prometer una compra que la RPC rechaza con "ya usaste ese
  // código". La ficha queda como constancia, igual que una acreditada.
  if (purchase.status === 'reembolsado') return 'refunded'
  // Cancelada o rechazada sí vuelven al principio: el canje se libera con la
  // orden (20260906100000) y el código queda disponible de nuevo.
  if (['cancelado', 'rechazado'].includes(purchase.status)) return 'ready'
  if (purchase.financedEntitlementsAt && !purchase.financedEntitlementsRevokedAt) return 'granted'
  // Lo que queda abierto se termina de pagar, pero no en el mismo lugar. La
  // pasarela acredita sola y su brick vive en el checkout del torneo: no hay
  // comprobante que subir ni pago que declarar, y tratarla como manual dejaba
  // la ficha ofreciendo "Ya entregué el efectivo" sobre una orden que
  // `athlete_confirm_manual_payment` rechaza con PLU10.
  if (purchase.method === 'mercado_pago') return 'gateway'
  return 'manual'
}
