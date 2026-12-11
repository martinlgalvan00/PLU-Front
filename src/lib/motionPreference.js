/**
 * Preferencia de animaciones de la persona, guardada en este dispositivo.
 *
 *   auto        — el sitio decide: respeta "reducir movimiento" del sistema y
 *                 baja de nivel solo si el equipo no sostiene los cuadros.
 *   performance — todo quieto: sin animaciones, transiciones, escenas 3D ni
 *                 desenfoques. Para equipos lentos o quien prefiere calma.
 *   aesthetic   — todo encendido, aunque el equipo sea lento: la persona lo
 *                 eligió, así que el sitio no baja de nivel por su cuenta.
 *
 * El sitio pregunta "¿reducir movimiento?" en ~30 lugares (componentes, la
 * librería `motion`, escenas WebGL) directo a `matchMedia`. En vez de tocar
 * cada uno, `installMotionPreferenceMedia` hace que esa consulta responda la
 * preferencia: en `auto` deja pasar la del sistema operativo tal cual. El CSS
 * no se puede interceptar así: el modo `performance` además congela todo con
 * `html[data-motion-preference='performance']` (styles/motion-preference.css).
 */

export const MOTION_PREFERENCE_KEY = 'plu-motion-preference'
export const MOTION_PREFERENCES = /** @type {const} */ (['auto', 'performance', 'aesthetic'])
const CHANGE_EVENT = 'plu:motion-preference'

/** @typedef {'auto' | 'performance' | 'aesthetic'} MotionPreference */

/** @returns {MotionPreference} */
export function readMotionPreference() {
  try {
    const stored = window.localStorage.getItem(MOTION_PREFERENCE_KEY)
    return MOTION_PREFERENCES.includes(stored) ? stored : 'auto'
  } catch {
    return 'auto'
  }
}

export function applyMotionPreferenceAttribute(preference = readMotionPreference()) {
  if (typeof document === 'undefined') return
  document.documentElement.setAttribute('data-motion-preference', preference)
}

/** @param {MotionPreference} preference */
export function writeMotionPreference(preference) {
  const next = MOTION_PREFERENCES.includes(preference) ? preference : 'auto'
  try {
    if (next === 'auto') window.localStorage.removeItem(MOTION_PREFERENCE_KEY)
    else window.localStorage.setItem(MOTION_PREFERENCE_KEY, next)
  } catch {
    // Sin storage (modo privado estricto) la elección vale hasta recargar.
    memoryPreference = next
  }
  applyMotionPreferenceAttribute(next)
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }))
}

let memoryPreference = null

/** Lectura con respaldo en memoria si el storage no está disponible. */
export function currentMotionPreference() {
  const stored = readMotionPreference()
  return stored === 'auto' && memoryPreference ? memoryPreference : stored
}

/** Avisa cambios en esta pestaña y en otras (evento `storage`). */
export function subscribeMotionPreference(callback) {
  const onStorage = (event) => {
    if (event.key === null || event.key === MOTION_PREFERENCE_KEY) {
      applyMotionPreferenceAttribute()
      callback()
    }
  }
  window.addEventListener(CHANGE_EVENT, callback)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback)
    window.removeEventListener('storage', onStorage)
  }
}

// `(prefers-reduced-motion)`, `(prefers-reduced-motion: reduce)` y
// `(prefers-reduced-motion: no-preference)`; la librería `motion` usa la
// primera forma.
const REDUCED_MOTION_QUERY = /^\s*\(\s*prefers-reduced-motion\s*(?::\s*(reduce|no-preference)\s*)?\)\s*$/i

/**
 * Resuelve la consulta según la preferencia.
 * @param {'reduce' | 'no-preference'} kind
 * @param {boolean} systemMatches lo que responde el sistema operativo
 * @param {MotionPreference} preference
 */
export function resolveReducedMotionQuery(kind, systemMatches, preference) {
  if (preference === 'auto') return systemMatches
  const reduce = preference === 'performance'
  return kind === 'no-preference' ? !reduce : reduce
}

/**
 * Envuelve `window.matchMedia` para las consultas de movimiento reducido. El
 * resto de las consultas pasa sin tocar. Idempotente.
 */
export function installMotionPreferenceMedia(win = typeof window === 'undefined' ? undefined : window) {
  if (!win?.matchMedia || win.matchMedia.pluMotionPreference) return
  const nativeMatchMedia = win.matchMedia.bind(win)
  /** Listas con alguien escuchando: se les avisa al cambiar la preferencia. */
  const listening = new Set()

  function createList(query, kind) {
    const system = nativeMatchMedia(query)
    const target = new EventTarget()
    const listeners = new Set()
    let last = null

    const list = {
      media: system.media,
      onchange: null,
      get matches() {
        return resolveReducedMotionQuery(kind, system.matches, currentMotionPreference())
      },
      addEventListener(type, listener, options) {
        if (type !== 'change' || !listener) return
        target.addEventListener(type, listener, options)
        listeners.add(listener)
        if (listeners.size === 1) {
          last = list.matches
          listening.add(notify)
          system.addEventListener?.('change', notify)
        }
      },
      removeEventListener(type, listener, options) {
        if (type !== 'change' || !listeners.has(listener)) return
        target.removeEventListener(type, listener, options)
        listeners.delete(listener)
        if (listeners.size === 0) {
          listening.delete(notify)
          system.removeEventListener?.('change', notify)
        }
      },
      addListener(listener) {
        list.addEventListener('change', listener)
      },
      removeListener(listener) {
        list.removeEventListener('change', listener)
      },
      dispatchEvent(event) {
        return target.dispatchEvent(event)
      },
    }

    function notify() {
      const matches = list.matches
      if (matches === last) return
      last = matches
      const event = new Event('change')
      Object.defineProperties(event, { matches: { value: matches }, media: { value: list.media } })
      target.dispatchEvent(event)
      list.onchange?.(event)
    }

    return list
  }

  const wrapped = (query) => {
    const match = REDUCED_MOTION_QUERY.exec(String(query))
    if (!match) return nativeMatchMedia(query)
    return createList(query, match[1]?.toLowerCase() === 'no-preference' ? 'no-preference' : 'reduce')
  }
  wrapped.pluMotionPreference = true
  win.matchMedia = wrapped

  subscribeMotionPreference(() => {
    for (const notify of [...listening]) notify()
  })
}
