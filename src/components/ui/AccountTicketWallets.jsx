import '../../styles/components/buyer-tickets-wallet.css'
import BuyerTicketsWallet from './BuyerTicketsWallet.jsx'
import { ticketDoorCode } from '../../lib/ticketDoorCode.js'

export default function AccountTicketWallets({
  wallets = [],
  className = '',
  onChangeDay = null,
  events = [],
  highlight = '',
  // Buscador: `walletActions(key)` devuelve la ref de acciones de cada
  // billetera, y `onExportStateChange(key, state)` avisa si su PDF se arma.
  walletActions = null,
  onExportStateChange = null,
  // Referencia cuyo código ya muestra la compra en curso: no se repite.
  doorCodeShownFor = null,
}) {
  if (!wallets.length) return null
  return (
    // `data-searching`: con una búsqueda escrita, la billetera que vuelve a
    // aparecer entra con un fundido corto (las que ya estaban no se mueven).
    <div
      className={['account-ticket-list', className].filter(Boolean).join(' ')}
      data-searching={highlight ? '' : undefined}
    >
      {wallets.map((wallet) => (
        <BuyerTicketsWallet
          key={wallet.key}
          event={wallet.event}
          heroImageUrl={
            events.find((item) => item.slug === wallet.event?.slug)?.heroImageUrl ?? null
          }
          highlight={highlight}
          actionsRef={walletActions ? walletActions(wallet.key) : null}
          onChangeDay={onChangeDay}
          onExportStateChange={
            onExportStateChange ? (state) => onExportStateChange(wallet.key, state) : null
          }
          orderStatus={wallet.order?.status}
          // Varias compras sin pagar del mismo evento van juntas: sin saber
          // cuál es, no se muestra un código que podría ser el de otra.
          doorCode={
            wallet.references?.length === 1 &&
            !wallet.foreignTickets &&
            wallet.references[0] !== doorCodeShownFor
              ? ticketDoorCode(wallet.order)
              : null
          }
          tickets={wallet.tickets}
        />
      ))}
    </div>
  )
}
