import { apiGet, apiPost } from '../lib/api.js'
import { SIGNED_IN_EVENT, SIGNED_OUT_EVENT } from '../lib/sessionNotice.js'

/**
 * Recorridos que se abren solos una sola vez por cuenta.
 *
 * Con sesión, la verdad la tiene el servidor (`/api/ui-flags`): el recorrido no
 * vuelve en otro dispositivo ni después de borrar datos. Sin sesión, o si el
 * servidor no responde, se recuerda en este navegador para no insistir.
 *
 * `kind` es la identidad que pregunta: `staff` en el panel, `athlete` en el
 * sitio público. Una persona con las dos sesiones abiertas tiene dos cuentas.
 */

const LOCAL_PREFIX = 'plu-ui-flag:'

/** kind → Promise<Set<string> | null>. `null` = sin cuenta o servidor caído. */
let loaded = new Map()
/** `${kind}:${flag}` ya reclamados en esta página: dos montajes, un recorrido. */
let claimed = new Set()

function localKey(kind, flag) {
  return `${LOCAL_PREFIX}${kind}:${flag}`
}

function readLocal(kind, flag) {
  try {
    return window.localStorage.getItem(localKey(kind, flag)) === '1'
  } catch {
    return false
  }
}

function writeLocal(kind, flag) {
  try {
    window.localStorage.setItem(localKey(kind, flag), '1')
  } catch {
    // Modo privado: dura lo que dure la pestaña (ver `claimed`).
  }
}

function loadFlags(kind) {
  if (!loaded.has(kind)) {
    loaded.set(
      kind,
      apiGet(`/api/ui-flags?kind=${kind}`)
        .then((response) =>
          response?.account
            ? new Set(Array.isArray(response.flags) ? response.flags : [])
            : null,
        )
        .catch(() => null),
    )
  }
  return loaded.get(kind)
}

function persist(kind, flag) {
  apiPost(`/api/ui-flags/${flag}?kind=${kind}`, {}).catch(() => {
    // Best-effort: si falla, el recorrido podría volver una vez más en otro
    // dispositivo. No vale un error en pantalla.
  })
}

/** Empieza a leer las marcas de la cuenta antes de que una pantalla las pida. */
export function preloadUiFlags(kind) {
  void loadFlags(kind)
}

/**
 * ¿Le toca ver este recorrido? Si le toca, lo deja marcado en el mismo acto:
 * devuelve `true` una sola vez por cuenta (o por navegador, sin cuenta).
 */
export async function claimUiFlag(kind, flag) {
  const key = `${kind}:${flag}`
  if (claimed.has(key)) return false
  claimed.add(key)

  const flags = await loadFlags(kind)
  if (flags === null) {
    if (readLocal(kind, flag)) return false
    writeLocal(kind, flag)
    return true
  }
  if (flags.has(flag)) return false
  flags.add(flag)
  persist(kind, flag)
  return true
}

/** Marca un recorrido como visto sin preguntar (p. ej. lo abrió a mano). */
export async function markUiFlag(kind, flag) {
  claimed.add(`${kind}:${flag}`)
  const flags = await loadFlags(kind)
  if (flags === null) {
    writeLocal(kind, flag)
    return
  }
  if (flags.has(flag)) return
  flags.add(flag)
  persist(kind, flag)
}

/** Cambió la sesión: lo leído pertenece a la cuenta anterior. */
export function resetUiFlags() {
  loaded = new Map()
  claimed = new Set()
}

if (typeof window !== 'undefined') {
  window.addEventListener(SIGNED_IN_EVENT, resetUiFlags)
  window.addEventListener(SIGNED_OUT_EVENT, resetUiFlags)
}
