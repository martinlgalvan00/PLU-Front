import { apiGet, apiPost } from '../lib/api.js'

/**
 * officialDocumentService.js — PLU ARG
 *
 * Documentos oficiales verificables (server/routes/documents.js). El atleta
 * pide los suyos; cualquiera verifica un código; el panel lista y revoca.
 */

export const OFFICIAL_DOCUMENT_KINDS = Object.freeze([
  'registration_certificate',
  'accreditation_certificate',
  'participation_certificate',
  'membership_certificate',
])

export function fetchMyOfficialDocuments() {
  return apiGet('/api/documents/me')
}

export function issueMyOfficialDocument({ kind, registrationId }) {
  return apiPost('/api/documents/me', registrationId ? { kind, registrationId } : { kind })
}

const CODE_ALPHABET = /^[0-9A-HJKMNP-TV-Z]{16}$/

/** Misma normalización que el servidor: guiones, espacios y letras ambiguas. */
export function normalizeDocumentCode(input) {
  const code = String(input ?? '')
    .slice(0, 64)
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
  return CODE_ALPHABET.test(code) ? code : null
}

/**
 * Verificación pública. Un 404 es una respuesta (no existe), no un error
 * técnico: se devuelve `{ status: 'not_found' }` para que la pantalla lo
 * distinga de "no se pudo consultar".
 */
export async function verifyOfficialDocument(code) {
  const normalized = normalizeDocumentCode(code)
  if (!normalized) return { status: 'not_found' }
  try {
    return await apiGet(`/api/documents/verify/${normalized}`)
  } catch (error) {
    if (error?.status === 404) return { status: 'not_found' }
    throw error
  }
}

export function fetchEventOfficialDocuments(eventSlug) {
  return apiGet(`/api/documents/admin/events/${encodeURIComponent(eventSlug)}`)
}

export function revokeOfficialDocument(id, reason) {
  return apiPost(`/api/documents/admin/${encodeURIComponent(id)}/revoke`, { reason })
}

export function registerContingencyList(eventSlug, payload) {
  return apiPost(
    `/api/documents/admin/events/${encodeURIComponent(eventSlug)}/contingency-lists`,
    payload,
  )
}

/** Lee `/verificar` o `/verificar/:código` de la URL actual. */
export function readVerifyDocumentRoute(location = typeof window === 'undefined' ? null : window.location) {
  const match = /^\/verificar(?:\/([^/?#]{1,64}))?\/?$/.exec(location?.pathname ?? '')
  if (!match) return null
  let code = ''
  try {
    code = match[1] ? decodeURIComponent(match[1]) : ''
  } catch {
    code = ''
  }
  return { code }
}
