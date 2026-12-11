/**
 * stationDniCode.js — PLU ARG
 *
 * Búsqueda por DNI en el puesto de Seguridad: la tercera vía cuando el QR no
 * se lee y el código XXX-XXX tampoco sirve (decisión del usuario del
 * 10/12/2026, revierte la de b1854942 con resguardos).
 *
 * El puesto no pide una lista de candidatos: manda `DNI:<número>` por la misma
 * ruta del escaneo (`POST /api/tickets/checkin/station`) y el servidor elige la
 * credencial de ESTE evento que sirve en esa puerta. La respuesta es la misma
 * ficha que la de un QR, sin DNI, y el ingreso pasa por el mismo control de
 * pago, día, zona y uso único.
 *
 * Solo el número completo: 7 u 8 dígitos (con o sin puntos). Nada de
 * búsquedas parciales ni por nombre.
 */

export const STATION_DNI_PREFIX = 'DNI:'

/** Cómo llegó el número: tipeado o leído del código de barras del documento. */
export const STATION_DNI_VIA = Object.freeze(['typed', 'barcode'])

const DNI_DIGITS = /^\d{7,8}$/

/** Los dígitos de un DNI tipeado ("30.123.456" → "30123456"), o null. */
export function normalizeDni(raw) {
  const text = String(raw ?? '').trim()
  if (!text || !/^[\d.\s-]+$/.test(text)) return null
  const digits = text.replace(/\D/g, '')
  return DNI_DIGITS.test(digits) ? digits : null
}

/** El texto que el puesto manda como "código": `DNI:30123456`. */
export function buildStationDniCode(raw, via = 'typed') {
  const digits = normalizeDni(raw)
  if (!digits) return null
  return via === 'barcode' ? `${STATION_DNI_PREFIX}${digits}:barcode` : `${STATION_DNI_PREFIX}${digits}`
}

/** `{ dni, via }` si el código es una búsqueda por DNI del puesto, o null. */
export function parseStationDniCode(raw) {
  const match = /^DNI:([\d.\s-]+?)(?::(typed|barcode))?$/i.exec(String(raw ?? '').trim())
  if (!match) return null
  const dni = normalizeDni(match[1])
  return dni ? { dni, via: match[2]?.toLowerCase() === 'barcode' ? 'barcode' : 'typed' } : null
}

/** "30123456" → "30.123.456", para mostrarlo mientras se tipea. */
export function formatDni(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '').slice(0, 8)
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

/**
 * El DNI para comparar: sólo dígitos y sin ceros adelante ("07.123.456" y
 * "7123456" son el mismo documento). null si no queda un número de 6 a 8
 * cifras.
 */
export function canonicalDni(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '').replace(/^0+/, '')
  return /^\d{6,8}$/.test(digits) ? digits : null
}

function dottedDni(digits) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

/**
 * Las formas en que el mismo DNI puede estar guardado (con puntos, espacios,
 * guiones o un cero adelante), para buscarlo con un `in` exacto que use el
 * índice. Quien llama vuelve a comparar con `canonicalDni`.
 */
export function dniStorageVariants(raw) {
  const canonical = canonicalDni(raw)
  if (!canonical) return []
  const bases = new Set([canonical])
  for (let padded = canonical; padded.length < 8; ) {
    padded = `0${padded}`
    bases.add(padded)
  }
  const variants = new Set()
  for (const base of bases) {
    const dotted = dottedDni(base)
    variants.add(base)
    variants.add(dotted)
    variants.add(dotted.replace(/\./g, ' '))
    variants.add(dotted.replace(/\./g, '-'))
  }
  return [...variants]
}
