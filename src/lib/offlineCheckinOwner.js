/**
 * offlineCheckinOwner.js — PLU ARG
 *
 * Qué cuenta tiene la sesión abierta en este teléfono, para la cola de
 * ingresos sin señal (offlineCheckinDb.js / offlineCheckinSync.js). El motor
 * del servidor es idempotente por (clave, actor): un ingreso que registró la
 * cuenta A y sale con la sesión de B es, para el servidor, otro pedido de otro
 * actor. Por eso cada ingreso encolado guarda su dueño y sólo lo manda él.
 *
 * Lo fija `setSession` de useAppData (login, restauración y logout). Sin
 * dependencias: lo importa el bundle principal sin arrastrar IndexedDB.
 */

let currentOwner = null

/** Recibe la sesión (o su id). `null` = nadie con sesión. */
export function setOfflineCheckinOwner(sessionOrId) {
  const raw =
    sessionOrId && typeof sessionOrId === 'object' ? sessionOrId.id : sessionOrId
  currentOwner = raw == null || raw === '' ? null : String(raw)
}

export function getOfflineCheckinOwner() {
  return currentOwner
}

/**
 * ¿Puede mandar este ingreso la cuenta `owner`? El suyo sí. Uno sin dueño
 * (encolado antes de que la cola tuviera dueño) también: al sincronizar se lo
 * adopta quien lo manda (ver `adoptUnownedCheckins`). El de otra cuenta, no.
 */
export function isQueuedForOwner(entry, owner = currentOwner) {
  const entryOwner = entry?.ownerId ?? null
  return entryOwner === null || entryOwner === owner
}

/** Ingreso de otra cuenta: queda retenido para su dueño. */
export function isHeldForOtherOwner(entry, owner = currentOwner) {
  const entryOwner = entry?.ownerId ?? null
  return entryOwner !== null && entryOwner !== owner
}
