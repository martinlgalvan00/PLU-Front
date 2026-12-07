import '../../styles/components/buyer-tickets-wallet.css'
import BuyerTicketsWallet from './BuyerTicketsWallet.jsx'

export default function AccountTicketWallets({
  wallets = [],
  className = '',
  onChangeDay = null,
  events = [],
}) {
  if (!wallets.length) return null
  return (
    <div className={['account-ticket-list', className].filter(Boolean).join(' ')}>
      {wallets.map((wallet) => (
        <BuyerTicketsWallet
          key={wallet.key}
          event={wallet.event}
          heroImageUrl={events.find((item) => item.slug === wallet.event?.slug)?.heroImageUrl ?? null}
          onChangeDay={onChangeDay}
          orderStatus={wallet.order?.status}
          tickets={wallet.tickets}
        />
      ))}
    </div>
  )
}
