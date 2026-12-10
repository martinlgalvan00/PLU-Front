/**
 * Copia de la credencial y de las entradas guardada en este teléfono.
 *
 * Sin señal (el estadio, un sótano) la app no puede pedir la sesión y Mi QR /
 * Mis entradas quedan vacíos. Cada vez que se cargan con señal, se guarda acá
 * lo mínimo para mostrar el QR en la puerta: el texto del QR, el código
 * XXX-XXX para dictar, el nombre y el evento. Es lo mismo que ya lleva la
 * imagen descargada; nunca el DNI ni datos de pago.
 *
 * - Se borra al cerrar sesión (`clearOfflinePassCopy`).
 * - Vence sola a los COPY_TTL_MS de guardada: un teléfono prestado no muestra
 *   para siempre el QR de otra persona.
 * - Es de una sola cuenta: si guarda otra, la anterior se descarta entera.
 * - Si el QR rotó en otro dispositivo, la copia queda vieja y la puerta la
 *   rechaza: por eso la pantalla dice cuándo se guardó.
 */

import { HOLDER_CREDENTIAL_STATE, holderCredentialState } from './ticketHolderState.js'

const STORAGE_KEY = 'plu:offline-pass:v1'
export const COPY_TTL_MS = 14 * 24 * 60 * 60 * 1000
const MAX_TICKETS = 24
const listeners = new Set()

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    // Safari en modo privado puede negar el acceso: sin copia, como antes.
    return null
  }
}

function text(value, max = 200) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null
}

function readRaw() {
  const store = storage()
  if (!store) return null
  try {
    const parsed = JSON.parse(store.getItem(STORAGE_KEY) ?? 'null')
    return parsed && typeof parsed === 'object' && parsed.v === 1 ? parsed : null
  } catch {
    return null
  }
}

function writeRaw(value) {
  const store = storage()
  if (!store) return
  try {
    if (value) store.setItem(STORAGE_KEY, JSON.stringify(value))
    else store.removeItem(STORAGE_KEY)
  } catch {
    // Almacenamiento lleno o bloqueado: la copia es una ayuda, no un requisito.
  }
  for (const listener of listeners) listener()
}

function fresh(part, now) {
  const savedAt = Date.parse(part?.savedAt ?? '')
  return Number.isFinite(savedAt) && now - savedAt < COPY_TTL_MS && savedAt <= now + 60_000
}

function isoText(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value.slice(0, 40) : null
}

/**
 * ¿La entrada de la copia sigue abriendo la puerta ahora? La misma regla que
 * la billetera (`holderCredentialState`) con lo que se guardó con señal: un
 * pase de 1 día ya usado no se muestra el otro día, y nada vencido se muestra.
 * Lo que la copia no puede saber es un ingreso posterior a guardarla: por eso
 * el pase de 1 día sin día fijado lleva su aviso en la pantalla.
 */
export function offlineTicketIsLive(ticket, now = Date.now()) {
  const state = holderCredentialState(
    {
      validityMode: ticket?.validityMode ?? null,
      accessActivatedAt: ticket?.accessActivatedAt ?? null,
      validFrom: ticket?.validFrom ?? null,
      validUntil: ticket?.validUntil ?? null,
      // '' = se sabe que esta credencial no entró (la otra del juego pudo).
      checkedInAt: ticket?.entered ? (ticket.accessActivatedAt ?? 'entered') : null,
      checkIns: ticket?.entered ? undefined : [],
    },
    new Date(now),
  )
  return state === HOLDER_CREDENTIAL_STATE.LIVE
}

function sanitizeAthlete(athlete) {
  const qrText = text(athlete?.qrText, 600)
  if (!qrText) return null
  return {
    name: text(athlete.name),
    qrText,
    gateCode: text(athlete.gateCode, 12),
    memberCode: text(athlete.memberCode, 40),
    eventTitle: text(athlete.eventTitle),
  }
}

