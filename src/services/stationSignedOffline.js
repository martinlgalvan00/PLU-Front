import { createStore, del, get, set } from 'idb-keyval'
import { apiRequest } from '../lib/api.js'
import { CHECKIN_SYNC } from '../lib/checkinSyncConfig.js'
import { doorDate } from '../lib/doorClock.js'
import { normalizeSignedCredentialText } from '../../shared/ticketCredential.js'
import { withBundleSibling } from '../lib/offlineCheckinDb.js'
import {
  SIGNED_OFFLINE_STATE,
  acceptSignedManifest,
  evaluateSignedTicketOffline,
  indexManifestTickets,
  registryFromKeySet,
} from './signedTicketOffline.js'

/**
 * stationSignedOffline.js — PLU ARG
 *
 * El QR firmado (PT1) en el puesto de Seguridad sin señal. Con señal el
 * puesto baja dos cosas y las guarda en el teléfono:
 *   - las claves PÚBLICAS de verificación (`GET /api/ticket-credentials/keys`);
 *   - el estado del último manifiesto firmado que aceptó (secuencia, revisión,
 *     a qué hora describe las entradas y hasta cuándo vale).
 * Sin señal, un PT1 se juzga contra eso y contra la lista guardada. Sin un
 * manifiesto verificado vigente el PT1 no se evalúa: se deriva (falla
 * cerrado). Nada de esto acredita: la cola y el servidor siguen decidiendo.
 */

const store = createStore('plu-signed-offline', 'kv')
const KEYSET_KEY = 'keyset'
const MANIFEST_KEY = (eventSlug) => `manifest:${eventSlug}`

let registryMemo = { source: null, registry: null }
const manifestIndexMemo = new WeakMap()

/** Las claves cambian muy de vez en cuando: se reusan las guardadas si la red falla. */
async function refreshKeySet() {
  try {
    const keySet = await apiRequest('/api/ticket-credentials/keys', {
      timeoutMs: CHECKIN_SYNC.doorRequestTimeoutMs,
    })
    // Valida antes de guardar: una respuesta rara no pisa claves buenas.
    registryFromKeySet(keySet)
    await set(KEYSET_KEY, keySet, store)
    return keySet
  } catch (error) {
    // 503 = el servidor no tiene verificación configurada: no hay claves que conservar.
    if (error?.status === 503) {
      await del(KEYSET_KEY, store)
      return null
    }
    return (await get(KEYSET_KEY, store)) ?? null
  }
}

function registryFor(keySet) {
  if (!keySet) return null
  if (registryMemo.source !== keySet) {
    registryMemo = { source: keySet, registry: registryFromKeySet(keySet) }
  }
  return registryMemo.registry
}

/**
 * Llamar con la lista recién bajada (no con un 304), antes de reemplazar la
 * guardada. Devuelve si el PT1 quedó habilitado sin señal para este evento.
 * Si la firma falta, no verifica o es un retroceso, el estado queda
 * inutilizable: la lista se sigue guardando para los QR de siempre, pero un
 * PT1 sin señal se deriva hasta la próxima lista verificada.
 *
 * La marca de agua ({sequence, revision}) NO se borra en un rechazo: si se
 * borraba, el segundo reenvío del mismo manifiesto viejo ya no tenía contra
 * qué compararse y entraba (auditoría fase 04).
 */
async function invalidateManifest(eventSlug, previous) {
  const sequence = Number(previous?.sequence)
  if (!Number.isFinite(sequence)) {
    await del(MANIFEST_KEY(eventSlug), store)
    return
  }
  await set(MANIFEST_KEY(eventSlug), { sequence, revision: previous.revision ?? null, usable: false }, store)
}

