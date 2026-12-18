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

/**
 * Reintentos cuando la disponibilidad no llegó nunca. Sin ella el paso de pago
 * no tiene medios (transferencia y efectivo aparecen recién cuando el servidor
 * los confirma): un 429 o un corte de red en la primera lectura dejaba la
 * compra trabada hasta recargar. Con un dato ya cargado no se reintenta: el
 * store conserva el último bueno.
 *
 * Después del último escalón sigue cada 60 s mientras la pantalla esté
 * abierta, y vuelve a intentar enseguida cuando vuelve la señal o la pestaña:
 * en la sede, con mala señal, cortar a los ~2 minutos dejaba "Cargando medios
 * de pago…" para siempre aunque la conexión volviera.
 */
export const AVAILABILITY_RETRY_MS = [2000, 5000, 10000, 20000, 30000, 60000]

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
    // Sin backend disponible u otro error: se reintenta espaciado mientras la
    // pantalla siga abierta y no haya ningún dato.
    let cancelled = false
    let retryTimer = null
    let attempt = 0
    const loadWithRetry = () => {
      ticketAvailabilityStore.load(eventSlug).catch(() => {
        if (cancelled || ticketAvailabilityStore.read(eventSlug)?.data) return
        const delay = AVAILABILITY_RETRY_MS[Math.min(attempt, AVAILABILITY_RETRY_MS.length - 1)]
        attempt += 1
        retryTimer = setTimeout(loadWithRetry, delay)
      })
    }
    loadWithRetry()

    // Volvió la red o la persona volvió a la pestaña: sin dato, se intenta ya.
    const retryNow = () => {
      if (cancelled || ticketAvailabilityStore.read(eventSlug)?.data) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (retryTimer) clearTimeout(retryTimer)
      retryTimer = null
      attempt = 0
      loadWithRetry()
    }
    window.addEventListener('online', retryNow)
    document.addEventListener('visibilitychange', retryNow)

    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      window.removeEventListener('online', retryNow)
      document.removeEventListener('visibilitychange', retryNow)
      unsubscribe()
    }
  }, [eventSlug, fallback, select])

  return value
}
