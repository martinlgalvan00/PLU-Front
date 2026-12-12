import { useState } from 'react'
import { TicketPaymentOptions } from './TicketPurchaseSection.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/**
 * Paso «Cómo pagás» de la compra de entradas, solo: los medios de pago con
 * el mismo envoltorio que el asistente, para auditar la selección sin
 * recorrer los pasos anteriores.
 */
function PaymentStep({ initialMethod, note = true, ...props }) {
  const { t } = useI18n()
  const [paymentMethod, setPaymentMethod] = useState(initialMethod)
  return (
    <form
      className="ticket-purchase ticket-purchase--editorial ticket-purchase--wizard"
      style={{ maxWidth: 1152, width: '100%' }}
      onSubmit={(event) => event.preventDefault()}
    >
      <div className="ticket-purchase__checkout ticket-purchase__checkout--editorial">
        <TicketPaymentOptions
          {...props}
          paymentMethod={paymentMethod}
          onChange={setPaymentMethod}
          t={t}
        />
        {note && paymentMethod === 'transferencia' ? (
          <p className="ticket-purchase__payment-note ticket-purchase__payment-note--transfer">
            {t('pages.tickets.transferCheckoutNote')}
          </p>
        ) : null}
      </div>
    </form>
  )
}

export default {
  title: 'UI/TicketPaymentOptions',
  component: TicketPaymentOptions,
  render: (args) => <PaymentStep {...args} />,
  args: {
    initialMethod: 'transferencia',
    manualEnabled: true,
    mercadoPagoEnabled: false,
    cashEnabled: true,
    wiseEnabled: false,
    priceLabels: {
      transferencia: { priceLabel: '$ 55.000', savingsLabel: null },
      cash_pitbull: { priceLabel: '$ 55.000', savingsLabel: null },
    },
  },
}

/** Lo que hay hoy en el Pitbull: transferencia y efectivo al mismo precio. */
export const TransferenciaYEfectivo = {}

export const EfectivoElegido = { args: { initialMethod: 'cash_pitbull' } }

/** Con Mercado Pago abierto: precios distintos y el ahorro del canal manual. */
export const ConMercadoPago = {
  args: {
    initialMethod: 'mercado_pago',
    mercadoPagoEnabled: true,
    priceLabels: {
      mercado_pago: { priceLabel: '$ 61.000', savingsLabel: null },
      transferencia: { priceLabel: '$ 55.000', savingsLabel: 'Ahorrás $ 6.000' },
      cash_pitbull: { priceLabel: '$ 55.000', savingsLabel: 'Ahorrás $ 6.000' },
    },
  },
}