function sanitizeTicket(ticket) {
  const qrText = text(ticket?.qrText, 600)
  if (!qrText) return null
  return {
    id: text(String(ticket.id ?? ''), 80) ?? qrText.slice(0, 80),
    qrText,
    gateCode: text(ticket.gateCode, 12),
    ticketCode: text(ticket.ticketCode, 40),
    attendeeName: text(ticket.attendeeName),
    eventTitle: text(ticket.eventTitle),
    ticketTypeName: text(ticket.ticketTypeName),
    dayLabel: text(ticket.dayLabel),
    validityMode: text(ticket.validityMode, 40),
    accessActivatedAt: isoText(ticket.accessActivatedAt),
    validFrom: isoText(ticket.validFrom),
    validUntil: isoText(ticket.validUntil),
    entered: ticket.entered === true,
  }
}

/**
 * De quién es la copia: la cuenta de atleta o, para quien sólo compró
 * entradas, su email. Otra cuenta en el mismo teléfono reemplaza la copia.
 * @param {{ athleteId?: string, email?: string, id?: string } | null | undefined} account
 */
export function offlineCopyOwner(account) {
  const key = account?.athleteId ?? account?.email ?? account?.id ?? null
  return key ? String(key).trim().toLowerCase() : null
}

/**
 * Guarda una parte de la copia (`athlete` o `tickets`) sin tocar la otra.
 * `athlete: null` / `tickets: []` borran esa parte (ya no hay credencial o no
 * quedan entradas con QR). Omitirla la deja como estaba.
 * @param {{ owner: string, athlete?: object | null, tickets?: object[], now?: number }} input
 */
export function saveOfflinePassCopy({ owner, athlete, tickets, now = Date.now() }) {
  const ownerKey = text(owner, 200)
  if (!ownerKey) return
  const current = readRaw()
  const base = current?.owner === ownerKey ? current : { v: 1, owner: ownerKey, athlete: null, tickets: null }
  const savedAt = new Date(now).toISOString()
  const next = { ...base }
  if (athlete !== undefined) {
    const clean = athlete ? sanitizeAthlete(athlete) : null
    next.athlete = clean ? { ...clean, savedAt } : null
  }
  if (tickets !== undefined) {
    const items = (Array.isArray(tickets) ? tickets : [])
      .map(sanitizeTicket)
      .filter(Boolean)
      .slice(0, MAX_TICKETS)
    next.tickets = items.length ? { items, savedAt } : null
  }
  if (!next.athlete && !next.tickets) {
    if (current) writeRaw(null)
    return
  }
  const changed = JSON.stringify(stripSavedAt(next)) !== JSON.stringify(stripSavedAt(current))
  // La hora se renueva aunque no cambie nada: "guardada a las…" dice la última
  // vez que se confirmó con señal. Sólo se avisa a la pantalla si cambió algo.
  const store = storage()
  if (!store) return
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    return
  }
  if (changed) for (const listener of listeners) listener()
}

function stripSavedAt(copy) {
  if (!copy) return null
  return {
    owner: copy.owner,
    athlete: copy.athlete ? { ...copy.athlete, savedAt: undefined } : null,
    tickets: copy.tickets ? copy.tickets.items : null,
  }
}

/**
 * La copia vigente, o null. Las partes vencidas no se devuelven.
 * @returns {{ athlete: object | null, tickets: object[], savedAt: string | null } | null}
 */
export function readOfflinePassCopy(now = Date.now()) {
  const copy = readRaw()
  if (!copy) return null
  const athlete = copy.athlete && fresh(copy.athlete, now) ? copy.athlete : null
  const tickets = (copy.tickets && fresh(copy.tickets, now) ? copy.tickets.items ?? [] : []).filter(
    (ticket) => offlineTicketIsLive(ticket, now),
  )
  if (!athlete && !tickets.length) return null
  const times = [athlete?.savedAt, tickets.length ? copy.tickets.savedAt : null]
    .filter(Boolean)
    .sort()
  return { athlete, tickets, savedAt: times.at(-1) ?? null }
}

export function clearOfflinePassCopy() {
  if (readRaw()) writeRaw(null)
}

/** Para que el aviso aparezca o desaparezca sin recargar. */
export function subscribeOfflinePassCopy(listener) {
  listeners.add(listener)
  const onStorage = (event) => {
    if (event.key === STORAGE_KEY) listener()
  }
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
  }
}
