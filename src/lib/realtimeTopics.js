/**
 * realtimeTopics.js — PLU ARG
 *
 * Un canal de Supabase Realtime por tópico, compartido por todos los que lo
 * escuchan en la pestaña.
 *
 * Por qué: `supabase.channel(topic)` devuelve el MISMO canal si el tópico ya
 * existe. Sin este registro, en la página de Seguridad la lista de la puerta,
 * el pulso y el operativo en vivo usan el mismo `event-checkin:<slug>`:
 *   - el segundo `subscribe()` no hace nada y nunca avisa "SUBSCRIBED" (el
 *     tablero se creía desconectado y sondeaba de más);
 *   - el primero que se desmonta hace `removeChannel` y deja sin avisos en vivo
 *     a los demás (salir de Métricas apagaba el vivo de la puerta).
 *
 * Acá cada tópico tiene una sola suscripción con un listener comodín; los
 * avisos y los cambios de estado se reparten a cada oyente, y el canal se
 * cierra cuando se va el último (con una espera corta: cambiar de pestaña o el
 * doble montaje de React no lo cierran y lo reabren).
 */

import { getSupabaseClient } from './supabaseClient.js'

const RELEASE_DELAY_MS = 1_500

/** @type {Map<string, Entry>} */
const topics = new Map()

/**
 * @typedef {{
 *   listeners: Set<Listener>,
 *   status: string | null,
 *   client: any,
 *   channel: any,
 *   releaseTimer: ReturnType<typeof setTimeout> | null,
 *   disposed: boolean,
 * }} Entry
 * @typedef {{ onEvent?: (event: string, message: any) => void, onStatus?: (status: string) => void }} Listener
 */

function notifyStatus(entry, status) {
  entry.status = status
  for (const listener of [...entry.listeners]) {
    try {
      listener.onStatus?.(status)
    } catch {
      // Un oyente roto no corta a los demás.
    }
  }
}

function open(topic) {
  /** @type {Entry} */
  const entry = { listeners: new Set(), status: null, client: null, channel: null, releaseTimer: null, disposed: false }
  topics.set(topic, entry)
  void getSupabaseClient({ whenIdle: true })
    .then((client) => {
      if (entry.disposed) return
      if (!client) {
        notifyStatus(entry, 'CHANNEL_ERROR')
        return
      }
      entry.client = client
      entry.channel = client
        .channel(topic, { config: { broadcast: { self: false } } })
        .on('broadcast', { event: '*' }, (message) => {
          const event = message?.event
          if (!event) return
          for (const listener of [...entry.listeners]) {
            try {
              listener.onEvent?.(event, message)
            } catch {
              // Idem: un oyente roto no corta a los demás.
            }
          }
        })
        .subscribe((status) => {
          if (!entry.disposed) notifyStatus(entry, status)
        })
    })
    .catch(() => {
      if (!entry.disposed) notifyStatus(entry, 'CHANNEL_ERROR')
    })
  return entry
}

function close(topic, entry) {
  entry.disposed = true
  if (topics.get(topic) === entry) topics.delete(topic)
  if (entry.client && entry.channel) void entry.client.removeChannel(entry.channel)
}

/**
 * Escucha un tópico. `onEvent(nombre, mensaje)` recibe cada aviso del tópico
 * (el oyente filtra los que le importan); `onStatus` recibe los estados de la
 * suscripción y, si el canal ya estaba conectado, un "SUBSCRIBED" apenas se
 * suma. Devuelve la función para dejar de escuchar.
 *
 * @param {string} topic
 * @param {Listener} listener
 * @returns {() => void}
 */
export function subscribeTopic(topic, listener) {
  let entry = topics.get(topic)
  if (!entry) entry = open(topic)
  if (entry.releaseTimer) {
    clearTimeout(entry.releaseTimer)
    entry.releaseTimer = null
  }
  const own = { ...listener }
  entry.listeners.add(own)
  if (entry.status === 'SUBSCRIBED') {
    const current = entry
    queueMicrotask(() => {
      if (current.listeners.has(own) && current.status === 'SUBSCRIBED') own.onStatus?.('SUBSCRIBED')
    })
  }

  let left = false
  return () => {
    if (left) return
    left = true
    const current = topics.get(topic)
    if (!current || current !== entry) return
    current.listeners.delete(own)
    if (current.listeners.size > 0 || current.releaseTimer) return
    current.releaseTimer = setTimeout(() => {
      current.releaseTimer = null
      if (current.listeners.size === 0) close(topic, current)
    }, RELEASE_DELAY_MS)
  }
}

/** Solo para tests. */
export function __resetRealtimeTopics() {
  for (const [topic, entry] of topics) {
    if (entry.releaseTimer) clearTimeout(entry.releaseTimer)
    close(topic, entry)
  }
  topics.clear()
}

/** Solo para tests: cuántos canales abiertos hay. */
export function __openTopicCount() {
  return topics.size
}
