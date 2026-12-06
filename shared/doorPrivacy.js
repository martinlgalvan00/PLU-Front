/**
 * Lista offline de la puerta sin credenciales permanentes ni documentos.
 *
 * El token del QR de un atleta es de la persona (sirve en todos los torneos y
 * no vence) y el DNI es un dato personal: ninguno de los dos viaja en claro a
 * un teléfono de puerta. El servidor manda su huella SHA-256 con una sal por
 * evento y el puesto compara contra la huella de lo que leyó o tipeó. Una
 * lista robada no deja clonar QRs ni leer documentos de un vistazo.
 *
 * Límite honesto: un DNI tiene pocos valores posibles, así que su huella es
 * ofuscación y no secreto. Lo que protege de verdad la lista es que se borra
 * al cerrar o perder la sesión y que vence sola.
 *
 * Corre igual en Node (servidor) y en el navegador (puesto): usa WebCrypto.
 */

/**
 * v1: tokens de atleta y documentos como huellas; entradas en claro.
 * v2: también las entradas como huella (`qrHash`) y sin código dictado.
 */
export const DOOR_PRIVACY_VERSION = 2

/** Sal por evento: la misma huella no sirve para cruzar listas de torneos. */
export function doorPrivacySalt(eventSlug) {
  return `plu-door:v${DOOR_PRIVACY_VERSION}:${String(eventSlug ?? '').trim().toLowerCase()}`
}

/** Tokens opacos (UUID): sin espacios y en minúscula, como los guarda la base. */
export function normalizeDoorToken(value) {
  return String(value ?? '').trim().toLowerCase()
}

/** Documento: solo letras y números, en mayúscula ("12.345.678" = "12345678"). */
export function normalizeDoorDocument(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
}

/** Últimos cuatro caracteres para mostrar en la puerta ("···5678"). */
export function doorDocumentLast4(value) {
  const normalized = normalizeDoorDocument(value)
  return normalized ? normalized.slice(-4) : null
}

function webCrypto() {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto no está disponible en este entorno.')
  return subtle
}

/**
 * Huella hex de `sal:valor`. El valor tiene que venir normalizado con
 * `normalizeDoorToken` o `normalizeDoorDocument`; vacío devuelve null.
 */
export async function hashDoorValue(salt, normalizedValue) {
  if (!normalizedValue) return null
  const bytes = new TextEncoder().encode(`${salt}:${normalizedValue}`)
  const digest = await webCrypto().digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function hashDoorToken(salt, token) {
  return hashDoorValue(salt, normalizeDoorToken(token))
}

export function hashDoorDocument(salt, document) {
  return hashDoorValue(salt, normalizeDoorDocument(document))
}
