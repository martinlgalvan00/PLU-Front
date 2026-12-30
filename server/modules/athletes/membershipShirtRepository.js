import { HttpError } from '../../lib/errors.js'
import { PRIMARY_ORGANIZATION_ID } from '../../lib/organizations.js'
import { assertSupabaseResult, requireSupabaseClient } from '../../lib/supabaseRpc.js'
import { MEMBERSHIP_SHIRT_ERRORS } from '../../../shared/membershipShirt.js'

export const MEMBERSHIP_SHIRTS_ROW_CAP = 20000
export const MEMBERSHIP_SHIRTS_EXPORT_ACTION = 'membership_shirts.exported'

const ERROR_CODES = {
  PLU02: MEMBERSHIP_SHIRT_ERRORS.NOT_FOUND,
  PLU03: MEMBERSHIP_SHIRT_ERRORS.NOT_ELIGIBLE,
  PLU04: MEMBERSHIP_SHIRT_ERRORS.DELIVERED,
  PLU05: MEMBERSHIP_SHIRT_ERRORS.SIZE_CHANGED,
}

/**
 * La migración todavía no corrió en esta base. Solo cuenta que falte la RPC
 * pedida: una recarga del schema cache (PGRST002) o una función rota adentro
 * tienen que verse como error y no apagar la función en silencio.
 */
function isMissingMigration(error, name) {
  if (error?.code === 'PGRST202') return true
  return error?.code === '42883' && String(error.message ?? '').includes(name)
}

const unavailable = () =>
  new HttpError(503, 'Las remeras de afiliados todavía no están habilitadas.', {
    code: MEMBERSHIP_SHIRT_ERRORS.UNAVAILABLE,
  })

function unwrap(result, fallback) {
  const code = ERROR_CODES[result?.error?.code]
  if (code) throw new HttpError(409, result.error.message || fallback, { code })
  const data = assertSupabaseResult(result, fallback)
  if (data == null) throw new HttpError(503, fallback)
  return data
}

export function createMembershipShirtRepository(
  client,
  { organizationId = PRIMARY_ORGANIZATION_ID } = {},
) {
  requireSupabaseClient(client)

  /** Lectura tolerante: sin migración devuelve `null` y la pantalla oculta el bloque. */
  async function read(name, args, fallback) {
    const result = await client.rpc(name, { ...args, p_organization_id: organizationId })
    return isMissingMigration(result?.error, name) ? null : unwrap(result, fallback)
  }

  async function write(name, args, fallback) {
    const result = await client.rpc(name, { ...args, p_organization_id: organizationId })
    if (isMissingMigration(result?.error, name)) throw unavailable()
    return unwrap(result, fallback)
  }

  const list = ({ season = null, allSeasons = false, includeContact = false } = {}) =>
    read(
      'staff_list_membership_shirts',
      {
        p_season: allSeasons ? null : season,
        p_include_contact: includeContact,
        p_limit: MEMBERSHIP_SHIRTS_ROW_CAP,
        p_all_seasons: allSeasons,
      },
      'No se pudieron leer las remeras de afiliados.',
    )

  return {
    listForAthlete: (athleteId) =>
      read(
        'athlete_get_membership_shirts',
        { p_athlete_id: athleteId },
        'No se pudo leer tu remera.',
      ),

    setSize: ({ athleteId, season, size, actorType, actor }) =>
      write(
        'set_membership_shirt_size',
        {
          p_athlete_id: athleteId,
          p_season: season,
          p_size: size,
          p_actor_type: actorType,
          p_actor: actor,
        },
        'No se pudo guardar el talle.',
      ),

    setDelivery: ({ shirtId, delivered, size, actor }) =>
      write(
        'staff_set_membership_shirt_delivery',
        { p_shirt_id: shirtId, p_delivered: delivered, p_size: size ?? null, p_actor: actor },
        'No se pudo actualizar la entrega.',
      ),

    list,

    /** Afiliados sin talle a los que todavía no se les escribió. */
    listReminders: ({ limit }) =>
      read(
        'list_membership_shirt_reminders',
        { p_limit: limit },
        'No se pudieron leer los avisos de remera.',
      ),

    /** Sin rastro de auditoría no se entregan datos de contacto. */
    async exportRoster({ season = null, allSeasons = false, actor }) {
      const roster = await list({ season, allSeasons, includeContact: true })
      if (!roster) throw unavailable()
      assertSupabaseResult(
        await client.from('domain_audit_logs').insert({
          organization_id: organizationId,
          action: MEMBERSHIP_SHIRTS_EXPORT_ACTION,
          entity_type: 'organization',
          entity_id: organizationId,
          actor_type: 'staff',
          actor_id: actor,
          metadata: {
            format: 'xlsx',
            season: roster.season,
            ...(allSeasons ? { allSeasons: true } : {}),
            rows: roster.rows.length,
            truncated: Boolean(roster.truncated),
            cutoff: roster.generatedAt,
          },
        }),
        'No se pudo registrar la exportación.',
      )
      return roster
    },
  }
}
