import { createHmac, randomInt } from 'node:crypto'

/**
 * Código de 6 dígitos para entrar a la cuenta de atleta sin contraseña
 * («Entrar con un código por mail»). Es otro secreto que el OTP de
 * verificación (`emailVerificationOtp.js`): aquel sólo confirma la casilla y
 * vive en `athletes.email_otp_*`; este abre una sesión y vive en
 * `athlete_login_codes` (migración 20280201100000).
 *
 * Seis dígitos son 10^6 combinaciones. Lo que lo vuelve inadivinable no es el
 * largo sino el cerco: vence a los 10 minutos, admite 5 intentos, se usa una
 * sola vez y cada mail tiene además su bloqueo escalonado (identityGuard).
 */

export const LOGIN_CODE_LENGTH = 6
export const LOGIN_CODE_TTL_MINUTES = 10
export const LOGIN_CODE_TTL_MS = LOGIN_CODE_TTL_MINUTES * 60 * 1000
export const LOGIN_CODE_MAX_ATTEMPTS = 5

/** 000000–999999, con ceros a la izquierda. */
export function createLoginCode() {
  return String(randomInt(0, 10 ** LOGIN_CODE_LENGTH)).padStart(LOGIN_CODE_LENGTH, '0')
}

export function normalizeLoginCode(code) {
  const digits = String(code ?? '').replace(/\D/g, '')
  return digits.length === LOGIN_CODE_LENGTH ? digits : ''
}

/**
 * HMAC con el secreto del servidor y el id del atleta, no un SHA-256 pelado:
 * con un volcado de la tabla, un SHA-256 de seis dígitos se revierte probando
 * el millón de valores. Atado al atleta, el mismo código de dos personas no da
 * el mismo hash.
 */
export function hashLoginCode({ athleteId, code, env = process.env }) {
  const normalized = normalizeLoginCode(code)
  if (!athleteId || !normalized) return ''
  const secret = String(env.AUTH_SECRET ?? env.SUPABASE_SERVICE_ROLE_KEY ?? 'plu-local')
  return createHmac('sha256', secret).update(`login-code:${athleteId}:${normalized}`).digest('hex')
}
