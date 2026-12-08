import { resetResourceCache, useResource } from '../lib/resourceCache.js'
import { PUBLIC_RESOURCES } from '../services/publicViewData.js'

// Misma identidad mientras no hay catálogo: los efectos que dependen de
// `products` no se disparan en cada render.
const NO_PRODUCTS = []

/**
 * Catálogo público de la tienda, en la caché de la visita (resourceCache):
 * volver a la tienda, o llegar desde un link precargado, no vuelve a esperar,
 * y si pasó más de un minuto se actualiza detrás.
 * `status` distingue "cargando" de "vacío" y de "no se pudo cargar" para que la
 * página no confunda un fallo de red con un catálogo sin productos. Un error
 * con datos en memoria no los pisa: se siguen mostrando.
 */
export function useShopProducts() {
  const { key, fetcher, maxAgeMs } = PUBLIC_RESOURCES.shopProducts
  const { data, status, retry } = useResource(key, fetcher, { maxAgeMs })
  return { products: Array.isArray(data) ? data : NO_PRODUCTS, status, retry }
}

/** Solo para tests: vacía el catálogo en memoria. */
export function resetShopProductsCache() {
  resetResourceCache()
}
