import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react'
import { useI18n } from '../../i18n/I18nProvider.jsx'
import AccountTicketWallets from './AccountTicketWallets.jsx'
import TicketSearchBar from './TicketSearchBar.jsx'
import TicketSearchResults from './TicketSearchResults.jsx'
import { searchWallets } from '../../lib/ticketSearch.js'

// Con pocas entradas se ven todas de un vistazo: el buscador aparece desde acá.
export const SEARCH_FROM_TICKETS = 3

/**
 * Las billeteras de "Mis entradas" con su buscador: por nombre, DNI, código o
 * evento. Filtra en el lugar (no abre otra pantalla), resalta lo encontrado en
 * la lista para repartir y deja bajar las encontradas de cada evento en un
 * solo PDF desde esa lista.
 */
export default function SearchableTicketWallets({
  wallets = [],
  events = [],
  onChangeDay = null,
  className = '',
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  // El campo responde a cada tecla; el filtrado de las billeteras (que
  // vuelve a pintar pases y QR) puede quedar un cuadro atrás.
  const deferredQuery = useDeferredValue(query)
  const search = useMemo(() => searchWallets(wallets, deferredQuery), [wallets, deferredQuery])
  const showSearch = search.total >= SEARCH_FROM_TICKETS
  const activeQuery = showSearch ? deferredQuery.trim() : ''
  // Una ref de acciones estable por billetera (misma clave, mismo objeto).
  const actionRefs = useRef(new Map())
  const walletActions = useCallback((key) => {
    if (!actionRefs.current.has(key)) actionRefs.current.set(key, { current: null })
    return actionRefs.current.get(key)
  }, [])
  const [exportState, setExportState] = useState({})
  const handleExportState = useCallback(
    (key, state) => setExportState((current) => ({ ...current, [key]: state })),
    [],
  )

  return (
    <>
      {showSearch ? (
        <TicketSearchBar
          value={query}
          onChange={setQuery}
          matched={search.matched}
          total={search.total}
          events={search.events}
        />
      ) : null}
      {activeQuery && search.matched === 0 ? (
        <div className="ticket-search-empty">
          <p className="ticket-search-empty__title">{t('account.tickets.search.emptyTitle')}</p>
          <p className="ticket-search-empty__lead">{t('account.tickets.search.emptyLead')}</p>
          <button
            type="button"
            className="ticket-search-empty__action"
            onClick={() => setQuery('')}
          >
            {t('account.tickets.search.showAll')}
          </button>
        </div>
      ) : null}
      {activeQuery && search.matched > 0 ? (
        <TicketSearchResults
          wallets={search.wallets}
          query={activeQuery}
          exportState={exportState}
          onDownload={(key, ids) => walletActions(key).current?.downloadPdf(ids)}
          onShow={(key, id) => walletActions(key).current?.show(id)}
        />
      ) : null}
      <AccountTicketWallets
        className={className}
        wallets={activeQuery ? search.wallets : wallets}
        events={events}
        highlight={activeQuery}
        onChangeDay={onChangeDay}
        walletActions={walletActions}
        onExportStateChange={handleExportState}
      />
    </>
  )
}
