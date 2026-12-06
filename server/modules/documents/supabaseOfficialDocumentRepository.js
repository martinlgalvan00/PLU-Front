import { HttpError } from '../../lib/errors.js'
import { PRIMARY_ORGANIZATION_ID } from '../../lib/organizations.js'
import { assertSupabaseResult, isMissingRelation } from '../../lib/supabaseRpc.js'

/**
 * Lecturas y escrituras de documentos oficiales (migración
 * 20271230100000_official_documents). Las reglas viven en
 * `officialDocuments.js`; acá solo hay consultas.
 */

const DOCUMENT_COLUMNS =
  'id, serial, verification_code, kind, subject_key, version, event_id, registration_id, athlete_id, snapshot, key_id, signed_token, issued_at, issued_by, revoked_at, revoked_reason, revoked_by, superseded_by'

function unavailable(error) {
  if (isMissingRelation(error) || error?.code === '42P01' || error?.code === 'PGRST202') {
    throw new HttpError(503, 'Los documentos oficiales todavía no están habilitados en la base.', {
      code: 'DOCUMENTS_UNAVAILABLE',
    })
  }
}

export function createSupabaseOfficialDocumentRepository(
  client,
  { organizationId = PRIMARY_ORGANIZATION_ID } = {},
) {
  if (!client) throw new HttpError(503, 'Base de datos no disponible.')

  async function read(query, message) {
    const result = await query
    if (result.error) unavailable(result.error)
    return assertSupabaseResult(result, message)
  }

  return {
    async findEventBySlug(slug) {
      return read(
        client
          .from('events')
          .select('id, slug, title, starts_at, ends_at, venue, location')
          .eq('slug', slug)
          .maybeSingle(),
        'No se pudo leer el evento.',
      )
    },

    async findAthlete(athleteId) {
      return read(
        client
          .from('athletes')
          .select('id, full_name, document_id')
          .eq('id', athleteId)
          .eq('organization_id', organizationId)
          .maybeSingle(),
        'No se pudo leer el perfil.',
      )
    },

    async findRegistration(registrationId) {
      return read(
        client
          .from('event_registrations')
          .select('id, athlete_id, event_id, status, division, category')
          .eq('id', registrationId)
          .maybeSingle(),
        'No se pudo leer la inscripción.',
      )
    },

    async listAthleteRegistrations(athleteId) {
      return (
        (await read(
          client
            .from('event_registrations')
            .select('id, athlete_id, event_id, status, division, category')
            .eq('athlete_id', athleteId)
            .neq('status', 'borrador'),
          'No se pudieron leer las inscripciones.',
        )) ?? []
      )
    },

    async listEventsByIds(ids) {
      if (ids.length === 0) return []
      return (
        (await read(
          client
            .from('events')
            .select('id, slug, title, starts_at, ends_at, venue, location')
            .in('id', ids),
          'No se pudieron leer los eventos.',
        )) ?? []
      )
    },

    /** Primer ingreso de cada inscripción (con acceso diario hay uno por jornada). */
    async firstCheckIns(registrationIds) {
      if (registrationIds.length === 0) return new Map()
      const rows =
        (await read(
          client
            .from('check_ins')
            .select('registration_id, scanned_at, gate')
            .in('registration_id', registrationIds)
            .order('scanned_at', { ascending: true }),
          'No se pudieron leer los ingresos.',
        )) ?? []
      const first = new Map()
      for (const row of rows) {
        if (!first.has(row.registration_id)) first.set(row.registration_id, row)
      }
      return first
    },

    async findCurrentMembership(athleteId) {
      const rows =
        (await read(
          client
            .from('memberships')
            .select('id, status, start_date, expiration_date, member_code')
            .eq('athlete_id', athleteId)
            .eq('organization_id', organizationId),
          'No se pudieron leer las afiliaciones.',
        )) ?? []
      return rows
    },

    async findMembership(membershipId) {
      return read(
        client
          .from('memberships')
          .select('id, status, start_date, expiration_date, member_code')
          .eq('id', membershipId)
          .maybeSingle(),
        'No se pudo leer la afiliación.',
      )
    },

    async findByCode(code) {
      return read(
        client.from('official_documents').select(DOCUMENT_COLUMNS).eq('verification_code', code).maybeSingle(),
        'No se pudo leer el documento.',
      )
    },

    async findById(id) {
      return read(
        client.from('official_documents').select(DOCUMENT_COLUMNS).eq('id', id).maybeSingle(),
        'No se pudo leer el documento.',
      )
    },

    async findActive(kind, subjectKey) {
      return read(
        client
          .from('official_documents')
          .select(DOCUMENT_COLUMNS)
          .eq('kind', kind)
          .eq('subject_key', subjectKey)
          .is('revoked_at', null)
          .maybeSingle(),
        'No se pudo leer el documento.',
      )
    },

    async listForAthlete(athleteId) {
      return (
        (await read(
          client
            .from('official_documents')
            .select(DOCUMENT_COLUMNS)
            .eq('athlete_id', athleteId)
            .is('revoked_at', null)
            .order('issued_at', { ascending: false })
            .limit(200),
          'No se pudieron leer tus documentos.',
        )) ?? []
      )
    },

    async listForEvent(eventId, { kind } = {}) {
      let query = client
        .from('official_documents')
        .select(DOCUMENT_COLUMNS)
        .eq('event_id', eventId)
        .order('issued_at', { ascending: false })
        .limit(1000)
      if (kind) query = query.eq('kind', kind)
      return (await read(query, 'No se pudieron leer los documentos del evento.')) ?? []
    },

    /** Emisión atómica (RPC). Devuelve `{ reused, document }`. */
    async issue(row, mode) {
      const result = await client.rpc('staff_issue_official_document', { p_doc: row, p_mode: mode })
      if (result.error) {
        unavailable(result.error)
        if (result.error.hint === 'PLU_DOC_CONFLICT' || result.error.code === '23505') {
          throw new HttpError(409, 'Otro documento de este tipo se emitió recién. Volvé a intentar.', {
            code: 'PLU_DOC_CONFLICT',
          })
        }
      }
      return assertSupabaseResult(result, 'No se pudo emitir el documento.')
    },

    async revoke(id, { reason, actor }) {
      const rows = await read(
        client
          .from('official_documents')
          .update({ revoked_at: new Date().toISOString(), revoked_reason: reason, revoked_by: actor })
          .eq('id', id)
          .is('revoked_at', null)
          .select(DOCUMENT_COLUMNS),
        'No se pudo revocar el documento.',
      )
      return rows?.[0] ?? null
    },

    async audit({ action, entityId, actorType, actorId, metadata }) {
      assertSupabaseResult(
        await client.from('domain_audit_logs').insert({
          organization_id: organizationId,
          action,
          entity_type: 'official_document',
          entity_id: String(entityId),
          actor_type: actorType,
          actor_id: String(actorId),
          metadata: metadata ?? {},
        }),
        'No se pudo registrar la auditoría del documento.',
      )
    },
  }
}
