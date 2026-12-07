import { randomBytes, randomUUID } from 'node:crypto'
import { canonicalJson } from '../../lib/documentSigning.js'

/**
 * officialDocuments.js — PLU ARG
 *
 * Reglas puras de los documentos oficiales: qué se puede emitir y cuándo,
 * qué datos lleva cada uno y qué muestra la verificación pública. Sin base:
 * el repositorio (`supabaseOfficialDocumentRepository.js`) lee y escribe, y
 * esto decide. Se testea entero sin Supabase.
 *
 * Cada documento certifica un hecho en un momento; ninguno es un pase de
 * ingreso. El certificado de inscripción dice que la inscripción estaba
 * confirmada cuando se emitió; la puerta sigue validando el estado actual.
 */

export const DOCUMENT_KINDS = Object.freeze([
  'registration_certificate',
  'accreditation_certificate',
  'participation_certificate',
  'membership_certificate',
  'contingency_list',
])

/** Los que pide el propio atleta desde su cuenta, por inscripción. */
export const ATHLETE_EVENT_KINDS = Object.freeze([
  'registration_certificate',
  'accreditation_certificate',
  'participation_certificate',
])

// Crockford base32: sin I, L, O ni U para que no se confundan al dictar.
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const VERIFICATION_CODE_LENGTH = 16

