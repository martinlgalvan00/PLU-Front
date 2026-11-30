import { localPrismaDatabaseUrl } from './local-supabase.js'

/**
 * Entorno de la app contra el Supabase LOCAL (Docker), con pagos simulados y
 * sin ninguna integración real. Lo comparten Playwright (`playwright.config.js`)
 * y el lanzador manual (`npm run dev:local`): las dos formas de levantar la app
 * local tienen que ver exactamente lo mismo.
 *
 * `server/index.js` hace `loadEnvFile()`, que NO pisa lo ya seteado: blanquear
 * acá las integraciones evita que el server salga a internet con los secretos
 * reales del `.env` (que apunta a la base hosteada, real y persistente).
 */
export const LOCAL_API_PORT = Number(process.env.E2E_API_PORT ?? 3011)
export const LOCAL_WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5183)
export const LOCAL_WEB_URL = `http://localhost:${LOCAL_WEB_PORT}`
export const LOCAL_API_URL = `http://127.0.0.1:${LOCAL_API_PORT}`

export function buildLocalServerEnv(supabase, base = process.env) {
  return {
    ...base,
    PORT: String(LOCAL_API_PORT),
    PAYMENTS_MOCK: 'true',
    APP_PRODUCTION: 'false',
    APP_URL: LOCAL_WEB_URL,
    AUTH_SECRET: 'e2e-checkout-coupon-secret',
    SUPABASE_URL: supabase.url,
    SUPABASE_SERVICE_ROLE_KEY: supabase.serviceRoleKey,
    MERCADO_PAGO_ACCESS_TOKEN: '',
    BREVO_API_KEY: '',
    BREVO_SENDER_EMAIL: '',
    // Staff de puerta vive en el schema local `plu_prisma` (el server lo fuerza
    // al arrancar). Vacío acá mandaría al job de ciclo de vida a la base remota
    // si alguna terminal ya tenía DATABASE_URL exportada.
    DATABASE_URL: localPrismaDatabaseUrl(supabase),
    SECURITY_USER_LIFECYCLE_JOB_ENABLED: 'false',
    // El store de rate limit por defecto persiste en Postgres: corridas
    // repetidas dentro de la misma ventana de 15' compartían contador y
    // terminaban en 429. En memoria resetea con cada proceso.
    SHARED_RATE_LIMIT_ENABLED: 'false',
    // Todo sale de 127.0.0.1: pasado el login 20 de la suite, el resto caía en
    // 429 y el cliente lo mostraba como "credenciales inválidas".
    E2E_DISABLE_AUTH_RATE_LIMIT: 'true',
  }
}

export function buildLocalWebEnv(supabase, base = process.env) {
  return {
    ...base,
    // Vite lee PORT para alinear el proxy de /api con la API (vite.config.js).
    PORT: String(LOCAL_API_PORT),
    PAYMENTS_MOCK: 'true',
    APP_PRODUCTION: 'false',
    // Interruptor global de venta de entradas. Sin él la página muestra
    // "Próximamente" y nunca llega a renderizar el formulario.
    VITE_TICKET_SALES_ENABLED: 'true',
    // El cliente sube el comprobante con la anon key. Sin esto Vite hereda el
    // .env hosteado y el signed URL del API local no coincide.
    VITE_SUPABASE_URL: supabase.url,
    VITE_SUPABASE_ANON_KEY: supabase.anonKey,
  }
}
