/**
 * durableStorage.js — PLU ARG
 *
 * Almacenamiento persistente para la cola de la puerta (offlineCheckinDb.js).
 */

/**
 * Pide al navegador que no borre IndexedDB por falta de espacio. Sin esto, la
 * cola de ingresos sin señal vive en almacenamiento "best effort": Chrome y
 * Safari pueden desalojarla bajo presión de disco sin avisar. Es una sola
 * pregunta por carga: el resultado no cambia mientras la página vive.
 *
 * Devuelve `persisted`: true (concedido), false (negado: el navegador puede
 * desalojar) o null (la API no existe, p. ej. Safari viejo o un contexto sin
 * HTTPS). Nunca falla: la puerta sigue igual con cualquiera de los tres.
 * Chrome lo concede solo a sitios instalados o con interacción frecuente;
 * Safari, en la app instalada en la pantalla de inicio.
 */
let durableStorage = null
export function requestDurableStorage() {
  if (durableStorage) return durableStorage
  const storage = globalThis.navigator?.storage
  durableStorage = (async () => {
    if (typeof storage?.persist !== 'function') return { persisted: null }
    try {
      const already = typeof storage.persisted === 'function' ? await storage.persisted() : false
      return { persisted: already || (await storage.persist()) }
    } catch {
      return { persisted: false }
    }
  })()
  return durableStorage
}
