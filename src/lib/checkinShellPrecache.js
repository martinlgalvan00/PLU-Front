/**
 * Lo que el teléfono de la puerta no abre. Queda fuera del precache del
 * service worker: mapas, la escena 3D, Mercado Pago y la captura de
 * credenciales. Si alguien entra a esas pantallas en el mismo aparato,
 * el navegador las pide por red. La puerta, no.
 */
export const CHECKIN_SHELL_PRECACHE_IGNORE = Object.freeze([
  '**/stats.html',
  '**/html2canvas-*.js',
  '**/vendor-mp-*.js',
  '**/three-*.js',
  '**/maplibre-*.js',
  '**/*maplibre*.css',
])

// qr-plain / qr-styled: los que dibujan el QR (vite.config.js). Van en la
// instalación porque la copia del QR sin señal y el pase de la puerta los
// piden sin red; antes solo quedaban si se habían usado con señal en ESE deploy.
const SHELL_ASSET =
  /(?:^|\/)(?:index|vendor-react|vendor-lucide|motion|qr-plain|qr-styled)-[^/]+\.(?:js|css)$/

/**
 * Precache de instalación: el HTML y el JS/CSS de arranque, más las fuentes.
 * Check-in, el panel y el sitio público se guardan después, la primera vez
 * que el teléfono los abre, y no se descargan en el alta del service worker.
 */
export function isCheckinShellAsset(url) {
  const path = String(url ?? '').split('?')[0]
  if (path === 'index.html' || path.endsWith('/index.html')) return true
  if (/\.woff2$/i.test(path)) return true
  return SHELL_ASSET.test(path)
}

/**
 * Navegaciones que el service worker NO contesta con index.html (Workbox
 * compara contra `pathname + search`). Los PDF públicos —el reglamento, la
 * hoja de QR de práctica— se abren en pestaña nueva o se descargan: con el
 * fallback, un teléfono que ya tenía el worker recibía la app en vez del
 * archivo (una pantalla sin el PDF, o un "reglamento.pdf" que era HTML).
 * Ninguna ruta de la app empieza con /docs ni /tutorials.
 */
export const NAVIGATE_FALLBACK_DENYLIST = Object.freeze([
  /^\/assets\//,
  /^\/api\//,
  /^\/docs\//,
  /^\/tutorials\//,
  /\.pdf(?:\?|$)/i,
])

/** ¿Esta navegación la contesta el worker con la app? */
export function navigationServesAppShell(pathAndSearch) {
  return !NAVIGATE_FALLBACK_DENYLIST.some((pattern) => pattern.test(String(pathAndSearch ?? '')))
}