/** 80 bits al azar: probar códigos para recorrer el padrón no es viable. */
export function generateVerificationCode(bytes = randomBytes(10)) {
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += CROCKFORD[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  return output.slice(0, VERIFICATION_CODE_LENGTH)
}

/**
 * Normaliza lo que alguien tipea o lee del papel: mayúsculas, sin guiones ni
 * espacios, y las letras ambiguas a su dígito (I/L→1, O→0). Devuelve null si
 * no tiene la forma de un código.
 */
export function normalizeVerificationCode(input) {
  const raw = String(input ?? '')
  if (raw.length > 64) return null
  const code = raw
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0')
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(code) ? code : null
}

/** "ABCD-EFGH-JKMN-PQRS": de a cuatro, para leer y dictar. */
export function formatVerificationCode(code) {
  return String(code ?? '').replace(/(.{4})(?=.)/g, '$1-')
}

/** "N.º 000123": el número correlativo impreso. */
export function formatDocumentSerial(serial) {
  const value = Number(serial)
  return Number.isSafeInteger(value) && value > 0 ? String(value).padStart(6, '0') : ''
}

/**
 * Nombre recortado para la verificación pública: el nombre de pila entero y
 * las iniciales del resto. Quien tiene el papel en la mano compara contra el
 * nombre completo impreso; quien tenga solo el código no se lleva el apellido.
 */
export function maskHolderName(fullName) {
  const parts = String(fullName ?? '')
    .normalize('NFC')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return ''
  const [first, ...rest] = parts
  return [first, ...rest.map((part) => `${part.charAt(0).toLocaleUpperCase('es')}.`)].join(' ')
}

/** Últimos 3 dígitos del documento: alcanza para cotejar sin publicar el DNI. */
export function documentSuffix(documentId) {
  const digits = String(documentId ?? '').replace(/[^0-9A-Za-z]/g, '')
  return digits.length >= 3 ? digits.slice(-3) : ''
}

function toTime(value) {
  const time = value ? Date.parse(value) : NaN
  return Number.isFinite(time) ? time : null
}

/**
 * Qué documentos de evento puede pedir el atleta para una inscripción, y por
 * qué no los otros. `checkIn` es el primer ingreso registrado (o null).
 *
 *  - Inscripción: la inscripción está confirmada.
 *  - Acreditación: además entró al menos una vez (hay check-in).
 *  - Participación: además el evento ya terminó.
 */
export function eventDocumentEligibility({ registration, event, checkIn, now = new Date() }) {
  const confirmed = registration?.status === 'confirmada'
  const accredited = confirmed && Boolean(checkIn?.scanned_at ?? checkIn?.scannedAt)
  const endsAt = toTime(event?.ends_at ?? event?.endsAt)
  const ended = endsAt !== null && endsAt <= now.getTime()
  return {
    registration_certificate: confirmed ? { ok: true } : { ok: false, reason: 'not_confirmed' },
    accreditation_certificate: accredited
      ? { ok: true }
      : { ok: false, reason: confirmed ? 'not_accredited' : 'not_confirmed' },
    participation_certificate:
      accredited && ended
        ? { ok: true }
        : {
            ok: false,
            reason: !confirmed ? 'not_confirmed' : !accredited ? 'not_accredited' : 'event_not_ended',
          },
  }
}

function eventSnapshot(event) {
  return {
    slug: event?.slug ?? null,
    title: String(event?.title ?? '').trim(),
    startsAt: event?.starts_at ?? event?.startsAt ?? null,
    endsAt: event?.ends_at ?? event?.endsAt ?? null,
    venue: String(event?.venue ?? '').trim() || null,
    location: String(event?.location ?? '').trim() || null,
  }
}

function holderSnapshot(athlete) {
  return {
    fullName: String(athlete?.full_name ?? athlete?.fullName ?? '').trim(),
    documentSuffix: documentSuffix(athlete?.document_id ?? athlete?.documentId),
  }
}

/** Datos mínimos que quedan grabados (y firmados) en un documento de evento. */
export function buildEventDocumentSnapshot({ kind, event, registration, athlete, checkIn }) {
  const snapshot = {
    event: eventSnapshot(event),
    holder: holderSnapshot(athlete),
    registration: {
      division: String(registration?.division ?? '').trim() || null,
      category: String(registration?.category ?? '').trim() || null,
      statusAtIssue: registration?.status ?? null,
    },
  }
  if (kind !== 'registration_certificate') {
    snapshot.accreditation = {
      firstCheckInAt: checkIn?.scanned_at ?? checkIn?.scannedAt ?? null,
      gate: String(checkIn?.gate ?? '').trim() || null,
    }
  }
  return snapshot
}

export function buildMembershipSnapshot({ athlete, membership }) {
  return {
    holder: holderSnapshot(athlete),
    membership: {
      memberCode: String(membership?.member_code ?? membership?.memberCode ?? '').trim() || null,
      startDate: membership?.start_date ?? membership?.startDate ?? null,
      expirationDate: membership?.expiration_date ?? membership?.expirationDate ?? null,
      statusAtIssue: membership?.status ?? null,
    },
  }
}

/**
 * Listado de contingencia: no lleva personas, solo qué cubre (partición),
 * cuántas filas, el corte de datos y la huella SHA-256 de las filas impresas.
 * Con la huella se puede comprobar después que una copia no se editó.
 */
export function buildContingencyListSnapshot({ event, partition, rowCount, digest, cutoffAt }) {
  return {
    event: eventSnapshot(event),
    partition: {
      key: partition.key,
      label: partition.label,
      from: partition.from ?? null,
      to: partition.to ?? null,
    },
    rowCount,
    digest,
    cutoffAt,
  }
}

/** Partición de un listado: todo el padrón o un rango de iniciales A–Z. */
export function normalizeListPartition(input) {
  const from = String(input?.from ?? '')
    .trim()
    .toUpperCase()
  const to = String(input?.to ?? '')
    .trim()
    .toUpperCase()
  if (!from && !to) return { key: 'all', label: 'A-Z', from: null, to: null }
  if (!/^[A-Z]$/.test(from) || !/^[A-Z]$/.test(to) || from > to) return null
  return { key: `${from}-${to}`, label: `${from}-${to}`, from, to }
}

/**
 * Número de listado legible y estable, que también usa la digitalización de
 * planillas en papel como referencia de origen: `LST-<slug>-<partición>-v<k>`.
 */
export function contingencyListReference({ eventSlug, partitionKey, version }) {
  const slug = String(eventSlug ?? 'evento')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
  const part = partitionKey === 'all' ? 'AZ' : String(partitionKey).replace('-', '')
  return `LST-${slug}-${part}-v${version}`
}

export function subjectKeyFor({ kind, registrationId, membershipId, eventId, partitionKey }) {
  if (kind === 'membership_certificate') return `membership:${membershipId}`
  if (kind === 'contingency_list') return `list:${eventId}:${partitionKey}`
  return `registration:${registrationId}:${kind}`
}

/**
 * Arma la fila a emitir y el payload que se firma. El payload no lleva datos
 * de la persona más allá del snapshot mínimo y se firma tal cual se guarda.
 */
export function prepareOfficialDocument({
  signer,
  kind,
  subjectKey,
  version = 1,
  eventId = null,
  registrationId = null,
  athleteId = null,
  snapshot,
  issuedBy,
  now = new Date(),
  id = randomUUID(),
  verificationCode = generateVerificationCode(),
}) {
  if (!DOCUMENT_KINDS.includes(kind)) throw new TypeError(`Tipo de documento desconocido: ${kind}`)
  const issuedAt = now.toISOString()
  const payload = {
    typ: 'plu.official_document',
    id,
    code: verificationCode,
    kind,
    ver: version,
    sub: subjectKey,
    evt: eventId,
    iat: issuedAt,
    data: snapshot,
  }
  const { token, kid } = signer.sign(payload)
  return {
    id,
    verification_code: verificationCode,
    kind,
    subject_key: subjectKey,
    version,
    event_id: eventId,
    registration_id: registrationId,
    athlete_id: athleteId,
    snapshot,
    key_id: kid,
    signed_token: token,
    issued_at: issuedAt,
    issued_by: issuedBy,
  }
}

/**
 * Verifica la firma de una fila guardada y que lo firmado sea exactamente lo
 * que dice la fila: un snapshot editado en la base (sin la clave privada) da
 * `content_mismatch` aunque el token sea auténtico.
 */
export function verifyStoredDocument(signer, document) {
  const result = signer.verify(document?.signed_token)
  if (!result.ok) return result
  const payload = result.payload
  const matches =
    payload.typ === 'plu.official_document' &&
    payload.id === document.id &&
    payload.code === document.verification_code &&
    payload.kind === document.kind &&
    payload.ver === document.version &&
    payload.sub === document.subject_key &&
    result.kid === document.key_id &&
    canonicalJson(payload.data ?? null) === canonicalJson(document.snapshot ?? null)
  return matches ? { ok: true, kid: result.kid } : { ok: false, reason: 'content_mismatch' }
}

/**
 * Estado del sujeto hoy, para avisar si el documento ya no refleja la
 * realidad aunque siga firmado (p. ej. la inscripción se canceló después).
 */
export function currentSubjectState({ kind, registration, membership, now = new Date() }) {
  if (kind === 'contingency_list') return 'not_applicable'
  if (kind === 'membership_certificate') {
    if (!membership) return 'missing'
    const expires = toTime(membership.expiration_date ? `${membership.expiration_date}T23:59:59-03:00` : null)
    if (membership.status !== 'activa') return 'changed'
    return expires !== null && expires < now.getTime() ? 'expired' : 'unchanged'
  }
  if (!registration) return 'missing'
  return registration.status === 'confirmada' ? 'unchanged' : 'changed'
}

/**
 * Lo que devuelve la verificación pública. Sin DNI, sin email, sin ids
 * internos: tipo, número, evento, nombre recortado, categoría y estado.
 */
export function publicVerificationView({ document, signature, subjectState }) {
  const snapshot = document.snapshot ?? {}
  const revoked = Boolean(document.revoked_at)
  const superseded = Boolean(document.superseded_by)
  let status = 'valid'
  if (!signature.ok) status = 'signature_invalid'
  else if (superseded) status = 'superseded'
  else if (revoked) status = 'revoked'
  else if (subjectState === 'missing' || subjectState === 'changed') status = 'subject_changed'
  else if (subjectState === 'expired') status = 'expired'

  const view = {
    status,
    kind: document.kind,
    serial: formatDocumentSerial(document.serial),
    version: document.version,
    verificationCode: formatVerificationCode(document.verification_code),
    issuedAt: document.issued_at,
    keyId: document.key_id,
    signature: { valid: signature.ok, reason: signature.ok ? null : signature.reason },
    revokedAt: revoked && !superseded ? document.revoked_at : null,
    revokedReason: revoked && !superseded ? document.revoked_reason : null,
    event: snapshot.event
      ? {
          title: snapshot.event.title,
          startsAt: snapshot.event.startsAt,
          endsAt: snapshot.event.endsAt,
          venue: snapshot.event.venue,
        }
      : null,
    holder: snapshot.holder ? { name: maskHolderName(snapshot.holder.fullName) } : null,
    registration: snapshot.registration
      ? { division: snapshot.registration.division, category: snapshot.registration.category }
      : null,
    accreditation: snapshot.accreditation
      ? { firstCheckInAt: snapshot.accreditation.firstCheckInAt }
      : null,
    membership: snapshot.membership
      ? {
          startDate: snapshot.membership.startDate,
          expirationDate: snapshot.membership.expirationDate,
        }
      : null,
    list: snapshot.partition
      ? {
          partition: snapshot.partition.label,
          rowCount: snapshot.rowCount,
          cutoffAt: snapshot.cutoffAt,
          digest: snapshot.digest,
        }
      : null,
  }
  return view
}

/** Lo que recibe el titular (o el panel): el documento completo para imprimir. */
export function ownerDocumentView(document, { appUrl } = {}) {
  const origin = String(appUrl ?? '').replace(/\/+$/, '')
  return {
    id: document.id,
    kind: document.kind,
    registrationId: document.registration_id ?? null,
    serial: formatDocumentSerial(document.serial),
    version: document.version,
    verificationCode: formatVerificationCode(document.verification_code),
    verifyUrl: `${origin}/verificar/${document.verification_code}`,
    issuedAt: document.issued_at,
    keyId: document.key_id,
    signedToken: document.signed_token,
    revokedAt: document.revoked_at ?? null,
    revokedReason: document.revoked_reason ?? null,
    superseded: Boolean(document.superseded_by),
    snapshot: document.snapshot,
  }
}
