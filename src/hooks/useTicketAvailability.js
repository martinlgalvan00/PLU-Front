import { useEffect, useMemo, useState } from 'react'
import { ticketAvailabilityStore } from '../services/eventLiveStore.js'
import { summarizeAvailability } from '../lib/ticketAvailability.js'
import { resolvePublicTicketOffer } from '../lib/ticketSalesState.js'

/**
 * `null` mientras no hay dato (evento sin slug, fetch en curso, o el
 * evento no tiene reglas de cupo cargadas) — la UI que consume esto debe
 * tratar `null` como "no mostrar nada", nunca como "agotado".
 *
 * El dato viene de `ticketAvailabilityStore`: la lista de Shop, su drawer y
 * la página de entradas piden el mismo slug y comparten un solo request, y
 * una compra invalida la clave para que el remaining no quede viejo.
 */
const selectRemaining = (data) => summarizeAvailability(data?.availability)

export function useTicketAvailability(eventSlug) {
  return useAvailabilitySlice(eventSlug, selectRemaining, null)
}

/**
 * Interruptores de compra de entradas del panel (venta y canal manual). Comparte
 * el request con `useTicketAvailability` a través del mismo store, así que la
 * pantalla no pide dos veces lo mismo.
 *
 * Hasta que llega la disponibilidad no se ofrece Mercado Pago: si los chunks
 * fallan, el default anterior lo dejaba como único medio. Transferencia y
 * efectivo aparecen cuando el servidor los confirma.
 */
const CHECKOUT_PENDING = {
  ticketEnabled: true,
  ticketManualEnabled: false,
  channels: { mercado_pago: false, bank_transfer: false, cash_pitbull: false, wise_transfer: false },
  bankTransfer: { alias: '', cbu: '', holder: '' },
  cashPayment: null,
}
const selectCheckout = (data) => data?.checkout ?? CHECKOUT_PENDING

export function useTicketCheckoutAvailability(eventSlug) {
  return useAvailabilitySlice(eventSlug, selectCheckout, CHECKOUT_PENDING)
}

/**
 * La misma oferta en calendario, compra, tienda y landing. El vivo viaja en
 * el request de disponibilidad; mientras no llegó, decide el evento que ya
 * tiene la pantalla.
 */
export function usePublicTicketOffer(event, { catalogSettled = true, checkoutOpen = true, enabled = true } = {}) {
  const live = useTicketCheckoutAvailability(enabled ? (event?.slug ?? null) : null)
  return useMemo(
    () =>
      resolvePublicTicketOffer({
        event,
        live,
        catalogSettled,
        checkoutOpen,
      }),
    [event, live, catalogSettled, checkoutOpen],
  )
}

function readAvailability(eventSlug, select, fallback) {
  if (!eventSlug) return fallback
  return select(ticketAvailabilityStore.read(eventSlug)?.data)
}

function useAvailabilitySlice(eventSlug, select, fallback) {
  const [trackedSlug, setTrackedSlug] = useState(eventSlug)
  const [value, setValue] = useState(() => readAvailability(eventSlug, select, fallback))

  // El efecto corre después de pintar. Si el slug cambió, el checkout del
  // evento anterior no puede decidir esta oferta ni un frame.
  if (trackedSlug !== eventSlug) {
    setTrackedSlug(eventSlug)
    setValue(readAvailability(eventSlug, select, fallback))
  }

  useEffect(() => {
    if (!eventSlug) {
      setValue(fallback)
      return undefined
    }

    const apply = (snapshot) => {
      if (!snapshot.data) return
      setValue(select(snapshot.data))
    }

    const unsubscribe = ticketAvailabilityStore.subscribe(eventSlug, apply)
    const current = ticketAvailabilityStore.read(eventSlug)
    // Al cambiar de evento el dato del anterior no aplica: se limpia y se
    // repinta con el del nuevo slug (cacheado o recién pedido).
    setValue(select(current?.data))
    if (current) apply(current)
    // Sin backend disponible u otro error: no bloquea la compra, solo no
    // mostramos el aviso de cupo.
    ticketAvailabilityStore.load(eventSlug).catch(() => {})

    return unsubscribe
  }, [eventSlug, fallback, select])

  return value
}
