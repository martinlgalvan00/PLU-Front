import { useCallback, useEffect, useState } from 'react'
import { changeTicketDay, mapApiTicket, listMyTickets } from '../services/ticketApi.js'
import { isDemoSession } from '../services/demoAthleteSeed.js'
import {
  closedTicketPurchases,
  isCancelledTicket,
  isClosedTicketOrder,
} from '../lib/cancelledPurchases.js'

function purchaseEvent(order) {
  return {
    slug: order?.eventSlug ?? null,
    title: order?.eventTitle ?? null,
    date: order?.eventStartsAt ?? null,
    venue: order?.eventVenue ?? null,
  }
}

/**
 * Una billetera por evento y estado de pago, no por compra. Quien compró dos
 * veces para el mismo evento (o compró y además figura como asistente de otra
 * compra) ve un solo bloque con todas sus entradas y un solo pase abierto, en
 * vez de un bloque entero por cada orden.
 *
 * El estado de pago separa los bloques porque decide si hay QR: una compra
 * pendiente no se mezcla con una acreditada. Las entradas mantienen el orden en
 * que llegan (compras más nuevas primero) y la billetera suma las referencias
 * de todas las compras que junta.
 *
 * Lo cerrado no se muestra: una compra cancelada, reembolsada o con el pago
 * rechazado no arma billetera, y una entrada anulada sale de la suya (ver
 * src/lib/cancelledPurchases.js; el aviso de una línea va aparte).
 */
export function walletsFromMine(mine) {
  const wallets = new Map()
  function add(order, apiTickets, fallbackKey) {
    if (isClosedTicketOrder(order)) return
    const liveTickets = apiTickets.filter((ticket) => !isCancelledTicket(ticket))
    if (!liveTickets.length) return
    const event = purchaseEvent(order)
    const status = order?.status ?? 'sin-estado'
    const key = `event-${event.slug ?? order?.reference ?? fallbackKey}-${status}`
    const wallet = wallets.get(key) ?? {
      key,
      order,
      references: [],
      event,
      tickets: [],
    }
    if (order?.reference && !wallet.references.includes(order.reference)) {
      wallet.references.push(order.reference)
    }
    for (const apiTicket of liveTickets) wallet.tickets.push(mapApiTicket(apiTicket, event))
    wallets.set(key, wallet)
  }

  ;(mine?.orders ?? []).forEach((item, index) => add(item.order, item.tickets ?? [], `buyer-${index}`))
  for (const item of mine?.attendeeTickets ?? []) {
    add(item.order, [item.ticket], item.ticket?.id)
  }
  return [...wallets.values()]
}

export function useAccountTickets(session) {
  const enabled = Boolean(session) && !isDemoSession(session)
  const [state, setState] = useState({
    status: enabled ? 'loading' : 'idle',
    wallets: [],
    closed: [],
  })
  // Volver a leer después de generar una entrada desde esta misma pantalla.
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((value) => value + 1), [])

  useEffect(() => {
    if (!enabled) {
      setState({ status: 'idle', wallets: [], closed: [] })
      return undefined
    }
    let cancelled = false
    // Una recarga (version > 0) deja la lista que ya se ve hasta que llegue la
    // nueva: vaciarla hacía parpadear "Mis tickets" y perder el scroll.
    setState((current) =>
      version > 0 && current.status === 'ready'
        ? current
        : { status: 'loading', wallets: [], closed: [] },
    )
    listMyTickets()
      .then((mine) => {
        if (!cancelled) {
          setState({
            status: 'ready',
            wallets: walletsFromMine(mine),
            closed: closedTicketPurchases(mine),
          })
        }
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error', wallets: [], closed: [] })
      })
    return () => {
      cancelled = true
    }
  }, [enabled, session?.role, session?.athleteId, session?.email, version])

  // Cambiar el día de una entrada y volver a leer la lista: la jornada que se
  // ve (y el plazo) vienen del servidor, no se reconstruyen acá.
  const changeDay = useCallback(
    async (ticket, eventDayId) => {
      await changeTicketDay(ticket.id, eventDayId)
      reload()
    },
    [reload],
  )

  return { ...state, reload, changeDay }
}
