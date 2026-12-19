import { useCallback, useEffect, useRef, useState } from 'react'
import { changeTicketDay, mapApiTicket, listMyTickets } from '../services/ticketApi.js'
import { isDemoSession } from '../services/demoAthleteSeed.js'
import {
  closedTicketPurchases,
  isCancelledTicket,
  isClosedTicketOrder,
} from '../lib/cancelledPurchases.js'
import { buildCredentialUrl } from '../lib/credentialQr.js'
import { offlineCopyOwner, saveOfflinePassCopy } from '../lib/offlinePassCopy.js'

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
      // Entradas de una compra que no es la propia (asistente, sin referencia):
      // el código de la puerta de la compra propia no las habilita.
      foreignTickets: false,
      event,
      tickets: [],
    }
    if (!order?.reference) wallet.foreignTickets = true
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

/**
 * Lo que la copia sin señal guarda de cada entrada habilitada: el mismo QR que
 * muestra la billetera (el servidor sólo manda `qrToken` cuando la entrada
 * tiene QR) y el código para dictar.
 */
export function offlineTicketsFromWallets(wallets) {
  const out = []
  for (const wallet of wallets ?? []) {
    for (const ticket of wallet.tickets ?? []) {
      if (!ticket.qrToken) continue
      out.push({
        id: ticket.id,
        qrText: buildCredentialUrl({ code: ticket.qrToken, eventSlug: ticket.eventSlug, type: 'ticket' }),
        gateCode: ticket.gateCode,
        ticketCode: ticket.ticketCode,
        attendeeName: ticket.attendeeName,
        eventTitle: ticket.eventTitle || wallet.event?.title,
        ticketTypeName: ticket.credentialLabel || ticket.ticketTypeName,
        // Vigencia de la billetera: sin señal la copia la recalcula y no
        // muestra un QR usado o vencido (un pase de 1 día, el otro día).
        validityMode: ticket.validityMode ?? null,
        accessActivatedAt: ticket.accessActivatedAt ?? null,
        validFrom: ticket.validFrom ?? null,
        validUntil: ticket.validUntil ?? null,
        // Un QR con puerta y calor que el servidor da por vivo después de
        // entrar por la puerta todavía abre el calor: no se esconde.
        entered: Boolean(ticket.checkedInAt) && ticket.credentialState !== 'live',
      })
    }
  }
  return out
}

const DAY_MS = 24 * 60 * 60 * 1000
// Una vuelta a la pestaña no relee si la última lectura es más nueva que esto.
const VISIBLE_RELOAD_MS = 60_000
// QR que ya tendría que estar revelado y sigue sellado: relee cada 15 s
// durante 10 minutos.
const SEALED_RETRY_MS = 15_000
const SEALED_RETRY_WINDOW_MS = 10 * 60_000
// La medianoche y la apertura del QR son la misma hora para todos: sin un
// corrimiento por pestaña, todas las billeteras abiertas releían en el mismo
// segundo. Hasta 20 s no cambia nada para quien la mira.
const REFRESH_SPREAD_MS = 20_000

/** Próxima medianoche de Argentina (UTC−3, sin horario de verano), en ms. */
export function nextArgentinaMidnight(now = Date.now()) {
  const date = new Date(now)
  let at = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 3, 0, 0)
  if (at <= now) at += DAY_MS
  return at
}

/**
 * Cuándo volver a leer la billetera sola: a la medianoche de Argentina (el
 * pase de 1 día usado pasa a vencido, el de mañana se habilita) o cuando un
 * QR sellado se revela, lo que pase primero.
 */
export function nextWalletRefreshAt(wallets, now = Date.now()) {
  let at = nextArgentinaMidnight(now) + 5_000
  for (const wallet of wallets ?? []) {
    for (const ticket of wallet.tickets ?? []) {
      const reveal = Date.parse(ticket?.revealAt ?? '')
      if (!Number.isFinite(reveal)) continue
      if (reveal > now) at = Math.min(at, reveal + 3_000)
      // Ya debería estar revelado y sigue sellado (el reloj del teléfono va
      // adelantado respecto del servidor): se reintenta seguido un rato, en
      // vez de esperar a la medianoche con la cuenta regresiva en cero.
      else if (ticket.passSealed && now - reveal < SEALED_RETRY_WINDOW_MS) {
        at = Math.min(at, now + SEALED_RETRY_MS)
      }
    }
  }
  return at
}

export function useAccountTickets(session) {
  const enabled = Boolean(session) && !isDemoSession(session)
  const copyOwner = offlineCopyOwner(session)
  const [state, setState] = useState({
    status: enabled ? 'loading' : 'idle',
    wallets: [],
    closed: [],
  })
  // Volver a leer después de generar una entrada desde esta misma pantalla.
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((value) => value + 1), [])
  const loadedAtRef = useRef(0)
  const spreadRef = useRef(null)
  if (spreadRef.current === null) spreadRef.current = Math.floor(Math.random() * REFRESH_SPREAD_MS)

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
          const wallets = walletsFromMine(mine)
          loadedAtRef.current = Date.now()
          setState({
            status: 'ready',
            wallets,
            closed: closedTicketPurchases(mine),
          })
          // Copia para mostrar el QR sin señal (src/lib/offlinePassCopy.js).
          saveOfflinePassCopy({ owner: copyOwner, tickets: offlineTicketsFromWallets(wallets) })
        }
      })
      .catch(() => {
        if (cancelled) return
        // Una relectura que falla (sin señal en el estadio) no borra lo que se
        // ve: la billetera recalcula usada/vencida con la hora del teléfono.
        // Una copia nueva del estado vuelve a pintarla con esa hora.
        setState((current) =>
          version > 0 && current.status === 'ready'
            ? { ...current }
            : { status: 'error', wallets: [], closed: [] },
        )
      })
    return () => {
      cancelled = true
    }
  }, [copyOwner, enabled, session?.role, session?.athleteId, session?.email, version])

  // La billetera no queda congelada en la lectura: vuelve a leer sola a la
  // medianoche, cuando se revela un QR sellado, al volver a la pestaña y al
  // recuperar señal. Sin esto, la pestaña abierta desde el sábado seguía
  // mostrando el domingo "Día 1 o Día 2" y el QR del pase ya usado.
  useEffect(() => {
    if (!enabled || state.status !== 'ready' || typeof window === 'undefined') return undefined
    const delay = Math.min(
      Math.max(nextWalletRefreshAt(state.wallets) - Date.now(), 1_000) + spreadRef.current,
      2 ** 31 - 1,
    )
    const timer = window.setTimeout(reload, delay)
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - loadedAtRef.current > VISIBLE_RELOAD_MS) {
        reload()
      }
    }
    window.addEventListener('online', reload)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('online', reload)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled, reload, state])

  // Confirmar el correo suma las compras hechas con ese mail antes de tener
  // cuenta (legacyEmailClaim, server/modules/ticketing/accountTickets.js):
  // sin volver a leer, quien acababa de confirmar seguía viendo "Todavía no
  // hay entradas" hasta recargar la página.
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined
    window.addEventListener('plu:email-verified', reload)
    return () => window.removeEventListener('plu:email-verified', reload)
  }, [enabled, reload])

  // Si la primera lectura falló (se abrió sin señal), vuelve a intentar sola
  // al recuperar la señal, sin esperar a que toquen "Reintentar".
  useEffect(() => {
    if (!enabled || state.status !== 'error' || typeof window === 'undefined') return undefined
    window.addEventListener('online', reload)
    return () => window.removeEventListener('online', reload)
  }, [enabled, reload, state.status])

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
