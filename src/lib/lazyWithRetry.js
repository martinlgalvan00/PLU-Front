import { createElement, lazy, useState } from 'react'

const CHUNK_ERROR_PATTERN =
  /dynamically imported module|importing a module script failed|Loading chunk|Loading CSS chunk|error loading dynamically/i

export function isChunkLoadError(error) {
  return CHUNK_ERROR_PATTERN.test(`${error?.name ?? ''} ${error?.message ?? ''}`)
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function loadWithRetry(loader, retries, delayMs) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await loader()
    } catch (error) {
      lastError = error
      if (!isChunkLoadError(error) || attempt === retries) break
      await wait(delayMs * (attempt + 1))
    }
  }
  throw lastError
}

/**
 * `React.lazy` con reintento y precarga.
 *
 * `lazy` cachea la promesa rechazada: si el `import()` falla una vez (dev
 * server recompilando un archivo a medio guardar, red caída, chunk viejo tras
 * un deploy) todos los renders siguientes tiran el mismo error aunque el
 * módulo ya esté sano. Reintentar acá, antes de rechazar, absorbe esos fallos
 * transitorios; si igual falla, PageErrorBoundary recarga la pestaña.
 *
 * `Component.preload()` baja la sección antes de que se pida (al pasar el
 * mouse por el link, o en un momento ocioso): render y precarga comparten la
 * misma promesa, así que el chunk se descarga una sola vez. Si la precarga
 * falla no queda cacheada: el render lo vuelve a intentar.
 *
 * Ya descargada, la sección se renderiza directo, sin pasar por `lazy`: aun
 * con la promesa resuelta, `lazy` suspende un render, y React 19 sostiene el
 * fallback hasta 300 ms antes de revelar el contenido. Precargar no servía de
 * nada sin esto. El modo se elige al montar y no cambia: pasar de `lazy` al
 * componente directo a mitad de vida lo remontaría y perdería su estado.
 */
export default function lazyWithRetry(loader, { retries = 2, delayMs = 350 } = {}) {
  let pending = null
  let loaded = null
  const load = () => {
    if (!pending) {
      pending = loadWithRetry(loader, retries, delayMs).then(
        (module) => {
          loaded = module
          return module
        },
        (error) => {
          pending = null
          throw error
        },
      )
    }
    return pending
  }
  const LazyComponent = lazy(load)

  function Preloadable(props) {
    const [Direct] = useState(() => loaded?.default ?? null)
    return Direct ? createElement(Direct, props) : createElement(LazyComponent, props)
  }

  Preloadable.preload = () =>
    load().then(
      () => true,
      () => false,
    )
  return Preloadable
}
