/**
 * Fallas de conexión de Prisma en las que la consulta NUNCA llegó a correr:
 * no se pudo abrir la conexión (P1001/P1002, o el cliente no arrancó) o se
 * agotó la espera de una conexión libre del pool (P2024). Reintentarlas no
 * duplica nada, ni siquiera una escritura.
 *
 * 12/12, Pitbull: el puesto de seguridad veía "Error interno" al iniciar
 * sesión de a ratos. Con `connection_limit=1` por instancia (Vercel + base
 * Nano), un pico de escaneos deja la primera consulta de una instancia sin
 * conexión y la request entera caía como 500.
 */
const TRANSIENT_CODES = new Set(['P1001', 'P1002', 'P2024'])

export function isTransientPrismaError(error) {
  if (!error || typeof error !== 'object') return false
  if (error.name === 'PrismaClientInitializationError') return true
  return TRANSIENT_CODES.has(error.code) || TRANSIENT_CODES.has(error.errorCode)
}

const DEFAULT_DELAYS_MS = [250, 750]

/** Corre `operation` y la repite ante una falla transitoria, con espera creciente. */
export async function withPrismaRetry(operation, { delaysMs = DEFAULT_DELAYS_MS, sleep } = {}) {
  const wait = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      if (!isTransientPrismaError(error) || attempt >= delaysMs.length) throw error
      await wait(delaysMs[attempt])
    }
  }
}
