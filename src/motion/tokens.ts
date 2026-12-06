import type { MotionTier } from './deviceTier'

/** Duraciones en segundos — espejo de variables CSS en motion.css */
export const MOTION_DURATION = {
  instant: 0.08,
  fast: 0.15,
  base: 0.22,
  moderate: 0.3,
  slow: 0.45,
  cinematic: 0.65,
  reveal: 0.4,
  page: 0.34,
} as const

export const MOTION_DISTANCE = {
  sm: 8,
  md: 16,
  lg: 28,
  hero: 40,
} as const

/** Curvas cubic-bezier para Motion */
export const MOTION_EASE = {
  standard: [0.2, 0, 0, 1] as const,
  out: [0.22, 1, 0.36, 1] as const,
  /** Salidas: aceleran hacia afuera, nunca se quedan flotando. */
  exit: [0.4, 0, 1, 1] as const,
  inOut: [0.76, 0, 0.24, 1] as const,
  emphasized: [0.2, 0.8, 0.2, 1] as const,
  /** Entradas editoriales largas (hero, credencial, showcase). */
  cinematic: [0.16, 1, 0.3, 1] as const,
  /** Overshoot suave — espejo de --ease-spring en variables.css. Solo para
   * micro-interacciones puntuales (confirmación, indicador activo), nunca
   * para entradas de sección completas. */
  spring: [0.34, 1.4, 0.64, 1] as const,
} as const

/** Blur máximo por paso — nunca se combina con blur permanente. */
export const MOTION_BLUR = {
  sm: 2,
  md: 4,
  lg: 6,
} as const

/** translateZ por nivel de profundidad (credencial, showcases). Máximo
 * 4 niveles visuales activos a la vez — ver docs de HomeMembershipCredential. */
export const MOTION_DEPTH = {
  back: -24,
  mid: -8,
  content: 0,
  front: 16,
} as const

export const MOTION_DEFAULT_TRANSITION = {
  duration: MOTION_DURATION.base,
  ease: MOTION_EASE.out,
} as const

export const MOTION_STAGGER = {
  step: 0.07,
  stepFast: 0.05,
  delayChildren: 0.08,
} as const

export const MOTION_VIEWPORT = {
  once: true,
  amount: 0.12,
  margin: '0px 0px -8% 0px',
} as const

/** Tilt genérico (placas, podio). En showcases de home/credencial usar
 * `SHOWCASE_TILT_MAX_DEG` — menos ángulo = más lujoso (motion-premium). */
export const TILT_MAX_DEG = 6

/** Tilt de piezas protagonistas (credencial home, hero proof, digital card). */
export const SHOWCASE_TILT_MAX_DEG = 3

/**
 * Escalado de motion por capacidad de dispositivo (ver src/motion/deviceTier.ts).
 * El efecto se mantiene siempre presente en los tres tiers — solo se acorta
 * duración/alcance en equipos limitados, nunca se elimina por completo salvo
 * los loops infinitos puramente decorativos (ver performance.css).
 */
export const MOTION_TIER_SCALE: Record<MotionTier, number> = {
  high: 1,
  mid: 0.72,
  low: 0.5,
}

export function scaleDuration(seconds: number, tier: MotionTier): number {
  return Math.max(seconds * MOTION_TIER_SCALE[tier], MOTION_DURATION.instant)
}

type StaggerTokens = {
  step: number
  stepFast: number
  delayChildren: number
}

export const MOTION_STAGGER_BY_TIER: Record<MotionTier, StaggerTokens> = {
  high: MOTION_STAGGER,
  mid: {
    step: 0.045,
    stepFast: 0.032,
    delayChildren: 0.05,
  },
  low: {
    step: 0,
    stepFast: 0,
    delayChildren: 0,
  },
}
