/**
 * Qué movimientos levanta cada modalidad (BUSINESS_RULES: "Push-Pull ya
 * incluye banco y peso muerto"). En orden de competencia.
 */
export const MODALITY_LIFTS = Object.freeze({
  full_power: ['squat', 'bench', 'deadlift'],
  push_pull: ['bench', 'deadlift'],
  squat: ['squat'],
  bench: ['bench'],
  deadlift: ['deadlift'],
})
