import { env } from '../config/env.js'

export function assertBrowserSupabaseKeyIsPublic(key) {
  if (!key) return

  if (key.startsWith('sb_secret_')) {
    throw new Error('La clave privada de Supabase no puede usarse en el navegador.')
  }

  const [, payload] = key.split('.')
  if (!payload) return

  try {
    const normalizedPayload = payload.replace(/-/g, '+').replace(/_/g, '/')
    const decodedPayload = JSON.parse(atob(normalizedPayload))
    if (decodedPayload?.role === 'service_role') {
      throw new Error('La clave service_role de Supabase no puede usarse en el navegador.')
    }
  } catch (error) {
    if (error.message.includes('Supabase')) throw error
  }
}

assertBrowserSupabaseKeyIsPublic(env.supabase.anonKey)

export const isSupabaseConfigured = env.supabase.configured

if (!isSupabaseConfigured && env.isDev && import.meta.env.MODE !== 'test') {
  console.warn(
    'Supabase no está configurado (faltan VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY). ' +
      'Las funciones que dependen de Supabase van a usar fallback local hasta que se configuren.',
  )
}

let supabaseClientPromise = null

// Los canales en vivo (catálogo, cupo, credenciales) no apuran: sin esto
// supabase-js (~200 KB sin comprimir) se bajaba y parseaba mientras se
// pintaba el checkout, y en un teléfono lento demoraba la primera
// interacción. El sondeo de cada pantalla cubre esos segundos.
const IDLE_TIMEOUT_MS = 3000
const IDLE_FALLBACK_MS = 1500

function afterPageIdle() {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve()
      return
    }
    const start = () => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(() => resolve(), { timeout: IDLE_TIMEOUT_MS })
      } else {
        window.setTimeout(resolve, IDLE_FALLBACK_MS)
      }
    }
    if (document.readyState === 'complete') start()
    else window.addEventListener('load', start, { once: true })
  })
}

/**
 * Singleton perezoso: @supabase/supabase-js pesa ~110 KB min y el browser sólo
 * lo necesita en acciones puntuales (canje OTP de staff, RPCs, subida de
 * comprobantes). El dynamic import lo mantiene fuera del chunk inicial;
 * la sesión persiste igual porque createClient usa localStorage al crearse.
 *
 * `whenIdle`: para suscripciones en vivo. Si nadie creó el cliente todavía,
 * espera a que la página termine de cargar y el navegador quede libre.
 */
export function getSupabaseClient({ whenIdle = false } = {}) {
  if (!isSupabaseConfigured) return Promise.resolve(null)
  if (whenIdle && !supabaseClientPromise) return afterPageIdle().then(() => getSupabaseClient())
  if (!supabaseClientPromise) {
    supabaseClientPromise = import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(env.supabase.url, env.supabase.anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      }),
    )
  }
  return supabaseClientPromise
}
