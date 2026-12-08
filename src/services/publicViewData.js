import { prefetchResource } from '../lib/resourceCache.js'
import { fetchPublishedEvents } from './eventAdminService.js'
import { listPublishedMeetSlugs } from './publicResultsService.js'
import { fetchPublicShopProducts } from './shopService.js'
import { fetchSiteTeaser } from './siteTeaserService.js'
import { PUBLIC_RESOURCE_KEYS as KEYS } from './publicResourceKeys.js'

/**
 * Lecturas públicas que una página necesita para pintarse, con su clave de
 * caché (resourceCache). Las páginas las leen con `useResource`; routePreload
 * las pide al pasar el mouse por el link, así llegan junto con el código.
 */
export const PUBLIC_RESOURCES = {
  eventsCatalog: { key: KEYS.eventsCatalog, fetcher: fetchPublishedEvents, maxAgeMs: 30_000 },
  siteTeaser: { key: KEYS.siteTeaser, fetcher: fetchSiteTeaser, maxAgeMs: 60_000 },
  publishedResults: {
    key: KEYS.publishedResults,
    fetcher: listPublishedMeetSlugs,
    maxAgeMs: 60_000,
  },
  shopProducts: { key: KEYS.shopProducts, fetcher: fetchPublicShopProducts, maxAgeMs: 60_000 },
}

const VIEW_RESOURCES = {
  events: ['eventsCatalog', 'siteTeaser'],
  results: ['publishedResults'],
  shop: ['shopProducts'],
}

/** Pide (sin esperar ni fallar) los datos de la vista, si tiene. */
export function prefetchViewData(view) {
  const names = VIEW_RESOURCES[view] ?? []
  return Promise.all(
    names.map((name) => {
      const { key, fetcher, maxAgeMs } = PUBLIC_RESOURCES[name]
      return prefetchResource(key, fetcher, { maxAgeMs })
    }),
  )
}

export const VIEWS_WITH_DATA = Object.keys(VIEW_RESOURCES)
