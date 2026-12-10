import { PRIMARY_ORGANIZATION_ID } from '../lib/organizations.js'
import { verifyPassword } from './passwordService.js'

/**
 * La persona de puerta que ya es atleta entra al puesto con SU contraseña de
 * siempre: la cuenta de seguridad y la de atleta comparten el mail, y obligarla
 * a usar la clave temporal del mail de bienvenida es justo lo que se olvida el
 * día del evento.
 *
 * Solo vale si el atleta probó que la casilla es suya: mail verificado, o un
 * link de recuperación usado (que también llega a esa casilla). Un perfil con
 * el mail sin probar lo pudo crear cualquiera tipeando ese mail, y su clave le
 * abriría el puesto de un tercero -- el mismo criterio de `bridgeableAthlete`.
 *
 * Nunca lanza: ante cualquier falla (Supabase caído, sin cliente) responde
 * false y el login sigue con el 401 de siempre.
 */
export async function verifyAthletePasswordForDoor(
  client,
  { email, password },
  { organizationId = PRIMARY_ORGANIZATION_ID, verify = verifyPassword } = {},
) {
  if (!client || !email || !password) return false
  try {
    const { data: athlete, error } = await client
      .from('athletes')
      .select('id, status, email_verified_at')
      .eq('organization_id', organizationId)
      .eq('email', String(email).trim().toLowerCase())
      .maybeSingle()
    if (error || !athlete || athlete.status === 'bloqueado') return false

    const { data: credential, error: credentialError } = await client
      .from('athlete_credentials')
      .select('password_hash')
      .eq('athlete_id', athlete.id)
      .maybeSingle()
    if (credentialError || !credential?.password_hash) return false

    if (!athlete.email_verified_at) {
      const { data: usedReset, error: resetError } = await client
        .from('athlete_password_reset_tokens')
        .select('id')
        .eq('athlete_id', athlete.id)
        .not('used_at', 'is', null)
        .limit(1)
      if (resetError || !usedReset?.length) return false
    }

    return await verify(password, credential.password_hash)
  } catch {
    return false
  }
}
