import { useState } from 'react'
import { TicketPaymentOptions } from './TicketPurchaseSection.jsx'
import { useI18n } from '../../i18n/I18nProvider.jsx'

/**
 * Paso «Cómo pagás» del checkout de entradas, solo la lista de medios. Va
 * dentro de las mismas clases que el wizard real (`ticket-purchase--editorial`)
 * para que el CSS sea el de la página.
 */
function PaymentStep({ initial, ...props }) {
  const { t } = useI18n()
  const [paymentMethod, setPaymentMethod] = useState(initial)
  return (
    <form
      className="ticket-purchase ticket-purchase--editorial ticket-purchase--wizard"
      onSubmit={(event) => event.preventDefault()}
      style={{ display: 'block', width: 'min(760px, 100%)' }}
    >
      <div className="ticket-purchase__main">
        <div className="ticket-purchase__checkout ticket-purchase__checkout--editorial">
          <TicketPaymentOptions
            paymentMethod={paymentMethod}
            onChange={setPaymentMethod}
            t={t}
            {...props}
          />
        </div>
      </div>
    </form>
  )
}

export default {
  title: 'UI/TicketPaymentOptions',
  component: PaymentStep,
  parameters: { layout: 'padded' },
}

/** Pitbull 11/12: Mercado Pago apagado, transferencia y efectivo al mismo precio. */
export const SinMercadoPago = {
  args: {
    initial: 'transferencia',
    manualEnabled: true,
    mercadoPagoEnabled: false,
    cashEnabled: true,
    wiseEnabled: false,
    priceLabels: {
      transferencia: { priceLabel: '$ 35.000', savingsLabel: null },
      cash_pitbull: { priceLabel: '$ 35.000', savingsLabel: null },
    },
  },
}

/** Con Mercado Pago abierto los precios difieren: ahí sí se comparan. */
export const ConMercadoPago = {
  args: {
    initial: 'mercado_pago',
    manualEnabled: true,
    mercadoPagoEnabled: true,
    cashEnabled: true,
    wiseEnabled: false,
    priceLabels: {
      mercado_pago: { priceLabel: '$ 37.000' },
      transferencia: { priceLabel: '$ 35.000', savingsLabel: 'Ahorrás $ 2.000' },
      cash_pitbull: { priceLabel: '$ 35.000', savingsLabel: 'Ahorrás $ 2.000' },
    },
  },
}