export async function acceptStationManifest(eventSlug, response) {
  let previous = null
  try {
    previous = await get(MANIFEST_KEY(eventSlug), store)
    if (!response?.manifestSignature) {
      await invalidateManifest(eventSlug, previous)
      return { ok: false, reason: 'unsigned' }
    }
    const keySet = await refreshKeySet()
    const registry = registryFor(keySet)
    if (!registry) {
      await invalidateManifest(eventSlug, previous)
      return { ok: false, reason: 'no_keys' }
    }
    const result = await acceptSignedManifest(response, {
      registry,
      eventSlug,
      previous: previous ?? null,
      now: doorDate(),
    })
    if (!result.ok) {
      await invalidateManifest(eventSlug, previous)
      return { ok: false, reason: result.reason }
    }
    // La excepción de "misma revisión" acepta una secuencia apenas menor
    // (relojes de dos instancias): la marca de agua nunca baja.
    const previousSequence = Number(previous?.sequence)
    const sequence = Number.isFinite(previousSequence)
      ? Math.max(previousSequence, result.accepted.sequence)
      : result.accepted.sequence
    await set(
      MANIFEST_KEY(eventSlug),
      { ...result.accepted, sequence, usable: true, statusAsOf: result.statusAsOf, expiresAt: result.expiresAt },
      store,
    )
    return { ok: true, reason: null }
  } catch {
    await invalidateManifest(eventSlug, previous).catch(() => {})
    return { ok: false, reason: 'storage_failed' }
  }
}

// Por arreglo de filas: las marcas de ingreso local se escriben en las mismas
// filas (no las reemplazan), así que el índice no queda viejo.
function manifestIndexFor(allowlist) {
  const rows = allowlist?.tickets
  if (!Array.isArray(rows)) return new Map()
  let index = manifestIndexMemo.get(rows)
  if (!index) {
    index = indexManifestTickets(rows)
    manifestIndexMemo.set(rows, index)
  }
  return index
}

/**
 * Juzga un PT1 sin señal contra la lista guardada (`allowlist`, la vista de
 * offlineCheckinDb con las marcas de ingreso local). Devuelve:
 *   - `{ outcome: 'offline_credential_invalid' }` firma inválida, clave
 *     revocada o vencida, credencial reemplazada;
 *   - `{ outcome: 'offline_not_found' }` auténtica pero no figura en la lista
 *     (posterior a la descarga), o el teléfono no tiene manifiesto verificado;
 *   - `{ found, signedCredential }` la fila de la lista, para seguir con el
 *     mismo veredicto que el resto de las entradas.
 * El evento lo ata el manifiesto: es la lista firmada de ESTE evento, así
 * que una entrada de otro evento no figura y se deriva.
 */
export async function judgeSignedTicketOffline(eventSlug, code, allowlist) {
  const [keySet, manifest] = await Promise.all([
    get(KEYSET_KEY, store).catch(() => null),
    get(MANIFEST_KEY(eventSlug), store).catch(() => null),
  ])
  const now = doorDate()
  const expiresAt = Date.parse(manifest?.expiresAt ?? '')
  let registry = null
  try {
    registry = registryFor(keySet)
  } catch {
    registry = null
  }
  if (!registry || !manifest || manifest.usable === false || !Number.isFinite(expiresAt) || now.getTime() > expiresAt) {
    return { outcome: 'offline_not_found', reason: 'no_verified_manifest' }
  }

  const result = await evaluateSignedTicketOffline(code, {
    registry,
    eventId: null,
    manifestIndex: manifestIndexFor(allowlist),
    statusAsOf: manifest.statusAsOf ?? null,
    now,
  })
  switch (result.state) {
    case SIGNED_OFFLINE_STATE.INVALID:
    case SIGNED_OFFLINE_STATE.SUPERSEDED:
      return { outcome: 'offline_credential_invalid', reason: result.reason }
    case SIGNED_OFFLINE_STATE.SIGNED_UNKNOWN:
      return { outcome: 'offline_not_found', reason: result.reason }
    default:
      // Vigente, ya usada o no habilitada: lo dice el mismo veredicto que el
      // resto de las entradas (zona, jornada, ingreso local en este teléfono).
      return {
        found: withBundleSibling(allowlist, { kind: 'ticket', entry: result.entry }, now),
        signedCredential: normalizeSignedCredentialText(code),
      }
  }
}

/** Para tests y para cerrar sesión: el estado no identifica personas, pero no sobrevive al puesto. */
export async function forgetStationSignedOffline(eventSlug) {
  registryMemo = { source: null, registry: null }
  if (eventSlug) await del(MANIFEST_KEY(eventSlug), store)
}
