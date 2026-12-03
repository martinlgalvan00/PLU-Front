/**
 * Juego de credenciales de una misma entrada.
 *
 * Un tipo "Entrenador" emite dos QRs (Espectador + ENTRENADOR) con el mismo
 * `bundle_id`: son UNA entrada. En un pase de 1 día, el primer ingreso de
 * cualquiera de los dos fija el día de ambos (20271203100000). La puerta lo
 * decide en SQL; esto sólo da forma a lo que `get_ticket_by_qr_token` cuenta
 * del juego para que seguridad vea, al escanear uno, qué pasó con el otro.
 */

import { firstEntryDayWindow } from './ticketValidityPolicy.js'

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

function cleanText(value) {
  const text = String(value ?? '').trim()
  return text || null
}

/**
 * Normaliza el `bundle` del preview. Devuelve null para una entrada de un
 * solo QR (o un payload viejo sin juego), así la tarjeta no muestra nada.
 */
export function normalizeTicketBundle(raw) {
  if (!raw || typeof raw !== 'object') return null
  const credentials = (Array.isArray(raw.credentials) ? raw.credentials : []).map((item) => ({
    label: cleanText(item?.label) ?? '',
    current: item?.current === true,
    lastEntryAt: cleanText(item?.lastEntryAt),
    lastEntryGate: cleanText(item?.lastEntryGate),
  }))
  if (credentials.length < 2) return null

  const first = raw.firstEntry && typeof raw.firstEntry === 'object' ? raw.firstEntry : null
  const firstEntryAt = cleanText(first?.at)
  return {
    size: credentials.length,
    lockedDay: DAY_RE.test(String(raw.lockedDay ?? '')) ? raw.lockedDay : null,
    firstEntry: firstEntryAt
      ? { label: cleanText(first.label) ?? '', gate: cleanText(first.gate), at: firstEntryAt }
      : null,
    credentials,
  }
}

/** Las otras credenciales del juego: las que no se acaban de escanear. */
export function bundleSiblings(bundle) {
  return (bundle?.credentials ?? []).filter((item) => !item.current)
}

/**
 * Fecha `YYYY-MM-DD` del día fijado, como la lee la puerta ("sáb 12/12"). Se
 * ancla al mediodía de Argentina para que ninguna zona horaria la corra un día.
 */
export function formatBundleDay(day, locale = 'es-AR') {
  if (!DAY_RE.test(String(day ?? ''))) return ''
  const date = new Date(`${day}T12:00:00-03:00`)
  // Por partes: según la versión de ICU, es-AR separa con "-" o con "/".
  const parts = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    timeZone: 'America/Argentina/Buenos_Aires',
  }).formatToParts(date)
  const part = (type) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('weekday')} ${part('day')}/${part('month')}`.trim()
}

/**
 * Estado del juego de QRs como lo ve el comprador en "Mis entradas".
 *
 *  - `pick`:   pase de 1 día sin elegir ni usar. El primer ingreso fija el día.
 *  - `chosen`: pase de 1 día con jornada elegida, sin usar.
 *  - `today`:  el día quedó fijado hoy y queda algún QR por usar.
 *  - `done`:   el día quedó fijado hoy y ya entraron todos los QRs.
 *  - `past`:   el día fijado ya pasó.
 *  - `shared`: otro tipo de pase con varios QRs (cada uno abre su puesto).
 *
 * `credentials` son las entradas ya mapeadas de UN juego (`groupCredentialsByBundle`).
 * Devuelve null para una entrada de un solo QR. El día se resuelve en
 * Argentina, igual que la puerta.
 */
export function describeBuyerBundle(credentials = [], now = new Date()) {
  const list = Array.isArray(credentials) ? credentials.filter(Boolean) : []
  if (list.length < 2) return null
  const size = list.length
  const firstEntryDay = list.some((item) => item.validityMode === 'first_entry_day')
  if (!firstEntryDay) return { state: 'shared', size, day: null, entered: [], pending: [] }

  const entered = list.filter((item) => item.checkedInAt)
  const pending = list.filter((item) => !item.checkedInAt)
  const activations = list
    .map((item) => item.accessActivatedAt)
    .filter(Boolean)
    .sort()
  if (activations.length) {
    const window = firstEntryDayWindow(activations[0])
    const day = window?.day ?? null
    const clock = now instanceof Date ? now : new Date(now)
    if (window && clock.getTime() >= window.validUntil.getTime()) {
      return { state: 'past', size, day, entered, pending }
    }
    return { state: pending.length ? 'today' : 'done', size, day, entered, pending }
  }

  const chosen = list.find((item) => item.chosenDayId)
  const chosenDay = chosen
    ? (chosen.accessDays ?? []).find((day) => day?.id === chosen.chosenDayId) ?? chosen.accessDays?.[0]
    : null
  if (chosen && chosenDay?.date) {
    return { state: 'chosen', size, day: chosenDay.date, entered, pending }
  }
  return { state: 'pick', size, day: null, entered, pending }
}
