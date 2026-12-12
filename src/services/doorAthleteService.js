import { isCoachCheckinCredential } from './checkinScanService.js'

/**
 * doorAthleteService.js — PLU ARG
 *
 * "Entrada" en el puesto (12/12): primero se elige quién entra. Público y
 * Entrenador son entradas (cada uno ve sólo sus tipos); el atleta no tiene
 * entrada: pasa con el QR de su inscripción, y desde acá se le reenvía o se
 * habilita su inscripción.
 */

export const DOOR_AUDIENCES = ['public', 'coach', 'athlete']

/** ENTRENADOR 1 DÍA / 2 DÍAS → coach; el resto es público. */
export function ticketAudience(type) {
  return isCoachCheckinCredential(type?.name) ? 'coach' : 'public'
}

export function typesForAudience(types = [], audience) {
  return types.filter((type) => ticketAudience(type) === audience)
}

/** Mismo umbral que el servidor: DNI de 6 a 8 números, o 3 letras de nombre. */
export function isDoorAthleteQueryReady(raw) {
  const text = String(raw ?? '').trim()
  if (/^[\d.\s-]+$/.test(text)) return /^\d{6,8}$/.test(text.replace(/\D/g, '').replace(/^0+/, ''))
  const letters = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/gi, '')
  return letters.length >= 3
}

/**
 * Qué se muestra y qué se puede hacer con cada inscripción. `kind` reusa los
 * tonos de la fila de la puerta (approved = verde, no_proof = ámbar, expired =
 * rojo). La afiliación le gana a todo: sin ella la puerta lo rechaza igual.
 */
export function doorAthleteView(athlete) {
  if (athlete?.status === 'cancelada') return { kind: 'expired', key: 'cancelled', action: null }
  if (!athlete?.membershipOk) return { kind: 'expired', key: 'noMembership', action: null }
  if (athlete.status === 'confirmada') {
    return athlete.hasEmail
      ? { kind: 'approved', key: 'ready', action: 'resend' }
      : { kind: 'approved', key: 'noEmail', action: null }
  }
  return {
    kind: 'no_proof',
    key: athlete.status === 'observada' ? 'observed' : 'pending',
    action: 'enable',
  }
}
