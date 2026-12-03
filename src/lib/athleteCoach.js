/**
 * Pregunta "¿Quién es tu entrenador/a?" del perfil (20271204100000).
 *
 * Lo que responde el atleta es una DECLARACIÓN: se usa para proponerla en el
 * pesaje, donde el staff la valida. No habilita ningún acceso por sí sola.
 */

/** Respuesta del perfil en el formato del formulario. */
export function coachAnswerFromAthlete(athlete) {
  return {
    athleteId: athlete?.coachAthleteId ?? null,
    name: athlete?.coachName ?? '',
    selfCoached: Boolean(athlete?.coachSelfCoached),
  }
}

/** ¿La respuesta dice algo? (un nombre, una persona o "me entreno solo/a"). */
export function isCoachAnswerComplete(answer) {
  if (!answer) return false
  if (answer.selfCoached) return true
  return Boolean(answer.athleteId) || String(answer.name ?? '').trim().length >= 2
}

/** El aviso de Mi cuenta: sólo si la base ya tiene la pregunta y no respondió. */
export function isCoachQuestionPending(athlete) {
  if (!athlete?.coachQuestionEnabled) return false
  if (athlete.coachAnsweredAt) return false
  return !isCoachAnswerComplete(coachAnswerFromAthlete(athlete))
}

/** Lo que viaja en `PATCH /me` (`coach`). */
export function coachAnswerPayload(answer) {
  if (answer?.selfCoached) return { athleteId: null, name: null, selfCoached: true }
  const name = String(answer?.name ?? '').trim()
  return {
    athleteId: answer?.athleteId || null,
    name: name || null,
    selfCoached: false,
  }
}

export function sameCoachAnswer(a, b) {
  const left = coachAnswerPayload(a)
  const right = coachAnswerPayload(b)
  return (
    left.selfCoached === right.selfCoached &&
    left.athleteId === right.athleteId &&
    (left.name ?? '') === (right.name ?? '')
  )
}
