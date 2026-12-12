import path from 'node:path'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import {
  CHECKIN_SHELL_PRECACHE_IGNORE,
  NAVIGATE_FALLBACK_DENYLIST,
  isCheckinShellAsset,
} from './src/lib/checkinShellPrecache.js'

/**
 * Identificador del build: el commit en Vercel; fuera de Vercel, la hora del
 * build. Va compilado en la app (`VITE_PLU_BUILD_ID`) y publicado en
 * `/version.json`: la app compara los dos para recargarse sola tras un deploy
 * (src/lib/appVersionWatch.js). En `vite` (dev) es 'dev' y no se vigila.
 */
function appVersionPlugin(buildId) {
  return {
    name: 'plu-app-version',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ build: buildId }),
      })
    },
  }
}

export default defineConfig(({ mode, command }) => {
  const buildId =
    command === 'build'
      ? String(process.env.VERCEL_GIT_COMMIT_SHA || `local-${Date.now()}`)
      : 'dev'
  // Sin prefijo: también lee PORT del .env para alinear el proxy con la API.
  const env = loadEnv(mode, process.cwd(), '')
  // Playwright (y cualquier proceso que ya traiga PORT) manda: loadEnv no
  // pisa process.env, así que el E2E en 3011 no se iba al .env de `npm run dev`.
  const apiPort = String(process.env.PORT || env.PORT || 3001).trim() || '3001'
  // 127.0.0.1 evita AggregateError/ECONNREFUSED por dual-stack de `localhost`
  // (::1 vs 127.0.0.1) cuando el API aún no escucha o solo en una familia.
  const apiProxyTarget = `http://127.0.0.1:${apiPort}`
  const ticketSalesEnabled =
    process.env.VITE_TICKET_SALES_ENABLED ?? env.VITE_TICKET_SALES_ENABLED ?? ''

  // Visible en la consola de `npm run dev` si hay desfasaje de PORT con el API.
  console.info(`[vite] /api proxy → ${apiProxyTarget}`)

  return {
    plugins: [
      react(),
      appVersionPlugin(buildId),
      // Sin el HTML y el JS de arranque, reabrir el teléfono sin señal no tiene
      // app. La instalación precachea solo eso (y las fuentes). Check-in y el
      // resto se guardan la primera vez que se abren. Mapas, 3D y el checkout
      // ni siquiera entran en esa lista. cleanupOutdatedCaches suelta el
      // build anterior después de un deploy.
      VitePWA({
        // 'autoUpdate': con skipWaiting el worker nuevo nunca queda esperando,
        // así que el 'prompt' no avisaba nunca y solo actualizaba F5. En este
        // modo `onNeedReload` llega al activarse la versión nueva y
        // src/lib/checkinServiceWorkerUpdate.js decide cuándo recargar (la
        // puerta, con el puesto libre y señal; el resto, con un aviso).
        // clientsClaim mantiene el control de la pestaña en la primera instalación.
        registerType: 'autoUpdate',
        injectRegister: null,
        manifest: false,
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          // Un worker nuevo se activa apenas se instala. Si esperara, un
          // navegador con el index viejo en el precache (cuyos chunks ya no
          // existen tras el deploy) no llega a arrancar la app, nunca aplica
          // la actualización y queda roto hasta cerrar todas las pestañas.
          // El navegador baja sw.js en cada navegación aunque la app no
          // arranque: esto es lo que lo destraba. La recarga de la pestaña la
          // decide checkinServiceWorkerUpdate.js.
          skipWaiting: true,
          navigateFallback: 'index.html',
          // Un chunk pedido como navegación no puede caer en index.html: el
          // navegador lo rechaza por MIME text/html y deja el checkout roto.
          // Tampoco un PDF público (reglamento, hoja de práctica).
          navigateFallbackDenylist: [...NAVIGATE_FALLBACK_DENYLIST],
          globPatterns: ['**/*.{js,css,html,woff2}'],
          globIgnores: [...CHECKIN_SHELL_PRECACHE_IGNORE],
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          manifestTransforms: [
            (entries) => ({
              manifest: entries.filter((entry) => isCheckinShellAsset(entry.url)),
              warnings: [],
            }),
          ],
          // Lo que la puerta abre después del arranque (check-in, antd, textos)
          // queda en cache la primera vez que hay señal. No entra en la instalación.
          runtimeCaching: [
            {
              urlPattern: /\/assets\/.+\.(?:js|css|woff2)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'plu-door-assets-v2',
                expiration: {
                  // Con 64, abrir el panel o el sitio en el mismo teléfono
                  // desalojaba piezas de la puerta (~50 chunks) y una recarga
                  // sin señal ya no podía abrirla.
                  maxEntries: 300,
                  maxAgeSeconds: 60 * 60 * 24 * 7,
                },
                cacheableResponse: { statuses: [200] },
                plugins: [
                  {
                    // Nunca guardar un HTML como si fuera un chunk. Con CacheFirst
                    // quedaba servido así durante 7 días aunque el sitio ya
                    // respondiera bien.
                    cacheWillUpdate: async ({ response }) =>
                      response &&
                      response.status === 200 &&
                      !String(response.headers.get('content-type') || '').includes('text/html')
                        ? response
                        : null,
                  },
                ],
              },
            },
          ],
        },
        devOptions: { enabled: false },
      }),
    ],
    // Flags compartidas front/back: PAYMENTS_MOCK / PAID_CHECKOUT_*
    envPrefix: ['VITE_', 'PAYMENTS_', 'APP_', 'PAID_'],
    // Vite no inyecta VITE_* desde process.env, sólo desde archivos .env.
    // El arnés E2E puede setear el freno en el entorno del proceso.
    define: {
      'import.meta.env.VITE_TICKET_SALES_ENABLED': JSON.stringify(ticketSalesEnabled),
      'import.meta.env.VITE_PLU_BUILD_ID': JSON.stringify(buildId),
    },
    resolve: {
      alias: {
        '@': path.resolve('./src'),
      },
    },
    optimizeDeps: {
      // MapLibre v6 resuelve su worker como un módulo hermano. Mantenerlo fuera
      // del prebundle preserva esa URL en desarrollo y evita un worker 404.
      exclude: ['maplibre-gl'],
    },
    build: {
      rollupOptions: {
        output: {
      manualChunks(id) {
        if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
          return 'vendor-react'
        }
        // Sin chunk manual para @supabase: el único import del cliente es
        // dinámico (src/lib/supabaseClient.js) y forzarlo a un chunk propio
        // hacía que el runtime de preload de Vite aterrizara ahí — el entry
        // terminaba importando estáticamente 200 KB de supabase-js en cada
        // visita anónima sólo para obtener el helper. Como chunk async natural
        // sólo baja cuando el atleta/staff realmente lo usa.
        if (id.includes('node_modules/lucide-react')) {
          return 'vendor-lucide'
        }
        if (id.includes('node_modules/three')) {
          return 'three'
        }
        if (id.includes('node_modules/maplibre-gl')) {
          return 'maplibre'
        }
            if (id.includes('node_modules/@mercadopago') || id.includes('node_modules/mercadopago')) {
              return 'vendor-mp'
            }
            if (id.includes('node_modules/motion')) {
              return 'motion'
            }
            if (id.includes('node_modules/html2canvas')) {
              return 'html2canvas'
            }
            // Los que dibujan el QR, con nombre fijo para que el service
            // worker los guarde al instalarse (checkinShellPrecache.js): la
            // copia del QR sin señal los necesita y, si solo quedaban en caché
            // por uso, un deploy les cambiaba el nombre y la copia salía sin QR.
            if (id.includes('node_modules/qrcode/') || id.includes('node_modules/dijkstrajs/')) {
              return 'qr-plain'
            }
            if (
              id.includes('node_modules/qr-code-styling/') ||
              id.includes('node_modules/qrcode-generator/')
            ) {
              return 'qr-styled'
            }
          },
        },
      },
    },
    server: {
      // En Windows el default a veces queda solo en [::1] y 127.0.0.1:5173 no conecta.
      host: true,
      // Playwright escribe trazas, videos y capturas dentro del repo mientras
      // corre. Vigiladas, cada escritura le daba trabajo a Vite y el proxy de
      // /api pasaba de ~20 ms a 1–2 s por pedido: los pedidos de la puerta
      // (plazo de 4 s) vencían al azar y los e2e fallaban intermitentes.
      watch: {
        ignored: ['**/e2e/.test-results/**', '**/e2e/.auth/**', '**/playwright-report/**', '**/test-results/**'],
      },
      proxy: {
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
        },
        // Cartografía OpenFreeMap por same-origin (CSP connect-src 'self').
        '/map-tiles': {
          target: 'https://tiles.openfreemap.org',
          changeOrigin: true,
          rewrite: (requestPath) => requestPath.replace(/^\/map-tiles/, ''),
          secure: true,
        },
      },
    },
    preview: {
      proxy: {
        // El build de producción servido local (`vite preview`) también habla con
        // el API: sin esto los GET a /api devolvían el index.html y los POST 404,
        // y no había forma de medir la app real fuera de dev.
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
        },
        '/map-tiles': {
          target: 'https://tiles.openfreemap.org',
          changeOrigin: true,
          rewrite: (requestPath) => requestPath.replace(/^\/map-tiles/, ''),
          secure: true,
        },
      },
    },
  }
})
