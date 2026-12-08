import '../../styles/components/buyer-tickets-wallet.css'
import BuyerTicketsWallet from './BuyerTicketsWallet.jsx'

export default function AccountTicketWallets({
  wallets = [],
  className = '',
  onChangeDay = null,
  events = [],
  highlight = '',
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
          heroImageUrl={events.find((item) => item.slug === wallet.event?.slug)?.heroImageUrl ?? null}
          highlight={highlight}
          onChangeDay={onChangeDay}
          orderStatus={wallet.order?.status}
          tickets={wallet.tickets}
        />
      ))}
    </div>
  )
}
