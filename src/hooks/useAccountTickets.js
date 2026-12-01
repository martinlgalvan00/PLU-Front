import { useCallback, useEffect, useState } from 'react'
import { changeTicketDay, mapApiTicket, listMyTickets } from '../services/ticketApi.js'
import { isDemoSession } from '../services/demoAthleteSeed.js'

function purchaseEvent(order) {
  return {
    slug: order?.eventSlug ?? null,
    title: order?.eventTitle ?? null,
    date: order?.eventStartsAt ?? null,
    venue: order?.eventVenue ?? null,
  }
}

export function walletsFromMine(mine) {
  const buyer = (mine?.orders ?? []).map((item, index) => ({
    key: `buyer-${item.order?.reference ?? index}`,
    order: item.order,
    event: purchaseEvent(item.order),
    tickets: (item.tickets ?? []).map((ticket) => mapApiTicket(ticket, purchaseEvent(item.order))),
  }))
  const groups = new Map()
  for (const item of mine?.attendeeTickets ?? []) {
    const ref = item.order?.reference ?? item.ticket?.id
    const key = `attendee-${ref}`
    const group = groups.get(key) ?? {
      key,
      order: item.order,
      event: purchaseEvent(item.order),
      tickets: [],
    }
    group.tickets.push(mapApiTicket(item.ticket, purchaseEvent(item.order)))
    groups.set(key, group)
  }
  return [...buyer, ...groups.values()]
}

export function useAccountTickets(session) {
  const enabled = Boolean(session) && !isDemoSession(session)
  const [state, setState] = useState({ status: enabled ? 'loading' : 'idle', wallets: [] })
  // Volver a leer después de generar una entrada desde esta misma pantalla.
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((value) => value + 1), [])

  useEffect(() => {
    if (!enabled) {
      setState({ status: 'idle', wallets: [] })
      return undefined
    }
    let cancelled = false
    // Una recarga (version > 0) deja la lista que ya se ve hasta que llegue la
    // nueva: vaciarla hacía parpadear "Mis tickets" y perder el scroll.
    setState((current) =>
      version > 0 && current.status === 'ready' ? current : { status: 'loading', wallets: [] },
    )
    listMyTickets()
      .then((mine) => {
        if (!cancelled) setState({ status: 'ready', wallets: walletsFromMine(mine) })
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error', wallets: [] })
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
