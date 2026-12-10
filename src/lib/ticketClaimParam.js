/**
 * El enlace "pasar mis entradas a mi cuenta" llega como `?claim=` a Mi cuenta.
 * Se guarda en la pestaña apenas carga la página y se saca de la barra: si la
 * persona tiene que iniciar sesión primero, el login no lo pierde, y el enlace
 * no queda en el historial ni viaja como referrer.
 */
const STORAGE_KEY = 'plu-ticket-claim'

function storage() {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}

export function captureTicketClaimFromUrl(win = typeof window === 'undefined' ? null : window) {
  if (!win?.location) return null
  const url = new URL(win.location.href)
  const token = url.searchParams.get('claim')
  if (!token) return null
  try {
    storage()?.setItem(STORAGE_KEY, token)
  } catch {
    // Sin almacenamiento: el componente lo lee igual si sigue en la URL.
  }
  url.searchParams.delete('claim')
  win.history?.replaceState?.(win.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  return token
}

export function peekTicketClaim() {
  try {
    return storage()?.getItem(STORAGE_KEY) || null
  } catch {
    return null
  }
}

export function clearTicketClaim() {
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    // nada que limpiar
  }
}
