import { canonicalDni, dniStorageVariants } from '../../../shared/stationDniCode.js'
import { maskEmail } from './doorQueue.js'

/**
 * doorAthletes.js — PLU ARG
 *
 * "Entrada → Atleta" en el puesto (12/12): Seguridad busca a un competidor
 * por DNI o nombre y le reenvía el QR, o le confirma la inscripción con un
 * motivo cuando quedó pendiente u observada. El atleta no tiene entrada: pasa
 * con el QR de su inscripción. Acá vive la parte pura (qué se busca, qué se
 * muestra); la lectura y la escritura están en la ruta.
 */

export const DOOR_ATHLETE_LIMIT = 8

// Estados que Seguridad puede confirmar con un motivo. `cancelada` no: la
// baja de un atleta se revisa en el panel, no en la fila de la puerta.
const ENABLEABLE = new Set(['pendiente_pago', 'pagada', 'observada'])

function fold(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

/**
 * DNI entero → variantes guardadas. Nombre → palabras de al menos una letra,
 * y un patrón ILIKE donde cada vocal y la n aceptan cualquier letra: así
 * "belen" encuentra "Belén" y "nunez" a "Núñez" sin `unaccent` en la base.
 * Lo que no alcanza para buscar devuelve `{ kind: 'short' }`.
 */
export function parseDoorAthleteQuery(raw) {
  const text = String(raw ?? '')
    .slice(0, 80)
    .trim()
  if (/^[\d.\s-]+$/.test(text)) {
    const canonical = canonicalDni(text)
    return canonical
      ? { kind: 'dni', canonical, dniVariants: dniStorageVariants(canonical) }
      : { kind: 'short' }
  }
  const words = fold(text)
    .replace(/[^a-z' -]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (words.join('').replace(/[^a-z]/g, '').length < 3) return { kind: 'short' }
  const namePattern = `%${words.map((word) => word.replace(/[aeioun]/g, '_')).join('%')}%`
  return { kind: 'name', words, namePattern }
}

/** El patrón ILIKE es amplio a propósito: acá se vuelve a comparar en serio. */
export function matchesDoorAthlete(row, parsed) {
  if (parsed.kind === 'dni') return canonicalDni(row.documentId) === parsed.canonical
  if (parsed.kind !== 'name') return false
  const name = fold(row.fullName)
  return parsed.words.every((word) => name.includes(word))
}

/**
 * Lo que viaja al puesto (compartido): nombre, final del DNI, mail
 * enmascarado y el estado. Nunca el DNI entero, el mail ni el QR.
 */
export function toDoorAthlete(row) {
  const digits = String(row.documentId ?? '').replace(/\D/g, '')
  return {
    registrationId: row.registrationId,
    fullName: row.fullName,
    dniTail: digits ? digits.slice(-3) : '',
    division: row.division || '',
    category: row.category || '',
    status: row.status,
    membershipOk: Boolean(row.membershipOk),
    hasEmail: Boolean(row.hasEmail),
    emailHint: row.hasEmail ? maskEmail(row.email) : '',
  }
}

const STATUS_RANK = { confirmada: 0, observada: 1, pendiente_pago: 1, pagada: 1, cancelada: 2 }

export function buildDoorAthletes(rows, parsed) {
  return rows
    .filter((row) => matchesDoorAthlete(row, parsed))
    .sort(
      (left, right) =>
        (STATUS_RANK[left.status] ?? 3) - (STATUS_RANK[right.status] ?? 3) ||
        left.fullName.localeCompare(right.fullName, 'es', { sensitivity: 'base' }),
    )
    .slice(0, DOOR_ATHLETE_LIMIT)
    .map(toDoorAthlete)
}

export function canEnableAtDoor(status) {
  return ENABLEABLE.has(status)
}
