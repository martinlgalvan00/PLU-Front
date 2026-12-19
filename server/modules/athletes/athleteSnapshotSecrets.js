/**
 * Recorte de secretos del snapshot de atleta.
 *
 * `get_athlete_snapshot` devuelve `to_jsonb(athletes.*)`. El dueño necesita
 * `credential_token` y `live_sync_key`; nunca hashes de contraseña ni OTP.
 */

export const ATHLETE_SNAPSHOT_SECRET_FIELDS = Object.freeze([
  'password_hash',
  'email_otp_hash',
  'email_otp_expires_at',
  'email_otp_attempts',
])

export function stripAthleteSnapshotSecrets(athlete) {
  if (!athlete || typeof athlete !== 'object') return athlete
  for (const field of ATHLETE_SNAPSHOT_SECRET_FIELDS) {
    delete athlete[field]
  }
  return athlete
}
