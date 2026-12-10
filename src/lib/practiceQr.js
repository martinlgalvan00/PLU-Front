/**
 * practiceQr.js — PLU ARG
 *
 * QR de PRÁCTICA para entrenar a Seguridad antes del torneo: uno por tipo de
 * credencial (atleta, entrenador, espectador), impresos en la hoja de práctica
 * (`scripts/generate-practice-qr-sheet.mjs`).
 *
 * El puesto los reconoce ANTES de pedir nada al servidor y antes de la lista
 * sin señal: muestra la ficha real de ese tipo con el cartel "Práctica", y
 * Confirmar o No pasa no registran ingresos, no se encolan ni quedan en la
 * auditoría. Se pueden escanear todas las veces que haga falta.
 *
 * No habilitan nada: el texto no es un token ni una URL de credencial, así que
 * en un puesto viejo o en el servidor caen como "no encontrado". Las personas
 * son ficticias y lo dicen en el nombre.
 */

/** Prefijo del texto del QR: `PLU-PRACTICA:<tipo>:<n.º de copia>`. */
export const PRACTICE_QR_PREFIX = 'PLU-PRACTICA'

export const PRACTICE_KINDS = Object.freeze(['athlete', 'coach', 'spectator'])

const KIND_SLUG = Object.freeze({ athlete: 'atleta', coach: 'entrenador', spectator: 'espectador' })
const SLUG_KIND = Object.freeze(
  Object.fromEntries(Object.entries(KIND_SLUG).map(([kind, slug]) => [slug, kind])),
)

/**
 * Código para tipear si el QR no se lee, con el alfabeto del XXX-XXX (sin I,
 * L, O, 0 ni 1). "PRA" lo marca como práctica en la puerta.
 */
export const PRACTICE_DOOR_CODES = Object.freeze({
  athlete: 'PRA-ATE',
  coach: 'PRA-ENT',
  spectator: 'PRA-ESP',
})

/**
 * DNI de práctica para la pestaña DNI del puesto. Ningún documento real
 * empieza con ceros, así que nunca chocan con una persona: 00.000.001 atleta,
 * 00.000.002 entrenador, 00.000.003 espectador. Igual que los QR de práctica,
 * no salen del teléfono.
 */
export const PRACTICE_DNIS = Object.freeze({
  athlete: '00000001',
  coach: '00000002',
  spectator: '00000003',
})

const DNI_KIND = Object.freeze(
  Object.fromEntries(Object.entries(PRACTICE_DNIS).map(([kind, dni]) => [dni, kind])),
)

const DOOR_CODE_KIND = Object.freeze(
  Object.fromEntries(Object.entries(PRACTICE_DOOR_CODES).map(([kind, code]) => [code, kind])),
)

/** Texto que va en el QR de práctica de `kind`, copia `copy` (1..99). */
export function practiceQrText(kind, copy = 1) {
  if (!KIND_SLUG[kind]) throw new Error(`practice_kind_unknown:${kind}`)
  const serial = String(Math.min(99, Math.max(1, Math.trunc(copy) || 1))).padStart(2, '0')
  return `${PRACTICE_QR_PREFIX}:${KIND_SLUG[kind]}:${serial}`
}

/**
 * ¿Es un QR (o código tipeado) de práctica? Devuelve `{ kind, copy }` o null.
 * Tolera mayúsculas/minúsculas, espacios y el código sin guion ("praesp").
 */
export function parsePracticeScan(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const qr = /^PLU-PRACTICA:([a-z]+):(\d{1,2})$/i.exec(text)
  if (qr) {
    const kind = SLUG_KIND[qr[1].toLowerCase()]
    return kind ? { kind, copy: Number(qr[2]) } : null
  }
  // `DNI:00000001` (pestaña DNI) o el número tipeado en Código.
  const dni = /^(?:DNI:)?([\d.\s-]+?)(?::(?:typed|barcode))?$/i.exec(text)
  if (dni) {
    const kind = DNI_KIND[dni[1].replace(/\D/g, '')]
    if (kind) return { kind, copy: 0, dni: true }
  }
  const compact = text.toUpperCase().replace(/[\s-]+/g, '')
  if (compact.length === 6) {
    const kind = DOOR_CODE_KIND[`${compact.slice(0, 3)}-${compact.slice(3)}`]
    if (kind) return { kind, copy: 0 }
  }
  return null
}

/**
 * La persona que muestra la ficha, con la misma forma que
 * `normalizeStationScan` (`person`). Los textos llegan ya traducidos.
 *
 * @param {'athlete' | 'coach' | 'spectator'} kind
 * @param {{ names: Record<string, string>, credentials: Record<string, string>, details: Record<string, string> }} copy
 */
export function practicePerson(kind, copy) {
  if (kind === 'athlete') {
    return {
      kind: 'athlete',
      name: copy.names.athlete,
      credential: '',
      detail: copy.details.athlete,
      warmup: { allowed: true, reason: 'competes' },
      portraitUrl: null,
      practice: true,
    }
  }
  if (kind === 'coach') {
    return {
      kind: 'ticket',
      name: copy.names.coach,
      credential: copy.credentials.coach,
      detail: copy.details.coach,
      warmup: { allowed: true, reason: 'credential' },
      portraitUrl: null,
      practice: true,
    }
  }
  return {
    kind: 'ticket',
    name: copy.names.spectator,
    credential: copy.credentials.spectator,
    detail: copy.details.spectator,
    warmup: { allowed: false, reason: 'not_included' },
    portraitUrl: null,
    practice: true,
  }
}
