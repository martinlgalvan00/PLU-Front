/**
 * Barra de progreso de navegación: una línea con los colores nacionales en el
 * borde superior mientras una sección se descarga (Suspense).
 *
 * Vive fuera de React a propósito: el fallback que la enciende se desmonta
 * justo cuando la sección llega, y la barra tiene que sobrevivirlo para
 * completar el recorrido y desvanecerse. Un contador cubre fallbacks anidados
 * (la página y una sección del panel a la vez).
 *
 * Sólo aparece si la carga pasa de SHOW_DELAY_MS: navegar entre secciones ya
 * descargadas no parpadea.
 */
const SHOW_DELAY_MS = 140
const FINISH_MS = 420

let pending = 0
let element = null
let showTimer = 0
let finishTimer = 0

function ensureElement() {
  if (element?.isConnected) return element
  element = document.createElement('div')
  element.className = 'route-progress'
  element.setAttribute('aria-hidden', 'true')
  element.innerHTML = '<span class="route-progress__bar"></span>'
  document.body.appendChild(element)
  return element
}

export function startRouteProgress() {
  if (typeof document === 'undefined') return
  pending += 1
  if (pending > 1) return
  window.clearTimeout(finishTimer)
  window.clearTimeout(showTimer)
  showTimer = window.setTimeout(() => {
    const node = ensureElement()
    node.classList.remove('is-done')
    // Reinicia la animación de avance si la barra venía de otra carga.
    node.classList.remove('is-active')
    void node.offsetWidth
    node.classList.add('is-active')
  }, SHOW_DELAY_MS)
}

export function finishRouteProgress() {
  if (typeof document === 'undefined' || pending === 0) return
  pending -= 1
  if (pending > 0) return
  window.clearTimeout(showTimer)
  if (!element?.classList.contains('is-active')) return
  element.classList.add('is-done')
  finishTimer = window.setTimeout(() => {
    element?.classList.remove('is-active', 'is-done')
  }, FINISH_MS)
}
