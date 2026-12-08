/**
 * Claves de la caché de lecturas públicas (resourceCache). Viven aparte de
 * publicViewData para que el arranque (useAppData) comparta el catálogo de
 * eventos sin arrastrar al bundle inicial los servicios de tienda y resultados.
 */
export const PUBLIC_RESOURCE_KEYS = {
  eventsCatalog: 'public:events-catalog',
  siteTeaser: 'public:site-teaser',
  publishedResults: 'public:published-results',
  shopProducts: 'public:shop-products',
}
